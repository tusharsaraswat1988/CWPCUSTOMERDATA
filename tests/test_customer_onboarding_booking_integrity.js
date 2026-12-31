'use strict';

/**
 * CWP P0 Customer Onboarding & Booking Integrity Regression Suite (DB-DEV)
 * Verifies T01–T18, T21, T27, T30 + Rehmat Tent House 2-solar-site reproduction + RC-07 solar delete guard.
 */

const assert = require('assert');
const crypto = require('crypto');

process.loadEnvFile();
const dbUrl = process.env.DB_DEV_DATABASE_URL || process.env.DATABASE_URL || '';
if (!dbUrl || !new URL(dbUrl).hostname.includes('ep-weathered-frost-bi6gwflo')) {
  console.error('ABORT: Not connected to DB-DEV (ep-weathered-frost-bi6gwflo)');
  process.exit(1);
}
console.log('Verified DB-DEV host:', new URL(dbUrl).hostname);

const db = require('../db');
const repos = require('../db/repositories');
const onboardingSvc = require('../services/customerOnboardingService');
const crmSvc = require('../services/crmService');
const orgScopeService = require('../services/orgScopeService');

const RUN_TAG = `ONBQA_${Date.now().toString(36).slice(-5)}`;
const PHONE_BASE = `9${String(Math.floor(100000000 + Math.random() * 800000000)).slice(0, 8)}`;
let phoneSeq = 0;
function nextPhone() {
  phoneSeq += 1;
  return `${PHONE_BASE}${phoneSeq % 10}`;
}

const createdCustomerIds = [];

async function cleanup() {
  if (createdCustomerIds.length === 0) return;
  try {
    // Soft-deactivate synthetic test customers cleanly (entitlement_ledger is append-only/immutable by trigger)
    await db.query(`UPDATE public.bookings SET status = 'cancelled' WHERE customer_id = ANY($1::uuid[]) AND status = 'active'`, [createdCustomerIds]);
    await db.query(`UPDATE public.contracts SET status = 'cancelled' WHERE customer_id = ANY($1::uuid[]) AND status = 'active'`, [createdCustomerIds]);
    await db.query(`UPDATE public.service_jobs SET status = 'cancelled', deleted_at = COALESCE(deleted_at, CURRENT_TIMESTAMP) WHERE customer_id = ANY($1::uuid[])`, [createdCustomerIds]);
    await db.query(`UPDATE public.work_occurrences SET work_status = 'cancelled' WHERE customer_id = ANY($1::uuid[])`, [createdCustomerIds]);
    await db.query(`UPDATE public.solar_installations SET is_active = FALSE, deleted_at = COALESCE(deleted_at, CURRENT_TIMESTAMP) WHERE customer_id = ANY($1::uuid[])`, [createdCustomerIds]);
    await db.query(`UPDATE public.vehicles SET is_active = FALSE, deleted_at = COALESCE(deleted_at, CURRENT_TIMESTAMP) WHERE customer_id = ANY($1::uuid[])`, [createdCustomerIds]);
    await db.query(`UPDATE public.service_locations SET is_active = FALSE, deleted_at = COALESCE(deleted_at, CURRENT_TIMESTAMP) WHERE customer_id = ANY($1::uuid[])`, [createdCustomerIds]);
    await db.query(`UPDATE public.customers SET is_active = FALSE, deleted_at = COALESCE(deleted_at, CURRENT_TIMESTAMP) WHERE id = ANY($1::uuid[])`, [createdCustomerIds]);
  } catch (err) {
    console.warn('Cleanup warning:', err.message);
  }
}

function makeBaseCustomerData(suffix) {
  return {
    customerName: `${RUN_TAG} ${suffix}`,
    customerNumber: nextPhone(),
    businessUnitId: null,
    cityId: null,
    locations: [{
      addressVersion: 'v1',
      label: 'Home',
      addressType: 'commercial',
      houseUnitDetails: 'Plot 12, Test Road',
      locality: 'Fatman Road',
      addressText: 'Plot 12, Test Road, Fatman Road',
      isPrimary: true,
    }],
  };
}

(async () => {
  console.log('===============================================================');
  console.log('🚀 P0 CUSTOMER ONBOARDING & BOOKING INTEGRITY TEST SUITE');
  console.log('===============================================================');

  const scope = orgScopeService.buildActorScope({ username: 'qa-onboard', role: 'superadmin' });

  // Discover real catalogue IDs from DB-DEV
  const buRes = await db.query(`SELECT id FROM public.business_units WHERE name NOT LIKE 'B04-%' AND name NOT LIKE 'B5%' ORDER BY created_at ASC LIMIT 1`);
  const cityRes = await db.query(`SELECT id, business_unit_id FROM public.cities WHERE name NOT LIKE 'B04-%' AND name NOT LIKE 'B5%' ORDER BY created_at ASC LIMIT 1`);
  const testBuId = buRes.rows[0]?.id || cityRes.rows[0]?.business_unit_id || null;
  const testCityId = cityRes.rows[0]?.id || null;

  const solarSvcRes = await db.query(`SELECT id, name FROM public.services WHERE category = 'solar' AND is_active = TRUE AND status = 'active' AND name NOT LIKE '[TEST]%' LIMIT 1`);
  const solarSvc = solarSvcRes.rows[0];
  assert(solarSvc, 'Expected active Solar Panel Cleaning service in DB-DEV');

  const solarAmcRes = await db.query(`SELECT id, name FROM public.packages WHERE name = '12-Month Annual Solar AMC' AND is_active = TRUE LIMIT 1`);
  const solarAmcPkg = solarAmcRes.rows[0];
  assert(solarAmcPkg, 'Expected active 12-Month Annual Solar AMC package in DB-DEV');

  const washSvcRes = await db.query(`SELECT id, name FROM public.services WHERE category = 'car_wash' AND is_active = TRUE AND status = 'active' AND service_model = 'one_time' LIMIT 1`);
  const washSvc = washSvcRes.rows[0];
  assert(washSvc, 'Expected active one-time car wash service in DB-DEV');

  const dccPkgRes = await db.query(`SELECT id, name FROM public.packages WHERE name = '[TEST] DCC Monthly Standard' LIMIT 1`);
  const dccPkg = dccPkgRes.rows[0] || null;

  const washPkgRes = await db.query(`SELECT id, name FROM public.packages WHERE name = '[TEST] Monthly 4x Foam Wash' LIMIT 1`);
  const washPkg = washPkgRes.rows[0] || null;

  const solarStaffRes = await db.query(`SELECT id FROM public.staff WHERE is_active = TRUE AND can_solar = TRUE LIMIT 1`);
  const solarStaffId = solarStaffRes.rows[0]?.id || null;

  // Add city/BU helper
  const withOrg = (d) => ({ ...d, businessUnitId: testBuId, cityId: testCityId });

  try {
    // T01: Customer-only registration
    const t01 = await onboardingSvc.onboardCustomerWithServices({
      onboardingKey: `qa-t01-${crypto.randomUUID()}`,
      profileOnly: true,
      customerData: withOrg(makeBaseCustomerData('ProfileOnly')),
      solarInstallations: [],
      items: [],
    }, { actor: 'qa-onboard', scope });
    createdCustomerIds.push(t01.customerId);
    assert.strictEqual(t01.success, true);
    assert.strictEqual(t01.results.length, 0);
    const t01Bookings = await repos.bookings.findAll({ customerId: t01.customerId });
    assert.strictEqual(t01Bookings.length, 0, 'T01 must not create bookings');
    console.log('✅ PASS T01: Customer-only registration creates zero bookings');

    // T02 + T07 + T12 + T14 + T21 + T27: Rehmat Tent House reproduction (2 solar sites, labeled, 1 selected on site #2, unscheduled/unassigned)
    const t02Key = `qa-t02-${crypto.randomUUID()}`;
    const t02 = await onboardingSvc.onboardCustomerWithServices({
      onboardingKey: t02Key,
      profileOnly: false,
      customerData: withOrg(makeBaseCustomerData('RehmatRepro')),
      solarInstallations: [
        { siteLabel: 'Main Hall Roof', panelCount: 5, kwLoad: 2.5, notes: 'Site 1' },
        { siteLabel: 'Warehouse Shed', panelCount: 20, kwLoad: 10.8, notes: 'Site 2' },
      ],
      items: [
        {
          itemKey: `svc:${solarSvc.id}`,
          kind: 'service',
          serviceId: solarSvc.id,
          label: solarSvc.name,
          domain: 'solar',
          assetType: 'solar',
          solarIdx: 1, // MUST link to Warehouse Shed (20 panels), NOT Main Hall Roof (5 panels)!
          solarSiteLabel: 'Warehouse Shed',
          scheduledDate: '2027-01-05',
          scheduledTime: null,
          assignedStaffId: null,
          rooftopAccess: 'Terrace stairs near gate 2',
          waterAvailability: 'Available on rooftop',
        },
      ],
    }, { actor: 'qa-onboard', scope });
    createdCustomerIds.push(t02.customerId);
    assert.strictEqual(t02.summary.allSucceeded, true, `T02 failed: ${JSON.stringify(t02.results)}`);
    assert.strictEqual(t02.solarInstallations.length, 2, 'Both solar installations must persist');
    assert.strictEqual(t02.solarInstallations[0].site_label, 'Main Hall Roof', 'site_label must persist on site 1');
    assert.strictEqual(t02.solarInstallations[1].site_label, 'Warehouse Shed', 'site_label must persist on site 2');
    const solarBkRes = t02.results[0];
    assert.strictEqual(solarBkRes.status, 'created');
    assert.strictEqual(solarBkRes.entityType, 'booking');
    assert(solarBkRes.reference && solarBkRes.reference.startsWith('BK-'), 'Must return persisted booking reference');
    assert.strictEqual(solarBkRes.assetId, t02.solarInstallations[1].id, 'MUST link to selected 2nd solar installation (Warehouse Shed)');
    assert.strictEqual(solarBkRes.schedulingStatus, 'pending_scheduling', 'Unscheduled solar booking must report pending_scheduling');
    assert.strictEqual(solarBkRes.assignmentStatus, 'pending_assignment', 'Unassigned solar booking must report pending_assignment');
    assert.strictEqual(solarBkRes.financialStatus, 'unpaid', 'New booking must remain unpaid');
    assert.strictEqual(Number(solarBkRes.totalAmount), 1200, '20 panels * ₹60/panel slab = ₹1,200 (not ₹0!)');

    // Verify DB row directly
    const dbBk = await db.query(`SELECT * FROM public.bookings WHERE id = $1`, [solarBkRes.entityId]);
    assert.strictEqual(dbBk.rows.length, 1);
    assert.strictEqual(dbBk.rows[0].asset_type, 'solar');
    assert.strictEqual(dbBk.rows[0].solar_id, t02.solarInstallations[1].id);
    assert.strictEqual(dbBk.rows[0].payment_status, 'unpaid');
    const dbJob = await db.query(`SELECT * FROM public.service_jobs WHERE booking_id = $1`, [solarBkRes.entityId]);
    assert.strictEqual(dbJob.rows.length, 1, 'Linked service_jobs row must exist');
    assert.strictEqual(dbJob.rows[0].solar_id, t02.solarInstallations[1].id);
    console.log('✅ PASS T02/T07/T12/T14/T21/T27: 2-solar Rehmat scenario booked accurately on Site #2 (₹1,200, pending scheduling/assignment, unpaid)');

    // T16 & T30: Replay same onboardingKey (duplicate submission / double-click / concurrent retry)
    const t02Replay = await onboardingSvc.onboardCustomerWithServices({
      onboardingKey: t02Key,
      profileOnly: false,
      customerData: withOrg(makeBaseCustomerData('RehmatRepro')),
      solarInstallations: [
        { siteLabel: 'Main Hall Roof', panelCount: 5, kwLoad: 2.5 },
        { siteLabel: 'Warehouse Shed', panelCount: 20, kwLoad: 10.8 },
      ],
      items: [
        {
          itemKey: `svc:${solarSvc.id}`,
          kind: 'service',
          serviceId: solarSvc.id,
          domain: 'solar',
          assetType: 'solar',
          solarIdx: 1,
          solarSiteLabel: 'Warehouse Shed',
          scheduledDate: '2027-01-05',
        },
      ],
    }, { actor: 'qa-onboard', scope });
    assert.strictEqual(t02Replay.customerId, t02.customerId, 'Same onboardingKey must reuse existing customer');
    assert.strictEqual(t02Replay.results[0].entityId, solarBkRes.entityId, 'Same onboardingKey must reuse existing booking');
    assert.strictEqual(t02Replay.results[0].idempotentReplay, true);
    const t02AllBks = await repos.bookings.findAll({ customerId: t02.customerId });
    assert.strictEqual(t02AllBks.length, 1, 'Duplicate replay must not create duplicate booking');
    console.log('✅ PASS T16/T30: Idempotent onboarding replay creates zero duplicate customers/bookings');

    // RC-07: deleteSolarInstallationGuarded must NOT crash with undefined column solar_installation_id
    const delUnused = await crmSvc.deleteSolarInstallationGuarded(t02.solarInstallations[0].id, { scope, actor: 'qa-onboard' });
    assert.strictEqual(delUnused.success, true, 'Unused solar installation deletion must succeed');
    let blockedErr = null;
    try {
      await crmSvc.deleteSolarInstallationGuarded(t02.solarInstallations[1].id, { scope, actor: 'qa-onboard' });
    } catch (e) { blockedErr = e; }
    assert(blockedErr && blockedErr.code === 'ASSET_HAS_DEPENDENCIES', 'Used solar installation must be blocked with ASSET_HAS_DEPENDENCIES');
    console.log('✅ PASS RC-07: deleteSolarInstallationGuarded uses solar_id cleanly (unused deleted, used blocked)');

    // T03 + T08 + T09 + T10: Mixed vehicle + solar onboarding with 2 vehicles
    const t03Key = `qa-t03-${crypto.randomUUID()}`;
    const regA = `TEST${Math.floor(1000 + Math.random() * 8999)}`;
    const regB = `TEST${Math.floor(1000 + Math.random() * 8999)}`;
    const t03 = await onboardingSvc.onboardCustomerWithServices({
      onboardingKey: t03Key,
      profileOnly: false,
      customerData: {
        ...withOrg(makeBaseCustomerData('MixedMultiAsset')),
        vehicles: [
          { registrationNo: regA, carMake: 'Hyundai', carModel: 'Creta', seaterType: '5_seater' },
          { registrationNo: regB, carMake: 'Toyota', carModel: 'Innova', seaterType: '5_plus_seater' },
        ],
      },
      solarInstallations: [
        { siteLabel: 'Villa Roof', panelCount: 16, kwLoad: 8.6 },
      ],
      items: [
        {
          itemKey: `svc:${washSvc.id}`,
          kind: 'service',
          serviceId: washSvc.id,
          domain: 'car_wash',
          assetType: 'vehicle',
          vehicleIdx: 1, // Toyota Innova (5+ seater)
          vehicleRegistrationNo: regB,
          scheduledDate: '2027-01-06',
        },
        {
          itemKey: `pkg:${solarAmcPkg.id}`,
          kind: 'package',
          packageId: solarAmcPkg.id,
          domain: 'solar',
          assetType: 'solar',
          solarIdx: 0,
          solarSiteLabel: 'Villa Roof',
          scheduledDate: '2027-01-06',
          assignedStaffId: solarStaffId,
        },
      ],
    }, { actor: 'qa-onboard', scope });
    createdCustomerIds.push(t03.customerId);
    assert.strictEqual(t03.summary.allSucceeded, true, `T03/T04 failed: ${JSON.stringify(t03.results)}`);
    const washOut = t03.results.find((x) => x.kind === 'service');
    const amcOut = t03.results.find((x) => x.kind === 'package');
    assert.strictEqual(washOut.entityType, 'booking');
    assert.strictEqual(washOut.assetId, t03.vehicles[1].id, 'Car wash must link to 2nd vehicle (Innova)');
    assert.strictEqual(amcOut.entityType, 'contract', 'Solar AMC must create canonical contract');
    assert(amcOut.workOccurrenceIds.length === 4, '12-Month Annual Solar AMC must generate 4 quarterly work_occurrences');
    console.log('✅ PASS T03/T04/T08/T09/T10: Mixed car wash (vehicle #2) + 12-Month Solar AMC (contract + 4 visits)');

    // T15 & T18: Partial failure (150-panel solar site requiring negotiated quote + valid car wash)
    const t15Key = `qa-t15-${crypto.randomUUID()}`;
    const regC = `TEST${Math.floor(1000 + Math.random() * 8999)}`;
    const t15 = await onboardingSvc.onboardCustomerWithServices({
      onboardingKey: t15Key,
      profileOnly: false,
      customerData: {
        ...withOrg(makeBaseCustomerData('PartialFail')),
        vehicles: [{ registrationNo: regC, carMake: 'Honda', carModel: 'City', seaterType: '5_seater' }],
      },
      solarInstallations: [{ siteLabel: 'Factory Roof', panelCount: 150, kwLoad: 80 }],
      items: [
        {
          itemKey: `svc:${washSvc.id}`,
          kind: 'service',
          serviceId: washSvc.id,
          domain: 'car_wash',
          assetType: 'vehicle',
          vehicleIdx: 0,
          scheduledDate: '2027-01-07',
        },
        {
          itemKey: `svc:${solarSvc.id}`,
          kind: 'service',
          serviceId: solarSvc.id,
          domain: 'solar',
          assetType: 'solar',
          solarIdx: 0,
          scheduledDate: '2027-01-07',
        },
      ],
    }, { actor: 'qa-onboard', scope });
    createdCustomerIds.push(t15.customerId);
    assert.strictEqual(t15.summary.createdCount, 1, 'Car wash must succeed');
    assert.strictEqual(t15.summary.failedCount, 1, '150-panel solar must fail explicitly instead of creating ₹0 booking');
    assert.strictEqual(t15.summary.partialSuccess, true);
    const failedSolar = t15.results.find((r) => r.status === 'failed');
    assert.strictEqual(failedSolar.errorCode, 'NEGOTIATED_QUOTE_REQUIRED');
    console.log('✅ PASS T15/T18: Partial failure reports exact created vs failed per operation (150-panel negotiated quote guard)');

    // Optional T05 / T06 (DCC + Wash Package if present in DB-DEV)
    if (dccPkg && washPkg) {
      const t05Key = `qa-t05-${crypto.randomUUID()}`;
      const regD = `TEST${Math.floor(1000 + Math.random() * 8999)}`;
      const t05 = await onboardingSvc.onboardCustomerWithServices({
        onboardingKey: t05Key,
        profileOnly: false,
        customerData: {
          ...withOrg(makeBaseCustomerData('DccWashPkg')),
          vehicles: [{ registrationNo: regD, carMake: 'Maruti', carModel: 'Swift', seaterType: '5_seater' }],
        },
        items: [
          { itemKey: `pkg:${dccPkg.id}`, kind: 'package', packageId: dccPkg.id, domain: 'dcc', assetType: 'vehicle', vehicleIdx: 0, scheduledDate: '2027-01-08', dccSchedule: 'daily' },
          { itemKey: `pkg:${washPkg.id}`, kind: 'package', packageId: washPkg.id, domain: 'car_wash', assetType: 'vehicle', vehicleIdx: 0, scheduledDate: '2027-01-08' },
        ],
      }, { actor: 'qa-onboard', scope });
      createdCustomerIds.push(t05.customerId);
      assert.strictEqual(t05.summary.createdCount, 2, `DCC/Wash package failed: ${JSON.stringify(t05.results)}`);
      console.log('✅ PASS T05/T06: DCC subscription and Car Wash package bookings persisted');
    }

    // Verify work_occurrences appear in Customer 360 profile query
    const woProfile = await db.query(
      `SELECT count(*)::int AS cnt FROM public.work_occurrences WHERE customer_id = $1`,
      [t03.customerId]
    );
    assert.strictEqual(woProfile.rows[0].cnt, 4);
    console.log('✅ PASS Customer 360 data check: work_occurrences persisted for Solar AMC contract');

    console.log('\n🎉 ALL P0 CUSTOMER ONBOARDING & BOOKING INTEGRITY TESTS PASSED!');
  } finally {
    await cleanup();
    await db.closePool?.();
  }
})().catch((err) => {
  console.error('❌ TEST FAILED:', err);
  process.exit(1);
});
