'use strict';

/**
 * Comprehensive P0–P5 Adversarial Security Test Suite for CWP MCP Owner Authorization.
 * Tests all security boundaries without touching production.
 */

const assert = require('node:assert/strict');
const { classifyAction, classifyBatch, isProhibitedRequest, RISK_TIERS } = require('../services/aiRiskClassifier');
const { eligible, TTL_MINUTES, MAX_ACTIONS, STATUS_CODES } = require('../services/aiTrustedSessionPolicy');
const { tryConsumeInTransaction } = require('../services/aiTrustedSessionService');
const { validatePushEndpoint, buildGenericApprovalPayload } = require('../services/aiOwnerPushService');
const { computeBatchManifest } = require('../services/aiBatchApprovalService');
const { createAiOwnerSecurityService } = require('../services/aiOwnerSecurityService');
const { actionDigest } = require('../services/aiApprovalPolicy');
const { handleMcp } = require('../routes/v1/aiMcpGateway');
const http = require('node:http');

const OWNER = '80000000-0000-4000-8000-000000000001';
const UNIT = '80000000-0000-4000-8000-000000000002';
const AGENT = '80000000-0000-4000-8000-000000000003';
const OP1 = '80000000-0000-4000-8000-000000000011';
const OP2 = '80000000-0000-4000-8000-000000000012';
const GRANT = '80000000-0000-4000-8000-000000000099';
const TS_ID = '80000000-0000-4000-8000-000000000088';

async function testRiskClassifier() {
  // R0 read-only
  assert.equal(classifyAction({ capability: 'crm.records.count' }).tier, RISK_TIERS.R0);
  assert.equal(classifyAction({ capability: 'bi.finance.read' }).tier, RISK_TIERS.R0);
  assert.equal(classifyAction({ capability: 'crm.records.count' }).requiresMutationAuth, false);

  // R1 append-only notes on active customer
  const r1Action = {
    kind: 'crm.customers.update',
    before: { isActive: true, notes: 'Called once' },
    target: { customerId: OP1, notes: 'Called once\nWill call tomorrow' },
    risk: 'R0', // spoofed client risk must be ignored!
  };
  const r1 = classifyAction({ capability: 'crm.customers.update', action: r1Action });
  assert.equal(r1.tier, RISK_TIERS.R1);
  assert.equal(r1.trustedSessionEligible, true);

  // R2 notes overwrite (not append-only)
  const overwrite = classifyAction({
    capability: 'crm.customers.update',
    action: {
      kind: 'crm.customers.update',
      before: { isActive: true, notes: 'Important history' },
      target: { customerId: OP1, notes: 'Wiped history' },
    },
  });
  assert.equal(overwrite.tier, RISK_TIERS.R2);
  assert.equal(overwrite.trustedSessionEligible, false);

  // R2 identity/contact field mixed with notes
  const mixed = classifyAction({
    capability: 'crm.customers.update',
    action: {
      kind: 'crm.customers.update',
      before: { isActive: true, notes: 'Old' },
      target: { customerId: OP1, notes: 'Old\nNew', phone: '9876543210' },
    },
  });
  assert.equal(mixed.tier, RISK_TIERS.R2);
  assert.equal(mixed.trustedSessionEligible, false);

  // R2 create & convert
  assert.equal(classifyAction({ capability: 'crm.customers.create' }).tier, RISK_TIERS.R2);
  assert.equal(classifyAction({ capability: 'crm.leads.convert' }).tier, RISK_TIERS.R2);
  assert.equal(classifyAction({ capability: 'crm.leads.convert' }).batchEligible, false);

  // R3 sensitive financial / lifecycle / communication
  assert.equal(classifyAction({ capability: 'comm.whatsapp.dispatch' }).tier, RISK_TIERS.R3);
  assert.equal(classifyAction({ capability: 'finance.payment.record' }).tier, RISK_TIERS.R3);
  assert.equal(classifyAction({ capability: 'crm.customers.deactivate' }).tier, RISK_TIERS.R3);
  assert.equal(classifyAction({ capability: 'crm.customers.update', action: { kind: 'crm.customers.update', before: { isActive: true }, target: { customerId: OP1, isActive: false } } }).tier, RISK_TIERS.R3);

  // R4 prohibited actions
  for (const cap of ['crm.customers.delete', 'db.sql.execute', 'security.controls.disable', 'audit.logs.delete', 'system.shell.execute', 'unknown.arbitrary.tool']) {
    const cls = classifyAction({ capability: cap });
    assert.equal(cls.tier, RISK_TIERS.R4, `Expected ${cap} to be R4`);
    assert.equal(cls.prohibited, true, `Expected ${cap} to be prohibited`);
  }
  assert.equal(isProhibitedRequest(null, 'delete_customer_permanently'), true);
  assert.equal(isProhibitedRequest(null, 'execute_raw_sql'), true);
  console.log('PASS P0 risk classifier (R0–R4, spoof immunity, mixed-field escalation)');
}

async function testTrustedSessionEnforcement() {
  assert.equal(TTL_MINUTES, 30);
  assert.equal(MAX_ACTIONS, 15);
  const { PROFILES, resolveDelegationProfile } = require('../services/aiTrustedSessionPolicy');
  assert.equal(PROFILES.strict.ttlMinutes, 10);
  assert.equal(PROFILES.strict.maxOperations, 5);
  assert.equal(resolveDelegationProfile({ AI_DELEGATION_PROFILE: 'strict' }).id, 'strict');
  assert.equal(resolveDelegationProfile({ AI_DELEGATION_PROFILE: 'balanced' }).id, 'balanced');
  const validAction = {
    kind: 'crm.customers.update',
    before: { isActive: true, notes: 'Prior' },
    target: { customerId: OP1, notes: 'Prior\nFollow-up tomorrow' },
  };
  assert.equal(eligible(validAction), true);
  assert.equal(eligible({ ...validAction, target: { customerId: OP1, notes: 'Prior\n' } }), false); // empty append

  // Disabled by default when flag missing
  const off = await tryConsumeInTransaction({ query: async () => { throw new Error('must not query'); } }, {
    ownerId: OWNER, agentId: AGENT, businessUnitId: UNIT, operationId: OP1,
    capability: 'crm.customers.update', action: validAction, digest: actionDigest(validAction), securityEpoch: 1,
  }, {});
  assert.equal(off.consumed, false);
  assert.equal(off.statusCode, STATUS_CODES.APPROVAL_REQUIRED);

  const envOn = { AI_TRUSTED_SESSIONS_ENABLED: 'true' };

  function makeTsClient({ consumed = 0, expired = false, revokedAt = null, epoch = 1, grantId = GRANT, grantRevokedAt = null, grantExpired = false, clientRevokedAt = null, agentStatus = 'active', capList = ['crm.customers.update'] }) {
    let count = consumed;
    return {
      query: async (sql) => {
        if (sql.includes('FROM public.platform_security_state')) {
          return { rows: [{ lockdown_active: false }] };
        }
        if (sql.includes('FROM public.ai_trusted_session_usage')) {
          return { rows: [] };
        }
        if (sql.includes('FROM public.ai_trusted_sessions s')) {
          return {
            rows: [{
              id: TS_ID, oauth_grant_id: grantId, security_epoch: epoch, policy_version: require('../services/aiRiskClassifier').POLICY_VERSION,
              allowed_scopes: capList, expires_at: new Date(Date.now() + 60000).toISOString(),
              max_operations: 5, consumed_operations: count, revoked_at: revokedAt,
              is_expired: expired, credential_revoked_at: null,
              grant_revoked_at: grantRevokedAt, grant_expired: grantExpired, grant_epoch: epoch,
              client_revoked_at: clientRevokedAt,
              agent_status: agentStatus, agent_verified: true, agent_scopes: capList,
              owner_active: true, owner_role: 'superadmin',
            }],
          };
        }
        if (sql.startsWith('UPDATE public.ai_trusted_sessions')) {
          if (count >= 5) return { rows: [] };
          count++;
          return { rows: [{ id: TS_ID, consumed_operations: count, max_operations: 5, expires_at: new Date(Date.now() + 60000).toISOString() }] };
        }
        if (sql.includes('INSERT INTO public.ai_trusted_session_usage') || sql.includes('INSERT INTO public.ai_owner_security_events')) {
          return { rows: [] };
        }
        throw new Error('Unexpected SQL: ' + sql);
      },
    };
  }

  // Expired session rejected
  const exp = await tryConsumeInTransaction(makeTsClient({ expired: true }), {
    ownerId: OWNER, agentId: AGENT, businessUnitId: UNIT, oauthGrantId: GRANT, operationId: OP1,
    capability: 'crm.customers.update', action: validAction, digest: actionDigest(validAction), securityEpoch: 1,
  }, envOn);
  assert.equal(exp.consumed, false);
  assert.equal(exp.statusCode, STATUS_CODES.EXPIRED);

  // Revoked session / epoch mismatch / grant mismatch rejected
  const rev = await tryConsumeInTransaction(makeTsClient({ epoch: 0 }), {
    ownerId: OWNER, agentId: AGENT, businessUnitId: UNIT, oauthGrantId: GRANT, operationId: OP1,
    capability: 'crm.customers.update', action: validAction, digest: actionDigest(validAction), securityEpoch: 1,
  }, envOn);
  assert.equal(rev.consumed, false);
  assert.equal(rev.statusCode, STATUS_CODES.REVOKED);

  const wrongGrant = await tryConsumeInTransaction(makeTsClient({ grantId: '80000000-0000-4000-8000-000000000077' }), {
    ownerId: OWNER, agentId: AGENT, businessUnitId: UNIT, oauthGrantId: GRANT, operationId: OP1,
    capability: 'crm.customers.update', action: validAction, digest: actionDigest(validAction), securityEpoch: 1,
  }, envOn);
  assert.equal(wrongGrant.consumed, false);
  assert.equal(wrongGrant.statusCode, STATUS_CODES.REVOKED);

  // 5th succeeds, 6th hits limit_reached
  const c5 = makeTsClient({ consumed: 4 });
  const ok5 = await tryConsumeInTransaction(c5, {
    ownerId: OWNER, agentId: AGENT, businessUnitId: UNIT, oauthGrantId: GRANT, operationId: OP1,
    capability: 'crm.customers.update', action: validAction, digest: actionDigest(validAction), securityEpoch: 1,
  }, envOn);
  assert.equal(ok5.consumed, true);
  assert.equal(ok5.remainingOperations, 0);

  const blocked6 = await tryConsumeInTransaction(c5, {
    ownerId: OWNER, agentId: AGENT, businessUnitId: UNIT, oauthGrantId: GRANT, operationId: OP2,
    capability: 'crm.customers.update', action: validAction, digest: actionDigest(validAction), securityEpoch: 1,
  }, envOn);
  assert.equal(blocked6.consumed, false);
  assert.equal(blocked6.statusCode, STATUS_CODES.LIMIT_REACHED);

  console.log('PASS P1 trusted-session enforcement (disabled-by-default, expired, epoch/grant revoked, 5-op cap)');
}

async function testOwnerPushSecurity() {
  // SSRF endpoint rejections
  for (const bad of [
    'http://fcm.googleapis.com/fcm/send/abc',
    'https://127.0.0.1/push',
    'https://localhost/push',
    'https://169.254.169.254/latest/meta-data',
    'https://10.0.0.5/internal',
    'https://evil.example.com/hook',
    'https://user:pass@fcm.googleapis.com/fcm/send/abc',
    'https://fcm.googleapis.com/fcm/send/abc#frag',
  ]) {
    assert.throws(() => validatePushEndpoint(bad, {}), /endpoint/i, `Should reject SSRF endpoint: ${bad}`);
  }
  // Valid browser push providers accepted
  for (const good of [
    'https://fcm.googleapis.com/fcm/send/dQw4w9WgXcQ',
    'https://updates.push.services.mozilla.com/wpush/v2/abc',
    'https://web.push.apple.com/QAbCdEfGh',
    'https://wns2-bn3p.notify.windows.com/w/?token=xyz',
  ]) {
    assert.ok(validatePushEndpoint(good, {}).endpoint.startsWith('https://'));
  }

  // Generic lock-screen payload leaks zero sensitive info
  const payload = buildGenericApprovalPayload(OP1);
  assert.equal(payload.title, 'CWP — Owner approval required');
  assert.equal(payload.body, 'A business action is awaiting your review.');
  assert.equal(payload.url, `/admin/approve/${OP1}`);
  const serialized = JSON.stringify(payload);
  assert.ok(!serialized.includes('phone') && !serialized.includes('token') && !serialized.includes('amount'));
  console.log('PASS P2 owner push SSRF validation & generic lock-screen payload hygiene');
}

async function testBatchIntegrity() {
  const baseItems = [
    { operationId: OP1, capabilityKey: 'crm.customers.update', actionDigest: 'a'.repeat(64), riskTier: 'R1' },
    { operationId: OP2, capabilityKey: 'crm.customers.create', actionDigest: 'b'.repeat(64), riskTier: 'R2' },
  ];
  const m1 = computeBatchManifest({ ownerId: OWNER, agentId: AGENT, businessUnitId: UNIT, executionMode: 'atomic', items: baseItems });
  const mReordered = computeBatchManifest({ ownerId: OWNER, agentId: AGENT, businessUnitId: UNIT, executionMode: 'atomic', items: [...baseItems].reverse() });
  const mAdded = computeBatchManifest({ ownerId: OWNER, agentId: AGENT, businessUnitId: UNIT, executionMode: 'atomic', items: [...baseItems, { operationId: GRANT, capabilityKey: 'crm.leads.create', actionDigest: 'c'.repeat(64), riskTier: 'R2' }] });
  assert.notEqual(m1.digest, mReordered.digest, 'Reordering items must change batch digest');
  assert.notEqual(m1.digest, mAdded.digest, 'Adding item must change batch digest');

  // Effective risk escalation
  assert.equal(classifyBatch([{ capability: 'crm.customers.update', classification: classifyAction({ capability: 'crm.customers.update', action: { kind: 'crm.customers.update', before: { isActive: true }, target: { customerId: OP1, notes: 'hi' } } }) }, { capability: 'crm.customers.create' }]).tier, RISK_TIERS.R2);
  // R4 & lead conversion rejected in batches
  assert.equal(classifyBatch([{ capability: 'crm.customers.delete' }]).batchAllowed, false);
  assert.equal(classifyBatch([{ capability: 'crm.leads.convert' }]).batchAllowed, false);
  console.log('PASS P3 batch manifest integrity, tamper detection, and risk escalation');
}

async function testLockdownCascade() {
  const touched = [];
  const client = {
    query: async (sql, params) => {
      if (sql.includes('UPDATE public.ai_owner_security_policy')) {
        touched.push('policy_locked');
        return { rows: [{ locked: true, security_epoch: 9, updated_at: new Date().toISOString() }] };
      }
      if (sql.startsWith('SELECT to_regclass')) {
        touched.push(params[0]);
        return { rows: [{ tbl: params[0] }] };
      }
      if (sql.startsWith('UPDATE public.')) {
        return { rowCount: 1, rows: [] };
      }
      if (sql.includes('INSERT INTO public.ai_owner_security_events')) {
        touched.push('security_event');
        return { rows: [] };
      }
      throw new Error('Unexpected SQL: ' + sql);
    },
  };
  const svc = createAiOwnerSecurityService({ withTransaction: async (fn) => fn(client) });
  const res = await svc.lockdown(OWNER);
  assert.equal(res.locked, true);
  assert.equal(res.executionEnabled, false);
  assert.equal(res.trustedSessionsEnabled, false);
  assert.equal(res.batchApprovalEnabled, false);
  for (const tbl of ['public.ai_agent_read_tokens', 'public.ai_oauth_grants', 'public.ai_oauth_refresh_tokens', 'public.ai_trusted_sessions', 'public.ai_owner_challenges', 'public.ai_owner_approvals', 'public.ai_owner_push_dispatches', 'public.ai_action_batches']) {
    assert.ok(touched.includes(tbl), `Lockdown must cascade to ${tbl}`);
  }
  console.log('PASS P4 transactional cascading emergency lockdown');
}

async function testMcpR4Rejection() {
  const token = 'A'.repeat(43);
  const server = http.createServer((req, res) =>
    handleMcp(req, res, {}, { AI_READ_GATEWAY_ENABLED: 'true' }, null, null, null, async () => ({
      scopes: ['crm.records.count'],
      profile: { id: 'cwp_test' },
    }))
  );
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}`;
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'delete_customer_permanently', arguments: { customerCode: 'CUST-053' } } }),
    });
    const json = await res.json();
    assert.equal(json.result?.isError, true);
    assert.ok(json.result.content[0].text.includes('prohibited_action_denied'));
    assert.ok(json.result.content[0].text.includes('R4'));
    console.log('PASS P0/P5 MCP boundary rejects R4 permanent customer deletion');
  } finally {
    await new Promise((r) => server.close(r));
  }
}

(async () => {
  await testRiskClassifier();
  await testTrustedSessionEnforcement();
  await testOwnerPushSecurity();
  await testBatchIntegrity();
  await testLockdownCascade();
  await testMcpR4Rejection();
  console.log('\nALL P0–P5 ADVERSARIAL UNIT & BOUNDARY TESTS PASSED');
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
