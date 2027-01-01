/**
 * Comprehensive Real DB-DEV End-to-End Test Suite:
 * DCC Cancellation & Billing Settlement UX + Backend Remediation
 *
 * Strictly verifies DB_DEV host (ep-weathered-frost-bi6gwflo) before running.
 * Uses only isolated synthetic test records in a synthetic Business Unit.
 * Leaves zero mutations to real customer records.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const assert = require('assert');

// Load .env and strictly assert DEV host before loading db/index.js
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
console.log('TEST TARGET DB HOST:', devHost);
if (!devHost.includes('ep-weathered-frost-bi6gwflo')) {
  throw new Error(`REFUSING TO RUN ON NON-DEV HOST: ${devHost}`);
}
process.env.DATABASE_URL = devUrl;
process.env.DB_PROVIDER = 'neon_postgresql';

const db = require('../db/index');
const orgScopeService = require('../services/orgScopeService');
const { createDccEntitlementService } = require('../services/dccEntitlementService');
const { loadCancellationImpact } = require('../services/dccCancellationImpactService');
const { enrichCancellationPreview } = require('../services/dccCancellationSettlementService');
const { handleContractsRoute } = require('../routes/v1/contractsRouter');
const bookingService = require('../services/bookingService');
const dccDailyJobsRepo = require('../db/repositories/dccDailyJobsRepo');
const stopNoticeService = require('../services/dccStopNoticeService');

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
  const raw = JSON.stringify(body || {});
  const { Readable } = require('stream');
  const req = Readable.from([Buffer.from(raw)]);
  req.headers = { 'content-type': 'application/json', ...headers };
  return req;
}

const TODAY = '2027-01-01';
const RUN_TAG = `DCCS_${Date.now().toString(36)}`;

async function main() {
  const results = [];
  async function runTest(name, fn) {
    try {
      await fn();
      results.push({ name, pass: true });
      console.log(`  PASS  ${name}`);
    } catch (err) {
      results.push({ name, pass: false, error: err.message });
      console.error(`  FAIL  ${name}\n        ${err.stack || err.message}`);
    }
  }

  // Create isolated synthetic BU, city, billing series, staff, route, services, packages
  const buId = crypto.randomUUID();
  const cityId = crypto.randomUUID();
  const staffId = crypto.randomUUID();
  const routeId = crypto.randomUUID();
  const dccSvcId = crypto.randomUUID();
  const washSvcId = crypto.randomUUID();
  const dccOnlyPkgId = crypto.randomUUID();
  const bundledPkgId = crypto.randomUUID();

  const superScope = orgScopeService.buildActorScope({
    username: `sa_${RUN_TAG}`,
    role: 'superadmin',
    businessUnitIds: [buId],
    cityIds: [cityId],
  });
  const cityMgrScope = orgScopeService.buildActorScope({
    username: `cm_${RUN_TAG}`,
    role: 'city_manager',
    businessUnitIds: [buId],
    cityIds: [cityId],
  });
  const financeScope = orgScopeService.buildActorScope({
    username: `fin_${RUN_TAG}`,
    role: 'finance_admin',
    businessUnitIds: [buId],
    cityIds: [cityId],
  });

  // Track created customer IDs so we can inspect/report cleanly
  const createdCustomers = [];

  await db.withTransaction(async (c) => {
    await c.query(
      `INSERT INTO public.business_units (id, code, name, city, state_name, state_code, legal_entity_name, is_active) VALUES ($1, $2, $3, 'Noida', 'Uttar Pradesh', '09', $3, TRUE)`,
      [buId, `BU_${RUN_TAG}`.slice(0, 20), `Synthetic DCC Test ${RUN_TAG}`]
    );
    await c.query(
      `INSERT INTO public.cities (id, business_unit_id, code, name, is_active) VALUES ($1, $2, $3, $4, TRUE)`,
      [cityId, buId, `CT_${RUN_TAG}`.slice(0, 20), `City_${RUN_TAG}`]
    );
    // Active BU-scoped billing series for FY 2026-27 (covers 2027-01-01)
    await c.query(
      `INSERT INTO public.billing_number_series (doc_type, scope_type, scope_id, financial_year, prefix, starting_serial, padding_width, status, activated_by, activated_at, created_by)
       VALUES
         ('standard_service_bill', 'business_unit', $1, '2026-27', $2, 1, 4, 'active', 'test', now(), 'test'),
         ('commercial_adjustment_note', 'business_unit', $1, '2026-27', $3, 1, 4, 'active', 'test', now(), 'test')`,
      [buId, `SB${RUN_TAG.slice(-4)}/`, `CN${RUN_TAG.slice(-4)}/`]
    );
    await c.query(
      `INSERT INTO public.staff (id, staff_code, name, phone, can_dcc, is_active, business_unit_id, city_id)
       VALUES ($1, $2, $3, $4, TRUE, TRUE, $5, $6)`,
      [staffId, `STF_${RUN_TAG}`.slice(0, 20), `Test Staff ${RUN_TAG}`, `99${String(Date.now()).slice(-8)}`, buId, cityId]
    );
    await c.query(
      `INSERT INTO public.routes (id, name, route_name, staff_id, assigned_staff_id, is_active, business_unit_id, city_id)
       VALUES ($1, $2, $2, $3, $3, TRUE, $4, $5)`,
      [routeId, `Route ${RUN_TAG}`, staffId, buId, cityId]
    );
    await c.query(
      `INSERT INTO public.services (id, service_code, name, category, is_active, price_5_seater, price_5_plus_seater)
       VALUES ($1, $2, 'DCC Test Service', 'dcc', TRUE, 1300, 1600),
              ($3, $4, 'Car Wash Test', 'car_wash', TRUE, 500, 700)`,
      [dccSvcId, `DCC_${RUN_TAG}`.slice(0, 30), washSvcId, `WASH_${RUN_TAG}`.slice(0, 30)]
    );
    await c.query(
      `INSERT INTO public.packages (id, name, validity_days, price_5_seater, price_5_plus_seater, is_active)
       VALUES ($1, $2, 31, 1300, 1600, TRUE),
              ($3, $4, 31, 1900, 2200, TRUE)`,
      [dccOnlyPkgId, `DCC Only ${RUN_TAG}`, bundledPkgId, `DCC Plus Wash ${RUN_TAG}`]
    );
    await c.query(
      `INSERT INTO public.package_items (id, package_id, service_id, quantity)
       VALUES (gen_random_uuid(), $1, $2, 26),
              (gen_random_uuid(), $3, $2, 26),
              (gen_random_uuid(), $3, $4, 2)`,
      [dccOnlyPkgId, dccSvcId, bundledPkgId, washSvcId]
    );
  });

  let nextSeq = 10;
  async function createSyntheticCase({
    label,
    regNo = `UP16T${String(Math.floor(1000 + Math.random() * 8999))}`,
    docType = 'advance_receipt',
    amount = 1300,
    usedQty = 0,
    paid = 0,
    bundled = false,
    washesUsed = 0,
    alreadyCancelled = false,
    withPriorMonth = false,
    withNextRenewal = false,
    withSecondVehicle = false,
    priorCredit = 0,
    seqOrder = null,
  }) {
    const resolvedSeq = seqOrder !== null && seqOrder !== undefined ? seqOrder : (nextSeq += 2);
    const custId = crypto.randomUUID();
    createdCustomers.push(custId);
    const locId = crypto.randomUUID();
    const v1 = crypto.randomUUID();
    const v2 = withSecondVehicle ? crypto.randomUUID() : null;
    const prevContractId = withPriorMonth ? crypto.randomUUID() : null;
    const contractId = crypto.randomUUID();
    const childContractId = withNextRenewal ? crypto.randomUUID() : null;
    const bookingId = crypto.randomUUID();
    const booking2Id = withSecondVehicle ? crypto.randomUUID() : null;
    const accId = crypto.randomUUID();
    const washAccId = bundled ? crypto.randomUUID() : null;
    const docId = crypto.randomUUID();
    const prevDocId = withPriorMonth ? crypto.randomUUID() : null;
    const childDocId = withNextRenewal ? crypto.randomUUID() : null;
    const stop1Id = crypto.randomUUID();
    const stop2Id = withSecondVehicle ? crypto.randomUUID() : null;
    const pastJobId = usedQty > 0 ? crypto.randomUUID() : null;
    const futJobId = crypto.randomUUID();
    const v2JobId = withSecondVehicle ? crypto.randomUUID() : null;
    const pkgId = bundled ? bundledPkgId : dccOnlyPkgId;
    const docNum = `ADV-${RUN_TAG.slice(-4)}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;

    await db.withTransaction(async (c) => {
      await c.query(
        `INSERT INTO public.customers (id, customer_code, name, phone, business_unit_id, city_id, is_active, is_lead)
         VALUES ($1, $2, $3, $4, $5, $6, TRUE, FALSE)`,
        [custId, `C_${crypto.randomUUID().slice(0, 6).toUpperCase()}`, label, `98${String(Math.floor(10000000 + Math.random() * 89999999))}`, buId, cityId]
      );
      await c.query(
        `INSERT INTO public.service_locations (id, customer_id, label, address_text, city_id, is_primary, is_active)
         VALUES ($1, $2, 'Home', 'Synthetic Test Address', $3, TRUE, TRUE)`,
        [locId, custId, cityId]
      );
      await c.query(
        `INSERT INTO public.vehicles (id, customer_id, location_id, registration_no, seater_type, is_active)
         VALUES ($1, $2, $3, $4, '5_seater', TRUE)`,
        [v1, custId, locId, regNo]
      );
      if (v2) {
        await c.query(
          `INSERT INTO public.vehicles (id, customer_id, location_id, registration_no, seater_type, is_active)
           VALUES ($1, $2, $3, $4, '5_seater', TRUE)`,
          [v2, custId, locId, `UP16V${String(Math.floor(1000 + Math.random() * 8999))}`]
        );
      }

      if (prevContractId) {
        await c.query(
          `INSERT INTO public.contracts (id, contract_number, contract_type, status, customer_id, asset_id, asset_type, business_unit_id, city_id, package_id, start_date, end_date, anniversary_day, cycle_number, auto_renew, commercial_snapshot)
           VALUES ($1, $2, 'dcc', 'renewed', $3, $4, 'vehicle', $5, $6, $7, '2026-12-01', '2026-12-31', 1, 1, TRUE, $8::jsonb)`,
          [prevContractId, `DEC-${crypto.randomUUID().slice(0, 6)}`, custId, v1, buId, cityId, pkgId, JSON.stringify({ totalAmount: amount })]
        );
      }

      await c.query(
        `INSERT INTO public.contracts (id, contract_number, contract_type, status, customer_id, asset_id, asset_type, business_unit_id, city_id, package_id, parent_contract_id, start_date, end_date, anniversary_day, cycle_number, auto_renew, commercial_snapshot)
         VALUES ($1, $2, 'dcc', $3, $4, $5, 'vehicle', $6, $7, $8, $9, '2027-01-01', '2027-01-31', 1, 2, $10, $11::jsonb)`,
        [contractId, `CNT-${crypto.randomUUID().slice(0, 6).toUpperCase()}`, alreadyCancelled ? 'cancelled' : 'active', custId, v1, buId, cityId, pkgId, prevContractId, !alreadyCancelled, JSON.stringify({ totalAmount: amount })]
      );

      if (childContractId) {
        await c.query(
          `INSERT INTO public.contracts (id, contract_number, contract_type, status, customer_id, asset_id, asset_type, business_unit_id, city_id, package_id, parent_contract_id, start_date, end_date, anniversary_day, cycle_number, auto_renew, commercial_snapshot)
           VALUES ($1, $2, 'dcc', 'renewal_pending', $3, $4, 'vehicle', $5, $6, $7, $8, '2027-02-01', '2027-02-28', 1, 3, TRUE, $9::jsonb)`,
          [childContractId, `FEB-${crypto.randomUUID().slice(0, 6)}`, custId, v1, buId, cityId, pkgId, contractId, JSON.stringify({ totalAmount: amount })]
        );
      }

      await c.query(
        `INSERT INTO public.bookings (id, customer_id, vehicle_id, location_id, package_id, contract_id, business_unit_id, asset_type, frequency, start_date, end_date, total_amount, paid_amount, due_amount, total_count, remaining_count, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'vehicle', 'daily', '2027-01-01', '2027-01-31', $8, $9, $10, 26, $11, $12)`,
        [bookingId, custId, v1, locId, pkgId, contractId, buId, amount, paid, Math.max(0, amount - paid), 26 - usedQty, alreadyCancelled ? 'cancelled' : 'active']
      );

      if (v2 && booking2Id) {
        await c.query(
          `INSERT INTO public.bookings (id, customer_id, vehicle_id, location_id, package_id, business_unit_id, asset_type, frequency, start_date, end_date, total_amount, paid_amount, due_amount, total_count, remaining_count, status)
           VALUES ($1, $2, $3, $4, $5, $6, 'vehicle', 'daily', '2027-01-01', '2027-01-31', $7, 0, $7, 26, 26, 'active')`,
          [booking2Id, custId, v2, locId, pkgId, buId, amount]
        );
      }

      const snapId = crypto.randomUUID();
      await c.query(
        `INSERT INTO public.purchase_snapshots (id, customer_id, business_unit_id, package_id, sale_reference, pricing_snapshot)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
        [snapId, custId, buId, pkgId, `BOOKING:${bookingId}`, JSON.stringify({ totalAmount: amount, bundled })]
      );

      await c.query(
        `INSERT INTO public.entitlement_accounts (id, purchase_snapshot_id, contract_id, customer_id, vehicle_id, asset_id, business_unit_id, city_id, service_id, entitlement_kind, valid_from, valid_to, status, purchased_qty, consumed_qty, adjusted_qty, remaining_qty)
         VALUES ($1, $2, $3, $4, $5, $5, $6, $7, $8, 'dcc_daily', '2027-01-01T00:00:00+05:30', '2027-01-31T23:59:59+05:30', $9, 26, $10, $11, $12)`,
        [accId, snapId, contractId, custId, v1, buId, cityId, dccSvcId, alreadyCancelled ? 'cancelled' : 'active', usedQty, alreadyCancelled ? -(26 - usedQty) : 0, alreadyCancelled ? 0 : 26 - usedQty]
      );
      if (washAccId) {
        await c.query(
          `INSERT INTO public.entitlement_accounts (id, purchase_snapshot_id, contract_id, customer_id, vehicle_id, asset_id, business_unit_id, city_id, service_id, entitlement_kind, valid_from, valid_to, status, purchased_qty, consumed_qty, remaining_qty)
           VALUES ($1, $2, $3, $4, $5, $5, $6, $7, $8, 'wash_credit', '2027-01-01T00:00:00+05:30', '2027-01-31T23:59:59+05:30', 'active', 2, $9, $10)`,
          [washAccId, snapId, contractId, custId, v1, buId, cityId, washSvcId, washesUsed, 2 - washesUsed]
        );
      }

      if (!alreadyCancelled) {
        await c.query(
          `INSERT INTO public.route_stops (id, route_id, vehicle_id, booking_id, sequence_order, is_active)
           VALUES ($1, $2, $3, $4, $5, TRUE)`,
          [stop1Id, routeId, v1, bookingId, resolvedSeq]
        );
        await c.query(
          `INSERT INTO public.dcc_daily_jobs (id, customer_id, vehicle_id, location_id, contract_id, entitlement_account_id, booking_id, assigned_staff_id, job_date, status)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, '2027-01-02', 'auto_generated')`,
          [futJobId, custId, v1, locId, contractId, accId, bookingId, staffId]
        );
      }
      if (pastJobId) {
        await c.query(
          `INSERT INTO public.dcc_daily_jobs (id, customer_id, vehicle_id, location_id, contract_id, entitlement_account_id, booking_id, assigned_staff_id, actual_staff_id, job_date, status, photo_url, completed_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8, '2027-01-01', 'completed', 'https://example.test/proof.jpg', '2027-01-01T03:00:00Z')`,
          [pastJobId, custId, v1, locId, contractId, accId, bookingId, staffId]
        );
      }
      if (v2 && stop2Id && v2JobId) {
        await c.query(
          `INSERT INTO public.route_stops (id, route_id, vehicle_id, booking_id, sequence_order, is_active)
           VALUES ($1, $2, $3, $4, $5, TRUE)`,
          [stop2Id, routeId, v2, booking2Id, resolvedSeq + 1]
        );
        await c.query(
          `INSERT INTO public.dcc_daily_jobs (id, customer_id, vehicle_id, location_id, booking_id, assigned_staff_id, job_date, status)
           VALUES ($1, $2, $3, $4, $5, $6, '2027-01-02', 'auto_generated')`,
          [v2JobId, custId, v2, locId, booking2Id, staffId]
        );
      }

      const outBal = Math.max(0, amount - paid - priorCredit);
      const settlementStatus = docType === 'advance_receipt'
        ? 'not_applicable'
        : (outBal === 0 ? 'paid' : (paid > 0 || priorCredit > 0 ? 'partially_paid' : 'unpaid'));

      await c.query(
        `INSERT INTO public.billing_documents (
           id, document_number, financial_year, doc_type, billing_trigger, document_status, settlement_status,
           numbering_scope_id, business_unit_id, city_id, customer_id, contract_id,
           subtotal, taxable_value, total_amount, allocated_amount,
           total_credited_issued, credit_applied_at_issuance, credited_amount,
           outstanding_balance, issue_date, due_date, cycle_number, billing_cycle_start, billing_cycle_end,
           template_key, created_by, issued_by, issued_at
         ) VALUES (
           $1, $2, '2026-27', $3, 'advance', 'issued', $4,
           $5, $5, $6, $7, $8,
           $9, $9, $9, $10,
           $11, $11, $11,
           $12, '2027-01-01', '2027-01-01', 2, '2027-01-01', '2027-01-31',
           $3, 'test', 'test', now()
         )`,
        [docId, docNum, docType, settlementStatus, buId, cityId, custId, contractId, amount, paid, priorCredit, outBal]
      );

      // Original debit ledger row (matches dccRenewalService)
      await c.query(
        `INSERT INTO public.financial_ledger_entries (
           transaction_ref, business_unit_id, city_id, customer_id,
           source_document_type, source_document_id, entry_type, direction,
           amount, effective_date, actor, audit_ref, idempotency_key
         ) VALUES ($1, $2, $3, $4, $5, $6, 'contract_charge', 'debit', $7, '2027-01-01', 'test', $8, $9)`,
        [`CHG-${docId.slice(0, 8)}`, buId, cityId, custId, docType === 'advance_receipt' ? 'invoice' : docType, docId, amount, docNum, `test-chg:${docId}`]
      );

      if (prevDocId && prevContractId) {
        await c.query(
          `INSERT INTO public.billing_documents (
             id, document_number, financial_year, doc_type, billing_trigger, document_status, settlement_status,
             numbering_scope_id, business_unit_id, city_id, customer_id, contract_id,
             subtotal, taxable_value, total_amount, outstanding_balance,
             issue_date, due_date, cycle_number, billing_cycle_start, billing_cycle_end,
             template_key, created_by, issued_by, issued_at
           ) VALUES (
             $1, $2, '2026-27', 'standard_service_bill', 'periodic_contract', 'issued', 'unpaid',
             $3, $3, $4, $5, $6,
             $7, $7, $7, $7,
             '2026-12-01', '2026-12-01', 1, '2026-12-01', '2026-12-31',
             'standard_service_bill', 'test', 'test', now()
           )`,
          [prevDocId, `DEC-${docId.slice(0, 6)}`, buId, cityId, custId, prevContractId, amount]
        );
      }

      if (childDocId && childContractId) {
        await c.query(
          `INSERT INTO public.billing_documents (
             id, document_number, financial_year, doc_type, billing_trigger, document_status, settlement_status,
             numbering_scope_id, business_unit_id, city_id, customer_id, contract_id,
             subtotal, taxable_value, total_amount, outstanding_balance,
             issue_date, due_date, cycle_number, billing_cycle_start, billing_cycle_end,
             template_key, created_by, issued_by, issued_at
           ) VALUES (
             $1, $2, '2026-27', 'advance_receipt', 'advance', 'issued', 'not_applicable',
             $3, $3, $4, $5, $6,
             $7, $7, $7, $7,
             '2027-01-25', '2027-01-31', 3, '2027-02-01', '2027-02-28',
             'advance_receipt', 'test', 'test', now()
           )`,
          [childDocId, `FEB-${docId.slice(0, 6)}`, buId, cityId, custId, childContractId, amount]
        );
      }
    });

    return { custId, locId, v1, v2, prevContractId, contractId, childContractId, bookingId, booking2Id, accId, washAccId, docId, docNum, prevDocId, childDocId, stop1Id, stop2Id, pastJobId, futJobId, v2JobId };
  }

  async function callContracts(method, subPath, body, scope = superScope, headers = {}) {
    const [pathOnly, qs = ''] = String(subPath).split('?');
    const res = makeMockRes();
    await handleContractsRoute({
      method,
      subPath: pathOnly,
      query: new URLSearchParams(qs),
      req: makeJsonReq(body, headers),
      res,
      authContext: { actor: { username: scope.username, role: scope.role }, scope },
    });
    return res;
  }

  const dccEnt = createDccEntitlementService({ db });

  // TEST 1: Shubham-style — 0/26 used, unpaid ₹1,300 advance, full cancel -> ₹0 due + stop notice
  await runTest('1. Shubham case: 0/26 used, unpaid ₹1,300 advance, cancel_full -> ₹0 due & 3-day stop notice', async () => {
    const f = await createSyntheticCase({ label: 'Synthetic Shubham Rai', usedQty: 0, amount: 1300, seqOrder: 2 });
    const prev = await callContracts('GET', `/${f.contractId}/cancel-preview?effectiveDate=${TODAY}`);
    const p = prev.jsonBody.data.preview;
    assert.strictEqual(p.currentCycleDocuments[0].suggestedCharge, 0);
    assert.ok(p.currentCycleDocuments[0].allowedDecisions.includes('cancel_full'));

    const res = await dccEnt.cancelDccContractAndEntitlements({
      contractId: f.contractId,
      actor: superScope.username,
      actorScope: superScope,
      reason: 'Customer discontinued before start',
      todayIst: TODAY,
      previewVersion: p.previewVersion,
      idempotencyKey: `idem-1-${f.contractId}`,
      settlements: [{ documentId: f.docId, decision: 'cancel_full', finalCharge: 0, reason: 'No cleaning delivered' }],
    });
    assert.strictEqual(res.contract.status, 'cancelled');
    assert.strictEqual(res.cancelledDocuments.length, 1);
    assert.strictEqual(res.removedRouteStops, 1);
    assert.strictEqual(res.cancelledDailyJobsCount, 1);

    const docAfter = (await db.query('SELECT document_status, cancelled_amount, outstanding_balance FROM billing_documents WHERE id=$1', [f.docId])).rows[0];
    assert.strictEqual(docAfter.document_status, 'cancelled');
    assert.strictEqual(Number(docAfter.cancelled_amount), 1300);
    assert.strictEqual(Number(docAfter.outstanding_balance), 0);

    const ledgerRev = (await db.query("SELECT source_document_type, entry_type, direction, amount FROM financial_ledger_entries WHERE source_document_id=$1 AND entry_type='document_cancellation'", [f.docId])).rows;
    assert.strictEqual(ledgerRev.length, 1);
    assert.strictEqual(ledgerRev[0].source_document_type, 'invoice');
    assert.strictEqual(Number(ledgerRev[0].amount), 1300);

    const notices = await stopNoticeService.listStaffStopNotices(db, staffId, TODAY);
    const mine = notices.find((n) => n.vehicleId === f.v1);
    assert.ok(mine, 'Expected 3-working-day stop notice for cancelled vehicle');
    assert.strictEqual(mine.sequenceOrder, 2);
  });

  // TEST 2: Bharti-style full waiver — 1/26 used, unpaid ₹1,300, explicit cancel_full -> ₹0 due, history saved
  await runTest('2. Bharti case (full waiver): 1/26 used, unpaid ₹1,300, cancel_full -> ₹0 due & history preserved', async () => {
    const f = await createSyntheticCase({ label: 'Synthetic Bharti Waiver', usedQty: 1, amount: 1300 });
    const prev = await callContracts('GET', `/${f.contractId}/cancel-preview`);
    const p = prev.jsonBody.data.preview;
    assert.strictEqual(p.usage.dccConsumedQty, 1);
    assert.strictEqual(p.currentCycleDocuments[0].suggestedCharge, 50);

    const res = await dccEnt.cancelDccContractAndEntitlements({
      contractId: f.contractId,
      actor: superScope.username,
      actorScope: superScope,
      reason: 'Owner approved goodwill waiver',
      todayIst: TODAY,
      previewVersion: p.previewVersion,
      idempotencyKey: `idem-2-${f.contractId}`,
      settlements: [{ documentId: f.docId, decision: 'cancel_full', finalCharge: 0, reason: 'Goodwill waiver' }],
    });
    assert.strictEqual(res.cancelledDocuments.length, 1);
    const docAfter = (await db.query('SELECT document_status, outstanding_balance FROM billing_documents WHERE id=$1', [f.docId])).rows[0];
    assert.strictEqual(docAfter.document_status, 'cancelled');
    assert.strictEqual(Number(docAfter.outstanding_balance), 0);
    const pastJob = (await db.query('SELECT status, photo_url FROM dcc_daily_jobs WHERE id=$1', [f.pastJobId])).rows[0];
    assert.strictEqual(pastJob.status, 'completed');
    assert.strictEqual(pastJob.photo_url, 'https://example.test/proof.jpg');
    const acc = (await db.query('SELECT consumed_qty, remaining_qty, refunded_qty FROM entitlement_accounts WHERE id=$1', [f.accId])).rows[0];
    assert.strictEqual(Number(acc.consumed_qty), 1);
    assert.strictEqual(Number(acc.remaining_qty), 0);
    assert.strictEqual(Number(acc.refunded_qty), 0);
  });

  // TEST 3: Bharti-style charge ₹50 — cancel advance + replace standard_service_bill ₹50
  await runTest('3. Bharti case (charge ₹50): cancel ₹1,300 advance + issue ₹50 replacement bill', async () => {
    const f = await createSyntheticCase({ label: 'Synthetic Bharti 50', usedQty: 1, amount: 1300 });
    const prev = await callContracts('GET', `/${f.contractId}/cancel-preview`);
    const p = prev.jsonBody.data.preview;
    assert.strictEqual(p.currentCycleDocuments[0].suggestedCharge, 50);
    assert.strictEqual(p.currentCycleDocuments[0].unitRate, 50);

    const res = await dccEnt.cancelDccContractAndEntitlements({
      contractId: f.contractId,
      actor: superScope.username,
      actorScope: superScope,
      reason: 'Charge only 1 completed cleaning',
      todayIst: TODAY,
      previewVersion: p.previewVersion,
      idempotencyKey: `idem-3-${f.contractId}`,
      settlements: [{ documentId: f.docId, decision: 'charge_used', finalCharge: 50, reason: '1 of 26 cleanings done' }],
    });
    assert.strictEqual(res.cancelledDocuments.length, 1);
    assert.strictEqual(res.replacementDocuments.length, 1);
    assert.strictEqual(res.replacementDocuments[0].amount, 50);

    const rep = (await db.query('SELECT doc_type, document_status, total_amount, outstanding_balance, parent_document_id, billing_trigger FROM billing_documents WHERE id=$1', [res.replacementDocuments[0].documentId])).rows[0];
    assert.strictEqual(rep.doc_type, 'standard_service_bill');
    assert.strictEqual(rep.document_status, 'issued');
    assert.strictEqual(Number(rep.total_amount), 50);
    assert.strictEqual(Number(rep.outstanding_balance), 50);
    assert.strictEqual(rep.parent_document_id, f.docId);
    assert.strictEqual(rep.billing_trigger, 'cancellation_charge');

    // Net ledger balance for customer: +1300 (debit) -1300 (credit) +50 (debit) = ₹50.00!
    const net = (await db.query(`SELECT COALESCE(SUM(CASE WHEN direction='debit' THEN amount ELSE -amount END),0)::numeric net FROM financial_ledger_entries WHERE customer_id=$1`, [f.custId])).rows[0].net;
    assert.strictEqual(Number(net), 50);
  });

  // TEST 4: Custom ₹200, keep_bill, and defer_review
  await runTest('4. Custom ₹200, keep_bill, and explicit defer_review work cleanly', async () => {
    const fCustom = await createSyntheticCase({ label: 'Synthetic Custom 200', usedQty: 1, amount: 1300 });
    const rCustom = await dccEnt.cancelDccContractAndEntitlements({
      contractId: fCustom.contractId,
      actor: superScope.username,
      actorScope: superScope,
      reason: 'Agreed flat settlement',
      todayIst: TODAY,
      idempotencyKey: `idem-4a-${fCustom.contractId}`,
      settlements: [{ documentId: fCustom.docId, decision: 'custom_amount', finalCharge: 200, reason: 'Agreed ₹200' }],
    });
    assert.strictEqual(rCustom.replacementDocuments[0].amount, 200);

    const fKeep = await createSyntheticCase({ label: 'Synthetic Keep Bill', usedQty: 1, amount: 1300 });
    const rKeep = await dccEnt.cancelDccContractAndEntitlements({
      contractId: fKeep.contractId,
      actor: superScope.username,
      actorScope: superScope,
      reason: 'Customer owes full cycle',
      todayIst: TODAY,
      idempotencyKey: `idem-4b-${fKeep.contractId}`,
      settlements: [{ documentId: fKeep.docId, decision: 'keep_bill', reason: 'Full charge retained' }],
    });
    assert.strictEqual(rKeep.cancelledDocuments.length, 0);
    assert.strictEqual((await db.query('SELECT document_status FROM billing_documents WHERE id=$1', [fKeep.docId])).rows[0].document_status, 'issued');

    const fDef = await createSyntheticCase({ label: 'Synthetic Defer', usedQty: 1, amount: 1300 });
    const rDef = await dccEnt.cancelDccContractAndEntitlements({
      contractId: fDef.contractId,
      actor: superScope.username,
      actorScope: superScope,
      reason: 'Owner will review amount',
      todayIst: TODAY,
      idempotencyKey: `idem-4c-${fDef.contractId}`,
      settlements: [{ documentId: fDef.docId, decision: 'defer_review', reason: 'Pending review' }],
    });
    assert.strictEqual(rDef.financeReview.length, 1);
    assert.strictEqual(rDef.contract.status, 'cancelled');
  });

  // TEST 5: Paid standard_service_bill -> excess ₹1,250 credit pool; paid advance_receipt -> blocked cleanly
  await runTest('5. Paid bill creates ₹1,250 excess credit pool (no auto-refund); paid advance blocks auto-void', async () => {
    const fPaidStd = await createSyntheticCase({ label: 'Synthetic Paid Std', docType: 'standard_service_bill', amount: 1300, paid: 1300, usedQty: 1 });
    const rStd = await dccEnt.cancelDccContractAndEntitlements({
      contractId: fPaidStd.contractId,
      actor: superScope.username,
      actorScope: superScope,
      reason: 'Charge ₹50 on paid bill',
      todayIst: TODAY,
      idempotencyKey: `idem-5a-${fPaidStd.contractId}`,
      settlements: [{ documentId: fPaidStd.docId, decision: 'charge_used', finalCharge: 50, reason: '1/26 used' }],
    });
    assert.strictEqual(rStd.adjustedDocuments.length, 1);
    assert.strictEqual(rStd.adjustedDocuments[0].excessCreditGenerated, 1250);
    const pool = (await db.query('SELECT remaining_unapplied_credit FROM customer_credit_balances WHERE id=$1', [rStd.adjustedDocuments[0].creditPoolId])).rows[0];
    assert.strictEqual(Number(pool.remaining_unapplied_credit), 1250);
    // Original paid bill allocation untouched!
    const paidAfter = (await db.query('SELECT allocated_amount, document_status FROM billing_documents WHERE id=$1', [fPaidStd.docId])).rows[0];
    assert.strictEqual(Number(paidAfter.allocated_amount), 1300);
    assert.strictEqual(paidAfter.document_status, 'issued');

    const fPaidAdv = await createSyntheticCase({ label: 'Synthetic Paid Adv', docType: 'advance_receipt', amount: 1300, paid: 1300, usedQty: 1 });
    const prevAdv = (await callContracts('GET', `/${fPaidAdv.contractId}/cancel-preview`)).jsonBody.data.preview;
    assert.ok(!prevAdv.currentCycleDocuments[0].allowedDecisions.includes('cancel_full'));
    assert.ok(prevAdv.currentCycleDocuments[0].allowedDecisions.includes('defer_review'));
    await assert.rejects(
      () => dccEnt.cancelDccContractAndEntitlements({
        contractId: fPaidAdv.contractId,
        actor: superScope.username,
        actorScope: superScope,
        reason: 'Try invalid auto-void',
        todayIst: TODAY,
        settlements: [{ documentId: fPaidAdv.docId, decision: 'cancel_full', finalCharge: 0, reason: 'Invalid' }],
      }),
      { code: 'ALLOCATION_RESOLUTION_REQUIRED' }
    );
  });

  // TEST 6: Prior credit note/adjustment respected (no double-adjustment)
  await runTest('6. Prior credit adjustment respected; netBillable accurate; no double-adjustment', async () => {
    const f = await createSyntheticCase({ label: 'Synthetic Prior Credit', docType: 'standard_service_bill', amount: 1300, priorCredit: 300, usedQty: 1 });
    const p = (await callContracts('GET', `/${f.contractId}/cancel-preview`)).jsonBody.data.preview;
    assert.strictEqual(p.currentCycleDocuments[0].netBillable, 1000);
    assert.strictEqual(p.currentCycleDocuments[0].alreadyCredited, 300);
    assert.strictEqual(p.currentCycleDocuments[0].suggestedCharge, null);

    // Setting finalCharge = 1000 (equal to netBillable) creates ZERO new adjustment docs
    const r = await dccEnt.cancelDccContractAndEntitlements({
      contractId: f.contractId,
      actor: superScope.username,
      actorScope: superScope,
      reason: 'Already adjusted down to ₹1,000',
      todayIst: TODAY,
      previewVersion: p.previewVersion,
      idempotencyKey: `idem-6-${f.contractId}`,
      settlements: [{ documentId: f.docId, decision: 'custom_amount', finalCharge: 1000, reason: 'Keep net ₹1,000' }],
    });
    assert.strictEqual(r.adjustedDocuments.length, 0);
  });

  // TEST 7: Already-cancelled Bharti contract repaired by finance_admin via settle-billing (zero duplicate events/notices)
  await runTest('7. Already-cancelled repair: finance_admin settles via /settle-billing with zero duplicate notices', async () => {
    const f = await createSyntheticCase({ label: 'Synthetic Bharti Repair', usedQty: 1, amount: 1300, alreadyCancelled: true });
    const beforeEvents = (await db.query("SELECT count(*)::int n FROM contract_events WHERE contract_id=$1 AND event_type='cancelled'", [f.contractId])).rows[0].n;
    const prevRes = await callContracts('GET', `/${f.contractId}/cancel-preview`, null, financeScope);
    assert.strictEqual(prevRes.statusCode, 200);
    assert.strictEqual(prevRes.jsonBody.data.preview.mode, 'settle_remaining_bill');

    const settleRes = await callContracts('POST', `/${f.contractId}/settle-billing`, {
      reason: 'Finance settled remaining ₹1,300 to ₹50',
      previewVersion: prevRes.jsonBody.data.preview.previewVersion,
      idempotencyKey: `idem-7-${f.contractId}`,
      settlements: [{ documentId: f.docId, decision: 'charge_used', finalCharge: 50, reason: '1 cleaning done' }],
    }, financeScope);
    assert.strictEqual(settleRes.statusCode, 200);
    assert.strictEqual(settleRes.jsonBody.data.billingOnly, true);
    assert.strictEqual(settleRes.jsonBody.data.replacementDocuments[0].amount, 50);

    const afterEvents = (await db.query("SELECT count(*)::int n FROM contract_events WHERE contract_id=$1 AND event_type='cancelled'", [f.contractId])).rows[0].n;
    assert.strictEqual(afterEvents, beforeEvents, 'Must not emit duplicate cancelled event');
    const noticeCount = (await db.query("SELECT count(*)::int n FROM dcc_stop_notices WHERE source_id=$1", [f.contractId])).rows[0].n;
    assert.strictEqual(noticeCount, 0, 'Must not emit duplicate stop notices during billing repair');
  });

  // TEST 8: Pending next-cycle advance handled separately; prior month untouched
  await runTest('8. Upcoming renewal advance handled separately; prior month stays untouched', async () => {
    const f = await createSyntheticCase({ label: 'Synthetic Cycles', usedQty: 1, amount: 1300, withPriorMonth: true, withNextRenewal: true });
    const p = (await callContracts('GET', `/${f.contractId}/cancel-preview`)).jsonBody.data.preview;
    assert.strictEqual(p.currentCycleDocuments.length, 1);
    assert.strictEqual(p.upcomingRenewalDocuments.length, 1);
    assert.strictEqual(p.upcomingRenewalDocuments[0].id, f.childDocId);

    const r = await dccEnt.cancelDccContractAndEntitlements({
      contractId: f.contractId,
      actor: superScope.username,
      actorScope: superScope,
      reason: 'Stop Jan & Feb renewal',
      todayIst: TODAY,
      previewVersion: p.previewVersion,
      idempotencyKey: `idem-8-${f.contractId}`,
      settlements: [
        { documentId: f.docId, decision: 'charge_used', finalCharge: 50, reason: 'Jan 1/26' },
        { documentId: f.childDocId, decision: 'cancel_full', finalCharge: 0, reason: 'Feb unused' },
      ],
    });
    assert.strictEqual((await db.query('SELECT document_status FROM billing_documents WHERE id=$1', [f.prevDocId])).rows[0].document_status, 'issued');
    assert.strictEqual((await db.query('SELECT document_status FROM billing_documents WHERE id=$1', [f.childDocId])).rows[0].document_status, 'cancelled');
    assert.strictEqual((await db.query('SELECT status FROM contracts WHERE id=$1', [f.childContractId])).rows[0].status, 'cancelled');
    assert.strictEqual(r.replacementDocuments[0].amount, 50);
  });

  // TEST 9: Bundled DCC + wash disables automatic proration
  await runTest('9. Bundled DCC + wash sets suggestedCharge=null and includes wash usage', async () => {
    const f = await createSyntheticCase({ label: 'Synthetic Bundled', bundled: true, usedQty: 1, washesUsed: 1, amount: 1900 });
    const p = (await callContracts('GET', `/${f.contractId}/cancel-preview`)).jsonBody.data.preview;
    assert.strictEqual(p.usage.isBundled, true);
    assert.strictEqual(p.currentCycleDocuments[0].suggestedCharge, null);
    assert.ok(!p.currentCycleDocuments[0].allowedDecisions.includes('charge_used'));
    const washComp = p.usage.includedComponents.find((c) => c.kind === 'wash_credit');
    assert.ok(washComp && washComp.consumedQty === 1 && washComp.purchasedQty === 2);
  });

  // TEST 10: Two vehicles of same customer — only selected vehicle changes
  await runTest('10. Two vehicles of same customer: only selected vehicle/cycle changes', async () => {
    const f = await createSyntheticCase({ label: 'Synthetic 2 Cars', withSecondVehicle: true, usedQty: 0, amount: 1300 });
    await dccEnt.cancelDccContractAndEntitlements({
      contractId: f.contractId,
      actor: superScope.username,
      actorScope: superScope,
      reason: 'Sold first car only',
      todayIst: TODAY,
      idempotencyKey: `idem-10-${f.contractId}`,
      settlements: [{ documentId: f.docId, decision: 'cancel_full', finalCharge: 0, reason: 'Car 1 sold' }],
    });
    assert.strictEqual((await db.query('SELECT is_active FROM route_stops WHERE id=$1', [f.stop1Id])).rows[0].is_active, false);
    assert.strictEqual((await db.query('SELECT is_active FROM route_stops WHERE id=$1', [f.stop2Id])).rows[0].is_active, true);
    assert.strictEqual((await db.query('SELECT status FROM bookings WHERE id=$1', [f.booking2Id])).rows[0].status, 'active');
    assert.strictEqual((await db.query('SELECT status FROM dcc_daily_jobs WHERE id=$1', [f.v2JobId])).rows[0].status, 'auto_generated');
  });

  // TEST 11: Stale preview conflict, idempotent replay, invalid amounts
  await runTest('11. Stale preview conflict (409), idempotency replay, and invalid amount guards', async () => {
    const f = await createSyntheticCase({ label: 'Synthetic Concurrency', usedQty: 0, amount: 1300 });
    const p = (await callContracts('GET', `/${f.contractId}/cancel-preview`)).jsonBody.data.preview;
    // Simulate concurrent completion after preview was opened
    await db.query('UPDATE entitlement_accounts SET consumed_qty=1, remaining_qty=25 WHERE id=$1', [f.accId]);

    let staleErr = null;
    try {
      await dccEnt.cancelDccContractAndEntitlements({
        contractId: f.contractId,
        actor: superScope.username,
        actorScope: superScope,
        reason: 'Stale attempt',
        todayIst: TODAY,
        previewVersion: p.previewVersion,
        idempotencyKey: `idem-11-stale-${f.contractId}`,
        settlements: [{ documentId: f.docId, decision: 'cancel_full', finalCharge: 0, reason: 'Stale' }],
      });
    } catch (e) { staleErr = e; }
    assert.ok(staleErr && staleErr.code === 'CANCELLATION_PREVIEW_STALE' && staleErr.details?.preview);
    assert.strictEqual((await db.query('SELECT status FROM contracts WHERE id=$1', [f.contractId])).rows[0].status, 'active');

    // Invalid amounts rejected
    await assert.rejects(
      () => dccEnt.cancelDccContractAndEntitlements({
        contractId: f.contractId,
        actor: superScope.username,
        actorScope: superScope,
        reason: 'Negative test',
        todayIst: TODAY,
        settlements: [{ documentId: f.docId, decision: 'custom_amount', finalCharge: -10, reason: 'Bad' }],
      }),
      { code: 'INVALID_FINAL_CHARGE' }
    );
    await assert.rejects(
      () => dccEnt.cancelDccContractAndEntitlements({
        contractId: f.contractId,
        actor: superScope.username,
        actorScope: superScope,
        reason: 'Excessive test',
        todayIst: TODAY,
        settlements: [{ documentId: f.docId, decision: 'custom_amount', finalCharge: 2000, reason: 'Bad' }],
      }),
      { code: 'FINAL_CHARGE_EXCEEDS_BILL' }
    );

    // Valid call + idempotent replay
    const freshVer = staleErr.details.preview.previewVersion;
    const idemKey = `idem-11-ok-${f.contractId}`;
    const first = await dccEnt.cancelDccContractAndEntitlements({
      contractId: f.contractId,
      actor: superScope.username,
      actorScope: superScope,
      reason: 'Fresh confirm',
      todayIst: TODAY,
      previewVersion: freshVer,
      idempotencyKey: idemKey,
      settlements: [{ documentId: f.docId, decision: 'charge_used', finalCharge: 50, reason: '1/26 used' }],
    });
    assert.strictEqual(first.idempotentReplay, false);
    const replay = await dccEnt.cancelDccContractAndEntitlements({
      contractId: f.contractId,
      actor: superScope.username,
      actorScope: superScope,
      reason: 'Double click retry',
      todayIst: TODAY,
      previewVersion: freshVer,
      idempotencyKey: idemKey,
      settlements: [{ documentId: f.docId, decision: 'charge_used', finalCharge: 50, reason: '1/26 used' }],
    });
    assert.strictEqual(replay.idempotentReplay, true);
    const repCount = (await db.query("SELECT count(*)::int n FROM billing_documents WHERE parent_document_id=$1 AND billing_trigger='cancellation_charge'", [f.docId])).rows[0].n;
    assert.strictEqual(repCount, 1);
  });

  // TEST 12: city_manager without Finance authority blocked from waiving/adjusting; defer works
  await runTest('12. Non-Finance role blocked from waive/adjust (403); explicit defer_review works', async () => {
    const f = await createSyntheticCase({ label: 'Synthetic RBAC', usedQty: 1, amount: 1300 });
    const prevRes = await callContracts('GET', `/${f.contractId}/cancel-preview`, null, cityMgrScope);
    const docPrev = prevRes.jsonBody.data.preview.currentCycleDocuments[0];
    assert.ok(!docPrev.allowedDecisions.includes('cancel_full'));
    assert.ok(!docPrev.allowedDecisions.includes('custom_amount'));
    assert.ok(docPrev.allowedDecisions.includes('defer_review'));

    await assert.rejects(
      () => dccEnt.cancelDccContractAndEntitlements({
        contractId: f.contractId,
        actor: cityMgrScope.username,
        actorScope: cityMgrScope,
        reason: 'Unauthorized waiver attempt',
        todayIst: TODAY,
        previewVersion: prevRes.jsonBody.data.preview.previewVersion,
        settlements: [{ documentId: f.docId, decision: 'cancel_full', finalCharge: 0, reason: 'No perm' }],
      }),
      { statusCode: 403, code: 'FINANCE_PERMISSION_DENIED' }
    );

    const defRes = await dccEnt.cancelDccContractAndEntitlements({
      contractId: f.contractId,
      actor: cityMgrScope.username,
      actorScope: cityMgrScope,
      reason: 'Stop service; Finance to decide',
      todayIst: TODAY,
      previewVersion: prevRes.jsonBody.data.preview.previewVersion,
      idempotencyKey: `idem-12-def-${f.contractId}`,
      settlements: [{ documentId: f.docId, decision: 'defer_review', reason: 'Awaiting Finance' }],
    });
    assert.strictEqual(defRes.contract.status, 'cancelled');
    assert.strictEqual(defRes.financeReview.length, 1);
  });

  // TEST 13: Staff roster excludes cancelled future jobs; stop notice acknowledgement works
  await runTest('13. Staff roster excludes cancelled future jobs & stop notice ack records cleanly', async () => {
    const f = await createSyntheticCase({ label: 'Synthetic Staff Notice', usedQty: 1, amount: 1300, seqOrder: 4 });
    await dccEnt.cancelDccContractAndEntitlements({
      contractId: f.contractId,
      actor: superScope.username,
      actorScope: superScope,
      reason: 'Check staff notice ack',
      todayIst: TODAY,
      idempotencyKey: `idem-13-${f.contractId}`,
      settlements: [{ documentId: f.docId, decision: 'cancel_full', finalCharge: 0, reason: 'Cancelled' }],
    });
    const roster = await dccDailyJobsRepo.findByStaffAndDate(staffId, '2027-01-02');
    assert.ok(!roster.some((j) => j.id === f.futJobId), 'Future cancelled job must not appear in staff roster');
    const notices = await stopNoticeService.listStaffStopNotices(db, staffId, TODAY);
    const mine = notices.find((n) => n.vehicleId === f.v1);
    assert.ok(mine && mine.dayNumber === 1 && mine.sequenceOrder === 4);
    const acked = await stopNoticeService.acknowledgeStopNotice(db, { staffId, noticeId: mine.id, expectedDate: TODAY, today: TODAY });
    assert.strictEqual(acked.acknowledged, true);
  });

  // TEST 14: Standalone legacy DCC booking uses unified settlement preview & guards
  await runTest('14. Standalone legacy DCC booking preview & cancel-and-settle enforce unified rules', async () => {
    const custId = crypto.randomUUID();
    const locId = crypto.randomUUID();
    const vId = crypto.randomUUID();
    const bId = crypto.randomUUID();
    await db.withTransaction(async (c) => {
      await c.query(`INSERT INTO public.customers (id, customer_code, name, phone, business_unit_id, city_id, is_active, is_lead) VALUES ($1,$2,'Legacy DCC Customer',$3,$4,$5,TRUE,FALSE)`, [custId, `L_${crypto.randomUUID().slice(0, 6)}`, `97${String(Math.floor(10000000 + Math.random() * 89999999))}`, buId, cityId]);
      await c.query(`INSERT INTO public.service_locations (id, customer_id, label, address_text, city_id, is_primary, is_active) VALUES ($1,$2,'Home','Legacy Addr',$3,TRUE,TRUE)`, [locId, custId, cityId]);
      await c.query(`INSERT INTO public.vehicles (id, customer_id, location_id, registration_no, seater_type, is_active) VALUES ($1,$2,$3,'UP16LG1234','5_seater',TRUE)`, [vId, custId, locId]);
      await c.query(`INSERT INTO public.bookings (id, customer_id, vehicle_id, location_id, package_id, business_unit_id, asset_type, frequency, start_date, end_date, total_amount, paid_amount, due_amount, total_count, remaining_count, status) VALUES ($1,$2,$3,$4,$5,$6,'vehicle','daily','2027-01-01','2027-01-31',1300,0,1300,26,25,'active')`, [bId, custId, vId, locId, dccOnlyPkgId, buId]);
      await c.query(`INSERT INTO public.dcc_daily_jobs (id, customer_id, vehicle_id, location_id, booking_id, assigned_staff_id, actual_staff_id, job_date, status, photo_url, completed_at) VALUES (gen_random_uuid(),$1,$2,$3,$4,$5,$5,'2027-01-01','completed','https://example.test/leg.jpg','2027-01-01T03:00:00Z')`, [custId, vId, locId, bId, staffId]);
    });

    const p = await bookingService.getBookingCancellationPreview({ bookingId: bId, actorScope: superScope });
    assert.strictEqual(p.isDcc, true);
    assert.strictEqual(p.currentCycleDocuments[0].suggestedCharge, 50);

    // Non-finance role blocked from waiving legacy DCC booking
    await assert.rejects(
      () => bookingService.cancelAndSettleCentralBooking({
        bookingId: bId,
        reason: 'No perm waive',
        decision: 'cancel_full',
        finalCharge: 0,
        previewVersion: p.previewVersion,
        actorScope: cityMgrScope,
      }, cityMgrScope.username),
      { statusCode: 403, code: 'FINANCE_PERMISSION_DENIED' }
    );

    const settled = await bookingService.cancelAndSettleCentralBooking({
      bookingId: bId,
      reason: 'Charge 1/26 cleaning',
      decision: 'charge_used',
      finalCharge: 50,
      previewVersion: p.previewVersion,
      actorScope: superScope,
    }, superScope.username);
    assert.strictEqual(settled.booking.status, 'cancelled');
    assert.strictEqual(Number(settled.booking.total_amount), 50);
    assert.strictEqual(Number(settled.booking.due_amount), 50);
  });

  const passed = results.filter((r) => r.pass).length;
  const failed = results.filter((r) => !r.pass).length;
  console.log(`\n=== DB-DEV DCC Cancellation & Billing Settlement Summary: ${passed} passed, ${failed} failed ===`);
  if (failed > 0) process.exitCode = 1;
  await db.closePool?.().catch(() => {});
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error('FATAL:', err);
  process.exit(1);
});
