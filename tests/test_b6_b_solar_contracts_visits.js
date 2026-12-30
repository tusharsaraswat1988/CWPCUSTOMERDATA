'use strict';

/**
 * B6-B Solar Contracts & Visit Lifecycle Mandatory Test Suite (Scenarios 11..23 + Staff IDOR)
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
const orgScopeService = require('../services/orgScopeService');
const { createSolarContractLifecycleService } = require('../services/solarContractLifecycleService');
const { handleWorkforceRoute } = require('../routes/v1/workforceRouter');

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
  console.log('\n=== B6-B Solar Contracts & Visit Lifecycle Test Suite ===');
  const verified = resolveVerifiedTestDatabaseUrl();
  console.log(`  [DB-DEV Verified]: ${verified.host}`);

  const svc = createSolarContractLifecycleService({ db });

  // Load 1 customer & 2 active staff members from the SAME Business Unit in DB-DEV (respecting D-17 cross-BU strictness)
  const cust = (await db.query(
    `SELECT c.id, c.business_unit_id, c.city_id, c.zone_id
     FROM public.customers c
     WHERE c.deleted_at IS NULL
       AND c.business_unit_id IS NOT NULL
       AND (
         SELECT count(*) FROM public.staff s
         WHERE s.is_active = TRUE
           AND s.deleted_at IS NULL
           AND s.business_unit_id = c.business_unit_id
           AND (c.city_id IS NULL OR s.city_id IS NULL OR s.city_id = c.city_id)
       ) >= 2
     LIMIT 1`
  )).rows[0];
  assert(cust, 'Expected customer in DB-DEV with at least 2 same-BU active staff');
  const staffRows = (await db.query(
    `SELECT id, name, business_unit_id FROM public.staff
     WHERE is_active = TRUE
       AND deleted_at IS NULL
       AND business_unit_id = $1
       AND ($2::uuid IS NULL OR city_id IS NULL OR city_id = $2::uuid)
     LIMIT 2`,
    [cust.business_unit_id, cust.city_id]
  )).rows;
  assert(staffRows.length >= 2, 'Expected at least 2 active same-BU staff in DB-DEV');
  const staffA = staffRows[0];
  const staffB = staffRows[1];
  const crossBuStaff = (await db.query(
    `SELECT id, name, business_unit_id FROM public.staff
     WHERE is_active = TRUE
       AND deleted_at IS NULL
       AND business_unit_id IS NOT NULL
       AND business_unit_id <> $1
     LIMIT 1`,
    [cust.business_unit_id]
  )).rows[0] || null;

  // Create 2 temporary service_locations + 2 solar_installations for multi-site testing
  const loc1 = (await db.query(`INSERT INTO public.service_locations (customer_id, label, address_text, is_primary) VALUES ($1, 'Site A', 'Roof A', FALSE) RETURNING id`, [cust.id])).rows[0];
  const loc2 = (await db.query(`INSERT INTO public.service_locations (customer_id, label, address_text, is_primary) VALUES ($1, 'Site B', 'Roof B', FALSE) RETURNING id`, [cust.id])).rows[0];
  const site1 = (await db.query(`INSERT INTO public.solar_installations (customer_id, location_id, panel_count, site_label) VALUES ($1, $2, 10, 'Site A') RETURNING *`, [cust.id, loc1.id])).rows[0];
  const site2 = (await db.query(`INSERT INTO public.solar_installations (customer_id, location_id, panel_count, site_label) VALUES ($1, $2, 20, 'Site B') RETURNING *`, [cust.id, loc2.id])).rows[0];

  const createdQuoteIds = [];
  const createdContractIds = [];

  async function createDummyQuote(site, visits = 4) {
    const qNum = `SQ-TEST-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const snap = {
      customerId: cust.id,
      solarInstallationId: site.id,
      panelCount: site.panel_count,
      pricingModel: 'per_visit_panel',
      visitCount: visits,
      baseAmount: 2000,
      addonLines: [{ addonCode: 'INVERTER_CHECK', quantity: 1, unitPrice: 250 }],
      addonsSubtotal: 250,
      discountAmount: 0,
      taxableSubtotal: 2250,
      taxRatePct: 0,
      taxAmount: 0,
      totalAmount: 2250
    };
    const q = (await db.query(
      `INSERT INTO public.solar_quotes (
         quote_number, customer_id, solar_installation_id, business_unit_id, city_id, zone_id,
         panel_count_snapshot, pricing_model, slab_calculation_method, visit_count,
         base_amount, addons_subtotal, taxable_subtotal, total_amount, pricing_hash, quote_snapshot, status, created_by
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'per_visit_panel', 'single_slab', $8, 2000, 250, 2250, 2250, 'testhash', $9::jsonb, 'quoted', 'test_admin')
       RETURNING *`,
      [qNum, cust.id, site.id, cust.business_unit_id, cust.city_id, cust.zone_id, site.panel_count, visits, JSON.stringify(snap)]
    )).rows[0];
    createdQuoteIds.push(q.id);
    return q;
  }

  try {
    let contract1 = null;
    let contract2 = null;
    let visits1 = [];

    await test('11 & 12. Multiple sites per customer and multiple active solar contracts', async () => {
      const q1 = await createDummyQuote(site1, 4);
      const q2 = await createDummyQuote(site2, 2);

      const c1Res = await svc.createContractFromQuote({ quoteId: q1.id, startDate: '2026-12-01', endDate: '2027-11-30', actor: 'test_admin' });
      const c2Res = await svc.createContractFromQuote({ quoteId: q2.id, startDate: '2026-12-01', endDate: '2027-11-30', actor: 'test_admin' });
      contract1 = c1Res.contract;
      contract2 = c2Res.contract;
      createdContractIds.push(contract1.id, contract2.id);

      assert.strictEqual(contract1.status, 'accepted');
      assert.strictEqual(contract2.status, 'accepted');

      const act1 = await svc.activateSolarContract({ contractId: contract1.id, issueAdvanceInvoice: false, actor: 'test_admin' });
      const act2 = await svc.activateSolarContract({ contractId: contract2.id, issueAdvanceInvoice: false, actor: 'test_admin' });
      visits1 = act1.visits;

      assert.strictEqual(act1.contract.status, 'active');
      assert.strictEqual(act2.contract.status, 'active');
      assert.strictEqual(act1.visits.length, 4);
      assert.strictEqual(act2.visits.length, 2);
      assert.strictEqual(Number(act1.entitlementAccount.remaining_qty), 4);
      assert.strictEqual(Number(act2.entitlementAccount.remaining_qty), 2);
    });

    await test('13 & 14. Duplicate visit generation / activation replay does not create duplicate visits', async () => {
      const replay = await svc.activateSolarContract({ contractId: contract1.id, issueAdvanceInvoice: false, actor: 'test_admin' });
      assert.strictEqual(replay.idempotentReplay, true);
      assert.strictEqual(replay.visits.length, 4);
    });

    await test('15. Staff assignment & reassignment records substitution history (and blocks cross-BU)', async () => {
      const v1 = visits1[0];
      if (crossBuStaff) {
        await assert.rejects(
          () => svc.assignVisitStaff({ workOccurrenceId: v1.id, staffId: crossBuStaff.id, reason: 'Cross-BU attempt', actor: 'test_admin' }),
          (err) => err.code === 'STAFF_OUTSIDE_BU' || /different business unit/i.test(err.message)
        );
      }
      await svc.assignVisitStaff({ workOccurrenceId: v1.id, staffId: staffA.id, reason: 'Initial assign', actor: 'test_admin' });
      const reass = await svc.assignVisitStaff({ workOccurrenceId: v1.id, staffId: staffB.id, reason: 'Reassigned to B', actor: 'test_admin' });
      assert.strictEqual(reass.visit.assigned_staff_id, staffB.id);
      const hist = await db.query(`SELECT * FROM public.work_substitution_history WHERE work_occurrence_id = $1`, [v1.id]);
      assert.strictEqual(hist.rows.length, 1);
      assert.strictEqual(hist.rows[0].original_staff_id, staffA.id);
      assert.strictEqual(hist.rows[0].substitute_staff_id, staffB.id);
    });

    await test('16, 17, 18, 19. Reschedule, Cancel, Company-Missed & Customer-Unavailable do NOT consume entitlement', async () => {
      const v2 = visits1[1];
      const v3 = visits1[2];
      const v4 = visits1[3];

      const resched = await svc.rescheduleVisit({ workOccurrenceId: v2.id, newDate: '2026-12-28', reason: 'Rain', actor: 'test_admin' });
      const reschedIst = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(resched.visit.scheduled_date));
      assert.strictEqual(reschedIst, '2026-12-28');

      const missed = await svc.markVisitOutcome({ workOccurrenceId: v2.id, outcome: 'company_missed', notes: 'Van breakdown', actor: 'test_admin' });
      assert.strictEqual(missed.visit.work_status, 'company_missed');

      const unavail = await svc.markVisitOutcome({ workOccurrenceId: v3.id, outcome: 'customer_unavailable', notes: 'Gate locked', actor: 'staff_b' });
      assert.strictEqual(unavail.visit.work_status, 'customer_unavailable');

      const canc = await svc.cancelVisit({ workOccurrenceId: v4.id, reason: 'Customer cancelled visit 4', actor: 'test_admin' });
      assert.strictEqual(canc.visit.work_status, 'cancelled');

      const acc = (await db.query(`SELECT remaining_qty FROM public.entitlement_accounts WHERE contract_id = $1`, [contract1.id])).rows[0];
      assert.strictEqual(Number(acc.remaining_qty), 4);
    });

    await test('20, 21, 22. Completion requires proof, consumes 1 credit + performed add-on once, safe retry', async () => {
      const v1 = visits1[0];
      await assert.rejects(
        () => svc.completeVisit({ workOccurrenceId: v1.id, completionProof: null, actor: staffB.name }),
        (err) => err.code === 'PROOF_REQUIRED'
      );

      const addons = (await db.query(`SELECT id FROM public.solar_visit_addons WHERE work_occurrence_id = $1`, [v1.id])).rows;
      assert.strictEqual(addons.length, 1);

      const comp = await svc.completeVisit({
        workOccurrenceId: v1.id,
        completionProof: { photoUrl: 'https://example.com/proof1.jpg', notes: 'Cleaned 10 panels' },
        inspection: { panelCountChecked: 10, preCleanOutputKw: 3.1, postCleanOutputKw: 4.0 },
        performedAddonIds: [addons[0].id],
        actor: staffB.name
      });
      assert.strictEqual(comp.idempotentReplay, false);
      assert.strictEqual(comp.visit.work_status, 'completed');
      assert.strictEqual(comp.confirmedAddons.length, 1);
      assert.strictEqual(comp.confirmedAddons[0].status, 'performed');

      const accAfter = (await db.query(`SELECT remaining_qty FROM public.entitlement_accounts WHERE contract_id = $1`, [contract1.id])).rows[0];
      assert.strictEqual(Number(accAfter.remaining_qty), 3);

      // Retry completion -> idempotent replay, no double consumption
      const retry = await svc.completeVisit({
        workOccurrenceId: v1.id,
        completionProof: { photoUrl: 'https://example.com/proof1.jpg' },
        performedAddonIds: [addons[0].id],
        actor: staffB.name
      });
      assert.strictEqual(retry.idempotentReplay, true);
      const accRetry = (await db.query(`SELECT remaining_qty FROM public.entitlement_accounts WHERE contract_id = $1`, [contract1.id])).rows[0];
      assert.strictEqual(Number(accRetry.remaining_qty), 3);
    });

    await test('23 & Staff IDOR. Expiry transition + Staff sees only own visits without financial fields', async () => {
      // Staff A tries to complete Staff B's visit -> 403 STAFF_IDOR_FORBIDDEN
      const staffAScope = orgScopeService.buildActorScope({ id: 'sa', staffId: staffA.id, username: staffA.name, role: 'cleaner' });
      const staffBScope = orgScopeService.buildActorScope({ id: 'sb', staffId: staffB.id, username: staffB.name, role: 'cleaner' });

      const v2 = visits1[1];
      await svc.assignVisitStaff({ workOccurrenceId: v2.id, staffId: staffB.id, reason: 'Assign to B', actor: 'test_admin' });

      const { req: reqIdor, res: resIdor, getResponse: getIdor } = makeMockReqRes({
        completionProof: { photoUrl: 'https://example.com/hack.jpg' }
      });
      await assert.rejects(
        () => handleWorkforceRoute({
          method: 'POST',
          subPath: `/me/solar-visits/${v2.id}/complete`,
          query: new URLSearchParams(),
          req: reqIdor,
          res: resIdor,
          authContext: { actorType: 'staff', actor: { id: 'sa', staffId: staffA.id, username: staffA.name, role: 'cleaner' }, scope: staffAScope }
        }),
        (err) => err.statusCode === 403 && err.code === 'STAFF_IDOR_FORBIDDEN'
      );

      // Staff B lists own solar visits -> zero financial fields
      const { req: reqList, res: resList, getResponse: getList } = makeMockReqRes();
      await handleWorkforceRoute({
        method: 'GET',
        subPath: '/me/solar-visits',
        query: new URLSearchParams(),
        req: reqList,
        res: resList,
        authContext: { actorType: 'staff', actor: { id: 'sb', staffId: staffB.id, username: staffB.name, role: 'cleaner' }, scope: staffBScope }
      });
      const listResp = getList();
      assert.strictEqual(listResp.statusCode, 200);
      const myVisits = listResp.payload.data.visits;
      assert(myVisits.length >= 1);
      const sample = myVisits[0];
      assert.strictEqual(sample.total_amount, undefined);
      assert.strictEqual(sample.base_amount, undefined);
      assert.strictEqual(sample.commercial_snapshot, undefined);

      // Expiry evaluation
      const exp = await svc.evaluateExpiry({ contractId: contract2.id, asOfDate: '2028-01-01', actor: 'test_admin' });
      assert.strictEqual(exp.expired, true);
      assert.strictEqual(exp.contract.status, 'expired');
    });
  } finally {
    // Cleanup mutable test rows (entitlement_ledger is append-only/immutable by DB trigger)
    for (const cid of createdContractIds) {
      await db.query(`DELETE FROM public.solar_inspection_records WHERE contract_id = $1`, [cid]).catch(() => {});
      await db.query(`DELETE FROM public.solar_visit_addons WHERE contract_id = $1`, [cid]).catch(() => {});
      await db.query(`DELETE FROM public.work_substitution_history WHERE work_occurrence_id IN (SELECT id FROM public.work_occurrences WHERE contract_id = $1)`, [cid]).catch(() => {});
      await db.query(`DELETE FROM public.work_occurrences WHERE contract_id = $1`, [cid]).catch(() => {});
      await db.query(`DELETE FROM public.contract_events WHERE contract_id = $1`, [cid]).catch(() => {});
      await db.query(`UPDATE public.solar_quotes SET contract_id = NULL WHERE contract_id = $1`, [cid]).catch(() => {});
    }
    await db.close().catch(() => {});
  }

  console.log(`\nB6-B Summary: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
