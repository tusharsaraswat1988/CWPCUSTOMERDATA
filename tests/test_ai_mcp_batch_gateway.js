'use strict';

/**
 * CWP MCP Batch Approval Gateway — Comprehensive Unit, Adversarial & DB-DEV Integration Suite.
 *
 * Usage:
 *   node tests/test_ai_mcp_batch_gateway.js          # unit + HTTP MCP protocol + security boundaries
 *   node tests/test_ai_mcp_batch_gateway.js --db-dev # adds full live DB-DEV integration tests (rolls back/cleans up)
 */

const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const { randomUUID, createHash } = require('node:crypto');
const { handleMcp, allTools } = require('../routes/v1/aiMcpGateway');
const batchSvc = require('../services/aiBatchApprovalService');
const pushSvc = require('../services/aiOwnerPushService');
const { actionDigest } = require('../services/aiApprovalPolicy');
const { createAiOwnerSecurityService } = require('../services/aiOwnerSecurityService');

const RUN_DB_DEV = process.argv.includes('--db-dev');
const TEST_TOKEN = 'M'.repeat(43);

function makeRes() {
  const headers = {};
  return {
    headers,
    setHeader(k, v) { headers[k.toLowerCase()] = v; },
    getHeader(k) { return headers[k.toLowerCase()]; },
    writeHead(s, h = {}) { this.status = s; Object.entries(h).forEach(([k, v]) => { headers[k.toLowerCase()] = v; }); },
    end(b) { this.body = b ? JSON.parse(b) : undefined; },
  };
}

async function rpc(env, principal, method, params = {}, opts = {}) {
  const req = {
    method: opts.verb || 'POST',
    headers: { authorization: 'Bearer ' + (opts.token || TEST_TOKEN), 'content-type': 'application/json', ...(opts.headers || {}) },
    body: { jsonrpc: '2.0', id: 1, method, params },
  };
  if (opts.noAuth) delete req.headers.authorization;
  const res = makeRes();
  await handleMcp(req, res, opts.db || {}, env, undefined, undefined, undefined, async () => principal);
  return res;
}

async function testUnitAndDiscovery() {
  // 1. Feature-flag disabled: batch tools MUST NOT appear in tools/list and MUST reject invocation
  const envOff = { AI_READ_GATEWAY_ENABLED: 'true', AI_CRM_PROPOSALS_ENABLED: 'true', AI_CRM_MUTATIONS_ENABLED: 'true' };
  const listOff = allTools(envOff);
  assert.equal(listOff.some((t) => t.name === 'prepare_batch_approval'), false);
  assert.equal(listOff.some((t) => t.name === 'batch_approval_status'), false);
  assert.equal(listOff.some((t) => t.name === 'list_pending_batch_approvals'), false);

  const callOff = await rpc(envOff, { scopes: ['crm.customers.update'], profile: { id: 'p' } }, 'tools/call', {
    name: 'prepare_batch_approval',
    arguments: { requestId: randomUUID(), operations: [{ type: 'create_customer', name: 'Test', phone: '9876543210' }] },
  });
  assert.equal(callOff.body.error?.code, -32602);

  // 2. Feature-flag enabled: all 3 canonical batch tools exposed with strict schemas & annotations
  const envOn = { ...envOff, AI_BATCH_APPROVAL_ENABLED: 'true' };
  const listOn = allTools(envOn);
  const prepTool = listOn.find((t) => t.name === 'prepare_batch_approval');
  const statusTool = listOn.find((t) => t.name === 'batch_approval_status');
  const listTool = listOn.find((t) => t.name === 'list_pending_batch_approvals');
  assert.ok(prepTool, 'prepare_batch_approval must be listed');
  assert.ok(statusTool, 'batch_approval_status must be listed');
  assert.ok(listTool, 'list_pending_batch_approvals must be listed');
  assert.equal(prepTool.annotations.readOnlyHint, false);
  assert.equal(prepTool.annotations.idempotentHint, true);
  assert.equal(statusTool.annotations.readOnlyHint, true);
  assert.equal(listTool.annotations.readOnlyHint, true);
  assert.equal(prepTool.inputSchema.properties.operations.maxItems, 10);
  assert.ok(Array.isArray(prepTool.inputSchema.properties.operations.items.anyOf));
  assert.equal(prepTool.inputSchema.additionalProperties, false);

  // Verify no direct approve/execute/forge batch tool exists
  for (const forbidden of ['approve_batch', 'execute_batch', 'verify_batch', 'forge_batch_approval']) {
    assert.equal(listOn.some((t) => t.name === forbidden), false);
  }

  // 3. Read-only OAuth scope MUST be denied prepare_batch_approval with HTTP 403 insufficient_scope
  const deniedScope = await rpc(envOn, { scopes: ['crm.records.count'], profile: { id: 'p' } }, 'tools/call', {
    name: 'prepare_batch_approval',
    arguments: { requestId: randomUUID(), operations: [{ type: 'create_customer', name: 'Test', phone: '9876543210' }] },
  });
  assert.equal(deniedScope.status, 403);
  assert.equal(deniedScope.body.error, 'insufficient_scope');
  assert.match(deniedScope.headers['www-authenticate'], /insufficient_scope/);

  // 4. Strict discriminated-union validation tests
  const cid = randomUUID();
  const valid = batchSvc.validateMcpBatchInput({
    requestId: randomUUID(),
    executionMode: 'atomic',
    purpose: 'Update 2 customer notes',
    operations: [
      { type: 'create_customer', name: 'Asha', phone: '9876543210' },
      { type: 'update_customer', customerId: cid, notes: 'Follow up Monday' },
    ],
  });
  assert.equal(valid.operations.length, 2);
  assert.equal(valid.requestDigest.length, 64);

  // Reject R4 prohibited operation
  assert.throws(() => batchSvc.validateMcpBatchInput({
    requestId: randomUUID(),
    operations: [{ type: 'delete_customer_permanently', customerId: cid }],
  }), (err) => err.code === 'PROHIBITED_ACTION');

  // Reject arbitrary SQL / unsupported operation
  assert.throws(() => batchSvc.validateMcpBatchInput({
    requestId: randomUUID(),
    operations: [{ type: 'sql', query: 'DROP TABLE customers' }],
  }), (err) => err.code === 'PROHIBITED_ACTION' || err.code === 'UNSUPPORTED_BATCH_OPERATION');

  // Reject lead conversion / WhatsApp dispatch in batch
  for (const badType of ['convert_lead', 'whatsapp_dispatch', 'update_billing']) {
    assert.throws(() => batchSvc.validateMcpBatchInput({
      requestId: randomUUID(),
      operations: [{ type: badType, customerId: cid }],
    }), /not supported/i);
  }

  // Reject unknown/extra fields (e.g. arbitrary URL, script, spoofed risk)
  assert.throws(() => batchSvc.validateMcpBatchInput({
    requestId: randomUUID(),
    operations: [{ type: 'create_customer', name: 'A', phone: '9876543210', risk: 'R0', webhookUrl: 'https://evil.test' }],
  }), /unsupported field/i);

  // Reject conflicting updates targeting same customerId
  assert.throws(() => batchSvc.validateMcpBatchInput({
    requestId: randomUUID(),
    operations: [
      { type: 'update_customer', customerId: cid, notes: 'First' },
      { type: 'update_customer', customerId: cid, name: 'Second' },
    ],
  }), (err) => err.code === 'CONFLICTING_BATCH_TARGETS');

  // Reject duplicate create phone numbers within same batch
  assert.throws(() => batchSvc.validateMcpBatchInput({
    requestId: randomUUID(),
    operations: [
      { type: 'create_customer', name: 'One', phone: '9876543210' },
      { type: 'create_lead', name: 'Two', phone: '+91 9876543210' },
    ],
  }), (err) => err.code === 'CONFLICTING_BATCH_TARGETS');

  // Reject oversized batch (> 10)
  assert.throws(() => batchSvc.validateMcpBatchInput({
    requestId: randomUUID(),
    operations: Array.from({ length: 11 }, (_, i) => ({ type: 'create_lead', name: `Lead ${i}` })),
  }), (err) => err.code === 'INVALID_BATCH_SIZE');

  // 5. Consolidated batch push payload hygiene (zero PII/tokens/amounts, points to /admin/approve-batch/:id)
  const bid = randomUUID();
  const payload = pushSvc.buildBatchApprovalPayload(bid, 3);
  assert.equal(payload.title, 'CWP Approval Required');
  assert.equal(payload.body, 'Review 3 requested business updates.');
  assert.equal(payload.url, `/admin/approve-batch/${bid}`);
  assert.equal(payload.icon, pushSvc.NOTIFICATION_ICON_URL);
  assert.equal(payload.badge, pushSvc.NOTIFICATION_BADGE_URL);
  assert.equal(payload.eventType, 'OWNER_BATCH_APPROVAL_REQUIRED');
  const remPayload = pushSvc.buildBatchReminderPayload(bid, 3, 2);
  assert.equal(remPayload.isReminder, true);
  assert.equal(remPayload.reminderNumber, 2);
  assert.equal(remPayload.url, `/admin/approve-batch/${bid}`);

  console.log('PASS Unit: MCP batch discovery, flag gating, strict union schema, R4/conflict rejection, push hygiene');
}

async function runDbDevIntegrationTests() {
  fs.readFileSync('.env', 'utf8').split(/\r?\n/).forEach((l) => {
    const m = l.match(/^([^#=]+)=(.*)$/);
    if (m && !process.env[m[1].trim()]) {
      process.env[m[1].trim()] = m[2].trim().replace(/^['"]|['"]$/g, '');
    }
  });
  const raw = process.env.DB_DEV_DATABASE_URL_UNPOOLED || '';
  if (!raw) throw new Error('DB_DEV_DATABASE_URL_UNPOOLED missing');
  const host = new URL(raw).hostname;
  console.log('DB_DEV_HOST:', host);
  if (!host.includes('ep-weathered-frost-bi6gwflo')) {
    throw new Error(`REFUSED: unexpected DB host ${host}`);
  }

  const { Pool } = require('pg');
  const pool = new Pool({ connectionString: raw, ssl: { rejectUnauthorized: true } });
  const db = {
    query: (sql, params) => pool.query(sql, params),
    withTransaction: async (fn) => {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const out = await fn(client);
        await client.query('COMMIT');
        return out;
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    },
  };

  const tag = `mcpb-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const ownerId = randomUUID();
  const otherOwnerId = randomUUID();
  const unitId = randomUUID();
  const otherUnitId = randomUUID();
  const agentId = randomUUID();
  const otherAgentId = randomUUID();
  const credId = `cred-${tag}`;
  const oauthClientId = `client-${tag}`;
  const rawToken = ('B' + tag.replace(/[^A-Za-z0-9]/g, '') + 'X'.repeat(43)).slice(0, 43);
  const rawOtherBuToken = ('C' + tag.replace(/[^A-Za-z0-9]/g, '') + 'Y'.repeat(43)).slice(0, 43);
  const rawReadOnlyToken = ('R' + tag.replace(/[^A-Za-z0-9]/g, '') + 'Z'.repeat(43)).slice(0, 43);
  const hash = (s) => createHash('sha256').update(s).digest('hex');

  const env = {
    AI_READ_GATEWAY_ENABLED: 'true',
    AI_CRM_PROPOSALS_ENABLED: 'true',
    AI_CRM_MUTATIONS_ENABLED: 'true',
    AI_CRM_EXECUTION_ENABLED: 'true',
    AI_BATCH_APPROVAL_ENABLED: 'true',
    AI_TRUSTED_SESSIONS_ENABLED: 'true',
    AI_OWNER_PUSH_APPROVAL_ENABLED: 'true',
    AI_APPROVAL_UI_ENABLED: 'true',
    AI_OWNER_ORIGIN: 'https://cwpdetailers.in',
    AI_CONNECTION_OWNER_ID: ownerId,
    AI_CONNECTION_UNIT_ID: unitId,
  };

  const createdCustomerIds = [];
  const createdBatchIds = [];
  const createdOpIds = [];
  const createdGrantIds = [];
  const createdDeviceIds = [];
  let savedPolicy = null;

  const mockDeps = {
    authenticationOptions: async ({ challenge }) => ({ challenge, allowCredentials: [] }),
    verifyOwnerAssertion: async () => ({ newCounter: 2 }),
    skipDnsCheck: true,
    sendNotification: async () => ({ statusCode: 201 }),
  };

  try {
    // Save policy state so we ALWAYS restore it in finally
    const pol = await db.query('SELECT locked, security_epoch FROM public.ai_owner_security_policy WHERE singleton = TRUE');
    savedPolicy = pol.rows[0];
    await db.query('UPDATE public.ai_owner_security_policy SET locked = FALSE WHERE singleton = TRUE');
    const epoch = (await db.query('SELECT security_epoch FROM public.ai_owner_security_policy WHERE singleton = TRUE')).rows[0].security_epoch;

    // Seed isolated synthetic owner, BUs, agents, passkey, OAuth client/grant, tokens, device, customers
    await db.query(
      `INSERT INTO public.admin_users(id, username, password_hash, role, is_active)
       VALUES($1, $2, 'scrypt:test', 'superadmin', TRUE), ($3, $4, 'scrypt:test', 'superadmin', TRUE)`,
      [ownerId, `own_${tag}`, otherOwnerId, `oth_${tag}`]
    );
    await db.query(
      `INSERT INTO public.business_units(id, code, name, city, state_name, state_code, legal_entity_name, is_active)
       VALUES($1, $2, 'Batch QA BU 1', 'Agra', 'Uttar Pradesh', '09', 'CWP QA Entity', TRUE), ($3, $4, 'Batch QA BU 2', 'Agra', 'Uttar Pradesh', '09', 'CWP QA Entity', TRUE)`,
      [unitId, `B1${String(Date.now()).slice(-8)}`, otherUnitId, `B2${String(Date.now()).slice(-8)}`]
    );
    await db.query(
      `INSERT INTO public.ai_agent_connections(id, provider_code, display_name, status, read_enabled, write_enabled, verified_owner_auth, permission_scopes)
       VALUES($1, $2, 'Batch QA Agent', 'active', TRUE, FALSE, TRUE, '["crm.customers.create","crm.leads.create","crm.customers.update","crm.leads.update","crm.records.count"]'::jsonb),
             ($3, $4, 'Other QA Agent', 'active', TRUE, FALSE, TRUE, '["crm.customers.create","crm.customers.update"]'::jsonb)`,
      [agentId, `qag_${String(Date.now()).slice(-8)}`, otherAgentId, `qot_${String(Date.now()).slice(-8)}`]
    );
    await db.query(
      `INSERT INTO public.ai_owner_credentials(credential_id, owner_id, public_key, signature_counter)
       VALUES($1, $2, $3, 1)`,
      [credId, ownerId, Buffer.from('synthetic-pubkey')]
    );
    await db.query(
      `INSERT INTO public.ai_oauth_clients(client_id, client_name, redirect_uris, grant_types, token_endpoint_auth_method)
       VALUES($1, 'QA Batch Client', '["https://chatgpt.com/aip/callback"]'::jsonb, '["authorization_code","refresh_token"]'::jsonb, 'none')`,
      [oauthClientId]
    );
    const grantId = randomUUID();
    const roGrantId = randomUUID();
    const otherBuGrantId = randomUUID();
    createdGrantIds.push(grantId, roGrantId, otherBuGrantId);
    await db.query(
      `INSERT INTO public.ai_oauth_grants(id, agent_id, client_id, owner_id, business_unit_id, scopes, security_epoch, expires_at)
       VALUES($1, $2, $3, $4, $5, '["crm.customers.create","crm.leads.create","crm.customers.update","crm.leads.update","crm.records.count"]'::jsonb, $6, clock_timestamp() + interval '1 hour'),
             ($7, $2, $3, $4, $5, '["crm.records.count"]'::jsonb, $6, clock_timestamp() + interval '1 hour'),
             ($8, $9, $3, $10, $11, '["crm.customers.create","crm.customers.update"]'::jsonb, $6, clock_timestamp() + interval '1 hour')`,
      [grantId, agentId, oauthClientId, ownerId, unitId, epoch, roGrantId, otherBuGrantId, otherAgentId, otherOwnerId, otherUnitId]
    );
    await db.query(
      `INSERT INTO public.ai_agent_read_tokens(token_hash, agent_id, owner_id, business_unit_id, security_epoch, expires_at, independently_authorized, oauth_grant_id, auth_mode)
       VALUES($1, $2, $3, $4, $5, clock_timestamp() + interval '15 minutes', TRUE, $6, 'oauth_access'),
             ($7, $2, $3, $4, $5, clock_timestamp() + interval '15 minutes', TRUE, $8, 'oauth_access'),
             ($9, $10, $11, $12, $5, clock_timestamp() + interval '15 minutes', TRUE, $13, 'oauth_access')`,
      [hash(rawToken), agentId, ownerId, unitId, epoch, grantId, hash(rawReadOnlyToken), roGrantId, hash(rawOtherBuToken), otherAgentId, otherOwnerId, otherUnitId, otherBuGrantId]
    );

    // Seed verified push device for owner
    const devRes = await db.query(
      `INSERT INTO public.ai_owner_approval_devices(owner_id, endpoint, endpoint_host, p256dh, auth_secret, device_label, credential_id, registration_verified, verification_method)
       VALUES($1, $2, 'fcm.googleapis.com', $3, $4, 'QA Phone', $5, TRUE, 'passkey')
       RETURNING id`,
      [ownerId, `https://fcm.googleapis.com/fcm/send/${tag}`, 'A'.repeat(60), 'B'.repeat(24), credId]
    );
    createdDeviceIds.push(devRes.rows[0].id);

    // Seed 2 synthetic customers in BU1 (never touching CUST-053!)
    const cust1 = randomUUID();
    const cust2 = randomUUID();
    createdCustomerIds.push(cust1, cust2);
    await db.query(
      `INSERT INTO public.customers(id, customer_code, name, phone, business_unit_id, is_lead, is_active, notes)
       VALUES($1, $2, 'QA Batch Cust 1', $3, $4, FALSE, TRUE, 'Init 1'),
             ($5, $6, 'QA Batch Cust 2', $7, $4, FALSE, TRUE, 'Init 2')`,
      [cust1, `QAB1${String(Date.now()).slice(-8)}`, `91${String(Date.now()).slice(-8)}`, unitId, cust2, `QAB2${String(Date.now()).slice(-8)}`, `92${String(Date.now()).slice(-8)}`]
    );

    // Seed an active Trusted Session for owner+agent+BU1 to prove batch NEVER auto-executes via Trusted Session!
    const tsChHash = hash(`ts-ch-${tag}`);
    const tsSessHash = hash(`ts-sess-${tag}`);
    await db.query(
      `INSERT INTO public.ai_owner_setup_challenges(challenge_hash, owner_id, session_hash, action_payload, action_digest, security_epoch, expires_at, consumed_at)
       VALUES($1, $2, $3, '{"kind":"trusted_session_activate"}'::jsonb, $4, $5, clock_timestamp() + interval '2 minutes', clock_timestamp())`,
      [tsChHash, ownerId, tsSessHash, hash('ts-act'), epoch]
    );
    const tsRes = await db.query(
      `WITH ts AS (SELECT clock_timestamp() AS now_ts)
       INSERT INTO public.ai_trusted_sessions(owner_id, agent_id, oauth_grant_id, business_unit_id, credential_id, activation_challenge_hash, activation_session_hash, security_epoch, policy_version, allowed_scopes, activated_at, expires_at, max_operations, consumed_operations)
       SELECT $1, $2, $3, $4, $5, $6, $7, $8, 'cwp-risk-policy-v1', '["crm.customers.update","crm.leads.update"]'::jsonb, ts.now_ts, ts.now_ts + interval '10 minutes', 5, 0
       FROM ts RETURNING id`,
      [ownerId, agentId, grantId, unitId, credId, tsChHash, tsSessHash, epoch]
    );
    const tsId = tsRes.rows[0].id;

    // A0. Identity field change (name) inside a batch MUST be rejected by existing batch policy!
    await assert.rejects(
      batchSvc.prepareBatchFromMcp(db, {
        token: rawToken,
        requestId: randomUUID(),
        executionMode: 'atomic',
        purpose: 'Attempt identity change in batch',
        operations: [{ type: 'update_customer', customerId: cust2, name: 'QA Batch Cust 2 Renamed' }],
      }, env, mockDeps),
      (err) => err.code === 'BATCH_POLICY_DENIED'
    );

    // A. Prepare mixed-risk atomic batch (R1 append-only note + R2 notes replacement) — MUST classify R2, NEVER use Trusted Session, queue 1 push
    const reqId1 = randomUUID();
    const prep1 = await batchSvc.prepareBatchFromMcp(db, {
      token: rawToken,
      requestId: reqId1,
      executionMode: 'atomic',
      purpose: 'Update QA customer notes (mixed R1 + R2)',
      operations: [
        { type: 'update_customer', customerId: cust1, notes: 'Init 1\nAdded via batch' },
        { type: 'update_customer', customerId: cust2, notes: 'Replaced note via batch' },
      ],
    }, env, mockDeps);
    console.log('  [step A] prepared mixed batch:', prep1.batchId);
    createdBatchIds.push(prep1.batchId);
    prep1.operations.forEach((o) => createdOpIds.push(o.operationId));

    assert.equal(prep1.status, 'pending_approval');
    assert.equal(prep1.approvalRequired, true);
    assert.equal(prep1.itemCount, 2);
    assert.equal(prep1.effectiveRiskTier, 'R2', 'Mixed R1+R2 batch must escalate to R2');
    assert.equal(prep1.operations[0].riskTier, 'R1');
    assert.equal(prep1.operations[1].riskTier, 'R2');

    // Verify Trusted Session was NOT consumed
    const tsCheck = await db.query('SELECT consumed_operations FROM public.ai_trusted_sessions WHERE id = $1', [tsId]);
    assert.equal(tsCheck.rows[0].consumed_operations, 0, 'Batch MUST NOT consume Trusted Session operations');

    // Verify ONE consolidated batch push row queued
    const pushCount = await db.query('SELECT COUNT(*)::int AS cnt FROM public.ai_owner_batch_push_dispatches WHERE batch_id = $1', [prep1.batchId]);
    assert.equal(pushCount.rows[0].cnt, 1, 'Batch must queue exactly 1 push notification per device');

    // B. Idempotency replay returns same batchId without creating duplicates
    const replay = await batchSvc.prepareBatchFromMcp(db, {
      token: rawToken,
      requestId: reqId1,
      executionMode: 'atomic',
      purpose: 'Update QA customer notes (mixed R1 + R2)',
      operations: [
        { type: 'update_customer', customerId: cust1, notes: 'Init 1\nAdded via batch' },
        { type: 'update_customer', customerId: cust2, notes: 'Replaced note via batch' },
      ],
    }, env, mockDeps);
    assert.equal(replay.batchId, prep1.batchId);
    assert.equal(replay.idempotentReplay, true);

    // Idempotency conflict with different payload rejected
    await assert.rejects(
      batchSvc.prepareBatchFromMcp(db, {
        token: rawToken,
        requestId: reqId1,
        executionMode: 'atomic',
        operations: [{ type: 'update_customer', customerId: cust1, notes: 'Different!' }],
      }, env, mockDeps),
      (err) => err.code === 'IDEMPOTENCY_CONFLICT'
    );

    // C. Read-only token cannot prepare batch (INSUFFICIENT_SCOPE)
    await assert.rejects(
      batchSvc.prepareBatchFromMcp(db, {
        token: rawReadOnlyToken,
        requestId: randomUUID(),
        operations: [{ type: 'update_customer', customerId: cust1, notes: 'Init 1\nSneaky' }],
      }, env, mockDeps),
      (err) => err.code === 'INSUFFICIENT_SCOPE'
    );

    // D. Cross-owner / cross-BU status lookup & listing isolation
    await assert.rejects(
      batchSvc.getBatchStatusForMcp(db, { token: rawOtherBuToken, batchId: prep1.batchId }, env),
      (err) => err.code === 'BATCH_NOT_FOUND'
    );
    const otherList = await batchSvc.listPendingBatchesForMcp(db, { token: rawOtherBuToken }, env);
    assert.equal(otherList.batches.some((b) => b.batchId === prep1.batchId), false);

    // Own listing sees prep1
    const ownList = await batchSvc.listPendingBatchesForMcp(db, { token: rawToken }, env);
    assert.equal(ownList.batches.some((b) => b.batchId === prep1.batchId), true);

    // E. Batch status via MCP works and returns individual operations
    const st1 = await batchSvc.getBatchStatusForMcp(db, { token: rawToken, batchId: prep1.batchId }, env);
    assert.equal(st1.status, 'pending_approval');
    assert.equal(st1.operations.length, 2);

    // F. Pending approval count counts batch as 1 (NOT 3!)
    const govSvc = require('../services/aiGovernanceService').createAiGovernanceService(db);
    const cnt = await govSvc.pendingApprovalCount(ownerId);
    assert.equal(cnt.pendingBatchCount, 1);
    assert.equal(cnt.pendingSingleCount, 0, 'Child ops of pending batch must not double-count');
    assert.equal(cnt.pendingCount, 1);

    // G. Batch review returns rich business presentation
    const ownerAuth = { token: 'owner-session-' + tag, actor: { adminId: ownerId } };
    const rev1 = await batchSvc.getBatchReview(db, ownerAuth, prep1.batchId, env);
    assert.equal(rev1.digestValid, true);
    assert.equal(rev1.epochValid, true);
    assert.equal(rev1.approvalEnabled, true);
    assert.equal(rev1.items[0].businessReview.entity.name, 'QA Batch Cust 1');
    assert.equal(rev1.items[1].businessReview.entity.name, 'QA Batch Cust 2');

    // H. Batch reminder throttling (1st succeeds, 2nd blocked by cooldown!)
    const rem1 = await pushSvc.queueBatchReminderNotification(db, ownerId, prep1.batchId, { idempotencyKey: 'rem-1' }, env);
    assert.equal(rem1.status, 'queued');
    assert.equal(rem1.queued, 1);
    const remReplay = await pushSvc.queueBatchReminderNotification(db, ownerId, prep1.batchId, { idempotencyKey: 'rem-1' }, env);
    assert.equal(remReplay.status, 'idempotent_replay');
    await assert.rejects(
      pushSvc.queueBatchReminderNotification(db, ownerId, prep1.batchId, { idempotencyKey: 'rem-2' }, env),
      (err) => err.code === 'REMINDER_COOLDOWN_ACTIVE'
    );

    // I. Verify & Execute Atomic Batch (happy path) + replay challenge rejection + receipt accuracy
    const start1 = await batchSvc.beginBatchApproval(db, ownerAuth, prep1.batchId, env, mockDeps);
    console.log('  [step I] starting atomic execution');
    const exec1 = await batchSvc.verifyAndExecuteBatch(db, ownerAuth, {
      batchId: prep1.batchId,
      challenge: start1.challenge,
      response: { id: credId },
    }, env, mockDeps);
    assert.equal(exec1.status, 'completed');
    assert.equal(exec1.completedCount, 2);

    // Replayed passkey challenge rejected
    await assert.rejects(
      batchSvc.verifyAndExecuteBatch(db, ownerAuth, {
        batchId: prep1.batchId,
        challenge: start1.challenge,
        response: { id: credId },
      }, env, mockDeps),
      (err) => err.code === 'INVALID_BATCH_STATE' || err.code === 'CHALLENGE_INVALID'
    );

    // Check DB actually updated both customers
    const cAfter = await db.query('SELECT id, name, notes FROM public.customers WHERE id = ANY($1::uuid[])', [[cust1, cust2]]);
    const cMap = new Map(cAfter.rows.map((r) => [r.id, r]));
    assert.equal(cMap.get(cust1).notes, 'Init 1\nAdded via batch');
    assert.equal(cMap.get(cust2).notes, 'Replaced note via batch');

    // J. Atomic rollback test: stale item #2 MUST roll back item #1!
    const prepAtomicFail = await batchSvc.prepareBatchFromMcp(db, {
      token: rawToken,
      requestId: randomUUID(),
      executionMode: 'atomic',
      purpose: 'Atomic rollback test',
      operations: [
        { type: 'update_customer', customerId: cust1, notes: 'Should Roll Back!' },
        { type: 'update_customer', customerId: cust2, notes: 'Stale target' },
      ],
    }, env, mockDeps);
    createdBatchIds.push(prepAtomicFail.batchId);
    prepAtomicFail.operations.forEach((o) => createdOpIds.push(o.operationId));
    // Mutate cust2 out-of-band so item #2 is stale
    await db.query("UPDATE public.customers SET notes = 'External edit', updated_at = clock_timestamp() WHERE id = $1", [cust2]);
    const startRollback = await batchSvc.beginBatchApproval(db, ownerAuth, prepAtomicFail.batchId, env, mockDeps);
    console.log('  [step J] testing atomic rollback');
    await assert.rejects(
      batchSvc.verifyAndExecuteBatch(db, ownerAuth, {
        batchId: prepAtomicFail.batchId,
        challenge: startRollback.challenge,
        response: { id: credId },
      }, env, mockDeps),
      (err) => err.rollbackReceipt?.rolledBack === true && err.rollbackReceipt.completedCount === 0
    );
    const c1AfterRb = (await db.query('SELECT notes FROM public.customers WHERE id = $1', [cust1])).rows[0].notes;
    assert.equal(c1AfterRb, 'Init 1\nAdded via batch', 'Atomic rollback MUST preserve item #1 original notes');

    // K. Per-item partial completion test: item #1 succeeds, stale item #2 fails
    const prepPartial = await batchSvc.prepareBatchFromMcp(db, {
      token: rawToken,
      requestId: randomUUID(),
      executionMode: 'per_item',
      purpose: 'Partial completion test',
      operations: [
        { type: 'update_customer', customerId: cust1, notes: 'Init 1\nAdded via batch\nPartial OK' },
        { type: 'update_customer', customerId: cust2, notes: 'Will fail stale' },
      ],
    }, env, mockDeps);
    createdBatchIds.push(prepPartial.batchId);
    prepPartial.operations.forEach((o) => createdOpIds.push(o.operationId));
    await db.query("UPDATE public.customers SET notes = 'External edit 2', updated_at = clock_timestamp() WHERE id = $1", [cust2]);
    const startPartial = await batchSvc.beginBatchApproval(db, ownerAuth, prepPartial.batchId, env, mockDeps);
    console.log('  [step K] testing per_item partial');
    const execPartial = await batchSvc.verifyAndExecuteBatch(db, ownerAuth, {
      batchId: prepPartial.batchId,
      challenge: startPartial.challenge,
      response: { id: credId },
    }, env, mockDeps);
    assert.equal(execPartial.status, 'partial');
    assert.equal(execPartial.completedCount, 1);
    assert.equal(execPartial.failedCount, 1);

    // L. Batch rejection test marks child ops blocked & cancels push dispatches
    const prepReject = await batchSvc.prepareBatchFromMcp(db, {
      token: rawToken,
      requestId: randomUUID(),
      executionMode: 'atomic',
      purpose: 'Reject test',
      operations: [{ type: 'update_customer', customerId: cust1, notes: 'Never applied' }],
    }, env, mockDeps);
    createdBatchIds.push(prepReject.batchId);
    prepReject.operations.forEach((o) => createdOpIds.push(o.operationId));
    const rejRes = await batchSvc.rejectBatch(db, ownerId, prepReject.batchId, 'Testing owner rejection');
    assert.equal(rejRes.status, 'rejected');
    const rejStatus = await batchSvc.getBatchStatusForMcp(db, { token: rawToken, batchId: prepReject.batchId }, env);
    assert.equal(rejStatus.status, 'rejected');
    assert.equal(rejStatus.rejectionReason, 'Testing owner rejection');
    const rejOp = (await db.query('SELECT status FROM public.ai_operation_requests WHERE id = $1', [prepReject.operations[0].operationId])).rows[0];
    assert.equal(rejOp.status, 'blocked');

    // M. Tampered batch digest blocked at execution
    const prepTamper = await batchSvc.prepareBatchFromMcp(db, {
      token: rawToken,
      requestId: randomUUID(),
      executionMode: 'atomic',
      operations: [{ type: 'update_customer', customerId: cust1, notes: 'Tamper test' }],
    }, env, mockDeps);
    createdBatchIds.push(prepTamper.batchId);
    prepTamper.operations.forEach((o) => createdOpIds.push(o.operationId));
    const startTamper = await batchSvc.beginBatchApproval(db, ownerAuth, prepTamper.batchId, env, mockDeps);
    await db.query("UPDATE public.ai_action_batch_items SET action_digest = $2 WHERE batch_id = $1", [prepTamper.batchId, 'f'.repeat(64)]);
    await assert.rejects(
      batchSvc.verifyAndExecuteBatch(db, ownerAuth, {
        batchId: prepTamper.batchId,
        challenge: startTamper.challenge,
        response: { id: credId },
      }, env, mockDeps),
      (err) => err.code === 'BATCH_DIGEST_MISMATCH'
    );

    // N. Revoked OAuth grant immediately denies batch preparation & status
    await db.query("UPDATE public.ai_oauth_grants SET revoked_at = clock_timestamp(), revoked_reason = 'test' WHERE id = $1", [grantId]);
    await assert.rejects(
      batchSvc.getBatchStatusForMcp(db, { token: rawToken, batchId: prep1.batchId }, env),
      (err) => err.code === 'UNAUTHORIZED'
    );

    console.log('PASS DB-DEV Integration: full MCP batch lifecycle (mixed risk, no TS bypass, idempotency, scope/BU isolation, reminders, passkey execute, atomic rollback, partial completion, reject, tamper, revoked grant)');
  } finally {
    // Clean up all synthetic rows (respecting append-only history tables by only deleting mutable synthetic test artifacts)
    try {
      await db.query('DELETE FROM public.ai_owner_batch_push_reminders WHERE owner_id = ANY($1::uuid[])', [[ownerId, otherOwnerId]]).catch(() => {});
      await db.query('DELETE FROM public.ai_owner_batch_push_dispatches WHERE owner_id = ANY($1::uuid[])', [[ownerId, otherOwnerId]]).catch(() => {});
      await db.query('DELETE FROM public.ai_action_batch_items WHERE batch_id = ANY($1::uuid[])', [createdBatchIds]).catch(() => {});
      await db.query('UPDATE public.ai_operation_requests SET batch_source_id = NULL WHERE batch_source_id = ANY($1::uuid[])', [createdBatchIds]).catch(() => {});
      await db.query('DELETE FROM public.ai_action_batches WHERE id = ANY($1::uuid[])', [createdBatchIds]).catch(() => {});
      if (createdCustomerIds.length) {
        await db.query('UPDATE public.customers SET deleted_at = clock_timestamp(), is_active = FALSE WHERE id = ANY($1::uuid[])', [createdCustomerIds]).catch(() => {});
      }
      if (savedPolicy) {
        await db.query('UPDATE public.ai_owner_security_policy SET locked = $1 WHERE singleton = TRUE', [savedPolicy.locked]).catch(() => {});
      }
    } finally {
      await pool.end();
    }
  }
}

(async () => {
  await testUnitAndDiscovery();
  if (RUN_DB_DEV) {
    await runDbDevIntegrationTests();
  }
  console.log('\nALL MCP BATCH APPROVAL GATEWAY TESTS PASSED');
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
