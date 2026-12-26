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

function toDateKey(val) {
  if (!val) return null;
  if (val instanceof Date) {
    const y = val.getFullYear();
    const m = String(val.getMonth() + 1).padStart(2, '0');
    const d = String(val.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  const m = String(val).match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : null;
}

function dayDiff(baseDateStr, rowDateVal) {
  const baseKey = toDateKey(baseDateStr);
  const rowKey = toDateKey(rowDateVal);
  if (!baseKey || !rowKey) return 0;
  const [by, bm, bd] = baseKey.split('-').map(Number);
  const [ry, rm, rd] = rowKey.split('-').map(Number);
  return Math.round((Date.UTC(ry, rm - 1, rd) - Date.UTC(by, bm - 1, bd)) / 86400000);
}

function computeOccupiedInterval({
  slotTime,
  durationMinutes = 30,
  bufferBeforeMinutes = 0,
  bufferAfterMinutes = 0,
  dayOffsetDays = 0,
}) {
  const startMin = timeToMinutes(slotTime);
  if (startMin === null) return null;
  const dur = Math.max(1, Number(durationMinutes) || 30);
  const bufBefore = Math.max(0, Number(bufferBeforeMinutes) || 0);
  const bufAfter = Math.max(0, Number(bufferAfterMinutes) || 0);
  const offset = Number(dayOffsetDays || 0) * 1440;
  return {
    occStart: offset + startMin - bufBefore,
    occEnd: offset + startMin + dur + bufAfter,
  };
}

function intervalsOverlap(a, b) {
  if (!a || !b) return false;
  return a.occStart < b.occEnd && a.occEnd > b.occStart;
}

function evaluateIntervalCapacity(reqInterval, existingRows, baseDateStr) {
  const overlappingRows = [];
  const events = [];

  for (const row of existingRows || []) {
    const offsetDays = row.slot_date ? dayDiff(baseDateStr, row.slot_date) : 0;
    const rowInterval = computeOccupiedInterval({
      slotTime: row.slot_time,
      durationMinutes: row.duration_minutes !== undefined ? row.duration_minutes : 30,
      bufferBeforeMinutes: row.buffer_before_minutes || 0,
      bufferAfterMinutes: row.buffer_after_minutes || 0,
      dayOffsetDays: offsetDays,
    });
    if (!intervalsOverlap(rowInterval, reqInterval)) continue;
    overlappingRows.push(row);
    const clipStart = Math.max(rowInterval.occStart, reqInterval.occStart);
    const clipEnd = Math.min(rowInterval.occEnd, reqInterval.occEnd);
    if (clipStart < clipEnd) {
      events.push({ t: clipStart, delta: 1 });
      events.push({ t: clipEnd, delta: -1 });
    }
  }

  events.sort((a, b) => (a.t - b.t) || (a.delta - b.delta));
  let active = 0;
  let maxConcurrent = 0;
  for (const ev of events) {
    active += ev.delta;
    if (active > maxConcurrent) maxConcurrent = active;
  }

  return { maxConcurrent, overlappingRows };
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

  async function listActiveSlotReservationRows({ businessUnitId = null, cityId = null, zoneId = null, slotDate } = {}, client = null) {
    const runner = client || db;
    await assertReady(runner);
    const res = await runner.query(
      `SELECT id, booking_id, service_id, slot_date, slot_time, duration_minutes,
              COALESCE(buffer_before_minutes, 0) AS buffer_before_minutes,
              COALESCE(buffer_after_minutes, 0) AS buffer_after_minutes,
              status, expires_at
       FROM public.slot_reservations
       WHERE slot_date = $1::date
         AND status IN ('reserved', 'confirmed')
         AND (status = 'confirmed' OR expires_at > CURRENT_TIMESTAMP)
         AND ($2::uuid IS NULL OR business_unit_id IS NULL OR business_unit_id = $2)
         AND ($3::uuid IS NULL OR city_id IS NULL OR city_id = $3)
         AND ($4::uuid IS NULL OR zone_id IS NULL OR zone_id = $4)
       ORDER BY slot_time ASC`,
      [slotDate, businessUnitId, cityId, zoneId]
    );
    return res.rows;
  }

  async function listClosures({ businessUnitId = null, cityId = null, startDate, endDate } = {}, client = null) {
    const runner = client || db;
    await assertReady(runner);
    const res = await runner.query(
      `SELECT * FROM public.operational_closures
       WHERE COALESCE(status, 'active') = 'active'
         AND ($1::uuid IS NULL OR business_unit_id IS NULL OR business_unit_id = $1)
         AND ($2::uuid IS NULL OR city_id IS NULL OR city_id = $2)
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
    excludeReservationId = null,
    idempotencyKey = null,
    expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString(),
  }) {
    if (!isValidSlotStep(slotTime, slotStepMinutes)) {
      throw createBookingError(`Slot time ${slotTime} must align to ${slotStepMinutes}-minute step`, 400, 'INVALID_SLOT_STEP');
    }

    const bufBefore = Math.max(0, Number(bufferBeforeMinutes) || 0);
    const bufAfter = Math.max(0, Number(bufferAfterMinutes) || 0);
    const dur = Math.max(1, Number(durationMinutes) || 30);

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
        durationMinutes: dur,
        bufferBeforeMinutes: bufBefore,
        bufferAfterMinutes: bufAfter,
        slotStepMinutes,
        hourlyCapacity,
      });

      // Serialize concurrent slot bookings for this scope and date
      const lockKey = `slot:${businessUnitId || ''}:${cityId || ''}:${zoneId || ''}:${slotDate}`;
      await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [lockKey]);

      const activeRows = await client.query(
        `SELECT id, booking_id, slot_date, slot_time, duration_minutes,
                COALESCE(buffer_before_minutes, 0) AS buffer_before_minutes,
                COALESCE(buffer_after_minutes, 0) AS buffer_after_minutes
         FROM public.slot_reservations
         WHERE ($1::uuid IS NULL OR business_unit_id = $1)
           AND ($2::uuid IS NULL OR city_id = $2)
           AND ($3::uuid IS NULL OR zone_id = $3)
           AND slot_date BETWEEN ($4::date - 1) AND ($4::date + 1)
           AND ($5::uuid IS NULL OR id IS DISTINCT FROM $5::uuid)
           AND status IN ('reserved', 'confirmed')
           AND (status = 'confirmed' OR expires_at > CURRENT_TIMESTAMP)
         FOR UPDATE`,
        [businessUnitId, cityId, zoneId, slotDate, excludeReservationId]
      );

      const reqInterval = computeOccupiedInterval({
        slotTime,
        durationMinutes: dur,
        bufferBeforeMinutes: bufBefore,
        bufferAfterMinutes: bufAfter,
        dayOffsetDays: 0,
      });
      const { maxConcurrent, overlappingRows } = evaluateIntervalCapacity(reqInterval, activeRows.rows, slotDate);

      if (bookingId && overlappingRows.some((r) => r.booking_id && String(r.booking_id) === String(bookingId))) {
        throw createBookingError(`Booking ${bookingId} already has an active overlapping reservation for ${slotDate} ${slotTime}`, 409, 'DUPLICATE_SLOT_BOOKING');
      }

      if (maxConcurrent >= effectiveCapacity) {
        throw createBookingError(`Slot ${slotDate} ${slotTime} is at full capacity`, 409, 'SLOT_CAPACITY_FULL');
      }

      const inserted = await client.query(
        `INSERT INTO public.slot_reservations (
           business_unit_id, city_id, zone_id, booking_id,
           slot_date, slot_time, duration_minutes,
           buffer_before_minutes, buffer_after_minutes,
           status, idempotency_key, expires_at
         ) VALUES ($1, $2, $3, $4, $5::date, $6::time, $7, $8, $9, 'reserved', $10, $11)
         RETURNING *`,
        [businessUnitId, cityId, zoneId, bookingId, slotDate, slotTime, dur, bufBefore, bufAfter, idempotencyKey, expiresAt]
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
    bufferBeforeMinutes = 0,
    bufferAfterMinutes = 0,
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

    const effectiveDate = slotDate || startDate || operationalCalendarService.formatIstDate();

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

      // F-01 / F-04 / F-05 / F-07: Enforce canonical customer, asset, serviceability,
      // org scope, immutable address snapshot & server-authoritative commercial basis
      const bookingValidationService = require('../../services/bookingValidationService');
      const valRes = await bookingValidationService.assertBookingContextValid(client, {
        customerId,
        packageId,
        serviceId,
        assetType,
        vehicleId,
        solarId,
        locationId,
        businessUnitId,
        cityId,
        zoneId,
        scheduledDate: effectiveDate,
        commercialMode: clientSuppliedFields.commercialMode || null,
        approvedZeroChargeReason: clientSuppliedFields.approvedZeroChargeReason || null,
      });

      const effBuId = valRes.scope.businessUnitId || businessUnitId || null;
      const effCityId = valRes.scope.cityId || cityId || null;
      const effZoneId = valRes.scope.zoneId || zoneId || null;
      const effTotalAmount = valRes.commercial ? Number(valRes.commercial.totalAmount || 0) : 0;
      const effCommercialMode = valRes.commercial ? valRes.commercial.commercialMode : null;
      const effServiceabilityStatus = valRes.serviceability ? valRes.serviceability.outcome : null;
      const effAddressSnapshot = valRes.addressSnapshot || null;

      const dur = Math.max(1, Number(durationMinutes || (valRes.service?.duration_minutes) || 30));
      const bufBefore = Math.max(0, Number(bufferBeforeMinutes) || Number(valRes.service?.buffer_before_minutes || 0));
      const bufAfter = Math.max(0, Number(bufferAfterMinutes) || Number(valRes.service?.buffer_after_minutes || 0));

      if (slotTime) {
        const { effectiveCapacity } = await validateSlotConstraints(client, {
          businessUnitId: effBuId,
          cityId: effCityId,
          zoneId: effZoneId,
          slotDate: effectiveDate,
          slotTime,
          durationMinutes: dur,
          bufferBeforeMinutes: bufBefore,
          bufferAfterMinutes: bufAfter,
        });

        const lockKey = `slot:${effBuId || ''}:${effCityId || ''}:${effZoneId || ''}:${effectiveDate}`;
        await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [lockKey]);

        const activeRows = await client.query(
          `SELECT id, slot_date, slot_time, duration_minutes,
                  COALESCE(buffer_before_minutes, 0) AS buffer_before_minutes,
                  COALESCE(buffer_after_minutes, 0) AS buffer_after_minutes
           FROM public.slot_reservations
           WHERE ($1::uuid IS NULL OR business_unit_id = $1)
             AND ($2::uuid IS NULL OR city_id = $2)
             AND ($3::uuid IS NULL OR zone_id = $3)
             AND slot_date BETWEEN ($4::date - 1) AND ($4::date + 1)
             AND status IN ('reserved', 'confirmed')
             AND (status = 'confirmed' OR expires_at > CURRENT_TIMESTAMP)
           FOR UPDATE`,
          [effBuId, effCityId, effZoneId, effectiveDate]
        );
        const reqInterval = computeOccupiedInterval({
          slotTime,
          durationMinutes: dur,
          bufferBeforeMinutes: bufBefore,
          bufferAfterMinutes: bufAfter,
          dayOffsetDays: 0,
        });
        const { maxConcurrent } = evaluateIntervalCapacity(reqInterval, activeRows.rows, effectiveDate);
        if (maxConcurrent >= effectiveCapacity) {
          throw createBookingError(`Slot ${effectiveDate} ${slotTime} is at full capacity`, 409, 'SLOT_CAPACITY_FULL');
        }
      }

      const bRes = await client.query(
        `INSERT INTO public.bookings (
           customer_id, package_id, service_id, asset_type, vehicle_id, solar_id,
           location_id, business_unit_id, city_id, zone_id, assigned_dcc_staff_id,
           frequency, start_date, end_date,
           total_amount, payment_status, total_count, remaining_count, status,
           booking_status, work_status, entitlement_status, invoice_status,
           commercial_mode, serviceability_status, address_snapshot,
           purchase_snapshot_id, contract_id, idempotency_key, notes
         ) VALUES (
           $1, $2, $3, $4, $5, $6,
           $7, $8, $9, $10, $11,
           $12, $13::date, $14::date,
           $15, 'unpaid', $16, $16, 'active',
           'confirmed', 'unassigned', 'reserved', 'not_issued',
           $17, $18, $19::jsonb,
           $20, $21, $22, $23
         ) RETURNING *`,
        [
          customerId,
          packageId,
          serviceId,
          valRes.asset.assetType,
          valRes.asset.vehicleId,
          valRes.asset.solarId,
          locationId,
          effBuId,
          effCityId,
          effZoneId,
          assignedDccStaffId,
          frequency || 'one_time',
          startDate || effectiveDate,
          endDate || null,
          effTotalAmount,
          Number(totalCount || 1),
          effCommercialMode,
          effServiceabilityStatus,
          effAddressSnapshot ? JSON.stringify(effAddressSnapshot) : null,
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
             slot_date, slot_time, duration_minutes,
             buffer_before_minutes, buffer_after_minutes,
             status, idempotency_key, expires_at, confirmed_at
           ) VALUES (
             $1, $2, $3, $4,
             $5::date, $6::time, $7,
             $8, $9,
             'confirmed', $10, CURRENT_TIMESTAMP + INTERVAL '15 minutes', CURRENT_TIMESTAMP
           ) RETURNING *`,
          [
            effBuId,
            effCityId,
            effZoneId,
            booking.id,
            effectiveDate,
            slotTime,
            dur,
            bufBefore,
            bufAfter,
            idempotencyKey ? `slot:${idempotencyKey}` : null,
          ]
        );
        slotReservation = sRes.rows[0];
      }

      const occRes = await client.query(
        `INSERT INTO public.work_occurrences (
           booking_id, customer_id, business_unit_id, city_id, zone_id,
           location_id, address_snapshot, duration_minutes, buffer_before_minutes, buffer_after_minutes,
           scheduled_date, scheduled_time, assigned_staff_id, work_status, contract_id
         ) VALUES (
           $1, $2, $3, $4, $5,
           $6, $7::jsonb, $8, $9, $10,
           $11::date, $12::time, $13, 'unassigned', $14
         )
         ON CONFLICT (booking_id, scheduled_date) DO NOTHING
         RETURNING *`,
        [
          booking.id,
          customerId,
          effBuId,
          effCityId,
          effZoneId,
          locationId,
          effAddressSnapshot ? JSON.stringify(effAddressSnapshot) : null,
          dur,
          bufBefore,
          bufAfter,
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
        commercialBasis: valRes.commercial,
        serviceability: valRes.serviceability,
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

  const ALLOWED_BOOKING_TRANSITIONS = Object.freeze({
    draft: ['quote_generated', 'pending_confirmation', 'confirmed', 'cancelled'],
    quote_generated: ['pending_confirmation', 'confirmed', 'cancelled'],
    pending_confirmation: ['confirmed', 'cancelled', 'failed'],
    confirmed: ['scheduled', 'assigned', 'cancelled', 'failed'],
    scheduled: ['assigned', 'in_progress', 'cancelled', 'failed'],
    assigned: ['in_progress', 'scheduled', 'cancelled', 'failed'],
    in_progress: ['completed', 'failed', 'cancelled'],
    completed: [],
    cancelled: [],
    failed: ['scheduled'],
  });

  function resolveEffectiveBookingStatus(booking) {
    return String(booking.booking_status || booking.status || 'confirmed');
  }

  async function recordBookingAudit(client, { bookingId, action, actor, beforeState, afterState }) {
    await client.query(
      `INSERT INTO public.audit_logs (entity_type, entity_id, action, changed_by, before_state, after_state)
       VALUES ('booking', $1, $2, $3, $4::jsonb, $5::jsonb)`,
      [String(bookingId), action, String(actor || 'system'), JSON.stringify(beforeState || null), JSON.stringify(afterState || null)]
    );
  }

  async function checkAuditIdempotency(client, { bookingId, action, idempotencyKey }) {
    if (!idempotencyKey) return false;
    const dup = await client.query(
      `SELECT id FROM public.audit_logs
       WHERE entity_type = 'booking'
         AND entity_id = $1
         AND action = $2
         AND after_state->>'idempotencyKey' = $3
       LIMIT 1`,
      [String(bookingId), action, String(idempotencyKey)]
    );
    return dup.rows.length > 0;
  }

  async function assignBookingStaffPg({
    bookingId,
    staff = null,
    actor = 'admin',
    idempotencyKey = null,
    assertScope = null,
  }) {
    const staffId = staff && (staff.staffId || staff.id);
    if (!staffId) {
      throw createBookingError('staffId is required', 400, 'STAFF_REQUIRED');
    }

    return withTransaction(db, async (client) => {
      await assertReady(client);
      const cur = await client.query(`SELECT * FROM public.bookings WHERE id = $1 FOR UPDATE`, [bookingId]);
      const booking = cur.rows[0];
      if (!booking) throw createBookingError('Booking not found', 404, 'BOOKING_NOT_FOUND');
      if (typeof assertScope === 'function') await assertScope(booking, client);

      if (await checkAuditIdempotency(client, { bookingId, action: 'v1.booking.assign', idempotencyKey })) {
        return { booking, idempotentReplay: true };
      }

      const currentStatus = resolveEffectiveBookingStatus(booking);
      const allowed = ALLOWED_BOOKING_TRANSITIONS[currentStatus] || [];
      if (!allowed.includes('assigned')) {
        throw createBookingError(
          `Cannot transition booking from '${currentStatus}' to 'assigned'`,
          409,
          'INVALID_STATE_TRANSITION'
        );
      }

      const stRes = await client.query(
        `SELECT id, name, city_id, is_active FROM public.staff WHERE id = $1 LIMIT 1`,
        [staffId]
      );
      const staffRow = stRes.rows[0];
      if (!staffRow || staffRow.is_active === false) {
        throw createBookingError('Active staff member not found', 400, 'STAFF_NOT_FOUND');
      }
      if (booking.city_id && staffRow.city_id && String(staffRow.city_id) !== String(booking.city_id)) {
        throw createBookingError('Cannot assign staff from a different city', 403, 'CROSS_CITY_STAFF_DENIED');
      }

      const upd = await client.query(
        `UPDATE public.bookings
         SET booking_status = 'assigned',
             work_status = 'assigned',
             assigned_dcc_staff_id = COALESCE(assigned_dcc_staff_id, $2),
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1
         RETURNING *`,
        [bookingId, staffRow.id]
      );
      const updatedBooking = upd.rows[0];

      const occCur = await client.query(
        `SELECT * FROM public.work_occurrences
         WHERE booking_id = $1 AND work_status IN ('unassigned', 'assigned', 'rescheduled')
         ORDER BY scheduled_date ASC
         LIMIT 1
         FOR UPDATE`,
        [bookingId]
      );
      let occ = occCur.rows[0] || null;
      if (occ) {
        const occUpd = await client.query(
          `UPDATE public.work_occurrences
           SET assigned_staff_id = $2, work_status = 'assigned', updated_at = CURRENT_TIMESTAMP
           WHERE id = $1
           RETURNING *`,
          [occ.id, staffRow.id]
        );
        occ = occUpd.rows[0];
      } else {
        const occIns = await client.query(
          `INSERT INTO public.work_occurrences (
             booking_id, customer_id, business_unit_id, city_id, zone_id,
             scheduled_date, assigned_staff_id, work_status, contract_id
           ) VALUES (
             $1, $2, $3, $4, $5,
             COALESCE($6::date, CURRENT_DATE), $7, 'assigned', $8
           )
           ON CONFLICT (booking_id, scheduled_date) DO UPDATE
             SET assigned_staff_id = EXCLUDED.assigned_staff_id,
                 work_status = 'assigned',
                 updated_at = CURRENT_TIMESTAMP
           RETURNING *`,
          [
            booking.id,
            booking.customer_id,
            booking.business_unit_id || null,
            booking.city_id || null,
            booking.zone_id || null,
            booking.start_date || null,
            staffRow.id,
            booking.contract_id || null,
          ]
        );
        occ = occIns.rows[0];
      }

      await client.query(
        `INSERT INTO public.work_assignments (work_occurrence_id, staff_id, assignment_type, assigned_by)
         VALUES ($1, $2, 'primary', $3)`,
        [occ.id, staffRow.id, String(actor || 'admin')]
      );

      await recordBookingAudit(client, {
        bookingId,
        action: 'v1.booking.assign',
        actor,
        beforeState: { bookingStatus: currentStatus, workStatus: booking.work_status || null },
        afterState: {
          bookingStatus: 'assigned',
          workStatus: 'assigned',
          assignedStaffId: staffRow.id,
          workOccurrenceId: occ.id,
          idempotencyKey: idempotencyKey || null,
        },
      });

      return { booking: updatedBooking, workOccurrence: occ, idempotentReplay: false };
    });
  }

  async function startBookingWorkPg({
    bookingId,
    actor = 'staff',
    idempotencyKey = null,
    assertScope = null,
  }) {
    return withTransaction(db, async (client) => {
      await assertReady(client);
      const cur = await client.query(`SELECT * FROM public.bookings WHERE id = $1 FOR UPDATE`, [bookingId]);
      const booking = cur.rows[0];
      if (!booking) throw createBookingError('Booking not found', 404, 'BOOKING_NOT_FOUND');
      if (typeof assertScope === 'function') await assertScope(booking, client);

      if (await checkAuditIdempotency(client, { bookingId, action: 'v1.booking.start', idempotencyKey })) {
        return { booking, idempotentReplay: true };
      }

      const currentStatus = resolveEffectiveBookingStatus(booking);
      const allowed = ALLOWED_BOOKING_TRANSITIONS[currentStatus] || [];
      if (!allowed.includes('in_progress')) {
        throw createBookingError(
          `Cannot transition booking from '${currentStatus}' to 'in_progress'`,
          409,
          'INVALID_STATE_TRANSITION'
        );
      }

      const upd = await client.query(
        `UPDATE public.bookings
         SET booking_status = 'in_progress',
             work_status = 'in_progress',
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1
         RETURNING *`,
        [bookingId]
      );

      await client.query(
        `UPDATE public.work_occurrences
         SET work_status = 'in_progress', updated_at = CURRENT_TIMESTAMP
         WHERE booking_id = $1 AND work_status IN ('unassigned', 'assigned', 'rescheduled')`,
        [bookingId]
      );

      await recordBookingAudit(client, {
        bookingId,
        action: 'v1.booking.start',
        actor,
        beforeState: { bookingStatus: currentStatus, workStatus: booking.work_status || null },
        afterState: {
          bookingStatus: 'in_progress',
          workStatus: 'in_progress',
          idempotencyKey: idempotencyKey || null,
        },
      });

      return { booking: upd.rows[0], idempotentReplay: false };
    });
  }

  async function completeBookingWorkPg({
    bookingId,
    actor = 'staff',
    idempotencyKey = null,
    assertScope = null,
  }) {
    return withTransaction(db, async (client) => {
      await assertReady(client);
      const cur = await client.query(`SELECT * FROM public.bookings WHERE id = $1 FOR UPDATE`, [bookingId]);
      const booking = cur.rows[0];
      if (!booking) throw createBookingError('Booking not found', 404, 'BOOKING_NOT_FOUND');
      if (typeof assertScope === 'function') await assertScope(booking, client);

      const currentStatus = resolveEffectiveBookingStatus(booking);
      if (currentStatus === 'completed' || await checkAuditIdempotency(client, { bookingId, action: 'v1.booking.complete', idempotencyKey })) {
        return { booking, idempotentReplay: true };
      }

      const allowed = ALLOWED_BOOKING_TRANSITIONS[currentStatus] || [];
      if (!allowed.includes('completed')) {
        throw createBookingError(
          `Cannot transition booking from '${currentStatus}' to 'completed'`,
          409,
          'INVALID_STATE_TRANSITION'
        );
      }

      const upd = await client.query(
        `UPDATE public.bookings
         SET status = 'completed',
             booking_status = 'completed',
             work_status = 'completed',
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1
         RETURNING *`,
        [bookingId]
      );

      await client.query(
        `UPDATE public.work_occurrences
         SET work_status = 'completed', updated_at = CURRENT_TIMESTAMP
         WHERE booking_id = $1 AND work_status IN ('assigned', 'in_progress')`,
        [bookingId]
      );

      await recordBookingAudit(client, {
        bookingId,
        action: 'v1.booking.complete',
        actor,
        beforeState: { bookingStatus: currentStatus, workStatus: booking.work_status || null },
        afterState: {
          bookingStatus: 'completed',
          workStatus: 'completed',
          idempotencyKey: idempotencyKey || null,
        },
      });

      return { booking: upd.rows[0], idempotentReplay: false };
    });
  }

  return {
    checkReadiness,
    assertReady,
    getOperatingHours,
    listSlotReservations,
    listActiveSlotReservationRows,
    listClosures,
    validateSlotConstraints,
    reserveSlot,
    createBookingWithSlot,
    cancelBookingWithSlot,
    recordWorkOccurrenceOutcome,
    assignBookingStaffPg,
    startBookingWorkPg,
    completeBookingWorkPg,
  };
}

module.exports = {
  createBookingCalendarPgRepo,
  isValidSlotStep,
  computeOccupiedInterval,
  intervalsOverlap,
  evaluateIntervalCapacity,
};
