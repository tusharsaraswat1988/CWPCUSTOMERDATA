/**
 * CWP Phase 5 — DCC & Solar Contract Management Engine Test Suite
 *
 * NOTE: All tests below execute against in-memory stores / mocked HTTP req/res
 * (no production/staging DB access; migration 054 is unexecuted local draft).
 */
const assert = require('assert');
const { Readable } = require('stream');

const orgScopeService = require('../services/orgScopeService');
const catalogueService = require('../services/catalogueService');
const operationalCalendarService = require('../services/operationalCalendarService');
const dccRecurrenceService = require('../services/dccRecurrenceService');
const entitlementService = require('../services/entitlementService');
const contractService = require('../services/contractService');
const dccContractService = require('../services/dccContractService');
const solarAmcService = require('../services/solarAmcService');
const { handleApiV1Request } = require('../routes/v1/router');

const BU_A = '11111111-1111-1111-1111-111111111111';
const BU_B = '22222222-2222-2222-2222-222222222222';
const CITY_NOIDA = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const CITY_VNS = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const ZONE_NOIDA_1 = 'cccccccc-cccc-cccc-cccc-cccccccccccc';

function createPublishedPackage({ code, name, category, assetType, price5Seater, price5PlusSeater, basePrice, validityDays = 30, versionNumber = 1, includedServices = [] }) {
  return {
    id: `pkg-${code}-v${versionNumber}`,
    entityId: `ent-${code}`,
    entityCode: code,
    name,
    category,
    assetType,
    versionNumber,
    status: 'published',
    allCities: true,
    cityIds: [],
    zoneIds: [],
    validityDays,
    effectiveFrom: null,
    effectiveTo: null,
    pricing: {
      price5Seater,
      price5PlusSeater,
      basePrice
    },
    includedServices
  };
}

async function callV1({ method, path, body = null, actor, headers = {}, deps = {} }) {
  const payloadStr = body ? JSON.stringify(body) : '';
  const req = Readable.from(payloadStr ? [Buffer.from(payloadStr)] : []);
  req.method = method;
  req.url = path;
  req.headers = {
    host: 'localhost',
    'content-type': 'application/json',
    ...headers
  };

  let statusCode = 200;
  let responseBody = '';
  const res = {
    statusCode: 200,
    headers: {},
    setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
    writeHead(code, hdrs = {}) {
      statusCode = code;
      this.statusCode = code;
      for (const [k, v] of Object.entries(hdrs)) this.headers[k.toLowerCase()] = v;
    },
    end(chunk) {
      if (chunk) responseBody += chunk.toString();
    }
  };

  const parsedUrl = new URL(path, 'http://localhost');
  await handleApiV1Request(req, res, parsedUrl, {
    resolveAuthContext: async () => actor ? { actor, scope: orgScopeService.buildActorScope(actor), usedCookieAuth: false } : null,
    deps
  });

  return {
    statusCode,
    json: responseBody ? JSON.parse(responseBody) : null
  };
}

function makeHarness() {
  const cal = operationalCalendarService.createCalendarEngine();
  const dccRec = dccRecurrenceService.createDccRecurrenceEngine(cal);
  const ent = entitlementService.createEntitlementEngine();
  const contractEngine = contractService.createContractEngine({ entitlementEngine: ent });
  const dccSvc = dccContractService.createDccContractService({
    contractEngine,
    calendarEngine: cal,
    dccRecurrenceEngine: dccRec
  });
  const solarSvc = solarAmcService.createSolarAmcService({ contractEngine });
  return { cal, dccRec, ent, contractEngine, dccSvc, solarSvc };
}

async function runTests() {
  let passed = 0;
  const run = async (name, fn) => {
    await fn();
    passed += 1;
    console.log(`  PASS: ${name}`);
  };

  const custNoida = { id: 'cust-noi-1', business_unit_id: BU_A, city_id: CITY_NOIDA, zone_id: ZONE_NOIDA_1 };
  const custVns = { id: 'cust-vns-1', business_unit_id: BU_B, city_id: CITY_VNS, zone_id: 'zone-vns-1' };
  const carNoida = { id: 'veh-noi-1', customer_id: 'cust-noi-1', vehicle_segment: '5_seater', registration_number: 'UP16AB1234' };
  const dccPkgV1 = createPublishedPackage({
    code: 'DCC-EXT-M',
    name: 'Daily Exterior Cleaning',
    category: 'Daily Car Cleaning',
    assetType: 'vehicle',
    price5Seater: 999,
    price5PlusSeater: 1299,
    validityDays: 30,
    versionNumber: 1,
    includedServices: [{ serviceCode: 'DCC_EXTERIOR', quantity: 26, frequency: 'daily' }]
  });

  // 1. Contract lifecycle transitions
  await run('Contract lifecycle: 11-state machine enforces valid & invalid transitions', () => {
    const { contractEngine } = makeHarness();
    const { contract } = contractEngine.createContract({
      contractType: 'dcc',
      customer: custNoida,
      asset: carNoida,
      packageVersion: dccPkgV1,
      startDate: '2026-12-01'
    });
    assert.strictEqual(contract.status, 'quoted');
    assert.ok(contract.contractNumber.startsWith('CWP-CNT-'));

    assert.throws(() => contractEngine.resumeContract(contract.id), (err) => err.code === 'INVALID_CONTRACT_TRANSITION');
    contractEngine.activateContract(contract.id, { packageVersion: dccPkgV1 });
    assert.strictEqual(contract.status, 'active');

    contractEngine.holdContract(contract.id, { reason: 'Verification' });
    assert.strictEqual(contract.status, 'on_hold');
    contractEngine.resumeContract(contract.id);
    assert.strictEqual(contract.status, 'active');

    contractEngine.terminateContract(contract.id, { reason: 'Breach' });
    assert.strictEqual(contract.status, 'terminated');
    assert.throws(() => contractEngine.suspendContract(contract.id), (err) => err.code === 'INVALID_CONTRACT_TRANSITION');
  });

  // 2. DCC cycle anchoring & 3. Configurable weekly offs (no hardcoded 26)
  await run('DCC cycle anchoring & configurable weekly offs compute eligible occurrences dynamically', () => {
    const { cal, dccSvc } = makeHarness();
    // Configure Tuesday (2) as weekly off for Noida
    cal.setOperatingConfig({ businessUnitId: BU_A, cityId: CITY_NOIDA, weeklyOffDays: [2] });

    const res = dccSvc.createAndActivateDccContract({
      customer: custNoida,
      vehicle: carNoida,
      packageVersion: dccPkgV1,
      startDate: '2026-12-01',
      firstBookingDate: '2026-12-01',
      weeklyOffDays: [2],
      assignedStaffId: 'staff-1'
    });

    // Dec 1..31, 2026 has 5 Tuesdays -> 31 - 5 = 26 eligible days
    assert.strictEqual(res.cyclePreview.eligibleCount, 26);
    assert.strictEqual(res.entitlementAccounts[0].purchasedQty, 26);
    assert.strictEqual(res.contract.firstBookingDate, '2026-12-01');

    // Feb 1..28, 2026 has 4 Tuesdays -> 28 - 4 = 24 eligible days (proves 26 is NOT hardcoded)
    const resFeb = dccSvc.createAndActivateDccContract({
      customer: custNoida,
      vehicle: carNoida,
      packageVersion: dccPkgV1,
      startDate: '2026-02-01',
      firstBookingDate: '2026-02-01',
      weeklyOffDays: [2],
      assignedStaffId: 'staff-1'
    });
    assert.strictEqual(resFeb.cyclePreview.eligibleCount, 24);
    assert.strictEqual(resFeb.entitlementAccounts[0].purchasedQty, 24);
  });

  // 4. Closure & carry-forward + 5. Company-missed vs customer-unavailable
  await run('DCC closures, carry-forward, company_missed vs customer_unavailable', () => {
    const { cal, dccRec, dccSvc } = makeHarness();
    cal.addClosure({
      businessUnitId: BU_A,
      cityId: CITY_NOIDA,
      startDate: '2026-12-10',
      endDate: '2026-12-10',
      policy: 'carry_forward',
      reason: 'Festival closure'
    });

    const { contract } = dccSvc.createAndActivateDccContract({
      customer: custNoida,
      vehicle: carNoida,
      packageVersion: dccPkgV1,
      startDate: '2026-12-01',
      durationDays: 30,
      assignedStaffId: 'staff-1'
    });

    // Closure day -> carry_forward created, no occurrence
    const genClosure = dccSvc.generateDailyOccurrencesForContracts('2026-12-10');
    assert.strictEqual(genClosure.created.length, 0);
    assert.strictEqual(dccRec.store.carryForwards.length, 1);

    // Normal days -> occurrences generated; company_missed adds carry-forward, customer_unavailable does not
    dccSvc.generateDailyOccurrencesForContracts('2026-12-11');
    dccSvc.generateDailyOccurrencesForContracts('2026-12-12');
    dccSvc.recordDccExecutionOutcome(contract.id, '2026-12-11', 'company_missed', { reason: 'Staff absent' });
    dccSvc.recordDccExecutionOutcome(contract.id, '2026-12-12', 'customer_unavailable', { reason: 'Car out of station' });

    assert.strictEqual(dccRec.store.carryForwards.length, 2);
    const occ12 = dccRec.store.occurrences.get(`${contract.id}:2026-12-12`);
    assert.strictEqual(occ12.outcome, 'customer_unavailable');
  });

  // 6. Staff substitution history
  await run('DCC staff assignment & substitution preserves append-only history', () => {
    const { dccSvc } = makeHarness();
    const { contract } = dccSvc.createAndActivateDccContract({
      customer: custNoida,
      vehicle: carNoida,
      packageVersion: dccPkgV1,
      startDate: '2026-12-01',
      assignedStaffId: 'staff-primary-1'
    });

    dccSvc.assignOrSubstituteStaff(contract.id, {
      staffId: 'staff-cover-2',
      assignmentType: 'temp_cover',
      effectiveFrom: '2026-12-05',
      effectiveTo: '2026-12-07',
      reason: 'Leave cover'
    });
    assert.strictEqual(contract.assignedStaffId, 'staff-primary-1');

    dccSvc.assignOrSubstituteStaff(contract.id, {
      staffId: 'staff-new-3',
      assignmentType: 'reassigned',
      effectiveFrom: '2026-12-08',
      reason: 'Route rebalance'
    });
    assert.strictEqual(contract.assignedStaffId, 'staff-new-3');
    assert.strictEqual(contract.staffAssignmentHistory.length, 3);
  });

  // 7. Solar slab pricing & 8. Multiple installations
  await run('Solar AMC: single_slab, progressive, min floor & multiple installations per customer', () => {
    const { solarSvc, contractEngine } = makeHarness();
    const solarPkg = createPublishedPackage({
      code: 'SOLAR-AMC',
      name: 'Solar AMC',
      category: 'Solar',
      assetType: 'solar',
      basePrice: null,
      validityDays: 365,
      includedServices: [{ serviceCode: 'SOLAR_CLEAN', quantity: 4, frequency: 'quarterly' }]
    });
    const tiers = [
      { tier_name: 'Small', min_panels: 1, max_panels: 10, per_panel_rate: 50, min_billing_amc: 800, min_billing_onetime: 500 },
      { tier_name: 'Medium', min_panels: 11, max_panels: 50, per_panel_rate: 40, min_billing_amc: 1500, min_billing_onetime: 900 }
    ];

    const instA = { id: 'solar-home-1', customer_id: custNoida.id, panel_count: 10, site_name: 'Home Rooftop' };
    const instB = { id: 'solar-office-2', customer_id: custNoida.id, panel_count: 25, site_name: 'Office Rooftop' };

    const resA = solarSvc.createAndActivateSolarContract({
      customer: custNoida,
      solarInstallation: instA,
      packageVersion: solarPkg,
      solarTiers: tiers,
      pricingMode: 'single_slab',
      serviceModel: 'periodic',
      serviceFrequency: 'quarterly',
      startDate: '2026-12-01'
    });
    // 10 * 50 = 500 -> min_billing_amc 800 floor applied!
    assert.strictEqual(resA.contract.commercialSnapshot.totalAmount, 800);

    const resB = solarSvc.createAndActivateSolarContract({
      customer: custNoida,
      solarInstallation: instB,
      packageVersion: solarPkg,
      solarTiers: tiers,
      pricingMode: 'progressive',
      serviceModel: 'custom',
      customIntervalDays: 60,
      validityDays: 360,
      startDate: '2026-12-01'
    });
    // Progressive: 10*50 + 15*40 = 500 + 600 = 1100 -> min_billing_amc 1500 floor applied!
    assert.strictEqual(resB.contract.commercialSnapshot.totalAmount, 1500);
    assert.strictEqual(resB.entitlementAccounts[0].purchasedQty, 6);

    // Record inspection on instA -> only instA entitlement consumed
    solarSvc.recordInspectionAndService(resA.contract.id, {
      panelCountChecked: 10,
      preCleanOutputKw: 3.1,
      postCleanOutputKw: 4.0,
      hotspotDetected: false
    });
    const accA = contractEngine.entitlementEngine.store.accounts.get(resA.contract.entitlementAccountIds[0]);
    const accB = contractEngine.entitlementEngine.store.accounts.get(resB.contract.entitlementAccountIds[0]);
    assert.strictEqual(accA.consumedQty, 1);
    assert.strictEqual(accB.consumedQty, 0);
  });

  // 9. Renewal snapshot immutability & 12. Duplicate renewal prevention
  await run('Renewal preserves historical snapshot & prevents duplicate renewal', () => {
    const { contractEngine, dccSvc } = makeHarness();
    const { contract: c1 } = dccSvc.createAndActivateDccContract({
      customer: custNoida,
      vehicle: carNoida,
      packageVersion: dccPkgV1,
      startDate: '2026-11-01',
      durationDays: 30
    });
    const oldTotal = c1.commercialSnapshot.totalAmount;
    assert.strictEqual(oldTotal, 999);

    const dccPkgV2 = createPublishedPackage({
      code: 'DCC-EXT-M',
      name: 'Daily Exterior Cleaning',
      category: 'Daily Car Cleaning',
      assetType: 'vehicle',
      price5Seater: 1199,
      price5PlusSeater: 1499,
      validityDays: 30,
      versionNumber: 2,
      includedServices: [{ serviceCode: 'DCC_EXTERIOR', quantity: 26, frequency: 'daily' }]
    });

    const quoteRes = contractEngine.generateRenewalQuote(c1.id, { currentPackageVersion: dccPkgV2 });
    assert.strictEqual(quoteRes.renewalQuote.totalAmount, 1199);
    assert.strictEqual(c1.commercialSnapshot.totalAmount, 999); // Historical snapshot untouched!

    const renewed = contractEngine.renewContract(c1.id, {
      currentPackageVersion: dccPkgV2,
      idempotencyKey: 'renew-1'
    });
    assert.strictEqual(renewed.previousContract.status, 'renewed');
    assert.strictEqual(renewed.previousContract.commercialSnapshot.totalAmount, 999);
    assert.strictEqual(renewed.renewedContract.commercialSnapshot.totalAmount, 1199);
    assert.strictEqual(renewed.renewedContract.parentContractId, c1.id);
    assert.strictEqual(renewed.renewedContract.versionNumber, 2);

    // Duplicate renewal rejected
    assert.throws(() => contractEngine.renewContract(c1.id, { currentPackageVersion: dccPkgV2 }), (err) => err.code === 'DUPLICATE_RENEWAL_REJECTED');
  });

  // 10. Suspension & reactivation + 11. Entitlement issuance & consumption
  await run('Suspension blocks reservation; reactivation restores; consumption updates balance', () => {
    const { contractEngine } = makeHarness();
    const { contract } = contractEngine.createContract({
      contractType: 'dcc',
      customer: custNoida,
      asset: carNoida,
      packageVersion: dccPkgV1,
      startDate: '2026-12-01'
    });
    contractEngine.activateContract(contract.id, { packageVersion: dccPkgV1 });
    contractEngine.suspendContract(contract.id, { reason: 'Customer vacation' });

    assert.throws(
      () => contractEngine.reserveContractEntitlement(contract.id, { idempotencyKey: 'res-while-susp', atDate: new Date('2026-12-05T10:00:00+05:30') }),
      (err) => err.code === 'CONTRACT_NOT_ACTIVE'
    );

    contractEngine.resumeContract(contract.id, { reason: 'Returned' });
    const resv = contractEngine.reserveContractEntitlement(contract.id, { idempotencyKey: 'res-after-resume', atDate: new Date('2026-12-05T10:00:00+05:30') });
    assert.strictEqual(resv.account.reservedQty, 1);

    const cons = contractEngine.consumeContractEntitlement(contract.id, { idempotencyKey: 'cons-after-resume', atDate: new Date('2026-12-05T10:30:00+05:30') });
    assert.strictEqual(cons.account.consumedQty, 1);
    assert.strictEqual(cons.account.remainingQty, 25);
  });

  // 13. Expiry & cancellation
  await run('Expiry never silently extends & cancellation reverses unconsumed entitlements', () => {
    const { contractEngine } = makeHarness();
    const { contract: cExp } = contractEngine.createContract({
      contractType: 'dcc',
      customer: custNoida,
      asset: carNoida,
      packageVersion: dccPkgV1,
      startDate: '2026-10-01'
    });
    contractEngine.activateContract(cExp.id, { packageVersion: dccPkgV1 });
    const expiredList = contractEngine.expireElapsedContracts('2026-12-16');
    assert.strictEqual(expiredList.length, 1);
    assert.strictEqual(cExp.status, 'expired');

    const { contract: cCan } = contractEngine.createContract({
      contractType: 'dcc',
      customer: custNoida,
      asset: carNoida,
      packageVersion: dccPkgV1,
      startDate: '2026-12-01'
    });
    contractEngine.activateContract(cCan.id, { packageVersion: dccPkgV1 });
    contractEngine.cancelContract(cCan.id, { reason: 'Customer cancelled' });
    assert.strictEqual(cCan.status, 'cancelled');
    const acc = contractEngine.entitlementEngine.store.accounts.get(cCan.entitlementAccountIds[0]);
    assert.strictEqual(acc.status, 'cancelled');
    assert.strictEqual(acc.remainingQty, 0);
  });

  // 14. Cross-city & cross-BU access + customer portal self-scope via HTTP /api/v1/contracts
  await run('HTTP /api/v1/contracts/* enforces D-17 RBAC, cross-city isolation & customer self-scope', async () => {
    const { contractEngine, dccSvc, solarSvc } = makeHarness();
    const deps = { contractEngine, dccContractService: dccSvc, solarAmcService: solarSvc };
    const noidaMgr = { username: 'noi_cm', role: 'city_manager', businessUnitIds: [BU_A], cityIds: [CITY_NOIDA] };
    const vnsMgr = { username: 'vns_cm', role: 'city_manager', businessUnitIds: [BU_B], cityIds: [CITY_VNS] };
    const custActor = { username: 'cust1', role: 'customer', customerId: custNoida.id };

    const createRes = await callV1({
      method: 'POST',
      path: '/api/v1/contracts',
      actor: noidaMgr,
      body: {
        contractType: 'dcc',
        customer: custNoida,
        asset: carNoida,
        packageVersion: dccPkgV1,
        startDate: '2026-12-01'
      },
      deps
    });
    assert.strictEqual(createRes.statusCode, 201);
    const contractId = createRes.json.data.contract.id;

    // Varanasi manager cannot read Noida contract
    const crossCityRes = await callV1({
      method: 'GET',
      path: `/api/v1/contracts/${contractId}`,
      actor: vnsMgr,
      deps
    });
    assert.strictEqual(crossCityRes.statusCode, 403);

    // Customer cannot create contracts
    const custWriteRes = await callV1({
      method: 'POST',
      path: '/api/v1/contracts',
      actor: custActor,
      body: { contractType: 'dcc', customer: custNoida, asset: carNoida },
      deps
    });
    assert.strictEqual(custWriteRes.statusCode, 403);

    // Customer CAN read own contracts via /api/v1/contracts/my
    const myRes = await callV1({
      method: 'GET',
      path: '/api/v1/contracts/my',
      actor: custActor,
      deps
    });
    assert.strictEqual(myRes.statusCode, 200);
    assert.strictEqual(myRes.json.data.contracts.length, 1);

    // Client-supplied price override rejected
    const overrideRes = await callV1({
      method: 'POST',
      path: '/api/v1/contracts',
      actor: noidaMgr,
      body: {
        contractType: 'dcc',
        customer: custNoida,
        asset: carNoida,
        packageVersion: dccPkgV1,
        totalAmount: 1
      },
      deps
    });
    assert.strictEqual(overrideRes.statusCode, 400);
    assert.strictEqual(overrideRes.json.error.code, 'CLIENT_PRICE_REJECTED');
  });

  // 15. Concurrent contract activation
  await run('Concurrent contract activation prevents duplicate entitlement issuance', () => {
    const { contractEngine } = makeHarness();
    const { contract } = contractEngine.createContract({
      contractType: 'dcc',
      customer: custNoida,
      asset: carNoida,
      packageVersion: dccPkgV1,
      startDate: '2026-12-01'
    });

    // Simulate in-flight lock
    contractEngine.store.activationLocks.add(contract.id);
    assert.throws(() => contractEngine.activateContract(contract.id, { packageVersion: dccPkgV1 }), (err) => err.code === 'CONCURRENT_ACTIVATION_CONFLICT');
    contractEngine.store.activationLocks.delete(contract.id);

    // Idempotent activation replay returns same snapshot without duplicate issuance
    const r1 = contractEngine.activateContract(contract.id, { packageVersion: dccPkgV1, idempotencyKey: 'act-1' });
    const r2 = contractEngine.activateContract(contract.id, { packageVersion: dccPkgV1, idempotencyKey: 'act-1' });
    assert.strictEqual(r1.purchaseSnapshot.id, r2.purchaseSnapshot.id);
    assert.strictEqual(contractEngine.entitlementEngine.store.accounts.size, 1);
  });

  // 16. Reconciliation failures
  await run('Reconciliation detects negative balances, equation mismatches & missing issuance', () => {
    const { contractEngine } = makeHarness();
    const { contract } = contractEngine.createContract({
      contractType: 'dcc',
      customer: custNoida,
      asset: carNoida,
      packageVersion: dccPkgV1,
      startDate: '2026-12-01'
    });
    contractEngine.activateContract(contract.id, { packageVersion: dccPkgV1 });
    assert.strictEqual(contractEngine.reconcileContractEntitlements(contract.id).consistent, true);

    // Corrupt account balance to simulate anomaly
    const acc = contractEngine.entitlementEngine.store.accounts.get(contract.entitlementAccountIds[0]);
    acc.remainingQty = -2;
    const rec = contractEngine.reconcileContractEntitlements(contract.id);
    assert.strictEqual(rec.consistent, false);
    assert.ok(rec.anomalies.some((a) => a.code === 'NEGATIVE_ENTITLEMENT_BALANCE'));
    assert.ok(rec.anomalies.some((a) => a.code === 'BALANCE_EQUATION_MISMATCH'));
  });

  console.log(`\nPhase 5 Contract Management Suite Summary: ${passed} passed, 0 failed.`);
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
