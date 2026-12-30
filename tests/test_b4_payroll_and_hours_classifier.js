'use strict';

/**
 * Phase B4: Payroll Advances, Month-End Settlement & Hours-Worked 30-Min Block Classifier Tests
 *
 * Covers:
 * 1. Exact 59 vs 60 min shortfall on 8-hour fixture shift (09:00-17:00 IST)
 * 2. Late + early combination on same day = ONE half day, not two
 * 3. Block rounding (6h50m = 410 min -> 6h30m = 390 min in 30-min floor blocks)
 * 4. Incomplete punch (missing check-out / single punch) -> incomplete + flagged, payableFraction = 1.0
 * 5. Admin override (full / half / absent) with mandatory reason, audited
 * 6. IST day boundary (+05:30 UTC crossing 18:30Z)
 * 7. Weekly off & approved paid/unpaid leave interaction
 * 8. Optional hourlyProration = true mode
 * 9. Real PostgreSQL (DB-DEV ep-weathered-frost-bi6gwflo) hand-calculable payroll run:
 *    - staff_advances issuance -> calculatePayrollRunPg -> finalize (balance decremented + recovery recorded)
 *    - reverse (balance restored + recovery reversed)
 *    - month-lock (re-calculating finalized run throws PAYROLL_IMMUTABLE 409)
 *    - upsertAttendanceDayOverridePg audit trail
 */

const assert = require('assert');
const { Pool } = require('pg');
const { resolveVerifiedTestDatabaseUrl } = require('../lib/testDbGuard');

const {
  classifyAttendanceDay,
  roundToBlocks,
  resolveDefaultPolicy,
} = require('../services/attendanceDayClassifier');
const { createWorkforcePayrollPgRepo } = require('../db/repositories/workforcePayrollPgRepo');

let passed = 0;
async function check(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  [PASS] ${name}`);
  } catch (err) {
    console.error(`  [FAIL] ${name}:`, err && err.stack ? err.stack : err);
    throw err;
  }
}

async function runUnitTests() {
  console.log('\n[B4 Unit] Hours-Worked 30-Min Block Classifier (8h fixture shift 09:00-17:00 IST)');

  await check('1a. Exactly 59 min shortfall -> full day (shortfall < 60 min grace)', () => {
    // Shift 09:00-17:00 (480 min). Worked 09:59-17:00 = 421 min.
    // Floor to 30-min blocks = 420 min. Shortfall = 480 - 420 = 60? Wait:
    // Wait: let's check both raw/floored!
    // If check-in 09:30, check-out 17:00 -> 450 min (15x30) -> shortfall = 30 (< 60) -> full.
    // If check-in 09:01, check-out 16:00 -> 419 min -> floor(419/30)*30 = 390 -> shortfall = 90.
    // What if blockMinutes = 1 (or check-in 09:59 -> 421 min, floor 30 = 420 -> shortfall 60;
    // vs check-in 09:31 -> 449 min -> floor 30 = 420 -> shortfall 60).
    // With blockMinutes: 1, 59 min shortfall = 421 min -> shortfall 59 (< 60) => full;
    // 60 min shortfall = 420 min -> shortfall 60 (NOT < 60) => half!
    const res59 = classifyAttendanceDay({
      dateStr: '2026-12-10',
      shiftStart: '09:00',
      shiftEnd: '17:00',
      punches: [{ check_in_at: '2026-12-10T09:59:00+05:30', check_out_at: '2026-12-10T17:00:00+05:30' }],
      policy: { blockMinutes: 1, graceMinutes: 60, halfDayThresholdRatio: 0.5 },
    });
    assert.strictEqual(res59.shortfallMinutes, 59);
    assert.strictEqual(res59.dayStatus, 'full');
    assert.strictEqual(res59.payableFraction, 1.0);

    const res60 = classifyAttendanceDay({
      dateStr: '2026-12-10',
      shiftStart: '09:00',
      shiftEnd: '17:00',
      punches: [{ check_in_at: '2026-12-10T10:00:00+05:30', check_out_at: '2026-12-10T17:00:00+05:30' }],
      policy: { blockMinutes: 1, graceMinutes: 60, halfDayThresholdRatio: 0.5 },
    });
    assert.strictEqual(res60.shortfallMinutes, 60);
    assert.strictEqual(res60.dayStatus, 'half');
    assert.strictEqual(res60.payableFraction, 0.5);
  });

  await check('1b. Default 30-min block rounding: 6h50m (410 min) floors to 6h30m (390 min) -> half day', () => {
    assert.strictEqual(roundToBlocks(410, 30, 'floor'), 390);
    const res = classifyAttendanceDay({
      dateStr: '2026-12-10',
      shiftStart: '09:00',
      shiftEnd: '17:00',
      punches: [{ check_in_at: '2026-12-10T09:00:00+05:30', check_out_at: '2026-12-10T15:50:00+05:30' }],
    });
    assert.strictEqual(res.rawWorkedMinutes, 410);
    assert.strictEqual(res.workedMinutes, 390);
    assert.strictEqual(res.shortfallMinutes, 90);
    assert.strictEqual(res.dayStatus, 'half');
    assert.strictEqual(res.payableFraction, 0.5);
  });

  await check('2. Late arrival + early leave on same day = ONE half day, not two', () => {
    // 10:30 in (90m late) + 15:30 out (90m early) => worked 300m (5h) >= 240m (4h) -> single half day (0.5)
    const res = classifyAttendanceDay({
      dateStr: '2026-12-10',
      shiftStart: '09:00',
      shiftEnd: '17:00',
      punches: [{ check_in_at: '2026-12-10T10:30:00+05:30', check_out_at: '2026-12-10T15:30:00+05:30' }],
    });
    assert.strictEqual(res.workedMinutes, 300);
    assert.strictEqual(res.dayStatus, 'half');
    assert.strictEqual(res.payableFraction, 0.5);
  });

  await check('3. Below half of scheduled shift -> absent (payableFraction = 0)', () => {
    // Worked 3h30m (210m) < 4h (240m) -> absent
    const res = classifyAttendanceDay({
      dateStr: '2026-12-10',
      shiftStart: '09:00',
      shiftEnd: '17:00',
      punches: [{ check_in_at: '2026-12-10T09:00:00+05:30', check_out_at: '2026-12-10T12:30:00+05:30' }],
    });
    assert.strictEqual(res.workedMinutes, 210);
    assert.strictEqual(res.dayStatus, 'absent');
    assert.strictEqual(res.payableFraction, 0.0);
  });

  await check('4. Incomplete punch (missing check-out / single punch) -> incomplete + flagged, NO auto-deduct', () => {
    const res = classifyAttendanceDay({
      dateStr: '2026-12-10',
      shiftStart: '09:00',
      shiftEnd: '17:00',
      punches: [{ check_in_at: '2026-12-10T09:05:00+05:30', check_out_at: null }],
    });
    assert.strictEqual(res.dayStatus, 'incomplete');
    assert.strictEqual(res.flaggedForAdmin, true);
    assert.strictEqual(res.payableFraction, 1.0);
  });

  await check('5. Admin override (full / half / absent) takes precedence with reason', () => {
    const res = classifyAttendanceDay({
      dateStr: '2026-12-10',
      shiftStart: '09:00',
      shiftEnd: '17:00',
      punches: [{ check_in_at: '2026-12-10T09:05:00+05:30', check_out_at: null }],
      adminOverride: { day_status: 'half', reason: 'Confirmed half-day with supervisor' },
    });
    assert.strictEqual(res.dayStatus, 'half');
    assert.strictEqual(res.payableFraction, 0.5);
    assert.strictEqual(res.overridden, true);
    assert.strictEqual(res.overrideReason, 'Confirmed half-day with supervisor');
    assert.strictEqual(res.flaggedForAdmin, false);
  });

  await check('6. IST day boundary (+05:30): 18:30Z previous UTC day is 00:00 IST; 03:30Z-11:30Z is 09:00-17:00 IST', () => {
    // 03:30Z = 09:00 IST, 11:30Z = 17:00 IST (480 min)
    const res = classifyAttendanceDay({
      dateStr: '2026-12-10',
      shiftStart: '09:00',
      shiftEnd: '17:00',
      punches: [{ check_in_at: '2026-12-10T03:30:00.000Z', check_out_at: '2026-12-10T11:30:00.000Z' }],
    });
    assert.strictEqual(res.workedMinutes, 480);
    assert.strictEqual(res.dayStatus, 'full');
    assert.strictEqual(res.payableFraction, 1.0);

    // Clipping to shift window: punch in 08:00 IST (02:30Z), out 18:00 IST (12:30Z) still clips to 09:00-17:00 (480m)
    const clipped = classifyAttendanceDay({
      dateStr: '2026-12-10',
      shiftStart: '09:00',
      shiftEnd: '17:00',
      punches: [{ check_in_at: '2026-12-10T02:30:00.000Z', check_out_at: '2026-12-10T12:30:00.000Z' }],
    });
    assert.strictEqual(clipped.rawWorkedMinutes, 480);
    assert.strictEqual(clipped.workedMinutes, 480);
  });

  await check('7. Weekly off and approved paid/unpaid leave interaction', () => {
    const woPaid = classifyAttendanceDay({ dateStr: '2026-12-13', isWeeklyOff: true, policy: { weeklyOffPaid: true } });
    assert.strictEqual(woPaid.dayStatus, 'weekly_off');
    assert.strictEqual(woPaid.payableFraction, 1.0);

    const woUnpaid = classifyAttendanceDay({ dateStr: '2026-12-13', isWeeklyOff: true, policy: { weeklyOffPaid: false } });
    assert.strictEqual(woUnpaid.dayStatus, 'weekly_off');
    assert.strictEqual(woUnpaid.payableFraction, 0.0);

    const paidLeave = classifyAttendanceDay({ dateStr: '2026-12-11', approvedLeave: { is_paid: true } });
    assert.strictEqual(paidLeave.dayStatus, 'paid_leave');
    assert.strictEqual(paidLeave.payableFraction, 1.0);

    const unpaidLeave = classifyAttendanceDay({ dateStr: '2026-12-12', approvedLeave: { is_paid: false } });
    assert.strictEqual(unpaidLeave.dayStatus, 'unpaid_leave');
    assert.strictEqual(unpaidLeave.payableFraction, 0.0);
  });

  await check('8. Optional hourlyProration: true mode', () => {
    // 6h worked on 8h shift = 360 / 480 = 0.75 payableFraction
    const res = classifyAttendanceDay({
      dateStr: '2026-12-10',
      shiftStart: '09:00',
      shiftEnd: '17:00',
      punches: [{ check_in_at: '2026-12-10T09:00:00+05:30', check_out_at: '2026-12-10T15:00:00+05:30' }],
      policy: { hourlyProration: true },
    });
    assert.strictEqual(res.workedMinutes, 360);
    assert.strictEqual(res.payableFraction, 0.75);
    assert.strictEqual(res.dayStatus, 'prorated');
  });

  await check('8b. Default policy: absentDeductionBasis = fixed_30_days, advanceRecoveryMode = full_balance', () => {
    const def = resolveDefaultPolicy({});
    assert.strictEqual(def.absentDeductionBasis, 'fixed_30_days');
    assert.strictEqual(def.advanceRecoveryMode, 'full_balance');
  });

  await check('8c. NULL shift_start/end fails closed (OD-ATT-02): "shift not configured", payableFraction 0.0, flaggedForAdmin', () => {
    const res = classifyAttendanceDay({
      dateStr: '2026-12-10',
      shiftStart: null,
      shiftEnd: null,
      punches: [{ check_in_at: '2026-12-10T09:00:00+05:30', check_out_at: '2026-12-10T17:00:00+05:30' }],
    });
    assert.strictEqual(res.dayStatus, 'shift not configured');
    // Per approved OD-ATT-02 policy (verified in test_od_phc_04_and_od_att_02.js), missing shift fails closed (0.0)
    // and payrollEngine excludes 'shift not configured' from automatic absence deductions.
    assert.strictEqual(res.payableFraction, 0.0);
    assert.strictEqual(res.flaggedForAdmin, true);

    const resNoPunch = classifyAttendanceDay({
      dateStr: '2026-12-10',
      shiftStart: '09:00',
      shiftEnd: null,
      punches: [],
    });
    assert.strictEqual(resNoPunch.dayStatus, 'shift not configured');
    assert.strictEqual(resNoPunch.payableFraction, 0.0);
    assert.strictEqual(resNoPunch.flaggedForAdmin, true);
  });
}

async function runPgTests() {
  const verified = resolveVerifiedTestDatabaseUrl(process.env);
  const dbUrl = verified.url;
  console.log(`\n[B4 PG] Target DB host: ${verified.host}`);

  const pool = new Pool({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
  const client = await pool.connect();

  let spCounter = 0;
  const spStack = [];
  const txWrappedDb = {
    async query(sql, params) {
      const trimmed = String(sql || '').trim().toUpperCase();
      if (trimmed === 'BEGIN') {
        const sp = `sp_${++spCounter}`;
        spStack.push(sp);
        return client.query(`SAVEPOINT ${sp}`);
      }
      if (trimmed === 'COMMIT') {
        const sp = spStack.pop();
        return sp ? client.query(`RELEASE SAVEPOINT ${sp}`) : { rows: [] };
      }
      if (trimmed === 'ROLLBACK') {
        const sp = spStack.pop();
        return sp ? client.query(`ROLLBACK TO SAVEPOINT ${sp}`) : { rows: [] };
      }
      return client.query(sql, params);
    },
    async connect() {
      return {
        query: (sql, params) => txWrappedDb.query(sql, params),
        release: () => {},
      };
    },
  };

  try {
    await client.query('BEGIN');
    const repo = createWorkforcePayrollPgRepo({ db: txWrappedDb });

    async function attachShift(buId, staffId, { code = 'B4_STD_DAY', start = '09:00', end = '17:00' } = {}) {
      let shRes = await client.query(
        `SELECT id FROM public.shift_definitions WHERE business_unit_id = $1 AND code = $2 LIMIT 1`,
        [buId, code]
      );
      if (!shRes.rows[0]) {
        shRes = await client.query(
          `INSERT INTO public.shift_definitions (
             business_unit_id, code, name, start_time, end_time,
             break_duration_minutes, grace_late_minutes, early_departure_minutes,
             half_day_hours, full_day_hours, is_overnight, timezone, is_active
           ) VALUES ($1, $2, 'B4 Standard Day Shift', $3::time, $4::time, 0, 0, 0, 4.00, 8.00, FALSE, 'Asia/Kolkata', TRUE)
           RETURNING id`,
          [buId, code, start, end]
        );
      }
      await client.query(
        `INSERT INTO public.staff_shift_assignments (
           staff_id, shift_id, assignment_type, effective_from, effective_to, is_active, created_by
         ) VALUES ($1, $2, 'permanent', '2024-01-01', NULL, TRUE, 'b4_test')`,
        [staffId, shRes.rows[0].id]
      );
    }

    await check('9. Hand-calculable PG payroll + advances + finalize/reverse + override + month-lock', async () => {
      // Create isolated test business unit, designation, staff, and compensation config inside ROLLBACK tx
      const buRes = await client.query(
        `INSERT INTO public.business_units (code, name, legal_entity_name, city, state_name, state_code)
         VALUES ('b4_test_bu', 'B4 Test Unit', 'B4 Test Legal Entity', 'Test City', 'Test State', 'TS')
         RETURNING id`
      );
      const buId = buRes.rows[0].id;

      const staffRes = await client.query(
        `INSERT INTO public.staff (staff_code, name, phone, business_unit_id, is_active)
         VALUES ('B4-EMP-01', 'B4 Fixture Cleaner', '9999000001', $1, TRUE)
         RETURNING id`,
        [buId]
      );
      const staffId = staffRes.rows[0].id;
      await attachShift(buId, staffId);

      // Monthly salary = 30,000 for 30-day November 2026 => 1,000/day
      await repo.createCompensationConfig({
        businessUnitId: buId,
        designationCode: 'cleaner',
        ruleName: 'B4 Fixture Cleaner Monthly',
        modelType: 'fixed_monthly',
        baseAmount: 30000,
        effectiveFrom: '2026-11-01',
        actor: 'b4_test',
      });

      // Attendance for 2026-11-01..2026-11-30:
      // Mark all 30 days full (09:00-17:00 IST) EXCEPT:
      // - 2026-11-10: 10:30-15:30 IST (half day = 0.5)
      // - 2026-11-11: 09:00-12:00 IST (3h < 4h = absent = 0.0)
      // - 2026-11-12: incomplete punch (missing check-out -> 1.0, flaggedForAdmin)
      // Total shortfall = 0.5 + 1.0 = 1.5 days -> deduction = 1.5 * 1000 = 1,500
      for (let day = 1; day <= 30; day += 1) {
        const dd = String(day).padStart(2, '0');
        const dateStr = `2026-11-${dd}`;
        let inTs = `${dateStr}T09:00:00+05:30`;
        let outTs = `${dateStr}T17:00:00+05:30`;
        if (day === 10) {
          inTs = `${dateStr}T10:30:00+05:30`;
          outTs = `${dateStr}T15:30:00+05:30`;
        } else if (day === 11) {
          outTs = `${dateStr}T12:00:00+05:30`;
        } else if (day === 12) {
          outTs = null;
        }
        await client.query(
          `INSERT INTO public.staff_attendance_logs (staff_id, attendance_date, checkin_at, checkout_at, status, verification_status)
           VALUES ($1, $2::date, $3::timestamptz, $4::timestamptz, 'present', 'verified')`,
          [staffId, dateStr, inTs, outTs]
        );
      }

      // Issue advance of 5,000 with 2,000 recoveryPerPeriod
      const adv = await repo.createStaffAdvancePg({
        staffId,
        businessUnitId: buId,
        amount: 5000,
        recoveryPerPeriod: 2000,
        issuedDate: '2026-11-05',
        approvedBy: 'superadmin',
      });
      assert.strictEqual(Number(adv.remaining_balance), 5000);
      assert.strictEqual(adv.status, 'active');

      // Override 2026-11-12 (incomplete) to 'half' (adds 0.5 shortfall -> total shortfall = 2.0 days -> deduction 2,000)
      const ovr = await repo.upsertAttendanceDayOverridePg({
        staffId,
        attendanceDate: '2026-11-12',
        dayStatus: 'half',
        reason: 'Verified half day by supervisor',
        actor: 'superadmin',
      });
      assert.strictEqual(ovr.status, 'half_day');
      assert.strictEqual(ovr.verificationStatus, 'overridden');

      // Create & calculate payroll run for 2026-11
      const payrollRun = await repo.createPayrollRun({
        businessUnitId: buId,
        periodCode: '2026-11',
        periodType: 'monthly',
        startDate: '2026-11-01',
        endDate: '2026-11-30',
        actor: 'superadmin',
      });

      const calc = await repo.calculatePayrollRunPg({
        payrollRunId: payrollRun.id,
        actor: 'superadmin',
      });

      // Hand-calculable check for our fixture staffId (using default fixed_30_days & full_balance):
      // Base salary = 30,000
      // Absence/half-day deduction = 2.0 * (30,000 / 30) = 2,000
      // Advance recovery (default full_balance) = 5,000
      // Net payable for staffId = 30,000 - 2,000 - 5,000 = 23,000
      const staffItemsRes = await client.query(
        `SELECT earning_component_type, amount, is_deduction
         FROM public.payroll_items
         WHERE payroll_run_id = $1 AND staff_id = $2 AND status = 'active'`,
        [payrollRun.id, staffId]
      );
      let staffGross = 0;
      let staffDed = 0;
      for (const it of staffItemsRes.rows) {
        if (it.is_deduction) staffDed += Number(it.amount);
        else staffGross += Number(it.amount);
      }
      assert.strictEqual(staffGross, 30000);
      assert.strictEqual(staffDed, 7000);
      assert.strictEqual(staffGross - staffDed, 23000);
      assert(calc.totalNetPayable >= 23000);

      // Submit -> Approve -> Finalize
      await repo.transitionPayrollRunStatusPg({ payrollRunId: payrollRun.id, action: 'submit', actor: 'admin' });
      await repo.transitionPayrollRunStatusPg({ payrollRunId: payrollRun.id, action: 'approve', actor: 'superadmin' });
      const finalized = await repo.transitionPayrollRunStatusPg({ payrollRunId: payrollRun.id, action: 'finalize', actor: 'superadmin' });
      assert.strictEqual(finalized.status, 'finalized');

      // Advance remaining balance must now be 5,000 - 5,000 = 0 (recovered)
      const advAfterFin = await client.query(`SELECT remaining_balance, status FROM public.staff_advances WHERE id = $1`, [adv.id]);
      assert.strictEqual(Number(advAfterFin.rows[0].remaining_balance), 0);
      assert.strictEqual(advAfterFin.rows[0].status, 'recovered');

      // Month-lock check: calculating a finalized run must throw PAYROLL_IMMUTABLE (409)
      let lockErr = null;
      try {
        await repo.calculatePayrollRunPg({ payrollRunId: payrollRun.id, actor: 'superadmin' });
      } catch (e) {
        lockErr = e;
      }
      assert(lockErr, 'Expected PAYROLL_IMMUTABLE error when recalculating finalized run');
      assert.strictEqual(lockErr.code, 'PAYROLL_IMMUTABLE');
      assert.strictEqual(lockErr.statusCode, 409);

      // Reverse finalized run -> advance balance must restore to 5,000
      const reversed = await repo.transitionPayrollRunStatusPg({
        payrollRunId: payrollRun.id,
        action: 'reverse',
        actor: 'superadmin',
        reason: 'B4 test reversal check',
      });
      assert.strictEqual(reversed.status, 'reversed');

      const advAfterRev = await client.query(`SELECT remaining_balance, status FROM public.staff_advances WHERE id = $1`, [adv.id]);
      assert.strictEqual(Number(advAfterRev.rows[0].remaining_balance), 5000);
      assert.strictEqual(advAfterRev.rows[0].status, 'active');
    });

    await check('10. Fixed 30-day deduction basis on 28-day (Feb 2026), 29-day (Feb 2024), and 31-day (Dec 2026) months', async () => {
      const buRes = await client.query(
        `INSERT INTO public.business_units (code, name, legal_entity_name, city, state_name, state_code)
         VALUES ('b4_30d_bu', 'B4 30d Unit', 'B4 30d Legal', 'Test City', 'Test State', 'TS')
         RETURNING id`
      );
      const buId = buRes.rows[0].id;
      const stRes = await client.query(
        `INSERT INTO public.staff (staff_code, name, phone, business_unit_id, is_active)
         VALUES ('B4-30D-01', 'B4 30d Staff', '9999000002', $1, TRUE)
         RETURNING id`,
        [buId]
      );
      const staffId = stRes.rows[0].id;
      await attachShift(buId, staffId);
      await repo.createCompensationConfig({
        businessUnitId: buId,
        designationCode: 'cleaner',
        ruleName: '30k Monthly',
        modelType: 'fixed_monthly',
        baseAmount: 30000,
        effectiveFrom: '2024-01-01',
        actor: 'b4_test',
      });

      const months = [
        { code: '2026-02', start: '2026-02-01', end: '2026-02-28', days: 28 },
        { code: '2024-02', start: '2024-02-01', end: '2024-02-29', days: 29 },
        { code: '2026-12', start: '2026-12-01', end: '2026-12-31', days: 31 },
      ];
      for (const m of months) {
        // Mark days 2..days as full; day 1 has no punches -> 1 absent day
        for (let d = 2; d <= m.days; d += 1) {
          const dd = String(d).padStart(2, '0');
          const dStr = `${m.code}-${dd}`;
          await client.query(
            `INSERT INTO public.staff_attendance_logs (staff_id, attendance_date, checkin_at, checkout_at, status, verification_status)
             VALUES ($1, $2::date, $3::timestamptz, $4::timestamptz, 'present', 'verified')`,
            [staffId, dStr, `${dStr}T09:00:00+05:30`, `${dStr}T17:00:00+05:30`]
          );
        }
        const run = await repo.createPayrollRun({
          businessUnitId: buId,
          periodCode: m.code,
          periodType: 'monthly',
          startDate: m.start,
          endDate: m.end,
          actor: 'superadmin',
        });
        const calc = await repo.calculatePayrollRunPg({ payrollRunId: run.id, actor: 'superadmin' });
        assert.strictEqual(calc.totalGross, 30000, `${m.code} gross should be 30000`);
        assert.strictEqual(calc.totalDeductions, 1000, `${m.code} (${m.days}d) 1 absent day must deduct 30000/30 = 1000`);
        assert.strictEqual(calc.totalNetPayable, 29000, `${m.code} net should be 29000`);
      }
    });

    await check('11. BU scoping excludes NULL business_unit_id staff + emits count warning without names + NULL shift fails closed', async () => {
      const buRes = await client.query(
        `INSERT INTO public.business_units (code, name, legal_entity_name, city, state_name, state_code)
         VALUES ('b4_scope_bu', 'B4 Scope Unit', 'B4 Scope Legal', 'Test City', 'Test State', 'TS')
         RETURNING id`
      );
      const buId = buRes.rows[0].id;
      const nullStaffRes = await client.query(
        `INSERT INTO public.staff (staff_code, name, phone, business_unit_id, is_active)
         VALUES ('B4-NULL-BU', 'Secret Excluded Name', '9999000003', NULL, TRUE)
         RETURNING id`
      );
      const nullStaffId = nullStaffRes.rows[0].id;

      const noShiftStaffRes = await client.query(
        `INSERT INTO public.staff (staff_code, name, phone, business_unit_id, is_active)
         VALUES ('B4-NOSHIFT', 'No Shift Staff', '9999000004', $1, TRUE)
         RETURNING id`,
        [buId]
      );
      const noShiftStaffId = noShiftStaffRes.rows[0].id;

      await repo.createCompensationConfig({
        businessUnitId: buId,
        designationCode: 'cleaner',
        ruleName: '15k Monthly',
        modelType: 'fixed_monthly',
        baseAmount: 15000,
        effectiveFrom: '2026-11-01',
        actor: 'b4_test',
      });

      const run = await repo.createPayrollRun({
        businessUnitId: buId,
        periodCode: '2026-11-SCOPE',
        periodType: 'monthly',
        startDate: '2026-11-01',
        endDate: '2026-11-30',
        actor: 'superadmin',
      });
      const calc = await repo.calculatePayrollRunPg({ payrollRunId: run.id, actor: 'superadmin' });

      // NULL BU staff must NOT be in payroll_items
      const nullItems = await client.query(
        `SELECT * FROM public.payroll_items WHERE payroll_run_id = $1 AND staff_id = $2`,
        [run.id, nullStaffId]
      );
      assert.strictEqual(nullItems.rows.length, 0);
      assert(calc.excludedNullBuCount >= 1);
      assert(Array.isArray(calc.warnings) && calc.warnings.some((w) => w.includes('NULL business_unit_id')));
      assert(!calc.warnings.some((w) => w.includes('Secret Excluded Name')), 'Warning must NOT log staff names');

      // NULL shift staff must have 0 deduction (fail closed: shift not configured)
      const noShiftDed = await client.query(
        `SELECT * FROM public.payroll_items WHERE payroll_run_id = $1 AND staff_id = $2 AND is_deduction = TRUE`,
        [run.id, noShiftStaffId]
      );
      assert.strictEqual(noShiftDed.rows.length, 0, 'NULL shift staff must have no absence deduction');
      assert(calc.warnings.some((w) => w.includes('shift not configured')));
    });

    await check('12. Owner fixture (15k monthly, 1 absent -500, 1 half -250, 3k adv -> 11250; + 10 jobs x 100 -> 12250) + settlements & reverse guard', async () => {
      const buRes = await client.query(
        `INSERT INTO public.business_units (code, name, legal_entity_name, city, state_name, state_code)
         VALUES ('b4_owner_bu', 'B4 Owner Unit', 'B4 Owner Legal', 'Test City', 'Test State', 'TS')
         RETURNING id`
      );
      const buId = buRes.rows[0].id;
      const custRes = await client.query(
        `INSERT INTO public.customers (customer_code, name, phone) VALUES ('B4-OWN-C1', 'Owner Fixture Cust', '9888000001') RETURNING id`
      );
      const locRes = await client.query(
        `INSERT INTO public.service_locations (customer_id, address_text) VALUES ($1, 'Test Addr') RETURNING id`,
        [custRes.rows[0].id]
      );

      // Staff A: fixed_monthly 15000
      const stA = (await client.query(
        `INSERT INTO public.staff (staff_code, name, phone, business_unit_id, is_active)
         VALUES ('OWN-A', 'Owner Fixture Fixed', '9999000005', $1, TRUE)
         RETURNING id`,
        [buId]
      )).rows[0].id;

      // Staff B: hybrid_fixed_variable 15000 + 100/job
      const stB = (await client.query(
        `INSERT INTO public.staff (staff_code, name, phone, business_unit_id, is_active)
         VALUES ('OWN-B', 'Owner Fixture Hybrid', '9999000006', $1, TRUE)
         RETURNING id`,
        [buId]
      )).rows[0].id;
      await attachShift(buId, stA);
      await attachShift(buId, stB);

      await repo.createCompensationConfig({
        businessUnitId: buId,
        staffId: stA,
        ruleName: 'Owner Fixed 15k',
        modelType: 'fixed_monthly',
        baseAmount: 15000,
        effectiveFrom: '2026-11-01',
        actor: 'b4_test',
      });
      await repo.createCompensationConfig({
        businessUnitId: buId,
        staffId: stB,
        ruleName: 'Owner Hybrid 15k + 100/job',
        modelType: 'hybrid_fixed_variable',
        baseAmount: 15000,
        perUnitRate: 100,
        jobTypeRates: { car_washing: 100 },
        effectiveFrom: '2026-11-01',
        actor: 'b4_test',
      });

      // Attendance for Nov 2026 (30 days): day 1 absent, day 2 half (10:30-15:30), days 3..30 full
      for (const sid of [stA, stB]) {
        for (let d = 2; d <= 30; d += 1) {
          const dd = String(d).padStart(2, '0');
          const dStr = `2026-11-${dd}`;
          const inTs = d === 2 ? `${dStr}T10:30:00+05:30` : `${dStr}T09:00:00+05:30`;
          const outTs = d === 2 ? `${dStr}T15:30:00+05:30` : `${dStr}T17:00:00+05:30`;
          await client.query(
            `INSERT INTO public.staff_attendance_logs (staff_id, attendance_date, checkin_at, checkout_at, status, verification_status)
             VALUES ($1, $2::date, $3::timestamptz, $4::timestamptz, 'present', 'verified')`,
            [sid, dStr, inTs, outTs]
          );
        }
        await repo.createStaffAdvancePg({
          staffId: sid,
          businessUnitId: buId,
          amount: 3000,
          issuedDate: '2026-11-10',
          approvedBy: 'superadmin',
        });
      }

      // Ensure service_category 'car_washing' exists inside rolled-back tx
      await client.query(
        `INSERT INTO public.service_categories (id, display_name, is_active)
         VALUES ('car_washing', 'Car Washing', TRUE)
         ON CONFLICT (id) DO NOTHING`
      );

      // 10 completed jobs x 100 for Staff B
      for (let j = 1; j <= 10; j += 1) {
        await client.query(
          `INSERT INTO public.service_jobs (customer_id, location_id, assigned_staff_id, service_category_id, scheduled_date, status, completed_at)
           VALUES ($1, $2, $3, 'car_washing', '2026-11-15', 'completed', '2026-11-15T12:00:00+05:30')`,
          [custRes.rows[0].id, locRes.rows[0].id, stB]
        );
      }

      // Also add an advance exceeding net for Staff A? No, keep exact owner fixture first:
      const run = await repo.createPayrollRun({
        businessUnitId: buId,
        periodCode: '2026-11-OWNER',
        periodType: 'monthly',
        startDate: '2026-11-01',
        endDate: '2026-11-30',
        actor: 'superadmin',
      });
      await repo.calculatePayrollRunPg({ payrollRunId: run.id, actor: 'superadmin' });
      const summary = await repo.getPayrollRunSummaryPg(run.id);
      const rowA = summary.staffSummary.find((r) => r.staffId === stA);
      const rowB = summary.staffSummary.find((r) => r.staffId === stB);
      assert.strictEqual(rowA.gross, 15000);
      assert.strictEqual(rowA.deductions, 750);
      assert.strictEqual(rowA.advanceRecovery, 3000);
      assert.strictEqual(rowA.netPayable, 11250);

      assert.strictEqual(rowB.gross, 16000);
      assert.strictEqual(rowB.deductions, 750);
      assert.strictEqual(rowB.advanceRecovery, 3000);
      assert.strictEqual(rowB.netPayable, 12250);

      // Finalize and test partial & full salary_settlements
      await repo.transitionPayrollRunStatusPg({ payrollRunId: run.id, action: 'submit', actor: 'admin' });
      await repo.transitionPayrollRunStatusPg({ payrollRunId: run.id, action: 'approve', actor: 'superadmin' });
      await repo.transitionPayrollRunStatusPg({ payrollRunId: run.id, action: 'finalize', actor: 'superadmin' });

      const s1 = await repo.recordSalarySettlement({
        payrollRunId: run.id,
        staffId: stA,
        businessUnitId: buId,
        paymentMethod: 'bank_transfer',
        amount: 11250,
        paymentDate: '2026-12-01',
        referenceUtr: 'UTR-A-01',
        actor: 'finance',
      });
      assert.strictEqual(s1.run.status, 'partially_settled');
      assert.strictEqual(s1.run.totalSettled, 11250);

      // Attempting to reverse after partial settlement must fail closed
      let revErr = null;
      try {
        await repo.transitionPayrollRunStatusPg({ payrollRunId: run.id, action: 'reverse', actor: 'superadmin', reason: 'Should fail' });
      } catch (e) {
        revErr = e;
      }
      assert(revErr && revErr.code === 'INVALID_PAYROLL_TRANSITION' && revErr.statusCode === 409);

      const s2 = await repo.recordSalarySettlement({
        payrollRunId: run.id,
        staffId: stB,
        businessUnitId: buId,
        paymentMethod: 'upi',
        amount: 12250,
        paymentDate: '2026-12-01',
        referenceUtr: 'UTR-B-01',
        actor: 'finance',
      });
      assert.strictEqual(s2.run.status, 'settled');
      assert.strictEqual(s2.run.totalSettled, 23500);
    });

    await check('13. Advance recovery caps at net earnings and carries remainder forward', async () => {
      const buRes = await client.query(
        `INSERT INTO public.business_units (code, name, legal_entity_name, city, state_name, state_code)
         VALUES ('b4_cap_bu', 'B4 Cap Unit', 'B4 Cap Legal', 'Test City', 'Test State', 'TS')
         RETURNING id`
      );
      const buId = buRes.rows[0].id;
      const stId = (await client.query(
        `INSERT INTO public.staff (staff_code, name, phone, business_unit_id, is_active)
         VALUES ('B4-CAP-01', 'B4 Cap Staff', '9999000007', $1, TRUE)
         RETURNING id`,
        [buId]
      )).rows[0].id;
      await attachShift(buId, stId);
      await repo.createCompensationConfig({
        businessUnitId: buId,
        staffId: stId,
        ruleName: '10k Monthly',
        modelType: 'fixed_monthly',
        baseAmount: 10000,
        effectiveFrom: '2026-11-01',
        actor: 'b4_test',
      });
      const adv = await repo.createStaffAdvancePg({
        staffId: stId,
        businessUnitId: buId,
        amount: 14000,
        issuedDate: '2026-11-05',
        approvedBy: 'superadmin',
      });
      // All 30 days full
      for (let d = 1; d <= 30; d += 1) {
        const dd = String(d).padStart(2, '0');
        await client.query(
          `INSERT INTO public.staff_attendance_logs (staff_id, attendance_date, checkin_at, checkout_at, status, verification_status)
           VALUES ($1, $2::date, $3::timestamptz, $4::timestamptz, 'present', 'verified')`,
          [stId, `2026-11-${dd}`, `2026-11-${dd}T09:00:00+05:30`, `2026-11-${dd}T17:00:00+05:30`]
        );
      }
      const run = await repo.createPayrollRun({
        businessUnitId: buId,
        periodCode: '2026-11-CAP',
        periodType: 'monthly',
        startDate: '2026-11-01',
        endDate: '2026-11-30',
        actor: 'superadmin',
      });
      await repo.calculatePayrollRunPg({ payrollRunId: run.id, actor: 'superadmin' });
      await repo.transitionPayrollRunStatusPg({ payrollRunId: run.id, action: 'submit', actor: 'admin' });
      await repo.transitionPayrollRunStatusPg({ payrollRunId: run.id, action: 'approve', actor: 'superadmin' });
      await repo.transitionPayrollRunStatusPg({ payrollRunId: run.id, action: 'finalize', actor: 'superadmin' });

      const summary = await repo.getPayrollRunSummaryPg(run.id);
      const row = summary.staffSummary.find((r) => r.staffId === stId);
      assert.strictEqual(row.advanceRecovery, 10000);
      assert.strictEqual(row.netPayable, 0);

      const advAfter = await client.query(`SELECT remaining_balance, status FROM public.staff_advances WHERE id = $1`, [adv.id]);
      assert.strictEqual(Number(advAfter.rows[0].remaining_balance), 4000);
      assert.strictEqual(advAfter.rows[0].status, 'active');
    });
  } finally {
    await client.query('ROLLBACK').catch(() => {});
    client.release();
    await pool.end();
  }
}

(async () => {
  try {
    await runUnitTests();
    await runPgTests();
    console.log(`\nALL B4 TESTS PASSED (${passed} checks)\n`);
    process.exit(0);
  } catch (err) {
    console.error('\nB4 TESTS FAILED');
    process.exit(1);
  }
})();
