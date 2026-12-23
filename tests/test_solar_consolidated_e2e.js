'use strict';

/**
 * CWP Solar Domain — Consolidated E2E Test Suite (DB-DEV only)
 * Covers Section 12: Pricing, AMC, Entitlements, and Booking invariants.
 */
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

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
const db = require('../db');
const pricingService = require('../services/pricingService');
const { createSolarContractLifecycleService } = require('../services/solarContractLifecycleService');
const { toIstDateStr } = require('../services/cycleCalendarService');

const MASTER_ONETIME_SLABS = [
  { slab_label: '1-30', min_panels: 1, max_panels: 30, per_panel_rate: 60, requires_negotiated_quote: false, is_active: true },
  { slab_label: '31-100', min_panels: 31, max_panels: 100, per_panel_rate: 50, requires_negotiated_quote: false, is_active: true },
  { slab_label: '101+', min_panels: 101, max_panels: null, per_panel_rate: null, requires_negotiated_quote: true, is_active: true },
];

function makePublishedVersion(planType, pricingModel, visitsCount, validityDays, extra = {}) {
  return {
    id: crypto.randomUUID(),
    entityCode: `SOL-${planType.toUpperCase()}`,
    versionNumber: 1,
    status: 'published',
    assetType: 'solar',
    allCities: true,
    effectiveFrom: null,
    effectiveTo: null,
    pricing: {},
    config: {
      plan_type: planType,
      pricing_model: pricingModel,
      slab_calculation_method: 'single_slab',
      visits_count: visitsCount,
      validity_days: validityDays,
      schedule_config: { interval: planType === 'one_time' ? 'once' : 'quarterly' },
      min_visit_charge: 800,
      min_annual_charge: 800,
      min_billing_scope: 'per_visit',
      ...extra,
    },
  };
}

async function run() {
  console.log('\n=== CWP Solar Consolidated E2E Test Suite ===');
  const url = process.env.DATABASE_URL || process.env.DB_DEV_DATABASE_URL || '';
  const host = (url.match(/@([^/:]+)/) || [])[1] || 'MISSING';
  console.log(`  [DB-DEV Verified]: ${host}`);
  if (!host.includes('ep-weathered-frost-bi6gwflo')) {
    throw new Error(`ABORT: Refusing to run against non-DB-DEV host: ${host}`);
  }

  // 1. Master One-Time Rate Card & Discount-Based AMC Pricing Tests
  const oneTimeVer = makePublishedVersion('one_time', 'discount_from_onetime', 1, 30, { amc_discount_pct: 0 });
  const q1 = pricingService.calculateQuote({ packageVersion: oneTimeVer, solarSlabs: MASTER_ONETIME_SLABS, panelCount: 1 });
  assert.strictEqual(q1.totalAmount, 800, '1 panel one-time must hit ₹800 minimum billing');
  assert.strictEqual(q1.minFloorApplied, true);

  const q30 = pricingService.calculateQuote({ packageVersion: oneTimeVer, solarSlabs: MASTER_ONETIME_SLABS, panelCount: 30 });
  assert.strictEqual(q30.totalAmount, 1800, '30 panels one-time = 30 * 60 = ₹1,800');
  assert.strictEqual(q30.minFloorApplied, false);

  const q31 = pricingService.calculateQuote({ packageVersion: oneTimeVer, solarSlabs: MASTER_ONETIME_SLABS, panelCount: 31 });
  assert.strictEqual(q31.totalAmount, 1550, '31 panels one-time = 31 * 50 = ₹1,550');

  const q100 = pricingService.calculateQuote({ packageVersion: oneTimeVer, solarSlabs: MASTER_ONETIME_SLABS, panelCount: 100 });
  assert.strictEqual(q100.totalAmount, 5000, '100 panels one-time = 100 * 50 = ₹5,000');

  assert.throws(
    () => pricingService.calculateQuote({ packageVersion: oneTimeVer, solarSlabs: MASTER_ONETIME_SLABS, panelCount: 101 }),
    (err) => err.code === 'NEGOTIATED_QUOTE_REQUIRED',
    '101 panels must require site-visit custom quote'
  );

  // 6-Month AMC (7.5% discount): 100 panels, 2 visits = ₹10,000 - 7.5% = ₹9,250
  const sixMonthVer = makePublishedVersion('6_month', 'discount_from_onetime', 2, 180, { amc_discount_pct: 7.5 });
  const q6m100 = pricingService.calculateQuote({ packageVersion: sixMonthVer, solarSlabs: MASTER_ONETIME_SLABS, panelCount: 100 });
  assert.strictEqual(q6m100.solarMeta.oneTimeAmount, 5000);
  assert.strictEqual(q6m100.solarMeta.amcBaseAmount, 10000);
  assert.strictEqual(q6m100.solarMeta.amcDiscountPct, 7.5);
  assert.strictEqual(q6m100.solarMeta.amcDiscountAmount, 750);
  assert.strictEqual(q6m100.totalAmount, 9250, '6-month 100 panels 2 visits = ₹9,250');

  // 12-Month Annual AMC (15% discount): 100 panels, 4 visits = ₹20,000 - 15% = ₹17,000
  const twelveMonthVer = makePublishedVersion('12_month', 'discount_from_onetime', 4, 365, { amc_discount_pct: 15 });
  const q12m100 = pricingService.calculateQuote({ packageVersion: twelveMonthVer, solarSlabs: MASTER_ONETIME_SLABS, panelCount: 100 });
  assert.strictEqual(q12m100.solarMeta.amcBaseAmount, 20000);
  assert.strictEqual(q12m100.solarMeta.amcDiscountAmount, 3000);
  assert.strictEqual(q12m100.totalAmount, 17000, '12-month 100 panels 4 visits = ₹17,000');

  // GST exclusive order on ₹17,000 (18% GST = ₹3,060 -> ₹20,060)
  const q12mGst = pricingService.calculateQuote({
    packageVersion: twelveMonthVer,
    solarSlabs: MASTER_ONETIME_SLABS,
    panelCount: 100,
    taxPolicy: { ratePct: 18, mode: 'exclusive' },
  });
  assert.strictEqual(q12mGst.taxAmount, 3060);
  assert.strictEqual(q12mGst.totalAmount, 20060);

  // Multiple visit counts (6 & 12 visits) + rounding on odd amount (31 panels = ₹1,550 × 2 = ₹3,100 − 7.5% = ₹2,867.50)
  const q6mOdd = pricingService.calculateQuote({ packageVersion: sixMonthVer, solarSlabs: MASTER_ONETIME_SLABS, panelCount: 31, visitCount: 2 });
  assert.strictEqual(q6mOdd.solarMeta.amcDiscountAmount, 232.5);
  assert.strictEqual(q6mOdd.totalAmount, 2867.5);
  const q12m6v = pricingService.calculateQuote({ packageVersion: twelveMonthVer, solarSlabs: MASTER_ONETIME_SLABS, panelCount: 100, visitCount: 6 });
  assert.strictEqual(q12m6v.totalAmount, 25500, '6 visits: 30,000 - 15% = 25,500');

  // Minimum billing interaction: per_visit (10 panels -> ₹600 floored to ₹800 × 2 = ₹1,600 - 7.5% = ₹1,480) vs per_contract
  const qMinPerVisit = pricingService.calculateQuote({ packageVersion: sixMonthVer, solarSlabs: MASTER_ONETIME_SLABS, panelCount: 10, visitCount: 2 });
  assert.strictEqual(qMinPerVisit.solarMeta.oneTimeAmount, 800);
  assert.strictEqual(qMinPerVisit.totalAmount, 1480);
  const perContractVer = makePublishedVersion('6_month', 'discount_from_onetime', 2, 180, { amc_discount_pct: 7.5, min_billing_scope: 'per_contract' });
  const qMinPerContract = pricingService.calculateQuote({ packageVersion: perContractVer, solarSlabs: MASTER_ONETIME_SLABS, panelCount: 10, visitCount: 2 });
  assert.strictEqual(qMinPerContract.totalAmount, 1110, 'per_contract: (600*2)=1200 - 7.5% = 1110 (>800)');

  // Custom discount controls (unauthorized rejected, missing reason rejected, authorized succeeds)
  assert.throws(
    () => pricingService.calculateQuote({
      packageVersion: twelveMonthVer,
      solarSlabs: MASTER_ONETIME_SLABS,
      panelCount: 100,
      amcDiscount: { pct: 20, reason: 'VIP' },
      actorScope: { isSuperadmin: false, role: 'supervisor' },
    }),
    (err) => err.code === 'AMC_DISCOUNT_FORBIDDEN'
  );
  assert.throws(
    () => pricingService.calculateQuote({
      packageVersion: twelveMonthVer,
      solarSlabs: MASTER_ONETIME_SLABS,
      panelCount: 100,
      amcDiscount: { pct: 20, reason: '' },
      actorScope: { isSuperadmin: true, role: 'superadmin', username: 'owner' },
    }),
    (err) => err.code === 'AMC_DISCOUNT_REASON_REQUIRED'
  );
  const qCustomDisc = pricingService.calculateQuote({
    packageVersion: twelveMonthVer,
    solarSlabs: MASTER_ONETIME_SLABS,
    panelCount: 100,
    amcDiscount: { pct: 20, reason: 'Owner approved 20% discount' },
    actorScope: { isSuperadmin: true, role: 'superadmin', username: 'owner' },
  });
  assert.strictEqual(qCustomDisc.totalAmount, 16000);
  assert.strictEqual(qCustomDisc.solarMeta.discountAudit.previousDiscountPct, 15);
  assert.strictEqual(qCustomDisc.solarMeta.discountAudit.newDiscountPct, 20);

  // Historical quote compatibility (legacy annual_panel still works for historical evaluations)
  const legacyAnnualVer = makePublishedVersion('12_month', 'annual_panel', 4, 365);
  const qLegacy = pricingService.calculateQuote({
    packageVersion: legacyAnnualVer,
    solarSlabs: [{ slab_label: '31-100', min_panels: 31, max_panels: 100, per_panel_rate: 40, requires_negotiated_quote: false, is_active: true }],
    panelCount: 100,
  });
  assert.strictEqual(qLegacy.totalAmount, 4000);

  // Negotiated fixed quote for 101+ panels
  const qNeg = pricingService.calculateQuote({
    packageVersion: twelveMonthVer,
    solarSlabs: MASTER_ONETIME_SLABS,
    panelCount: 120,
    negotiatedQuote: { amount: 6500, reason: 'Site visit approved rate' },
    actorScope: { isSuperadmin: true, role: 'superadmin', username: 'owner' },
  });
  assert.strictEqual(qNeg.totalAmount, 6500);
  assert.strictEqual(qNeg.pricingModel, 'negotiated_fixed');

  // Draft / retired version rejected
  assert.throws(
    () => pricingService.calculateQuote({ packageVersion: { ...oneTimeVer, status: 'draft' }, solarSlabs: MASTER_ONETIME_SLABS, panelCount: 10 }),
    (err) => err.code === 'VERSION_NOT_PUBLISHED'
  );
  console.log('  PASS: Pricing suite (One-Time slabs, 6M 7.5%, 12M 15%, GST, rounding, min-billing scopes, discount controls, historical compat, negotiated, unpublished)');

  // 2. DB-DEV Integration: Section 6 Scenario, Entitlements, Existing AMC Visit Booking, Renewal & Expiry
  const lifecycle = createSolarContractLifecycleService({ db });
  const cust = (await db.query(`SELECT id, business_unit_id, city_id, zone_id FROM public.customers WHERE deleted_at IS NULL LIMIT 1`)).rows[0];
  assert(cust, 'Expected at least 1 customer on DB-DEV');
  const loc = (await db.query(`INSERT INTO public.service_locations (customer_id, label, address_text, is_primary) VALUES ($1, 'Solar E2E Roof', 'Test Roof', FALSE) RETURNING id`, [cust.id])).rows[0];
  const site = (await db.query(`INSERT INTO public.solar_installations (customer_id, location_id, panel_count, site_label) VALUES ($1, $2, 100, 'E2E 100-Panel Site') RETURNING *`, [cust.id, loc.id])).rows[0];

  const createdQuoteIds = [];
  const createdContractIds = [];

  try {
    // Save quote for 100-panel Annual AMC scenario (100 panels, 12-month, 4 quarterly visits, ₹20,000 - 15% = ₹17,000)
    const sec6Quote = pricingService.calculateQuote({
      packageVersion: twelveMonthVer,
      solarSlabs: MASTER_ONETIME_SLABS,
      panelCount: 100,
      visitCount: 4,
    });
    assert.strictEqual(sec6Quote.totalAmount, 17000, '100 panels 12-Month AMC must be ₹17,000 (₹20,000 - 15%)');
    assert.strictEqual(sec6Quote.solarMeta.perVisitAmount, 4250);
    assert.strictEqual(sec6Quote.visitCount, 4);

    const qRow = (await db.query(
      `INSERT INTO public.solar_quotes (
         quote_number, customer_id, solar_installation_id, business_unit_id, city_id, zone_id,
         panel_count_snapshot, pricing_model, slab_calculation_method, visit_count,
         base_amount, total_amount, pricing_hash, quote_snapshot, status
       ) VALUES ($1, $2, $3, $4, $5, $6, 100, 'discount_from_onetime', 'single_slab', 4, 17000, 17000, $7, $8::jsonb, 'quoted')
       RETURNING *`,
      [`SQ-E2E-${Date.now()}`, cust.id, site.id, cust.business_unit_id, cust.city_id, cust.zone_id, sec6Quote.pricingHash, JSON.stringify(sec6Quote)]
    )).rows[0];
    createdQuoteIds.push(qRow.id);

    const { contract } = await lifecycle.createContractFromQuote({
      quoteId: qRow.id,
      startDate: '2026-12-01',
      serviceFrequency: 'quarterly',
      billingModel: 'advance',
      actor: 'e2e-test',
    });
    createdContractIds.push(contract.id);
    assert.strictEqual(Number(contract.planned_visits), 4);
    assert.strictEqual(Number(contract.panel_count_snapshot), 100);

    const act = await lifecycle.activateSolarContract({
      contractId: contract.id,
      issueAdvanceInvoice: false,
      actor: 'e2e-test',
    });
    assert.strictEqual(act.visits.length, 4, 'Quarterly annual AMC must generate exactly 4 visits, not 12');
    assert.deepStrictEqual(act.visits.map((v) => Number(v.contract_visit_number)), [1, 2, 3, 4], 'Visit numbering must be 1..4');
    for (const v of act.visits) {
      assert.strictEqual(v.contract_id, contract.id);
      assert.strictEqual(v.entitlement_account_id, act.entitlementAccount.id);
      const dt = toIstDateStr(v.scheduled_date);
      assert(dt >= '2026-12-01' && dt <= '2027-12-01', `Scheduled date ${dt} must fall within contract period`);
    }
    assert.strictEqual(Number(act.entitlementAccount.purchased_qty), 4);
    assert.strictEqual(Number(act.entitlementAccount.remaining_qty), 4);

    // Reschedule visit #2 & mark visit #3 company_missed -> neither consumes entitlement NOR alters original pricing snapshot
    const origSnapHash = contract.commercial_snapshot?.pricingHash;
    await lifecycle.rescheduleVisit({ workOccurrenceId: act.visits[1].id, newDate: '2027-03-10', reason: 'Weather reschedule', actor: 'e2e-test' });
    await lifecycle.markVisitOutcome({ workOccurrenceId: act.visits[2].id, outcome: 'company_missed', notes: 'Rain delay', actor: 'e2e-test' });
    const afterAmendContract = (await db.query(`SELECT commercial_snapshot FROM public.contracts WHERE id = $1`, [contract.id])).rows[0];
    assert.strictEqual(afterAmendContract.commercial_snapshot?.pricingHash, origSnapHash, 'Schedule amendment must preserve original pricing snapshot');
    const entAfterResched = (await db.query(`SELECT purchased_qty, remaining_qty FROM public.entitlement_accounts WHERE id = $1`, [act.entitlementAccount.id])).rows[0];
    assert.strictEqual(Number(entAfterResched.purchased_qty), 4, 'Schedule amendment must preserve purchased_qty');
    assert.strictEqual(Number(entAfterResched.remaining_qty), 4, 'Reschedule & company_missed must not consume entitlement');

    // Verify historical per_visit_panel contract remains readable in DB-DEV
    const histContract = (await db.query(`SELECT id, pricing_model, status, commercial_snapshot FROM public.contracts WHERE contract_type = 'solar_amc' AND pricing_model = 'per_visit_panel' LIMIT 1`)).rows[0];
    assert(histContract, 'Expected historical per_visit_panel contract to remain readable on DB-DEV');

    // Complete 1 visit -> remaining_qty = 3 (not 0)
    const comp1 = await lifecycle.completeVisit({
      workOccurrenceId: act.visits[0].id,
      completionProof: { photoUrl: 'https://example.com/clean1.jpg' },
      inspection: { panelCountChecked: 100 },
      idempotencyKey: `e2e-comp-1-${act.visits[0].id}`,
      actor: 'tech-1',
    });
    assert.strictEqual(Number(comp1.ledger.balance_after), 3);

    // Repeated completion with same idempotency key does NOT consume twice
    const comp1Replay = await lifecycle.completeVisit({
      workOccurrenceId: act.visits[0].id,
      completionProof: { photoUrl: 'https://example.com/clean1.jpg' },
      idempotencyKey: `e2e-comp-1-${act.visits[0].id}`,
      actor: 'tech-1',
    });
    assert.strictEqual(comp1Replay.idempotentReplay, true);

    // Cannot over-book visit against active AMC when all 4 visits are already scheduled/completed
    await assert.rejects(
      () => lifecycle.bookExistingContractVisit({ contractId: contract.id, scheduledDate: '2027-01-15', actor: 'e2e-test' }),
      (err) => err.code === 'ALL_VISITS_ALREADY_SCHEDULED'
    );

    // Cancel visit #4 -> frees 1 final unscheduled entitlement slot -> test CONCURRENT booking race!
    await lifecycle.cancelVisit({ workOccurrenceId: act.visits[3].id, reason: 'Customer rescheduled slot', actor: 'e2e-test' });
    const beforeContractCount = (await db.query(`SELECT COUNT(*)::int AS c FROM public.contracts WHERE customer_id = $1 AND contract_type = 'solar_amc'`, [cust.id])).rows[0].c;

    const raceResults = await Promise.allSettled([
      lifecycle.bookExistingContractVisit({ contractId: contract.id, scheduledDate: '2027-02-01', notes: 'Op A booking', actor: 'op-a' }),
      lifecycle.bookExistingContractVisit({ contractId: contract.id, scheduledDate: '2027-02-02', notes: 'Op B booking', actor: 'op-b' }),
    ]);
    const fulfilled = raceResults.filter((r) => r.status === 'fulfilled');
    const rejected = raceResults.filter((r) => r.status === 'rejected');
    assert.strictEqual(fulfilled.length, 1, 'Exactly one concurrent operator must win the final AMC visit slot');
    assert.strictEqual(rejected.length, 1, 'Second concurrent operator must be rejected');
    assert.strictEqual(rejected[0].reason.code, 'ALL_VISITS_ALREADY_SCHEDULED');

    const afterContractCount = (await db.query(`SELECT COUNT(*)::int AS c FROM public.contracts WHERE customer_id = $1 AND contract_type = 'solar_amc'`, [cust.id])).rows[0].c;
    assert.strictEqual(afterContractCount, beforeContractCount, 'Existing AMC visit booking must never create a duplicate contract');
    assert.strictEqual(fulfilled[0].value.remainingEntitlements, 3);
    assert.strictEqual(fulfilled[0].value.visit.contract_id, contract.id);

    // Expiry check
    const expCheck = await lifecycle.evaluateExpiry({ contractId: contract.id, asOfDate: '2028-01-01', actor: 'e2e-test' });
    assert.strictEqual(expCheck.expired, true, 'Contract past end_date must transition to expired');

    // Renewal preserves old contract and links new contract
    const qRenew = (await db.query(
      `INSERT INTO public.solar_quotes (
         quote_number, customer_id, solar_installation_id, business_unit_id, city_id, zone_id,
         panel_count_snapshot, pricing_model, slab_calculation_method, visit_count,
         base_amount, total_amount, pricing_hash, quote_snapshot, status
       ) VALUES ($1, $2, $3, $4, $5, $6, 100, 'annual_panel', 'single_slab', 4, 4000, 4000, $7, $8::jsonb, 'quoted')
       RETURNING *`,
      [`SQ-REN-${Date.now()}`, cust.id, site.id, cust.business_unit_id, cust.city_id, cust.zone_id, 'ren-hash', JSON.stringify(q12m100)]
    )).rows[0];
    createdQuoteIds.push(qRenew.id);

    const renewed = await lifecycle.renewSolarContract({
      contractId: contract.id,
      quoteId: qRenew.id,
      actor: 'e2e-test',
    });
    createdContractIds.push(renewed.renewedContract.id);
    assert.strictEqual(renewed.renewedContract.parent_contract_id, contract.id);

    console.log('  PASS: Section 6 AMC scenario, entitlement consumption, idempotency, existing-AMC visit booking & renewal');
  } finally {
    // entitlement_ledger & contract_events are immutable append-only tables on DB-DEV; no destructive delete
  }

  console.log('\nSolar Consolidated E2E Summary: ALL PASSED\n');
  if (typeof db.closePool === 'function') await db.closePool();
}

run().catch(async (err) => {
  console.error('TEST FAILED:', err);
  if (typeof db.closePool === 'function') await db.closePool().catch(() => {});
  process.exit(1);
});
