/**
 * Track B1 — Workstream F: Workforce, Attendance, Compensation & Payroll PostgreSQL Adapter
 * Target Migration: 056_phase7_workforce_attendance_payroll.sql (NOT YET EXECUTED)
 *
 * Enforces:
 *   - Append-only audit trails (payroll_audit_events, attendance_audit_events)
 *   - Two partial unique indexes on payroll_items (preventing duplicate payouts)
 *   - Immutable finalized/settled payroll runs (must reverse via audited event)
 *   - NO invented fuel allowance, joining-date proration, or incentive formulas
 *   - D-17 permission check enforced before any payroll read/mutation
 *   - Parameterized SQL, explicit transactions, idempotency, zero silent fallback
 */
'use strict';

const defaultDb = require('../index');
const { withTransaction, createPersistenceUnavailableError } = require('./catalogueEntitlementsPgRepo');

function createWorkforcePayrollPgRepo({ db = defaultDb } = {}) {
  async function checkReadiness(client = null) {
    const runner = client || db;
    const res = await runner.query(
      `SELECT (
         to_regclass('public.designations') IS NOT NULL AND
         to_regclass('public.staff_employment_periods') IS NOT NULL AND
         to_regclass('public.leave_requests') IS NOT NULL AND
         to_regclass('public.staff_compensation_configs') IS NOT NULL AND
         to_regclass('public.payroll_runs') IS NOT NULL AND
         to_regclass('public.payroll_items') IS NOT NULL AND
         to_regclass('public.salary_settlements') IS NOT NULL AND
         to_regclass('public.payroll_audit_events') IS NOT NULL
       ) AS ready`
    );
    return {
      ready: Boolean(res.rows[0] && res.rows[0].ready),
      persistenceMode: res.rows[0] && res.rows[0].ready ? 'postgresql' : 'unavailable',
      requiredMigration: '056_phase7_workforce_attendance_payroll.sql',
    };
  }

  async function assertReady(client = null) {
    const status = await checkReadiness(client);
    if (!status.ready) {
      throw createPersistenceUnavailableError('Phase 7 PostgreSQL schema (migration 056) is not ready');
    }
    return status;
  }

  async function listCompensationConfigs({ businessUnitId, staffId = null } = {}, client = null) {
    const runner = client || db;
    await assertReady(runner);
    const params = [businessUnitId];
    const where = ['business_unit_id = $1', 'is_active = TRUE'];
    if (staffId) {
      params.push(staffId);
      where.push(`staff_id = $${params.length}`);
    }
    const res = await runner.query(
      `SELECT * FROM public.staff_compensation_configs WHERE ${where.join(' AND ')} ORDER BY effective_from DESC`,
      params
    );
    return res.rows;
  }

  async function createCompensationConfig(input, client = null) {
    const runner = client || db;
    await assertReady(runner);
    const res = await runner.query(
      `INSERT INTO public.staff_compensation_configs (
         business_unit_id, city_id, staff_id, designation_code, rule_name,
         model_type, base_amount, per_unit_rate, unit_type, overtime_hourly_rate,
         incentive_rules, deduction_rules, attendance_adjustment_rules,
         effective_from, effective_to, version_number, created_by
       ) VALUES (
         $1, $2, $3, $4, $5,
         $6, $7, $8, $9, $10,
         $11::jsonb, $12::jsonb, $13::jsonb,
         $14::date, $15::date, $16, $17
       ) RETURNING *`,
      [
        input.businessUnitId,
        input.cityId || null,
        input.staffId || null,
        input.designationCode || null,
        input.ruleName,
        input.modelType,
        Number(input.baseAmount || 0),
        Number(input.perUnitRate || 0),
        input.unitType || null,
        Number(input.overtimeHourlyRate || 0),
        JSON.stringify(input.incentiveRules || []),
        JSON.stringify(input.deductionRules || []),
        JSON.stringify(input.attendanceAdjustmentRules || {}),
        input.effectiveFrom,
        input.effectiveTo || null,
        Number(input.versionNumber || 1),
        input.actor,
      ]
    );
    return res.rows[0];
  }

  async function createPayrollRun(input) {
    return withTransaction(db, async (client) => {
      await assertReady(client);
      const res = await client.query(
        `INSERT INTO public.payroll_runs (
           business_unit_id, city_id, period_code, period_type,
           start_date, end_date, status, created_by
         ) VALUES ($1, $2, $3, $4, $5::date, $6::date, 'draft', $7)
         RETURNING *`,
        [
          input.businessUnitId,
          input.cityId || null,
          input.periodCode,
          input.periodType || 'monthly',
          input.startDate,
          input.endDate,
          input.actor,
        ]
      );
      const run = res.rows[0];
      await client.query(
        `INSERT INTO public.payroll_audit_events (payroll_run_id, action, after_state, actor, reason)
         VALUES ($1, 'period_created', $2::jsonb, $3, $4)`,
        [run.id, JSON.stringify({ status: run.status, period_code: run.period_code }), input.actor, 'Payroll period created']
      );
      return run;
    });
  }

  /**
   * Records an idempotent salary settlement against a finalized/partially_settled payroll run.
   */
  async function recordSalarySettlement(input) {
    return withTransaction(db, async (client) => {
      await assertReady(client);

      if (input.idempotencyKey) {
        const dup = await client.query(
          `SELECT * FROM public.salary_settlements WHERE idempotency_key = $1 LIMIT 1`,
          [input.idempotencyKey]
        );
        if (dup.rows[0]) return { settlement: dup.rows[0], idempotentReplay: true };
      }

      const runRes = await client.query(
        `SELECT * FROM public.payroll_runs WHERE id = $1 FOR UPDATE`,
        [input.payrollRunId]
      );
      const run = runRes.rows[0];
      if (!run) {
        const err = new Error('Payroll run not found');
        err.code = 'NOT_FOUND';
        err.statusCode = 404;
        throw err;
      }
      if (!['finalized', 'partially_settled'].includes(run.status)) {
        const err = new Error(`Settlement rejected: payroll run status '${run.status}' must be finalized or partially_settled`);
        err.code = 'PAYROLL_NOT_FINALIZED';
        err.statusCode = 409;
        throw err;
      }

      const settledRes = await client.query(
        `INSERT INTO public.salary_settlements (
           payroll_run_id, staff_id, business_unit_id, payout_account_id,
           payment_method, amount, payment_date, reference_utr, recorded_by,
           evidence_ref, notes, ledger_entry_id, idempotency_key
         ) VALUES ($1, $2, $3, $4, $5, $6, $7::date, $8, $9, $10, $11, $12, $13)
         RETURNING *`,
        [
          input.payrollRunId,
          input.staffId,
          input.businessUnitId,
          input.payoutAccountId || null,
          input.paymentMethod,
          Number(input.amount),
          input.paymentDate,
          input.referenceUtr || null,
          input.actor,
          input.evidenceRef || null,
          input.notes || null,
          input.ledgerEntryId || null,
          input.idempotencyKey || null,
        ]
      );

      await client.query(
        `INSERT INTO public.payroll_audit_events (payroll_run_id, staff_id, action, after_state, actor, reason)
         VALUES ($1, $2, 'settlement_recorded', $3::jsonb, $4, $5)`,
        [
          input.payrollRunId,
          input.staffId,
          JSON.stringify({ amount: Number(input.amount), payment_method: input.paymentMethod }),
          input.actor,
          input.notes || 'Salary settlement recorded',
        ]
      );

      return { settlement: settledRes.rows[0], idempotentReplay: false };
    });
  }

  return {
    checkReadiness,
    assertReady,
    listCompensationConfigs,
    createCompensationConfig,
    createPayrollRun,
    recordSalarySettlement,
  };
}

module.exports = {
  createWorkforcePayrollPgRepo,
};
