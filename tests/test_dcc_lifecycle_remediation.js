/**
 * Comprehensive DCC Renewal Lifecycle Remediation Verification Suite
 * Runs exclusively against DB-DEV (ep-weathered-frost-bi6gwflo).
 */
'use strict';

const fs = require('fs');
const path = require('path');
const envPath = path.resolve(__dirname, '../.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const m = line.trim().match(/^([A-Z0-9_]+)\s*=\s*(.*)$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  }
}

const assert = require('assert');
const crypto = require('crypto');
const { resolveVerifiedTestDatabaseUrl } = require('../lib/testDbGuard');
resolveVerifiedTestDatabaseUrl();

const db = require('../db');
const cycleCalendar = require('../services/cycleCalendarService');
const dccLifecycleDomain = require('../services/dccLifecycleDomainService');
const { createDccRenewalService } = require('../services/dccRenewalService');
const { createContractsPgRepo } = require('../db/repositories/contractsPgRepo');
const { msUntilISTTime } = require('../services/dccSchedulerService');
const { handleContractsRoute } = require('../routes/v1/contractsRouter');
const { handleFinanceRoute } = require('../routes/v1/financeRouter');
const biReportingService = require('../services/biReportingService');

const TAG = `DCCREM_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;

function mockRes() {
  const out = { statusCode: 200, body: null };
  return {
    statusCode: 200,
    setHeader() {},
    getHeader() { return undefined; },
    writeHead(code) { out.statusCode = code; },
    end(payload) { out.body = payload ? JSON.parse(payload) : null; },
    _out: out,
  };
}

async function run() {
  let passed = 0;
  const ok = (msg) => { passed += 1; console.log(`  [PASS] ${msg}`); };

  console.log(`\n=== DCC Lifecycle Remediation Test Suite (${TAG}) ===`);

  // --- Pure unit checks ---
  {
    // IST boundary 1 second before midnight vs midnight
    assert.strictEqual(cycleCalendar.toIstDateStr('2027-01-04T18:29:59Z'), '2027-01-04');
    assert.strictEqual(cycleCalendar.toIstDateStr('2027-01-04T18:30:00Z'), '2027-01-05');
    ok('1. IST cycle boundary (23:59:59 IST vs 00:00:00 IST)');

    // msUntilISTTime pure UTC+05:30 arithmetic
    const at2359Ist = new Date('2027-01-04T18:29:00Z'); // 23:59 IST
    const msTo0500 = msUntilISTTime(5, 0, at2359Ist);
    assert.strictEqual(msTo0500, (5 * 60 + 1) * 60 * 1000, 'Expected 5h01m from 23:59 IST to 05:00 IST');
    const at0500Ist = new Date('2027-01-04T23:30:00Z'); // 05:00 IST exact
    assert.strictEqual(msUntilISTTime(5, 0, at0500Ist), 24 * 60 * 60 * 1000, 'At exact trigger time schedules next day');
    ok('2. Scheduler msUntilISTTime deterministic UTC+05:30 calculation');

    // Billing bucket classification
    const paidDoc = dccLifecycleDomain.classifyBillingDocument(
      { doc_type: 'standard_service_bill', document_status: 'issued', total_amount: 1600, allocated_amount: 1600, outstanding_balance: 0, due_date: '2026-12-05' },
      '2027-01-01'
    );
    assert.strictEqual(paidDoc.bucket, 'paid');
    const upAdv = dccLifecycleDomain.classifyBillingDocument(
      { doc_type: 'advance_receipt', document_status: 'issued', total_amount: 1600, allocated_amount: 0, outstanding_balance: 1600, due_date: '2027-01-05' },
      '2027-01-01'
    );
    assert.strictEqual(upAdv.bucket, 'upcoming');
    assert.strictEqual(upAdv.isAdvance, true);
    assert.strictEqual(upAdv.isReceivable, false);
    const dueToday = dccLifecycleDomain.classifyBillingDocument(
      { doc_type: 'advance_receipt', document_status: 'issued', total_amount: 1600, allocated_amount: 0, outstanding_balance: 1600, due_date: '2027-01-05' },
      '2027-01-05'
    );
    assert.strictEqual(dueToday.bucket, 'due_today');
    const overdue = dccLifecycleDomain.classifyBillingDocument(
      { doc_type: 'advance_receipt', document_status: 'issued', total_amount: 1600, allocated_amount: 0, outstanding_balance: 1600, due_date: '2027-01-05' },
      '2027-01-06'
    );
    assert.strictEqual(overdue.bucket, 'overdue');
    const partial = dccLifecycleDomain.classifyBillingDocument(
      { doc_type: 'tax_invoice', document_status: 'issued', total_amount: 1600, allocated_amount: 600, outstanding_balance: 1000, due_date: '2027-01-10' },
      '2027-01-01'
    );
    assert.strictEqual(partial.bucket, 'partially_paid');
    ok('3. Billing bucket classification (paid / upcoming advance / due_today / overdue / partially_paid)');

    // Anchors 28..31 across leap/non-leap Feb
    for (const [anchor, start, expected] of [
      [28, '2027-01-28', ['2027-01-28', '2027-02-28', '2027-03-28']],
      [29, '2024-01-29', ['2024-01-29', '2024-02-29', '2024-03-29']],
      [30, '2027-01-30', ['2027-01-30', '2027-02-28', '2027-03-30']],
      [31, '2027-01-31', ['2027-01-31', '2027-02-28', '2027-03-31']],
    ]) {
      const s1 = cycleCalendar.computeCycleBounds(start, 1, anchor).startDate;
      const s2 = cycleCalendar.computeCycleBounds(start, 2, anchor).startDate;
      const s3 = cycleCalendar.computeCycleBounds(start, 3, anchor).startDate;
      assert.deepStrictEqual([s1, s2, s3], expected);
    }
    ok('4. Month-end anchors 28-31 & leap-year preservation');
  }

  // --- DB-DEV Integration checks ---
  const renewalSvc = createDccRenewalService({ db });
  const contractsPg = createContractsPgRepo({ db });

  const cleanup = { buId: null };
  try {
    const bu = (await db.query(
      `INSERT INTO public.business_units (name, code, city, state_name, legal_entity_name, state_code, is_active)
       VALUES ($1, $2, 'Varanasi', 'Uttar Pradesh', 'DCC Rem Test BU', '09', TRUE) RETURNING *`,
      [`${TAG}_BU`, `DR_${TAG.slice(-6)}`]
    )).rows[0];
    cleanup.buId = bu.id;

    const city = (await db.query(
      `INSERT INTO public.cities (business_unit_id, name, code, is_active)
       VALUES ($1, $2, $3, TRUE) RETURNING *`,
      [bu.id, `${TAG}_City`, `DC_${TAG.slice(-6)}`]
    )).rows[0];

    await db.query(`INSERT INTO public.staff_designations (id, name) VALUES ('cleaner', 'Cleaner') ON CONFLICT (id) DO NOTHING`);
    const staffA = (await db.query(
      `INSERT INTO public.staff (staff_code, name, phone, designation_id, business_unit_id, city_id, is_active)
       VALUES ($1, $2, $3, 'cleaner', $4, $5, TRUE) RETURNING *`,
      [`SA_${TAG.slice(-7)}`, `${TAG} Staff A`, `91${String(Date.now()).slice(-8)}`, bu.id, city.id]
    )).rows[0];
    const staffB = (await db.query(
      `INSERT INTO public.staff (staff_code, name, phone, designation_id, business_unit_id, city_id, is_active)
       VALUES ($1, $2, $3, 'cleaner', $4, $5, TRUE) RETURNING *`,
      [`SB_${TAG.slice(-7)}`, `${TAG} Staff B`, `92${String(Date.now()).slice(-8)}`, bu.id, city.id]
    )).rows[0];

    const cust = (await db.query(
      `INSERT INTO public.customers (customer_code, name, phone, business_unit_id, city_id, is_active)
       VALUES ($1, $2, $3, $4, $5, TRUE) RETURNING *`,
      [`CR_${TAG.slice(-7)}`, `${TAG} Test Customer`, `97${String(Date.now()).slice(-8)}`, bu.id, city.id]
    )).rows[0];

    const loc = (await db.query(
      `INSERT INTO public.service_locations (customer_id, city_id, label, address_text, is_primary)
       VALUES ($1, $2, 'Home', 'Test Lane, Varanasi', TRUE) RETURNING *`,
      [cust.id, city.id]
    )).rows[0];

    const veh1 = (await db.query(
      `INSERT INTO public.vehicles (customer_id, location_id, registration_no, car_make, car_model, seater_type, is_active)
       VALUES ($1, $2, $3, 'Maruti', 'Grand Vitara', '5_seater', TRUE) RETURNING *`,
      [cust.id, loc.id, `UP65T${String(Date.now()).slice(-4)}`]
    )).rows[0];
    const veh2 = (await db.query(
      `INSERT INTO public.vehicles (customer_id, location_id, registration_no, car_make, car_model, seater_type, is_active)
       VALUES ($1, $2, $3, 'Hyundai', 'Creta', '5_seater', TRUE) RETURNING *`,
      [cust.id, loc.id, `UP66T${String(Date.now()).slice(-4)}`]
    )).rows[0];
    const veh3 = (await db.query(
      `INSERT INTO public.vehicles (customer_id, location_id, registration_no, car_make, car_model, seater_type, is_active)
       VALUES ($1, $2, $3, 'Tata', 'Nexon', '5_seater', TRUE) RETURNING *`,
      [cust.id, loc.id, `UP67T${String(Date.now()).slice(-4)}`]
    )).rows[0];

    let dccSvc = (await db.query(`SELECT id FROM public.services WHERE category = 'dcc' AND is_active = TRUE LIMIT 1`)).rows[0];
    if (!dccSvc) {
      dccSvc = (await db.query(`INSERT INTO public.services (name, category, is_active) VALUES ($1, 'dcc', TRUE) RETURNING id`, [`${TAG}_DCC_SVC`])).rows[0];
    }
    let washSvc = (await db.query(`SELECT id FROM public.services WHERE category = 'wash' AND is_active = TRUE LIMIT 1`)).rows[0];
    if (!washSvc) {
      washSvc = (await db.query(`INSERT INTO public.services (name, category, is_active) VALUES ($1, 'wash', TRUE) RETURNING id`, [`${TAG}_WASH_SVC`])).rows[0];
    }

    // Package with explicit package_items.quantity = 28 (verifies non-hardcoded credits!)
    const pkg = (await db.query(
      `INSERT INTO public.packages (name, price_5_seater, price_5_plus_seater, validity_days, is_active, tax_display_mode)
       VALUES ($1, 1600, 1900, 30, TRUE, 'exclusive') RETURNING *`,
      [`${TAG}_DCC_28_PKG`]
    )).rows[0];
    await db.query(
      `INSERT INTO public.package_items (package_id, service_id, quantity, frequency, duration_months)
       VALUES ($1, $2, 28, 'daily', 1)`,
      [pkg.id, dccSvc.id]
    );
    const pkgVer = (await db.query(
      `INSERT INTO public.package_versions (package_id, version_number, status, all_cities, validity_days, pricing_json, tax_display_mode, published_at, published_by)
       VALUES ($1, 1, 'published', TRUE, 30, '{"price_5_seater": 1600, "price_5_plus_seater": 1900}'::jsonb, 'exclusive', CURRENT_TIMESTAMP, 'test')
       RETURNING *`,
      [pkg.id]
    )).rows[0];

    // --- Representative Pawan Agarwal-like fixture (Cycle 1 active 31 DCC + 2 wash, Cycle 2 renewal_pending advance_receipt) ---
    const c1 = (await contractsPg.createContract({
      contractNumber: `${TAG}-MIG-C1`,
      contractType: 'dcc',
      customerId: cust.id,
      assetId: veh1.id,
      assetType: 'vehicle',
      businessUnitId: bu.id,
      cityId: city.id,
      serviceId: dccSvc.id,
      packageId: pkg.id,
      catalogueVersionId: pkgVer.id,
      catalogueVersionNumber: 1,
      commercialSnapshot: { totalAmount: 1600, vehicleSegment: '5_seater', entitlementQuantity: 31 },
      startDate: '2026-12-05',
      endDate: '2027-01-04',
      firstBookingDate: '2026-12-05',
      anniversaryDay: 5,
      assignedStaffId: staffA.id,
      actor: 'test',
    })).contract;

    const act1 = await contractsPg.activateContract({
      contractId: c1.id,
      entitlementQuantity: 31,
      cycleNumber: 1,
      serviceId: dccSvc.id,
      packageVersionId: pkgVer.id,
      actor: 'test',
    });
    assert.strictEqual(act1.entitlementAccounts[0].purchased_qty, 31);

    // Add a separate wash_credit account on Cycle 1 (2 washes, 1 consumed, 1 remaining)
    await db.query(
      `INSERT INTO public.entitlement_accounts (
         purchase_snapshot_id, contract_id, cycle_number, customer_id,
         business_unit_id, city_id, vehicle_id, service_id, asset_id,
         entitlement_kind, purchased_qty, consumed_qty, remaining_qty, valid_from, valid_to, status
       ) VALUES ($1, $2, 1, $3, $4, $5, $6, $7, $6, 'wash_credit', 2, 1, 1, '2026-12-05T00:00:00+05:30', '2027-03-31T23:59:59+05:30', 'active')`,
      [act1.purchaseSnapshot.id, c1.id, cust.id, bu.id, city.id, veh1.id, washSvc.id]
    );

    // Stage A generates Cycle 2 (5 Jan - 4 Feb) with advance_receipt (no tax policy configured on this BU)
    const stageA = await renewalSvc.runStageAForContract({
      parentContractId: c1.id,
      asOfIst: '2026-12-30',
      actor: 'system_scheduler',
    });
    assert.strictEqual(stageA.invoice.doc_type, 'advance_receipt');
    assert.strictEqual(stageA.childContract.status, 'renewal_pending');
    assert.strictEqual(Number(stageA.childContract.commercial_snapshot.entitlementQuantity), 28, 'Stage A must use package_items.quantity (28), not hardcoded 26');

    // Reassign parent staff AFTER Stage A to test continuity into Stage B!
    await db.query(`UPDATE public.contracts SET assigned_staff_id = $2 WHERE id = $1`, [c1.id, staffB.id]);

    // 4 days before renewal (2027-01-01): Series read model check
    const lifeRes = await contractsPg.listDccLifecycleSeries({
      businessUnitId: bu.id,
      todayIst: '2027-01-01',
    });
    assert.strictEqual(lifeRes.series.length, 1, 'Cycle #1 and Cycle #2 must group into 1 series row');
    const row = lifeRes.series[0];
    assert.strictEqual(row.currentCycle.id, c1.id, 'Effective currentCycle must be Cycle #1 (active), NOT Cycle #2');
    assert.strictEqual(row.displayStatus, 'active');
    assert.strictEqual(row.currentCycle.dccAccount.purchased_qty, 31, 'Must preserve 31 legacy DCC credits');
    assert.strictEqual(row.currentCycle.washAccount.purchased_qty, 2, 'Must also expose separate 2 wash credits');
    assert.strictEqual(row.upcomingCycle.id, stageA.childContract.id);
    assert.strictEqual(row.upcomingCycle.daysUntilStart, 4);
    assert.strictEqual(row.upcomingCycle.statusLabel, 'Renewal scheduled');
    assert.strictEqual(row.upcomingCycle.billing.bucket, 'upcoming');
    assert.strictEqual(row.upcomingCycle.billing.isAdvance, true);
    assert.strictEqual(row.flags.isEntitlementError, false, 'Future renewal without account must NOT be flagged as entitlement error');
    ok('5. Representative Pawan-like series: Cycle #1 Active (31 DCC + 2 wash) & Cycle #2 Renewal scheduled (4d, upcoming advance)');

    // Cross-application financial consistency (financeRouter /dues vs BI customer_360)
    const duesRes = mockRes();
    await handleFinanceRoute({
      method: 'GET',
      subPath: `/customers/${cust.id}/dues`,
      query: new URLSearchParams(),
      req: { headers: {} },
      res: duesRes,
      authContext: { actor: { username: 'admin', role: 'superadmin' } },
      deps: { db },
    });
    assert.strictEqual(duesRes._out.statusCode, 200);
    assert.strictEqual(Number(duesRes._out.body.data.canonicalOutstandingTotal), 0, 'advance_receipt must stay separate from AR invoices');
    assert.strictEqual(Number(duesRes._out.body.data.advanceRenewalPendingTotal), 1600, 'advance_receipt open balance must be surfaced explicitly');

    const finSummaryRes = mockRes();
    await handleFinanceRoute({
      method: 'GET',
      subPath: `/customer/${cust.id}/summary`,
      query: new URLSearchParams(),
      req: { headers: {} },
      res: finSummaryRes,
      authContext: { actor: { username: 'admin', role: 'superadmin' } },
      deps: { db },
    });
    assert.strictEqual(finSummaryRes._out.statusCode, 200);
    assert.strictEqual(Number(finSummaryRes._out.body.data.invoiceOutstandingTotal), 0);
    assert.strictEqual(Number(finSummaryRes._out.body.data.advanceRenewalPendingTotal), 1600);

    const biRes = await db.withTransaction(async (client) =>
      biReportingService.customer360Report(client, { businessUnitId: bu.id, args: { customerId: cust.id }, now: new Date('2027-01-01T06:00:00Z') })
    );
    assert.strictEqual(biRes.summary.totalOutstandingInvoices, 0);
    assert.strictEqual(biRes.summary.advanceRenewalPendingTotal, 1600);
    assert.strictEqual(biRes.summary.upcomingRenewalContracts, 1);
    ok('6. Cross-app billing consistency: Admin dues & BI Customer 360 agree (₹0 AR invoice, ₹1,600 advance renewal)');

    // Critical bug fix: expireStoppedContracts MUST NOT expire parent with renewal_pending child & auto_renew=true!
    const expBefore = await renewalSvc.expireStoppedContracts({ asOfIst: '2027-01-05', actor: 'system_scheduler' });
    assert.strictEqual(expBefore.expiredContracts.some((x) => x.id === c1.id), false, 'Parent with auto_renew=true + renewal_pending child must NOT be prematurely expired!');
    const c1Still = (await db.query(`SELECT status FROM public.contracts WHERE id = $1`, [c1.id])).rows[0];
    assert.strictEqual(c1Still.status, 'active');
    ok('7. Regression fix: expireStoppedContracts never strands auto_renew=true parent with renewal_pending child');

    // One day before boundary: Stage B must skip
    const earlyB = await renewalSvc.activateRenewalChild({ childContractId: stageA.childContract.id, asOfIst: '2027-01-04', actor: 'system_scheduler' });
    assert.strictEqual(earlyB.skipped, true);
    assert.strictEqual(earlyB.reason, 'NOT_YET_EFFECTIVE');
    ok('8. Pre-boundary check: Cycle #2 stays renewal_pending on 2027-01-04');

    // Concurrent Stage B activations at 2027-01-05
    const concB = await Promise.all(
      Array.from({ length: 5 }, () =>
        renewalSvc.activateRenewalChild({ childContractId: stageA.childContract.id, asOfIst: '2027-01-05', actor: 'system_scheduler' })
      )
    );
    const activeChildren = (await db.query(`SELECT * FROM public.contracts WHERE id = $1`, [stageA.childContract.id])).rows;
    assert.strictEqual(activeChildren[0].status, 'active');
    assert.strictEqual(activeChildren[0].assigned_staff_id, staffB.id, 'Staff reassignment after Stage A must carry over into Cycle #2!');
    const c2Accounts = (await db.query(`SELECT * FROM public.entitlement_accounts WHERE contract_id = $1`, [stageA.childContract.id])).rows;
    assert.strictEqual(c2Accounts.length, 1, 'Concurrent Stage B must create exactly 1 entitlement account');
    assert.strictEqual(c2Accounts[0].purchased_qty, 28, 'Cycle #2 must receive dynamic package_items.quantity (28), not hardcoded 26');

    // Verify long-lived wash_credit on Cycle #1 was NOT prematurely expired!
    const washCheck = (await db.query(`SELECT status, remaining_qty FROM public.entitlement_accounts WHERE contract_id = $1 AND entitlement_kind = 'wash_credit'`, [c1.id])).rows[0];
    assert.strictEqual(washCheck.status, 'active', 'Wash credit valid through 2027-03-31 must remain active across DCC rollover');
    assert.strictEqual(Number(washCheck.remaining_qty), 1);
    ok('9. Concurrent Stage B: single activation, 28 dynamic credits, staff B continuity, long-lived wash credit preserved');

    // Catch-up recovery when a parent was previously marked 'expired' with auto_renew=true
    const cCatch = (await contractsPg.createContract({
      contractNumber: `${TAG}-CATCH-C1`,
      contractType: 'dcc',
      customerId: cust.id,
      assetId: veh2.id,
      assetType: 'vehicle',
      businessUnitId: bu.id,
      cityId: city.id,
      serviceId: dccSvc.id,
      packageId: pkg.id,
      catalogueVersionId: pkgVer.id,
      catalogueVersionNumber: 1,
      commercialSnapshot: { totalAmount: 1600, vehicleSegment: '5_seater' },
      startDate: '2026-12-01',
      endDate: '2026-12-31',
      firstBookingDate: '2026-12-01',
      anniversaryDay: 1,
      assignedStaffId: staffA.id,
      actor: 'test',
    })).contract;
    await contractsPg.activateContract({ contractId: cCatch.id, cycleNumber: 1, serviceId: dccSvc.id, packageVersionId: pkgVer.id, actor: 'test' });
    const catchStageA = await renewalSvc.runStageAForContract({ parentContractId: cCatch.id, asOfIst: '2026-12-26', actor: 'system_scheduler' });
    // Simulate legacy bug state: parent prematurely expired
    await db.query(`UPDATE public.contracts SET status = 'expired' WHERE id = $1`, [cCatch.id]);
    const recovered = await renewalSvc.activateRenewalChild({ childContractId: catchStageA.childContract.id, asOfIst: '2027-01-01', actor: 'system_scheduler' });
    assert.strictEqual(recovered.childContract.status, 'active', 'Catch-up activation must recover previously stranded renewal');
    ok('10. Catch-up recovery rescues previously stranded expired-parent + renewal_pending child');

    // Entitlement error flag for active contract missing dcc_daily account
    const cNoAcc = (await contractsPg.createContract({
      contractNumber: `${TAG}-NOACC-C1`,
      contractType: 'dcc',
      status: 'active',
      customerId: cust.id,
      assetId: veh3.id,
      assetType: 'vehicle',
      businessUnitId: bu.id,
      cityId: city.id,
      serviceId: dccSvc.id,
      packageId: pkg.id,
      catalogueVersionId: pkgVer.id,
      catalogueVersionNumber: 1,
      commercialSnapshot: { totalAmount: 1600 },
      startDate: '2027-01-01',
      endDate: '2027-01-31',
      autoRenew: false,
      actor: 'test',
    })).contract;
    const lifeErr = await contractsPg.listDccLifecycleSeries({ businessUnitId: bu.id, todayIst: '2027-01-02', search: `${TAG}-NOACC-C1` });
    assert.strictEqual(lifeErr.series.length, 1);
    assert.strictEqual(lifeErr.series[0].flags.isEntitlementError, true, 'Active contract missing account must flag entitlement error');
    assert.strictEqual(lifeErr.series[0].flags.isEnding, true, 'Active contract with auto_renew=false must flag ending');
    ok('11. Active contract missing account flags entitlement_error; auto_renew=false flags ending');

    // Router D-17 scope check
    const crossRes = mockRes();
    await handleContractsRoute({
      method: 'GET',
      subPath: '/admin/dcc-lifecycle',
      query: new URLSearchParams({ businessUnitId: crypto.randomUUID() }),
      req: { headers: {} },
      res: crossRes,
      authContext: { actor: { username: 'mgr', role: 'city_manager', businessUnitIds: [bu.id] } },
      deps: { db },
    }).catch((e) => { crossRes._out.statusCode = e.statusCode || 403; });
    assert.strictEqual(crossRes._out.statusCode, 403);
    ok('12. GET /api/v1/contracts/admin/dcc-lifecycle enforces D-17 cross-BU scope (403)');

    console.log(`\nALL ${passed} DCC LIFECYCLE REMEDIATION CHECKS PASSED!\n`);
  } finally {
    // Keep DB-DEV spotless by removing test fixtures created by this suite
    if (cleanup.buId) {
      await db.query(`DELETE FROM public.financial_ledger_entries WHERE business_unit_id = $1`, [cleanup.buId]).catch(() => {});
      await db.query(`DELETE FROM public.invoice_lines WHERE invoice_id IN (SELECT id FROM public.billing_documents WHERE business_unit_id = $1)`, [cleanup.buId]).catch(() => {});
      await db.query(`DELETE FROM public.billing_documents WHERE business_unit_id = $1`, [cleanup.buId]).catch(() => {});
      await db.query(`DELETE FROM public.contract_renewal_runs WHERE parent_contract_id IN (SELECT id FROM public.contracts WHERE business_unit_id = $1)`, [cleanup.buId]).catch(() => {});
      await db.query(`DELETE FROM public.entitlement_ledger WHERE entitlement_account_id IN (SELECT id FROM public.entitlement_accounts WHERE business_unit_id = $1)`, [cleanup.buId]).catch(() => {});
      await db.query(`DELETE FROM public.entitlement_accounts WHERE business_unit_id = $1`, [cleanup.buId]).catch(() => {});
      await db.query(`DELETE FROM public.contract_events WHERE contract_id IN (SELECT id FROM public.contracts WHERE business_unit_id = $1)`, [cleanup.buId]).catch(() => {});
      await db.query(`DELETE FROM public.contracts WHERE business_unit_id = $1`, [cleanup.buId]).catch(() => {});
      await db.query(`DELETE FROM public.purchase_snapshots WHERE business_unit_id = $1`, [cleanup.buId]).catch(() => {});
      await db.query(`DELETE FROM public.vehicles WHERE customer_id IN (SELECT id FROM public.customers WHERE business_unit_id = $1)`, [cleanup.buId]).catch(() => {});
      await db.query(`DELETE FROM public.service_locations WHERE customer_id IN (SELECT id FROM public.customers WHERE business_unit_id = $1)`, [cleanup.buId]).catch(() => {});
      await db.query(`DELETE FROM public.customers WHERE business_unit_id = $1`, [cleanup.buId]).catch(() => {});
      await db.query(`DELETE FROM public.staff WHERE business_unit_id = $1`, [cleanup.buId]).catch(() => {});
      await db.query(`DELETE FROM public.cities WHERE business_unit_id = $1`, [cleanup.buId]).catch(() => {});
      await db.query(`DELETE FROM public.package_items WHERE package_id IN (SELECT id FROM public.packages WHERE name LIKE $1)`, [`${TAG}%`]).catch(() => {});
      await db.query(`DELETE FROM public.package_versions WHERE package_id IN (SELECT id FROM public.packages WHERE name LIKE $1)`, [`${TAG}%`]).catch(() => {});
      await db.query(`DELETE FROM public.packages WHERE name LIKE $1`, [`${TAG}%`]).catch(() => {});
      await db.query(`DELETE FROM public.business_units WHERE id = $1`, [cleanup.buId]).catch(() => {});
    }
    if (typeof db.closePool === 'function') await db.closePool().catch(() => {});
    else if (db.pool && typeof db.pool.end === 'function') await db.pool.end().catch(() => {});
  }
  process.exit(0);
}

run().catch((err) => {
  console.error('DCC REMEDIATION TEST FAILURE:', err);
  process.exit(1);
});
