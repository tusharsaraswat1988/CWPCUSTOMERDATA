'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const db = require('../db');
const repos = require('../db/repositories');
const bookingService = require('../services/bookingService');

console.log('Running DCC Package Booking Creation QA Suite...');

const root = path.resolve(__dirname, '..');
const bookingsJs = fs.readFileSync(path.join(root, 'public', 'admin-v2', 'js', 'v2-bookings.js'), 'utf8');
const indexHtml = fs.readFileSync(path.join(root, 'public', 'admin-v2', 'index.html'), 'utf8');

// 1. Admin V2 UI & cache-busting contract
assert(indexHtml.includes('v2-bookings.js?v=2.3.29'), 'admin-v2/index.html must reference v2-bookings.js?v=2.3.29');
assert(indexHtml.includes('id="v2BkQuickAddVehicleBtn"'), 'Step 2 must include Quick-Add Car button');
assert(indexHtml.includes('id="v2BkQuickAddSolarBtn"'), 'Step 2 must include Quick-Add Solar button');
assert(indexHtml.includes('id="v2ModalQuickAddAsset"'), 'Admin V2 must include nested Quick-Add Asset modal');
assert(bookingsJs.includes('openQuickAddAssetModal') && bookingsJs.includes('submitQuickAddAssetModal'), 'v2-bookings.js must implement quick-add asset modal handlers');
assert(
  !/entitlementAccountId:\s*entitlementAccountId\s*\|\|\s*\(state\.selectedSeePackage/.test(bookingsJs),
  'v2-bookings.js must never send state.selectedSeePackage.id as entitlementAccountId'
);
assert(
  /function openCreateModal[\s\S]*?state\.selectedSeePackage\s*=\s*null;/.test(bookingsJs),
  'openCreateModal must reset state.selectedSeePackage'
);

async function runBackendChecks() {
  const PKG_UUID = '11111111-2222-4333-8444-555555555555';
  const WASH_SVC_UUID = '22222222-3333-4444-8555-666666666666';
  const DCC_SVC_UUID = '33333333-4444-4555-8666-777777777777';
  const CUSTOMER_UUID = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
  const LOCATION_UUID = 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff';
  const NEW_VEHICLE_UUID = 'cccccccc-dddd-4eee-8fff-111111111111';
  const DCC_STAFF_UUID = 'dddddddd-eeee-4fff-8aaa-222222222222';
  const MISSING_BOOKING_UUID = 'eeeeeeee-ffff-4aaa-8bbb-333333333333';

  const orig = {
    isConfigured: db.isConfigured,
    withTransaction: db.withTransaction,
    nodeEnv: process.env.NODE_ENV,
    findPackageById: repos.catalog.findPackageById,
    findServiceById: repos.catalog.findServiceById,
    findCustomerById: repos.customers.findById,
    findLocationById: repos.serviceLocations.findById,
    findVehicleById: repos.vehicles.findById,
    findStaffById: repos.staff.findById,
    findStaffByCode: repos.staff.findByStaffCode,
    findBookingById: repos.bookings.findById,
    createBooking: repos.bookings.createBooking,
    decrementRemainingCount: repos.bookings.decrementRemainingCount,
    createJob: repos.serviceJobs.createJob
  };

  let createdDccBookingInput = null;
  let decrementCalled = false;
  let createJobCalled = false;

  process.env.NODE_ENV = 'development';
  db.isConfigured = () => true;
  db.withTransaction = async (fn) => fn({});
  repos.catalog.findPackageById = async (id) => (id === PKG_UUID ? {
    id: PKG_UUID,
    name: 'Daily Car Cleaning + 2 Wash',
    includes_dcc: true,
    includes_car: true,
    includes_solar: false,
    items: [
      { service_id: WASH_SVC_UUID, service_name: 'Car Foam Wash', service_category: 'car_wash', quantity: 2 },
      { service_id: DCC_SVC_UUID, service_name: 'Daily Car Cleaning', service_category: 'dcc', quantity: 1 }
    ]
  } : null);
  repos.catalog.findServiceById = async (id) => {
    if (id === WASH_SVC_UUID) return { id: WASH_SVC_UUID, name: 'Car Foam Wash', category: 'car_wash' };
    if (id === DCC_SVC_UUID) return { id: DCC_SVC_UUID, name: 'Daily Car Cleaning', category: 'dcc' };
    return null;
  };
  repos.customers.findById = async (id) => (id === CUSTOMER_UUID ? { id: CUSTOMER_UUID, name: 'Shubham Rai' } : null);
  repos.serviceLocations.findById = async (id) => (id === LOCATION_UUID ? { id: LOCATION_UUID, customer_id: CUSTOMER_UUID } : null);
  repos.vehicles.findById = async (id) => (id === NEW_VEHICLE_UUID ? { id: NEW_VEHICLE_UUID, customer_id: CUSTOMER_UUID } : null);
  repos.staff.findById = async (id) => (id === DCC_STAFF_UUID ? {
    id: DCC_STAFF_UUID,
    staff_code: 'STF01',
    name: 'Gaurav Kr Gupta',
    is_active: true,
    can_dcc: true,
    can_car_wash: false,
    can_solar: false,
    can_detailing: false
  } : null);
  repos.staff.findByStaffCode = async (code) => (String(code).toUpperCase() === 'STF01' ? repos.staff.findById(DCC_STAFF_UUID) : null);
  repos.bookings.findById = async () => null;
  repos.bookings.createBooking = async (input) => {
    createdDccBookingInput = input;
    return { id: '99999999-8888-4777-8666-555555555555', ...input, status: 'active' };
  };
  repos.bookings.decrementRemainingCount = async () => {
    decrementCalled = true;
    return null;
  };
  repos.serviceJobs.createJob = async () => {
    createJobCalled = true;
    return { id: '88888888-7777-4666-8555-444444444444' };
  };

  try {
    // 2a. Standard new DCC + 2 Wash package booking on a new car with DCC-only staff
    const res = await bookingService.createBooking({
      customerId: CUSTOMER_UUID,
      vehicleId: NEW_VEHICLE_UUID,
      locationId: LOCATION_UUID,
      serviceId: null,
      serviceType: 'Daily Car Cleaning + 2 Wash',
      serviceCategoryId: 'dcc',
      servicePrice: 1900,
      paymentStatus: 'unpaid',
      bookingId: null,
      entitlementAccountId: null,
      packageId: PKG_UUID,
      staffId: 'STF01'
    }, 'admin');

    assert.strictEqual(res.success, true);
    assert.strictEqual(decrementCalled, false, 'Must not decrement entitlement when purchasing a new package');
    assert.strictEqual(createJobCalled, false, 'DCC package purchase must create a DCC booking, not a single service_job');
    assert.ok(createdDccBookingInput, 'Must call repos.bookings.createBooking');
    assert.strictEqual(createdDccBookingInput.packageId, PKG_UUID);
    assert.strictEqual(createdDccBookingInput.serviceId, DCC_SVC_UUID);
    assert.strictEqual(createdDccBookingInput.vehicleId, NEW_VEHICLE_UUID);
    assert.strictEqual(createdDccBookingInput.assignedDccStaffId, DCC_STAFF_UUID);

    // 2b. Stale client compatibility: even if entitlementAccountId === packageId (without bookingId), must not fail
    createdDccBookingInput = null;
    const resStale = await bookingService.createBooking({
      customerId: CUSTOMER_UUID,
      vehicleId: NEW_VEHICLE_UUID,
      locationId: LOCATION_UUID,
      serviceId: WASH_SVC_UUID,
      serviceType: 'Daily Car Cleaning + 2 Wash',
      serviceCategoryId: 'dcc',
      servicePrice: 1900,
      paymentStatus: 'unpaid',
      bookingId: null,
      entitlementAccountId: PKG_UUID,
      packageId: PKG_UUID,
      staffId: 'STF01'
    }, 'admin');

    assert.strictEqual(resStale.success, true);
    assert.strictEqual(decrementCalled, false);
    assert.ok(createdDccBookingInput);

    // 2c. Real invalid entitlement redemption must still fail closed
    await assert.rejects(
      () => bookingService.createBooking({
        customerId: CUSTOMER_UUID,
        vehicleId: NEW_VEHICLE_UUID,
        locationId: LOCATION_UUID,
        serviceId: WASH_SVC_UUID,
        serviceType: 'Car Foam Wash',
        serviceCategoryId: 'car_wash',
        bookingId: MISSING_BOOKING_UUID,
        entitlementAccountId: MISSING_BOOKING_UUID,
        packageId: null
      }, 'admin'),
      /Selected package entitlement has no remaining visits or is no longer active\./
    );
  } finally {
    process.env.NODE_ENV = orig.nodeEnv;
    db.isConfigured = orig.isConfigured;
    db.withTransaction = orig.withTransaction;
    repos.catalog.findPackageById = orig.findPackageById;
    repos.catalog.findServiceById = orig.findServiceById;
    repos.customers.findById = orig.findCustomerById;
    repos.serviceLocations.findById = orig.findLocationById;
    repos.vehicles.findById = orig.findVehicleById;
    repos.staff.findById = orig.findStaffById;
    repos.staff.findByStaffCode = orig.findStaffByCode;
    repos.bookings.findById = orig.findBookingById;
    repos.bookings.createBooking = orig.createBooking;
    repos.bookings.decrementRemainingCount = orig.decrementRemainingCount;
    repos.serviceJobs.createJob = orig.createJob;
  }
}

runBackendChecks()
  .then(() => {
    console.log('All DCC Package Booking Creation QA checks passed!');
  })
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
