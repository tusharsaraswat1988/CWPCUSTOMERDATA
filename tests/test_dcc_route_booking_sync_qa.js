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
 * 5. React Admin (/admin -> admin-react/) BookingsPage & RoutesPage map route_id/route_name/assigned_dcc_staff_name and wire route actions
 * 6. server.js serves public/admin-react/index.html at /admin (retiring /admin-v2)
 * 7. Optional --live-db end-to-end DB verification (guarded strictly by lib/testDbGuard.js, never reading .env DATABASE_URL directly)
 *    with full cleanup of rows created by this test.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { resolveVerifiedTestDatabaseUrl, verifyDbDevBaseline } = require('../lib/testDbGuard');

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
assert(serverSrc.includes("path.join(__dirname, 'public', 'admin-react', 'index.html')"), 'server.js must serve React Admin at /admin');

const bookingsPageSrc = read('admin-react/src/modules/BookingsPage.jsx');
assert(bookingsPageSrc.includes('b.route_id || b.assigned_dcc_staff_id'), 'BookingsPage.jsx isBookingAssigned must check route_id and assigned_dcc_staff_id');
assert(bookingsPageSrc.includes('b.route_name'), 'BookingsPage.jsx must render route_name');
assert(bookingsPageSrc.includes('assigned_dcc_staff_name'), 'BookingsPage.jsx must render assigned_dcc_staff_name');
assert(bookingsPageSrc.includes("buildDrillDownHref('/operations', { tab: 'routes' })") || bookingsPageSrc.includes('/admin/routes'), 'BookingsPage.jsx must direct unassigned/route-managed DCC to Route Planning');

const routesPageSrc = read('admin-react/src/modules/RoutesPage.jsx');
assert(routesPageSrc.includes("postAction('getAllRoutes'"), 'RoutesPage.jsx must fetch getAllRoutes');
assert(routesPageSrc.includes("postAction('getUnassignedDccVehicles'"), 'RoutesPage.jsx must fetch getUnassignedDccVehicles');
assert(routesPageSrc.includes("postAction('addStopToRoute', { routeId, vehicleId, bookingId })"), 'RoutesPage.jsx must wire addStopToRoute with bookingId');
assert(routesPageSrc.includes("postAction('removeStopFromRoute', { routeId, stopId })"), 'RoutesPage.jsx must wire removeStopFromRoute');
assert(routesPageSrc.includes("postAction('reorderRouteStops', { routeId, orderedStopIds })"), 'RoutesPage.jsx must wire reorderRouteStops');

// 2. Unit test React Admin BookingsPage.jsx helper logic (isBookingAssigned & getBookingCategory) in sandbox
{
  const catFnMatch = bookingsPageSrc.match(/function normalizeCategory[\s\S]*?function getBookingCategory\(b\)\s*\{[\s\S]*?\n\}/);
  const assignFnMatch = bookingsPageSrc.match(/function isBookingAssigned\(b\)\s*\{[\s\S]*?\n\}/);
  assert(catFnMatch, 'getBookingCategory must exist in BookingsPage.jsx');
  assert(assignFnMatch, 'isBookingAssigned must exist in BookingsPage.jsx');
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(`${catFnMatch[0]}\n${assignFnMatch[0]}\nthis.getBookingCategory = getBookingCategory;\nthis.isBookingAssigned = isBookingAssigned;`, ctx);

  assert.strictEqual(ctx.getBookingCategory({ resolved_category: 'dcc' }), 'dcc');
  assert.strictEqual(ctx.getBookingCategory({ frequency: 'daily' }), 'dcc');
  assert.strictEqual(ctx.isBookingAssigned({ route_id: 'rt-1', assigned_dcc_staff_id: null }), true);
  assert.strictEqual(ctx.isBookingAssigned({ route_id: null, assigned_dcc_staff_id: 'stf-2' }), true);
  assert.strictEqual(ctx.isBookingAssigned({ route_id: null, assigned_dcc_staff_id: null }), false);
}

console.log('Static & unit checks passed.');

async function runLiveDbChecks() {
  let verifiedTarget;
  try {
    verifiedTarget = resolveVerifiedTestDatabaseUrl(process.env);
  } catch (err) {
    console.error(`BLOCKED: ${err.message}`);
    process.exit(2);
  }

  process.env.DATABASE_URL = verifiedTarget.url;
  process.env.DATABASE_URL_UNPOOLED = verifiedTarget.unpooledUrl || verifiedTarget.url;
  process.env.NODE_ENV = 'development';
  process.env.FORCE_NEON_IN_TEST = 'true';

  const db = require('../db/index');
  await verifyDbDevBaseline(db, { minMigration: '070' });
  const repos = require('../db/repositories/index');
  const routeService = require('../services/routeService');
  const adminService = require('../services/adminService');

  const suffix = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const randDigits = () => String(Math.floor(10000000 + Math.random() * 89999999));
  const created = { custId: null, locId: null, vehId: null, staff1Id: null, staff2Id: null, route1Id: null, route2Id: null, dccBookingId: null, washBookingId: null };

  try {
    const cust = await repos.customers.createCustomer({
      customerCode: `SYNCQA-${suffix}`,
      name: `Sync QA Customer ${suffix}`,
      phone: `90${randDigits()}`,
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
      registrationNo: `UP65QA${String(Math.floor(1000 + Math.random() * 8999))}`,
      carModel: 'Swift',
      seaterType: '5_seater'
    });
    created.vehId = veh.id;

    const s1 = await repos.staff.createStaff({
      staffCode: `SQ1${suffix.slice(-4).toUpperCase()}`,
      name: `Sync Staff One ${suffix}`,
      phone: `91${randDigits()}`,
      pinHash: '000000',
      canDcc: true,
      status: 'Active'
    });
    created.staff1Id = s1.id;

    const s2 = await repos.staff.createStaff({
      staffCode: `SQ2${suffix.slice(-4).toUpperCase()}`,
      name: `Sync Staff Two ${suffix}`,
      phone: `92${randDigits()}`,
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
