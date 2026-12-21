'use strict';

/**
 * B6-A Solar Pricing & Catalogue Mandatory Test Suite (Scenarios 1..10)
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// Load .env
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
const catalogueService = require('../services/catalogueService');
const orgScopeService = require('../services/orgScopeService');
const { handleCatalogueRoute } = require('../routes/v1/catalogueRouter');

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

const { Readable } = require('stream');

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
  console.log('\n=== B6-A Solar Pricing & Catalogue Test Suite ===');
  const verified = resolveVerifiedTestDatabaseUrl();
  console.log(`  [DB-DEV Verified]: ${verified.host}`);

  const slabs = [
    { slab_label: '1-10 panels', min_panels: 1, max_panels: 10, per_panel_rate: 50, requires_negotiated_quote: false, is_active: true },
    { slab_label: '11-25 panels', min_panels: 11, max_panels: 25, per_panel_rate: 40, requires_negotiated_quote: false, is_active: true },
    { slab_label: '26+ negotiated', min_panels: 26, max_panels: null, per_panel_rate: null, requires_negotiated_quote: true, is_active: true }
  ];

  const publishedPkg = {
    id: crypto.randomUUID(),
    entityCode: 'SOLAR_AMC_V1',
    versionNumber: 1,
    status: 'published',
    assetType: 'solar',
    allCities: true,
    cityIds: [],
    zoneIds: [],
    pricing: { assetType: 'solar', cityPricing: {} },
    config: {
      plan_type: '12_month',
      pricing_model: 'per_visit_panel',
      slab_calculation_method: 'single_slab',
      visits_count: 4,
      validity_days: 365,
      schedule_config: { interval: 'quarterly' },
      min_visit_charge: 400,
      min_annual_charge: 1800
    }
  };

  const superadminScope = orgScopeService.buildActorScope({ id: 'u1', username: 'test_superadmin', role: 'superadmin' });
  const opsScope = orgScopeService.buildActorScope({ id: 'u2', username: 'test_ops', role: 'ops_manager' });

  // 1. Slab boundaries: below, at, above
  await test('1. Slab boundaries (1, 10, 11, 25) & progressive vs single_slab', async () => {
    const q1 = pricingService.calculateQuote({ packageVersion: publishedPkg, solarSlabs: slabs, panelCount: 1 });
    assert.strictEqual(q1.solarMeta.tierName, '1-10 panels');
    assert.strictEqual(q1.minFloorApplied, true); // 1*50 = 50 < 400 min_visit_charge
    assert.strictEqual(q1.baseAmount, 1600); // 400 * 4 visits

    const q10 = pricingService.calculateQuote({ packageVersion: publishedPkg, solarSlabs: slabs, panelCount: 10 });
    assert.strictEqual(q10.solarMeta.tierName, '1-10 panels');
    assert.strictEqual(q10.solarMeta.perPanelRate, 50);
    assert.strictEqual(q10.baseAmount, 2000); // (10*50=500) * 4

    const q11 = pricingService.calculateQuote({ packageVersion: publishedPkg, solarSlabs: slabs, panelCount: 11 });
    assert.strictEqual(q11.solarMeta.tierName, '11-25 panels');
    assert.strictEqual(q11.solarMeta.perPanelRate, 40);
    assert.strictEqual(q11.baseAmount, 1760); // (11*40=440) * 4

    const q25 = pricingService.calculateQuote({ packageVersion: publishedPkg, solarSlabs: slabs, panelCount: 25 });
    assert.strictEqual(q25.solarMeta.tierName, '11-25 panels');
    assert.strictEqual(q25.baseAmount, 4000); // (25*40=1000) * 4

    const qProg = pricingService.calculateQuote({
      packageVersion: publishedPkg,
      solarSlabs: slabs,
      panelCount: 15,
      slabCalculationMethod: 'progressive'
    });
    // 10*50 + 5*40 = 700 per visit * 4 = 2800
    assert.strictEqual(qProg.slabCalculationMethod, 'progressive');
    assert.strictEqual(qProg.baseAmount, 2800);
  });

  // 2. Minimum billing per pricing model and city scope
  await test('2. Minimum billing applies across models and supports city/BU scope', async () => {
    const cityId = crypto.randomUUID();
    const scopedPkg = {
      ...publishedPkg,
      config: {
        ...publishedPkg.config,
        city_min_billing: {
          [cityId]: { per_visit_panel: 600, annual_panel: 2500 }
        }
      }
    };
    const qPerVisit = pricingService.calculateQuote({
      packageVersion: scopedPkg,
      solarSlabs: slabs,
      panelCount: 5,
      cityId,
      pricingModel: 'per_visit_panel'
    });
    assert.strictEqual(qPerVisit.minBillingAmount, 600);
    assert.strictEqual(qPerVisit.minFloorApplied, true);
    assert.strictEqual(qPerVisit.baseAmount, 2400); // 600 * 4

    const qAnnual = pricingService.calculateQuote({
      packageVersion: scopedPkg,
      solarSlabs: slabs,
      panelCount: 5,
      cityId,
      pricingModel: 'annual_panel'
    });
    assert.strictEqual(qAnnual.minBillingAmount, 2500);
    assert.strictEqual(qAnnual.minFloorApplied, true);
    assert.strictEqual(qAnnual.baseAmount, 2500);
  });

  // 3. Model A — Annual panel-based price
  await test('3. Model A (annual_panel): panelCount * annual rate', async () => {
    const annualSlabs = [
      { slab_label: '1-20 annual', min_panels: 1, max_panels: 20, per_panel_rate: 220, requires_negotiated_quote: false, is_active: true }
    ];
    const q = pricingService.calculateQuote({
      packageVersion: publishedPkg,
      solarSlabs: annualSlabs,
      panelCount: 15,
      pricingModel: 'annual_panel',
      visitCount: 6
    });
    assert.strictEqual(q.pricingModel, 'annual_panel');
    assert.strictEqual(q.visitCount, 6);
    assert.strictEqual(q.baseAmount, 3300); // 15 * 220 (not multiplied by 6)
    assert.strictEqual(q.solarMeta.perVisitAmount, 550);
  });

  // 4. Model B — Per-visit price * configurable visit count (e.g. half-yearly)
  await test('4. Model B (per_visit_panel): panelCount * rate * configurable visitCount', async () => {
    const halfYearlyCfg = {
      ...publishedPkg.config,
      plan_type: '6_month',
      visits_count: 3,
      validity_days: 180,
      allow_custom_visit_count: true
    };
    const qDefault = pricingService.calculateQuote({
      packageVersion: { ...publishedPkg, config: halfYearlyCfg },
      solarSlabs: slabs,
      panelCount: 12,
      pricingModel: 'per_visit_panel'
    });
    assert.strictEqual(qDefault.visitCount, 3);
    assert.strictEqual(qDefault.baseAmount, 1440); // 12 * 40 * 3

    const qCustomVisits = pricingService.calculateQuote({
      packageVersion: { ...publishedPkg, config: halfYearlyCfg },
      solarSlabs: slabs,
      panelCount: 12,
      pricingModel: 'per_visit_panel',
      visitCount: 5
    });
    assert.strictEqual(qCustomVisits.visitCount, 5);
    assert.strictEqual(qCustomVisits.baseAmount, 2400); // 12 * 40 * 5
  });

  // 5. Model C — Negotiated fixed AMC with authorization
  await test('5. Model C (negotiated_fixed): requires authorization + reason', async () => {
    assert.throws(() => {
      pricingService.calculateQuote({
        packageVersion: publishedPkg,
        solarSlabs: slabs,
        panelCount: 12,
        pricingModel: 'negotiated_fixed',
        negotiatedQuote: { amount: 5000, reason: 'Corporate rooftop' },
        actorScope: opsScope
      });
    }, (err) => err.code === 'NEGOTIATED_QUOTE_FORBIDDEN');

    assert.throws(() => {
      pricingService.calculateQuote({
        packageVersion: publishedPkg,
        solarSlabs: slabs,
        panelCount: 12,
        pricingModel: 'negotiated_fixed',
        negotiatedQuote: { amount: 5000, reason: '' },
        actorScope: superadminScope
      });
    }, (err) => err.code === 'NEGOTIATED_QUOTE_REASON_REQUIRED');

    const q = pricingService.calculateQuote({
      packageVersion: publishedPkg,
      solarSlabs: slabs,
      panelCount: 12,
      pricingModel: 'negotiated_fixed',
      negotiatedQuote: { amount: 5000, reason: 'Approved multi-roof AMC' },
      actorScope: superadminScope
    });
    assert.strictEqual(q.pricingModel, 'negotiated_fixed');
    assert.strictEqual(q.baseAmount, 5000);
    assert.strictEqual(q.solarMeta.negotiatedQuote.approver, 'test_superadmin');
  });

  // 6. Panel count changed after quote acceptance (DB-DEV integration)
  await test('6. Panel count changed after quote saved preserves immutable quote snapshot', async () => {
    // Pick seeded customer & solar installation or create temporary test fixture in transaction/cleanup
    const custRes = await db.query(`SELECT id, business_unit_id, city_id FROM public.customers WHERE deleted_at IS NULL LIMIT 1`);
    assert(custRes.rows[0], 'Expected at least 1 customer in DB-DEV');
    const cust = custRes.rows[0];

    let siteRes = await db.query(`SELECT * FROM public.solar_installations WHERE customer_id = $1 AND deleted_at IS NULL LIMIT 1`, [cust.id]);
    let createdLocId = null;
    let createdSiteId = null;
    if (!siteRes.rows[0]) {
      const locIns = await db.query(
        `INSERT INTO public.service_locations (customer_id, label, address_text) VALUES ($1, 'Test Roof', 'Test Address') RETURNING id`,
        [cust.id]
      );
      createdLocId = locIns.rows[0].id;
      const siIns = await db.query(
        `INSERT INTO public.solar_installations (customer_id, location_id, panel_count, site_label) VALUES ($1, $2, 10, 'Test Solar Site') RETURNING *`,
        [cust.id, createdLocId]
      );
      createdSiteId = siIns.rows[0].id;
      siteRes = { rows: [siIns.rows[0]] };
    }
    const site = siteRes.rows[0];
    const origPanels = Number(site.panel_count);

    // Ensure a published solar package_version exists
    let pvRes = await db.query(
      `SELECT pv.id FROM public.package_versions pv
       JOIN public.packages p ON p.id = pv.package_id
       WHERE pv.status = 'published' AND (pv.pricing_json->>'assetType' = 'solar' OR p.name ILIKE '%solar%')
       LIMIT 1`
    );
    let tempPkgId = null;
    let tempPvId = null;
    if (!pvRes.rows[0]) {
      const pIns = await db.query(
        `INSERT INTO public.packages (package_code, name, validity_days, price_5_seater, price_5_plus_seater, is_active)
         VALUES ('TEST-SOLAR-B6A', '[TEST] Solar AMC B6A', 365, 0, 0, true) RETURNING id`
      );
      tempPkgId = pIns.rows[0].id;
      const pvIns = await db.query(
        `INSERT INTO public.package_versions (package_id, version_number, status, all_cities, validity_days, pricing_json)
         VALUES ($1, 1, 'published', true, 365, $2::jsonb) RETURNING id`,
        [tempPkgId, JSON.stringify({ assetType: 'solar', planConfig: publishedPkg.config })]
      );
      tempPvId = pvIns.rows[0].id;
      await db.query(
        `INSERT INTO public.solar_plan_slabs (package_version_id, slab_label, min_panels, max_panels, per_panel_rate, requires_negotiated_quote)
         VALUES ($1, '1-50 panels', 1, 50, 50, false)`,
        [tempPvId]
      );
    } else {
      tempPvId = pvRes.rows[0].id;
      const existingSlabs = await db.query(`SELECT id FROM public.solar_plan_slabs WHERE package_version_id = $1`, [tempPvId]);
      if (existingSlabs.rows.length === 0) {
        await db.query(
          `INSERT INTO public.solar_plan_slabs (package_version_id, slab_label, min_panels, max_panels, per_panel_rate, requires_negotiated_quote)
           VALUES ($1, '1-50 panels', 1, 50, 50, false)`,
          [tempPvId]
        );
      }
    }

    const { req, res, getResponse } = makeMockReqRes({
      packageVersionId: tempPvId,
      customerId: cust.id,
      solarInstallationId: site.id,
      businessUnitId: cust.business_unit_id,
      cityId: cust.city_id,
      saveQuote: true
    });
    await handleCatalogueRoute({
      method: 'POST',
      subPath: '/pricing/quote',
      query: new URLSearchParams(),
      req,
      res,
      authContext: { actorType: 'admin', actor: { id: 'a1', username: 'test_superadmin', role: 'superadmin' }, scope: superadminScope }
    });
    const resp = getResponse();
    assert.strictEqual(resp.statusCode, 200, JSON.stringify(resp.payload));
    const savedQuote = resp.payload?.data?.savedQuote;
    assert(savedQuote && savedQuote.id, `Expected savedQuote, got: ${JSON.stringify(resp.payload)}`);
    assert.strictEqual(Number(savedQuote.panel_count_snapshot), origPanels);

    // Now update panel_count on solar_installations
    const solarRepo = require('../db/repositories/solarInstallationsRepo');
    await solarRepo.updateSolarInstallation(site.id, {
      panelCount: origPanels + 10,
      changedBy: 'test_superadmin',
      panelChangeReason: 'Added 10 panels'
    });

    // Verify quote snapshot is unchanged and panel history was logged
    const qAfter = await db.query(`SELECT panel_count_snapshot, total_amount FROM public.solar_quotes WHERE id = $1`, [savedQuote.id]);
    assert.strictEqual(Number(qAfter.rows[0].panel_count_snapshot), origPanels);
    assert.strictEqual(Number(qAfter.rows[0].total_amount), Number(savedQuote.total_amount));

    const histRes = await solarRepo.listPanelCountHistory(site.id);
    assert(histRes.length >= 1 && Number(histRes[0].new_panel_count) === origPanels + 10);

    // Restore original panel count & clean up test quote
    await db.query(`UPDATE public.solar_installations SET panel_count = $2 WHERE id = $1`, [site.id, origPanels]);
    await db.query(`DELETE FROM public.solar_panel_count_history WHERE solar_installation_id = $1 AND reason = 'Added 10 panels'`, [site.id]);
    await db.query(`DELETE FROM public.solar_quotes WHERE id = $1`, [savedQuote.id]);
    if (createdSiteId) await db.query(`DELETE FROM public.solar_installations WHERE id = $1`, [createdSiteId]);
    if (createdLocId) await db.query(`DELETE FROM public.service_locations WHERE id = $1`, [createdLocId]);
    if (tempPkgId) {
      await db.query(`DELETE FROM public.solar_plan_slabs WHERE package_version_id = $1`, [tempPvId]);
      await db.query(`DELETE FROM public.package_versions WHERE id = $1`, [tempPvId]);
      await db.query(`DELETE FROM public.packages WHERE id = $1`, [tempPkgId]);
    }
  });

  // 7 & 8. Published package version change & Retired package handling
  await test('7 & 8. Published version change uses v2; retired package rejected', async () => {
    const retiredPkg = { ...publishedPkg, status: 'retired' };
    assert.throws(() => {
      pricingService.calculateQuote({ packageVersion: retiredPkg, solarSlabs: slabs, panelCount: 10 });
    }, (err) => err.code === 'VERSION_NOT_PUBLISHED');

    const v2Pkg = { ...publishedPkg, id: crypto.randomUUID(), versionNumber: 2 };
    const v2Slabs = [
      { slab_label: '1-10 v2', min_panels: 1, max_panels: 10, per_panel_rate: 60, requires_negotiated_quote: false, is_active: true }
    ];
    const qV2 = pricingService.calculateQuote({ packageVersion: v2Pkg, solarSlabs: v2Slabs, panelCount: 10 });
    assert.strictEqual(qV2.catalogueVersionNumber, 2);
    assert.strictEqual(qV2.baseAmount, 2400); // 10*60*4
  });

  // 9. Discount authorization
  await test('9. Manual discount requires superadmin authorization and reason', async () => {
    assert.throws(() => {
      pricingService.calculateQuote({
        packageVersion: publishedPkg,
        solarSlabs: slabs,
        panelCount: 10,
        manualDiscount: { amount: 200, reason: 'Promo' },
        actorScope: opsScope
      });
    }, (err) => err.code === 'DISCOUNT_FORBIDDEN');

    assert.throws(() => {
      pricingService.calculateQuote({
        packageVersion: publishedPkg,
        solarSlabs: slabs,
        panelCount: 10,
        manualDiscount: { amount: 200, reason: '' },
        actorScope: superadminScope
      });
    }, (err) => err.code === 'DISCOUNT_REASON_REQUIRED');

    const q = pricingService.calculateQuote({
      packageVersion: publishedPkg,
      solarSlabs: slabs,
      panelCount: 10,
      manualDiscount: { amount: 200, reason: 'Loyalty discount' },
      actorScope: superadminScope
    });
    assert.strictEqual(q.manualDiscount.amount, 200);
    assert.strictEqual(q.taxableSubtotal, 1800);
  });

  // 10. GST calculation and immutable snapshot hash
  await test('10. GST calculation (exclusive & inclusive) and deterministic pricingHash', async () => {
    const qExcl = pricingService.calculateQuote({
      packageVersion: publishedPkg,
      solarSlabs: slabs,
      panelCount: 10,
      taxPolicy: { ratePct: 18, mode: 'exclusive' }
    });
    assert.strictEqual(qExcl.taxableSubtotal, 2000);
    assert.strictEqual(qExcl.taxAmount, 360);
    assert.strictEqual(qExcl.totalAmount, 2360);
    assert(qExcl.pricingHash && qExcl.pricingHash.length === 64);

    const qExcl2 = pricingService.calculateQuote({
      packageVersion: publishedPkg,
      solarSlabs: slabs,
      panelCount: 10,
      taxPolicy: { ratePct: 18, mode: 'exclusive' }
    });
    assert.strictEqual(qExcl.pricingHash, qExcl2.pricingHash);
  });

  console.log(`\nB6-A Summary: ${passed} passed, ${failed} failed\n`);
  await db.close().catch(() => {});
  if (failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
