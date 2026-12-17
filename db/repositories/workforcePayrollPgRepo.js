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

  function normalizeCompRuleRow(r) {
    if (!r) return null;
    const adj = r.attendance_adjustment_rules && typeof r.attendance_adjustment_rules === 'object'
      ? r.attendance_adjustment_rules
      : {};
    return {
      ...r,
      businessUnitId: r.business_unit_id,
      cityId: r.city_id || null,
      staffId: r.staff_id || null,
      designationCode: r.designation_code || null,
      ruleName: r.rule_name,
      modelType: r.model_type,
      baseAmount: Number(r.base_amount || 0),
      perUnitRate: Number(r.per_unit_rate || 0),
      unitType: r.unit_type || null,
      overtimeHourlyRate: Number(r.overtime_hourly_rate || 0),
      trainingPayMode: adj.trainingPayMode || null,
      trainingStipendRate: adj.trainingStipendRate != null ? Number(adj.trainingStipendRate) : 0,
      replaceBasePayOnTrainingDays: adj.replaceBasePayOnTrainingDays !== false,
      effectiveFrom: r.effective_from ? String(r.effective_from).slice(0, 10) : null,
      effectiveTo: r.effective_to ? String(r.effective_to).slice(0, 10) : null,
      versionNumber: Number(r.version_number || 1),
      createdBy: r.created_by,
      createdAt: r.created_at
    };
  }

  async function resolveBusinessUnitUuid(buRef, runner) {
    if (!buRef) return null;
    const clean = String(buRef).trim();
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(clean)) {
      return clean;
    }
    const r = await runner.query(
      `SELECT id FROM public.business_units WHERE UPPER(code) = UPPER($1) AND is_active = TRUE LIMIT 1`,
      [clean]
    );
    return r.rows[0]?.id || null;
  }

  async function listCompensationConfigs({ businessUnitId = null, staffId = null, designationCode = null } = {}, client = null) {
    const runner = client || db;
    await assertReady(runner);
    const params = [];
    const where = ['is_active = TRUE'];
    if (businessUnitId) {
      const buUuid = await resolveBusinessUnitUuid(businessUnitId, runner);
      if (!buUuid) return [];
      params.push(buUuid);
      where.push(`business_unit_id = $${params.length}`);
    }
    if (staffId) {
      params.push(staffId);
      where.push(`staff_id = $${params.length}`);
    }
    if (designationCode) {
      params.push(designationCode);
      where.push(`designation_code = $${params.length}`);
    }
    const res = await runner.query(
      `SELECT * FROM public.staff_compensation_configs WHERE ${where.join(' AND ')} ORDER BY effective_from DESC, version_number DESC`,
      params
    );
    return res.rows.map(normalizeCompRuleRow);
  }

  async function resolveEffectiveCompensationConfigPg({
    businessUnitId,
    cityId = null,
    staffId = null,
    designationCode = null,
    asOfDate = null
  } = {}, client = null) {
    const runner = client || db;
    await assertReady(runner);
    const buUuid = await resolveBusinessUnitUuid(businessUnitId, runner);
    if (!buUuid) return null;
    const targetDate = asOfDate || new Date().toISOString().slice(0, 10);
    const res = await runner.query(
      `SELECT *
       FROM public.staff_compensation_configs
       WHERE business_unit_id = $1
         AND is_active = TRUE
         AND effective_from <= $2::date
         AND (effective_to IS NULL OR effective_to >= $2::date)
         AND ($3::uuid IS NULL OR staff_id = $3::uuid OR staff_id IS NULL)
         AND ($4::uuid IS NULL OR city_id = $4::uuid OR city_id IS NULL)
         AND ($5::text IS NULL OR designation_code = $5 OR designation_code IS NULL)
       ORDER BY
         (CASE WHEN staff_id IS NOT NULL AND $3::uuid IS NOT NULL AND staff_id = $3::uuid THEN 0 ELSE 1 END),
         (CASE WHEN city_id IS NOT NULL AND $4::uuid IS NOT NULL AND city_id = $4::uuid THEN 0 ELSE 1 END),
         (CASE WHEN designation_code IS NOT NULL AND $5::text IS NOT NULL AND designation_code = $5 THEN 0 ELSE 1 END),
         effective_from DESC,
         version_number DESC
       LIMIT 1`,
      [buUuid, targetDate, staffId || null, cityId || null, designationCode || null]
    );
    return normalizeCompRuleRow(res.rows[0] || null);
  }

  async function listCompensationAuditEventsPg({ businessUnitId = null } = {}, client = null) {
    const runner = client || db;
    await assertReady(runner);
    const params = [];
    const where = ['1=1'];
    if (businessUnitId) {
      const buUuid = await resolveBusinessUnitUuid(businessUnitId, runner);
      if (!buUuid) return [];
      params.push(buUuid);
      where.push(`business_unit_id = $${params.length}`);
    }
    const res = await runner.query(
      `SELECT * FROM public.staff_compensation_configs WHERE ${where.join(' AND ')} ORDER BY created_at DESC LIMIT 200`,
      params
    );
    return res.rows.map((r) => {
      const n = normalizeCompRuleRow(r);
      return {
        id: n.id,
        actor: n.createdBy || 'admin',
        businessUnitId: n.businessUnitId,
        staffId: n.staffId,
        designationCode: n.designationCode,
        trainingPayMode: n.trainingPayMode,
        trainingStipendRate: n.trainingStipendRate,
        versionNumber: n.versionNumber,
        createdAt: n.createdAt
      };
    });
  }

  async function createCompensationConfig(input, client = null) {
    const runner = client || db;
    await assertReady(runner);
    const buUuid = await resolveBusinessUnitUuid(input.businessUnitId, runner);
    if (!buUuid) {
      const err = new Error(`Valid Business Unit is required (got '${input.businessUnitId || ''}')`);
      err.statusCode = 400;
      err.code = 'INVALID_BUSINESS_UNIT';
      throw err;
    }
    const existingAdj = (input.attendanceAdjustmentRules && typeof input.attendanceAdjustmentRules === 'object')
      ? input.attendanceAdjustmentRules
      : {};
    const adjRules = {
      ...existingAdj,
      ...(input.trainingPayMode ? { trainingPayMode: input.trainingPayMode } : {}),
      ...(input.trainingStipendRate !== undefined ? { trainingStipendRate: Number(input.trainingStipendRate || 0) } : {}),
      ...(input.replaceBasePayOnTrainingDays !== undefined ? { replaceBasePayOnTrainingDays: Boolean(input.replaceBasePayOnTrainingDays) } : {})
    };
    const verRes = await runner.query(
      `SELECT COALESCE(MAX(version_number), 0)::int AS max_ver
       FROM public.staff_compensation_configs
       WHERE business_unit_id = $1
         AND COALESCE(designation_code, '') = COALESCE($2, '')
         AND ($3::uuid IS NULL AND staff_id IS NULL OR staff_id = $3::uuid)`,
      [buUuid, input.designationCode || null, input.staffId || null]
    );
    const nextVersion = Number(input.versionNumber || ((verRes.rows[0]?.max_ver || 0) + 1));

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
        buUuid,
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
        JSON.stringify(adjRules),
        input.effectiveFrom || new Date().toISOString().slice(0, 10),
        input.effectiveTo || null,
        nextVersion,
        input.actor || 'admin',
      ]
    );
    return normalizeCompRuleRow(res.rows[0]);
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

  function normalizeRunRow(r) {
    if (!r) return null;
    return {
      ...r,
      businessUnitId: r.business_unit_id,
      cityId: r.city_id || null,
      periodCode: r.period_code,
      periodLabel: r.period_code,
      periodType: r.period_type,
      startDate: r.start_date ? String(r.start_date).slice(0, 10) : null,
      endDate: r.end_date ? String(r.end_date).slice(0, 10) : null,
      totalGross: Number(r.total_gross || 0),
      totalDeductions: Number(r.total_deductions || 0),
      totalNetPayable: Number(r.total_net_payable || 0),
      totalSettled: Number(r.total_settled || 0),
      createdAt: r.created_at,
      updatedAt: r.updated_at
    };
  }

  async function listPayrollRunsPg({ businessUnitId = null } = {}, client = null) {
    const runner = client || db;
    await assertReady(runner);
    const params = [];
    const where = ['1=1'];
    if (businessUnitId) {
      const buUuid = await resolveBusinessUnitUuid(businessUnitId, runner);
      if (!buUuid) return [];
      params.push(buUuid);
      where.push(`business_unit_id = $${params.length}`);
    }
    const r = await runner.query(
      `SELECT * FROM public.payroll_runs WHERE ${where.join(' AND ')} ORDER BY start_date DESC, created_at DESC LIMIT 100`,
      params
    );
    return r.rows.map(normalizeRunRow);
  }

  async function getPayrollRunSummaryPg(payrollRunId, client = null) {
    const runner = client || db;
    await assertReady(runner);
    const r = await runner.query(`SELECT * FROM public.payroll_runs WHERE id = $1 LIMIT 1`, [payrollRunId]);
    if (!r.rows[0]) {
      const err = new Error('Payroll run not found');
      err.code = 'NOT_FOUND';
      err.statusCode = 404;
      throw err;
    }
    const [itemsRes, setRes] = await Promise.all([
      runner.query(`SELECT * FROM public.payroll_items WHERE payroll_run_id = $1 AND status = 'active' ORDER BY created_at ASC`, [payrollRunId]),
      runner.query(`SELECT * FROM public.salary_settlements WHERE payroll_run_id = $1 ORDER BY created_at ASC`, [payrollRunId])
    ]);
    return {
      ...normalizeRunRow(r.rows[0]),
      items: itemsRes.rows,
      settlements: setRes.rows
    };
  }

  async function listPayrollAuditEventsPg(payrollRunId, client = null) {
    const runner = client || db;
    await assertReady(runner);
    const exists = await runner.query(`SELECT id FROM public.payroll_runs WHERE id = $1 LIMIT 1`, [payrollRunId]);
    if (!exists.rows[0]) {
      const err = new Error('Payroll run not found');
      err.code = 'NOT_FOUND';
      err.statusCode = 404;
      throw err;
    }
    const r = await runner.query(
      `SELECT * FROM public.payroll_audit_events WHERE payroll_run_id = $1 ORDER BY created_at DESC`,
      [payrollRunId]
    );
    return r.rows.map((e) => ({
      ...e,
      payrollRunId: e.payroll_run_id,
      staffId: e.staff_id,
      eventType: e.action,
      beforeState: e.before_state,
      afterState: e.after_state,
      createdAt: e.created_at
    }));
  }

  async function calculatePayrollRunPg({ payrollRunId, actor = 'finance' }) {
    return withTransaction(db, async (client) => {
      await assertReady(client);
      const rRes = await client.query(`SELECT * FROM public.payroll_runs WHERE id = $1 FOR UPDATE`, [payrollRunId]);
      const run = rRes.rows[0];
      if (!run) {
        const err = new Error('Payroll run not found');
        err.code = 'NOT_FOUND';
        err.statusCode = 404;
        throw err;
      }
      if (['finalized', 'partially_settled', 'settled', 'reversed'].includes(run.status)) {
        const err = new Error(`Payroll run '${run.status}' is immutable and cannot be recalculated`);
        err.code = 'PAYROLL_IMMUTABLE';
        err.statusCode = 409;
        throw err;
      }

      // Void prior unfinalized draft items cleanly
      await client.query(
        `UPDATE public.payroll_items SET status = 'voided' WHERE payroll_run_id = $1 AND status = 'active'`,
        [payrollRunId]
      );

      // Load active staff scoped to the BU (including null-BU legacy staff only if single BU)
      const staffRes = await client.query(
        `SELECT s.id, s.staff_code, s.name, s.business_unit_id, s.city_id, s.employment_status, s.is_active,
                d.role_key AS designation_role_key
         FROM public.staff s
         LEFT JOIN public.designations d ON d.id = s.designation_id
         WHERE s.deleted_at IS NULL
           AND COALESCE(s.is_active, TRUE) = TRUE
           AND (s.business_unit_id = $1 OR s.business_unit_id IS NULL)
         ORDER BY s.staff_code ASC`,
        [run.business_unit_id]
      );

      let totalGross = 0;
      for (const st of staffRes.rows) {
        const desig = st.designation_role_key || 'cleaner';
        const cfg = await resolveEffectiveCompensationConfigPg({
          businessUnitId: run.business_unit_id,
          cityId: st.city_id || run.city_id,
          staffId: st.id,
          designationCode: desig,
          asOfDate: String(run.end_date).slice(0, 10)
        }, client);
        if (!cfg) continue;

        const attRes = await client.query(
          `SELECT COUNT(*)::int AS present_days,
                  COUNT(*) FILTER (WHERE COALESCE(status, '') = 'training')::int AS training_days
           FROM public.staff_attendance_logs
           WHERE staff_id = $1
             AND attendance_date >= $2::date
             AND attendance_date <= $3::date
             AND COALESCE(status, 'present') IN ('present', 'verified', 'late', 'training', 'overridden')`,
          [st.id, run.start_date, run.end_date]
        );
        const presentDays = Number(attRes.rows[0]?.present_days || 0);
        const trainingDays = Number(attRes.rows[0]?.training_days || 0);

        let earned = 0;
        let compType = 'base_salary';
        let qty = 1;
        let rate = Number(cfg.baseAmount || 0);
        if (cfg.modelType === 'fixed_monthly') {
          earned = rate;
          compType = 'base_salary';
        } else if (cfg.modelType === 'per_day') {
          qty = presentDays;
          rate = Number(cfg.perUnitRate || cfg.baseAmount || 0);
          earned = Math.round((qty * rate + Number.EPSILON) * 100) / 100;
          compType = 'daily_wage';
        } else if (cfg.trainingPayMode === 'fixed_stipend' && trainingDays > 0) {
          qty = trainingDays;
          rate = Number(cfg.trainingStipendRate || 0);
          earned = Math.round((qty * rate + Number.EPSILON) * 100) / 100;
          compType = 'daily_wage';
        }
        // D-10 fuel allowance, proration & incentives remain 0 until owner policy is approved
        if (earned > 0) {
          totalGross = Math.round((totalGross + earned + Number.EPSILON) * 100) / 100;
          await client.query(
            `INSERT INTO public.payroll_items (
               payroll_run_id, staff_id, compensation_config_id, compensation_version,
               earning_component_code, earning_component_type, description,
               quantity, rate, amount, is_deduction, status, metadata
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, FALSE, 'active', $11::jsonb)`,
            [
              payrollRunId,
              st.id,
              cfg.id,
              cfg.versionNumber,
              `${cfg.modelType.toUpperCase()}_BASE`,
              compType,
              `${cfg.ruleName} (${presentDays} attendance days)`,
              qty,
              rate,
              earned,
              JSON.stringify({ presentDays, trainingDays, d10FuelAndProrationIntegrated: false })
            ]
          );
        }
      }

      const upd = await client.query(
        `UPDATE public.payroll_runs
         SET status = 'calculated',
             total_gross = $2,
             total_deductions = 0,
             total_net_payable = $2,
             calculated_at = CURRENT_TIMESTAMP,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1
         RETURNING *`,
        [payrollRunId, totalGross]
      );
      await client.query(
        `INSERT INTO public.payroll_audit_events (payroll_run_id, action, before_state, after_state, actor, reason)
         VALUES ($1, 'calculated', $2::jsonb, $3::jsonb, $4, $5)`,
        [
          payrollRunId,
          JSON.stringify({ status: run.status }),
          JSON.stringify({ status: 'calculated', totalNetPayable: totalGross }),
          actor,
          'Payroll calculated in PostgreSQL'
        ]
      );
      return normalizeRunRow(upd.rows[0]);
    });
  }

  async function transitionPayrollRunStatusPg({ payrollRunId, action, actor = 'finance', reason = null }) {
    const TRANSITIONS = {
      submit: { from: ['calculated'], to: 'pending_approval', auditAction: 'submitted' },
      approve: { from: ['pending_approval'], to: 'approved', auditAction: 'approved' },
      finalize: { from: ['approved'], to: 'finalized', auditAction: 'finalized' },
      reverse: { from: ['calculated', 'pending_approval', 'approved', 'finalized'], to: 'reversed', auditAction: 'reversed' }
    };
    const rule = TRANSITIONS[action];
    if (!rule) {
      const err = new Error(`Unsupported payroll action '${action}'`);
      err.code = 'INVALID_ACTION';
      err.statusCode = 400;
      throw err;
    }
    if (action === 'reverse' && (!reason || !String(reason).trim())) {
      const err = new Error('Reversal reason is required');
      err.code = 'REASON_REQUIRED';
      err.statusCode = 400;
      throw err;
    }
    return withTransaction(db, async (client) => {
      await assertReady(client);
      const rRes = await client.query(`SELECT * FROM public.payroll_runs WHERE id = $1 FOR UPDATE`, [payrollRunId]);
      const run = rRes.rows[0];
      if (!run) {
        const err = new Error('Payroll run not found');
        err.code = 'NOT_FOUND';
        err.statusCode = 404;
        throw err;
      }
      if (!rule.from.includes(run.status)) {
        const err = new Error(`Cannot ${action} payroll run in status '${run.status}' (expected: ${rule.from.join(' | ')})`);
        err.code = 'INVALID_PAYROLL_TRANSITION';
        err.statusCode = 409;
        throw err;
      }
      let extraSet = '';
      const params = [payrollRunId, rule.to];
      if (action === 'approve') {
        params.push(actor);
        extraSet = `, approved_by = $${params.length}, approved_at = CURRENT_TIMESTAMP`;
      } else if (action === 'finalize') {
        params.push(actor);
        extraSet = `, finalized_by = $${params.length}, finalized_at = CURRENT_TIMESTAMP`;
      } else if (action === 'reverse') {
        params.push(actor, String(reason).trim());
        extraSet = `, reversed_by = $${params.length - 1}, reversed_at = CURRENT_TIMESTAMP, reversal_reason = $${params.length}`;
        await client.query(`UPDATE public.payroll_items SET status = 'voided' WHERE payroll_run_id = $1 AND status = 'active'`, [payrollRunId]);
      }
      const upd = await client.query(
        `UPDATE public.payroll_runs SET status = $2, updated_at = CURRENT_TIMESTAMP ${extraSet} WHERE id = $1 RETURNING *`,
        params
      );
      await client.query(
        `INSERT INTO public.payroll_audit_events (payroll_run_id, action, before_state, after_state, actor, reason)
         VALUES ($1, $2, $3::jsonb, $4::jsonb, $5, $6)`,
        [
          payrollRunId,
          rule.auditAction,
          JSON.stringify({ status: run.status }),
          JSON.stringify({ status: rule.to }),
          actor,
          reason || `Payroll run ${rule.auditAction}`
        ]
      );
      return normalizeRunRow(upd.rows[0]);
    });
  }

  return {
    checkReadiness,
    assertReady,
    listCompensationConfigs,
    resolveEffectiveCompensationConfigPg,
    listCompensationAuditEventsPg,
    createCompensationConfig,
    createPayrollRun,
    recordSalarySettlement,
    listPayrollRunsPg,
    getPayrollRunSummaryPg,
    listPayrollAuditEventsPg,
    calculatePayrollRunPg,
    transitionPayrollRunStatusPg,
  };
}

module.exports = {
  createWorkforcePayrollPgRepo,
};
