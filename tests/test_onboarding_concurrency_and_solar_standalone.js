'use strict';

const assert = require('assert');
const crypto = require('crypto');

process.loadEnvFile();
const dbUrl = process.env.DB_DEV_DATABASE_URL || process.env.DATABASE_URL || '';
if (!dbUrl || !new URL(dbUrl).hostname.includes('ep-weathered-frost-bi6gwflo')) {
  console.error('ABORT: Not connected to DB-DEV');
  process.exit(1);
}
console.log('Verified DB-DEV host:', new URL(dbUrl).hostname);

const db = require('../db');
const repos = require('../db/repositories');
const onboardingSvc = require('../services/customerOnboardingService');
const bookingLifecycle = require('../services/bookingLifecycleService');
const orgScopeService = require('../services/orgScopeService');

const RUN_TAG = `CONCQA_${Date.now().toString(36).slice(-5)}`;
const PHONE_BASE = `9${String(Math.floor(100000000 + Math.random() * 800000000)).slice(0, 8)}`;
let phoneSeq = 0;
function nextPhone() {
  phoneSeq += 1;
  return `${PHONE_BASE}${phoneSeq % 10}`;
}
const createdCustomerIds = [];

async function cleanup() {
  if (!createdCustomerIds.length) return;
  try {
    await db.query(`UPDATE public.bookings SET status = 'cancelled' WHERE customer_id = ANY($1::uuid[]) AND status = 'active'`, [createdCustomerIds]);
    await db.query(`UPDATE public.contracts SET status = 'cancelled' WHERE customer_id = ANY($1::uuid[]) AND status = 'active'`, [createdCustomerIds]);
    await db.query(`UPDATE public.service_jobs SET status = 'cancelled', deleted_at = COALESCE(deleted_at, CURRENT_TIMESTAMP) WHERE customer_id = ANY($1::uuid[])`, [createdCustomerIds]);
    await db.query(`UPDATE public.solar_installations SET is_active = FALSE, deleted_at = COALESCE(deleted_at, CURRENT_TIMESTAMP) WHERE customer_id = ANY($1::uuid[])`, [createdCustomerIds]);
    await db.query(`UPDATE public.vehicles SET is_active = FALSE, deleted_at = COALESCE(deleted_at, CURRENT_TIMESTAMP) WHERE customer_id = ANY($1::uuid[])`, [createdCustomerIds]);
    await db.query(`UPDATE public.service_locations SET is_active = FALSE, deleted_at = COALESCE(deleted_at, CURRENT_TIMESTAMP) WHERE customer_id = ANY($1::uuid[])`, [createdCustomerIds]);
    await db.query(`UPDATE public.customers SET is_active = FALSE, deleted_at = COALESCE(deleted_at, CURRENT_TIMESTAMP) WHERE id = ANY($1::uuid[])`, [createdCustomerIds]);
  } catch (err) {
    console.warn('Cleanup warning:', err.message);
  }
}

(async () => {
  console.log('===============================================================');
  console.log('🚀 CONCURRENCY, RETRY, STANDALONE SOLAR & STAFF VISIBILITY SUITE');
  console.log('===============================================================');

  const scope = orgScopeService.buildActorScope({ username: 'qa-conc', role: 'superadmin' });
  const buRes = await db.query(`SELECT id FROM public.business_units WHERE name NOT LIKE 'B04-%' AND name NOT LIKE 'B5%' ORDER BY created_at ASC LIMIT 1`);
  const cityRes = await db.query(`SELECT id FROM public.cities WHERE name NOT LIKE 'B04-%' AND name NOT LIKE 'B5%' ORDER BY created_at ASC LIMIT 1`);
  const testBuId = buRes.rows[0]?.id || null;
  const testCityId = cityRes.rows[0]?.id || null;

  const solarSvc = (await db.query(`SELECT id, name FROM public.services WHERE category = 'solar' AND is_active = TRUE AND status = 'active' AND name NOT LIKE '[TEST]%' LIMIT 1`)).rows[0];
  const washSvc = (await db.query(`SELECT id, name FROM public.services WHERE category = 'car_wash' AND is_active = TRUE AND status = 'active' AND service_model = 'one_time' LIMIT 1`)).rows[0];
  const solarStaffRows = (await db.query(`SELECT id, name FROM public.staff WHERE is_active = TRUE AND can_solar = TRUE LIMIT 2`)).rows;
  assert(solarSvc && washSvc, 'Expected active solar and wash services');

  try {
    // 1. Create solar-only customer (0 vehicles, 2 solar installations)
    const baseCust = await onboardingSvc.onboardCustomerWithServices({
      onboardingKey: `qa-conc-cust-${crypto.randomUUID()}`,
      profileOnly: true,
      customerData: {
        customerName: `${RUN_TAG} SolarOnly`,
        customerNumber: nextPhone(),
        businessUnitId: testBuId,
        cityId: testCityId,
        locations: [{
          addressVersion: 'v1',
          label: 'Home',
          addressType: 'commercial',
          houseUnitDetails: 'Plot 58, Fatman Road',
          locality: 'Badshah Bagh Colony',
          addressText: 'Plot 58, Fatman Road, Badshah Bagh Colony',
          isPrimary: true,
        }],
      },
      solarInstallations: [
        { siteLabel: 'Main Hall Roof', panelCount: 5, kwLoad: 2.5 },
        { siteLabel: 'Warehouse Shed', panelCount: 20, kwLoad: 10.8 },
      ],
      items: [],
    }, { actor: 'qa-conc', scope });
    createdCustomerIds.push(baseCust.customerId);
    const locId = baseCust.locations[0].id;
    const site2 = baseCust.solarInstallations.find((s) => s.site_label === 'Warehouse Shed');
    assert(site2, 'Expected Warehouse Shed solar site');

    // 2. TRUE CONCURRENT standalone one-time solar bookings with same idempotencyKey
    const sharedKey = `conc-solar-${crypto.randomUUID()}`;
    const assignedStaffId = solarStaffRows[0]?.id || null;
    const [r1, r2, r3] = await Promise.all([
      bookingLifecycle.createAtomicOneTimeBooking({
        customerId: baseCust.customerId,
        serviceId: solarSvc.id,
        solarId: site2.id,
        locationId: locId,
        scheduledDate: '2027-01-12',
        staffId: assignedStaffId,
        idempotencyKey: sharedKey,
      }, { actor: 'qa-conc', scope, idempotencyKey: sharedKey }),
      bookingLifecycle.createAtomicOneTimeBooking({
        customerId: baseCust.customerId,
        serviceId: solarSvc.id,
        solarId: site2.id,
        locationId: locId,
        scheduledDate: '2027-01-12',
        staffId: assignedStaffId,
        idempotencyKey: sharedKey,
      }, { actor: 'qa-conc', scope, idempotencyKey: sharedKey }),
      bookingLifecycle.createAtomicOneTimeBooking({
        customerId: baseCust.customerId,
        serviceId: solarSvc.id,
        solarId: site2.id,
        locationId: locId,
        scheduledDate: '2027-01-12',
        staffId: assignedStaffId,
        idempotencyKey: sharedKey,
      }, { actor: 'qa-conc', scope, idempotencyKey: sharedKey }),
    ]);

    assert.strictEqual(r1.booking.id, r2.booking.id, 'Concurrent call 1 & 2 must return same booking');
    assert.strictEqual(r2.booking.id, r3.booking.id, 'Concurrent call 2 & 3 must return same booking');
    const replayCount = [r1, r2, r3].filter((x) => x.idempotentReplay).length;
    assert.strictEqual(replayCount, 2, 'Exactly 2 of 3 simultaneous calls must be idempotent replays');

    const dbCounts = (await db.query(
      `SELECT
         (SELECT count(*)::int FROM public.bookings WHERE customer_id = $1) AS bookings,
         (SELECT count(*)::int FROM public.service_jobs WHERE customer_id = $1 AND deleted_at IS NULL) AS jobs,
         (SELECT count(*)::int FROM public.purchase_snapshots WHERE customer_id = $1) AS snapshots,
         (SELECT count(*)::int FROM public.entitlement_accounts WHERE customer_id = $1) AS entitlements`,
      [baseCust.customerId]
    )).rows[0];
    assert.deepStrictEqual(dbCounts, { bookings: 1, jobs: 1, snapshots: 1, entitlements: 1 }, `Unexpected duplicate counts: ${JSON.stringify(dbCounts)}`);
    console.log('✅ PASS A: 3-way simultaneous standalone solar booking produced strictly 1 booking, 1 job, 1 snapshot, 1 entitlement');

    // 3. Staff visibility & isolation check on the created solar job
    if (assignedStaffId) {
      const assignedJobs = await db.query(
        `SELECT id, assigned_staff_id, service_category, solar_id FROM public.service_jobs WHERE customer_id = $1 AND assigned_staff_id = $2 AND deleted_at IS NULL`,
        [baseCust.customerId, assignedStaffId]
      );
      assert.strictEqual(assignedJobs.rows.length, 1, 'Assigned staff must see exactly 1 solar job');
      assert.strictEqual(assignedJobs.rows[0].service_category, 'solar');
      assert.strictEqual(assignedJobs.rows[0].solar_id, site2.id);

      const otherStaffId = solarStaffRows[1]?.id || '00000000-0000-4000-8000-000000000099';
      const otherJobs = await db.query(
        `SELECT id FROM public.service_jobs WHERE customer_id = $1 AND assigned_staff_id = $2 AND deleted_at IS NULL`,
        [baseCust.customerId, otherStaffId]
      );
      assert.strictEqual(otherJobs.rows.length, 0, 'Other staff must NOT see unauthorized booking');
      console.log('✅ PASS B: Staff assignment isolation verified (assigned staff sees job, other staff sees 0)');
    }

    // 4. Partial failure + recoverable retry (missing solar site -> add solar site -> retry ONLY failed item)
    const reg = `TEST${Math.floor(1000 + Math.random() * 8999)}`;
    const retryKey = `qa-retry-${crypto.randomUUID()}`;
    const partial = await onboardingSvc.onboardCustomerWithServices({
      onboardingKey: retryKey,
      profileOnly: false,
      customerData: {
        customerName: `${RUN_TAG} RetryRecover`,
        customerNumber: nextPhone(),
        businessUnitId: testBuId,
        cityId: testCityId,
        locations: [{
          addressVersion: 'v1',
          label: 'Home',
          addressType: 'house',
          houseUnitDetails: 'House 7',
          locality: 'Sigra',
          addressText: 'House 7, Sigra',
          isPrimary: true,
        }],
        vehicles: [{ registrationNo: reg, carMake: 'Maruti', carModel: 'Baleno', seaterType: '5_seater' }],
      },
      solarInstallations: [], // intentionally missing to trigger recoverable failure
      items: [
        { itemKey: `svc:${washSvc.id}`, kind: 'service', serviceId: washSvc.id, domain: 'car_wash', assetType: 'vehicle', vehicleRegistrationNo: reg, scheduledDate: '2027-01-13' },
        { itemKey: `svc:${solarSvc.id}`, kind: 'service', serviceId: solarSvc.id, domain: 'solar', assetType: 'solar', scheduledDate: '2027-01-13' },
      ],
    }, { actor: 'qa-conc', scope });
    createdCustomerIds.push(partial.customerId);
    assert.strictEqual(partial.summary.createdCount, 1);
    assert.strictEqual(partial.summary.failedCount, 1);
    const failedRow = partial.results.find((r) => r.status === 'failed');
    assert.strictEqual(failedRow.errorCode, 'SOLAR_ASSET_REQUIRED');
    assert.strictEqual(failedRow.retryable, true);

    // Fix the recoverable condition by adding a solar installation, then retry ONLY the failed item
    await repos.solarInstallations.createSolarInstallation({
      customerId: partial.customerId,
      locationId: partial.locations[0].id,
      siteLabel: 'Added Later Roof',
      panelCount: 10,
      kwLoad: 5.4,
    });
    const retried = await onboardingSvc.onboardItemsForExistingCustomer(partial.customerId, {
      onboardingKey: retryKey,
      items: [
        { itemKey: `svc:${solarSvc.id}`, kind: 'service', serviceId: solarSvc.id, domain: 'solar', assetType: 'solar', solarSiteLabel: 'Added Later Roof', scheduledDate: '2027-01-13' },
      ],
    }, { actor: 'qa-conc', scope });
    assert.strictEqual(retried.summary.allSucceeded, true);
    assert.strictEqual(retried.results[0].totalAmount, 800, '10 panels * ₹60 = ₹600 -> min_visit_charge floor ₹800');
    const finalCounts = (await db.query(
      `SELECT count(*)::int AS bks FROM public.bookings WHERE customer_id = $1`,
      [partial.customerId]
    )).rows[0];
    assert.strictEqual(finalCounts.bks, 2, 'Retry must create ONLY the failed item (total 2 bookings, no duplicates)');
    console.log('✅ PASS C: Partial failure recovered safely via retry (2 total bookings, 0 duplicates)');

    // 5. Reject cross-customer solar/location mismatch on backend
    let mismatchErr = null;
    try {
      await bookingLifecycle.createAtomicOneTimeBooking({
        customerId: partial.customerId,
        serviceId: solarSvc.id,
        solarId: site2.id, // belongs to baseCust, NOT partial!
        locationId: partial.locations[0].id,
        scheduledDate: '2027-01-14',
      }, { actor: 'qa-conc', scope });
    } catch (e) { mismatchErr = e; }
    assert(mismatchErr && mismatchErr.statusCode === 400, 'Cross-customer solarId MUST be rejected with 400');
    console.log('✅ PASS D: Cross-customer solarId mismatch rejected server-side');

    // 6. Reject missing vehicleId on vehicle one-time service
    let vehErr = null;
    try {
      await bookingLifecycle.createAtomicOneTimeBooking({
        customerId: baseCust.customerId,
        serviceId: washSvc.id,
        solarId: site2.id,
        locationId: locId,
        scheduledDate: '2027-01-14',
      }, { actor: 'qa-conc', scope });
    } catch (e) { vehErr = e; }
    assert(vehErr && vehErr.statusCode === 400, 'Vehicle service without vehicleId MUST be rejected with 400');
    console.log('✅ PASS E: Vehicle service still strictly requires valid vehicleId');

    console.log('\n🎉 ALL CONCURRENCY, RETRY, STANDALONE SOLAR & ISOLATION TESTS PASSED!');
  } finally {
    await cleanup();
    await db.closePool?.();
  }
})().catch((err) => {
  console.error('❌ TEST FAILED:', err);
  process.exit(1);
});
