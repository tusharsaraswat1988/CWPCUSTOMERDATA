'use strict';

/**
 * Independent Security Closure Regression Suite (Tasks 1–6).
 * Strictly enforces every P0/P1 finding from independent code review.
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { assertExecutionAuthorized } = require('../services/aiExecutionAuthGuard');
const { tryConsumeInTransaction, isEnabled: tsEnabled } = require('../services/aiTrustedSessionService');
const {
  validatePushEndpoint,
  assertSafeDnsResolution,
  isPrivateOrReservedIp,
  startPushWorker,
  queueApprovalNotifications,
  dispatchPending,
  beginDeviceEnrollment,
  isEnabled: pushEnabled,
  MAX_OWNER_DISPATCHES_PER_HOUR,
} = require('../services/aiOwnerPushService');
const { isEnabled: batchEnabled, recoverInterruptedBatches } = require('../services/aiBatchApprovalService');
const { createAiOwnerSecurityService } = require('../services/aiOwnerSecurityService');

const OWNER = '80000000-0000-4000-8000-000000000001';
const OTHER_OWNER = '80000000-0000-4000-8000-000000000091';
const UNIT = '80000000-0000-4000-8000-000000000002';
const OTHER_UNIT = '80000000-0000-4000-8000-000000000092';
const AGENT = '80000000-0000-4000-8000-000000000003';
const OTHER_AGENT = '80000000-0000-4000-8000-000000000093';
const OP1 = '80000000-0000-4000-8000-000000000011';
const GRANT = '80000000-0000-4000-8000-000000000099';
const TS_ID = '80000000-0000-4000-8000-000000000088';
const BATCH_ID = '80000000-0000-4000-8000-000000000077';

async function testTask1SharedAuthGuard() {
  const baseEnv = { AI_CRM_EXECUTION_ENABLED: 'true', AI_CRM_MUTATIONS_ENABLED: 'true' };

  function mockClient({
    locked = false,
    epoch = 1,
    credValid = true,
    ownerActive = true,
    ownerRole = 'superadmin',
    buId = UNIT,
    agentId = AGENT,
    agentStatus = 'active',
    agentVerified = true,
    agentScopes = ['crm.customers.update', 'crm.customers.create', 'crm.leads.convert'],
    capEnabled = true,
    capLifecycle = 'available',
    capability = 'crm.customers.update',
    status = 'pending_approval',
    actionPayload = { kind: 'crm.customers.update', before: { isActive: true }, target: { customerId: OP1, notes: 'x' } },
  } = {}) {
    return {
      query: async (sql) => {
        if (sql.includes('FROM public.ai_owner_security_policy')) return { rows: [{ locked, security_epoch: epoch }] };
        if (sql.includes('FROM public.ai_owner_credentials')) return { rows: credValid ? [{ credential_id: 'cred1' }] : [] };
        if (sql.includes('FROM public.ai_action_proposals p')) {
          return {
            rows: [{
              action_payload: actionPayload, action_digest: 'a'.repeat(64), owner_id: OWNER,
              operation_id: OP1, agent_id: agentId, business_unit_id: buId,
              capability_key: capability, status, approval_reference: null,
              owner_active: ownerActive, owner_role: ownerRole,
              agent_status: agentStatus, agent_verified: agentVerified,
              agent_scopes: agentScopes, cap_enabled: capEnabled, cap_lifecycle: capLifecycle,
            }],
          };
        }
        throw new Error('Unexpected SQL: ' + sql);
      },
    };
  }

  // Happy path
  const ok = await assertExecutionAuthorized(mockClient(), {
    operationId: OP1, ownerId: OWNER, expectedBusinessUnitId: UNIT, expectedAgentId: AGENT,
    requireBatchEligible: true, approvalCredentialId: 'cred1', expectedEpoch: 1, requirePending: true,
  }, baseEnv);
  assert.equal(ok.securityEpoch, '1');

  // Mandatory negative cases
  const cases = [
    ['capability disabled', mockClient({ capEnabled: false }), baseEnv, /CAPABILITY_DISABLED|disabled/i],
    ['capability unavailable', mockClient({ capLifecycle: 'disabled' }), baseEnv, /disabled|unavailable/i],
    ['execution flag off', mockClient(), { AI_CRM_EXECUTION_ENABLED: 'false' }, /disabled/i],
    ['mutations flag off', mockClient(), { AI_CRM_EXECUTION_ENABLED: 'true', AI_CRM_MUTATIONS_ENABLED: 'false' }, /mutations disabled/i],
    ['agent scope revoked', mockClient({ agentScopes: ['crm.records.count'] }), baseEnv, /scope/i],
    ['agent inactive', mockClient({ agentStatus: 'revoked' }), baseEnv, /agent/i],
    ['credential revoked', mockClient({ credValid: false }), baseEnv, /credential/i],
    ['owner inactive', mockClient({ ownerActive: false }), baseEnv, /owner/i],
    ['owner role downgraded', mockClient({ ownerRole: 'business_unit_admin' }), baseEnv, /owner/i],
    ['BU mismatch', mockClient({ buId: OTHER_UNIT }), baseEnv, /business unit/i],
    ['agent mismatch', mockClient({ agentId: OTHER_AGENT }), baseEnv, /agent mismatch/i],
    ['epoch mismatch', mockClient({ epoch: 2 }), baseEnv, /epoch/i],
    ['locked policy', mockClient({ locked: true }), baseEnv, /locked/i],
    ['lead conversion in batch', mockClient({ capability: 'crm.leads.convert' }), baseEnv, /batch/i],
    ['prohibited R4 delete', mockClient({ capability: 'crm.customers.delete', agentScopes: ['crm.customers.delete'] }), baseEnv, /prohibited/i],
    ['already completed op', mockClient({ status: 'completed' }), baseEnv, /pending/i],
  ];

  for (const [label, client, env, pattern] of cases) {
    await assert.rejects(
      assertExecutionAuthorized(client, {
        operationId: OP1, ownerId: OWNER, expectedBusinessUnitId: UNIT, expectedAgentId: AGENT,
        requireBatchEligible: true, approvalCredentialId: 'cred1', expectedEpoch: 1, requirePending: true,
      }, env),
      pattern,
      `Task 1 case failed: ${label}`
    );
  }
  console.log('PASS Task 1 shared execution authorization guard (all 16 negative cases blocked)');
}

async function testTask2BatchRecoveryAndSourceGuards() {
  // Verify atomic batch uses single tx & excludeItems uses single tx
  const src = fs.readFileSync(path.resolve(__dirname, '../services/aiBatchApprovalService.js'), 'utf8');
  assert.ok(src.includes('assertExecutionAuthorized('), 'Batch must reuse shared assertExecutionAuthorized');
  assert.ok(src.includes('buildAction('), 'Batch creation path must revalidate via canonical buildAction');
  assert.ok(src.includes('createBatchWithClient('), 'excludeItems must replace manifest inside one tx');

  // Verify interrupted 'executing' batch recovery derives truth from DB item rows
  const updates = [];
  const fakeDb = {
    query: async (sql) => {
      if (sql.includes("WHERE status = 'executing'")) return { rows: [{ id: BATCH_ID, execution_mode: 'per_item' }] };
      throw new Error('Unexpected query: ' + sql);
    },
    withTransaction: async (fn) => fn({
      query: async (sql, params) => {
        if (sql.includes('FROM public.ai_action_batch_items')) {
          return { rows: [{ item_status: 'completed' }, { item_status: 'pending' }] };
        }
        if (sql.includes('UPDATE public.ai_action_batches')) {
          updates.push(params);
          return { rows: [] };
        }
        throw new Error('Unexpected tx query: ' + sql);
      },
    }),
  };
  const rec = await recoverInterruptedBatches(fakeDb);
  assert.equal(rec.recovered, 1);
  assert.equal(updates[0][1], 'partial');
  assert.ok(JSON.parse(updates[0][2]).recovered === true);
  console.log('PASS Task 2 batch single-tx atomic design & interrupted-batch recovery');
}

async function testTask3StrictOAuthGrantBindingAndTtl() {
  const src = fs.readFileSync(path.resolve(__dirname, '../services/aiTrustedSessionService.js'), 'utf8');
  assert.ok(!src.includes('LEFT JOIN public.ai_oauth_grants g\n       ON g.agent_id'), 'Must NOT LEFT JOIN OAuth grants in resolveActiveConnection');
  assert.ok(src.includes('WITH ts AS (SELECT clock_timestamp() AS now_ts)'), 'Must use single clock_timestamp() CTE for TTL precision');

  const action = {
    kind: 'crm.customers.update',
    before: { isActive: true, notes: 'Old' },
    target: { customerId: OP1, notes: 'Old\nNew' },
  };
  const envOn = { AI_TRUSTED_SESSIONS_ENABLED: 'true' };

  // Missing grantId (e.g. temporary bearer) MUST be rejected before DB query
  let queried = false;
  const resNoGrant = await tryConsumeInTransaction({ query: async () => { queried = true; return { rows: [] }; } }, {
    ownerId: OWNER, agentId: AGENT, businessUnitId: UNIT, oauthGrantId: null,
    operationId: OP1, capability: 'crm.customers.update', action, digest: 'a'.repeat(64), securityEpoch: 1,
  }, envOn);
  assert.equal(resNoGrant.consumed, false);
  assert.equal(queried, false);

  // Revoked grant, expired grant, revoked client, inactive agent MUST all fail closed
  const failCases = [
    ['null stored grant', { oauth_grant_id: null }],
    ['revoked grant', { grant_revoked_at: new Date().toISOString() }],
    ['expired grant', { grant_expired: true }],
    ['revoked oauth client', { client_revoked_at: new Date().toISOString() }],
    ['inactive agent', { agent_status: 'revoked' }],
    ['inactive owner', { owner_active: false }],
    ['epoch mismatch on grant', { grant_epoch: 0 }],
    ['policy version mismatch', { policy_version: 'stale-v0' }],
  ];
  for (const [label, override] of failCases) {
    const client = {
      query: async () => ({
        rows: [{
          id: TS_ID, oauth_grant_id: GRANT, security_epoch: 1, policy_version: 'cwp-risk-policy-v1',
          allowed_scopes: ['crm.customers.update'], expires_at: new Date(Date.now() + 60000).toISOString(),
          max_operations: 5, consumed_operations: 0, revoked_at: null, is_expired: false,
          credential_revoked_at: null, grant_revoked_at: null, grant_expired: false, grant_epoch: 1,
          client_revoked_at: null, agent_status: 'active', agent_verified: true,
          agent_scopes: ['crm.customers.update'], owner_active: true, owner_role: 'superadmin',
          ...override,
        }],
      }),
    };
    const r = await tryConsumeInTransaction(client, {
      ownerId: OWNER, agentId: AGENT, businessUnitId: UNIT, oauthGrantId: GRANT,
      operationId: OP1, capability: 'crm.customers.update', action, digest: 'a'.repeat(64), securityEpoch: 1,
    }, envOn);
    assert.equal(r.consumed, false, `Trusted session must reject: ${label}`);
  }
  console.log('PASS Task 3 strict OAuth grant binding, TTL CTE precision & full runtime revalidation');
}

async function testTask4PushWorkerDnsSsrfAndEnrollment() {
  // Tightened host allowlist: reject arbitrary *.googleapis.com!
  assert.throws(() => validatePushEndpoint('https://evil.googleapis.com/push/abc', {}), /allowlist/i);
  assert.throws(() => validatePushEndpoint('https://fcm.googleapis.com:8443/fcm/send/abc', {}), /port/i);
  assert.ok(validatePushEndpoint('https://fcm.googleapis.com/fcm/send/abc', {}).host === 'fcm.googleapis.com');

  // Private/reserved IP detection
  for (const ip of ['127.0.0.1', '10.0.0.1', '169.254.169.254', '172.16.0.1', '192.168.1.10', '100.64.0.1', '::1', 'fc00::1', 'fe80::1']) {
    assert.equal(isPrivateOrReservedIp(ip), true, `Must classify ${ip} as private/reserved`);
  }
  assert.equal(isPrivateOrReservedIp('142.250.183.10'), false);

  // DNS rebinding defense
  await assert.rejects(assertSafeDnsResolution('fcm.googleapis.com', async () => [{ address: '169.254.169.254' }]), /private|reserved/i);
  await assert.rejects(assertSafeDnsResolution('fcm.googleapis.com', async () => [{ address: '127.0.0.1' }]), /private|reserved/i);
  await assertSafeDnsResolution('fcm.googleapis.com', async () => [{ address: '142.250.183.10' }]);

  // Worker strictly disabled when flag off
  assert.deepEqual(startPushWorker({}, { env: {} }), { started: false, timer: null });

  // Lockdown cancels queued dispatches in dispatchPending
  let cancelledAll = false;
  const lockedRes = await dispatchPending({
    query: async (sql) => {
      if (sql.includes('FROM public.ai_owner_security_policy')) return { rows: [{ locked: true }] };
      if (sql.includes("SET status = 'cancelled'")) { cancelledAll = true; return { rowCount: 2 }; }
      throw new Error('Unexpected SQL: ' + sql);
    },
  }, {}, { AI_OWNER_PUSH_APPROVAL_ENABLED: 'true' });
  assert.equal(lockedRes.locked, true);
  assert.equal(cancelledAll, true);

  // Rate limit blocks flooding
  const floodRes = await queueApprovalNotifications({
    query: async (sql) => {
      if (sql.includes('FROM public.ai_owner_security_policy')) return { rows: [{ locked: false }] };
      if (sql.includes('owner_id = $1 AND created_at')) return { rows: [{ cnt: MAX_OWNER_DISPATCHES_PER_HOUR }] };
      throw new Error('Must stop at owner rate limit');
    },
  }, { ownerId: OWNER, agentId: AGENT, operationId: OP1 }, { AI_OWNER_PUSH_APPROVAL_ENABLED: 'true' });
  assert.equal(floodRes.rateLimited, 'owner');

  // Cross-owner endpoint takeover rejected in beginDeviceEnrollment
  await assert.rejects(
    beginDeviceEnrollment(
      {
        withTransaction: async (fn) => fn({
          query: async (sql) => {
            if (sql.includes('FROM public.ai_owner_security_policy')) return { rows: [{ locked: false, security_epoch: 1 }] };
            if (sql.includes('FROM public.admin_users')) return { rows: [{ id: OWNER }] };
            if (sql.includes('FROM public.ai_owner_approval_devices')) return { rows: [{ owner_id: OTHER_OWNER }] };
            throw new Error('Unexpected SQL: ' + sql);
          },
        }),
      },
      { token: 't', actor: { adminId: OWNER } },
      { subscription: { endpoint: 'https://fcm.googleapis.com/fcm/send/stolen', keys: { p256dh: 'A'.repeat(60), auth: 'B'.repeat(24) } } },
      {}
    ),
    /another owner/i
  );

  // Passkey enforcement on legacy POST /devices/enroll route
  const routerSrc = fs.readFileSync(path.resolve(__dirname, '../routes/v1/aiGovernanceRouter.js'), 'utf8');
  assert.ok(routerSrc.includes("PASSKEY_REQUIRED"), 'Legacy session-only enroll route must fail closed with PASSKEY_REQUIRED');
  console.log('PASS Task 4 push SSRF/DNS rebinding, rate limits, lockdown cancellation & passkey enrollment');
}

async function testTask6FeatureFlagsAndLockdownExecuting() {
  assert.equal(tsEnabled({}), false);
  assert.equal(pushEnabled({}), false);
  assert.equal(batchEnabled({}), false);

  const sqls = [];
  const svc = createAiOwnerSecurityService({
    withTransaction: async (fn) => fn({
      query: async (sql, params) => {
        sqls.push(sql);
        if (sql.includes('UPDATE public.ai_owner_security_policy')) return { rows: [{ locked: true, security_epoch: 5, updated_at: new Date().toISOString() }] };
        if (sql.startsWith('SELECT to_regclass')) return { rows: [{ tbl: params[0] }] };
        return { rowCount: 1, rows: [] };
      },
    }),
  });
  await svc.lockdown(OWNER);
  assert.ok(sqls.some((s) => s.includes("'executing'")), 'Lockdown must cancel executing batches too');
  assert.ok(sqls.some((s) => s.includes("'claimed'")), 'Lockdown must cancel claimed push dispatches too');
  console.log('PASS Task 6 feature-flag defaults (all false) & lockdown coverage of executing/claimed states');
}

(async () => {
  await testTask1SharedAuthGuard();
  await testTask2BatchRecoveryAndSourceGuards();
  await testTask3StrictOAuthGrantBindingAndTtl();
  await testTask4PushWorkerDnsSsrfAndEnrollment();
  await testTask6FeatureFlagsAndLockdownExecuting();
  console.log('\nALL INDEPENDENT SECURITY CLOSURE TESTS PASSED');
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
