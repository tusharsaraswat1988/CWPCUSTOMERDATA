/**
 * =========================================================================
 * QA TEST SUITE: CANONICAL PACKAGES, VERSIONED CATALOGUE & ENTITLEMENTS
 * CWP Customer Data App — CWPCUSTOMERDATA
 *
 * Verifies:
 * 1. Canonical PostgreSQL schema & constraints (purchase_snapshots, entitlement_accounts, entitlement_ledger)
 * 2. Canonical Catalogue Engine (versioned Services & Packages: draft -> published -> retired, city scope)
 * 3. Entitlement Issuance (immutable purchase snapshot + accounts with remaining = purchased)
 * 4. Mathematical invariant: remaining = purchased + adjusted - reserved - consumed - expired - refunded
 * 5. Reserve -> Consume multi-unit workflow with idempotency
 * 6. Automatic transition to 'exhausted' status upon 0 remaining balance
 * 7. Strict rejection of over-redemption (exceeding available balance)
 * 8. Strict rejection of consumption on cancelled or expired entitlement accounts
 * 9. Append-only ledger audit trail & compensating reversal
 * 10. Multi-service decoupling from DCC subscriptions / contracts / jobs
 * 11. Canonical /api/v1/catalogue/* endpoints & D-17 RBAC/session protection
 * 12. Admin React UI integration (PricingPackagesPage, EntitlementAssignDialog, CustomersPage)
 * 13. Frontend React controller hooks & API client integration
 *
 * SAFETY GUARANTEE:
 * Operates in isolated test mode (NODE_ENV=test) with zero writes to production DB.
 * =========================================================================
 */
'use strict';

process.env.NODE_ENV = 'test';

const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { Readable } = require('stream');

const catalogueService = require('../services/catalogueService');
const entitlementService = require('../services/entitlementService');
const orgScopeService = require('../services/orgScopeService');
const { handleApiV1Request } = require('../routes/v1/router');

function pass(testName) {
  console.log(`  PASS: ${testName}`);
}

function fail(testName, err) {
  console.error(`  FAIL: ${testName}`, err);
  throw err;
}

async function callV1({ method, reqPath, body = null, actor = null, deps = {} }) {
  const payload = body !== null ? JSON.stringify(body) : '';
  const req = Readable.from(payload ? [Buffer.from(payload)] : []);
  req.method = method;
  req.url = reqPath;
  req.headers = { host: 'localhost', 'content-type': 'application/json' };

  let statusCode = 200;
  let rawBody = '';
  const res = {
    statusCode: 200,
    headers: {},
    setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
    writeHead(code, hdrs = {}) {
      statusCode = code;
      this.statusCode = code;
      for (const [k, v] of Object.entries(hdrs)) this.headers[k.toLowerCase()] = v;
    },
    end(chunk) { if (chunk) rawBody += chunk.toString(); },
  };

  await handleApiV1Request(req, res, new URL(reqPath, 'http://localhost'), {
    resolveAuthContext: async () => (actor ? { actorType: actor.actorType || 'admin', actor, scope: orgScopeService.buildActorScope(actor), usedCookieAuth: false } : null),
    deps,
  });

  return { statusCode, json: rawBody ? JSON.parse(rawBody) : null };
}

async function runTestSuite() {
  console.log('===============================================================');
  console.log('CWP CANONICAL PACKAGES & ENTITLEMENTS QA TEST SUITE');
  console.log('===============================================================\n');

  let passedCount = 0;

  // --------------------------------------------------------------------------
  // SECTION 1: Canonical Schema & Constraints Integrity
  // --------------------------------------------------------------------------
  console.log('--- SECTION 1: Canonical Schema & Entitlement Constraints ---');
  try {
    const baselineSql = fs.readFileSync(path.join(__dirname, '..', 'migrations', '000_baseline.sql'), 'utf8');
    const mig052Sql = fs.readFileSync(path.join(__dirname, '..', 'migrations', '052_phase3_catalogue_pricing_entitlements.sql'), 'utf8');

    assert.ok(baselineSql.includes('CREATE TABLE IF NOT EXISTS public."purchase_snapshots"'), 'Baseline defines public.purchase_snapshots');
    assert.ok(baselineSql.includes('CREATE TABLE IF NOT EXISTS public."entitlement_accounts"'), 'Baseline defines public.entitlement_accounts');
    assert.ok(baselineSql.includes('CREATE TABLE IF NOT EXISTS public."entitlement_ledger"'), 'Baseline defines public.entitlement_ledger');
    assert.ok(baselineSql.includes('chk_entitlement_ledger_balance'), 'Enforces canonical remaining_qty mathematical invariant');
    assert.ok(baselineSql.includes('entitlement_accounts_consumed_qty_check'), 'Enforces consumed_qty >= 0');
    assert.ok(baselineSql.includes('entitlement_accounts_remaining_qty_check'), 'Enforces remaining_qty >= 0');
    assert.ok(baselineSql.includes('entitlement_accounts_reserved_qty_check'), 'Enforces reserved_qty >= 0');
    assert.ok(baselineSql.includes('addon_credit'), 'Supports canonical addon_credit entitlement kind');
    assert.ok(mig052Sql.includes('chk_entitlement_balance'), 'Migration 052 defines canonical balance check');

    pass('1.1 Canonical schema & entitlement ledger mathematical invariants verified');
    passedCount++;
  } catch (err) {
    fail('1.1 Canonical schema check failed', err);
  }

  // --------------------------------------------------------------------------
  // SECTION 2: Canonical Versioned Catalogue & Package Lifecycle
  // --------------------------------------------------------------------------
  console.log('\n--- SECTION 2: Versioned Catalogue & Package Definitions ---');
  const cat = catalogueService.createCatalogueEngine();
  const VARANASI_CITY = '11111111-1111-4111-8111-111111111111';
  const NOIDA_CITY = '22222222-2222-4222-8222-222222222222';
  let washPkgVer = null;
  let solarPkgVer = null;

  try {
    const washSvcDraft = cat.createServiceDraft({
      code: 'CAR_WASH_5S',
      name: 'Foam Car Wash (5-Seater)',
      category: 'Car Washing',
      serviceModel: 'visit_credit',
      assetType: 'vehicle',
      cityIds: [VARANASI_CITY],
      pricing: { '5_seater': 600, '5_plus_seater': 700 },
    });
    cat.publishServiceVersion(washSvcDraft.id, { actor: 'superadmin' });

    const pkgDraft = cat.createPackageDraft({
      code: 'WASH_SUB_4_5',
      name: 'Wash Subscription (4 Washes / 6 Months) - 5 Seater',
      category: 'Car Washing',
      serviceModel: 'visit_credit',
      assetType: 'vehicle',
      cityIds: [VARANASI_CITY],
      validityDays: 180,
      pricing: { '5_seater': 1800, '5_plus_seater': 2100 },
      includedServices: [{ serviceCode: 'CAR_WASH_5S', quantity: 4, frequency: 'one_time' }],
    });
    washPkgVer = cat.publishPackageVersion(pkgDraft.id, { actor: 'superadmin' });
    assert.strictEqual(washPkgVer.status, 'published');

    // Published version must be immutable
    assert.throws(
      () => cat.updatePackageDraft(washPkgVer.id, { validityDays: 90 }),
      (e) => e.code === 'IMMUTABLE_VERSION' && e.statusCode === 409
    );

    // City scoping check: Varanasi package is not listed for Noida
    assert.strictEqual(cat.listPublishedPackages({ cityId: VARANASI_CITY }).length, 1);
    assert.strictEqual(cat.listPublishedPackages({ cityId: NOIDA_CITY }).length, 0);

    const solarDraft = cat.createPackageDraft({
      code: 'SOLAR_SUB_6',
      name: '6 Month Solar Subscription (6 Visits)',
      category: 'Solar Panel Cleaning',
      serviceModel: 'site_quantity',
      assetType: 'solar',
      allCities: true,
      validityDays: 180,
      pricing: { min_visit_charge: 800 },
      includedServices: [{ serviceCode: 'SOLAR_CLEAN', quantity: 6, frequency: 'monthly' }],
    });
    solarPkgVer = cat.publishPackageVersion(solarDraft.id, { actor: 'superadmin' });

    pass('2.1 Versioned Catalogue enforces immutability and multi-city scope isolation');
    passedCount++;
  } catch (err) {
    fail('2.1 Catalogue test failed', err);
  }

  // --------------------------------------------------------------------------
  // SECTION 3: Entitlement Issuance & Idempotency
  // --------------------------------------------------------------------------
  console.log('\n--- SECTION 3: Entitlement Issuance & Balance Initialization ---');
  const ent = entitlementService.createEntitlementEngine();
  const custId = 'cust-qa-001';
  let washAcc = null;
  let solarAcc = null;

  try {
    const issued = ent.issueEntitlements({
      saleReference: 'BOOKING:QA-001',
      customerId: custId,
      businessUnitId: 'bu-vns',
      cityId: VARANASI_CITY,
      assetId: 'veh-qa-001',
      assetType: 'vehicle',
      packageVersion: washPkgVer,
      pricingQuote: { totalAmount: 1800, currency: 'INR' },
      actor: 'admin_qa',
    });
    assert.strictEqual(issued.idempotentReplay, false);
    assert.strictEqual(issued.accounts.length, 1);
    washAcc = issued.accounts[0];
    assert.strictEqual(washAcc.purchasedQty, 4);
    assert.strictEqual(washAcc.consumedQty, 0);
    assert.strictEqual(washAcc.reservedQty, 0);
    assert.strictEqual(washAcc.remainingQty, 4);
    assert.strictEqual(washAcc.status, 'active');
    assert.strictEqual(Object.isFrozen(issued.snapshot), true);

    // Idempotent replay on same saleReference must not duplicate accounts
    const replay = ent.issueEntitlements({
      saleReference: 'BOOKING:QA-001',
      customerId: custId,
      businessUnitId: 'bu-vns',
      cityId: VARANASI_CITY,
      packageVersion: washPkgVer,
      pricingQuote: { totalAmount: 1800, currency: 'INR' },
      actor: 'admin_qa',
    });
    assert.strictEqual(replay.idempotentReplay, true);
    assert.strictEqual(replay.accounts[0].id, washAcc.id);

    pass('3.1 Immutable purchase snapshot & entitlement account initialized idempotently (4 = 4 - 0)');
    passedCount++;
  } catch (err) {
    fail('3.1 Entitlement issuance failed', err);
  }

  // --------------------------------------------------------------------------
  // SECTION 4: Single-Unit Consumption & Invariant Verification
  // --------------------------------------------------------------------------
  console.log('\n--- SECTION 4: Single-Unit Consumption & Balance Invariant ---');
  try {
    const res1 = ent.consumeCredit({
      accountId: washAcc.id,
      qty: 1,
      idempotencyKey: 'consume:qa-001:1',
      customerId: custId,
      workOccurrenceId: 'job-qa-1',
      actor: 'cleaner_sunil',
    });
    assert.strictEqual(res1.idempotentReplay, false);
    assert.strictEqual(res1.account.purchasedQty, 4);
    assert.strictEqual(res1.account.consumedQty, 1);
    assert.strictEqual(res1.account.remainingQty, 3);
    assert.strictEqual(res1.entry.balanceAfter, 3);
    assert.strictEqual(res1.account.status, 'active');

    // Duplicate retry with same idempotencyKey must NOT double-consume
    const dup = ent.consumeCredit({
      accountId: washAcc.id,
      qty: 1,
      idempotencyKey: 'consume:qa-001:1',
      customerId: custId,
      actor: 'cleaner_sunil',
    });
    assert.strictEqual(dup.idempotentReplay, true);
    assert.strictEqual(dup.account.remainingQty, 3);

    pass('4.1 Single-unit consumption idempotent & maintains invariant (4 - 1 = 3)');
    passedCount++;
  } catch (err) {
    fail('4.1 Single-unit consumption failed', err);
  }

  // --------------------------------------------------------------------------
  // SECTION 5: Multi-Unit Reserve -> Consume Workflow
  // --------------------------------------------------------------------------
  console.log('\n--- SECTION 5: Multi-Unit Reserve & Consumption ---');
  try {
    const reserved = ent.reserveCredit({
      accountId: washAcc.id,
      qty: 2,
      idempotencyKey: 'reserve:qa-001:2',
      customerId: custId,
      workOccurrenceId: 'job-qa-2',
      actor: 'admin_qa',
    });
    assert.strictEqual(reserved.account.reservedQty, 2);
    assert.strictEqual(reserved.account.remainingQty, 1);

    const consumed = ent.consumeCredit({
      accountId: washAcc.id,
      qty: 2,
      idempotencyKey: 'consume:qa-001:2',
      customerId: custId,
      workOccurrenceId: 'job-qa-2',
      actor: 'admin_qa',
    });
    assert.strictEqual(consumed.account.reservedQty, 0);
    assert.strictEqual(consumed.account.consumedQty, 3);
    assert.strictEqual(consumed.account.remainingQty, 1);
    assert.strictEqual(consumed.account.status, 'active');

    pass('5.1 Multi-unit reserve -> consume updates balance cleanly: 3 - 2 = 1 remaining');
    passedCount++;
  } catch (err) {
    fail('5.1 Multi-unit reserve/consume failed', err);
  }

  // --------------------------------------------------------------------------
  // SECTION 6: Exhaustion State (Reaching 0 Balance)
  // --------------------------------------------------------------------------
  console.log('\n--- SECTION 6: Entitlement Exhaustion upon 0 Balance ---');
  try {
    const finalRes = ent.consumeCredit({
      accountId: washAcc.id,
      qty: 1,
      idempotencyKey: 'consume:qa-001:3',
      customerId: custId,
      workOccurrenceId: 'job-qa-3',
      actor: 'cleaner_sunil',
    });
    assert.strictEqual(finalRes.account.consumedQty, 4);
    assert.strictEqual(finalRes.account.remainingQty, 0);
    assert.strictEqual(finalRes.account.status, 'exhausted');

    pass('6.1 Account transitions to "exhausted" when remaining reaches 0');
    passedCount++;
  } catch (err) {
    fail('6.1 Exhaustion test failed', err);
  }

  // --------------------------------------------------------------------------
  // SECTION 7: Strict Prevention of Over-Redemption
  // --------------------------------------------------------------------------
  console.log('\n--- SECTION 7: Over-Redemption Prevention (Critical Safety Guard) ---');
  try {
    assert.throws(
      () => ent.consumeCredit({
        accountId: washAcc.id,
        qty: 1,
        idempotencyKey: 'consume:qa-001:over',
        customerId: custId,
        actor: 'attacker',
      }),
      (e) => e.statusCode === 409 && (e.code === 'ENTITLEMENT_NOT_ACTIVE' || e.code === 'INSUFFICIENT_CREDITS')
    );

    const accounts = ent.getCustomerEntitlements(custId);
    const checked = accounts.find((a) => a.id === washAcc.id);
    assert.strictEqual(checked.remainingQty, 0);
    assert.strictEqual(checked.consumedQty, 4);

    pass('7.1 Over-redemption strictly prevented; balance remains non-negative');
    passedCount++;
  } catch (err) {
    fail('7.1 Over-redemption guard failed', err);
  }

  // --------------------------------------------------------------------------
  // SECTION 8: Cancellation & Expiry Guards
  // --------------------------------------------------------------------------
  console.log('\n--- SECTION 8: Cancellation & Expiry Guards ---');
  try {
    const solarIssued = ent.issueEntitlements({
      saleReference: 'BOOKING:QA-002',
      customerId: custId,
      businessUnitId: 'bu-vns',
      cityId: VARANASI_CITY,
      assetId: 'solar-qa-001',
      assetType: 'solar',
      packageVersion: solarPkgVer,
      pricingQuote: { totalAmount: 4800, currency: 'INR' },
      actor: 'admin_qa',
    });
    solarAcc = solarIssued.accounts[0];
    assert.strictEqual(solarAcc.remainingQty, 6);

    const cancelled = ent.cancelEntitlement({
      accountId: solarAcc.id,
      qty: 1,
      idempotencyKey: 'cancel:qa-002',
      customerId: custId,
      actor: 'admin_qa',
      reason: 'Customer shifted residence',
    });
    assert.strictEqual(cancelled.account.status, 'cancelled');
    assert.strictEqual(cancelled.account.remainingQty, 0);

    assert.throws(
      () => ent.consumeCredit({
        accountId: solarAcc.id,
        qty: 1,
        idempotencyKey: 'consume:qa-002:after-cancel',
        customerId: custId,
        actor: 'admin_qa',
      }),
      (e) => e.code === 'ENTITLEMENT_NOT_ACTIVE' && e.statusCode === 409
    );

    const expiredIssued = ent.issueEntitlements({
      saleReference: 'BOOKING:QA-003-EXP',
      customerId: custId,
      businessUnitId: 'bu-vns',
      cityId: VARANASI_CITY,
      packageVersion: { ...washPkgVer, validityDays: 1, includedServices: [{ serviceCode: 'CAR_WASH_5S', quantity: 1, frequency: 'one_time' }] },
      pricingQuote: { totalAmount: 600 },
      validFrom: '2025-01-01T00:00:00.000Z',
      actor: 'admin_qa',
    });
    assert.throws(
      () => ent.consumeCredit({
        accountId: expiredIssued.accounts[0].id,
        qty: 1,
        idempotencyKey: 'consume:qa-003:expired',
        customerId: custId,
        actor: 'admin_qa',
      }),
      (e) => e.code === 'ENTITLEMENT_EXPIRED_OR_NOT_STARTED' && e.statusCode === 409
    );

    pass('8.1 Cancelled and expired entitlements safely reject consumption attempts');
    passedCount++;
  } catch (err) {
    fail('8.1 Cancellation & expiry test failed', err);
  }

  // --------------------------------------------------------------------------
  // SECTION 9: Append-Only Ledger Audit Trail & Compensating Reversal
  // --------------------------------------------------------------------------
  console.log('\n--- SECTION 9: Append-Only Ledger Audit Trail & Reversal ---');
  try {
    const rev = ent.reverseConsumption({
      accountId: washAcc.id,
      qty: 1,
      idempotencyKey: 'reverse:qa-001:3',
      customerId: custId,
      reason: 'Job reopened after QA check',
      actor: 'admin_qa',
    });
    assert.strictEqual(rev.account.consumedQty, 3);
    assert.strictEqual(rev.account.remainingQty, 1);
    assert.strictEqual(rev.account.status, 'active');

    const history = ent.getEntitlementLedger(washAcc.id);
    assert.ok(Array.isArray(history) && history.length === 6, `Expected 6 ledger events, got ${history.length}`);
    assert.strictEqual(history[0].eventType, 'issue');
    assert.strictEqual(history[5].eventType, 'reverse');
    assert.strictEqual(history[5].balanceAfter, 1);

    pass('9.1 Append-only entitlement ledger preserves full history and compensating reversal');
    passedCount++;
  } catch (err) {
    fail('9.1 Audit history test failed', err);
  }

  // --------------------------------------------------------------------------
  // SECTION 10: Multi-Service Decoupling Invariant
  // --------------------------------------------------------------------------
  console.log('\n--- SECTION 10: Multi-Service Decoupling Invariant ---');
  try {
    const entSvcCode = fs.readFileSync(path.join(__dirname, '..', 'services', 'entitlementService.js'), 'utf8');
    const entRepoCode = fs.readFileSync(path.join(__dirname, '..', 'db', 'repositories', 'catalogueEntitlementsPgRepo.js'), 'utf8');
    assert.ok(!entSvcCode.includes('stopCustomerService'), 'entitlementService does not invoke legacy stopCustomerService');
    assert.ok(!entRepoCode.includes('DELETE FROM public.contracts'), 'catalogueEntitlementsPgRepo never deletes contracts');
    assert.ok(!entRepoCode.includes('DELETE FROM public.dcc_daily_jobs'), 'catalogueEntitlementsPgRepo never deletes DCC daily jobs');

    pass('10.1 Multi-service decoupling preserved: entitlements never delete unrelated DCC contracts or jobs');
    passedCount++;
  } catch (err) {
    fail('10.1 Multi-service decoupling test failed', err);
  }

  // --------------------------------------------------------------------------
  // SECTION 11: Canonical /api/v1/catalogue/* API & D-17 RBAC Protection
  // --------------------------------------------------------------------------
  console.log('\n--- SECTION 11: Canonical /api/v1/catalogue/* APIs & RBAC ---');
  try {
    const superAdmin = { id: 'adm-1', username: 'owner', role: 'superadmin', actorType: 'admin' };
    const cleaner = { id: 'stf-1', staffId: 'stf-1', staffCode: 'STF01', role: 'cleaner', actorType: 'staff', businessUnitIds: ['bu-vns'] };
    const unauth = await callV1({ method: 'GET', reqPath: '/api/v1/catalogue/packages', deps: { catalogueEngine: cat, entitlementEngine: ent } });
    assert.strictEqual(unauth.statusCode, 401, 'Unauthenticated /api/v1/catalogue/packages must return 401');

    const cleanerIssue = await callV1({
      method: 'POST',
      reqPath: '/api/v1/catalogue/entitlements/issue',
      body: { saleReference: 'DENY-1', customerId: custId, packageVersionId: washPkgVer.id, pricingQuote: { totalAmount: 1800 } },
      actor: cleaner,
      deps: { catalogueEngine: cat, entitlementEngine: ent },
    });
    assert.strictEqual(cleanerIssue.statusCode, 403, 'Cleaner must be blocked from issuing entitlements (403)');

    const issueRes = await callV1({
      method: 'POST',
      reqPath: '/api/v1/catalogue/entitlements/issue',
      body: {
        saleReference: 'BOOKING:V1-HTTP-01',
        customerId: 'cust-http-1',
        businessUnitId: 'bu-vns',
        cityId: VARANASI_CITY,
        packageVersionId: washPkgVer.id,
        pricingQuote: { totalAmount: 1800 },
      },
      actor: superAdmin,
      deps: { catalogueEngine: cat, entitlementEngine: ent },
    });
    assert.strictEqual(issueRes.statusCode, 201);
    const httpAccId = issueRes.json.data.accounts[0].id;

    const consumeRes = await callV1({
      method: 'POST',
      reqPath: `/api/v1/catalogue/entitlements/${httpAccId}/consume`,
      body: { qty: 1, idempotencyKey: 'http-consume-1', customerId: 'cust-http-1', businessUnitId: 'bu-vns', cityId: VARANASI_CITY },
      actor: superAdmin,
      deps: { catalogueEngine: cat, entitlementEngine: ent },
    });
    assert.strictEqual(consumeRes.statusCode, 200);
    assert.strictEqual(consumeRes.json.data.account.remainingQty, 3);

    const ledgerRes = await callV1({
      method: 'GET',
      reqPath: `/api/v1/catalogue/entitlements/${httpAccId}/ledger`,
      actor: superAdmin,
      deps: { catalogueEngine: cat, entitlementEngine: ent },
    });
    assert.strictEqual(ledgerRes.statusCode, 200);
    assert.strictEqual(ledgerRes.json.data.ledger.length, 2);

    pass('11.1 Canonical /api/v1/catalogue/* endpoints & D-17 RBAC verified');
    passedCount++;
  } catch (err) {
    fail('11.1 Canonical catalogue API test failed', err);
  }

  // --------------------------------------------------------------------------
  // SECTION 12 & 13: Canonical Admin React UI & Controller Integration
  // --------------------------------------------------------------------------
  console.log('\n--- SECTION 12 & 13: Canonical Admin React UI Integration ---');
  try {
    const pricingPage = fs.readFileSync(path.join(__dirname, '..', 'admin-react', 'src', 'modules', 'PricingPackagesPage.jsx'), 'utf8');
    const assignDialog = fs.readFileSync(path.join(__dirname, '..', 'admin-react', 'src', 'components', 'EntitlementAssignDialog.jsx'), 'utf8');
    const customersPage = fs.readFileSync(path.join(__dirname, '..', 'admin-react', 'src', 'modules', 'CustomersPage.jsx'), 'utf8');

    assert.ok(pricingPage.includes('/api/v1/catalogue/packages'), 'PricingPackagesPage uses canonical /api/v1/catalogue/packages');
    assert.ok(pricingPage.includes('/api/v1/catalogue/pricing/quote'), 'PricingPackagesPage uses canonical quote API');
    assert.ok(assignDialog.includes('EntitlementAssignDialog'), 'EntitlementAssignDialog exported cleanly');
    assert.ok(assignDialog.includes('/api/v1/bookings/service-jobs'), 'EntitlementAssignDialog schedules jobs via canonical /api/v1/bookings/service-jobs');
    assert.ok(customersPage.includes('/api/v1/catalogue/packages'), 'CustomersPage fetches canonical packages API');

    pass('12.1 Admin React UI package & entitlement components wired to canonical /api/v1/* endpoints');
    passedCount++;
  } catch (err) {
    fail('12.1 Admin React UI check failed', err);
  }

  console.log('\n===============================================================');
  console.log(`ALL ${passedCount} CANONICAL PACKAGES & ENTITLEMENTS SECTIONS PASSED!`);
  console.log('===============================================================\n');
}

runTestSuite().catch((err) => {
  console.error('\nTEST SUITE TERMINATED WITH ERROR:', err);
  process.exit(1);
});
