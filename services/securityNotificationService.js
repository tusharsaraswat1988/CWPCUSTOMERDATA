/**
 * =========================================================================
 * CWP DATA APP - SECURITY NOTIFICATION PIPELINE (Phase 9)
 * =========================================================================
 * Reuses existing `services/aiOwnerPushService.js` infrastructure (zero
 * duplicate Web Push delivery engine) with DB-backed deduplication and
 * rate-limiting via `public.admin_security_notifications_log`.
 *
 * Security invariants:
 * - Zero secrets, tokens, MFA secrets, recovery codes, or raw customer PII.
 * - Notification failure NEVER weakens authentication or lockdown enforcement.
 * - Push delivery success is NEVER treated as authorization proof.
 * =========================================================================
 */

'use strict';

const db = require('../db');
const logger = require('../lib/logger');
const webpush = require('web-push');
const aiOwnerPushService = require('./aiOwnerPushService');

const EVENT_POLICIES = Object.freeze({
  login_success_recognized: { notify: false, severity: 'info', dedupeWindowSec: 0 },
  new_device_login: { notify: true, severity: 'warning', dedupeWindowSec: 300, title: 'New Device Admin Sign-In' },
  repeated_failed_login: { notify: true, severity: 'warning', dedupeWindowSec: 900, title: 'Repeated Failed Admin Logins' },
  rate_limit_triggered: { notify: true, severity: 'warning', dedupeWindowSec: 600, title: 'Admin Rate Limit Triggered' },
  suspicious_session_activity: { notify: true, severity: 'high', dedupeWindowSec: 300, title: 'Suspicious Admin Session Activity' },
  password_changed: { notify: true, severity: 'high', dedupeWindowSec: 60, title: 'Admin Password Changed' },
  mfa_modified: { notify: true, severity: 'critical', dedupeWindowSec: 30, title: 'Admin MFA Configuration Changed' },
  recovery_used: { notify: true, severity: 'critical', dedupeWindowSec: 30, title: 'Emergency Recovery Code Used' },
  admin_user_created: { notify: true, severity: 'high', dedupeWindowSec: 60, title: 'New Administrator Created' },
  admin_privilege_changed: { notify: true, severity: 'high', dedupeWindowSec: 60, title: 'Administrator Privilege Changed' },
  bulk_data_export: { notify: true, severity: 'warning', dedupeWindowSec: 300, title: 'Bulk Data Export Executed' },
  suspicious_bulk_access: { notify: true, severity: 'high', dedupeWindowSec: 300, title: 'Suspicious Bulk Data Access' },
  emergency_lockdown_activated: { notify: true, severity: 'critical', dedupeWindowSec: 0, title: 'CRITICAL: Emergency Lockdown Active' },
  emergency_lockdown_recovered: { notify: true, severity: 'critical', dedupeWindowSec: 0, title: 'Emergency Lockdown Lifted' },
});

function sanitizeSummary(raw) {
  return String(raw || '')
    .replace(/\b(adm|stf|dev|su|rec|cap)_[A-Za-z0-9_-]{8,}\b/g, '[REDACTED]')
    .replace(/Bearer\s+\S+/gi, 'Bearer [REDACTED]')
    .replace(/\b\d{10}\b/g, '[PHONE]')
    .trim()
    .slice(0, 180);
}

async function emitSecurityNotification({
  eventType,
  adminId = null,
  summary = '',
  dedupeKey = null,
  deepLink = '/admin/security',
}, { dbClient = null } = {}) {
  const policy = EVENT_POLICIES[eventType];
  if (!policy || !policy.notify) {
    return { sent: false, skipped: true, reason: 'history_only' };
  }

  const runner = dbClient || db;
  const safeSummary = sanitizeSummary(summary || policy.title);
  const safeUrl = (typeof deepLink === 'string' && deepLink.startsWith('/admin')) ? deepLink : '/admin/security';
  const effectiveDedupe = String(dedupeKey || `${eventType}:${adminId || 'global'}`).slice(0, 160);

  try {
    if (policy.dedupeWindowSec > 0) {
      const existing = await runner.query(
        `SELECT id FROM public.admin_security_notifications_log
         WHERE dedupe_key = $1
           AND status IN ('queued', 'sent')
           AND created_at > NOW() - ($2::int * INTERVAL '1 second')
         LIMIT 1`,
        [effectiveDedupe, policy.dedupeWindowSec]
      );
      if (existing.rows.length > 0) {
        await runner.query(
          `INSERT INTO public.admin_security_notifications_log (
             dedupe_key, event_type, severity, admin_id, status, payload_summary
           ) VALUES ($1, $2, $3, $4, 'deduped', $5::jsonb)`,
          [effectiveDedupe, eventType, policy.severity, adminId || null, JSON.stringify({ summary: safeSummary })]
        );
        return { sent: false, deduped: true };
      }
    }

    // Attempt Web Push delivery via existing enrolled owner devices (if VAPID configured)
    let deliveredCount = 0;
    const vapidPub = process.env.VAPID_PUBLIC_KEY;
    const vapidPriv = process.env.VAPID_PRIVATE_KEY;
    const vapidSub = process.env.VAPID_SUBJECT || 'mailto:security@cwpdetailers.in';

    if (vapidPub && vapidPriv && aiOwnerPushService.isEnabled()) {
      try {
        webpush.setVapidDetails(vapidSub, vapidPub, vapidPriv);
        const devicesRes = await runner.query(
          `SELECT id, endpoint, p256dh, auth_secret
           FROM public.ai_owner_approval_devices
           WHERE revoked_at IS NULL
           LIMIT 10`
        );
        const pushPayload = JSON.stringify({
          title: policy.title,
          body: safeSummary,
          eventType: `SECURITY_${eventType.toUpperCase()}`,
          urgent: policy.severity === 'critical' || policy.severity === 'high',
          url: safeUrl,
          tab: 'security',
          icon: aiOwnerPushService.NOTIFICATION_ICON_URL,
          badge: aiOwnerPushService.NOTIFICATION_BADGE_URL,
          timestamp: new Date().toISOString(),
        });
        for (const dev of devicesRes.rows) {
          try {
            aiOwnerPushService.validatePushEndpoint(dev.endpoint);
            await webpush.sendNotification(
              {
                endpoint: dev.endpoint,
                keys: { p256dh: dev.p256dh, auth: dev.auth_secret },
              },
              pushPayload,
              { TTL: policy.severity === 'critical' ? 3600 : 900 }
            );
            deliveredCount++;
          } catch (pushErr) {
            logger.warn('security_push_device_failed', { eventType, statusCode: pushErr?.statusCode || 0 });
          }
        }
      } catch (err) {
        if (err?.code !== '42P01') {
          logger.warn('security_push_dispatch_error', { eventType, error: err?.message || 'error' });
        }
      }
    }

    const finalStatus = deliveredCount > 0 ? 'sent' : 'queued';
    await runner.query(
      `INSERT INTO public.admin_security_notifications_log (
         dedupe_key, event_type, severity, admin_id, status, payload_summary
       ) VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
      [
        effectiveDedupe,
        eventType,
        policy.severity,
        adminId || null,
        finalStatus,
        JSON.stringify({ summary: safeSummary, deliveredCount, url: safeUrl }),
      ]
    );

    return { sent: deliveredCount > 0, status: finalStatus, deliveredCount };
  } catch (err) {
    logger.warn('security_notification_log_failed', { eventType, error: err?.message || 'db_error' });
    return { sent: false, failed: true };
  }
}

module.exports = {
  EVENT_POLICIES,
  emitSecurityNotification,
  sanitizeSummary,
};
