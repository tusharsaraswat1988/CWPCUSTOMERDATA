/**
 * Unified Scheduling Policy & Unified Calendar Unit Suite
 * Pure/mocked unit tests — safe to run without DB writes.
 */
'use strict';

const assert = require('assert');
const schedulingPolicy = require('../services/schedulingPolicyService');
const unifiedCalendar = require('../services/unifiedCalendarService');

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    console.log(`  PASS: ${name}`);
    passed++;
  } catch (err) {
    console.error(`  FAIL: ${name}\n    ${err.stack || err.message}`);
    failed++;
  }
}

function makeMockClient(handlers = {}) {
  const queries = [];
  return {
    queries,
    async query(sql, params = []) {
      queries.push({ sql: String(sql), params });
      for (const [pattern, fn] of Object.entries(handlers)) {
        if (String(sql).includes(pattern)) {
          return fn(sql, params);
        }
      }
      return { rows: [] };
    },
  };
}

(async () => {
  console.log('\n=== Unified Scheduling Policy & Calendar Suite ===');

  await test('intervalsOverlapWithBuffers detects exact, partial & buffer overlaps', () => {
    // 10:00-11:00 vs 10:30-11:30 -> overlap
    assert.strictEqual(schedulingPolicy.intervalsOverlapWithBuffers(600, 60, 0, 0, 630, 60, 0, 0), true);
    // 10:00-11:00 vs 11:00-12:00 (no buffer) -> adjacent, no overlap
    assert.strictEqual(schedulingPolicy.intervalsOverlapWithBuffers(600, 60, 0, 0, 660, 60, 0, 0), false);
    // 10:00-11:00 (+15 buffer after) vs 11:00-12:00 -> buffer overlap
    assert.strictEqual(schedulingPolicy.intervalsOverlapWithBuffers(600, 60, 0, 15, 660, 60, 0, 0), true);
    // 10:00-11:00 (+15 buffer after) vs 11:15-12:00 -> clean gap
    assert.strictEqual(schedulingPolicy.intervalsOverlapWithBuffers(600, 60, 0, 15, 675, 60, 0, 0), false);
  });

  await test('acquireSchedulingLocks issues advisory locks in deterministic sorted order', async () => {
    const client = makeMockClient();
    await schedulingPolicy.acquireSchedulingLocks(client, {
      businessUnitId: 'bu-1',
      cityId: 'city-1',
      zoneId: 'zone-1',
      staffId: '11111111-1111-4111-8111-111111111111',
      scheduledDate: '2026-12-25',
      lockArea: true,
    });
    const keys = client.queries.map((q) => q.params[0]);
    assert.strictEqual(keys.length, 2);
    assert.deepStrictEqual(keys, [...keys].sort());
    assert.ok(keys[0].startsWith('slot:'));
    assert.ok(keys[1].startsWith('staff:'));
  });

  await test('assertStaffEligibleAndAvailable rejects staff on approved leave', async () => {
    const staffId = '11111111-1111-4111-8111-111111111111';
    const client = makeMockClient({
      'FROM public.staff': () => ({
        rows: [{ id: staffId, name: 'Ravi', is_active: true, can_car_wash: true }],
      }),
      'FROM public.leave_requests': () => ({
        rows: [{ id: 'lr-1', leave_type_code: 'SL', start_date: '2026-12-25', end_date: '2026-12-25' }],
      }),
    });
    await assert.rejects(
      () => schedulingPolicy.assertStaffEligibleAndAvailable(client, {
        staffId,
        serviceCategory: 'car_wash',
        scheduledDate: '2026-12-25',
        scheduledTime: '10:00',
      }),
      (err) => err.code === 'STAFF_ON_LEAVE' && err.statusCode === 409
    );
  });

  await test('assertStaffEligibleAndAvailable rejects cross-table Solar AMC work_occurrence overlap', async () => {
    const staffId = '22222222-2222-4222-8222-222222222222';
    const client = makeMockClient({
      'FROM public.staff': () => ({
        rows: [{ id: staffId, name: 'Amit', is_active: true, can_car_wash: true, can_solar: true }],
      }),
      'FROM public.leave_requests': () => ({ rows: [] }),
      'FROM public.service_jobs': () => ({ rows: [] }),
      'FROM public.work_occurrences': () => ({
        rows: [{
          id: 'wo-1',
          scheduled_time: '10:30:00',
          dur_min: 60,
          buf_before: 0,
          buf_after: 0,
          customer_name: 'Sunil',
          service_label: 'Solar AMC Visit',
        }],
      }),
    });
    await assert.rejects(
      () => schedulingPolicy.assertStaffEligibleAndAvailable(client, {
        staffId,
        serviceCategory: 'car_wash',
        scheduledDate: '2026-12-25',
        scheduledTime: '10:00',
        durationMinutes: 60,
      }),
      (err) => err.code === 'STAFF_TIME_CONFLICT' && err.conflictSource === 'work_occurrence' && err.statusCode === 409
    );
  });

  await test('assertStaffEligibleAndAvailable accepts non-overlapping appointment', async () => {
    const staffId = '33333333-3333-4333-8333-333333333333';
    const client = makeMockClient({
      'FROM public.staff': () => ({
        rows: [{ id: staffId, name: 'Vikram', is_active: true, can_car_wash: true }],
      }),
      'FROM public.leave_requests': () => ({ rows: [] }),
      'FROM public.service_jobs': () => ({
        rows: [{
          id: 'sj-1',
          scheduled_time: '09:00:00',
          dur_min: 60,
          buf_before: 0,
          buf_after: 0,
          customer_name: 'Mohan',
          service_label: 'Foam Wash',
        }],
      }),
      'FROM public.work_occurrences': () => ({ rows: [] }),
    });
    const staff = await schedulingPolicy.assertStaffEligibleAndAvailable(client, {
      staffId,
      serviceCategory: 'car_wash',
      scheduledDate: '2026-12-25',
      scheduledTime: '10:00',
      durationMinutes: 60,
    });
    assert.strictEqual(staff.id, staffId);
  });

  await test('unifiedCalendarService normalizes service_jobs, Solar AMC work_occurrences & DCC route summary', async () => {
    const mockDb = makeMockClient({
      'FROM public.service_jobs': () => ({
        rows: [{
          id: 'sj-1',
          booking_id: 'b-1',
          customer_id: 'c-1',
          customer_name: 'Ankit',
          customer_phone: '9999999999',
          service_category: 'car_wash',
          service_name: 'Foam Wash',
          asset_type: 'vehicle',
          vehicle_id: 'v-1',
          registration_no: 'UP65GK7707',
          scheduled_date: '2026-12-24',
          scheduled_time: '09:00:00',
          duration_minutes: 45,
          assigned_staff_id: 'st-1',
          assigned_staff_name: 'Danish',
          status: 'assigned',
        }],
      }),
      'FROM public.work_occurrences': () => ({
        rows: [{
          id: 'wo-1',
          contract_id: 'cnt-1',
          contract_number: 'SOL-001',
          contract_visit_number: 2,
          planned_visits: 4,
          customer_id: 'c-2',
          customer_name: 'Priya',
          customer_phone: '8888888888',
          solar_installation_id: 'sol-1',
          site_label: 'Roof A',
          panel_count: 20,
          service_name: 'Solar AMC Cleaning',
          scheduled_date: '2026-12-24',
          scheduled_time: '11:00:00',
          duration_minutes: 90,
          assigned_staff_id: 'st-2',
          assigned_staff_name: 'Rajesh',
          work_status: 'assigned',
        }],
      }),
      'FROM public.routes': () => ({
        rows: [{
          route_id: 'rt-1',
          route_name: 'Manduwadih to Maldhiya',
          staff_id: 'st-1',
          staff_name: 'Danish',
          active_stop_count: 14,
          daily_job_count: 14,
          completed_job_count: 9,
        }],
      }),
    });

    const out = await unifiedCalendar.getUnifiedCalendarEvents(mockDb, {
      fromDate: '2026-12-24',
      toDate: '2026-12-24',
    });

    assert.strictEqual(out.counts.appointments, 1);
    assert.strictEqual(out.counts.solarAmcVisits, 1);
    assert.strictEqual(out.counts.dccRoutes, 1);
    assert.strictEqual(out.events.find((e) => e.sourceType === 'service_job').endTime, '09:45');
    assert.strictEqual(out.events.find((e) => e.sourceType === 'work_occurrence').eventKind, 'amc_visit');
    assert.strictEqual(out.events.find((e) => e.sourceType === 'work_occurrence').endTime, '12:30');
    assert.strictEqual(out.dccRouteSummaries[0].eventKind, 'dcc_recurring_summary');
    assert.strictEqual(out.dccRouteSummaries[0].completedJobCount, 9);
  });

  await test('DEFECT-04 regression: unifiedCalendarService scopes dccRouteSummaries by actor scope', async () => {
    const capturedQueries = [];
    const mockDb = {
      async query(sql, params = []) {
        capturedQueries.push({ sql: String(sql), params });
        return { rows: [] };
      },
    };
    await unifiedCalendar.getUnifiedCalendarEvents(mockDb, {
      fromDate: '2026-12-24',
      toDate: '2026-12-24',
      scope: {
        isSuperadmin: false,
        role: 'city_manager',
        businessUnitIds: new Set(['bu-1']),
        cityIds: new Set(['city-1']),
        zoneIds: new Set(),
      },
    });
    const routesQuery = capturedQueries.find((q) => q.sql.includes('FROM public.routes'));
    assert.ok(routesQuery, 'Expected routes query');
    assert.ok(routesQuery.sql.includes('st.business_unit_id'), 'Expected BU scope filter on routes query');
    assert.ok(routesQuery.sql.includes('st.city_id'), 'Expected city scope filter on routes query');
  });

  await test('DEFECT-03 regression: bookingsRouter rejects unauthorized cross-zone calendar/events query with 403', async () => {
    const { handleBookingsRoute } = require('../routes/v1/bookingsRouter');
    let statusCode = 200;
    let body = null;
    const res = {
      setHeader() {},
      writeHead(s) { statusCode = s; },
      end(b) { body = b ? JSON.parse(b) : null; },
    };
    await handleBookingsRoute({
      method: 'GET',
      subPath: '/calendar/events',
      query: new URLSearchParams({ from: '2026-12-24', to: '2026-12-24', zoneId: 'unauthorized-zone' }),
      req: { headers: {} },
      res,
      authContext: {
        actorType: 'admin',
        actor: { role: 'supervisor', username: 'sup1' },
        scope: {
          isSuperadmin: false,
          role: 'supervisor',
          permissions: new Set(['org.read']),
          businessUnitIds: new Set(['bu-1']),
          cityIds: new Set(['city-1']),
          zoneIds: new Set(['zone-1']),
        },
      },
    });
    assert.strictEqual(statusCode, 403);
    assert.strictEqual(body.error?.code || body.code || body.errorCode, 'CROSS_ZONE_DENIED');
  });

  console.log(`\nUnified Scheduling Policy & Calendar Summary: ${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
})();
