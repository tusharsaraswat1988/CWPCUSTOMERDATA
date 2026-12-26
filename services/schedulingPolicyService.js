/**
 * Unified Scheduling Policy Service
 *
 * Single authoritative backend guard for timed appointments & staff scheduling:
 *   - Duration & buffer resolution from public.services (no silent 60m fallback for timed bookings)
 *   - Operating hours, weekly offs, special working days, holidays & partial closures (Asia/Kolkata IST)
 *   - Deterministic sorted PostgreSQL transaction advisory locks (area + sorted staffIds)
 *   - Area-level slot capacity verification (public.slot_reservations)
 *   - Unified cross-domain DB staff reservation sync (public.staff_time_reservations + btree_gist EXCLUDE)
 *   - Staff active status, BU/city/zone alignment, service capability, shift/weekly-off, leave,
 *     same-day-only attendance advisory, DCC route & temp cover awareness
 *   - Cross-table staff time overlap check across service_jobs, work_occurrences & staff_time_reservations
 *   - Deterministic ranked staff availability evaluator (available first + unavailable reasons)
 */
'use strict';

const operationalCalendarService = require('./operationalCalendarService');
const slotCapacityService = require('./slotCapacityService');
const staffCapabilityService = require('./staffCapabilityService');

let workforceScheduleResolver = null;
try {
  workforceScheduleResolver = require('./workforceScheduleResolver');
} catch (_) {}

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
  if (val instanceof Date) return operationalCalendarService.formatIstDate(val);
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
  const wrapped = ((Math.round(total) % 1440) + 1440) % 1440;
  const h = Math.floor(wrapped / 60);
  const m = wrapped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/**
 * Convert an IST calendar date (YYYY-MM-DD) + local time (HH:MM) into exact UTC ISO timestamps
 * with setup/cleanup buffers included, handling cross-midnight intervals cleanly.
 */
function computeOccupiedWindowUtc({
  scheduledDate,
  scheduledTime,
  durationMinutes,
  bufferBeforeMinutes = 0,
  bufferAfterMinutes = 0,
} = {}) {
  const dateYmd = toIstYmd(scheduledDate);
  const startMin = toMinutesFromTime(scheduledTime);
  if (!dateYmd || startMin === null) return null;
  const dur = Number(durationMinutes);
  if (!Number.isFinite(dur) || dur <= 0) return null;
  const bufB = Math.max(0, Number(bufferBeforeMinutes) || 0);
  const bufA = Math.max(0, Number(bufferAfterMinutes) || 0);

  const hh = String(Math.floor(startMin / 60)).padStart(2, '0');
  const mm = String(startMin % 60).padStart(2, '0');
  const baseMs = Date.parse(`${dateYmd}T${hh}:${mm}:00+05:30`);
  if (!Number.isFinite(baseMs)) return null;

  const schedStart = new Date(baseMs);
  const schedEnd = new Date(baseMs + dur * 60000);
  const occStart = new Date(baseMs - bufB * 60000);
  const occEnd = new Date(baseMs + (dur + bufA) * 60000);
  return {
    dateYmd,
    scheduledStartAt: schedStart.toISOString(),
    scheduledEndAt: schedEnd.toISOString(),
    occupiedStartAt: occStart.toISOString(),
    occupiedEndAt: occEnd.toISOString(),
    bufferBeforeMinutes: bufB,
    bufferAfterMinutes: bufA,
  };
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
      `SELECT id, name, category, duration_minutes, buffer_before_minutes, buffer_after_minutes,
              required_team_size, required_skills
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
        requiredTeamSize: row.required_team_size ? Number(row.required_team_size) : 1,
        requiredSkills: Array.isArray(row.required_skills) ? row.required_skills : [],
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
    requiredTeamSize: 1,
    requiredSkills: [],
  };
}

/**
 * Deterministic sorted transaction advisory locks for area + single/multi-staff scheduling.
 */
async function acquireSchedulingLocks(client, {
  businessUnitId = null,
  cityId = null,
  zoneId = null,
  staffId = null,
  staffIds = [],
  scheduledDate,
  lockArea = true,
} = {}) {
  const dateYmd = toIstYmd(scheduledDate);
  if (!dateYmd) return;
  const keys = new Set();
  if (lockArea) {
    keys.add(`slot:${businessUnitId || ''}:${cityId || ''}:${zoneId || ''}:${dateYmd}`);
  }
  const allStaff = [staffId, ...(Array.isArray(staffIds) ? staffIds : [])].filter((x) => x && UUID_RE.test(String(x)));
  for (const sid of allStaff) {
    keys.add(`staff:${sid}:${dateYmd}`);
  }
  for (const key of Array.from(keys).sort()) {
    await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [key]);
  }
}

/**
 * Synchronize a single active reservation in public.staff_time_reservations (DB-level
 * btree_gist EXCLUDE guard across service_jobs, work_occurrences & DCC route cover).
 */
async function syncStaffTimeReservation(client, {
  staffId,
  sourceType,
  sourceId,
  bookingId = null,
  businessUnitId = null,
  cityId = null,
  zoneId = null,
  scheduledDate,
  scheduledTime,
  durationMinutes,
  bufferBeforeMinutes = 0,
  bufferAfterMinutes = 0,
  status = 'confirmed',
} = {}) {
  if (!staffId || !sourceType || !sourceId || !UUID_RE.test(String(sourceId))) return null;
  if (!scheduledDate || !scheduledTime || !durationMinutes) return null;
  const win = computeOccupiedWindowUtc({
    scheduledDate,
    scheduledTime,
    durationMinutes,
    bufferBeforeMinutes,
    bufferAfterMinutes,
  });
  if (!win) return null;

  try {
    const res = await client.query(
      `INSERT INTO public.staff_time_reservations (
         staff_id, source_type, source_id, booking_id,
         business_unit_id, city_id, zone_id, service_date,
         occupied_start_at, occupied_end_at,
         buffer_before_minutes, buffer_after_minutes, status, updated_at
       ) VALUES ($1::uuid, $2, $3::uuid, $4::uuid, $5::uuid, $6::uuid, $7::uuid, $8::date, $9::timestamptz, $10::timestamptz, $11, $12, $13, CURRENT_TIMESTAMP)
       ON CONFLICT (source_type, source_id) DO UPDATE SET
         staff_id = EXCLUDED.staff_id,
         booking_id = COALESCE(EXCLUDED.booking_id, public.staff_time_reservations.booking_id),
         business_unit_id = EXCLUDED.business_unit_id,
         city_id = EXCLUDED.city_id,
         zone_id = EXCLUDED.zone_id,
         service_date = EXCLUDED.service_date,
         occupied_start_at = EXCLUDED.occupied_start_at,
         occupied_end_at = EXCLUDED.occupied_end_at,
         buffer_before_minutes = EXCLUDED.buffer_before_minutes,
         buffer_after_minutes = EXCLUDED.buffer_after_minutes,
         status = EXCLUDED.status,
         updated_at = CURRENT_TIMESTAMP
       RETURNING *`,
      [
        staffId, sourceType, sourceId, bookingId || null,
        businessUnitId || null, cityId || null, zoneId || null, win.dateYmd,
        win.occupiedStartAt, win.occupiedEndAt,
        win.bufferBeforeMinutes, win.bufferAfterMinutes, status,
      ]
    );
    return res.rows[0] || null;
  } catch (err) {
    if (err.code === '23P01') {
      throw createPolicyError(
        `Staff member already has an overlapping scheduled commitment on ${win.dateYmd}.`,
        409,
        'STAFF_TIME_CONFLICT',
        { conflictSource: 'staff_time_reservations' }
      );
    }
    if (err.code === '42P01') return null; // pre-111 tolerance
    throw err;
  }
}

async function releaseStaffTimeReservation(client, { sourceType, sourceId, status = 'released' } = {}) {
  if (!sourceType || !sourceId || !UUID_RE.test(String(sourceId))) return null;
  const safeStatus = ['released', 'cancelled', 'completed'].includes(status) ? status : 'released';
  try {
    const res = await client.query(
      `UPDATE public.staff_time_reservations
       SET status = $3, updated_at = CURRENT_TIMESTAMP
       WHERE source_type = $1 AND source_id = $2::uuid
         AND status IN ('reserved', 'confirmed', 'in_progress')
       RETURNING *`,
      [sourceType, sourceId, safeStatus]
    );
    return res.rows[0] || null;
  } catch (err) {
    if (err.code === '42P01') return null;
    throw err;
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
  const [clRes, resRes] = [
    await client.query(
      `SELECT * FROM public.operational_closures
       WHERE COALESCE(status, 'active') = 'active'
         AND ($1::uuid IS NULL OR business_unit_id IS NULL OR business_unit_id = $1)
         AND ($2::uuid IS NULL OR city_id IS NULL OR city_id = $2)
         AND ($3::uuid IS NULL OR zone_id IS NULL OR zone_id = $3)
         AND start_date <= $4::date AND end_date >= $4::date`,
      [businessUnitId, cityId, zoneId, dateStr]
    ),
    await client.query(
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
  ];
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

/**
 * Inspect DCC route & temporary cover commitments for a staff member on a date.
 * Does NOT fabricate stop-level timestamps — returns route-level window warning/conflict.
 */
async function checkDccRouteCommitment(client, staffId, dateYmd) {
  if (!staffId || !dateYmd) return { hasDccRoute: false, hasTempCover: false, routes: [], covers: [] };
  const routesRes = await client.query(
    `SELECT id, COALESCE(name, route_name, route_code) AS route_label
     FROM public.routes
     WHERE is_active = TRUE
       AND (staff_id = $1::uuid OR assigned_staff_id = $1::uuid)
     LIMIT 5`,
    [staffId]
  ).catch(() => ({ rows: [] }));
  const coversRes = await client.query(
    `SELECT t.id, t.route_id, COALESCE(r.name, r.route_name, r.route_code) AS route_label
     FROM public.route_temp_assignments t
     LEFT JOIN public.routes r ON r.id = t.route_id
     WHERE t.is_active = TRUE
       AND t.cover_staff_id = $1::uuid
       AND t.start_date <= $2::date
       AND t.end_date >= $2::date
     LIMIT 5`,
    [staffId, dateYmd]
  ).catch(() => ({ rows: [] }));
  return {
    hasDccRoute: routesRes.rows.length > 0,
    hasTempCover: coversRes.rows.length > 0,
    routes: routesRes.rows,
    covers: coversRes.rows,
  };
}

/**
 * Checks a single staff member's eligibility & availability without throwing (used by
 * both assertStaffEligibleAndAvailable and ranked staff availability API).
 */
async function evaluateSingleStaffCandidate(client, {
  staffRow,
  serviceCategory = null,
  businessUnitId = null,
  cityId = null,
  zoneId = null,
  scheduledDate,
  scheduledTime = null,
  durationMinutes = null,
  bufferBeforeMinutes = 0,
  bufferAfterMinutes = 0,
  excludeJobId = null,
  excludeWorkOccurrenceId = null,
  checkLeave = true,
  checkOverlap = true,
  checkOrgScope = true,
  checkShift = true,
  checkDccWorkload = true,
} = {}) {
  const reasons = [];
  const warnings = [];
  let blockingCode = null;
  const dateYmd = toIstYmd(scheduledDate);
  const todayIst = operationalCalendarService.formatIstDate();

  if (!staffRow || staffRow.is_active === false || staffRow.deleted_at) {
    return {
      staffId: staffRow?.id || null,
      name: staffRow?.name || null,
      available: false,
      eligible: false,
      blockingCode: 'STAFF_INACTIVE',
      reasons: ['Staff member is inactive.'],
      warnings,
      workloadCount: 0,
      rankScore: -1000,
    };
  }

  // 1. Organizational alignment (BU / City / Zone)
  if (checkOrgScope) {
    if (businessUnitId && staffRow.business_unit_id && String(staffRow.business_unit_id) !== String(businessUnitId)) {
      blockingCode = blockingCode || 'STAFF_OUTSIDE_BU';
      reasons.push('Assigned to a different business unit.');
    }
    if (cityId && staffRow.city_id && String(staffRow.city_id) !== String(cityId)) {
      blockingCode = blockingCode || 'STAFF_OUTSIDE_CITY';
      reasons.push('Assigned to a different city.');
    }
    if (zoneId && staffRow.zone_id && String(staffRow.zone_id) !== String(zoneId)) {
      const allowedZones = Array.isArray(staffRow.allowed_zones) ? staffRow.allowed_zones.map(String) : [];
      if (!allowedZones.includes(String(zoneId))) {
        warnings.push('Outside staff member primary zone.');
      }
    }
  }

  // 2. Service capability check
  if (serviceCategory) {
    const elig = staffCapabilityService.evaluateStaffEligibility({
      staff: staffRow,
      serviceCategoryId: categoryToCapabilityKey(serviceCategory),
    });
    if (!elig.eligible) {
      blockingCode = blockingCode || 'STAFF_CAPABILITY_MISMATCH';
      reasons.push(elig.message || `Not qualified for ${serviceCategory}.`);
    }
  }

  // 3. Approved leave
  if (checkLeave && dateYmd) {
    const lrRes = await client.query(
      `SELECT id, leave_type_code FROM public.leave_requests
       WHERE staff_id = $1::uuid AND status = 'approved'
         AND start_date <= $2::date AND end_date >= $2::date LIMIT 1`,
      [staffRow.id, dateYmd]
    );
    if (lrRes.rows[0]) {
      blockingCode = blockingCode || 'STAFF_ON_LEAVE';
      reasons.push(`On approved leave on ${dateYmd}.`);
    }
  }

  // 4. Shift & weekly-off awareness (never requires future attendance check-in!)
  if (checkShift && dateYmd && workforceScheduleResolver && typeof workforceScheduleResolver.resolveStaffDaySchedule === 'function') {
    const daySched = await workforceScheduleResolver.resolveStaffDaySchedule(client, staffRow.id, dateYmd).catch(() => null);
    if (daySched) {
      if (daySched.isWeeklyOff) {
        blockingCode = blockingCode || 'STAFF_WEEKLY_OFF';
        reasons.push(`Scheduled weekly off on ${dateYmd}.`);
      } else if (scheduledTime && daySched.shiftStartTime && daySched.shiftEndTime) {
        const sMin = toMinutesFromTime(daySched.shiftStartTime);
        const eMin = toMinutesFromTime(daySched.shiftEndTime);
        const rStart = toMinutesFromTime(scheduledTime);
        const rDur = Math.max(15, Number(durationMinutes) || 60);
        if (sMin !== null && eMin !== null && rStart !== null && (rStart < sMin || (rStart + rDur) > eMin)) {
          blockingCode = blockingCode || 'STAFF_OUTSIDE_SHIFT';
          reasons.push(`Outside assigned shift (${String(daySched.shiftStartTime).slice(0, 5)}–${String(daySched.shiftEndTime).slice(0, 5)} IST).`);
        }
      }
    }
  } else if (checkShift && scheduledTime && staffRow.shift_start_time && staffRow.shift_end_time) {
    const sMin = toMinutesFromTime(staffRow.shift_start_time);
    const eMin = toMinutesFromTime(staffRow.shift_end_time);
    const rStart = toMinutesFromTime(scheduledTime);
    const rDur = Math.max(15, Number(durationMinutes) || 60);
    if (sMin !== null && eMin !== null && rStart !== null && (rStart < sMin || (rStart + rDur) > eMin)) {
      blockingCode = blockingCode || 'STAFF_OUTSIDE_SHIFT';
      reasons.push(`Outside assigned shift (${String(staffRow.shift_start_time).slice(0, 5)}–${String(staffRow.shift_end_time).slice(0, 5)} IST).`);
    }
  }

  // 5. Same-day attendance advisory (ONLY advisory — never infer absent solely from missing punch,
  // and NEVER check attendance for future dates!)
  if (dateYmd && dateYmd === todayIst) {
    const attRes = await client.query(
      `SELECT status, check_in_time, check_out_time FROM public.staff_attendance_logs
       WHERE staff_id = $1::uuid AND attendance_date = $2::date LIMIT 1`,
      [staffRow.id, dateYmd]
    ).catch(() => ({ rows: [] }));
    const att = attRes.rows[0] || null;
    if (att && String(att.status).toLowerCase() === 'absent') {
      warnings.push('Marked absent in today\'s attendance log.');
    } else if (!att) {
      warnings.push('Same-day attendance check-in not yet recorded (verify before immediate dispatch).');
    }
  }

  // 6. Existing workload & cross-table overlap check (service_jobs + work_occurrences + staff_time_reservations)
  let workloadCount = 0;
  let conflictSource = null;
  let conflictId = null;

  if (dateYmd) {
    const sjRes = await client.query(
      `SELECT j.id, j.scheduled_time, j.status,
              COALESCE(j.duration_minutes, s.duration_minutes, 60) AS dur_min,
              COALESCE(j.buffer_before_minutes, s.buffer_before_minutes, 0) AS buf_before,
              COALESCE(j.buffer_after_minutes, s.buffer_after_minutes, 0) AS buf_after,
              c.name AS customer_name,
              COALESCE(s.name, j.service_category) AS service_label
       FROM public.service_jobs j
       LEFT JOIN public.services s ON s.id = j.service_id
       LEFT JOIN public.customers c ON c.id = j.customer_id
       WHERE j.assigned_staff_id = $1::uuid
         AND j.scheduled_date = $2::date
         AND j.deleted_at IS NULL
         AND j.status = ANY($3::text[])
         AND ($4::uuid IS NULL OR j.id IS DISTINCT FROM $4::uuid)`,
      [staffRow.id, dateYmd, ACTIVE_JOB_STATUSES, excludeJobId || null]
    );
    workloadCount += sjRes.rows.length;

    const woRes = await client.query(
      `SELECT wo.id, wo.scheduled_time, wo.contract_id,
              COALESCE(wo.duration_minutes, s.duration_minutes, 60) AS dur_min,
              COALESCE(wo.buffer_before_minutes, s.buffer_before_minutes, 0) AS buf_before,
              COALESCE(wo.buffer_after_minutes, s.buffer_after_minutes, 0) AS buf_after,
              c.name AS customer_name,
              COALESCE(s.name, 'Solar AMC Visit') AS service_label
       FROM public.work_occurrences wo
       LEFT JOIN public.contracts cnt ON cnt.id = wo.contract_id
       LEFT JOIN public.services s ON s.id = cnt.service_id
       LEFT JOIN public.customers c ON c.id = wo.customer_id
       WHERE wo.assigned_staff_id = $1::uuid
         AND wo.scheduled_date = $2::date
         AND wo.work_status = ANY($3::text[])
         AND ($4::uuid IS NULL OR wo.id IS DISTINCT FROM $4::uuid)`,
      [staffRow.id, dateYmd, ACTIVE_OCC_STATUSES, excludeWorkOccurrenceId || null]
    );
    workloadCount += woRes.rows.length;

    if (checkOverlap && scheduledTime) {
      const reqStart = toMinutesFromTime(scheduledTime);
      const reqDur = Math.max(15, Number(durationMinutes) || 60);
      const reqBufB = Math.max(0, Number(bufferBeforeMinutes) || 0);
      const reqBufA = Math.max(0, Number(bufferAfterMinutes) || 0);

      if (reqStart !== null) {
        for (const row of sjRes.rows) {
          const rStart = toMinutesFromTime(row.scheduled_time);
          if (rStart === null) continue;
          if (intervalsOverlapWithBuffers(reqStart, reqDur, reqBufB, reqBufA, rStart, Number(row.dur_min), Number(row.buf_before), Number(row.buf_after))) {
            const rEnd = rStart + Math.max(15, Number(row.dur_min) || 60);
            blockingCode = blockingCode || 'STAFF_TIME_CONFLICT';
            conflictSource = 'service_job';
            conflictId = row.id;
            reasons.push(`Overlaps service job (${row.service_label || 'Service'} for ${row.customer_name || 'customer'}, ${formatMinutes(rStart)}–${formatMinutes(rEnd)} IST).`);
            break;
          }
        }
        if (!conflictSource) {
          for (const row of woRes.rows) {
            const rStart = toMinutesFromTime(row.scheduled_time);
            if (rStart === null) continue;
            if (intervalsOverlapWithBuffers(reqStart, reqDur, reqBufB, reqBufA, rStart, Number(row.dur_min), Number(row.buf_before), Number(row.buf_after))) {
              const rEnd = rStart + Math.max(15, Number(row.dur_min) || 60);
              blockingCode = blockingCode || 'STAFF_TIME_CONFLICT';
              conflictSource = 'work_occurrence';
              conflictId = row.id;
              reasons.push(`Overlaps Solar AMC visit (${row.service_label} for ${row.customer_name || 'customer'}, ${formatMinutes(rStart)}–${formatMinutes(rEnd)} IST).`);
              break;
            }
          }
        }
      }
    }

    // Check max_daily_jobs cap when configured
    if (staffRow.max_daily_jobs && Number(staffRow.max_daily_jobs) > 0 && workloadCount >= Number(staffRow.max_daily_jobs)) {
      blockingCode = blockingCode || 'STAFF_WORKLOAD_LIMIT';
      reasons.push(`Daily job limit reached (${workloadCount}/${staffRow.max_daily_jobs}).`);
    }
  }

  // 7. DCC route & temp cover workload awareness (never fabricates stop-level timestamps!)
  let dccInfo = { hasDccRoute: false, hasTempCover: false, routes: [], covers: [] };
  if (checkDccWorkload && dateYmd) {
    dccInfo = await checkDccRouteCommitment(client, staffRow.id, dateYmd);
    if (dccInfo.hasTempCover) {
      warnings.push(`Covering DCC route (${dccInfo.covers.map((c) => c.route_label || 'Route').join(', ')}) on ${dateYmd}; confirm timing window.`);
    } else if (dccInfo.hasDccRoute) {
      warnings.push(`Assigned to active DCC route (${dccInfo.routes.map((r) => r.route_label || 'Route').join(', ')}); verify route completion window before timed assignment.`);
    }
  }

  const available = !blockingCode;
  const sameZone = Boolean(zoneId && staffRow.zone_id && String(staffRow.zone_id) === String(zoneId));
  const rankScore =
    (available ? 1000 : 0) +
    (sameZone ? 100 : 0) +
    ((!dccInfo.hasDccRoute && !dccInfo.hasTempCover) ? 30 : 0) -
    workloadCount * 10 -
    warnings.length * 2;

  return {
    staffId: staffRow.id,
    staffCode: staffRow.staff_code || null,
    name: staffRow.name || 'Staff Member',
    zoneId: staffRow.zone_id || null,
    cityId: staffRow.city_id || null,
    businessUnitId: staffRow.business_unit_id || null,
    available,
    eligible: blockingCode !== 'STAFF_CAPABILITY_MISMATCH' && blockingCode !== 'STAFF_INACTIVE',
    blockingCode,
    reasons,
    warnings,
    workloadCount,
    dccAssigned: dccInfo.hasDccRoute || dccInfo.hasTempCover,
    dccRoutes: [...dccInfo.routes.map((r) => r.route_label), ...dccInfo.covers.map((c) => `${c.route_label} (cover)`)].filter(Boolean),
    conflictSource,
    conflictId,
    rankScore,
  };
}

async function assertStaffEligibleAndAvailable(client, opts = {}) {
  const { staffId } = opts;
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

  const evalRes = await evaluateSingleStaffCandidate(client, { ...opts, staffRow });
  if (!evalRes.available) {
    const statusMap = {
      STAFF_INACTIVE: 403,
      STAFF_CAPABILITY_MISMATCH: 403,
      STAFF_OUTSIDE_BU: 403,
      STAFF_OUTSIDE_CITY: 403,
      STAFF_ON_LEAVE: 409,
      STAFF_WEEKLY_OFF: 409,
      STAFF_OUTSIDE_SHIFT: 409,
      STAFF_TIME_CONFLICT: 409,
      STAFF_WORKLOAD_LIMIT: 409,
    };
    throw createPolicyError(
      evalRes.reasons[0] || `${staffRow.name || 'Staff member'} is unavailable.`,
      statusMap[evalRes.blockingCode] || 409,
      evalRes.blockingCode || 'STAFF_UNAVAILABLE',
      { conflictSource: evalRes.conflictSource, conflictId: evalRes.conflictId }
    );
  }
  return staffRow;
}

/**
 * List ALL active staff ranked deterministically (available first, then unavailable with exact reasons).
 */
async function listRankedStaffAvailability(client, opts = {}) {
  const params = [];
  const where = [`s.deleted_at IS NULL`, `s.is_active = TRUE`];
  if (opts.businessUnitId) {
    params.push(opts.businessUnitId);
    where.push(`(s.business_unit_id IS NULL OR s.business_unit_id = $${params.length}::uuid)`);
  }
  if (opts.cityId) {
    params.push(opts.cityId);
    where.push(`(s.city_id IS NULL OR s.city_id = $${params.length}::uuid)`);
  }
  const staffRes = await client.query(
    `SELECT s.* FROM public.staff s WHERE ${where.join(' AND ')} ORDER BY s.name ASC`,
    params
  );
  const candidates = [];
  for (const row of staffRes.rows) {
    candidates.push(await evaluateSingleStaffCandidate(client, { ...opts, staffRow: row }));
  }
  candidates.sort((a, b) => (b.rankScore - a.rankScore) || String(a.name).localeCompare(String(b.name)));
  return {
    staff: candidates,
    availableCount: candidates.filter((c) => c.available).length,
    unavailableCount: candidates.filter((c) => !c.available).length,
  };
}

/**
 * Full unified transactional guard:
 *   1. Resolves duration & buffers (refuses missing duration when timed & !allowMissingDuration)
 *   2. Acquires sorted advisory locks (area + staff)
 *   3. Checks operational calendar & area slot capacity
 *   4. Checks staff eligibility, org alignment, shift, weekly off, leave & cross-table overlap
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
  staffIds = [],
  excludeJobId = null,
  excludeWorkOccurrenceId = null,
  excludeReservationId = null,
  checkCalendar = true,
  checkSlotCapacity = true,
  checkLeave = true,
  checkOverlap = true,
  checkOrgScope = true,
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
    staffIds,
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
      businessUnitId,
      cityId,
      zoneId,
      scheduledDate: dateYmd,
      scheduledTime: hhmm,
      durationMinutes: effDur || 60,
      bufferBeforeMinutes: timing.bufferBeforeMinutes,
      bufferAfterMinutes: timing.bufferAfterMinutes,
      excludeJobId,
      excludeWorkOccurrenceId,
      checkLeave,
      checkOverlap,
      checkOrgScope,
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
  staffId = null,
  sourceType = null,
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
       service_id, buffer_before_minutes, buffer_after_minutes, staff_id, source_type,
       status, idempotency_key, expires_at, confirmed_at
     ) VALUES ($1, $2, $3, $4, $5::date, $6::time, $7, $8, $9, $10, $11, $12, 'confirmed', $13, CURRENT_TIMESTAMP + interval '365 days', CURRENT_TIMESTAMP)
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
      staffId || null,
      sourceType || null,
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
  computeOccupiedWindowUtc,
  normalizeServiceCategory,
  intervalsOverlapWithBuffers,
  resolveServiceTiming,
  acquireSchedulingLocks,
  syncStaffTimeReservation,
  releaseStaffTimeReservation,
  resolveScopedSlotAvailability,
  checkDccRouteCommitment,
  evaluateSingleStaffCandidate,
  assertStaffEligibleAndAvailable,
  listRankedStaffAvailability,
  validateAndLockSchedule,
  createConfirmedSlotReservation,
  releaseSlotReservation,
};
