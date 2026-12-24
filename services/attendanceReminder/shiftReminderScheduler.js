/**
 * ShiftReminderScheduler
 *
 * Server-side scheduler & orchestrator for STAFF-ATTENDANCE-VOICE-01.
 * Owns checkout reminder timing (15m before shift end, at shift end, every 15m after)
 * and idempotent morning check-in announcement checks.
 *
 * Never relies on browser setInterval for scheduled reminders.
 * Checks both current operational date and previous operational date (for cross-midnight shifts).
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
  realtimeEventService = null,
  jobRunnerService = null,
  intervalMs = 60 * 1000,
  maxOverdueMinutes = DEFAULT_MAX_CHECKOUT_OVERDUE_MINUTES,
}) {
  if (!stateStore) throw new Error('stateStore is required');
  if (!dispatcher) throw new Error('dispatcher is required');
  if (!dataProvider) throw new Error('dataProvider is required');

  let timer = null;
  let running = false;

  async function evaluateAndDispatchMorningForStaff({ staffIdOrCode, now = new Date() }) {
    const ctx = await dataProvider.loadStaffReminderContext({ staffIdOrCode, now });
    if (!ctx || !ctx.staff) {
      return { shouldAnnounce: false, reason: 'staff_not_found' };
    }

    const operationalDate = operationalCalendarService.formatIstDate(now instanceof Date ? now : new Date(now));
    const evaluation = engine.evaluateMorningReminder({
      ...ctx,
      now,
      operationalDate,
    });

    if (evaluation.eligible) {
      stateStore.recordEligibleStaff({ operationalDate, staffId: evaluation.staffId });
    }

    // Check duplicate morning announcement across any device for this staff/date
    const existingMorning = stateStore.hasSuccessfulMorningForDate({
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

    if (!evaluation.eligible) {
      const reminderId = buildReminderId({
        staffId: ctx.staff.id || ctx.staff.staffId,
        shiftId: ctx.schedule?.shift_id || 'profile',
        operationalDate,
        reminderType: 'morning_checkin',
        slotKey: 'morning',
      });
      if (['already_checked_in', 'already_checked_out', 'weekly_off', 'holiday', 'approved_leave', 'shift_unconfigured'].includes(evaluation.reason)) {
        stateStore.recordSuppressed({
          reminderId,
          staffId: ctx.staff.id || ctx.staff.staffId,
          staffCode: ctx.staff.staff_code || ctx.staff.staffCode || null,
          staffName: ctx.staff.name || '',
          businessUnitId: ctx.staff.business_unit_id || null,
          cityId: ctx.staff.city_id || null,
          shiftId: ctx.schedule?.shift_id || 'profile',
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

    // Morning check-in announcement plays on the open app (do not double-push on morning open unless explicitly desired)
    const reminderId = buildReminderId({
      staffId: evaluation.staffId,
      shiftId: evaluation.shift?.shiftId || 'profile',
      operationalDate,
      reminderType: 'morning_checkin',
      slotKey: 'morning',
    });

    const claim = stateStore.claimReminder({
      reminderId,
      staffId: evaluation.staffId,
      staffCode: evaluation.staffCode,
      staffName: evaluation.staffName,
      businessUnitId: evaluation.businessUnitId,
      cityId: evaluation.cityId,
      shiftId: evaluation.shift?.shiftId || 'profile',
      operationalDate,
      reminderType: 'morning_checkin',
      slotKey: 'morning',
      message: evaluation.message,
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

    const dispatched = stateStore.updateStatus(
      reminderId,
      {
        status: 'dispatched',
        dispatchedAt: new Date().toISOString(),
        channel: 'voice_app_open',
      },
      'dispatched'
    );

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

  async function evaluateAndDispatchCheckoutForStaff({ staffIdOrCode, operationalDate, now = new Date() }) {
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

    stateStore.recordEligibleStaff({ operationalDate, staffId: evaluation.staffId });

    return dispatcher.dispatchReminder({
      evaluation,
      channels: { push: true, sse: true },
      recheckContext: { staffIdOrCode, operationalDate, now },
    });
  }

  async function runCycle({ now = new Date(), staffIds = null } = {}) {
    if (running) {
      return { skipped: true, reason: 'cycle_already_running' };
    }
    running = true;
    const summary = {
      checkedStaff: 0,
      dispatched: 0,
      duplicates: 0,
      suppressed: 0,
      errors: 0,
      results: [],
    };
    try {
      const todayDate = operationalCalendarService.formatIstDate(now instanceof Date ? now : new Date(now));
      const yesterdayDate = operationalCalendarService.addDaysIst(todayDate, -1);

      const list = Array.isArray(staffIds)
        ? staffIds
        : await dataProvider.listActiveStaffIds({ now });

      for (const staffIdOrCode of list || []) {
        summary.checkedStaff += 1;
        // Check today and yesterday (for cross-midnight shifts that started yesterday)
        for (const opDate of [todayDate, yesterdayDate]) {
          try {
            const res = await evaluateAndDispatchCheckoutForStaff({
              staffIdOrCode,
              operationalDate: opDate,
              now,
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
      running = false;
    }
  }

  function cancelRemindersOnCheckout({ staffId, staffCode = null, operationalDate = null, reason = 'checkout_completed' }) {
    const today = operationalDate || operationalCalendarService.formatIstDate();
    const res1 = stateStore.cancelPendingCheckoutReminders({ staffId, operationalDate: today, reason });
    const res2 = staffCode && String(staffCode).toUpperCase() !== String(staffId).toUpperCase()
      ? stateStore.cancelPendingCheckoutReminders({ staffId: staffCode, operationalDate: today, reason })
      : { cancelledCount: 0, hadCheckoutReminder: false };

    // Notify connected Staff PWA tabs immediately so foreground speech/banners cancel
    if (realtimeEventService && typeof realtimeEventService.emitStaffEvent === 'function') {
      try {
        realtimeEventService.emitStaffEvent({
          staffId,
          staffCode,
          type: 'ATTENDANCE_REMINDER_CANCELLED',
          data: {
            operationalDate: today,
            reason,
            timestamp: new Date().toISOString(),
          },
        });
      } catch (_) {}
    }

    return {
      cancelledCount: res1.cancelledCount + res2.cancelledCount,
      hadCheckoutReminder: res1.hadCheckoutReminder || res2.hadCheckoutReminder,
    };
  }

  function acknowledgeReminder({ staffId, staffCode = null, reminderId, displayed = false, voicePlayed = false, voiceError = null }) {
    const existing = stateStore.getReminder(reminderId);
    if (!existing) {
      return { ok: false, statusCode: 404, code: 'REMINDER_NOT_FOUND', error: 'Reminder not found' };
    }
    const allowedKeys = new Set(
      [staffId, staffCode].filter(Boolean).map((k) => String(k).trim().toUpperCase())
    );
    const owns = allowedKeys.has(existing.staffIdNormalized) ||
      (existing.staffCode && allowedKeys.has(String(existing.staffCode).trim().toUpperCase()));
    if (!owns) {
      return { ok: false, statusCode: 403, code: 'REMINDER_FORBIDDEN', error: 'Reminder does not belong to you' };
    }

    const nowIso = new Date().toISOString();
    const patch = {
      status: 'acknowledged',
      acknowledgedAt: existing.acknowledgedAt || nowIso,
    };
    if (displayed && !existing.displayedAt) patch.displayedAt = nowIso;
    if (voicePlayed) patch.voicePlayed = true;
    if (voiceError) patch.voiceError = String(voiceError).slice(0, 200);

    const updated = stateStore.updateStatus(reminderId, patch, 'acknowledged');
    return { ok: true, reminder: updated };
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
  createShiftReminderScheduler,
};
