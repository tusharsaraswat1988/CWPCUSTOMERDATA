/**
 * Automated Unit & Integration Tests — STAFF-ATTENDANCE-VOICE-01
 * CWP Smart Attendance Voice Assistant & Reminder Subsystem
 *
 * Strictly DB-free (in-memory stores & mock providers; zero DDL/DML).
 */
'use strict';

const assert = require('assert');
const vm = require('vm');
const fs = require('fs');
const path = require('path');

const engine = require('../services/attendanceReminder/attendanceReminderEngine');
const { createInMemoryReminderStore, buildReminderId } = require('../services/attendanceReminder/attendanceReminderState');
const { createAttendanceReminderDispatcher } = require('../services/attendanceReminder/attendanceReminderDispatcher');
const { createShiftReminderScheduler } = require('../services/attendanceReminder/shiftReminderScheduler');
const { createAttendanceReminderSubsystem } = require('../services/attendanceReminder');
const { handleWorkforceRoute } = require('../routes/v1/workforceRouter');

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  FAIL  ${name}`);
    console.error(`        ${err.stack || err.message}`);
  }
}

function istDate(dateStr, hhmm) {
  return new Date(`${dateStr}T${hhmm}:00+05:30`);
}

function makeStaff(overrides = {}) {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    staff_code: 'STF-101',
    name: 'रमेश कुमार',
    is_active: true,
    status: 'active',
    employment_status: 'active',
    business_unit_id: 'bu-1',
    city_id: 'city-1',
    zone_id: 'zone-1',
    weekly_off: 'Wednesday',
    shift_start_time: '09:00:00',
    shift_end_time: '18:00:00',
    ...overrides,
  };
}

function makeRes() {
  const res = {
    statusCode: 200,
    headers: {},
    body: '',
    writeHead(code, h) {
      this.statusCode = code;
      this.headers = h || {};
    },
    end(chunk) {
      this.body = chunk ? String(chunk) : '';
    },
  };
  return res;
}

function makeReq(method, url, body = null, headers = {}) {
  const { Readable } = require('stream');
  const payload = body !== null ? JSON.stringify(body) : '';
  const stream = Readable.from(payload ? [Buffer.from(payload)] : []);
  stream.method = method;
  stream.url = url;
  stream.headers = headers;
  return stream;
}

function makeHarness({ contextsByStaff = {}, pushResult = { sent: 1 }, recheckHook = null } = {}) {
  const stateStore = createInMemoryReminderStore();
  const pushes = [];
  const sseEvents = [];

  const staffPushService = {
    ensureSchema: async () => false,
    sendPushToStaff: async (arg) => {
      pushes.push(arg);
      if (typeof pushResult === 'function') return pushResult(arg);
      return pushResult;
    },
  };

  const realtimeEventService = {
    emitStaffEvent: (arg) => {
      sseEvents.push(arg);
      return 1;
    },
  };

  const dataProvider = {
    loadStaffReminderContext: async ({ staffIdOrCode, operationalDate, now }) => {
      if (typeof contextsByStaff === 'function') {
        return contextsByStaff({ staffIdOrCode, operationalDate, now });
      }
      return contextsByStaff[String(staffIdOrCode)] || null;
    },
    listActiveStaffIds: async () => (typeof contextsByStaff === 'function' ? [] : Object.keys(contextsByStaff)),
  };

  const dispatcher = createAttendanceReminderDispatcher({
    stateStore,
    staffPushService,
    realtimeEventService,
    recheckEligibility: recheckHook
      ? recheckHook
      : async ({ staffIdOrCode, operationalDate, now }) => {
          const fresh = await dataProvider.loadStaffReminderContext({ staffIdOrCode, operationalDate, now });
          if (!fresh || !fresh.staff) return { eligible: false, reason: 'staff_not_found' };
          return engine.evaluateCheckoutReminder({ ...fresh, now, operationalDate });
        },
  });

  const scheduler = createShiftReminderScheduler({
    engine,
    stateStore,
    dispatcher,
    dataProvider,
    realtimeEventService,
  });

  return { stateStore, pushes, sseEvents, dispatcher, scheduler, dataProvider, staffPushService, realtimeEventService };
}

(async () => {
  console.log('\n=== STAFF-ATTENDANCE-VOICE-01: Backend & Integration Tests ===\n');

  // --- A. MORNING REMINDERS ---
  await test('M-01 First app open with pending check-in announces exact Hindi message with staff name', async () => {
    const staff = makeStaff();
    const h = makeHarness({ contextsByStaff: { [staff.id]: { staff, attendance: null } } });
    // 2026-12-24 is Thursday (not Wednesday weekly off)
    const res = await h.scheduler.evaluateAndDispatchMorningForStaff({
      staffIdOrCode: staff.id,
      now: istDate('2026-12-24', '09:05'),
    });
    assert.strictEqual(res.shouldAnnounce, true);
    assert.strictEqual(
      res.message,
      'सुप्रभात रमेश कुमार जी! आज आपके काम का समय शुरू हो गया है। कृपया अपना चेक-इन कर लें।'
    );
    assert.strictEqual(res.isLateOpen, true);
  });

  await test('M-02 Second app open on same day is suppressed (cross-device duplicate prevented)', async () => {
    const staff = makeStaff();
    const h = makeHarness({ contextsByStaff: { [staff.id]: { staff, attendance: null } } });
    const first = await h.scheduler.evaluateAndDispatchMorningForStaff({
      staffIdOrCode: staff.id,
      now: istDate('2026-12-24', '09:00'),
    });
    const second = await h.scheduler.evaluateAndDispatchMorningForStaff({
      staffIdOrCode: staff.id,
      now: istDate('2026-12-24', '09:30'),
    });
    assert.strictEqual(first.shouldAnnounce, true);
    assert.strictEqual(second.shouldAnnounce, false);
    assert.strictEqual(second.alreadyAnnounced, true);
    assert.strictEqual(second.reason, 'already_announced_today');
  });

  await test('M-03 Already checked in suppresses morning announcement', async () => {
    const staff = makeStaff();
    const h = makeHarness({
      contextsByStaff: {
        [staff.id]: { staff, attendance: { checkin_at: istDate('2026-12-24', '08:55').toISOString(), status: 'present' } },
      },
    });
    const res = await h.scheduler.evaluateAndDispatchMorningForStaff({
      staffIdOrCode: staff.id,
      now: istDate('2026-12-24', '09:10'),
    });
    assert.strictEqual(res.shouldAnnounce, false);
    assert.strictEqual(res.reason, 'already_checked_in');
  });

  await test('M-04 Late app open checks attendance before announcing', async () => {
    const staff = makeStaff();
    const h = makeHarness({
      contextsByStaff: { [staff.id]: { staff, attendance: null } },
    });
    const res = await h.scheduler.evaluateAndDispatchMorningForStaff({
      staffIdOrCode: staff.id,
      now: istDate('2026-12-24', '13:30'),
    });
    assert.strictEqual(res.shouldAnnounce, true);
    assert.strictEqual(res.isLateOpen, true);
  });

  await test('M-05 Wednesday weekly off suppresses morning announcement (unless substituted)', async () => {
    const staff = makeStaff({ weekly_off: 'Wednesday' });
    // 2026-12-23 is Wednesday
    const offRes = engine.evaluateMorningReminder({
      staff,
      attendance: null,
      now: istDate('2026-12-23', '09:00'),
    });
    assert.strictEqual(offRes.eligible, false);
    assert.strictEqual(offRes.reason, 'weekly_off');

    const subWorkRes = engine.evaluateMorningReminder({
      staff,
      attendance: null,
      weeklyOffSubstitution: { isOriginalOffSubstituted: true, isSubstituteOff: false },
      now: istDate('2026-12-23', '09:00'),
    });
    assert.strictEqual(subWorkRes.eligible, true);
  });

  await test('M-06 Holiday closure suppresses morning announcement unless special working day', async () => {
    const staff = makeStaff();
    const closures = [
      { start_date: '2026-12-25', end_date: '2026-12-25', closure_type: 'full_day', reason: 'Christmas', status: 'active', is_special_working_day: false },
    ];
    const hol = engine.evaluateMorningReminder({
      staff,
      closures,
      now: istDate('2026-12-25', '09:00'),
    });
    assert.strictEqual(hol.eligible, false);
    assert.strictEqual(hol.reason, 'holiday');

    const special = engine.evaluateMorningReminder({
      staff,
      closures: [
        ...closures,
        { start_date: '2026-12-25', end_date: '2026-12-25', status: 'active', is_special_working_day: true },
      ],
      now: istDate('2026-12-25', '09:00'),
    });
    assert.strictEqual(special.eligible, true);
  });

  await test('M-07 Approved leave suppresses morning announcement', async () => {
    const staff = makeStaff();
    const res = engine.evaluateMorningReminder({
      staff,
      approvedLeave: { id: 'lv-1', leave_type_code: 'CL', status: 'approved' },
      now: istDate('2026-12-24', '09:00'),
    });
    assert.strictEqual(res.eligible, false);
    assert.strictEqual(res.reason, 'approved_leave');
  });

  await test('M-08 Missing shift configuration never invents 08:00-18:00', async () => {
    const staff = makeStaff({ shift_start_time: null, shift_end_time: null });
    const res = engine.evaluateMorningReminder({
      staff,
      schedule: null,
      now: istDate('2026-12-24', '09:00'),
    });
    assert.strictEqual(res.eligible, false);
    assert.strictEqual(res.reason, 'shift_unconfigured');
  });

  // --- B. EVENING CHECKOUT REMINDERS ---
  await test('E-01 Checkout schedule: 17:45 pre-15, 18:00 due, 18:15/18:30/18:45 overdue', async () => {
    const staff = makeStaff({ shift_start_time: '09:00:00', shift_end_time: '18:00:00' });
    const att = { checkin_at: istDate('2026-12-24', '09:00').toISOString(), checkout_at: null, status: 'present' };

    const r1744 = engine.evaluateCheckoutReminder({ staff, attendance: att, now: istDate('2026-12-24', '17:44') });
    assert.strictEqual(r1744.eligible, false);
    assert.strictEqual(r1744.reason, 'before_reminder_window');

    const r1745 = engine.evaluateCheckoutReminder({ staff, attendance: att, now: istDate('2026-12-24', '17:45') });
    assert.strictEqual(r1745.eligible, true);
    assert.strictEqual(r1745.reminderType, 'checkout_pre_15');
    assert.strictEqual(r1745.slotKey, '17:45');

    const r1800 = engine.evaluateCheckoutReminder({ staff, attendance: att, now: istDate('2026-12-24', '18:00') });
    assert.strictEqual(r1800.eligible, true);
    assert.strictEqual(r1800.reminderType, 'checkout_due');
    assert.strictEqual(r1800.message, 'रमेश कुमार जी, आपका चेक-आउट समय हो गया है। कृपया अपना चेक-आउट पूरा कर लें।');

    const r1815 = engine.evaluateCheckoutReminder({ staff, attendance: att, now: istDate('2026-12-24', '18:15') });
    assert.strictEqual(r1815.eligible, true);
    assert.strictEqual(r1815.reminderType, 'checkout_overdue');
    assert.strictEqual(r1815.slotKey, '18:15');

    const r1830 = engine.evaluateCheckoutReminder({ staff, attendance: att, now: istDate('2026-12-24', '18:30') });
    assert.strictEqual(r1830.eligible, true);
    assert.strictEqual(r1830.slotKey, '18:30');

    const r2230 = engine.evaluateCheckoutReminder({ staff, attendance: att, now: istDate('2026-12-24', '22:30') });
    assert.strictEqual(r2230.eligible, false);
    assert.strictEqual(r2230.reason, 'max_reminder_window_exceeded');
  });

  await test('E-02 Checkout completed between reminders suppresses future reminders & records metric', async () => {
    const staff = makeStaff();
    let checkedOut = false;
    const h = makeHarness({
      contextsByStaff: () => ({
        staff,
        attendance: {
          checkin_at: istDate('2026-12-24', '09:00').toISOString(),
          checkout_at: checkedOut ? istDate('2026-12-24', '18:05').toISOString() : null,
          status: 'present',
        },
      }),
    });

    const due = await h.scheduler.evaluateAndDispatchCheckoutForStaff({
      staffIdOrCode: staff.id,
      operationalDate: '2026-12-24',
      now: istDate('2026-12-24', '18:00'),
    });
    assert.strictEqual(due.dispatched, true);

    checkedOut = true;
    const cancelRes = h.scheduler.cancelRemindersOnCheckout({
      staffId: staff.id,
      staffCode: staff.staff_code,
      operationalDate: '2026-12-24',
    });
    assert.strictEqual(cancelRes.hadCheckoutReminder, true);
    assert.ok(h.sseEvents.some((e) => e.type === 'ATTENDANCE_REMINDER_CANCELLED'));

    const next = await h.scheduler.evaluateAndDispatchCheckoutForStaff({
      staffIdOrCode: staff.id,
      operationalDate: '2026-12-24',
      now: istDate('2026-12-24', '18:15'),
    });
    assert.strictEqual(next.dispatched, false);
    assert.strictEqual(next.reason, 'checkout_completed');

    const metrics = h.stateStore.getMetrics({ operationalDate: '2026-12-24' });
    assert.strictEqual(metrics.checkoutCompletedAfterReminder, 1);
  });

  await test('E-03 Checkout during dispatch race condition is suppressed before sending push', async () => {
    const staff = makeStaff();
    const h = makeHarness({
      contextsByStaff: {
        [staff.id]: {
          staff,
          attendance: { checkin_at: istDate('2026-12-24', '09:00').toISOString(), checkout_at: null, status: 'present' },
        },
      },
      recheckHook: async () => ({ eligible: false, reason: 'checkout_completed' }),
    });

    const res = await h.scheduler.evaluateAndDispatchCheckoutForStaff({
      staffIdOrCode: staff.id,
      operationalDate: '2026-12-24',
      now: istDate('2026-12-24', '18:00'),
    });
    assert.strictEqual(res.dispatched, false);
    assert.strictEqual(res.suppressed, true);
    assert.strictEqual(res.reason, 'checkout_completed');
    assert.strictEqual(h.pushes.length, 0);
  });

  await test('E-04 Duplicate scheduler execution never double-dispatches same 15-min slot', async () => {
    const staff = makeStaff();
    const h = makeHarness({
      contextsByStaff: {
        [staff.id]: {
          staff,
          attendance: { checkin_at: istDate('2026-12-24', '09:00').toISOString(), checkout_at: null, status: 'present' },
        },
      },
    });
    const run1 = await h.scheduler.runCycle({ now: istDate('2026-12-24', '18:00') });
    const run2 = await h.scheduler.runCycle({ now: istDate('2026-12-24', '18:02') });
    assert.strictEqual(run1.dispatched, 1);
    assert.strictEqual(run2.dispatched, 0);
    assert.strictEqual(run2.duplicates, 1);
    assert.strictEqual(h.pushes.length, 1);
  });

  await test('E-05 Shift modification is honored dynamically', async () => {
    const staff = makeStaff({ shift_start_time: '08:00:00', shift_end_time: '16:00:00' });
    const att = { checkin_at: istDate('2026-12-24', '08:00').toISOString(), checkout_at: null, status: 'present' };
    const orig = engine.evaluateCheckoutReminder({ staff, attendance: att, now: istDate('2026-12-24', '15:45') });
    assert.strictEqual(orig.eligible, true);
    assert.strictEqual(orig.reminderType, 'checkout_pre_15');

    const shifted = engine.evaluateCheckoutReminder({
      staff: { ...staff, shift_end_time: '17:00:00' },
      attendance: att,
      now: istDate('2026-12-24', '15:45'),
    });
    assert.strictEqual(shifted.eligible, false);
    assert.strictEqual(shifted.reason, 'before_reminder_window');
  });

  await test('E-06 Cross-midnight shift (22:00 -> 06:00) schedules 05:45 and 06:00 on next day', async () => {
    const staff = makeStaff({ shift_start_time: '22:00:00', shift_end_time: '06:00:00' });
    const att = { checkin_at: istDate('2026-12-24', '22:00').toISOString(), checkout_at: null, status: 'present' };

    const r0545 = engine.evaluateCheckoutReminder({
      staff,
      attendance: att,
      operationalDate: '2026-12-24',
      now: istDate('2026-12-25', '05:45'),
    });
    assert.strictEqual(r0545.eligible, true);
    assert.strictEqual(r0545.reminderType, 'checkout_pre_15');
    assert.strictEqual(r0545.slotKey, '+1d_05:45');

    const r0600 = engine.evaluateCheckoutReminder({
      staff,
      attendance: att,
      operationalDate: '2026-12-24',
      now: istDate('2026-12-25', '06:00'),
    });
    assert.strictEqual(r0600.eligible, true);
    assert.strictEqual(r0600.reminderType, 'checkout_due');
    assert.strictEqual(r0600.slotKey, '+1d_06:00');
  });

  await test('E-07 Administrative override suppresses checkout reminder', async () => {
    const staff = makeStaff();
    const res = engine.evaluateCheckoutReminder({
      staff,
      attendance: {
        checkin_at: istDate('2026-12-24', '09:00').toISOString(),
        checkout_at: null,
        status: 'present',
        verification_status: 'overridden',
      },
      now: istDate('2026-12-24', '18:00'),
    });
    assert.strictEqual(res.eligible, false);
    assert.strictEqual(res.reason, 'admin_override');
  });

  // --- C. PUSH & DELIVERY SEMANTICS ---
  await test('P-01 Dispatched push is NEVER marked delivered without provider confirmation', async () => {
    const staff = makeStaff();
    const h = makeHarness({
      contextsByStaff: {
        [staff.id]: {
          staff,
          attendance: { checkin_at: istDate('2026-12-24', '09:00').toISOString(), checkout_at: null, status: 'present' },
        },
      },
      pushResult: { sent: 1 }, // HTTP 201 only, no deliveryConfirmed
    });
    const res = await h.scheduler.evaluateAndDispatchCheckoutForStaff({
      staffIdOrCode: staff.id,
      operationalDate: '2026-12-24',
      now: istDate('2026-12-24', '18:00'),
    });
    assert.strictEqual(res.status, 'dispatched');
    assert.strictEqual(res.deliveryConfirmed, false);
    assert.strictEqual(res.payload.voicePlayed, false);
    assert.strictEqual(h.stateStore.getMetrics({ operationalDate: '2026-12-24' }).confirmedDeliveries, 0);
  });

  await test('P-02 schemaPending push degrades cleanly without claiming delivery or failing loudly', async () => {
    const staff = makeStaff();
    const h = makeHarness({
      contextsByStaff: {
        [staff.id]: {
          staff,
          attendance: { checkin_at: istDate('2026-12-24', '09:00').toISOString(), checkout_at: null, status: 'present' },
        },
      },
      pushResult: { sent: 0, schemaPending: true },
    });
    const res = await h.scheduler.evaluateAndDispatchCheckoutForStaff({
      staffIdOrCode: staff.id,
      operationalDate: '2026-12-24',
      now: istDate('2026-12-24', '18:00'),
    });
    assert.strictEqual(res.pushSchemaPending, true);
    assert.strictEqual(res.deliveryConfirmed, false);
  });

  await test('P-03 Service Worker push & notificationclick validate payload and block external URLs', async () => {
    const swCode = fs.readFileSync(path.join(__dirname, '..', 'staff-react', 'public', 'sw.js'), 'utf8');
    const listeners = {};
    let shownNotif = null;
    let openedUrl = null;
    const sandbox = {
      self: {
        location: { origin: 'https://cwp.example' },
        addEventListener: (ev, fn) => { listeners[ev] = fn; },
        registration: {
          showNotification: async (title, opts) => {
            shownNotif = { title, opts };
          },
        },
        clients: {
          matchAll: async () => [],
          openWindow: async (u) => { openedUrl = u; },
          claim: async () => {},
        },
        skipWaiting: () => {},
      },
      caches: { open: async () => ({}), keys: async () => [], delete: async () => {} },
      URL,
      console,
      Response: { error: () => ({}) },
      fetch: async () => ({ status: 200 }),
    };
    vm.runInNewContext(swCode, sandbox);

    let waitPromise = null;
    listeners.push({
      data: {
        json: () => ({
          category: 'attendance_reminder',
          title: 'CWP चेक-आउट अनुस्मारक',
          body: 'रमेश जी, चेक-आउट करें।',
          reminderId: 'r-1',
          reminderType: 'checkout_due',
          url: 'https://evil.example/phish',
        }),
      },
      waitUntil: (p) => { waitPromise = p; },
    });
    await waitPromise;
    assert.ok(shownNotif, 'Notification must be displayed');
    assert.strictEqual(shownNotif.opts.data.url, '/staff/attendance', 'External URL must be rejected in favor of /staff/attendance');

    listeners.notificationclick({
      notification: { close: () => {}, data: shownNotif.opts.data },
      waitUntil: (p) => { waitPromise = p; },
    });
    await waitPromise;
    assert.strictEqual(openedUrl, '/staff/attendance');
  });

  // --- D. API AUTHORIZATION & IDOR ---
  await test('API-01 Acknowledge rejects cross-staff IDOR with 403', async () => {
    const staffA = makeStaff({ id: 'staff-a', staff_code: 'STF-A', name: 'Staff A' });
    const h = makeHarness({ contextsByStaff: { [staffA.id]: { staff: staffA, attendance: null } } });
    const subsystem = createAttendanceReminderSubsystem({
      db: { isConfigured: () => false },
      stateStore: h.stateStore,
      staffPushService: h.staffPushService,
      realtimeEventService: h.realtimeEventService,
      dataProvider: h.dataProvider,
    });
    const issued = await subsystem.scheduler.evaluateAndDispatchMorningForStaff({
      staffIdOrCode: staffA.id,
      now: istDate('2026-12-24', '09:00'),
    });
    assert.strictEqual(issued.shouldAnnounce, true);

    const res = makeRes();
    await handleWorkforceRoute({
      method: 'POST',
      subPath: '/me/attendance-reminders/acknowledge',
      query: new URLSearchParams(),
      req: makeReq('POST', '/me/attendance-reminders/acknowledge', { reminderId: issued.reminderId }),
      res,
      authContext: {
        actor: { staffId: 'staff-b', staffCode: 'STF-B', role: 'cleaner' },
        scope: { role: 'cleaner', staffId: 'staff-b', isSuperadmin: false, permissions: new Set(['ops.attendance.self']) },
      },
      deps: { attendanceReminderSubsystem: subsystem, staffPushService: h.staffPushService },
    });
    assert.strictEqual(res.statusCode, 403);
  });

  await test('API-02 Admin metrics endpoint denies cleaner role and returns metrics for admin without payroll data', async () => {
    const h = makeHarness({ contextsByStaff: {} });
    const subsystem = createAttendanceReminderSubsystem({
      db: { isConfigured: () => false },
      stateStore: h.stateStore,
      staffPushService: h.staffPushService,
      realtimeEventService: h.realtimeEventService,
      dataProvider: h.dataProvider,
    });

    await assert.rejects(
      () =>
        handleWorkforceRoute({
          method: 'GET',
          subPath: '/attendance-reminders/metrics',
          query: new URLSearchParams('date=2026-12-24'),
          req: makeReq('GET', '/attendance-reminders/metrics?date=2026-12-24'),
          res: makeRes(),
          authContext: {
            actor: { staffId: 'staff-b', role: 'cleaner' },
            scope: { role: 'cleaner', staffId: 'staff-b', isSuperadmin: false, permissions: new Set(['ops.attendance.self']) },
          },
          deps: { attendanceReminderSubsystem: subsystem, staffPushService: h.staffPushService },
        }),
      (err) => err.statusCode === 403
    );

    const adminRes = makeRes();
    await handleWorkforceRoute({
      method: 'GET',
      subPath: '/attendance-reminders/metrics',
      query: new URLSearchParams('date=2026-12-24'),
      req: makeReq('GET', '/attendance-reminders/metrics?date=2026-12-24'),
      res: adminRes,
      authContext: {
        actor: { username: 'admin', role: 'superadmin' },
        scope: { role: 'superadmin', username: 'admin', isSuperadmin: true, permissions: new Set(['*']) },
      },
      deps: { attendanceReminderSubsystem: subsystem, staffPushService: h.staffPushService },
    });
    assert.strictEqual(adminRes.statusCode, 200);
    const body = JSON.parse(adminRes.body);
    assert.strictEqual(body.success, true);
    assert.strictEqual(body.data.durablePersistencePending, true);
    assert.strictEqual('salary' in body.data, false);
    assert.strictEqual(body.data.pushSchemaReady, false);
  });

  console.log(`\nResults: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
})();
