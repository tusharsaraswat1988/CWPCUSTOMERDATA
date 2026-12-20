/**
 * Phase B2a Golden & Rules Test Suite (Fixture Data Only — Zero Real Rates)
 */
'use strict';

const assert = require('node:assert');
const { Readable } = require('node:stream');
const featureFlags = require('../lib/featureFlags');
const catalogueService = require('../services/catalogueService');
const pricingService = require('../services/pricingService');
const { handleCatalogueRoute } = require('../routes/v1/catalogueRouter');
const orgScopeService = require('../services/orgScopeService');

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    console.log(`  PASS: ${name}`);
    passed += 1;
  } catch (err) {
    console.error(`  FAIL: ${name}\n    ${err.stack || err.message}`);
    failed += 1;
  }
}

function makeReq(method, url, body = null) {
  const raw = body ? JSON.stringify(body) : '';
  const req = new Readable({
    read() {
      if (raw) this.push(raw);
      this.push(null);
    }
  });
  req.method = method;
  req.url = url;
  req.headers = { 'content-type': 'application/json' };
  return req;
}

function makeRes() {
  return {
    statusCode: 200,
    headers: {},
    body: '',
    writeHead(c, h = {}) { this.statusCode = c; Object.assign(this.headers, h); },
    end(ch = '') { this.body += String(ch); }
  };
}

async function invokeCatalogue({ method, subPath, body = null, actor, catalogueEngine }) {
  const req = makeReq(method, `/api/v1/catalogue${subPath}`, body);
  const res = makeRes();
  const scope = orgScopeService.buildActorScope(actor);
  try {
    await handleCatalogueRoute({
      method,
      subPath,
      query: new URLSearchParams(),
      req,
      res,
      authContext: { actorType: 'admin', actor, scope },
      deps: { catalogueEngine }
    });
    return { statusCode: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
  } catch (err) {
    return { statusCode: err.statusCode || 500, body: { success: false, error: { code: err.code || 'ERROR', message: err.message } } };
  }
}

// Clearly labelled synthetic fixture slabs & plans (NOT production rates)
const FIXTURE_SLABS = [
  { slab_label: 'Fixture 1-30', min_panels: 1, max_panels: 30, per_panel_rate: 50, requires_negotiated_quote: false },
  { slab_label: 'Fixture 31-100', min_panels: 31, max_panels: 100, per_panel_rate: 40, requires_negotiated_quote: false },
  { slab_label: 'Fixture 101+', min_panels: 101, max_panels: null, per_panel_rate: null, requires_negotiated_quote: true }
];

const FIXTURE_PLANS = {
  oneTime: { plan_type: 'one_time', visits_count: 1, validity_days: 30, schedule_config: { interval: 'once' }, min_visit_charge: 900 },
  sixMonth: { plan_type: '6_month', visits_count: 6, validity_days: 183, schedule_config: { interval: 'monthly' }, min_visit_charge: 700 },
  twelveMonth: { plan_type: '12_month', visits_count: 12, validity_days: 365, schedule_config: { interval: 'monthly' }, min_visit_charge: 700 }
};

const SUPERADMIN = { id: 'adm-1', username: 'owner_admin', role: 'superadmin' };
const CITY_MGR = { id: 'cm-1', username: 'noida_cm', role: 'city_manager', businessUnitIds: ['bu-1'], cityIds: ['city-1'] };

(async () => {
  console.log('\n=== Phase B2a Golden & Rules Suite (Fixture Data Only) ===\n');

  await test('1. Feature flags CWP_PRICE_BOOK_ENFORCED and CWP_GST_IN_QUOTES default OFF', async () => {
    assert.strictEqual(featureFlags.isPriceBookEnforced({}), false);
    assert.strictEqual(featureFlags.isGstInQuotesEnabled({}), false);
    assert.strictEqual(featureFlags.isPriceBookEnforced({ CWP_PRICE_BOOK_ENFORCED: 'true' }), true);
    assert.strictEqual(featureFlags.isGstInQuotesEnabled({ CWP_GST_IN_QUOTES: 'true' }), true);
  });

  await test('2. Solar slab validation rejects gaps, overlaps, non-1 start, and accepts 1-30 / 31-100 / 101+', async () => {
    const valid = catalogueService.validateSolarPlanSlabs(FIXTURE_SLABS);
    assert.strictEqual(valid.length, 3);

    assert.throws(() => catalogueService.validateSolarPlanSlabs([]), (e) => e.code === 'INVALID_SOLAR_SLABS');
    assert.throws(
      () => catalogueService.validateSolarPlanSlabs([{ min_panels: 2, max_panels: 30, per_panel_rate: 50 }]),
      (e) => e.code === 'INVALID_SOLAR_SLABS'
    );
    assert.throws(
      () => catalogueService.validateSolarPlanSlabs([
        { min_panels: 1, max_panels: 30, per_panel_rate: 50 },
        { min_panels: 30, max_panels: 100, per_panel_rate: 40 }
      ]),
      (e) => e.code === 'INVALID_SOLAR_SLABS'
    );
    assert.throws(
      () => catalogueService.validateSolarPlanSlabs([
        { min_panels: 1, max_panels: 30, per_panel_rate: 50 },
        { min_panels: 32, max_panels: 100, per_panel_rate: 40 }
      ]),
      (e) => e.code === 'INVALID_SOLAR_SLABS'
    );
  });

  await test('3. Solar package config_json validation on publish rejects invalid config', async () => {
    assert.throws(() => catalogueService.validateSolarPackageConfig({}), (e) => e.code === 'INVALID_SOLAR_PLAN_CONFIG');
    assert.throws(
      () => catalogueService.validateSolarPackageConfig({ plan_type: 'bad', visits_count: 1, validity_days: 30, schedule_config: {}, min_visit_charge: 0 }),
      (e) => e.code === 'INVALID_SOLAR_PLAN_CONFIG'
    );

    const cat = catalogueService.createCatalogueEngine();
    const draft = cat.createPackageDraft({
      code: 'SOLAR-BAD-CFG',
      name: 'Solar Bad Config',
      assetType: 'solar',
      config: { plan_type: '6_month', visits_count: 0, validity_days: 183, schedule_config: {}, min_visit_charge: 700 },
      solarSlabs: FIXTURE_SLABS
    });
    const res = await invokeCatalogue({
      method: 'POST',
      subPath: `/packages/${draft.id}/publish`,
      body: {},
      actor: SUPERADMIN,
      catalogueEngine: cat
    });
    assert.strictEqual(res.statusCode, 400);
    assert.strictEqual(res.body.error.code, 'INVALID_SOLAR_PLAN_CONFIG');
  });

  await test('4. Golden Solar Plan x Slab: per-visit minimum, visits multiplier, 101+ negotiated quote & session approver', async () => {
    // 6 panels on oneTime (6 * 50 = 300 < 900 min) => 900 * 1 = 900
    const q1 = pricingService.calculateSolarPlanPrice({
      panelCount: 6,
      planConfig: FIXTURE_PLANS.oneTime,
      slabs: FIXTURE_SLABS
    });
    assert.strictEqual(q1.perVisitAmount, 900);
    assert.strictEqual(q1.baseAmount, 900);
    assert.strictEqual(q1.minFloorApplied, true);

    // 10 panels on twelveMonth (10 * 50 = 500 < 700 min) => 700 * 12 = 8400
    const q2 = pricingService.calculateSolarPlanPrice({
      panelCount: 10,
      planConfig: FIXTURE_PLANS.twelveMonth,
      slabs: FIXTURE_SLABS
    });
    assert.strictEqual(q2.perVisitAmount, 700);
    assert.strictEqual(q2.baseAmount, 8400);

    // 40 panels on sixMonth (40 * 40 = 1600 > 700 min) => 1600 * 6 = 9600
    const q3 = pricingService.calculateSolarPlanPrice({
      panelCount: 40,
      planConfig: FIXTURE_PLANS.sixMonth,
      slabs: FIXTURE_SLABS
    });
    assert.strictEqual(q3.perVisitAmount, 1600);
    assert.strictEqual(q3.baseAmount, 9600);
    assert.strictEqual(q3.minFloorApplied, false);

    // 120 panels => NEGOTIATED_QUOTE_REQUIRED
    assert.throws(
      () => pricingService.calculateSolarPlanPrice({ panelCount: 120, planConfig: FIXTURE_PLANS.twelveMonth, slabs: FIXTURE_SLABS }),
      (e) => e.code === 'NEGOTIATED_QUOTE_REQUIRED'
    );

    // Non-approver role rejected
    assert.throws(
      () => pricingService.calculateSolarPlanPrice({
        panelCount: 120,
        planConfig: FIXTURE_PLANS.twelveMonth,
        slabs: FIXTURE_SLABS,
        negotiatedQuote: { amount: 45000, reason: 'Commercial site visit quote' },
        actorScope: orgScopeService.buildActorScope(CITY_MGR),
        allowedApproverRoles: ['superadmin']
      }),
      (e) => e.code === 'NEGOTIATED_QUOTE_FORBIDDEN'
    );

    // Superadmin approved: approver & role derived from authenticated session, NOT body
    const qNeg = pricingService.calculateSolarPlanPrice({
      panelCount: 120,
      planConfig: FIXTURE_PLANS.twelveMonth,
      slabs: FIXTURE_SLABS,
      negotiatedQuote: { amount: 45000, reason: 'Site visit verified', approver: 'spoofed', approverRole: 'spoofed' },
      actorScope: orgScopeService.buildActorScope(SUPERADMIN),
      allowedApproverRoles: ['superadmin']
    });
    assert.strictEqual(qNeg.baseAmount, 45000);
    assert.strictEqual(qNeg.negotiatedQuote.approver, 'owner_admin');
    assert.strictEqual(qNeg.negotiatedQuote.approverRole, 'superadmin');
  });

  await test('5. Price book fail-closed when enforced & GST flag OFF keeps taxAmount=0 with taxDisplayMode', async () => {
    const cat = catalogueService.createCatalogueEngine();
    const solarDraft = cat.createServiceDraft({
      code: 'SOLAR-NO-SLABS',
      name: 'Solar Unconfigured',
      assetType: 'solar',
      allCities: true,
      taxDisplayMode: 'inclusive',
      pricing: {}
    });
    cat.publishServiceVersion(solarDraft.id);

    assert.throws(
      () => pricingService.calculateQuote({ serviceVersion: solarDraft, panelCount: 10, priceBookEnforced: true }),
      (e) => e.code === 'SOLAR_PRICE_NOT_CONFIGURED'
    );

    const washDraft = cat.createPackageDraft({
      code: 'DCC-1W',
      name: 'DCC + 1 Wash',
      assetType: 'vehicle',
      allCities: true,
      taxDisplayMode: 'inclusive',
      pricing: { price5Seater: 1300, price5PlusSeater: 1600 },
      config: { items: [{ category: 'dcc', quantity: 30 }, { category: 'car_wash', quantity: 1 }] }
    });
    cat.publishPackageVersion(washDraft.id);

    // HTTP quote with CWP_GST_IN_QUOTES OFF ignores taxPolicy
    const httpRes = await invokeCatalogue({
      method: 'POST',
      subPath: '/pricing/quote',
      body: { packageVersionId: washDraft.id, vehicleSegment: '5_seater', taxPolicy: { ratePct: 18, mode: 'exclusive' } },
      actor: SUPERADMIN,
      catalogueEngine: cat
    });
    assert.strictEqual(httpRes.statusCode, 200);
    assert.strictEqual(httpRes.body.data.quote.baseAmount, 1300);
    assert.strictEqual(httpRes.body.data.quote.taxAmount, 0);
    assert.strictEqual(httpRes.body.data.quote.totalAmount, 1300);
    assert.strictEqual(httpRes.body.data.quote.taxDisplayMode, 'inclusive');
    assert.strictEqual(httpRes.body.data.flags.gstInQuotes, false);
  });

  await test('6. Add-on cap: total add-on units <= actual washes (DCC daily cleans excluded)', async () => {
    const cat = catalogueService.createCatalogueEngine();
    const addon = cat.createAddonDraft({
      code: 'WAX-1',
      name: 'Wax',
      allCities: true,
      pricing: { basePrice: 200 }
    });
    cat.publishAddonVersion(addon.id);

    // DCC Only = 0 actual washes => 1 add-on fails
    const dccOnly = cat.createPackageDraft({
      code: 'DCC-ONLY',
      name: 'DCC Only',
      assetType: 'vehicle',
      allCities: true,
      pricing: { price5Seater: 1200, price5PlusSeater: 1200 }
    });
    dccOnly.items = [{ category: 'dcc', quantity: 30 }];
    cat.publishPackageVersion(dccOnly.id);

    assert.throws(
      () => pricingService.calculateQuote({ packageVersion: dccOnly, addons: [{ version: addon, quantity: 1 }] }),
      (e) => e.code === 'ADDON_CAP_EXCEEDED'
    );

    // One-time Car Wash = 1 wash => 1 add-on passes, 2 fails
    const oneWash = cat.createServiceDraft({
      code: 'WASH-1',
      name: 'Car Wash',
      assetType: 'vehicle',
      allCities: true,
      pricing: { price5Seater: 600, price5PlusSeater: 700 }
    });
    cat.publishServiceVersion(oneWash.id);

    const ok1 = pricingService.calculateQuote({ serviceVersion: oneWash, addons: [{ version: addon, quantity: 1 }] });
    assert.strictEqual(ok1.addonsSubtotal, 200);
    assert.throws(
      () => pricingService.calculateQuote({ serviceVersion: oneWash, addons: [{ version: addon, quantity: 2 }] }),
      (e) => e.code === 'ADDON_CAP_EXCEEDED'
    );
  });

  console.log(`\nB2a Suite Summary: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
})();
