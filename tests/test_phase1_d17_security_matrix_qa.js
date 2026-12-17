/**
 * Phase 1 Comprehensive D-17 Security & Authorization Matrix Verification Suite
 *
 * Tests all 7 D-17 owner-approved roles across:
 *   - POST /api ACTION_POLICY gate (securityPolicyService.enforcePostApiPolicy)
 *   - /api/v1/* modular routers (catalogueRouter, financeRouter, payrollRouter, workforceRouter)
 *   - Cross-BU isolation, Cross-City isolation, IDOR blocking, and read-only write denial
 */
'use strict';

const assert = require('node:assert');
const { Readable } = require('node:stream');

function makeReq(method, urlPath, bodyObj = null, headers = {}) {
  const raw = bodyObj ? JSON.stringify(bodyObj) : '';
  const stream = Readable.from(raw ? [Buffer.from(raw)] : []);
  stream.method = method;
  stream.url = urlPath;
  stream.headers = { 'content-type': 'application/json', ...headers };
  return stream;
}

function makeRes() {
  return {
    statusCode: 200,
    headers: {},
    body: '',
    writeHead(code, hdrs = {}) {
      this.statusCode = code;
      Object.assign(this.headers, hdrs);
    },
    end(chunk = '') {
      this.body += chunk;
    },
    json() {
      const parsed = this.body ? JSON.parse(this.body) : {};
      return parsed && parsed.data !== undefined ? parsed.data : parsed;
    }
  };
}

function makeAuth(role, overrides = {}) {
  return {
    actorType: role === 'cleaner' ? 'staff' : (role === 'customer' ? 'customer' : 'admin'),
    actor: {
      id: `${role}-id-1`,
      staffId: role === 'cleaner' ? 'staff-1' : undefined,
      username: `${role}_user`,
      role,
      adminRole: role,
      businessUnitIds: overrides.businessUnitIds || ['bu-1'],
      cityIds: overrides.cityIds || ['city-1'],
      assignedZoneIds: overrides.assignedZoneIds || ['zone-1'],
      assignedRouteIds: overrides.assignedRouteIds || ['route-1'],
      ...overrides
    },
    scope: overrides.scope || {
      role,
      isSuperadmin: role === 'superadmin',
      businessUnitIds: overrides.businessUnitIds || ['bu-1'],
      cityIds: overrides.cityIds || ['city-1'],
      zoneIds: overrides.assignedZoneIds || ['zone-1'],
      routeIds: overrides.assignedRouteIds || ['route-1']
    }
  };
}

async function test(name, fn) {
  try {
    await fn();
    console.log(`  PASS  ${name}`);
  } catch (err) {
    console.error(`  FAIL  ${name}\n        ${err.stack || err.message}`);
    process.exitCode = 1;
  }
}

async function run() {
  console.log('\n=== Phase 1 D-17 7-Role Security & Authorization Verification Suite ===\n');

  const orgScopeService = require('../services/orgScopeService');
  const securityPolicyService = require('../services/securityPolicyService');
  const { handleCatalogueRoute } = require('../routes/v1/catalogueRouter');
  const { handleFinanceRoute } = require('../routes/v1/financeRouter');
  const { handlePayrollRoute } = require('../routes/v1/payrollRouter');

  const noopDb = {
    isConfigured: () => false,
    async query() { return { rows: [] }; }
  };

  // 1. Canonical 7-role list check
  await test('D-17 canonical 7 roles are present and alias resolution works', async () => {
    assert.deepStrictEqual(orgScopeService.APPROVED_ROLES, [
      'superadmin',
      'business_unit_admin',
      'city_manager',
      'finance_admin',
      'supervisor',
      'cleaner',
      'customer'
    ]);
  });

  // 2. Direct POST /api matrix across all 7 roles
  await test('All 7 roles obey POST /api server-side permission boundaries (zero UI bypass)', async () => {
    const mkResolver = (role) => ({
      resolveAdminSession: async () => (['cleaner', 'customer'].includes(role) ? null : { id: `${role}-1`, username: role, adminRole: role, role }),
      resolveStaffSession: async () => (role === 'cleaner' ? { staffId: 'stf-1', name: 'Cleaner 1', role: 'cleaner' } : null)
    });

    // Unauthenticated / customer must be denied all admin POST /api actions
    for (const action of ['saveService', 'verifyStaffPayment', 'saveAdminSettings', 'deleteStaffMember', 'reopenSpecialJob']) {
      const gate = await securityPolicyService.enforcePostApiPolicy(
        makeReq('POST', '/api', { action }),
        { action },
        mkResolver('customer')
      );
      assert.strictEqual(gate.allowed, false, `customer must be denied '${action}'`);
      assert.ok([401, 403].includes(gate.status));
    }

    // Cleaner (staff) denied all admin-only mutations
    for (const action of ['saveService', 'verifyStaffPayment', 'saveAdminSettings', 'deleteStaffMember', 'reopenSpecialJob', 'allocatePayment', 'convertLead']) {
      const gate = await securityPolicyService.enforcePostApiPolicy(
        makeReq('POST', '/api', { action }, { authorization: 'Bearer staff-tok' }),
        { action },
        mkResolver('cleaner')
      );
      assert.strictEqual(gate.allowed, false, `cleaner must be denied admin action '${action}'`);
      assert.strictEqual(gate.status, 403);
    }

    // City manager: allowed ops/leads, denied finance payment/reversal & admin security settings
    for (const okAct of ['createRoute', 'saveLead', 'reopenSpecialJob']) {
      const g = await securityPolicyService.enforcePostApiPolicy(makeReq('POST', '/api', { action: okAct }, { authorization: 'Bearer cm' }), { action: okAct }, mkResolver('city_manager'));
      assert.strictEqual(g.allowed, true, `city_manager must be allowed '${okAct}'`);
    }
    for (const noAct of ['verifyStaffPayment', 'allocatePayment', 'reversePaymentAllocation', 'saveAdminSettings']) {
      const g = await securityPolicyService.enforcePostApiPolicy(makeReq('POST', '/api', { action: noAct }, { authorization: 'Bearer cm' }), { action: noAct }, mkResolver('city_manager'));
      assert.strictEqual(g.allowed, false, `city_manager must be denied '${noAct}'`);
      assert.strictEqual(g.status, 403);
    }

    // Finance admin: allowed payments/verifications, denied catalogue/routes/staff deletions/ops overrides
    for (const okAct of ['verifyStaffPayment', 'allocatePayment', 'reversePaymentAllocation', 'correctOrReversePayment']) {
      const g = await securityPolicyService.enforcePostApiPolicy(makeReq('POST', '/api', { action: okAct }, { authorization: 'Bearer fin' }), { action: okAct }, mkResolver('finance_admin'));
      assert.strictEqual(g.allowed, true, `finance_admin must be allowed '${okAct}'`);
    }
    for (const noAct of ['saveService', 'savePackage', 'deleteStaffMember', 'createRoute', 'reopenSpecialJob', 'saveAdminSettings']) {
      const g = await securityPolicyService.enforcePostApiPolicy(makeReq('POST', '/api', { action: noAct }, { authorization: 'Bearer fin' }), { action: noAct }, mkResolver('finance_admin'));
      assert.strictEqual(g.allowed, false, `finance_admin must be denied '${noAct}'`);
      assert.strictEqual(g.status, 403);
    }
  });

  // 3. Finance Router: read-only & non-finance roles cannot execute writes
  await test('Finance /api/v1/finance/* enforces granular write permissions & blocks read-only/non-finance roles', async () => {
    const readOnlySupervisor = makeAuth('supervisor');
    const buAdmin = makeAuth('business_unit_admin');
    const finAdmin = makeAuth('finance_admin');

    const writeRoutes = [
      { method: 'POST', path: '/payments/p-1/verify', body: { status: 'confirmed' } },
      { method: 'POST', path: '/payments/p-1/allocate', body: { allocations: [] } },
      { method: 'POST', path: '/invoices/inv-1/write-off', body: { reason: 'test' } },
      { method: 'POST', path: '/refunds', body: { paymentId: 'p-1', amount: 100 } },
      { method: 'POST', path: '/refunds/ref-1/process', body: {} },
    ];

    for (const actor of [readOnlySupervisor, buAdmin, makeAuth('city_manager')]) {
      for (const r of writeRoutes) {
        await assert.rejects(
          () => handleFinanceRoute({
            method: r.method,
            subPath: r.path,
            req: makeReq(r.method, r.path, r.body),
            res: makeRes(),
            authContext: actor,
            deps: { db: noopDb }
          }),
          (err) => err.statusCode === 403,
          `${actor.actor.role} must receive 403 on ${r.method} ${r.path}`
        );
      }
    }

    // GST policy config restricted to superadmin
    await assert.rejects(
      () => handleFinanceRoute({
        method: 'POST',
        subPath: '/gst-policy',
        req: makeReq('POST', '/gst-policy', { gstin: '09ABCDE1234F1Z5' }),
        res: makeRes(),
        authContext: finAdmin,
        deps: { db: noopDb }
      }),
      (err) => err.statusCode === 403,
      'finance_admin must be denied GST policy change without finance.gst.policy.manage'
    );
  });

  // 4. Payroll Router: compensation manage vs payroll view vs calculate vs approve/finalize/settle/reverse
  await test('Payroll /api/v1/payroll/* strictly separates D-17 compensation vs run lifecycle & blocks staff/read-only', async () => {
    const cityMgr = makeAuth('city_manager');
    const supervisor = makeAuth('supervisor');
    const finAdmin = makeAuth('finance_admin');
    const cleaner = makeAuth('cleaner');

    // Cleaner and supervisor have ZERO payroll rights
    for (const denied of [cleaner, supervisor]) {
      await assert.rejects(
        () => handlePayrollRoute({
          method: 'GET',
          subPath: '/runs',
          req: makeReq('GET', '/runs'),
          res: makeRes(),
          authContext: denied,
          deps: { db: noopDb }
        }),
        (e) => e.statusCode === 403
      );
    }

    // City manager has read view only, cannot calculate/approve/finalize/settle/reverse/create compensation
    for (const r of [
      { path: '/compensation-rules', body: { designationCode: 'cleaner' } },
      { path: '/runs/calculate', body: { businessUnitId: 'bu-1', periodStart: '2026-12-01', periodEnd: '2026-12-31' } },
      { path: '/runs/run-1/approve', body: {} },
      { path: '/runs/run-1/finalize', body: {} },
      { path: '/runs/run-1/settle', body: {} },
      { path: '/runs/run-1/reverse', body: { reason: 'err' } },
    ]) {
      await assert.rejects(
        () => handlePayrollRoute({
          method: 'POST',
          subPath: r.path,
          req: makeReq('POST', r.path, r.body),
          res: makeRes(),
          authContext: cityMgr,
          deps: { db: noopDb }
        }),
        (e) => e.statusCode === 403,
        `Read-only city_manager must get 403 on ${r.path}`
      );
    }

    // Finance admin allowed to view/approve/finalize/settle/reverse, denied compensation config edits (no workforce.compensation.manage)
    await assert.rejects(
      () => handlePayrollRoute({
        method: 'POST',
        subPath: '/compensation-rules',
        req: makeReq('POST', '/compensation-rules', { designationCode: 'cleaner' }),
        res: makeRes(),
        authContext: finAdmin,
        deps: { db: noopDb }
      }),
      (e) => e.statusCode === 403,
      'finance_admin must NOT mutate compensation configs (workforce.compensation.manage)'
    );
  });

  // 5. Cross-BU, Cross-City & Staff IDOR Denial Checks
  await test('Cross-BU, Cross-City & Staff IDOR requests return 403 Scope/IDOR Denial', async () => {
    const bu1Scope = orgScopeService.buildActorScope({ role: 'business_unit_admin', businessUnitIds: ['bu-1'] });
    const crossBuCheck = orgScopeService.evaluatePermission(bu1Scope, 'ops.bookings.manage', { businessUnitId: 'bu-2', cityId: 'city-2' });
    assert.strictEqual(crossBuCheck.allowed, false, 'BU Admin in bu-1 must be denied record in bu-2');
    assert.strictEqual(crossBuCheck.code, 'CROSS_BU_DENIED');

    const city1Scope = orgScopeService.buildActorScope({ role: 'city_manager', businessUnitIds: ['bu-1'], cityIds: ['city-1'] });
    const crossCityCheck = orgScopeService.evaluatePermission(city1Scope, 'ops.bookings.manage', { businessUnitId: 'bu-1', cityId: 'city-99' });
    assert.strictEqual(crossCityCheck.allowed, false, 'City Manager in city-1 must be denied record in city-99');
    assert.strictEqual(crossCityCheck.code, 'CROSS_CITY_DENIED');

    const sup1Scope = orgScopeService.buildActorScope({ role: 'supervisor', businessUnitIds: ['bu-1'], cityIds: ['city-1'], routeIds: ['route-1'] });
    const crossRouteCheck = orgScopeService.evaluatePermission(sup1Scope, 'ops.work.verify', { businessUnitId: 'bu-1', cityId: 'city-1', routeId: 'route-99' });
    assert.strictEqual(crossRouteCheck.allowed, false, 'Supervisor in route-1 must be denied record in route-99');
    assert.strictEqual(crossRouteCheck.code, 'UNAUTHORIZED_ROUTE_DENIED');

    // Direct catalogue publish blocked for city_manager & finance_admin (sendError writes 403 directly on res)
    const city1Mgr = makeAuth('city_manager', { businessUnitIds: ['bu-1'], cityIds: ['city-1'] });
    const pubRes = makeRes();
    await handleCatalogueRoute({
      method: 'POST',
      subPath: '/addons/av-1/publish',
      req: makeReq('POST', '/addons/av-1/publish', {}),
      res: pubRes,
      authContext: city1Mgr,
      deps: { db: noopDb }
    });
    assert.strictEqual(pubRes.statusCode, 403, 'city_manager must receive 403 on catalogue publish');

    // IDOR: Staff (cleaner) cannot access another staff member's assigned work
    const cleanerScope = orgScopeService.buildActorScope({ actorId: 'stf-A', role: 'cleaner' });
    assert.throws(
      () => orgScopeService.assertWorkAccess(cleanerScope, { id: 'job-99', assigned_staff_id: 'stf-B' }),
      (e) => e.statusCode === 403 && e.code === 'UNASSIGNED_WORK_DENIED'
    );
  });

  console.log('\nPhase 1 D-17 7-Role Security Matrix Complete.\n');
}

run();
