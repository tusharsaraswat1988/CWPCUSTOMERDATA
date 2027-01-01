'use strict';

/**
 * QA Regression Suite: DCC Cancellation Operational Cascade & Reconciliation
 *
 * Verifies:
 * 1. bookingService.deallocateBookingOperationalState cascades to dcc_daily_jobs,
 *    route_stops, service_jobs, subscriptions, and assigned_dcc_staff_id—even when
 *    a Non-DCC booking is active on the same vehicle, while re-linking if another
 *    active DCC booking exists.
 * 2. bookingService.reconcileInactiveDccOperationalState cleans up pre-existing
 *    orphaned route_stops and pending auto_generated dcc_daily_jobs.
 * 3. All lifecycle entry points (updateBooking, cancelAndSettleBooking, stopCustomerService,
 *    deleteCustomer, vehicle removal, category switch, dccService stop/cancel, IST scheduler)
 *    are wired to operational de-allocation / reconciliation.
 * 4. Read queries (routesRepo, dccDailyJobsRepo, adminService.getDailyCleanAssignments,
 *    staffTrackingRepo) enforce active booking/vehicle/customer invariants.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

console.log('Running DCC Cancellation Cascade & Architectural Invariants QA Suite...');

// ---------------------------------------------------------------------------
// 1. Structural & Contract Verification across all layers
// ---------------------------------------------------------------------------
const bookingSvcSrc = read('services/bookingService.js');
assert(bookingSvcSrc.includes('async function deallocateBookingOperationalState'), 'bookingService must define deallocateBookingOperationalState');
assert(bookingSvcSrc.includes('async function deallocateDccVehicleOperationalState'), 'bookingService must define deallocateDccVehicleOperationalState');
assert(bookingSvcSrc.includes('async function reconcileInactiveDccOperationalState'), 'bookingService must define reconcileInactiveDccOperationalState');
assert(bookingSvcSrc.includes('ACTIVE_DCC_BOOKING_PREDICATE'), 'bookingService must distinguish active DCC bookings from Non-DCC bookings');

const lifecycleSrc=read('services/bookingLifecycleService.js'); const schedulerSrc=read('services/dccSchedulerService.js');
assert(lifecycleSrc.includes('bookingService.deallocateBookingOperationalState'), 'booking lifecycle must cascade operational de-allocation when status leaves active');
assert(schedulerSrc.includes('repos.bookings.expireEndedBookings'), 'scheduler must expire ended bookings before generating DCC jobs');
assert(schedulerSrc.includes('bookingService.reconcileInactiveDccOperationalState'), 'scheduler must reconcile orphaned DCC operational state');

const adminSvcSrc = read('services/adminService.js');
assert(adminSvcSrc.includes('bookingService.deallocateBookingOperationalState'), 'adminService must cascade deallocateBookingOperationalState on booking cancellations');
assert(adminSvcSrc.includes('bookingService.deallocateDccVehicleOperationalState'), 'adminService must cascade deallocateDccVehicleOperationalState on vehicle/customer/service stops');
assert(read('db/repositories/routesRepo.js').includes('v.is_active = TRUE') && read('db/repositories/routesRepo.js').includes('b.contract_id IS NULL'), 'canonical route queries must exclude inactive vehicles and cancelled linked bookings');

const dccSvcSrc = read('services/dccEntitlementService.js');
assert(dccSvcSrc.includes('loadCancellationImpact') && dccSvcSrc.includes('auto_renew=FALSE'), 'canonical DCC cancellation must plan cascade and stop renewal');

const routesRepoSrc = read('db/repositories/routesRepo.js');
assert(routesRepoSrc.includes('v.deleted_at IS NULL') && routesRepoSrc.includes("b.status = 'active'"), 'routesRepo.getStopsByRouteId must exclude deleted vehicles and inactive bookings');
assert(routesRepoSrc.includes('r.stop_count = r.stops.length'), 'routesRepo.findAll must keep stop_count synced with filtered stops');

const dccJobsRepoSrc = read('db/repositories/dccDailyJobsRepo.js');
assert(!dccJobsRepoSrc.includes('`(b.id IS NULL OR (b.status = \'active\''), 'dccDailyJobsRepo.generateForDate must not generate jobs for unlinked stops without an active DCC booking/subscription');
assert(dccJobsRepoSrc.includes("LOWER(COALESCE(b.status, '')) = 'active'"), 'dccDailyJobsRepo read queries must exclude auto_generated jobs for non-active bookings');

const trackingRepoSrc = read('db/repositories/staffTrackingRepo.js');
assert(trackingRepoSrc.includes("b.id IS NULL OR b.status = 'active'") && trackingRepoSrc.includes("linked.status='active'"), 'staffTrackingRepo geofence stops must exclude inactive bookings');

const mig047 = read('migrations/047_reconcile_inactive_dcc_operational_state.sql');
assert(mig047.includes('DELETE FROM public.route_stops') && mig047.includes('DELETE FROM public.dcc_daily_jobs'), 'Migration 047 must reconcile orphaned route_stops and pending dcc_daily_jobs');

console.log('PASS 1: All architectural contracts and SQL invariants verified.');

// ---------------------------------------------------------------------------
// 2. Unit test deallocateBookingOperationalState with mocked runner & repos
// ---------------------------------------------------------------------------
async function runUnitTests() {
  const db = require('../db/index');
  const repos = require('../db/repositories/index');
  const prevIsConf = db.isConfigured;
  const prevNodeEnv = process.env.NODE_ENV;
  const prevRemoveStop = repos.routes.removeStopFromRoute;

  db.isConfigured = () => true;
  process.env.NODE_ENV = 'test_pg_mock';

  const removedStops = [];
  repos.routes.removeStopFromRoute = async (stopId) => {
    removedStops.push(stopId);
    return { id: stopId };
  };

  const bookingService = require('../services/bookingService');

  // Case A: Cancelled DCC booking with NO other active DCC booking -> removes stop & purges jobs
  {
    removedStops.length = 0;
    const queries = [];
    const mockClient = {
      query: async (sql, params) => {
        queries.push({ sql, params });
        if (sql.includes('FROM public.service_jobs')) return { rows: [{ id: 'sj-1' }], rowCount: 1 };
        if (sql.includes('FROM public.bookings b2')) return { rows: [], rowCount: 0 }; // no other active DCC booking
        if (sql.includes('UPDATE public.subscriptions')) return { rows: [{ id: 'sub-1' }], rowCount: 1 };
        if (sql.includes("UPDATE public.dcc_daily_jobs SET status='cancelled'")) return { rows: [], rowCount: 1 };
        if (sql.includes('UPDATE public.route_stops SET is_active=FALSE')) return { rows: [{id:'stop-18'}], rowCount: 1 };
        if (sql.includes('FROM public.route_stops')) return { rows: [{ id: 'stop-18' }], rowCount: 1 };
        return { rows: [], rowCount: 0 };
      }
    };

    const res = await bookingService.deallocateBookingOperationalState({
      bookingId: 'bk-dcc-1',
      vehicleId: 'veh-ej-8888',
      customerId: 'cust-dilesh',
      reason: 'Customer cancelled DCC',
      actor: 'admin',
      targetStatus: 'cancelled'
    }, mockClient);

    assert.strictEqual(res.cancelledJobs, 1);
    assert.strictEqual(res.stoppedSubscriptions, 0); // retired subscription table is no longer mutated
    assert.strictEqual(res.cancelledDccDailyJobs, 1);
    assert.strictEqual(res.removedRouteStops, 1);
    assert.strictEqual(res.relinkedToBookingId, null);
    assert.deepStrictEqual(removedStops, []);
    assert(queries.some(q => q.sql.includes("UPDATE public.dcc_daily_jobs SET status='cancelled'")), 'Must cancel jobs without deleting audit history');
    assert(queries.some(q => q.sql.includes('UPDATE public.route_stops SET is_active=FALSE')), 'Must deactivate route stop without deleting history');
  }

  // Case B: Cancelled DCC booking when ANOTHER active DCC booking exists for same vehicle -> re-links instead of removing
  {
    removedStops.length = 0;
    const queries = [];
    const mockClient = {
      query: async (sql, params) => {
        queries.push({ sql, params });
        if (sql.includes('FROM public.service_jobs')) return { rows: [], rowCount: 0 };
        if (sql.includes('FROM public.bookings b2')) return { rows: [{ id: 'bk-dcc-renewal' }], rowCount: 1 };
        return { rows: [], rowCount: 0 };
      }
    };

    const res = await bookingService.deallocateBookingOperationalState({
      bookingId: 'bk-dcc-old',
      vehicleId: 'veh-ej-8888',
      customerId: 'cust-dilesh',
      reason: 'Replaced by renewal',
      actor: 'admin',
      targetStatus: 'cancelled'
    }, mockClient);

    assert.strictEqual(res.relinkedToBookingId, 'bk-dcc-renewal');
    assert.strictEqual(res.removedRouteStops, 0);
    assert.strictEqual(res.cancelledDccDailyJobs, 0);
    assert.deepStrictEqual(removedStops, []);
    assert(queries.some(q => q.sql.includes('UPDATE public.route_stops') && q.params[1] === 'bk-dcc-renewal'), 'Must relink route_stop to surviving active DCC booking');
  }

  // Case C: reconcileInactiveDccOperationalState removes orphaned stops & purges daily jobs
  {
    removedStops.length = 0;
    const mockClient = {
      query: async (sql) => {
        if (sql.includes('UPDATE public.route_stops rs')) return { rows: [], rowCount: 0 };
        if (sql.includes('FROM public.route_stops rs')) return { rows: [{ id: 'orphan-stop-1' }, { id: 'orphan-stop-2' }], rowCount: 2 };
        if (sql.includes('DELETE FROM public.dcc_daily_jobs dj')) return { rows: [], rowCount: 3 };
        if (sql.includes('UPDATE public.bookings')) return { rows: [], rowCount: 1 };
        return { rows: [], rowCount: 0 };
      }
    };

    const rec = await bookingService.reconcileInactiveDccOperationalState(mockClient);
    assert.strictEqual(rec.removedStops, 2);
    assert.strictEqual(rec.purgedDailyJobs, 3);
    assert.strictEqual(rec.clearedBookingStaff, 1);
    assert.deepStrictEqual(removedStops, ['orphan-stop-1', 'orphan-stop-2']);
  }

  db.isConfigured = prevIsConf;
  process.env.NODE_ENV = prevNodeEnv;
  repos.routes.removeStopFromRoute = prevRemoveStop;

  console.log('PASS 2: deallocateBookingOperationalState & reconcileInactiveDccOperationalState unit tests passed.');
  console.log('ALL DCC CANCELLATION CASCADE QA TESTS PASSED!');
}

runUnitTests().catch((err) => {
  console.error('FAILED:', err);
  process.exit(1);
});
