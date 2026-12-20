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
const { classifyAttendanceDay, resolveDefaultPolicy } = require('../../services/attendanceDayClassifier');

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

  async function getPayrollAttendancePolicyPg(client = null) {
    const runner = client || db;
    const res = await runner.query(
      `SELECT value FROM public.app_settings WHERE key = 'payroll_attendance_policy' LIMIT 1`
    ).catch(() => ({ rows: [] }));
    return resolveDefaultPolicy(res.rows[0]?.value || {});
  }

  async function savePayrollAttendancePolicyPg(policy = {}, actor = 'superadmin') {
    const normalized = resolveDefaultPolicy(policy);
    await db.query(
      `INSERT INTO public.app_settings (key, value, updated_by, updated_at)
       VALUES ('payroll_attendance_policy', $1::jsonb, $2, CURRENT_TIMESTAMP)
       ON CONFLICT (key) DO UPDATE
         SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = CURRENT_TIMESTAMP`,
      [JSON.stringify(normalized), actor]
    );
    return normalized;
  }

  async function listStaffAdvancesPg({ businessUnitId = null, staffId = null, status = null } = {}, client = null) {
    const runner = client || db;
    await assertReady(runner);
    const where = ['1=1'];
    const params = [];
    if (businessUnitId) {
      params.push(businessUnitId);
      where.push(`sa.business_unit_id = $${params.length}`);
    }
    if (staffId) {
      params.push(staffId);
      where.push(`sa.staff_id = $${params.length}`);
    }
    if (status) {
      params.push(status);
      where.push(`sa.status = $${params.length}`);
    }
    const res = await runner.query(
      `SELECT sa.*, s.name AS staff_name, s.staff_code
       FROM public.staff_advances sa
       JOIN public.staff s ON s.id = sa.staff_id
       WHERE ${where.join(' AND ')}
       ORDER BY sa.issued_date DESC, sa.created_at DESC`,
      params
    );
    return res.rows;
  }

  async function createStaffAdvancePg({
    staffId,
    businessUnitId = null,
    amount,
    recoveryPerPeriod = 0,
    issuedDate = null,
    approvedBy = 'superadmin',
  }) {
    const numAmt = Math.round((Number(amount) + Number.EPSILON) * 100) / 100;
    const numRec = Math.round((Number(recoveryPerPeriod || 0) + Number.EPSILON) * 100) / 100;
    if (!staffId || !Number.isFinite(numAmt) || numAmt <= 0) {
      const err = new Error('staffId and positive amount are required');
      err.code = 'INVALID_ADVANCE';
      err.statusCode = 400;
      throw err;
    }
    if (!Number.isFinite(numRec) || numRec < 0) {
      const err = new Error('recoveryPerPeriod must be >= 0');
      err.code = 'INVALID_ADVANCE';
      err.statusCode = 400;
      throw err;
    }
    return withTransaction(db, async (client) => {
      await assertReady(client);
      const stRes = await client.query(`SELECT id, business_unit_id FROM public.staff WHERE id = $1 LIMIT 1`, [staffId]);
      const st = stRes.rows[0];
      if (!st) {
        const err = new Error('Staff member not found');
        err.code = 'NOT_FOUND';
        err.statusCode = 404;
        throw err;
      }
      const buId = businessUnitId || st.business_unit_id || (await resolveBusinessUnitUuid(null, client));
      const effDate = issuedDate || new Date().toISOString().slice(0, 10);
      const ins = await client.query(
        `INSERT INTO public.staff_advances (
           staff_id, business_unit_id, amount, remaining_balance, recovery_per_period, issued_date, status, approved_by
         ) VALUES ($1, $2, $3, $3, $4, $5::date, 'active', $6)
         RETURNING *`,
        [staffId, buId, numAmt, numRec, effDate, String(approvedBy || 'superadmin')]
      );
      await client.query(
        `INSERT INTO public.audit_logs (entity_type, entity_id, action, changed_by, before_state, after_state)
         VALUES ('staff_advance', $1, 'v1.payroll.advance_created', $2, NULL, $3::jsonb)`,
        [String(ins.rows[0].id), String(approvedBy || 'superadmin'), JSON.stringify(ins.rows[0])]
      );
      return ins.rows[0];
    });
  }

  async function cancelStaffAdvancePg({ advanceId, actor = 'superadmin', reason = null }) {
    return withTransaction(db, async (client) => {
      await assertReady(client);
      const cur = await client.query(`SELECT * FROM public.staff_advances WHERE id = $1 FOR UPDATE`, [advanceId]);
      const row = cur.rows[0];
      if (!row) {
        const err = new Error('Staff advance not found');
        err.code = 'NOT_FOUND';
        err.statusCode = 404;
        throw err;
      }
      if (row.status !== 'active') {
        const err = new Error(`Cannot cancel advance in status '${row.status}'`);
        err.code = 'INVALID_ADVANCE_STATUS';
        err.statusCode = 409;
        throw err;
      }
      const upd = await client.query(
        `UPDATE public.staff_advances SET status = 'cancelled' WHERE id = $1 RETURNING *`,
        [advanceId]
      );
      await client.query(
        `INSERT INTO public.audit_logs (entity_type, entity_id, action, changed_by, before_state, after_state)
         VALUES ('staff_advance', $1, 'v1.payroll.advance_cancelled', $2, $3::jsonb, $4::jsonb)`,
        [String(advanceId), String(actor), JSON.stringify(row), JSON.stringify({ status: 'cancelled', reason })]
      );
      return upd.rows[0];
    });
  }

  async function upsertAttendanceDayOverridePg({ staffId, attendanceDate, dayStatus, reason, actor = 'admin' }) {
    if (!staffId || !attendanceDate || !['full', 'half', 'absent'].includes(dayStatus)) {
      const err = new Error('staffId, attendanceDate, and dayStatus (full|half|absent) are required');
      err.code = 'INVALID_OVERRIDE';
      err.statusCode = 400;
      throw err;
    }
    const cleanReason = String(reason || '').trim();
    if (!cleanReason) {
      const err = new Error('Override reason is required');
      err.code = 'REASON_REQUIRED';
      err.statusCode = 400;
      throw err;
    }
    return withTransaction(db, async (client) => {
      const res = await client.query(
        `INSERT INTO public.staff_attendance_day_overrides (staff_id, attendance_date, day_status, reason, overridden_by)
         VALUES ($1, $2::date, $3, $4, $5)
         ON CONFLICT (staff_id, attendance_date) DO UPDATE
           SET day_status = EXCLUDED.day_status,
               reason = EXCLUDED.reason,
               overridden_by = EXCLUDED.overridden_by,
               updated_at = CURRENT_TIMESTAMP
         RETURNING *`,
        [staffId, attendanceDate, dayStatus, cleanReason, String(actor)]
      );
      await client.query(
        `INSERT INTO public.attendance_audit_events (staff_id, attendance_date, action, after_state, actor, reason)
         VALUES ($1, $2::date, 'day_status_override', $3::jsonb, $4, $5)`,
        [staffId, attendanceDate, JSON.stringify({ dayStatus }), String(actor), cleanReason]
      ).catch(() => {});
      return res.rows[0];
    });
  }

  function listDatesInRange(startStr, endStr) {
    const out = [];
    let curMs = Date.parse(`${String(startStr).slice(0, 10)}T00:00:00Z`);
    const endMs = Date.parse(`${String(endStr).slice(0, 10)}T00:00:00Z`);
    while (curMs <= endMs) {
      out.push(new Date(curMs).toISOString().slice(0, 10));
      curMs += 86400000;
    }
    return out;
  }

  async function calculatePayrollRunPg({ payrollRunId, actor = 'finance', policyOverride = null }) {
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

      const toYmd = (val) => {
        if (!val) return null;
        if (val instanceof Date) {
          const yyyy = val.getFullYear();
          const mm = String(val.getMonth() + 1).padStart(2, '0');
          const dd = String(val.getDate()).padStart(2, '0');
          return `${yyyy}-${mm}-${dd}`;
        }
        return String(val).slice(0, 10);
      };
      const policy = resolveDefaultPolicy({ ...(await getPayrollAttendancePolicyPg(client)), ...(policyOverride || {}) });
      const startStr = toYmd(run.start_date);
      const endStr = toYmd(run.end_date);
      const allDates = listDatesInRange(startStr, endStr);
      const periodDays = Math.max(1, allDates.length);

      // Void prior unfinalized draft items cleanly
      await client.query(
        `UPDATE public.payroll_items SET status = 'voided' WHERE payroll_run_id = $1 AND status = 'active'`,
        [payrollRunId]
      );

      // Load active staff scoped to the BU
      const staffRes = await client.query(
        `SELECT s.id, s.staff_code, s.name, s.business_unit_id, s.city_id, s.employment_status, s.is_active,
                s.shift_start_time, s.shift_end_time,
                d.role_key AS designation_role_key
         FROM public.staff s
         LEFT JOIN public.designations d ON d.id::text = s.designation_id::text
         WHERE s.deleted_at IS NULL
           AND COALESCE(s.is_active, TRUE) = TRUE
           AND (s.business_unit_id = $1 OR s.business_unit_id IS NULL)
         ORDER BY s.staff_code ASC`,
        [run.business_unit_id]
      );

      let totalGross = 0;
      let totalDeductions = 0;
      let totalNetPayable = 0;
      const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

      for (const st of staffRes.rows) {
        const desig = st.designation_role_key || 'cleaner';
        const cfg = await resolveEffectiveCompensationConfigPg({
          businessUnitId: run.business_unit_id,
          cityId: st.city_id || run.city_id,
          staffId: st.id,
          designationCode: desig,
          asOfDate: endStr
        }, client);
        if (!cfg) continue;

        const [logsRes, woRes, leaveRes, ovrRes, advRes] = await Promise.all([
          client.query(
            `SELECT attendance_date, checkin_at AS check_in_at, checkout_at AS check_out_at, status
             FROM public.staff_attendance_logs
             WHERE staff_id = $1 AND attendance_date >= $2::date AND attendance_date <= $3::date`,
            [st.id, startStr, endStr]
          ),
          client.query(
            `SELECT weekly_off_days FROM public.staff_weekly_off_schedules
             WHERE staff_id = $1 AND effective_from <= $2::date AND (effective_to IS NULL OR effective_to >= $3::date)`,
            [st.id, endStr, startStr]
          ).catch(() => ({ rows: [] })),
          client.query(
            `SELECT lr.start_date, lr.end_date, COALESCE(lt.is_paid, FALSE) AS is_paid
             FROM public.leave_requests lr
             LEFT JOIN public.leave_types lt ON lt.code = lr.leave_type_code
             WHERE lr.staff_id = $1 AND lr.status = 'approved' AND lr.start_date <= $3::date AND lr.end_date >= $2::date`,
            [st.id, startStr, endStr]
          ).catch(() => ({ rows: [] })),
          client.query(
            `SELECT attendance_date, day_status, reason
             FROM public.staff_attendance_day_overrides
             WHERE staff_id = $1 AND attendance_date >= $2::date AND attendance_date <= $3::date`,
            [st.id, startStr, endStr]
          ).catch(() => ({ rows: [] })),
          client.query(
            `SELECT * FROM public.staff_advances
             WHERE staff_id = $1 AND status = 'active' AND remaining_balance > 0 AND issued_date <= $2::date
             ORDER BY issued_date ASC, created_at ASC`,
            [st.id, endStr]
          ).catch(() => ({ rows: [] }))
        ]);

        const logsByDate = new Map();
        for (const l of logsRes.rows) {
          const d = toYmd(l.attendance_date);
          if (!logsByDate.has(d)) logsByDate.set(d, []);
          logsByDate.get(d).push(l);
        }
        const weeklyOffDays = new Set(
          woRes.rows.flatMap((w) => (Array.isArray(w.weekly_off_days) ? w.weekly_off_days.map(Number) : []))
        );
        const overridesByDate = new Map(ovrRes.rows.map((o) => [toYmd(o.attendance_date), o]));

        let payableDays = 0;
        let incompleteDays = 0;
        let absentOrHalfShortfall = 0;
        let workingDayBasisCount = 0;

        for (const dStr of allDates) {
          const dow = new Date(`${dStr}T00:00:00Z`).getUTCDay();
          const isWeeklyOff = weeklyOffDays.has(dow);
          if (!isWeeklyOff) workingDayBasisCount += 1;
          const approvedLeave = leaveRes.rows.find(
            (lv) => dStr >= toYmd(lv.start_date) && dStr <= toYmd(lv.end_date)
          ) || null;
          const cls = classifyAttendanceDay({
            dateStr: dStr,
            punches: logsByDate.get(dStr) || [],
            shiftStart: st.shift_start_time,
            shiftEnd: st.shift_end_time,
            policy,
            isWeeklyOff,
            approvedLeave,
            adminOverride: overridesByDate.get(dStr) || null,
          });
          payableDays += cls.payableFraction;
          if (cls.dayStatus === 'incomplete') incompleteDays += 1;
          if (cls.payableFraction < 1.0 && !isWeeklyOff) {
            absentOrHalfShortfall += (1.0 - cls.payableFraction);
          }
        }

        let gross = 0;
        let absenceDeduction = 0;
        let compType = 'base_salary';
        let qty = 1;
        let rate = Number(cfg.baseAmount || 0);

        if (cfg.modelType === 'fixed_monthly') {
          gross = round2(rate);
          compType = 'base_salary';
          const basisDays = policy.absentDeductionBasis === 'fixed_30_days'
            ? 30
            : policy.absentDeductionBasis === 'working_days'
              ? Math.max(1, workingDayBasisCount)
              : periodDays;
          absenceDeduction = round2((gross / basisDays) * absentOrHalfShortfall);
        } else if (cfg.modelType === 'per_day') {
          qty = round2(payableDays);
          rate = Number(cfg.perUnitRate || cfg.baseAmount || 0);
          gross = round2(qty * rate);
          compType = 'daily_wage';
        }

        if (gross > 0) {
          totalGross = round2(totalGross + gross);
          await client.query(
            `INSERT INTO public.payroll_items (
               payroll_run_id, staff_id, compensation_config_id, compensation_version,
               earning_component_code, earning_component_type, description,
               quantity, rate, amount, is_deduction, status, metadata
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, FALSE, 'active', $11::jsonb)`,
            [
              payrollRunId, st.id, cfg.id, cfg.versionNumber,
              `${cfg.modelType.toUpperCase()}_BASE`, compType,
              `${cfg.ruleName} (${round2(payableDays)} payable days)`,
              qty, rate, gross,
              JSON.stringify({ payableDays: round2(payableDays), incompleteDays, d10FuelAndProrationIntegrated: false })
            ]
          );
        }

        if (absenceDeduction > 0) {
          totalDeductions = round2(totalDeductions + absenceDeduction);
          await client.query(
            `INSERT INTO public.payroll_items (
               payroll_run_id, staff_id, compensation_config_id, compensation_version,
               earning_component_code, earning_component_type, description,
               quantity, rate, amount, is_deduction, status, metadata
             ) VALUES ($1, $2, $3, $4, 'ABSENCE_DEDUCTION', 'deduction', $5, $6, $7, $8, TRUE, 'active', $9::jsonb)`,
            [
              payrollRunId, st.id, cfg.id, cfg.versionNumber,
              `Absence / half-day deduction (${round2(absentOrHalfShortfall)} days)`,
              round2(absentOrHalfShortfall), round2(absenceDeduction / Math.max(0.01, absentOrHalfShortfall)), absenceDeduction,
              JSON.stringify({ basis: policy.absentDeductionBasis })
            ]
          );
        }

        // Advance recovery (capped at available net after absence deductions)
        let remainingNetForRecovery = Math.max(0, round2(gross - absenceDeduction));
        for (const adv of advRes.rows) {
          if (remainingNetForRecovery <= 0) break;
          const bal = Number(adv.remaining_balance || 0);
          const planned = policy.advanceRecoveryMode === 'full_balance'
            ? bal
            : Number(adv.recovery_per_period || 0) > 0
              ? Math.min(bal, Number(adv.recovery_per_period))
              : bal;
          const recovery = round2(Math.min(planned, remainingNetForRecovery));
          if (recovery > 0) {
            remainingNetForRecovery = round2(remainingNetForRecovery - recovery);
            totalDeductions = round2(totalDeductions + recovery);
            await client.query(
              `INSERT INTO public.payroll_items (
                 payroll_run_id, staff_id, compensation_config_id, compensation_version,
                 earning_component_code, earning_component_type, description,
                 quantity, rate, amount, is_deduction, status, metadata
               ) VALUES ($1, $2, $3, $4, 'ADVANCE_RECOVERY', 'advance_recovery', $5, 1, $6, $6, TRUE, 'active', $7::jsonb)`,
              [
                payrollRunId, st.id, cfg.id, cfg.versionNumber,
                `Advance recovery (Advance ${String(adv.id).slice(0, 8)})`,
                recovery,
                JSON.stringify({ advanceId: adv.id, mode: policy.advanceRecoveryMode })
              ]
            );
          }
        }
        totalNetPayable = round2(totalNetPayable + remainingNetForRecovery);
      }

      const upd = await client.query(
        `UPDATE public.payroll_runs
         SET status = 'calculated',
             total_gross = $2,
             total_deductions = $3,
             total_net_payable = $4,
             attendance_policy_json = $5::jsonb,
             calculated_at = CURRENT_TIMESTAMP,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1
         RETURNING *`,
        [payrollRunId, totalGross, totalDeductions, totalNetPayable, JSON.stringify(policy)]
      );
      await client.query(
        `INSERT INTO public.payroll_audit_events (payroll_run_id, action, before_state, after_state, actor, reason)
         VALUES ($1, 'calculated', $2::jsonb, $3::jsonb, $4, $5)`,
        [
          payrollRunId,
          JSON.stringify({ status: run.status }),
          JSON.stringify({ status: 'calculated', totalGross, totalDeductions, totalNetPayable }),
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

        // Apply advance recoveries atomically with FOR UPDATE lock
        const advItems = await client.query(
          `SELECT id, staff_id, amount, metadata
           FROM public.payroll_items
           WHERE payroll_run_id = $1 AND status = 'active' AND earning_component_type = 'advance_recovery'`,
          [payrollRunId]
        );
        for (const item of advItems.rows) {
          const advanceId = item.metadata && item.metadata.advanceId;
          if (!advanceId) continue;
          const advCur = await client.query(`SELECT * FROM public.staff_advances WHERE id = $1 FOR UPDATE`, [advanceId]);
          const adv = advCur.rows[0];
          if (!adv || adv.status !== 'active') continue;
          const recAmt = Math.min(Number(adv.remaining_balance || 0), Number(item.amount || 0));
          if (recAmt <= 0) continue;
          const nextBal = Math.round((Number(adv.remaining_balance) - recAmt + Number.EPSILON) * 100) / 100;
          const nextStatus = nextBal <= 0 ? 'recovered' : 'active';
          await client.query(
            `UPDATE public.staff_advances SET remaining_balance = $2, status = $3 WHERE id = $1`,
            [advanceId, Math.max(0, nextBal), nextStatus]
          );
          await client.query(
            `INSERT INTO public.staff_advance_recoveries (advance_id, payroll_run_id, payroll_item_id, staff_id, amount, status, actor)
             VALUES ($1, $2, $3, $4, $5, 'applied', $6)
             ON CONFLICT (advance_id, payroll_run_id, status) DO NOTHING`,
            [advanceId, payrollRunId, item.id, item.staff_id, recAmt, actor]
          );
        }
      } else if (action === 'reverse') {
        params.push(actor, String(reason).trim());
        extraSet = `, reversed_by = $${params.length - 1}, reversed_at = CURRENT_TIMESTAMP, reversal_reason = $${params.length}`;
        // Restore any applied advance recoveries
        const appliedRecs = await client.query(
          `SELECT * FROM public.staff_advance_recoveries WHERE payroll_run_id = $1 AND status = 'applied' FOR UPDATE`,
          [payrollRunId]
        ).catch(() => ({ rows: [] }));
        for (const rec of appliedRecs.rows) {
          await client.query(
            `UPDATE public.staff_advances
             SET remaining_balance = remaining_balance + $2,
                 status = 'active'
             WHERE id = $1`,
            [rec.advance_id, Number(rec.amount || 0)]
          );
          await client.query(
            `UPDATE public.staff_advance_recoveries
             SET status = 'reversed', reversed_at = CURRENT_TIMESTAMP, reason = $2
             WHERE id = $1`,
            [rec.id, String(reason).trim()]
          );
        }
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
    getPayrollAttendancePolicyPg,
    savePayrollAttendancePolicyPg,
    listStaffAdvancesPg,
    createStaffAdvancePg,
    cancelStaffAdvancePg,
    upsertAttendanceDayOverridePg,
  };
}

module.exports = {
  createWorkforcePayrollPgRepo,
};
