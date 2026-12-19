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
const { createBookingCalendarPgRepo } = require('../db/repositories/bookingCalendarPgRepo');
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

  await testAsync('11. Legacy POST /calendar/closures writes to operating_calendar_audit_logs', async () => {
    const auditLogs = [];
    const mockDb = {
      isConfigured: () => true,
      async query(sql, params = []) {
        const s = String(sql);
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

  console.log(`\nSummary: ${passed} passed, ${failed} failed.`);
  process.exit(failed > 0 ? 1 : 0);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
