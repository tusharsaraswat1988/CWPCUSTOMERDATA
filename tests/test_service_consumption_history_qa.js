/**
 * Service Consumption History & Entitlement Ledger Detail QA Suite (Workstream 04)
 * Covers Unit Tests (13A) and Real PostgreSQL DB-DEV Tests (13B).
 */
'use strict';

const assert = require('assert');
const { resolveVerifiedTestDatabaseUrl, verifyDbDevBaseline } = require('../lib/testDbGuard');
const entHist = require('../services/entitlementHistoryService');
const entSched = require('../services/entitlementEligibilityService');
const orgScopeService = require('../services/orgScopeService');
const bookingsRouter = require('../routes/v1/bookingsRouter');

let passed = 0;
let failed = 0;

function testSync(name, fn) {
  try {
    fn();
    console.log(`✅ PASS: ${name}`);
    passed++;
  } catch (err) {
    console.error(`❌ FAIL: ${name} -> ${err.message}`);
    failed++;
  }
}

async function testAsync(name, fn) {
  try {
    await fn();
    console.log(`✅ PASS: ${name}`);
    passed++;
  } catch (err) {
    console.error(`❌ FAIL: ${name} -> ${err.stack || err.message}`);
    failed++;
  }
}

function makeMockRes() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    writeHead(code, headers) {
      this.statusCode = code;
      this.headers = headers || {};
    },
    end(payload) {
      this.body = payload ? JSON.parse(payload) : null;
    },
  };
}

async function run() {
  console.log('\n=== WORKSTREAM 04: SERVICE CONSUMPTION HISTORY QA SUITE ===\n');

  // --- 13A. UNIT TESTS ---
  testSync('1.1 Unit: Event aggregation, chronological ordering & duplicate completion prevention', () => {
    const consumable = { id: 'c1', total_qty: 4, reserved_qty: 0, consumed_qty: 1 };
    const visitEvents = [
      { id: 'e1', service_job_id: 'j1', event_type: 'reserved', actor: 'admin', created_at: '2026-12-10T08:00:00Z', metadata: { scheduledDate: '2026-12-10', scheduledTime: '09:00' } },
      { id: 'e2', service_job_id: 'j1', event_type: 'completed', actor: 'staff', created_at: '2026-12-10T09:30:00Z', metadata: {} },
      { id: 'e3', service_job_id: 'j1', event_type: 'consumed', actor: 'staff', created_at: '2026-12-10T09:30:01Z', metadata: {} },
    ];
    const serviceJobs = [{ id: 'j1', status: 'completed', scheduled_date: '2026-12-10', assigned_staff_name: 'Danish' }];
    const { timeline, integrityWarnings } = entHist.assembleNonDccTimeline({ consumable, visitEvents, serviceJobs, auditLogs: [] });
    // e2 (completed) and e3 (consumed) for j1 must deduplicate into 1 completion event!
    assert.strictEqual(timeline.length, 2);
    assert.strictEqual(integrityWarnings.length, 0);
    const { events } = entHist.sortFilterAndPaginateTimeline(timeline);
    assert.strictEqual(events[0].eventType, 'consumed');
    assert.strictEqual(events[0].quantityDelta, 1);
    assert.strictEqual(events[0].statusLabel, 'Consumed');
    assert.strictEqual(events[1].eventType, 'reserved');
    assert.strictEqual(events[1].statusLabel, 'Reserved');
  });

  testSync('1.2 Unit: Legacy service_jobs without entitlement_visit_events & missing timestamp fallback', () => {
    const consumable = { id: 'c1', total_qty: 2, reserved_qty: 0, consumed_qty: 1 };
    const serviceJobs = [
      { id: 'j-leg', status: 'verified', scheduled_date: '2026-12-05', assigned_staff_name: 'Gaurav', created_at: null, completed_at: null },
    ];
    const { timeline } = entHist.assembleNonDccTimeline({ consumable, visitEvents: [], serviceJobs, auditLogs: [] });
    assert.strictEqual(timeline.length, 2);
    assert.ok(timeline.every((e) => e.isLegacyRecord === true));
    assert.ok(timeline.every((e) => e.timestampFallback === true));
  });

  testSync('1.3 Unit: DCC timeline separation (recurring model, no unit deduction)', () => {
    const dccJobs = [
      { id: 'd1', job_date: '2026-12-15', status: 'completed', completed_at: '2026-12-15T07:00:00Z', gps_verified: true, assigned_staff_name: 'Ravi' },
      { id: 'd2', job_date: '2026-12-16', status: 'missed', assigned_staff_name: 'Ravi' },
      { id: 'd3', job_date: '2026-12-17', status: 'car_not_available', assigned_staff_name: 'Ravi' },
    ];
    const { timeline, stats } = entHist.assembleDccTimeline({ dccJobs });
    assert.strictEqual(stats.totalJobs, 3);
    assert.strictEqual(stats.completedJobs, 1);
    assert.strictEqual(stats.missedJobs, 1);
    assert.strictEqual(stats.carNotAvailableJobs, 1);
    assert.ok(timeline.every((e) => e.quantityDelta === null));
  });

  testSync('1.4 Unit: Date range filtering, search, pagination & empty history', () => {
    const empty = entHist.sortFilterAndPaginateTimeline([], { page: 1, pageSize: 10 });
    assert.strictEqual(empty.events.length, 0);
    assert.strictEqual(empty.pagination.total, 0);

    const items = [
      { eventId: '1', eventDate: '2026-12-01', eventTimestamp: '2026-12-01T10:00:00Z', filterTags: ['scheduled'], staffName: 'Danish' },
      { eventId: '2', eventDate: '2026-12-10', eventTimestamp: '2026-12-10T10:00:00Z', filterTags: ['completed', 'consumption'], staffName: 'Gaurav' },
      { eventId: '3', eventDate: '2026-12-15', eventTimestamp: '2026-12-15T10:00:00Z', filterTags: ['cancelled'], staffName: 'Danish' },
    ];
    const ranged = entHist.sortFilterAndPaginateTimeline(items, { startDate: '2026-12-05', endDate: '2026-12-12' });
    assert.strictEqual(ranged.events.length, 1);
    assert.strictEqual(ranged.events[0].eventId, '2');

    const paged = entHist.sortFilterAndPaginateTimeline(items, { page: 2, pageSize: 2 });
    assert.strictEqual(paged.events.length, 1);
    assert.strictEqual(paged.pagination.totalPages, 2);
  });

  // --- 13B. REAL POSTGRESQL DB-DEV TESTS ---
  if (process.argv.includes('--unit-only')) {
    console.log(`\nSummary (unit-only): ${passed} passed, ${failed} failed.`);
    process.exit(failed > 0 ? 1 : 0);
  }

  let verifiedTarget;
  try {
    verifiedTarget = resolveVerifiedTestDatabaseUrl(process.env);
  } catch (err) {
    console.error(`\n❌ ${err.message}`);
    process.exit(2);
  }

  process.env.DATABASE_URL = verifiedTarget.url;
  process.env.DATABASE_URL_UNPOOLED = verifiedTarget.unpooledUrl || verifiedTarget.url;
  process.env.NODE_ENV = 'test';
  process.env.FORCE_NEON_IN_TEST = 'true';

  const db = require('../db');
  const baseline = await verifyDbDevBaseline(db, { minMigration: '063' });
  const idCheck = await db.query(`SELECT current_database() AS db_name, current_user AS db_user`);
  assert.strictEqual(idCheck.rows[0].db_name, verifiedTarget.databaseName, 'Live DB name mismatch');
  console.log(`\nDB-DEV Host Verified: ${verifiedTarget.sanitizedHost} (schema ${baseline.maxVersion}, ${baseline.migrationCount} migrations)`);

  await testAsync('2.1 DB-DEV Integration: Hybrid booking, lifecycle events, DCC separation, IDOR/BU checks & zero-mutation', async () => {
      const custRes = await db.query(
        `SELECT c.id, sl.id AS location_id, v.id AS vehicle_id
         FROM public.customers c
         JOIN public.service_locations sl ON sl.customer_id = c.id
         JOIN public.vehicles v ON v.customer_id = c.id
         LIMIT 1`
      );
      assert.ok(custRes.rows[0], 'Need at least 1 customer with service_location & vehicle in DB-DEV');
      const buRes = await db.query(`SELECT id FROM public.business_units ORDER BY created_at ASC LIMIT 2`);
      assert.ok(buRes.rows[0], 'Need at least 1 business unit in DB-DEV');
      const customer = { id: custRes.rows[0].id, location_id: custRes.rows[0].location_id, vehicle_id: custRes.rows[0].vehicle_id, business_unit_id: buRes.rows[0].id };

      const dccSvcRes = await db.query(`SELECT id FROM public.services WHERE category = 'dcc' LIMIT 1`);
      const otherBuRes = { rows: buRes.rows[1] ? [buRes.rows[1]] : [] };
      const staffRes = await db.query(`SELECT id, name FROM public.staff LIMIT 1`);

      assert.ok(dccSvcRes.rows[0], 'Need dcc service');

      const tmpSvcIns = await db.query(
        `INSERT INTO public.services (name, category, duration_minutes, is_active)
         VALUES ($1, 'car_wash', 30, true)
         RETURNING id`,
        [`WS04 Test Wash ${Date.now()}`]
      );
      const washSvcId = tmpSvcIns.rows[0].id;
      const dccSvcId = dccSvcRes.rows[0].id;
      const staffId = staffRes.rows[0]?.id || null;

      let bookingId = null;
      let otherBookingId = null;
      const createdJobIds = [];
      const createdSlotIds = [];
      let createdDccJobId = null;

      try {
        // Create isolated test booking + hybrid consumables (Wash + DCC)
        const bIns = await db.query(
          `INSERT INTO public.bookings (customer_id, service_id, asset_type, vehicle_id, location_id, business_unit_id, frequency, start_date, end_date, total_amount, status, total_count, remaining_count)
           VALUES ($1, $2, 'vehicle', $3, $4, $5, 'one_time', '2026-12-01', '2026-12-31', 1500, 'active', 4, 4)
           RETURNING id`,
          [customer.id, washSvcId, customer.vehicle_id, customer.location_id, customer.business_unit_id]
        );
        bookingId = bIns.rows[0].id;

        const b2Ins = await db.query(
          `INSERT INTO public.bookings (customer_id, service_id, asset_type, vehicle_id, location_id, business_unit_id, frequency, start_date, end_date, total_amount, status, total_count, remaining_count)
           VALUES ($1, $2, 'vehicle', $3, $4, $5, 'one_time', '2026-12-01', '2026-12-31', 500, 'active', 1, 1)
           RETURNING id`,
          [customer.id, washSvcId, customer.vehicle_id, customer.location_id, customer.business_unit_id]
        );
        otherBookingId = b2Ins.rows[0].id;

        const cWashIns = await db.query(
          `INSERT INTO public.booking_consumables (booking_id, customer_id, service_id, service_category, cadence_mode, frequency, total_qty, reserved_qty, consumed_qty, valid_from, valid_until, status)
           VALUES ($1, $2, $3, 'car_wash', 'credit_pack', 'one_time', 4, 0, 0, '2026-12-01', '2026-12-31', 'active')
           RETURNING id`,
          [bookingId, customer.id, washSvcId]
        );
        const washConsumableId = cWashIns.rows[0].id;

        const cDccIns = await db.query(
          `INSERT INTO public.booking_consumables (booking_id, customer_id, service_id, service_category, cadence_mode, frequency, total_qty, reserved_qty, consumed_qty, valid_from, valid_until, status)
           VALUES ($1, $2, $3, 'dcc', 'dcc_recurring', 'daily', 0, 0, 0, '2026-12-01', '2026-12-31', 'active')
           RETURNING id`,
          [bookingId, customer.id, dccSvcId]
        );
        const dccConsumableId = cDccIns.rows[0].id;

        // Ensure operating hours exist for BU if needed (scheduleServiceVisit checks operating calendar)
        await db.query(
          `INSERT INTO public.operating_hours (business_unit_id, open_time, close_time, slot_step_minutes, hourly_capacity, is_active)
           SELECT $1, '08:00', '18:00', 15, 8, true
           WHERE NOT EXISTS (SELECT 1 FROM public.operating_hours WHERE business_unit_id = $1)`,
          [customer.business_unit_id]
        );

        // 1) Schedule -> Start -> Complete Visit 1 (Consumed)
        const v1 = await entSched.scheduleServiceVisit(db, {
          bookingId,
          consumableId: washConsumableId,
          scheduledDate: '2026-12-20',
          scheduledTime: '09:00',
          staffId,
          actor: 'ws04-qa',
        });
        createdJobIds.push(v1.visit.id);
        if (v1.slotReservation?.id) createdSlotIds.push(v1.slotReservation.id);
        await entSched.startServiceVisit(db, { serviceJobId: v1.visit.id, actor: 'ws04-qa' });
        await entSched.completeServiceVisit(db, { serviceJobId: v1.visit.id, actor: 'ws04-qa' });

        // 2) Schedule -> Reschedule -> Cancel Visit 2 (Released, not consumed)
        const v2 = await entSched.scheduleServiceVisit(db, {
          bookingId,
          consumableId: washConsumableId,
          scheduledDate: '2026-12-21',
          scheduledTime: '10:00',
          staffId,
          actor: 'ws04-qa',
        });
        createdJobIds.push(v2.visit.id);
        if (v2.slotReservation?.id) createdSlotIds.push(v2.slotReservation.id);
        const v2Resched = await entSched.rescheduleServiceVisit(db, {
          serviceJobId: v2.visit.id,
          newDate: '2026-12-22',
          newTime: '11:00',
          actor: 'ws04-qa',
        });
        if (v2Resched.slot_reservation_id) createdSlotIds.push(v2Resched.slot_reservation_id);
        await entSched.cancelServiceVisit(db, {
          serviceJobId: v2.visit.id,
          reason: 'Customer travelling',
          actor: 'ws04-qa',
        });

        // 3) Schedule Visit 3 (Remains Reserved)
        const v3 = await entSched.scheduleServiceVisit(db, {
          bookingId,
          consumableId: washConsumableId,
          scheduledDate: '2026-12-24',
          scheduledTime: '14:00',
          staffId,
          actor: 'ws04-qa',
        });
        createdJobIds.push(v3.visit.id);
        if (v3.slotReservation?.id) createdSlotIds.push(v3.slotReservation.id);

        // 4) Insert 1 DCC daily job on same booking to test hybrid isolation
        const dccIns = await db.query(
          `INSERT INTO public.dcc_daily_jobs (job_date, booking_id, customer_id, vehicle_id, location_id, assigned_staff_id, frequency, status, completed_at, gps_verified)
           VALUES ('2026-12-19', $1, $2, $3, $4, $5, 'daily', 'completed', CURRENT_TIMESTAMP, true)
           RETURNING id`,
          [bookingId, customer.id, customer.vehicle_id, customer.location_id, staffId]
        );
        createdDccJobId = dccIns.rows[0].id;

        const superScope = { isSuperadmin: true, role: 'superadmin', username: 'qa-admin', permissions: new Set(['*']) };

        // Verify Wash History
        const washHist = await entHist.getConsumableHistory(db, {
          bookingId,
          consumableId: washConsumableId,
          scope: superScope,
        });
        assert.strictEqual(washHist.summary.isDcc, false);
        assert.strictEqual(washHist.summary.totalQty, 4);
        assert.strictEqual(washHist.summary.consumedQty, 1);
        assert.strictEqual(washHist.summary.reservedQty, 1);
        assert.strictEqual(washHist.summary.availableQty, 2);
        assert.strictEqual(washHist.integrityWarnings.length, 0);
        // Must not contain DCC job
        assert.ok(washHist.events.every((e) => e.sourceTable !== 'dcc_daily_jobs'));
        assert.ok(washHist.events.some((e) => e.eventType === 'consumed'));
        assert.ok(washHist.events.some((e) => e.eventType === 'released'));
        assert.ok(washHist.events.some((e) => e.eventType === 'rescheduled'));

        // Verify Event Detail for Rescheduled event
        const reschedEv = washHist.events.find((e) => e.eventType === 'rescheduled');
        const reschedDetail = await entHist.getConsumableEventDetail(db, {
          bookingId,
          consumableId: washConsumableId,
          eventId: reschedEv.eventId,
          scope: superScope,
        });
        assert.ok(reschedDetail.rescheduleDetails);
        assert.strictEqual(reschedDetail.rescheduleDetails.originalScheduledTime, '2026-12-21 10:00');
        assert.strictEqual(reschedDetail.rescheduleDetails.newScheduledTime, '2026-12-22 11:00');

        // Verify DCC History is strictly separate
        const dccHist = await entHist.getConsumableHistory(db, {
          bookingId,
          consumableId: dccConsumableId,
          scope: superScope,
        });
        assert.strictEqual(dccHist.summary.isDcc, true);
        assert.strictEqual(dccHist.summary.dccStats.completedJobs, 1);
        assert.strictEqual(dccHist.events.length, 1);
        assert.strictEqual(dccHist.events[0].quantityDelta, null);

        // Verify Router HTTP + Ownership + Cross-BU Isolation
        const res200 = makeMockRes();
        await bookingsRouter.handleBookingsRoute({
          method: 'GET',
          subPath: `/${bookingId}/consumables/${washConsumableId}/history`,
          query: new URLSearchParams('eventType=completed'),
          req: {},
          res: res200,
          authContext: { actor: { username: 'qa' }, scope: superScope },
          deps: { db },
        });
        assert.strictEqual(res200.statusCode, 200);
        assert.strictEqual(res200.body.data.events.length, 1);

        // Ownership check: consumable from bookingId requested under otherBookingId -> 404
        let ownershipErr = null;
        try {
          await entHist.getConsumableHistory(db, { bookingId: otherBookingId, consumableId: washConsumableId, scope: superScope });
        } catch (e) {
          ownershipErr = e;
        }
        assert.strictEqual(ownershipErr?.statusCode, 404);

        // Cross-BU isolation check -> 403
        if (otherBuRes.rows[0]) {
          const otherBuScope = {
            isSuperadmin: false,
            role: 'manager',
            businessUnitIds: new Set([String(otherBuRes.rows[0].id)]),
            cityIds: new Set(),
            zoneIds: new Set(),
            permissions: new Set(['org.read']),
          };
          let buErr = null;
          try {
            await entHist.getConsumableHistory(db, { bookingId, consumableId: washConsumableId, scope: otherBuScope });
          } catch (e) {
            buErr = e;
          }
          assert.strictEqual(buErr?.statusCode, 403);
        }

        // Verify zero mutation during history reads
        const postBc = await db.query(`SELECT total_qty, reserved_qty, consumed_qty FROM public.booking_consumables WHERE id = $1`, [washConsumableId]);
        assert.strictEqual(postBc.rows[0].consumed_qty, 1);
        assert.strictEqual(postBc.rows[0].reserved_qty, 1);
      } finally {
        if (createdDccJobId) await db.query(`DELETE FROM public.dcc_daily_jobs WHERE id = $1`, [createdDccJobId]);
        if (bookingId) await db.query(`DELETE FROM public.entitlement_visit_events WHERE booking_id = $1`, [bookingId]);
        if (createdJobIds.length) await db.query(`DELETE FROM public.service_jobs WHERE id = ANY($1::uuid[])`, [createdJobIds]);
        if (createdSlotIds.length) await db.query(`DELETE FROM public.slot_reservations WHERE id = ANY($1::uuid[])`, [createdSlotIds]);
        if (bookingId) await db.query(`DELETE FROM public.booking_consumables WHERE booking_id = $1`, [bookingId]);
        if (otherBookingId) await db.query(`DELETE FROM public.bookings WHERE id = $1`, [otherBookingId]);
        if (bookingId) await db.query(`DELETE FROM public.bookings WHERE id = $1`, [bookingId]);
        if (washSvcId) await db.query(`DELETE FROM public.services WHERE id = $1`, [washSvcId]);
      }
    });

  console.log(`\nSummary: ${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
  process.exit(0);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
