'use strict';

/**
 * P0 Payroll Financial Integrity Regression Suite
 * Target DB: DB-DEV (ep-weathered-frost-bi6gwflo) inside ROLLBACK-only transaction.
 *
 * Verifies:
 *   - FIN-01: Pending-approval & approved payroll runs cannot be recalculated; source_hash persisted
 *   - FIN-04: Per-staff settlement cap, wrong-staff rejection, and idempotencyKey replay
 *   - FIN-06: Canonical designation resolution (supervisor / detailer / solar_tech != cleaner fallback)
 *   - Safeguards: Unverified attendance not silently payable, cross-BU read isolation on list endpoints,
 *                 historical compensation version closing, and failed transaction rollback.
 *   - In-memory FIN-01 guard in payrollEngineService.js
 */

const assert = require('assert');
const { Pool } = require('pg');
const { resolveVerifiedTestDatabaseUrl } = require('../lib/testDbGuard');
const { createWorkforcePayrollPgRepo } = require('../db/repositories/workforcePayrollPgRepo');
const { handlePayrollRoute } = require('../routes/v1/payrollRouter');
const orgScopeService = require('../services/orgScopeService');
const compensationService = require('../services/compensationService');
const payrollEngineService = require('../services/payrollEngineService');
const workforceMasterService = require('../services/workforceMasterService');
const attendanceShiftService = require('../services/attendanceShiftService');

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
      try {
        this.body = payload ? JSON.parse(payload) : null;
      } catch {
        this.body = payload;
      }
    },
  };
}

async function runInMemoryTests() {
  console.log('\n[P0 Unit] In-Memory Payroll Engine Safeguards');
  await check('FIN-01 (in-memory): pending_approval and approved runs cannot be recalculated', () => {
    const wf = workforceMasterService.createWorkforceMasterService();
    const att = attendanceShiftService.createAttendanceShiftService({ workforceMaster: wf });
    const comp = compensationService.createCompensationService();
    const payroll = payrollEngineService.createPayrollEngineService({
      workforceMaster: wf,
      attendanceService: att,
      compensationService: comp,
    });
    const scope = orgScopeService.buildActorScope({ role: 'superadmin', username: 'owner' });
    const run = payroll.createPeriod({
      businessUnitId: 'bu-p0',
      periodCode: '2026-12-P0-MEM',
      startDate: '2026-12-01',
      endDate: '2026-12-31',
      scope,
    });
    payroll.calculatePayroll({ payrollRunId: run.id, scope });
    payroll.submitForApproval({ payrollRunId: run.id, scope });
    assert.throws(
      () => payroll.calculatePayroll({ payrollRunId: run.id, scope }),
      (e) => e.code === 'PAYROLL_IMMUTABLE' && e.statusCode === 409
    );
    payroll.approvePayroll({ payrollRunId: run.id, scope });
    assert.throws(
      () => payroll.calculatePayroll({ payrollRunId: run.id, scope }),
      (e) => e.code === 'PAYROLL_IMMUTABLE' && e.statusCode === 409
    );
  });
}

async function runPgTests() {
  const verified = resolveVerifiedTestDatabaseUrl(process.env);
  console.log(`\n[P0 PG] Target DB host: ${verified.host}`);
  const pool = new Pool({ connectionString: verified.url, ssl: { rejectUnauthorized: false } });
  const client = await pool.connect();

  let spCounter = 0;
  const spStack = [];
  const txWrappedDb = {
    isConfigured: () => true,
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
  };

  try {
    await client.query('BEGIN');
    const repo = createWorkforcePayrollPgRepo({ db: txWrappedDb });

    // Setup two isolated Business Units & Cities
    const buA = (await client.query(
      `INSERT INTO public.business_units (code, name, legal_entity_name, city, state_name, state_code)
       VALUES ('p0_bu_a', 'P0 Test BU A', 'P0 Legal A', 'Varanasi', 'UP', 'UP') RETURNING id`
    )).rows[0].id;
    const buB = (await client.query(
      `INSERT INTO public.business_units (code, name, legal_entity_name, city, state_name, state_code)
       VALUES ('p0_bu_b', 'P0 Test BU B', 'P0 Legal B', 'Noida', 'UP', 'UP') RETURNING id`
    )).rows[0].id;

    // Staff in BU A: one supervisor (FIN-06), one cleaner
    const supId = (await client.query(
      `INSERT INTO public.staff (staff_code, name, phone, business_unit_id, designation_id, shift_start_time, shift_end_time, is_active)
       VALUES ('P0-SUP-01', 'P0 Supervisor', '9777000001', $1, 'supervisor', '09:00', '17:00', TRUE) RETURNING id`,
      [buA]
    )).rows[0].id;
    const clnId = (await client.query(
      `INSERT INTO public.staff (staff_code, name, phone, business_unit_id, designation_id, shift_start_time, shift_end_time, is_active)
       VALUES ('P0-CLN-01', 'P0 Cleaner', '9777000002', $1, 'cleaner', '09:00', '17:00', TRUE) RETURNING id`,
      [buA]
    )).rows[0].id;
    const outsiderId = (await client.query(
      `INSERT INTO public.staff (staff_code, name, phone, business_unit_id, designation_id, shift_start_time, shift_end_time, is_active)
       VALUES ('P0-OUT-01', 'P0 Outsider', '9777000003', $1, 'cleaner', '09:00', '17:00', TRUE) RETURNING id`,
      [buB]
    )).rows[0].id;

    // Historical compensation version closing check
    await check('Safeguard: Historical compensation version closes prior open-ended rule', async () => {
      const r1 = await repo.createCompensationConfig({
        businessUnitId: buA,
        designationCode: 'cleaner',
        ruleName: 'Cleaner Old Rate',
        modelType: 'fixed_monthly',
        baseAmount: 10000,
        effectiveFrom: '2026-10-01',
        actor: 'p0_test',
      });
      const r2 = await repo.createCompensationConfig({
        businessUnitId: buA,
        designationCode: 'cleaner',
        ruleName: 'Cleaner New Rate',
        modelType: 'fixed_monthly',
        baseAmount: 12000,
        effectiveFrom: '2026-11-01',
        actor: 'p0_test',
      });
      const oldRow = (await client.query(`SELECT effective_to::text AS effective_to FROM public.staff_compensation_configs WHERE id = $1`, [r1.id])).rows[0];
      assert.strictEqual(oldRow.effective_to, '2026-10-31');
      assert.strictEqual(r2.versionNumber, 2);
    });

    // FIN-06: Supervisor rule (25,000) vs Cleaner rule (12,000)
    await repo.createCompensationConfig({
      businessUnitId: buA,
      designationCode: 'supervisor',
      ruleName: 'Supervisor Monthly 25k',
      modelType: 'fixed_monthly',
      baseAmount: 25000,
      effectiveFrom: '2026-11-01',
      actor: 'p0_test',
    });

    // Verified attendance for Nov 2026 (30 days) for supId & clnId, EXCEPT day 30 for clnId is 'pending' (unverified)
    for (let d = 1; d <= 30; d += 1) {
      const dd = String(d).padStart(2, '0');
      const dStr = `2026-11-${dd}`;
      await client.query(
        `INSERT INTO public.staff_attendance_logs (staff_id, attendance_date, checkin_at, checkout_at, status, verification_status)
         VALUES ($1, $2::date, $3::timestamptz, $4::timestamptz, 'present', 'verified')`,
        [supId, dStr, `${dStr}T09:00:00+05:30`, `${dStr}T17:00:00+05:30`]
      );
      await client.query(
        `INSERT INTO public.staff_attendance_logs (staff_id, attendance_date, checkin_at, checkout_at, status, verification_status)
         VALUES ($1, $2::date, $3::timestamptz, $4::timestamptz, 'present', $5)`,
        [clnId, dStr, `${dStr}T09:00:00+05:30`, `${dStr}T17:00:00+05:30`, d === 30 ? 'pending' : 'verified']
      );
    }

    const run = await repo.createPayrollRun({
      businessUnitId: buA,
      periodCode: '2026-11-P0',
      periodType: 'monthly',
      startDate: '2026-11-01',
      endDate: '2026-11-30',
      actor: 'p0_test',
    });

    await check('FIN-06 & Unverified Attendance Safeguard: supervisor gets 25k, unverified day deducts 1 day (400)', async () => {
      const calc = await repo.calculatePayrollRunPg({ payrollRunId: run.id, actor: 'p0_test' });
      assert(calc.source_hash && calc.source_hash.length === 64, 'source_hash SHA-256 must be persisted');
      assert(calc.warnings.some((w) => w.includes('unverified attendance')), 'Must warn about unverified attendance');

      const summary = await repo.getPayrollRunSummaryPg(run.id);
      const supRow = summary.staffSummary.find((r) => r.staffId === supId);
      const clnRow = summary.staffSummary.find((r) => r.staffId === clnId);
      assert.strictEqual(supRow.netPayable, 25000, 'Supervisor must match supervisor rule (25,000), not cleaner (12,000)');
      assert.strictEqual(clnRow.gross, 12000);
      assert.strictEqual(clnRow.deductions, 400, '1 unverified day out of 30 on 12,000/mo must deduct 400');
      assert.strictEqual(clnRow.netPayable, 11600);
    });

    await check('FIN-01: pending_approval and approved runs cannot be recalculated', async () => {
      await repo.transitionPayrollRunStatusPg({ payrollRunId: run.id, action: 'submit', actor: 'p0_test' });
      await assert.rejects(
        () => repo.calculatePayrollRunPg({ payrollRunId: run.id, actor: 'p0_test' }),
        (e) => e.code === 'PAYROLL_IMMUTABLE' && e.statusCode === 409
      );
      await repo.transitionPayrollRunStatusPg({ payrollRunId: run.id, action: 'approve', actor: 'p0_test' });
      await assert.rejects(
        () => repo.calculatePayrollRunPg({ payrollRunId: run.id, actor: 'p0_test' }),
        (e) => e.code === 'PAYROLL_IMMUTABLE' && e.statusCode === 409
      );
    });

    await repo.transitionPayrollRunStatusPg({ payrollRunId: run.id, action: 'finalize', actor: 'p0_test' });

    await check('FIN-04: wrong-staff settlement, per-staff over-settlement, and idempotencyKey replay', async () => {
      // Wrong staff (not in run)
      await assert.rejects(
        () => repo.recordSalarySettlement({
          payrollRunId: run.id,
          staffId: outsiderId,
          amount: 1000,
          paymentMethod: 'upi',
          actor: 'p0_finance',
        }),
        (e) => e.code === 'STAFF_NOT_IN_PAYROLL_RUN' && e.statusCode === 409
      );

      // Per-staff over-settlement: cleaner net is 11,600, run total net is 36,600; paying 15,000 to cleaner must fail!
      await assert.rejects(
        () => repo.recordSalarySettlement({
          payrollRunId: run.id,
          staffId: clnId,
          amount: 15000,
          paymentMethod: 'bank_transfer',
          actor: 'p0_finance',
        }),
        (e) => e.code === 'OVERSETTLEMENT_DENIED' && e.statusCode === 409
      );

      // Idempotent settlement
      const s1 = await repo.recordSalarySettlement({
        payrollRunId: run.id,
        staffId: clnId,
        amount: 11600,
        paymentMethod: 'bank_transfer',
        idempotencyKey: 'p0-idem-cln-1',
        actor: 'p0_finance',
      });
      assert.strictEqual(s1.idempotentReplay, false);
      assert.strictEqual(s1.run.totalSettled, 11600);

      const s1Replay = await repo.recordSalarySettlement({
        payrollRunId: run.id,
        staffId: clnId,
        amount: 11600,
        paymentMethod: 'bank_transfer',
        idempotencyKey: 'p0-idem-cln-1',
        actor: 'p0_finance',
      });
      assert.strictEqual(s1Replay.idempotentReplay, true);
      assert.strictEqual(s1Replay.settlement.id, s1.settlement.id);
    });

    await check('Safeguard: Failed transaction rollback leaves payroll_runs & settlements unchanged', async () => {
      const before = (await client.query(`SELECT total_settled FROM public.payroll_runs WHERE id = $1`, [run.id])).rows[0].total_settled;
      try {
        await repo.recordSalarySettlement({
          payrollRunId: run.id,
          staffId: supId,
          amount: 99999, // exceeds 25,000
          paymentMethod: 'upi',
          actor: 'p0_finance',
        });
        assert.fail('Should have thrown');
      } catch (e) {
        assert.strictEqual(e.code, 'OVERSETTLEMENT_DENIED');
      }
      const after = (await client.query(`SELECT total_settled FROM public.payroll_runs WHERE id = $1`, [run.id])).rows[0].total_settled;
      assert.strictEqual(Number(before), Number(after));
    });

    await check('Safeguard: Cross-BU read isolation when businessUnitId query param is omitted', async () => {
      await repo.createPayrollRun({
        businessUnitId: buB,
        periodCode: '2026-11-P0-B',
        periodType: 'monthly',
        startDate: '2026-11-01',
        endDate: '2026-11-30',
        actor: 'p0_test',
      });
      const buBScope = orgScopeService.buildActorScope({
        role: 'finance_admin',
        username: 'fin_b',
        businessUnitIds: [buB],
      });
      const resRuns = makeMockRes();
      await handlePayrollRoute({
        method: 'GET',
        subPath: '/runs',
        query: new URLSearchParams(),
        res: resRuns,
        authContext: { actor: { username: 'fin_b', role: 'finance_admin' }, scope: buBScope },
        deps: { db: txWrappedDb },
      });
      assert.strictEqual(resRuns.statusCode, 200);
      const runs = resRuns.body?.data?.runs || [];
      assert(runs.length >= 1 && runs.every((r) => String(r.businessUnitId) === String(buB)), 'Must only return BU B runs');

      const resRules = makeMockRes();
      await handlePayrollRoute({
        method: 'GET',
        subPath: '/compensation-rules',
        query: new URLSearchParams(),
        res: resRules,
        authContext: { actor: { username: 'fin_b', role: 'finance_admin' }, scope: buBScope },
        deps: { db: txWrappedDb },
      });
      assert.strictEqual(resRules.statusCode, 200);
      const rules = resRules.body?.data?.rules || [];
      assert(rules.every((r) => String(r.businessUnitId) === String(buB)), 'Must only return BU B rules');
    });
  } finally {
    await client.query('ROLLBACK').catch(() => {});
    client.release();
    await pool.end();
  }
}

(async () => {
  try {
    await runInMemoryTests();
    await runPgTests();
    console.log(`\nALL P0 PAYROLL FINANCIAL INTEGRITY TESTS PASSED (${passed} checks)\n`);
    process.exit(0);
  } catch (err) {
    console.error('\nP0 PAYROLL FINANCIAL INTEGRITY TESTS FAILED\n', err && err.stack ? err.stack : err);
    process.exit(1);
  }
})();
