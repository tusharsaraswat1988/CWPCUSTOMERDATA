'use strict';

/**
 * Owner-Specific Mobile Push Approval Service & Durable Dispatch Worker (P2 + Task 4 + Lifecycle Remediation)
 *
 * Security & Reliability Controls:
 * - Enrollment requires fresh independent WebAuthn passkey assertion bound to exact subscription digest.
 * - Cross-owner endpoint reassignment is strictly rejected.
 * - Strict SSRF protection: HTTPS-only, exact browser Web Push host allowlist (no wildcard .googleapis.com),
 *   no credentials/fragments/IP literals, plus DNS resolution check blocking private/loopback/link-local IPs.
 * - Generic lock-screen payload ONLY — zero customer names, phones, amounts, or tokens.
 * - Dedicated owner-only test notification (zero business mutation) with separate provider acceptance vs device ack.
 * - Accurate HTTP error classification: 2xx, 404/410 (subscription expired), 401/403 (VAPID config error),
 *   429 (Retry-After bounded backoff), 5xx/network (bounded exponential backoff).
 * - Durable worker using FOR UPDATE SKIP LOCKED claim leases, abandoned-claim recovery,
 *   per-owner/per-agent rate limits, lockdown checks, and append-only attempt history.
 */

const dns = require('node:dns').promises;
const net = require('node:net');
const { createHash, randomUUID } = require('node:crypto');
const webpush = require('web-push');
const { newChallenge, challengeHash, actionDigest } = require('./aiApprovalPolicy');
const { authenticationOptions, verifyOwnerAssertion } = require('./aiPasskeyVerifier');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_OWNER_DISPATCHES_PER_HOUR = 20;
const MAX_AGENT_DISPATCHES_PER_HOUR = 30;
const MAX_OWNER_TESTS_PER_HOUR = 10;
const MAX_REMINDERS_PER_OPERATION = 3;
const REMINDER_COOLDOWN_SECONDS = 120;
const MAX_OWNER_REMINDERS_PER_HOUR = 10;
const PROPOSAL_MAX_AGE_MINUTES = 60;
const CLAIM_LEASE_SECONDS = 120;
const BACKOFF_BASE_SECONDS = 15;
const MAX_RETRY_AFTER_SECONDS = 300;
const MIN_RETRY_AFTER_SECONDS = 5;

const NOTIFICATION_ICON_URL = '/icons/cwp-notification-icon-v1.png';
const NOTIFICATION_BADGE_URL = '/icons/cwp-notification-badge-v1.png';

// Tightened official browser Web Push service hostnames (no broad *.googleapis.com wildcard!)
const ALLOWED_PUSH_HOST_EXACT = new Set([
  'fcm.googleapis.com',
  'android.googleapis.com',
  'updates.push.services.mozilla.com',
  'updates-autopush.stage.mozaws.net',
  'updates-autopush.dev.mozaws.net',
  'web.push.apple.com',
]);

const ALLOWED_PUSH_HOST_SUFFIXES = [
  '.push.apple.com',
  '.notify.windows.com',
  '.push.services.mozilla.com',
];

function fail(message, code = 'AI_OWNER_PUSH_DENIED', statusCode = 400) {
  throw Object.assign(new Error(message), { code, statusCode });
}

function isEnabled(env = process.env) {
  return env.AI_OWNER_PUSH_APPROVAL_ENABLED === 'true';
}

function extraAllowedHosts(env = process.env) {
  const raw = String(env.AI_PUSH_ALLOWED_HOSTS || '').trim();
  if (!raw) return new Set();
  const out = new Set();
  for (const part of raw.split(',')) {
    const h = part.trim().toLowerCase();
    if (!h || h.includes('*') || h === 'localhost' || net.isIP(h) !== 0 || !h.includes('.')) continue;
    out.add(h);
  }
  return out;
}

function isPrivateOrReservedIp(ip) {
  if (!ip || typeof ip !== 'string') return true;
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
    const [a, b] = parts;
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      a >= 224
    );
  }
  if (net.isIPv6(ip)) {
    const low = ip.toLowerCase();
    return (
      low === '::' ||
      low === '::1' ||
      low.startsWith('fc') ||
      low.startsWith('fd') ||
      low.startsWith('fe80:') ||
      low.startsWith('::ffff:127.') ||
      low.startsWith('::ffff:10.') ||
      low.startsWith('::ffff:169.254.') ||
      low.startsWith('::ffff:192.168.') ||
      /^::ffff:172\.(1[6-9]|2\d|3[01])\./.test(low)
    );
  }
  return true;
}

function validatePushEndpoint(rawEndpoint, env = process.env) {
  if (typeof rawEndpoint !== 'string' || !rawEndpoint.trim() || rawEndpoint.length > 2048) {
    fail('Invalid push endpoint URL', 'INVALID_PUSH_ENDPOINT', 400);
  }
  let url;
  try {
    url = new URL(rawEndpoint.trim());
  } catch {
    fail('Malformed push endpoint URL', 'INVALID_PUSH_ENDPOINT', 400);
  }
  if (url.protocol !== 'https:') {
    fail('Push endpoint must use HTTPS', 'INVALID_PUSH_ENDPOINT', 400);
  }
  if (url.port && url.port !== '443') {
    fail('Push endpoint must use standard HTTPS port 443', 'INVALID_PUSH_ENDPOINT', 400);
  }
  if (url.username || url.password || url.hash) {
    fail('Push endpoint must not include credentials or URL fragments', 'INVALID_PUSH_ENDPOINT', 400);
  }
  const host = url.hostname.toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal') || net.isIP(host) !== 0) {
    fail('Push endpoint hostname is not permitted', 'INVALID_PUSH_ENDPOINT', 400);
  }
  const extra = extraAllowedHosts(env);
  const allowed =
    ALLOWED_PUSH_HOST_EXACT.has(host) ||
    ALLOWED_PUSH_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix)) ||
    extra.has(host);
  if (!allowed) {
    fail('Push endpoint provider is not in the allowlist', 'INVALID_PUSH_ENDPOINT', 400);
  }
  return { endpoint: url.toString(), host };
}

async function assertSafeDnsResolution(host, lookupFn = dns.lookup) {
  let records;
  try {
    records = await lookupFn(host, { all: true, verbatim: true });
  } catch {
    fail('Push endpoint hostname could not be resolved safely', 'PUSH_DNS_FAILED', 502);
  }
  if (!Array.isArray(records) || records.length === 0) {
    fail('Push endpoint resolved to no addresses', 'PUSH_DNS_FAILED', 502);
  }
  for (const r of records) {
    if (isPrivateOrReservedIp(r.address)) {
      fail('Push endpoint resolved to a prohibited private or reserved address', 'INVALID_PUSH_ENDPOINT', 400);
    }
  }
}

function validateSubscriptionKeys(keys) {
  if (!keys || typeof keys !== 'object') fail('Push subscription keys required', 'INVALID_PUSH_KEYS', 400);
  const p256dh = typeof keys.p256dh === 'string' ? keys.p256dh.trim() : '';
  const auth = typeof keys.auth === 'string' ? keys.auth.trim() : '';
  if (!/^[A-Za-z0-9+/_=-]{40,200}$/.test(p256dh) || !/^[A-Za-z0-9+/_=-]{16,120}$/.test(auth)) {
    fail('Invalid push subscription encryption keys', 'INVALID_PUSH_KEYS', 400);
  }
  return { p256dh, auth };
}

function hashValue(v) {
  return createHash('sha256').update(String(v || '')).digest('hex');
}

function fingerprintVapidKey(publicKey) {
  if (!publicKey || typeof publicKey !== 'string' || !publicKey.trim()) return null;
  return hashValue(publicKey.trim()).slice(0, 16);
}

function parseBrowserPlatform(userAgent = '') {
  const ua = String(userAgent || '');
  if (!ua) return 'Unknown browser';
  let os = 'Device';
  if (/Android/i.test(ua)) os = 'Android';
  else if (/iPhone|iPad|iPod/i.test(ua)) os = 'iOS';
  else if (/Windows/i.test(ua)) os = 'Windows';
  else if (/Mac OS X|Macintosh/i.test(ua)) os = 'macOS';
  else if (/Linux/i.test(ua)) os = 'Linux';

  let browser = 'Browser';
  if (/Edg\//i.test(ua)) browser = 'Edge';
  else if (/Firefox\//i.test(ua)) browser = 'Firefox';
  else if (/OPR\/|Opera/i.test(ua)) browser = 'Opera';
  else if (/Chrome\/|CriOS\//i.test(ua)) browser = 'Chrome';
  else if (/Safari\//i.test(ua)) browser = 'Safari';

  return `${browser} on ${os}`.slice(0, 120);
}

function parseSubscriptionExpiry(rawExpiry) {
  if (rawExpiry === null || rawExpiry === undefined || rawExpiry === '') return null;
  const num = Number(rawExpiry);
  if (!Number.isFinite(num) || num <= 0) return null;
  const dt = new Date(num);
  if (Number.isNaN(dt.getTime())) return null;
  return dt.toISOString();
}

function parseRetryAfterSeconds(headers, fallbackSeconds) {
  const fallback = Math.max(MIN_RETRY_AFTER_SECONDS, Math.min(MAX_RETRY_AFTER_SECONDS, Number(fallbackSeconds) || BACKOFF_BASE_SECONDS));
  if (!headers || typeof headers !== 'object') return fallback;
  let raw = null;
  for (const [k, v] of Object.entries(headers)) {
    if (String(k).toLowerCase() === 'retry-after') {
      raw = v;
      break;
    }
  }
  if (raw === null || raw === undefined || String(raw).trim() === '') return fallback;
  const str = String(raw).trim();
  if (/^\d+$/.test(str)) {
    return Math.max(MIN_RETRY_AFTER_SECONDS, Math.min(MAX_RETRY_AFTER_SECONDS, Number(str)));
  }
  const parsed = Date.parse(str);
  if (!Number.isNaN(parsed)) {
    const deltaSec = Math.ceil((parsed - Date.now()) / 1000);
    return Math.max(MIN_RETRY_AFTER_SECONDS, Math.min(MAX_RETRY_AFTER_SECONDS, deltaSec));
  }
  return fallback;
}

/**
 * Classifies Web Push provider failures deterministically for lifecycle recovery & diagnostics.
 */
function classifyPushError(err, attemptNo = 1) {
  const status = Number.isInteger(err?.statusCode) ? err.statusCode : null;
  const rawMsg = String(err?.message || '').trim();
  const baseBackoff = Math.min(MAX_RETRY_AFTER_SECONDS, BACKOFF_BASE_SECONDS * Math.pow(2, Math.max(0, attemptNo - 1)));

  if (err?.code === 'INVALID_PUSH_ENDPOINT') {
    return {
      category: 'ssrf_blocked',
      httpStatus: status,
      retryable: false,
      revokeDevice: true,
      revokeReason: 'ssrf_blocked',
      backoffSeconds: 0,
      message: 'Push endpoint blocked by SSRF security policy.',
      eventKind: 'approval_push_delivery_failed',
    };
  }
  if (status === 410) {
    return {
      category: 'subscription_expired',
      httpStatus: 410,
      retryable: false,
      revokeDevice: true,
      revokeReason: 'push_subscription_gone',
      backoffSeconds: 0,
      message: 'HTTP 410 Gone: Push subscription expired or unregistered by browser/provider.',
      eventKind: 'approval_push_delivery_failed',
    };
  }
  if (status === 404) {
    return {
      category: 'subscription_not_found',
      httpStatus: 404,
      retryable: false,
      revokeDevice: true,
      revokeReason: 'push_subscription_gone',
      backoffSeconds: 0,
      message: 'HTTP 404 Not Found: Push subscription no longer exists at push provider.',
      eventKind: 'approval_push_delivery_failed',
    };
  }
  if (status === 401 || status === 403) {
    return {
      category: 'vapid_auth_error',
      httpStatus: status,
      retryable: false,
      revokeDevice: false, // Never blame or revoke the owner's device for server VAPID misconfig!
      revokeReason: null,
      backoffSeconds: 0,
      message: `HTTP ${status}: Server VAPID authentication rejected by push provider. Verify VAPID keys and subject.`,
      eventKind: 'approval_push_auth_failed',
    };
  }
  if (status === 429) {
    return {
      category: 'rate_limited',
      httpStatus: 429,
      retryable: true,
      revokeDevice: false,
      revokeReason: null,
      backoffSeconds: parseRetryAfterSeconds(err?.headers, baseBackoff),
      message: 'HTTP 429: Push provider rate-limited delivery; retry scheduled.',
      eventKind: 'approval_push_delivery_failed',
    };
  }
  if (status !== null && status >= 500) {
    return {
      category: 'provider_unavailable',
      httpStatus: status,
      retryable: true,
      revokeDevice: false,
      revokeReason: null,
      backoffSeconds: baseBackoff,
      message: `HTTP ${status}: Push provider temporarily unavailable; retry scheduled.`,
      eventKind: 'approval_push_delivery_failed',
    };
  }
  if (status !== null && status >= 400 && status < 500) {
    return {
      category: 'provider_rejected',
      httpStatus: status,
      retryable: false,
      revokeDevice: false,
      revokeReason: null,
      backoffSeconds: 0,
      message: `HTTP ${status}: ${rawMsg || 'Push request rejected by provider.'}`.slice(0, 300),
      eventKind: 'approval_push_delivery_failed',
    };
  }
  return {
    category: 'network_error',
    httpStatus: null,
    retryable: true,
    revokeDevice: false,
    revokeReason: null,
    backoffSeconds: baseBackoff,
    message: String(rawMsg || 'Network failure while contacting push provider.').slice(0, 300),
    eventKind: 'approval_push_delivery_failed',
  };
}

/**
 * Computes unambiguous owner-facing device lifecycle status.
 * NEVER marks a device "ready" solely because passkey verification succeeded.
 */
function computeDeviceStatus(row, currentVapidFingerprint = null) {
  if (!row) return { status: 'not_registered', label: 'Not Registered', tone: 'neutral', recoveryAction: 'register' };

  const revokedReason = String(row.revoked_reason || '');
  if (row.revoked_at) {
    if (revokedReason === 'push_subscription_gone') {
      return {
        status: 'subscription_expired',
        label: 'Subscription Expired',
        tone: 'danger',
        recoveryAction: 'repair',
        failureSummary: 'Your identity was verified, but the push provider rejected this notification subscription (HTTP 404/410).',
      };
    }
    if (revokedReason === 'replaced_by_owner') {
      return {
        status: 'revoked',
        label: 'Replaced',
        tone: 'neutral',
        recoveryAction: null,
      };
    }
    return {
      status: 'revoked',
      label: 'Revoked',
      tone: 'neutral',
      recoveryAction: 'register',
    };
  }

  if (!row.registration_verified || row.verification_method !== 'passkey') {
    return {
      status: 'verification_required',
      label: 'Verification Required',
      tone: 'warning',
      recoveryAction: 'repair',
      failureSummary: 'Owner passkey verification is required for this device.',
    };
  }

  const vapidMismatch = Boolean(
    currentVapidFingerprint &&
    row.vapid_key_fingerprint &&
    row.vapid_key_fingerprint !== currentVapidFingerprint
  );
  if (vapidMismatch) {
    return {
      status: 'subscription_expired',
      label: 'Key Update Required',
      tone: 'warning',
      recoveryAction: 'repair',
      failureSummary: 'Server push key changed since this device was registered. Repair this device to refresh its subscription.',
    };
  }

  if (row.subscription_expires_at && new Date(row.subscription_expires_at).getTime() <= Date.now()) {
    return {
      status: 'subscription_expired',
      label: 'Subscription Expired',
      tone: 'danger',
      recoveryAction: 'repair',
      failureSummary: 'Browser push subscription expiration time has passed.',
    };
  }

  const errCode = String(row.last_error_code || '');
  if (errCode === 'vapid_auth_error') {
    return {
      status: 'delivery_failed',
      label: 'Delivery Failed',
      tone: 'danger',
      recoveryAction: 'check_server_vapid',
      failureSummary: row.last_error || 'Server VAPID authentication failed. Contact system administrator before repairing device.',
    };
  }

  if (['queued', 'sending', 'provider_accepted'].includes(String(row.last_test_status || ''))) {
    return {
      status: 'test_pending',
      label: 'Notification Test Pending',
      tone: 'warning',
      recoveryAction: 'await_test',
    };
  }

  if (row.last_test_status === 'failed' || row.last_test_status === 'expired') {
    return {
      status: row.last_test_status === 'expired' ? 'subscription_expired' : 'delivery_failed',
      label: row.last_test_status === 'expired' ? 'Subscription Expired' : 'Delivery Failed',
      tone: 'danger',
      recoveryAction: 'repair',
      failureSummary: row.last_error || 'The last notification test did not succeed.',
    };
  }

  if (row.last_error) {
    return {
      status: 'delivery_failed',
      label: 'Delivery Failed',
      tone: 'danger',
      recoveryAction: 'repair',
      failureSummary: row.last_error,
    };
  }

  if (row.last_acknowledged_at || row.last_test_status === 'acknowledged' || row.last_success_at) {
    return {
      status: 'ready',
      label: 'Ready',
      tone: 'success',
      recoveryAction: 'test',
    };
  }

  return {
    status: 'registered_untested',
    label: 'Registered — Delivery Not Tested',
    tone: 'info',
    recoveryAction: 'test',
  };
}

function ownerIdentity(auth) {
  if (!auth?.token || !UUID.test(auth.actor?.adminId || '')) {
    fail('Authenticated owner session required', 'OWNER_SESSION_REQUIRED', 401);
  }
  return {
    ownerId: auth.actor.adminId,
    sessionHash: hashValue(auth.token),
  };
}

function buildEnrollmentAction({ ownerId, endpoint, p256dh, authSecret, deviceLabel, replaceDeviceId = null }) {
  return {
    kind: 'approval_device_enroll',
    ownerId,
    endpointHash: hashValue(endpoint),
    p256dhHash: hashValue(p256dh),
    authHash: hashValue(authSecret),
    deviceLabel,
    ...(replaceDeviceId ? { replaceDeviceId } : {}),
  };
}

async function resolveSafeVapidStatus(deps = {}) {
  if (typeof deps.getVapidStatus === 'function') return deps.getVapidStatus();
  const adminPush = require('./adminPushService');
  return adminPush.getVapidStatus();
}

async function beginDeviceEnrollment(db, auth, body = {}, env = process.env, deps = {}) {
  const who = ownerIdentity(auth);
  if (env.AI_CONNECTION_OWNER_ID && who.ownerId !== env.AI_CONNECTION_OWNER_ID) {
    fail('Only the authorized business owner may enroll approval devices', 'OWNER_MISMATCH', 403);
  }
  const sub = body.subscription || {};
  const { endpoint } = validatePushEndpoint(sub.endpoint, env);
  const { p256dh, auth: authSecret } = validateSubscriptionKeys(sub.keys);
  const deviceLabel = String(body.deviceLabel || 'Owner Mobile Device').trim().slice(0, 120) || 'Owner Mobile Device';
  const replaceDeviceId = body.replaceDeviceId && UUID.test(String(body.replaceDeviceId)) ? String(body.replaceDeviceId) : null;
  const action = buildEnrollmentAction({ ownerId: who.ownerId, endpoint, p256dh, authSecret, deviceLabel, replaceDeviceId });

  return db.withTransaction(async (c) => {
    const p = await c.query('SELECT locked, security_epoch FROM public.ai_owner_security_policy WHERE singleton = TRUE FOR UPDATE');
    if (p.rows.length !== 1 || p.rows[0].locked !== false) {
      fail('Emergency lockdown is active; cannot enroll approval device', 'AI_GATEWAY_LOCKED', 403);
    }
    const ownerRes = await c.query("SELECT id FROM public.admin_users WHERE id = $1 AND is_active = TRUE AND role = 'superadmin' FOR UPDATE", [who.ownerId]);
    if (ownerRes.rows.length !== 1) fail('Active superadmin owner required', 'OWNER_UNAVAILABLE', 403);

    const existing = await c.query('SELECT owner_id FROM public.ai_owner_approval_devices WHERE endpoint = $1', [endpoint]);
    if (existing.rows[0] && String(existing.rows[0].owner_id) !== String(who.ownerId)) {
      fail('Push endpoint is already bound to another owner account', 'CROSS_OWNER_DEVICE_DENIED', 403);
    }

    if (replaceDeviceId) {
      const target = await c.query('SELECT owner_id FROM public.ai_owner_approval_devices WHERE id = $1', [replaceDeviceId]);
      if (target.rows.length !== 1 || String(target.rows[0].owner_id) !== String(who.ownerId)) {
        fail('Device being repaired does not belong to this owner', 'DEVICE_NOT_FOUND', 404);
      }
    }

    const keys = await c.query('SELECT credential_id FROM public.ai_owner_credentials WHERE owner_id = $1 AND revoked_at IS NULL', [who.ownerId]);
    if (keys.rows.length === 0) fail('An active owner passkey is required to enroll an approval device', 'NO_ACTIVE_PASSKEY', 403);

    const ch = newChallenge();
    const options = await (deps.authenticationOptions || authenticationOptions)({
      origin: env.AI_OWNER_ORIGIN,
      credentialIds: keys.rows.map((k) => k.credential_id),
      challenge: ch.challenge,
    });
    await c.query(
      `INSERT INTO public.ai_owner_setup_challenges(challenge_hash, owner_id, session_hash, action_payload, action_digest, security_epoch, expires_at)
       VALUES($1, $2, $3, $4::jsonb, $5, $6, clock_timestamp() + interval '2 minutes')`,
      [ch.hash, who.ownerId, who.sessionHash, JSON.stringify(action), actionDigest(action), p.rows[0].security_epoch]
    );
    return { challenge: ch.challenge, options };
  });
}

async function finishDeviceEnrollment(db, auth, body = {}, env = process.env, deps = {}) {
  const who = ownerIdentity(auth);
  if (env.AI_CONNECTION_OWNER_ID && who.ownerId !== env.AI_CONNECTION_OWNER_ID) {
    fail('Only the authorized business owner may enroll approval devices', 'OWNER_MISMATCH', 403);
  }
  const sub = body.subscription || {};
  const { endpoint, host } = validatePushEndpoint(sub.endpoint, env);
  const { p256dh, auth: authSecret } = validateSubscriptionKeys(sub.keys);
  const deviceLabel = String(body.deviceLabel || 'Owner Mobile Device').trim().slice(0, 120) || 'Owner Mobile Device';
  const userAgent = String(body.userAgent || '').slice(0, 500);
  const browserPlatform = parseBrowserPlatform(userAgent);
  const subscriptionExpiresAt = parseSubscriptionExpiry(sub.expirationTime ?? body.subscriptionExpiresAt);
  const replaceDeviceId = body.replaceDeviceId && UUID.test(String(body.replaceDeviceId)) ? String(body.replaceDeviceId) : null;
  const action = buildEnrollmentAction({ ownerId: who.ownerId, endpoint, p256dh, authSecret, deviceLabel, replaceDeviceId });

  let vapidFingerprint = null;
  try {
    const vapidStatus = await resolveSafeVapidStatus(deps);
    vapidFingerprint = vapidStatus?.publicKeyFingerprint || fingerprintVapidKey(vapidStatus?.publicKey);
  } catch {
    vapidFingerprint = null;
  }

  return db.withTransaction(async (c) => {
    const p = await c.query('SELECT locked, security_epoch FROM public.ai_owner_security_policy WHERE singleton = TRUE FOR UPDATE');
    if (p.rows.length !== 1 || p.rows[0].locked !== false) {
      fail('Emergency lockdown is active; cannot enroll approval device', 'AI_GATEWAY_LOCKED', 403);
    }
    const ownerRes = await c.query("SELECT id FROM public.admin_users WHERE id = $1 AND is_active = TRUE AND role = 'superadmin' FOR UPDATE", [who.ownerId]);
    if (ownerRes.rows.length !== 1) fail('Active superadmin owner required', 'OWNER_UNAVAILABLE', 403);

    const existing = await c.query('SELECT id, owner_id FROM public.ai_owner_approval_devices WHERE endpoint = $1 FOR UPDATE', [endpoint]);
    if (existing.rows[0] && String(existing.rows[0].owner_id) !== String(who.ownerId)) {
      fail('Push endpoint is already bound to another owner account', 'CROSS_OWNER_DEVICE_DENIED', 403);
    }

    const ch = await c.query(
      `UPDATE public.ai_owner_setup_challenges
       SET consumed_at = clock_timestamp()
       WHERE challenge_hash = $1 AND owner_id = $2 AND session_hash = $3
         AND action_digest = $4 AND security_epoch = $5
         AND consumed_at IS NULL AND expires_at > clock_timestamp()
       RETURNING challenge_hash`,
      [challengeHash(body.challenge), who.ownerId, who.sessionHash, actionDigest(action), p.rows[0].security_epoch]
    );
    if (ch.rows.length !== 1) {
      fail('Device enrollment passkey challenge is invalid or expired', 'CHALLENGE_INVALID', 403);
    }

    const k = await c.query(
      'SELECT credential_id, public_key, signature_counter, revoked_at FROM public.ai_owner_credentials WHERE credential_id = $1 AND owner_id = $2 AND revoked_at IS NULL FOR UPDATE',
      [body.response?.id, who.ownerId]
    );
    const verified = await (deps.verifyOwnerAssertion || verifyOwnerAssertion)({
      origin: env.AI_OWNER_ORIGIN,
      response: body.response,
      challenge: body.challenge,
      storedChallengeHash: ch.rows[0].challenge_hash,
      credential: k.rows[0],
    });
    await c.query('UPDATE public.ai_owner_credentials SET signature_counter = $1 WHERE credential_id = $2', [
      verified.newCounter,
      body.response.id,
    ]);

    const isSameEndpointRepair = Boolean(existing.rows[0]);
    const replacedId = replaceDeviceId && (!existing.rows[0] || String(existing.rows[0].id) !== replaceDeviceId)
      ? replaceDeviceId
      : null;

    // Never allow ON CONFLICT to reassign owner_id!
    // Reset delivery verification fields on re-registration so passkey alone never shows "Ready".
    const res = await c.query(
      `INSERT INTO public.ai_owner_approval_devices(
         owner_id, endpoint, endpoint_host, p256dh, auth_secret, device_label, user_agent, browser_platform,
         credential_id, registration_verified, verification_method, enrollment_challenge_hash,
         vapid_key_fingerprint, subscription_expires_at, replaces_device_id,
         registered_at, last_success_at, last_error, last_error_code, last_http_status,
         last_test_id, last_test_at, last_test_status, last_acknowledged_at,
         revoked_at, revoked_reason
       ) VALUES(
         $1, $2, $3, $4, $5, $6, $7, $8,
         $9, TRUE, 'passkey', $10,
         $11, $12, $13,
         clock_timestamp(), NULL, NULL, NULL, NULL,
         NULL, NULL, NULL, NULL,
         NULL, NULL
       )
       ON CONFLICT (endpoint) DO UPDATE SET
         endpoint_host = EXCLUDED.endpoint_host,
         p256dh = EXCLUDED.p256dh,
         auth_secret = EXCLUDED.auth_secret,
         device_label = EXCLUDED.device_label,
         user_agent = EXCLUDED.user_agent,
         browser_platform = EXCLUDED.browser_platform,
         credential_id = EXCLUDED.credential_id,
         registration_verified = TRUE,
         verification_method = 'passkey',
         enrollment_challenge_hash = EXCLUDED.enrollment_challenge_hash,
         vapid_key_fingerprint = EXCLUDED.vapid_key_fingerprint,
         subscription_expires_at = EXCLUDED.subscription_expires_at,
         replaces_device_id = COALESCE(EXCLUDED.replaces_device_id, public.ai_owner_approval_devices.replaces_device_id),
         registered_at = clock_timestamp(),
         last_success_at = NULL,
         last_error = NULL,
         last_error_code = NULL,
         last_http_status = NULL,
         last_test_id = NULL,
         last_test_at = NULL,
         last_test_status = NULL,
         last_acknowledged_at = NULL,
         revoked_at = NULL,
         revoked_reason = NULL
       WHERE public.ai_owner_approval_devices.owner_id = $1
       RETURNING id, device_label, endpoint_host, browser_platform, verification_method,
                 registration_verified, vapid_key_fingerprint, subscription_expires_at, registered_at`,
      [
        who.ownerId,
        endpoint,
        host,
        p256dh,
        authSecret,
        deviceLabel,
        userAgent,
        browserPlatform,
        body.response.id,
        ch.rows[0].challenge_hash,
        vapidFingerprint,
        subscriptionExpiresAt,
        replacedId,
      ]
    );
    if (res.rows.length !== 1) fail('Cross-owner push endpoint reassignment denied', 'CROSS_OWNER_DEVICE_DENIED', 403);
    const savedDevice = res.rows[0];

    // If explicitly replacing a previous device row belonging to this owner, revoke the old row
    // so duplicate device rows do not accumulate. Never touch other active devices.
    if (replacedId) {
      await c.query(
        `UPDATE public.ai_owner_approval_devices
         SET revoked_at = COALESCE(revoked_at, clock_timestamp()),
             revoked_reason = CASE WHEN revoked_at IS NULL THEN 'replaced_by_owner' ELSE revoked_reason END,
             replaced_by_device_id = $3
         WHERE id = $1 AND owner_id = $2`,
        [replacedId, who.ownerId, savedDevice.id]
      );
      await c.query(
        `UPDATE public.ai_owner_push_dispatches
         SET status = 'cancelled', claim_token = NULL, last_error = 'device_replaced', updated_at = clock_timestamp()
         WHERE device_id = $1 AND status IN ('pending', 'failed', 'claimed')`,
        [replacedId]
      );
    }

    // Safely re-queue still-valid pending_approval operations for this newly verified device
    // (never reactivates expired, rejected, or completed proposals).
    let redispatchedPendingApprovals = 0;
    if (isEnabled(env)) {
      try {
        const pendingRes = await c.query(
          `INSERT INTO public.ai_owner_push_dispatches(operation_id, owner_id, agent_id, device_id, status, expires_at, next_attempt_at)
           SELECT o.id, $1, o.agent_id, $2, 'pending',
                  LEAST(clock_timestamp() + interval '10 minutes', o.occurred_at + interval '60 minutes'),
                  clock_timestamp()
           FROM public.ai_operation_requests o
           JOIN public.ai_action_proposals pr ON pr.operation_id = o.id
           WHERE pr.owner_id = $1
             AND o.status = 'pending_approval'
             AND o.occurred_at > clock_timestamp() - interval '55 minutes'
           ON CONFLICT (operation_id, device_id) DO NOTHING
           RETURNING id`,
          [who.ownerId, savedDevice.id]
        );
        redispatchedPendingApprovals = pendingRes.rowCount || 0;
      } catch (err) {
        if (err?.code !== '42P01' && err?.code !== '42703') throw err;
      }
    }

    const eventKind = replaceDeviceId || isSameEndpointRepair ? 'approval_device_replaced' : 'approval_device_registered';
    await c.query(
      `INSERT INTO public.ai_owner_security_events(owner_id, event_kind, business_description)
       VALUES($1, $2, $3)`,
      [
        who.ownerId,
        eventKind,
        `Owner passkey-verified approval push device ${replaceDeviceId || isSameEndpointRepair ? 'repaired/replaced' : 'registered'}: ${deviceLabel} (${browserPlatform})`,
      ]
    );

    const statusMeta = computeDeviceStatus(savedDevice, vapidFingerprint);
    return {
      device: {
        ...savedDevice,
        derived_status: statusMeta.status,
        status_label: statusMeta.label,
        status_tone: statusMeta.tone,
        recovery_action: statusMeta.recoveryAction,
      },
      replaced: Boolean(replaceDeviceId || isSameEndpointRepair),
      redispatchedPendingApprovals,
    };
  });
}

async function listDevices(db, ownerId, env = process.env, deps = {}) {
  if (!UUID.test(ownerId || '')) fail('Valid owner required', 'OWNER_REQUIRED', 400);
  let vapid = { configured: false, publicKeyFingerprint: null, source: null, subjectConfigured: false, subjectValid: false };
  try {
    const status = await resolveSafeVapidStatus(deps);
    vapid = {
      configured: Boolean(status.configured),
      publicKeyFingerprint: status.publicKeyFingerprint || fingerprintVapidKey(status.publicKey),
      source: status.source || null,
      subjectConfigured: Boolean(status.subjectConfigured),
      subjectValid: Boolean(status.subjectValid),
    };
  } catch {
    vapid = { configured: false, publicKeyFingerprint: null, source: 'unavailable', subjectConfigured: false, subjectValid: false };
  }

  let rows = [];
  try {
    const res = await db.query(
      `SELECT id, device_label, endpoint_host, browser_platform, verification_method, registration_verified,
              vapid_key_fingerprint, subscription_expires_at,
              registered_at, last_used_at, last_success_at, last_error, last_error_code, last_http_status,
              last_test_id, last_test_at, last_test_status, last_acknowledged_at,
              replaces_device_id, replaced_by_device_id,
              revoked_at, revoked_reason
       FROM public.ai_owner_approval_devices
       WHERE owner_id = $1
       ORDER BY (revoked_at IS NULL) DESC, registered_at DESC`,
      [ownerId]
    );
    rows = res.rows || [];
  } catch (err) {
    if (err?.code === '42703') {
      // Graceful fallback if migration 123 has not yet been applied
      const res = await db.query(
        `SELECT id, device_label, endpoint_host, verification_method, registration_verified,
                registered_at, last_used_at, last_success_at, last_error, revoked_at, revoked_reason
         FROM public.ai_owner_approval_devices
         WHERE owner_id = $1
         ORDER BY (revoked_at IS NULL) DESC, registered_at DESC`,
        [ownerId]
      );
      rows = res.rows || [];
    } else {
      throw err;
    }
  }

  const devices = rows.map((row) => {
    const statusMeta = computeDeviceStatus(row, vapid.publicKeyFingerprint);
    const vapidMismatch = Boolean(
      vapid.publicKeyFingerprint &&
      row.vapid_key_fingerprint &&
      row.vapid_key_fingerprint !== vapid.publicKeyFingerprint
    );
    return {
      ...row,
      vapid_key_mismatch: vapidMismatch,
      derived_status: statusMeta.status,
      status_label: statusMeta.label,
      status_tone: statusMeta.tone,
      recovery_action: statusMeta.recoveryAction,
      failure_summary: statusMeta.failureSummary || null,
    };
  });

  return { devices, vapid };
}

async function revokeDevice(db, ownerId, deviceId, reason = 'owner_revoked') {
  if (!UUID.test(ownerId || '') || !UUID.test(deviceId || '')) fail('Invalid owner or device ID', 'INVALID_ID', 400);
  return db.withTransaction(async (c) => {
    const r = await c.query(
      `UPDATE public.ai_owner_approval_devices
       SET revoked_at = clock_timestamp(), revoked_reason = $3
       WHERE id = $1 AND owner_id = $2 AND revoked_at IS NULL
       RETURNING id, device_label`,
      [deviceId, ownerId, String(reason || 'owner_revoked').slice(0, 160)]
    );
    if (r.rows.length !== 1) fail('Device not found or already revoked', 'DEVICE_NOT_FOUND', 404);
    await c.query(
      `UPDATE public.ai_owner_push_dispatches
       SET status = 'cancelled', claim_token = NULL, last_error = 'device_revoked', updated_at = clock_timestamp()
       WHERE device_id = $1 AND status IN ('pending', 'failed', 'claimed')`,
      [deviceId]
    );
    await c.query(
      `UPDATE public.ai_owner_push_tests
       SET status = 'cancelled', claim_token = NULL, error_code = 'device_revoked', error_message = 'device_revoked', updated_at = clock_timestamp()
       WHERE device_id = $1 AND status IN ('queued', 'sending', 'failed')`,
      [deviceId]
    ).catch(() => {});
    await c.query(
      `UPDATE public.ai_owner_push_reminders
       SET status = 'cancelled', claim_token = NULL, error_code = 'device_revoked', error_message = 'device_revoked', updated_at = clock_timestamp()
       WHERE device_id = $1 AND status IN ('queued', 'sending', 'failed')`,
      [deviceId]
    ).catch(() => {});
    await c.query(
      `UPDATE public.ai_owner_batch_push_dispatches
       SET status = 'cancelled', claim_token = NULL, error_code = 'device_revoked', last_error = 'device_revoked', updated_at = clock_timestamp()
       WHERE device_id = $1 AND status IN ('pending', 'failed', 'claimed')`,
      [deviceId]
    ).catch(() => {});
    await c.query(
      `UPDATE public.ai_owner_batch_push_reminders
       SET status = 'cancelled', claim_token = NULL, error_code = 'device_revoked', error_message = 'device_revoked', updated_at = clock_timestamp()
       WHERE device_id = $1 AND status IN ('queued', 'sending', 'failed')`,
      [deviceId]
    ).catch(() => {});
    await c.query(
      `INSERT INTO public.ai_owner_security_events(owner_id, event_kind, business_description)
       VALUES($1, 'approval_device_revoked', $2)`,
      [ownerId, `Owner revoked approval push device: ${r.rows[0].device_label}`]
    );
    return { revoked: true, deviceId };
  });
}

async function revokeAllDevices(db, ownerId, reason = 'owner_revoked_all') {
  if (!UUID.test(ownerId || '')) fail('Invalid owner ID', 'INVALID_ID', 400);
  return db.withTransaction(async (c) => {
    const r = await c.query(
      `UPDATE public.ai_owner_approval_devices
       SET revoked_at = clock_timestamp(), revoked_reason = $2
       WHERE owner_id = $1 AND revoked_at IS NULL`,
      [ownerId, String(reason || 'owner_revoked_all').slice(0, 160)]
    );
    await c.query(
      `UPDATE public.ai_owner_push_dispatches
       SET status = 'cancelled', claim_token = NULL, last_error = 'all_devices_revoked', updated_at = clock_timestamp()
       WHERE owner_id = $1 AND status IN ('pending', 'failed', 'claimed')`,
      [ownerId]
    );
    await c.query(
      `UPDATE public.ai_owner_push_tests
       SET status = 'cancelled', claim_token = NULL, error_code = 'all_devices_revoked', error_message = 'all_devices_revoked', updated_at = clock_timestamp()
       WHERE owner_id = $1 AND status IN ('queued', 'sending', 'failed')`,
      [ownerId]
    ).catch(() => {});
    await c.query(
      `UPDATE public.ai_owner_push_reminders
       SET status = 'cancelled', claim_token = NULL, error_code = 'all_devices_revoked', error_message = 'all_devices_revoked', updated_at = clock_timestamp()
       WHERE owner_id = $1 AND status IN ('queued', 'sending', 'failed')`,
      [ownerId]
    ).catch(() => {});
    await c.query(
      `UPDATE public.ai_owner_batch_push_dispatches
       SET status = 'cancelled', claim_token = NULL, error_code = 'all_devices_revoked', last_error = 'all_devices_revoked', updated_at = clock_timestamp()
       WHERE owner_id = $1 AND status IN ('pending', 'failed', 'claimed')`,
      [ownerId]
    ).catch(() => {});
    await c.query(
      `UPDATE public.ai_owner_batch_push_reminders
       SET status = 'cancelled', claim_token = NULL, error_code = 'all_devices_revoked', error_message = 'all_devices_revoked', updated_at = clock_timestamp()
       WHERE owner_id = $1 AND status IN ('queued', 'sending', 'failed')`,
      [ownerId]
    ).catch(() => {});
    await c.query(
      `INSERT INTO public.ai_owner_security_events(owner_id, event_kind, business_description)
       VALUES($1, 'approval_devices_revoked_all', $2)`,
      [ownerId, `Owner revoked all (${r.rowCount || 0}) approval push devices`]
    );
    return { revokedCount: r.rowCount || 0 };
  });
}

async function queueApprovalNotifications(client, { ownerId, agentId = null, operationId, ttlMinutes = 10 }, env = process.env) {
  if (!isEnabled(env)) return { queued: 0, disabled: true };
  if (!UUID.test(ownerId || '') || !UUID.test(operationId || '')) return { queued: 0 };

  const pol = await client.query('SELECT locked FROM public.ai_owner_security_policy WHERE singleton = TRUE');
  if (pol.rows[0]?.locked !== false) return { queued: 0, locked: true };

  const ownerRate = await client.query(
    "SELECT COUNT(*)::int AS cnt FROM public.ai_owner_push_dispatches WHERE owner_id = $1 AND created_at > clock_timestamp() - interval '1 hour'",
    [ownerId]
  );
  if ((ownerRate.rows[0]?.cnt || 0) >= MAX_OWNER_DISPATCHES_PER_HOUR) {
    return { queued: 0, rateLimited: 'owner' };
  }
  if (agentId && UUID.test(agentId)) {
    const agentRate = await client.query(
      "SELECT COUNT(*)::int AS cnt FROM public.ai_owner_push_dispatches WHERE agent_id = $1 AND created_at > clock_timestamp() - interval '1 hour'",
      [agentId]
    );
    if ((agentRate.rows[0]?.cnt || 0) >= MAX_AGENT_DISPATCHES_PER_HOUR) {
      return { queued: 0, rateLimited: 'agent' };
    }
  }

  const clampedTtl = Math.max(1, Math.min(30, Number(ttlMinutes) || 10));
  const res = await client.query(
    `INSERT INTO public.ai_owner_push_dispatches(operation_id, owner_id, agent_id, device_id, status, expires_at, next_attempt_at)
     SELECT $2, $1, $4, d.id, 'pending', clock_timestamp() + make_interval(mins => $3), clock_timestamp()
     FROM public.ai_owner_approval_devices d
     WHERE d.owner_id = $1
       AND d.revoked_at IS NULL
       AND d.registration_verified = TRUE
       AND d.verification_method = 'passkey'
     ON CONFLICT (operation_id, device_id) DO NOTHING
     RETURNING id`,
    [ownerId, operationId, clampedTtl, agentId && UUID.test(agentId) ? agentId : null]
  );
  return { queued: res.rowCount || 0 };
}

function buildGenericApprovalPayload(operationId) {
  if (!UUID.test(operationId || '')) throw new Error('Invalid operationId for push payload');
  return {
    title: 'CWP — Owner approval required',
    body: 'A business action is awaiting your review.',
    icon: NOTIFICATION_ICON_URL,
    badge: NOTIFICATION_BADGE_URL,
    tag: `cwp-owner-approval-${operationId}`,
    urgent: true,
    requireInteraction: true,
    actions: [{ action: 'review', title: 'Review Request' }],
    timestamp: new Date().toISOString(),
    url: `/admin/approve/${operationId}`,
    tab: 'approvals',
    recordId: operationId,
    eventType: 'OWNER_APPROVAL_REQUIRED',
  };
}

function buildReminderNotificationPayload(operationId, reminderNumber = 1) {
  if (!UUID.test(operationId || '')) throw new Error('Invalid operationId for reminder payload');
  return {
    title: 'CWP — Owner approval reminder',
    body: 'A business action is still awaiting your review.',
    icon: NOTIFICATION_ICON_URL,
    badge: NOTIFICATION_BADGE_URL,
    tag: `cwp-owner-approval-${operationId}`,
    urgent: true,
    requireInteraction: true,
    isReminder: true,
    reminderNumber: Number(reminderNumber) || 1,
    actions: [{ action: 'review', title: 'Review Request' }],
    timestamp: new Date().toISOString(),
    url: `/admin/approve/${operationId}`,
    tab: 'approvals',
    recordId: operationId,
    eventType: 'OWNER_APPROVAL_REQUIRED',
  };
}

function buildBatchApprovalPayload(batchId, itemCount = null) {
  if (!UUID.test(batchId || '')) throw new Error('Invalid batchId for push payload');
  const count = Number.isInteger(Number(itemCount)) && Number(itemCount) >= 1 ? Number(itemCount) : null;
  return {
    title: 'CWP Approval Required',
    body: count
      ? `Review ${count} requested business update${count === 1 ? '' : 's'}.`
      : 'A batch of business actions is awaiting your review.',
    icon: NOTIFICATION_ICON_URL,
    badge: NOTIFICATION_BADGE_URL,
    tag: `cwp-owner-batch-${batchId}`,
    urgent: true,
    requireInteraction: true,
    actions: [{ action: 'review', title: 'Review Batch' }],
    timestamp: new Date().toISOString(),
    url: `/admin/approve-batch/${batchId}`,
    tab: 'approvals',
    recordId: batchId,
    eventType: 'OWNER_BATCH_APPROVAL_REQUIRED',
  };
}

function buildBatchReminderPayload(batchId, itemCount = null, reminderNumber = 1) {
  if (!UUID.test(batchId || '')) throw new Error('Invalid batchId for reminder payload');
  const count = Number.isInteger(Number(itemCount)) && Number(itemCount) >= 1 ? Number(itemCount) : null;
  return {
    title: 'CWP Approval Reminder',
    body: count
      ? `${count} requested business update${count === 1 ? '' : 's'} still awaiting your review.`
      : 'A batch of business actions is still awaiting your review.',
    icon: NOTIFICATION_ICON_URL,
    badge: NOTIFICATION_BADGE_URL,
    tag: `cwp-owner-batch-${batchId}`,
    urgent: true,
    requireInteraction: true,
    isReminder: true,
    reminderNumber: Number(reminderNumber) || 1,
    actions: [{ action: 'review', title: 'Review Batch' }],
    timestamp: new Date().toISOString(),
    url: `/admin/approve-batch/${batchId}`,
    tab: 'approvals',
    recordId: batchId,
    eventType: 'OWNER_BATCH_APPROVAL_REQUIRED',
  };
}

function buildTestNotificationPayload({ testId, deviceId }) {
  if (!UUID.test(testId || '') || !UUID.test(deviceId || '')) throw new Error('Invalid testId or deviceId');
  return {
    title: 'CWP — Security Notification Test',
    body: 'Your owner approval device is receiving notifications.',
    icon: NOTIFICATION_ICON_URL,
    badge: NOTIFICATION_BADGE_URL,
    tag: `cwp-owner-test-${testId}`,
    urgent: true,
    requireInteraction: true,
    actions: [{ action: 'review', title: 'Open Verification' }],
    timestamp: new Date().toISOString(),
    url: `/admin/ai-intelligence?tab=security&pushTestId=${encodeURIComponent(testId)}`,
    tab: 'security',
    recordId: testId,
    testId,
    deviceId,
    eventType: 'OWNER_APPROVAL_TEST',
  };
}

async function queueTestNotification(db, ownerId, deviceId, env = process.env) {
  if (!UUID.test(ownerId || '') || !UUID.test(deviceId || '')) fail('Invalid owner or device ID', 'INVALID_ID', 400);
  if (env.AI_CONNECTION_OWNER_ID && ownerId !== env.AI_CONNECTION_OWNER_ID) {
    fail('Only the authorized business owner may send test notifications', 'OWNER_MISMATCH', 403);
  }

  return db.withTransaction(async (c) => {
    const pol = await c.query('SELECT locked FROM public.ai_owner_security_policy WHERE singleton = TRUE FOR UPDATE');
    if (pol.rows[0]?.locked !== false) {
      fail('Emergency lockdown is active; cannot send test notification', 'AI_GATEWAY_LOCKED', 403);
    }
    const ownerRes = await c.query("SELECT id FROM public.admin_users WHERE id = $1 AND is_active = TRUE AND role = 'superadmin'", [ownerId]);
    if (ownerRes.rows.length !== 1) fail('Active superadmin owner required', 'OWNER_UNAVAILABLE', 403);

    const devRes = await c.query(
      `SELECT id, device_label, owner_id, revoked_at, registration_verified, verification_method
       FROM public.ai_owner_approval_devices
       WHERE id = $1 FOR UPDATE`,
      [deviceId]
    );
    const dev = devRes.rows[0];
    if (!dev || String(dev.owner_id) !== String(ownerId)) {
      fail('Approval device not found for this owner', 'DEVICE_NOT_FOUND', 404);
    }
    if (dev.revoked_at) {
      fail('This device is revoked or expired. Repair it before sending a test notification.', 'DEVICE_REVOKED', 409);
    }
    if (!dev.registration_verified || dev.verification_method !== 'passkey') {
      fail('Owner passkey verification is required before testing this device.', 'DEVICE_UNVERIFIED', 403);
    }

    const rateRes = await c.query(
      "SELECT COUNT(*)::int AS cnt FROM public.ai_owner_push_tests WHERE owner_id = $1 AND created_at > clock_timestamp() - interval '1 hour'",
      [ownerId]
    );
    if ((rateRes.rows[0]?.cnt || 0) >= MAX_OWNER_TESTS_PER_HOUR) {
      fail('Test notification rate limit reached (max 10 per hour). Please wait before retrying.', 'TEST_RATE_LIMITED', 429);
    }

    const ins = await c.query(
      `INSERT INTO public.ai_owner_push_tests(owner_id, device_id, status, expires_at, next_attempt_at)
       VALUES($1, $2, 'queued', clock_timestamp() + interval '10 minutes', clock_timestamp())
       RETURNING id, device_id, status, created_at, expires_at`,
      [ownerId, deviceId]
    );
    const testRow = ins.rows[0];

    await c.query(
      `UPDATE public.ai_owner_approval_devices
       SET last_test_id = $2, last_test_at = clock_timestamp(), last_test_status = 'queued'
       WHERE id = $1`,
      [deviceId, testRow.id]
    );
    await c.query(
      `INSERT INTO public.ai_owner_security_events(owner_id, event_kind, business_description)
       VALUES($1, 'approval_test_queued', $2)`,
      [ownerId, `Owner queued security notification test for device: ${dev.device_label}`]
    );
    return { test: testRow };
  });
}

async function getTestStatus(db, ownerId, testId) {
  if (!UUID.test(ownerId || '') || !UUID.test(testId || '')) fail('Invalid owner or test ID', 'INVALID_ID', 400);
  const res = await db.query(
    `SELECT t.id, t.device_id, d.device_label, t.status, t.attempt_count, t.http_status,
            t.error_code, t.error_message, t.provider_accepted_at, t.acknowledged_at,
            t.acknowledgment_method, t.created_at, t.expires_at, t.updated_at
     FROM public.ai_owner_push_tests t
     JOIN public.ai_owner_approval_devices d ON d.id = t.device_id
     WHERE t.id = $1 AND t.owner_id = $2`,
    [testId, ownerId]
  );
  if (res.rows.length !== 1) fail('Notification test not found', 'TEST_NOT_FOUND', 404);
  return { test: res.rows[0] };
}

async function acknowledgeTestNotification(db, ownerId, testId, method = 'owner_confirmed') {
  if (!UUID.test(ownerId || '') || !UUID.test(testId || '')) fail('Invalid owner or test ID', 'INVALID_ID', 400);
  const safeMethod = method === 'notification_open' ? 'notification_open' : 'owner_confirmed';

  return db.withTransaction(async (c) => {
    const res = await c.query(
      `SELECT t.id, t.device_id, t.status, d.device_label
       FROM public.ai_owner_push_tests t
       JOIN public.ai_owner_approval_devices d ON d.id = t.device_id
       WHERE t.id = $1 AND t.owner_id = $2
       FOR UPDATE OF t`,
      [testId, ownerId]
    );
    if (res.rows.length !== 1) fail('Notification test not found', 'TEST_NOT_FOUND', 404);
    const row = res.rows[0];
    if (['cancelled', 'expired', 'failed'].includes(row.status)) {
      fail('This notification test is no longer active and cannot be acknowledged.', 'TEST_NOT_ACKNOWLEDGEABLE', 409);
    }

    if (row.status === 'acknowledged') {
      return { acknowledged: true, alreadyAcknowledged: true, testId, deviceId: row.device_id };
    }

    const updated = await c.query(
      `UPDATE public.ai_owner_push_tests
       SET status = 'acknowledged',
           acknowledged_at = clock_timestamp(),
           acknowledgment_method = $2,
           updated_at = clock_timestamp()
       WHERE id = $1
       RETURNING id, device_id, status, provider_accepted_at, acknowledged_at, acknowledgment_method`,
      [testId, safeMethod]
    );
    await c.query(
      `UPDATE public.ai_owner_approval_devices
       SET last_test_status = 'acknowledged',
           last_acknowledged_at = clock_timestamp(),
           last_success_at = clock_timestamp(),
           last_error = NULL,
           last_error_code = NULL
       WHERE id = $1 AND owner_id = $2`,
      [row.device_id, ownerId]
    );
    await c.query(
      `INSERT INTO public.ai_owner_security_events(owner_id, event_kind, business_description)
       VALUES($1, 'approval_test_acknowledged', $2)`,
      [ownerId, `Owner confirmed security notification test delivery (${safeMethod}) for device: ${row.device_label}`]
    );
    return { acknowledged: true, test: updated.rows[0] };
  });
}

async function dispatchPending(db, { operationId = null, maxAttempts = 3, workerId = null, batchLimit = 20 } = {}, env = process.env, deps = {}) {
  if (!isEnabled(env)) return { sent: 0, failed: 0, claimed: 0, disabled: true };

  const wId = String(workerId || `push-worker-${process.pid}`).slice(0, 120);
  const sendFn = deps.sendNotification || (async (sub, payload, opts) => {
    const adminPush = require('./adminPushService');
    await adminPush.init();
    return webpush.sendNotification(sub, payload, { ...opts, timeout: 10000 });
  });
  const dnsLookupFn = deps.dnsLookup || dns.lookup;

  // 1. Check global emergency lockdown before claiming any notifications
  const policyRes = await db.query('SELECT locked FROM public.ai_owner_security_policy WHERE singleton = TRUE');
  if (policyRes.rows[0]?.locked !== false) {
    await db.query(
      `UPDATE public.ai_owner_push_dispatches
       SET status = 'cancelled', claim_token = NULL, last_error = 'emergency_lockdown', updated_at = clock_timestamp()
       WHERE status IN ('pending', 'failed', 'claimed')`
    );
    return { sent: 0, failed: 0, claimed: 0, locked: true };
  }

  // 2. Recover expired dispatches, stale abandoned claims, and non-pending operations
  await db.query(
    `UPDATE public.ai_owner_push_dispatches
     SET status = 'expired', claim_token = NULL, updated_at = clock_timestamp()
     WHERE status IN ('pending', 'failed', 'claimed') AND expires_at <= clock_timestamp()`
  );
  await db.query(
    `UPDATE public.ai_owner_push_dispatches
     SET status = 'failed', claim_token = NULL, last_error = 'claim_lease_expired', next_attempt_at = clock_timestamp(), updated_at = clock_timestamp()
     WHERE status = 'claimed' AND claimed_at <= clock_timestamp() - make_interval(secs => $1)`,
    [CLAIM_LEASE_SECONDS]
  );
  await db.query(
    `UPDATE public.ai_owner_push_dispatches pd
     SET status = 'cancelled', claim_token = NULL, last_error = 'operation_no_longer_pending', updated_at = clock_timestamp()
     FROM public.ai_operation_requests o
     WHERE pd.operation_id = o.id
       AND pd.status IN ('pending', 'failed')
       AND o.status <> 'pending_approval'`
  );
  await db.query(
    `UPDATE public.ai_owner_push_dispatches pd
     SET status = 'cancelled', claim_token = NULL, last_error = 'device_revoked', updated_at = clock_timestamp()
     FROM public.ai_owner_approval_devices d
     WHERE pd.device_id = d.id
       AND pd.status IN ('pending', 'failed')
       AND d.revoked_at IS NOT NULL`
  );

  // 3. Concurrency-safe batch claim with FOR UPDATE SKIP LOCKED
  const claimToken = randomUUID();
  const claimed = await db.withTransaction(async (c) => {
    const params = [maxAttempts, Math.min(50, Math.max(1, batchLimit)), claimToken, wId];
    let opFilter = '';
    if (operationId && UUID.test(operationId)) {
      params.push(operationId);
      opFilter = 'AND pd.operation_id = $5';
    }
    const r = await c.query(
      `WITH candidate AS (
         SELECT pd.id
         FROM public.ai_owner_push_dispatches pd
         JOIN public.ai_owner_approval_devices d ON d.id = pd.device_id
         JOIN public.ai_operation_requests o ON o.id = pd.operation_id
         WHERE pd.status IN ('pending', 'failed')
           AND pd.attempt_count < $1
           AND pd.next_attempt_at <= clock_timestamp()
           AND pd.expires_at > clock_timestamp()
           AND d.revoked_at IS NULL
           AND d.registration_verified = TRUE
           AND o.status = 'pending_approval'
           ${opFilter}
         ORDER BY pd.next_attempt_at ASC, pd.created_at ASC
         LIMIT $2
         FOR UPDATE OF pd SKIP LOCKED
       )
       UPDATE public.ai_owner_push_dispatches pd
       SET status = 'claimed', claim_token = $3, claimed_at = clock_timestamp(), claimed_by = $4, updated_at = clock_timestamp()
       FROM candidate
       WHERE pd.id = candidate.id
       RETURNING pd.id, pd.operation_id, pd.owner_id, pd.device_id, pd.attempt_count`,
      params
    );
    if (r.rows.length === 0) return [];
    const devRes = await c.query(
      'SELECT id, endpoint, p256dh, auth_secret, device_label, revoked_at FROM public.ai_owner_approval_devices WHERE id = ANY($1::uuid[])',
      [[...new Set(r.rows.map((x) => x.device_id))]]
    );
    const devMap = new Map(devRes.rows.map((d) => [d.id, d]));
    return r.rows.map((x) => ({ ...x, device: devMap.get(x.device_id) }));
  });

  let sent = 0;
  let failed = 0;
  for (const row of claimed) {
    const attemptNo = Number(row.attempt_count) + 1;
    const precheck = await db.query(
      `SELECT p.locked, o.status AS op_status, d.revoked_at AS dev_revoked
       FROM public.ai_owner_security_policy p
       JOIN public.ai_operation_requests o ON o.id = $1
       JOIN public.ai_owner_approval_devices d ON d.id = $2
       WHERE p.singleton = TRUE`,
      [row.operation_id, row.device_id]
    );
    const pc = precheck.rows[0];
    if (!pc || pc.locked !== false || pc.op_status !== 'pending_approval' || pc.dev_revoked !== null) {
      const reason = !pc || pc.locked !== false ? 'emergency_lockdown' : pc.dev_revoked !== null ? 'device_revoked' : 'operation_no_longer_pending';
      await db.query(
        `UPDATE public.ai_owner_push_dispatches SET status = 'cancelled', claim_token = NULL, last_error = $2, updated_at = clock_timestamp() WHERE id = $1 AND claim_token = $3`,
        [row.id, reason, claimToken]
      );
      await db.query(
        `INSERT INTO public.ai_owner_push_attempts(dispatch_id, attempt_number, worker_id, outcome, error_message) VALUES($1,$2,$3,'cancelled',$4)`,
        [row.id, attemptNo, wId, reason]
      ).catch(() => {});
      continue;
    }

    try {
      const { endpoint, host } = validatePushEndpoint(row.device?.endpoint, env);
      if (deps.skipDnsCheck !== true) {
        await assertSafeDnsResolution(host, dnsLookupFn);
      }
      const payload = JSON.stringify(buildGenericApprovalPayload(row.operation_id));
      const pushResult = await sendFn(
        { endpoint, keys: { p256dh: row.device.p256dh, auth: row.device.auth_secret } },
        payload,
        { TTL: 300, urgency: 'high' }
      );
      const httpStatus = Number.isInteger(pushResult?.statusCode) ? pushResult.statusCode : 201;

      await db.query(
        `UPDATE public.ai_owner_push_dispatches
         SET status = 'sent', claim_token = NULL, attempt_count = $2, sent_at = clock_timestamp(),
             last_error = NULL, error_code = NULL, last_http_status = $4, updated_at = clock_timestamp()
         WHERE id = $1 AND claim_token = $3`,
        [row.id, attemptNo, claimToken, httpStatus]
      ).catch(async (err) => {
        if (err?.code === '42703') {
          await db.query(
            `UPDATE public.ai_owner_push_dispatches
             SET status = 'sent', claim_token = NULL, attempt_count = $2, sent_at = clock_timestamp(),
                 last_error = NULL, last_http_status = $4, updated_at = clock_timestamp()
             WHERE id = $1 AND claim_token = $3`,
            [row.id, attemptNo, claimToken, httpStatus]
          );
        } else {
          throw err;
        }
      });
      await db.query(
        `INSERT INTO public.ai_owner_push_attempts(dispatch_id, attempt_number, worker_id, outcome, http_status) VALUES($1,$2,$3,'sent',$4)`,
        [row.id, attemptNo, wId, httpStatus]
      ).catch(() => {});
      await db.query(
        `UPDATE public.ai_owner_approval_devices
         SET last_used_at = clock_timestamp(), last_success_at = clock_timestamp(),
             last_error = NULL, last_error_code = NULL, last_http_status = $2
         WHERE id = $1`,
        [row.device_id, httpStatus]
      ).catch(async (err) => {
        if (err?.code === '42703') {
          await db.query(
            `UPDATE public.ai_owner_approval_devices SET last_used_at = clock_timestamp(), last_success_at = clock_timestamp(), last_error = NULL WHERE id = $1`,
            [row.device_id]
          );
        }
      });
      sent += 1;
    } catch (err) {
      failed += 1;
      const cls = classifyPushError(err, attemptNo);

      if (cls.revokeDevice) {
        await db.query(
          `UPDATE public.ai_owner_approval_devices
           SET revoked_at = clock_timestamp(), revoked_reason = $2, last_error = $3,
               last_error_code = $4, last_http_status = $5
           WHERE id = $1`,
          [row.device_id, cls.revokeReason, cls.message, cls.category, cls.httpStatus]
        ).catch(async (e) => {
          if (e?.code === '42703') {
            await db.query(
              `UPDATE public.ai_owner_approval_devices SET revoked_at = clock_timestamp(), revoked_reason = $2, last_error = $3 WHERE id = $1`,
              [row.device_id, cls.revokeReason, cls.message]
            );
          }
        });
        await db.query(
          `UPDATE public.ai_owner_push_dispatches
           SET status = 'cancelled', claim_token = NULL, attempt_count = $2,
               last_error = $3, error_code = $4, last_http_status = $5, updated_at = clock_timestamp()
           WHERE id = $1 AND claim_token = $6`,
          [row.id, attemptNo, cls.message, cls.category, cls.httpStatus, claimToken]
        ).catch(async (e) => {
          if (e?.code === '42703') {
            await db.query(
              `UPDATE public.ai_owner_push_dispatches SET status = 'cancelled', claim_token = NULL, attempt_count = $2, last_error = $3, last_http_status = $4, updated_at = clock_timestamp() WHERE id = $1 AND claim_token = $5`,
              [row.id, attemptNo, cls.message, cls.httpStatus, claimToken]
            );
          }
        });
        await db.query(
          `INSERT INTO public.ai_owner_push_attempts(dispatch_id, attempt_number, worker_id, outcome, http_status, error_message) VALUES($1,$2,$3,'cancelled',$4,$5)`,
          [row.id, attemptNo, wId, cls.httpStatus, cls.message]
        ).catch(() => {});
      } else if (!cls.retryable) {
        // Terminal config/auth rejection (e.g. 401/403 VAPID error): do NOT retry endlessly or revoke user device!
        await db.query(
          `UPDATE public.ai_owner_push_dispatches
           SET status = 'cancelled', claim_token = NULL, attempt_count = $2,
               last_error = $3, error_code = $4, last_http_status = $5, updated_at = clock_timestamp()
           WHERE id = $1 AND claim_token = $6`,
          [row.id, attemptNo, cls.message, cls.category, cls.httpStatus, claimToken]
        ).catch(async (e) => {
          if (e?.code === '42703') {
            await db.query(
              `UPDATE public.ai_owner_push_dispatches SET status = 'cancelled', claim_token = NULL, attempt_count = $2, last_error = $3, last_http_status = $4, updated_at = clock_timestamp() WHERE id = $1 AND claim_token = $5`,
              [row.id, attemptNo, cls.message, cls.httpStatus, claimToken]
            );
          }
        });
        await db.query(
          `INSERT INTO public.ai_owner_push_attempts(dispatch_id, attempt_number, worker_id, outcome, http_status, error_message) VALUES($1,$2,$3,'cancelled',$4,$5)`,
          [row.id, attemptNo, wId, cls.httpStatus, cls.message]
        ).catch(() => {});
        await db.query(
          `UPDATE public.ai_owner_approval_devices
           SET last_error = $2, last_error_code = $3, last_http_status = $4
           WHERE id = $1`,
          [row.device_id, cls.message, cls.category, cls.httpStatus]
        ).catch(() => {});
      } else {
        // Retryable (429 with Retry-After, 5xx, network error)
        await db.query(
          `UPDATE public.ai_owner_push_dispatches
           SET status = 'failed', claim_token = NULL, attempt_count = $2,
               next_attempt_at = clock_timestamp() + make_interval(secs => $3),
               last_error = $4, error_code = $5, last_http_status = $6, updated_at = clock_timestamp()
           WHERE id = $1 AND claim_token = $7`,
          [row.id, attemptNo, cls.backoffSeconds, cls.message, cls.category, cls.httpStatus, claimToken]
        ).catch(async (e) => {
          if (e?.code === '42703') {
            await db.query(
              `UPDATE public.ai_owner_push_dispatches
               SET status = 'failed', claim_token = NULL, attempt_count = $2,
                   next_attempt_at = clock_timestamp() + make_interval(secs => $3),
                   last_error = $4, last_http_status = $5, updated_at = clock_timestamp()
               WHERE id = $1 AND claim_token = $6`,
              [row.id, attemptNo, cls.backoffSeconds, cls.message, cls.httpStatus, claimToken]
            );
          }
        });
        await db.query(
          `INSERT INTO public.ai_owner_push_attempts(dispatch_id, attempt_number, worker_id, outcome, http_status, error_message) VALUES($1,$2,$3,'failed',$4,$5)`,
          [row.id, attemptNo, wId, cls.httpStatus, cls.message]
        ).catch(() => {});
        await db.query(
          `UPDATE public.ai_owner_approval_devices
           SET last_error = $2, last_error_code = $3, last_http_status = $4
           WHERE id = $1`,
          [row.device_id, cls.message, cls.category, cls.httpStatus]
        ).catch(async (e) => {
          if (e?.code === '42703') {
            await db.query(`UPDATE public.ai_owner_approval_devices SET last_error = $2 WHERE id = $1`, [row.device_id, cls.message]);
          }
        });
      }

      await db.query(
        `INSERT INTO public.ai_owner_security_events(owner_id, event_kind, business_description)
         VALUES($1, $2, $3)`,
        [row.owner_id, cls.eventKind, `Approval push failed (${cls.category}) for ${row.device?.device_label || 'device'}: ${cls.message}`.slice(0, 500)]
      ).catch(() => {});
    }
  }
  return { sent, failed, claimed: claimed.length };
}

/**
 * Durable dispatch cycle for owner-only test notifications.
 * Zero business mutation; separates provider HTTP 2xx acceptance from device acknowledgment.
 */
async function dispatchPendingTests(db, { testId = null, maxAttempts = 3, workerId = null, batchLimit = 10 } = {}, env = process.env, deps = {}) {
  const wId = String(workerId || `push-test-worker-${process.pid}`).slice(0, 120);
  const sendFn = deps.sendNotification || (async (sub, payload, opts) => {
    const adminPush = require('./adminPushService');
    await adminPush.init();
    return webpush.sendNotification(sub, payload, { ...opts, timeout: 10000 });
  });
  const dnsLookupFn = deps.dnsLookup || dns.lookup;

  const policyRes = await db.query('SELECT locked FROM public.ai_owner_security_policy WHERE singleton = TRUE');
  if (policyRes.rows[0]?.locked !== false) {
    await db.query(
      `UPDATE public.ai_owner_push_tests
       SET status = 'cancelled', claim_token = NULL, error_code = 'emergency_lockdown', error_message = 'emergency_lockdown', updated_at = clock_timestamp()
       WHERE status IN ('queued', 'sending', 'failed')`
    ).catch(() => {});
    return { accepted: 0, failed: 0, claimed: 0, locked: true };
  }

  await db.query(
    `UPDATE public.ai_owner_push_tests
     SET status = 'expired', claim_token = NULL, updated_at = clock_timestamp()
     WHERE status IN ('queued', 'sending', 'failed') AND expires_at <= clock_timestamp()`
  );
  await db.query(
    `UPDATE public.ai_owner_push_tests
     SET status = 'failed', claim_token = NULL, error_code = 'claim_lease_expired', error_message = 'claim_lease_expired',
         next_attempt_at = clock_timestamp(), updated_at = clock_timestamp()
     WHERE status = 'sending' AND claimed_at <= clock_timestamp() - make_interval(secs => $1)`,
    [CLAIM_LEASE_SECONDS]
  );

  const claimToken = randomUUID();
  const claimed = await db.withTransaction(async (c) => {
    const params = [maxAttempts, Math.min(20, Math.max(1, batchLimit)), claimToken, wId];
    let testFilter = '';
    if (testId && UUID.test(testId)) {
      params.push(testId);
      testFilter = 'AND t.id = $5';
    }
    const r = await c.query(
      `WITH candidate AS (
         SELECT t.id
         FROM public.ai_owner_push_tests t
         JOIN public.ai_owner_approval_devices d ON d.id = t.device_id
         WHERE t.status IN ('queued', 'failed')
           AND t.attempt_count < $1
           AND t.next_attempt_at <= clock_timestamp()
           AND t.expires_at > clock_timestamp()
           AND d.revoked_at IS NULL
           AND d.registration_verified = TRUE
           ${testFilter}
         ORDER BY t.next_attempt_at ASC, t.created_at ASC
         LIMIT $2
         FOR UPDATE OF t SKIP LOCKED
       )
       UPDATE public.ai_owner_push_tests t
       SET status = 'sending', claim_token = $3, claimed_at = clock_timestamp(), claimed_by = $4, updated_at = clock_timestamp()
       FROM candidate
       WHERE t.id = candidate.id
       RETURNING t.id, t.owner_id, t.device_id, t.attempt_count`,
      params
    );
    if (r.rows.length === 0) return [];
    const devRes = await c.query(
      'SELECT id, endpoint, p256dh, auth_secret, device_label, revoked_at FROM public.ai_owner_approval_devices WHERE id = ANY($1::uuid[])',
      [[...new Set(r.rows.map((x) => x.device_id))]]
    );
    const devMap = new Map(devRes.rows.map((d) => [d.id, d]));
    return r.rows.map((x) => ({ ...x, device: devMap.get(x.device_id) }));
  });

  let accepted = 0;
  let failed = 0;
  for (const row of claimed) {
    const attemptNo = Number(row.attempt_count) + 1;
    try {
      const { endpoint, host } = validatePushEndpoint(row.device?.endpoint, env);
      if (deps.skipDnsCheck !== true) {
        await assertSafeDnsResolution(host, dnsLookupFn);
      }
      const payload = JSON.stringify(buildTestNotificationPayload({ testId: row.id, deviceId: row.device_id }));
      const pushResult = await sendFn(
        { endpoint, keys: { p256dh: row.device.p256dh, auth: row.device.auth_secret } },
        payload,
        { TTL: 300, urgency: 'high' }
      );
      const httpStatus = Number.isInteger(pushResult?.statusCode) ? pushResult.statusCode : 201;

      await db.query(
        `UPDATE public.ai_owner_push_tests
         SET status = 'provider_accepted', claim_token = NULL, attempt_count = $2,
             http_status = $4, error_code = NULL, error_message = NULL,
             provider_accepted_at = clock_timestamp(), updated_at = clock_timestamp()
         WHERE id = $1 AND claim_token = $3`,
        [row.id, attemptNo, claimToken, httpStatus]
      );
      await db.query(
        `UPDATE public.ai_owner_approval_devices
         SET last_used_at = clock_timestamp(), last_test_status = 'provider_accepted',
             last_http_status = $2, last_error = NULL, last_error_code = NULL
         WHERE id = $1 AND last_test_id = $3`,
        [row.device_id, httpStatus, row.id]
      );
      accepted += 1;
    } catch (err) {
      failed += 1;
      const cls = classifyPushError(err, attemptNo);
      const nextStatus = cls.revokeDevice ? 'expired' : 'failed';

      await db.query(
        `UPDATE public.ai_owner_push_tests
         SET status = $2, claim_token = NULL, attempt_count = $3,
             http_status = $4, error_code = $5, error_message = $6,
             next_attempt_at = clock_timestamp() + make_interval(secs => $7),
             updated_at = clock_timestamp()
         WHERE id = $1 AND claim_token = $8`,
        [row.id, nextStatus, attemptNo, cls.httpStatus, cls.category, cls.message, cls.retryable ? cls.backoffSeconds : 0, claimToken]
      );
      if (cls.revokeDevice) {
        await db.query(
          `UPDATE public.ai_owner_approval_devices
           SET revoked_at = clock_timestamp(), revoked_reason = $2,
               last_error = $3, last_error_code = $4, last_http_status = $5,
               last_test_status = 'expired'
           WHERE id = $1`,
          [row.device_id, cls.revokeReason, cls.message, cls.category, cls.httpStatus]
        );
      } else {
        await db.query(
          `UPDATE public.ai_owner_approval_devices
           SET last_error = $2, last_error_code = $3, last_http_status = $4,
               last_test_status = 'failed'
           WHERE id = $1`,
          [row.device_id, cls.message, cls.category, cls.httpStatus]
        );
      }
      await db.query(
        `INSERT INTO public.ai_owner_security_events(owner_id, event_kind, business_description)
         VALUES($1, $2, $3)`,
        [row.owner_id, cls.eventKind, `Test push failed (${cls.category}) for ${row.device?.device_label || 'device'}: ${cls.message}`.slice(0, 500)]
      ).catch(() => {});
    }
  }
  return { accepted, failed, claimed: claimed.length };
}

/**
 * Queues a bounded, cooldown-gated, idempotent owner-requested reminder notification
 * for an existing valid pending_approval operation.
 *
 * Security invariants:
 * - Never creates a new business proposal or mutates operation status.
 * - Never extends proposal validity or approval expiry.
 * - Never approves or executes any business operation.
 * - Never bypasses emergency lockdown, device eligibility, or cooldown/rate limits.
 * - Preserves UNIQUE(operation_id, device_id) on ai_owner_push_dispatches untouched.
 */
async function queueReminderNotification(db, ownerId, operationId, { idempotencyKey = null } = {}, env = process.env) {
  if (!UUID.test(ownerId || '') || !UUID.test(operationId || '')) {
    fail('Invalid owner or operation ID', 'INVALID_ID', 400);
  }
  if (env.AI_CONNECTION_OWNER_ID && ownerId !== env.AI_CONNECTION_OWNER_ID) {
    fail('Only the authorized business owner may request approval reminders', 'OWNER_MISMATCH', 403);
  }

  const safeIdemKey = idempotencyKey && typeof idempotencyKey === 'string' && /^[A-Za-z0-9._:-]{1,120}$/.test(idempotencyKey.trim())
    ? idempotencyKey.trim()
    : null;

  return db.withTransaction(async (c) => {
    const pol = await c.query('SELECT locked FROM public.ai_owner_security_policy WHERE singleton = TRUE FOR UPDATE');
    if (pol.rows[0]?.locked !== false) {
      fail('AI execution and reminders are disabled by Emergency Lockdown.', 'AI_GATEWAY_LOCKED', 403);
    }

    const ownerRes = await c.query("SELECT id FROM public.admin_users WHERE id = $1 AND is_active = TRUE AND role = 'superadmin'", [ownerId]);
    if (ownerRes.rows.length !== 1) fail('Active superadmin owner required', 'OWNER_UNAVAILABLE', 403);

    const opRes = await c.query(
      `SELECT o.id, o.status, o.occurred_at,
              (o.occurred_at + make_interval(mins => $3)) AS proposal_expires_at,
              (o.occurred_at + make_interval(mins => $3) <= clock_timestamp()) AS proposal_expired
       FROM public.ai_operation_requests o
       JOIN public.ai_action_proposals p ON p.operation_id = o.id
       WHERE o.id = $1 AND p.owner_id = $2
       FOR UPDATE OF o`,
      [operationId, ownerId, PROPOSAL_MAX_AGE_MINUTES]
    );
    const op = opRes.rows[0];
    if (!op) {
      fail('Approval request not found for this owner.', 'APPROVAL_NOT_FOUND', 404);
    }
    if (op.status !== 'pending_approval') {
      const msg = op.status === 'completed'
        ? 'This request is already completed. Reminders are only available for pending approvals.'
        : op.status === 'blocked'
          ? 'This request is closed or rejected. Reminders cannot be sent.'
          : op.status === 'approved'
            ? 'This request is already approved and awaiting execution.'
            : 'Reminders are only available for pending approval requests.';
      fail(msg, 'REQUEST_NOT_PENDING', 409);
    }
    if (op.proposal_expired) {
      fail('This approval request has expired. A fresh request is required.', 'APPROVAL_EXPIRED', 409);
    }

    // Check idempotency replay before cooldown/count checks
    if (safeIdemKey) {
      const replay = await c.query(
        `SELECT id, device_id, reminder_number, status, created_at, expires_at
         FROM public.ai_owner_push_reminders
         WHERE owner_id = $1 AND operation_id = $2 AND idempotency_key = $3
         ORDER BY created_at DESC`,
        [ownerId, operationId, safeIdemKey]
      );
      if (replay.rows.length > 0) {
        return {
          status: 'idempotent_replay',
          message: 'This reminder request was already processed.',
          reminderNumber: replay.rows[0].reminder_number,
          queued: replay.rows.length,
          reminders: replay.rows,
        };
      }
    }

    // Verify eligible active verified owner devices
    const devRes = await c.query(
      `SELECT id, device_label
       FROM public.ai_owner_approval_devices
       WHERE owner_id = $1
         AND revoked_at IS NULL
         AND registration_verified = TRUE
         AND verification_method = 'passkey'`,
      [ownerId]
    );
    if (devRes.rows.length === 0) {
      return {
        status: 'device_registration_required',
        message: 'No verified owner approval device is registered. Open Owner Security to register your phone.',
        queued: 0,
        reminders: [],
      };
    }

    // Check per-operation max rounds & cooldown
    const seqRes = await c.query(
      `SELECT COALESCE(MAX(reminder_number), 0)::int AS max_seq,
              MAX(created_at) AS last_created_at
       FROM public.ai_owner_push_reminders
       WHERE operation_id = $1 AND owner_id = $2`,
      [operationId, ownerId]
    );
    const maxSeq = Number(seqRes.rows[0]?.max_seq || 0);
    const lastCreatedAt = seqRes.rows[0]?.last_created_at ? new Date(seqRes.rows[0].last_created_at) : null;

    if (maxSeq >= MAX_REMINDERS_PER_OPERATION) {
      fail(`Reminder limit reached (${MAX_REMINDERS_PER_OPERATION} reminders per request). Use Open Review directly.`, 'REMINDER_LIMIT_REACHED', 429);
    }

    if (lastCreatedAt) {
      const elapsedSec = Math.floor((Date.now() - lastCreatedAt.getTime()) / 1000);
      if (elapsedSec < REMINDER_COOLDOWN_SECONDS) {
        const waitSec = REMINDER_COOLDOWN_SECONDS - elapsedSec;
        const err = new Error(`Reminder cooldown active. You can request another notification in ${waitSec}s.`);
        err.code = 'REMINDER_COOLDOWN_ACTIVE';
        err.statusCode = 429;
        err.retryAfterSeconds = waitSec;
        throw err;
      }
    }

    // Check per-owner hourly limit (counts reminder rounds by distinct operation_id+reminder_number)
    const rateRes = await c.query(
      `SELECT COUNT(DISTINCT (operation_id, reminder_number))::int AS cnt
       FROM public.ai_owner_push_reminders
       WHERE owner_id = $1 AND created_at > clock_timestamp() - interval '1 hour'`,
      [ownerId]
    );
    if ((rateRes.rows[0]?.cnt || 0) >= MAX_OWNER_REMINDERS_PER_HOUR) {
      fail(`Hourly reminder limit reached (max ${MAX_OWNER_REMINDERS_PER_HOUR} reminders per hour).`, 'REMINDER_RATE_LIMITED', 429);
    }

    const nextNumber = maxSeq + 1;
    // CRITICAL: expires_at NEVER exceeds original proposal validity!
    const ins = await c.query(
      `INSERT INTO public.ai_owner_push_reminders(
         operation_id, owner_id, device_id, reminder_number, idempotency_key, status, expires_at, next_attempt_at
       )
       SELECT $1, $2, d.id, $3, $4, 'queued',
              LEAST(clock_timestamp() + interval '10 minutes', $5::timestamptz),
              clock_timestamp()
       FROM public.ai_owner_approval_devices d
       WHERE d.owner_id = $2
         AND d.revoked_at IS NULL
         AND d.registration_verified = TRUE
         AND d.verification_method = 'passkey'
       ON CONFLICT (operation_id, device_id, reminder_number) DO NOTHING
       RETURNING id, device_id, reminder_number, status, created_at, expires_at`,
      [operationId, ownerId, nextNumber, safeIdemKey, op.proposal_expires_at]
    );

    if (ins.rows.length > 0) {
      await c.query(
        `INSERT INTO public.ai_owner_security_events(owner_id, event_kind, business_description)
         VALUES($1, 'approval_reminder_queued', $2)`,
        [ownerId, `Owner requested notification reminder #${nextNumber} for a pending approval (${ins.rows.length} device(s)).`]
      ).catch(() => {});
    }

    return {
      status: ins.rows.length > 0 ? 'queued' : 'device_registration_required',
      message: ins.rows.length > 0
        ? `Reminder #${nextNumber} queued for ${ins.rows.length} verified device(s).`
        : 'No verified owner devices were eligible for this reminder.',
      reminderNumber: nextNumber,
      queued: ins.rows.length,
      cooldownSeconds: REMINDER_COOLDOWN_SECONDS,
      remindersRemaining: Math.max(0, MAX_REMINDERS_PER_OPERATION - nextNumber),
      reminders: ins.rows,
    };
  });
}

/**
 * Durable dispatch worker for owner-requested reminder notifications.
 * Enforces SSRF, DNS check, lockdown, expiry, operation pending status, and device revocation.
 */
async function dispatchPendingReminders(db, { operationId = null, reminderNumber = null, maxAttempts = 2, workerId = null, batchLimit = 20 } = {}, env = process.env, deps = {}) {
  const wId = String(workerId || `push-reminder-worker-${process.pid}`).slice(0, 120);
  const sendFn = deps.sendNotification || (async (sub, payload, opts) => {
    const adminPush = require('./adminPushService');
    await adminPush.init();
    return webpush.sendNotification(sub, payload, { ...opts, timeout: 10000 });
  });
  const dnsLookupFn = deps.dnsLookup || dns.lookup;

  const policyRes = await db.query('SELECT locked FROM public.ai_owner_security_policy WHERE singleton = TRUE');
  if (policyRes.rows[0]?.locked !== false) {
    await db.query(
      `UPDATE public.ai_owner_push_reminders
       SET status = 'cancelled', claim_token = NULL, error_code = 'emergency_lockdown', error_message = 'emergency_lockdown', updated_at = clock_timestamp()
       WHERE status IN ('queued', 'sending', 'failed')`
    ).catch(() => {});
    return { accepted: 0, failed: 0, expired: 0, claimed: 0, locked: true };
  }

  await db.query(
    `UPDATE public.ai_owner_push_reminders
     SET status = 'expired', claim_token = NULL, updated_at = clock_timestamp()
     WHERE status IN ('queued', 'sending', 'failed') AND expires_at <= clock_timestamp()`
  );
  await db.query(
    `UPDATE public.ai_owner_push_reminders
     SET status = 'failed', claim_token = NULL, error_code = 'claim_lease_expired', error_message = 'claim_lease_expired',
         next_attempt_at = clock_timestamp(), updated_at = clock_timestamp()
     WHERE status = 'sending' AND claimed_at <= clock_timestamp() - make_interval(secs => $1)`,
    [CLAIM_LEASE_SECONDS]
  );
  await db.query(
    `UPDATE public.ai_owner_push_reminders r
     SET status = 'cancelled', claim_token = NULL, error_code = 'operation_no_longer_pending', error_message = 'operation_no_longer_pending', updated_at = clock_timestamp()
     FROM public.ai_operation_requests o
     WHERE r.operation_id = o.id
       AND r.status IN ('queued', 'failed')
       AND o.status <> 'pending_approval'`
  );
  await db.query(
    `UPDATE public.ai_owner_push_reminders r
     SET status = 'cancelled', claim_token = NULL, error_code = 'device_revoked', error_message = 'device_revoked', updated_at = clock_timestamp()
     FROM public.ai_owner_approval_devices d
     WHERE r.device_id = d.id
       AND r.status IN ('queued', 'failed')
       AND d.revoked_at IS NOT NULL`
  );

  const claimToken = randomUUID();
  const claimed = await db.withTransaction(async (c) => {
    const params = [maxAttempts, Math.min(50, Math.max(1, batchLimit)), claimToken, wId];
    const filters = [];
    if (operationId && UUID.test(operationId)) {
      params.push(operationId);
      filters.push(`AND r.operation_id = $${params.length}`);
    }
    if (Number.isInteger(reminderNumber) && reminderNumber >= 1) {
      params.push(reminderNumber);
      filters.push(`AND r.reminder_number = $${params.length}`);
    }
    const r = await c.query(
      `WITH candidate AS (
         SELECT r.id
         FROM public.ai_owner_push_reminders r
         JOIN public.ai_owner_approval_devices d ON d.id = r.device_id
         JOIN public.ai_operation_requests o ON o.id = r.operation_id
         WHERE r.status IN ('queued', 'failed')
           AND r.attempt_count < $1
           AND r.next_attempt_at <= clock_timestamp()
           AND r.expires_at > clock_timestamp()
           AND d.revoked_at IS NULL
           AND d.registration_verified = TRUE
           AND o.status = 'pending_approval'
           ${filters.join(' ')}
         ORDER BY r.next_attempt_at ASC, r.created_at ASC
         LIMIT $2
         FOR UPDATE OF r SKIP LOCKED
       )
       UPDATE public.ai_owner_push_reminders r
       SET status = 'sending', claim_token = $3, claimed_at = clock_timestamp(), claimed_by = $4, updated_at = clock_timestamp()
       FROM candidate
       WHERE r.id = candidate.id
       RETURNING r.id, r.operation_id, r.owner_id, r.device_id, r.reminder_number, r.attempt_count`,
      params
    );
    if (r.rows.length === 0) return [];
    const devRes = await c.query(
      'SELECT id, endpoint, p256dh, auth_secret, device_label, revoked_at FROM public.ai_owner_approval_devices WHERE id = ANY($1::uuid[])',
      [[...new Set(r.rows.map((x) => x.device_id))]]
    );
    const devMap = new Map(devRes.rows.map((d) => [d.id, d]));
    return r.rows.map((x) => ({ ...x, device: devMap.get(x.device_id) }));
  });

  let accepted = 0;
  let failed = 0;
  let expired = 0;
  for (const row of claimed) {
    const attemptNo = Number(row.attempt_count) + 1;
    try {
      const { endpoint, host } = validatePushEndpoint(row.device?.endpoint, env);
      if (deps.skipDnsCheck !== true) {
        await assertSafeDnsResolution(host, dnsLookupFn);
      }
      const payload = JSON.stringify(buildReminderNotificationPayload(row.operation_id, row.reminder_number));
      const pushResult = await sendFn(
        { endpoint, keys: { p256dh: row.device.p256dh, auth: row.device.auth_secret } },
        payload,
        { TTL: 300, urgency: 'high' }
      );
      const httpStatus = Number.isInteger(pushResult?.statusCode) ? pushResult.statusCode : 201;
      await db.query(
        `UPDATE public.ai_owner_push_reminders
         SET status = 'provider_accepted', claim_token = NULL, attempt_count = $2,
             http_status = $4, error_code = NULL, error_message = NULL,
             provider_accepted_at = clock_timestamp(), updated_at = clock_timestamp()
         WHERE id = $1 AND claim_token = $3`,
        [row.id, attemptNo, claimToken, httpStatus]
      );
      await db.query(
        `UPDATE public.ai_owner_approval_devices
         SET last_used_at = clock_timestamp(), last_success_at = clock_timestamp(),
             last_error = NULL, last_error_code = NULL, last_http_status = $2
         WHERE id = $1`,
        [row.device_id, httpStatus]
      ).catch(() => {});
      accepted += 1;
    } catch (err) {
      const cls = classifyPushError(err, attemptNo);
      const nextStatus = cls.revokeDevice ? 'expired' : 'failed';
      if (cls.revokeDevice) expired += 1;
      else failed += 1;

      await db.query(
        `UPDATE public.ai_owner_push_reminders
         SET status = $2, claim_token = NULL, attempt_count = $3,
             http_status = $4, error_code = $5, error_message = $6,
             next_attempt_at = clock_timestamp() + make_interval(secs => $7),
             updated_at = clock_timestamp()
         WHERE id = $1 AND claim_token = $8`,
        [row.id, nextStatus, attemptNo, cls.httpStatus, cls.category, cls.message, cls.retryable ? cls.backoffSeconds : 0, claimToken]
      );
      if (cls.revokeDevice) {
        await db.query(
          `UPDATE public.ai_owner_approval_devices
           SET revoked_at = clock_timestamp(), revoked_reason = $2,
               last_error = $3, last_error_code = $4, last_http_status = $5
           WHERE id = $1`,
          [row.device_id, cls.revokeReason, cls.message, cls.category, cls.httpStatus]
        ).catch(() => {});
      } else {
        await db.query(
          `UPDATE public.ai_owner_approval_devices
           SET last_error = $2, last_error_code = $3, last_http_status = $4
           WHERE id = $1`,
          [row.device_id, cls.message, cls.category, cls.httpStatus]
        ).catch(() => {});
      }
      await db.query(
        `INSERT INTO public.ai_owner_security_events(owner_id, event_kind, business_description)
         VALUES($1, $2, $3)`,
        [row.owner_id, cls.eventKind, `Approval reminder push failed (${cls.category}) for ${row.device?.device_label || 'device'}: ${cls.message}`.slice(0, 500)]
      ).catch(() => {});
    }
  }
  return { accepted, failed, expired, claimed: claimed.length };
}

/**
 * Queues ONE consolidated generic push notification per verified owner device for a pending batch.
 * Never includes customer names, phones, emails, amounts, or tokens.
 */
async function queueBatchApprovalNotifications(client, { ownerId, agentId = null, batchId, ttlMinutes = 10 }, env = process.env) {
  if (!isEnabled(env)) return { queued: 0, disabled: true };
  if (!UUID.test(ownerId || '') || !UUID.test(batchId || '')) return { queued: 0 };

  const pol = await client.query('SELECT locked FROM public.ai_owner_security_policy WHERE singleton = TRUE');
  if (pol.rows[0]?.locked !== false) return { queued: 0, locked: true };

  const ownerRate = await client.query(
    `SELECT (
       (SELECT COUNT(*)::int FROM public.ai_owner_push_dispatches WHERE owner_id = $1 AND created_at > clock_timestamp() - interval '1 hour') +
       (SELECT COUNT(*)::int FROM public.ai_owner_batch_push_dispatches WHERE owner_id = $1 AND created_at > clock_timestamp() - interval '1 hour')
     ) AS cnt`,
    [ownerId]
  ).catch(() => ({ rows: [{ cnt: 0 }] }));
  if ((ownerRate.rows[0]?.cnt || 0) >= MAX_OWNER_DISPATCHES_PER_HOUR) {
    return { queued: 0, rateLimited: 'owner' };
  }

  const clampedTtl = Math.max(1, Math.min(30, Number(ttlMinutes) || 10));
  const res = await client.query(
    `INSERT INTO public.ai_owner_batch_push_dispatches(batch_id, owner_id, agent_id, device_id, status, expires_at, next_attempt_at)
     SELECT $2, $1, $4, d.id, 'pending', clock_timestamp() + make_interval(mins => $3), clock_timestamp()
     FROM public.ai_owner_approval_devices d
     WHERE d.owner_id = $1
       AND d.revoked_at IS NULL
       AND d.registration_verified = TRUE
       AND d.verification_method = 'passkey'
     ON CONFLICT (batch_id, device_id) DO NOTHING
     RETURNING id`,
    [ownerId, batchId, clampedTtl, agentId && UUID.test(agentId) ? agentId : null]
  );
  return { queued: res.rowCount || 0 };
}

/**
 * Durable dispatch cycle for consolidated batch approval push notifications.
 */
async function dispatchPendingBatches(db, { batchId = null, maxAttempts = 3, workerId = null, batchLimit = 20 } = {}, env = process.env, deps = {}) {
  if (!isEnabled(env)) return { sent: 0, failed: 0, claimed: 0, disabled: true };

  const wId = String(workerId || `batch-push-worker-${process.pid}`).slice(0, 120);
  const sendFn = deps.sendNotification || (async (sub, payload, opts) => {
    const adminPush = require('./adminPushService');
    await adminPush.init();
    return webpush.sendNotification(sub, payload, { ...opts, timeout: 10000 });
  });
  const dnsLookupFn = deps.dnsLookup || dns.lookup;

  const policyRes = await db.query('SELECT locked FROM public.ai_owner_security_policy WHERE singleton = TRUE');
  if (policyRes.rows[0]?.locked !== false) {
    await db.query(
      `UPDATE public.ai_owner_batch_push_dispatches
       SET status = 'cancelled', claim_token = NULL, error_code = 'emergency_lockdown', last_error = 'emergency_lockdown', updated_at = clock_timestamp()
       WHERE status IN ('pending', 'failed', 'claimed')`
    ).catch(() => {});
    return { sent: 0, failed: 0, claimed: 0, locked: true };
  }

  await db.query(
    `UPDATE public.ai_owner_batch_push_dispatches
     SET status = 'expired', claim_token = NULL, updated_at = clock_timestamp()
     WHERE status IN ('pending', 'failed', 'claimed') AND expires_at <= clock_timestamp()`
  );
  await db.query(
    `UPDATE public.ai_owner_batch_push_dispatches
     SET status = 'failed', claim_token = NULL, last_error = 'claim_lease_expired', next_attempt_at = clock_timestamp(), updated_at = clock_timestamp()
     WHERE status = 'claimed' AND claimed_at <= clock_timestamp() - make_interval(secs => $1)`,
    [CLAIM_LEASE_SECONDS]
  );
  await db.query(
    `UPDATE public.ai_owner_batch_push_dispatches bd
     SET status = 'cancelled', claim_token = NULL, error_code = 'batch_no_longer_pending', last_error = 'batch_no_longer_pending', updated_at = clock_timestamp()
     FROM public.ai_action_batches b
     WHERE bd.batch_id = b.id
       AND bd.status IN ('pending', 'failed')
       AND (b.status <> 'pending_approval' OR b.expires_at <= clock_timestamp())`
  );
  await db.query(
    `UPDATE public.ai_owner_batch_push_dispatches bd
     SET status = 'cancelled', claim_token = NULL, error_code = 'device_revoked', last_error = 'device_revoked', updated_at = clock_timestamp()
     FROM public.ai_owner_approval_devices d
     WHERE bd.device_id = d.id
       AND bd.status IN ('pending', 'failed')
       AND d.revoked_at IS NOT NULL`
  );

  const claimToken = randomUUID();
  const claimed = await db.withTransaction(async (c) => {
    const params = [maxAttempts, Math.min(50, Math.max(1, batchLimit)), claimToken, wId];
    let batchFilter = '';
    if (batchId && UUID.test(batchId)) {
      params.push(batchId);
      batchFilter = 'AND bd.batch_id = $5';
    }
    const r = await c.query(
      `WITH candidate AS (
         SELECT bd.id
         FROM public.ai_owner_batch_push_dispatches bd
         JOIN public.ai_owner_approval_devices d ON d.id = bd.device_id
         JOIN public.ai_action_batches b ON b.id = bd.batch_id
         WHERE bd.status IN ('pending', 'failed')
           AND bd.attempt_count < $1
           AND bd.next_attempt_at <= clock_timestamp()
           AND bd.expires_at > clock_timestamp()
           AND d.revoked_at IS NULL
           AND d.registration_verified = TRUE
           AND b.status = 'pending_approval'
           AND b.expires_at > clock_timestamp()
           ${batchFilter}
         ORDER BY bd.next_attempt_at ASC, bd.created_at ASC
         LIMIT $2
         FOR UPDATE OF bd SKIP LOCKED
       )
       UPDATE public.ai_owner_batch_push_dispatches bd
       SET status = 'claimed', claim_token = $3, claimed_at = clock_timestamp(), claimed_by = $4, updated_at = clock_timestamp()
       FROM candidate
       WHERE bd.id = candidate.id
       RETURNING bd.id, bd.batch_id, bd.owner_id, bd.device_id, bd.attempt_count`,
      params
    );
    if (r.rows.length === 0) return [];
    const devRes = await c.query(
      'SELECT id, endpoint, p256dh, auth_secret, device_label, revoked_at FROM public.ai_owner_approval_devices WHERE id = ANY($1::uuid[])',
      [[...new Set(r.rows.map((x) => x.device_id))]]
    );
    const batchRes = await c.query(
      'SELECT id, item_count FROM public.ai_action_batches WHERE id = ANY($1::uuid[])',
      [[...new Set(r.rows.map((x) => x.batch_id))]]
    );
    const devMap = new Map(devRes.rows.map((d) => [d.id, d]));
    const countMap = new Map(batchRes.rows.map((b) => [b.id, b.item_count]));
    return r.rows.map((x) => ({ ...x, device: devMap.get(x.device_id), itemCount: countMap.get(x.batch_id) || null }));
  });

  let sent = 0;
  let failed = 0;
  for (const row of claimed) {
    const attemptNo = Number(row.attempt_count) + 1;
    try {
      const { endpoint, host } = validatePushEndpoint(row.device?.endpoint, env);
      if (deps.skipDnsCheck !== true) {
        await assertSafeDnsResolution(host, dnsLookupFn);
      }
      const payload = JSON.stringify(buildBatchApprovalPayload(row.batch_id, row.itemCount));
      const pushResult = await sendFn(
        { endpoint, keys: { p256dh: row.device.p256dh, auth: row.device.auth_secret } },
        payload,
        { TTL: 300, urgency: 'high' }
      );
      const httpStatus = Number.isInteger(pushResult?.statusCode) ? pushResult.statusCode : 201;
      await db.query(
        `UPDATE public.ai_owner_batch_push_dispatches
         SET status = 'sent', claim_token = NULL, attempt_count = $2, sent_at = clock_timestamp(),
             error_code = NULL, last_error = NULL, last_http_status = $4, updated_at = clock_timestamp()
         WHERE id = $1 AND claim_token = $3`,
        [row.id, attemptNo, claimToken, httpStatus]
      );
      await db.query(
        `UPDATE public.ai_owner_approval_devices
         SET last_used_at = clock_timestamp(), last_success_at = clock_timestamp(),
             last_error = NULL, last_error_code = NULL, last_http_status = $2
         WHERE id = $1`,
        [row.device_id, httpStatus]
      ).catch(() => {});
      sent += 1;
    } catch (err) {
      failed += 1;
      const cls = classifyPushError(err, attemptNo);
      const nextStatus = cls.revokeDevice || !cls.retryable ? 'cancelled' : 'failed';
      await db.query(
        `UPDATE public.ai_owner_batch_push_dispatches
         SET status = $2, claim_token = NULL, attempt_count = $3,
             error_code = $4, last_error = $5, last_http_status = $6,
             next_attempt_at = clock_timestamp() + make_interval(secs => $7),
             updated_at = clock_timestamp()
         WHERE id = $1 AND claim_token = $8`,
        [row.id, nextStatus, attemptNo, cls.category, cls.message, cls.httpStatus, cls.retryable ? cls.backoffSeconds : 0, claimToken]
      );
      if (cls.revokeDevice) {
        await db.query(
          `UPDATE public.ai_owner_approval_devices
           SET revoked_at = clock_timestamp(), revoked_reason = $2, last_error = $3, last_error_code = $4, last_http_status = $5
           WHERE id = $1`,
          [row.device_id, cls.revokeReason, cls.message, cls.category, cls.httpStatus]
        ).catch(() => {});
      }
      await db.query(
        `INSERT INTO public.ai_owner_security_events(owner_id, event_kind, business_description)
         VALUES($1, $2, $3)`,
        [row.owner_id, cls.eventKind, `Batch approval push failed (${cls.category}) for ${row.device?.device_label || 'device'}: ${cls.message}`.slice(0, 500)]
      ).catch(() => {});
    }
  }
  return { sent, failed, claimed: claimed.length };
}

/**
 * Queues a bounded, cooldown-gated, idempotent owner-requested reminder for a pending batch.
 * Never extends batch expiry or authorizes/executes any action.
 */
async function queueBatchReminderNotification(db, ownerId, batchId, { idempotencyKey = null } = {}, env = process.env) {
  if (!UUID.test(ownerId || '') || !UUID.test(batchId || '')) {
    fail('Invalid owner or batch ID', 'INVALID_ID', 400);
  }
  if (env.AI_CONNECTION_OWNER_ID && ownerId !== env.AI_CONNECTION_OWNER_ID) {
    fail('Only the authorized business owner may request approval reminders', 'OWNER_MISMATCH', 403);
  }
  const safeIdemKey = idempotencyKey && typeof idempotencyKey === 'string' && /^[A-Za-z0-9._:-]{1,120}$/.test(idempotencyKey.trim())
    ? idempotencyKey.trim()
    : null;

  return db.withTransaction(async (c) => {
    const pol = await c.query('SELECT locked FROM public.ai_owner_security_policy WHERE singleton = TRUE FOR UPDATE');
    if (pol.rows[0]?.locked !== false) {
      fail('AI execution and reminders are disabled by Emergency Lockdown.', 'AI_GATEWAY_LOCKED', 403);
    }
    const ownerRes = await c.query("SELECT id FROM public.admin_users WHERE id = $1 AND is_active = TRUE AND role = 'superadmin'", [ownerId]);
    if (ownerRes.rows.length !== 1) fail('Active superadmin owner required', 'OWNER_UNAVAILABLE', 403);

    const bRes = await c.query(
      `SELECT id, status, item_count, expires_at, (expires_at <= clock_timestamp()) AS batch_expired
       FROM public.ai_action_batches
       WHERE id = $1 AND owner_id = $2
       FOR UPDATE`,
      [batchId, ownerId]
    );
    const batch = bRes.rows[0];
    if (!batch) fail('Batch approval request not found for this owner.', 'BATCH_NOT_FOUND', 404);
    if (batch.status !== 'pending_approval') {
      fail('Reminders are only available for pending batch approvals.', 'REQUEST_NOT_PENDING', 409);
    }
    if (batch.batch_expired) {
      fail('This batch approval request has expired. Prepare a fresh batch.', 'BATCH_EXPIRED', 409);
    }

    if (safeIdemKey) {
      const replay = await c.query(
        `SELECT id, device_id, reminder_number, status, created_at, expires_at
         FROM public.ai_owner_batch_push_reminders
         WHERE owner_id = $1 AND batch_id = $2 AND idempotency_key = $3
         ORDER BY created_at DESC`,
        [ownerId, batchId, safeIdemKey]
      );
      if (replay.rows.length > 0) {
        return {
          status: 'idempotent_replay',
          message: 'This reminder request was already processed.',
          reminderNumber: replay.rows[0].reminder_number,
          queued: replay.rows.length,
          reminders: replay.rows,
        };
      }
    }

    const devRes = await c.query(
      `SELECT id FROM public.ai_owner_approval_devices
       WHERE owner_id = $1 AND revoked_at IS NULL AND registration_verified = TRUE AND verification_method = 'passkey'`,
      [ownerId]
    );
    if (devRes.rows.length === 0) {
      return {
        status: 'device_registration_required',
        message: 'No verified owner approval device is registered. Open Owner Security to register your phone.',
        queued: 0,
        reminders: [],
      };
    }

    const seqRes = await c.query(
      `SELECT COALESCE(MAX(reminder_number), 0)::int AS max_seq, MAX(created_at) AS last_created_at
       FROM public.ai_owner_batch_push_reminders
       WHERE batch_id = $1 AND owner_id = $2`,
      [batchId, ownerId]
    );
    const maxSeq = Number(seqRes.rows[0]?.max_seq || 0);
    const lastCreatedAt = seqRes.rows[0]?.last_created_at ? new Date(seqRes.rows[0].last_created_at) : null;

    if (maxSeq >= MAX_REMINDERS_PER_OPERATION) {
      fail(`Reminder limit reached (${MAX_REMINDERS_PER_OPERATION} reminders per batch). Review it directly from the Approval Inbox.`, 'REMINDER_LIMIT_REACHED', 429);
    }
    if (lastCreatedAt) {
      const elapsedSec = Math.floor((Date.now() - lastCreatedAt.getTime()) / 1000);
      if (elapsedSec < REMINDER_COOLDOWN_SECONDS) {
        const waitSec = REMINDER_COOLDOWN_SECONDS - elapsedSec;
        const err = new Error(`Reminder cooldown active. You can request another notification in ${waitSec}s.`);
        err.code = 'REMINDER_COOLDOWN_ACTIVE';
        err.statusCode = 429;
        err.retryAfterSeconds = waitSec;
        throw err;
      }
    }

    const rateRes = await c.query(
      `SELECT (
         (SELECT COUNT(DISTINCT (operation_id, reminder_number))::int FROM public.ai_owner_push_reminders WHERE owner_id = $1 AND created_at > clock_timestamp() - interval '1 hour') +
         (SELECT COUNT(DISTINCT (batch_id, reminder_number))::int FROM public.ai_owner_batch_push_reminders WHERE owner_id = $1 AND created_at > clock_timestamp() - interval '1 hour')
       ) AS cnt`,
      [ownerId]
    ).catch(() => ({ rows: [{ cnt: 0 }] }));
    if ((rateRes.rows[0]?.cnt || 0) >= MAX_OWNER_REMINDERS_PER_HOUR) {
      fail(`Hourly reminder limit reached (max ${MAX_OWNER_REMINDERS_PER_HOUR} reminders per hour).`, 'REMINDER_RATE_LIMITED', 429);
    }

    const nextNumber = maxSeq + 1;
    const ins = await c.query(
      `INSERT INTO public.ai_owner_batch_push_reminders(
         batch_id, owner_id, device_id, reminder_number, idempotency_key, status, expires_at, next_attempt_at
       )
       SELECT $1, $2, d.id, $3, $4, 'queued',
              LEAST(clock_timestamp() + interval '10 minutes', $5::timestamptz),
              clock_timestamp()
       FROM public.ai_owner_approval_devices d
       WHERE d.owner_id = $2 AND d.revoked_at IS NULL AND d.registration_verified = TRUE AND d.verification_method = 'passkey'
       ON CONFLICT (batch_id, device_id, reminder_number) DO NOTHING
       RETURNING id, device_id, reminder_number, status, created_at, expires_at`,
      [batchId, ownerId, nextNumber, safeIdemKey, batch.expires_at]
    );
    if (ins.rows.length > 0) {
      await c.query(
        `INSERT INTO public.ai_owner_security_events(owner_id, event_kind, business_description)
         VALUES($1, 'batch_reminder_queued', $2)`,
        [ownerId, `Owner requested batch notification reminder #${nextNumber} (${ins.rows.length} device(s)).`]
      ).catch(() => {});
    }
    return {
      status: ins.rows.length > 0 ? 'queued' : 'device_registration_required',
      message: ins.rows.length > 0
        ? `Reminder #${nextNumber} queued for ${ins.rows.length} verified device(s).`
        : 'No verified owner devices were eligible for this reminder.',
      reminderNumber: nextNumber,
      queued: ins.rows.length,
      cooldownSeconds: REMINDER_COOLDOWN_SECONDS,
      remindersRemaining: Math.max(0, MAX_REMINDERS_PER_OPERATION - nextNumber),
      reminders: ins.rows,
    };
  });
}

async function dispatchPendingBatchReminders(db, { batchId = null, reminderNumber = null, maxAttempts = 2, workerId = null, batchLimit = 20 } = {}, env = process.env, deps = {}) {
  const wId = String(workerId || `batch-reminder-worker-${process.pid}`).slice(0, 120);
  const sendFn = deps.sendNotification || (async (sub, payload, opts) => {
    const adminPush = require('./adminPushService');
    await adminPush.init();
    return webpush.sendNotification(sub, payload, { ...opts, timeout: 10000 });
  });
  const dnsLookupFn = deps.dnsLookup || dns.lookup;

  const policyRes = await db.query('SELECT locked FROM public.ai_owner_security_policy WHERE singleton = TRUE');
  if (policyRes.rows[0]?.locked !== false) {
    await db.query(
      `UPDATE public.ai_owner_batch_push_reminders
       SET status = 'cancelled', claim_token = NULL, error_code = 'emergency_lockdown', error_message = 'emergency_lockdown', updated_at = clock_timestamp()
       WHERE status IN ('queued', 'sending', 'failed')`
    ).catch(() => {});
    return { accepted: 0, failed: 0, expired: 0, claimed: 0, locked: true };
  }

  await db.query(
    `UPDATE public.ai_owner_batch_push_reminders
     SET status = 'expired', claim_token = NULL, updated_at = clock_timestamp()
     WHERE status IN ('queued', 'sending', 'failed') AND expires_at <= clock_timestamp()`
  );
  await db.query(
    `UPDATE public.ai_owner_batch_push_reminders r
     SET status = 'cancelled', claim_token = NULL, error_code = 'batch_no_longer_pending', error_message = 'batch_no_longer_pending', updated_at = clock_timestamp()
     FROM public.ai_action_batches b
     WHERE r.batch_id = b.id AND r.status IN ('queued', 'failed') AND (b.status <> 'pending_approval' OR b.expires_at <= clock_timestamp())`
  );
  await db.query(
    `UPDATE public.ai_owner_batch_push_reminders r
     SET status = 'cancelled', claim_token = NULL, error_code = 'device_revoked', error_message = 'device_revoked', updated_at = clock_timestamp()
     FROM public.ai_owner_approval_devices d
     WHERE r.device_id = d.id AND r.status IN ('queued', 'failed') AND d.revoked_at IS NOT NULL`
  );

  const claimToken = randomUUID();
  const claimed = await db.withTransaction(async (c) => {
    const params = [maxAttempts, Math.min(50, Math.max(1, batchLimit)), claimToken, wId];
    const filters = [];
    if (batchId && UUID.test(batchId)) {
      params.push(batchId);
      filters.push(`AND r.batch_id = $${params.length}`);
    }
    if (Number.isInteger(reminderNumber) && reminderNumber >= 1) {
      params.push(reminderNumber);
      filters.push(`AND r.reminder_number = $${params.length}`);
    }
    const r = await c.query(
      `WITH candidate AS (
         SELECT r.id
         FROM public.ai_owner_batch_push_reminders r
         JOIN public.ai_owner_approval_devices d ON d.id = r.device_id
         JOIN public.ai_action_batches b ON b.id = r.batch_id
         WHERE r.status IN ('queued', 'failed')
           AND r.attempt_count < $1
           AND r.next_attempt_at <= clock_timestamp()
           AND r.expires_at > clock_timestamp()
           AND d.revoked_at IS NULL
           AND d.registration_verified = TRUE
           AND b.status = 'pending_approval'
           AND b.expires_at > clock_timestamp()
           ${filters.join(' ')}
         ORDER BY r.next_attempt_at ASC, r.created_at ASC
         LIMIT $2
         FOR UPDATE OF r SKIP LOCKED
       )
       UPDATE public.ai_owner_batch_push_reminders r
       SET status = 'sending', claim_token = $3, claimed_at = clock_timestamp(), claimed_by = $4, updated_at = clock_timestamp()
       FROM candidate
       WHERE r.id = candidate.id
       RETURNING r.id, r.batch_id, r.owner_id, r.device_id, r.reminder_number, r.attempt_count`,
      params
    );
    if (r.rows.length === 0) return [];
    const devRes = await c.query(
      'SELECT id, endpoint, p256dh, auth_secret, device_label, revoked_at FROM public.ai_owner_approval_devices WHERE id = ANY($1::uuid[])',
      [[...new Set(r.rows.map((x) => x.device_id))]]
    );
    const batchRes = await c.query(
      'SELECT id, item_count FROM public.ai_action_batches WHERE id = ANY($1::uuid[])',
      [[...new Set(r.rows.map((x) => x.batch_id))]]
    );
    const devMap = new Map(devRes.rows.map((d) => [d.id, d]));
    const countMap = new Map(batchRes.rows.map((b) => [b.id, b.item_count]));
    return r.rows.map((x) => ({ ...x, device: devMap.get(x.device_id), itemCount: countMap.get(x.batch_id) || null }));
  });

  let accepted = 0;
  let failed = 0;
  let expired = 0;
  for (const row of claimed) {
    const attemptNo = Number(row.attempt_count) + 1;
    try {
      const { endpoint, host } = validatePushEndpoint(row.device?.endpoint, env);
      if (deps.skipDnsCheck !== true) {
        await assertSafeDnsResolution(host, dnsLookupFn);
      }
      const payload = JSON.stringify(buildBatchReminderPayload(row.batch_id, row.itemCount, row.reminder_number));
      const pushResult = await sendFn(
        { endpoint, keys: { p256dh: row.device.p256dh, auth: row.device.auth_secret } },
        payload,
        { TTL: 300, urgency: 'high' }
      );
      const httpStatus = Number.isInteger(pushResult?.statusCode) ? pushResult.statusCode : 201;
      await db.query(
        `UPDATE public.ai_owner_batch_push_reminders
         SET status = 'provider_accepted', claim_token = NULL, attempt_count = $2,
             http_status = $4, error_code = NULL, error_message = NULL,
             provider_accepted_at = clock_timestamp(), updated_at = clock_timestamp()
         WHERE id = $1 AND claim_token = $3`,
        [row.id, attemptNo, claimToken, httpStatus]
      );
      accepted += 1;
    } catch (err) {
      const cls = classifyPushError(err, attemptNo);
      const nextStatus = cls.revokeDevice ? 'expired' : 'failed';
      if (cls.revokeDevice) expired += 1;
      else failed += 1;
      await db.query(
        `UPDATE public.ai_owner_batch_push_reminders
         SET status = $2, claim_token = NULL, attempt_count = $3,
             http_status = $4, error_code = $5, error_message = $6,
             next_attempt_at = clock_timestamp() + make_interval(secs => $7),
             updated_at = clock_timestamp()
         WHERE id = $1 AND claim_token = $8`,
        [row.id, nextStatus, attemptNo, cls.httpStatus, cls.category, cls.message, cls.retryable ? cls.backoffSeconds : 0, claimToken]
      );
      if (cls.revokeDevice) {
        await db.query(
          `UPDATE public.ai_owner_approval_devices
           SET revoked_at = clock_timestamp(), revoked_reason = $2, last_error = $3, last_error_code = $4, last_http_status = $5
           WHERE id = $1`,
          [row.device_id, cls.revokeReason, cls.message, cls.category, cls.httpStatus]
        ).catch(() => {});
      }
    }
  }
  return { accepted, failed, expired, claimed: claimed.length };
}

function startPushWorker(db, { pollIntervalMs = 5000, env = process.env, logger = console } = {}) {
  if (!isEnabled(env)) return { started: false, timer: null };
  let running = false;
  const tick = async () => {
    if (running || !isEnabled(env)) return;
    running = true;
    try {
      await dispatchPending(db, {}, env);
      await dispatchPendingBatches(db, {}, env).catch((err) => {
        if (err?.code !== '42P01') logger.warn?.('[aiOwnerPushWorker] batch dispatch error:', err?.message || 'unknown');
      });
      await dispatchPendingTests(db, {}, env).catch((err) => {
        if (err?.code !== '42P01') logger.warn?.('[aiOwnerPushWorker] test dispatch error:', err?.message || 'unknown');
      });
      await dispatchPendingReminders(db, {}, env).catch((err) => {
        if (err?.code !== '42P01') logger.warn?.('[aiOwnerPushWorker] reminder dispatch error:', err?.message || 'unknown');
      });
      await dispatchPendingBatchReminders(db, {}, env).catch((err) => {
        if (err?.code !== '42P01') logger.warn?.('[aiOwnerPushWorker] batch reminder dispatch error:', err?.message || 'unknown');
      });
    } catch (err) {
      logger.warn?.('[aiOwnerPushWorker] cycle error:', err?.message || 'unknown');
    } finally {
      running = false;
    }
  };
  const timer = setInterval(tick, pollIntervalMs);
  if (typeof timer.unref === 'function') timer.unref();
  setImmediate(tick);
  return { started: true, timer };
}

module.exports = {
  isEnabled,
  isPrivateOrReservedIp,
  validatePushEndpoint,
  assertSafeDnsResolution,
  validateSubscriptionKeys,
  fingerprintVapidKey,
  parseBrowserPlatform,
  parseRetryAfterSeconds,
  classifyPushError,
  computeDeviceStatus,
  beginDeviceEnrollment,
  finishDeviceEnrollment,
  listDevices,
  revokeDevice,
  revokeAllDevices,
  queueApprovalNotifications,
  queueBatchApprovalNotifications,
  queueTestNotification,
  getTestStatus,
  acknowledgeTestNotification,
  queueReminderNotification,
  queueBatchReminderNotification,
  buildGenericApprovalPayload,
  buildReminderNotificationPayload,
  buildBatchApprovalPayload,
  buildBatchReminderPayload,
  buildTestNotificationPayload,
  dispatchPending,
  dispatchPendingBatches,
  dispatchPendingTests,
  dispatchPendingReminders,
  dispatchPendingBatchReminders,
  startPushWorker,
  NOTIFICATION_ICON_URL,
  NOTIFICATION_BADGE_URL,
  MAX_OWNER_DISPATCHES_PER_HOUR,
  MAX_AGENT_DISPATCHES_PER_HOUR,
  MAX_OWNER_TESTS_PER_HOUR,
  MAX_REMINDERS_PER_OPERATION,
  REMINDER_COOLDOWN_SECONDS,
  MAX_OWNER_REMINDERS_PER_HOUR,
  PROPOSAL_MAX_AGE_MINUTES,
};
