/**
 * CWP Admin V2 Web Push Service
 * Manages VAPID keys, push subscriptions, and background phone notifications
 * for all operational work-done events and admin announcements.
 */

const fs = require('fs');
const path = require('path');
const webpush = require('web-push');
const db = require('../db');

const LOCAL_VAPID_PATH = path.join(__dirname, '..', 'scratch', 'vapid-keys.json');

let initialized = false;
let initPromise = null;
let vapidKeys = null;
const memorySubscriptions = new Map();

function isDbConfigured() {
  return Boolean(process.env.DATABASE_URL || process.env.DATABASE_URL_UNPOOLED);
}

async function ensureSchema() {
  if (!isDbConfigured()) return;
  try {
    await db.query(`
      CREATE TABLE IF NOT EXISTS admin_push_subscriptions (
        id BIGSERIAL PRIMARY KEY,
        endpoint TEXT NOT NULL UNIQUE,
        p256dh TEXT NOT NULL,
        auth TEXT NOT NULL,
        admin_user VARCHAR(128) DEFAULT 'admin',
        device_label VARCHAR(255) DEFAULT '',
        user_agent TEXT DEFAULT '',
        is_active BOOLEAN DEFAULT TRUE,
        last_success_at TIMESTAMPTZ,
        last_error TEXT,
        created_at TIMESTAMPTZ DEFAULT NOW(),
        updated_at TIMESTAMPTZ DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS admin_push_config (
        config_key VARCHAR(64) PRIMARY KEY,
        config_value TEXT NOT NULL,
        updated_at TIMESTAMPTZ DEFAULT NOW()
      );
    `);
  } catch (err) {
    console.warn('[AdminPush] Schema ensure warning:', err.message);
  }
}

async function loadOrGenerateVapidKeys() {
  if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
    return {
      publicKey: process.env.VAPID_PUBLIC_KEY.trim(),
      privateKey: process.env.VAPID_PRIVATE_KEY.trim()
    };
  }

  if (isDbConfigured()) {
    try {
      const res = await db.query(
        `SELECT config_key, config_value FROM admin_push_config WHERE config_key IN ('vapid_public_key', 'vapid_private_key')`
      );
      const map = new Map((res.rows || []).map(r => [r.config_key, r.config_value]));
      if (map.get('vapid_public_key') && map.get('vapid_private_key')) {
        return {
          publicKey: map.get('vapid_public_key'),
          privateKey: map.get('vapid_private_key')
        };
      }
    } catch (_) {}
  }

  // Fallback local file when DB is unavailable
  try {
    if (fs.existsSync(LOCAL_VAPID_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(LOCAL_VAPID_PATH, 'utf8'));
      if (parsed.publicKey && parsed.privateKey) return parsed;
    }
  } catch (_) {}

  const generated = webpush.generateVAPIDKeys();
  if (isDbConfigured()) {
    try {
      await db.query(
        `INSERT INTO admin_push_config (config_key, config_value)
         VALUES ('vapid_public_key', $1), ('vapid_private_key', $2)
         ON CONFLICT (config_key) DO UPDATE SET config_value = EXCLUDED.config_value, updated_at = NOW()`,
        [generated.publicKey, generated.privateKey]
      );
    } catch (_) {}
  } else {
    try {
      fs.mkdirSync(path.dirname(LOCAL_VAPID_PATH), { recursive: true });
      fs.writeFileSync(LOCAL_VAPID_PATH, JSON.stringify(generated, null, 2), 'utf8');
    } catch (_) {}
  }
  return generated;
}

async function init() {
  if (initialized) return;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    await ensureSchema();
    vapidKeys = await loadOrGenerateVapidKeys();
    const subject = process.env.VAPID_SUBJECT || 'mailto:admin@cwpdetailers.com';
    webpush.setVapidDetails(subject, vapidKeys.publicKey, vapidKeys.privateKey);
    initialized = true;
  })();

  return initPromise;
}

async function getPublicKey() {
  await init();
  return vapidKeys.publicKey;
}

async function subscribe(subscription, meta = {}) {
  await init();
  if (!subscription || !subscription.endpoint || !subscription.keys || !subscription.keys.p256dh || !subscription.keys.auth) {
    throw new Error('Invalid push subscription object');
  }

  const endpoint = String(subscription.endpoint).trim();
  const p256dh = String(subscription.keys.p256dh).trim();
  const auth = String(subscription.keys.auth).trim();
  const adminUser = String(meta.adminUser || 'admin').slice(0, 128);
  const deviceLabel = String(meta.deviceLabel || 'Admin Mobile/Browser').slice(0, 255);
  const userAgent = String(meta.userAgent || '').slice(0, 500);

  if (isDbConfigured()) {
    await db.query(
      `INSERT INTO admin_push_subscriptions (endpoint, p256dh, auth, admin_user, device_label, user_agent, is_active, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, TRUE, NOW())
       ON CONFLICT (endpoint) DO UPDATE SET
         p256dh = EXCLUDED.p256dh,
         auth = EXCLUDED.auth,
         admin_user = EXCLUDED.admin_user,
         device_label = EXCLUDED.device_label,
         user_agent = EXCLUDED.user_agent,
         is_active = TRUE,
         last_error = NULL,
         updated_at = NOW()`,
      [endpoint, p256dh, auth, adminUser, deviceLabel, userAgent]
    );
  } else {
    memorySubscriptions.set(endpoint, { endpoint, p256dh, auth, adminUser, deviceLabel, userAgent, is_active: true });
  }

  return { ok: true };
}

async function unsubscribe(endpoint) {
  await init();
  if (!endpoint) return { ok: true };
  if (isDbConfigured()) {
    await db.query(`UPDATE admin_push_subscriptions SET is_active = FALSE, updated_at = NOW() WHERE endpoint = $1`, [String(endpoint)]);
  } else {
    memorySubscriptions.delete(String(endpoint));
  }
  return { ok: true };
}

async function listActiveSubscriptions() {
  await init();
  if (isDbConfigured()) {
    const res = await db.query(
      `SELECT endpoint, p256dh, auth, admin_user, device_label FROM admin_push_subscriptions WHERE is_active = TRUE`
    );
    return res.rows || [];
  }
  return Array.from(memorySubscriptions.values());
}

function formatNotificationPayload(eventType, data = {}) {
  const staff = data.staffName || 'Staff';
  const customer = data.customerName || 'Customer';
  const vehicle = data.vehicleNumber ? ` (${data.vehicleNumber})` : '';
  const service = data.serviceName || data.serviceType || 'Service';
  const action = String(data.action || '').toLowerCase();

  let title = 'CWP Admin Update';
  let body = 'New operational activity recorded.';
  let tab = data.tab || 'dashboard';
  let urgent = false;
  let tag = `cwp-${eventType.toLowerCase()}`;

  if (eventType === 'DAILY_CLEAN_CHANGED') {
    tab = 'cleanReports';
    if (action === 'car_not_present' || data.status === 'car_not_present') {
      title = `Car Not Present — ${customer}`;
      body = `${staff} reported ${customer}${vehicle} unavailable for daily cleaning.`;
      urgent = true;
    } else if (action === 'deleted') {
      title = 'Daily Cleaning Log Removed';
      body = `A daily cleaning report${vehicle ? ' for' + vehicle : ''} was removed.`;
    } else {
      title = `Daily Clean Done — ${customer}`;
      body = `${staff} completed daily cleaning for ${customer}${vehicle}.`;
    }
    if (data.reportId || data.logId) tag = `cwp-dcc-${data.reportId || data.logId}`;
  } else if (eventType === 'SPECIAL_JOB_CHANGED') {
    tab = 'specialJobs';
    if (action === 'completed' || data.status === 'completed') {
      title = `Work Completed — ${service}`;
      body = `${staff} completed ${service} for ${customer}${vehicle}.`;
    } else if (action === 'started' || data.status === 'in_progress') {
      title = `Work Started — ${service}`;
      body = `${staff} started ${service} for ${customer}${vehicle}.`;
    } else if (action === 'created' || action === 'enrolled') {
      title = `New Booking — ${service}`;
      body = `${customer}${vehicle} booked ${service}.`;
    } else if (action === 'assigned' || action === 'reassigned') {
      title = `Job Assigned — ${service}`;
      body = `${service} for ${customer}${vehicle} assigned to ${staff}.`;
    } else if (action === 'rescheduled') {
      title = `Job Rescheduled — ${service}`;
      body = `${service} for ${customer}${vehicle} was rescheduled.`;
    } else if (action === 'verified') {
      title = `Job Verified — ${service}`;
      body = `${service} for ${customer}${vehicle} has been verified.`;
    } else {
      title = `Special Job Update — ${service}`;
      body = `${customer}${vehicle} (${data.status || action || 'updated'}).`;
    }
    if (data.jobId) tag = `cwp-sj-${data.jobId}`;
  } else if (eventType === 'CUSTOMER_ASSIGNMENT_CHANGED') {
    tab = 'serviceAssign';
    if (action === 'cancelled') {
      title = 'Booking Cancelled';
      body = `Booking for ${customer}${vehicle} was cancelled.`;
      urgent = true;
    } else if (action === 'renewed') {
      title = 'Package Renewed';
      body = `Subscription renewed for ${customer}.`;
    } else if (action === 'stopped') {
      title = 'Subscription Stopped';
      body = `Subscription stopped for ${customer}.`;
    } else {
      title = 'Schedule / Assignment Updated';
      body = `Assignment ${action || 'updated'} for ${customer}${vehicle}.`;
    }
  } else if (eventType === 'CUSTOMERS_CHANGED') {
    tab = 'records';
    if (!data.customerId && !data.customerName) return null; // skip generic cache invalidations
    title = 'Customer Record Updated';
    body = `${customer}${vehicle} record was updated.`;
  } else if (eventType === 'ADMIN_ANNOUNCEMENT') {
    tab = data.tab || 'dashboard';
    title = data.title || 'CWP Announcement';
    body = data.message || data.body || 'New announcement from CWP Operations.';
    urgent = Boolean(data.urgent);
    tag = `cwp-announce-${Date.now()}`;
  } else if (eventType === 'TEST_PUSH') {
    tab = 'dashboard';
    title = 'CWP Admin Push Active';
    body = 'Background phone notifications are working! You will receive alerts even when the browser is closed.';
    tag = `cwp-test-${Date.now()}`;
  } else {
    return null;
  }

  return {
    title,
    body,
    icon: '/icons/icon-192x192.png',
    badge: '/icons/icon-96x96.png',
    tag,
    urgent,
    timestamp: data.timestamp || new Date().toISOString(),
    url: `/admin?tab=${encodeURIComponent(tab)}`,
    tab,
    recordId: data.recordId || data.jobId || data.reportId || '',
    eventType
  };
}

async function sendPushToAllAdmins(eventType, data = {}) {
  try {
    await init();
    const payload = formatNotificationPayload(eventType, data);
    if (!payload) return { sent: 0, skipped: true };

    const subs = await listActiveSubscriptions();
    if (!subs.length) return { sent: 0, total: 0 };

    const jsonPayload = JSON.stringify(payload);
    let sent = 0;
    let failed = 0;

    await Promise.allSettled(
      subs.map(async (sub) => {
        const pushSub = {
          endpoint: sub.endpoint,
          keys: { p256dh: sub.p256dh, auth: sub.auth }
        };
        try {
          await webpush.sendNotification(pushSub, jsonPayload, { TTL: 86400 });
          sent++;
          if (isDbConfigured()) {
            db.query(`UPDATE admin_push_subscriptions SET last_success_at = NOW(), last_error = NULL WHERE endpoint = $1`, [sub.endpoint]).catch(() => {});
          }
        } catch (err) {
          failed++;
          const status = err && err.statusCode;
          if (status === 404 || status === 410) {
            await unsubscribe(sub.endpoint).catch(() => {});
          } else if (isDbConfigured()) {
            db.query(`UPDATE admin_push_subscriptions SET last_error = $2 WHERE endpoint = $1`, [sub.endpoint, String(err.message || status).slice(0, 300)]).catch(() => {});
          }
        }
      })
    );

    return { sent, failed, total: subs.length };
  } catch (err) {
    console.warn('[AdminPush] sendPushToAllAdmins error:', err.message);
    return { sent: 0, error: err.message };
  }
}

module.exports = {
  init,
  getPublicKey,
  subscribe,
  unsubscribe,
  listActiveSubscriptions,
  sendPushToAllAdmins,
  formatNotificationPayload
};
