'use strict';

/**
 * B6-C Staff Rules & Workforce Mandatory Test Suite (Scenarios 24..36)
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const envPath = path.resolve(__dirname, '../.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx > 0) {
      const k = trimmed.slice(0, eqIdx).trim();
      let v = trimmed.slice(eqIdx + 1).trim();
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
      if (!process.env[k]) process.env[k] = v;
    }
  }
}
if (!process.env.TEST_DATABASE_URL && process.env.DB_DEV_DATABASE_URL) {
  process.env.TEST_DATABASE_URL = process.env.DB_DEV_DATABASE_URL;
}

const { resolveVerifiedTestDatabaseUrl } = require('../lib/testDbGuard');
const db = require('../db');
const { classifyAttendanceDay } = require('../services/attendanceDayClassifier');
const { createWorkforcePayrollPgRepo } = require('../db/repositories/workforcePayrollPgRepo');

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

async function run() {
  console.log('\n=== B6-C Staff Rules & Workforce Test Suite ===');
  const verified = resolveVerifiedTestDatabaseUrl();
  console.log(`  [DB-DEV Verified]: ${verified.host}`);

  const payrollRepo = createWorkforcePayrollPgRepo({ db });

  // 24-26, 28, 29. Classifier: weekly off vs leave vs training treatments
  await test('24, 25, 26, 28, 29. Classifier handles weekly_off, paid/unpaid leave & training treatments', async () => {
    const wo = classifyAttendanceDay({ dateStr: '2026-12-06', isWeeklyOff: true, policy: { weeklyOffPaid: true } });
    assert.strictEqual(wo.dayStatus, 'weekly_off');
    assert.strictEqual(wo.payableFraction, 1.0);

    const pl = classifyAttendanceDay({ dateStr: '2026-12-07', approvedLeave: { is_paid: true } });
    assert.strictEqual(pl.dayStatus, 'paid_leave');
    assert.strictEqual(pl.payableFraction, 1.0);

    const ul = classifyAttendanceDay({ dateStr: '2026-12-08', approvedLeave: { is_paid: false } });
    assert.strictEqual(ul.dayStatus, 'unpaid_leave');
    assert.strictEqual(ul.payableFraction, 0.0);

    const trFull = classifyAttendanceDay({ dateStr: '2026-12-09', trainingDay: { pay_treatment: 'paid_full' } });
    assert.strictEqual(trFull.dayStatus, 'training_paid');
    assert.strictEqual(trFull.payableFraction, 1.0);

    const trHalf = classifyAttendanceDay({ dateStr: '2026-12-10', trainingDay: { pay_treatment: 'paid_half' } });
    assert.strictEqual(trHalf.dayStatus, 'training_half');
    assert.strictEqual(trHalf.payableFraction, 0.5);

    const trStipend = classifyAttendanceDay({ dateStr: '2026-12-11', trainingDay: { pay_treatment: 'stipend', stipend_amount: 350 } });
    assert.strictEqual(trStipend.dayStatus, 'training_stipend');
    assert.strictEqual(trStipend.payableFraction, 0.0);
    assert.strictEqual(trStipend.stipendAmount, 350);
  });

  // 27, 24, 25, 29, 33, 34, 35. End-to-end DB-DEV Payroll Run with joining_date, weekly-off sub, training stipend, fuel claim & fixed fuel
  await test('27, 24, 25, 29, 33-35. PG Payroll integrates joining_date proration, weekly-off sub, training stipend, fuel km & fixed allowance', async () => {
    const bu = (await db.query(`SELECT id FROM public.business_units WHERE is_active = TRUE LIMIT 1`)).rows[0];
    assert(bu, 'Expected active BU');
    const st = (await db.query(
      `SELECT id, staff_code, joining_date, shift_start_time, shift_end_time FROM public.staff WHERE business_unit_id = $1 AND is_active = TRUE LIMIT 1`,
      [bu.id]
    )).rows[0];
    assert(st, 'Expected active staff in BU');

    const origJoining = st.joining_date;
    const origStart = st.shift_start_time;
    const origEnd = st.shift_end_time;
    const periodCode = `TEST-B6C-${Date.now().toString(36).toUpperCase()}`;

    let runId = null;
    let compId = null;
    let trainId = null;
    let fuelId = null;
    let woSubId = null;

    try {
      // Set joining_date = 2026-12-16 (half of 31-day Dec 2026 -> 16/31 eligible days) and shift 09:00-17:00
      await db.query(
        `UPDATE public.staff SET joining_date = '2026-12-16', shift_start_time = '09:00', shift_end_time = '17:00' WHERE id = $1`,
        [st.id]
      );

      // Create staff-specific compensation rule with fixed_monthly + fixedFuelAllowance
      const createdComp = await payrollRepo.createCompensationConfig({
        businessUnitId: bu.id,
        staffId: st.id,
        ruleName: 'B6C Test Rule',
        modelType: 'fixed_monthly',
        baseAmount: 31000,
        effectiveFrom: '2026-12-01',
        attendanceAdjustmentRules: { fixedFuelAllowance: 3100 },
        actor: 'test_admin'
      });
      compId = createdComp.id;

      // Add weekly-off substitution: 2026-12-20 (Sun) -> 2026-12-21 (Mon)
      woSubId = (await db.query(
        `INSERT INTO public.staff_weekly_off_substitutions (staff_id, original_off_date, substitute_off_date, reason, authorized_by)
         VALUES ($1, '2026-12-20', '2026-12-21', 'Sunday shift swap', 'test_admin')
         ON CONFLICT (staff_id, original_off_date) DO UPDATE SET substitute_off_date = '2026-12-21'
         RETURNING id`,
        [st.id]
      )).rows[0].id;

      // Add training session with stipend on 2026-12-18
      trainId = (await db.query(
        `INSERT INTO public.training_sessions (business_unit_id, title, training_date, pay_treatment, stipend_amount, created_by)
         VALUES ($1, 'Solar Safety Training', '2026-12-18', 'stipend', 500, 'test_admin') RETURNING id`,
        [bu.id]
      )).rows[0].id;
      await db.query(
        `INSERT INTO public.training_attendance (training_session_id, staff_id, attendance_status, marked_by, marked_at)
         VALUES ($1, $2, 'attended', 'test_admin', CURRENT_TIMESTAMP)`,
        [trainId, st.id]
      );

      // Add approved fuel claim (km-based)
      fuelId = (await db.query(
        `INSERT INTO public.fuel_claims (business_unit_id, staff_id, claim_date, distance_km, rate_per_km, amount, status, approved_by, approved_at)
         VALUES ($1, $2, '2026-12-19', 25, 10, 250, 'approved', 'test_admin', CURRENT_TIMESTAMP) RETURNING id`,
        [bu.id, st.id]
      )).rows[0].id;

      const createdRun = await payrollRepo.createPayrollRun({
        businessUnitId: bu.id,
        periodCode,
        periodType: 'monthly',
        startDate: '2026-12-01',
        endDate: '2026-12-31',
        actor: 'test_admin'
      });
      runId = createdRun.id;

      const calc = await payrollRepo.calculatePayrollRunPg({ payrollRunId: runId, actor: 'test_admin' });
      const items = (await db.query(
        `SELECT * FROM public.payroll_items WHERE payroll_run_id = $1 AND staff_id = $2`,
        [runId, st.id]
      )).rows;

      const baseItem = items.find((i) => i.earning_component_type === 'base_salary');
      const stipendItem = items.find((i) => i.earning_component_code === 'TRAINING_STIPEND');
      const fuelClaimItem = items.find((i) => i.earning_component_code === 'FUEL_CLAIM_KM');
      const fixedFuelItem = items.find((i) => i.earning_component_code === 'FUEL_FIXED_ALLOWANCE');

      assert(baseItem, 'Expected base_salary item');
      // 16 eligible days out of 31 -> 31000 * (16/31) = 16000
      assert.strictEqual(Number(baseItem.amount), 16000);
      assert(stipendItem && Number(stipendItem.amount) === 500, 'Expected 500 training stipend');
      assert(fuelClaimItem && Number(fuelClaimItem.amount) === 250, 'Expected 250 fuel claim');
      assert(fixedFuelItem && Number(fixedFuelItem.amount) === 1600, 'Expected prorated 1600 fixed fuel allowance');
      assert(calc && (calc.id || calc.status === 'calculated'), 'Expected calculated run');
    } finally {
      if (runId) {
        await db.query(`DELETE FROM public.payroll_items WHERE payroll_run_id = $1`, [runId]).catch(() => {});
        await db.query(`DELETE FROM public.payroll_runs WHERE id = $1`, [runId]).catch(() => {});
      }
      if (fuelId) await db.query(`DELETE FROM public.fuel_claims WHERE id = $1`, [fuelId]).catch(() => {});
      if (trainId) await db.query(`DELETE FROM public.training_sessions WHERE id = $1`, [trainId]).catch(() => {});
      if (woSubId) await db.query(`DELETE FROM public.staff_weekly_off_substitutions WHERE id = $1`, [woSubId]).catch(() => {});
      if (compId) await db.query(`DELETE FROM public.staff_compensation_configs WHERE id = $1`, [compId]).catch(() => {});
      await db.query(
        `UPDATE public.staff SET joining_date = $2, shift_start_time = $3, shift_end_time = $4 WHERE id = $1`,
        [st.id, origJoining, origStart, origEnd]
      ).catch(() => {});
    }
  });

  console.log(`\nB6-C Summary: ${passed} passed, ${failed} failed\n`);
  await db.close().catch(() => {});
  if (failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
