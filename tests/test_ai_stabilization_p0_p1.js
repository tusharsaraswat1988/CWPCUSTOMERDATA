'use strict';

/**
 * CWP AI & Product Intelligence — P0/P1 Stabilization Acceptance & Regression Suite
 *
 * Runs against verified Neon DB-DEV (`ep-weathered-frost-bi6gwflo`) inside an outer
 * transaction (`BEGIN` ... `ROLLBACK`) with SAVEPOINT-wrapped `db.withTransaction`,
 * leaving zero test fixtures in DB-DEV.
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  randomUUID,
  randomBytes,
  createHash,
  generateKeyPairSync,
  sign: cryptoSign
} = require('node:crypto');
const { Client } = require('pg');
const { resolveVerifiedTestDatabaseUrl } = require('../lib/testDbGuard');

function loadDotEnvIntoProcess() {
  const envPath = path.resolve(__dirname, '../.env');
  if (!fs.existsSync(envPath)) return;
  const content = fs.readFileSync(envPath, 'utf8');
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) process.env[key] = val;
  }
}

function resolveDbTarget() {
  loadDotEnvIntoProcess();
  if (!process.env.TEST_DATABASE_URL && process.env.DB_DEV_DATABASE_URL) {
    process.env.TEST_DATABASE_URL = process.env.DB_DEV_DATABASE_URL;
  }
  if (!process.env.TEST_DATABASE_URL_UNPOOLED && process.env.DB_DEV_DATABASE_URL_UNPOOLED) {
    process.env.TEST_DATABASE_URL_UNPOOLED = process.env.DB_DEV_DATABASE_URL_UNPOOLED;
  }
  const target = resolveVerifiedTestDatabaseUrl(process.env);
  console.log('Verified DB Host:', target.host);
  assert.ok(target.host.includes('ep-weathered-frost-bi6gwflo'), 'DB host must be DB-DEV (ep-weathered-frost-bi6gwflo)');
  return target;
}

async function connectWithRetry(connectionString) {
  for (let attempt = 1; attempt <= 2; attempt++) {
    const client = new Client({
      connectionString,
      ssl: { rejectUnauthorized: true },
      connectionTimeoutMillis: 15000
    });
    try {
      await client.connect();
      return client;
    } catch (err) {
      try { await client.end(); } catch {}
      if (attempt === 2) throw err;
    }
  }
  throw new Error('Could not connect to DB-DEV');
}

function createWebAuthnTestKey() {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' });
  const x = Buffer.from(jwk.x, 'base64url');
  const y = Buffer.from(jwk.y, 'base64url');
  assert.equal(x.length, 32);
  assert.equal(y.length, 32);
  // COSE EC2 ES256 public key: {1: 2, 3: -7, -1: 1, -2: x, -3: y}
  const cosePublicKey = Buffer.concat([
    Buffer.from('a5010203262001215820', 'hex'),
    x,
    Buffer.from('225820', 'hex'),
    y
  ]);
  const credentialId = randomBytes(32).toString('base64url');
  return {
    credentialId,
    cosePublicKey,
    signAssertion({ origin, rpId, challenge, counter, userHandle }) {
      const rpIdHash = createHash('sha256').update(rpId).digest();
      const flags = Buffer.from([0x05]); // UP (0x01) + UV (0x04)
      const signCount = Buffer.alloc(4);
      signCount.writeUInt32BE(counter, 0);
      const authenticatorData = Buffer.concat([rpIdHash, flags, signCount]);
      const clientDataJSON = Buffer.from(JSON.stringify({
        type: 'webauthn.get',
        challenge,
        origin,
        crossOrigin: false
      }));
      const clientDataHash = createHash('sha256').update(clientDataJSON).digest();
      const signature = cryptoSign('sha256', Buffer.concat([authenticatorData, clientDataHash]), privateKey);
      return {
        id: credentialId,
        rawId: credentialId,
        type: 'public-key',
        response: {
          clientDataJSON: clientDataJSON.toString('base64url'),
          authenticatorData: authenticatorData.toString('base64url'),
          signature: signature.toString('base64url'),
          userHandle: Buffer.from(String(userHandle || 'owner')).toString('base64url')
        }
      };
    }
  };
}

function createTransactionalDbWrapper(client) {
  let spSeq = 0;
  let queue = Promise.resolve();
  const serializedQuery = (sql, params) => {
    const run = queue.then(() => client.query(sql, params));
    queue = run.catch(() => {});
    return run;
  };
  const txClient = { query: serializedQuery };
  return {
    query: serializedQuery,
    withTransaction: async (fn) => {
      const sp = `sp_ai_qa_${++spSeq}`;
      await serializedQuery(`SAVEPOINT ${sp}`);
      try {
        const result = await fn(txClient);
        await serializedQuery(`RELEASE SAVEPOINT ${sp}`);
        return result;
      } catch (err) {
        await serializedQuery(`ROLLBACK TO SAVEPOINT ${sp}`);
        throw err;
      }
    }
  };
}

const ENV_KEYS = [
  'AI_READ_GATEWAY_ENABLED',
  'AI_DETAILED_READ_ENABLED',
  'AI_CRM_PROPOSALS_ENABLED',
  'AI_CRM_MUTATIONS_ENABLED',
  'AI_CRM_EXECUTION_ENABLED',
  'AI_APPROVAL_UI_ENABLED',
  'AI_PASSKEY_CONNECTION_ENABLED',
  'AI_OWNER_RESTORE_ENABLED',
  'AI_OAUTH_ENABLED',
  'AI_OWNER_ORIGIN',
  'AI_OAUTH_ISSUER',
  'AI_CONNECTION_OWNER_ID',
  'AI_CONNECTION_UNIT_ID'
];

(async () => {
  const target = resolveDbTarget();
  const client = await connectWithRetry(target.unpooledUrl || target.url);
  const savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));

  try {
    await client.query('BEGIN');
    const db = createTransactionalDbWrapper(client);

    // Resolve or provision ephemeral owner + units inside the rolled-back transaction
    let owner = (await client.query("SELECT id FROM public.admin_users WHERE is_active = TRUE AND role = 'superadmin' LIMIT 1")).rows[0];
    if (!owner) {
      owner = (await client.query(
        "INSERT INTO public.admin_users(username, password_hash, role, is_active) VALUES($1, 'scrypt:test', 'superadmin', TRUE) RETURNING id",
        ['qa_owner_' + randomUUID().slice(0, 8)]
      )).rows[0];
    }
    const unitsRes = await client.query('SELECT id, name FROM public.business_units WHERE is_active = TRUE ORDER BY created_at ASC LIMIT 2');
    const unitA = unitsRes.rows[0] || (await client.query(
      "INSERT INTO public.business_units(code, name, city, state_name, state_code, legal_entity_name, receipt_prefix, is_active) VALUES($1, 'QA Unit A', 'Gurugram', 'Haryana', 'HR', 'CWP QA A', 'QAA', TRUE) RETURNING id, name",
      ['QAA_' + randomUUID().slice(0, 6)]
    )).rows[0];
    const unitB = unitsRes.rows[1] || (await client.query(
      "INSERT INTO public.business_units(code, name, city, state_name, state_code, legal_entity_name, receipt_prefix, is_active) VALUES($1, 'QA Unit B', 'Noida', 'Uttar Pradesh', 'UP', 'CWP QA B', 'QAB', TRUE) RETURNING id, name",
      ['QAB_' + randomUUID().slice(0, 6)]
    )).rows[0];

    const origin = 'https://admin.example.test';
    process.env.AI_READ_GATEWAY_ENABLED = 'true';
    process.env.AI_DETAILED_READ_ENABLED = 'true';
    process.env.AI_CRM_PROPOSALS_ENABLED = 'true';
    process.env.AI_CRM_MUTATIONS_ENABLED = 'true';
    process.env.AI_CRM_EXECUTION_ENABLED = 'true';
    process.env.AI_APPROVAL_UI_ENABLED = 'true';
    process.env.AI_PASSKEY_CONNECTION_ENABLED = 'true';
    process.env.AI_OWNER_RESTORE_ENABLED = 'true';
    process.env.AI_OAUTH_ENABLED = 'true';
    process.env.AI_OWNER_ORIGIN = origin;
    process.env.AI_OAUTH_ISSUER = origin;
    process.env.AI_CONNECTION_OWNER_ID = owner.id;
    process.env.AI_CONNECTION_UNIT_ID = unitA.id;

    const { classify, capabilityStatus, DETAIL_SCOPES } = require('../services/aiCapabilityStatus');
    const { readiness, testConnection } = require('../services/aiOperationalReadiness');
    const { executeRead, revokeAgent } = require('../services/aiReadGateway');
    const { createAiOwnerSecurityService } = require('../services/aiOwnerSecurityService');
    const aiPasskeySetup = require('../services/aiPasskeySetup');
    const aiActionApproval = require('../services/aiActionApproval');
    const aiApprovalEndpoint = require('../services/aiApprovalEndpoint');
    const aiApprovalLifecycle = require('../services/aiApprovalLifecycle');
    const aiCrmActions = require('../services/aiCrmActions');
    const aiGapCapture = require('../services/aiGapCapture');
    const { createAiGovernanceService } = require('../services/aiGovernanceService');

    const sessionToken = 'qa-session-' + randomUUID();
    const sessionHash = createHash('sha256').update(sessionToken).digest('hex');
    const authContext = {
      actorType: 'admin',
      token: sessionToken,
      actor: { adminId: owner.id, username: 'qa_owner', role: 'superadmin' }
    };
    const passkey = createWebAuthnTestKey();
    let credCounter = 0;

    // -----------------------------------------------------------------------
    // 1. Capability Classification across all 9 states + DETAIL_SCOPES
    // -----------------------------------------------------------------------
    {
      const avail = { lifecycle: 'available', execution_enabled: true };
      const disabledRow = { lifecycle: 'unverified', execution_enabled: false };
      const fullCtx = {
        connectionAuthorized: true,
        scopes: ['crm.records.count', 'crm.customers.search', 'crm.customers.create', 'crm.leads.convert'],
        locked: false,
        hasPasskey: true
      };
      const fullEnv = { ...process.env };

      assert.equal(classify('crm.records.count', avail, fullCtx, fullEnv).state, 'read_ready');
      assert.equal(classify('crm.customers.create', avail, fullCtx, fullEnv).state, 'approval_required');
      assert.equal(classify('crm.customers.create', avail, fullCtx, { ...fullEnv, AI_CRM_EXECUTION_ENABLED: 'false' }).state, 'proposal_only');
      assert.equal(classify('crm.leads.count', avail, fullCtx, fullEnv).state, 'authorization_required');
      assert.equal(classify('crm.customers.search', avail, fullCtx, { ...fullEnv, AI_DETAILED_READ_ENABLED: 'false' }).state, 'configuration_required');
      for (const dk of DETAIL_SCOPES) {
        assert.equal(classify(dk, avail, { ...fullCtx, scopes: [dk] }, { ...fullEnv, AI_DETAILED_READ_ENABLED: 'false' }).configured, false);
      }
      assert.equal(classify('crm.records.count', null, fullCtx, fullEnv).state, 'migration_required');
      assert.equal(classify('crm.records.count', avail, { ...fullCtx, locked: true }, fullEnv).state, 'emergency_locked');
      assert.equal(classify('crm.records.count', disabledRow, fullCtx, fullEnv).state, 'registry_disabled');
      assert.equal(classify('finance.payment.record', disabledRow, fullCtx, fullEnv).state, 'not_implemented');

      const liveCap = await capabilityStatus(db, owner.id, fullEnv);
      assert.ok(Array.isArray(liveCap.capabilities) && liveCap.capabilities.length >= 12);
      const crmCount = liveCap.capabilities.find((x) => x.capability_key === 'crm.records.count');
      assert.ok(crmCount && crmCount.registered && crmCount.registryEnabled, 'crm.records.count must be active from migration 109');
      assert.ok(crmCount.permission_key && crmCount.department && crmCount.authorizationRoute === 'connections');
      console.log('PASS 1: All 9 capability states, DETAIL_SCOPES, and live DB-DEV capabilityStatus');
    }

    // -----------------------------------------------------------------------
    // 2. Connection Readiness State Machine + Never faking active state
    // -----------------------------------------------------------------------
    {
      // Ensure clean starting state for ChatGPT connector & owner credentials in tx
      await client.query("DELETE FROM public.ai_agent_read_tokens WHERE agent_id IN (SELECT id FROM public.ai_agent_connections WHERE provider_code='openai_chatgpt')");
      await client.query("DELETE FROM public.ai_oauth_refresh_tokens");
      await client.query("DELETE FROM public.ai_oauth_grants");
      await client.query("DELETE FROM public.ai_owner_credentials WHERE owner_id = $1", [owner.id]);
      await client.query("UPDATE public.ai_owner_security_policy SET locked = TRUE WHERE singleton = TRUE");
      await client.query("UPDATE public.ai_agent_connections SET status = 'disabled', read_enabled = FALSE, verified_owner_auth = FALSE, permission_scopes = '[]'::jsonb WHERE provider_code = 'openai_chatgpt'");

      const rNotCfg = await readiness(db, owner.id, { ...process.env, AI_READ_GATEWAY_ENABLED: 'false' });
      assert.equal(rNotCfg.readinessState, 'gateway_not_configured');
      assert.equal(rNotCfg.connectionAuthorized, false);

      const rLocked = await readiness(db, owner.id, process.env);
      assert.equal(rLocked.readinessState, 'emergency_locked');
      assert.equal(rLocked.connectionAuthorized, false);

      // Unlock without passkey -> owner_passkey_unavailable
      await client.query("UPDATE public.ai_owner_security_policy SET locked = FALSE WHERE singleton = TRUE");
      const rNoPasskey = await readiness(db, owner.id, process.env);
      assert.equal(rNoPasskey.readinessState, 'owner_passkey_unavailable');
      assert.equal(rNoPasskey.connectionAuthorized, false);

      // Enroll owner passkey in DB-DEV
      await client.query(
        'INSERT INTO public.ai_owner_credentials(credential_id, owner_id, public_key, signature_counter) VALUES($1, $2, $3, 0)',
        [passkey.credentialId, owner.id, passkey.cosePublicKey]
      );
      // Even if agent row is marked active without a valid token/grant -> must NOT report active
      await client.query("UPDATE public.ai_agent_connections SET status = 'active', read_enabled = TRUE, verified_owner_auth = TRUE, permission_scopes = '[\"crm.records.count\"]'::jsonb WHERE provider_code = 'openai_chatgpt'");
      const rOldActiveNoToken = await readiness(db, owner.id, process.env);
      assert.notEqual(rOldActiveNoToken.readinessState, 'temporary_authorization_active');
      assert.notEqual(rOldActiveNoToken.readinessState, 'oauth_authorization_active');
      assert.equal(rOldActiveNoToken.connectionAuthorized, false);

      await client.query("UPDATE public.ai_agent_connections SET status = 'disabled', read_enabled = FALSE, verified_owner_auth = FALSE WHERE provider_code = 'openai_chatgpt'");
      const rAuthReq = await readiness(db, owner.id, process.env);
      assert.equal(rAuthReq.readinessState, 'authorization_required');

      // Insert expired temporary token -> authorization_expired
      const agentId = (await client.query("SELECT id FROM public.ai_agent_connections WHERE provider_code = 'openai_chatgpt'")).rows[0].id;
      const epochRow = (await client.query("SELECT security_epoch FROM public.ai_owner_security_policy WHERE singleton = TRUE")).rows[0];
      const expiredToken = randomBytes(32).toString('base64url');
      await client.query(
        "INSERT INTO public.ai_agent_read_tokens(token_hash, agent_id, owner_id, business_unit_id, security_epoch, created_at, expires_at, independently_authorized, auth_mode) VALUES($1,$2,$3,$4,$5,clock_timestamp() - interval '20 minutes',clock_timestamp() - interval '5 minutes',TRUE,'temporary_bearer')",
        [createHash('sha256').update(expiredToken).digest('hex'), agentId, owner.id, unitA.id, epochRow.security_epoch]
      );
      await client.query("UPDATE public.ai_agent_connections SET status='active', read_enabled=TRUE, verified_owner_auth=TRUE WHERE id=$1", [agentId]);
      const rExpired = await readiness(db, owner.id, process.env);
      assert.equal(rExpired.readinessState, 'authorization_expired');
      assert.equal(rExpired.connectionAuthorized, false);

      // Active temporary token -> temporary_authorization_active
      const tempToken = randomBytes(32).toString('base64url');
      await client.query(
        "INSERT INTO public.ai_agent_read_tokens(token_hash, agent_id, owner_id, business_unit_id, security_epoch, expires_at, independently_authorized, auth_mode) VALUES($1,$2,$3,$4,$5,clock_timestamp() + interval '15 minutes',TRUE,'temporary_bearer')",
        [createHash('sha256').update(tempToken).digest('hex'), agentId, owner.id, unitA.id, epochRow.security_epoch]
      );
      const rTemp = await readiness(db, owner.id, process.env);
      assert.equal(rTemp.readinessState, 'temporary_authorization_active');
      assert.equal(rTemp.connectionAuthorized, true);
      assert.equal(rTemp.connectionMode, 'temporary_bearer');

      // Active OAuth grant -> oauth_authorization_active
      const oauthClientId = 'cwp_oauth_qa_' + randomUUID().slice(0, 8);
      await client.query(
        "INSERT INTO public.ai_oauth_clients(client_id, client_name, redirect_uris) VALUES($1, 'QA Client', '[\"https://chatgpt.com/connector_platform_oauth_redirect\"]'::jsonb)",
        [oauthClientId]
      );
      await client.query(
        "INSERT INTO public.ai_oauth_grants(agent_id, client_id, owner_id, business_unit_id, scopes, security_epoch, expires_at) VALUES($1,$2,$3,$4,'[\"crm.records.count\"]'::jsonb,$5,clock_timestamp() + interval '7 days')",
        [agentId, oauthClientId, owner.id, unitA.id, epochRow.security_epoch]
      );
      const rOauth = await readiness(db, owner.id, process.env);
      assert.equal(rOauth.readinessState, 'oauth_authorization_active');
      assert.equal(rOauth.oauthState, 'oauth_connected');
      assert.equal(rOauth.connectionMode, 'oauth_2_1');

      // Revoked -> connection_revoked
      await revokeAgent(db, agentId, owner.id);
      const rRevoked = await readiness(db, owner.id, process.env);
      assert.equal(rRevoked.readinessState, 'connection_revoked');
      assert.equal(rRevoked.connectionAuthorized, false);
      await assert.rejects(executeRead(db, { token: tempToken, requestId: randomUUID(), capability: 'crm.records.count' }, process.env));
      console.log('PASS 2: Readiness state machine & revoked/expired token denial');
    }

    // -----------------------------------------------------------------------
    // 3. Genuine Post-Refresh testConnection (passing + failing persistence)
    //    using ONLY crm.records.count (without enabling all capabilities)
    // -----------------------------------------------------------------------
    const agentRow = (await client.query("SELECT id FROM public.ai_agent_connections WHERE provider_code = 'openai_chatgpt'")).rows[0];
    let epoch = (await client.query("SELECT security_epoch FROM public.ai_owner_security_policy WHERE singleton = TRUE")).rows[0].security_epoch;

    // Authorize scoped connection with ONLY crm.records.count
    await client.query(
      "UPDATE public.ai_agent_connections SET status='active', read_enabled=TRUE, verified_owner_auth=TRUE, permission_scopes='[\"crm.records.count\"]'::jsonb WHERE id=$1",
      [agentRow.id]
    );
    const activeToken = randomBytes(32).toString('base64url');
    await client.query(
      "INSERT INTO public.ai_agent_read_tokens(token_hash, agent_id, owner_id, business_unit_id, security_epoch, expires_at, independently_authorized, auth_mode) VALUES($1,$2,$3,$4,$5,clock_timestamp() + interval '15 minutes',TRUE,'temporary_bearer')",
      [createHash('sha256').update(activeToken).digest('hex'), agentRow.id, owner.id, unitA.id, epoch]
    );

    {
      // Test WITHOUT passing a token (post-refresh flow)
      const passTest = await testConnection(db, owner.id, {}, process.env);
      assert.equal(passTest.success, true);
      assert.equal(passTest.testMode, 'cwp_gateway_read');
      assert.equal(passTest.businessUnitId, unitA.id);
      assert.ok(Number.isInteger(passTest.recordCount));

      const rAfterPass = await readiness(db, owner.id, process.env);
      assert.equal(rAfterPass.lastTest.status, 'passed');
      assert.equal(rAfterPass.lastTest.mode, 'cwp_gateway_read');
      assert.equal(rAfterPass.lastTest.businessUnitId, unitA.id);
      assert.ok(rAfterPass.lastTest.testedAt);

      // Temporarily remove crm.records.count scope -> testConnection fails & persists failed status
      await client.query("UPDATE public.ai_agent_connections SET permission_scopes='[\"crm.leads.count\"]'::jsonb WHERE id=$1", [agentRow.id]);
      await assert.rejects(testConnection(db, owner.id, {}, process.env), (err) => err.code === 'SCOPE_MISSING' && Boolean(err.details?.recoveryGuidance));
      const rAfterFail = await readiness(db, owner.id, process.env);
      assert.equal(rAfterFail.lastTest.status, 'failed');
      assert.ok(rAfterFail.lastTest.message.includes('crm.records.count'));

      // Restore scopes for next tests (read + detail + CRM proposals & mutations)
      const allTestScopes = [
        'crm.records.count', 'crm.leads.count', 'ops.bookings.count', 'ops.jobs.count', 'ops.staff.count',
        'crm.customers.search', 'crm.customers.detail', 'crm.leads.pipeline', 'ops.jobs.today.summary',
        'crm.customers.create', 'crm.leads.create', 'crm.customers.update', 'crm.leads.update', 'crm.leads.convert'
      ];
      await client.query('UPDATE public.ai_agent_connections SET permission_scopes=$1::jsonb WHERE id=$2', [JSON.stringify(allTestScopes), agentRow.id]);
      console.log('PASS 3: Post-refresh testConnection pass/fail persistence & single-capability read');
    }

    // -----------------------------------------------------------------------
    // 4. Business Unit Isolation (Unit A token cannot read/mutate Unit B)
    // -----------------------------------------------------------------------
    {
      const custBPhone = '98' + String(Math.floor(10000000 + Math.random() * 89999999));
      const custB = (await client.query(
        "INSERT INTO public.customers(customer_code, name, phone, business_unit_id, is_lead, is_active) VALUES($1, 'Unit B Isolated QA', $2, $3, FALSE, TRUE) RETURNING id",
        ['QAB-' + randomUUID().slice(0, 8), custBPhone, unitB.id]
      )).rows[0];

      const detailRes = await executeRead(db, {
        token: activeToken,
        requestId: randomUUID(),
        capability: 'crm.customers.detail',
        args: { customerId: custB.id }
      }, process.env);
      assert.deepEqual(detailRes.rows, [], 'Unit A token must not read Unit B customer detail');

      const searchRes = await executeRead(db, {
        token: activeToken,
        requestId: randomUUID(),
        capability: 'crm.customers.search',
        args: { search: 'Unit B Isolated QA' }
      }, process.env);
      assert.equal(searchRes.rows.some((r) => r.id === custB.id), false, 'Unit A token must not find Unit B customer');

      await assert.rejects(
        aiCrmActions.propose(db, {
          token: activeToken,
          requestId: randomUUID(),
          kind: 'crm.customers.update',
          input: { customerId: custB.id, name: 'Cross BU Tamper' }
        }, process.env),
        (err) => err.code === 'AI_CRM_MUTATION_DENIED'
      );
      console.log('PASS 4: Strict business unit isolation enforced across reads and proposals');
    }

    // -----------------------------------------------------------------------
    // 5. Challenge Expiry & Replay + Emergency Lockdown & Passkey Restoration
    // -----------------------------------------------------------------------
    {
      const securitySvc = createAiOwnerSecurityService(db);

      const connectPayload = {
        confirm: true,
        unitId: unitA.id,
        confirmDetailed: true,
        confirmProposals: true,
        confirmMutations: true
      };
      // Setup challenge expiry, session binding & replay prevention
      const startConn = await aiPasskeySetup.begin(db, authContext, 'connect', connectPayload, process.env);
      // Wrong session rejected
      const assertResp = passkey.signAssertion({
        origin,
        rpId: 'admin.example.test',
        challenge: startConn.challenge,
        counter: ++credCounter,
        userHandle: owner.id
      });
      await assert.rejects(
        aiPasskeySetup.finish(db, { ...authContext, token: 'wrong-session-' + randomUUID() }, 'connect', {
          ...connectPayload,
          challenge: startConn.challenge,
          response: assertResp
        }, process.env),
        /Challenge unavailable/
      );
      // Valid finish succeeds
      const finishConn = await aiPasskeySetup.finish(db, authContext, 'connect', {
        ...connectPayload,
        challenge: startConn.challenge,
        response: assertResp
      }, process.env);
      assert.equal(finishConn.prepared, true);
      assert.ok(/^[A-Za-z0-9_-]{43}$/.test(finishConn.token));
      const freshBearer = finishConn.token;

      // Replay of same setup challenge rejected
      await assert.rejects(
        aiPasskeySetup.finish(db, authContext, 'connect', {
          ...connectPayload,
          challenge: startConn.challenge,
          response: assertResp
        }, process.env),
        /Challenge unavailable/
      );

      // Expired setup challenge rejected
      const expiredSetup = await aiPasskeySetup.begin(db, authContext, 'connect', connectPayload, process.env);
      await client.query("UPDATE public.ai_owner_setup_challenges SET expires_at = clock_timestamp() - interval '1 minute' WHERE consumed_at IS NULL");
      const expiredResp = passkey.signAssertion({
        origin,
        rpId: 'admin.example.test',
        challenge: expiredSetup.challenge,
        counter: ++credCounter,
        userHandle: owner.id
      });
      await assert.rejects(
        aiPasskeySetup.finish(db, authContext, 'connect', {
          ...connectPayload,
          challenge: expiredSetup.challenge,
          response: expiredResp
        }, process.env),
        /Challenge unavailable/
      );

      // Create an approved proposal BEFORE lockdown to verify lockdown/restoration invalidates it
      const preLockProp = await aiCrmActions.propose(db, {
        token: freshBearer,
        requestId: randomUUID(),
        kind: 'crm.leads.create',
        input: { name: 'PreLock Lead QA' }
      }, process.env);
      const startApp = await aiApprovalEndpoint.approvalAction(db, authContext, preLockProp.operationId, 'start', {});
      const appResp = passkey.signAssertion({
        origin,
        rpId: 'admin.example.test',
        challenge: startApp.challenge,
        counter: ++credCounter,
        userHandle: owner.id
      });
      const finApp = await aiApprovalEndpoint.approvalAction(db, authContext, preLockProp.operationId, 'finish', {
        challenge: startApp.challenge,
        response: appResp
      });
      assert.ok(finApp.approvalId);

      // Activate Emergency Lockdown
      const lockState = await securitySvc.lockdown(owner.id);
      assert.equal(lockState.locked, true);
      assert.ok(Number(lockState.security_epoch) > Number(epoch));

      // Verify lockdown blocks reads, proposals, approvals, executions, and setup connect
      await assert.rejects(executeRead(db, { token: freshBearer, requestId: randomUUID(), capability: 'crm.records.count' }, process.env));
      await assert.rejects(aiCrmActions.propose(db, { token: freshBearer, requestId: randomUUID(), kind: 'crm.leads.create', input: { name: 'Blocked' } }, process.env));
      await assert.rejects(aiCrmActions.execute(db, { ownerId: owner.id, operationId: preLockProp.operationId }, process.env));
      await assert.rejects(aiPasskeySetup.begin(db, authContext, 'connect', { confirm: true, unitId: unitA.id }, process.env));

      // Verify emergency_lockdown security event logged
      const lockEv = await client.query("SELECT event_kind FROM public.ai_owner_security_events WHERE owner_id=$1 AND event_kind='emergency_lockdown'", [owner.id]);
      assert.equal(lockEv.rows.length >= 1, true);

      // Restore via owner passkey
      const startRestore = await aiPasskeySetup.begin(db, authContext, 'restore', { confirm: true }, process.env);
      const restoreResp = passkey.signAssertion({
        origin,
        rpId: 'admin.example.test',
        challenge: startRestore.challenge,
        counter: ++credCounter,
        userHandle: owner.id
      });
      const finRestore = await aiPasskeySetup.finish(db, authContext, 'restore', {
        confirm: true,
        challenge: startRestore.challenge,
        response: restoreResp
      }, process.env);
      assert.equal(finRestore.restored, true);

      // Stale pre-lockdown token AND stale pre-lockdown approval remain invalid after restoration
      await assert.rejects(executeRead(db, { token: freshBearer, requestId: randomUUID(), capability: 'crm.records.count' }, process.env));
      const staleReview = await aiApprovalEndpoint.reviewProposal(db, authContext, preLockProp.operationId);
      assert.equal(staleReview.approvalExpired, true);
      assert.equal(staleReview.executionEnabled, false);
      await assert.rejects(aiCrmActions.execute(db, { ownerId: owner.id, operationId: preLockProp.operationId }, process.env));

      // Expire the obsolete approval cleanly
      const expiredRes = await aiApprovalLifecycle.expireApproval(db, owner.id, preLockProp.operationId);
      assert.equal(expiredRes.blocked, true);
      console.log('PASS 5: Setup/approval challenge replay & expiry, lockdown blocking, passkey restore epoch bump');
    }

    // Re-issue a fresh post-restoration bearer token for CRM & Activity tests
    const reAuthStart = await aiPasskeySetup.begin(db, authContext, 'connect', { confirm: true, unitId: unitA.id }, process.env);
    const reAuthResp = passkey.signAssertion({
      origin,
      rpId: 'admin.example.test',
      challenge: reAuthStart.challenge,
      counter: ++credCounter,
      userHandle: owner.id
    });
    const reAuthFinish = await aiPasskeySetup.finish(db, authContext, 'connect', {
      confirm: true,
      unitId: unitA.id,
      challenge: reAuthStart.challenge,
      response: reAuthResp
    }, process.env);
    const workToken = reAuthFinish.token;
    const allScopes = [
      'crm.records.count', 'crm.leads.count', 'ops.bookings.count', 'ops.jobs.count', 'ops.staff.count',
      'crm.customers.search', 'crm.customers.detail', 'crm.leads.pipeline', 'ops.jobs.today.summary',
      'crm.customers.create', 'crm.leads.create', 'crm.customers.update', 'crm.leads.update', 'crm.leads.convert'
    ];
    await client.query("UPDATE public.ai_agent_connections SET permission_scopes=$1::jsonb WHERE provider_code='openai_chatgpt'", [JSON.stringify(allScopes)]);

    // -----------------------------------------------------------------------
    // 6. Approval Lifecycle (Reject, Expired, Completion, Receipt, Duplicate Phone,
    //    crm_execution_failed outside rollback, Lead Convert + Outbox + Assets)
    // -----------------------------------------------------------------------
    let completedCustomerOpId;
    let createdCustomerId;
    {
      // 6a. Rejection
      const rejProp = await aiCrmActions.propose(db, {
        token: workToken,
        requestId: randomUUID(),
        kind: 'crm.leads.create',
        input: { name: 'Rejected Lead QA' }
      }, process.env);
      const rejRes = await aiApprovalLifecycle.rejectProposal(db, owner.id, rejProp.operationId);
      assert.equal(rejRes.rejected, true);
      const rejReview = await aiApprovalEndpoint.reviewProposal(db, authContext, rejProp.operationId);
      assert.equal(rejReview.status, 'blocked');
      assert.equal(rejReview.approvalEnabled, false);
      assert.equal(rejReview.executionEnabled, false);
      console.log('  PASS 6a: Rejection');

      // 6b. Approval challenge replay & expiry
      const custPhone = '97' + String(Math.floor(10000000 + Math.random() * 89999999));
      const createProp = await aiCrmActions.propose(db, {
        token: workToken,
        requestId: randomUUID(),
        kind: 'crm.customers.create',
        input: { name: 'Stabilized Customer QA', phone: custPhone }
      }, process.env);
      completedCustomerOpId = createProp.operationId;

      const ch1 = await aiApprovalEndpoint.approvalAction(db, authContext, createProp.operationId, 'start', {});
      await client.query("UPDATE public.ai_owner_challenges SET expires_at = clock_timestamp() - interval '1 minute' WHERE operation_id = $1", [createProp.operationId]);
      const resp1 = passkey.signAssertion({ origin, rpId: 'admin.example.test', challenge: ch1.challenge, counter: ++credCounter, userHandle: owner.id });
      await assert.rejects(
        aiApprovalEndpoint.approvalAction(db, authContext, createProp.operationId, 'finish', { challenge: ch1.challenge, response: resp1 }),
        /Approval challenge unavailable/
      );

      // Fresh approval + replay guard
      const ch2 = await aiApprovalEndpoint.approvalAction(db, authContext, createProp.operationId, 'start', {});
      const resp2 = passkey.signAssertion({ origin, rpId: 'admin.example.test', challenge: ch2.challenge, counter: ++credCounter, userHandle: owner.id });
      await aiApprovalEndpoint.approvalAction(db, authContext, createProp.operationId, 'finish', { challenge: ch2.challenge, response: resp2 });
      // Replay of consumed approval challenge denied (status already moved to approved AND challenge consumed)
      await assert.rejects(
        aiActionApproval.finishApproval(db, { ownerId: owner.id, operationId: createProp.operationId, sessionHash, challenge: ch2.challenge, response: resp2 }, origin),
        /Validated proposal unavailable|Approval unavailable|Approval challenge unavailable/
      );

      // Execute approved creation -> receipt + CRM record linking
      const execReceipt = await aiCrmActions.execute(db, { ownerId: owner.id, operationId: createProp.operationId }, process.env);
      assert.equal(execReceipt.status, 'completed');
      assert.ok(execReceipt.customerId && execReceipt.customerCode);
      createdCustomerId = execReceipt.customerId;

      // Receipt persisted in reviewProposal and MCP receiptStatus
      const postExecReview = await aiApprovalEndpoint.reviewProposal(db, authContext, createProp.operationId);
      assert.equal(postExecReview.status, 'completed');
      assert.equal(postExecReview.receipt.customerId, createdCustomerId);
      const mcpReceipt = await aiCrmActions.receiptStatus(db, { token: workToken, operationId: createProp.operationId }, process.env);
      assert.equal(mcpReceipt.status, 'completed');
      assert.equal(mcpReceipt.receipt.customerId, createdCustomerId);
      console.log('  PASS 6b: Approval expiry/replay, execute, receipts');

      // 6c. Duplicate phone rejection on propose
      await assert.rejects(
        aiCrmActions.propose(db, {
          token: workToken,
          requestId: randomUUID(),
          kind: 'crm.customers.create',
          input: { name: 'Dup Phone Propose QA', phone: custPhone }
        }, process.env),
        (err) => err.code === 'DUPLICATE_CUSTOMER_PHONE'
      );

      // 6d. Duplicate phone at execute time (racing customer inserted after proposal) logs crm_execution_failed outside rollback
      const racePhone = '96' + String(Math.floor(10000000 + Math.random() * 89999999));
      const raceProp = await aiCrmActions.propose(db, {
        token: workToken,
        requestId: randomUUID(),
        kind: 'crm.customers.create',
        input: { name: 'Race Phone QA', phone: racePhone }
      }, process.env);
      const rStart = await aiApprovalEndpoint.approvalAction(db, authContext, raceProp.operationId, 'start', {});
      const rResp = passkey.signAssertion({ origin, rpId: 'admin.example.test', challenge: rStart.challenge, counter: ++credCounter, userHandle: owner.id });
      await aiApprovalEndpoint.approvalAction(db, authContext, raceProp.operationId, 'finish', { challenge: rStart.challenge, response: rResp });
      // Insert conflicting customer before execute
      await client.query(
        "INSERT INTO public.customers(customer_code, name, phone, business_unit_id, is_lead, is_active) VALUES($1, 'Conflicting QA', $2, $3, FALSE, TRUE)",
        ['QAC-' + randomUUID().slice(0, 8), racePhone, unitA.id]
      );
      await assert.rejects(
        aiCrmActions.execute(db, { ownerId: owner.id, operationId: raceProp.operationId }, process.env),
        (err) => err.code === 'DUPLICATE_CUSTOMER_PHONE'
      );
      const failEv = await client.query(
        "SELECT event_kind, change_summary FROM public.ai_operation_events WHERE operation_id=$1 AND event_kind='crm_execution_failed'",
        [raceProp.operationId]
      );
      assert.equal(failEv.rows.length, 1, 'crm_execution_failed must persist outside rolled-back tx');
      console.log('  PASS 6c/6d: Duplicate phone propose & failure audit');

      // 6e. Lead Conversion preserves existing vehicles + service_locations + enqueues crm.lead.converted outbox event
      const leadPhone = '95' + String(Math.floor(10000000 + Math.random() * 89999999));
      const leadRow = (await client.query(
        "INSERT INTO public.customers(customer_code, name, phone, business_unit_id, is_lead, lead_stage, is_active) VALUES($1, 'Convertible Lead QA', $2, $3, TRUE, 'qualified', TRUE) RETURNING id",
        ['LDQA-' + randomUUID().slice(0, 8), leadPhone, unitA.id]
      )).rows[0];
      const locRow = (await client.query(
        "INSERT INTO public.service_locations(customer_id, address_type, address_text, label, is_primary, is_active, needs_address_review) VALUES($1, 'home', '12 QA Street, Gurugram', 'Home QA', TRUE, TRUE, FALSE) RETURNING id",
        [leadRow.id]
      )).rows[0];
      const vehRow = (await client.query(
        "INSERT INTO public.vehicles(customer_id, default_location_id, registration_no, brand_or_model, vehicle_type, is_active) VALUES($1, $2, 'HR26QA9999', 'Hyundai Creta', 'suv', TRUE) RETURNING id",
        [leadRow.id, locRow.id]
      )).rows[0];

      const convProp = await aiCrmActions.propose(db, {
        token: workToken,
        requestId: randomUUID(),
        kind: 'crm.leads.convert',
        input: { customerId: leadRow.id }
      }, process.env);
      const cStart = await aiApprovalEndpoint.approvalAction(db, authContext, convProp.operationId, 'start', {});
      const cResp = passkey.signAssertion({ origin, rpId: 'admin.example.test', challenge: cStart.challenge, counter: ++credCounter, userHandle: owner.id });
      await aiApprovalEndpoint.approvalAction(db, authContext, convProp.operationId, 'finish', { challenge: cStart.challenge, response: cResp });
      const convReceipt = await aiCrmActions.execute(db, { ownerId: owner.id, operationId: convProp.operationId }, process.env);
      assert.equal(convReceipt.isLead, false);
      assert.equal(convReceipt.customerId, leadRow.id);

      const keptLoc = await client.query('SELECT id FROM public.service_locations WHERE id=$1 AND customer_id=$2 AND deleted_at IS NULL', [locRow.id, leadRow.id]);
      const keptVeh = await client.query('SELECT id FROM public.vehicles WHERE id=$1 AND customer_id=$2 AND deleted_at IS NULL', [vehRow.id, leadRow.id]);
      assert.equal(keptLoc.rows.length, 1, 'Existing service location must be preserved after lead conversion');
      assert.equal(keptVeh.rows.length, 1, 'Existing vehicle must be preserved after lead conversion');

      const outboxEv = await client.query(
        "SELECT event_type, aggregate_id FROM public.domain_outbox_events WHERE aggregate_id=$1 AND event_type='crm.lead.converted'",
        [leadRow.id]
      );
      assert.equal(outboxEv.rows.length, 1, 'crm.lead.converted outbox event must be enqueued');
      console.log('PASS 6: Approval lifecycle, receipts, duplicate phone, failure audit, lead convert + outbox + assets');
    }

    // -----------------------------------------------------------------------
    // 7. Server-side Activity filtering/pagination & Feature Requests CRUD
    // -----------------------------------------------------------------------
    {
      const govSvc = createAiGovernanceService(db);
      const filtered = await govSvc.activity({
        page: 1,
        pageSize: 5,
        status: 'completed',
        department: 'CRM',
        businessUnitId: unitA.id,
        search: 'Create a new customer'
      });
      assert.ok(filtered.totalCount >= 1);
      assert.equal(filtered.page, 1);
      assert.equal(filtered.pageSize, 5);
      assert.ok(Array.isArray(filtered.filterOptions?.providers));
      assert.ok(Array.isArray(filtered.filterOptions?.businessUnits));
      const matched = filtered.activities.find((a) => a.id === completedCustomerOpId);
      assert.ok(matched, 'Server-side Activity filter must return our completed CRM creation');
      assert.equal(matched.affected_entity_type, 'customer');
      assert.equal(matched.affected_entity_id, createdCustomerId);

      // Feature Request create + dedup + PATCH + incidents
      const gap1 = await aiGapCapture.recordOwnerGap(db, {
        ownerId: owner.id,
        businessUnitId: unitA.id,
        capability: 'finance.dues.view',
        description: 'Allow owner to view customer outstanding dues via ChatGPT',
        businessObjective: 'Faster daily receivables check',
        priority: 'high'
      });
      assert.equal(gap1.recorded, true);
      const gap2 = await aiGapCapture.recordOwnerGap(db, {
        ownerId: owner.id,
        businessUnitId: unitA.id,
        capability: 'finance.dues.view',
        description: 'Second request for customer outstanding dues summary',
        priority: 'high'
      });
      assert.equal(gap2.requirementId, gap1.requirementId, 'Same open capability/unit must deduplicate');

      const updatedGap = await aiGapCapture.updateGapStatus(db, {
        ownerId: owner.id,
        requirementId: gap1.requirementId,
        status: 'planned',
        priority: 'critical'
      });
      assert.equal(updatedGap.status, 'planned');
      assert.equal(updatedGap.priority, 'critical');
      assert.ok(updatedGap.occurrence_count >= 2);

      const incidentsRes = await aiGapCapture.listGapIncidents(db, gap1.requirementId);
      assert.ok(incidentsRes.incidents.length >= 2);
      console.log('PASS 7: Server-side Activity filtering/pagination & Feature Requests CRUD/incidents');
    }

    console.log('\nPASS: All AI stabilization P0/P1 DB-DEV integration assertions succeeded');
  } finally {
    for (const k of ENV_KEYS) {
      if (savedEnv[k] === undefined) delete process.env[k];
      else process.env[k] = savedEnv[k];
    }
    try { await client.query('ROLLBACK'); } catch {}
    await client.end().catch(() => {});
    console.log('All DB-DEV stabilization test fixtures rolled back cleanly');
  }
})().catch((err) => {
  console.error('FAIL test_ai_stabilization_p0_p1:', err);
  process.exitCode = 1;
});
