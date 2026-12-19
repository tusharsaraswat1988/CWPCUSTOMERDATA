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
const operationalCalendarService = require('../../services/operationalCalendarService');

function isValidSlotStep(slotTime, stepMinutes = 15) {
  const m = String(slotTime || '').match(/^(\d{2}):(\d{2})/);
  if (!m) return false;
  const hours = Number(m[1]);
  const minutes = Number(m[2]);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes) || hours < 0 || hours > 23 || minutes < 0 || minutes > 59) {
    return false;
  }
  return minutes % stepMinutes === 0;
}

function timeToMinutes(timeStr) {
  const m = String(timeStr || '').match(/^(\d{2}):(\d{2})/);
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

function getDayOfWeekFromDate(dateStr) {
  const clean = String(dateStr || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return null;
  return operationalCalendarService.getDayOfWeekIst(clean);
}

function createBookingError(message, statusCode = 400, code = 'BOOKING_ERROR') {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  return err;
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
         AND ($1::uuid IS NULL OR business_unit_id IS NULL OR business_unit_id = $1)
         AND ($2::uuid IS NULL OR city_id IS NULL OR city_id = $2)
         AND ($3::uuid IS NULL OR zone_id IS NULL OR zone_id = $3)
       ORDER BY (zone_id IS NOT NULL) DESC, (city_id IS NOT NULL) DESC, (business_unit_id IS NOT NULL) DESC, updated_at DESC, created_at DESC
       LIMIT 1`,
      [businessUnitId, cityId, zoneId]
    );
    return res.rows[0] || null;
  }

  async function listSlotReservations({ businessUnitId = null, cityId = null, zoneId = null, slotDate } = {}, client = null) {
    const runner = client || db;
    await assertReady(runner);
    const res = await runner.query(
      `SELECT slot_time, COUNT(*)::int AS booked
       FROM public.slot_reservations
       WHERE slot_date = $1::date
         AND status IN ('reserved', 'confirmed')
         AND (status = 'confirmed' OR expires_at > CURRENT_TIMESTAMP)
         AND ($2::uuid IS NULL OR business_unit_id = $2)
         AND ($3::uuid IS NULL OR city_id = $3)
         AND ($4::uuid IS NULL OR zone_id = $4)
       GROUP BY slot_time`,
      [slotDate, businessUnitId, cityId, zoneId]
    );
    return res.rows;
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

  async function validateSlotConstraints(client, {
    businessUnitId = null,
    cityId = null,
    zoneId = null,
    slotDate,
    slotTime,
    durationMinutes = null,
    bufferBeforeMinutes = 0,
    bufferAfterMinutes = 0,
    slotStepMinutes = 15,
    hourlyCapacity = 8,
  }) {
    const oh = await getOperatingHours({ businessUnitId, cityId, zoneId }, client);
    const effectiveOh = operationalCalendarService.resolveEffectiveOperatingConfig(oh);
    const effectiveStep = Number(effectiveOh.slot_step_minutes || slotStepMinutes || 15);
    const effectiveCapacity = Number(effectiveOh.hourly_capacity || hourlyCapacity || 8);

    if (!isValidSlotStep(slotTime, effectiveStep)) {
      throw createBookingError(`Slot time ${slotTime} must align to ${effectiveStep}-minute step`, 400, 'INVALID_SLOT_STEP');
    }

    const closures = await client.query(
      `SELECT * FROM public.operational_closures
       WHERE COALESCE(status, 'active') = 'active'
         AND ($1::uuid IS NULL OR business_unit_id IS NULL OR business_unit_id = $1)
         AND ($2::uuid IS NULL OR city_id IS NULL OR city_id = $2)
         AND ($3::uuid IS NULL OR zone_id IS NULL OR zone_id = $3)
         AND start_date <= $4::date AND end_date >= $4::date
       ORDER BY is_special_working_day DESC, created_at DESC
       LIMIT 10`,
      [businessUnitId, cityId, zoneId, slotDate]
    );

    const dayRes = operationalCalendarService.resolveDayWindows({
      dateStr: slotDate,
      config: effectiveOh,
      closures: closures.rows
    });

    if (!dayRes.isOpen) {
      throw createBookingError(`Date ${slotDate} is closed (${dayRes.reason || 'operational closure'})`, 409, 'CALENDAR_CLOSED');
    }

    const slotMin = timeToMinutes(slotTime);
    const dur = durationMinutes !== null && durationMinutes !== undefined ? Number(durationMinutes) : null;
    const bufBefore = Math.max(0, Number(bufferBeforeMinutes) || 0);
    const bufAfter = Math.max(0, Number(bufferAfterMinutes) || 0);

    const fitsWindow = slotMin !== null && dayRes.windows.some((w) => {
      if (dur && dur > 0) {
        return (slotMin - bufBefore) >= w.startMin && (slotMin + dur + bufAfter) <= w.endMin;
      }
      return slotMin >= w.startMin && slotMin < w.endMin;
    });

    if (!fitsWindow) {
      throw createBookingError(
        `Slot time ${slotTime} is outside operating hours (${effectiveOh.open_time} - ${effectiveOh.close_time})`,
        400,
        'OUTSIDE_OPERATING_HOURS'
      );
    }

    return { effectiveStep, effectiveCapacity, operatingHours: effectiveOh };
  }

  /**
   * Reserves a slot atomically enforcing 15-min step, dynamic operating hours,
   * closure checks, capacity, duplicate booking prevention, and idempotency.
   */
  async function reserveSlot({
    businessUnitId = null,
    cityId = null,
    zoneId = null,
    bookingId = null,
    slotDate,
    slotTime,
    durationMinutes = 30,
    bufferBeforeMinutes = 0,
    bufferAfterMinutes = 0,
    hourlyCapacity = 8,
    slotStepMinutes = 15,
    idempotencyKey = null,
    expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString(),
  }) {
    if (!isValidSlotStep(slotTime, slotStepMinutes)) {
      throw createBookingError(`Slot time ${slotTime} must align to ${slotStepMinutes}-minute step`, 400, 'INVALID_SLOT_STEP');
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

      const { effectiveCapacity } = await validateSlotConstraints(client, {
        businessUnitId,
        cityId,
        zoneId,
        slotDate,
        slotTime,
        durationMinutes,
        bufferBeforeMinutes,
        bufferAfterMinutes,
        slotStepMinutes,
        hourlyCapacity,
      });

      // Serialize concurrent slot bookings for this BU/city/zone/date/time window
      const activeRows = await client.query(
        `SELECT id, booking_id
         FROM public.slot_reservations
         WHERE ($1::uuid IS NULL OR business_unit_id = $1)
           AND ($2::uuid IS NULL OR city_id = $2)
           AND ($3::uuid IS NULL OR zone_id = $3)
           AND slot_date = $4::date
           AND slot_time = $5::time
           AND status IN ('reserved', 'confirmed')
           AND (status = 'confirmed' OR expires_at > CURRENT_TIMESTAMP)
         FOR UPDATE`,
        [businessUnitId, cityId, zoneId, slotDate, slotTime]
      );

      if (bookingId && activeRows.rows.some((r) => r.booking_id && String(r.booking_id) === String(bookingId))) {
        throw createBookingError(`Booking ${bookingId} already has an active reservation for ${slotDate} ${slotTime}`, 409, 'DUPLICATE_SLOT_BOOKING');
      }

      const currentCount = activeRows.rows[0]?.cnt !== undefined ? Number(activeRows.rows[0].cnt) : activeRows.rows.length;
      if (currentCount >= effectiveCapacity) {
        throw createBookingError(`Slot ${slotDate} ${slotTime} is at full capacity`, 409, 'SLOT_CAPACITY_FULL');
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

  /**
   * Creates a booking atomically with slot reservation & initial work_occurrence.
   */
  async function createBookingWithSlot({
    customerId,
    packageId = null,
    serviceId = null,
    assetType = 'vehicle',
    vehicleId = null,
    solarId = null,
    locationId,
    assignedDccStaffId = null,
    contractId = null,
    purchaseSnapshotId = null,
    businessUnitId = null,
    cityId = null,
    zoneId = null,
    frequency = 'one_time',
    startDate,
    endDate = null,
    slotDate = null,
    slotTime = null,
    durationMinutes = 30,
    totalCount = 1,
    notes = null,
    idempotencyKey = null,
    clientSuppliedFields = {},
  }) {
    if (
      clientSuppliedFields.unitPrice !== undefined ||
      clientSuppliedFields.totalAmount !== undefined ||
      clientSuppliedFields.discountAmount !== undefined ||
      clientSuppliedFields.taxAmount !== undefined ||
      clientSuppliedFields.paidAmount !== undefined ||
      clientSuppliedFields.paymentStatus !== undefined
    ) {
      throw createBookingError('Client-supplied pricing or payment fields are rejected; booking pricing is server-authoritative', 400, 'CLIENT_PRICE_REJECTED');
    }

    if (!customerId || !locationId || (!packageId && !serviceId)) {
      throw createBookingError('customerId, locationId, and packageId or serviceId are required', 400, 'VALIDATION_ERROR');
    }
    if (assetType === 'vehicle' && !vehicleId) {
      throw createBookingError('vehicleId is required for vehicle bookings', 400, 'VALIDATION_ERROR');
    }
    if (assetType === 'solar' && !solarId) {
      throw createBookingError('solarId is required for solar bookings', 400, 'VALIDATION_ERROR');
    }

    const effectiveDate = slotDate || startDate || new Date().toISOString().slice(0, 10);

    return withTransaction(db, async (client) => {
      await assertReady(client);

      if (idempotencyKey) {
        const dup = await client.query(
          `SELECT * FROM public.bookings WHERE idempotency_key = $1 LIMIT 1`,
          [idempotencyKey]
        );
        if (dup.rows[0]) {
          return { booking: dup.rows[0], idempotentReplay: true };
        }
      }

      if (slotTime) {
        const { effectiveCapacity } = await validateSlotConstraints(client, {
          businessUnitId,
          cityId,
          zoneId,
          slotDate: effectiveDate,
          slotTime,
        });

        const activeRows = await client.query(
          `SELECT id
           FROM public.slot_reservations
           WHERE ($1::uuid IS NULL OR city_id = $1)
             AND slot_date = $2::date
             AND slot_time = $3::time
             AND status IN ('reserved', 'confirmed')
             AND (status = 'confirmed' OR expires_at > CURRENT_TIMESTAMP)
           FOR UPDATE`,
          [cityId, effectiveDate, slotTime]
        );
        const currentCount = activeRows.rows[0]?.cnt !== undefined ? Number(activeRows.rows[0].cnt) : activeRows.rows.length;
        if (currentCount >= effectiveCapacity) {
          throw createBookingError(`Slot ${effectiveDate} ${slotTime} is at full capacity`, 409, 'SLOT_CAPACITY_FULL');
        }
      }

      const bRes = await client.query(
        `INSERT INTO public.bookings (
           customer_id, package_id, service_id, asset_type, vehicle_id, solar_id,
           location_id, assigned_dcc_staff_id, frequency, start_date, end_date,
           total_amount, payment_status, total_count, remaining_count, status,
           booking_status, work_status, entitlement_status, invoice_status,
           purchase_snapshot_id, contract_id, idempotency_key, notes
         ) VALUES (
           $1, $2, $3, $4, $5, $6,
           $7, $8, $9, $10::date, $11::date,
           0, 'unpaid', $12, $12, 'active',
           'confirmed', 'unassigned', 'reserved', 'not_issued',
           $13, $14, $15, $16
         ) RETURNING *`,
        [
          customerId,
          packageId,
          serviceId,
          assetType,
          assetType === 'vehicle' ? vehicleId : null,
          assetType === 'solar' ? solarId : null,
          locationId,
          assignedDccStaffId,
          frequency || 'one_time',
          startDate || effectiveDate,
          endDate || null,
          Number(totalCount || 1),
          purchaseSnapshotId,
          contractId,
          idempotencyKey,
          notes,
        ]
      );
      const booking = bRes.rows[0];

      let slotReservation = null;
      if (slotTime) {
        const sRes = await client.query(
          `INSERT INTO public.slot_reservations (
             business_unit_id, city_id, zone_id, booking_id,
             slot_date, slot_time, duration_minutes, status, idempotency_key,
             expires_at, confirmed_at
           ) VALUES (
             $1, $2, $3, $4,
             $5::date, $6::time, $7, 'confirmed', $8,
             CURRENT_TIMESTAMP + INTERVAL '15 minutes', CURRENT_TIMESTAMP
           ) RETURNING *`,
          [
            businessUnitId,
            cityId,
            zoneId,
            booking.id,
            effectiveDate,
            slotTime,
            Number(durationMinutes || 30),
            idempotencyKey ? `slot:${idempotencyKey}` : null,
          ]
        );
        slotReservation = sRes.rows[0];
      }

      const occRes = await client.query(
        `INSERT INTO public.work_occurrences (
           booking_id, customer_id, business_unit_id, city_id, zone_id,
           scheduled_date, scheduled_time, assigned_staff_id, work_status, contract_id
         ) VALUES (
           $1, $2, $3, $4, $5,
           $6::date, $7::time, $8, 'unassigned', $9
         )
         ON CONFLICT (booking_id, scheduled_date) DO NOTHING
         RETURNING *`,
        [
          booking.id,
          customerId,
          businessUnitId,
          cityId,
          zoneId,
          effectiveDate,
          slotTime || null,
          assignedDccStaffId,
          contractId,
        ]
      );

      return {
        booking,
        slotReservation,
        workOccurrence: occRes.rows[0] || null,
        idempotentReplay: false,
      };
    });
  }

  async function cancelBookingWithSlot({ bookingId, reason = null, assertScope = null }) {
    return withTransaction(db, async (client) => {
      await assertReady(client);
      const cur = await client.query(`SELECT * FROM public.bookings WHERE id = $1 FOR UPDATE`, [bookingId]);
      const booking = cur.rows[0];
      if (!booking) throw createBookingError('Booking not found', 404, 'NOT_FOUND');
      if (typeof assertScope === 'function') await assertScope(booking, client);

      const upd = await client.query(
        `UPDATE public.bookings
         SET status = 'cancelled', booking_status = 'cancelled', updated_at = CURRENT_TIMESTAMP
         WHERE id = $1
         RETURNING *`,
        [bookingId]
      );
      await client.query(
        `UPDATE public.slot_reservations
         SET status = 'released'
         WHERE booking_id = $1 AND status IN ('reserved', 'confirmed')`,
        [bookingId]
      );
      await client.query(
        `UPDATE public.work_occurrences
         SET work_status = 'cancelled', updated_at = CURRENT_TIMESTAMP
         WHERE booking_id = $1 AND work_status IN ('unassigned', 'assigned')`,
        [bookingId]
      );
      return { booking: upd.rows[0], reason };
    });
  }

  async function recordWorkOccurrenceOutcome({ occurrenceId, workOccurrenceId = null, workStatus, reason = null, createCarryForward = false, assertScope = null }) {
    const targetId = occurrenceId || workOccurrenceId;
    return withTransaction(db, async (client) => {
      await assertReady(client);
      if (typeof assertScope === 'function') {
        const cur = await client.query(`SELECT * FROM public.work_occurrences WHERE id = $1 FOR UPDATE`, [targetId]);
        if (!cur.rows[0]) throw createBookingError('Work occurrence not found', 404, 'NOT_FOUND');
        assertScope(cur.rows[0]);
      }
      const updated = await client.query(
        `UPDATE public.work_occurrences
         SET work_status = $2, updated_at = CURRENT_TIMESTAMP
         WHERE id = $1
         RETURNING *`,
        [targetId, workStatus]
      );
      const occ = updated.rows[0];
      if (!occ) {
        throw createBookingError('Work occurrence not found', 404, 'NOT_FOUND');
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
    listSlotReservations,
    listClosures,
    validateSlotConstraints,
    reserveSlot,
    createBookingWithSlot,
    cancelBookingWithSlot,
    recordWorkOccurrenceOutcome,
  };
}

module.exports = {
  createBookingCalendarPgRepo,
  isValidSlotStep,
};
