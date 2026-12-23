/**
 * AttendanceReminderState & AttendanceReminderAudit
 *
 * Manages reminder lifecycle state, idempotency keys, cancellation, audit trail,
 * and aggregate metrics for STAFF-ATTENDANCE-VOICE-01.
 *
 * IMPORTANT (Database Safety Gate):
 * No durable reminder table migration has been authorized yet.
 * This module uses a pluggable store interface backed by an in-memory store
 * and explicitly reports `persistenceMode: 'in_memory'` and
 * `durablePersistencePending: true`. Do NOT treat in-memory state as
 * multi-instance / restart-durable production storage.
 */
'use strict';

const crypto = require('crypto');

const REMINDER_TYPES = Object.freeze([
  'morning_checkin',
  'checkout_pre_15',
  'checkout_due',
  'checkout_overdue',
]);

const REMINDER_STATUSES = Object.freeze([
  'scheduled',
  'claimed',
  'dispatched',
  'delivered',
  'displayed',
  'acknowledged',
  'suppressed',
  'failed',
]);

const DEFAULT_MAX_AUDIT_EVENTS = 2000;

function buildReminderId({ staffId, shiftId, operationalDate, reminderType, slotKey }) {
  const sId = String(staffId || '').trim().toUpperCase();
  const shId = String(shiftId || 'profile').trim();
  const d = String(operationalDate || '').trim();
  const t = String(reminderType || '').trim();
  const slot = String(slotKey || '').trim();
  return `${sId}|${shId}|${d}|${t}|${slot}`;
}

function createInMemoryReminderStore({ maxAuditEvents = DEFAULT_MAX_AUDIT_EVENTS } = {}) {
  const reminders = new Map(); // reminderId -> record
  const auditEvents = []; // bounded append-only audit log
  const staffCheckoutCompletedAfterReminder = new Set(); // `${staffId}|${operationalDate}`
  const eligibleStaffByDate = new Map(); // operationalDate -> Set<staffId>

  function appendAudit(event) {
    const entry = {
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      ...event,
    };
    auditEvents.push(entry);
    if (auditEvents.length > maxAuditEvents) {
      auditEvents.splice(0, auditEvents.length - maxAuditEvents);
    }
    return entry;
  }

  function recordEligibleStaff({ operationalDate, staffId }) {
    if (!operationalDate || !staffId) return;
    if (!eligibleStaffByDate.has(operationalDate)) {
      eligibleStaffByDate.set(operationalDate, new Set());
    }
    eligibleStaffByDate.get(operationalDate).add(String(staffId).trim().toUpperCase());
  }

  function getReminder(reminderId) {
    const rec = reminders.get(reminderId);
    return rec ? { ...rec } : null;
  }

  function hasReminderForKey(reminderId) {
    return reminders.has(reminderId);
  }

  function hasSuccessfulMorningForDate({ staffId, operationalDate }) {
    const sId = String(staffId || '').trim().toUpperCase();
    for (const rec of reminders.values()) {
      if (
        rec.staffIdNormalized === sId &&
        rec.operationalDate === operationalDate &&
        rec.reminderType === 'morning_checkin' &&
        ['dispatched', 'delivered', 'displayed', 'acknowledged'].includes(rec.status)
      ) {
        return rec;
      }
    }
    return null;
  }

  function claimReminder({
    reminderId,
    staffId,
    staffCode = null,
    staffName = '',
    businessUnitId = null,
    cityId = null,
    shiftId = null,
    operationalDate,
    reminderType,
    slotKey,
    scheduledAt = new Date().toISOString(),
    message = '',
    channel = 'voice_and_push',
  }) {
    if (reminders.has(reminderId)) {
      const existing = reminders.get(reminderId);
      return { claimed: false, existing: { ...existing } };
    }
    const now = new Date().toISOString();
    const record = {
      reminderId,
      staffId: String(staffId),
      staffIdNormalized: String(staffId).trim().toUpperCase(),
      staffCode: staffCode ? String(staffCode) : null,
      staffName: String(staffName || ''),
      businessUnitId: businessUnitId || null,
      cityId: cityId || null,
      shiftId: shiftId || 'profile',
      operationalDate,
      reminderType,
      slotKey,
      scheduledAt,
      message,
      channel,
      status: 'scheduled',
      suppressedReason: null,
      error: null,
      pushDispatchAttempts: 0,
      pushConfirmedDelivered: false,
      pushSchemaPending: false,
      sseClientsNotified: 0,
      dispatchedAt: null,
      deliveredAt: null,
      displayedAt: null,
      acknowledgedAt: null,
      voicePlayed: false,
      voiceError: null,
      createdAt: now,
      updatedAt: now,
    };
    reminders.set(reminderId, record);
    appendAudit({
      reminderId,
      staffId: record.staffId,
      operationalDate,
      reminderType,
      slotKey,
      action: 'scheduled',
      status: 'scheduled',
    });
    return { claimed: true, record: { ...record } };
  }

  function updateStatus(reminderId, patch = {}, auditAction = null) {
    const rec = reminders.get(reminderId);
    if (!rec) return null;
    const now = new Date().toISOString();
    if (patch.status && !REMINDER_STATUSES.includes(patch.status)) {
      throw new Error(`Invalid reminder status: ${patch.status}`);
    }
    Object.assign(rec, patch, { updatedAt: now });
    appendAudit({
      reminderId,
      staffId: rec.staffId,
      operationalDate: rec.operationalDate,
      reminderType: rec.reminderType,
      slotKey: rec.slotKey,
      action: auditAction || patch.status || 'updated',
      status: rec.status,
      reason: patch.suppressedReason || patch.error || null,
      channel: patch.channel || rec.channel || null,
    });
    return { ...rec };
  }

  function recordSuppressed({
    reminderId,
    staffId,
    staffCode = null,
    staffName = '',
    businessUnitId = null,
    cityId = null,
    shiftId = null,
    operationalDate,
    reminderType,
    slotKey,
    reason,
  }) {
    if (reminders.has(reminderId)) {
      const existing = reminders.get(reminderId);
      if (['dispatched', 'delivered', 'displayed', 'acknowledged'].includes(existing.status)) {
        return { ...existing };
      }
      return updateStatus(reminderId, { status: 'suppressed', suppressedReason: reason }, 'suppressed');
    }
    const now = new Date().toISOString();
    const record = {
      reminderId,
      staffId: String(staffId),
      staffIdNormalized: String(staffId).trim().toUpperCase(),
      staffCode: staffCode ? String(staffCode) : null,
      staffName: String(staffName || ''),
      businessUnitId: businessUnitId || null,
      cityId: cityId || null,
      shiftId: shiftId || 'profile',
      operationalDate,
      reminderType,
      slotKey,
      scheduledAt: now,
      message: '',
      channel: 'none',
      status: 'suppressed',
      suppressedReason: String(reason || 'ineligible'),
      error: null,
      pushDispatchAttempts: 0,
      pushConfirmedDelivered: false,
      pushSchemaPending: false,
      sseClientsNotified: 0,
      dispatchedAt: null,
      deliveredAt: null,
      displayedAt: null,
      acknowledgedAt: null,
      voicePlayed: false,
      voiceError: null,
      createdAt: now,
      updatedAt: now,
    };
    reminders.set(reminderId, record);
    appendAudit({
      reminderId,
      staffId: record.staffId,
      operationalDate,
      reminderType,
      slotKey,
      action: 'suppressed',
      status: 'suppressed',
      reason: record.suppressedReason,
    });
    return { ...record };
  }

  function cancelPendingCheckoutReminders({ staffId, operationalDate, reason = 'checkout_completed' }) {
    const sId = String(staffId || '').trim().toUpperCase();
    let cancelledCount = 0;
    let hadCheckoutReminder = false;

    for (const rec of reminders.values()) {
      if (rec.staffIdNormalized !== sId) continue;
      if (operationalDate && rec.operationalDate !== operationalDate) continue;
      if (!rec.reminderType.startsWith('checkout_')) continue;

      if (['dispatched', 'delivered', 'displayed', 'acknowledged'].includes(rec.status)) {
        hadCheckoutReminder = true;
      } else if (rec.status === 'scheduled') {
        rec.status = 'suppressed';
        rec.suppressedReason = reason;
        rec.updatedAt = new Date().toISOString();
        cancelledCount += 1;
        appendAudit({
          reminderId: rec.reminderId,
          staffId: rec.staffId,
          operationalDate: rec.operationalDate,
          reminderType: rec.reminderType,
          slotKey: rec.slotKey,
          action: 'cancelled_on_checkout',
          status: 'suppressed',
          reason,
        });
      }
    }

    if (hadCheckoutReminder && operationalDate) {
      staffCheckoutCompletedAfterReminder.add(`${sId}|${operationalDate}`);
    }

    return { cancelledCount, hadCheckoutReminder };
  }

  function listRemindersForStaff({ staffId, operationalDate = null, limit = 20 }) {
    const sId = String(staffId || '').trim().toUpperCase();
    const out = [];
    for (const rec of reminders.values()) {
      if (rec.staffIdNormalized !== sId) continue;
      if (operationalDate && rec.operationalDate !== operationalDate) continue;
      out.push({ ...rec });
    }
    out.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
    return out.slice(0, Math.max(1, limit));
  }

  function getLastReminderForStaff({ staffId, staffCode = null, operationalDate = null }) {
    const keys = new Set(
      [staffId, staffCode].filter(Boolean).map((k) => String(k).trim().toUpperCase())
    );
    const out = [];
    for (const rec of reminders.values()) {
      if (!keys.has(rec.staffIdNormalized) && !(rec.staffCode && keys.has(rec.staffCode.toUpperCase()))) {
        continue;
      }
      if (operationalDate && rec.operationalDate !== operationalDate) continue;
      out.push(rec);
    }
    out.sort((a, b) => String(b.dispatchedAt || b.updatedAt).localeCompare(String(a.dispatchedAt || a.updatedAt)));
    return out[0] ? { ...out[0] } : null;
  }

  function getMetrics({ operationalDate = null, businessUnitIds = null, cityIds = null } = {}) {
    let morningRemindersGenerated = 0;
    let checkoutRemindersScheduled = 0;
    let pushDispatchAttempts = 0;
    let confirmedDeliveries = 0;
    let displayedCount = 0;
    let acknowledgedCount = 0;
    let suppressedReminders = 0;
    let failedReminders = 0;

    const buFilter = businessUnitIds ? new Set(businessUnitIds.map(String)) : null;
    const cityFilter = cityIds ? new Set(cityIds.map(String)) : null;
    const eligibleSet = new Set();

    if (operationalDate && eligibleStaffByDate.has(operationalDate)) {
      for (const id of eligibleStaffByDate.get(operationalDate)) eligibleSet.add(id);
    } else if (!operationalDate) {
      for (const s of eligibleStaffByDate.values()) {
        for (const id of s) eligibleSet.add(id);
      }
    }

    for (const rec of reminders.values()) {
      if (operationalDate && rec.operationalDate !== operationalDate) continue;
      if (buFilter && rec.businessUnitId && !buFilter.has(String(rec.businessUnitId))) continue;
      if (cityFilter && rec.cityId && !cityFilter.has(String(rec.cityId))) continue;

      if (rec.reminderType === 'morning_checkin' && rec.status !== 'suppressed') {
        morningRemindersGenerated += 1;
      }
      if (rec.reminderType.startsWith('checkout_') && rec.status !== 'suppressed') {
        checkoutRemindersScheduled += 1;
      }
      pushDispatchAttempts += Number(rec.pushDispatchAttempts || 0);
      if (rec.pushConfirmedDelivered) confirmedDeliveries += 1;
      if (rec.displayedAt) displayedCount += 1;
      if (rec.acknowledgedAt) acknowledgedCount += 1;
      if (rec.status === 'suppressed') suppressedReminders += 1;
      if (rec.status === 'failed') failedReminders += 1;
    }

    let checkoutCompletedAfterReminder = 0;
    for (const key of staffCheckoutCompletedAfterReminder) {
      if (!operationalDate || key.endsWith(`|${operationalDate}`)) {
        checkoutCompletedAfterReminder += 1;
      }
    }

    return {
      operationalDate: operationalDate || null,
      eligibleStaff: eligibleSet.size,
      morningRemindersGenerated,
      checkoutRemindersScheduled,
      pushDispatchAttempts,
      confirmedDeliveries,
      deliveryConfirmationSupported: false,
      displayedCount,
      acknowledgedCount,
      suppressedReminders,
      failedReminders,
      checkoutCompletedAfterReminder,
      persistenceMode: 'in_memory',
      durablePersistencePending: true,
      schemaPending: true,
    };
  }

  function listAuditEvents({ staffId = null, operationalDate = null, limit = 100 } = {}) {
    const sId = staffId ? String(staffId).trim().toUpperCase() : null;
    return auditEvents
      .filter((e) => (!sId || String(e.staffId || '').trim().toUpperCase() === sId))
      .filter((e) => (!operationalDate || e.operationalDate === operationalDate))
      .slice(-Math.max(1, limit))
      .reverse();
  }

  async function isReady() {
    return true;
  }

  function findByStaffSlot({ staffId, operationalDate, reminderType, slotKey }) {
    const sId = String(staffId || '').trim().toUpperCase();
    for (const rec of reminders.values()) {
      if (
        rec.staffIdNormalized === sId &&
        rec.operationalDate === operationalDate &&
        rec.reminderType === reminderType &&
        rec.slotKey === slotKey
      ) {
        return rec;
      }
    }
    return null;
  }

  function ensureScheduledRow({
    reminderId,
    staffId,
    staffCode = null,
    staffName = '',
    businessUnitId = null,
    cityId = null,
    shiftId = null,
    shiftSource = 'staff_profile',
    operationalDate,
    reminderType,
    slotKey,
    scheduledFor = new Date().toISOString(),
    slotExpiresAt = null,
    channel = 'push_and_sse',
  }) {
    const existing = findByStaffSlot({ staffId, operationalDate, reminderType, slotKey }) || reminders.get(reminderId);
    if (existing) return { created: false, record: { ...existing } };

    const now = new Date().toISOString();
    const record = {
      id: crypto.randomUUID(),
      reminderId,
      reminderKey: reminderId,
      staffId: String(staffId),
      staffIdNormalized: String(staffId).trim().toUpperCase(),
      staffCode: staffCode ? String(staffCode) : null,
      staffName: String(staffName || ''),
      businessUnitId: businessUnitId || null,
      cityId: cityId || null,
      shiftId: shiftId || 'profile',
      shiftSource,
      operationalDate,
      reminderType,
      slotKey,
      scheduledAt: scheduledFor,
      slotExpiresAt,
      message: '',
      channel,
      status: 'scheduled',
      suppressedReason: null,
      error: null,
      pushDispatchAttempts: 0,
      pushServiceAcceptedCount: 0,
      pushConfirmedDelivered: false,
      pushSchemaPending: false,
      sseClientsNotified: 0,
      claimedBy: null,
      claimLeaseUntil: null,
      claimCount: 0,
      dispatchedAt: null,
      deliveredAt: null,
      displayedAt: null,
      acknowledgedAt: null,
      voicePlayed: false,
      voiceError: null,
      createdAt: now,
      updatedAt: now,
    };
    reminders.set(reminderId, record);
    appendAudit({ reminderId, staffId: record.staffId, operationalDate, reminderType, slotKey, action: 'scheduled', status: 'scheduled' });
    return { created: true, record: { ...record } };
  }

  function claimReminderSlot({
    reminderId,
    staffId,
    staffCode = null,
    staffName = '',
    businessUnitId = null,
    cityId = null,
    shiftId = null,
    shiftSource = 'staff_profile',
    operationalDate,
    reminderType,
    slotKey,
    scheduledFor = new Date().toISOString(),
    slotExpiresAt = null,
    channel = 'push_and_sse',
    claimOwner = 'in-memory-worker',
  }) {
    const { record } = ensureScheduledRow({
      reminderId,
      staffId,
      staffCode,
      staffName,
      businessUnitId,
      cityId,
      shiftId,
      shiftSource,
      operationalDate,
      reminderType,
      slotKey,
      scheduledFor,
      slotExpiresAt,
      channel,
    });
    const live = findByStaffSlot({ staffId, operationalDate, reminderType, slotKey }) || reminders.get(record.reminderId);
    const nowMs = Date.now();
    if (slotExpiresAt && Date.parse(slotExpiresAt) <= nowMs) {
      return { claimed: false, existing: { ...live } };
    }
    const leaseExpired = live.status === 'claimed' && live.claimLeaseUntil && Date.parse(live.claimLeaseUntil) < nowMs && live.claimCount < 3;
    if (live.status !== 'scheduled' && !leaseExpired) {
      return { claimed: false, existing: { ...live } };
    }
    live.status = 'claimed';
    live.claimedBy = claimOwner;
    live.claimLeaseUntil = new Date(nowMs + 120 * 1000).toISOString();
    live.claimCount = Number(live.claimCount || 0) + 1;
    live.channel = channel;
    live.updatedAt = new Date().toISOString();
    appendAudit({ reminderId: live.reminderId, staffId: live.staffId, operationalDate, reminderType, slotKey, action: live.claimCount > 1 ? 'lease_reclaimed' : 'claimed', status: 'claimed' });
    return { claimed: true, record: { ...live }, claimOwner };
  }

  function finalizeReminder({
    reminderUuid,
    reminderId = null,
    claimOwner = 'in-memory-worker',
    status,
    suppressedReason = null,
    pushDispatchAttempts = 0,
    pushServiceAcceptedCount = 0,
    pushConfirmedDelivered = false,
    pushSchemaPending = false,
    sseClientsNotified = 0,
    dispatchedAt = null,
    deliveredAt = null,
    error = null,
  }) {
    let rec = reminderId ? reminders.get(reminderId) : null;
    if (!rec && reminderUuid) {
      for (const r of reminders.values()) {
        if (r.id === reminderUuid) { rec = r; break; }
      }
    }
    if (!rec || rec.status !== 'claimed' || rec.claimedBy !== claimOwner) return null;
    rec.status = status;
    if (suppressedReason) rec.suppressedReason = suppressedReason;
    rec.pushDispatchAttempts = Math.max(rec.pushDispatchAttempts || 0, Number(pushDispatchAttempts || 0));
    rec.pushServiceAcceptedCount = Math.max(rec.pushServiceAcceptedCount || 0, Number(pushServiceAcceptedCount || 0));
    rec.pushConfirmedDelivered = Boolean(rec.pushConfirmedDelivered || pushConfirmedDelivered);
    rec.pushSchemaPending = Boolean(pushSchemaPending);
    rec.sseClientsNotified = Math.max(rec.sseClientsNotified || 0, Number(sseClientsNotified || 0));
    if (dispatchedAt && !rec.dispatchedAt) rec.dispatchedAt = dispatchedAt;
    if (deliveredAt && !rec.deliveredAt) rec.deliveredAt = deliveredAt;
    if (error) rec.error = error;
    rec.claimLeaseUntil = null;
    rec.updatedAt = new Date().toISOString();
    appendAudit({ reminderId: rec.reminderId, staffId: rec.staffId, operationalDate: rec.operationalDate, reminderType: rec.reminderType, slotKey: rec.slotKey, action: status, status, reason: suppressedReason || error || null });
    return { ...rec };
  }

  function acknowledgeReminder({ staffId, staffCode = null, reminderKey, displayed = false, voicePlayed = false, voiceError = null }) {
    const existing = getReminder(reminderKey);
    if (!existing) return { ok: false, statusCode: 404, code: 'REMINDER_NOT_FOUND', error: 'Reminder not found' };
    const allowed = new Set([staffId, staffCode].filter(Boolean).map((k) => String(k).trim().toUpperCase()));
    const owns = allowed.has(existing.staffIdNormalized) || (existing.staffCode && allowed.has(existing.staffCode.toUpperCase()));
    if (!owns) return { ok: false, statusCode: 403, code: 'REMINDER_FORBIDDEN', error: 'Reminder does not belong to you' };
    const nowIso = new Date().toISOString();
    const patch = { status: 'acknowledged', acknowledgedAt: existing.acknowledgedAt || nowIso };
    if (displayed && !existing.displayedAt) patch.displayedAt = nowIso;
    if (voicePlayed) patch.voicePlayed = true;
    if (voiceError) patch.voiceError = String(voiceError).slice(0, 120);
    return { ok: true, reminder: updateStatus(reminderKey, patch, 'acknowledged') };
  }

  return {
    persistenceMode: 'in_memory',
    durablePersistencePending: true,
    isReady,
    recordEligibleStaff,
    getReminder,
    hasReminderForKey,
    hasSuccessfulMorningForDate,
    ensureScheduledRow,
    claimReminderSlot,
    finalizeReminder,
    claimReminder,
    updateStatus,
    recordSuppressed,
    cancelPendingCheckoutReminders,
    acknowledgeReminder,
    listRemindersForStaff,
    getLastReminderForStaff,
    getMetrics,
    listAuditEvents,
  };
}

module.exports = {
  REMINDER_TYPES,
  REMINDER_STATUSES,
  buildReminderId,
  createInMemoryReminderStore,
};
