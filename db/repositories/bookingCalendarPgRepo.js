/**
 * Track B1 — Workstream C: Booking, Operational Calendar & Slot PostgreSQL Adapter
 * Target Migration: 053_phase4_booking_calendar_slots.sql (NOT YET EXECUTED)
 *
 * Enforces:
 *   - 15-minute slot step requirement (default slot_step_minutes = 15, Asia/Kolkata)
 *   - Idempotent slot reservations with concurrency safety
 *   - Strict distinction of company_missed vs customer_unavailable
 *   - Parameterized SQL, explicit transactions, zero silent fallback
 */
'use strict';

const defaultDb = require('../index');
const { withTransaction, createPersistenceUnavailableError } = require('./catalogueEntitlementsPgRepo');

function isValidSlotStep(slotTime, stepMinutes = 15) {
  const m = String(slotTime || '').match(/^(\d{2}):(\d{2})/);
  if (!m) return false;
  const minutes = Number(m[2]);
  return Number.isFinite(minutes) && minutes % stepMinutes === 0;
}

function createBookingCalendarPgRepo({ db = defaultDb } = {}) {
  async function checkReadiness(client = null) {
    const runner = client || db;
    const res = await runner.query(
      `SELECT (
         to_regclass('public.operating_hours') IS NOT NULL AND
         to_regclass('public.operational_closures') IS NOT NULL AND
         to_regclass('public.slot_reservations') IS NOT NULL AND
         to_regclass('public.work_occurrences') IS NOT NULL AND
         to_regclass('public.work_assignments') IS NOT NULL AND
         to_regclass('public.carry_forward_obligations') IS NOT NULL
       ) AS ready`
    );
    return {
      ready: Boolean(res.rows[0] && res.rows[0].ready),
      persistenceMode: res.rows[0] && res.rows[0].ready ? 'postgresql' : 'unavailable',
      requiredMigration: '053_phase4_booking_calendar_slots.sql',
    };
  }

  async function assertReady(client = null) {
    const status = await checkReadiness(client);
    if (!status.ready) {
      throw createPersistenceUnavailableError('Phase 4 PostgreSQL schema (migration 053) is not ready');
    }
    return status;
  }

  async function getOperatingHours({ businessUnitId = null, cityId = null, zoneId = null } = {}, client = null) {
    const runner = client || db;
    await assertReady(runner);
    const res = await runner.query(
      `SELECT * FROM public.operating_hours
       WHERE is_active = TRUE
         AND ($1::uuid IS NULL OR business_unit_id = $1)
         AND ($2::uuid IS NULL OR city_id = $2)
         AND ($3::uuid IS NULL OR zone_id = $3)
       ORDER BY zone_id NULLS LAST, city_id NULLS LAST, business_unit_id NULLS LAST
       LIMIT 1`,
      [businessUnitId, cityId, zoneId]
    );
    return res.rows[0] || null;
  }

  async function listClosures({ businessUnitId = null, cityId = null, startDate, endDate } = {}, client = null) {
    const runner = client || db;
    await assertReady(runner);
    const res = await runner.query(
      `SELECT * FROM public.operational_closures
       WHERE ($1::uuid IS NULL OR business_unit_id = $1)
         AND ($2::uuid IS NULL OR city_id = $2)
         AND end_date >= $3::date
         AND start_date <= $4::date
       ORDER BY start_date ASC`,
      [businessUnitId, cityId, startDate, endDate]
    );
    return res.rows;
  }

  /**
   * Reserves a slot atomically enforcing 15-min step, closure checks, capacity, and idempotency.
   */
  async function reserveSlot({
    businessUnitId = null,
    cityId = null,
    zoneId = null,
    bookingId = null,
    slotDate,
    slotTime,
    durationMinutes = 30,
    hourlyCapacity = 8,
    slotStepMinutes = 15,
    idempotencyKey = null,
    expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString(),
  }) {
    if (!isValidSlotStep(slotTime, slotStepMinutes)) {
      const err = new Error(`Slot time ${slotTime} must align to ${slotStepMinutes}-minute step`);
      err.code = 'INVALID_SLOT_STEP';
      err.statusCode = 400;
      throw err;
    }

    return withTransaction(db, async (client) => {
      await assertReady(client);

      if (idempotencyKey) {
        const dup = await client.query(
          `SELECT * FROM public.slot_reservations WHERE idempotency_key = $1 LIMIT 1`,
          [idempotencyKey]
        );
        if (dup.rows[0]) return { reservation: dup.rows[0], idempotentReplay: true };
      }

      // Check active operational closure (unless special working day overrides)
      const closures = await client.query(
        `SELECT * FROM public.operational_closures
         WHERE ($1::uuid IS NULL OR city_id = $1)
           AND start_date <= $2::date AND end_date >= $2::date
           AND is_special_working_day = FALSE
         LIMIT 1`,
        [cityId, slotDate]
      );
      if (closures.rows[0]) {
        const err = new Error(`Date ${slotDate} is closed (${closures.rows[0].reason || 'operational closure'})`);
        err.code = 'CALENDAR_CLOSED';
        err.statusCode = 409;
        throw err;
      }

      // Serialize concurrent slot bookings for this city/date/time window
      const activeRows = await client.query(
        `SELECT id
         FROM public.slot_reservations
         WHERE ($1::uuid IS NULL OR city_id = $1)
           AND slot_date = $2::date
           AND slot_time = $3::time
           AND status IN ('reserved', 'confirmed')
           AND (status = 'confirmed' OR expires_at > CURRENT_TIMESTAMP)
         FOR UPDATE`,
        [cityId, slotDate, slotTime]
      );

      const currentCount = activeRows.rows[0]?.cnt !== undefined ? Number(activeRows.rows[0].cnt) : activeRows.rows.length;
      if (currentCount >= Number(hourlyCapacity)) {
        const err = new Error(`Slot ${slotDate} ${slotTime} is at full capacity`);
        err.code = 'SLOT_CAPACITY_FULL';
        err.statusCode = 409;
        throw err;
      }

      const inserted = await client.query(
        `INSERT INTO public.slot_reservations (
           business_unit_id, city_id, zone_id, booking_id,
           slot_date, slot_time, duration_minutes, status, idempotency_key, expires_at
         ) VALUES ($1, $2, $3, $4, $5::date, $6::time, $7, 'reserved', $8, $9)
         RETURNING *`,
        [businessUnitId, cityId, zoneId, bookingId, slotDate, slotTime, durationMinutes, idempotencyKey, expiresAt]
      );
      return { reservation: inserted.rows[0], idempotentReplay: false };
    });
  }

  async function recordWorkOccurrenceOutcome({ occurrenceId, workStatus, reason = null, createCarryForward = false }) {
    return withTransaction(db, async (client) => {
      await assertReady(client);
      const updated = await client.query(
        `UPDATE public.work_occurrences
         SET work_status = $2, updated_at = CURRENT_TIMESTAMP
         WHERE id = $1
         RETURNING *`,
        [occurrenceId, workStatus]
      );
      const occ = updated.rows[0];
      if (!occ) {
        const err = new Error('Work occurrence not found');
        err.code = 'NOT_FOUND';
        err.statusCode = 404;
        throw err;
      }
      let carryForward = null;
      // Only company_missed work may generate a carry-forward obligation
      if (createCarryForward && workStatus === 'company_missed') {
        const cf = await client.query(
          `INSERT INTO public.carry_forward_obligations (booking_id, original_date, reason, status)
           VALUES ($1, $2, $3, 'pending')
           RETURNING *`,
          [occ.booking_id, occ.scheduled_date, reason || 'company_missed']
        );
        carryForward = cf.rows[0];
      }
      return { occurrence: occ, carryForward };
    });
  }

  return {
    checkReadiness,
    assertReady,
    getOperatingHours,
    listClosures,
    reserveSlot,
    recordWorkOccurrenceOutcome,
  };
}

module.exports = {
  createBookingCalendarPgRepo,
  isValidSlotStep,
};
