/**
 * Unified Scheduling Policy Service
 *
 * Single authoritative backend guard for timed appointments & staff scheduling:
 *   - Duration & buffer resolution from public.services
 *   - Operating hours, weekly offs, special working days, holidays & partial closures (IST)
 *   - Deterministic sorted PostgreSQL transaction advisory locks (area + staff)
 *   - Area-level slot capacity verification (public.slot_reservations)
 *   - Staff active status, service capability & approved leave check (public.leave_requests)
 *   - Cross-table staff time overlap check across public.service_jobs AND public.work_occurrences
 *   - Slot reservation lifecycle helpers (reserve / release / replace)
 *
 * Requires NO schema migrations (works against existing DB-DEV/canonical schema).
 */
'use strict';

const operationalCalendarService = require('./operationalCalendarService');
const slotCapacityService = require('./slotCapacityService');
const staffCapabilityService = require('./staffCapabilityService');

const ACTIVE_JOB_STATUSES = Object.freeze(['scheduled', 'assigned', 'enrolled', 'in_progress']);
const ACTIVE_OCC_STATUSES = Object.freeze(['unassigned', 'assigned', 'rescheduled', 'in_progress']);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function createPolicyError(message, statusCode = 409, code = 'SCHEDULING_CONFLICT', extra = {}) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  Object.assign(err, extra);
  return err;
}

function toIstYmd(val) {
  if (!val) return null;
  if (val instanceof Date) {
    return operationalCalendarService.formatIstDate(val);
  }
  const s = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return s.slice(0, 10);
  return operationalCalendarService.formatIstDate(d);
}

function toMinutesFromTime(val) {
  if (!val) return null;
  const m = String(val).trim().match(/^(\d{1,2}):(\d{2})/);
  if (!m) return null;
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  if (!Number.isFinite(hh) || !Number.isFinite(mm) || hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;
  return hh * 60 + mm;
}

function formatMinutes(total) {
  const clamped = Math.max(0, Math.round(total));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function normalizeServiceCategory(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'car_washing' || s === 'car_wash') return 'car_wash';
  if (s === 'solar_cleaning' || s === 'solar' || s === 'solar_amc') return 'solar';
  if (s === 'interior_detailing' || s === 'exterior_detailing' || s === 'detailing') return 'detailing';
  if (s === 'daily_car_cleaning' || s === 'dcc') return 'dcc';
  return s || null;
}

function categoryToCapabilityKey(cat) {
  const norm = normalizeServiceCategory(cat);
  if (norm === 'car_wash') return 'car_washing';
  if (norm === 'solar') return 'solar_cleaning';
  if (norm === 'detailing') return 'detailing';
  if (norm === 'dcc') return 'daily_car_cleaning';
  return norm;
}

/**
 * Pure interval overlap check with buffers.
 */
function intervalsOverlapWithBuffers(aStart, aDur, aBufBefore, aBufAfter, bStart, bDur, bBufBefore, bBufAfter) {
  const aOccStart = aStart - Math.max(0, Number(aBufBefore) || 0);
  const aOccEnd = aStart + Math.max(15, Number(aDur) || 60) + Math.max(0, Number(aBufAfter) || 0);
  const bOccStart = bStart - Math.max(0, Number(bBufBefore) || 0);
  const bOccEnd = bStart + Math.max(15, Number(bDur) || 60) + Math.max(0, Number(bBufAfter) || 0);
  return aOccStart < bOccEnd && aOccEnd > bOccStart;
}

async function resolveServiceTiming(client, { serviceId = null, serviceCategory = null, fallbackDuration = 60 } = {}) {
  if (serviceId && UUID_RE.test(String(serviceId))) {
    const res = await client.query(
      `SELECT id, name, category, duration_minutes, buffer_before_minutes, buffer_after_minutes
       FROM public.services WHERE id = $1 LIMIT 1`,
      [serviceId]
    );
    if (res.rows[0]) {
      const row = res.rows[0];
      return {
        serviceId: row.id,
        serviceName: row.name,
        category: normalizeServiceCategory(row.category || serviceCategory),
        durationMinutes: row.duration_minutes ? Number(row.duration_minutes) : null,
        effectiveDurationMinutes: row.duration_minutes ? Number(row.duration_minutes) : fallbackDuration,
        bufferBeforeMinutes: Number(row.buffer_before_minutes || 0),
        bufferAfterMinutes: Number(row.buffer_after_minutes || 0),
      };
    }
  }
  return {
    serviceId: serviceId || null,
    serviceName: null,
    category: normalizeServiceCategory(serviceCategory),
    durationMinutes: null,
    effectiveDurationMinutes: fallbackDuration,
    bufferBeforeMinutes: 0,
    bufferAfterMinutes: 0,
  };
}

/**
 * Deterministic sorted transaction advisory locks to prevent both
 * double-booking a staff member and over-booking area slot capacity
 * without deadlocks.
 */
async function acquireSchedulingLocks(client, {
  businessUnitId = null,
  cityId = null,
  zoneId = null,
  staffId = null,
  scheduledDate,
  lockArea = true,
} = {}) {
  const dateYmd = toIstYmd(scheduledDate);
  if (!dateYmd) return;
  const keys = [];
  if (lockArea) {
    keys.push(`slot:${businessUnitId || ''}:${cityId || ''}:${zoneId || ''}:${dateYmd}`);
  }
  if (staffId && UUID_RE.test(String(staffId))) {
    keys.push(`staff:${staffId}:${dateYmd}`);
  }
  keys.sort();
  for (const key of keys) {
    await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [key]);
  }
}

async function resolveScopedSlotAvailability(client, {
  businessUnitId = null,
  cityId = null,
  zoneId = null,
  dateStr,
  durationMinutes,
  bufferBeforeMinutes = 0,
  bufferAfterMinutes = 0,
  excludeReservationId = null,
} = {}) {
  const ohRes = await client.query(
    `SELECT * FROM public.operating_hours
     WHERE is_active = TRUE
       AND ($1::uuid IS NULL OR business_unit_id IS NULL OR business_unit_id = $1)
       AND ($2::uuid IS NULL OR city_id IS NULL OR city_id = $2)
       AND ($3::uuid IS NULL OR zone_id IS NULL OR zone_id = $3)
     ORDER BY (zone_id IS NOT NULL) DESC, (city_id IS NOT NULL) DESC, (business_unit_id IS NOT NULL) DESC, updated_at DESC
     LIMIT 1`,
    [businessUnitId, cityId, zoneId]
  );
  const effectiveOh = operationalCalendarService.resolveEffectiveOperatingConfig(ohRes.rows[0] || null);
  const [clRes, resRes] = await Promise.all([
    client.query(
      `SELECT * FROM public.operational_closures
       WHERE COALESCE(status, 'active') = 'active'
         AND ($1::uuid IS NULL OR business_unit_id IS NULL OR business_unit_id = $1)
         AND ($2::uuid IS NULL OR city_id IS NULL OR city_id = $2)
         AND ($3::uuid IS NULL OR zone_id IS NULL OR zone_id = $3)
         AND start_date <= $4::date AND end_date >= $4::date`,
      [businessUnitId, cityId, zoneId, dateStr]
    ),
    client.query(
      `SELECT * FROM public.slot_reservations
       WHERE slot_date = $1::date
         AND status IN ('reserved', 'confirmed')
         AND (status = 'confirmed' OR expires_at > CURRENT_TIMESTAMP)
         AND ($2::uuid IS NULL OR id IS DISTINCT FROM $2::uuid)
         AND ($3::uuid IS NULL OR business_unit_id IS NULL OR business_unit_id = $3)
         AND ($4::uuid IS NULL OR city_id IS NULL OR city_id = $4)
         AND ($5::uuid IS NULL OR zone_id IS NULL OR zone_id = $5)`,
      [dateStr, excludeReservationId, businessUnitId, cityId, zoneId]
    ),
  ]);
  return slotCapacityService.computeAvailableSlotsFromDb({
    dateStr,
    config: effectiveOh,
    closures: clRes.rows,
    reservations: resRes.rows,
    durationMinutes,
    bufferBeforeMinutes,
    bufferAfterMinutes,
  });
}

async function assertStaffEligibleAndAvailable(client, {
  staffId,
  serviceCategory = null,
  scheduledDate,
  scheduledTime = null,
  durationMinutes = 60,
  bufferBeforeMinutes = 0,
  bufferAfterMinutes = 0,
  excludeJobId = null,
  excludeWorkOccurrenceId = null,
  checkLeave = true,
  checkOverlap = true,
} = {}) {
  if (!staffId) return null;
  let staffRow = null;
  if (UUID_RE.test(String(staffId))) {
    const sRes = await client.query(`SELECT * FROM public.staff WHERE id = $1 LIMIT 1`, [staffId]);
    staffRow = sRes.rows[0] || null;
  } else {
    const sRes = await client.query(`SELECT * FROM public.staff WHERE LOWER(staff_code) = LOWER($1) LIMIT 1`, [String(staffId)]);
    staffRow = sRes.rows[0] || null;
  }
  if (!staffRow) {
    throw createPolicyError('Selected staff member was not found.', 404, 'STAFF_NOT_FOUND');
  }
  if (staffRow.is_active === false) {
    throw createPolicyError('Selected staff member is inactive.', 403, 'STAFF_INACTIVE');
  }

  if (serviceCategory) {
    const elig = staffCapabilityService.evaluateStaffEligibility({
      staff: staffRow,
      serviceCategoryId: categoryToCapabilityKey(serviceCategory),
    });
    if (!elig.eligible) {
      throw createPolicyError(elig.message || `Staff lacks capability for ${serviceCategory}.`, 403, 'STAFF_INELIGIBLE');
    }
  }

  const dateYmd = toIstYmd(scheduledDate);
  if (checkLeave && dateYmd) {
    const lrRes = await client.query(
      `SELECT id, leave_type_code, start_date, end_date
       FROM public.leave_requests
       WHERE staff_id = $1::uuid
         AND status = 'approved'
         AND start_date <= $2::date
         AND end_date >= $2::date
       LIMIT 1`,
      [staffRow.id, dateYmd]
    );
    if (lrRes.rows[0]) {
      throw createPolicyError(
        `${staffRow.name || 'Staff member'} is on approved leave on ${dateYmd}.`,
        409,
        'STAFF_ON_LEAVE'
      );
    }
  }

  if (checkOverlap && dateYmd && scheduledTime) {
    const reqStart = toMinutesFromTime(scheduledTime);
    if (reqStart !== null) {
      const reqDur = Math.max(15, Number(durationMinutes) || 60);
      const reqBufB = Math.max(0, Number(bufferBeforeMinutes) || 0);
      const reqBufA = Math.max(0, Number(bufferAfterMinutes) || 0);

      // 1) Check public.service_jobs
      const sjRes = await client.query(
        `SELECT j.id, j.scheduled_time,
                COALESCE(j.duration_minutes, s.duration_minutes, 60) AS dur_min,
                COALESCE(s.buffer_before_minutes, 0) AS buf_before,
                COALESCE(s.buffer_after_minutes, 0) AS buf_after,
                c.name AS customer_name,
                COALESCE(s.name, j.service_category) AS service_label
         FROM public.service_jobs j
         LEFT JOIN public.services s ON s.id = j.service_id
         LEFT JOIN public.customers c ON c.id = j.customer_id
         WHERE j.assigned_staff_id = $1::uuid
           AND j.scheduled_date = $2::date
           AND j.scheduled_time IS NOT NULL
           AND j.deleted_at IS NULL
           AND j.status = ANY($3::text[])
           AND ($4::uuid IS NULL OR j.id IS DISTINCT FROM $4::uuid)`,
        [staffRow.id, dateYmd, ACTIVE_JOB_STATUSES, excludeJobId || null]
      );

      for (const row of sjRes.rows || []) {
        const rStart = toMinutesFromTime(row.scheduled_time);
        if (rStart === null) continue;
        if (intervalsOverlapWithBuffers(
          reqStart, reqDur, reqBufB, reqBufA,
          rStart, Number(row.dur_min), Number(row.buf_before), Number(row.buf_after)
        )) {
          const rEnd = rStart + Math.max(15, Number(row.dur_min) || 60);
          throw createPolicyError(
            `${staffRow.name || 'Staff member'} already has an overlapping appointment (${row.service_label || 'Service'} for ${row.customer_name || 'customer'} from ${formatMinutes(rStart)}–${formatMinutes(rEnd)} IST).`,
            409,
            'STAFF_TIME_CONFLICT',
            { conflictSource: 'service_job', conflictId: row.id }
          );
        }
      }

      // 2) Check timed Solar AMC / contract visits in public.work_occurrences
      const woRes = await client.query(
        `SELECT wo.id, wo.scheduled_time, wo.contract_id,
                COALESCE(s.duration_minutes, 60) AS dur_min,
                COALESCE(s.buffer_before_minutes, 0) AS buf_before,
                COALESCE(s.buffer_after_minutes, 0) AS buf_after,
                c.name AS customer_name,
                COALESCE(s.name, 'Solar AMC Visit') AS service_label
         FROM public.work_occurrences wo
         LEFT JOIN public.contracts cnt ON cnt.id = wo.contract_id
         LEFT JOIN public.services s ON s.id = cnt.service_id
         LEFT JOIN public.customers c ON c.id = wo.customer_id
         WHERE wo.assigned_staff_id = $1::uuid
           AND wo.scheduled_date = $2::date
           AND wo.scheduled_time IS NOT NULL
           AND wo.work_status = ANY($3::text[])
           AND ($4::uuid IS NULL OR wo.id IS DISTINCT FROM $4::uuid)`,
        [staffRow.id, dateYmd, ACTIVE_OCC_STATUSES, excludeWorkOccurrenceId || null]
      );

      for (const row of woRes.rows || []) {
        const rStart = toMinutesFromTime(row.scheduled_time);
        if (rStart === null) continue;
        if (intervalsOverlapWithBuffers(
          reqStart, reqDur, reqBufB, reqBufA,
          rStart, Number(row.dur_min), Number(row.buf_before), Number(row.buf_after)
        )) {
          const rEnd = rStart + Math.max(15, Number(row.dur_min) || 60);
          throw createPolicyError(
            `${staffRow.name || 'Staff member'} already has an overlapping Solar AMC visit (${row.service_label} for ${row.customer_name || 'customer'} from ${formatMinutes(rStart)}–${formatMinutes(rEnd)} IST).`,
            409,
            'STAFF_TIME_CONFLICT',
            { conflictSource: 'work_occurrence', conflictId: row.id }
          );
        }
      }
    }
  }

  return staffRow;
}

/**
 * Full unified transactional guard:
 *   1. Resolves duration & buffers
 *   2. Acquires sorted advisory locks (area + staff)
 *   3. Checks operational calendar & area slot capacity (when timed & checkSlotCapacity)
 *   4. Checks staff eligibility, approved leave & cross-table overlap (when staffId provided)
 */
async function validateAndLockSchedule(client, {
  businessUnitId = null,
  cityId = null,
  zoneId = null,
  serviceId = null,
  serviceCategory = null,
  scheduledDate,
  scheduledTime = null,
  durationMinutes = null,
  staffId = null,
  excludeJobId = null,
  excludeWorkOccurrenceId = null,
  excludeReservationId = null,
  checkCalendar = true,
  checkSlotCapacity = true,
  checkLeave = true,
  checkOverlap = true,
  allowMissingDuration = false,
} = {}) {
  const dateYmd = toIstYmd(scheduledDate);
  if (!dateYmd || !/^\d{4}-\d{2}-\d{2}$/.test(dateYmd)) {
    throw createPolicyError('Valid scheduledDate (YYYY-MM-DD) is required.', 400, 'VALIDATION_ERROR');
  }

  const timing = await resolveServiceTiming(client, {
    serviceId,
    serviceCategory,
    fallbackDuration: Number(durationMinutes) || 60,
  });
  const effDur = Number(durationMinutes) || timing.durationMinutes || (allowMissingDuration ? timing.effectiveDurationMinutes : null);
  const hhmm = scheduledTime ? String(scheduledTime).slice(0, 5) : null;

  await acquireSchedulingLocks(client, {
    businessUnitId,
    cityId,
    zoneId,
    staffId,
    scheduledDate: dateYmd,
    lockArea: Boolean(hhmm && checkSlotCapacity),
  });

  if (hhmm && checkCalendar && checkSlotCapacity) {
    if (!effDur || effDur <= 0) {
      throw createPolicyError(
        'Service duration is not configured in the Service Catalogue.',
        409,
        'SERVICE_DURATION_NOT_CONFIGURED'
      );
    }
    const avail = await resolveScopedSlotAvailability(client, {
      businessUnitId,
      cityId,
      zoneId,
      dateStr: dateYmd,
      durationMinutes: effDur,
      bufferBeforeMinutes: timing.bufferBeforeMinutes,
      bufferAfterMinutes: timing.bufferAfterMinutes,
      excludeReservationId,
    });
    if (!avail.isOpen) {
      throw createPolicyError(
        `Date ${dateYmd} is closed for appointments (${avail.reason || 'operational closure'}).`,
        409,
        'CALENDAR_CLOSED'
      );
    }
    const matchedSlot = (avail.slots || []).find((s) => s.time === hhmm);
    if (!matchedSlot || !matchedSlot.available) {
      throw createPolicyError(
        `Selected slot ${hhmm} on ${dateYmd} is not available.`,
        409,
        'SLOT_UNAVAILABLE'
      );
    }
  } else if (checkCalendar) {
    // Even for untimed appointments, reject full-day closures / weekly offs when explicitly checking calendar
    const ohRes = await client.query(
      `SELECT * FROM public.operating_hours
       WHERE is_active = TRUE
         AND ($1::uuid IS NULL OR business_unit_id IS NULL OR business_unit_id = $1)
         AND ($2::uuid IS NULL OR city_id IS NULL OR city_id = $2)
         AND ($3::uuid IS NULL OR zone_id IS NULL OR zone_id = $3)
       ORDER BY (zone_id IS NOT NULL) DESC, (city_id IS NOT NULL) DESC, (business_unit_id IS NOT NULL) DESC, updated_at DESC
       LIMIT 1`,
      [businessUnitId, cityId, zoneId]
    );
    const effectiveOh = operationalCalendarService.resolveEffectiveOperatingConfig(ohRes.rows[0] || null);
    const clRes = await client.query(
      `SELECT * FROM public.operational_closures
       WHERE COALESCE(status, 'active') = 'active'
         AND ($1::uuid IS NULL OR business_unit_id IS NULL OR business_unit_id = $1)
         AND ($2::uuid IS NULL OR city_id IS NULL OR city_id = $2)
         AND ($3::uuid IS NULL OR zone_id IS NULL OR zone_id = $3)
         AND start_date <= $4::date AND end_date >= $4::date`,
      [businessUnitId, cityId, zoneId, dateYmd]
    );
    const dayRes = operationalCalendarService.resolveDayWindows({
      dateStr: dateYmd,
      config: effectiveOh,
      closures: clRes.rows,
    });
    if (!dayRes.isOpen) {
      throw createPolicyError(
        `Date ${dateYmd} is closed for appointments (${dayRes.reason || 'operational closure'}).`,
        409,
        'CALENDAR_CLOSED'
      );
    }
  }

  let staffRow = null;
  if (staffId) {
    staffRow = await assertStaffEligibleAndAvailable(client, {
      staffId,
      serviceCategory: timing.category || serviceCategory,
      scheduledDate: dateYmd,
      scheduledTime: hhmm,
      durationMinutes: effDur || 60,
      bufferBeforeMinutes: timing.bufferBeforeMinutes,
      bufferAfterMinutes: timing.bufferAfterMinutes,
      excludeJobId,
      excludeWorkOccurrenceId,
      checkLeave,
      checkOverlap,
    });
  }

  return {
    dateYmd,
    timeHhmm: hhmm,
    durationMinutes: effDur || timing.effectiveDurationMinutes,
    bufferBeforeMinutes: timing.bufferBeforeMinutes,
    bufferAfterMinutes: timing.bufferAfterMinutes,
    serviceCategory: timing.category || normalizeServiceCategory(serviceCategory),
    staffRow,
  };
}

async function createConfirmedSlotReservation(client, {
  businessUnitId = null,
  cityId = null,
  zoneId = null,
  bookingId = null,
  serviceId = null,
  scheduledDate,
  scheduledTime,
  durationMinutes = 60,
  bufferBeforeMinutes = 0,
  bufferAfterMinutes = 0,
  idempotencyKey = null,
} = {}) {
  const res = await client.query(
    `INSERT INTO public.slot_reservations (
       business_unit_id, city_id, zone_id, booking_id, slot_date, slot_time, duration_minutes,
       service_id, buffer_before_minutes, buffer_after_minutes,
       status, idempotency_key, expires_at, confirmed_at
     ) VALUES ($1, $2, $3, $4, $5::date, $6::time, $7, $8, $9, $10, 'confirmed', $11, CURRENT_TIMESTAMP + interval '365 days', CURRENT_TIMESTAMP)
     RETURNING *`,
    [
      businessUnitId || null,
      cityId || null,
      zoneId || null,
      bookingId || null,
      scheduledDate,
      scheduledTime,
      Math.max(15, Number(durationMinutes) || 60),
      serviceId || null,
      Math.max(0, Number(bufferBeforeMinutes) || 0),
      Math.max(0, Number(bufferAfterMinutes) || 0),
      idempotencyKey || null,
    ]
  );
  return res.rows[0];
}

async function releaseSlotReservation(client, slotReservationId) {
  if (!slotReservationId) return null;
  const res = await client.query(
    `UPDATE public.slot_reservations
     SET status = 'released'
     WHERE id = $1 AND status IN ('reserved', 'confirmed')
     RETURNING *`,
    [slotReservationId]
  );
  return res.rows[0] || null;
}

module.exports = {
  ACTIVE_JOB_STATUSES,
  ACTIVE_OCC_STATUSES,
  createPolicyError,
  toIstYmd,
  toMinutesFromTime,
  formatMinutes,
  normalizeServiceCategory,
  intervalsOverlapWithBuffers,
  resolveServiceTiming,
  acquireSchedulingLocks,
  resolveScopedSlotAvailability,
  assertStaffEligibleAndAvailable,
  validateAndLockSchedule,
  createConfirmedSlotReservation,
  releaseSlotReservation,
};
