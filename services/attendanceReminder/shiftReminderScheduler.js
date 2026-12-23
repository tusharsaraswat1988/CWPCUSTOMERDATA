/**
 * ShiftReminderScheduler (Phase 3 Hardened)
 *
 * Server-side scheduler & orchestrator for STAFF-ATTENDANCE-VOICE-01.
 * - Uses advisory lock when available for multi-instance safety.
 * - Supports optional pilotStaffIds allowlist (D-VOICE-07).
 * - Dispatches only the latest valid non-expired 15-min slot (no backlog storm).
 * - Checks both today and yesterday (cross-midnight shifts).
 * - Integrates seamlessly with durable PG store or in-memory test store.
 */
'use strict';

const operationalCalendarService = require('../operationalCalendarService');
const {
  evaluateMorningReminder,
  evaluateCheckoutReminder,
  resolveShiftWindow,
  buildCheckoutScheduleSlots,
  DEFAULT_MAX_CHECKOUT_OVERDUE_MINUTES,
} = require('./attendanceReminderEngine');
const { buildReminderId } = require('./attendanceReminderState');

function parsePilotAllowlist(raw) {
  if (!raw) return null;
  if (Array.isArray(raw)) {
    const cleaned = raw.map((x) => String(x || '').trim()).filter(Boolean);
    return cleaned.length > 0 ? new Set(cleaned.map((s) => s.toUpperCase())) : null;
  }
  const parts = String(raw).split(',').map((x) => x.trim()).filter(Boolean);
  return parts.length > 0 ? new Set(parts.map((s) => s.toUpperCase())) : null;
}

function createShiftReminderScheduler({
  engine = {
    evaluateMorningReminder,
    evaluateCheckoutReminder,
    resolveShiftWindow,
    buildCheckoutScheduleSlots,
  },
  stateStore,
  dispatcher,
  dataProvider,
  db = null,
  realtimeEventService = null,
  jobRunnerService = null,
  intervalMs = 60 * 1000,
  maxOverdueMinutes = DEFAULT_MAX_CHECKOUT_OVERDUE_MINUTES,
  pilotStaffIds = process.env.ATTENDANCE_REMINDER_PILOT_STAFF_IDS || null,
}) {
  if (!stateStore) throw new Error('stateStore is required');
  if (!dispatcher) throw new Error('dispatcher is required');
  if (!dataProvider) throw new Error('dataProvider is required');

  const allowlist = parsePilotAllowlist(pilotStaffIds);
  let timer = null;
  let running = false;

  async function evaluateAndDispatchMorningForStaff({ staffIdOrCode, now = new Date() }) {
    const ctx = await dataProvider.loadStaffReminderContext({ staffIdOrCode, now });
    if (!ctx || !ctx.staff) {
      return { shouldAnnounce: false, reason: 'staff_not_found' };
    }

    const operationalDate = operationalCalendarService.formatIstDate(now instanceof Date ? now : new Date(now));
    const evaluation = engine.evaluateMorningReminder({ ...ctx, now, operationalDate });

    if (evaluation.eligible && typeof stateStore.recordEligibleStaff === 'function') {
      stateStore.recordEligibleStaff({ operationalDate, staffId: evaluation.staffId });
    }

    const existingMorning = await stateStore.hasSuccessfulMorningForDate({
      staffId: evaluation.staffId || ctx.staff.id || ctx.staff.staffId,
      operationalDate,
    });
    if (existingMorning) {
      return {
        shouldAnnounce: false,
        alreadyAnnounced: true,
        reason: 'already_announced_today',
        reminder: existingMorning,
        shift: evaluation.shift || engine.resolveShiftWindow(ctx.schedule, ctx.staff),
        operationalDate,
      };
    }

    const reminderId = buildReminderId({
      staffId: ctx.staff.id || ctx.staff.staffId,
      shiftId: ctx.schedule?.shift_id || 'profile',
      operationalDate,
      reminderType: 'morning_checkin',
      slotKey: 'morning',
    });

    if (!evaluation.eligible) {
      if (['already_checked_in', 'already_checked_out', 'weekly_off', 'holiday', 'approved_leave', 'shift_unconfigured'].includes(evaluation.reason)) {
        await stateStore.recordSuppressed({
          reminderId,
          staffId: ctx.staff.id || ctx.staff.staffId,
          staffCode: ctx.staff.staff_code || ctx.staff.staffCode || null,
          staffName: ctx.staff.name || '',
          businessUnitId: ctx.staff.business_unit_id || null,
          cityId: ctx.staff.city_id || null,
          shiftId: ctx.schedule?.shift_id || 'profile',
          shiftSource: ctx.schedule?.source || 'staff_profile',
          operationalDate,
          reminderType: 'morning_checkin',
          slotKey: 'morning',
          reason: evaluation.reason,
        });
      }
      return {
        shouldAnnounce: false,
        alreadyAnnounced: false,
        reason: evaluation.reason,
        shift: evaluation.shift || engine.resolveShiftWindow(ctx.schedule, ctx.staff),
        operationalDate,
      };
    }

    const claim = await stateStore.claimReminderSlot({
      reminderId,
      staffId: evaluation.staffId,
      staffCode: evaluation.staffCode,
      staffName: evaluation.staffName,
      businessUnitId: evaluation.businessUnitId,
      cityId: evaluation.cityId,
      shiftId: evaluation.shift?.shiftId || 'profile',
      shiftSource: evaluation.shift?.source || 'staff_profile',
      operationalDate,
      reminderType: 'morning_checkin',
      slotKey: 'morning',
      channel: 'voice_app_open',
    });

    if (!claim.claimed) {
      return {
        shouldAnnounce: false,
        alreadyAnnounced: true,
        reason: 'already_announced_today',
        reminder: claim.existing,
        shift: evaluation.shift,
        operationalDate,
      };
    }

    const dispatched = await stateStore.finalizeReminder({
      reminderUuid: claim.record.id,
      reminderId,
      claimOwner: claim.claimOwner,
      status: 'dispatched',
      dispatchedAt: new Date().toISOString(),
    });

    return {
      shouldAnnounce: true,
      alreadyAnnounced: false,
      reminderId,
      reminder: dispatched,
      message: evaluation.message,
      reminderType: 'morning_checkin',
      staffName: evaluation.staffName,
      shift: evaluation.shift,
      operationalDate,
      isLateOpen: Boolean(evaluation.isLateOpen),
    };
  }

  async function evaluateAndDispatchCheckoutForStaff({ staffIdOrCode, operationalDate, now = new Date(), useDeterministicClock = false }) {
    const ctx = await dataProvider.loadStaffReminderContext({ staffIdOrCode, operationalDate, now });
    if (!ctx || !ctx.staff) return { dispatched: false, reason: 'staff_not_found' };

    const evaluation = engine.evaluateCheckoutReminder({
      ...ctx,
      now,
      operationalDate,
      maxOverdueMinutes,
    });

    if (!evaluation.eligible) {
      return { dispatched: false, reason: evaluation.reason, operationalDate };
    }

    if (typeof stateStore.recordEligibleStaff === 'function') {
      stateStore.recordEligibleStaff({ operationalDate, staffId: evaluation.staffId });
    }

    return dispatcher.dispatchReminder({
      evaluation,
      channels: { push: true, sse: true },
      recheckContext: { staffIdOrCode, operationalDate, now, useDeterministicClock },
    });
  }

  async function runCycle({ now = new Date(), staffIds = null, useDeterministicClock = false } = {}) {
    if (running) return { skipped: true, reason: 'cycle_already_running' };
    running = true;

    let lockClient = null;
    let lockAcquired = false;

    const summary = {
      checkedStaff: 0,
      dispatched: 0,
      duplicates: 0,
      suppressed: 0,
      errors: 0,
      pilotRestricted: Boolean(allowlist),
      results: [],
    };

    try {
      // Optional multi-instance Postgres advisory lock
      if (db && typeof db.connect === 'function' && typeof stateStore.tryAcquireCycleLock === 'function') {
        try {
          lockClient = await db.connect();
          lockAcquired = await stateStore.tryAcquireCycleLock(lockClient);
          if (!lockAcquired) {
            return { skipped: true, reason: 'advisory_lock_held' };
          }
        } catch {
          if (lockClient) {
            try { lockClient.release(); } catch {}
            lockClient = null;
          }
        }
      }

      const todayDate = operationalCalendarService.formatIstDate(now instanceof Date ? now : new Date(now));
      const yesterdayDate = operationalCalendarService.addDaysIst(todayDate, -1);

      let list = Array.isArray(staffIds)
        ? staffIds
        : await dataProvider.listActiveStaffIds({ now });

      if (allowlist && !Array.isArray(staffIds)) {
        list = (list || []).filter((id) => allowlist.has(String(id).toUpperCase()));
      }

      for (const staffIdOrCode of list || []) {
        summary.checkedStaff += 1;
        for (const opDate of [todayDate, yesterdayDate]) {
          try {
            const res = await evaluateAndDispatchCheckoutForStaff({
              staffIdOrCode,
              operationalDate: opDate,
              now,
              useDeterministicClock,
            });
            summary.results.push({ staffIdOrCode, operationalDate: opDate, ...res });
            if (res.dispatched) summary.dispatched += 1;
            else if (res.duplicate) summary.duplicates += 1;
            else if (res.suppressed) summary.suppressed += 1;
          } catch (err) {
            summary.errors += 1;
            summary.results.push({ staffIdOrCode, operationalDate: opDate, error: err.message });
          }
        }
      }
      return summary;
    } finally {
      if (lockClient && lockAcquired && typeof stateStore.releaseCycleLock === 'function') {
        await stateStore.releaseCycleLock(lockClient);
      }
      if (lockClient) {
        try { lockClient.release(); } catch {}
      }
      running = false;
    }
  }

  async function cancelRemindersOnCheckout({ staffId, staffCode = null, operationalDate = null, reason = 'checkout_completed' }) {
    const today = operationalDate || operationalCalendarService.formatIstDate();
    const res = await stateStore.cancelPendingCheckoutReminders({ staffId, operationalDate: today, reason });

    if (realtimeEventService && typeof realtimeEventService.emitStaffEvent === 'function') {
      try {
        realtimeEventService.emitStaffEvent({
          staffId,
          staffCode,
          type: 'ATTENDANCE_REMINDER_CANCELLED',
          data: { operationalDate: today, reason, timestamp: new Date().toISOString() },
        });
      } catch {}
    }

    return res;
  }

  async function acknowledgeReminder({ staffId, staffCode = null, reminderId, displayed = false, voicePlayed = false, voiceError = null }) {
    return stateStore.acknowledgeReminder({
      staffId,
      staffCode,
      reminderKey: reminderId,
      displayed,
      voicePlayed,
      voiceError,
    });
  }

  function start() {
    if (timer) return false;
    timer = setInterval(() => {
      const execute = () => runCycle({ now: new Date() });
      const promise = jobRunnerService && typeof jobRunnerService.runTrackedJob === 'function'
        ? jobRunnerService.runTrackedJob('attendance_reminder_cycle', execute, { persistToDb: false })
        : execute();
      promise.catch((err) => {
        console.warn('[AttendanceReminderScheduler] Cycle error:', err.message);
      });
    }, intervalMs);
    if (typeof timer.unref === 'function') timer.unref();
    return true;
  }

  function stop() {
    if (!timer) return false;
    clearInterval(timer);
    timer = null;
    return true;
  }

  function isRunning() {
    return Boolean(timer);
  }

  return {
    evaluateAndDispatchMorningForStaff,
    evaluateAndDispatchCheckoutForStaff,
    runCycle,
    cancelRemindersOnCheckout,
    acknowledgeReminder,
    start,
    stop,
    isRunning,
  };
}

module.exports = {
  parsePilotAllowlist,
  createShiftReminderScheduler,
};
