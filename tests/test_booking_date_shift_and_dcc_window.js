'use strict';

const assert = require('assert');
const bookingLifecycleService = require('../services/bookingLifecycleService');
const dccDailyJobsRepo = require('../db/repositories/dccDailyJobsRepo');
const db = require('../db/index');

async function runTests() {
  let passed = 0;

  // Test 1: Shifting startDate forward with endDate: null preserves existing duration (30 days)
  {
    const txQueries = [];
    let capturedUpdates = null;
    let generateCalls = 0;
    const mockDb = {
      isConfigured: () => true,
      withTransaction: async (fn) => fn({
        query: async (sql, params) => {
          txQueries.push({ sql, params });
          return { rows: [] };
        }
      })
    };
    const mockRepos = {
      bookings: {
        findById: async () => ({
          id: '11111111-1111-1111-1111-111111111111',
          customer_id: 'cust-1',
          package_id: 'pkg-dcc-gold',
          vehicle_id: 'veh-1',
          status: 'active',
          start_date: '2026-12-24',
          end_date: '2027-01-23',
          total_amount: 1900,
          paid_amount: 0,
          total_count: 30,
          remaining_count: 30
        }),
        updateBooking: async (id, updates) => {
          capturedUpdates = updates;
          return {
            id,
            status: 'active',
            start_date: updates.startDate,
            end_date: updates.endDate,
            total_count: 30,
            remaining_count: 30,
            total_amount: 1900,
            payment_status: 'unpaid'
          };
        }
      },
      catalog: {
        findPackageById: async () => ({ id: 'pkg-dcc-gold', validity_days: 30 })
      },
      routes: {
        getTodayIstDate: () => '2026-12-24'
      },
      dccDailyJobs: {
        generateForDate: async () => {
          generateCalls += 1;
          return [];
        }
      }
    };
    const res = await bookingLifecycleService.updateBooking(
      '11111111-1111-1111-1111-111111111111',
      { startDate: '2026-12-25', endDate: null },
      { actor: 'admin', deps: { db: mockDb, repos: mockRepos, realtimeEventService: { broadcastAdminRealtimeEvent: () => {} } } }
    );
    assert.strictEqual(res.success, true);
    assert.strictEqual(capturedUpdates.startDate, '2026-12-25');
    assert.strictEqual(capturedUpdates.endDate, '2027-01-24', 'Must preserve 30-day duration instead of wiping end_date to NULL');
    assert.strictEqual(txQueries.length, 1, 'Must purge out-of-window auto_generated dcc_daily_jobs');
    assert.match(txQueries[0].sql, /DELETE FROM public\.dcc_daily_jobs dj/);
    assert.strictEqual(txQueries[0].params[2], '2026-12-25');
    assert.strictEqual(txQueries[0].params[3], '2027-01-24');
    assert.strictEqual(generateCalls, 0, 'Future startDate must not generate today job');
    console.log('PASS 1: startDate shift with endDate:null preserves duration & purges stale auto_generated jobs');
    passed += 1;
  }

  // Test 2: Already-corrupted package booking (end_date IS NULL) self-heals from package.validity_days
  {
    let capturedUpdates = null;
    const txQueries = [];
    const mockDb = {
      isConfigured: () => true,
      withTransaction: async (fn) => fn({
        query: async (sql, params) => {
          txQueries.push({ sql, params });
          return { rows: [] };
        }
      })
    };
    const mockRepos = {
      bookings: {
        findById: async () => ({
          id: '22222222-2222-2222-2222-222222222222',
          customer_id: 'cust-1',
          package_id: 'pkg-dcc-gold',
          vehicle_id: 'veh-1',
          status: 'active',
          start_date: '2026-12-25',
          end_date: null,
          total_amount: 1900,
          paid_amount: 0,
          total_count: 30,
          remaining_count: 30
        }),
        updateBooking: async (id, updates) => {
          capturedUpdates = updates;
          return {
            id,
            status: 'active',
            start_date: updates.startDate || '2026-12-25',
            end_date: updates.endDate,
            total_count: 30,
            remaining_count: 30,
            total_amount: 1900,
            payment_status: 'unpaid'
          };
        }
      },
      catalog: {
        findPackageById: async () => ({ id: 'pkg-dcc-gold', validity_days: 30 })
      },
      routes: {
        getTodayIstDate: () => '2026-12-24'
      },
      dccDailyJobs: { generateForDate: async () => [] }
    };
    await bookingLifecycleService.updateBooking(
      '22222222-2222-2222-2222-222222222222',
      { startDate: '2026-12-25' },
      { actor: 'admin', deps: { db: mockDb, repos: mockRepos, realtimeEventService: { broadcastAdminRealtimeEvent: () => {} } } }
    );
    assert.strictEqual(capturedUpdates.endDate, '2027-01-24', 'Must self-heal NULL end_date using package validity_days');
    assert.strictEqual(txQueries.length, 1, 'Must purge out-of-window auto_generated jobs when end_date healed');
    console.log('PASS 2: Corrupted NULL end_date on package booking self-heals from validity_days');
    passed += 1;
  }

  // Test 3: Moving startDate backward to today triggers generateForDate for today
  {
    let generateCalls = 0;
    const mockDb = {
      isConfigured: () => true,
      withTransaction: async (fn) => fn({
        query: async () => ({ rows: [] })
      })
    };
    const mockRepos = {
      bookings: {
        findById: async () => ({
          id: '33333333-3333-3333-3333-333333333333',
          customer_id: 'cust-1',
          package_id: 'pkg-dcc-gold',
          vehicle_id: 'veh-1',
          status: 'active',
          start_date: '2026-12-25',
          end_date: '2027-01-24',
          total_amount: 1900,
          paid_amount: 0,
          total_count: 30,
          remaining_count: 30
        }),
        updateBooking: async (id, updates) => ({
          id,
          status: 'active',
          start_date: updates.startDate,
          end_date: updates.endDate,
          total_count: 30,
          remaining_count: 30,
          total_amount: 1900,
          payment_status: 'unpaid'
        })
      },
      catalog: {
        findPackageById: async () => ({ id: 'pkg-dcc-gold', validity_days: 30 })
      },
      routes: { getTodayIstDate: () => '2026-12-24' },
      dccDailyJobs: {
        generateForDate: async (d, opts) => {
          assert.strictEqual(d, '2026-12-24');
          assert.strictEqual(opts.vehicleId, 'veh-1');
          generateCalls += 1;
          return [];
        }
      }
    };
    await bookingLifecycleService.updateBooking(
      '33333333-3333-3333-3333-333333333333',
      { startDate: '2026-12-24' },
      { actor: 'admin', deps: { db: mockDb, repos: mockRepos, realtimeEventService: { broadcastAdminRealtimeEvent: () => {} } } }
    );
    assert.strictEqual(generateCalls, 1, 'Moving startDate to today must generate today DCC job');
    console.log('PASS 3: Moving startDate backward to today triggers DCC job generation');
    passed += 1;
  }

  // Test 4: Explicit endDate is respected, and endDate < startDate is rejected
  {
    let capturedUpdates = null;
    const mockDb = {
      isConfigured: () => true,
      withTransaction: async (fn) => fn({ query: async () => ({ rows: [] }) })
    };
    const mockRepos = {
      bookings: {
        findById: async () => ({
          id: '44444444-4444-4444-4444-444444444444',
          customer_id: 'cust-1',
          package_id: 'pkg-dcc-gold',
          vehicle_id: 'veh-1',
          status: 'active',
          start_date: '2026-12-24',
          end_date: '2027-01-23',
          total_amount: 1900,
          paid_amount: 0,
          total_count: 30,
          remaining_count: 30
        }),
        updateBooking: async (id, updates) => {
          capturedUpdates = updates;
          return {
            id,
            status: 'active',
            start_date: updates.startDate,
            end_date: updates.endDate,
            total_count: 30,
            remaining_count: 30,
            total_amount: 1900,
            payment_status: 'unpaid'
          };
        }
      },
      catalog: { findPackageById: async () => ({ id: 'pkg-dcc-gold', validity_days: 30 }) },
      routes: { getTodayIstDate: () => '2026-12-24' },
      dccDailyJobs: { generateForDate: async () => [] }
    };
    await bookingLifecycleService.updateBooking(
      '44444444-4444-4444-4444-444444444444',
      { startDate: '2026-12-25', endDate: '2027-02-10' },
      { actor: 'admin', deps: { db: mockDb, repos: mockRepos, realtimeEventService: { broadcastAdminRealtimeEvent: () => {} } } }
    );
    assert.strictEqual(capturedUpdates.endDate, '2027-02-10');

    let rejected = false;
    try {
      await bookingLifecycleService.updateBooking(
        '44444444-4444-4444-4444-444444444444',
        { startDate: '2026-12-25', endDate: '2026-12-20' },
        { actor: 'admin', deps: { db: mockDb, repos: mockRepos, realtimeEventService: { broadcastAdminRealtimeEvent: () => {} } } }
      );
    } catch (e) {
      rejected = /earlier than startDate/i.test(e.message);
    }
    assert.strictEqual(rejected, true, 'endDate < startDate must be rejected');
    console.log('PASS 4: Explicit endDate honored & invalid range rejected');
    passed += 1;
  }

  // Test 5: Read-side SQL guards in dccDailyJobsRepo
  {
    const staffQueries = [];
    await dccDailyJobsRepo.findByStaffAndDate('staff-1', '2026-12-24', {
      query: async (sql) => {
        staffQueries.push(sql);
        return { rows: [] };
      }
    });
    assert.match(staffQueries[0], /b\.start_date <= \$1::date/);
    assert.match(staffQueries[0], /b\.end_date IS NULL OR b\.end_date >= \$1::date/);
    assert.match(staffQueries[0], /b2\.start_date\s*<=\s*\$1::date/);
    assert.match(staffQueries[0], /cnt\.start_date\s*<=\s*\$1::date/);

    const adminQueries = [];
    await dccDailyJobsRepo.queryDailyJobs({ startDate: '2026-12-24', endDate: '2026-12-24' }, {
      query: async (sql) => {
        adminQueries.push(sql);
        return { rows: [{}] };
      }
    });
    assert.match(adminQueries[0], /b\.start_date <= dj\.job_date/);
    assert.match(adminQueries[0], /b\.end_date IS NULL OR b\.end_date >= dj\.job_date/);
    assert.match(adminQueries[0], /b2\.start_date <= dj\.job_date/);
    assert.match(adminQueries[0], /cnt\.start_date <= dj\.job_date/);
    console.log('PASS 5: Read-side SQL date-window guards verified for Admin Ops & Staff PWA');
    passed += 1;
  }

  console.log(`\nALL ${passed} TESTS PASSED`);
  process.exit(0);
}

runTests().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
