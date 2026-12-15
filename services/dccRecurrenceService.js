/**
 * DCC Recurring Operations Service (Phase 4 — Objective E)
 *
 * - Generates recurring occurrences ONLY for recurring services (never Car Washing)
 * - Cycle anniversary anchored on first booking date (clamped cleanly in shorter months)
 * - Integrates operational calendar closures & weekly off
 * - Separates company_missed (carry-forward eligible) from customer_unavailable
 * - Concurrent-safe idempotency via unique (bookingId, scheduledDate) key
 */
const crypto = require('crypto');
const operationalCalendarService = require('./operationalCalendarService');

function computeAnniversaryCycleRange(anchorDateStr, targetDateStr) {
  const anchorDay = Number(anchorDateStr.split('-')[2]);
  const [yStr, mStr, dStr] = targetDateStr.split('-');
  let y = Number(yStr);
  let m = Number(mStr);
  const d = Number(dStr);

  const daysInMonth = (yr, mo) => new Date(Date.UTC(yr, mo, 0)).getUTCDate();
  const clampedStartDay = Math.min(anchorDay, daysInMonth(y, m));

  let cycleStartYear = y;
  let cycleStartMonth = m;
  if (d < clampedStartDay) {
    cycleStartMonth -= 1;
    if (cycleStartMonth < 1) {
      cycleStartMonth = 12;
      cycleStartYear -= 1;
    }
  }
  const startDay = Math.min(anchorDay, daysInMonth(cycleStartYear, cycleStartMonth));
  const cycleStart = `${cycleStartYear}-${String(cycleStartMonth).padStart(2, '0')}-${String(startDay).padStart(2, '0')}`;

  let nextMonth = cycleStartMonth + 1;
  let nextYear = cycleStartYear;
  if (nextMonth > 12) {
    nextMonth = 1;
    nextYear += 1;
  }
  const nextAnchorDay = Math.min(anchorDay, daysInMonth(nextYear, nextMonth));
  const nextCycleStart = `${nextYear}-${String(nextMonth).padStart(2, '0')}-${String(nextAnchorDay).padStart(2, '0')}`;
  const cycleEnd = operationalCalendarService.addDaysIst(nextCycleStart, -1);

  return { cycleStart, cycleEnd };
}

function createInMemoryDccStore() {
  return {
    occurrences: new Map(), // `${bookingId}:${dateStr}` -> occurrence
    carryForwards: []
  };
}

function createDccRecurrenceEngine(calendarEngine, store = createInMemoryDccStore()) {
  function generateForDate(bookings = [], targetDateStr = operationalCalendarService.formatIstDate()) {
    const created = [];
    const skipped = [];

    for (const b of bookings) {
      if (!b || b.status !== 'active') continue;
      if (b.serviceModel !== 'recurring') {
        skipped.push({ bookingId: b.id, reason: 'non_recurring_service' });
        continue;
      }

      const key = `${b.id}:${targetDateStr}`;
      if (store.occurrences.has(key)) {
        skipped.push({ bookingId: b.id, reason: 'already_generated' });
        continue;
      }

      const dayEval = calendarEngine.evaluateDate({
        dateStr: targetDateStr,
        businessUnitId: b.businessUnitId,
        cityId: b.cityId,
        zoneId: b.zoneId
      });

      if (!dayEval.isOpen) {
        if (dayEval.closurePolicy === 'carry_forward') {
          store.carryForwards.push({
            id: crypto.randomUUID(),
            bookingId: b.id,
            originalDate: targetDateStr,
            reason: dayEval.reason,
            status: 'pending'
          });
        }
        skipped.push({ bookingId: b.id, reason: dayEval.reason, policy: dayEval.closurePolicy });
        continue;
      }

      if (b.frequency === 'alternate') {
        const startMs = new Date(`${b.startDate}T12:00:00+05:30`).getTime();
        const curMs = new Date(`${targetDateStr}T12:00:00+05:30`).getTime();
        const diffDays = Math.round((curMs - startMs) / 86400000);
        if (diffDays % 2 !== 0) {
          skipped.push({ bookingId: b.id, reason: 'alternate_day_off' });
          continue;
        }
      }

      const cycle = computeAnniversaryCycleRange(b.startDate, targetDateStr);
      const occ = {
        id: crypto.randomUUID(),
        bookingId: b.id,
        customerId: b.customerId,
        vehicleId: b.vehicleId,
        businessUnitId: b.businessUnitId,
        cityId: b.cityId,
        zoneId: b.zoneId,
        scheduledDate: targetDateStr,
        assignedStaffId: b.assignedStaffId || null,
        cycleStart: cycle.cycleStart,
        cycleEnd: cycle.cycleEnd,
        outcome: 'pending',
        createdAt: new Date().toISOString()
      };
      store.occurrences.set(key, occ);
      created.push(occ);
    }

    return { created, skipped };
  }

  function recordOutcome(bookingId, dateStr, outcome, { actor = 'admin', reason = null } = {}) {
    const key = `${bookingId}:${dateStr}`;
    const occ = store.occurrences.get(key);
    if (!occ) throw new Error('DCC occurrence not found');
    if (!['completed', 'company_missed', 'customer_unavailable', 'customer_skipped'].includes(outcome)) {
      throw new Error(`Invalid DCC outcome: ${outcome}`);
    }
    occ.outcome = outcome;
    occ.updatedBy = actor;
    occ.reason = reason;
    if (outcome === 'company_missed') {
      store.carryForwards.push({
        id: crypto.randomUUID(),
        bookingId,
        originalDate: dateStr,
        reason: reason || 'company_missed',
        status: 'pending'
      });
    }
    return occ;
  }

  return {
    store,
    computeAnniversaryCycleRange,
    generateForDate,
    recordOutcome
  };
}

module.exports = {
  computeAnniversaryCycleRange,
  createInMemoryDccStore,
  createDccRecurrenceEngine
};
