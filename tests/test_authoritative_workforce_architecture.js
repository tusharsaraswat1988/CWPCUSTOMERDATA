'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const {
  pickShiftForDate,
  resolveWeeklyOffOnDate,
} = require('../services/workforceScheduleResolver');
const { classifyAttendanceDay } = require('../services/attendanceDayClassifier');
const { handleWorkforceRoute } = require('../routes/v1/workforceRouter');

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    console.log(`  [PASS] ${name}`);
    passed++;
  } catch (err) {
    console.error(`  [FAIL] ${name}:`, err.message);
    failed++;
  }
}

(async () => {
  console.log('\n=== Authoritative Staff & Workforce Architecture Suite ===');

  await test('1. Shift assignment resolution: temporary > permanent precedence & effective-date boundaries', () => {
    const assignments = [
      { assignmentId: 't1', shiftId: 's-temp', shiftName: 'Night Cover', assignmentType: 'temporary', effectiveFrom: '2026-12-10', effectiveTo: '2026-12-12', startTime: '22:00', endTime: '06:00', isOvernight: true, breakDurationMinutes: 30 },
      { assignmentId: 'p1', shiftId: 's-perm', shiftName: 'Morning Shift', assignmentType: 'permanent', effectiveFrom: '2026-12-01', effectiveTo: null, startTime: '09:00', endTime: '18:00', isOvernight: false, breakDurationMinutes: 60 },
    ];
    assert.strictEqual(pickShiftForDate(assignments, '2026-11-30'), null);
    assert.strictEqual(pickShiftForDate(assignments, '2026-12-09').shiftId, 's-perm');
    assert.strictEqual(pickShiftForDate(assignments, '2026-12-10').shiftId, 's-temp');
    assert.strictEqual(pickShiftForDate(assignments, '2026-12-12').shiftId, 's-temp');
    assert.strictEqual(pickShiftForDate(assignments, '2026-12-13').shiftId, 's-perm');
    assert.strictEqual(pickShiftForDate([], '2026-12-10'), null);
  });

  await test('2. Weekly-off resolution & substitution (original becomes working day, substitute becomes off)', () => {
    const schedules = [{ id: 'w1', weeklyOffDays: [0], effectiveFrom: '2026-12-01', effectiveTo: null }]; // Sunday
    const substitutions = [{ id: 'sub1', originalOffDate: '2026-12-06', substituteOffDate: '2026-12-08', reason: 'Event cover' }];
    const orig = resolveWeeklyOffOnDate(schedules, substitutions, '2026-12-06');
    assert.strictEqual(orig.isWeeklyOff, false);
    assert.strictEqual(orig.isSubstitutedToWorkingDay, true);

    const sub = resolveWeeklyOffOnDate(schedules, substitutions, '2026-12-08');
    assert.strictEqual(sub.isWeeklyOff, true);
    assert.strictEqual(sub.isSubstitutedToWeeklyOff, true);

    const nextSun = resolveWeeklyOffOnDate(schedules, substitutions, '2026-12-13');
    assert.strictEqual(nextSun.isWeeklyOff, true);
  });

  await test('3. Central classifier: overnight shift + break deduction + informational overtime', () => {
    const cls = classifyAttendanceDay({
      dateStr: '2026-12-10',
      shiftStart: '22:00',
      shiftEnd: '06:00',
      isOvernight: true,
      breakMinutes: 60,
      graceLateMinutes: 15,
      earlyDepartureMinutes: 15,
      punches: [{
        check_in_at: '2026-12-10T22:05:00+05:30',
        check_out_at: '2026-12-11T07:00:00+05:30',
        verification_status: 'verified',
      }],
    });
    assert.strictEqual(cls.dayStatus, 'full');
    assert.strictEqual(cls.payableFraction, 1.0);
    assert.strictEqual(cls.scheduledMinutes, 420); // 8h - 1h break
    assert.strictEqual(cls.rawWorkedMinutes, 415); // clipped 22:05..06:00 (475) - 60 break
    assert.strictEqual(cls.isLate, false); // 5m <= 15m grace
    assert.strictEqual(cls.overtimeMinutes, 55); // (535 - 60) - 420
  });

  await test('4. Central classifier: missing shift fails closed (SHIFT_NOT_CONFIGURED semantics)', () => {
    const cls = classifyAttendanceDay({
      dateStr: '2026-12-10',
      shiftStart: null,
      shiftEnd: null,
      punches: [{ check_in_at: '2026-12-10T09:00:00+05:30', check_out_at: '2026-12-10T18:00:00+05:30', verification_status: 'verified' }],
    });
    assert.strictEqual(cls.dayStatus, 'shift not configured');
    assert.strictEqual(cls.payableFraction, 0.0);
    assert.strictEqual(cls.flaggedForAdmin, true);
  });

  await test('5. Central classifier: holiday, leave, training, missing checkout, rejected', () => {
    assert.strictEqual(classifyAttendanceDay({ dateStr: '2026-12-10', isHoliday: true, holidayName: 'Diwali' }).dayStatus, 'holiday');
    assert.strictEqual(classifyAttendanceDay({ dateStr: '2026-12-10', approvedLeave: { is_paid: true } }).dayStatus, 'paid_leave');
    assert.strictEqual(classifyAttendanceDay({ dateStr: '2026-12-10', trainingDay: { pay_treatment: 'paid_full' } }).dayStatus, 'training_paid');
    assert.strictEqual(classifyAttendanceDay({ dateStr: '2026-12-10', shiftStart: '09:00', shiftEnd: '18:00', punches: [{ check_in_at: '2026-12-10T09:00:00+05:30', verification_status: 'verified' }] }).dayStatus, 'incomplete');
    assert.strictEqual(classifyAttendanceDay({ dateStr: '2026-12-10', shiftStart: '09:00', shiftEnd: '18:00', punches: [{ check_in_at: '2026-12-10T09:00:00+05:30', check_out_at: '2026-12-10T18:00:00+05:30', verification_status: 'rejected' }] }).dayStatus, 'rejected');
  });

  await test('6. Monthly Attendance API validation rejects invalid month (2026-99 and bad-month -> 400 VALIDATION_ERROR)', async () => {
    const fakeDb = {
      isConfigured: () => true,
      query: async (sql) => {
        if (String(sql).includes('to_regclass')) return { rows: [{ ready: true }] };
        if (String(sql).includes('FROM public.staff')) return { rows: [{ id: '00000000-0000-0000-0000-000000000001', staff_code: 'STF01', name: 'Test', status: 'Active', is_active: true }] };
        return { rows: [] };
      },
    };
    const makeRes = () => {
      const r = { statusCode: 200, body: null, writeHead(c) { this.statusCode = c; }, end(b) { this.body = JSON.parse(b); } };
      return r;
    };
    for (const badMonth of ['2026-99', 'bad-month']) {
      let caught = null;
      const res = makeRes();
      try {
        await handleWorkforceRoute({
          method: 'GET',
          subPath: '/staff/STF01/attendance-monthly',
          query: new URLSearchParams(`month=${badMonth}`),
          req: {},
          res,
          authContext: { actor: { id: 'adm1', username: 'admin', role: 'superadmin', isSuperadmin: true } },
          deps: { db: fakeDb },
        });
      } catch (err) {
        caught = err;
      }
      if (caught) {
        assert.strictEqual(caught.statusCode, 400);
        assert.strictEqual(caught.code, 'VALIDATION_ERROR');
      } else {
        assert.strictEqual(res.statusCode, 400);
        assert.strictEqual(res.body?.error?.code || res.body?.code, 'VALIDATION_ERROR');
      }
    }
  });

  await test('7. Static zero-legacy-runtime scan on backend & frontend files', () => {
    const root = path.resolve(__dirname, '..');
    const filesToCheck = [
      'db/repositories/staffRepo.js',
      'db/repositories/workforcePgRepo.js',
      'db/repositories/workforcePayrollPgRepo.js',
      'services/adminService.js',
      'services/staffPortalService.js',
      'services/attendanceReminder/index.js',
      'services/attendanceReminder/attendanceReminderEngine.js',
      'admin-react/src/modules/StaffFormDialog.jsx',
      'admin-react/src/modules/StaffPage.jsx',
    ];
    const forbidden = /\b(staff|staffRow|st|s)\??\.(shift_start_time|shift_end_time|weekly_off)\b|staff_profile_fallback|source:\s*['"]staff_profile['"]/;
    for (const rel of filesToCheck) {
      const content = fs.readFileSync(path.join(root, rel), 'utf8');
      assert.strictEqual(forbidden.test(content), false, `Legacy runtime reference found in ${rel}`);
    }
  });

  await test('8. staffPortalService.getStaffData executes cleanly & respects IST midnight boundary', async () => {
    const operationalCalendarService = require('../services/operationalCalendarService');
    const repos = require('../db/repositories/index');
    const db = require('../db/index');

    // IST midnight boundary: 2026-12-24T18:35:00.000Z is 2026-12-25 00:05 IST
    assert.strictEqual(operationalCalendarService.formatIstDate(new Date('2026-12-24T18:35:00.000Z')), '2026-12-25');
    assert.strictEqual(operationalCalendarService.formatIstDate(new Date('2026-12-24T18:25:00.000Z')), '2026-12-24');

    const origFindByCode = repos.staff.findByStaffCode;
    const origFindDcc = repos.dccDailyJobs.findByStaffAndDate;
    const origFindDispatched = repos.serviceJobs.findDispatchedForStaff;
    const origDbIsConfigured = db.isConfigured;
    const origDbQuery = db.query;

    try {
      repos.staff.findByStaffCode = async () => ({
        id: '00000000-0000-0000-0000-000000000099',
        staff_code: 'TST-CLN-99',
        name: 'Test Staff',
        phone: '9000000099',
        is_active: true,
        status: 'Active',
        designation_id: 'cleaner',
        can_dcc: true,
      });
      repos.dccDailyJobs.findByStaffAndDate = async () => [];
      repos.serviceJobs.findDispatchedForStaff = async () => [];
      db.isConfigured = () => false;
      db.query = async () => ({ rows: [] });

      const staffPortalService = require('../services/staffPortalService');
      const data = await staffPortalService.getStaffData('TST-CLN-99', { todayDate: '2026-12-25' });
      assert.strictEqual(data.staffId, 'TST-CLN-99');
      assert.strictEqual(data.shiftStatus, 'SHIFT_NOT_CONFIGURED');
      assert.strictEqual(data.shiftConfigured, false);
      assert.strictEqual(data.serviceDate, '2026-12-25');
    } finally {
      repos.staff.findByStaffCode = origFindByCode;
      repos.dccDailyJobs.findByStaffAndDate = origFindDcc;
      repos.serviceJobs.findDispatchedForStaff = origFindDispatched;
      db.isConfigured = origDbIsConfigured;
      db.query = origDbQuery;
    }
  });

  console.log(`\nSummary: ${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
})();
