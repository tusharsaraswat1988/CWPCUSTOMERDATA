/**
 * Dynamic Slot & Capacity Engine (Phase 4 — Objective C)
 *
 * - Configurable slot step (default 15 min) & hourly capacity (default 8)
 * - Service-duration-aware occupancy across consecutive steps
 * - Atomic slot reservation, expiry cleanup, release & idempotent confirmation
 */
const crypto = require('crypto');
const operationalCalendarService = require('./operationalCalendarService');

function createSlotError(message, statusCode = 409, code = 'SLOT_ERROR', details = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  if (details) err.details = details;
  return err;
}

function formatMinutesAsTime(totalMin) {
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function createInMemorySlotStore() {
  return {
    reservations: new Map(), // id -> reservation
    byIdempotency: new Map() // key -> reservationId
  };
}

function createSlotEngine(calendarEngine, store = createInMemorySlotStore()) {
  function purgeExpired(nowMs = Date.now()) {
    let expiredCount = 0;
    for (const res of store.reservations.values()) {
      if (res.status === 'reserved' && new Date(res.expiresAt).getTime() <= nowMs) {
        res.status = 'expired';
        expiredCount++;
      }
    }
    return expiredCount;
  }

  function getOccupiedStepsCount({ cityId = null, zoneId = null, dateStr, stepMin, nowMs = Date.now() }) {
    purgeExpired(nowMs);
    let count = 0;
    for (const res of store.reservations.values()) {
      if (res.status !== 'reserved' && res.status !== 'confirmed') continue;
      if (res.dateStr !== dateStr) continue;
      if (cityId && res.cityId && String(res.cityId) !== String(cityId)) continue;
      if (zoneId && res.zoneId && String(res.zoneId) !== String(zoneId)) continue;
      if (stepMin >= res.startMin && stepMin < res.endMin) {
        count++;
      }
    }
    return count;
  }

  function getAvailableSlots({
    businessUnitId = null,
    cityId = null,
    zoneId = null,
    dateStr,
    durationMinutes = 30,
    nowMs = Date.now()
  }) {
    const dayEval = calendarEngine.evaluateDate({ dateStr, businessUnitId, cityId, zoneId });
    if (!dayEval.isOpen) {
      return { isOpen: false, reason: dayEval.reason, closurePolicy: dayEval.closurePolicy, slots: [] };
    }

    const cfg = dayEval.config;
    const step = cfg.slotStepMinutes;
    const capacity = dayEval.hourlyCapacity;
    const openMin = operationalCalendarService.parseTimeMinutes(cfg.openTime);
    const closeMin = operationalCalendarService.parseTimeMinutes(cfg.closeTime);
    const dur = Math.max(step, Number(durationMinutes) || step);

    const slots = [];
    for (let start = openMin; start + dur <= closeMin; start += step) {
      let maxOccupied = 0;
      for (let s = start; s < start + dur; s += step) {
        const occ = getOccupiedStepsCount({ cityId, zoneId, dateStr, stepMin: s, nowMs });
        if (occ > maxOccupied) maxOccupied = occ;
      }
      slots.push({
        time: formatMinutesAsTime(start),
        endTime: formatMinutesAsTime(start + dur),
        remainingCapacity: Math.max(0, capacity - maxOccupied),
        capacity,
        available: maxOccupied < capacity
      });
    }
    return { isOpen: true, reason: dayEval.reason, stepMinutes: step, slots };
  }

  function reserveSlot({
    businessUnitId = null,
    cityId = null,
    zoneId = null,
    dateStr,
    startTime,
    durationMinutes = 30,
    ttlMs = 15 * 60 * 1000,
    idempotencyKey = null,
    bookingId = null,
    nowMs = Date.now()
  }) {
    if (idempotencyKey && store.byIdempotency.has(idempotencyKey)) {
      const existing = store.reservations.get(store.byIdempotency.get(idempotencyKey));
      if (existing && existing.status !== 'expired' && existing.status !== 'released') {
        return { idempotentReplay: true, reservation: existing };
      }
    }

    const dayEval = calendarEngine.evaluateDate({ dateStr, businessUnitId, cityId, zoneId });
    if (!dayEval.isOpen) {
      throw createSlotError(`Operational date ${dateStr} is closed (${dayEval.reason})`, 409, 'DATE_CLOSED');
    }

    const cfg = dayEval.config;
    const step = cfg.slotStepMinutes;
    const capacity = dayEval.hourlyCapacity;
    const startMin = operationalCalendarService.parseTimeMinutes(startTime);
    const openMin = operationalCalendarService.parseTimeMinutes(cfg.openTime);
    const closeMin = operationalCalendarService.parseTimeMinutes(cfg.closeTime);
    const dur = Math.max(step, Number(durationMinutes) || step);

    if (startMin === null || startMin < openMin || startMin + dur > closeMin) {
      throw createSlotError('Requested slot is outside operating hours', 400, 'OUTSIDE_OPERATING_HOURS');
    }

    for (let s = startMin; s < startMin + dur; s += step) {
      const occ = getOccupiedStepsCount({ cityId, zoneId, dateStr, stepMin: s, nowMs });
      if (occ >= capacity) {
        throw createSlotError(`Slot capacity exhausted at ${formatMinutesAsTime(s)}`, 409, 'SLOT_CAPACITY_EXHAUSTED', {
          capacity,
          occupied: occ,
          time: formatMinutesAsTime(s)
        });
      }
    }

    const reservation = {
      id: crypto.randomUUID(),
      businessUnitId,
      cityId,
      zoneId,
      dateStr,
      startTime: formatMinutesAsTime(startMin),
      endTime: formatMinutesAsTime(startMin + dur),
      startMin,
      endMin: startMin + dur,
      bookingId: bookingId || null,
      status: 'reserved',
      expiresAt: new Date(nowMs + ttlMs).toISOString(),
      createdAt: new Date(nowMs).toISOString()
    };
    store.reservations.set(reservation.id, reservation);
    if (idempotencyKey) {
      store.byIdempotency.set(idempotencyKey, reservation.id);
    }
    return { idempotentReplay: false, reservation };
  }

  function confirmReservation(reservationId, { bookingId = null, nowMs = Date.now() } = {}) {
    purgeExpired(nowMs);
    const res = store.reservations.get(reservationId);
    if (!res) throw createSlotError('Slot reservation not found', 404, 'RESERVATION_NOT_FOUND');
    if (res.status === 'confirmed') {
      return { idempotentReplay: true, reservation: res };
    }
    if (res.status !== 'reserved') {
      throw createSlotError(`Cannot confirm reservation in status '${res.status}'`, 409, 'RESERVATION_INVALID_STATE');
    }
    res.status = 'confirmed';
    if (bookingId) res.bookingId = bookingId;
    res.confirmedAt = new Date(nowMs).toISOString();
    return { idempotentReplay: false, reservation: res };
  }

  function releaseReservation(reservationId) {
    const res = store.reservations.get(reservationId);
    if (!res) return null;
    if (res.status === 'released') return res;
    res.status = 'released';
    res.releasedAt = new Date().toISOString();
    return res;
  }

  return {
    store,
    purgeExpired,
    getAvailableSlots,
    reserveSlot,
    confirmReservation,
    releaseReservation
  };
}

module.exports = {
  createSlotError,
  createInMemorySlotStore,
  createSlotEngine
};
