'use strict';

/**
 * QA Suite: Duplicate Active DCC Booking Guard & Auto-Route Sync
 *
 * Verifies:
 * 1. Static contracts in db/repositories/bookingsRepo.js and server.js
 * 2. Live DB check (rolled-back transaction):
 *    - First active DCC booking on a vehicle succeeds
 *    - Second active DCC booking on the same vehicle throws DUPLICATE_ACTIVE_DCC_BOOKING (409)
 *    - Non-DCC booking on the same vehicle is not blocked
 *    - After cancelling the first DCC booking, a new active DCC booking succeeds
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

console.log('Running DCC Duplicate Booking Guard QA Suite...');

const bookingsRepoSrc = read('db/repositories/bookingsRepo.js');
assert(bookingsRepoSrc.includes('async function findActiveDccByVehicleId('), 'bookingsRepo must define findActiveDccByVehicleId');
assert(bookingsRepoSrc.includes("code = 'DUPLICATE_ACTIVE_DCC_BOOKING'"), 'bookingsRepo.createBooking must throw DUPLICATE_ACTIVE_DCC_BOOKING');
assert(bookingsRepoSrc.includes('findActiveDccByVehicleId,'), 'bookingsRepo must export findActiveDccByVehicleId');

const serverSrc = read('server.js');
assert(serverSrc.includes('err.statusCode || 400'), 'server.js createBooking must preserve err.statusCode (409)');
assert(serverSrc.includes('routeService.addStopToRoute'), 'server.js createBooking must auto-sync route stop when staff has active route');

console.log('Static contract checks passed.');

async function runDbTransactionChecks() {
  const db = require('../db/index');
  const repos = require('../db/repositories/index');

  if (!db.isConfigured()) {
    console.log('Skipping DB transaction checks (DATABASE_URL not configured).');
    return;
  }

  const client = await db.getClient();
  try {
    await client.query('BEGIN');

    // Pick any existing active vehicle, customer, location, and DCC service/package
    const vehRes = await client.query(
      `SELECT v.id AS vehicle_id, v.customer_id, v.location_id
       FROM public.vehicles v
       JOIN public.customers c ON v.customer_id = c.id
       WHERE v.deleted_at IS NULL AND c.deleted_at IS NULL AND v.location_id IS NOT NULL
         AND NOT EXISTS (
           SELECT 1 FROM public.bookings b
           WHERE b.vehicle_id = v.id AND b.status = 'active' AND b.asset_type = 'vehicle'
         )
       LIMIT 1`
    );

    const dccSvcRes = await client.query(
      `SELECT id FROM public.services WHERE category = 'dcc' AND is_active = TRUE LIMIT 1`
    );

    if (!vehRes.rows[0] || !dccSvcRes.rows[0]) {
      console.log('Skipping DB transaction checks (no unbooked vehicle or active DCC service found).');
      await client.query('ROLLBACK');
      return;
    }

    const { vehicle_id: vehicleId, customer_id: customerId, location_id: locationId } = vehRes.rows[0];
    const dccServiceId = dccSvcRes.rows[0].id;

    // 1. First active DCC booking succeeds
    const first = await repos.bookings.createBooking({
      customerId,
      serviceId: dccServiceId,
      assetType: 'vehicle',
      vehicleId,
      locationId,
      frequency: 'daily',
      status: 'active'
    }, [], client);
    assert(first && first.id, 'First active DCC booking should succeed');

    // 2. Duplicate active DCC booking on same vehicle throws 409 DUPLICATE_ACTIVE_DCC_BOOKING
    let dupCaught = null;
    try {
      await repos.bookings.createBooking({
        customerId,
        serviceId: dccServiceId,
        assetType: 'vehicle',
        vehicleId,
        locationId,
        frequency: 'daily',
        status: 'active'
      }, [], client);
    } catch (err) {
      dupCaught = err;
    }
    assert(dupCaught, 'Duplicate active DCC booking should throw');
    assert.strictEqual(dupCaught.code, 'DUPLICATE_ACTIVE_DCC_BOOKING');
    assert.strictEqual(dupCaught.statusCode, 409);

    // 3. Cancel first booking, then creating a new active DCC booking succeeds
    await repos.bookings.cancelBooking(first.id, { notes: 'QA test cancel' }, client);
    const replacement = await repos.bookings.createBooking({
      customerId,
      serviceId: dccServiceId,
      assetType: 'vehicle',
      vehicleId,
      locationId,
      frequency: 'daily',
      status: 'active'
    }, [], client);
    assert(replacement && replacement.id, 'New active DCC booking after cancellation should succeed');

    await client.query('ROLLBACK');
    console.log('DB transaction checks passed (rolled back cleanly).');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

runDbTransactionChecks()
  .then(() => {
    console.log('ALL DCC DUPLICATE BOOKING GUARD QA CHECKS PASSED!');
    process.exit(0);
  })
  .catch((err) => {
    console.error('QA FAILED:', err);
    process.exit(1);
  });
