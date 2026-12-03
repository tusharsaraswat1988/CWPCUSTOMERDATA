'use strict';

/**
 * QA Regression Suite: DCC Route Plan <-> Assign Booking Sync
 *
 * Verifies:
 * 1. bookingsRepo BOOKING_SELECT_BASE joins active route_stops/routes with active+DCC guards
 * 2. adminService.getAllCustomers joins active route_stops/routes without `assigned_dcc_staff_id IS NOT NULL` bug
 * 3. routeService syncs bookings.assigned_dcc_staff_id on assignStaffToRoute, unassignStaffFromRoute,
 *    addStopToRoute, removeStopFromRoute, moveStopBetweenRoutes, deleteRoute
 * 4. server.js updateBooking prevents split-brain (409) when mutating staff on a route-managed DCC booking
 * 5. v2-bookings.js adaptDccBooking maps routeId/routeName/cancelled status and routes DCC route-managed actions
 * 6. Cache-busting version bumped in public/admin-v2/index.html
 * 7. Optional --live-db end-to-end DB verification (addStopToRoute, Non-DCC isolation, moveStopBetweenRoutes,
 *    removeStopFromRoute, assignStaffToRoute from NULL) with full cleanup.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

console.log('Running DCC Route <-> Booking Sync QA Suite...');

// 1. Static & contract checks
const bookingsRepoSrc = read('db/repositories/bookingsRepo.js');
assert(bookingsRepoSrc.includes('LEFT JOIN LATERAL'), 'bookingsRepo must join route_stops/routes via LATERAL');
assert(bookingsRepoSrc.includes("b.status = 'active'"), 'bookingsRepo lateral join must guard against cancelled/expired bookings');
assert(bookingsRepoSrc.includes("b.asset_type = 'vehicle'"), 'bookingsRepo lateral join must restrict to vehicle bookings');
assert(bookingsRepoSrc.includes("svc.category = 'dcc'"), 'bookingsRepo lateral join must restrict to DCC bookings');
assert(bookingsRepoSrc.includes('WHEN r_info.route_id IS NOT NULL THEN r_info.route_staff_id'), 'bookingsRepo must prioritize route staff when on an active route');

const adminServiceSrc = read('services/adminService.js');
assert(!adminServiceSrc.includes('b.assigned_dcc_staff_id IS NOT NULL AND b.vehicle_id IS NOT NULL AND rs.vehicle_id = b.vehicle_id'), 'adminService.getAllCustomers must not skip bookings with NULL assigned_dcc_staff_id');
assert(adminServiceSrc.includes('routeName: activeSub?.route_name'), 'adminService.getAllCustomers must expose routeName');

const routeServiceSrc = read('services/routeService.js');
assert(!routeServiceSrc.includes('b.assigned_dcc_staff_id IS NOT NULL))'), 'routeService must not skip bookings with NULL assigned_dcc_staff_id');
assert(routeServiceSrc.includes('syncBookingStaffForRoute'), 'routeService must use syncBookingStaffForRoute');
assert(routeServiceSrc.includes('syncBookingStaffForStop'), 'routeService must use syncBookingStaffForStop');
assert(routeServiceSrc.includes('resolveActiveDccBookingIdForVehicle'), 'routeService.addStopToRoute must resolve missing bookingId');

const serverSrc = read('server.js');
assert(serverSrc.includes("code: 'ROUTE_MANAGED_BOOKING'"), 'server.js updateBooking must guard against route-managed DCC split-brain');

const v2BookingsSrc = read('public/admin-v2/js/v2-bookings.js');
assert(v2BookingsSrc.includes('routeId: b.route_id || b.routeId || null') || v2BookingsSrc.includes('const routeId = b.route_id || b.routeId || null;'), 'v2-bookings.js must map routeId');
assert(v2BookingsSrc.includes('data-bk-action="manage-route"'), 'v2-bookings.js must route route-managed DCC actions to DCC Route Plan');

const indexHtml = read('public/admin-v2/index.html');
const verMatch = indexHtml.match(/v2-bookings\.js\?v=([0-9.]+)/);
assert(verMatch && verMatch[1] >= '2.3.5', `v2-bookings.js cache-buster must be >= 2.3.5, got ${verMatch && verMatch[1]}`);

// 2. Unit test v2-bookings.js adaptDccBooking logic in sandbox
{
  const fnMatch = v2BookingsSrc.match(/function adaptDccBooking\(b\)\s*\{[\s\S]*?\n  \}/);
  assert(fnMatch, 'adaptDccBooking must exist in v2-bookings.js');
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(`${fnMatch[0]}\nthis.adaptDccBooking = adaptDccBooking;`, ctx);

  const routed = ctx.adaptDccBooking({
    id: 'bk-1',
    customer_id: 'cust-1',
    customer_name: 'Tushar Saraswat',
    customer_phone: '8707488250',
    registration_no: 'UP65FQ0948',
    package_name: 'Daily Car Cleaning Only',
    start_date: '2026-11-30',
    address_text: 'Location via Google Maps Link',
    assigned_dcc_staff_id: 'stf-2',
    assigned_dcc_staff_name: 'Gaurav Kr Gupta',
    route_id: 'rt-1',
    route_name: 'Naria to Kamachha',
    route_sequence_order: 12,
    status: 'active'
  });
  assert.strictEqual(routed.staffId, 'stf-2');
  assert.strictEqual(routed.staffName, 'Gaurav Kr Gupta');
  assert.strictEqual(routed.status, 'assigned');
  assert.strictEqual(routed.routeId, 'rt-1');
  assert.strictEqual(routed.routeName, 'Naria to Kamachha');

  const cancelled = ctx.adaptDccBooking({
    id: 'bk-2',
    customer_id: 'cust-2',
    customer_name: 'Cancelled Customer',
    assigned_dcc_staff_id: null,
    status: 'cancelled'
  });
  assert.strictEqual(cancelled.status, 'cancelled');
  assert.strictEqual(cancelled.staffName, 'Unassigned');
}

console.log('Static & unit checks passed.');

async function runLiveDbChecks() {
  if (fs.existsSync(path.join(ROOT, '.env'))) {
    for (const l of fs.readFileSync(path.join(ROOT, '.env'), 'utf8').split(/\r?\n/)) {
      const i = l.indexOf('=');
      if (i > 0) {
        const k = l.slice(0, i).trim();
        if (!k.startsWith('#') && !process.env[k]) {
          process.env[k] = l.slice(i + 1).trim().replace(/^['"]|['"]$/g, '');
        }
      }
    }
  }
  const db = require('../db/index');
  const repos = require('../db/repositories/index');
  const routeService = require('../services/routeService');
  const adminService = require('../services/adminService');

  const suffix = Date.now().toString(36);
  const created = { custId: null, locId: null, vehId: null, staff1Id: null, staff2Id: null, route1Id: null, route2Id: null, dccBookingId: null, washBookingId: null };

  try {
    const cust = await repos.customers.createCustomer({
      customerCode: `SYNCQA-${suffix}`,
      name: `Sync QA Customer ${suffix}`,
      phone: `99${String(Date.now()).slice(-8)}`,
      interestedService: 'Daily Car Cleaning',
      isActive: true
    });
    created.custId = cust.id;

    const loc = await repos.serviceLocations.createLocation({
      customerId: cust.id,
      label: 'Home',
      addressText: 'Naria Road, Varanasi',
      isPrimary: true
    });
    created.locId = loc.id;

    const veh = await repos.vehicles.createVehicle({
      customerId: cust.id,
      locationId: loc.id,
      registrationNo: `UP65QA${String(Date.now()).slice(-4)}`,
      carModel: 'Swift',
      seaterType: '5_seater'
    });
    created.vehId = veh.id;

    const s1 = await repos.staff.createStaff({
      staffCode: `SQ1${suffix.slice(-4).toUpperCase()}`,
      name: `Sync Staff One ${suffix}`,
      phone: `98${String(Date.now()).slice(-8)}`,
      pinHash: '000000',
      canDcc: true,
      status: 'Active'
    });
    created.staff1Id = s1.id;

    const s2 = await repos.staff.createStaff({
      staffCode: `SQ2${suffix.slice(-4).toUpperCase()}`,
      name: `Sync Staff Two ${suffix}`,
      phone: `97${String(Date.now()).slice(-8)}`,
      pinHash: '000000',
      canDcc: true,
      status: 'Active'
    });
    created.staff2Id = s2.id;

    const dccSvcs = await repos.catalog.findAllServices({ category: 'dcc', activeOnly: true });
    const washSvcs = await repos.catalog.findAllServices({ category: 'car_wash', activeOnly: true });
    assert(dccSvcs.length > 0 && washSvcs.length > 0, 'Catalog must have dcc and car_wash services');

    // Create DCC booking initially UNASSIGNED (assignedDccStaffId = null)
    const dccBk = await repos.bookings.createBooking({
      customerId: cust.id,
      serviceId: dccSvcs[0].id,
      assetType: 'vehicle',
      vehicleId: veh.id,
      locationId: loc.id,
      assignedDccStaffId: null,
      frequency: 'daily',
      status: 'active'
    });
    created.dccBookingId = dccBk.id;

    // Create Non-DCC Car Wash booking on same vehicle (must stay unassigned!)
    const washBk = await repos.bookings.createBooking({
      customerId: cust.id,
      serviceId: washSvcs[0].id,
      assetType: 'vehicle',
      vehicleId: veh.id,
      locationId: loc.id,
      assignedDccStaffId: null,
      frequency: 'one_time',
      status: 'active'
    });
    created.washBookingId = washBk.id;

    // Create Route 1 already assigned to staff 1
    const r1 = (await routeService.createRoute({
      name: `Sync QA Route 1 ${suffix}`,
      area: 'Naria',
      staffId: s1.id
    })).route;
    created.route1Id = r1.id;

    const r2 = (await routeService.createRoute({
      name: `Sync QA Route 2 ${suffix}`,
      area: 'Kamachha',
      staffId: s2.id
    })).route;
    created.route2Id = r2.id;

    // Add stop WITHOUT bookingId -> must link bookingId, sync assigned_dcc_staff_id for DCC ONLY
    const addRes = await routeService.addStopToRoute({ routeId: r1.id, vehicleId: veh.id });
    assert(addRes.stop.booking_id === dccBk.id, 'addStopToRoute must auto-link active DCC booking_id');

    const fetchedDcc = await repos.bookings.findById(dccBk.id);
    const fetchedWash = await repos.bookings.findById(washBk.id);
    assert.strictEqual(fetchedDcc.assigned_dcc_staff_id, s1.id, 'DCC booking must resolve staff 1 after addStopToRoute');
    assert.strictEqual(fetchedDcc.route_id, r1.id);
    assert.strictEqual(fetchedDcc.route_name, r1.name);
    assert.strictEqual(fetchedWash.assigned_dcc_staff_id, null, 'Non-DCC booking on same vehicle must NOT inherit DCC route staff');

    // Verify getAllCustomers also shows staff 1
    const custRows = await adminService.getAllCustomers({ search: cust.customer_code });
    const foundCust = custRows.find(c => c.id === cust.id);
    assert(foundCust && foundCust.staffName === s1.name, 'getAllCustomers must resolve route staff even when booking was originally unassigned');

    // Move stop to Route 2 (staff 2)
    await routeService.moveStopBetweenRoutes({ sourceRouteId: r1.id, targetRouteId: r2.id, stopId: addRes.stop.id });
    const afterMove = await repos.bookings.findById(dccBk.id);
    assert.strictEqual(afterMove.assigned_dcc_staff_id, s2.id, 'DCC booking must update to staff 2 after moveStopBetweenRoutes');
    assert.strictEqual(afterMove.route_id, r2.id);

    // Unassign staff from Route 2 -> must clear assigned_dcc_staff_id
    await routeService.unassignStaffFromRoute({ routeId: r2.id });
    const afterUnassign = await repos.bookings.findById(dccBk.id);
    assert.strictEqual(afterUnassign.assigned_dcc_staff_id, null, 'DCC booking must become unassigned when route staff is unassigned');

    // Re-assign staff 1 to Route 2 when assigned_dcc_staff_id was NULL -> must update (no NULL-skip bug!)
    await routeService.assignStaffToRoute({ routeId: r2.id, staffId: s1.id });
    const afterReassign = await repos.bookings.findById(dccBk.id);
    assert.strictEqual(afterReassign.assigned_dcc_staff_id, s1.id, 'assignStaffToRoute must update bookings even if assigned_dcc_staff_id was NULL');

    // Remove stop -> must clear assigned_dcc_staff_id
    await routeService.removeStopFromRoute({ stopId: addRes.stop.id });
    const afterRemove = await repos.bookings.findById(dccBk.id);
    assert.strictEqual(afterRemove.assigned_dcc_staff_id, null, 'removeStopFromRoute must clear assigned_dcc_staff_id');
    assert.strictEqual(afterRemove.route_id, null);

    console.log('Live DB integration checks passed!');
  } finally {
    // Cleanup all QA test rows cleanly
    await db.query('DELETE FROM public.dcc_daily_jobs WHERE customer_id = $1', [created.custId]).catch(() => {});
    if (created.vehId) await db.query('DELETE FROM public.route_stops WHERE vehicle_id = $1', [created.vehId]).catch(() => {});
    if (created.route1Id) await db.query('DELETE FROM public.routes WHERE id = $1', [created.route1Id]).catch(() => {});
    if (created.route2Id) await db.query('DELETE FROM public.routes WHERE id = $1', [created.route2Id]).catch(() => {});
    if (created.custId) {
      await db.query('DELETE FROM public.bookings WHERE customer_id = $1', [created.custId]).catch(() => {});
      await db.query('DELETE FROM public.vehicles WHERE customer_id = $1', [created.custId]).catch(() => {});
      await db.query('DELETE FROM public.service_locations WHERE customer_id = $1', [created.custId]).catch(() => {});
      await db.query('DELETE FROM public.customers WHERE id = $1', [created.custId]).catch(() => {});
    }
    if (created.staff1Id) await db.query('DELETE FROM public.staff WHERE id = $1', [created.staff1Id]).catch(() => {});
    if (created.staff2Id) await db.query('DELETE FROM public.staff WHERE id = $1', [created.staff2Id]).catch(() => {});
    await db.end?.().catch(() => {});
  }
}

if (process.argv.includes('--live-db')) {
  runLiveDbChecks()
    .then(() => {
      console.log('ALL DCC ROUTE <-> BOOKING SYNC QA CHECKS PASSED!');
      process.exit(0);
    })
    .catch((err) => {
      console.error('Live DB check failed:', err);
      process.exit(1);
    });
} else {
  console.log('ALL DCC ROUTE <-> BOOKING SYNC QA CHECKS PASSED!');
}
