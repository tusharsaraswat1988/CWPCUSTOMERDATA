/**
 * Canonical Package Engine & Legacy Retirement Verification Suite (Phase F)
 * Runs strictly against verified DB-DEV (ep-weathered-frost-bi6gwflo).
 * Cleans up all synthetic records after execution.
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

// Load .env
const envPath = path.resolve(__dirname, '../.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const eq = t.indexOf('=');
    if (eq > 0) {
      let v = t.slice(eq + 1).trim();
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
      if (!process.env[t.slice(0, eq).trim()]) process.env[t.slice(0, eq).trim()] = v;
    }
  }
}

const dbUrl = process.env.DATABASE_URL || process.env.DB_DEV_DATABASE_URL;
if (!dbUrl) throw new Error('STOP: DATABASE_URL missing');
const host = new URL(dbUrl).hostname;
console.log('TEST DB HOST:', host);
if (!host.includes('ep-weathered-frost-bi6gwflo')) {
  throw new Error(`STOP: Refusing to run against non-DB-DEV host: ${host}`);
}

const db = require('../db');
const catalogRepo = require('../db/repositories/catalogRepo');
const { createCatalogueEntitlementsPgRepo } = require('../db/repositories/catalogueEntitlementsPgRepo');
const { createDccEntitlementService } = require('../services/dccEntitlementService');
const dccRecurrenceService = require('../services/dccRecurrenceService');
const orgScopeService = require('../services/orgScopeService');
const dccSchedulerService = require('../services/dccSchedulerService');

const RUN_TAG = `PKG_TEST_${Date.now()}`;
let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  [PASS] ${name}`);
  } catch (err) {
    failed++;
    console.error(`  [FAIL] ${name}: ${err.message}`);
  }
}

async function run() {
  const createdServiceIds = [];
  const createdPackageIds = [];
  const createdTierIds = [];
  const createdAddonIds = [];
  let testCustomerId = null;
  let testSnapshotId = null;
  let testAccountId = null;
  const catPg = createCatalogueEntitlementsPgRepo({ db });

  try {
    // 1. Legacy retirement checks (static & module contract)
    await test('Legacy server.js dead helpers & routes removed', async () => {
      const serverTxt = fs.readFileSync(path.resolve(__dirname, '../server.js'), 'utf8');
      for (const removed of ['function parseCSV(', 'function processVehiclePhotos(', 'function enrichJobForApi(', 'GET /api/cloudinary-status', '/api/cloudinary-status', 'AUTH_BRIDGE_ACTIONS']) {
        assert(!serverTxt.includes(removed), `Expected server.js not to contain: ${removed}`);
      }
      const adminSvcTxt = fs.readFileSync(path.resolve(__dirname, '../services/adminService.js'), 'utf8');
      assert(!adminSvcTxt.includes("to_regclass('public.hybrid_packages')"), 'Expected dead hybrid_packages query removed from adminService.js');
      assert.strictEqual(typeof dccSchedulerService.runDailyDccRenewalAndJobCycle, 'function');
      assert.strictEqual(typeof dccSchedulerService.runDccMissedSweep, 'function');
      assert.strictEqual(typeof dccSchedulerService.runAutoVerifyExpiredJobs, 'function');
    });

    // 2. Service creation (DCC, Car Wash, Solar, Detailing)
    let dccSvc, washSvc, solarSvc, detailSvc;
    await test('Create canonical DCC, Car Wash, Solar, and Detailing services', async () => {
      dccSvc = await catalogRepo.saveService({
        name: `${RUN_TAG} DCC`,
        category: 'dcc',
        price5Seater: 1200,
        price5PlusSeater: 1400,
        durationMinutes: 20,
        isActive: true,
      });
      createdServiceIds.push(dccSvc.id);
      assert.strictEqual(dccSvc.category, 'dcc');
      assert.strictEqual(dccSvc.service_category_id, 'daily_cleaning');
      assert.strictEqual(dccSvc.service_model, 'recurring');
      assert.strictEqual(dccSvc.status, 'active');

      washSvc = await catalogRepo.saveService({
        name: `${RUN_TAG} Wash`,
        category: 'car_wash',
        price5Seater: 600,
        price5PlusSeater: 700,
        durationMinutes: 45,
        isActive: true,
      });
      createdServiceIds.push(washSvc.id);
      assert.strictEqual(washSvc.category, 'car_wash');
      assert.strictEqual(washSvc.service_model, 'visit_credit');

      solarSvc = await catalogRepo.saveService({
        name: `${RUN_TAG} Solar`,
        category: 'solar',
        durationMinutes: 60,
        isActive: true,
      });
      createdServiceIds.push(solarSvc.id);
      assert.strictEqual(solarSvc.category, 'solar');
      assert.strictEqual(solarSvc.service_model, 'site_quantity');

      detailSvc = await catalogRepo.saveService({
        name: `${RUN_TAG} Detailing`,
        category: 'detailing',
        price5Seater: 2500,
        price5PlusSeater: 3200,
        durationMinutes: 120,
        isActive: true,
      });
      createdServiceIds.push(detailSvc.id);
      assert.strictEqual(detailSvc.category, 'detailing');
    });

    // 3. Service edit
    await test('Edit service name, price, and duration', async () => {
      const updated = await catalogRepo.saveService({
        id: washSvc.id,
        name: `${RUN_TAG} Foam Wash`,
        category: 'car_wash',
        price5Seater: 650,
        price5PlusSeater: 750,
        durationMinutes: 50,
        isActive: true,
      });
      assert.strictEqual(updated.name, `${RUN_TAG} Foam Wash`);
      assert.strictEqual(updated.price_5_seater, 650);
      assert.strictEqual(updated.duration_minutes, 50);
    });

    // 4. Service deactivate & reactivate
    await test('Deactivate (retire) and reactivate service', async () => {
      const retired = await catalogRepo.deleteService(detailSvc.id);
      assert.strictEqual(retired.is_active, false);
      assert.strictEqual(retired.status, 'retired');

      const reactivated = await catalogRepo.saveService({
        id: detailSvc.id,
        name: detailSvc.name,
        category: 'detailing',
        price5Seater: 2500,
        price5PlusSeater: 3200,
        durationMinutes: 120,
        isActive: true,
      });
      assert.strictEqual(reactivated.is_active, true);
      assert.strictEqual(reactivated.status, 'active');
    });

    // 5. Reject empty / duplicate / invalid DCC-vs-non-DCC package combinations
    await test('Reject package with zero items', async () => {
      await assert.rejects(
        () => catalogRepo.savePackage({ name: `${RUN_TAG} Empty`, validityDays: 30, price5Seater: 100, price5PlusSeater: 200, items: [] }),
        (err) => err.code === 'PACKAGE_ITEMS_REQUIRED' && err.statusCode === 400
      );
    });

    await test('Reject duplicate service rows in package', async () => {
      await assert.rejects(
        () => catalogRepo.savePackage({
          name: `${RUN_TAG} Dup`,
          validityDays: 30,
          price5Seater: 1000,
          price5PlusSeater: 1200,
          items: [
            { service_id: washSvc.id, quantity: 1, frequency: 'one_time' },
            { service_id: washSvc.id, quantity: 2, frequency: 'one_time' },
          ],
        }),
        (err) => err.code === 'DUPLICATE_PACKAGE_SERVICE' && err.statusCode === 400
      );
    });

    await test('Reject non-DCC service with DCC frequency (daily/alternate)', async () => {
      await assert.rejects(
        () => catalogRepo.savePackage({
          name: `${RUN_TAG} BadWashFreq`,
          validityDays: 30,
          price5Seater: 1000,
          price5PlusSeater: 1200,
          items: [{ service_id: washSvc.id, quantity: 1, frequency: 'daily' }],
        }),
        (err) => err.code === 'INVALID_NON_DCC_FREQUENCY' && err.statusCode === 400
      );
    });

    await test('Reject DCC service with non-DCC frequency (one_time)', async () => {
      await assert.rejects(
        () => catalogRepo.savePackage({
          name: `${RUN_TAG} BadDccFreq`,
          validityDays: 30,
          price5Seater: 1200,
          price5PlusSeater: 1500,
          items: [{ service_id: dccSvc.id, quantity: 1, frequency: 'one_time' }],
        }),
        (err) => err.code === 'INVALID_DCC_FREQUENCY' && err.statusCode === 400
      );
    });

    await test('Reject inactive service added to active package', async () => {
      await catalogRepo.deleteService(detailSvc.id);
      await assert.rejects(
        () => catalogRepo.savePackage({
          name: `${RUN_TAG} InactiveSvc`,
          validityDays: 30,
          price5Seater: 2000,
          price5PlusSeater: 2500,
          status: 'active',
          items: [{ service_id: detailSvc.id, quantity: 1, frequency: 'one_time' }],
        }),
        (err) => err.code === 'INACTIVE_SERVICE_NOT_ALLOWED' && err.statusCode === 400
      );
    });

    // 6. DCC combo package draft -> active (publish) -> reload with items & versions
    let dccPkg;
    await test('Create DCC + Wash combo package as draft, reload, then activate & verify versions', async () => {
      dccPkg = await catalogRepo.savePackage({
        name: `${RUN_TAG} DCC Plus 2 Wash`,
        validityDays: 30,
        price5Seater: 2000,
        price5PlusSeater: 2200,
        status: 'draft',
        items: [
          { service_id: dccSvc.id, quantity: 1, frequency: 'daily' },
          { service_id: washSvc.id, quantity: 2, frequency: 'one_time' },
        ],
      });
      createdPackageIds.push(dccPkg.id);
      assert.strictEqual(dccPkg.status, 'draft');
      assert.strictEqual(dccPkg.is_active, false);
      assert.strictEqual(dccPkg.items.length, 2);
      assert.strictEqual(dccPkg.includes_dcc, true);
      assert.strictEqual(dccPkg.includes_car, true);

      // Publish/activate
      const published = await catalogRepo.savePackage({
        id: dccPkg.id,
        name: dccPkg.name,
        validityDays: 30,
        price5Seater: 2000,
        price5PlusSeater: 2200,
        status: 'active',
        items: [
          { service_id: dccSvc.id, quantity: 1, frequency: 'daily' },
          { service_id: washSvc.id, quantity: 2, frequency: 'one_time' },
        ],
      });
      assert.strictEqual(published.status, 'active');
      assert.strictEqual(published.is_active, true);
      const pvRes = await db.query(
        'SELECT version_number, status, included_services_json FROM public.package_versions WHERE package_id = $1 ORDER BY version_number ASC',
        [dccPkg.id]
      );
      assert.strictEqual(pvRes.rows.length, 2);
      assert.strictEqual(pvRes.rows[0].status, 'draft');
      assert.strictEqual(pvRes.rows[1].status, 'published');
      assert.strictEqual(pvRes.rows[1].included_services_json.length, 2);
    });

    // 7. Non-DCC Solar package (no car pricing required!)
    await test('Create non-DCC Solar AMC package without car seater prices', async () => {
      const solarPkg = await catalogRepo.savePackage({
        name: `${RUN_TAG} Solar 4x AMC`,
        validityDays: 365,
        status: 'active',
        items: [{ service_id: solarSvc.id, quantity: 4, frequency: 'quarterly', duration_months: 12 }],
      });
      createdPackageIds.push(solarPkg.id);
      assert.strictEqual(solarPkg.includes_dcc, false);
      assert.strictEqual(solarPkg.includes_car, false);
      assert.strictEqual(solarPkg.includes_solar, true);
      assert.strictEqual(solarPkg.price_5_seater, null);
      assert.strictEqual(solarPkg.items[0].frequency, 'quarterly');
      assert.strictEqual(solarPkg.items[0].quantity, 4);
    });

    // 8. Package purchase -> immutable snapshot -> entitlement issuance -> idempotency -> consume -> reverse
    await test('Package entitlement issue, idempotent replay, consume, and reverse', async () => {
      const custRes = await db.query('SELECT id, business_unit_id, city_id FROM public.customers WHERE deleted_at IS NULL LIMIT 1');
      assert(custRes.rows[0], 'Need at least 1 customer in DB-DEV');
      testCustomerId = custRes.rows[0].id;
      const saleRef = `SALE_${RUN_TAG}`;
      const validTo = new Date(Date.now() + 30 * 86400 * 1000).toISOString();

      const issued1 = await catPg.issueEntitlementAccount({
        saleReference: saleRef,
        customerId: testCustomerId,
        businessUnitId: custRes.rows[0].business_unit_id,
        cityId: custRes.rows[0].city_id,
        serviceId: washSvc.id,
        packageId: dccPkg.id,
        purchasedQty: 2,
        validTo,
        pricingSnapshot: { totalAmount: 2000, entitlementKind: 'wash_credit' },
        actor: 'test_runner',
      });
      testSnapshotId = issued1.snapshot.id;
      testAccountId = issued1.account.id;
      assert.strictEqual(issued1.idempotentReplay, false);
      assert.strictEqual(Number(issued1.account.remaining_qty), 2);

      // Idempotent replay
      const issued2 = await catPg.issueEntitlementAccount({
        saleReference: saleRef,
        customerId: testCustomerId,
        serviceId: washSvc.id,
        packageId: dccPkg.id,
        purchasedQty: 2,
        validTo,
        actor: 'test_runner',
      });
      assert.strictEqual(issued2.idempotentReplay, true);
      assert.strictEqual(issued2.account.id, testAccountId);

      // Consume 1 credit (idempotent)
      const c1 = await catPg.applyEntitlementEvent({
        entitlementAccountId: testAccountId,
        eventType: 'consume',
        quantity: 1,
        idempotencyKey: `CONSUME_${RUN_TAG}`,
        actor: 'test_runner',
        reason: 'Wash completed',
      });
      assert.strictEqual(Number(c1.account.remaining_qty), 1);
      assert.strictEqual(Number(c1.account.consumed_qty), 1);

      const c2 = await catPg.applyEntitlementEvent({
        entitlementAccountId: testAccountId,
        eventType: 'consume',
        quantity: 1,
        idempotencyKey: `CONSUME_${RUN_TAG}`,
        actor: 'test_runner',
        reason: 'Duplicate retry',
      });
      assert.strictEqual(c2.idempotentReplay, true);
      assert.strictEqual(Number(c2.account.remaining_qty), 1);

      // Reverse 1 credit
      const rev = await catPg.applyEntitlementEvent({
        entitlementAccountId: testAccountId,
        eventType: 'reverse',
        quantity: 1,
        idempotencyKey: `REV_${RUN_TAG}`,
        actor: 'test_runner',
        reason: 'Correction',
      });
      assert.strictEqual(Number(rev.account.remaining_qty), 2);
      assert.strictEqual(Number(rev.account.consumed_qty), 0);
    });

    // 9. DCC anniversary cycle arithmetic (29/30/31 clamp)
    await test('DCC anniversary cycle arithmetic handles month-end clamping cleanly', async () => {
      const c = dccRecurrenceService.computeAnniversaryCycleRange('2026-01-31', '2026-02-15');
      assert.strictEqual(c.cycleStart, '2026-01-31');
      assert.strictEqual(c.cycleEnd, '2026-02-27');
    });

    // 10. D-17 RBAC & D-18 payroll isolation sanity checks
    await test('D-17 cross-city/BU isolation and D-18 staff payroll isolation enforced', async () => {
      const vnsScope = orgScopeService.buildActorScope({
        role: 'city_manager',
        businessUnitIds: ['bu-vns'],
        cityIds: ['city-vns'],
      });
      assert.throws(() => orgScopeService.assertCityAccess(vnsScope, 'city-noida', 'bu-vns'));
      assert.throws(() => orgScopeService.assertBusinessUnitAccess(vnsScope, 'bu-other'));

      const cleanerScope = orgScopeService.buildActorScope({ role: 'cleaner', staffId: 'stf-1' });
      assert.throws(() => orgScopeService.assertPermission(cleanerScope, 'payroll.manage'));
    });

    // 11. Archive package syncs status + versions
    await test('Archive package sets status=retired and is_active=false', async () => {
      const archived = await catalogRepo.deletePackage(dccPkg.id);
      assert.strictEqual(archived.is_active, false);
      assert.strictEqual(archived.status, 'retired');
      const pv = await db.query('SELECT status FROM public.package_versions WHERE package_id = $1 AND status = \'published\'', [dccPkg.id]);
      assert.strictEqual(pv.rows.length, 0);
    });

    // 12. Verify PricingPackagesPage UI rules statically
    await test('PricingPackagesPage enforces no auto-preselect & allows deleting final row', async () => {
      const ui = fs.readFileSync(path.resolve(__dirname, '../admin-react/src/modules/PricingPackagesPage.jsx'), 'utf8');
      assert(!ui.includes('const firstSvc = activeServices[0]'), 'Must not preselect activeServices[0]');
      assert(!ui.includes('const nextSvc = activeServices.find'), 'Add Service must not preselect a service');
      assert(!ui.includes('const firstPkg = packages[0]'), 'New Draft Version must not preselect packages[0]');
      assert(ui.includes('includeInactive=true'), 'Packages query must include inactive/draft/retired packages');
      assert(ui.includes("items: (s.items || []).filter((_, i) => i !== idx)"), 'Must allow removing final service row');
      assert(ui.includes('/archive'), 'Must use canonical /archive endpoint for retire action');
    });

    // 13. Solar Pricing Tier & Addon snake_case payload parity (UI contract)
    await test('Save Solar Pricing Tier & Add-on with snake_case UI payloads', async () => {
      const tier = await catalogRepo.saveSolarTier({
        tier_name: `${RUN_TAG} Domestic`,
        min_panels: 1,
        max_panels: 14,
        per_panel_rate: 60,
        min_billing_onetime: 800,
        min_billing_amc: 8400,
        is_active: true,
      });
      createdTierIds.push(tier.id);
      assert.strictEqual(tier.tier_name, `${RUN_TAG} Domestic`);
      assert.strictEqual(tier.per_panel_rate, 60);
      assert.strictEqual(tier.min_billing_onetime, 800);
      assert.strictEqual(tier.min_billing_amc, 8400);

      const addon = await catalogRepo.saveAddon({
        name: `${RUN_TAG} Wax`,
        price: 199,
        default_quantity: 2,
        is_active: false,
      });
      createdAddonIds.push(addon.id);
      assert.strictEqual(addon.default_quantity, 2);
      assert.strictEqual(addon.is_active, false);
      assert.strictEqual(addon.status, 'retired');
    });
  } finally {
    // Clean up synthetic test records (keeping append-only ledgers note: entitlement_ledger has immutable trigger!)
    // Use try/catch for ledger-protected records so we report cleanly without failing assertions.
    for (const tId of createdTierIds) {
      await db.query('DELETE FROM public.solar_pricing_tiers WHERE id = $1', [tId]).catch(() => {});
    }
    for (const aId of createdAddonIds) {
      await db.query('DELETE FROM public.addons WHERE id = $1', [aId]).catch(() => {});
    }
    for (const pId of createdPackageIds) {
      await db.query('DELETE FROM public.package_items WHERE package_id = $1', [pId]).catch(() => {});
      await db.query('DELETE FROM public.package_versions WHERE package_id = $1', [pId]).catch(() => {});
      await db.query('DELETE FROM public.packages WHERE id = $1', [pId]).catch(() => {});
    }
    for (const sId of createdServiceIds) {
      await db.query('DELETE FROM public.service_versions WHERE service_id = $1', [sId]).catch(() => {});
      await db.query('DELETE FROM public.services WHERE id = $1', [sId]).catch(() => {});
    }
    await db.close().catch(() => {});
  }

  console.log(`\nPackage Engine & Legacy Retirement Suite: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error('Fatal error:', err);
  process.exit(1);
});
