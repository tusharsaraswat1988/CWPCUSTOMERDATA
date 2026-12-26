/**
 * Entitlement Eligibility & Service Visit Lifecycle Engine (Workstream 03)
 *
 * Connects purchased entitlements (booking_consumables), Workstream 01 service durations,
 * Workstream 02 operating calendar & slot capacity, and service_jobs lifecycle:
 * Eligible -> Reserved -> Scheduled -> Started -> Completed -> Consumed
 * plus controlled Cancellation and Rescheduling.
 */
'use strict';

const operationalCalendarService = require('./operationalCalendarService');
const slotCapacityService = require('./slotCapacityService');
const schedulingPolicyService = require('./schedulingPolicyService');
const { createCatalogueEntitlementsPgRepo } = require('../db/repositories/catalogueEntitlementsPgRepo');

function toDateStr(val) {
  if (!val) return null;
  if (val instanceof Date) return operationalCalendarService.formatIstDate(val);
  return String(val).slice(0, 10);
}

function evaluateEntitlementEligibility({
  consumable,
  service,
  targetDateStr = operationalCalendarService.formatIstDate(),
  existingVisits = []
}) {
  if (!consumable) {
    return { status: 'service_not_in_package', eligible: false, availableQty: 0, reason: 'Service is not included in this booking package' };
  }

  const totalQty = Number(consumable.total_qty || 0);
  const reservedQty = Number(consumable.reserved_qty || 0);
  const consumedQty = Number(consumable.consumed_qty || 0);
  const availableQty = Math.max(0, totalQty - reservedQty - consumedQty);

  const validFrom = toDateStr(consumable.valid_from);
  const validUntil = toDateStr(consumable.valid_until);

  if (validFrom && targetDateStr < validFrom) {
    return { status: 'not_yet_valid', eligible: false, availableQty, reason: `Entitlement valid from ${validFrom}` };
  }
  if (validUntil && targetDateStr > validUntil) {
    return { status: 'expired', eligible: false, availableQty, reason: `Entitlement expired on ${validUntil}` };
  }
  if (totalQty - consumedQty <= 0 || consumable.status === 'exhausted') {
    return { status: 'exhausted', eligible: false, availableQty: 0, reason: 'All purchased visits have been consumed' };
  }
  if (availableQty <= 0) {
    return { status: 'fully_reserved', eligible: false, availableQty: 0, reason: 'All remaining visits are currently reserved by scheduled visits' };
  }
  if (!service || !service.duration_minutes || Number(service.duration_minutes) <= 0) {
    return { status: 'duration_not_configured', eligible: false, availableQty, reason: 'Service duration is not configured in Service Catalogue' };
  }

  const cadence = String(consumable.cadence_mode || '').toLowerCase();
  const freq = String(consumable.frequency || '').toLowerCase();
  const activeSameDay = (existingVisits || []).some(
    (v) => String(v.consumable_id) === String(consumable.id) &&
      toDateStr(v.scheduled_date) === targetDateStr &&
      !['cancelled', 'missed'].includes(String(v.status || '').toLowerCase())
  );
  if ((cadence === 'daily' || freq === 'daily') && activeSameDay) {
    return { status: 'frequency_limit_reached', eligible: false, availableQty, reason: `A daily visit is already scheduled for ${targetDateStr}` };
  }

  const nextDue = toDateStr(consumable.next_due_date);
  const isScheduledCadence = cadence === 'cadence_scheduled' ||
    ['weekly', 'biweekly', 'monthly', 'quarterly', 'semi_annual', 'annual'].includes(freq);
  if (nextDue && targetDateStr < nextDue && isScheduledCadence) {
    return { status: 'frequency_limit_reached', eligible: false, availableQty, reason: `Next eligible date is ${nextDue}` };
  }

  return { status: 'eligible', eligible: true, availableQty, reason: 'Eligible for scheduling' };
}

async function getBookingEntitlementSummary(db, bookingId, targetDateStr = operationalCalendarService.formatIstDate()) {
  const bRes = await db.query(
    `SELECT b.*, c.name AS customer_name, c.phone AS customer_phone,
            p.name AS package_name, p.validity_days AS package_validity_days,
            v.registration_no AS vehicle_reg, v.car_model AS vehicle_model, v.seater_type
     FROM public.bookings b
     JOIN public.customers c ON c.id = b.customer_id
     LEFT JOIN public.packages p ON p.id = b.package_id
     LEFT JOIN public.vehicles v ON v.id = b.vehicle_id
     WHERE b.id = $1 LIMIT 1`,
    [bookingId]
  );
  const booking = bRes.rows[0];
  if (!booking) {
    const err = new Error('Booking not found');
    err.statusCode = 404;
    throw err;
  }

  const [consRes, visitsRes] = await Promise.all([
    db.query(
      `SELECT bc.*, s.name AS service_name, s.category AS service_cat,
              s.duration_minutes, s.buffer_before_minutes, s.buffer_after_minutes,
              s.required_team_size, s.required_skills
       FROM public.booking_consumables bc
       JOIN public.services s ON s.id = bc.service_id
       WHERE bc.booking_id = $1
       ORDER BY bc.created_at ASC`,
      [bookingId]
    ),
    db.query(
      `SELECT * FROM public.service_jobs WHERE booking_id = $1 AND deleted_at IS NULL ORDER BY created_at DESC`,
      [bookingId]
    )
  ]);

  const entitlements = consRes.rows.map((row) => {
    const evalRes = evaluateEntitlementEligibility({
      consumable: row,
      service: row,
      targetDateStr,
      existingVisits: visitsRes.rows
    });
    return {
      ...row,
      total_qty: Number(row.total_qty),
      reserved_qty: Number(row.reserved_qty),
      consumed_qty: Number(row.consumed_qty),
      available_qty: evalRes.availableQty,
      eligibility_status: evalRes.status,
      eligible: evalRes.eligible,
      eligibility_reason: evalRes.reason
    };
  });

  return { booking, entitlements, visits: visitsRes.rows };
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
}) {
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

async function scheduleServiceVisit(db, {
  bookingId,
  consumableId,
  scheduledDate,
  scheduledTime,
  staffId = null,
  notes = null,
  idempotencyKey = null,
  actor = 'admin'
}) {
  const pool = db.getPool ? db.getPool() : db;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    if (idempotencyKey) {
      const dup = await client.query(`SELECT * FROM public.service_jobs WHERE idempotency_key = $1 LIMIT 1`, [idempotencyKey]);
      if (dup.rows[0]) {
        await client.query('COMMIT');
        return { idempotentReplay: true, visit: dup.rows[0] };
      }
    }

    const bcRes = await client.query(
      `SELECT bc.*, b.customer_id,
              COALESCE(b.business_unit_id, c.business_unit_id) AS business_unit_id,
              COALESCE(sl.city_id, z.city_id) AS city_id,
              sl.zone_id AS zone_id,
              b.location_id, b.asset_type, b.vehicle_id, b.solar_id,
              s.duration_minutes, s.buffer_before_minutes, s.buffer_after_minutes
       FROM public.booking_consumables bc
       JOIN public.bookings b ON b.id = bc.booking_id
       JOIN public.services s ON s.id = bc.service_id
       LEFT JOIN public.service_locations sl
         ON sl.id = b.location_id AND sl.customer_id = b.customer_id
       LEFT JOIN public.zones z ON z.id = sl.zone_id
       LEFT JOIN public.cities c ON c.id = COALESCE(sl.city_id, z.city_id)
       WHERE bc.id = $1 AND bc.booking_id = $2
       FOR UPDATE OF bc`,
      [consumableId, bookingId]
    );
    const bc = bcRes.rows[0];
    if (!bc) {
      const err = new Error('Entitlement not found for this booking');
      err.statusCode = 404;
      throw err;
    }

    const existingVisits = await client.query(
      `SELECT * FROM public.service_jobs WHERE booking_id = $1 AND deleted_at IS NULL`,
      [bookingId]
    );
    const evalRes = evaluateEntitlementEligibility({
      consumable: bc,
      service: bc,
      targetDateStr: scheduledDate,
      existingVisits: existingVisits.rows
    });
    if (!evalRes.eligible) {
      const err = new Error(evalRes.reason);
      err.statusCode = 409;
      err.code = evalRes.status.toUpperCase();
      throw err;
    }

    // Unified scheduling policy: area + staff advisory locks, calendar, closures, slot capacity,
    // staff active/capability, approved leave & cross-table overlap (service_jobs + work_occurrences)
    const policyRes = await schedulingPolicyService.validateAndLockSchedule(client, {
      businessUnitId: bc.business_unit_id || null,
      cityId: bc.city_id || null,
      zoneId: bc.zone_id || null,
      serviceId: bc.service_id,
      serviceCategory: bc.service_category,
      scheduledDate,
      scheduledTime,
      durationMinutes: bc.duration_minutes,
      staffId: staffId || null,
      checkCalendar: true,
      checkSlotCapacity: true,
      checkLeave: true,
      checkOverlap: true,
    });
    const resolvedStaffId = policyRes.staffRow ? policyRes.staffRow.id : null;

    const slotResRow = await schedulingPolicyService.createConfirmedSlotReservation(client, {
      businessUnitId: bc.business_unit_id || null,
      cityId: bc.city_id || null,
      zoneId: bc.zone_id || null,
      bookingId,
      serviceId: bc.service_id,
      scheduledDate: policyRes.dateYmd,
      scheduledTime: policyRes.timeHhmm,
      durationMinutes: policyRes.durationMinutes,
      bufferBeforeMinutes: policyRes.bufferBeforeMinutes,
      bufferAfterMinutes: policyRes.bufferAfterMinutes,
      idempotencyKey: idempotencyKey ? `slot:${idempotencyKey}` : null,
    });

    await client.query(
      `UPDATE public.booking_consumables
       SET reserved_qty = reserved_qty + 1, updated_at = CURRENT_TIMESTAMP
       WHERE id = $1`,
      [consumableId]
    );

    const initialVisitStatus = resolvedStaffId ? 'assigned' : 'scheduled';
    const addressFoundationService = require('./addressFoundationService');
    let locSnapshot = null;
    if (bc.location_id) {
      const lRes = await client.query(`SELECT * FROM public.service_locations WHERE id = $1 LIMIT 1`, [bc.location_id]);
      if (lRes.rows[0]) locSnapshot = addressFoundationService.buildAddressSnapshot(lRes.rows[0]);
    }
    const occWin = policyRes.timeHhmm
      ? schedulingPolicyService.computeOccupiedWindowUtc({
          scheduledDate: policyRes.dateYmd,
          scheduledTime: policyRes.timeHhmm,
          durationMinutes: policyRes.durationMinutes,
          bufferBeforeMinutes: policyRes.bufferBeforeMinutes,
          bufferAfterMinutes: policyRes.bufferAfterMinutes,
        })
      : null;
    const jobRes = await client.query(
      `INSERT INTO public.service_jobs (
         booking_id, customer_id, service_id, service_category, asset_type, vehicle_id, solar_id,
         location_id, address_snapshot,
         assigned_staff_id, status, scheduled_date, scheduled_time, duration_minutes,
         scheduled_start_at, scheduled_end_at, buffer_before_minutes, buffer_after_minutes,
         consumable_id, slot_reservation_id, notes, idempotency_key
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $11, $12::date, $13::time, $14, $15::timestamptz, $16::timestamptz, $17, $18, $19, $20, $21, $22)
       RETURNING *`,
      [
        bookingId, bc.customer_id, bc.service_id, bc.service_category, bc.asset_type, bc.vehicle_id || null, bc.solar_id || null,
        bc.location_id, locSnapshot ? JSON.stringify(locSnapshot) : null,
        resolvedStaffId, initialVisitStatus, policyRes.dateYmd, policyRes.timeHhmm, policyRes.durationMinutes,
        occWin ? occWin.scheduledStartAt : null, occWin ? occWin.scheduledEndAt : null,
        policyRes.bufferBeforeMinutes || 0, policyRes.bufferAfterMinutes || 0,
        consumableId, slotResRow.id, notes || null, idempotencyKey || null
      ]
    );
    if (resolvedStaffId && policyRes.timeHhmm) {
      await schedulingPolicyService.syncStaffTimeReservation(client, {
        staffId: resolvedStaffId,
        sourceType: 'service_job',
        sourceId: jobRes.rows[0].id,
        bookingId,
        businessUnitId: bc.business_unit_id || null,
        cityId: bc.city_id || null,
        zoneId: bc.zone_id || null,
        scheduledDate: policyRes.dateYmd,
        scheduledTime: policyRes.timeHhmm,
        durationMinutes: policyRes.durationMinutes,
        bufferBeforeMinutes: policyRes.bufferBeforeMinutes,
        bufferAfterMinutes: policyRes.bufferAfterMinutes,
        status: 'confirmed',
      });
    }

    // Mirror reservation to canonical entitlement_accounts / entitlement_ledger idempotently
    await createCatalogueEntitlementsPgRepo({ db }).syncBookingEntitlementEvent({
      bookingId,
      serviceId: bc.service_id || null,
      eventType: 'reserve',
      quantity: 1,
      workOccurrenceId: jobRes.rows[0].id,
      idempotencyKey: `reserve:visit:${jobRes.rows[0].id}`,
      actor,
      reason: 'Entitlement service visit scheduled',
      client,
    });

    await client.query(
      `INSERT INTO public.entitlement_visit_events (
         booking_id, consumable_id, service_job_id, slot_reservation_id, event_type, actor, metadata
       ) VALUES ($1, $2, $3, $4, 'reserved', $5, $6::jsonb)`,
      [bookingId, consumableId, jobRes.rows[0].id, slotResRow.id, actor, JSON.stringify({ scheduledDate: policyRes.dateYmd, scheduledTime: policyRes.timeHhmm })]
    );

    await client.query('COMMIT');
    return { idempotentReplay: false, visit: jobRes.rows[0], slotReservation: slotResRow };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function startServiceVisit(db, { serviceJobId, actor = 'staff' }) {
  const pool = db.getPool ? db.getPool() : db;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const jRes = await client.query(`SELECT * FROM public.service_jobs WHERE id = $1 FOR UPDATE`, [serviceJobId]);
    const job = jRes.rows[0];
    if (!job) throw Object.assign(new Error('Service visit not found'), { statusCode: 404 });
    if (!['scheduled', 'assigned', 'enrolled'].includes(job.status)) {
      throw Object.assign(new Error(`Cannot start visit in status '${job.status}'`), { statusCode: 409 });
    }
    const upd = await client.query(
      `UPDATE public.service_jobs SET status = 'in_progress', started_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = $1 RETURNING *`,
      [serviceJobId]
    );
    if (job.consumable_id) {
      await client.query(
        `INSERT INTO public.entitlement_visit_events (booking_id, consumable_id, service_job_id, slot_reservation_id, event_type, actor)
         VALUES ($1, $2, $3, $4, 'started', $5)`,
        [job.booking_id, job.consumable_id, job.id, job.slot_reservation_id, actor]
      );
    }
    await client.query('COMMIT');
    return upd.rows[0];
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function completeServiceVisit(db, { serviceJobId, actor = 'admin' }) {
  const pool = db.getPool ? db.getPool() : db;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const jRes = await client.query(`SELECT * FROM public.service_jobs WHERE id = $1 FOR UPDATE`, [serviceJobId]);
    const job = jRes.rows[0];
    if (!job) throw Object.assign(new Error('Service visit not found'), { statusCode: 404 });
    if (['completed', 'verified'].includes(job.status)) {
      throw Object.assign(new Error('Visit already completed; duplicate consumption prevented'), { statusCode: 409 });
    }
    if (job.status === 'cancelled') {
      throw Object.assign(new Error('Cannot complete a cancelled visit'), { statusCode: 409 });
    }

    const upd = await client.query(
      `UPDATE public.service_jobs SET status = 'completed', completed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = $1 RETURNING *`,
      [serviceJobId]
    );

    if (job.consumable_id) {
      const compDateStr = operationalCalendarService.formatIstDate(new Date());
      await client.query(
        `UPDATE public.booking_consumables
         SET reserved_qty = GREATEST(0, reserved_qty - 1),
             consumed_qty = consumed_qty + 1,
             last_completed_at = CURRENT_TIMESTAMP,
             next_due_date = CASE
               WHEN (consumed_qty + 1) >= total_qty THEN NULL
               WHEN interval_days IS NOT NULL THEN LEAST(COALESCE(valid_until, ($2::date + interval_days)), ($2::date + interval_days))::date
               ELSE next_due_date
             END,
             status = CASE WHEN (consumed_qty + 1) >= total_qty THEN 'exhausted' ELSE status END,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1`,
        [job.consumable_id, compDateStr]
      );
      if (job.booking_id) {
        await createCatalogueEntitlementsPgRepo({ db }).syncBookingEntitlementEvent({
          bookingId: job.booking_id,
          serviceId: job.service_id || null,
          eventType: 'consume',
          quantity: 1,
          workOccurrenceId: job.id,
          idempotencyKey: `consume:visit:${job.id}`,
          actor,
          reason: 'Entitlement service visit completed',
          client,
        });
      }
      await client.query(
        `INSERT INTO public.entitlement_visit_events (booking_id, consumable_id, service_job_id, slot_reservation_id, event_type, actor)
         VALUES ($1, $2, $3, $4, 'consumed', $5)`,
        [job.booking_id, job.consumable_id, job.id, job.slot_reservation_id, actor]
      );
    }

    await client.query('COMMIT');
    return upd.rows[0];
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function cancelServiceVisit(db, { serviceJobId, reason = null, actor = 'admin' }) {
  const pool = db.getPool ? db.getPool() : db;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Hierarchy 1 lock order: entitlement_accounts -> work_occurrences -> service_jobs -> slot_reservations
    const preJob = await client.query(
      `SELECT entitlement_account_id FROM public.service_jobs WHERE id = $1 LIMIT 1`,
      [serviceJobId]
    );
    const preAccId = preJob.rows[0]?.entitlement_account_id || null;
    if (preAccId) {
      await client.query(
        `SELECT id FROM public.entitlement_accounts WHERE id = $1 FOR UPDATE`,
        [preAccId]
      );
    }
    const jRes = await client.query(`SELECT * FROM public.service_jobs WHERE id = $1 FOR UPDATE`, [serviceJobId]);
    const job = jRes.rows[0];
    if (!job) throw Object.assign(new Error('Service visit not found'), { statusCode: 404 });
    if (['completed', 'verified', 'cancelled'].includes(job.status)) {
      throw Object.assign(new Error(`Cannot cancel visit in status '${job.status}'`), { statusCode: 409 });
    }

    const upd = await client.query(
      `UPDATE public.service_jobs SET status = 'cancelled', notes = COALESCE(notes || E'\n', '') || $2, updated_at = CURRENT_TIMESTAMP WHERE id = $1 RETURNING *`,
      [serviceJobId, reason ? `Cancelled: ${reason}` : 'Cancelled']
    );

    if (job.slot_reservation_id) {
      await client.query(`UPDATE public.slot_reservations SET status = 'released' WHERE id = $1`, [job.slot_reservation_id]);
    }
    await schedulingPolicyService.releaseStaffTimeReservation(client, {
      sourceType: 'service_job',
      sourceId: job.id,
      status: 'cancelled',
    });
    if (job.consumable_id) {
      await client.query(
        `UPDATE public.booking_consumables SET reserved_qty = GREATEST(0, reserved_qty - 1), updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
        [job.consumable_id]
      );
      if (job.booking_id) {
        await createCatalogueEntitlementsPgRepo({ db }).syncBookingEntitlementEvent({
          bookingId: job.booking_id,
          serviceId: job.service_id || null,
          eventType: 'release',
          quantity: 1,
          workOccurrenceId: job.id,
          idempotencyKey: `release:visit:${job.id}`,
          actor,
          reason: reason || 'Entitlement service visit cancelled',
          client,
        });
      }
      await client.query(
        `INSERT INTO public.entitlement_visit_events (booking_id, consumable_id, service_job_id, slot_reservation_id, event_type, actor, reason)
         VALUES ($1, $2, $3, $4, 'released', $5, $6)`,
        [job.booking_id, job.consumable_id, job.id, job.slot_reservation_id, actor, reason]
      );
    }

    await client.query('COMMIT');
    return upd.rows[0];
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function rescheduleServiceVisit(db, { serviceJobId, newDate, newTime, actor = 'admin' }) {
  const pool = db.getPool ? db.getPool() : db;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const jRes = await client.query(
      `SELECT sj.*,
              COALESCE(b.business_unit_id, c.business_unit_id) AS business_unit_id,
              COALESCE(sl.city_id, z.city_id) AS city_id,
              sl.zone_id AS zone_id,
              s.duration_minutes AS service_duration_minutes,
              s.buffer_before_minutes, s.buffer_after_minutes
       FROM public.service_jobs sj
       LEFT JOIN public.bookings b ON b.id = sj.booking_id
       LEFT JOIN public.service_locations sl
         ON sl.id = COALESCE(b.location_id, sj.location_id)
        AND sl.customer_id = COALESCE(b.customer_id, sj.customer_id)
       LEFT JOIN public.zones z ON z.id = sl.zone_id
       LEFT JOIN public.cities c ON c.id = COALESCE(sl.city_id, z.city_id)
       LEFT JOIN public.services s ON s.id = sj.service_id
       WHERE sj.id = $1 FOR UPDATE OF sj`,
      [serviceJobId]
    );
    const job = jRes.rows[0];
    if (!job) throw Object.assign(new Error('Service visit not found'), { statusCode: 404 });
    if (!['scheduled', 'assigned', 'enrolled'].includes(job.status)) {
      throw Object.assign(new Error(`Cannot reschedule visit in status '${job.status}'`), { statusCode: 409 });
    }

    const dur = job.duration_minutes || job.service_duration_minutes;
    const bufBefore = Number(job.buffer_before_minutes || 0);
    const bufAfter = Number(job.buffer_after_minutes || 0);

    await schedulingPolicyService.validateAndLockSchedule(client, {
      businessUnitId: job.business_unit_id || null,
      cityId: job.city_id || null,
      zoneId: job.zone_id || null,
      serviceId: job.service_id,
      serviceCategory: job.service_category,
      scheduledDate: newDate,
      scheduledTime: newTime,
      durationMinutes: dur,
      staffId: job.assigned_staff_id || null,
      excludeJobId: job.id,
      excludeReservationId: job.slot_reservation_id || null,
      checkCalendar: true,
      checkSlotCapacity: true,
      checkLeave: true,
      checkOverlap: true,
    });

    if (job.slot_reservation_id) {
      await client.query(`UPDATE public.slot_reservations SET status = 'released' WHERE id = $1`, [job.slot_reservation_id]);
    }
    if (job.assigned_staff_id && newTime) {
      await schedulingPolicyService.syncStaffTimeReservation(client, {
        staffId: job.assigned_staff_id,
        sourceType: 'service_job',
        sourceId: job.id,
        bookingId: job.booking_id || null,
        businessUnitId: job.business_unit_id || null,
        cityId: job.city_id || null,
        zoneId: job.zone_id || null,
        scheduledDate: newDate,
        scheduledTime: String(newTime).slice(0, 5),
        durationMinutes: dur || 60,
        bufferBeforeMinutes: bufBefore,
        bufferAfterMinutes: bufAfter,
        status: 'confirmed',
      });
    } else {
      await schedulingPolicyService.releaseStaffTimeReservation(client, {
        sourceType: 'service_job',
        sourceId: job.id,
        status: 'released',
      });
    }

    const newSlotRes = await client.query(
      `INSERT INTO public.slot_reservations (
         business_unit_id, city_id, zone_id, booking_id, slot_date, slot_time, duration_minutes, service_id,
         buffer_before_minutes, buffer_after_minutes, status, expires_at, confirmed_at
       ) VALUES ($1, $2, $3, $4, $5::date, $6::time, $7, $8, $9, $10, 'confirmed', CURRENT_TIMESTAMP + interval '365 days', CURRENT_TIMESTAMP)
       RETURNING *`,
      [
        job.business_unit_id || null, job.city_id || null, job.zone_id || null,
        job.booking_id, newDate, newTime, dur || 30, job.service_id, bufBefore, bufAfter
      ]
    );

    const upd = await client.query(
      `UPDATE public.service_jobs
       SET scheduled_date = $2::date, scheduled_time = $3::time, slot_reservation_id = $4, updated_at = CURRENT_TIMESTAMP
       WHERE id = $1 RETURNING *`,
      [serviceJobId, newDate, newTime, newSlotRes.rows[0].id]
    );

    if (job.consumable_id) {
      const prevDate = job.scheduled_date instanceof Date
        ? new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(job.scheduled_date)
        : (job.scheduled_date ? String(job.scheduled_date).slice(0, 10) : null);
      const prevTime = job.scheduled_time ? String(job.scheduled_time).slice(0, 5) : null;
      await client.query(
        `INSERT INTO public.entitlement_visit_events (booking_id, consumable_id, service_job_id, slot_reservation_id, event_type, actor, metadata)
         VALUES ($1, $2, $3, $4, 'rescheduled', $5, $6::jsonb)`,
        [job.booking_id, job.consumable_id, job.id, newSlotRes.rows[0].id, actor, JSON.stringify({ previousDate: prevDate, previousTime: prevTime, newDate, newTime })]
      );
    }

    await client.query('COMMIT');
    return upd.rows[0];
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

module.exports = {
  evaluateEntitlementEligibility,
  getBookingEntitlementSummary,
  resolveScopedSlotAvailability,
  scheduleServiceVisit,
  startServiceVisit,
  completeServiceVisit,
  cancelServiceVisit,
  rescheduleServiceVisit
};
