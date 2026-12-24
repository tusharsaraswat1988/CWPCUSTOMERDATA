'use strict';

const assert = require('assert');
const commandCentreService = require('../services/commandCentreService');

async function runTests() {
  const capturedQueries = [];
  const mockDb = {
    isConfigured: () => true,
    query: async (sql, params) => {
      capturedQueries.push({ sql, params });
      return {
        rows: [
          {
            total_jobs: 44,
            pending_count: 0,
            completed_count: 41,
            car_not_available_count: 3,
            missed_count: 0,
            customer_skipped_count: 0,
            cna_7d: 15,
            csk_today: 0,
            repeat_cna_vehicles: 0,
            unassigned_special_jobs: 0,
            unrouted_dcc_vehicles: 0,
            overdue_special_jobs: 0,
            pending_cf: 0,
            in_progress: 0,
            awaiting_verification: 0,
            verified: 0,
            dcc_completed: 41,
            active_staff_total: 3,
            checked_in_count: 2,
            checked_out_count: 0,
            on_leave_count: 0,
            weekly_off_count: 0,
            absent_count: 0,
            open_punch_count: 2,
            outside_geofence_count: 0,
            unlogged_count: 1,
            training_cnt: 0,
            late_cnt: 0,
            active_bookings: 2,
            expiring_7d: 0,
            expired_still_active: 0,
            low_cnt: 0,
          },
        ],
      };
    },
  };

  const capabilities = {
    pgConfigured: true,
    tables: {
      dcc_daily_jobs: true,
      service_jobs: true,
      bookings: true,
      routes: true,
      route_stops: true,
      staff: true,
      staff_attendance_logs: true,
      payments: true,
      v_payments_effective: true,
      cities: true,
      zones: true,
      operational_closures: true,
      operating_hours: true,
      slot_reservations: true,
      work_occurrences: true,
      contracts: true,
      solar_inspection_records: true,
      carry_forward_obligations: true,
      entitlement_accounts: true,
      invoices: true,
      leave_requests: true,
      shift_definitions: true,
    },
    columns: {
      bookings: new Set(['business_unit_id', 'city_id', 'zone_id']),
      routes: new Set(['business_unit_id', 'city_id', 'zone_id']),
      staff: new Set(['business_unit_id', 'city_id', 'zone_id']),
      payments: new Set(['business_unit_id', 'city_id', 'zone_id']),
      service_jobs: new Set(['business_unit_id', 'city_id', 'zone_id']),
    },
  };

  const scope = {
    role: 'superadmin',
    isSuperadmin: true,
    businessUnitIds: new Set(),
    cityIds: new Set(),
    zoneIds: new Set(),
    routeIds: new Set(),
  };

  const mockPaymentsRepo = {
    getFinanceKpis: async () => ({
      confirmed_collections: 0,
      confirmed_count: 0,
      pending_verification_amount: 0,
      pending_verification_count: 0,
      unallocated_credit_amount: 0,
      active_dues_amount: 0,
      active_dues_count: 0,
      legacy_unverified_amount: 0,
      legacy_unverified_count: 0,
    }),
  };

  const overview = await commandCentreService.getOverview({
    date: '2026-12-24',
    scope,
    deps: { db: mockDb, paymentsRepo: mockPaymentsRepo, schemaCapabilities: capabilities },
  });

  assert.strictEqual(overview.operationalDate, '2026-12-24');

  // 1. W1 DCC jobs query must guard auto_generated rows by active contract/booking date window
  const w1Query = capturedQueries.find((q) => q.sql.includes('dj.status = \'auto_generated\'') && q.sql.includes('FROM public.dcc_daily_jobs dj'));
  assert(w1Query, 'Expected W1 DCC query');
  assert.match(w1Query.sql, /b_dj\.start_date <= dj\.job_date/, 'W1 must filter auto_generated jobs by booking start_date');
  assert.match(w1Query.sql, /b_dj\.end_date IS NULL OR b_dj\.end_date >= dj\.job_date/, 'W1 must filter auto_generated jobs by booking end_date');
  assert.match(w1Query.sql, /cnt\.start_date <= dj\.job_date/, 'W1 must filter auto_generated jobs by contract start_date');
  console.log('PASS 1: W1 DCC query enforces active booking/contract date window on auto_generated rows');

  // 2. W3 un-routed DCC vehicles query must exclude deleted vehicles/customers and out-of-window bookings
  const w3Query = capturedQueries.find((q) => q.sql.includes('unrouted_dcc_vehicles'));
  assert(w3Query, 'Expected W3 unrouted DCC query');
  assert.match(w3Query.sql, /v\.deleted_at IS NULL AND v\.is_active = TRUE/, 'W3 must exclude deleted/inactive vehicles');
  assert.match(w3Query.sql, /c\.deleted_at IS NULL/, 'W3 must exclude deleted customers');
  assert.match(w3Query.sql, /b\.start_date <= \$1::date/, 'W3 must enforce booking start_date <= operationalDate');
  assert.match(w3Query.sql, /b\.end_date IS NULL OR b\.end_date >= \$1::date/, 'W3 must enforce booking end_date >= operationalDate');
  console.log('PASS 2: W3 un-routed DCC vehicles excludes deleted assets/customers & out-of-window bookings');

  // 3. W6 customer_skipped query checks dcc_daily_jobs status = 'customer_skipped'
  const w6Query = capturedQueries.find((q) => q.sql.includes('csk_today'));
  assert(w6Query, 'Expected W6 customer_skipped query');
  assert.match(w6Query.sql, /dj\.status = 'customer_skipped'/, 'W6 must count customer_skipped from dcc_daily_jobs');
  assert.match(w6Query.sql, /b_dj\.start_date <= dj\.job_date/, 'W6 must enforce active DCC job date window');
  console.log('PASS 3: W6 counts customer_skipped from dcc_daily_jobs and enforces date window');

  // 4. W7 training & late query is org-scoped (verified by scoped actor)
  const scopedQueries = [];
  await commandCentreService.getOverview({
    date: '2026-12-24',
    businessUnitId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    scope: {
      role: 'business_unit_admin',
      isSuperadmin: false,
      businessUnitIds: new Set(['aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa']),
      cityIds: new Set(),
      zoneIds: new Set(),
      routeIds: new Set(),
    },
    deps: {
      db: {
        isConfigured: () => true,
        query: async (sql, params) => {
          scopedQueries.push({ sql, params });
          return { rows: [{}] };
        },
      },
      paymentsRepo: mockPaymentsRepo,
      schemaCapabilities: capabilities,
    },
  });
  const w7Scoped = scopedQueries.find((q) => q.sql.includes('employment_status = \'training\''));
  assert(w7Scoped, 'Expected W7 training/late query');
  assert.match(w7Scoped.sql, /s\.business_unit_id = ANY/, 'W7 training/late query must enforce BU scope');
  console.log('PASS 4: W7 training/late counts respect org scope');

  console.log('\nALL 4 COMMAND CENTRE TESTS PASSED');
  process.exit(0);
}

runTests().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
