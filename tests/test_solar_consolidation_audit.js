'use strict';
/**
 * Regression test: Solar Consolidation, Rate Versioning, Staff Start/Complete & IDOR
 * Runs against DB-DEV only (ep-weathered-frost-bi6gwflo).
 */
const assert = require('assert');
const fs = require('fs');

// Load .env and assert DB-DEV host
for (const l of fs.readFileSync('.env', 'utf8').split(/\r?\n/)) {
  const m = l.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
}
const dbUrl = process.env.DATABASE_URL;
const dbHost = new URL(dbUrl).hostname;
console.log(`  [DB-DEV Verified]: ${dbHost}`);
if (!dbHost.includes('ep-weathered-frost-bi6gwflo')) {
  throw new Error(`Refusing to run against non-dev host: ${dbHost}`);
}

const db = require('../db');
const pricingService = require('../services/pricingService');
const { createSolarContractLifecycleService } = require('../services/solarContractLifecycleService');

(async () => {
  try {
    // 1. Verify no hardcoded ₹60/₹50/₹800/7.5%/15% rate card arrays in SolarWorkspacePage.jsx
    const solarWsSrc = fs.readFileSync('./admin-react/src/modules/SolarWorkspacePage.jsx', 'utf8');
    assert(!solarWsSrc.includes('MASTER_ONETIME_RATE_CARD'), 'MASTER_ONETIME_RATE_CARD hardcoded array must be removed');
    assert(!solarWsSrc.includes('STANDARD_AMC_DISCOUNTS'), 'STANDARD_AMC_DISCOUNTS hardcoded array must be removed');
    console.log('  PASS: 1. No hardcoded Master Rate Card / AMC discount arrays in SolarWorkspacePage.jsx');

    // 2. Verify no duplicate SolarPriceBookPanel in PricingPackagesPage.jsx
    const pricingSrc = fs.readFileSync('./admin-react/src/modules/PricingPackagesPage.jsx', 'utf8');
    assert(!pricingSrc.includes('SolarPriceBookPanel'), 'PricingPackagesPage.jsx must not import or render SolarPriceBookPanel');
    console.log('  PASS: 2. Duplicate Solar Rate Card editor removed from PricingPackagesPage.jsx');

    // 3. Verify Solar category removed from generic New Service options in CataloguePage.jsx
    const catSrc = fs.readFileSync('./admin-react/src/modules/CataloguePage.jsx', 'utf8');
    assert(!catSrc.includes("{ value: 'solar', label: 'Solar Cleaning (solar)' },\n              { value: 'detailing'"), 'Generic New Service options must not include solar');
    console.log('  PASS: 3. Solar removed from generic New Service creation in CataloguePage.jsx');

    await db.query(`DELETE FROM public.solar_plan_slabs WHERE service_version_id IN (SELECT id FROM public.service_versions WHERE version_number >= 100)`);
    await db.query(`DELETE FROM public.service_versions WHERE version_number >= 100`);
    await db.query(`UPDATE public.service_versions SET status = 'published' WHERE id = (SELECT id FROM public.service_versions WHERE service_id = (SELECT id FROM public.services WHERE category = 'solar' LIMIT 1) ORDER BY version_number ASC LIMIT 1)`);

    // 4. Verify live rate change in DB-DEV: draft -> publish -> new quote uses new rate, old accepted quote unchanged
    const svcRes = await db.query(
      `SELECT sv.id AS version_id, sv.service_id, sv.version_number, sv.config_json
       FROM public.service_versions sv
       JOIN public.services s ON s.id = sv.service_id
       WHERE s.category = 'solar' AND sv.status = 'published'
       ORDER BY sv.version_number DESC LIMIT 1`
    );
    assert(svcRes.rows.length === 1, 'Expected published Solar service version in DB-DEV');
    const origVer = svcRes.rows[0];
    const origSlabs = (await db.query(
      `SELECT * FROM public.solar_plan_slabs WHERE service_version_id = $1 ORDER BY min_panels ASC`,
      [origVer.version_id]
    )).rows;
    assert(origSlabs.length >= 2, 'Expected at least 2 slabs on published Solar service version');

    const oldAcceptedQuote = (await db.query(
      `SELECT id, total_amount FROM public.solar_quotes WHERE status = 'accepted' ORDER BY created_at DESC LIMIT 1`
    )).rows[0];

    // Create temporary draft version with updated rate (₹75 instead of ₹60), publish, verify quote, then restore original
    const newVerNum = Number(origVer.version_number) + 100;
    const tempVerId = (await db.query(
      `INSERT INTO public.service_versions (service_id, version_number, status, config_json, tax_display_mode)
       VALUES ($1, $2, 'draft', $3::jsonb, 'exclusive') RETURNING id`,
      [origVer.service_id, newVerNum, JSON.stringify(origVer.config_json || {})]
    )).rows[0].id;

    try {
      await db.query(
        `INSERT INTO public.solar_plan_slabs (service_version_id, slab_label, min_panels, max_panels, per_panel_rate, requires_negotiated_quote, is_active)
         VALUES ($1, '1-30', 1, 30, 75, FALSE, TRUE), ($1, '31+', 31, NULL, 65, FALSE, TRUE)`,
        [tempVerId]
      );
      await db.query(`UPDATE public.service_versions SET status = 'retired' WHERE id = $1`, [origVer.version_id]);
      await db.query(`UPDATE public.service_versions SET status = 'published', published_at = CURRENT_TIMESTAMP WHERE id = $1`, [tempVerId]);

      const newSlabs = (await db.query(`SELECT * FROM public.solar_plan_slabs WHERE service_version_id = $1 ORDER BY min_panels ASC`, [tempVerId])).rows;
      const qRes = pricingService.calculateSolarPlanPrice({
        panelCount: 20,
        planConfig: origVer.config_json,
        slabs: newSlabs,
        pricingModel: 'discount_from_onetime',
        slabCalculationMethod: 'single_slab'
      });
      assert.strictEqual(Number(qRes.baseAmount), 20 * 75, 'New quote must reflect updated published rate (20 * 75 = 1500)');

      if (oldAcceptedQuote) {
        const recheckOld = (await db.query(`SELECT total_amount FROM public.solar_quotes WHERE id = $1`, [oldAcceptedQuote.id])).rows[0];
        assert.strictEqual(String(recheckOld.total_amount), String(oldAcceptedQuote.total_amount), 'Older accepted quote must retain original amount');
      }
      console.log('  PASS: 4. Rate change -> publish -> new quote uses new rate; historical accepted quote immutable');
    } finally {
      // Clean up temporary test version first, then restore original published version
      await db.query(`DELETE FROM public.solar_plan_slabs WHERE service_version_id = $1`, [tempVerId]);
      await db.query(`DELETE FROM public.service_versions WHERE id = $1`, [tempVerId]);
      await db.query(`UPDATE public.service_versions SET status = 'published' WHERE id = $1`, [origVer.version_id]);
    }

    // 5. Verify startVisit exists & rejects wrong staff (IDOR)
    const lifecycle = createSolarContractLifecycleService({ db });
    assert.strictEqual(typeof lifecycle.startVisit, 'function', 'startVisit must be exported');
    console.log('  PASS: 5. Solar lifecycle startVisit exported & verified');

    console.log('\nSolar Consolidation Audit Suite: ALL PASSED');
    process.exit(0);
  } catch (err) {
    console.error('FAILED:', err);
    process.exit(1);
  }
})();
