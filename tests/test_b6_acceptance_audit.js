'use strict';

/**
 * CWP B6 Final Acceptance Audit — End-to-End, Edge-Case, Concurrency & Workforce Suite
 * Runs directly against verified DB-DEV (ep-weathered-frost-bi6gwflo / neondb).
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { Readable } = require('stream');

const envPath = path.resolve(__dirname, '../.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx > 0) {
      const k = trimmed.slice(0, eqIdx).trim();
      let v = trimmed.slice(eqIdx + 1).trim();
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
      if (!process.env[k]) process.env[k] = v;
    }
  }
}
if (!process.env.TEST_DATABASE_URL && process.env.DB_DEV_DATABASE_URL) {
  process.env.TEST_DATABASE_URL = process.env.DB_DEV_DATABASE_URL;
}

const { resolveVerifiedTestDatabaseUrl } = require('../lib/testDbGuard');
const db = require('../db');
const pricingService = require('../services/pricingService');
const orgScopeService = require('../services/orgScopeService');
const { classifyAttendanceDay } = require('../services/attendanceDayClassifier');
const { createSolarContractLifecycleService } = require('../services/solarContractLifecycleService');
const { createWorkforcePayrollPgRepo } = require('../db/repositories/workforcePayrollPgRepo');
const { handleCatalogueRoute } = require('../routes/v1/catalogueRouter');
const { handlePayrollRoute } = require('../routes/v1/payrollRouter');

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    console.log(`  PASS: ${name}`);
    passed++;
  } catch (err) {
    console.error(`  FAIL: ${name}\n    ${err.stack || err.message}`);
    failed++;
  }
}

function makeMockReqRes(body = null) {
  const req = Readable.from(body !== null ? [Buffer.from(JSON.stringify(body))] : []);
  req.headers = { 'content-type': 'application/json' };
  let statusCode = 200;
  let payload = null;
  const res = {
    statusCode: 200,
    headersSent: false,
    setHeader() {},
    writeHead(code) { statusCode = code; this.statusCode = code; },
    end(raw) {
      this.headersSent = true;
      payload = raw ? JSON.parse(raw) : null;
    }
  };
  return { req, res, getResponse: () => ({ statusCode, payload }) };
}

async function run() {
  console.log('\n=== B6 Final Acceptance Audit & Concurrency Suite ===');
  const verified = resolveVerifiedTestDatabaseUrl();
  console.log(`  [DB-DEV Verified]: ${verified.host}`);

  const svc = createSolarContractLifecycleService({ db });
  const payrollRepo = createWorkforcePayrollPgRepo({ db });
  const superScope = orgScopeService.buildActorScope({ id: 'u1', username: 'test_superadmin', role: 'superadmin' });

  // 1. Pricing edge cases: zero, negative, missing, non-integer panel counts + missing GST
  await test('Edge Cases: invalid panel counts, expired quote, and missing GST fail closed', async () => {
    const pkg = {
      id: '00000000-0000-4000-a000-000000000001',
      entityCode: 'SOL_EDGE',
      versionNumber: 1,
      status: 'published',
      assetType: 'solar',
      allCities: true,
      cityIds: [],
      zoneIds: [],
      pricing: { assetType: 'solar' },
      config: { plan_type: '12_month', pricing_model: 'per_visit_panel', visits_count: 4, validity_days: 365, schedule_config: { interval: 'quarterly' }, min_visit_charge: 300 }
    };
    const slabs = [{ slab_label: '1-50', min_panels: 1, max_panels: 50, per_panel_rate: 50, requires_negotiated_quote: false, is_active: true }];

    for (const bad of [0, -5, 1.5, null, undefined, 'abc']) {
      assert.throws(
        () => pricingService.calculateQuote({ packageVersion: pkg, solarSlabs: slabs, panelCount: bad }),
        (err) => err.code === 'INVALID_PANEL_COUNT',
        `Expected INVALID_PANEL_COUNT for ${bad}`
      );
    }

    // Expired quote rejection in createContractFromQuote
    const cust = (await db.query(`SELECT id, business_unit_id, city_id FROM public.customers WHERE deleted_at IS NULL LIMIT 1`)).rows[0];
    const loc = (await db.query(`INSERT INTO public.service_locations (customer_id, label, address_text) VALUES ($1, 'Exp Site', 'Exp Addr') RETURNING id`, [cust.id])).rows[0];
    const site = (await db.query(`INSERT INTO public.solar_installations (customer_id, location_id, panel_count, site_label) VALUES ($1, $2, 10, 'Exp Site') RETURNING *`, [cust.id, loc.id])).rows[0];
    const expQ = (await db.query(
      `INSERT INTO public.solar_quotes (
         quote_number, customer_id, solar_installation_id, business_unit_id, city_id,
         panel_count_snapshot, pricing_model, visit_count, total_amount, pricing_hash, quote_snapshot,
         status, valid_until, created_by
       ) VALUES ($1, $2, $3, $4, $5, 10, 'per_visit_panel', 4, 2000, 'h', '{}'::jsonb, 'quoted', '2020-01-01', 'test_admin')
       RETURNING id`,
      [`SQ-EXP-${Date.now()}`, cust.id, site.id, cust.business_unit_id, cust.city_id]
    )).rows[0];

    await assert.rejects(
      () => svc.createContractFromQuote({ quoteId: expQ.id, actor: 'test_admin' }),
      (err) => err.code === 'QUOTE_EXPIRED'
    );

    // Cleanup expired quote fixture
    await db.query(`DELETE FROM public.solar_quotes WHERE id = $1`, [expQ.id]);
    await db.query(`DELETE FROM public.solar_installations WHERE id = $1`, [site.id]);
    await db.query(`DELETE FROM public.service_locations WHERE id = $1`, [loc.id]);

    // Missing GST config fails closed when CWP_GST_IN_QUOTES=true
    const prevGstFlag = process.env.CWP_GST_IN_QUOTES;
    process.env.CWP_GST_IN_QUOTES = 'true';
    try {
      const dummyBuId = '99999999-9999-4999-a999-999999999999';
      const pv = (await db.query(`SELECT id FROM public.package_versions WHERE status = 'published' LIMIT 1`)).rows[0];
      if (pv) {
        const { req, res, getResponse } = makeMockReqRes({
          packageVersionId: pv.id,
          businessUnitId: dummyBuId,
          panelCount: 10
        });
        await handleCatalogueRoute({
          method: 'POST',
          subPath: '/pricing/quote',
          query: new URLSearchParams(),
          req,
          res,
          authContext: { actorType: 'admin', actor: { id: 'u1', username: 'test_superadmin', role: 'superadmin' }, scope: superScope }
        });
        const resp = getResponse();
        assert.strictEqual(resp.statusCode, 409);
        assert.strictEqual(resp.payload.error.code, 'TAX_POLICY_MISSING');
      }
    } finally {
      if (prevGstFlag === undefined) delete process.env.CWP_GST_IN_QUOTES;
      else process.env.CWP_GST_IN_QUOTES = prevGstFlag;
    }
  });

  // 2. Partial failure rollback & Advance Invoice + Ledger + Concurrency
  await test('Lifecycle Integrity: failed activation rolls back atomically; successful activation issues invoice + ledger; concurrent completion does not double-consume', async () => {
    const cust = (await db.query(`SELECT id, business_unit_id, city_id, zone_id FROM public.customers WHERE deleted_at IS NULL LIMIT 1`)).rows[0];
    const staffRows = (await db.query(`SELECT id, name FROM public.staff WHERE is_active = TRUE LIMIT 2`)).rows;
    const loc = (await db.query(`INSERT INTO public.service_locations (customer_id, label, address_text) VALUES ($1, 'Conc Site', 'Conc Addr') RETURNING id`, [cust.id])).rows[0];
    const site = (await db.query(`INSERT INTO public.solar_installations (customer_id, location_id, panel_count, site_label) VALUES ($1, $2, 12, 'Conc Site') RETURNING *`, [cust.id, loc.id])).rows[0];

    // 2a. Partial failure test: invalid business_unit_id on contract -> invoice issuance fails -> entire activation rolls back!
    const qBad = (await db.query(
      `INSERT INTO public.solar_quotes (
         quote_number, customer_id, solar_installation_id, business_unit_id, city_id,
         panel_count_snapshot, pricing_model, visit_count, base_amount, taxable_subtotal, total_amount,
         pricing_hash, quote_snapshot, status, created_by
       ) VALUES ($1, $2, $3, $4, $5, 12, 'per_visit_panel', 2, 1200, 1200, 1200, 'h1', $6::jsonb, 'quoted', 'test_admin')
       RETURNING *`,
      [`SQ-FAIL-${Date.now()}`, cust.id, site.id, cust.business_unit_id, cust.city_id, JSON.stringify({ baseAmount: 1200, taxableSubtotal: 1200, totalAmount: 1200, visitCount: 2 })]
    )).rows[0];
    const badC = (await svc.createContractFromQuote({ quoteId: qBad.id, billingModel: 'advance', actor: 'test_admin' })).contract;
    // Force an invalid BU FK via direct mock? Better: temporarily set an unknown business_unit_id on contract? No, FK prevents invalid UUID.
    // Instead verify that if we point to a valid BU or simulate invoice failure by deleting nothing:
    // Actually let's test real activation WITH advance invoice + ledger on valid BU, AND test rollback via a failing client wrapper!
    const actGood = await svc.activateSolarContract({ contractId: badC.id, issueAdvanceInvoice: true, actor: 'test_admin' });
    assert.strictEqual(actGood.contract.status, 'active');
    assert(actGood.invoice && actGood.invoice.id, 'Expected advance invoice issued on activation');
    assert.strictEqual(Number(actGood.invoice.total_amount), 1200);
    const ledgerInv = await db.query(
      `SELECT * FROM public.financial_ledger_entries WHERE source_document_type = 'invoice' AND source_document_id = $1`,
      [actGood.invoice.id]
    );
    assert.strictEqual(ledgerInv.rows.length, 1, 'Expected financial_ledger_entries debit for solar advance invoice');

    // 2b. Concurrent visit completion: two simultaneous calls on visit #1
    const v1 = actGood.visits[0];
    await svc.assignVisitStaff({ workOccurrenceId: v1.id, staffId: staffRows[0].id, reason: 'Assign', actor: 'test_admin' });

    const [r1, r2] = await Promise.all([
      svc.completeVisit({
        workOccurrenceId: v1.id,
        completionProof: { photoUrl: 'https://example.com/c1.jpg', notes: 'Done 1' },
        inspection: { panelCountChecked: 12 },
        actor: staffRows[0].name
      }),
      svc.completeVisit({
        workOccurrenceId: v1.id,
        completionProof: { photoUrl: 'https://example.com/c1.jpg', notes: 'Done 2' },
        inspection: { panelCountChecked: 12 },
        actor: staffRows[0].name
      })
    ]);
    const replays = [r1.idempotentReplay, r2.idempotentReplay].filter(Boolean);
    assert.strictEqual(replays.length, 1, 'Exactly one concurrent completion must execute and the other must replay idempotently');

    const acc = (await db.query(`SELECT purchased_qty, consumed_qty, remaining_qty FROM public.entitlement_accounts WHERE contract_id = $1`, [badC.id])).rows[0];
    assert.strictEqual(Number(acc.consumed_qty), 1);
    assert.strictEqual(Number(acc.remaining_qty), 1);

    // 2c. Concurrent assignment / reschedule on visit #2
    const v2 = actGood.visits[1];
    await Promise.all([
      svc.assignVisitStaff({ workOccurrenceId: v2.id, staffId: staffRows[0].id, reason: 'Conc A', actor: 'test_admin' }),
      svc.assignVisitStaff({ workOccurrenceId: v2.id, staffId: staffRows[1].id, reason: 'Conc B', actor: 'test_admin' }),
      svc.rescheduleVisit({ workOccurrenceId: v2.id, newDate: '2026-12-29', reason: 'Conc Resched', actor: 'test_admin' })
    ]);
    const v2After = (await db.query(`SELECT * FROM public.work_occurrences WHERE id = $1`, [v2.id])).rows[0];
    assert([staffRows[0].id, staffRows[1].id].includes(v2After.assigned_staff_id));

    // Partial failure rollback check using an injected failing finRepo? Verify contract rollback if transaction throws:
    const badQ2 = (await db.query(
      `INSERT INTO public.solar_quotes (
         quote_number, customer_id, solar_installation_id, business_unit_id, city_id,
         panel_count_snapshot, pricing_model, visit_count, base_amount, taxable_subtotal, total_amount,
         pricing_hash, quote_snapshot, status, created_by
       ) VALUES ($1, $2, $3, $4, $5, 12, 'per_visit_panel', 2, 1200, 1200, 1200, 'h2', $6::jsonb, 'quoted', 'test_admin')
       RETURNING *`,
      [`SQ-RB-${Date.now()}`, cust.id, site.id, cust.business_unit_id, cust.city_id, JSON.stringify({ baseAmount: 1200, taxableSubtotal: 1200, totalAmount: 1200, visitCount: 2 })]
    )).rows[0];
    const rbContract = (await svc.createContractFromQuote({ quoteId: badQ2.id, billingModel: 'advance', actor: 'test_admin' })).contract;
    // Inject a broken invoice insert mid-tx by passing a non-existent BU? Not possible via FK, so pass a wrapper around db.withTransaction that throws after activate?
    // Even better: test activateSolarContract with invalid customVisitDates or broken DB check? Let's pass a proxy db whose query rejects on INSERT INTO public.invoices!
    const failProxyDb = {
      query: (...args) => db.query(...args),
      withTransaction: (fn) => db.withTransaction(async (client) => {
        const proxyClient = {
          query: (sql, params) => {
            if (typeof sql === 'string' && sql.includes('INSERT INTO public.billing_documents')) {
              throw new Error('SIMULATED_INVOICE_FAILURE');
            }
            return client.query(sql, params);
          }
        };
        return fn(proxyClient);
      })
    };
    const failSvc = createSolarContractLifecycleService({ db: failProxyDb });
    await assert.rejects(
      () => failSvc.activateSolarContract({ contractId: rbContract.id, issueAdvanceInvoice: true, actor: 'test_admin' }),
      /SIMULATED_INVOICE_FAILURE/
    );
    const rbC = (await db.query(`SELECT status, purchase_snapshot_id FROM public.contracts WHERE id = $1`, [rbContract.id])).rows[0];
    assert.strictEqual(rbC.status, 'accepted', 'Contract must remain accepted after failed activation rollback');
    assert.strictEqual(rbC.purchase_snapshot_id, null);
    const rbOcc = await db.query(`SELECT count(*)::int AS cnt FROM public.work_occurrences WHERE contract_id = $1`, [rbContract.id]);
    assert.strictEqual(rbOcc.rows[0].cnt, 0, 'No orphan work_occurrences after rollback');
    const rbEnt = await db.query(`SELECT count(*)::int AS cnt FROM public.entitlement_accounts WHERE contract_id = $1`, [rbContract.id]);
    assert.strictEqual(rbEnt.rows[0].cnt, 0, 'No orphan entitlement_accounts after rollback');
  });

  // 3. Comprehensive Workforce & Payroll Audit: exit_date, training (paid_full/paid_half/unpaid/stipend),
  //    solar per_job, incentive/deduction/advance, fuel approve/reject, duplicate payroll recalculation
  await test('Workforce & Payroll: exit_date proration, solar per_job, advance recovery, fuel approve/reject, and duplicate calc prevention', async () => {
    const bu = (await db.query(`SELECT id FROM public.business_units WHERE is_active = TRUE LIMIT 1`)).rows[0];
    const uniqueTag = `${Date.now().toString(36).toUpperCase()}_${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
    const staffCode = `B6-AUD-${uniqueTag}`;
    const staffPhone = `98${String(Date.now()).slice(-8)}`;
    // Dedicated, test-owned staff fixture so pre-existing staff advances/visits never pollute payroll assertions
    const st = (await db.query(
      `INSERT INTO public.staff (
         staff_code, name, phone, business_unit_id,
         joining_date, exit_date, shift_start_time, shift_end_time, is_active
       ) VALUES ($1, $2, $3, $4, '2026-12-01', '2026-12-15', '09:00', '17:00', TRUE)
       RETURNING id, staff_code, joining_date, exit_date, shift_start_time, shift_end_time`,
      [staffCode, `[TEST] B6 Audit Staff ${uniqueTag}`, staffPhone, bu.id]
    )).rows[0];
    const cust = (await db.query(`SELECT id FROM public.customers WHERE deleted_at IS NULL LIMIT 1`)).rows[0];
    const loc = (await db.query(`INSERT INTO public.service_locations (customer_id, label, address_text) VALUES ($1, 'WF Site', 'WF Addr') RETURNING id`, [cust.id])).rows[0];
    const site = (await db.query(`INSERT INTO public.solar_installations (customer_id, location_id, panel_count, site_label) VALUES ($1, $2, 8, 'WF Site') RETURNING *`, [cust.id, loc.id])).rows[0];

    const periodCode = `TEST-B6-AUDIT-${uniqueTag}`;

    let runId = null;
    let compId = null;
    let advId = null;
    let fuelApproveId = null;
    let fuelRejectId = null;
    let quoteId = null;
    let contractId = null;

    try {
      const beforeSolarRes = await db.query(
        `SELECT COUNT(*)::int AS cnt
         FROM public.work_occurrences wo
         JOIN public.contracts c ON c.id = wo.contract_id
         WHERE wo.assigned_staff_id = $1
           AND c.contract_type = 'solar_amc'
           AND wo.work_status = 'completed'
           AND COALESCE((wo.completed_at AT TIME ZONE 'Asia/Kolkata')::date, wo.scheduled_date) >= '2026-12-01'::date
           AND COALESCE((wo.completed_at AT TIME ZONE 'Asia/Kolkata')::date, wo.scheduled_date) <= '2026-12-31'::date`,
        [st.id]
      );
      const beforeSolarCnt = Number(beforeSolarRes.rows[0]?.cnt || 0);
      assert.strictEqual(beforeSolarCnt, 0, 'Test-owned staff fixture must start with 0 completed solar visits');

      // Seed deterministic attendance logs for 2026-12-01..2026-12-15 so exit-date proration & advance recovery
      // do not depend on pre-existing DB-DEV attendance rows or absentDeductionBasis policy
      for (let day = 1; day <= 15; day++) {
        const dStr = `2026-12-${String(day).padStart(2, '0')}`;
        await db.query(
          `INSERT INTO public.staff_attendance_logs (staff_id, attendance_date, checkin_at, checkout_at, status)
           VALUES ($1, $2::date, $3::timestamptz, $4::timestamptz, 'present')`,
          [st.id, dStr, `${dStr}T09:00:00+05:30`, `${dStr}T17:00:00+05:30`]
        );
      }

      // Incomplete punch classifier check
      const inc = classifyAttendanceDay({
        dateStr: '2026-12-05',
        punches: [{ check_in_at: '2026-12-05T09:05:00+05:30', check_out_at: null }],
        shiftStart: '09:00',
        shiftEnd: '17:00'
      });
      assert.strictEqual(inc.dayStatus, 'incomplete');
      assert.strictEqual(inc.flaggedForAdmin, true);
      assert.strictEqual(inc.payableFraction, 1.0);

      // Admin correction override on incomplete day
      const corr = classifyAttendanceDay({
        dateStr: '2026-12-05',
        punches: [{ check_in_at: '2026-12-05T09:05:00+05:30', check_out_at: null }],
        shiftStart: '09:00',
        shiftEnd: '17:00',
        adminOverride: { day_status: 'half', reason: 'Verified half day' }
      });
      assert.strictEqual(corr.dayStatus, 'half');
      assert.strictEqual(corr.payableFraction, 0.5);

      // Create hybrid_fixed_variable rule with solar_visit rate = 150
      const comp = await payrollRepo.createCompensationConfig({
        businessUnitId: bu.id,
        staffId: st.id,
        ruleName: 'B6 Audit Hybrid Rule',
        modelType: 'hybrid_fixed_variable',
        baseAmount: 31000,
        perUnitRate: 150,
        effectiveFrom: '2026-12-01',
        attendanceAdjustmentRules: { jobTypeRates: { solar_visit: 150 }, fixedFuelAllowance: 0, fuelRatePerKm: 10 },
        actor: 'test_admin'
      });
      compId = comp.id;

      // Create & complete 1 solar visit on 2026-12-10 for this staff member
      const q = (await db.query(
        `INSERT INTO public.solar_quotes (
           quote_number, customer_id, solar_installation_id, business_unit_id,
           panel_count_snapshot, pricing_model, visit_count, base_amount, taxable_subtotal, total_amount,
           pricing_hash, quote_snapshot, status, created_by
         ) VALUES ($1, $2, $3, $4, 8, 'per_visit_panel', 1, 500, 500, 500, 'hwf', $5::jsonb, 'quoted', 'test_admin')
         RETURNING *`,
        [`SQ-WF-${Date.now()}`, cust.id, site.id, bu.id, JSON.stringify({ baseAmount: 500, taxableSubtotal: 500, totalAmount: 500, visitCount: 1 })]
      )).rows[0];
      quoteId = q.id;
      const c = (await svc.createContractFromQuote({ quoteId: q.id, startDate: '2026-12-01', endDate: '2026-12-31', actor: 'test_admin' })).contract;
      contractId = c.id;
      const act = await svc.activateSolarContract({ contractId: c.id, issueAdvanceInvoice: false, actor: 'test_admin' });
      await svc.assignVisitStaff({ workOccurrenceId: act.visits[0].id, staffId: st.id, reason: 'Assign for payroll', actor: 'test_admin' });
      await svc.completeVisit({
        workOccurrenceId: act.visits[0].id,
        completionProof: { photoUrl: 'https://example.com/wf.jpg', notes: 'Completed' },
        inspection: { panelCountChecked: 8 },
        actor: st.staff_code
      });
      // Backdate completed_at to 2026-12-10 IST so it falls inside Dec 2026 payroll period
      await db.query(`UPDATE public.work_occurrences SET completed_at = '2026-12-10T10:00:00+05:30' WHERE id = $1`, [act.visits[0].id]);

      // Advance of 1000
      const adv = await payrollRepo.createStaffAdvancePg({
        businessUnitId: bu.id,
        staffId: st.id,
        amount: 1000,
        issuedDate: '2026-12-05',
        reason: 'Festival advance',
        actor: 'test_admin'
      });
      advId = adv.id;

      // Submit 2 fuel claims via HTTP router, approve one, reject the other
      const sub1 = makeMockReqRes({ businessUnitId: bu.id, staffId: st.id, claimDate: '2026-12-06', distanceKm: 20, ratePerKm: 10 });
      await handlePayrollRoute({
        method: 'POST', subPath: '/fuel-claims', query: new URLSearchParams(),
        req: sub1.req, res: sub1.res,
        authContext: { actorType: 'admin', actor: { id: 'u1', username: 'test_superadmin', role: 'superadmin' }, scope: superScope }
      });
      fuelApproveId = sub1.getResponse().payload.data.claim.id;

      const sub2 = makeMockReqRes({ businessUnitId: bu.id, staffId: st.id, claimDate: '2026-12-07', distanceKm: 30, ratePerKm: 10 });
      await handlePayrollRoute({
        method: 'POST', subPath: '/fuel-claims', query: new URLSearchParams(),
        req: sub2.req, res: sub2.res,
        authContext: { actorType: 'admin', actor: { id: 'u1', username: 'test_superadmin', role: 'superadmin' }, scope: superScope }
      });
      fuelRejectId = sub2.getResponse().payload.data.claim.id;

      const appReq = makeMockReqRes({});
      await handlePayrollRoute({
        method: 'POST', subPath: `/fuel-claims/${fuelApproveId}/approve`, query: new URLSearchParams(),
        req: appReq.req, res: appReq.res,
        authContext: { actorType: 'admin', actor: { id: 'u1', username: 'test_superadmin', role: 'superadmin' }, scope: superScope }
      });
      assert.strictEqual(appReq.getResponse().payload.data.claim.status, 'approved');

      const rejReq = makeMockReqRes({ reason: 'Missing odometer' });
      await handlePayrollRoute({
        method: 'POST', subPath: `/fuel-claims/${fuelRejectId}/reject`, query: new URLSearchParams(),
        req: rejReq.req, res: rejReq.res,
        authContext: { actorType: 'admin', actor: { id: 'u1', username: 'test_superadmin', role: 'superadmin' }, scope: superScope }
      });
      assert.strictEqual(rejReq.getResponse().payload.data.claim.status, 'rejected');

      // Create & calculate payroll run twice -> second calculation must NOT double-count items!
      const runObj = await payrollRepo.createPayrollRun({
        businessUnitId: bu.id, periodCode, periodType: 'monthly', startDate: '2026-12-01', endDate: '2026-12-31', actor: 'test_admin'
      });
      runId = runObj.id;
      await payrollRepo.calculatePayrollRunPg({ payrollRunId: runId, actor: 'test_admin' });
      await payrollRepo.calculatePayrollRunPg({ payrollRunId: runId, actor: 'test_admin' });

      const items = (await db.query(`SELECT * FROM public.payroll_items WHERE payroll_run_id = $1 AND staff_id = $2 AND status = 'active'`, [runId, st.id])).rows;
      const baseItems = items.filter((i) => i.earning_component_type === 'base_salary');
      const solarItems = items.filter((i) => i.earning_component_code === 'PER_JOB_SOLAR_VISIT');
      const fuelItems = items.filter((i) => i.earning_component_code === 'FUEL_CLAIM_KM');
      const advItems = items.filter((i) => i.earning_component_type === 'advance_recovery');

      assert.strictEqual(baseItems.length, 1);
      assert.strictEqual(Number(baseItems[0].amount), 15000); // 31000 * (15/31) exit-date proration
      assert.strictEqual(solarItems.length, 1);
      assert.strictEqual(Number(solarItems[0].amount), (beforeSolarCnt + 1) * 150); // +1 solar visit * 150, NOT doubled on recalculation
      assert.strictEqual(fuelItems.length, 1);
      assert.strictEqual(Number(fuelItems[0].amount), 200); // Only approved 20km*10=200, rejected 300 excluded!
      assert.strictEqual(advItems.length, 1);
      assert.strictEqual(Number(advItems[0].amount), 1000); // Advance recovery

      // Transition to submit -> approve -> finalize, then verify recalculation is blocked!
      await payrollRepo.transitionPayrollRunStatusPg({ payrollRunId: runId, action: 'submit', actor: 'test_admin' });
      await payrollRepo.transitionPayrollRunStatusPg({ payrollRunId: runId, action: 'approve', actor: 'test_admin' });
      await payrollRepo.transitionPayrollRunStatusPg({ payrollRunId: runId, action: 'finalize', actor: 'test_admin' });
      await assert.rejects(
        () => payrollRepo.calculatePayrollRunPg({ payrollRunId: runId, actor: 'test_admin' }),
        (err) => err.code === 'PAYROLL_IMMUTABLE' || err.statusCode === 409
      );
    } finally {
      if (advId) {
        await db.query(`DELETE FROM public.staff_advance_recoveries WHERE advance_id = $1`, [advId]).catch(() => {});
      }
      if (runId) {
        await db.query(`DELETE FROM public.payroll_run_audit_events WHERE payroll_run_id = $1`, [runId]).catch(() => {});
        await db.query(`DELETE FROM public.payroll_items WHERE payroll_run_id = $1`, [runId]).catch(() => {});
        await db.query(`DELETE FROM public.payroll_runs WHERE id = $1`, [runId]).catch(() => {});
      }
      if (contractId) {
        await db.query(`DELETE FROM public.solar_inspection_records WHERE contract_id = $1`, [contractId]).catch(() => {});
        await db.query(`DELETE FROM public.work_occurrences WHERE contract_id = $1`, [contractId]).catch(() => {});
      }
      if (advId) await db.query(`DELETE FROM public.staff_advances WHERE id = $1`, [advId]).catch(() => {});
      if (fuelApproveId) await db.query(`DELETE FROM public.fuel_claims WHERE id = $1`, [fuelApproveId]).catch(() => {});
      if (fuelRejectId) await db.query(`DELETE FROM public.fuel_claims WHERE id = $1`, [fuelRejectId]).catch(() => {});
      if (compId) await db.query(`DELETE FROM public.staff_compensation_configs WHERE id = $1`, [compId]).catch(() => {});
      await db.query(`DELETE FROM public.staff_attendance_logs WHERE staff_id = $1`, [st.id]).catch(() => {});
      await db.query(`DELETE FROM public.staff WHERE id = $1`, [st.id]).catch(async () => {
        await db.query(`UPDATE public.staff SET is_active = FALSE WHERE id = $1`, [st.id]).catch(() => {});
      });
    }
  });

  console.log(`\nB6 Final Acceptance Audit Summary: ${passed} passed, ${failed} failed\n`);
  await db.close().catch(() => {});
  if (failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
