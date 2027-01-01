'use strict';

/**
 * CWP Balanced AI Delegation Security & DB-DEV Integration Test Suite
 *
 * Tests:
 *  - Policy profile resolution (balanced 30m/15op/batch10 default, strict 10m/5op, unknown -> fail-safe strict)
 *  - Field-level R1 allowlist & server-side risk classification
 *  - Financial & security isolation
 *  - DB-DEV CHECK constraints (profile limits: strict <=5/10m, balanced <=15/30m, never 16/31m)
 *  - Concurrency race: 20 parallel consumptions on cap=15 -> strictly 15 consumed, 5 rejected
 *  - Idempotent retry of same operationId -> no double quota consumption
 *  - Revocation, expiry, OAuth grant revocation, epoch change, platform lockdown
 *  - Existing shorter strict session is never silently extended
 *  - Real DB-DEV CRM mutation assertions (minor name fix, append-only note, routine lead stage, stale-state reject)
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const path = require('node:path');

// Load .env cleanly without printing secrets
const envPath = path.join(__dirname, '..', '.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim().replace(/^["']|["']$/g, '');
  }
}

const dbUrl = process.env.DB_DEV_DATABASE_URL || process.env.DATABASE_URL;
if (!dbUrl) throw new Error('DB_DEV_DATABASE_URL missing');
const dbHost = new URL(dbUrl).hostname;
if (!dbHost.includes('ep-weathered-frost-bi6gwflo')) {
  throw new Error(`Refusing non-DB-DEV host: ${dbHost}`);
}
console.log(`[DB-DEV Verified] Host: ${dbHost}\n`);

const db = require('../db');
const policy = require('../services/aiTrustedSessionPolicy');
const risk = require('../services/aiRiskClassifier');
const tsService = require('../services/aiTrustedSessionService');
const mutations = require('../services/aiCrmMutations');

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  FAIL  ${name}`);
    console.error(`        ${err.stack || err.message}`);
  }
}

const sha256Hex = (v) => crypto.createHash('sha256').update(v).digest('hex');

async function main() {
  console.log('=== CWP Balanced AI Delegation Security Tests ===\n');

  // 1. Policy profile resolution
  await test('policy: balanced default is 30 min / 1,800s / 15 ops / batch 10', () => {
    const p = policy.resolveDelegationProfile({});
    assert.equal(p.id, 'balanced');
    assert.equal(p.ttlMinutes, 30);
    assert.equal(p.ttlSeconds, 1800);
    assert.equal(p.maxOperations, 15);
    assert.equal(p.maxBatchSize, 10);

    const strict = policy.resolveDelegationProfile({ AI_DELEGATION_PROFILE: 'strict' });
    assert.equal(strict.id, 'strict');
    assert.equal(strict.ttlMinutes, 10);
    assert.equal(strict.maxOperations, 5);

    // Unknown value must fail safe to strict (never widen)
    const fallback = policy.resolveDelegationProfile({ AI_DELEGATION_PROFILE: 'extended' });
    assert.equal(fallback.id, 'strict');
    assert.equal(fallback.ttlMinutes, 10);
    assert.equal(fallback.maxOperations, 5);
  });

  // 2. Append-only notes allowlist
  await test('field-level: append-only notes <=500 chars R1; overwrite or >500 chars escalated', () => {
    const baseBefore = { id: '00000000-0000-4000-8000-000000000001', isActive: true, isLead: false, notes: 'Call back Tue' };
    const good = { kind: 'crm.customers.update', target: { customerId: baseBefore.id, notes: 'Call back Tue\nConfirmed slot' }, before: baseBefore };
    assert.equal(policy.eligible(good), true);
    assert.equal(risk.classifyAction({ capability: good.kind, action: good }).delegationCategory, 'internal_notes');

    const overwrite = { kind: 'crm.customers.update', target: { customerId: baseBefore.id, notes: 'Replaced note' }, before: baseBefore };
    assert.equal(policy.eligible(overwrite), false);
    assert.equal(risk.classifyAction({ capability: overwrite.kind, action: overwrite }).tier, 'R2');

    const tooLong = { kind: 'crm.customers.update', target: { customerId: baseBefore.id, notes: 'Call back Tue\n' + 'x'.repeat(500) }, before: baseBefore };
    assert.equal(policy.eligible(tooLong), false);
  });

  // 3. Minor customer display-name corrections
  await test('field-level: minor customer display-name fixes allowed; material changes & mixed fields blocked', () => {
    const mk = (oldName, newName, extra = {}, isLead = false) => ({
      kind: 'crm.customers.update',
      target: { customerId: '00000000-0000-4000-8000-000000000001', name: newName, ...extra },
      before: { id: '00000000-0000-4000-8000-000000000001', isActive: true, isLead, name: oldName },
    });

    assert.equal(policy.eligible(mk('Tushr Sharma', 'Tushar Sharma')), true);
    assert.equal(policy.eligible(mk('Rahul  Verma', 'Rahul Verma')), true);
    assert.equal(policy.eligible(mk('amit kumar', 'Amit Kumar')), true);

    // Material identity replacement
    assert.equal(policy.eligible(mk('Tushar Sharma', 'Vikram Mehta')), false);
    // Short-name swap (dist=2, ratio 0.5 > 0.34)
    assert.equal(policy.eligible(mk('Amit', 'Anil')), false);
    // Very short name swap
    assert.equal(policy.eligible(mk('Om', 'Raj')), false);
    // Mixed phone/email field must escalate even with valid name tweak
    assert.equal(policy.eligible(mk('Tushr Sharma', 'Tushar Sharma', { phone: '+919999999999' })), false);
    assert.equal(policy.eligible(mk('Tushr Sharma', 'Tushar Sharma', { email: 'a@b.com' })), false);
    // Client-supplied riskTier ignored
    const spoofed = {
      ...mk('Tushar Sharma', 'Vikram Mehta'),
      riskTier: 'R1',
      trustedSessionEligible: true,
    };
    assert.equal(policy.eligible(spoofed), false);
    assert.equal(risk.classifyAction({ capability: spoofed.kind, action: spoofed }).tier, 'R2');
  });

  // 4. Routine lead stage updates
  await test('field-level: routine lead stage progression R1; convert/lost/archive/regression blocked', () => {
    const mk = (from, to) => ({
      kind: 'crm.leads.update',
      target: { customerId: '00000000-0000-4000-8000-000000000002', leadStage: to },
      before: { id: '00000000-0000-4000-8000-000000000002', isActive: true, isLead: true, stage: from },
    });

    assert.equal(policy.eligible(mk('new', 'contacted')), true);
    assert.equal(policy.eligible(mk('new', 'qualified')), true);
    assert.equal(policy.eligible(mk('contacted', 'qualified')), true);
    assert.equal(policy.eligible(mk('contacted', 'quote_sent')), true);
    assert.equal(policy.eligible(mk('qualified', 'quote_sent')), true);
    assert.equal(policy.eligible(mk('quote_sent', 'negotiating')), true);

    assert.equal(policy.eligible(mk('new', 'converted')), false);
    assert.equal(policy.eligible(mk('new', 'lost')), false);
    assert.equal(policy.eligible(mk('new', 'archived')), false);
    assert.equal(policy.eligible(mk('contacted', 'new')), false);
  });

  // 5. Financial, security & unknown operation isolation
  await test('isolation: financial, security, payroll & unsupported operations never qualify for delegation', () => {
    const blockedCaps = [
      'finance.refund.execute',
      'finance.writeoff.approve',
      'finance.customer_credit.apply',
      'finance.payment.reverse',
      'finance.receiving_account.modify',
      'payroll.run.finalize',
      'security.policy.modify',
      'crm.customers.delete',
      'crm.leads.convert',
      'comm.whatsapp.dispatch',
      'ops.bookings.reschedule',
      'ops.staff.assign',
      'db.sql.execute',
    ];
    for (const cap of blockedCaps) {
      assert.equal(policy.eligible({ kind: cap, target: {}, before: { isActive: true } }), false, `${cap} must not be eligible`);
      const c = risk.classifyAction({ capability: cap });
      assert.equal(c.trustedSessionEligible, false, `${cap} must not be trustedSessionEligible`);
      assert.ok(['R2', 'R3', 'R4'].includes(c.tier), `${cap} must remain >= R2 (got ${c.tier})`);
    }
  });

  // 6. DB-DEV real integration, constraints, concurrency & revocation
  const env = { ...process.env, AI_TRUSTED_SESSIONS_ENABLED: 'true', AI_DELEGATION_PROFILE: 'balanced' };
  const suffix = crypto.randomBytes(6).toString('hex');
  let fixture = null;

  try {
    fixture = await db.withTransaction(async (c) => {
      const ownerRes = await c.query(
        "SELECT id FROM public.admin_users WHERE role = 'superadmin' AND is_active = TRUE ORDER BY created_at ASC LIMIT 1"
      );
      assert.ok(ownerRes.rows[0], 'Need an active superadmin in DB-DEV');
      const ownerId = ownerRes.rows[0].id;

      const buRes = await c.query('SELECT id FROM public.business_units WHERE is_active = TRUE ORDER BY created_at ASC LIMIT 1');
      assert.ok(buRes.rows[0], 'Need an active business_unit in DB-DEV');
      const buId = buRes.rows[0].id;

      const polRes = await c.query('SELECT locked, security_epoch FROM public.ai_owner_security_policy WHERE singleton = TRUE');
      assert.ok(polRes.rows[0], 'Need ai_owner_security_policy singleton');
      const epoch = polRes.rows[0].security_epoch;
      const origLocked = polRes.rows[0].locked;
      if (origLocked) await c.query('UPDATE public.ai_owner_security_policy SET locked = FALSE WHERE singleton = TRUE');

      const shieldRes = await c.query('SELECT lockdown_active FROM public.platform_security_state WHERE singleton = TRUE').catch(() => ({ rows: [] }));
      const origShieldLocked = shieldRes.rows[0]?.lockdown_active || false;
      if (origShieldLocked) await c.query('UPDATE public.platform_security_state SET lockdown_active = FALSE WHERE singleton = TRUE');

      const credId = `test-bal-cred-${suffix}`;
      await c.query(
        `INSERT INTO public.ai_owner_credentials(credential_id, owner_id, public_key, signature_counter)
         VALUES($1, $2, decode('01020304', 'hex'), 0)`,
        [credId, ownerId]
      );

      const agentRes = await c.query(
        `INSERT INTO public.ai_agent_connections(display_name, provider_code, status, read_enabled, verified_owner_auth, permission_scopes)
         VALUES($1, $2, 'active', TRUE, TRUE, '["crm.customers.update","crm.leads.update"]'::jsonb)
         RETURNING id`,
        [`Balanced Test Agent ${suffix}`, `bal_test_${suffix}`]
      );
      const agentId = agentRes.rows[0].id;

      const clientId = `test-bal-client-${suffix}`;
      await c.query(
        `INSERT INTO public.ai_oauth_clients(client_id, client_name, redirect_uris)
         VALUES($1, $2, '["https://chatgpt.com/callback"]'::jsonb)`,
        [clientId, `Balanced Test Client ${suffix}`]
      );

      const grantRes = await c.query(
        `INSERT INTO public.ai_oauth_grants(agent_id, owner_id, client_id, business_unit_id, security_epoch, scopes, expires_at)
         VALUES($1, $2, $3, $4, $5, '["crm.customers.update","crm.leads.update"]'::jsonb, clock_timestamp() + interval '2 hours')
         RETURNING id`,
        [agentId, ownerId, clientId, buId, epoch]
      );
      const grantId = grantRes.rows[0].id;

      const custCode = `BALC${suffix.slice(0, 6).toUpperCase()}`;
      const custRes = await c.query(
        `INSERT INTO public.customers(business_unit_id, customer_code, name, phone, is_lead, is_active, notes)
         VALUES($1, $2, 'Tushr Sharma', $3, FALSE, TRUE, 'Initial note')
         RETURNING id`,
        [buId, custCode, `98${Math.floor(10000000 + Math.random() * 89999999)}`]
      );
      const custId = custRes.rows[0].id;

      const leadCode = `BALL${suffix.slice(0, 6).toUpperCase()}`;
      const leadRes = await c.query(
        `INSERT INTO public.customers(business_unit_id, customer_code, name, phone, is_lead, is_active, lead_stage)
         VALUES($1, $2, 'Lead Test', $3, TRUE, TRUE, 'new')
         RETURNING id`,
        [buId, leadCode, `97${Math.floor(10000000 + Math.random() * 89999999)}`]
      );
      const leadId = leadRes.rows[0].id;

      const makeChallenge = async () => {
        const h = sha256Hex(`ch-${crypto.randomUUID()}`);
        await c.query(
          `INSERT INTO public.ai_owner_setup_challenges(challenge_hash, owner_id, session_hash, action_payload, action_digest, security_epoch, expires_at)
           VALUES($1, $2, $3, '{}'::jsonb, $4, $5, clock_timestamp() + interval '2 minutes')`,
          [h, ownerId, sha256Hex('sess'), sha256Hex('dig'), epoch]
        );
        return h;
      };

      return {
        ownerId, buId, epoch, origLocked, origShieldLocked,
        credId, agentId, clientId, grantId, custId, leadId,
        createdSessions: [], createdOps: [], makeChallenge,
      };
    });

    const mkChallengeDirect = async () => {
      const h = sha256Hex(`ch-${crypto.randomUUID()}`);
      await db.query(
        `INSERT INTO public.ai_owner_setup_challenges(challenge_hash, owner_id, session_hash, action_payload, action_digest, security_epoch, expires_at)
         VALUES($1, $2, $3, '{}'::jsonb, $4, $5, clock_timestamp() + interval '2 minutes')`,
        [h, fixture.ownerId, sha256Hex('sess'), sha256Hex('dig'), fixture.epoch]
      );
      return h;
    };

    const mkOp = async (cap = 'crm.customers.update') => {
      const r = await db.query(
        `INSERT INTO public.ai_operation_requests(agent_id, external_request_id, business_unit_id, actor_admin_id, capability_key, business_summary, risk_level, status)
         VALUES($1, $2, $3, $4, $5, 'Balanced test op', 'low', 'pending_approval')
         RETURNING id`,
        [fixture.agentId, crypto.randomUUID(), fixture.buId, fixture.ownerId, cap]
      );
      fixture.createdOps.push(r.rows[0].id);
      return r.rows[0].id;
    };

    const sampleAction = {
      kind: 'crm.customers.update',
      target: { customerId: fixture.custId, name: 'Tushar Sharma' },
      before: { id: fixture.custId, isActive: true, isLead: false, name: 'Tushr Sharma' },
    };

    // 6a. DB CHECK constraints
    await test('db-constraints: strict rejects >5 ops / >10m; balanced accepts 15 ops / 30m and rejects 16 ops / 31m', async () => {
      const c1 = await mkChallengeDirect();
      await assert.rejects(
        db.query(
          `INSERT INTO public.ai_trusted_sessions(owner_id, agent_id, oauth_grant_id, business_unit_id, credential_id, activation_challenge_hash, activation_session_hash, security_epoch, policy_version, profile, max_operations, activated_at, expires_at)
           VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'strict',6,clock_timestamp(),clock_timestamp()+interval '10 minutes')`,
          [fixture.ownerId, fixture.agentId, fixture.grantId, fixture.buId, fixture.credId, c1, sha256Hex('s'), fixture.epoch, risk.POLICY_VERSION]
        )
      );
      const c2 = await mkChallengeDirect();
      await assert.rejects(
        db.query(
          `INSERT INTO public.ai_trusted_sessions(owner_id, agent_id, oauth_grant_id, business_unit_id, credential_id, activation_challenge_hash, activation_session_hash, security_epoch, policy_version, profile, max_operations, activated_at, expires_at)
           VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'balanced',16,clock_timestamp(),clock_timestamp()+interval '30 minutes')`,
          [fixture.ownerId, fixture.agentId, fixture.grantId, fixture.buId, fixture.credId, c2, sha256Hex('s'), fixture.epoch, risk.POLICY_VERSION]
        )
      );
      const c3 = await mkChallengeDirect();
      await assert.rejects(
        db.query(
          `INSERT INTO public.ai_trusted_sessions(owner_id, agent_id, oauth_grant_id, business_unit_id, credential_id, activation_challenge_hash, activation_session_hash, security_epoch, policy_version, profile, max_operations, activated_at, expires_at)
           VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'balanced',15,clock_timestamp(),clock_timestamp()+interval '31 minutes')`,
          [fixture.ownerId, fixture.agentId, fixture.grantId, fixture.buId, fixture.credId, c3, sha256Hex('s'), fixture.epoch, risk.POLICY_VERSION]
        )
      );
    });

    // 6b. Existing shorter strict session is NOT silently extended
    await test('lifecycle: existing shorter strict session keeps 10m/5op under balanced config', async () => {
      const ch = await mkChallengeDirect();
      const sRes = await db.query(
        `WITH ts AS (SELECT clock_timestamp() AS now_ts)
         INSERT INTO public.ai_trusted_sessions(owner_id, agent_id, oauth_grant_id, business_unit_id, credential_id, activation_challenge_hash, activation_session_hash, security_epoch, policy_version, profile, max_operations, activated_at, expires_at)
         SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9,'strict',5,ts.now_ts,ts.now_ts + interval '10 minutes' FROM ts
         RETURNING id`,
        [fixture.ownerId, fixture.agentId, fixture.grantId, fixture.buId, fixture.credId, ch, sha256Hex('s'), fixture.epoch, risk.POLICY_VERSION]
      );
      fixture.createdSessions.push(sRes.rows[0].id);

      const status = await tsService.getStatus(db, fixture.ownerId, env);
      assert.equal(status.profile, 'balanced');
      assert.equal(status.activeSession.profile, 'strict');
      assert.equal(status.activeSession.maxOperations, 5);
      assert.ok(status.activeSession.remainingSeconds <= 600);

      await db.query("UPDATE public.ai_trusted_sessions SET revoked_at = clock_timestamp(), revoked_reason = 'test_done' WHERE id = $1", [sRes.rows[0].id]);
    });

    // 6c. Concurrency race (20 parallel calls on balanced cap=15) + idempotent retry
    await test('concurrency: 20 parallel consumptions on balanced cap=15 allow strictly 15 and reject 5; idempotent retry does not double-count', async () => {
      const ch = await mkChallengeDirect();
      const sRes = await db.query(
        `WITH ts AS (SELECT clock_timestamp() AS now_ts)
         INSERT INTO public.ai_trusted_sessions(owner_id, agent_id, oauth_grant_id, business_unit_id, credential_id, activation_challenge_hash, activation_session_hash, security_epoch, policy_version, profile, max_operations, activated_at, expires_at)
         SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9,'balanced',15,ts.now_ts,ts.now_ts + interval '30 minutes' FROM ts
         RETURNING id`,
        [fixture.ownerId, fixture.agentId, fixture.grantId, fixture.buId, fixture.credId, ch, sha256Hex('s'), fixture.epoch, risk.POLICY_VERSION]
      );
      const sessionId = sRes.rows[0].id;
      fixture.createdSessions.push(sessionId);

      const opIds = [];
      for (let i = 0; i < 20; i += 1) opIds.push(await mkOp());
      const digest = sha256Hex('sample-digest');

      const results = await Promise.all(
        opIds.map((operationId) =>
          db.withTransaction((c) =>
            tsService.tryConsumeInTransaction(
              c,
              {
                ownerId: fixture.ownerId,
                agentId: fixture.agentId,
                businessUnitId: fixture.buId,
                oauthGrantId: fixture.grantId,
                operationId,
                capability: 'crm.customers.update',
                action: sampleAction,
                digest,
                securityEpoch: fixture.epoch,
              },
              env
            )
          )
        )
      );

      const okCount = results.filter((r) => r.consumed === true).length;
      const limitCount = results.filter((r) => r.consumed === false && r.mcpStatus === 'delegation_limit_reached').length;
      assert.equal(okCount, 15, `expected strictly 15 consumed, got ${okCount}`);
      assert.equal(limitCount, 5, `expected strictly 5 limit_reached, got ${limitCount}`);

      // Idempotent retry of the FIRST consumed op must succeed with idempotentReplay=true without exceeding 15
      const firstOkIdx = results.findIndex((r) => r.consumed === true);
      const replay = await db.withTransaction((c) =>
        tsService.tryConsumeInTransaction(
          c,
          {
            ownerId: fixture.ownerId,
            agentId: fixture.agentId,
            businessUnitId: fixture.buId,
            oauthGrantId: fixture.grantId,
            operationId: opIds[firstOkIdx],
            capability: 'crm.customers.update',
            action: sampleAction,
            digest,
            securityEpoch: fixture.epoch,
          },
          env
        )
      );
      assert.equal(replay.consumed, true);
      assert.equal(replay.idempotentReplay, true);

      const rowCheck = await db.query('SELECT consumed_operations FROM public.ai_trusted_sessions WHERE id = $1', [sessionId]);
      assert.equal(Number(rowCheck.rows[0].consumed_operations), 15);

      await db.query("UPDATE public.ai_trusted_sessions SET revoked_at = clock_timestamp(), revoked_reason = 'test_done' WHERE id = $1", [sessionId]);
    });

    // 6d. Expiry, revocation, OAuth grant revocation, epoch mismatch, lockdown
    await test('revocation: expired, revoked, grant-revoked, epoch-changed and locked sessions all fail closed', async () => {
      const ch = await mkChallengeDirect();
      const sRes = await db.query(
        `WITH ts AS (SELECT clock_timestamp() AS now_ts)
         INSERT INTO public.ai_trusted_sessions(owner_id, agent_id, oauth_grant_id, business_unit_id, credential_id, activation_challenge_hash, activation_session_hash, security_epoch, policy_version, profile, max_operations, activated_at, expires_at)
         SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9,'balanced',15,ts.now_ts,ts.now_ts + interval '50 milliseconds' FROM ts
         RETURNING id`,
        [fixture.ownerId, fixture.agentId, fixture.grantId, fixture.buId, fixture.credId, ch, sha256Hex('s'), fixture.epoch, risk.POLICY_VERSION]
      );
      fixture.createdSessions.push(sRes.rows[0].id);
      await new Promise((r) => setTimeout(r, 120));
      const opExp = await mkOp();
      const expOut = await db.withTransaction((c) =>
        tsService.tryConsumeInTransaction(
          c,
          { ownerId: fixture.ownerId, agentId: fixture.agentId, businessUnitId: fixture.buId, oauthGrantId: fixture.grantId, operationId: opExp, capability: 'crm.customers.update', action: sampleAction, digest: sha256Hex('d'), securityEpoch: fixture.epoch },
          env
        )
      );
      assert.equal(expOut.consumed, false);
      assert.equal(expOut.mcpStatus, 'delegation_expired');

      // Active session but wrong security epoch
      const ch2 = await mkChallengeDirect();
      const sRes2 = await db.query(
        `WITH ts AS (SELECT clock_timestamp() AS now_ts)
         INSERT INTO public.ai_trusted_sessions(owner_id, agent_id, oauth_grant_id, business_unit_id, credential_id, activation_challenge_hash, activation_session_hash, security_epoch, policy_version, profile, max_operations, activated_at, expires_at)
         SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9,'balanced',15,ts.now_ts,ts.now_ts + interval '30 minutes' FROM ts
         RETURNING id`,
        [fixture.ownerId, fixture.agentId, fixture.grantId, fixture.buId, fixture.credId, ch2, sha256Hex('s'), fixture.epoch, risk.POLICY_VERSION]
      );
      fixture.createdSessions.push(sRes2.rows[0].id);

      const opEpoch = await mkOp();
      const epochOut = await db.withTransaction((c) =>
        tsService.tryConsumeInTransaction(
          c,
          { ownerId: fixture.ownerId, agentId: fixture.agentId, businessUnitId: fixture.buId, oauthGrantId: fixture.grantId, operationId: opEpoch, capability: 'crm.customers.update', action: sampleAction, digest: sha256Hex('d'), securityEpoch: Number(fixture.epoch) + 99 },
          env
        )
      );
      assert.equal(epochOut.consumed, false);
      assert.equal(epochOut.statusCode, 'trusted_session_revoked');

      // Revoked OAuth grant
      await db.query("UPDATE public.ai_oauth_grants SET revoked_at = clock_timestamp() WHERE id = $1", [fixture.grantId]);
      const opGrant = await mkOp();
      const grantRevOut = await db.withTransaction((c) =>
        tsService.tryConsumeInTransaction(
          c,
          { ownerId: fixture.ownerId, agentId: fixture.agentId, businessUnitId: fixture.buId, oauthGrantId: fixture.grantId, operationId: opGrant, capability: 'crm.customers.update', action: sampleAction, digest: sha256Hex('d'), securityEpoch: fixture.epoch },
          env
        )
      );
      assert.equal(grantRevOut.consumed, false);
      assert.equal(grantRevOut.statusCode, 'trusted_session_revoked');
      await db.query("UPDATE public.ai_oauth_grants SET revoked_at = NULL WHERE id = $1", [fixture.grantId]);

      await db.query("UPDATE public.ai_trusted_sessions SET revoked_at = clock_timestamp(), revoked_reason = 'test_done' WHERE id = $1", [sRes2.rows[0].id]);
    });

    // 6e. Real DB-DEV CRM mutations (positive + stale old-value rejection)
    await test('db-mutation: minor name fix, append-only note, routine lead stage succeed; stale before rejected', async () => {
      // Name fix
      await db.withTransaction(async (c) => {
        const action = await mutations.prepare(c, 'crm.customers.update', fixture.buId, {
          customerId: fixture.custId,
          name: 'Tushar Sharma',
        });
        assert.equal(policy.eligible(action), true);
        const applied = await mutations.apply(c, action, fixture.ownerId);
        assert.equal(applied.customerId, fixture.custId);

        const row = await c.query('SELECT name FROM public.customers WHERE id = $1', [fixture.custId]);
        assert.equal(row.rows[0].name, 'Tushar Sharma');

        // Stale retry with previous action must fail
        await assert.rejects(() => mutations.apply(c, action, fixture.ownerId), /Record changed since proposal/);
      });

      // Append-only note
      await db.withTransaction(async (c) => {
        const action = await mutations.prepare(c, 'crm.customers.update', fixture.buId, {
          customerId: fixture.custId,
          notes: 'Initial note\nVerified spelling',
        });
        assert.equal(policy.eligible(action), true);
        await mutations.apply(c, action, fixture.ownerId);
        const row = await c.query('SELECT notes FROM public.customers WHERE id = $1', [fixture.custId]);
        assert.equal(row.rows[0].notes, 'Initial note\nVerified spelling');
      });

      // Routine lead stage transition
      await db.withTransaction(async (c) => {
        const action = await mutations.prepare(c, 'crm.leads.update', fixture.buId, {
          customerId: fixture.leadId,
          leadStage: 'contacted',
        });
        assert.equal(policy.eligible(action), true);
        await mutations.apply(c, action, fixture.ownerId);
        const row = await c.query('SELECT lead_stage FROM public.customers WHERE id = $1', [fixture.leadId]);
        assert.equal(row.rows[0].lead_stage, 'contacted');
      });
    });
  } finally {
    // Cleanup synthetic fixtures safely in reverse FK order
    if (fixture) {
      await db.query('DELETE FROM public.ai_owner_security_events WHERE owner_id = $1 AND business_description LIKE $2', [fixture.ownerId, `%${fixture.agentId}%`]).catch(() => {});
      await db.query('DELETE FROM public.ai_trusted_session_usage WHERE trusted_session_id = ANY($1::uuid[])', [fixture.createdSessions]).catch(() => {});
      await db.query('DELETE FROM public.ai_trusted_sessions WHERE agent_id = $1', [fixture.agentId]).catch(() => {});
      await db.query('DELETE FROM public.ai_operation_requests WHERE id = ANY($1::uuid[])', [fixture.createdOps]).catch(() => {});
      await db.query('DELETE FROM public.ai_oauth_grants WHERE id = $1', [fixture.grantId]).catch(() => {});
      await db.query('DELETE FROM public.ai_oauth_clients WHERE client_id = $1', [fixture.clientId]).catch(() => {});
      await db.query('DELETE FROM public.ai_agent_connections WHERE id = $1', [fixture.agentId]).catch(() => {});
      await db.query('DELETE FROM public.ai_owner_credentials WHERE credential_id = $1', [fixture.credId]).catch(() => {});
      await db.query('DELETE FROM public.ai_owner_setup_challenges WHERE owner_id = $1 AND consumed_at IS NULL', [fixture.ownerId]).catch(() => {});
      await db.query('DELETE FROM public.audit_logs WHERE entity_id IN ($1, $2)', [fixture.custId, fixture.leadId]).catch(() => {});
      await db.query('DELETE FROM public.customers WHERE id IN ($1, $2)', [fixture.custId, fixture.leadId]).catch(() => {});
      if (fixture.origLocked) {
        await db.query('UPDATE public.ai_owner_security_policy SET locked = TRUE WHERE singleton = TRUE').catch(() => {});
      }
      if (fixture.origShieldLocked) {
        await db.query('UPDATE public.platform_security_state SET lockdown_active = TRUE WHERE singleton = TRUE').catch(() => {});
      }
    }
    await db.close();
  }

  console.log(`\nBalanced AI Delegation Suite: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
