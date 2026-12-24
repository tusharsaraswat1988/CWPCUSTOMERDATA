/**
 * AttendanceReminderDispatcher
 *
 * Dispatches eligible attendance reminders via existing infrastructure ONLY:
 * - services/staffPushService.js (background Web Push system notifications)
 * - services/realtimeEventService.js (foreground Staff PWA SSE channel)
 *
 * Strict guarantees:
 * - Re-verifies authoritative attendance state immediately before dispatch.
 * - Claims unique reminderId atomically in state store before sending.
 * - Never marks a push as `delivered` unless the push provider explicitly confirms delivery.
 * - Never claims spoken female Hindi voice played in background push.
 */
'use strict';

const { buildReminderId } = require('./attendanceReminderState');

function createAttendanceReminderDispatcher({
  stateStore,
  staffPushService,
  realtimeEventService,
  recheckEligibility = null,
}) {
  if (!stateStore) throw new Error('stateStore is required');

  function buildPushPayload(evaluation, reminderId) {
    const isMorning = evaluation.reminderType === 'morning_checkin';
    const title = isMorning ? 'CWP चेक-इन अनुस्मारक' : 'CWP चेक-आउट अनुस्मारक';
    return {
      title,
      body: evaluation.message,
      category: 'attendance_reminder',
      reminderId,
      reminderType: evaluation.reminderType,
      operationalDate: evaluation.operationalDate,
      slotKey: evaluation.slotKey,
      tag: `cwp-att-${evaluation.operationalDate}-${evaluation.reminderType}-${evaluation.slotKey}`,
      url: `/staff/attendance?reminderId=${encodeURIComponent(reminderId)}&reminderType=${encodeURIComponent(evaluation.reminderType)}`,
      timestamp: new Date().toISOString(),
      voicePlayed: false, // Background push NEVER claims spoken voice played
    };
  }

  async function dispatchReminder({
    evaluation,
    channels = { push: true, sse: true },
    recheckContext = null,
  }) {
    if (!evaluation || !evaluation.eligible) {
      return {
        dispatched: false,
        suppressed: true,
        reason: evaluation?.reason || 'ineligible',
      };
    }

    const reminderId = buildReminderId({
      staffId: evaluation.staffId,
      shiftId: evaluation.shift?.shiftId || 'profile',
      operationalDate: evaluation.operationalDate,
      reminderType: evaluation.reminderType,
      slotKey: evaluation.slotKey,
    });

    // Duplicate prevention check before re-check
    if (stateStore.hasReminderForKey(reminderId)) {
      return {
        dispatched: false,
        duplicate: true,
        reminderId,
        existing: stateStore.getReminder(reminderId),
      };
    }

    // Re-verify authoritative state right before dispatch (closes race window when staff checks in/out during scheduling)
    if (typeof recheckEligibility === 'function' && recheckContext) {
      const fresh = await recheckEligibility(recheckContext);
      if (!fresh || !fresh.eligible) {
        const suppressed = stateStore.recordSuppressed({
          reminderId,
          staffId: evaluation.staffId,
          staffCode: evaluation.staffCode,
          staffName: evaluation.staffName,
          businessUnitId: evaluation.businessUnitId,
          cityId: evaluation.cityId,
          shiftId: evaluation.shift?.shiftId || 'profile',
          operationalDate: evaluation.operationalDate,
          reminderType: evaluation.reminderType,
          slotKey: evaluation.slotKey,
          reason: fresh?.reason || 'state_changed_before_dispatch',
        });
        return {
          dispatched: false,
          suppressed: true,
          reminderId,
          reason: suppressed.suppressedReason,
        };
      }
      evaluation = fresh;
    }

    // Claim idempotency slot before dispatching
    const claim = stateStore.claimReminder({
      reminderId,
      staffId: evaluation.staffId,
      staffCode: evaluation.staffCode,
      staffName: evaluation.staffName,
      businessUnitId: evaluation.businessUnitId,
      cityId: evaluation.cityId,
      shiftId: evaluation.shift?.shiftId || 'profile',
      operationalDate: evaluation.operationalDate,
      reminderType: evaluation.reminderType,
      slotKey: evaluation.slotKey,
      message: evaluation.message,
      channel: channels.push && channels.sse ? 'push_and_sse' : channels.push ? 'push' : 'sse',
    });

    if (!claim.claimed) {
      return {
        dispatched: false,
        duplicate: true,
        reminderId,
        existing: claim.existing,
      };
    }

    const payload = buildPushPayload(evaluation, reminderId);
    let sseNotified = 0;
    let pushAttempts = 0;
    let pushSent = 0;
    let pushSchemaPending = false;
    let pushError = null;
    let providerConfirmedDelivered = false;

    // 1. Live foreground SSE event (if connected)
    if (channels.sse && realtimeEventService && typeof realtimeEventService.emitStaffEvent === 'function') {
      try {
        sseNotified = realtimeEventService.emitStaffEvent({
          staffId: evaluation.staffId,
          staffCode: evaluation.staffCode,
          type: 'ATTENDANCE_REMINDER',
          data: payload,
        }) || 0;
      } catch (err) {
        // Non-fatal; push still proceeds
        pushError = err.message;
      }
    }

    // 2. Background Web Push (via existing staffPushService)
    if (channels.push && staffPushService && typeof staffPushService.sendPushToStaff === 'function') {
      pushAttempts = 1;
      try {
        const pushRes = await staffPushService.sendPushToStaff({
          staffId: evaluation.staffId,
          staffCode: evaluation.staffCode,
          payload,
        });
        pushSent = Number(pushRes?.sent || 0);
        pushSchemaPending = Boolean(pushRes?.schemaPending);
        // Standard Web Push HTTP 201 only indicates push service acceptance, NOT device delivery
        providerConfirmedDelivered = Boolean(pushRes?.deliveryConfirmed === true);
      } catch (err) {
        pushError = err?.message || 'push_dispatch_error';
      }
    }

    const anyChannelReached = sseNotified > 0 || pushSent > 0;
    const finalStatus = providerConfirmedDelivered
      ? 'delivered'
      : anyChannelReached
      ? 'dispatched'
      : pushError && !pushSchemaPending
      ? 'failed'
      : pushSchemaPending
      ? 'scheduled' // waiting for client poll/SSE or push schema migration
      : 'dispatched';

    const updated = stateStore.updateStatus(
      reminderId,
      {
        status: finalStatus,
        pushDispatchAttempts: pushAttempts,
        pushConfirmedDelivered: providerConfirmedDelivered,
        pushSchemaPending,
        sseClientsNotified: sseNotified,
        dispatchedAt: anyChannelReached ? new Date().toISOString() : null,
        deliveredAt: providerConfirmedDelivered ? new Date().toISOString() : null,
        error: pushError,
      },
      finalStatus
    );

    return {
      dispatched: anyChannelReached,
      reminderId,
      status: finalStatus,
      pushSent,
      pushAttempts,
      pushSchemaPending,
      deliveryConfirmed: providerConfirmedDelivered,
      sseNotified,
      error: pushError,
      record: updated,
      payload,
    };
  }

  return {
    buildPushPayload,
    dispatchReminder,
  };
}

module.exports = {
  createAttendanceReminderDispatcher,
};
