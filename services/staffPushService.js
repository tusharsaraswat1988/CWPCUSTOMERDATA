/**
 * CWP Staff PWA Web Push Service
 * Manages staff Web Push subscriptions and background notifications for non-DCC job assignments.
 * Reuses VAPID keys from adminPushService so there is one authoritative keypair.
 */
'use strict';

const webpush = require('web-push');
const db = require('../db');
const adminPushService = require('./adminPushService');

let schemaReady = false;
let tableAvailable = false;
const memoryStaffSubscriptions = new Map();

function isDbConfigured() {
  return typeof db.isConfigured === 'function'
    ? db.isConfigured()
    : Boolean(process.env.DATABASE_URL || process.env.DATABASE_URL_UNPOOLED);
}

/**
 * Checks read-only whether public.staff_push_subscriptions exists (no runtime DDL).
 * Provisioned by Migration 091_smart_attendance_reminders.sql (DB-DEV first).
 */
async function ensureSchema() {
  if (schemaReady) return tableAvailable;
  await adminPushService.init();
  if (!isDbConfigured()) {
    schemaReady = true;
    tableAvailable = true;
    return true;
  }
  try {
    const reg = await db.query(`SELECT to_regclass('public.staff_push_subscriptions') IS NOT NULL AS exists`);
    tableAvailable = Boolean(reg.rows[0]?.exists);
    schemaReady = true;
  } catch (err) {
    console.warn('[StaffPush] Schema check warning:', err.message);
    tableAvailable = false;
  }
  return tableAvailable;
}

async function getPublicKey() {
  return adminPushService.getPublicKey();
}

async function subscribe({ staffId = null, staffCode, subscription, deviceLabel = '', userAgent = '' }) {
  if (!staffCode) throw new Error('staffCode is required');
  if (!subscription || !subscription.endpoint || !subscription.keys?.p256dh || !subscription.keys?.auth) {
    throw new Error('Valid Web Push subscription with endpoint and keys is required');
  }
  const ready = await ensureSchema();
  if (isDbConfigured() && !ready) {
    return { subscribed: false, schemaPending: true, reason: 'staff_push_subscriptions migration not yet applied' };
  }

  const endpoint = String(subscription.endpoint);
  const p256dh = String(subscription.keys.p256dh);
  const auth = String(subscription.keys.auth);

  if (!isDbConfigured()) {
    memoryStaffSubscriptions.set(endpoint, {
      staffId,
      staffCode: String(staffCode),
      endpoint,
      p256dh,
      auth,
      isActive: true,
    });
    return { subscribed: true };
  }

  await db.query(
    `INSERT INTO public.staff_push_subscriptions (
       staff_id, staff_code, endpoint, p256dh, auth, device_label, user_agent, is_active, updated_at
     ) VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, TRUE, NOW())
     ON CONFLICT (endpoint) DO UPDATE SET
       staff_id = COALESCE(EXCLUDED.staff_id, public.staff_push_subscriptions.staff_id),
       staff_code = EXCLUDED.staff_code,
       p256dh = EXCLUDED.p256dh,
       auth = EXCLUDED.auth,
       device_label = EXCLUDED.device_label,
       user_agent = EXCLUDED.user_agent,
       is_active = TRUE,
       last_error = NULL,
       updated_at = NOW()`,
    [staffId || null, String(staffCode), endpoint, p256dh, auth, String(deviceLabel || ''), String(userAgent || '')]
  );

  return { subscribed: true };
}

async function unsubscribe({ staffCode, endpoint }) {
  if (!endpoint) return { unsubscribed: true };
  const ready = await ensureSchema();
  if (isDbConfigured() && !ready) {
    return { unsubscribed: true, schemaPending: true };
  }
  if (!isDbConfigured()) {
    memoryStaffSubscriptions.delete(String(endpoint));
    return { unsubscribed: true };
  }
  await db.query(
    `UPDATE public.staff_push_subscriptions
     SET is_active = FALSE, updated_at = NOW()
     WHERE endpoint = $1 AND staff_code = $2`,
    [String(endpoint), String(staffCode || '')]
  );
  return { unsubscribed: true };
}

async function sendPushToStaff({ staffId = null, staffCode = null, payload, ttlSeconds = 900 }) {
  const ready = await ensureSchema();
  if (isDbConfigured() && !ready) {
    return { sent: 0, schemaPending: true };
  }
  const body = JSON.stringify(payload || {});
  const safeTtl = Math.max(60, Math.min(86400, Number(ttlSeconds) || 900));
  let subs = [];

  if (!isDbConfigured()) {
    for (const s of memoryStaffSubscriptions.values()) {
      if (s.isActive && ((staffCode && s.staffCode === String(staffCode)) || (staffId && s.staffId === String(staffId)))) {
        subs.push(s);
      }
    }
  } else {
    const conds = ['is_active = TRUE'];
    const params = [];
    if (staffId && staffCode) {
      params.push(String(staffId), String(staffCode));
      conds.push('(staff_id = $1::uuid OR staff_code = $2)');
    } else if (staffId) {
      params.push(String(staffId));
      conds.push('staff_id = $1::uuid');
    } else if (staffCode) {
      params.push(String(staffCode));
      conds.push('staff_code = $1');
    } else {
      return { sent: 0 };
    }
    const res = await db.query(
      `SELECT id, endpoint, p256dh, auth FROM public.staff_push_subscriptions WHERE ${conds.join(' AND ')}`,
      params
    );
    subs = res.rows || [];
  }

  let sent = 0;
  for (const sub of subs) {
    try {
      await webpush.sendNotification(
        { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
        body,
        { TTL: safeTtl }
      );
      sent += 1;
      if (isDbConfigured() && sub.id) {
        db.query('UPDATE public.staff_push_subscriptions SET last_success_at = NOW(), last_error = NULL WHERE id = $1', [sub.id]).catch(() => {});
      }
    } catch (err) {
      const code = err && err.statusCode;
      if ((code === 404 || code === 410) && isDbConfigured() && sub.id) {
        db.query('UPDATE public.staff_push_subscriptions SET is_active = FALSE, last_error = $2 WHERE id = $1', [sub.id, err.message]).catch(() => {});
      } else if (isDbConfigured() && sub.id) {
        db.query('UPDATE public.staff_push_subscriptions SET last_error = $2 WHERE id = $1', [sub.id, err.message]).catch(() => {});
      }
    }
  }
  return { sent };
}

module.exports = {
  ensureSchema,
  getPublicKey,
  subscribe,
  unsubscribe,
  sendPushToStaff,
};
