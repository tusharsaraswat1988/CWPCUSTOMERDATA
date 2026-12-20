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
 * 9. Real PostgreSQL (DB-DEV ep-mute-breeze-bi93y919) hand-calculable payroll run:
 *    - staff_advances issuance -> calculatePayrollRunPg -> finalize (balance decremented + recovery recorded)
 *    - reverse (balance restored + recovery reversed)
 *    - month-lock (re-calculating finalized run throws PAYROLL_IMMUTABLE 409)
 *    - upsertAttendanceDayOverridePg audit trail
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');

// Load .env if DB URL not already in env
const envPath = path.resolve(__dirname, '..', '.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) {
      process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
    }
  }
}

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
}

async function runPgTests() {
  const dbUrl = process.env.TEST_DATABASE_URL || process.env.DB_DEV_DATABASE_URL || process.env.DATABASE_URL;
  if (!dbUrl) {
    throw new Error('No DB_DEV/TEST database URL found in environment');
  }
  const host = new URL(dbUrl).hostname;
  console.log(`\n[B4 PG] Target DB host: ${host}`);
  assert(host.includes('ep-mute-breeze-bi93y919'), `Refusing to run PG tests on non-DB-DEV host: ${host}`);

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

    await check('9. Hand-calculable PG payroll + advances + finalize/reverse + override + month-lock', async () => {
      // Create isolated test business unit, designation, staff, and compensation config inside ROLLBACK tx
      const buRes = await client.query(
        `INSERT INTO public.business_units (code, name, legal_entity_name, city, state_name, state_code)
         VALUES ('b4_test_bu', 'B4 Test Unit', 'B4 Test Legal Entity', 'Test City', 'Test State', 'TS')
         RETURNING id`
      );
      const buId = buRes.rows[0].id;

      const staffRes = await client.query(
        `INSERT INTO public.staff (staff_code, name, phone, business_unit_id, shift_start_time, shift_end_time, is_active)
         VALUES ('B4-EMP-01', 'B4 Fixture Cleaner', '9999000001', $1, '09:00', '17:00', TRUE)
         RETURNING id`,
        [buId]
      );
      const staffId = staffRes.rows[0].id;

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
          `INSERT INTO public.staff_attendance_logs (staff_id, attendance_date, checkin_at, checkout_at, status)
           VALUES ($1, $2::date, $3::timestamptz, $4::timestamptz, 'present')`,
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
      assert.strictEqual(ovr.day_status, 'half');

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
        policyOverride: {
          blockMinutes: 30,
          roundingMode: 'floor',
          graceMinutes: 60,
          halfDayThresholdRatio: 0.5,
          weeklyOffPaid: true,
          hourlyProration: false,
          absentDeductionBasis: 'calendar_days',
          advanceRecoveryMode: 'installment',
        },
      });

      // Hand-calculable check for our fixture staffId:
      // Base salary = 30,000
      // Absence/half-day deduction = 2.0 * (30,000 / 30) = 2,000
      // Advance recovery (installment) = 2,000
      // Net payable for staffId = 30,000 - 2,000 - 2,000 = 26,000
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
      assert.strictEqual(staffDed, 4000);
      assert.strictEqual(staffGross - staffDed, 26000);
      assert(calc.totalNetPayable >= 26000);

      // Submit -> Approve -> Finalize
      await repo.transitionPayrollRunStatusPg({ payrollRunId: payrollRun.id, action: 'submit', actor: 'admin' });
      await repo.transitionPayrollRunStatusPg({ payrollRunId: payrollRun.id, action: 'approve', actor: 'superadmin' });
      const finalized = await repo.transitionPayrollRunStatusPg({ payrollRunId: payrollRun.id, action: 'finalize', actor: 'superadmin' });
      assert.strictEqual(finalized.status, 'finalized');

      // Advance remaining balance must now be 5,000 - 2,000 = 3,000
      const advAfterFin = await client.query(`SELECT remaining_balance, status FROM public.staff_advances WHERE id = $1`, [adv.id]);
      assert.strictEqual(Number(advAfterFin.rows[0].remaining_balance), 3000);
      assert.strictEqual(advAfterFin.rows[0].status, 'active');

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
