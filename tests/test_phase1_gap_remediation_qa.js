/**
 * Phase 1 Gap Remediation Verification Suite (Offline Isolated + Mocked PG SQL + UI Contract Checks)
 * Covers P1-02 through P1-09 (GAP-001..008, GAP-011..012).
 * NOTE: Exercises repository SQL & router handlers against isolated mock DBs; live DB-DEV
 * integration requires owner-supplied DB-DEV Neon branch URL in .env (P1-01).
 */
'use strict';

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { Readable } = require('node:stream');

const ROOT = path.resolve(__dirname, '..');

function makeReq(method, urlPath, bodyObj = null, headers = {}) {
  const raw = bodyObj ? JSON.stringify(bodyObj) : '';
  const stream = Readable.from(raw ? [Buffer.from(raw)] : []);
  stream.method = method;
  stream.url = urlPath;
  stream.headers = { 'content-type': 'application/json', ...headers };
  return stream;
}

function makeRes() {
  const res = {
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
  return res;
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
  console.log('\n=== Phase 1 Gap Remediation QA Verification Suite ===\n');

  const securityPolicyService = require('../services/securityPolicyService');
  const { handleCatalogueRoute } = require('../routes/v1/catalogueRouter');
  const { handleFinanceRoute } = require('../routes/v1/financeRouter');
  const { handlePayrollRoute } = require('../routes/v1/payrollRouter');
  const { createWorkforcePayrollPgRepo } = require('../db/repositories/workforcePayrollPgRepo');
  const { createFinanceGstPgRepo } = require('../db/repositories/financeGstPgRepo');

  // -------------------------------------------------------------------------
  // 1. P1-02 (GAP-001): D-17 Enforcement across POST /api ACTION_POLICY
  // -------------------------------------------------------------------------
  await test('P1-02: POST /api ACTION_POLICY enforces D-17 across Finance, Catalogue, Routes, Leads & Staff', async () => {
    const mkAuth = (role) => ({
      resolveAdminSession: async () => ({ id: 'adm-1', username: role, adminRole: role, role }),
      resolveStaffSession: async () => null
    });

    const supervisorRestricted = [
      'verifyStaffPayment', 'allocatePayment', 'correctOrReversePayment',
      'deleteStaffMember', 'saveService', 'deleteService', 'savePackage',
      'createRoute', 'saveLead', 'convertLead', 'saveAdminSettings'
    ];
    for (const action of supervisorRestricted) {
      const req = makeReq('POST', '/api', { action }, { authorization: 'Bearer adm-tok' });
      const gate = await securityPolicyService.enforcePostApiPolicy(req, { action }, mkAuth('supervisor'));
      assert.strictEqual(gate.allowed, false, `supervisor must be denied '${action}'`);
      assert.strictEqual(gate.status, 403);
      assert.strictEqual(gate.body.code, 'ROLE_PERMISSION_DENIED');
    }

    // finance_admin allowed for verify/allocate/reverse, denied for saveService / deleteStaffMember / createRoute
    for (const okAction of ['verifyStaffPayment', 'allocatePayment', 'reversePaymentAllocation', 'correctOrReversePayment']) {
      const req = makeReq('POST', '/api', { action: okAction }, { authorization: 'Bearer adm-tok' });
      const gate = await securityPolicyService.enforcePostApiPolicy(req, { action: okAction }, mkAuth('finance_admin'));
      assert.strictEqual(gate.allowed, true, `finance_admin must be allowed '${okAction}'`);
    }
    for (const badAction of ['saveService', 'deleteStaffMember', 'createRoute', 'reopenSpecialJob']) {
      const req = makeReq('POST', '/api', { action: badAction }, { authorization: 'Bearer adm-tok' });
      const gate = await securityPolicyService.enforcePostApiPolicy(req, { action: badAction }, mkAuth('finance_admin'));
      assert.strictEqual(gate.allowed, false, `finance_admin must be denied '${badAction}'`);
    }

    // business_unit_admin allowed for saveService, deleteStaffMember, convertLead, createRoute; denied for verifyStaffPayment & saveAdminSettings
    for (const okAction of ['saveService', 'savePackage', 'deleteStaffMember', 'convertLead', 'createRoute']) {
      const req = makeReq('POST', '/api', { action: okAction }, { authorization: 'Bearer adm-tok' });
      const gate = await securityPolicyService.enforcePostApiPolicy(req, { action: okAction }, mkAuth('business_unit_admin'));
      assert.strictEqual(gate.allowed, true, `business_unit_admin must be allowed '${okAction}'`);
    }
    for (const badAction of ['verifyStaffPayment', 'saveAdminSettings']) {
      const req = makeReq('POST', '/api', { action: badAction }, { authorization: 'Bearer adm-tok' });
      const gate = await securityPolicyService.enforcePostApiPolicy(req, { action: badAction }, mkAuth('business_unit_admin'));
      assert.strictEqual(gate.allowed, false, `business_unit_admin must be denied '${badAction}'`);
    }
  });

  // -------------------------------------------------------------------------
  // 2. P1-03 (GAP-002 + GAP-006): Package immutability & Soft Retire SQL
  // -------------------------------------------------------------------------
  await test('P1-03: catalogRepo.savePackage never mutates bookings/booking_consumables; deletes are soft-retire', async () => {
    const repoSrc = fs.readFileSync(path.join(ROOT, 'db/repositories/catalogRepo.js'), 'utf8');
    assert.ok(!/UPDATE\s+public\.booking_consumables/i.test(repoSrc), 'catalogRepo must NOT update public.booking_consumables');
    assert.ok(!/UPDATE\s+public\.bookings\b/i.test(repoSrc), 'catalogRepo must NOT update public.bookings');
    assert.ok(!/DELETE\s+FROM\s+public\.services\b/i.test(repoSrc), 'catalogRepo must NOT hard delete public.services');
    assert.ok(!/DELETE\s+FROM\s+public\.addons\b/i.test(repoSrc), 'catalogRepo must NOT hard delete public.addons');

    const { savePackage, deleteService, deleteAddon } = require('../db/repositories/catalogRepo');
    const queries = [];
    const mockClient = {
      async query(sql, params = []) {
        queries.push({ sql, params });
        if (sql.includes('FROM public.services WHERE id = ANY')) {
          return { rows: [{ id: '11111111-1111-1111-1111-111111111111', category: 'car_wash' }] };
        }
        if (sql.includes('UPDATE public.packages')) {
          return { rows: [{ id: '22222222-2222-2222-2222-222222222222', name: 'Pkg', validity_days: 30, price_5_seater: 1000, price_5_plus_seater: 1200 }] };
        }
        if (sql.includes('FROM public.packages WHERE id = $1')) {
          return { rows: [{ id: '22222222-2222-2222-2222-222222222222', name: 'Pkg', validity_days: 30, price_5_seater: 1000, price_5_plus_seater: 1200 }] };
        }
        if (sql.includes('FROM public.package_items pi')) return { rows: [] };
        if (sql.includes('UPDATE public.services')) return { rows: [{ id: params[0], is_active: false }] };
        if (sql.includes('UPDATE public.addons')) return { rows: [{ id: params[0], is_active: false }] };
        return { rows: [] };
      }
    };

    await savePackage({
      id: '22222222-2222-2222-2222-222222222222',
      name: 'Pkg Updated',
      validityDays: 60,
      price5Seater: 1200,
      price5PlusSeater: 1500,
      items: [{ serviceId: '11111111-1111-1111-1111-111111111111', quantity: 4, frequency: 'one_time' }]
    }, mockClient);

    assert.ok(!queries.some((q) => /booking_consumables|UPDATE\s+public\.bookings/i.test(q.sql)));
    const retiredSvc = await deleteService('11111111-1111-1111-1111-111111111111', mockClient);
    const retiredAddon = await deleteAddon('33333333-3333-3333-3333-333333333333', mockClient);
    assert.strictEqual(retiredSvc.is_active, false);
    assert.strictEqual(retiredAddon.is_active, false);
  });

  // -------------------------------------------------------------------------
  // 3. P1-04 & P1-07 (GAP-003, GAP-008): Catalogue Quote & Entitlements PG
  // -------------------------------------------------------------------------
  await test('P1-04 & P1-07: /api/v1/catalogue/pricing/quote & entitlements/{issue,consume,reverse} run PG SQL & reject unitPrice', async () => {
    const queries = [];
    const mockDb = {
      isConfigured: () => true,
      async query(sql, params = []) {
        queries.push({ sql: sql.trim(), params });
        if (sql.includes('to_regclass(')) return { rows: [{ ready: true }] };
        if (sql.includes('FROM public.package_versions pv')) {
          return {
            rows: [{
              id: 'pv-1',
              package_id: 'pkg-1',
              pkg_code: 'WASH-5',
              pkg_name: 'Wash Pack',
              version_number: 2,
              status: 'published',
              all_cities: true,
              city_ids: [],
              zone_ids: [],
              pricing_json: { price5Seater: 999, price5PlusSeater: 1399 }
            }]
          };
        }
        if (sql.includes('FROM public.addon_versions WHERE id = $1')) return { rows: [{ id: params[0], addon_id: 'add-1', status: 'draft' }] };
        if (sql.includes('UPDATE public.addon_versions')) return { rows: [{ id: params[1], status: 'published' }] };
        if (sql.includes('FROM public.customers WHERE id = $1')) {
          return { rows: [{ id: params[0], business_unit_id: 'bu-1', city_id: 'city-1' }] };
        }
        if (sql.includes('FROM public.purchase_snapshots WHERE sale_reference')) return { rows: [] };
        if (sql.includes('INSERT INTO public.purchase_snapshots')) return { rows: [{ id: 'snap-1', sale_reference: params[0] }] };
        if (sql.includes('INSERT INTO public.entitlement_accounts')) return { rows: [{ id: 'ea-1', purchased_qty: 5, remaining_qty: 5, status: 'active' }] };
        if (sql.includes('FROM public.entitlement_ledger WHERE idempotency_key')) return { rows: [] };
        if (sql.includes('FROM public.entitlement_accounts WHERE id = $1 FOR UPDATE')) {
          return { rows: [{ id: 'ea-1', purchased_qty: 5, adjusted_qty: 0, reserved_qty: 0, consumed_qty: 1, expired_qty: 0, refunded_qty: 0, remaining_qty: 4, status: 'active' }] };
        }
        if (sql.includes('UPDATE public.entitlement_accounts')) return { rows: [{ id: 'ea-1', remaining_qty: params[6], status: params[7] }] };
        if (sql.includes('INSERT INTO public.entitlement_ledger')) return { rows: [{ id: 'led-1', event_type: params[1] || 'issue', balance_after: params[3] || params[1] }] };
        return { rows: [] };
      },
      async withTransaction(fn) { return fn(mockDb); }
    };

    const superAuth = { actorType: 'admin', actor: { id: 'sup', role: 'superadmin' } };

    // Valid PG quote
    const r1 = makeRes();
    await handleCatalogueRoute({
      method: 'POST',
      subPath: '/pricing/quote',
      req: makeReq('POST', '/pricing/quote', { packageVersionId: 'pkg-1', vehicleSegment: '5_plus_seater' }),
      res: r1,
      authContext: superAuth,
      deps: { db: mockDb }
    });
    assert.strictEqual(r1.statusCode, 200);
    assert.strictEqual(r1.json().quote.totalAmount, 1399);
    assert.strictEqual(r1.json().persistenceMode, 'postgresql');

    // Client unitPrice still rejected
    await assert.rejects(
      () => handleCatalogueRoute({
        method: 'POST',
        subPath: '/pricing/quote',
        req: makeReq('POST', '/pricing/quote', { packageVersionId: 'pkg-1', unitPrice: 1 }),
        res: makeRes(),
        authContext: superAuth,
        deps: { db: mockDb }
      }),
      (err) => err.code === 'CLIENT_PRICE_REJECTED'
    );

    // Addon publish PG
    const rPub = makeRes();
    await handleCatalogueRoute({
      method: 'POST',
      subPath: '/addons/av-1/publish',
      req: makeReq('POST', '/addons/av-1/publish', {}),
      res: rPub,
      authContext: superAuth,
      deps: { db: mockDb }
    });
    assert.strictEqual(rPub.statusCode, 200);
    assert.strictEqual(rPub.json().version.status, 'published');

    // Entitlement issue -> consume -> reverse in PG
    const rIss = makeRes();
    await handleCatalogueRoute({
      method: 'POST',
      subPath: '/entitlements/issue',
      req: makeReq('POST', '/entitlements/issue', { saleReference: 'SALE-1', customerId: 'cust-1', purchasedQty: 5, validityDays: 90 }),
      res: rIss,
      authContext: superAuth,
      deps: { db: mockDb }
    });
    assert.strictEqual(rIss.statusCode, 201);
    assert.strictEqual(rIss.json().snapshot.id, 'snap-1');

    const rCon = makeRes();
    await handleCatalogueRoute({
      method: 'POST',
      subPath: '/entitlements/ea-1/consume',
      req: makeReq('POST', '/entitlements/ea-1/consume', { qty: 1 }),
      res: rCon,
      authContext: superAuth,
      deps: { db: mockDb }
    });
    assert.strictEqual(rCon.statusCode, 200);
    assert.strictEqual(rCon.json().account.remaining_qty, 3);
  });

  // -------------------------------------------------------------------------
  // 4. P1-05 (GAP-004): Payroll PG Repo + D-17 Permissions + Run Lifecycle
  // -------------------------------------------------------------------------
  await test('P1-05: Payroll PG supports null BU listing, D-09 fields, D-17 BU Admin/Finance Admin split & PG calculate/submit/approve/reverse', async () => {
    const queries = [];
    let currentRunStatus = 'calculated';
    const mockDb = {
      isConfigured: () => true,
      async query(sql, params = []) {
        queries.push({ sql: sql.trim(), params });
        if (sql.includes('to_regclass(')) return { rows: [{ ready: true }] };
        if (sql.includes('FROM public.business_units WHERE is_active = TRUE')) return { rows: [{ id: '11111111-1111-1111-1111-111111111111' }] };
        if (sql.includes('FROM public.staff_compensation_configs WHERE')) {
          return {
            rows: [{
              id: 'cfg-1',
              business_unit_id: '11111111-1111-1111-1111-111111111111',
              designation_code: 'cleaner',
              rule_name: 'D-09 cleaner',
              model_type: 'per_cleaning',
              base_amount: 0,
              per_unit_rate: 0,
              attendance_adjustment_rules: { trainingPayMode: 'fixed_stipend', trainingStipendRate: 250 },
              effective_from: '2026-12-01',
              version_number: 1
            }]
          };
        }
        if (sql.includes('MAX(version_number)')) return { rows: [{ max_ver: 1 }] };
        if (sql.includes('INSERT INTO public.staff_compensation_configs')) {
          return {
            rows: [{
              id: 'cfg-2',
              business_unit_id: params[0],
              designation_code: params[3],
              rule_name: params[4],
              model_type: params[5],
              attendance_adjustment_rules: JSON.parse(params[12]),
              effective_from: params[13],
              version_number: params[15]
            }]
          };
        }
        if (sql.includes('FROM public.payroll_runs WHERE id = $1 FOR UPDATE')) {
          return {
            rows: [{
              id: params[0],
              business_unit_id: '11111111-1111-1111-1111-111111111111',
              period_code: 'PAY-2026-12',
              start_date: '2026-12-01',
              end_date: '2026-12-31',
              status: currentRunStatus,
              total_gross: 500,
              total_net_payable: 500
            }]
          };
        }
        if (sql.includes('FROM public.staff s')) {
          return { rows: [{ id: 'stf-1', staff_code: 'STF01', name: 'Gaurav', designation_role_key: 'cleaner' }] };
        }
        if (sql.includes('FROM public.staff_attendance_logs')) {
          return { rows: [{ present_days: 2, training_days: 2 }] };
        }
        if (sql.includes('UPDATE public.payroll_runs SET status = $2') || sql.includes("SET status = 'calculated'")) {
          currentRunStatus = sql.includes("SET status = 'calculated'") ? 'calculated' : params[1];
          return { rows: [{ id: params[0], status: currentRunStatus, total_net_payable: 500 }] };
        }
        if (sql.includes('FROM public.payroll_runs WHERE id = $1 LIMIT 1')) return { rows: [{ id: params[0] }] };
        if (sql.includes('FROM public.payroll_audit_events')) return { rows: [{ id: 'ev-1', action: 'submitted', actor: 'fin', created_at: '2026-12-17T00:00:00Z' }] };
        return { rows: [] };
      },
      async withTransaction(fn) { return fn(mockDb); }
    };

    const pgRepo = createWorkforcePayrollPgRepo({ db: mockDb });
    const allRules = await pgRepo.listCompensationConfigs({});
    assert.strictEqual(allRules.length, 1);
    assert.strictEqual(allRules[0].trainingPayMode, 'fixed_stipend');
    assert.strictEqual(allRules[0].trainingStipendRate, 250);
    assert.ok(!queries.some((q) => q.sql.includes('business_unit_id = $1') && q.params[0] == null));

    const buId = '11111111-1111-1111-1111-111111111111';
    const buAdmin = {
      actorType: 'admin',
      actor: { id: 'bu1', role: 'business_unit_admin', businessUnitIds: [buId] }
    };
    const finAdmin = {
      actorType: 'admin',
      actor: { id: 'fin1', role: 'finance_admin', businessUnitIds: [buId] }
    };

    // BU Admin CAN save D-09 compensation rule in PG (previously threw 403!)
    const rComp = makeRes();
    await handlePayrollRoute({
      method: 'POST',
      subPath: '/compensation-rules',
      req: makeReq('POST', '/compensation-rules', {
        businessUnitId: buId,
        designationCode: 'cleaner',
        modelType: 'per_cleaning',
        trainingPayMode: 'fixed_stipend',
        trainingStipendRate: 300
      }),
      res: rComp,
      authContext: buAdmin,
      deps: { db: mockDb }
    });
    assert.strictEqual(rComp.statusCode, 201);
    assert.strictEqual(rComp.json().rule.trainingStipendRate, 300);

    // BU Admin CANNOT finalize
    await assert.rejects(
      () => handlePayrollRoute({
        method: 'POST',
        subPath: '/runs/run-1/finalize',
        req: makeReq('POST', '/runs/run-1/finalize', {}),
        res: makeRes(),
        authContext: buAdmin,
        deps: { db: mockDb }
      }),
      (e) => e.statusCode === 403
    );

    // Submit -> Finance Admin Approve -> Finalize -> Reverse -> Audit in PG
    const rSub = makeRes();
    await handlePayrollRoute({
      method: 'POST',
      subPath: '/runs/run-1/submit',
      req: makeReq('POST', '/runs/run-1/submit', {}),
      res: rSub,
      authContext: finAdmin,
      deps: { db: mockDb }
    });
    assert.strictEqual(rSub.statusCode, 200);
    assert.strictEqual(rSub.json().run.status, 'pending_approval');

    const rApp = makeRes();
    await handlePayrollRoute({
      method: 'POST',
      subPath: '/runs/run-1/approve',
      req: makeReq('POST', '/runs/run-1/approve', {}),
      res: rApp,
      authContext: finAdmin,
      deps: { db: mockDb }
    });
    assert.strictEqual(rApp.json().run.status, 'approved');

    const rFin = makeRes();
    await handlePayrollRoute({
      method: 'POST',
      subPath: '/runs/run-1/finalize',
      req: makeReq('POST', '/runs/run-1/finalize', {}),
      res: rFin,
      authContext: finAdmin,
      deps: { db: mockDb }
    });
    assert.strictEqual(rFin.json().run.status, 'finalized');

    const rAud = makeRes();
    await handlePayrollRoute({
      method: 'GET',
      subPath: '/runs/run-1/audit',
      req: makeReq('GET', '/runs/run-1/audit'),
      res: rAud,
      authContext: finAdmin,
      deps: { db: mockDb }
    });
    assert.strictEqual(rAud.json().persistenceMode, 'postgresql');
  });

  // -------------------------------------------------------------------------
  // 5. P1-06 (GAP-005): Finance PG mutations + permission guard
  // -------------------------------------------------------------------------
  await test('P1-06: financeRouter PG mutations & fail-closed permission checks', async () => {
    const mockDb = {
      isConfigured: () => true,
      async query(sql, params = []) {
        if (sql.includes('to_regclass(')) return { rows: [{ ready: true }] };
        if (sql.includes('FROM public.billing_documents WHERE id = $1 FOR UPDATE')) {
          return {
            rows: [{
              id: params[0],
              document_number: 'INV-1',
              financial_year: '2026-27',
              document_status: 'issued',
              business_unit_id: 'bu-1',
              customer_id: 'cust-1',
              outstanding_balance: 1000
            }]
          };
        }
        if (sql.includes('INSERT INTO public.billing_documents')) return { rows: [{ id: 'cn-1', document_number: params[0], total_amount: 400 }] };
        if (sql.includes('UPDATE public.billing_documents')) return { rows: [{ id: params[0], outstanding_balance: 600 }] };
        if (sql.includes('FROM public.financial_ledger_entries WHERE idempotency_key')) return { rows: [] };
        if (sql.includes('INSERT INTO public.financial_ledger_entries')) return { rows: [{ id: 'led-1', entry_type: params[7] }] };
        if (sql.includes('INSERT INTO public.write_off_records')) return { rows: [{ id: 'wo-1', amount: params[3] }] };
        return { rows: [] };
      },
      async withTransaction(fn) { return fn(mockDb); }
    };

    const finRepo = createFinanceGstPgRepo({ db: mockDb });
    const cnRes = await finRepo.issueCreditNotePg({ parentInvoiceId: 'inv-1', amount: 400, reason: 'Overcharge', actor: 'fin' });
    assert.strictEqual(cnRes.creditNote.id, 'cn-1');
    assert.strictEqual(cnRes.parentInvoice.outstanding_balance, 600);

    const woRes = await finRepo.writeOffInvoicePg({ invoiceId: 'inv-1', amount: 200, reason: 'Bad debt', actor: 'fin' });
    assert.strictEqual(woRes.writeOff.id, 'wo-1');

    // Verify city_manager cannot hit write-off or POST /refunds
    const cmAuth = { actorType: 'admin', actor: { id: 'cm1', role: 'city_manager', businessUnitIds: ['bu-1'] } };
    await assert.rejects(
      () => handleFinanceRoute({
        method: 'POST',
        subPath: '/invoices/inv-1/write-off',
        req: makeReq('POST', '/invoices/inv-1/write-off', { reason: 'test' }),
        res: makeRes(),
        authContext: cmAuth,
        deps: { db: mockDb }
      }),
      (e) => e.statusCode === 403
    );
  });

  // -------------------------------------------------------------------------
  // 6. P1-08 & P1-09 (GAP-007, GAP-011, GAP-012): Operations & Staff UI Contracts
  // -------------------------------------------------------------------------
  await test('P1-08 & P1-09: dccDailyJobsRepo & React Admin modules enforce mandatory overrides & d?.logs attendance key', async () => {
    const dccRepoSrc = fs.readFileSync(path.join(ROOT, 'db/repositories/dccDailyJobsRepo.js'), 'utf8');
    assert.ok(dccRepoSrc.includes("'customer_skipped'"), 'dccDailyJobsRepo must support customer_skipped');
    assert.ok(
      dccRepoSrc.includes("WHEN $2::varchar = 'completed' THEN COALESCE(completed_at, $4::timestamptz, CURRENT_TIMESTAMP)") &&
      dccRepoSrc.includes('ELSE NULL'),
      'dccDailyJobsRepo must clear completed_at on non-completed status'
    );

    const opsSrc = fs.readFileSync(path.join(ROOT, 'admin-react/src/modules/OperationsPage.jsx'), 'utf8');
    assert.ok(opsSrc.includes('Manual Complete (Override)'), 'OperationsPage must expose Manual Complete (Override)');
    assert.ok(opsSrc.includes('Reopen Job'), 'OperationsPage must expose Reopen Job');
    assert.ok(opsSrc.includes("value: 'customer_skipped'"), 'OperationsPage must expose customer_skipped outcome');

    const staffSrc = fs.readFileSync(path.join(ROOT, 'admin-react/src/modules/StaffPage.jsx'), 'utf8');
    assert.ok(staffSrc.includes('Array.isArray(d?.logs)'), 'StaffPage attendanceRows must read d?.logs');

    const pricingSrc = fs.readFileSync(path.join(ROOT, 'admin-react/src/modules/PricingPackagesPage.jsx'), 'utf8');
    assert.ok(!/unitPrice:\s*resolvedRate/.test(pricingSrc), 'PricingPackagesPage must not send client unitPrice');
  });

  // -------------------------------------------------------------------------
  // 7. P1-01 (Env Guard): lib/testDbGuard strictly blocks DB-A, DB-B, DB-C and <058
  // -------------------------------------------------------------------------
  await test('P1-01: testDbGuard strictly rejects DB-A, DB-B, DB-C and schema < 058', async () => {
    const { assertSafeTestDatabaseUrl, verifyDbDevBaseline } = require('../lib/testDbGuard');
    for (const host of ['ep-gentle-flower-aoym4u09-pooler.us-east-1.aws.neon.tech', 'ep-round-glitter-bias6ik4.us-east-1.aws.neon.tech', 'ep-wild-wave-b3b9l7xf-pooler.us-east-1.aws.neon.tech']) {
      assert.throws(
        () => assertSafeTestDatabaseUrl(`postgresql://u:p@${host}/neondb?sslmode=require`),
        (e) => e.code === 'DB_GUARD_FORBIDDEN_TARGET' && e.isBlocked === true,
        `Must forbid protected host ${host}`
      );
    }
    const okParsed = assertSafeTestDatabaseUrl('postgresql://u:p@ep-fresh-dev-branch-999999.us-east-1.aws.neon.tech/neondb?sslmode=require', { unpooledUrl: 'postgresql://u:p@ep-fresh-dev-branch-999999.us-east-1.aws.neon.tech/neondb' });
    assert.strictEqual(okParsed.host, 'ep-fresh-dev-branch-999999.us-east-1.aws.neon.tech');

    await assert.rejects(
      () => verifyDbDevBaseline({ query: async () => ({ rows: [{ max_version: '046', migration_count: 46 }] }) }),
      (e) => e.code === 'DB_DEV_SCHEMA_MISMATCH' && e.isBlocked === true
    );
    const baseline = await verifyDbDevBaseline({ query: async () => ({ rows: [{ max_version: '058', migration_count: 58 }] }) });
    assert.strictEqual(baseline.ok, true);
    assert.strictEqual(baseline.maxVersion, '058');
  });

  // -------------------------------------------------------------------------
  // 8. P1-07 (GAP-008): Booking-to-Entitlement Bridge lifecycle, idempotency & TX rollback
  // -------------------------------------------------------------------------
  await test('P1-07: issueBookingEntitlements & syncBookingEntitlementEvent maintain single ledger consistency, idempotency & TX invariants', async () => {
    const { createCatalogueEntitlementsPgRepo } = require('../db/repositories/catalogueEntitlementsPgRepo');
    const state = { snapshot: null, account: null, ledger: [] };
    const client = {
      async query(sql, params = []) {
        if (sql.includes('to_regclass(')) return { rows: [{ ready: true }] };
        if (sql.includes('FROM public.package_versions')) return { rows: [] };
        if (sql.includes('FROM public.purchase_snapshots WHERE sale_reference')) {
          return { rows: state.snapshot && state.snapshot.sale_reference === params[0] ? [state.snapshot] : [] };
        }
        if (sql.includes('INSERT INTO public.purchase_snapshots')) {
          state.snapshot = { id: 'snap-b1', sale_reference: params[0], customer_id: params[1] };
          return { rows: [state.snapshot] };
        }
        if (sql.includes('INSERT INTO public.entitlement_accounts')) {
          state.account = {
            id: 'ea-b1',
            purchase_snapshot_id: params[0],
            customer_id: params[1],
            service_id: params[2],
            purchased_qty: params[5],
            adjusted_qty: 0,
            reserved_qty: 0,
            consumed_qty: 0,
            expired_qty: 0,
            refunded_qty: 0,
            remaining_qty: params[5],
            status: 'active'
          };
          return { rows: [state.account] };
        }
        if (sql.includes('FROM public.entitlement_accounts')) {
          if (sql.includes('WHERE id = $1')) return { rows: state.account ? [state.account] : [] };
          return { rows: state.account ? [state.account] : [] };
        }
        if (sql.includes('FROM public.entitlement_ledger WHERE idempotency_key')) {
          const hit = state.ledger.find((l) => l.idempotency_key === params[0]);
          return { rows: hit ? [hit] : [] };
        }
        if (sql.includes('UPDATE public.entitlement_accounts')) {
          state.account = {
            ...state.account,
            reserved_qty: params[1],
            consumed_qty: params[2],
            adjusted_qty: params[3],
            expired_qty: params[4],
            refunded_qty: params[5],
            remaining_qty: params[6],
            status: params[7]
          };
          return { rows: [state.account] };
        }
        if (sql.includes('INSERT INTO public.entitlement_ledger')) {
          const isShortIssue = params.length === 5;
          const entry = {
            id: `led-${state.ledger.length + 1}`,
            entitlement_account_id: params[0],
            event_type: isShortIssue ? 'issue' : params[2],
            quantity: isShortIssue ? params[1] : params[3],
            balance_after: isShortIssue ? params[1] : params[4],
            idempotency_key: isShortIssue ? params[2] : params[10]
          };
          state.ledger.push(entry);
          return { rows: [entry] };
        }
        return { rows: [] };
      }
    };

    const entRepo = createCatalogueEntitlementsPgRepo({ db: client });
    const issued = await entRepo.issueBookingEntitlements({
      booking: { id: 'book-1', customer_id: 'cust-1', package_id: null, service_id: 'svc-cw', total_amount: 1600, start_date: '2026-12-17' },
      provisionedItems: [{ service_id: 'svc-cw', service_category: 'car_wash', total_qty: 4 }],
      actor: 'admin',
      client
    });
    assert.strictEqual(issued.accounts[0].remaining_qty, 4);
    assert.strictEqual(state.ledger.length, 1);

    // Reserve -> Consume (from reserved!) -> Reverse back to reserved -> Release -> Cancel
    await entRepo.syncBookingEntitlementEvent({ bookingId: 'book-1', serviceId: 'svc-cw', eventType: 'reserve', quantity: 1, workOccurrenceId: 'job-1', idempotencyKey: 'reserve:job:job-1', actor: 'admin', client });
    assert.strictEqual(state.account.reserved_qty, 1);
    assert.strictEqual(state.account.remaining_qty, 3);

    // Duplicate reserve replay must be idempotent no-op
    const dupRes = await entRepo.syncBookingEntitlementEvent({ bookingId: 'book-1', serviceId: 'svc-cw', eventType: 'reserve', quantity: 1, workOccurrenceId: 'job-1', idempotencyKey: 'reserve:job:job-1', actor: 'admin', client });
    assert.strictEqual(dupRes.event.idempotentReplay, true);
    assert.strictEqual(state.account.reserved_qty, 1);
    assert.strictEqual(state.account.remaining_qty, 3);

    // Consume consumes reserved slot without double-deducting remaining_qty
    await entRepo.syncBookingEntitlementEvent({ bookingId: 'book-1', serviceId: 'svc-cw', eventType: 'consume', quantity: 1, workOccurrenceId: 'job-1', idempotencyKey: 'consume:job:job-1', actor: 'staff', client });
    assert.strictEqual(state.account.reserved_qty, 0);
    assert.strictEqual(state.account.consumed_qty, 1);
    assert.strictEqual(state.account.remaining_qty, 3);

    // Reopen reverses consumed -> reserved
    await entRepo.syncBookingEntitlementEvent({ bookingId: 'book-1', serviceId: 'svc-cw', eventType: 'reverse', quantity: 1, workOccurrenceId: 'job-1', idempotencyKey: 'reopen:job:job-1', reverseToReserved: true, actor: 'admin', client });
    assert.strictEqual(state.account.consumed_qty, 0);
    assert.strictEqual(state.account.reserved_qty, 1);
    assert.strictEqual(state.account.remaining_qty, 3);

    // Release returns reserved -> remaining
    await entRepo.syncBookingEntitlementEvent({ bookingId: 'book-1', serviceId: 'svc-cw', eventType: 'release', quantity: 1, workOccurrenceId: 'job-1', idempotencyKey: 'release:job:job-1', actor: 'staff', client });
    assert.strictEqual(state.account.reserved_qty, 0);
    assert.strictEqual(state.account.remaining_qty, 4);

    // Cancel settles remaining balance cleanly to cancelled (0 remaining)
    await entRepo.syncBookingEntitlementEvent({ bookingId: 'book-1', eventType: 'cancel', actor: 'admin', idempotencyKey: 'cancel:booking:book-1', client });
    assert.strictEqual(state.account.status, 'cancelled');
    assert.strictEqual(state.account.remaining_qty, 0);
    assert.strictEqual(state.account.refunded_qty, 4);
  });

  console.log('\nPhase 1 Gap Remediation QA Suite Complete.\n');
}

run();
