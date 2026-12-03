'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const db = require('../db');
const repos = require('../db/repositories');
const bookingService = require('../services/bookingService');

console.log('Running Package Entitlement Redemption QA Suite...');

const root = path.resolve(__dirname, '..');
const bookingsJs = fs.readFileSync(path.join(root, 'public', 'admin-v2', 'js', 'v2-bookings.js'), 'utf8');
const indexHtml = fs.readFileSync(path.join(root, 'public', 'admin-v2', 'index.html'), 'utf8');

// 1. Admin V2 UI & cache-busting contract
assert(indexHtml.includes('v2-bookings.js?v=2.3.4'), 'admin-v2/index.html must reference v2-bookings.js?v=2.3.4');
assert(!/packageId:\s*entitlementAccountId\b/.test(bookingsJs), 'v2-bookings.js must not assign entitlementAccountId directly to packageId');
assert(/resolvedPackageId\s*=\s*entitlementAccountId[\s\S]*selectedEntitlement\?\.package_id\s*\|\|\s*null/.test(bookingsJs), 'v2-bookings.js must resolve packageId from selectedEntitlement.package_id when redeeming');

// 2. Backend bookingService.createBooking contract for entitlement redemption
async function runBackendContractChecks() {
  const BOOKING_UUID = '4b6eab77-9dae-489a-9c45-d7b19cb5b07d';
  const CATALOG_PKG_UUID = '11111111-2222-4333-8444-555555555555';
  const CUSTOMER_UUID = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
  const LOCATION_UUID = 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff';
  const VEHICLE_UUID = 'cccccccc-dddd-4eee-8fff-111111111111';
  const SERVICE_UUID = 'dddddddd-eeee-4fff-8aaa-222222222222';

  const orig = {
    isConfigured: db.isConfigured,
    withTransaction: db.withTransaction,
    nodeEnv: process.env.NODE_ENV,
    findPackageById: repos.catalog.findPackageById,
    findServiceById: repos.catalog.findServiceById,
    findCustomerById: repos.customers.findById,
    findLocationById: repos.serviceLocations.findById,
    findVehicleById: repos.vehicles.findById,
    decrementRemainingCount: repos.bookings.decrementRemainingCount,
    createJob: repos.serviceJobs.createJob
  };

  let decrementedId = null;
  let createdJobInput = null;

  process.env.NODE_ENV = 'development';
  db.isConfigured = () => true;
  db.withTransaction = async (fn) => fn({});
  repos.catalog.findPackageById = async (id) => (id === CATALOG_PKG_UUID ? { id: CATALOG_PKG_UUID, name: 'DCC Silver' } : null);
  repos.catalog.findServiceById = async (id) => (id === SERVICE_UUID ? { id: SERVICE_UUID, name: 'Car Wash', category: 'car_wash' } : null);
  repos.customers.findById = async (id) => (id === CUSTOMER_UUID ? { id: CUSTOMER_UUID, name: 'Vikram Vig' } : null);
  repos.serviceLocations.findById = async (id) => (id === LOCATION_UUID ? { id: LOCATION_UUID, customer_id: CUSTOMER_UUID } : null);
  repos.vehicles.findById = async (id) => (id === VEHICLE_UUID ? { id: VEHICLE_UUID, customer_id: CUSTOMER_UUID } : null);
  repos.bookings.decrementRemainingCount = async (id) => {
    decrementedId = id;
    return id === BOOKING_UUID ? { id: BOOKING_UUID, remaining_count: 1 } : null;
  };
  repos.serviceJobs.createJob = async (input) => {
    createdJobInput = input;
    return { id: '99999999-8888-4777-8666-555555555555', ...input };
  };

  try {
    // 2a. Sending bookings.id as packageId reproduces the failure
    await assert.rejects(
      () => bookingService.createBooking({
        customerId: CUSTOMER_UUID,
        vehicleId: VEHICLE_UUID,
        locationId: LOCATION_UUID,
        serviceId: SERVICE_UUID,
        serviceType: 'Car Wash',
        serviceCategoryId: 'car_wash',
        bookingId: BOOKING_UUID,
        entitlementAccountId: BOOKING_UUID,
        packageId: BOOKING_UUID
      }, 'admin'),
      new RegExp(`Package '${BOOKING_UUID}' does not exist`)
    );

    // 2b. Sending catalog package_id (or null) alongside bookingId/entitlementAccountId succeeds
    const resWithCatalogPkg = await bookingService.createBooking({
      customerId: CUSTOMER_UUID,
      vehicleId: VEHICLE_UUID,
      locationId: LOCATION_UUID,
      serviceId: SERVICE_UUID,
      serviceType: 'Car Wash',
      serviceCategoryId: 'car_wash',
      bookingId: BOOKING_UUID,
      entitlementAccountId: BOOKING_UUID,
      packageId: CATALOG_PKG_UUID
    }, 'admin');

    assert.strictEqual(resWithCatalogPkg.success, true);
    assert.strictEqual(decrementedId, BOOKING_UUID);
    assert.strictEqual(createdJobInput.bookingId, BOOKING_UUID);

    decrementedId = null;
    createdJobInput = null;
    const resWithoutPkg = await bookingService.createBooking({
      customerId: CUSTOMER_UUID,
      vehicleId: VEHICLE_UUID,
      locationId: LOCATION_UUID,
      serviceId: SERVICE_UUID,
      serviceType: 'Car Wash',
      serviceCategoryId: 'car_wash',
      bookingId: BOOKING_UUID,
      entitlementAccountId: BOOKING_UUID,
      packageId: null
    }, 'admin');

    assert.strictEqual(resWithoutPkg.success, true);
    assert.strictEqual(decrementedId, BOOKING_UUID);
    assert.strictEqual(createdJobInput.bookingId, BOOKING_UUID);
  } finally {
    process.env.NODE_ENV = orig.nodeEnv;
    db.isConfigured = orig.isConfigured;
    db.withTransaction = orig.withTransaction;
    repos.catalog.findPackageById = orig.findPackageById;
    repos.catalog.findServiceById = orig.findServiceById;
    repos.customers.findById = orig.findCustomerById;
    repos.serviceLocations.findById = orig.findLocationById;
    repos.vehicles.findById = orig.findVehicleById;
    repos.bookings.decrementRemainingCount = orig.decrementRemainingCount;
    repos.serviceJobs.createJob = orig.createJob;
  }
}

runBackendContractChecks()
  .then(() => {
    console.log('All Package Entitlement Redemption QA checks passed!');
  })
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
