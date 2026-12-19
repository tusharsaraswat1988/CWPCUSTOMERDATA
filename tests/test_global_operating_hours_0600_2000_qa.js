/**
 * Global Operating Hours Policy (06:00-20:00, Mon-Sun) & Date-Wise Override QA Suite
 * Zero real database writes (unit + mocked DB adapter).
 */
'use strict';

const assert = require('node:assert');
const { Readable } = require('node:stream');
const calSvc = require('../services/operationalCalendarService');
const slotSvc = require('../services/slotCapacityService');
const bookingsRouter = require('../routes/v1/bookingsRouter');
const {
  createBookingCalendarPgRepo,
  computeOccupiedInterval,
  evaluateIntervalCapacity,
} = require('../db/repositories/bookingCalendarPgRepo');
const entEligibility = require('../services/entitlementEligibilityService');

let passed = 0;
let failed = 0;

function testSync(name, fn) {
  try {
    fn();
    console.log(`PASS: ${name}`);
    passed++;
  } catch (err) {
    console.error(`FAIL: ${name} -> ${err.message}`);
    failed++;
  }
}

async function testAsync(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
    passed++;
  } catch (err) {
    console.error(`FAIL: ${name} -> ${err.stack || err.message}`);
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

function makeMockReq(body = {}) {
  const r = Readable.from([Buffer.from(JSON.stringify(body))]);
  r.headers = {};
  return r;
}

async function run() {
  console.log('\n=== GLOBAL OPERATING HOURS (06:00-20:00, MON-SUN) QA SUITE ===\n');

  testSync('1. All seven days (Mon-Sun) default to 06:00-20:00', () => {
    const cfg = calSvc.resolveEffectiveOperatingConfig(null);
    assert.strictEqual(cfg.open_time, '06:00');
    assert.strictEqual(cfg.close_time, '20:00');
    assert.deepStrictEqual(cfg.weekly_off_days, []);
    assert.deepStrictEqual(cfg.working_days, [0, 1, 2, 3, 4, 5, 6]);

    // 2026-12-21 (Mon) through 2026-12-27 (Sun)
    for (let d = 21; d <= 27; d++) {
      const dateStr = `2026-12-${d}`;
      const res = calSvc.resolveDayWindows({ dateStr, config: cfg, closures: [] });
      assert.strictEqual(res.isOpen, true, `Expected ${dateStr} to be open`);
      assert.strictEqual(res.source, 'weekly_default');
      assert.deepStrictEqual(res.windows, [{ startMin: 360, endMin: 1200 }]);
    }
  });

  testSync('2. Sunday is open by default (06:00-20:00)', () => {
    const cfg = calSvc.resolveEffectiveOperatingConfig(null);
    // 2026-12-20 is Sunday
    assert.strictEqual(calSvc.getDayOfWeekIst('2026-12-20'), 0);
    const res = calSvc.resolveDayWindows({ dateStr: '2026-12-20', config: cfg, closures: [] });
    assert.strictEqual(res.isOpen, true);
    assert.deepStrictEqual(res.windows, [{ startMin: 360, endMin: 1200 }]);
  });

  testSync('3. Date-specific custom hours override weekly defaults (08:00-18:00 & 06:00-14:00)', () => {
    const cfg = calSvc.resolveEffectiveOperatingConfig(null);
    const tuesday = calSvc.resolveDayWindows({
      dateStr: '2026-12-22',
      config: cfg,
      closures: [{
        start_date: '2026-12-22',
        end_date: '2026-12-22',
        is_special_working_day: true,
        special_windows_json: [{ open: '08:00', close: '18:00' }],
        status: 'active',
      }],
    });
    assert.strictEqual(tuesday.isOpen, true);
    assert.strictEqual(tuesday.source, 'date_override');
    assert.deepStrictEqual(tuesday.windows, [{ startMin: 480, endMin: 1080 }]);

    const thursday = calSvc.resolveDayWindows({
      dateStr: '2026-12-24',
      config: cfg,
      closures: [{
        start_date: '2026-12-24',
        end_date: '2026-12-24',
        is_special_working_day: true,
        special_windows_json: [{ open: '06:00', close: '14:00' }],
        status: 'active',
      }],
    });
    assert.strictEqual(thursday.isOpen, true);
    assert.deepStrictEqual(thursday.windows, [{ startMin: 360, endMin: 840 }]);
  });

  testSync('4. Full-day closure blocks all slots', () => {
    const cfg = calSvc.resolveEffectiveOperatingConfig(null);
    const res = slotSvc.computeAvailableSlotsFromDb({
      dateStr: '2026-12-23',
      config: cfg,
      closures: [{
        start_date: '2026-12-23',
        end_date: '2026-12-23',
        closure_type: 'full_day',
        is_special_working_day: false,
        status: 'active',
        reason: 'Festival Holiday',
      }],
      durationMinutes: 30,
    });
    assert.strictEqual(res.isOpen, false);
    assert.strictEqual(res.slots.length, 0);
  });

  testSync('5. Partial-day closure removes overlapping slots while keeping open periods', () => {
    const cfg = calSvc.resolveEffectiveOperatingConfig(null);
    const res = slotSvc.computeAvailableSlotsFromDb({
      dateStr: '2026-12-23',
      config: cfg,
      closures: [{
        start_date: '2026-12-23',
        end_date: '2026-12-23',
        closure_type: 'partial_day',
        partial_windows_json: [{ start: '12:00', end: '14:00' }],
        status: 'active',
      }],
      durationMinutes: 30,
    });
    assert.strictEqual(res.isOpen, true);
    assert.strictEqual(res.source, 'partial_closure');
    assert.ok(res.slots.some((s) => s.time === '06:00' && s.available));
    assert.ok(!res.slots.some((s) => s.time === '12:00'));
    assert.ok(!res.slots.some((s) => s.time === '13:30'));
    assert.ok(res.slots.some((s) => s.time === '14:00' && s.available));
  });

  testSync('6. Booking outside 06:00-20:00 rejected; inside accepted; duration & buffers respected', () => {
    const engine = calSvc.createCalendarEngine();
    const slots = slotSvc.createSlotEngine(engine);

    assert.throws(
      () => slots.reserveSlot({ dateStr: '2026-12-20', startTime: '05:45', durationMinutes: 30 }),
      (e) => e.code === 'OUTSIDE_OPERATING_HOURS'
    );
    assert.throws(
      () => slots.reserveSlot({ dateStr: '2026-12-20', startTime: '19:45', durationMinutes: 30 }),
      (e) => e.code === 'OUTSIDE_OPERATING_HOURS'
    );

    const okEarly = slots.reserveSlot({ dateStr: '2026-12-20', startTime: '06:00', durationMinutes: 30 });
    assert.strictEqual(okEarly.reservation.status, 'reserved');
    const okLate = slots.reserveSlot({ dateStr: '2026-12-20', startTime: '19:30', durationMinutes: 30 });
    assert.strictEqual(okLate.reservation.status, 'reserved');

    // Buffers prevent 06:00 if bufferBefore=15 (would start at 05:45 < 06:00)
    const bufRes = slotSvc.computeAvailableSlotsFromDb({
      dateStr: '2026-12-20',
      config: calSvc.resolveEffectiveOperatingConfig(null),
      durationMinutes: 30,
      bufferBeforeMinutes: 15,
      bufferAfterMinutes: 15,
    });
    assert.ok(!bufRes.slots.some((s) => s.time === '06:00'));
    assert.ok(bufRes.slots.some((s) => s.time === '06:15'));
    assert.ok(!bufRes.slots.some((s) => s.time === '19:30'));
    assert.ok(bufRes.slots.some((s) => s.time === '19:15'));
  });

  testSync('7. Concurrent slot allocation respects capacity & existing confirmed bookings remain untouched', () => {
    const engine = calSvc.createCalendarEngine();
    engine.setOperatingConfig({ openTime: '06:00', closeTime: '20:00', hourlyCapacity: 1 });
    const slots = slotSvc.createSlotEngine(engine);

    const r1 = slots.reserveSlot({ dateStr: '2026-12-21', startTime: '06:00', durationMinutes: 30, idempotencyKey: 'k1' });
    const conf = slots.confirmReservation(r1.reservation.id, { bookingId: 'b1' });
    assert.strictEqual(conf.reservation.status, 'confirmed');

    // Second reservation at same slot fails capacity
    assert.throws(
      () => slots.reserveSlot({ dateStr: '2026-12-21', startTime: '06:00', durationMinutes: 30, idempotencyKey: 'k2' }),
      (e) => e.code === 'SLOT_CAPACITY_EXHAUSTED'
    );

    // Changing operating hours to 08:00-18:00 does NOT delete or mutate existing confirmed reservation b1
    engine.setOperatingConfig({ openTime: '08:00', closeTime: '18:00', hourlyCapacity: 1 });
    assert.strictEqual(slots.store.reservations.get(r1.reservation.id).status, 'confirmed');
  });

  await testAsync('8. Router date-override: confirmation guard (409), restore default (DELETE), RBAC (403) & audit log', async () => {
    const closures = [];
    const auditLogs = [];
    const mockDb = {
      isConfigured: () => true,
      async withTransaction(fn) {
        return fn({ query: (sql, params) => this.query(sql, params) });
      },
      async query(sql, params = []) {
        const s = String(sql);
        if (s.includes('to_regclass')) return { rows: [{ ready: true }] };
        if (s.includes('SELECT * FROM public.operating_hours')) return { rows: [] };
        if (s.includes('SELECT * FROM public.operational_closures') && s.includes('start_date = $1::date')) {
          return { rows: closures.filter((c) => c.status === 'active' && c.start_date === params[0]) };
        }
        if (s.includes('SELECT * FROM public.operational_closures')) {
          return { rows: closures.filter((c) => c.status === 'active') };
        }
        if (s.includes('UPDATE public.operational_closures')) {
          const affected = closures.filter((c) => c.status === 'active' && c.start_date === params[0]);
          affected.forEach((c) => { c.status = 'inactive'; });
          return { rows: affected };
        }
        if (s.includes('INSERT INTO public.operational_closures')) {
          const row = {
            id: `ov-${closures.length + 1}`,
            start_date: params[3],
            end_date: params[3],
            closure_policy: params[4],
            is_special_working_day: params[5],
            closure_type: params[6],
            partial_windows_json: JSON.parse(params[7]),
            special_windows_json: JSON.parse(params[8]),
            status: 'active',
            reason: params[9],
            created_by: params[10],
          };
          closures.push(row);
          return { rows: [row] };
        }
        if (s.includes('INSERT INTO public.operating_calendar_audit_logs')) {
          auditLogs.push({ action: params[4] || params[5], changed_by: params[params.length - 1] });
          return { rows: [] };
        }
        return { rows: [] };
      },
    };

    const adminScope = { isSuperadmin: true, role: 'superadmin', permissions: new Set(['*']) };
    const viewerScope = { isSuperadmin: false, role: 'viewer', permissions: new Set(['org.read']), businessUnitIds: new Set(), cityIds: new Set(), zoneIds: new Set() };

    // Unauthorized role -> 403
    const res403 = makeMockRes();
    let forbiddenErr = null;
    try {
      await bookingsRouter.handleBookingsRoute({
        method: 'POST',
        subPath: '/calendar/date-override',
        query: new URLSearchParams(),
        req: makeMockReq({ date: '2026-12-25', mode: 'full_day_closure' }),
        res: res403,
        authContext: { actor: { username: 'viewer' }, scope: viewerScope },
        deps: { db: mockDb, usePg: true },
      });
    } catch (e) {
      forbiddenErr = e;
    }
    assert.strictEqual(forbiddenErr?.statusCode, 403);

    // Create custom hours override -> 201
    const res201 = makeMockRes();
    await bookingsRouter.handleBookingsRoute({
      method: 'POST',
      subPath: '/calendar/date-override',
      query: new URLSearchParams(),
      req: makeMockReq({ date: '2026-12-25', mode: 'custom_hours', openTime: '08:00', closeTime: '18:00' }),
      res: res201,
      authContext: { actor: { username: 'superadmin' }, scope: adminScope },
      deps: { db: mockDb, usePg: true },
    });
    assert.strictEqual(res201.statusCode, 201);

    // Attempt overwrite without confirmReplace -> 409 OVERRIDE_EXISTS
    const res409 = makeMockRes();
    await bookingsRouter.handleBookingsRoute({
      method: 'POST',
      subPath: '/calendar/date-override',
      query: new URLSearchParams(),
      req: makeMockReq({ date: '2026-12-25', mode: 'full_day_closure' }),
      res: res409,
      authContext: { actor: { username: 'superadmin' }, scope: adminScope },
      deps: { db: mockDb, usePg: true },
    });
    assert.strictEqual(res409.statusCode, 409);
    assert.strictEqual(res409.body.code || res409.body.error?.code, 'OVERRIDE_EXISTS');

    // Confirm replacement -> 201
    const resReplace = makeMockRes();
    await bookingsRouter.handleBookingsRoute({
      method: 'POST',
      subPath: '/calendar/date-override',
      query: new URLSearchParams(),
      req: makeMockReq({ date: '2026-12-25', mode: 'full_day_closure', confirmReplace: true }),
      res: resReplace,
      authContext: { actor: { username: 'superadmin' }, scope: adminScope },
      deps: { db: mockDb, usePg: true },
    });
    assert.strictEqual(resReplace.statusCode, 201);

    // Restore weekly default -> DELETE 200
    const resDel = makeMockRes();
    await bookingsRouter.handleBookingsRoute({
      method: 'DELETE',
      subPath: '/calendar/date-override',
      query: new URLSearchParams('date=2026-12-25'),
      req: {},
      res: resDel,
      authContext: { actor: { username: 'superadmin' }, scope: adminScope },
      deps: { db: mockDb, usePg: true },
    });
    assert.strictEqual(resDel.statusCode, 200);
    assert.strictEqual(resDel.body.data.restoredCount, 1);

    // Verify GET returns weekly_default 06:00-20:00
    const resGet = makeMockRes();
    await bookingsRouter.handleBookingsRoute({
      method: 'GET',
      subPath: '/calendar/date-override',
      query: new URLSearchParams('date=2026-12-25'),
      req: {},
      res: resGet,
      authContext: { actor: { username: 'superadmin' }, scope: adminScope },
      deps: { db: mockDb, usePg: true },
    });
    assert.strictEqual(resGet.statusCode, 200);
    assert.strictEqual(resGet.body.data.source, 'weekly_default');
    assert.deepStrictEqual(resGet.body.data.effectiveWindows, [{ open: '06:00', close: '20:00' }]);
    assert.ok(auditLogs.length >= 3);
  });

  await testAsync('9. Defect 1 & 2: bookingCalendarPgRepo validateSlotConstraints & reserveSlot (no ReferenceError, 60m duration, buffers, overrides, closures)', async () => {
    let ohRow = { open_time: '06:00', close_time: '20:00', slot_step_minutes: 15, hourly_capacity: 8, working_days: [0,1,2,3,4,5,6], weekly_off_days: [] };
    let closuresList = [];
    const makeMockPool = () => ({
      isConfigured: () => true,
      async query(sql, params = []) {
        const s = String(sql);
        if (s.includes('to_regclass')) return { rows: [{ ready: true }] };
        if (s.includes('FROM public.operating_hours')) return { rows: ohRow ? [ohRow] : [] };
        if (s.includes('FROM public.operational_closures')) return { rows: closuresList };
        if (s.includes('FROM public.slot_reservations') && s.includes('idempotency_key')) return { rows: [] };
        if (s.includes('FROM public.slot_reservations')) return { rows: [] };
        if (s.includes('INSERT INTO public.slot_reservations')) {
          return { rows: [{ id: 'sr-1', slot_date: params[4], slot_time: params[5], duration_minutes: params[6], status: 'reserved' }] };
        }
        return { rows: [] };
      },
      async connect() {
        return {
          query: (sql, params) => this.query(sql, params),
          release() {},
        };
      },
    });

    const repo = createBookingCalendarPgRepo({ db: makeMockPool() });

    // No ReferenceError when ohRow exists + Sunday 2026-12-20 06:00-20:00 + 60m service
    const r1800 = await repo.reserveSlot({ slotDate: '2026-12-20', slotTime: '18:00', durationMinutes: 60 });
    assert.strictEqual(r1800.reservation.status, 'reserved');
    const r1900 = await repo.reserveSlot({ slotDate: '2026-12-20', slotTime: '19:00', durationMinutes: 60 });
    assert.strictEqual(r1900.reservation.status, 'reserved');

    // 19:15 + 60m = 20:15 > 20:00 -> rejected
    await assert.rejects(
      () => repo.reserveSlot({ slotDate: '2026-12-20', slotTime: '19:15', durationMinutes: 60 }),
      (e) => e.code === 'OUTSIDE_OPERATING_HOURS'
    );
    // 20:00 -> rejected
    await assert.rejects(
      () => repo.reserveSlot({ slotDate: '2026-12-20', slotTime: '20:00', durationMinutes: 60 }),
      (e) => e.code === 'OUTSIDE_OPERATING_HOURS'
    );
    // 19:00 + 60m + 15m bufferAfter = 20:15 > 20:00 -> rejected
    await assert.rejects(
      () => repo.reserveSlot({ slotDate: '2026-12-20', slotTime: '19:00', durationMinutes: 60, bufferAfterMinutes: 15 }),
      (e) => e.code === 'OUTSIDE_OPERATING_HOURS'
    );

    // Null operating_hours falls back to 06:00-20:00 with no ReferenceError
    ohRow = null;
    const rNull = await repo.reserveSlot({ slotDate: '2026-12-20', slotTime: '06:00', durationMinutes: 60 });
    assert.strictEqual(rNull.reservation.status, 'reserved');

    // Date override 08:00-18:00 rejects 06:00
    closuresList = [{ start_date: '2026-12-22', end_date: '2026-12-22', is_special_working_day: true, special_windows_json: [{ open: '08:00', close: '18:00' }], status: 'active' }];
    await assert.rejects(
      () => repo.reserveSlot({ slotDate: '2026-12-22', slotTime: '06:00', durationMinutes: 60 }),
      (e) => e.code === 'OUTSIDE_OPERATING_HOURS'
    );

    // Full-day closure rejects new reservations
    closuresList = [{ start_date: '2026-12-23', end_date: '2026-12-23', closure_type: 'full_day', is_special_working_day: false, status: 'active', reason: 'Holiday' }];
    await assert.rejects(
      () => repo.reserveSlot({ slotDate: '2026-12-23', slotTime: '10:00', durationMinutes: 60 }),
      (e) => e.code === 'CALENDAR_CLOSED'
    );
  });

  await testAsync('10. Defect 3: entitlementEligibilityService rescheduleServiceVisit enforces scope & service buffers + partial closure', async () => {
    const capturedQueries = [];
    const mockDb = {
      getPool: () => ({
        connect: async () => ({
          async query(sql, params = []) {
            const s = String(sql);
            capturedQueries.push({ sql: s, params });
            if (s.includes('FROM public.service_jobs sj')) {
              return {
                rows: [{
                  id: 'job-1', booking_id: 'bk-1', service_id: 'svc-1', consumable_id: 'bc-1',
                  slot_reservation_id: 'sr-old', status: 'scheduled', scheduled_date: '2026-12-21',
                  scheduled_time: '10:00:00', duration_minutes: 30, service_duration_minutes: 30,
                  buffer_before_minutes: 15, buffer_after_minutes: 30, business_unit_id: 'bu-zone-a'
                }]
              };
            }
            if (s.includes('FROM public.operating_hours')) {
              return { rows: [{ open_time: '06:00', close_time: '20:00', slot_step_minutes: 15, hourly_capacity: 8, working_days: [0,1,2,3,4,5,6], weekly_off_days: [] }] };
            }
            if (s.includes('FROM public.operational_closures')) {
              return { rows: [{ start_date: '2026-12-22', end_date: '2026-12-22', closure_type: 'partial_day', partial_windows_json: [{ start: '12:00', end: '14:00' }], status: 'active' }] };
            }
            if (s.includes('FROM public.slot_reservations')) return { rows: [] };
            if (s.includes('INSERT INTO public.slot_reservations')) return { rows: [{ id: 'sr-new' }] };
            if (s.includes('UPDATE public.service_jobs')) return { rows: [{ id: 'job-1', scheduled_date: params[1], scheduled_time: params[2], slot_reservation_id: 'sr-new' }] };
            return { rows: [] };
          },
          release() {},
        }),
      }),
    };

    // 19:15 + 30m duration + 30m buffer_after = 20:15 > 20:00 -> rejected!
    await assert.rejects(
      () => entEligibility.rescheduleServiceVisit(mockDb, { serviceJobId: 'job-1', newDate: '2026-12-22', newTime: '19:15', actor: 'admin' }),
      (e) => e.code === 'SLOT_UNAVAILABLE'
    );
    // Partial closure 12:00-14:00 -> 12:30 rejected!
    await assert.rejects(
      () => entEligibility.rescheduleServiceVisit(mockDb, { serviceJobId: 'job-1', newDate: '2026-12-22', newTime: '12:30', actor: 'admin' }),
      (e) => e.code === 'SLOT_UNAVAILABLE'
    );
    // 18:30 + 30m + 30m buffer_after = 19:30 <= 20:00 -> accepted!
    const okResched = await entEligibility.rescheduleServiceVisit(mockDb, { serviceJobId: 'job-1', newDate: '2026-12-22', newTime: '18:30', actor: 'admin' });
    assert.strictEqual(okResched.slot_reservation_id, 'sr-new');
    // Verify business_unit_id scope was passed to operating_hours query
    const ohQuery = capturedQueries.find((q) => q.sql.includes('FROM public.operating_hours'));
    assert.strictEqual(ohQuery.params[0], 'bu-zone-a');
  });

  await testAsync('11. Legacy POST /calendar/closures writes to operating_calendar_audit_logs inside transaction', async () => {
    const auditLogs = [];
    const mockDb = {
      isConfigured: () => true,
      async withTransaction(fn) {
        return fn({ query: (sql, params) => this.query(sql, params) });
      },
      async query(sql, params = []) {
        const s = String(sql);
        if (s.includes('to_regclass')) return { rows: [{ ready: true }] };
        if (s.includes('INSERT INTO public.operational_closures')) {
          return { rows: [{ id: 'cl-1', start_date: params[3], end_date: params[4], reason: params[7] }] };
        }
        if (s.includes('INSERT INTO public.operating_calendar_audit_logs')) {
          auditLogs.push({ action: params[4], effectiveDate: params[6], actor: params[7] });
          return { rows: [] };
        }
        return { rows: [] };
      },
    };
    const res = makeMockRes();
    await bookingsRouter.handleBookingsRoute({
      method: 'POST',
      subPath: '/calendar/closures',
      query: new URLSearchParams(),
      req: makeMockReq({ startDate: '2026-12-28', endDate: '2026-12-29', reason: 'Annual Maintenance' }),
      res,
      authContext: { actor: { username: 'ops-admin' }, scope: { isSuperadmin: true, role: 'superadmin', username: 'ops-admin', permissions: new Set(['*']) } },
      deps: { db: mockDb },
    });
    assert.strictEqual(res.statusCode, 201);
    assert.strictEqual(auditLogs.length, 1);
    assert.strictEqual(auditLogs[0].action, 'add_closure');
    assert.strictEqual(auditLogs[0].actor, 'ops-admin');
  });

  await testAsync('12. [Unit/Mocked] Scope isolation: 2 BUs, 2 Cities, 2 Zones + Global default + city/zone propagation', async () => {
    const ohRows = [
      { id: 'oh-global', business_unit_id: null, city_id: null, zone_id: null, open_time: '06:00', close_time: '20:00', slot_step_minutes: 15, hourly_capacity: 8, working_days: [0,1,2,3,4,5,6], weekly_off_days: [], is_active: true, updated_at: '2026-01-01T00:00:00Z' },
      { id: 'oh-bu-a', business_unit_id: 'bu-a', city_id: null, zone_id: null, open_time: '07:00', close_time: '19:00', slot_step_minutes: 15, hourly_capacity: 6, working_days: [0,1,2,3,4,5,6], weekly_off_days: [], is_active: true, updated_at: '2026-01-02T00:00:00Z' },
      { id: 'oh-city-a', business_unit_id: 'bu-a', city_id: 'city-a', zone_id: null, open_time: '08:00', close_time: '18:00', slot_step_minutes: 15, hourly_capacity: 4, working_days: [0,1,2,3,4,5,6], weekly_off_days: [], is_active: true, updated_at: '2026-01-03T00:00:00Z' },
      { id: 'oh-zone-a', business_unit_id: 'bu-a', city_id: 'city-a', zone_id: 'zone-a', open_time: '09:00', close_time: '17:00', slot_step_minutes: 15, hourly_capacity: 2, working_days: [0,1,2,3,4,5,6], weekly_off_days: [], is_active: true, updated_at: '2026-01-04T00:00:00Z' },
      { id: 'oh-zone-b', business_unit_id: 'bu-a', city_id: 'city-a', zone_id: 'zone-b', open_time: '10:00', close_time: '16:00', slot_step_minutes: 15, hourly_capacity: 3, working_days: [0,1,2,3,4,5,6], weekly_off_days: [], is_active: true, updated_at: '2026-01-05T00:00:00Z' },
    ];

    function filterAndRankOh(params) {
      const [bu, city, zone] = params;
      return ohRows
        .filter((r) => r.is_active)
        .filter((r) => !bu || !r.business_unit_id || r.business_unit_id === bu)
        .filter((r) => !city || !r.city_id || r.city_id === city)
        .filter((r) => !zone || !r.zone_id || r.zone_id === zone)
        .sort((a, b) => {
          const z = (b.zone_id ? 1 : 0) - (a.zone_id ? 1 : 0);
          if (z !== 0) return z;
          const c = (b.city_id ? 1 : 0) - (a.city_id ? 1 : 0);
          if (c !== 0) return c;
          const buCmp = (b.business_unit_id ? 1 : 0) - (a.business_unit_id ? 1 : 0);
          if (buCmp !== 0) return buCmp;
          return String(b.updated_at).localeCompare(String(a.updated_at));
        })
        .slice(0, 1);
    }

    const insertedSlotReservations = [];
    const scopeMockDb = {
      isConfigured: () => true,
      async query(sql, params = []) {
        const s = String(sql);
        if (s.includes('to_regclass')) return { rows: [{ ready: true }] };
        if (s.includes('FROM public.operating_hours')) return { rows: filterAndRankOh(params) };
        if (s.includes('FROM public.operational_closures')) return { rows: [] };
        if (s.includes('FROM public.slot_reservations')) return { rows: [] };
        return { rows: [] };
      },
      getPool: () => ({
        connect: async () => ({
          async query(sql, params = []) {
            const s = String(sql);
            if (s.includes('FROM public.booking_consumables bc')) {
              return {
                rows: [{
                  id: 'bc-1', booking_id: 'bk-zone-a', customer_id: 'cust-1', service_id: 'svc-1',
                  service_category: 'car_wash', asset_type: 'vehicle', vehicle_id: 'veh-1', location_id: 'loc-zone-a',
                  business_unit_id: 'bu-a', city_id: 'city-a', zone_id: 'zone-a',
                  duration_minutes: 30, buffer_before_minutes: 0, buffer_after_minutes: 0,
                  total_qty: 5, reserved_qty: 0, consumed_qty: 0, status: 'active',
                  valid_from: '2026-12-01', valid_until: '2026-12-31',
                }]
              };
            }
            if (s.includes('FROM public.service_jobs sj')) {
              return {
                rows: [{
                  id: 'job-zone-b', booking_id: 'bk-zone-b', customer_id: 'cust-2', service_id: 'svc-1',
                  consumable_id: 'bc-2', slot_reservation_id: 'sr-old-b', status: 'scheduled',
                  scheduled_date: '2026-12-21', scheduled_time: '11:00:00', duration_minutes: 30,
                  service_duration_minutes: 30, buffer_before_minutes: 0, buffer_after_minutes: 0,
                  business_unit_id: 'bu-a', city_id: 'city-a', zone_id: 'zone-b',
                }]
              };
            }
            if (s.includes('FROM public.operating_hours')) return { rows: filterAndRankOh(params) };
            if (s.includes('FROM public.operational_closures')) return { rows: [] };
            if (s.includes('FROM public.slot_reservations')) return { rows: [] };
            if (s.includes('INSERT INTO public.slot_reservations')) {
              const row = { id: `sr-${insertedSlotReservations.length + 1}`, business_unit_id: params[0], city_id: params[1], zone_id: params[2] };
              insertedSlotReservations.push(row);
              return { rows: [row] };
            }
            if (s.includes('INSERT INTO public.service_jobs')) return { rows: [{ id: 'job-new', slot_reservation_id: params[13] }] };
            if (s.includes('UPDATE public.service_jobs')) return { rows: [{ id: 'job-zone-b', slot_reservation_id: params[3] }] };
            return { rows: [] };
          },
          release() {},
        }),
      }),
    };

    const repo = createBookingCalendarPgRepo({ db: scopeMockDb });
    const zA = await repo.getOperatingHours({ businessUnitId: 'bu-a', cityId: 'city-a', zoneId: 'zone-a' });
    const zB = await repo.getOperatingHours({ businessUnitId: 'bu-a', cityId: 'city-a', zoneId: 'zone-b' });
    const cB = await repo.getOperatingHours({ businessUnitId: 'bu-a', cityId: 'city-b', zoneId: null });
    const buB = await repo.getOperatingHours({ businessUnitId: 'bu-b', cityId: null, zoneId: null });

    assert.strictEqual(zA.id, 'oh-zone-a', 'Zone A must receive Zone A config');
    assert.strictEqual(zB.id, 'oh-zone-b', 'Zone B must receive Zone B config');
    assert.strictEqual(cB.id, 'oh-bu-a', 'City B must NOT receive City A config (falls back to BU A)');
    assert.strictEqual(buB.id, 'oh-global', 'BU B must NOT receive BU A config (falls back to Global)');

    // Zone A (09:00-17:00) rejects 08:30 via scheduleServiceVisit
    await assert.rejects(
      () => entEligibility.scheduleServiceVisit(scopeMockDb, {
        bookingId: 'bk-zone-a', consumableId: 'bc-1', scheduledDate: '2026-12-22', scheduledTime: '08:30',
      }),
      (e) => e.code === 'SLOT_UNAVAILABLE'
    );
    // Zone A accepts 09:00 and persists city_id + zone_id on slot_reservation
    const schedOk = await entEligibility.scheduleServiceVisit(scopeMockDb, {
      bookingId: 'bk-zone-a', consumableId: 'bc-1', scheduledDate: '2026-12-22', scheduledTime: '09:00',
    });
    assert.strictEqual(schedOk.slotReservation.city_id, 'city-a');
    assert.strictEqual(schedOk.slotReservation.zone_id, 'zone-a');

    // Zone B (10:00-16:00) rejects 09:30 via rescheduleServiceVisit and accepts 10:00
    await assert.rejects(
      () => entEligibility.rescheduleServiceVisit(scopeMockDb, {
        serviceJobId: 'job-zone-b', newDate: '2026-12-22', newTime: '09:30',
      }),
      (e) => e.code === 'SLOT_UNAVAILABLE'
    );
    await entEligibility.rescheduleServiceVisit(scopeMockDb, {
      serviceJobId: 'job-zone-b', newDate: '2026-12-22', newTime: '10:00',
    });
    assert.strictEqual(insertedSlotReservations[1].city_id, 'city-a');
    assert.strictEqual(insertedSlotReservations[1].zone_id, 'zone-b');
  });

  await testAsync('13. [Unit/Mocked] Audit failure rollback & fail-closed missing withTransaction for all 4 calendar endpoints', async () => {
    const adminScope = { isSuperadmin: true, role: 'superadmin', username: 'ops-admin', permissions: new Set(['*']) };

    function createTransactionalMock({ failAudit = false } = {}) {
      let committedOh = [{ id: 'oh-init', open_time: '06:00', close_time: '20:00', is_active: true }];
      let committedClosures = [{ id: 'cl-init', start_date: '2026-12-25', end_date: '2026-12-25', status: 'active' }];
      let committedAudits = [];

      const runQuery = (state, sql, params = []) => {
        const s = String(sql);
        if (s.includes('to_regclass')) return { rows: [{ ready: true }] };
        if (s.includes('SELECT * FROM public.operating_hours')) {
          return { rows: state.oh.filter((r) => r.is_active) };
        }
        if (s.includes('UPDATE public.operating_hours')) {
          state.oh.forEach((r) => { r.is_active = false; });
          return { rows: [] };
        }
        if (s.includes('INSERT INTO public.operating_hours')) {
          const row = { id: `oh-${state.oh.length + 1}`, open_time: params[3], close_time: params[4], is_active: true };
          state.oh.push(row);
          return { rows: [row] };
        }
        if (s.includes('SELECT * FROM public.operational_closures')) {
          return { rows: state.closures.filter((c) => c.status === 'active' && c.start_date === params[0]) };
        }
        if (s.includes('UPDATE public.operational_closures')) {
          const affected = state.closures.filter((c) => c.status === 'active' && c.start_date === params[0]);
          affected.forEach((c) => { c.status = 'inactive'; });
          return { rows: affected };
        }
        if (s.includes('INSERT INTO public.operational_closures')) {
          const row = { id: `cl-${state.closures.length + 1}`, start_date: params[3], end_date: params[4] || params[3], status: 'active' };
          state.closures.push(row);
          return { rows: [row] };
        }
        if (s.includes('INSERT INTO public.operating_calendar_audit_logs')) {
          if (failAudit) throw new Error('Simulated audit log insert failure');
          state.audits.push({ id: `aud-${state.audits.length + 1}`, params });
          return { rows: [] };
        }
        return { rows: [] };
      };

      return {
        isConfigured: () => true,
        getState: () => ({ oh: committedOh, closures: committedClosures, audits: committedAudits }),
        async query(sql, params = []) {
          return runQuery({ oh: committedOh, closures: committedClosures, audits: committedAudits }, sql, params);
        },
        async withTransaction(fn) {
          const draft = {
            oh: committedOh.map((x) => ({ ...x })),
            closures: committedClosures.map((x) => ({ ...x })),
            audits: committedAudits.map((x) => ({ ...x })),
          };
          const client = { query: async (sql, params) => runQuery(draft, sql, params) };
          const result = await fn(client);
          committedOh = draft.oh;
          committedClosures = draft.closures;
          committedAudits = draft.audits;
          return result;
        },
      };
    }

    const endpoints = [
      { name: 'POST /calendar/config', method: 'POST', subPath: '/calendar/config', query: new URLSearchParams(), body: { openTime: '08:00', closeTime: '18:00' } },
      { name: 'POST /calendar/date-override', method: 'POST', subPath: '/calendar/date-override', query: new URLSearchParams(), body: { date: '2026-12-25', mode: 'full_day_closure', confirmReplace: true } },
      { name: 'DELETE /calendar/date-override', method: 'DELETE', subPath: '/calendar/date-override', query: new URLSearchParams('date=2026-12-25'), body: {} },
      { name: 'POST /calendar/closures', method: 'POST', subPath: '/calendar/closures', query: new URLSearchParams(), body: { startDate: '2026-12-29', endDate: '2026-12-29', reason: 'Maint' } },
    ];

    for (const ep of endpoints) {
      // 1. Success path commits both mutation and audit
      const okDb = createTransactionalMock({ failAudit: false });
      const okRes = makeMockRes();
      await bookingsRouter.handleBookingsRoute({
        method: ep.method, subPath: ep.subPath, query: ep.query,
        req: makeMockReq(ep.body), res: okRes,
        authContext: { actor: { username: 'ops-admin' }, scope: adminScope },
        deps: { db: okDb },
      });
      assert.ok(okRes.statusCode >= 200 && okRes.statusCode < 300, `${ep.name} should succeed`);
      assert.strictEqual(okDb.getState().audits.length, 1, `${ep.name} must commit audit log`);

      // 2. Audit failure rolls back mutation completely
      const failDb = createTransactionalMock({ failAudit: true });
      const beforeSnapshot = JSON.stringify(failDb.getState());
      await assert.rejects(
        () => bookingsRouter.handleBookingsRoute({
          method: ep.method, subPath: ep.subPath, query: ep.query,
          req: makeMockReq(ep.body), res: makeMockRes(),
          authContext: { actor: { username: 'ops-admin' }, scope: adminScope },
          deps: { db: failDb },
        }),
        /Simulated audit log insert failure/
      );
      assert.strictEqual(JSON.stringify(failDb.getState()), beforeSnapshot, `${ep.name} must roll back all mutations when audit fails`);

      // 3. Missing withTransaction fails closed (503 TRANSACTION_UNAVAILABLE) with zero mutations
      let mutQueryCalled = false;
      const noTxDb = {
        isConfigured: () => true,
        async query(sql) {
          if (!String(sql).includes('to_regclass')) mutQueryCalled = true;
          return { rows: [{ ready: true }] };
        },
      };
      const noTxRes = makeMockRes();
      await bookingsRouter.handleBookingsRoute({
        method: ep.method, subPath: ep.subPath, query: ep.query,
        req: makeMockReq(ep.body), res: noTxRes,
        authContext: { actor: { username: 'ops-admin' }, scope: adminScope },
        deps: { db: noTxDb },
      });
      assert.strictEqual(noTxRes.statusCode, 503, `${ep.name} must fail closed without withTransaction`);
      assert.strictEqual(noTxRes.body?.error?.code || noTxRes.body?.code, 'TRANSACTION_UNAVAILABLE');
      assert.strictEqual(mutQueryCalled, false, `${ep.name} must not execute non-transactional queries`);
    }
  });

  await testAsync('14. [Unit/Mocked] Interval overlap, half-open boundaries, buffers, rescheduling, midnight & concurrency in reserveSlot', async () => {
    const reservations = [];
    let lockChain = Promise.resolve();

    const mockPool = {
      isConfigured: () => true,
      async withTransaction(fn) {
        const insertedIds = new Set();
        let releaseLock = null;
        const client = {
          async query(sql, params = []) {
            const s = String(sql);
            if (s.includes('to_regclass')) return { rows: [{ ready: true }] };
            if (s.includes('pg_advisory_xact_lock')) {
              const prev = lockChain;
              let res;
              lockChain = new Promise((r) => { res = r; });
              releaseLock = res;
              await prev;
              return { rows: [] };
            }
            if (s.includes('FROM public.operating_hours')) {
              return { rows: [{ open_time: '06:00', close_time: '20:00', slot_step_minutes: 15, hourly_capacity: 1, working_days: [0,1,2,3,4,5,6], weekly_off_days: [] }] };
            }
            if (s.includes('FROM public.operational_closures')) return { rows: [] };
            if (s.includes('FROM public.slot_reservations') && s.includes('idempotency_key')) return { rows: [] };
            if (s.includes('FROM public.slot_reservations')) {
              const excludeId = params[4] || null;
              return {
                rows: reservations.filter((r) => (
                  ['reserved', 'confirmed'].includes(r.status) &&
                  (!excludeId || r.id !== excludeId)
                ))
              };
            }
            if (s.includes('INSERT INTO public.slot_reservations')) {
              const row = {
                id: `sr-${reservations.length + 1}`,
                business_unit_id: params[0], city_id: params[1], zone_id: params[2], booking_id: params[3],
                slot_date: params[4], slot_time: params[5], duration_minutes: params[6],
                buffer_before_minutes: params[7], buffer_after_minutes: params[8],
                status: 'reserved',
              };
              insertedIds.add(row.id);
              reservations.push(row);
              return { rows: [row] };
            }
            return { rows: [] };
          },
        };
        try {
          return await fn(client);
        } catch (err) {
          for (let i = reservations.length - 1; i >= 0; i--) {
            if (insertedIds.has(reservations[i].id)) reservations.splice(i, 1);
          }
          throw err;
        } finally {
          if (releaseLock) releaseLock();
        }
      },
      async query(sql, params) {
        return this.withTransaction((c) => c.query(sql, params));
      },
    };

    const repo = createBookingCalendarPgRepo({ db: mockPool });

    // 1. Reserve 10:00-11:00 (60m); 10:30-11:00 (30m) overlaps -> rejected
    const r1 = await repo.reserveSlot({ slotDate: '2026-12-21', slotTime: '10:00', durationMinutes: 60 });
    assert.strictEqual(r1.reservation.duration_minutes, 60);
    await assert.rejects(
      () => repo.reserveSlot({ slotDate: '2026-12-21', slotTime: '10:30', durationMinutes: 30 }),
      (e) => e.code === 'SLOT_CAPACITY_FULL'
    );

    // 2. Half-open boundary: 11:00-11:30 does NOT overlap 10:00-11:00 -> accepted
    const r2 = await repo.reserveSlot({ slotDate: '2026-12-21', slotTime: '11:00', durationMinutes: 30 });
    assert.strictEqual(r2.reservation.slot_time, '11:00');

    // 3. Before-buffer overlap: 11:45 (30m) with bufferBefore=20 => occStart=11:25 < 11:30 -> rejected
    await assert.rejects(
      () => repo.reserveSlot({ slotDate: '2026-12-21', slotTime: '11:45', durationMinutes: 30, bufferBeforeMinutes: 20 }),
      (e) => e.code === 'SLOT_CAPACITY_FULL'
    );

    // 4. After-buffer overlap & persistence: 12:00 (30m) with bufferAfter=15 => occEnd=12:45; 12:30 rejected
    const r3 = await repo.reserveSlot({ slotDate: '2026-12-21', slotTime: '12:00', durationMinutes: 30, bufferBeforeMinutes: 10, bufferAfterMinutes: 15 });
    assert.strictEqual(r3.reservation.buffer_before_minutes, 10);
    assert.strictEqual(r3.reservation.buffer_after_minutes, 15);
    await assert.rejects(
      () => repo.reserveSlot({ slotDate: '2026-12-21', slotTime: '12:30', durationMinutes: 30 }),
      (e) => e.code === 'SLOT_CAPACITY_FULL'
    );

    // 5. Cancelled/released reservation does not consume capacity
    reservations.find((r) => r.id === r3.reservation.id).status = 'released';
    const r4 = await repo.reserveSlot({ slotDate: '2026-12-21', slotTime: '12:30', durationMinutes: 30 });
    assert.strictEqual(r4.reservation.slot_time, '12:30');

    // 6. Rescheduling excludes original reservation
    const r5 = await repo.reserveSlot({ slotDate: '2026-12-21', slotTime: '12:30', durationMinutes: 45, excludeReservationId: r4.reservation.id });
    assert.strictEqual(r5.reservation.duration_minutes, 45);

    // 7. Concurrent requests at 14:00 (capacity=1): only 1 succeeds
    const concResults = await Promise.allSettled([
      repo.reserveSlot({ slotDate: '2026-12-21', slotTime: '14:00', durationMinutes: 30 }),
      repo.reserveSlot({ slotDate: '2026-12-21', slotTime: '14:00', durationMinutes: 30 }),
      repo.reserveSlot({ slotDate: '2026-12-21', slotTime: '14:15', durationMinutes: 30 }),
    ]);
    const fulfilled = concResults.filter((x) => x.status === 'fulfilled');
    const rejected = concResults.filter((x) => x.status === 'rejected');
    assert.strictEqual(fulfilled.length, 1, 'Only 1 concurrent overlapping reservation may succeed at capacity=1');
    assert.strictEqual(rejected.length, 2);

    // 8. Midnight-crossing interval overlap check
    const reqMidnight = computeOccupiedInterval({ slotTime: '00:15', durationMinutes: 30, dayOffsetDays: 0 });
    const prevNightRow = { slot_date: '2026-12-20', slot_time: '23:30:00', duration_minutes: 60, buffer_before_minutes: 0, buffer_after_minutes: 0 };
    const midnightEval = evaluateIntervalCapacity(reqMidnight, [prevNightRow], '2026-12-21');
    assert.strictEqual(midnightEval.maxConcurrent, 1, 'Midnight-crossing reservation 23:30+60m must overlap 00:15+30m next day');
  });

  console.log(`\nSummary: ${passed} passed, ${failed} failed.`);
  process.exit(failed > 0 ? 1 : 0);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
