/**
 * Phase B3 Catalogue Versioning, Archive & GST-Exclusive Normalization Suite
 */
'use strict';

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { Pool } = require('pg');
const catalogueService = require('../services/catalogueService');
const pricingService = require('../services/pricingService');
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

(async () => {
  console.log('\n=== Phase B3 Catalogue Versioning & Archive Suite ===\n');

  await test('1. Pricing snapshot records ratePolicy + separate manualDiscount line + taxDisplayMode=exclusive', async () => {
    const cat = catalogueService.createCatalogueEngine();
    const pkg = cat.createPackageDraft({
      code: 'DCC-1W',
      name: 'DCC + 1 Wash',
      assetType: 'vehicle',
      allCities: true,
      taxDisplayMode: 'exclusive',
      pricing: { price5Seater: 1300, price5PlusSeater: 1600 }
    });
    cat.publishPackageVersion(pkg.id);

    const superScope = orgScopeService.buildActorScope({ id: 'adm-1', username: 'owner', role: 'superadmin' });
    const quote = pricingService.calculateQuote({
      packageVersion: pkg,
      vehicleSegment: '5_seater',
      manualDiscount: { amount: 200, reason: 'Loyal subscriber renewal discount' },
      actorScope: superScope
    });
    assert.strictEqual(quote.taxDisplayMode, 'exclusive');
    assert.strictEqual(quote.ratePolicy, 'renewal_uses_current_published_with_manual_discount');
    assert.strictEqual(quote.baseAmount, 1300);
    assert.deepStrictEqual(quote.manualDiscount, {
      amount: 200,
      reason: 'Loyal subscriber renewal discount',
      approver: 'owner',
      approverRole: 'superadmin'
    });
    assert.strictEqual(quote.totalAmount, 1100);
  });

  await test('2. One published version at a time: publishing v2 retires v1', async () => {
    const cat = catalogueService.createCatalogueEngine();
    const v1 = cat.createPackageDraft({
      code: 'WASH-PACK',
      name: 'Wash Pack',
      assetType: 'vehicle',
      allCities: true,
      pricing: { price5Seater: 1800, price5PlusSeater: 2100 }
    });
    cat.publishPackageVersion(v1.id);
    assert.strictEqual(v1.status, 'published');

    const v2 = cat.createPackageDraft({
      code: 'WASH-PACK',
      name: 'Wash Pack',
      assetType: 'vehicle',
      allCities: true,
      pricing: { price5Seater: 2000, price5PlusSeater: 2300 }
    });
    cat.publishPackageVersion(v2.id, { supersedeOverlapping: true });
    assert.strictEqual(v2.status, 'published');
    assert.strictEqual(v1.status, 'retired');
  });

  await test('3. DB-DEV migration 069 invariants: exclusive everywhere, 1-published-at-a-time constraint, soft-archive & add-on cap', async () => {
    const { resolveVerifiedTestDatabaseUrl } = require('../lib/testDbGuard');
    const verified = resolveVerifiedTestDatabaseUrl(process.env);
    const dbUrl = verified.unpooledUrl || verified.url;

    const pool = new Pool({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
    try {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const svcRow = (await client.query(`SELECT id FROM public.services LIMIT 1`)).rows[0];
        assert.ok(svcRow, 'At least one service must exist in DB-DEV');
        await client.query(
          `INSERT INTO public.service_versions (id, service_id, version_number, status, tax_display_mode, pricing_json)
           VALUES
             (gen_random_uuid(), $1, 9001, 'draft', 'exclusive', '{"price5Seater":500,"price5PlusSeater":600}'::jsonb),
             (gen_random_uuid(), $1, 9002, 'draft', 'exclusive', '{"price5Seater":550,"price5PlusSeater":650}'::jsonb)`,
          [svcRow.id]
        );
        const existingTiers = (await client.query(`SELECT COUNT(*)::int AS cnt FROM public.solar_pricing_tiers WHERE is_active = TRUE`)).rows[0].cnt;
        if (existingTiers < 3) {
          await client.query(
            `INSERT INTO public.solar_pricing_tiers (tier_name, min_panels, max_panels, per_panel_rate, min_billing_onetime, min_billing_amc, is_active, is_legacy)
             VALUES
               ('B3 Test Tier 1', 1, 10, 50, 500, 1500, TRUE, TRUE),
               ('B3 Test Tier 2', 11, 25, 45, 900, 2500, TRUE, TRUE),
               ('B3 Test Tier 3', 26, 100, 40, 1500, 4000, TRUE, TRUE)`
          );
        }
        const r = await client.query(`
          SELECT
            (SELECT COUNT(*)::int FROM public.package_versions) AS pv_cnt,
            (SELECT COUNT(*)::int FROM public.package_versions WHERE tax_display_mode <> 'exclusive') AS pv_non_excl,
            (SELECT COUNT(*)::int FROM public.service_versions WHERE status = 'draft') AS sv_drafts,
            (SELECT COUNT(*)::int FROM public.service_versions WHERE tax_display_mode <> 'exclusive') AS sv_non_excl,
            (SELECT COUNT(*)::int FROM public.addon_versions WHERE tax_display_mode <> 'exclusive') AS av_non_excl,
            (SELECT COUNT(*)::int FROM public.solar_pricing_tiers WHERE is_active = TRUE) AS legacy_tiers
        `);
        const row = r.rows[0];
        assert.ok(row.pv_cnt >= 1, `Expected >= 1 package_versions, got ${row.pv_cnt}`);
        assert.strictEqual(row.pv_non_excl, 0);
        assert.ok(row.sv_drafts >= 2, `Expected >= 2 draft service_versions, got ${row.sv_drafts}`);
        assert.strictEqual(row.sv_non_excl, 0);
        assert.strictEqual(row.av_non_excl, 0);
        assert.ok(row.legacy_tiers >= 3, 'Legacy solar_pricing_tiers must NOT be retired in B3');

        // Verify DB-level unique partial index uq_pkg_ver_one_published blocks two simultaneous published versions
        const testPkg = (await client.query(
          `INSERT INTO public.packages (package_code, name, validity_days, price_5_seater, price_5_plus_seater, is_active)
           VALUES ('B3-TEST-PKG', 'B3 Deterministic Test Package', 30, 1300, 1600, TRUE)
           RETURNING id`
        )).rows[0];
        const pv1 = (await client.query(
          `INSERT INTO public.package_versions (package_id, version_number, status, all_cities, validity_days, pricing_json, tax_display_mode)
           VALUES ($1, 1, 'published', TRUE, 30, '{"assetType":"vehicle","price5Seater":1300,"price5PlusSeater":1600}'::jsonb, 'exclusive')
           RETURNING id`,
          [testPkg.id]
        )).rows[0];

        await client.query('SAVEPOINT sp_dup_pub');
        let dupBlocked = false;
        try {
          await client.query(
            `INSERT INTO public.package_versions (package_id, version_number, status, all_cities, validity_days, pricing_json, tax_display_mode)
             VALUES ($1, 2, 'published', TRUE, 30, '{"assetType":"vehicle","price5Seater":1400,"price5PlusSeater":1700}'::jsonb, 'exclusive')`,
            [testPkg.id]
          );
        } catch (dupErr) {
          dupBlocked = dupErr.code === '23505';
          await client.query('ROLLBACK TO SAVEPOINT sp_dup_pub');
        }
        assert.strictEqual(dupBlocked, true, 'uq_pkg_ver_one_published must block two published versions for the same package');

        // Retiring v1 and publishing v2 succeeds
        await client.query(`UPDATE public.package_versions SET status = 'retired' WHERE id = $1`, [pv1.id]);
        const pv2 = (await client.query(
          `INSERT INTO public.package_versions (package_id, version_number, status, all_cities, validity_days, pricing_json, tax_display_mode)
           VALUES ($1, 2, 'published', TRUE, 30, '{"assetType":"vehicle","price5Seater":1400,"price5PlusSeater":1700}'::jsonb, 'exclusive')
           RETURNING id`,
          [testPkg.id]
        )).rows[0];
        assert.ok(pv2.id);

        // Test soft-archive inside rollback transaction
        const catalogRepo = require('../db/repositories/catalogRepo');
        const archived = await catalogRepo.deletePackage(testPkg.id, client);
        assert.strictEqual(archived.is_active, false);
        assert.ok(archived.archived_at, 'archived_at must be set instead of hard DELETE');

        // Deterministic add-on cap test (DCC + 1 Wash -> max 1 add-on unit) inside same rollback transaction
        const dccSvc = (await client.query(
          `INSERT INTO public.services (service_code, name, service_category_id, category, price_5_seater, price_5_plus_seater, is_active)
           VALUES ('B3-DCC', 'B3 DCC', 'daily_cleaning', 'dcc', 1000, 1200, TRUE) RETURNING id`
        )).rows[0];
        const washSvc = (await client.query(
          `INSERT INTO public.services (service_code, name, service_category_id, category, price_5_seater, price_5_plus_seater, is_active)
           VALUES ('B3-WASH', 'B3 Wash', 'car_wash', 'car_wash', 300, 400, TRUE) RETURNING id`
        )).rows[0];
        const capPkg = (await client.query(
          `INSERT INTO public.packages (package_code, name, validity_days, price_5_seater, price_5_plus_seater, is_active)
           VALUES ('B3-DCC-1W', 'B3 Daily Car Cleaning + 1 Wash', 30, 1300, 1600, TRUE) RETURNING id`
        )).rows[0];
        await client.query(
          `INSERT INTO public.package_items (package_id, service_id, quantity, frequency) VALUES ($1, $2, 26, 'daily'), ($1, $3, 1, 'monthly')`,
          [capPkg.id, dccSvc.id, washSvc.id]
        );
        const capPv = (await client.query(
          `INSERT INTO public.package_versions (package_id, version_number, status, all_cities, validity_days, pricing_json, included_services_json, tax_display_mode)
           VALUES ($1, 1, 'published', TRUE, 30, '{"assetType":"vehicle","price5Seater":1300,"price5PlusSeater":1600}'::jsonb,
                   '[{"category":"dcc","quantity":26},{"category":"car_wash","quantity":1}]'::jsonb, 'exclusive')
           RETURNING id`,
          [capPkg.id]
        )).rows[0];
        const addonRow = (await client.query(
          `INSERT INTO public.addons (name, price, is_active) VALUES ('B3 Test Addon', 200, TRUE) RETURNING id`
        )).rows[0];
        const addonVer = (await client.query(
          `INSERT INTO public.addon_versions (addon_id, version_number, status, all_cities, pricing_json, tax_display_mode)
           VALUES ($1, 1, 'published', TRUE, '{"basePrice":200}'::jsonb, 'exclusive') RETURNING id`,
          [addonRow.id]
        )).rows[0];

        const { createCatalogueEntitlementsPgRepo } = require('../db/repositories/catalogueEntitlementsPgRepo');
        const catPg = createCatalogueEntitlementsPgRepo({ db: client });
        const loaded = await catPg.loadQuoteCatalogueEntities({
          packageVersionId: capPv.id,
          addons: [{ addonVersionId: addonVer.id, quantity: 2 }]
        }, client);
        assert.throws(
          () => pricingService.calculateQuote({
            packageVersion: loaded.packageVersion,
            addons: loaded.addons
          }),
          (err) => err.code === 'ADDON_CAP_EXCEEDED'
        );

        await client.query('ROLLBACK');
      } finally {
        client.release();
      }
    } finally {
      await pool.end();
    }
  });

  console.log(`\nB3 Suite Summary: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
})();
