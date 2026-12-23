/**
 * AttendanceReminderPgStore (Migration 091)
 *
 * Durable PostgreSQL persistence for public.attendance_reminders and
 * public.attendance_reminder_audit_events.
 *
 * Concurrency & Safety Guarantees:
 * - Separates scheduled-row creation from atomic slot claiming.
 * - Uses short transactions only; NEVER holds DB locks during external Push HTTP I/O.
 * - Safe lease recovery for expired claims (claim_lease_until < NOW(), claim_count < 3).
 * - Fencing token (claimed_by) prevents stale zombie workers overwriting reclaimed rows.
 * - Secondary UNIQUE (staff_id, operational_date, reminder_type, slot_key) prevents
 *   duplicate dispatch even if shift_id changes mid-day.
 * - Advisory lock helper (742191, 1) prevents concurrent multi-instance scheduler sweeps.
 * - Stores NO raw message text, salary, PIN, or KYC data.
 */
'use strict';

const crypto = require('crypto');
const os = require('os');
const defaultDb = require('../../db');

const ADVISORY_LOCK_KEY_1 = 742191;
const ADVISORY_LOCK_KEY_2 = 1;
const DEFAULT_LEASE_SECONDS = 120;
const MAX_CLAIM_ATTEMPTS = 3;

function createWorkerId() {
  return `${os.hostname()}-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
}

function mapRow(r) {
  if (!r) return null;
  const opDate = r.operational_date instanceof Date
    ? new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(r.operational_date)
    : String(r.operational_date || '').slice(0, 10);
  return {
    id: r.id,
    reminderId: r.reminder_key,
    reminderKey: r.reminder_key,
    staffId: r.staff_id,
    staffIdNormalized: String(r.staff_id || '').trim().toUpperCase(),
    staffCode: r.staff_code,
    businessUnitId: r.business_unit_id || null,
    cityId: r.city_id || null,
    shiftId: r.shift_id || 'profile',
    shiftSource: r.shift_source || 'staff_profile',
    operationalDate: opDate,
    reminderType: r.reminder_type,
    slotKey: r.slot_key,
    scheduledAt: r.scheduled_for ? new Date(r.scheduled_for).toISOString() : null,
    slotExpiresAt: r.slot_expires_at ? new Date(r.slot_expires_at).toISOString() : null,
    status: r.status,
    suppressedReason: r.suppressed_reason || null,
    channel: r.channel || 'none',
    pushDispatchAttempts: Number(r.push_dispatch_attempts || 0),
    pushServiceAcceptedCount: Number(r.push_service_accepted_count || 0),
    pushConfirmedDelivered: Boolean(r.push_confirmed_delivered),
    sseClientsNotified: Number(r.sse_clients_notified || 0),
    voicePlayed: Boolean(r.voice_played),
    voiceError: r.voice_error || null,
    claimedBy: r.claimed_by || null,
    claimLeaseUntil: r.claim_lease_until ? new Date(r.claim_lease_until).toISOString() : null,
    claimCount: Number(r.claim_count || 0),
    dispatchedAt: r.dispatched_at ? new Date(r.dispatched_at).toISOString() : null,
    deliveredAt: r.delivered_at ? new Date(r.delivered_at).toISOString() : null,
    displayedAt: r.displayed_at ? new Date(r.displayed_at).toISOString() : null,
    acknowledgedAt: r.acknowledged_at ? new Date(r.acknowledged_at).toISOString() : null,
    checkoutAfterReminder: Boolean(r.checkout_after_reminder),
    error: r.last_error || null,
    createdAt: r.created_at ? new Date(r.created_at).toISOString() : null,
    updatedAt: r.updated_at ? new Date(r.updated_at).toISOString() : null,
  };
}

function createPgReminderStore({
  db = defaultDb,
  workerId = createWorkerId(),
  leaseSeconds = DEFAULT_LEASE_SECONDS,
  maxClaimAttempts = MAX_CLAIM_ATTEMPTS,
} = {}) {
  let schemaChecked = false;
  let schemaReady = false;

  async function isReady() {
    if (!db || typeof db.isConfigured !== 'function' || !db.isConfigured()) return false;
    if (schemaChecked && schemaReady) return true;
    try {
      const r = await db.query(
        `SELECT (
           to_regclass('public.attendance_reminders') IS NOT NULL AND
           to_regclass('public.attendance_reminder_audit_events') IS NOT NULL
         ) AS ready`
      );
      schemaReady = Boolean(r.rows[0]?.ready);
      schemaChecked = true;
      return schemaReady;
    } catch {
      return false;
    }
  }

  async function appendAudit({ reminderUuid = null, staffId, operationalDate, eventType, actorType = 'scheduler', actorId = workerId, reason = null, channel = null, metadata = {} }, client = null) {
    const runner = client || db;
    await runner.query(
      `INSERT INTO public.attendance_reminder_audit_events (
         reminder_id, staff_id, operational_date, event_type, actor_type, actor_id, reason, channel, metadata
       ) VALUES ($1::uuid, $2::uuid, $3::date, $4, $5, $6, $7, $8, $9::jsonb)`,
      [reminderUuid, staffId, operationalDate, eventType, actorType, actorId, reason, channel, JSON.stringify(metadata || {})]
    );
  }

  /**
   * Step 1: Ensure a 'scheduled' row exists (idempotent).
   * Separated cleanly from atomic claiming.
   */
  async function ensureScheduledRow({
    reminderId,
    staffId,
    staffCode,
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
    const shiftUuid = shiftId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(shiftId))
      ? String(shiftId)
      : null;

    const ins = await db.query(
      `INSERT INTO public.attendance_reminders (
         reminder_key, staff_id, staff_code, business_unit_id, city_id,
         shift_id, shift_source, operational_date, reminder_type, slot_key,
         scheduled_for, slot_expires_at, status, channel
       ) VALUES (
         $1, $2::uuid, $3, $4::uuid, $5::uuid,
         $6::uuid, $7, $8::date, $9, $10,
         $11::timestamptz, $12::timestamptz, 'scheduled', $13
       )
       ON CONFLICT (staff_id, operational_date, reminder_type, slot_key) DO NOTHING
       RETURNING *`,
      [
        reminderId,
        staffId,
        String(staffCode || ''),
        businessUnitId || null,
        cityId || null,
        shiftUuid,
        shiftSource || (shiftUuid ? 'shift_definition' : 'staff_profile'),
        operationalDate,
        reminderType,
        slotKey,
        scheduledFor,
        slotExpiresAt,
        channel,
      ]
    );

    if (ins.rows[0]) {
      await appendAudit({
        reminderUuid: ins.rows[0].id,
        staffId: ins.rows[0].staff_id,
        operationalDate,
        eventType: 'scheduled',
        actorType: 'scheduler',
        channel,
      }).catch(() => {});
      return { created: true, record: mapRow(ins.rows[0]) };
    }

    const existing = await db.query(
      `SELECT * FROM public.attendance_reminders
       WHERE staff_id = $1::uuid AND operational_date = $2::date
         AND reminder_type = $3 AND slot_key = $4
       LIMIT 1`,
      [staffId, operationalDate, reminderType, slotKey]
    );
    return { created: false, record: mapRow(existing.rows[0] || null) };
  }

  /**
   * Step 2: Atomically claim a 'scheduled' row OR recover an expired 'claimed' lease.
   * Commits immediately so no DB lock is held during external Web Push calls.
   */
  async function claimReminderSlot({
    reminderId,
    staffId,
    staffCode,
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
    claimOwner = workerId,
  }) {
    await ensureScheduledRow({
      reminderId,
      staffId,
      staffCode,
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

    const res = await db.query(
      `UPDATE public.attendance_reminders
       SET status = 'claimed',
           claimed_by = $5,
           claim_lease_until = NOW() + ($6::int * INTERVAL '1 second'),
           claim_count = claim_count + 1,
           channel = $7,
           updated_at = NOW()
       WHERE staff_id = $1::uuid
         AND operational_date = $2::date
         AND reminder_type = $3
         AND slot_key = $4
         AND (
           status = 'scheduled'
           OR (status = 'claimed' AND claim_lease_until < NOW() AND claim_count < $8::int)
         )
         AND (slot_expires_at IS NULL OR slot_expires_at > NOW())
       RETURNING *`,
      [staffId, operationalDate, reminderType, slotKey, claimOwner, leaseSeconds, channel, maxClaimAttempts]
    );

    if (!res.rows[0]) {
      const existingRes = await db.query(
        `SELECT * FROM public.attendance_reminders
         WHERE staff_id = $1::uuid AND operational_date = $2::date
           AND reminder_type = $3 AND slot_key = $4
         LIMIT 1`,
        [staffId, operationalDate, reminderType, slotKey]
      );
      return { claimed: false, existing: mapRow(existingRes.rows[0] || null) };
    }

    const mapped = mapRow(res.rows[0]);
    const isReclaim = mapped.claimCount > 1;
    await appendAudit({
      reminderUuid: mapped.id,
      staffId: mapped.staffId,
      operationalDate: mapped.operationalDate,
      eventType: isReclaim ? 'lease_reclaimed' : 'claimed',
      actorType: 'scheduler',
      actorId: claimOwner,
      channel,
      metadata: { claimCount: mapped.claimCount },
    }).catch(() => {});

    return { claimed: true, record: mapped, claimOwner };
  }

  /**
   * Step 3: Finalize a claimed reminder using fencing token (claimed_by).
   */
  async function finalizeReminder({
    reminderUuid,
    claimOwner = workerId,
    status,
    suppressedReason = null,
    pushDispatchAttempts = 0,
    pushServiceAcceptedCount = 0,
    pushConfirmedDelivered = false,
    sseClientsNotified = 0,
    dispatchedAt = null,
    deliveredAt = null,
    error = null,
  }) {
    const res = await db.query(
      `UPDATE public.attendance_reminders
       SET status = $3,
           suppressed_reason = COALESCE($4, suppressed_reason),
           push_dispatch_attempts = GREATEST(push_dispatch_attempts, $5::int),
           push_service_accepted_count = GREATEST(push_service_accepted_count, $6::int),
           push_confirmed_delivered = push_confirmed_delivered OR $7::bool,
           sse_clients_notified = GREATEST(sse_clients_notified, $8::int),
           dispatched_at = COALESCE(dispatched_at, $9::timestamptz),
           delivered_at = COALESCE(delivered_at, $10::timestamptz),
           last_error = $11,
           claim_lease_until = NULL,
           updated_at = NOW()
       WHERE id = $1::uuid
         AND status = 'claimed'
         AND claimed_by = $2
       RETURNING *`,
      [
        reminderUuid,
        claimOwner,
        status,
        suppressedReason,
        Number(pushDispatchAttempts || 0),
        Number(pushServiceAcceptedCount || 0),
        Boolean(pushConfirmedDelivered),
        Number(sseClientsNotified || 0),
        dispatchedAt,
        deliveredAt,
        error ? String(error).slice(0, 500) : null,
      ]
    );
    const row = res.rows[0];
    if (!row) return null;
    await appendAudit({
      reminderUuid: row.id,
      staffId: row.staff_id,
      operationalDate: mapRow(row).operationalDate,
      eventType: status,
      actorType: 'scheduler',
      actorId: claimOwner,
      reason: suppressedReason || (error ? String(error).slice(0, 120) : null),
      channel: row.channel,
    }).catch(() => {});
    return mapRow(row);
  }

  async function recordSuppressed({
    reminderId,
    staffId,
    staffCode,
    businessUnitId = null,
    cityId = null,
    shiftId = null,
    shiftSource = 'staff_profile',
    operationalDate,
    reminderType,
    slotKey,
    reason,
  }) {
    const { record } = await ensureScheduledRow({
      reminderId,
      staffId,
      staffCode,
      businessUnitId,
      cityId,
      shiftId,
      shiftSource,
      operationalDate,
      reminderType,
      slotKey,
      channel: 'none',
    });
    if (!record) return null;
    if (['dispatched', 'delivered', 'displayed', 'acknowledged'].includes(record.status)) {
      return record;
    }
    const upd = await db.query(
      `UPDATE public.attendance_reminders
       SET status = 'suppressed',
           suppressed_reason = $2,
           claim_lease_until = NULL,
           updated_at = NOW()
       WHERE id = $1::uuid
         AND status IN ('scheduled', 'claimed')
       RETURNING *`,
      [record.id, String(reason || 'ineligible').slice(0, 64)]
    );
    const out = mapRow(upd.rows[0] || null) || record;
    if (upd.rows[0]) {
      await appendAudit({
        reminderUuid: out.id,
        staffId: out.staffId,
        operationalDate: out.operationalDate,
        eventType: 'suppressed',
        actorType: 'scheduler',
        reason: out.suppressedReason,
      }).catch(() => {});
    }
    return out;
  }

  async function getReminder(reminderKey) {
    const res = await db.query(`SELECT * FROM public.attendance_reminders WHERE reminder_key = $1 LIMIT 1`, [reminderKey]);
    return mapRow(res.rows[0] || null);
  }

  async function hasSuccessfulMorningForDate({ staffId, operationalDate }) {
    const res = await db.query(
      `SELECT * FROM public.attendance_reminders
       WHERE staff_id = $1::uuid
         AND operational_date = $2::date
         AND reminder_type = 'morning_checkin'
         AND status IN ('claimed', 'dispatched', 'delivered', 'displayed', 'acknowledged')
       LIMIT 1`,
      [staffId, operationalDate]
    );
    return mapRow(res.rows[0] || null);
  }

  async function cancelPendingCheckoutReminders({ staffId, operationalDate, reason = 'checkout_completed' }) {
    return db.withTransaction(async (client) => {
      const cancelled = await client.query(
        `UPDATE public.attendance_reminders
         SET status = 'suppressed',
             suppressed_reason = $3,
             claim_lease_until = NULL,
             updated_at = NOW()
         WHERE staff_id = $1::uuid
           AND operational_date = $2::date
           AND reminder_type LIKE 'checkout_%'
           AND status IN ('scheduled', 'claimed')
         RETURNING id, staff_id, operational_date`,
        [staffId, operationalDate, String(reason).slice(0, 64)]
      );

      const priorSent = await client.query(
        `UPDATE public.attendance_reminders
         SET checkout_after_reminder = TRUE,
             updated_at = NOW()
         WHERE staff_id = $1::uuid
           AND operational_date = $2::date
           AND reminder_type LIKE 'checkout_%'
           AND status IN ('dispatched', 'delivered', 'displayed', 'acknowledged')
         RETURNING id`,
        [staffId, operationalDate]
      );

      for (const row of cancelled.rows) {
        await appendAudit({
          reminderUuid: row.id,
          staffId: row.staff_id,
          operationalDate,
          eventType: 'cancelled_on_checkout',
          actorType: 'system',
          reason,
        }, client).catch(() => {});
      }

      return {
        cancelledCount: cancelled.rows.length,
        hadCheckoutReminder: priorSent.rows.length > 0,
      };
    });
  }

  async function acknowledgeReminder({ staffId, staffCode = null, reminderKey, displayed = false, voicePlayed = false, voiceError = null }) {
    const res = await db.query(`SELECT * FROM public.attendance_reminders WHERE reminder_key = $1 LIMIT 1`, [reminderKey]);
    const row = res.rows[0];
    if (!row) {
      return { ok: false, statusCode: 404, code: 'REMINDER_NOT_FOUND', error: 'Reminder not found' };
    }
    const owns =
      (staffId && String(row.staff_id) === String(staffId)) ||
      (staffCode && String(row.staff_code).toUpperCase() === String(staffCode).toUpperCase());
    if (!owns) {
      return { ok: false, statusCode: 403, code: 'REMINDER_FORBIDDEN', error: 'Reminder does not belong to you' };
    }

    const upd = await db.query(
      `UPDATE public.attendance_reminders
       SET status = 'acknowledged',
           acknowledged_at = COALESCE(acknowledged_at, NOW()),
           displayed_at = CASE WHEN $2::bool THEN COALESCE(displayed_at, NOW()) ELSE displayed_at END,
           voice_played = voice_played OR $3::bool,
           voice_error = COALESCE($4, voice_error),
           updated_at = NOW()
       WHERE id = $1::uuid
       RETURNING *`,
      [row.id, Boolean(displayed), Boolean(voicePlayed), voiceError ? String(voiceError).slice(0, 120) : null]
    );

    const mapped = mapRow(upd.rows[0]);
    await appendAudit({
      reminderUuid: mapped.id,
      staffId: mapped.staffId,
      operationalDate: mapped.operationalDate,
      eventType: 'acknowledged',
      actorType: 'staff',
      actorId: String(staffCode || staffId),
      metadata: { displayed: Boolean(displayed), voicePlayed: Boolean(voicePlayed) },
    }).catch(() => {});

    return { ok: true, reminder: mapped };
  }

  async function getLastReminderForStaff({ staffId, staffCode = null, operationalDate = null }) {
    const params = [];
    const where = [];
    if (staffId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(staffId))) {
      params.push(String(staffId));
      where.push(`staff_id = $${params.length}::uuid`);
    } else if (staffCode || staffId) {
      params.push(String(staffCode || staffId).toUpperCase());
      where.push(`UPPER(staff_code) = $${params.length}`);
    } else {
      return null;
    }
    if (operationalDate) {
      params.push(operationalDate);
      where.push(`operational_date = $${params.length}::date`);
    }
    const res = await db.query(
      `SELECT * FROM public.attendance_reminders
       WHERE ${where.join(' AND ')}
       ORDER BY COALESCE(dispatched_at, updated_at) DESC
       LIMIT 1`,
      params
    );
    return mapRow(res.rows[0] || null);
  }

  async function getMetrics({ operationalDate = null, businessUnitIds = null, cityIds = null } = {}) {
    const params = [];
    const where = [];
    if (operationalDate) {
      params.push(operationalDate);
      where.push(`operational_date = $${params.length}::date`);
    }
    if (Array.isArray(businessUnitIds)) {
      if (businessUnitIds.length === 0) {
        where.push('FALSE');
      } else {
        params.push(businessUnitIds.map(String));
        where.push(`business_unit_id = ANY($${params.length}::uuid[])`);
      }
    }
    if (Array.isArray(cityIds)) {
      if (cityIds.length === 0) {
        where.push('FALSE');
      } else {
        params.push(cityIds.map(String));
        where.push(`city_id = ANY($${params.length}::uuid[])`);
      }
    }

    const res = await db.query(
      `SELECT
         COUNT(DISTINCT staff_id) FILTER (WHERE status <> 'suppressed')::int AS eligible_staff,
         COUNT(*) FILTER (WHERE reminder_type = 'morning_checkin' AND status <> 'suppressed')::int AS morning_generated,
         COUNT(*) FILTER (WHERE reminder_type LIKE 'checkout_%' AND status <> 'suppressed')::int AS checkout_scheduled,
         COALESCE(SUM(push_dispatch_attempts), 0)::int AS push_dispatch_attempts,
         COUNT(*) FILTER (WHERE push_confirmed_delivered = TRUE)::int AS confirmed_deliveries,
         COUNT(*) FILTER (WHERE displayed_at IS NOT NULL)::int AS displayed_count,
         COUNT(*) FILTER (WHERE acknowledged_at IS NOT NULL)::int AS acknowledged_count,
         COUNT(*) FILTER (WHERE status = 'suppressed')::int AS suppressed_reminders,
         COUNT(*) FILTER (WHERE status = 'failed')::int AS failed_reminders,
         COUNT(DISTINCT staff_id) FILTER (WHERE checkout_after_reminder = TRUE)::int AS checkout_after_reminder
       FROM public.attendance_reminders
       ${where.length ? 'WHERE ' + where.join(' AND ') : ''}`,
      params
    );

    const row = res.rows[0] || {};
    return {
      operationalDate: operationalDate || null,
      eligibleStaff: Number(row.eligible_staff || 0),
      morningRemindersGenerated: Number(row.morning_generated || 0),
      checkoutRemindersScheduled: Number(row.checkout_scheduled || 0),
      pushDispatchAttempts: Number(row.push_dispatch_attempts || 0),
      confirmedDeliveries: Number(row.confirmed_deliveries || 0),
      deliveryConfirmationSupported: false,
      displayedCount: Number(row.displayed_count || 0),
      acknowledgedCount: Number(row.acknowledged_count || 0),
      suppressedReminders: Number(row.suppressed_reminders || 0),
      failedReminders: Number(row.failed_reminders || 0),
      checkoutCompletedAfterReminder: Number(row.checkout_after_reminder || 0),
      persistenceMode: 'postgresql',
      durablePersistencePending: false,
      schemaPending: false,
    };
  }

  async function tryAcquireCycleLock(client) {
    const r = await client.query(`SELECT pg_try_advisory_lock($1::int, $2::int) AS locked`, [ADVISORY_LOCK_KEY_1, ADVISORY_LOCK_KEY_2]);
    return Boolean(r.rows[0]?.locked);
  }

  async function releaseCycleLock(client) {
    await client.query(`SELECT pg_advisory_unlock($1::int, $2::int)`, [ADVISORY_LOCK_KEY_1, ADVISORY_LOCK_KEY_2]).catch(() => {});
  }

  return {
    persistenceMode: 'postgresql',
    durablePersistencePending: false,
    workerId,
    isReady,
    ensureScheduledRow,
    claimReminderSlot,
    finalizeReminder,
    recordSuppressed,
    getReminder,
    hasSuccessfulMorningForDate,
    cancelPendingCheckoutReminders,
    acknowledgeReminder,
    getLastReminderForStaff,
    getMetrics,
    appendAudit,
    tryAcquireCycleLock,
    releaseCycleLock,
  };
}

module.exports = {
  ADVISORY_LOCK_KEY_1,
  ADVISORY_LOCK_KEY_2,
  DEFAULT_LEASE_SECONDS,
  MAX_CLAIM_ATTEMPTS,
  createWorkerId,
  createPgReminderStore,
};
