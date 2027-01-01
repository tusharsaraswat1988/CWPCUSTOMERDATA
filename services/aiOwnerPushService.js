'use strict';

/**
 * Owner-Specific Mobile Push Approval Service & Durable Dispatch Worker (P2 + Task 4 Closure)
 *
 * Security & Reliability Controls:
 * - Enrollment requires fresh independent WebAuthn passkey assertion bound to exact subscription digest.
 * - Cross-owner endpoint reassignment is strictly rejected.
 * - Strict SSRF protection: HTTPS-only, exact browser Web Push host allowlist (no wildcard .googleapis.com),
 *   no credentials/fragments/IP literals, plus DNS resolution check blocking private/loopback/link-local IPs.
 * - Generic lock-screen payload ONLY — zero customer names, phones, amounts, or tokens.
 * - Durable worker using FOR UPDATE SKIP LOCKED claim leases, exponential backoff, abandoned-claim recovery,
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
const CLAIM_LEASE_SECONDS = 120;
const BACKOFF_BASE_SECONDS = 15;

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
  // Only allow explicit valid FQDN entries (never wildcards, IPs, or localhost)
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
      (a === 100 && b >= 64 && b <= 127) || // CGNAT
      (a === 169 && b === 254) || // link-local / cloud metadata
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      a >= 224 // multicast / reserved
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

/**
 * Validates Web Push endpoint URL synchronously against SSRF allowlist.
 */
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

/**
 * Defense-in-depth DNS resolution check against DNS rebinding / private IP targeting.
 */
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

function ownerIdentity(auth) {
  if (!auth?.token || !UUID.test(auth.actor?.adminId || '')) {
    fail('Authenticated owner session required', 'OWNER_SESSION_REQUIRED', 401);
  }
  return {
    ownerId: auth.actor.adminId,
    sessionHash: hashValue(auth.token),
  };
}

function buildEnrollmentAction({ ownerId, endpoint, p256dh, authSecret, deviceLabel }) {
  return {
    kind: 'approval_device_enroll',
    ownerId,
    endpointHash: hashValue(endpoint),
    p256dhHash: hashValue(p256dh),
    authHash: hashValue(authSecret),
    deviceLabel,
  };
}

/**
 * Step 1 of passkey-verified owner approval device enrollment.
 * An Admin Portal session alone is NOT sufficient to register a push approval device.
 */
async function beginDeviceEnrollment(db, auth, body = {}, env = process.env, deps = {}) {
  const who = ownerIdentity(auth);
  if (env.AI_CONNECTION_OWNER_ID && who.ownerId !== env.AI_CONNECTION_OWNER_ID) {
    fail('Only the authorized business owner may enroll approval devices', 'OWNER_MISMATCH', 403);
  }
  const sub = body.subscription || {};
  const { endpoint } = validatePushEndpoint(sub.endpoint, env);
  const { p256dh, auth: authSecret } = validateSubscriptionKeys(sub.keys);
  const deviceLabel = String(body.deviceLabel || 'Owner Mobile Device').trim().slice(0, 120) || 'Owner Mobile Device';
  const action = buildEnrollmentAction({ ownerId: who.ownerId, endpoint, p256dh, authSecret, deviceLabel });

  return db.withTransaction(async (c) => {
    const p = await c.query('SELECT locked, security_epoch FROM public.ai_owner_security_policy WHERE singleton = TRUE FOR UPDATE');
    if (p.rows.length !== 1 || p.rows[0].locked !== false) {
      fail('Emergency lockdown is active; cannot enroll approval device', 'AI_GATEWAY_LOCKED', 403);
    }
    const ownerRes = await c.query("SELECT id FROM public.admin_users WHERE id = $1 AND is_active = TRUE AND role = 'superadmin' FOR UPDATE", [who.ownerId]);
    if (ownerRes.rows.length !== 1) fail('Active superadmin owner required', 'OWNER_UNAVAILABLE', 403);

    // Reject cross-owner endpoint takeover before creating a challenge
    const existing = await c.query('SELECT owner_id FROM public.ai_owner_approval_devices WHERE endpoint = $1', [endpoint]);
    if (existing.rows[0] && String(existing.rows[0].owner_id) !== String(who.ownerId)) {
      fail('Push endpoint is already bound to another owner account', 'CROSS_OWNER_DEVICE_DENIED', 403);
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

/**
 * Step 2 of passkey-verified owner approval device enrollment.
 * Verifies fresh WebAuthn assertion bound to the exact subscription & owner.
 */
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
  const action = buildEnrollmentAction({ ownerId: who.ownerId, endpoint, p256dh, authSecret, deviceLabel });

  return db.withTransaction(async (c) => {
    const p = await c.query('SELECT locked, security_epoch FROM public.ai_owner_security_policy WHERE singleton = TRUE FOR UPDATE');
    if (p.rows.length !== 1 || p.rows[0].locked !== false) {
      fail('Emergency lockdown is active; cannot enroll approval device', 'AI_GATEWAY_LOCKED', 403);
    }
    const ownerRes = await c.query("SELECT id FROM public.admin_users WHERE id = $1 AND is_active = TRUE AND role = 'superadmin' FOR UPDATE", [who.ownerId]);
    if (ownerRes.rows.length !== 1) fail('Active superadmin owner required', 'OWNER_UNAVAILABLE', 403);

    const existing = await c.query('SELECT owner_id FROM public.ai_owner_approval_devices WHERE endpoint = $1 FOR UPDATE', [endpoint]);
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

    // Never allow ON CONFLICT to reassign owner_id!
    const res = await c.query(
      `INSERT INTO public.ai_owner_approval_devices(
         owner_id, endpoint, endpoint_host, p256dh, auth_secret, device_label, user_agent,
         credential_id, registration_verified, verification_method, enrollment_challenge_hash,
         registered_at, revoked_at, revoked_reason
       ) VALUES($1, $2, $3, $4, $5, $6, $7, $8, TRUE, 'passkey', $9, clock_timestamp(), NULL, NULL)
       ON CONFLICT (endpoint) DO UPDATE SET
         endpoint_host = EXCLUDED.endpoint_host,
         p256dh = EXCLUDED.p256dh,
         auth_secret = EXCLUDED.auth_secret,
         device_label = EXCLUDED.device_label,
         user_agent = EXCLUDED.user_agent,
         credential_id = EXCLUDED.credential_id,
         registration_verified = TRUE,
         verification_method = 'passkey',
         enrollment_challenge_hash = EXCLUDED.enrollment_challenge_hash,
         registered_at = clock_timestamp(),
         revoked_at = NULL,
         revoked_reason = NULL,
         last_error = NULL
       WHERE public.ai_owner_approval_devices.owner_id = $1
       RETURNING id, device_label, endpoint_host, verification_method, registered_at`,
      [who.ownerId, endpoint, host, p256dh, authSecret, deviceLabel, userAgent, body.response.id, ch.rows[0].challenge_hash]
    );
    if (res.rows.length !== 1) fail('Cross-owner push endpoint reassignment denied', 'CROSS_OWNER_DEVICE_DENIED', 403);

    await c.query(
      `INSERT INTO public.ai_owner_security_events(owner_id, event_kind, business_description)
       VALUES($1, 'approval_device_registered', $2)`,
      [who.ownerId, `Owner passkey-verified approval push device: ${deviceLabel}`]
    );

    return { device: res.rows[0] };
  });
}

async function listDevices(db, ownerId) {
  if (!UUID.test(ownerId || '')) fail('Valid owner required', 'OWNER_REQUIRED', 400);
  const res = await db.query(
    `SELECT id, device_label, endpoint_host, verification_method, registration_verified,
            registered_at, last_used_at, last_success_at, last_error, revoked_at, revoked_reason
     FROM public.ai_owner_approval_devices
     WHERE owner_id = $1
     ORDER BY (revoked_at IS NULL) DESC, registered_at DESC`,
    [ownerId]
  );
  return { devices: res.rows };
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
      `INSERT INTO public.ai_owner_security_events(owner_id, event_kind, business_description)
       VALUES($1, 'approval_devices_revoked_all', $2)`,
      [ownerId, `Owner revoked all (${r.rowCount || 0}) approval push devices`]
    );
    return { revokedCount: r.rowCount || 0 };
  });
}

/**
 * Queues deduplicated, rate-limited generic approval notifications INSIDE the proposal tx.
 */
async function queueApprovalNotifications(client, { ownerId, agentId = null, operationId, ttlMinutes = 10 }, env = process.env) {
  if (!isEnabled(env)) return { queued: 0, disabled: true };
  if (!UUID.test(ownerId || '') || !UUID.test(operationId || '')) return { queued: 0 };

  // Check lockdown state inside tx
  const pol = await client.query('SELECT locked FROM public.ai_owner_security_policy WHERE singleton = TRUE');
  if (pol.rows[0]?.locked !== false) return { queued: 0, locked: true };

  // Per-owner & per-agent hourly rate limits (anti-flooding)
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
    icon: '/icons/icon-192x192.png',
    badge: '/icons/icon-96x96.png',
    tag: `cwp-owner-approval-${operationId}`,
    urgent: true,
    requireInteraction: true,
    timestamp: new Date().toISOString(),
    url: `/admin/approve/${operationId}`,
    tab: 'approvals',
    recordId: operationId,
    eventType: 'OWNER_APPROVAL_REQUIRED',
  };
}

/**
 * Durable multi-worker-safe push dispatch cycle using FOR UPDATE SKIP LOCKED claim leases,
 * exponential backoff, abandoned-claim recovery, lockdown checks, SSRF DNS checks,
 * and append-only attempt history.
 */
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
      'SELECT id, endpoint, p256dh, auth_secret, revoked_at FROM public.ai_owner_approval_devices WHERE id = ANY($1::uuid[])',
      [[...new Set(r.rows.map((x) => x.device_id))]]
    );
    const devMap = new Map(devRes.rows.map((d) => [d.id, d]));
    return r.rows.map((x) => ({ ...x, device: devMap.get(x.device_id) }));
  });

  let sent = 0;
  let failed = 0;
  for (const row of claimed) {
    const attemptNo = Number(row.attempt_count) + 1;
    // Re-check lockdown & op/device status right before sending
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
      await sendFn({ endpoint, keys: { p256dh: row.device.p256dh, auth: row.device.auth_secret } }, payload, { TTL: 300, urgency: 'high' });

      await db.query(
        `UPDATE public.ai_owner_push_dispatches
         SET status = 'sent', claim_token = NULL, attempt_count = $2, sent_at = clock_timestamp(), last_error = NULL, last_http_status = 201, updated_at = clock_timestamp()
         WHERE id = $1 AND claim_token = $3`,
        [row.id, attemptNo, claimToken]
      );
      await db.query(
        `INSERT INTO public.ai_owner_push_attempts(dispatch_id, attempt_number, worker_id, outcome, http_status) VALUES($1,$2,$3,'sent',201)`,
        [row.id, attemptNo, wId]
      ).catch(() => {});
      await db.query(
        `UPDATE public.ai_owner_approval_devices SET last_used_at = clock_timestamp(), last_success_at = clock_timestamp(), last_error = NULL WHERE id = $1`,
        [row.device_id]
      );
      sent += 1;
    } catch (err) {
      failed += 1;
      const status = Number.isInteger(err?.statusCode) ? err.statusCode : null;
      const errMsg = String(err?.message || status || 'push_failed').slice(0, 300);
      const isGone = status === 404 || status === 410;
      const isSsrf = err?.code === 'INVALID_PUSH_ENDPOINT';
      const backoffSec = BACKOFF_BASE_SECONDS * Math.pow(2, Math.max(0, attemptNo - 1));

      if (isGone || isSsrf) {
        await db.query(
          `UPDATE public.ai_owner_approval_devices SET revoked_at = clock_timestamp(), revoked_reason = $2, last_error = $3 WHERE id = $1`,
          [row.device_id, isGone ? 'push_subscription_gone' : 'ssrf_blocked', errMsg]
        );
        await db.query(
          `UPDATE public.ai_owner_push_dispatches SET status = 'cancelled', claim_token = NULL, attempt_count = $2, last_error = $3, last_http_status = $4, updated_at = clock_timestamp() WHERE id = $1 AND claim_token = $5`,
          [row.id, attemptNo, errMsg, status, claimToken]
        );
        await db.query(
          `INSERT INTO public.ai_owner_push_attempts(dispatch_id, attempt_number, worker_id, outcome, http_status, error_message) VALUES($1,$2,$3,'cancelled',$4,$5)`,
          [row.id, attemptNo, wId, status, errMsg]
        ).catch(() => {});
      } else {
        await db.query(
          `UPDATE public.ai_owner_push_dispatches
           SET status = 'failed', claim_token = NULL, attempt_count = $2,
               next_attempt_at = clock_timestamp() + make_interval(secs => $3),
               last_error = $4, last_http_status = $5, updated_at = clock_timestamp()
           WHERE id = $1 AND claim_token = $6`,
          [row.id, attemptNo, backoffSec, errMsg, status, claimToken]
        );
        await db.query(
          `INSERT INTO public.ai_owner_push_attempts(dispatch_id, attempt_number, worker_id, outcome, http_status, error_message) VALUES($1,$2,$3,'failed',$4,$5)`,
          [row.id, attemptNo, wId, status, errMsg]
        ).catch(() => {});
        await db.query(
          `UPDATE public.ai_owner_approval_devices SET last_error = $2 WHERE id = $1`,
          [row.device_id, errMsg]
        );
      }
    }
  }
  return { sent, failed, claimed: claimed.length };
}

/**
 * Starts the durable background push worker loop using server.js runtimeTimers pattern.
 * Strictly no-op when AI_OWNER_PUSH_APPROVAL_ENABLED !== 'true'.
 */
function startPushWorker(db, { pollIntervalMs = 5000, env = process.env, logger = console } = {}) {
  if (!isEnabled(env)) return { started: false, timer: null };
  let running = false;
  const tick = async () => {
    if (running || !isEnabled(env)) return;
    running = true;
    try {
      await dispatchPending(db, {}, env);
    } catch (err) {
      logger.warn?.('[aiOwnerPushWorker] cycle error:', err?.message || 'unknown');
    } finally {
      running = false;
    }
  };
  const timer = setInterval(tick, pollIntervalMs);
  if (typeof timer.unref === 'function') timer.unref();
  // Fire immediate startup catch-up tick so pending dispatches survive process restarts!
  setImmediate(tick);
  return { started: true, timer };
}

module.exports = {
  isEnabled,
  isPrivateOrReservedIp,
  validatePushEndpoint,
  assertSafeDnsResolution,
  validateSubscriptionKeys,
  beginDeviceEnrollment,
  finishDeviceEnrollment,
  listDevices,
  revokeDevice,
  revokeAllDevices,
  queueApprovalNotifications,
  buildGenericApprovalPayload,
  dispatchPending,
  startPushWorker,
  MAX_OWNER_DISPATCHES_PER_HOUR,
  MAX_AGENT_DISPATCHES_PER_HOUR,
};
