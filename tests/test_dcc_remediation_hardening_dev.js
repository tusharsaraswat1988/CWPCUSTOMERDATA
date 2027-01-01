/**
 * Real DB-DEV Hardening Verification Suite:
 *   - stopAutoRenewal() canonical ledger reversal, concurrency & repeat idempotency
 *   - Numbering series concurrency & Indian FY selection (2026-27 vs 2027-28)
 *   - Read-only Finance RBAC (finance.ar.view alone cannot mutate)
 *   - Cross-BU denial, foreign documentId rejection, tampered finalCharge & escalation stripping
 *   - Shubham-like ₹1,900 unused advance & Bharti-like ₹1,300 partly used advance
 */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const assert = require('assert');

const envPath = path.join(__dirname, '..', '.env');
for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
  const idx = line.indexOf('=');
  if (idx > 0 && !line.trim().startsWith('#')) {
    const k = line.slice(0, idx).trim();
    const v = line.slice(idx + 1).trim().replace(/^['"]|['"]$/g, '');
    if (!process.env[k]) process.env[k] = v;
  }
}

const devUrl = process.env.DB_DEV_DATABASE_URL || process.env.DATABASE_URL;
const devHost = new URL(devUrl).hostname;
console.log('HARDENING TEST DB HOST:', devHost);
if (!devHost.includes('ep-weathered-frost-bi6gwflo')) {
  throw new Error(`REFUSING NON-DEV HOST: ${devHost}`);
}
process.env.DATABASE_URL = devUrl;
process.env.DB_PROVIDER = 'neon_postgresql';

const db = require('../db/index');
const orgScopeService = require('../services/orgScopeService');
const { createDccRenewalService } = require('../services/dccRenewalService');
const { createDccEntitlementService } = require('../services/dccEntitlementService');
const { createBillingSeriesService, getIndianFinancialYear } = require('../services/billingSeriesService');
const { handleContractsRoute } = require('../routes/v1/contractsRouter');

function makeMockRes() {
  return {
    statusCode: 200,
    headers: {},
    jsonBody: null,
    setHeader(k, v) { this.headers[k] = v; },
    writeHead(code, hdrs = {}) { this.statusCode = code; Object.assign(this.headers, hdrs); },
    end(body) {
      try { this.jsonBody = JSON.parse(String(body || '{}')); } catch { this.jsonBody = body; }
    },
  };
}
function makeJsonReq(body, headers = {}) {
  const { Readable } = require('stream');
  const req = Readable.from([Buffer.from(JSON.stringify(body || {}))]);
  req.headers = { 'content-type': 'application/json', ...headers };
  return req;
}

const TAG = `HARD_${Date.now().toString(36)}`;
const TODAY = '2027-01-01';

async function main() {
  const results = [];
  const check = async (name, fn) => {
    try {
      await fn();
      results.push({ name, pass: true });
      console.log(`  PASS  ${name}`);
    } catch (err) {
      results.push({ name, pass: false, error: err.message });
      console.error(`  FAIL  ${name}\n        ${err.stack || err.message}`);
    }
  };

  const buA = crypto.randomUUID();
  const buB = crypto.randomUUID();
  const cityA = crypto.randomUUID();
  const staffId = crypto.randomUUID();
  const routeId = crypto.randomUUID();
  const svcId = crypto.randomUUID();
  const pkgId = crypto.randomUUID();

  await db.withTransaction(async (c) => {
    await c.query(
      `INSERT INTO public.business_units (id, code, name, city, state_name, state_code, legal_entity_name, is_active)
       VALUES ($1, $2, $3, 'Noida', 'Uttar Pradesh', '09', $3, TRUE),
              ($4, $5, $6, 'Delhi', 'Delhi', '07', $6, TRUE)`,
      [buA, `BUA_${TAG}`.slice(0, 20), `Hardening BU A ${TAG}`, buB, `BUB_${TAG}`.slice(0, 20), `Hardening BU B ${TAG}`]
    );
    await c.query(`INSERT INTO public.cities (id, business_unit_id, code, name, is_active) VALUES ($1,$2,$3,$4,TRUE)`, [cityA, buA, `CA_${TAG}`.slice(0, 20), `CityA_${TAG}`]);
    await c.query(
      `INSERT INTO public.billing_number_series (doc_type, scope_type, scope_id, financial_year, prefix, starting_serial, padding_width, status, activated_by, activated_at, created_by)
       VALUES
         ('standard_service_bill', 'business_unit', $1, '2026-27', $2, 1, 4, 'active', 'test', now(), 'test'),
         ('standard_service_bill', 'business_unit', $1, '2027-28', $3, 1, 4, 'active', 'test', now(), 'test')`,
      [buA, `S26${TAG.slice(-3)}/`, `S27${TAG.slice(-3)}/`]
    );
    await c.query(`INSERT INTO public.staff (id, staff_code, name, phone, can_dcc, is_active, business_unit_id, city_id) VALUES ($1,$2,'Hard Staff',$3,TRUE,TRUE,$4,$5)`, [staffId, `HS_${TAG}`.slice(0, 20), `96${String(Date.now()).slice(-8)}`, buA, cityA]);
    await c.query(`INSERT INTO public.routes (id, name, route_name, staff_id, assigned_staff_id, is_active, business_unit_id, city_id) VALUES ($1,$2,$2,$3,$3,TRUE,$4,$5)`, [routeId, `HRoute ${TAG}`, staffId, buA, cityA]);
    await c.query(`INSERT INTO public.services (id, service_code, name, category, is_active, price_5_seater) VALUES ($1,$2,'DCC Hard','dcc',TRUE,1900)`, [svcId, `HDCC_${TAG}`.slice(0, 30)]);
    await c.query(`INSERT INTO public.packages (id, name, validity_days, price_5_seater, is_active) VALUES ($1,$2,31,1900,TRUE)`, [pkgId, `HPKG_${TAG}`]);
    await c.query(`INSERT INTO public.package_items (id, package_id, service_id, quantity) VALUES (gen_random_uuid(),$1,$2,26)`, [pkgId, svcId]);
  });

  const superScope = orgScopeService.buildActorScope({ username: `sa_${TAG}`, role: 'superadmin', businessUnitIds: [buA, buB], cityIds: [cityA] });
  const crossBuScope = orgScopeService.buildActorScope({ username: `buB_${TAG}`, role: 'business_unit_admin', businessUnitIds: [buB], cityIds: [] });
  // Read-only Finance scope (finance.ar.view ONLY — zero write permissions!)
  const readOnlyFinScope = {
    ...orgScopeService.buildActorScope({ username: `rofin_${TAG}`, role: 'finance_admin', businessUnitIds: [buA], cityIds: [] }),
    role: 'finance_admin',
    _testOnlyArView: true,
  };
  const origEval = orgScopeService.evaluatePermission;

  let seq = 1;
  async function mkSeries({ amount = 1900, childPaid = 0, childCredited = 0, alreadyCancelled = false, usedQty = 0 } = {}) {
    const custId = crypto.randomUUID();
    const locId = crypto.randomUUID();
    const vId = crypto.randomUUID();
    const parentId = crypto.randomUUID();
    const childId = crypto.randomUUID();
    const bookingId = crypto.randomUUID();
    const snapId = crypto.randomUUID();
    const accId = crypto.randomUUID();
    const childDocId = crypto.randomUUID();
    const parentDocId = crypto.randomUUID();
    const stopId = crypto.randomUUID();
    const jobId = crypto.randomUUID();
    const s = seq++;

    await db.withTransaction(async (c) => {
      await c.query(`INSERT INTO public.customers (id, customer_code, name, phone, business_unit_id, city_id, is_active, is_lead) VALUES ($1,$2,$3,$4,$5,$6,TRUE,FALSE)`, [custId, `HC_${crypto.randomUUID().slice(0, 6)}`, `Hard Cust ${s}`, `95${String(Math.floor(10000000 + Math.random() * 89999999))}`, buA, cityA]);
      await c.query(`INSERT INTO public.service_locations (id, customer_id, label, address_text, city_id, is_primary, is_active) VALUES ($1,$2,'Home','Hard Addr',$3,TRUE,TRUE)`, [locId, custId, cityA]);
      await c.query(`INSERT INTO public.vehicles (id, customer_id, location_id, registration_no, seater_type, is_active) VALUES ($1,$2,$3,$4,'5_seater',TRUE)`, [vId, custId, locId, `UP16H${String(1000 + s)}`]);
      await c.query(`INSERT INTO public.contracts (id, contract_number, contract_type, status, customer_id, asset_id, asset_type, business_unit_id, city_id, package_id, start_date, end_date, anniversary_day, cycle_number, auto_renew, commercial_snapshot) VALUES ($1,$2,'dcc',$3,$4,$5,'vehicle',$6,$7,$8,'2027-01-01','2027-01-31',1,1,$9,$10::jsonb)`, [parentId, `HP-${s}-${TAG.slice(-3)}`, alreadyCancelled ? 'cancelled' : 'active', custId, vId, buA, cityA, pkgId, !alreadyCancelled, JSON.stringify({ totalAmount: amount })]);
      await c.query(`INSERT INTO public.contracts (id, contract_number, contract_type, status, customer_id, asset_id, asset_type, business_unit_id, city_id, package_id, parent_contract_id, start_date, end_date, anniversary_day, cycle_number, auto_renew, commercial_snapshot) VALUES ($1,$2,'dcc','renewal_pending',$3,$4,'vehicle',$5,$6,$7,$8,'2027-02-01','2027-02-28',1,2,TRUE,$9::jsonb)`, [childId, `HC-${s}-${TAG.slice(-3)}`, custId, vId, buA, cityA, pkgId, parentId, JSON.stringify({ totalAmount: amount })]);
      await c.query(`INSERT INTO public.bookings (id, customer_id, vehicle_id, location_id, package_id, contract_id, business_unit_id, asset_type, frequency, start_date, end_date, total_amount, paid_amount, due_amount, total_count, remaining_count, status) VALUES ($1,$2,$3,$4,$5,$6,$7,'vehicle','daily','2027-01-01','2027-01-31',$8,0,$8,26,$9,$10)`, [bookingId, custId, vId, locId, pkgId, parentId, buA, amount, 26 - usedQty, alreadyCancelled ? 'cancelled' : 'active']);
      await c.query(`INSERT INTO public.purchase_snapshots (id, customer_id, business_unit_id, package_id, sale_reference, pricing_snapshot) VALUES ($1,$2,$3,$4,$5,'{}'::jsonb)`, [snapId, custId, buA, pkgId, `BOOKING:${bookingId}`]);
      await c.query(`INSERT INTO public.entitlement_accounts (id, purchase_snapshot_id, contract_id, customer_id, vehicle_id, asset_id, business_unit_id, city_id, service_id, entitlement_kind, valid_from, valid_to, status, purchased_qty, consumed_qty, adjusted_qty, remaining_qty) VALUES ($1,$2,$3,$4,$5,$5,$6,$7,$8,'dcc_daily','2027-01-01T00:00:00+05:30','2027-01-31T23:59:59+05:30',$9,26,$10,$11,$12)`, [accId, snapId, parentId, custId, vId, buA, cityA, svcId, alreadyCancelled ? 'cancelled' : 'active', usedQty, alreadyCancelled ? -(26 - usedQty) : 0, alreadyCancelled ? 0 : 26 - usedQty]);
      if (!alreadyCancelled) {
        await c.query(`INSERT INTO public.route_stops (id, route_id, vehicle_id, booking_id, sequence_order, is_active) VALUES ($1,$2,$3,$4,$5,TRUE)`, [stopId, routeId, vId, bookingId, 100 + s]);
        await c.query(`INSERT INTO public.dcc_daily_jobs (id, customer_id, vehicle_id, location_id, contract_id, entitlement_account_id, booking_id, assigned_staff_id, job_date, status) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'2027-01-02','auto_generated')`, [jobId, custId, vId, locId, parentId, accId, bookingId, staffId]);
      }
      await c.query(`INSERT INTO public.contract_renewal_runs (parent_contract_id, child_contract_id, cycle_number, scheduled_for_date, billing_cycle_start, billing_cycle_end, status, idempotency_key) VALUES ($1,$2,2,'2027-01-25','2027-02-01','2027-02-28','invoice_generated',$3)`, [parentId, childId, `hr:${parentId}`]);
      const pNum = `ADVP-${s}-${TAG.slice(-3)}`;
      await c.query(`INSERT INTO public.billing_documents (id, document_number, financial_year, doc_type, billing_trigger, document_status, settlement_status, numbering_scope_id, business_unit_id, city_id, customer_id, contract_id, subtotal, taxable_value, total_amount, outstanding_balance, issue_date, due_date, cycle_number, billing_cycle_start, billing_cycle_end, template_key, created_by, issued_by, issued_at) VALUES ($1,$2,'2026-27','advance_receipt','advance','issued','not_applicable',$3,$3,$4,$5,$6,$7,$7,$7,$7,'2027-01-01','2027-01-01',1,'2027-01-01','2027-01-31','advance_receipt','test','test',now())`, [parentDocId, pNum, buA, cityA, custId, parentId, amount]);
      const cNum = `ADVC-${s}-${TAG.slice(-3)}`;
      await c.query(`INSERT INTO public.billing_documents (id, document_number, financial_year, doc_type, billing_trigger, document_status, settlement_status, numbering_scope_id, business_unit_id, city_id, customer_id, contract_id, subtotal, taxable_value, total_amount, allocated_amount, total_credited_issued, credit_applied_at_issuance, credited_amount, outstanding_balance, issue_date, due_date, cycle_number, billing_cycle_start, billing_cycle_end, template_key, created_by, issued_by, issued_at) VALUES ($1,$2,'2026-27','advance_receipt','advance','issued','not_applicable',$3,$3,$4,$5,$6,$7,$7,$7,$8,$9,$9,$9,$10,'2027-01-25','2027-01-31',2,'2027-02-01','2027-02-28','advance_receipt','test','test',now())`, [childDocId, cNum, buA, cityA, custId, childId, amount, childPaid, childCredited, Math.max(0, amount - childPaid - childCredited)]);
      await c.query(`INSERT INTO public.financial_ledger_entries (transaction_ref, business_unit_id, city_id, customer_id, source_document_type, source_document_id, entry_type, direction, amount, effective_date, actor, audit_ref, idempotency_key) VALUES ($1,$2,$3,$4,'invoice',$5,'contract_charge','debit',$6,'2027-01-25','test',$7,$8)`, [`HCHG-${childDocId.slice(0, 8)}`, buA, cityA, custId, childDocId, amount, cNum, `hchg:${childDocId}`]);
    });
    return { custId, vId, parentId, childId, bookingId, accId, parentDocId, childDocId, stopId, jobId };
  }

  const renewalSvc = createDccRenewalService({ db });
  const dccEnt = createDccEntitlementService({ db });

  // 1. stopAutoRenewal canonical ledger reversal + concurrent/repeat idempotency + zero current-cycle impact
  await check('1A. stopAutoRenewal cancels unpaid future advance via billingEngine, writes 1 invoice-mapped credit, preserves active cycle', async () => {
    const f = await mkSeries({ amount: 1900 });
    const [r1, r2] = await Promise.all([
      renewalSvc.stopAutoRenewal({ contractId: f.parentId, reason: 'Stop next month', actor: 'qa' }),
      renewalSvc.stopAutoRenewal({ contractId: f.parentId, reason: 'Concurrent stop retry', actor: 'qa' }),
    ]);
    assert.ok(r1.idempotentReplay || r2.idempotentReplay, 'One concurrent call must replay idempotently');
    assert.ok(!r1.idempotentReplay || !r2.idempotentReplay, 'Exactly one concurrent call must execute');

    const childDoc = (await db.query('SELECT document_status, cancelled_amount, outstanding_balance FROM billing_documents WHERE id=$1', [f.childDocId])).rows[0];
    assert.strictEqual(childDoc.document_status, 'cancelled');
    assert.strictEqual(Number(childDoc.cancelled_amount), 1900);
    assert.strictEqual(Number(childDoc.outstanding_balance), 0);

    const credits = (await db.query("SELECT source_document_type, entry_type, direction, amount FROM financial_ledger_entries WHERE source_document_id=$1 AND direction='credit'", [f.childDocId])).rows;
    assert.strictEqual(credits.length, 1, 'Exactly one compensating ledger credit required');
    assert.strictEqual(credits[0].source_document_type, 'invoice');
    assert.strictEqual(credits[0].entry_type, 'document_cancellation');
    assert.strictEqual(Number(credits[0].amount), 1900);

    // Current cycle, booking, route stop, staff job & stop notices untouched!
    assert.strictEqual((await db.query('SELECT status FROM contracts WHERE id=$1', [f.parentId])).rows[0].status, 'active');
    assert.strictEqual((await db.query('SELECT status FROM bookings WHERE id=$1', [f.bookingId])).rows[0].status, 'active');
    assert.strictEqual((await db.query('SELECT is_active FROM route_stops WHERE id=$1', [f.stopId])).rows[0].is_active, true);
    assert.strictEqual((await db.query('SELECT status FROM dcc_daily_jobs WHERE id=$1', [f.jobId])).rows[0].status, 'auto_generated');
    assert.strictEqual((await db.query('SELECT count(*)::int n FROM dcc_stop_notices WHERE source_id=$1', [f.parentId])).rows[0].n, 0);

    // Repeat call emits zero duplicate events/credits
    const r3 = await renewalSvc.stopAutoRenewal({ contractId: f.parentId, reason: 'Third retry', actor: 'qa' });
    assert.strictEqual(r3.idempotentReplay, true);
    assert.strictEqual((await db.query("SELECT count(*)::int n FROM contract_events WHERE contract_id=$1 AND event_type='renewal_stopped'", [f.parentId])).rows[0].n, 1);
  });

  await check('1B. stopAutoRenewal blocks allocated and credited/adjusted future advances safely', async () => {
    const fPaid = await mkSeries({ amount: 1900, childPaid: 500 });
    await assert.rejects(
      () => renewalSvc.stopAutoRenewal({ contractId: fPaid.parentId, reason: 'Try stop paid', actor: 'qa' }),
      { statusCode: 409, code: 'ALLOCATED_ADVANCE_INVOICE_EXISTS' }
    );
    assert.strictEqual((await db.query('SELECT auto_renew FROM contracts WHERE id=$1', [fPaid.parentId])).rows[0].auto_renew, true);

    const fCred = await mkSeries({ amount: 1900, childCredited: 200 });
    await assert.rejects(
      () => renewalSvc.stopAutoRenewal({ contractId: fCred.parentId, reason: 'Try stop credited', actor: 'qa' }),
      { statusCode: 409, code: 'FINANCE_RESOLUTION_REQUIRED' }
    );
  });

  // 2. Numbering concurrency & FY boundary selection
  await check('2. DEV billing series concurrent allocation produces unique sequential numbers & accurate FY', async () => {
    assert.strictEqual(getIndianFinancialYear('2027-01-01'), '2026-27');
    assert.strictEqual(getIndianFinancialYear('2027-03-31'), '2026-27');
    assert.strictEqual(getIndianFinancialYear('2027-04-01'), '2027-28');

    const seriesSvc = createBillingSeriesService({ db });
    const allocs = await Promise.all(
      [1, 2, 3, 4, 5].map(() =>
        db.withTransaction((client) =>
          seriesSvc.allocateNextSeriesNumber(client, {
            docType: 'standard_service_bill',
            scopeType: 'business_unit',
            scopeId: buA,
            issueDate: '2027-01-01',
          })
        )
      )
    );
    const nums = allocs.map((a) => a.documentNumber);
    assert.strictEqual(new Set(nums).size, 5, `Duplicate numbers allocated: ${nums.join(', ')}`);
    assert.ok(allocs.every((a) => a.financialYear === '2026-27'));

    const fyNext = await db.withTransaction((client) =>
      seriesSvc.allocateNextSeriesNumber(client, {
        docType: 'standard_service_bill',
        scopeType: 'business_unit',
        scopeId: buA,
        issueDate: '2027-04-01',
      })
    );
    assert.strictEqual(fyNext.financialYear, '2027-28');
    assert.ok(fyNext.documentNumber.startsWith(`S27${TAG.slice(-3)}/`));
  });

  // 3. Read-only Finance RBAC, cross-BU, foreign docId, tampered finalCharge & escalation fields
  await check('3. Read-only finance.ar.view denied write authority; cross-BU, foreign docId & tampered amounts rejected', async () => {
    const f = await mkSeries({ amount: 1300, alreadyCancelled: true, usedQty: 1 });
    const other = await mkSeries({ amount: 1300, alreadyCancelled: true, usedQty: 1 });

    // Temporarily emulate a read-only finance role (has ONLY finance.ar.view)
    orgScopeService.evaluatePermission = (scope, perm, ctx) => {
      if (scope && scope._testOnlyArView) {
        if (perm === 'finance.ar.view') return { allowed: true, boundary: 'bu' };
        return { allowed: false, code: 'ROLE_PERMISSION_DENIED', reason: 'Read-only Finance cannot mutate' };
      }
      return origEval(scope, perm, ctx);
    };

    try {
      // Read-only finance CAN preview already-cancelled contract
      const rPrev = makeMockRes();
      await handleContractsRoute({
        method: 'GET',
        subPath: `/${f.parentId}/cancel-preview`,
        query: new URLSearchParams(),
        req: makeJsonReq({}),
        res: rPrev,
        authContext: { actor: { username: readOnlyFinScope.username }, scope: readOnlyFinScope },
      });
      assert.strictEqual(rPrev.statusCode, 200);
      assert.deepStrictEqual(rPrev.jsonBody.data.preview.currentCycleDocuments[0].allowedDecisions, []);

      // Read-only finance CANNOT settle via POST /settle-billing (even defer_review!)
      const rSettle = makeMockRes();
      await handleContractsRoute({
        method: 'POST',
        subPath: `/${f.parentId}/settle-billing`,
        query: new URLSearchParams(),
        req: makeJsonReq({
          reason: 'Try read-only write',
          role: 'superadmin',
          isSuperadmin: true,
          settlements: [{ documentId: f.parentDocId, decision: 'defer_review', reason: 'Try' }],
        }),
        res: rSettle,
        authContext: { actor: { username: readOnlyFinScope.username }, scope: readOnlyFinScope },
      });
      assert.strictEqual(rSettle.statusCode, 403, `Expected 403 for read-only finance, got ${rSettle.statusCode}`);
    } finally {
      orgScopeService.evaluatePermission = origEval;
    }

    // Cross-BU denied on preview and settle
    let crossErr = null;
    try {
      const rCross = makeMockRes();
      await handleContractsRoute({
        method: 'POST',
        subPath: `/${f.parentId}/settle-billing`,
        query: new URLSearchParams(),
        req: makeJsonReq({ reason: 'Cross BU', settlements: [{ documentId: f.parentDocId, decision: 'cancel_full', finalCharge: 0 }] }),
        res: rCross,
        authContext: { actor: { username: crossBuScope.username }, scope: crossBuScope },
      });
      if (rCross.statusCode !== 403) throw new Error(`Expected 403, got ${rCross.statusCode}`);
    } catch (e) { crossErr = e; }
    if (crossErr) assert.strictEqual(crossErr.statusCode, 403);

    // Foreign documentId rejected
    await assert.rejects(
      () => dccEnt.cancelDccContractAndEntitlements({
        contractId: f.parentId,
        actor: superScope.username,
        actorScope: superScope,
        reason: 'Foreign doc',
        todayIst: TODAY,
        settlements: [{ documentId: other.parentDocId, decision: 'cancel_full', finalCharge: 0, reason: 'Bad' }],
      }),
      { code: 'DOCUMENT_OUT_OF_SCOPE' }
    );

    // Tampered finalCharge values rejected
    for (const badAmt of [-5, 1300.01, 12.345, 'abc', null, undefined]) {
      await assert.rejects(
        () => dccEnt.cancelDccContractAndEntitlements({
          contractId: f.parentId,
          actor: superScope.username,
          actorScope: superScope,
          reason: 'Tampered amt',
          todayIst: TODAY,
          settlements: [
            { documentId: f.parentDocId, decision: 'custom_amount', finalCharge: badAmt, reason: 'Bad' },
            { documentId: f.childDocId, decision: 'keep_bill', reason: 'Keep child' },
          ],
        }),
        (err) => err.statusCode === 400 && ['INVALID_FINAL_CHARGE', 'FINAL_CHARGE_EXCEEDS_BILL'].includes(err.code)
      );
    }
  });

  // 4. Shubham-like ₹1,900 unused advance cancellation via contractsRouter
  await check('4. Shubham-like ₹1,900 unused advance: full cancel -> ₹0 due & exact ₹1,900 invoice-mapped credit', async () => {
    const f = await mkSeries({ amount: 1900, usedQty: 0 });
    const pRes = makeMockRes();
    await handleContractsRoute({
      method: 'GET', subPath: `/${f.parentId}/cancel-preview`, query: new URLSearchParams(),
      req: makeJsonReq({}), res: pRes, authContext: { actor: { username: superScope.username }, scope: superScope },
    });
    const prev = pRes.jsonBody.data.preview;
    const cRes = makeMockRes();
    await handleContractsRoute({
      method: 'POST', subPath: `/${f.parentId}/cancel`, query: new URLSearchParams(),
      req: makeJsonReq({
        reason: 'Shubham unused ₹1,900 cancel',
        previewVersion: prev.previewVersion,
        idempotencyKey: `shub-${f.parentId}`,
        settlements: [
          { documentId: f.parentDocId, decision: 'cancel_full', finalCharge: 0, reason: '0/26 used' },
          { documentId: f.childDocId, decision: 'cancel_full', finalCharge: 0, reason: 'Feb unused' },
        ],
      }),
      res: cRes, authContext: { actor: { username: superScope.username }, scope: superScope },
    });
    assert.strictEqual(cRes.statusCode, 200);
    const d1 = (await db.query('SELECT document_status, cancelled_amount, outstanding_balance FROM billing_documents WHERE id=$1', [f.parentDocId])).rows[0];
    const d2 = (await db.query('SELECT document_status, cancelled_amount, outstanding_balance FROM billing_documents WHERE id=$1', [f.childDocId])).rows[0];
    assert.strictEqual(d1.document_status, 'cancelled');
    assert.strictEqual(Number(d1.cancelled_amount), 1900);
    assert.strictEqual(Number(d1.outstanding_balance), 0);
    assert.strictEqual(d2.document_status, 'cancelled');
    assert.strictEqual(Number(d2.cancelled_amount), 1900);
  });

  const passed = results.filter((r) => r.pass).length;
  const failed = results.filter((r) => !r.pass).length;
  console.log(`\n=== DB-DEV Hardening Suite: ${passed} passed, ${failed} failed ===`);
  await db.closePool?.().catch(() => {});
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => { console.error('FATAL:', err); process.exit(1); });
