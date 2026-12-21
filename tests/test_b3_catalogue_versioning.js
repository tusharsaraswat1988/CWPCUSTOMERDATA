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

  await test('3. DB-DEV migration 069 state: exclusive everywhere, 8 package_versions, 2 draft service_versions, legacy tiers intact', async () => {
    const envPath = path.resolve(__dirname, '..', '.env');
    if (fs.existsSync(envPath)) {
      for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
        const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
        if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
      }
    }
    const dbUrl = process.env.DB_DEV_DATABASE_URL_UNPOOLED || process.env.DB_DEV_DATABASE_URL;
    const host = new URL(dbUrl).hostname;
    assert(host.includes('ep-mute-breeze-bi93y919'), 'Must run against DB-DEV');

    const pool = new Pool({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
    try {
      const r = await pool.query(`
        SELECT
          (SELECT COUNT(*)::int FROM public.package_versions) AS pv_cnt,
          (SELECT COUNT(*)::int FROM public.package_versions WHERE tax_display_mode <> 'exclusive') AS pv_non_excl,
          (SELECT COUNT(*)::int FROM public.service_versions WHERE status = 'draft') AS sv_drafts,
          (SELECT COUNT(*)::int FROM public.service_versions WHERE tax_display_mode <> 'exclusive') AS sv_non_excl,
          (SELECT COUNT(*)::int FROM public.addon_versions WHERE tax_display_mode <> 'exclusive') AS av_non_excl,
          (SELECT COUNT(*)::int FROM public.solar_pricing_tiers WHERE is_active = TRUE) AS legacy_tiers
      `);
      const row = r.rows[0];
      assert.ok(row.pv_cnt >= 8);
      assert.strictEqual(row.pv_non_excl, 0);
      assert.strictEqual(row.sv_drafts, 2);
      assert.strictEqual(row.sv_non_excl, 0);
      assert.strictEqual(row.av_non_excl, 0);
      assert.strictEqual(row.legacy_tiers, 3, 'Legacy solar_pricing_tiers must NOT be retired in B3');

      // Test soft-archive inside rollback transaction
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const pkgId = (await client.query('SELECT id FROM public.packages LIMIT 1')).rows[0].id;
        const catalogRepo = require('../db/repositories/catalogRepo');
        const archived = await catalogRepo.deletePackage(pkgId, client);
        assert.strictEqual(archived.is_active, false);
        assert.ok(archived.archived_at, 'archived_at must be set instead of hard DELETE');
        await client.query('ROLLBACK');
      } finally {
        client.release();
      }

      // Test add-on cap enforced from backfilled package_versions (DCC + 1 Wash -> max 1 add-on unit)
      const { createCatalogueEntitlementsPgRepo } = require('../db/repositories/catalogueEntitlementsPgRepo');
      const catPg = createCatalogueEntitlementsPgRepo({ db: pool });
      const dcc1WashPkg = (await pool.query(
        `SELECT pv.id FROM public.package_versions pv
         JOIN public.packages p ON p.id = pv.package_id
         WHERE p.name ILIKE '%Daily Car Cleaning + 1 Wash%' AND pv.status = 'published'
         LIMIT 1`
      )).rows[0];
      const addonVer = (await pool.query(
        `SELECT id FROM public.addon_versions WHERE status = 'published' LIMIT 1`
      )).rows[0];
      if (dcc1WashPkg && addonVer) {
        const loaded = await catPg.loadQuoteCatalogueEntities({
          packageVersionId: dcc1WashPkg.id,
          addons: [{ addonVersionId: addonVer.id, quantity: 2 }]
        });
        assert.throws(
          () => pricingService.calculateQuote({
            packageVersion: loaded.packageVersion,
            addons: loaded.addons
          }),
          (err) => err.code === 'ADDON_CAP_EXCEEDED'
        );
      }
    } finally {
      await pool.end();
    }
  });

  console.log(`\nB3 Suite Summary: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
})();
