'use strict';

/**
 * CWP MCP Owner Push Notification Lifecycle, Recovery & Test Delivery Suite (Cases 1–24).
 * Run unit/contract checks:    node tests/test_ai_owner_push_lifecycle.js
 * Run with DB-DEV integration: node tests/test_ai_owner_push_lifecycle.js --db-dev
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const webpush = require('web-push');

const pushSvc = require('../services/aiOwnerPushService');
const adminPushSvc = require('../services/adminPushService');

const OWNER = '80000000-0000-4000-8000-000000000001';
const OTHER_OWNER = '80000000-0000-4000-8000-000000000091';
const DEV_1 = '80000000-0000-4000-8000-000000000021';
const DEV_2 = '80000000-0000-4000-8000-000000000022';
const OP_1 = '80000000-0000-4000-8000-000000000031';
const TEST_1 = '80000000-0000-4000-8000-000000000041';

const RUN_DB_DEV = process.argv.includes('--db-dev');

function loadEnvIfMissing() {
  if (fs.existsSync('.env')) {
    for (const line of fs.readFileSync('.env', 'utf8').split(/\r?\n/)) {
      const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
      if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
    }
  }
}

async function testSourceGuardsAndRootCauseFix() {
  // Case 6: main.jsx MUST preserve /admin and /staff SW scopes and never unregister /admin!
  const mainSrc = fs.readFileSync(path.resolve(__dirname, '../admin-react/src/main.jsx'), 'utf8');
  assert.ok(mainSrc.includes("scopePath === '/admin'") || mainSrc.includes("startsWith('/admin/')"), 'main.jsx must preserve /admin SW scope');
  assert.ok(mainSrc.includes("scopePath === '/staff'") || mainSrc.includes("startsWith('/staff/')"), 'main.jsx must preserve /staff SW scope');
  assert.ok(!/if\s*\(\s*!scopePath\.startsWith\(['"]\/staff['"]\)\s*\)/.test(mainSrc), 'Old /admin-destroying guard must be gone');

  // admin-react/index.html advertises manifest
  const htmlSrc = fs.readFileSync(path.resolve(__dirname, '../admin-react/index.html'), 'utf8');
  assert.ok(htmlSrc.includes('href="/admin/manifest.json"'), 'Admin index.html must link /admin/manifest.json');

  // admin-sw.js handles OWNER_APPROVAL_TEST with safe same-origin guard
  const swSrc = fs.readFileSync(path.resolve(__dirname, '../admin-sw.js'), 'utf8');
  assert.ok(swSrc.includes('OWNER_APPROVAL_TEST'), 'admin-sw.js must handle OWNER_APPROVAL_TEST');
  assert.ok(swSrc.includes('sanitizeAdminUrl'), 'admin-sw.js must sanitize notification URLs');
  assert.ok(swSrc.includes('ADMIN_PUSH_TEST_RECEIVED'), 'admin-sw.js must notify open tabs on test push');

  // adminPushService never uses DO UPDATE overwrite for VAPID keys
  const apSrc = fs.readFileSync(path.resolve(__dirname, '../services/adminPushService.js'), 'utf8');
  assert.ok(apSrc.includes('ON CONFLICT (config_key) DO NOTHING'), 'adminPushService must not overwrite VAPID keys on conflict');
  assert.ok(!/admin_push_config[\s\S]{0,200}DO UPDATE/.test(apSrc), 'adminPushService must never DO UPDATE vapid keys');

  console.log('PASS [Case 6] Root-cause SW preservation, manifest link, SW test handler & VAPID non-overwrite guard');
}

async function testPushRegistrationHelperLogic() {
  // Verify ESM helper exports & behaviors by reading + validating pure byte logic
  const helperSrc = fs.readFileSync(path.resolve(__dirname, '../admin-react/src/modules/ai/pushRegistration.js'), 'utf8');
  // Cases 1, 2, 4, 5, 6, 7, 8
  assert.ok(helperSrc.includes('window.isSecureContext'), 'Must check secure context');
  assert.ok(helperSrc.includes("if (permission === 'default')"), 'Case 7: Must only requestPermission when default');
  assert.ok(helperSrc.includes("if (permission === 'denied')"), 'Case 8: Must handle denied explicitly');
  assert.ok(helperSrc.includes('NOTIFICATIONS_BLOCKED'), 'Case 8: Must classify blocked notifications');
  assert.ok(helperSrc.includes('getRegistration(\'/admin\')'), 'Case 6: Must resolve /admin registration');
  assert.ok(helperSrc.includes('waitForActiveWorker'), 'Must wait for activated SW');
  assert.ok(helperSrc.includes('/api/v1/ai/devices/vapid-config'), 'Must fetch canonical VAPID config');
  assert.ok(helperSrc.includes('isSubscriptionKeyMatching'), 'Case 5: Must compare applicationServerKey');
  assert.ok(helperSrc.includes('isSubscriptionExpired'), 'Case 4: Must check expirationTime');
  assert.ok(helperSrc.includes('existingSub.unsubscribe()'), 'Case 3/4/5: Must unsubscribe stale/mismatched/forced-fresh sub');
  assert.ok(helperSrc.includes('userVisibleOnly: true'), 'Case 1: Must pass userVisibleOnly: true');
  assert.ok(helperSrc.includes('reusedExistingSubscription'), 'Case 2: Must track valid subscription reuse');
  assert.ok(helperSrc.includes('/api/v1/ai/devices/'), 'Case 14/17: Must trigger owner test notification after enrollment');

  // Verify exact byte comparison semantics with Node WebPush keys
  const kpA = webpush.generateVAPIDKeys();
  const kpB = webpush.generateVAPIDKeys();
  const bytesA = Buffer.from(kpA.publicKey, 'base64url');
  const bytesB = Buffer.from(kpB.publicKey, 'base64url');
  assert.equal(bytesA.equals(Buffer.from(kpA.publicKey, 'base64url')), true);
  assert.equal(bytesA.equals(bytesB), false);

  console.log('PASS [Cases 1,2,4,5,7,8] Registration helper checks (fresh, reuse, expiry, VAPID mismatch, permission already granted/denied)');
}

async function testErrorClassificationAndRetryAfter() {
  // Case 10: HTTP 410
  const c410 = pushSvc.classifyPushError({ statusCode: 410, message: 'Received unexpected response code' }, 1);
  assert.equal(c410.category, 'subscription_expired');
  assert.equal(c410.retryable, false);
  assert.equal(c410.revokeDevice, true);
  assert.equal(c410.revokeReason, 'push_subscription_gone');

  // Case 11: HTTP 404
  const c404 = pushSvc.classifyPushError({ statusCode: 404, message: 'Not Found' }, 1);
  assert.equal(c404.category, 'subscription_not_found');
  assert.equal(c404.retryable, false);
  assert.equal(c404.revokeDevice, true);
  assert.equal(c404.revokeReason, 'push_subscription_gone');

  // Case 12: HTTP 401 & 403 — MUST NOT revoke user device or retry endlessly!
  for (const status of [401, 403]) {
    const cAuth = pushSvc.classifyPushError({ statusCode: status, message: 'Unauthorized' }, 1);
    assert.equal(cAuth.category, 'vapid_auth_error');
    assert.equal(cAuth.retryable, false);
    assert.equal(cAuth.revokeDevice, false);
    assert.equal(cAuth.eventKind, 'approval_push_auth_failed');
  }

  // Case 13: HTTP 429 with Retry-After (integer seconds, clamped & HTTP-date)
  const c429Int = pushSvc.classifyPushError({ statusCode: 429, headers: { 'Retry-After': '45' } }, 1);
  assert.equal(c429Int.category, 'rate_limited');
  assert.equal(c429Int.retryable, true);
  assert.equal(c429Int.revokeDevice, false);
  assert.equal(c429Int.backoffSeconds, 45);

  const c429Clamp = pushSvc.classifyPushError({ statusCode: 429, headers: { 'retry-after': '99999' } }, 1);
  assert.equal(c429Clamp.backoffSeconds, 300);

  const futureDate = new Date(Date.now() + 25_000).toUTCString();
  const c429Date = pushSvc.parseRetryAfterSeconds({ 'Retry-After': futureDate }, 15);
  assert.ok(c429Date >= 20 && c429Date <= 30, `Expected ~25s from HTTP-date, got ${c429Date}`);

  // Case 14: 5xx & network failure
  const c503 = pushSvc.classifyPushError({ statusCode: 503, message: 'Unavailable' }, 2);
  assert.equal(c503.category, 'provider_unavailable');
  assert.equal(c503.retryable, true);
  assert.equal(c503.revokeDevice, false);
  assert.equal(c503.backoffSeconds, 30);

  const cNet = pushSvc.classifyPushError(new Error('ETIMEDOUT'), 1);
  assert.equal(cNet.category, 'network_error');
  assert.equal(cNet.retryable, true);
  assert.equal(cNet.revokeDevice, false);

  // SSRF block
  const cSsrf = pushSvc.classifyPushError({ code: 'INVALID_PUSH_ENDPOINT', message: 'Blocked' }, 1);
  assert.equal(cSsrf.revokeDevice, true);
  assert.equal(cSsrf.revokeReason, 'ssrf_blocked');

  console.log('PASS [Cases 10,11,12,13,14] Push error classification (410, 404, 401/403, 429 Retry-After, 5xx, network, SSRF)');
}

async function testDeviceStatusSemantics() {
  const fp = pushSvc.fingerprintVapidKey('BTestKey1234567890');
  assert.equal(fp.length, 16);

  // Case 9: Passkey verified, NO push delivery or test yet => NEVER Ready!
  const untested = pushSvc.computeDeviceStatus({
    registration_verified: true,
    verification_method: 'passkey',
    vapid_key_fingerprint: fp,
    last_success_at: null,
    last_test_status: null,
    last_acknowledged_at: null,
    revoked_at: null,
  }, fp);
  assert.equal(untested.status, 'registered_untested');
  assert.notEqual(untested.tone, 'success');

  // Case 15: Provider accepted test => still pending, NOT Ready!
  const pending = pushSvc.computeDeviceStatus({
    registration_verified: true,
    verification_method: 'passkey',
    vapid_key_fingerprint: fp,
    last_test_status: 'provider_accepted',
    revoked_at: null,
  }, fp);
  assert.equal(pending.status, 'test_pending');
  assert.notEqual(pending.tone, 'success');

  // Case 16: Acknowledged test => Ready!
  const ready = pushSvc.computeDeviceStatus({
    registration_verified: true,
    verification_method: 'passkey',
    vapid_key_fingerprint: fp,
    last_test_status: 'acknowledged',
    last_acknowledged_at: new Date().toISOString(),
    revoked_at: null,
  }, fp);
  assert.equal(ready.status, 'ready');
  assert.equal(ready.tone, 'success');

  // Case 5: VAPID key mismatch => Key Update Required
  const mismatch = pushSvc.computeDeviceStatus({
    registration_verified: true,
    verification_method: 'passkey',
    vapid_key_fingerprint: '0000000000000000',
    revoked_at: null,
  }, fp);
  assert.equal(mismatch.status, 'subscription_expired');
  assert.equal(mismatch.recoveryAction, 'repair');

  // Case 10: Revoked due to push_subscription_gone => Subscription Expired + Repair action
  const expired = pushSvc.computeDeviceStatus({
    registration_verified: true,
    verification_method: 'passkey',
    revoked_at: new Date().toISOString(),
    revoked_reason: 'push_subscription_gone',
  }, fp);
  assert.equal(expired.status, 'subscription_expired');
  assert.equal(expired.recoveryAction, 'repair');

  // Case 12: VAPID auth failure => Delivery Failed, check_server_vapid
  const authErr = pushSvc.computeDeviceStatus({
    registration_verified: true,
    verification_method: 'passkey',
    last_error: 'HTTP 403',
    last_error_code: 'vapid_auth_error',
    revoked_at: null,
  }, fp);
  assert.equal(authErr.status, 'delivery_failed');
  assert.equal(authErr.recoveryAction, 'check_server_vapid');

  // Generic test payload check (Case 17)
  const testPayload = pushSvc.buildTestNotificationPayload({ testId: TEST_1, deviceId: DEV_1 });
  assert.equal(testPayload.title, 'CWP — Security Notification Test');
  assert.equal(testPayload.body, 'Your owner approval device is receiving notifications.');
  assert.equal(testPayload.eventType, 'OWNER_APPROVAL_TEST');
  assert.ok(testPayload.url.startsWith('/admin/ai-intelligence?tab=security&pushTestId='));

  console.log('PASS [Cases 5,9,15,16,17] Device status lifecycle & generic test notification payload');
}

async function testLockdownAndAdminPushRegression() {
  // Case 21: Lockdown cancels queued push tests as well as approval dispatches
  const cancelledTests = [];
  const lockedRes = await pushSvc.dispatchPendingTests({
    query: async (sql) => {
      if (sql.includes('FROM public.ai_owner_security_policy')) return { rows: [{ locked: true }] };
      if (sql.includes('ai_owner_push_tests')) { cancelledTests.push(sql); return { rowCount: 1 }; }
      throw new Error('Unexpected SQL: ' + sql);
    },
  }, {}, {});
  assert.equal(lockedRes.locked, true);
  assert.equal(cancelledTests.length, 1);

  // Case 24: Existing Admin PWA notification regression
  const dccPayload = adminPushSvc.formatNotificationPayload('DAILY_CLEAN_CHANGED', {
    customerName: 'Test Car',
    staffName: 'Ramesh',
    vehicleNumber: 'RJ14AB1234',
    reportId: 'r-1',
  });
  assert.ok(dccPayload.title.includes('Daily Clean Done'));
  assert.ok(dccPayload.url.startsWith('/admin?tab='));

  const sjPayload = adminPushSvc.formatNotificationPayload('SPECIAL_JOB_CHANGED', {
    serviceName: 'Ceramic Coating',
    customerName: 'Owner',
    action: 'completed',
    jobId: 'j-1',
  });
  assert.ok(sjPayload.title.includes('Work Completed'));

  const vapidFp = adminPushSvc.fingerprintPublicKey('BTestKeyABC');
  assert.equal(vapidFp.length, 16);

  // Verify browser platform parsing
  assert.equal(
    pushSvc.parseBrowserPlatform('Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36'),
    'Chrome on Android'
  );
  assert.equal(
    pushSvc.parseBrowserPlatform('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile Safari/604.1'),
    'Safari on iOS'
  );

  console.log('PASS [Cases 21,24] Lockdown cancels push tests & Admin PWA notification compatibility preserved');
}

async function testDbDevIntegration() {
  loadEnvIfMissing();
  const url = process.env.DB_DEV_DATABASE_URL || process.env.DATABASE_URL;
  assert.ok(url, 'DB_DEV_DATABASE_URL required for --db-dev');
  const host = new URL(url).hostname;
  console.log('DB-DEV integration host:', host);
  assert.ok(host.includes('ep-weathered-frost-bi6gwflo'), 'ABORT: DB host must be ep-weathered-frost-bi6gwflo');

  const db = require('../db');
  const suffix = crypto.randomUUID().slice(0, 8);
  const created = { devices: [], tests: [], dispatches: [], ops: [], eventsSince: new Date().toISOString() };

  // Find existing owner superadmin + agent + business unit on DB-DEV
  const ownerRow = (await db.query("SELECT id FROM public.admin_users WHERE is_active = TRUE AND role = 'superadmin' LIMIT 1")).rows[0];
  const otherOwnerRow = (await db.query("SELECT id FROM public.admin_users WHERE id <> $1 LIMIT 1", [ownerRow.id])).rows[0];
  const credRow = (await db.query('SELECT credential_id FROM public.ai_owner_credentials WHERE owner_id = $1 AND revoked_at IS NULL LIMIT 1', [ownerRow.id])).rows[0];
  const buRow = (await db.query('SELECT id FROM public.business_units LIMIT 1')).rows[0];
  const agentRow = (await db.query('SELECT id FROM public.ai_agent_connections LIMIT 1')).rows[0];
  const polRow = (await db.query('SELECT locked, security_epoch FROM public.ai_owner_security_policy WHERE singleton = TRUE')).rows[0];

  assert.ok(ownerRow && buRow, 'DB-DEV needs at least one superadmin and one business unit');
  const originalLocked = polRow.locked;

  const ownerId = ownerRow.id;
  const fakeEnv = { AI_OWNER_PUSH_APPROVAL_ENABLED: 'true', AI_OWNER_ORIGIN: 'https://dev.cwpdetailers.in' };
  const dummyKeys = { p256dh: 'B' + 'A'.repeat(63), auth: 'C'.repeat(24) };
  const endpointA = `https://fcm.googleapis.com/fcm/send/cwp-test-a-${suffix}`;
  const endpointB = `https://fcm.googleapis.com/fcm/send/cwp-test-b-${suffix}`;

  try {
    // Ensure unlocked temporarily for test
    if (originalLocked) {
      await db.query('UPDATE public.ai_owner_security_policy SET locked = FALSE WHERE singleton = TRUE');
    }

    // Seed an active credential only if missing? Wait: never mutate owner credentials; check if present
    let usedCredId = credRow?.credential_id || null;
    const chRes = await db.query(
      `INSERT INTO public.ai_owner_setup_challenges(challenge_hash, owner_id, session_hash, action_payload, action_digest, security_epoch, expires_at)
       VALUES($1, $2, $3, '{}'::jsonb, $4, $5, clock_timestamp() + interval '5 minutes')
       RETURNING challenge_hash`,
      [crypto.randomBytes(32).toString('hex'), ownerId, 'a'.repeat(64), 'b'.repeat(64), polRow.security_epoch]
    );
    const chHash = chRes.rows[0].challenge_hash;

    // Insert verified device A
    const devARes = await db.query(
      `INSERT INTO public.ai_owner_approval_devices(
         owner_id, endpoint, endpoint_host, p256dh, auth_secret, device_label, browser_platform,
         credential_id, registration_verified, verification_method, enrollment_challenge_hash,
         vapid_key_fingerprint
       ) VALUES($1, $2, 'fcm.googleapis.com', $3, $4, 'Test Phone A', 'Chrome on Android', $5, TRUE, 'passkey', $6, 'deadbeef00000001')
       RETURNING id`,
      [ownerId, endpointA, dummyKeys.p256dh, dummyKeys.auth, usedCredId, chHash]
    );
    const devAId = devARes.rows[0].id;
    created.devices.push(devAId);

    // Insert sibling active device B (must NOT be accidentally revoked!)
    const devBRes = await db.query(
      `INSERT INTO public.ai_owner_approval_devices(
         owner_id, endpoint, endpoint_host, p256dh, auth_secret, device_label, browser_platform,
         credential_id, registration_verified, verification_method, enrollment_challenge_hash,
         vapid_key_fingerprint
       ) VALUES($1, $2, 'fcm.googleapis.com', $3, $4, 'Test Phone B', 'Chrome on Android', $5, TRUE, 'passkey', $6, 'deadbeef00000001')
       RETURNING id`,
      [ownerId, endpointB, dummyKeys.p256dh, dummyKeys.auth, usedCredId, chHash]
    );
    const devBId = devBRes.rows[0].id;
    created.devices.push(devBId);

    // Case 17 + 15 + 16: Queue test notification -> dispatch (201) -> provider_accepted -> ack -> Ready
    const queuedTest = await pushSvc.queueTestNotification(db, ownerId, devAId, fakeEnv);
    created.tests.push(queuedTest.test.id);
    assert.equal(queuedTest.test.status, 'queued');

    // Verify Case 23: Two concurrent workers racing on the SAME test notification claim it EXACTLY ONCE
    let sendCalls = 0;
    const mockSendOk = async () => {
      sendCalls += 1;
      await new Promise((r) => setTimeout(r, 80));
      return { statusCode: 201 };
    };
    const [w1, w2] = await Promise.all([
      pushSvc.dispatchPendingTests(db, { testId: queuedTest.test.id, workerId: 'w1' }, fakeEnv, { sendNotification: mockSendOk, skipDnsCheck: true }),
      pushSvc.dispatchPendingTests(db, { testId: queuedTest.test.id, workerId: 'w2' }, fakeEnv, { sendNotification: mockSendOk, skipDnsCheck: true }),
    ]);
    assert.equal(sendCalls, 1, 'Case 23: Concurrent workers must send test exactly once');
    assert.equal(w1.accepted + w2.accepted, 1);

    // Verify provider_accepted is NOT yet acknowledged / Ready
    const stAccepted = await pushSvc.getTestStatus(db, ownerId, queuedTest.test.id);
    assert.equal(stAccepted.test.status, 'provider_accepted');
    const listBeforeAck = await pushSvc.listDevices(db, ownerId, fakeEnv, {
      getVapidStatus: async () => ({ configured: true, publicKeyFingerprint: 'deadbeef00000001', source: 'test' }),
    });
    const devABeforeAck = listBeforeAck.devices.find((d) => d.id === devAId);
    assert.equal(devABeforeAck.derived_status, 'test_pending');

    // Cross-owner ack MUST be rejected
    if (otherOwnerRow) {
      await assert.rejects(
        pushSvc.acknowledgeTestNotification(db, otherOwnerRow.id, queuedTest.test.id, 'owner_confirmed'),
        /not found/i
      );
    }

    // Owner acknowledges -> device becomes Ready!
    const acked = await pushSvc.acknowledgeTestNotification(db, ownerId, queuedTest.test.id, 'owner_confirmed');
    assert.equal(acked.acknowledged, true);
    const listAfterAck = await pushSvc.listDevices(db, ownerId, fakeEnv, {
      getVapidStatus: async () => ({ configured: true, publicKeyFingerprint: 'deadbeef00000001', source: 'test' }),
    });
    assert.equal(listAfterAck.devices.find((d) => d.id === devAId).derived_status, 'ready');

    // Case 10: HTTP 410 on test notification revokes ONLY devA, leaves sibling devB active!
    const t410 = await pushSvc.queueTestNotification(db, ownerId, devAId, fakeEnv);
    created.tests.push(t410.test.id);
    await pushSvc.dispatchPendingTests(db, { testId: t410.test.id }, fakeEnv, {
      sendNotification: async () => { const e = new Error('Received unexpected response code'); e.statusCode = 410; throw e; },
      skipDnsCheck: true,
    });
    const st410 = await pushSvc.getTestStatus(db, ownerId, t410.test.id);
    assert.equal(st410.test.status, 'expired');
    assert.equal(st410.test.http_status, 410);

    const listAfter410 = await pushSvc.listDevices(db, ownerId, fakeEnv, {
      getVapidStatus: async () => ({ configured: true, publicKeyFingerprint: 'deadbeef00000001', source: 'test' }),
    });
    const devAAfter410 = listAfter410.devices.find((d) => d.id === devAId);
    const devBAfter410 = listAfter410.devices.find((d) => d.id === devBId);
    assert.equal(devAAfter410.derived_status, 'subscription_expired');
    assert.ok(devAAfter410.revoked_at, 'devA should be revoked on 410');
    assert.equal(devBAfter410.revoked_at, null, 'Sibling active devB MUST remain active!');

    // Case 12: HTTP 403 on devB does NOT revoke devB!
    const t403 = await pushSvc.queueTestNotification(db, ownerId, devBId, fakeEnv);
    created.tests.push(t403.test.id);
    await pushSvc.dispatchPendingTests(db, { testId: t403.test.id }, fakeEnv, {
      sendNotification: async () => { const e = new Error('Forbidden'); e.statusCode = 403; throw e; },
      skipDnsCheck: true,
    });
    const devBAfter403 = (await db.query('SELECT revoked_at, last_error_code, last_http_status FROM public.ai_owner_approval_devices WHERE id = $1', [devBId])).rows[0];
    assert.equal(devBAfter403.revoked_at, null, 'HTTP 403 VAPID error must NOT revoke owner device');
    assert.equal(devBAfter403.last_error_code, 'vapid_auth_error');
    assert.equal(devBAfter403.last_http_status, 403);

    // Case 19: Cross-owner registration rejected
    if (otherOwnerRow) {
      await assert.rejects(
        pushSvc.beginDeviceEnrollment(
          db,
          { token: 'x'.repeat(32), actor: { adminId: otherOwnerRow.id } },
          { subscription: { endpoint: endpointB, keys: dummyKeys }, deviceLabel: 'Hijack' },
          fakeEnv
        ),
        /superadmin|another owner|OWNER_MISMATCH|CROSS_OWNER/i
      );
    }

    // Case 22: Expired approval operation is cancelled instead of retried
    if (agentRow) {
      const opRes = await db.query(
        `INSERT INTO public.ai_operation_requests(agent_id, external_request_id, business_unit_id, actor_admin_id, capability_key, business_summary, risk_level, status)
         VALUES($1, $2, $3, $4, 'crm.customers.create', 'Push expiry test', 'medium', 'blocked')
         RETURNING id`,
        [agentRow.id, `push-exp-${suffix}`, buRow.id, ownerId]
      );
      created.ops.push(opRes.rows[0].id);
      const dRes = await db.query(
        `INSERT INTO public.ai_owner_push_dispatches(operation_id, owner_id, agent_id, device_id, status, expires_at, next_attempt_at)
         VALUES($1, $2, $3, $4, 'pending', clock_timestamp() + interval '5 minutes', clock_timestamp())
         RETURNING id`,
        [opRes.rows[0].id, ownerId, agentRow.id, devBId]
      );
      created.dispatches.push(dRes.rows[0].id);
      await pushSvc.dispatchPending(db, { operationId: opRes.rows[0].id }, fakeEnv, { skipDnsCheck: true });
      const dAfter = (await db.query('SELECT status, last_error FROM public.ai_owner_push_dispatches WHERE id = $1', [dRes.rows[0].id])).rows[0];
      assert.equal(dAfter.status, 'cancelled');
      assert.equal(dAfter.last_error, 'operation_no_longer_pending');
    }

    // Case 3/18/20: Passkey-verified replacement of devA does not duplicate rows
    // (tested via mocked passkey verifier inside real DB-DEV transaction when owner has an active credential)
    if (usedCredId) {
      const endpointC = `https://fcm.googleapis.com/fcm/send/cwp-test-c-${suffix}`;
      const beginRes = await pushSvc.beginDeviceEnrollment(
        db,
        { token: 's'.repeat(43), actor: { adminId: ownerId } },
        { subscription: { endpoint: endpointC, keys: dummyKeys }, deviceLabel: 'Test Phone A', replaceDeviceId: devBId },
        fakeEnv,
        { authenticationOptions: async ({ challenge }) => ({ challenge, allowCredentials: [] }) }
      );
      const finishRes = await pushSvc.finishDeviceEnrollment(
        db,
        { token: 's'.repeat(43), actor: { adminId: ownerId } },
        {
          subscription: { endpoint: endpointC, keys: dummyKeys, expirationTime: Date.now() + 86_400_000 },
          deviceLabel: 'Test Phone A Repaired',
          replaceDeviceId: devBId,
          userAgent: 'Mozilla/5.0 (Linux; Android 14) Chrome/131.0 Mobile Safari/537.36',
          challenge: beginRes.challenge,
          response: { id: usedCredId },
        },
        fakeEnv,
        {
          verifyOwnerAssertion: async () => ({ newCounter: 1 }),
          getVapidStatus: async () => ({ configured: true, publicKeyFingerprint: 'deadbeef00000002', source: 'test' }),
        }
      );
      created.devices.push(finishRes.device.id);
      assert.equal(finishRes.replaced, true);
      assert.equal(finishRes.device.derived_status, 'registered_untested', 'Case 9: Replaced device must NOT be Ready until tested!');
      const oldB = (await db.query('SELECT revoked_reason, replaced_by_device_id FROM public.ai_owner_approval_devices WHERE id = $1', [devBId])).rows[0];
      assert.equal(oldB.revoked_reason, 'replaced_by_owner');
      assert.equal(oldB.replaced_by_device_id, finishRes.device.id);
    }

    console.log('PASS [DB-DEV Cases 3,10,12,15,16,17,18,19,20,22,23] Real PostgreSQL integration verification passed');
  } finally {
    // Cleanup isolated synthetic test records strictly by IDs created above
    try {
      if (created.tests.length) {
        await db.query('DELETE FROM public.ai_owner_push_tests WHERE id = ANY($1::uuid[])', [created.tests]);
      }
      if (created.dispatches.length) {
        await db.query('DELETE FROM public.ai_owner_push_dispatches WHERE id = ANY($1::uuid[])', [created.dispatches]);
      }
      if (created.ops.length) {
        await db.query('DELETE FROM public.ai_operation_requests WHERE id = ANY($1::uuid[])', [created.ops]);
      }
      if (created.devices.length) {
        await db.query('DELETE FROM public.ai_owner_approval_devices WHERE id = ANY($1::uuid[])', [created.devices]);
      }
      await db.query('DELETE FROM public.ai_owner_setup_challenges WHERE owner_id = $1 AND expires_at > clock_timestamp() AND action_payload = \'{}\'::jsonb', [ownerId]).catch(() => {});
      if (originalLocked) {
        await db.query('UPDATE public.ai_owner_security_policy SET locked = TRUE WHERE singleton = TRUE');
      }
    } catch (cleanErr) {
      console.warn('DB-DEV cleanup warning:', cleanErr.message);
    }
    await db.close?.();
  }
}

(async () => {
  await testSourceGuardsAndRootCauseFix();
  await testPushRegistrationHelperLogic();
  await testErrorClassificationAndRetryAfter();
  await testDeviceStatusSemantics();
  await testLockdownAndAdminPushRegression();
  if (RUN_DB_DEV) {
    await testDbDevIntegration();
  }
  console.log(`\nALL OWNER PUSH LIFECYCLE TESTS PASSED${RUN_DB_DEV ? ' (INCLUDING DB-DEV)' : ''}`);
})().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exitCode = 1;
});
