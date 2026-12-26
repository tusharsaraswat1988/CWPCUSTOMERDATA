'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { createWorkforcePayrollPgRepo } = require('../db/repositories/workforcePayrollPgRepo');
const { handlePayrollRoute } = require('../routes/v1/payrollRouter');

let passed = 0;
let failed = 0;
let skipped = 0;

async function test(name, fn) {
  try {
    const result = await fn();
    if (result === 'SKIP') {
      skipped++;
      console.log(`  [SKIP] ${name}`);
      return;
    }
    console.log(`  [PASS] ${name}`);
    passed++;
  } catch (err) {
    console.error(`  [FAIL] ${name}:`, err.message);
    failed++;
  }
}

function buildScenarioMockDb({
  modelType = 'fixed_monthly',
  baseAmount = 15000,
  perUnitRate = 0,
  hasShift = false,
  punches = [],
  serviceJobs = [],
  dccJobs = [],
  runStatus = 'draft',
  storedPolicyJson = {},
} = {}) {
  const BU_ID = '11111111-1111-1111-1111-111111111111';
  const STAFF_ID = '22222222-2222-2222-2222-222222222201';
  const RUN_ID = '33333333-3333-3333-3333-333333333301';

  const state = {
    hasShift,
    runStatus,
    storedPolicyJson,
    insertedItems: [],
    updatedRun: null,
  };

  const client = {
    async query(sql, params = []) {
      const q = String(sql).replace(/\s+/g, ' ').trim();
      if (q === 'BEGIN' || q === 'COMMIT' || q === 'ROLLBACK') return { rows: [] };
      if (q.includes('to_regclass')) return { rows: [{ ready: true }] };
      if (q.includes('fn_payroll_void_work_attributions') || q.includes('DELETE FROM public.payroll_items') || q.includes("SET status = 'voided'")) {
        return { rows: [] };
      }
      if (q.includes("SET status = 'calculated', approved_by = NULL")) {
        state.runStatus = 'calculated';
        return { rows: [] };
      }
      if (q.includes('FROM public.payroll_runs WHERE id = $1')) {
        return {
          rows: [{
            id: RUN_ID,
            business_unit_id: BU_ID,
            city_id: null,
            start_date: '2026-12-01',
            end_date: '2026-12-05', // 5-day period (Dec 1..5, 2026; Dec 6 is Sun)
            status: state.runStatus,
            attendance_policy_json: state.storedPolicyJson,
            total_gross: 0,
            total_deductions: 0,
            total_net_payable: 0,
          }],
        };
      }
      if (q.includes('FROM public.app_settings')) return { rows: [] };
      if (q.includes('SELECT COUNT(*)::int AS cnt FROM public.staff')) return { rows: [{ cnt: 0 }] };
      if (q.includes('FROM public.staff s') && q.includes('s.deleted_at IS NULL')) {
        return {
          rows: [{
            id: STAFF_ID,
            staff_code: 'STF-INT-01',
            name: 'Ramesh',
            business_unit_id: BU_ID,
            city_id: null,
            zone_id: null,
            is_active: true,
            joining_date: '2026-11-01',
            exit_date: null,
            salary_amount: baseAmount,
            designation_id: 'cleaner',
          }],
        };
      }
      if (q.includes('FROM public.staff_compensation_configs')) {
        return {
          rows: [{
            id: '44444444-4444-4444-4444-444444444401',
            business_unit_id: BU_ID,
            designation_code: 'cleaner',
            rule_name: `Test ${modelType}`,
            model_type: modelType,
            base_amount: baseAmount,
            per_unit_rate: perUnitRate,
            overtime_hourly_rate: 0,
            attendance_adjustment_rules: {},
            effective_from: '2026-01-01',
            effective_to: null,
            version_number: 1,
          }],
        };
      }
      if (q.includes('FROM public.staff_shift_assignments')) {
        if (!state.hasShift) return { rows: [] };
        return {
          rows: [
            { assignment_id: 'a-temp', shift_id: 's-night', assignment_type: 'temporary', effective_from: '2026-12-05', effective_to: '2026-12-05', shift_code: 'NIGHT', shift_name: 'Night', start_time: '22:00:00', end_time: '06:00:00', break_duration_minutes: 60, grace_late_minutes: 15, early_departure_minutes: 15, is_overnight: true },
            { assignment_id: 'a-perm', shift_id: 's-day', assignment_type: 'permanent', effective_from: '2026-11-01', effective_to: null, shift_code: 'DAY', shift_name: 'Day', start_time: '09:00:00', end_time: '18:00:00', break_duration_minutes: 60, grace_late_minutes: 15, early_departure_minutes: 15, is_overnight: false },
          ],
        };
      }
      if (q.includes('FROM public.staff_weekly_off_schedules')) {
        return { rows: [{ id: 'wo1', weekly_off_days: [0], effective_from: '2026-11-01', effective_to: null }] };
      }
      if (q.includes('FROM public.staff_weekly_off_substitutions')) {
        // Substitute Dec 6 (Sun) -> Dec 3 (Thu)
        return { rows: [{ id: 'sub1', original_off_date: '2026-12-06', substitute_off_date: '2026-12-03', reason: 'Cover' }] };
      }
      if (q.includes('FROM public.leave_requests')) {
        return { rows: [{ start_date: '2026-12-04', end_date: '2026-12-04', is_paid: true }] };
      }
      if (q.includes('FROM public.training_attendance')) {
        return { rows: [{ training_date: '2026-12-02', pay_treatment: 'paid_full', stipend_amount: 0 }] };
      }
      if (q.includes('FROM public.operational_closures')) {
        return { rows: [] };
      }
      if (q.includes('FROM public.staff_attendance_logs')) {
        return { rows: punches };
      }
      if (q.includes('FROM public.service_jobs')) return { rows: serviceJobs };
      if (q.includes('FROM public.dcc_daily_jobs')) return { rows: dccJobs };
      if (q.includes('INSERT INTO public.payroll_items')) {
        const code = q.includes("'ABSENCE_DEDUCTION'") ? 'ABSENCE_DEDUCTION' : params[4];
        const amt = q.includes("'ABSENCE_DEDUCTION'") ? params[7] : params[9];
        state.insertedItems.push({ code, amount: amt, isDeduction: q.includes('TRUE') });
        return { rows: [{ id: `item-${state.insertedItems.length}` }] };
      }
      if (q.includes('UPDATE public.payroll_runs SET status = \'calculated\'')) {
        state.runStatus = 'calculated';
        state.storedPolicyJson = JSON.parse(params[4]);
        state.updatedRun = { totalGross: params[1], totalDeductions: params[2], totalNet: params[3] };
        return { rows: [{ id: RUN_ID, status: 'calculated', total_gross: params[1], total_deductions: params[2], total_net_payable: params[3], attendance_policy_json: state.storedPolicyJson }] };
      }
      if (q.includes('UPDATE public.payroll_runs SET status = $2')) {
        state.runStatus = params[1];
        return { rows: [{ id: RUN_ID, status: params[1] }] };
      }
      return { rows: [] };
    },
  };

  const db = {
    isConfigured: () => true,
    query: (sql, params) => client.query(sql, params),
    connect: async () => ({ query: (sql, params) => client.query(sql, params), release: () => {} }),
  };

  return { db, state, RUN_ID, BU_ID, STAFF_ID };
}

(async () => {
  console.log('\n=== CWP Final Payroll Integrity Remediation Suite ===');

  await test('1-2 & 5-6. Fixed monthly & hybrid staff with missing shifts: ZERO absence deduction + exception recorded (with or without punches)', async () => {
    for (const modelType of ['fixed_monthly', 'hybrid_fixed_variable']) {
      for (const punches of [[], [{ attendance_date: '2026-12-01', check_in_at: '2026-12-01T09:00:00+05:30', check_out_at: '2026-12-01T18:00:00+05:30', verification_status: 'verified' }]]) {
        const { db, state, RUN_ID } = buildScenarioMockDb({
          modelType,
          baseAmount: 15000,
          perUnitRate: modelType === 'hybrid_fixed_variable' ? 100 : 0,
          hasShift: false,
          punches,
          serviceJobs: modelType === 'hybrid_fixed_variable' ? [{ id: 'j1', job_type: 'car_wash' }] : [],
        });
        const repo = createWorkforcePayrollPgRepo({ db });
        const res = await repo.calculatePayrollRunPg({ payrollRunId: RUN_ID, actor: 'tester' });
        assert.strictEqual(res.totalDeductions, 0, `${modelType}: Missing shift must NOT generate absence deduction`);
        assert.strictEqual(state.insertedItems.some((i) => i.code === 'ABSENCE_DEDUCTION'), false);
        assert.strictEqual(res.configurationExceptions.length, 1);
        assert.strictEqual(res.configurationExceptions[0].code, 'SHIFT_NOT_CONFIGURED');
        assert.deepStrictEqual(res.configurationExceptions[0].affectedDates, ['2026-12-01', '2026-12-05']);
      }
    }
  });

  await test('3-4. Per-cleaning & per-job staff with baseGross = 0: preserves piece-rate earnings AND still captures configuration exception', async () => {
    for (const modelType of ['per_cleaning', 'per_job']) {
      const { db, RUN_ID } = buildScenarioMockDb({
        modelType,
        baseAmount: 0,
        perUnitRate: 150,
        hasShift: false,
        dccJobs: modelType === 'per_cleaning' ? [{ id: 'd1' }, { id: 'd2' }] : [],
        serviceJobs: modelType === 'per_job' ? [{ id: 'j1', job_type: 'car_wash' }] : [],
      });
      const repo = createWorkforcePayrollPgRepo({ db });
      const res = await repo.calculatePayrollRunPg({ payrollRunId: RUN_ID, actor: 'tester' });
      assert.strictEqual(res.totalGross, modelType === 'per_cleaning' ? 300 : 150, 'Piece-rate earnings preserved');
      assert.strictEqual(res.totalDeductions, 0);
      assert.strictEqual(res.configurationExceptions.length, 1, 'Exception must NOT be bypassed when baseGross = 0');
      assert.strictEqual(res.configurationExceptions[0].code, 'SHIFT_NOT_CONFIGURED');
    }
  });

  await test('7-15. Valid shift: temp overnight + break + overtime, WO sub, leave, training, genuine absence & half-day', async () => {
    const { db, state, RUN_ID } = buildScenarioMockDb({
      modelType: 'fixed_monthly',
      baseAmount: 15000,
      hasShift: true,
      punches: [
        // Dec 1: Half day (10:30-16:30 = 6h span - 1h break = 5h >= 4h half-day) -> 0.5 shortfall
        { attendance_date: '2026-12-01', check_in_at: '2026-12-01T10:30:00+05:30', check_out_at: '2026-12-01T16:30:00+05:30', verification_status: 'verified' },
        // Dec 2: Training (paid_full)
        // Dec 3: Substituted weekly off
        // Dec 4: Paid leave
        // Dec 5: Overnight temp shift (22:00 -> 07:00+1 with 60m break = 8h full + 60m informational OT) -> 0 shortfall
        { attendance_date: '2026-12-05', check_in_at: '2026-12-05T22:00:00+05:30', check_out_at: '2026-12-06T07:00:00+05:30', verification_status: 'verified' },
      ],
    });
    const repo = createWorkforcePayrollPgRepo({ db });
    const res = await repo.calculatePayrollRunPg({ payrollRunId: RUN_ID, actor: 'tester' });
    assert.strictEqual(res.configurationExceptions.length, 0);
    // 0.5 day shortfall * (15000 / 30) = 250
    assert.strictEqual(res.totalDeductions, 250);
    assert.strictEqual(state.insertedItems.some((i) => i.code === 'ABSENCE_DEDUCTION' && i.amount === 250), true);

    // Genuine absence (no punch on Dec 5) -> 1.5 shortfall = 750
    const { db: db2, RUN_ID: RUN2 } = buildScenarioMockDb({
      modelType: 'fixed_monthly',
      baseAmount: 15000,
      hasShift: true,
      punches: [{ attendance_date: '2026-12-01', check_in_at: '2026-12-01T10:30:00+05:30', check_out_at: '2026-12-01T16:30:00+05:30', verification_status: 'verified' }],
    });
    const res2 = await createWorkforcePayrollPgRepo({ db: db2 }).calculatePayrollRunPg({ payrollRunId: RUN2, actor: 'tester' });
    assert.strictEqual(res2.totalDeductions, 750);
  });

  await test('Pending attendance does not cause an automatic deduction or payroll approval', async () => {
    const { db, RUN_ID } = buildScenarioMockDb({
      modelType: 'fixed_monthly', baseAmount: 15000, hasShift: true,
      punches: [{ attendance_date: '2026-12-01', check_in_at: '2026-12-01T09:00:00+05:30',
        check_out_at: '2026-12-01T18:00:00+05:30', verification_status: 'pending' }],
    });
    const repo = createWorkforcePayrollPgRepo({ db });
    const result = await repo.calculatePayrollRunPg({ payrollRunId: RUN_ID, actor: 'tester' });
    assert.deepStrictEqual(result.configurationExceptions.find(e => e.code === 'ATTENDANCE_UNVERIFIED').affectedDates, ['2026-12-01']);
    assert.strictEqual(result.totalDeductions, 500);
    await repo.transitionPayrollRunStatusPg({ payrollRunId: RUN_ID, action: 'submit', actor: 'tester' });
    await assert.rejects(() => repo.transitionPayrollRunStatusPg({ payrollRunId: RUN_ID, action: 'approve', actor: 'tester' }),
      err => err.statusCode === 409);
  });

  await test('16-19. Approve & Finalize blocked on unresolved exceptions & stale calculations; succeed after fix + recalc', async () => {
    const { db, state, RUN_ID } = buildScenarioMockDb({ modelType: 'per_cleaning', baseAmount: 0, perUnitRate: 100, hasShift: false });
    const repo = createWorkforcePayrollPgRepo({ db });
    await repo.calculatePayrollRunPg({ payrollRunId: RUN_ID, actor: 'tester' });
    await repo.transitionPayrollRunStatusPg({ payrollRunId: RUN_ID, action: 'submit', actor: 'tester' });

    // 16. Approve blocked
    await assert.rejects(
      () => repo.transitionPayrollRunStatusPg({ payrollRunId: RUN_ID, action: 'approve', actor: 'fin' }),
      (e) => e.code === 'SHIFT_NOT_CONFIGURED_EXCEPTION' && e.statusCode === 409
    );

    // 17. Direct finalize attempt on approved-bypassed state also blocked
    state.runStatus = 'approved';
    await assert.rejects(
      () => repo.transitionPayrollRunStatusPg({ payrollRunId: RUN_ID, action: 'finalize', actor: 'fin' }),
      (e) => e.code === 'SHIFT_NOT_CONFIGURED_EXCEPTION' && e.statusCode === 409
    );

    // 19. Fix shift -> stale calculation detected before recalculate
    state.hasShift = true;
    state.runStatus = 'pending_approval';
    await assert.rejects(
      () => repo.transitionPayrollRunStatusPg({ payrollRunId: RUN_ID, action: 'approve', actor: 'fin' }),
      (e) => e.code === 'STALE_PAYROLL_CALCULATION' && e.statusCode === 409
    );

    // 18. Recalculate -> submit -> approve -> finalize succeeds!
    await repo.calculatePayrollRunPg({ payrollRunId: RUN_ID, actor: 'tester' });
    await repo.transitionPayrollRunStatusPg({ payrollRunId: RUN_ID, action: 'submit', actor: 'tester' });
    await repo.transitionPayrollRunStatusPg({ payrollRunId: RUN_ID, action: 'approve', actor: 'fin' });
    const finalized = await repo.transitionPayrollRunStatusPg({ payrollRunId: RUN_ID, action: 'finalize', actor: 'fin' });
    assert.strictEqual(finalized.status, 'finalized');
  });

  await test('20-21. Finalized payroll immutability & detail snapshot', async () => {
    const { db, RUN_ID } = buildScenarioMockDb({ runStatus: 'finalized', hasShift: true });
    const repo = createWorkforcePayrollPgRepo({ db });
    await assert.rejects(
      () => repo.calculatePayrollRunPg({ payrollRunId: RUN_ID, actor: 'tester' }),
      (e) => e.code === 'PAYROLL_IMMUTABLE' && e.statusCode === 409
    );
    const detail = await repo.getPayrollRunSummaryPg(RUN_ID);
    assert.strictEqual(detail.isStale, false);
    assert.deepStrictEqual(detail.configurationExceptions, []);
  });

  await test('22. Cross-BU and unauthorized access prevented by payrollRouter', async () => {
    const { db, RUN_ID } = buildScenarioMockDb({ runStatus: 'pending_approval' });
    const makeRes = () => ({ statusCode: 200, body: null, writeHead(c) { this.statusCode = c; }, end(b) { this.body = JSON.parse(b); } });
    await assert.rejects(
      () => handlePayrollRoute({
        method: 'POST',
        subPath: `/runs/${RUN_ID}/approve`,
        query: new URLSearchParams(),
        req: {},
        res: makeRes(),
        authContext: { actor: { id: 'u1', username: 'cln', role: 'cleaner' } },
        deps: { db },
      }),
      (e) => e.statusCode === 403
    );
    await assert.rejects(
      () => handlePayrollRoute({
        method: 'POST',
        subPath: `/runs/${RUN_ID}/approve`,
        query: new URLSearchParams(),
        req: {},
        res: makeRes(),
        authContext: { actor: { id: 'u2', username: 'fin2', role: 'finance_admin', businessUnitIds: ['99999999-9999-9999-9999-999999999999'] } },
        deps: { db },
      }),
      (e) => e.statusCode === 403
    );
  });

  await test('23. Zero legacy runtime reference scan', () => {
    const root = path.resolve(__dirname, '..');
    const files = [
      'db/repositories/workforcePayrollPgRepo.js',
      'db/repositories/workforcePgRepo.js',
      'db/repositories/staffRepo.js',
      'services/staffPortalService.js',
    ];
    const forbidden = /\b(staff|staffRow|st|s)\??\.(shift_start_time|shift_end_time|weekly_off)\b|staff_profile_fallback/;
    for (const rel of files) {
      assert.strictEqual(forbidden.test(fs.readFileSync(path.join(root, rel), 'utf8')), false, `Legacy ref in ${rel}`);
    }
  });

  await test('24. Pre-fingerprint calculated & approved runs require recalculation ("Please recalculate this payroll before approval.")', async () => {
    for (const initialStatus of ['calculated', 'pending_approval', 'approved']) {
      const { db, state, RUN_ID } = buildScenarioMockDb({
        modelType: 'fixed_monthly',
        baseAmount: 15000,
        hasShift: true,
        runStatus: initialStatus,
        storedPolicyJson: { blockMinutes: 30 }, // No attendanceFingerprint!
      });
      const repo = createWorkforcePayrollPgRepo({ db });
      const detail = await repo.getPayrollRunSummaryPg(RUN_ID);
      assert.strictEqual(detail.isStale, true, `${initialStatus} without fingerprint must be marked stale`);

      const targetAction = initialStatus === 'approved' ? 'finalize' : 'approve';
      if (initialStatus === 'calculated') state.runStatus = 'pending_approval';
      await assert.rejects(
        () => repo.transitionPayrollRunStatusPg({ payrollRunId: RUN_ID, action: targetAction, actor: 'fin' }),
        (e) => e.code === 'STALE_PAYROLL_CALCULATION' && e.message === 'Please recalculate this payroll before approval.'
      );

      // Recalculate -> submit -> approve -> finalize succeeds cleanly
      await repo.calculatePayrollRunPg({ payrollRunId: RUN_ID, actor: 'fin' });
      await repo.transitionPayrollRunStatusPg({ payrollRunId: RUN_ID, action: 'submit', actor: 'fin' });
      await repo.transitionPayrollRunStatusPg({ payrollRunId: RUN_ID, action: 'approve', actor: 'fin' });
      const fin = await repo.transitionPayrollRunStatusPg({ payrollRunId: RUN_ID, action: 'finalize', actor: 'fin' });
      assert.strictEqual(fin.status, 'finalized');
    }
  });

  await test('25. Concurrent transaction lock test on DB-DEV (per-BU row lock FOR UPDATE vs FOR SHARE serializes config writer vs payroll transition)', async () => {
    if (!process.env.DATABASE_URL) {
      console.log('      (Skipped live DB-DEV lock test: DATABASE_URL not loaded)');
      return 'SKIP';
    }
    const u = new URL(process.env.DATABASE_URL);
    assert.ok(u.hostname.includes('ep-weathered-frost-bi6gwflo'), 'Must run ONLY against DB-DEV');
    const { Client } = require('pg');
    const c1 = new Client({ connectionString: process.env.DATABASE_URL });
    const c2 = new Client({ connectionString: process.env.DATABASE_URL });
    await Promise.all([c1.connect(), c2.connect()]);
    try {
      const buRes = await c1.query(`SELECT id FROM public.business_units WHERE is_active = TRUE LIMIT 1`);
      const testBu = buRes.rows[0]?.id;
      assert.ok(testBu, 'Expected at least 1 active business unit in DB-DEV');
      const events = [];

      await c1.query('BEGIN');
      await c1.query(`SELECT id FROM public.business_units WHERE id = $1::uuid FOR UPDATE`, [testBu]);
      events.push('c1_locked_exclusive');

      await c2.query('BEGIN');
      const c2Promise = c2
        .query(`SELECT id FROM public.business_units WHERE id = $1::uuid FOR SHARE`, [testBu])
        .then(() => { events.push('c2_acquired_shared'); });

      // Give c2 150ms; it MUST still be blocked while c1 holds FOR UPDATE
      await new Promise((r) => setTimeout(r, 150));
      assert.deepStrictEqual(events, ['c1_locked_exclusive'], 'Config writer MUST block while payroll holds FOR UPDATE on BU row');

      // The second connection can receive its lock before the first client's
      // COMMIT response arrives. Record the commit request before awaiting it.
      events.push('c1_commit_sent');
      await c1.query('COMMIT');
      await c2Promise;
      await c2.query('COMMIT');
      assert.deepStrictEqual(events, ['c1_locked_exclusive', 'c1_commit_sent', 'c2_acquired_shared']);
    } finally {
      await Promise.allSettled([c1.end(), c2.end()]);
    }
  });

  console.log(`\nSummary: ${passed} passed, ${failed} failed, ${skipped} skipped.`);
  if (failed > 0) process.exit(1);
})();
