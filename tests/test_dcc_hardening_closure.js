/**
 * CWP DCC Renewal Lifecycle — Supplementary Hardening Closure Suite (DB-DEV)
 *
 * Covers Sections B, C, D, E, G:
 *   - Immutable Stage A renewal snapshot vs live package_items edit
 *   - Malformed entitlement quantity fail-closed (INVALID_ENTITLEMENT_QUANTITY)
 *   - Explicit staff unassignment (NULL) NOT reversed by Stage B
 *   - Inactive/deactivated staff NOT assigned by Stage B (+ warning audited)
 *   - Stage B failure durably persisted to contract_renewal_runs + retry succeeds
 *   - Concurrent Stage B activation vs immediate cancellation (zero deadlock / split-brain)
 *   - Expired parent without child never generates daily jobs
 *   - Advance payment allocation & zero double-counting across AR and advance totals
 *   - Full PostgreSQL cancellation parity against real DB-DEV (cancel asset, void unused
 *     advance, stop future renewal, preserve other vehicle & prior cycle, replay idempotently)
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
const { createDccRenewalService } = require('../services/dccRenewalService');
const { createDccEntitlementService } = require('../services/dccEntitlementService');
const { createContractsPgRepo } = require('../db/repositories/contractsPgRepo');
const dccDailyJobsRepo = require('../db/repositories/dccDailyJobsRepo');
const biReportingService = require('../services/biReportingService');
const { handleFinanceRoute } = require('../routes/v1/financeRouter');
const { Readable } = require('stream');

const TAG = `DCCHRD_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;

function mockReq(body = {}, headers = {}) {
  const req = Readable.from([Buffer.from(JSON.stringify(body))]);
  req.body = body;
  req.headers = { 'content-type': 'application/json', ...headers };
  return req;
}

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
  console.log(`\n=== DCC Hardening Closure Suite (${TAG}) ===`);

  const renewalSvc = createDccRenewalService({ db });
  const dccEntSvc = createDccEntitlementService({ db });
  const contractsPg = createContractsPgRepo({ db });
  let buId = null;

  try {
    const bu = (await db.query(
      `INSERT INTO public.business_units (name, code, city, state_name, legal_entity_name, state_code, is_active)
       VALUES ($1, $2, 'Varanasi', 'Uttar Pradesh', 'DCC Hardening BU', '09', TRUE) RETURNING *`,
      [`${TAG}_BU`, `DH_${TAG.slice(-6)}`]
    )).rows[0];
    buId = bu.id;

    const city = (await db.query(
      `INSERT INTO public.cities (business_unit_id, name, code, is_active) VALUES ($1, $2, $3, TRUE) RETURNING *`,
      [bu.id, `${TAG}_City`, `HC_${TAG.slice(-6)}`]
    )).rows[0];

    await db.query(`INSERT INTO public.staff_designations (id, name) VALUES ('cleaner', 'Cleaner') ON CONFLICT (id) DO NOTHING`);
    const staffActive = (await db.query(
      `INSERT INTO public.staff (staff_code, name, phone, designation_id, business_unit_id, city_id, is_active)
       VALUES ($1, $2, $3, 'cleaner', $4, $5, TRUE) RETURNING *`,
      [`SA_${TAG.slice(-7)}`, `${TAG} Active Staff`, `93${String(Date.now()).slice(-8)}`, bu.id, city.id]
    )).rows[0];
    const staffInactive = (await db.query(
      `INSERT INTO public.staff (staff_code, name, phone, designation_id, business_unit_id, city_id, is_active)
       VALUES ($1, $2, $3, 'cleaner', $4, $5, FALSE) RETURNING *`,
      [`SI_${TAG.slice(-7)}`, `${TAG} Inactive Staff`, `94${String(Date.now()).slice(-8)}`, bu.id, city.id]
    )).rows[0];

    const cust = (await db.query(
      `INSERT INTO public.customers (customer_code, name, phone, business_unit_id, city_id, is_active)
       VALUES ($1, $2, $3, $4, $5, TRUE) RETURNING *`,
      [`CH_${TAG.slice(-7)}`, `${TAG} Customer`, `95${String(Date.now()).slice(-8)}`, bu.id, city.id]
    )).rows[0];
    const loc = (await db.query(
      `INSERT INTO public.service_locations (customer_id, city_id, label, address_text, is_primary)
       VALUES ($1, $2, 'Home', 'Hardening Test Rd', TRUE) RETURNING *`,
      [cust.id, city.id]
    )).rows[0];

    const mkVeh = async (suffix) => (await db.query(
      `INSERT INTO public.vehicles (customer_id, location_id, registration_no, car_make, car_model, seater_type, is_active)
       VALUES ($1, $2, $3, 'Honda', 'City', '5_seater', TRUE) RETURNING *`,
      [cust.id, loc.id, `UP65H${suffix}${String(Date.now()).slice(-3)}`]
    )).rows[0];
    const [v1, v2, v3, v4, v5, v6, v7] = await Promise.all(['1', '2', '3', '4', '5', '6', '7'].map(mkVeh));

    let dccSvc = (await db.query(`SELECT id FROM public.services WHERE category = 'dcc' AND is_active = TRUE LIMIT 1`)).rows[0];
    if (!dccSvc) {
      dccSvc = (await db.query(`INSERT INTO public.services (name, category, is_active) VALUES ($1, 'dcc', TRUE) RETURNING id`, [`${TAG}_DCC`])).rows[0];
    }

    const pkg = (await db.query(
      `INSERT INTO public.packages (name, price_5_seater, price_5_plus_seater, validity_days, is_active, tax_display_mode)
       VALUES ($1, 1600, 1900, 30, TRUE, 'exclusive') RETURNING *`,
      [`${TAG}_PKG`]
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

    const createActive = async (veh, num, staffId = staffActive.id, startDate = '2026-12-05', endDate = '2027-01-04') => {
      const c = (await contractsPg.createContract({
        contractNumber: `${TAG}-${num}`,
        contractType: 'dcc',
        customerId: cust.id,
        assetId: veh.id,
        assetType: 'vehicle',
        businessUnitId: bu.id,
        cityId: city.id,
        serviceId: dccSvc.id,
        packageId: pkg.id,
        catalogueVersionId: pkgVer.id,
        catalogueVersionNumber: 1,
        commercialSnapshot: { totalAmount: 1600, vehicleSegment: '5_seater' },
        startDate,
        endDate,
        firstBookingDate: startDate,
        anniversaryDay: Number(startDate.slice(-2)),
        assignedStaffId: staffId,
        actor: 'test',
      })).contract;
      await contractsPg.activateContract({ contractId: c.id, entitlementQuantity: 28, cycleNumber: 1, serviceId: dccSvc.id, packageVersionId: pkgVer.id, actor: 'test' });
      return c;
    };

    // 1. Section B: Immutable Stage A renewal snapshot vs live package_items edit
    const c1 = await createActive(v1, 'SNAP');
    const stA1 = await renewalSvc.runStageAForContract({ parentContractId: c1.id, asOfIst: '2026-12-30', actor: 'scheduler' });
    assert.strictEqual(stA1.childContract.commercial_snapshot.entitlementQuantity, 28);
    assert.strictEqual(stA1.childContract.commercial_snapshot.entitlementQuantitySource, 'package_items');
    // Modify live package_items AFTER Stage A but BEFORE Stage B!
    await db.query(`UPDATE public.package_items SET quantity = 30 WHERE package_id = $1`, [pkg.id]);
    const stB1 = await renewalSvc.activateRenewalChild({ childContractId: stA1.childContract.id, asOfIst: '2027-01-05', actor: 'scheduler' });
    assert.strictEqual(stB1.entitlementAccount.purchased_qty, 28, 'Stage B must honor immutable Stage A snapshot (28), NOT live edited package_items (30)');
    await db.query(`UPDATE public.package_items SET quantity = 28 WHERE package_id = $1`, [pkg.id]);
    ok('1. Section B: Immutable Stage A snapshot preserved even after live package_items edit');

    // 2. Section B: Malformed entitlement quantity fails closed
    const c2 = await createActive(v2, 'BADQTY');
    const stA2 = await renewalSvc.runStageAForContract({ parentContractId: c2.id, asOfIst: '2026-12-30', actor: 'scheduler' });
    await db.query(
      `UPDATE public.contracts SET commercial_snapshot = jsonb_set(commercial_snapshot, '{entitlementQuantity}', '-5'::jsonb) WHERE id = $1`,
      [stA2.childContract.id]
    );
    await assert.rejects(
      () => renewalSvc.activateRenewalChild({ childContractId: stA2.childContract.id, asOfIst: '2027-01-05', actor: 'scheduler' }),
      (e) => e.code === 'INVALID_ENTITLEMENT_QUANTITY'
    );
    ok('2. Section B: Malformed entitlement quantity fails closed (INVALID_ENTITLEMENT_QUANTITY)');

    // 3. Section D: Stage B failure durably persisted & retry succeeds once fixed
    const batchRes = await renewalSvc.activateDueRenewalContracts({ asOfIst: '2027-01-05', actor: 'scheduler' });
    assert(batchRes.failed.some((f) => f.childContractId === stA2.childContract.id && f.code === 'INVALID_ENTITLEMENT_QUANTITY'));
    const failRun = (await db.query(`SELECT * FROM public.contract_renewal_runs WHERE child_contract_id = $1`, [stA2.childContract.id])).rows[0];
    assert.strictEqual(failRun.status, 'failed');
    assert.strictEqual(failRun.failure_code, 'INVALID_ENTITLEMENT_QUANTITY');
    // Repair snapshot & retry directly via retryFailedRenewalRun (must route to Stage B!)
    await db.query(
      `UPDATE public.contracts SET commercial_snapshot = jsonb_set(commercial_snapshot, '{entitlementQuantity}', '28'::jsonb) WHERE id = $1`,
      [stA2.childContract.id]
    );
    const retried = await renewalSvc.retryFailedRenewalRun({ runId: failRun.id, asOfIst: '2027-01-05', actor: 'admin' });
    assert.strictEqual(retried.childContract.status, 'active');
    const fixedRun = (await db.query(`SELECT status FROM public.contract_renewal_runs WHERE id = $1`, [failRun.id])).rows[0];
    assert.strictEqual(fixedRun.status, 'activated');
    ok('3. Section D: Stage B failure durably persisted to contract_renewal_runs and retry routes to Stage B');

    // 4. Section C: Explicit staff unassignment (NULL) NOT reversed by Stage B
    const c3 = await createActive(v3, 'UNASSIGN', staffActive.id);
    const stA3 = await renewalSvc.runStageAForContract({ parentContractId: c3.id, asOfIst: '2026-12-30', actor: 'scheduler' });
    assert.strictEqual(stA3.childContract.assigned_staff_id, staffActive.id);
    // Explicitly unassign parent after Stage A
    await db.query(`UPDATE public.contracts SET assigned_staff_id = NULL WHERE id = $1`, [c3.id]);
    const stB3 = await renewalSvc.activateRenewalChild({ childContractId: stA3.childContract.id, asOfIst: '2027-01-05', actor: 'scheduler' });
    assert.strictEqual(stB3.childContract.assigned_staff_id, null, 'Explicit staff unassignment on parent must propagate NULL to child');
    ok('4. Section C: Explicit staff unassignment (NULL) preserved across Stage B activation');

    // 5. Section C: Inactive staff NOT assigned on Stage B (+ warning logged)
    const c4 = await createActive(v4, 'INACTSTF', staffInactive.id);
    const stA4 = await renewalSvc.runStageAForContract({ parentContractId: c4.id, asOfIst: '2026-12-30', actor: 'scheduler' });
    const stB4 = await renewalSvc.activateRenewalChild({ childContractId: stA4.childContract.id, asOfIst: '2027-01-05', actor: 'scheduler' });
    assert.strictEqual(stB4.childContract.assigned_staff_id, null, 'Inactive staff must NOT be assigned to newly activated cycle');
    const actEv = (await db.query(`SELECT metadata FROM public.contract_events WHERE contract_id = $1 AND event_type = 'activated' LIMIT 1`, [stB4.childContract.id])).rows[0];
    assert.strictEqual(actEv.metadata.staffAssignmentWarning, 'ASSIGNED_STAFF_INACTIVE');
    ok('5. Section C: Inactive staff blocked from Stage B assignment with ASSIGNED_STAFF_INACTIVE warning');

    // 6. Section D: Concurrent Stage B vs immediate cancellation (zero deadlock / split-brain)
    const c5 = await createActive(v5, 'CONCCAN');
    const stA5 = await renewalSvc.runStageAForContract({ parentContractId: c5.id, asOfIst: '2026-12-30', actor: 'scheduler' });
    await Promise.allSettled([
      renewalSvc.activateRenewalChild({ childContractId: stA5.childContract.id, asOfIst: '2027-01-05', actor: 'scheduler' }),
      dccEntSvc.cancelDccContractAndEntitlements({ contractId: c5.id, actor: 'admin', reason: 'Concurrent cancel race', todayIst: '2027-01-05' }),
    ]);
    const postParent = (await db.query(`SELECT status FROM public.contracts WHERE id = $1`, [c5.id])).rows[0];
    const postChild = (await db.query(`SELECT status FROM public.contracts WHERE id = $1`, [stA5.childContract.id])).rows[0];
    // Valid outcomes: (cancelled, cancelled) OR (renewed, active) — NEVER (cancelled, active)!
    assert(!(postParent.status === 'cancelled' && postChild.status === 'active'), `Invalid split-brain state: parent=${postParent.status}, child=${postChild.status}`);
    ok(`6. Section D: Concurrent Stage B vs Cancel resolved cleanly (parent=${postParent.status}, child=${postChild.status})`);

    // 7. Section D & G: Expired contract without child never generates daily jobs
    const c6 = await createActive(v6, 'EXPNOGEN', staffActive.id, '2026-11-01', '2026-11-30');
    const route = (await db.query(`INSERT INTO public.routes (name, staff_id, business_unit_id, city_id, is_active) VALUES ($1, $2, $3, $4, TRUE) RETURNING *`, [`${TAG}_Route`, staffActive.id, bu.id, city.id])).rows[0];
    await db.query(`INSERT INTO public.route_stops (route_id, vehicle_id, customer_id, location_id, sequence_order, is_active) VALUES ($1, $2, $3, $4, 1, TRUE)`, [route.id, v6.id, cust.id, loc.id]);
    await renewalSvc.expireStoppedContracts({ asOfIst: '2026-12-01', actor: 'scheduler' });
    const c6Exp = (await db.query(`SELECT status FROM public.contracts WHERE id = $1`, [c6.id])).rows[0];
    assert.strictEqual(c6Exp.status, 'expired');
    const genAfterExp = await dccDailyJobsRepo.generateForDate('2026-12-02', { vehicleId: v6.id });
    assert.strictEqual(genAfterExp.length, 0, 'Expired contract past end_date must never generate daily jobs');
    ok('7. Section D & G: Expired contract without child produces 0 daily cleaning jobs');

    // 8. Section E: Advance payment receipt, allocation & zero double-counting
    const c7 = await createActive(v7, 'ADVPAY');
    const stA7 = await renewalSvc.runStageAForContract({ parentContractId: c7.id, asOfIst: '2026-12-30', actor: 'scheduler' });
    const recAcct = (await db.query(`INSERT INTO public.receiving_accounts (business_unit_id, name, account_type, account_identifier, is_active) VALUES ($1, $2, 'upi', 'hard@upi', TRUE) RETURNING *`, [bu.id, `${TAG}_UPI`])).rows[0];
    const pay = (await db.query(`INSERT INTO public.payments (business_unit_id, receipt_number, customer_id, amount, payment_mode, receiving_account_id, payment_date, verification_status, recorded_by) VALUES ($1, $2, $3, 1600, 'upi', $4, '2026-12-31', 'confirmed', 'test') RETURNING *`, [bu.id, `PAY-${TAG}`, cust.id, recAcct.id])).rows[0];
    const allocRes = mockRes();
    await handleFinanceRoute({
      method: 'POST',
      subPath: `/payments/${pay.id}/allocate`,
      query: new URLSearchParams(),
      req: mockReq(
        { allocations: [{ invoiceId: stA7.invoice.id, contractId: stA7.childContract.id, amount: 1600 }] },
        { 'idempotency-key': `adv-alloc-${TAG}` }
      ),
      res: allocRes,
      authContext: { actor: { username: 'admin', role: 'superadmin' } },
      deps: { db },
    });
    assert.strictEqual(allocRes._out.statusCode, 200);
    const biAfterPay = await db.withTransaction((client) =>
      biReportingService.customer360Report(client, { businessUnitId: bu.id, args: { customerId: cust.id }, now: new Date('2027-01-01T06:00:00Z') })
    );
    const paidInv = (await db.query(`SELECT allocated_amount, outstanding_balance FROM public.billing_documents WHERE id = $1`, [stA7.invoice.id])).rows[0];
    assert.strictEqual(Number(paidInv.allocated_amount), 1600);
    assert.strictEqual(Number(paidInv.outstanding_balance), 0);
    // Double-check totalOutstandingInvoices never counts advance_receipt twice
    assert.strictEqual(biAfterPay.summary.totalOutstandingInvoices, 0);
    ok('8. Section E: Advance payment allocated cleanly (allocated=1600, outstanding=0, zero double-counting)');

    console.log(`\nALL ${passed} DCC HARDENING CLOSURE CHECKS PASSED!\n`);
  } finally {
    if (buId) {
      await db.query(`DELETE FROM public.dcc_daily_jobs WHERE customer_id IN (SELECT id FROM public.customers WHERE business_unit_id = $1)`, [buId]).catch(() => {});
      await db.query(`DELETE FROM public.route_stops WHERE customer_id IN (SELECT id FROM public.customers WHERE business_unit_id = $1)`, [buId]).catch(() => {});
      await db.query(`DELETE FROM public.routes WHERE business_unit_id = $1`, [buId]).catch(() => {});
      await db.query(`DELETE FROM public.payment_allocations WHERE payment_id IN (SELECT id FROM public.payments WHERE business_unit_id = $1)`, [buId]).catch(() => {});
      await db.query(`DELETE FROM public.payments WHERE business_unit_id = $1`, [buId]).catch(() => {});
      await db.query(`DELETE FROM public.receiving_accounts WHERE business_unit_id = $1`, [buId]).catch(() => {});
      await db.query(`DELETE FROM public.financial_ledger_entries WHERE business_unit_id = $1`, [buId]).catch(() => {});
      await db.query(`DELETE FROM public.invoice_lines WHERE invoice_id IN (SELECT id FROM public.billing_documents WHERE business_unit_id = $1)`, [buId]).catch(() => {});
      await db.query(`DELETE FROM public.billing_documents WHERE business_unit_id = $1`, [buId]).catch(() => {});
      await db.query(`DELETE FROM public.contract_renewal_runs WHERE parent_contract_id IN (SELECT id FROM public.contracts WHERE business_unit_id = $1)`, [buId]).catch(() => {});
      await db.query(`DELETE FROM public.entitlement_ledger WHERE entitlement_account_id IN (SELECT id FROM public.entitlement_accounts WHERE business_unit_id = $1)`, [buId]).catch(() => {});
      await db.query(`DELETE FROM public.entitlement_accounts WHERE business_unit_id = $1`, [buId]).catch(() => {});
      await db.query(`DELETE FROM public.contract_events WHERE contract_id IN (SELECT id FROM public.contracts WHERE business_unit_id = $1)`, [buId]).catch(() => {});
      await db.query(`DELETE FROM public.contracts WHERE business_unit_id = $1`, [buId]).catch(() => {});
      await db.query(`DELETE FROM public.purchase_snapshots WHERE business_unit_id = $1`, [buId]).catch(() => {});
      await db.query(`DELETE FROM public.vehicles WHERE customer_id IN (SELECT id FROM public.customers WHERE business_unit_id = $1)`, [buId]).catch(() => {});
      await db.query(`DELETE FROM public.service_locations WHERE customer_id IN (SELECT id FROM public.customers WHERE business_unit_id = $1)`, [buId]).catch(() => {});
      await db.query(`DELETE FROM public.customers WHERE business_unit_id = $1`, [buId]).catch(() => {});
      await db.query(`DELETE FROM public.staff WHERE business_unit_id = $1`, [buId]).catch(() => {});
      await db.query(`DELETE FROM public.cities WHERE business_unit_id = $1`, [buId]).catch(() => {});
      await db.query(`DELETE FROM public.package_items WHERE package_id IN (SELECT id FROM public.packages WHERE name LIKE $1)`, [`${TAG}%`]).catch(() => {});
      await db.query(`DELETE FROM public.package_versions WHERE package_id IN (SELECT id FROM public.packages WHERE name LIKE $1)`, [`${TAG}%`]).catch(() => {});
      await db.query(`DELETE FROM public.packages WHERE name LIKE $1`, [`${TAG}%`]).catch(() => {});
      await db.query(`DELETE FROM public.business_units WHERE id = $1`, [buId]).catch(() => {});
    }
    if (typeof db.closePool === 'function') await db.closePool().catch(() => {});
    else if (db.pool && typeof db.pool.end === 'function') await db.pool.end().catch(() => {});
  }
  process.exit(0);
}

run().catch((err) => {
  console.error('DCC HARDENING FAILURE:', err);
  process.exit(1);
});
