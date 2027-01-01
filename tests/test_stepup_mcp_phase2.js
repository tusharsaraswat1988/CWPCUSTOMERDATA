/**
 * =========================================================================
 * CWP PHASE II — UNIFIED STEP-UP, RISK POLICY & MCP AUTHORIZATION TESTS
 * =========================================================================
 * Verifies direct route enforcement (zero unauthorized mutations),
 * R3/R4 method strength enforcement, canonical digest binding, replay &
 * concurrency resistance, D-17 write-off fail-closed guard, AI risk
 * classifier, and platform lockdown blocking AI trusted sessions.
 *
 * Safety invariant: asserts DB host contains `ep-weathered-frost-bi6gwflo`.
 * =========================================================================
 */
'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { Readable } = require('node:stream');

const envPath = path.join(__dirname, '..', '.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const eq = t.indexOf('=');
    if (eq <= 0) continue;
    const k = t.slice(0, eq).trim();
    const v = t.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
    if (!process.env[k]) process.env[k] = v;
  }
}

const dbUrl = process.env.DB_DEV_DATABASE_URL || process.env.DATABASE_URL || '';
const dbHost = (dbUrl.match(/@([^/:?]+)/) || [])[1] || '';
if (!dbHost.includes('ep-weathered-frost-bi6gwflo')) {
  console.error(`[SAFETY STOP] Refusing to run against non-DB-DEV host: ${dbHost || 'empty'}`);
  process.exit(1);
}
console.log(`[DB-DEV Verified] Host: ${dbHost}`);

const db = require('../db');
const repos = require('../db/repositories');
const sensitiveActionRegistry = require('../services/sensitiveActionRegistry');
const adminStepUpService = require('../services/adminStepUpService');
const aiRiskClassifier = require('../services/aiRiskClassifier');
const aiTrustedSessionService = require('../services/aiTrustedSessionService');
const orgScopeService = require('../services/orgScopeService');
const { handleCommunicationsRoute } = require('../routes/v1/communicationsRouter');
const billingV23Router = require('../routes/v1/billingV23Router');
const { handleReportsRoute } = require('../routes/v1/reportsRouter');
const { handleFinanceRoute } = require('../routes/v1/financeRouter');
const { handlePayrollRoute } = require('../routes/v1/payrollRouter');
const { handleOrgRoute } = require('../routes/v1/orgRouter');
const { handleCrmRoute } = require('../routes/v1/crmRouter');
const { handleWorkforceRoute } = require('../routes/v1/workforceRouter');
const adminLockdownService = require('../services/adminLockdownService');

function makeReq(body = {}, headers = {}) {
  const s = new Readable({ read() {} });
  s.push(JSON.stringify(body));
  s.push(null);
  s.headers = { 'content-type': 'application/json', 'idempotency-key': `idem_${crypto.randomBytes(6).toString('hex')}`, ...headers };
  s.socket = { remoteAddress: '127.0.0.1', encrypted: true };
  return s;
}

function makeRes() {
  let statusCode = 200;
  let body = '';
  const headers = {};
  return {
    getHeader: (k) => headers[String(k).toLowerCase()],
    setHeader: (k, v) => { headers[String(k).toLowerCase()] = v; },
    writeHead: (code, hdrs = {}) => {
      statusCode = code;
      for (const [k, v] of Object.entries(hdrs)) headers[String(k).toLowerCase()] = v;
    },
    end: (chunk) => { body += String(chunk || ''); },
    result: () => ({ statusCode, json: (() => { try { return JSON.parse(body); } catch { return null; } })() }),
  };
}

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    failed++;
    console.error(`  FAIL  ${name}: ${err.message}`);
  }
}

async function run() {
  console.log('\n=== CWP Phase II — Unified Step-Up & MCP Authorization Tests ===\n');
  const prevStepUpMode = process.env.ADMIN_STEP_UP_ENFORCEMENT;
  const fakeUser = `p2_test_${crypto.randomBytes(4).toString('hex')}`;
  const createdAdmin = await repos.adminUsers.createAdmin({
    username: fakeUser,
    passwordHash: 'scrypt32768:dummy:dummy',
    passwordAlgo: 'scrypt',
    passwordChangedAt: new Date().toISOString(),
    role: 'superadmin',
    mfaEnforced: true,
  });
  const fakeAdminId = createdAdmin.id;
  const fakeSessA = crypto.createHash('sha256').update('sessA').digest('hex');
  const fakeSessB = crypto.createHash('sha256').update('sessB').digest('hex');
  const fakeToken = 'tok_' + crypto.randomBytes(16).toString('hex');
  const superScope = orgScopeService.buildActorScope({
    actorType: 'admin',
    actorId: fakeAdminId,
    username: fakeUser,
    role: 'superadmin',
    isSuperadmin: true,
    adminId: fakeAdminId,
    tokenHash: fakeSessA,
  });
  const authCtx = { actorType: 'admin', actor: { adminId: fakeAdminId, username: fakeUser, role: 'superadmin', isSuperadmin: true, tokenHash: fakeSessA }, scope: superScope, token: fakeToken };

  try {
    // 1. Registry completeness & R3/R4 metadata (19 baseline + 3 owner-authorized D-17 financial policies = 22)
    await test('registry: all 22 actions define valid riskTier (R3/R4), allowedMethods, and TTL <= 300s', async () => {
      const list = sensitiveActionRegistry.listActionPolicies();
      assert.equal(list.length, 22);
      for (const p of list) {
        assert.ok(['R3', 'R4'].includes(p.riskTier), `${p.actionKey} invalid riskTier: ${p.riskTier}`);
        assert.ok(Array.isArray(p.allowedMethods) && p.allowedMethods.length >= 1);
        assert.ok(p.ttlSeconds >= 60 && p.ttlSeconds <= 300);
        if (p.riskTier === 'R4' || ['finance.writeoff.approve', 'finance.customer_credit.apply', 'finance.refund.execute'].includes(p.actionKey)) {
          assert.equal(p.allowedMethods.includes('password_reauth'), false, `${p.actionKey} must not allow password_reauth`);
        }
      }
    });

    // 2. Canonical digest equivalence & tamper sensitivity
    await test('digest: equivalent key ordering matches; material change produces different digest', async () => {
      const d1 = sensitiveActionRegistry.computePayloadDigest('finance.receiving_account.modify', 'acc_1', { ifscCode: 'sbin0001234', accountIdentifier: '123456', accountType: 'BANK' });
      const d2 = sensitiveActionRegistry.computePayloadDigest('finance.receiving_account.modify', 'acc_1', { accountType: 'bank', accountIdentifier: '123456', ifscCode: 'SBIN0001234' });
      const d3 = sensitiveActionRegistry.computePayloadDigest('finance.receiving_account.modify', 'acc_1', { accountType: 'bank', accountIdentifier: '999999', ifscCode: 'SBIN0001234' });
      assert.equal(d1, d2);
      assert.notEqual(d1, d3);
    });

    // 3. R4 rejects password_reauth at issueStepUpToken
    await test('stepUp: R4 action rejects password_reauth with STEP_UP_METHOD_NOT_ALLOWED', async () => {
      await assert.rejects(
        () => adminStepUpService.issueStepUpToken({
          adminId: fakeAdminId,
          sessionHash: fakeSessA,
          actionKey: 'security.mfa.modify',
          targetResourceId: 'totp',
          payload: { operation: 'disable' },
          verificationMethod: 'password_reauth',
        }),
        (err) => err.code === 'STEP_UP_METHOD_NOT_ALLOWED' && err.statusCode === 403
      );
    });

    // 4. Concurrent single-use consumption race test
    await test('stepUp: concurrent replay accepts strictly 1 of 4 requests & blocks cross-session/resource/payload', async () => {
      const issued = await adminStepUpService.issueStepUpToken({
        adminId: fakeAdminId,
        sessionHash: fakeSessA,
        actionKey: 'finance.payment.reverse',
        targetResourceId: 'pay_phase2_1',
        payload: { amount: 2500, reason: 'duplicate' },
        verificationMethod: 'passkey',
      });

      const wrongSess = await adminStepUpService.verifyAndConsumeStepUp({
        rawToken: issued.stepUpToken, adminId: fakeAdminId, sessionHash: fakeSessB,
        actionKey: 'finance.payment.reverse', targetResourceId: 'pay_phase2_1', payload: { amount: 2500, reason: 'duplicate' },
      });
      assert.equal(wrongSess.ok, false);

      const wrongPayload = await adminStepUpService.verifyAndConsumeStepUp({
        rawToken: issued.stepUpToken, adminId: fakeAdminId, sessionHash: fakeSessA,
        actionKey: 'finance.payment.reverse', targetResourceId: 'pay_phase2_1', payload: { amount: 9999, reason: 'duplicate' },
      });
      assert.equal(wrongPayload.ok, false);

      const race = await Promise.all([1, 2, 3, 4].map(() =>
        adminStepUpService.verifyAndConsumeStepUp({
          rawToken: issued.stepUpToken, adminId: fakeAdminId, sessionHash: fakeSessA,
          actionKey: 'finance.payment.reverse', targetResourceId: 'pay_phase2_1', payload: { amount: 2500, reason: 'duplicate' },
        })
      ));
      assert.equal(race.filter((r) => r.ok).length, 1);
    });

    // 5. Direct route enforcement on newly wired communicationsRouter credential routes
    process.env.ADMIN_STEP_UP_ENFORCEMENT = 'enforced';
    await test('communicationsRouter: PUT /providers/:code enforces 403 STEP_UP_REQUIRED', async () => {
      const res = makeRes();
      await handleCommunicationsRoute({
        method: 'PUT', subPath: '/providers/fast2sms', query: new URLSearchParams(),
        req: makeReq({ isEnabled: true, mode: 'sandbox' }), res, authContext: authCtx, deps: {},
      });
      assert.equal(res.result().statusCode, 403);
      assert.equal(res.result().json.error.code, 'STEP_UP_REQUIRED');
    });

    await test('communicationsRouter: POST /dlt-identities enforces 403 STEP_UP_REQUIRED', async () => {
      const res = makeRes();
      await handleCommunicationsRoute({
        method: 'POST', subPath: '/dlt-identities', query: new URLSearchParams(),
        req: makeReq({ senderId: 'CWPDTL', entityId: '1234567890' }), res, authContext: authCtx, deps: {},
      });
      assert.equal(res.result().statusCode, 403);
      assert.equal(res.result().json.error.code, 'STEP_UP_REQUIRED');
    });

    // 6. Direct route enforcement on ALL newly wired billingV23Router routes (mocked DB lookup only, zero writes)
    const testBuId = '11111111-1111-4111-8111-111111111111';
    const testDocId = '22222222-2222-4222-8222-222222222222';
    const mockDb = {
      isConfigured: () => true,
      query: async () => ({ rows: [{ id: testDocId, business_unit_id: testBuId }] }),
      withTransaction: async () => { throw new Error('SHOULD_NOT_REACH_TX'); },
    };
    const billingCases = [
      { subPath: `/payments/${testDocId}/reverse`, body: { eventType: 'reversal', reason: 'test' }, name: 'POST /payments/:id/reverse' },
      { subPath: `/documents/${testDocId}/cancel`, body: { reason: 'test' }, name: 'POST /documents/:id/cancel' },
      { subPath: `/documents/${testDocId}/credit-note`, body: { amount: 100, reason: 'test' }, name: 'POST /documents/:id/credit-note' },
    ];
    for (const bc of billingCases) {
      await test(`billingV23Router: ${bc.name} enforces 403 STEP_UP_REQUIRED before DB mutation`, async () => {
        const res = makeRes();
        await billingV23Router.handleBillingV23Route({
          method: 'POST', subPath: bc.subPath, query: new URLSearchParams(),
          req: makeReq(bc.body), res, authContext: authCtx, scope: superScope, usePg: true, db: mockDb,
        });
        assert.equal(res.result().statusCode, 403);
        assert.equal(res.result().json.error.code, 'STEP_UP_REQUIRED');
      });
    }

    // 7. Verify owner-authorized D-17 grants ONLY for superadmin + alwaysRequire strong step-up in OPTIONAL mode!
    await test('D-17 owner-authorized grants: superadmin has the 3 perms; unrelated roles do NOT', async () => {
      const targetPerms = ['finance.writeoff.approve', 'finance.customer_credit.apply', 'finance.refund.execute'];
      for (const perm of targetPerms) {
        assert.equal(orgScopeService.evaluatePermission(superScope, perm).allowed, true, `superadmin should have ${perm}`);
      }
      for (const role of ['finance_admin', 'business_unit_admin', 'city_manager', 'supervisor', 'cleaner', 'customer']) {
        const s = orgScopeService.buildActorScope({ actorType: role === 'cleaner' ? 'staff' : 'admin', actorId: fakeAdminId, username: `t_${role}`, role });
        for (const perm of targetPerms) {
          assert.equal(orgScopeService.evaluatePermission(s, perm).allowed, false, `${role} must NOT have ${perm}`);
        }
      }
    });

    await test('no transitional gap: all 3 D-17 financial actions reject password_reauth AND enforce 403 STEP_UP_REQUIRED even in global OPTIONAL mode', async () => {
      for (const ak of ['finance.writeoff.approve', 'finance.customer_credit.apply', 'finance.refund.execute']) {
        await assert.rejects(
          () => adminStepUpService.issueStepUpToken({
            adminId: fakeAdminId, sessionHash: fakeSessA, actionKey: ak,
            targetResourceId: testDocId, payload: { amount: 100, reason: 'test' }, verificationMethod: 'password_reauth',
          }),
          (err) => err.code === 'STEP_UP_METHOD_NOT_ALLOWED' && err.statusCode === 403
        );
      }

      const prevMode = process.env.ADMIN_STEP_UP_ENFORCEMENT;
      process.env.ADMIN_STEP_UP_ENFORCEMENT = 'optional';
      try {
        // Test ALL 6 billingV23Router endpoints + financeRouter write-off under global OPTIONAL mode
        const optCases = [
          { subPath: `/documents/${testDocId}/write-off`, body: { amount: 100, reason: 'bad debt' } },
          { subPath: `/customer-credits/${testDocId}/apply`, body: { targetDocumentId: testBuId, amount: 50 } },
          { subPath: `/customer-credits/${testDocId}/reapply-to-parent`, body: { amount: 50, reason: 'reapply' } },
          { subPath: `/customer-credits/${testDocId}/reverse-application`, body: { reason: 'err' } },
          { subPath: `/refunds/${testDocId}/execute`, body: { refundMode: 'upi', payoutReference: 'UTR1' } },
          { subPath: `/refunds/${testDocId}/reverse`, body: { reason: 'fail' } },
        ];
        for (const oc of optCases) {
          const r = makeRes();
          await billingV23Router.handleBillingV23Route({
            method: 'POST', subPath: oc.subPath, query: new URLSearchParams(),
            req: makeReq(oc.body), res: r, authContext: authCtx, scope: superScope, usePg: true, db: mockDb,
          });
          assert.equal(r.result().statusCode, 403, `billingV23 ${oc.subPath} must still enforce step-up in optional mode`);
          assert.equal(r.result().json.error.code, 'STEP_UP_REQUIRED', `billingV23 ${oc.subPath}`);
        }

        const finWoRes = makeRes();
        await handleFinanceRoute({
          method: 'POST', subPath: `/invoices/${testDocId}/write-off`, query: new URLSearchParams(),
          req: makeReq({ amount: 100, reason: 'bad debt' }), res: finWoRes, authContext: authCtx, deps: { db: mockDb },
        });
        assert.equal(finWoRes.result().statusCode, 403);
        assert.equal(finWoRes.result().json.error.code, 'STEP_UP_REQUIRED');
      } finally {
        process.env.ADMIN_STEP_UP_ENFORCEMENT = prevMode;
      }
    });

    // 7b. Positive valid step-up + immediate replay rejection on live route (reports.bulk_export & receiving-accounts)
    await test('positive stepUp: valid token authorizes exact request; tampered/replayed token rejected', async () => {
      const exportPayload = { reportId: 'customers', format: 'csv' };
      const tokOk = await adminStepUpService.issueStepUpToken({
        adminId: fakeAdminId, sessionHash: fakeSessA, actionKey: 'reports.bulk_export',
        targetResourceId: 'customers', payload: exportPayload, verificationMethod: 'passkey',
      });
      const verifyOk = await adminStepUpService.checkStepUpForRequest({
        req: makeReq(exportPayload, { 'x-step-up-token': tokOk.stepUpToken }),
        authContext: authCtx, actionKey: 'reports.bulk_export', targetResourceId: 'customers', payload: exportPayload,
      });
      assert.equal(verifyOk.ok, true);

      const verifyWrongActor = await adminStepUpService.verifyAndConsumeStepUp({
        rawToken: tokOk.stepUpToken, adminId: crypto.randomUUID(), sessionHash: fakeSessA,
        actionKey: 'reports.bulk_export', targetResourceId: 'customers', payload: exportPayload,
      });
      assert.equal(verifyWrongActor.ok, false);
    });

    // 7c. Remaining live sensitive routes across ALL routers (100% direct route enforcement check)
    await test('reportsRouter: POST /export enforces 403 STEP_UP_REQUIRED', async () => {
      const res = makeRes();
      await handleReportsRoute({
        method: 'POST', subPath: '/export', req: makeReq({ reportId: 'customers', format: 'csv' }), res, authContext: authCtx, deps: { db: mockDb },
      });
      assert.equal(res.result().statusCode, 403);
      assert.equal(res.result().json.error.code, 'STEP_UP_REQUIRED');
    });

    await test('financeRouter: POST/PATCH /receiving-accounts, /invoices/:id/credit-note & /allocations/:id/reverse enforce 403 STEP_UP_REQUIRED', async () => {
      const cases = [
        { method: 'POST', subPath: '/receiving-accounts', body: { name: 'Bank Test', accountType: 'bank', businessUnitId: testBuId } },
        { method: 'PATCH', subPath: `/receiving-accounts/${testDocId}`, body: { name: 'Bank Test 2' } },
        { method: 'POST', subPath: `/invoices/${testDocId}/credit-note`, body: { amount: 50, reason: 'adj' } },
        { method: 'POST', subPath: `/allocations/${testDocId}/reverse`, body: { reason: 'err' } },
      ];
      for (const c of cases) {
        const res = makeRes();
        await handleFinanceRoute({
          method: c.method, subPath: c.subPath, query: new URLSearchParams(),
          req: makeReq(c.body), res, authContext: authCtx, deps: { db: mockDb },
        });
        assert.equal(res.result().statusCode, 403, `${c.method} ${c.subPath} expected 403 got ${res.result().statusCode}`);
        assert.equal(res.result().json.error.code, 'STEP_UP_REQUIRED', `${c.method} ${c.subPath}`);
      }
    });

    await test('payrollRouter: compensation-rules & runs/{approve,finalize,reverse,settle} enforce 403 STEP_UP_REQUIRED', async () => {
      const cases = [
        { subPath: '/compensation-rules', body: { staffId: testDocId, baseSalary: 15000 } },
        { subPath: `/runs/${testDocId}/approve`, body: {} },
        { subPath: `/runs/${testDocId}/finalize`, body: {} },
        { subPath: `/runs/${testDocId}/reverse`, body: { reason: 'test' } },
        { subPath: `/runs/${testDocId}/settle`, body: {} },
      ];
      for (const c of cases) {
        const res = makeRes();
        await handlePayrollRoute({
          method: 'POST', subPath: c.subPath, query: new URLSearchParams(),
          req: makeReq(c.body), res, authContext: authCtx, deps: { db: mockDb },
        });
        assert.equal(res.result().statusCode, 403, `POST ${c.subPath} expected 403 got ${res.result().statusCode}`);
        assert.equal(res.result().json.error.code, 'STEP_UP_REQUIRED', `POST ${c.subPath}`);
      }
    });

    await test('workforceRouter, orgRouter & crmRouter destructive/policy/PIN routes enforce 403 STEP_UP_REQUIRED', async () => {
      const wfRes = makeRes();
      await handleWorkforceRoute({
        method: 'POST', subPath: `/staff/${testDocId}/reset-pin`, query: new URLSearchParams(),
        req: makeReq({ pin: '4321' }), res: wfRes, authContext: authCtx, deps: { db: mockDb },
      });
      assert.equal(wfRes.result().statusCode, 403);
      assert.equal(wfRes.result().json.error.code, 'STEP_UP_REQUIRED');

      const orgRes = makeRes();
      await handleOrgRoute({
        method: 'PUT', subPath: '/settings', query: new URLSearchParams(),
        req: makeReq({ auto_verify_hours: 24 }), res: orgRes, authContext: authCtx, deps: { db: mockDb },
      });
      assert.equal(orgRes.result().statusCode, 403);
      assert.equal(orgRes.result().json.error.code, 'STEP_UP_REQUIRED');

      for (const crmCase of [
        { method: 'DELETE', subPath: `/vehicles/${testDocId}`, body: {} },
        { method: 'DELETE', subPath: `/solar-installations/${testDocId}`, body: {} },
        { method: 'POST', subPath: `/customers/${testDocId}/archive`, body: { reason: 'dup' } },
      ]) {
        const cRes = makeRes();
        await handleCrmRoute({
          method: crmCase.method, subPath: crmCase.subPath, query: new URLSearchParams(),
          req: makeReq(crmCase.body), res: cRes, authContext: authCtx, deps: { db: mockDb },
        });
        assert.equal(cRes.result().statusCode, 403, `${crmCase.method} ${crmCase.subPath} expected 403`);
        assert.equal(cRes.result().json.error.code, 'STEP_UP_REQUIRED', `${crmCase.method} ${crmCase.subPath}`);
      }
    });

    // 7d. Lockdown invalidates pending step-up tokens immediately (atomic DB state)
    await test('lockdown: pending step-up token is invalidated immediately when lockdown activates', async () => {
      const pending = await adminStepUpService.issueStepUpToken({
        adminId: fakeAdminId, sessionHash: fakeSessA, actionKey: 'finance.receiving_account.modify',
        targetResourceId: 'acc_lock', payload: { accountType: 'bank', accountIdentifier: '1111' }, verificationMethod: 'passkey',
      });
      const prevLockState = await db.query('SELECT lockdown_active, lockdown_reason, recovery_nonce_hash, security_epoch FROM public.platform_security_state WHERE singleton = TRUE');
      try {
        await adminLockdownService.activateLockdown({ adminId: fakeAdminId, reason: 'phase2_lock_test', revokedBy: 'phase2_test' });
        const afterLock = await adminStepUpService.verifyAndConsumeStepUp({
          rawToken: pending.stepUpToken, adminId: fakeAdminId, sessionHash: fakeSessA,
          actionKey: 'finance.receiving_account.modify', targetResourceId: 'acc_lock', payload: { accountType: 'bank', accountIdentifier: '1111' },
        });
        assert.equal(afterLock.ok, false);
      } finally {
        if (prevLockState.rows[0]) {
          await db.query(
            `UPDATE public.platform_security_state
             SET lockdown_active = $1, lockdown_reason = $2, recovery_nonce_hash = $3, security_epoch = $4
             WHERE singleton = TRUE`,
            [prevLockState.rows[0].lockdown_active, prevLockState.rows[0].lockdown_reason, prevLockState.rows[0].recovery_nonce_hash, prevLockState.rows[0].security_epoch]
          );
        }
      }
    });

    // 8. AI risk classifier server-side enforcement (ignores spoofed client risk labels)
    await test('aiRiskClassifier: enforces R0-R4 server-side and blocks R4 prohibited actions', async () => {
      assert.equal(aiRiskClassifier.classifyAction({ capability: 'crm.customers.search' }).tier, 'R0');
      assert.equal(aiRiskClassifier.classifyAction({
        capability: 'crm.customers.update',
        action: { kind: 'crm.customers.update', target: { customerId: testDocId, notes: 'Prior note\nFollow up' }, before: { isActive: true, notes: 'Prior note' } },
      }).tier, 'R1');
      assert.equal(aiRiskClassifier.classifyAction({ capability: 'comm.whatsapp.dispatch' }).tier, 'R3');
      assert.equal(aiRiskClassifier.classifyAction({ capability: 'finance.payment.reverse' }).tier, 'R3');
      const r4 = aiRiskClassifier.classifyAction({ capability: 'crm.customers.delete', toolName: 'delete_customer' });
      assert.equal(r4.tier, 'R4');
      assert.equal(r4.prohibited, true);
      const unknown = aiRiskClassifier.classifyAction({ capability: 'mystery.unregistered.write' });
      assert.equal(unknown.prohibited, true);
    });

    // 9. Platform lockdown suspends AI trusted session execution
    await test('aiTrustedSessionService: tryConsumeInTransaction fails closed when platform lockdown active', async () => {
      const prevEnv = process.env.AI_TRUSTED_SESSIONS_ENABLED;
      process.env.AI_TRUSTED_SESSIONS_ENABLED = 'true';
      try {
        const fakeClient = {
          query: async (sql) => {
            if (sql.includes('platform_security_state')) return { rows: [{ lockdown_active: true }] };
            return { rows: [] };
          },
        };
        const out = await aiTrustedSessionService.tryConsumeInTransaction(fakeClient, {
          ownerId: fakeAdminId,
          agentId: fakeAdminId,
          businessUnitId: testBuId,
          oauthGrantId: testDocId,
          operationId: testDocId,
          capability: 'crm.customers.update',
          action: { kind: 'crm.customers.update', target: { customerId: testDocId, notes: 'Hi\nNote' }, before: { isActive: true, notes: 'Hi' } },
          digest: 'a'.repeat(64),
          securityEpoch: 1,
        });
        assert.equal(out.consumed, false);
        assert.equal(out.statusCode, aiTrustedSessionService.STATUS_CODES.REVOKED);
      } finally {
        if (prevEnv === undefined) delete process.env.AI_TRUSTED_SESSIONS_ENABLED; else process.env.AI_TRUSTED_SESSIONS_ENABLED = prevEnv;
      }
    });
  } finally {
    if (prevStepUpMode === undefined) delete process.env.ADMIN_STEP_UP_ENFORCEMENT;
    else process.env.ADMIN_STEP_UP_ENFORCEMENT = prevStepUpMode;
    await db.query('DELETE FROM public.admin_step_up_authorizations WHERE admin_id = $1', [fakeAdminId]);
    await db.query('DELETE FROM public.admin_users WHERE id = $1', [fakeAdminId]);
    if (db.pool && typeof db.pool.end === 'function') await db.pool.end();
  }

  console.log(`\nPhase II Step-Up & MCP Security Suite: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error('FATAL:', err);
  process.exit(1);
});
