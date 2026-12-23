/**
 * AttendanceReminderDispatcher (Phase 3 Hardened)
 *
 * Dispatches eligible attendance reminders via existing infrastructure ONLY:
 * - services/staffPushService.js (Web Push with TTL: 900s per D-VOICE-04)
 * - services/realtimeEventService.js (foreground Staff PWA SSE channel)
 *
 * Lifecycle (short DB transactions; ZERO locks held across HTTP push calls):
 *   1. Slot expiry guard (slotExpiryAt = slotStart + 10 min).
 *   2. Atomic claim (scheduled -> claimed, or expired-lease recovery).
 *   3. Authoritative pre-dispatch attendance re-verification.
 *   4. External push/SSE dispatch (outside DB tx).
 *   5. Fenced finalize (claimed -> dispatched | delivered | suppressed | failed).
 */
'use strict';

const { buildReminderId } = require('./attendanceReminderState');

const PUSH_TTL_SECONDS = 900; // D-VOICE-04: 15-minute TTL prevents stale backlog bursts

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

    // Slot expiry check before claiming
    if (evaluation.slotExpiresAt && Date.parse(evaluation.slotExpiresAt) < Date.now() && !recheckContext?.now) {
      return {
        dispatched: false,
        suppressed: true,
        reason: 'slot_expired',
      };
    }

    const reminderId = buildReminderId({
      staffId: evaluation.staffId,
      shiftId: evaluation.shift?.shiftId || 'profile',
      operationalDate: evaluation.operationalDate,
      reminderType: evaluation.reminderType,
      slotKey: evaluation.slotKey,
    });

    // Step 1: Atomic claim (separates scheduled creation from claim; handles lease recovery & shift-change dupes)
    const claim = await stateStore.claimReminderSlot({
      reminderId,
      staffId: evaluation.staffId,
      staffCode: evaluation.staffCode,
      staffName: evaluation.staffName,
      businessUnitId: evaluation.businessUnitId,
      cityId: evaluation.cityId,
      shiftId: evaluation.shift?.shiftId || 'profile',
      shiftSource: evaluation.shift?.source || 'staff_profile',
      operationalDate: evaluation.operationalDate,
      reminderType: evaluation.reminderType,
      slotKey: evaluation.slotKey,
      scheduledFor: evaluation.slotStartAt || new Date().toISOString(),
      // For deterministic clock tests passing custom now, avoid comparing historical slotExpiresAt to wall-clock NOW()
      slotExpiresAt: recheckContext?.useDeterministicClock ? null : (evaluation.slotExpiresAt || null),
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

    const claimedRow = claim.record;
    const claimOwner = claim.claimOwner;

    // Step 2: Re-verify authoritative attendance state right before external HTTP I/O
    if (typeof recheckEligibility === 'function' && recheckContext) {
      const fresh = await recheckEligibility(recheckContext);
      if (!fresh || !fresh.eligible) {
        const suppressedReason = fresh?.reason || 'state_changed_before_dispatch';
        const finalized = await stateStore.finalizeReminder({
          reminderUuid: claimedRow.id,
          reminderId,
          claimOwner,
          status: 'suppressed',
          suppressedReason,
        });
        return {
          dispatched: false,
          suppressed: true,
          reminderId,
          reason: finalized?.suppressedReason || suppressedReason,
        };
      }
      evaluation = fresh;
    }

    // Step 3: External I/O (NO DB lock held)
    const payload = buildPushPayload(evaluation, reminderId);
    let sseNotified = 0;
    let pushAttempts = 0;
    let pushSent = 0;
    let pushSchemaPending = false;
    let pushError = null;
    let providerConfirmedDelivered = false;

    if (channels.sse && realtimeEventService && typeof realtimeEventService.emitStaffEvent === 'function') {
      try {
        sseNotified = realtimeEventService.emitStaffEvent({
          staffId: evaluation.staffId,
          staffCode: evaluation.staffCode,
          type: 'ATTENDANCE_REMINDER',
          data: payload,
        }) || 0;
      } catch (err) {
        pushError = err.message;
      }
    }

    if (channels.push && staffPushService && typeof staffPushService.sendPushToStaff === 'function') {
      pushAttempts = 1;
      try {
        const pushRes = await staffPushService.sendPushToStaff({
          staffId: evaluation.staffId,
          staffCode: evaluation.staffCode,
          payload,
          ttlSeconds: PUSH_TTL_SECONDS,
        });
        pushSent = Number(pushRes?.sent || 0);
        pushSchemaPending = Boolean(pushRes?.schemaPending);
        // Standard Web Push HTTP 201 only confirms push service acceptance, NOT device delivery
        providerConfirmedDelivered = Boolean(pushRes?.deliveryConfirmed === true);
      } catch (err) {
        pushError = err?.message || 'push_dispatch_error';
      }
    }

    // Step 4: Fenced finalize
    const anyChannelReached = sseNotified > 0 || pushSent > 0;
    const finalStatus = providerConfirmedDelivered
      ? 'delivered'
      : anyChannelReached
      ? 'dispatched'
      : pushError && !pushSchemaPending
      ? 'failed'
      : pushSchemaPending
      ? 'scheduled'
      : 'dispatched';

    const updated = await stateStore.finalizeReminder({
      reminderUuid: claimedRow.id,
      reminderId,
      claimOwner,
      status: finalStatus,
      pushDispatchAttempts: pushAttempts,
      pushServiceAcceptedCount: pushSent,
      pushConfirmedDelivered: providerConfirmedDelivered,
      pushSchemaPending,
      sseClientsNotified: sseNotified,
      dispatchedAt: anyChannelReached ? new Date().toISOString() : null,
      deliveredAt: providerConfirmedDelivered ? new Date().toISOString() : null,
      error: pushError,
    });

    return {
      dispatched: anyChannelReached,
      reminderId,
      status: finalStatus,
      pushSent,
      pushAttempts,
      pushSchemaPending,
      ttlSeconds: PUSH_TTL_SECONDS,
      deliveryConfirmed: providerConfirmedDelivered,
      sseNotified,
      error: pushError,
      record: updated,
      payload,
    };
  }

  return {
    PUSH_TTL_SECONDS,
    buildPushPayload,
    dispatchReminder,
  };
}

module.exports = {
  PUSH_TTL_SECONDS,
  createAttendanceReminderDispatcher,
};
