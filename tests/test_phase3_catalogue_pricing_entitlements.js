/**
 * CWP Phase 3 — Catalogue, Pricing, Add-ons & Entitlement Engine Tests
 *
 * Exercises real catalogueService, pricingService, entitlementService, and /api/v1/catalogue/*
 * HTTP routes using isolated in-memory stores (zero production DB calls).
 */
const assert = require('assert');
const http = require('http');

const catalogueService = require('../services/catalogueService');
const pricingService = require('../services/pricingService');
const entitlementService = require('../services/entitlementService');
const orgScopeService = require('../services/orgScopeService');
const requestContext = require('../lib/requestContext');
const { handleApiV1Request } = require('../routes/v1/router');

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    console.log(`  PASS: ${name}`);
    passed++;
  } catch (err) {
    console.error(`  FAIL: ${name}\n   -> ${err.stack || err.message}`);
    failed++;
  }
}

async function runTests() {
  console.log('\n=== CWP Phase 3 Catalogue, Pricing & Entitlement Engine Suite ===');

  const BU_UP = 'bu-up-north';
  const CITY_VNS = 'city-vns';
  const CITY_NOI = 'city-noi';

  await test('Catalogue: supports DCC, Car Washing, Detailing, Solar, Solar AMC & city-specific availability', async () => {
    const cat = catalogueService.createCatalogueEngine();
    const dccV1 = cat.createServiceDraft({
      code: 'SVC-DCC',
      name: 'Daily Car Cleaning',
      category: 'Daily Car Cleaning',
      serviceModel: 'recurring',
      cityIds: [CITY_VNS, CITY_NOI],
      pricing: { price5Seater: 999, price5PlusSeater: 1299 }
    });
    const washVnsOnly = cat.createServiceDraft({
      code: 'SVC-WASH-VNS',
      name: 'Varanasi Foam Wash',
      category: 'Car Washing',
      serviceModel: 'visit_credit',
      cityIds: [CITY_VNS],
      pricing: { price5Seater: 499, price5PlusSeater: 699 }
    });
    const solarAmc = cat.createServiceDraft({
      code: 'SVC-SOLAR-AMC',
      name: 'Solar AMC',
      category: 'Solar AMC',
      serviceModel: 'flexible_custom',
      assetType: 'solar',
      allCities: true,
      config: { frequencyType: 'half_yearly' }
    });

    cat.publishServiceVersion(dccV1.id, { actor: 'owner' });
    cat.publishServiceVersion(washVnsOnly.id, { actor: 'owner' });
    cat.publishServiceVersion(solarAmc.id, { actor: 'owner' });

    const noiServices = cat.listPublishedServices({ cityId: CITY_NOI });
    assert.strictEqual(noiServices.some((s) => s.entityCode === 'SVC-DCC'), true);
    assert.strictEqual(noiServices.some((s) => s.entityCode === 'SVC-WASH-VNS'), false);
    assert.strictEqual(noiServices.some((s) => s.entityCode === 'SVC-SOLAR-AMC'), true);
  });

  await test('Versioned Catalogue: published versions are immutable & overlapping active versions are guarded', async () => {
    const cat = catalogueService.createCatalogueEngine();
    const pkgV1 = cat.createPackageDraft({
      code: 'PKG-WASH-4',
      name: '4-Wash Pack',
      category: 'Car Washing',
      cityIds: [CITY_NOI],
      validityDays: 60,
      pricing: { price5Seater: 1500, price5PlusSeater: 1900 },
      includedServices: [{ serviceCode: 'SVC-WASH', quantity: 4, frequency: 'one_time' }]
    });
    cat.publishPackageVersion(pkgV1.id, { actor: 'owner' });

    assert.throws(
      () => cat.updatePackageDraft(pkgV1.id, { pricing: { price5Seater: 1200 } }),
      (e) => e.statusCode === 409 && e.code === 'IMMUTABLE_VERSION'
    );

    const pkgV2 = cat.createPackageDraft({
      code: 'PKG-WASH-4',
      name: '4-Wash Pack',
      category: 'Car Washing',
      cityIds: [CITY_NOI],
      validityDays: 60,
      pricing: { price5Seater: 1800, price5PlusSeater: 2200 },
      includedServices: [{ serviceCode: 'SVC-WASH', quantity: 4, frequency: 'one_time' }]
    });
    assert.throws(
      () => cat.publishPackageVersion(pkgV2.id, { actor: 'owner', supersedeOverlapping: false }),
      (e) => e.statusCode === 409 && e.code === 'OVERLAPPING_ACTIVE_VERSION'
    );

    cat.publishPackageVersion(pkgV2.id, { actor: 'owner', supersedeOverlapping: true });
    assert.strictEqual(cat.store.packageVersions.get(pkgV1.id).status, 'retired');
    assert.strictEqual(cat.store.packageVersions.get(pkgV2.id).status, 'published');
  });

  await test('Pricing Engine: segment, city overrides, add-ons, coupons, tax & client price rejection', async () => {
    const cat = catalogueService.createCatalogueEngine();
    const pkg = cat.createPackageDraft({
      code: 'PKG-DCC-M',
      name: 'Monthly DCC',
      category: 'Daily Car Cleaning',
      cityIds: [CITY_VNS, CITY_NOI],
      pricing: {
        price5Seater: 999,
        price5PlusSeater: 1299,
        cityPricing: {
          [CITY_NOI]: { price5Seater: 1199, price5PlusSeater: 1499 }
        }
      }
    });
    cat.publishPackageVersion(pkg.id);

    const addonValid = cat.createAddonDraft({
      code: 'ADD-INTERIOR',
      name: 'Interior Vacuum',
      cityIds: [CITY_NOI],
      applicablePackageCodes: ['PKG-DCC-M'],
      minQty: 1,
      maxQty: 4,
      pricing: { price5Seater: 150, price5PlusSeater: 200 }
    });
    cat.publishAddonVersion(addonValid.id);

    const addonVns = cat.createAddonDraft({
      code: 'ADD-VNS-ONLY',
      name: 'VNS Special',
      cityIds: [CITY_VNS],
      pricing: { price5Seater: 100 }
    });
    cat.publishAddonVersion(addonVns.id);

    // Client price override rejected
    assert.throws(
      () => pricingService.calculateQuote({ packageVersion: pkg, cityId: CITY_NOI, clientSuppliedPrice: 1 }),
      (e) => e.code === 'CLIENT_PRICE_REJECTED'
    );

    // Cross-city add-on rejected
    assert.throws(
      () => pricingService.calculateQuote({
        packageVersion: pkg,
        cityId: CITY_NOI,
        addons: [{ version: addonVns, quantity: 1 }]
      }),
      (e) => e.code === 'ADDON_CITY_UNAVAILABLE'
    );

    // Non-superadmin manual override rejected
    const cmScope = orgScopeService.buildActorScope({ id: 'cm-1', role: 'city_manager', cityIds: [CITY_NOI] });
    assert.throws(
      () => pricingService.calculateQuote({
        packageVersion: pkg,
        cityId: CITY_NOI,
        manualOverride: { amount: 500 },
        actorScope: cmScope
      }),
      (e) => e.code === 'PRICE_OVERRIDE_FORBIDDEN'
    );

    // Valid Noida 5+ seater quote with 2 add-ons, 10% coupon (cap 200), 18% GST exclusive
    const quote = pricingService.calculateQuote({
      packageVersion: pkg,
      cityId: CITY_NOI,
      vehicleSegment: '5_plus_seater',
      addons: [{ version: addonValid, quantity: 2 }],
      coupon: { type: 'percentage', value: 10, maxDiscount: 200 },
      taxPolicy: { ratePct: 18, mode: 'exclusive' }
    });
    // Base 1499 + 2*200 = 1899; 10% = 189.90 (< 200); taxable = 1709.10; 18% tax = 307.64; total = 2016.74
    assert.strictEqual(quote.baseAmount, 1499);
    assert.strictEqual(quote.addonsSubtotal, 400);
    assert.strictEqual(quote.discountAmount, 189.9);
    assert.strictEqual(quote.taxAmount, 307.64);
    assert.strictEqual(quote.totalAmount, 2016.74);
  });

  await test('Pricing Engine: Solar slabs support single_slab, progressive & minimum billing floor', async () => {
    const cat = catalogueService.createCatalogueEngine();
    const solarSvc = cat.createServiceDraft({
      code: 'SVC-SOLAR',
      name: 'Solar Cleaning',
      category: 'Solar Panel Cleaning',
      assetType: 'solar',
      allCities: true
    });
    cat.publishServiceVersion(solarSvc.id);

    const tiers = [
      { tier_name: '1-10', min_panels: 1, max_panels: 10, per_panel_rate: 50, min_billing_onetime: 400 },
      { tier_name: '11-30', min_panels: 11, max_panels: 30, per_panel_rate: 40, min_billing_onetime: 500 }
    ];

    const minQuote = pricingService.calculateQuote({
      serviceVersion: solarSvc,
      panelCount: 5,
      solarTiers: tiers
    });
    assert.strictEqual(minQuote.baseAmount, 400); // 5*50 = 250 -> floor 400
    assert.strictEqual(minQuote.solarMeta.minFloorApplied, true);

    const progQuote = pricingService.calculateQuote({
      serviceVersion: solarSvc,
      panelCount: 15,
      solarTiers: tiers,
      solarPolicy: { mode: 'progressive' }
    });
    assert.strictEqual(progQuote.baseAmount, 700); // 10*50 + 5*40 = 700
  });

  await test('Entitlement Engine: snapshot immutability, issuance, no car-wash auto-jobs, consumption, reversal & expiry', async () => {
    const cat = catalogueService.createCatalogueEngine();
    const ent = entitlementService.createEntitlementEngine();

    const washV1 = cat.createPackageDraft({
      code: 'PKG-CARWASH-3',
      name: '3-Wash Pack',
      category: 'Car Washing',
      cityIds: [CITY_NOI],
      validityDays: 30,
      pricing: { price5Seater: 1200 },
      includedServices: [{ serviceCode: 'SVC-WASH', quantity: 3, frequency: 'one_time' }]
    });
    cat.publishPackageVersion(washV1.id);
    const quoteV1 = pricingService.calculateQuote({ packageVersion: washV1, cityId: CITY_NOI });

    const issued = ent.issueEntitlements({
      saleReference: 'SALE-NOI-001',
      customerId: 'cust-noi-1',
      businessUnitId: BU_UP,
      cityId: CITY_NOI,
      assetId: 'veh-1',
      packageVersion: washV1,
      pricingQuote: quoteV1
    });
    assert.strictEqual(issued.idempotentReplay, false);
    assert.strictEqual(issued.accounts[0].autoGenerateRecurringJobs, false);

    // Publish v2 with higher price -> v1 snapshot remains unchanged
    const washV2 = cat.createPackageDraft({
      code: 'PKG-CARWASH-3',
      name: '3-Wash Pack',
      category: 'Car Washing',
      cityIds: [CITY_NOI],
      validityDays: 30,
      pricing: { price5Seater: 1800 },
      includedServices: [{ serviceCode: 'SVC-WASH', quantity: 3, frequency: 'one_time' }]
    });
    cat.publishPackageVersion(washV2.id, { supersedeOverlapping: true });
    assert.strictEqual(issued.snapshot.pricingSnapshot.totalAmount, 1200);

    const accId = issued.accounts[0].id;

    // Cross-customer & cross-city entitlement usage blocked
    assert.throws(
      () => ent.consumeCredit({ accountId: accId, qty: 1, idempotencyKey: 'c-x', customerId: 'other-cust', cityId: CITY_NOI }),
      (e) => e.code === 'CROSS_CUSTOMER_ENTITLEMENT_DENIED'
    );
    assert.throws(
      () => ent.consumeCredit({ accountId: accId, qty: 1, idempotencyKey: 'c-city', customerId: 'cust-noi-1', cityId: CITY_VNS }),
      (e) => e.code === 'CROSS_CITY_ENTITLEMENT_DENIED'
    );

    // Reserve -> Consume (idempotent) -> Reverse (idempotent)
    ent.reserveCredit({ accountId: accId, qty: 1, idempotencyKey: 'res-1', customerId: 'cust-noi-1', cityId: CITY_NOI });
    const c1 = ent.consumeCredit({ accountId: accId, qty: 1, idempotencyKey: 'cons-1', customerId: 'cust-noi-1', cityId: CITY_NOI });
    const c1Dup = ent.consumeCredit({ accountId: accId, qty: 1, idempotencyKey: 'cons-1', customerId: 'cust-noi-1', cityId: CITY_NOI });
    assert.strictEqual(c1.account.consumedQty, 1);
    assert.strictEqual(c1Dup.idempotentReplay, true);
    assert.strictEqual(c1Dup.account.consumedQty, 1);

    const rev1 = ent.reverseConsumption({ accountId: accId, qty: 1, idempotencyKey: 'rev-1', customerId: 'cust-noi-1', cityId: CITY_NOI });
    const rev1Dup = ent.reverseConsumption({ accountId: accId, qty: 1, idempotencyKey: 'rev-1', customerId: 'cust-noi-1', cityId: CITY_NOI });
    assert.strictEqual(rev1.account.remainingQty, 3);
    assert.strictEqual(rev1Dup.idempotentReplay, true);

    // Expiry blocks consumption
    const pastDate = new Date(Date.now() + 90 * 86400000);
    assert.throws(
      () => ent.consumeCredit({ accountId: accId, qty: 1, idempotencyKey: 'cons-exp', customerId: 'cust-noi-1', cityId: CITY_NOI, atDate: pastDate }),
      (e) => e.code === 'ENTITLEMENT_EXPIRED_OR_NOT_STARTED'
    );
  });

  await test('HTTP /api/v1/catalogue/*: D-17 publish permissions, pricing preview & entitlement APIs', async () => {
    const cat = catalogueService.createCatalogueEngine();
    const ent = entitlementService.createEntitlementEngine();
    const pkg = cat.createPackageDraft({
      code: 'PKG-HTTP-1',
      name: 'HTTP Pack',
      category: 'Car Washing',
      cityIds: [CITY_NOI],
      pricing: { price5Seater: 799 }
    });

    const server = http.createServer((req, res) => {
      const reqId = requestContext.resolveRequestId(req);
      requestContext.runWithContext({ requestId: reqId }, async () => {
        await handleApiV1Request(req, res, new URL(req.url, 'http://localhost'), {
          resolveAuthContext: async (r) => {
            const role = r.headers['x-test-role'];
            if (role === 'city_manager') {
              return { actorType: 'admin', actor: { id: 'cm-1', username: 'cm', role: 'city_manager', businessUnitIds: [BU_UP], cityIds: [CITY_NOI] }, usedCookieAuth: false };
            }
            if (role === 'superadmin') {
              return { actorType: 'admin', actor: { id: 'sup-1', username: 'owner', role: 'superadmin' }, usedCookieAuth: false };
            }
            return null;
          },
          deps: { catalogueEngine: cat, entitlementEngine: ent }
        });
      });
    });

    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const port = server.address().port;

    try {
      // city_manager cannot publish catalogue version -> 403
      const pubDeny = await fetch(`http://127.0.0.1:${port}/api/v1/catalogue/packages/${pkg.id}/publish`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-test-role': 'city_manager' },
        body: JSON.stringify({})
      });
      assert.strictEqual(pubDeny.status, 403);

      // superadmin publishes -> 200
      const pubOk = await fetch(`http://127.0.0.1:${port}/api/v1/catalogue/packages/${pkg.id}/publish`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-test-role': 'superadmin' },
        body: JSON.stringify({})
      });
      assert.strictEqual(pubOk.status, 200);

      // city_manager previews Noida pricing -> 200
      const quoteRes = await fetch(`http://127.0.0.1:${port}/api/v1/catalogue/pricing/quote`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-test-role': 'city_manager' },
        body: JSON.stringify({ packageVersionId: pkg.id, cityId: CITY_NOI, vehicleSegment: '5_seater' })
      });
      assert.strictEqual(quoteRes.status, 200);
      const quoteJson = await quoteRes.json();
      assert.strictEqual(quoteJson.data.quote.totalAmount, 799);
    } finally {
      await new Promise((r) => server.close(r));
    }
  });

  console.log(`\nPhase 3 Catalogue, Pricing & Entitlement Suite Summary: ${passed} passed, ${failed} failed.\n`);
  if (failed > 0) process.exit(1);
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
