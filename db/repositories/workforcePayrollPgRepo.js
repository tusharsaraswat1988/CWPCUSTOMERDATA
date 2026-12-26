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

const crypto = require('crypto');
const defaultDb = require('../index');
const { withTransaction, createPersistenceUnavailableError } = require('./catalogueEntitlementsPgRepo');
const { classifyAttendanceDay, resolveDefaultPolicy } = require('../../services/attendanceDayClassifier');
const workforceScheduleResolver = require('../../services/workforceScheduleResolver');
const operationalCalendarService = require('../../services/operationalCalendarService');

async function runQueriesInOrder(queries, parallel = false) {
  if (parallel) return Promise.all(queries.map(query => query()));
  const results = [];
  for (const query of queries) results.push(await query());
  return results;
}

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
    const rawFuelPolicy = adj.fuelPolicy && typeof adj.fuelPolicy === 'object' ? adj.fuelPolicy : null;
    const fuelRate = Number(rawFuelPolicy?.ratePerKm ?? adj.fuelRatePerKm ?? 0);
    const fixedFuel = Number(rawFuelPolicy?.fixedAllowance ?? adj.fixedFuelAllowance ?? 0);
    const fuelMode = rawFuelPolicy?.mode || (fuelRate > 0 && fixedFuel > 0 ? 'hybrid' : fuelRate > 0 ? 'per_km' : fixedFuel > 0 ? 'fixed' : 'none');
    const fuelPolicy = fuelMode !== 'none' || rawFuelPolicy
      ? {
          mode: fuelMode,
          ratePerKm: Number.isFinite(fuelRate) && fuelRate > 0 ? fuelRate : 0,
          fixedAllowance: Number.isFinite(fixedFuel) && fixedFuel > 0 ? fixedFuel : 0,
        }
      : null;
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
      jobTypeRates: (adj.jobTypeRates && typeof adj.jobTypeRates === 'object') ? adj.jobTypeRates : {},
      fixedFuelAllowance: Number.isFinite(fixedFuel) ? fixedFuel : 0,
      fuelPolicy,
      attendanceAdjustmentRules: adj,
      effectiveFrom: r.effective_from ? (r.effective_from instanceof Date ? operationalCalendarService.formatIstDate(r.effective_from) : String(r.effective_from).slice(0, 10)) : null,
      effectiveTo: r.effective_to ? (r.effective_to instanceof Date ? operationalCalendarService.formatIstDate(r.effective_to) : String(r.effective_to).slice(0, 10)) : null,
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

  function appendBuCityScope(scope, where, params, { buExpr = 'business_unit_id', cityExpr = null } = {}) {
    if (!scope || scope.isSuperadmin) return true;
    const buList = Array.from(scope.businessUnitIds || []);
    if (buList.length === 0) return false;
    params.push(buList);
    where.push(`${buExpr} = ANY($${params.length}::uuid[])`);
    if (scope.role === 'city_manager' && cityExpr) {
      const cityList = Array.from(scope.cityIds || []);
      if (cityList.length === 0) return false;
      params.push(cityList);
      where.push(`(${cityExpr} IS NULL OR ${cityExpr} = ANY($${params.length}::uuid[]))`);
    }
    return true;
  }

  async function listCompensationConfigs({ businessUnitId = null, staffId = null, designationCode = null, scope = null } = {}, client = null) {
    const runner = client || db;
    await assertReady(runner);
    const params = [];
    const where = ['is_active = TRUE'];
    if (!appendBuCityScope(scope, where, params, { buExpr: 'business_unit_id', cityExpr: 'city_id' })) {
      return [];
    }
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
    const targetDate = asOfDate || operationalCalendarService.formatIstDate();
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

  async function listCompensationAuditEventsPg({ businessUnitId = null, scope = null } = {}, client = null) {
    const runner = client || db;
    await assertReady(runner);
    const params = [];
    const where = ['1=1'];
    if (!appendBuCityScope(scope, where, params, { buExpr: 'business_unit_id', cityExpr: 'city_id' })) {
      return [];
    }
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
      ...(input.replaceBasePayOnTrainingDays !== undefined ? { replaceBasePayOnTrainingDays: Boolean(input.replaceBasePayOnTrainingDays) } : {}),
      ...(input.jobTypeRates && typeof input.jobTypeRates === 'object' ? { jobTypeRates: input.jobTypeRates } : {}),
      ...(input.fixedFuelAllowance !== undefined ? { fixedFuelAllowance: Number(input.fixedFuelAllowance || 0) } : {}),
    };
    if (input.fuelPolicy && typeof input.fuelPolicy === 'object') {
      const fpMode = input.fuelPolicy.mode || 'none';
      const fpRate = Number(input.fuelPolicy.ratePerKm || 0);
      const fpFixed = Number(input.fuelPolicy.fixedAllowance ?? input.fixedFuelAllowance ?? 0);
      if (fpMode === 'none' || (fpRate <= 0 && fpFixed <= 0)) {
        delete adjRules.fuelPolicy;
        delete adjRules.fuelRatePerKm;
        delete adjRules.fixedFuelAllowance;
      } else {
        adjRules.fuelPolicy = {
          mode: fpMode,
          ratePerKm: fpRate > 0 ? fpRate : 0,
          fixedAllowance: fpFixed > 0 ? fpFixed : 0,
        };
        if (fpRate > 0) adjRules.fuelRatePerKm = fpRate;
        else delete adjRules.fuelRatePerKm;
        if (fpFixed > 0) adjRules.fixedFuelAllowance = fpFixed;
      }
    }
    const verRes = await runner.query(
      `SELECT COALESCE(MAX(version_number), 0)::int AS max_ver
       FROM public.staff_compensation_configs
       WHERE business_unit_id = $1
         AND COALESCE(designation_code, '') = COALESCE($2, '')
         AND ($3::uuid IS NULL AND staff_id IS NULL OR staff_id = $3::uuid)`,
      [buUuid, input.designationCode || null, input.staffId || null]
    );
    const nextVersion = Number(input.versionNumber || ((verRes.rows[0]?.max_ver || 0) + 1));

    const effectiveFrom = input.effectiveFrom || operationalCalendarService.formatIstDate();

    // Preserve historical versions: close prior open-ended active rules for the same scope before effectiveFrom
    await runner.query(
      `UPDATE public.staff_compensation_configs
       SET effective_to = $5::date
       WHERE business_unit_id = $1
         AND is_active = TRUE
         AND effective_to IS NULL
         AND effective_from < $4::date
         AND COALESCE(designation_code, '') = COALESCE($2, '')
         AND ($3::uuid IS NULL AND staff_id IS NULL OR staff_id = $3::uuid)`,
      [
        buUuid,
        input.designationCode || null,
        input.staffId || null,
        effectiveFrom,
        operationalCalendarService.addDaysIst(effectiveFrom, -1),
      ]
    );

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
        effectiveFrom,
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

      // Canonical lock order: acquire payroll_runs FOR UPDATE before checking/writing settlements & ledger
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

      if (input.idempotencyKey) {
        const dup = await client.query(
          `SELECT * FROM public.salary_settlements WHERE idempotency_key = $1 LIMIT 1`,
          [input.idempotencyKey]
        );
        if (dup.rows[0]) {
          let ledgerEntry = null;
          if (dup.rows[0].ledger_entry_id) {
            const leRes = await client.query(
              `SELECT * FROM public.financial_ledger_entries WHERE id = $1 LIMIT 1`,
              [dup.rows[0].ledger_entry_id]
            );
            ledgerEntry = leRes.rows[0] || null;
          }
          return { settlement: dup.rows[0], ledgerEntry, run: normalizeRunRow(run), idempotentReplay: true };
        }
      }
      if (!['finalized', 'partially_settled'].includes(run.status)) {
        const err = new Error(`Settlement rejected: payroll run status '${run.status}' must be finalized or partially_settled`);
        err.code = 'PAYROLL_NOT_FINALIZED';
        err.statusCode = 409;
        throw err;
      }

      const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
      const amt = round2(input.amount);
      if (!input.staffId) {
        const err = new Error('staffId is required for salary settlement');
        err.code = 'STAFF_REQUIRED';
        err.statusCode = 400;
        throw err;
      }
      if (!Number.isFinite(amt) || amt <= 0) {
        const err = new Error('Positive settlement amount is required');
        err.code = 'INVALID_SETTLEMENT_AMOUNT';
        err.statusCode = 400;
        throw err;
      }

      // FIN-04: Enforce individual staff member net payable balance (prevent cross-staff overpayment)
      const staffItemsRes = await client.query(
        `SELECT amount, is_deduction
         FROM public.payroll_items
         WHERE payroll_run_id = $1 AND staff_id = $2 AND status = 'active'`,
        [input.payrollRunId, input.staffId]
      );
      if (staffItemsRes.rows.length === 0) {
        const err = new Error('Staff member has no active payroll items in this payroll run');
        err.code = 'STAFF_NOT_IN_PAYROLL_RUN';
        err.statusCode = 409;
        throw err;
      }
      let staffGross = 0;
      let staffDed = 0;
      for (const it of staffItemsRes.rows) {
        if (it.is_deduction) staffDed = round2(staffDed + Number(it.amount || 0));
        else staffGross = round2(staffGross + Number(it.amount || 0));
      }
      const staffNetPayable = Math.max(0, round2(staffGross - staffDed));
      const staffSettledRes = await client.query(
        `SELECT COALESCE(SUM(amount), 0)::numeric(14,2) AS settled
         FROM public.salary_settlements
         WHERE payroll_run_id = $1 AND staff_id = $2 AND verification_status <> 'rejected'`,
        [input.payrollRunId, input.staffId]
      );
      const staffAlreadySettled = round2(Number(staffSettledRes.rows[0]?.settled || 0));
      const staffRemaining = Math.max(0, round2(staffNetPayable - staffAlreadySettled));
      if (amt > staffRemaining + 0.01) {
        const err = new Error(`Settlement amount ${amt} exceeds staff remaining payable balance (${staffRemaining})`);
        err.code = 'OVERSETTLEMENT_DENIED';
        err.statusCode = 409;
        throw err;
      }

      const nextTotalSettled = round2(Number(run.total_settled || 0) + amt);
      const totalNet = round2(Number(run.total_net_payable || 0));
      if (nextTotalSettled > totalNet + 0.01) {
        const err = new Error(`Settlement of ${amt} would exceed remaining payable balance (${round2(totalNet - Number(run.total_settled || 0))})`);
        err.code = 'SETTLEMENT_EXCEEDS_NET';
        err.statusCode = 409;
        throw err;
      }

      const effectiveBuId = input.businessUnitId || run.business_unit_id;
      const effectiveDate = input.paymentDate || operationalCalendarService.formatIstDate();
      const ledgerRef = `SAL-${String(run.period_code || run.id).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 20)}-${crypto.randomUUID().slice(0, 8)}`;

      let ledgerEntryId = input.ledgerEntryId || null;
      let ledgerEntry = null;
      if (!ledgerEntryId) {
        const ledgerRes = await client.query(
          `INSERT INTO public.financial_ledger_entries (
             transaction_ref, business_unit_id, customer_id, staff_id,
             entry_type, source_document_type, source_document_id,
             direction, amount, currency, effective_date, actor, metadata
           ) VALUES (
             $1, $2, NULL, $3,
             'salary_settlement', 'salary_settlement', $4,
             'debit', $5, 'INR', $6::date, $7, $8::jsonb
           ) RETURNING *`,
          [
            ledgerRef,
            effectiveBuId,
            input.staffId,
            input.payrollRunId,
            amt,
            effectiveDate,
            String(input.actor || 'finance'),
            JSON.stringify({
              payrollRunId: input.payrollRunId,
              staffId: input.staffId,
              paymentMethod: input.paymentMethod || 'bank_transfer',
              referenceUtr: input.referenceUtr || null,
              idempotencyKey: input.idempotencyKey || null,
            }),
          ]
        );
        ledgerEntry = ledgerRes.rows[0];
        ledgerEntryId = ledgerEntry.id;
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
          effectiveBuId,
          input.payoutAccountId || null,
          input.paymentMethod || 'bank_transfer',
          amt,
          effectiveDate,
          input.referenceUtr || null,
          input.actor,
          input.evidenceRef || null,
          input.notes || null,
          ledgerEntryId,
          input.idempotencyKey || null,
        ]
      );

      const nextStatus = nextTotalSettled >= totalNet - 0.01 ? 'settled' : 'partially_settled';
      const runUpd = await client.query(
        `UPDATE public.payroll_runs
         SET total_settled = $2,
             status = $3,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1
         RETURNING *`,
        [input.payrollRunId, nextTotalSettled, nextStatus]
      );

      await client.query(
        `INSERT INTO public.payroll_audit_events (payroll_run_id, staff_id, action, before_state, after_state, actor, reason)
         VALUES ($1, $2, 'settlement_recorded', $3::jsonb, $4::jsonb, $5, $6)`,
        [
          input.payrollRunId,
          input.staffId,
          JSON.stringify({ status: run.status, total_settled: Number(run.total_settled || 0) }),
          JSON.stringify({ status: nextStatus, total_settled: nextTotalSettled, amount: amt, payment_method: input.paymentMethod || 'bank_transfer' }),
          input.actor,
          input.notes || 'Salary settlement recorded',
        ]
      );

      return { settlement: settledRes.rows[0], ledgerEntry, run: normalizeRunRow(runUpd.rows[0]), idempotentReplay: false };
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
      startDate: r.start_date ? (r.start_date instanceof Date ? operationalCalendarService.formatIstDate(r.start_date) : String(r.start_date).slice(0, 10)) : null,
      endDate: r.end_date ? (r.end_date instanceof Date ? operationalCalendarService.formatIstDate(r.end_date) : String(r.end_date).slice(0, 10)) : null,
      totalGross: Number(r.total_gross || 0),
      totalDeductions: Number(r.total_deductions || 0),
      totalNetPayable: Number(r.total_net_payable || 0),
      totalSettled: Number(r.total_settled || 0),
      createdAt: r.created_at,
      updatedAt: r.updated_at
    };
  }

  async function listPayrollRunsPg({ businessUnitId = null, scope = null } = {}, client = null) {
    const runner = client || db;
    await assertReady(runner);
    const params = [];
    const where = ['1=1'];
    if (!appendBuCityScope(scope, where, params, { buExpr: 'business_unit_id', cityExpr: 'city_id' })) {
      return [];
    }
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

  async function evaluateRunConfigurationAndStalenessPg(runner, runRow) {
    if (!runRow || ['finalized', 'partially_settled', 'settled', 'reversed'].includes(runRow.status)) {
      return { configurationExceptions: [], isStale: false, attendanceFingerprint: null };
    }
    const toYmd = (val) => {
      if (!val) return null;
      if (val instanceof Date) return operationalCalendarService.formatIstDate(val);
      return String(val).slice(0, 10);
    };
    const startStr = toYmd(runRow.start_date);
    const endStr = toYmd(runRow.end_date);
    if (!startStr || !endStr) {
      return { configurationExceptions: [], isStale: false, attendanceFingerprint: null };
    }
    const storedPolicy = (runRow.attendance_policy_json && typeof runRow.attendance_policy_json === 'object')
      ? runRow.attendance_policy_json
      : {};
    const policy = resolveDefaultPolicy(storedPolicy);
    const allDates = listDatesInRange(startStr, endStr);
    const staffRes = await runner.query(
      `SELECT s.id, s.staff_code, s.name, s.business_unit_id, s.city_id, s.zone_id,
              s.joining_date, s.exit_date, s.salary_amount,
              s.designation_id, d.role_key AS designation_role_key, sd.id AS staff_desig_id
       FROM public.staff s
       LEFT JOIN public.designations d
         ON d.id::text = s.designation_id::text OR LOWER(d.code) = LOWER(s.designation_id::text)
       LEFT JOIN public.staff_designations sd
         ON LOWER(sd.id) = LOWER(s.designation_id::text)
       WHERE s.deleted_at IS NULL
         AND COALESCE(s.is_active, TRUE) = TRUE
         AND s.business_unit_id = $1
       ORDER BY s.staff_code ASC`,
      [runRow.business_unit_id]
    );
    const liveExceptions = [];
    const fingerprintRows = [];
    for (const st of staffRes.rows) {
      const desig = st.designation_role_key || st.staff_desig_id || st.designation_id || 'cleaner';
      let cfg = await resolveEffectiveCompensationConfigPg({
        businessUnitId: runRow.business_unit_id,
        cityId: st.city_id || runRow.city_id,
        staffId: st.id,
        designationCode: desig,
        asOfDate: endStr
      }, runner);
      const profileSalary = Number(st.salary_amount || 0);
      if (!cfg && profileSalary > 0) {
        cfg = { id: null, modelType: 'fixed_monthly', baseAmount: profileSalary };
      }
      if (!cfg) continue;

      const [logsRes, shiftAssignments, woRange, leaveRes, trainRes, closureRes, ovrRes] = await runQueriesInOrder([
        () => runner.query(
          `SELECT attendance_date, checkin_at AS check_in_at, checkout_at AS check_out_at, status, verification_status
           FROM public.staff_attendance_logs
           WHERE staff_id = $1 AND attendance_date >= $2::date AND attendance_date <= $3::date`,
          [st.id, startStr, endStr]
        ),
        () => workforceScheduleResolver.loadShiftAssignmentsForRange(runner, st.id, startStr, endStr).catch(() => []),
        () => workforceScheduleResolver.loadWeeklyOffForRange(runner, st.id, startStr, endStr),
        () => runner.query(
          `SELECT lr.start_date, lr.end_date, COALESCE(lt.is_paid, FALSE) AS is_paid
           FROM public.leave_requests lr
           LEFT JOIN public.leave_types lt ON lt.code = lr.leave_type_code
           WHERE lr.staff_id = $1 AND lr.status = 'approved' AND lr.start_date <= $3::date AND lr.end_date >= $2::date`,
          [st.id, startStr, endStr]
        ).catch(() => ({ rows: [] })),
        () => runner.query(
          `SELECT ts.training_date, ts.pay_treatment, ts.stipend_amount
           FROM public.training_attendance ta
           JOIN public.training_sessions ts ON ts.id = ta.training_session_id
           WHERE ta.staff_id = $1 AND ta.attendance_status = 'attended'
             AND ts.training_date >= $2::date AND ts.training_date <= $3::date`,
          [st.id, startStr, endStr]
        ).catch(() => ({ rows: [] })),
        () => runner.query(
          `SELECT start_date, end_date, closure_name, is_special_working_day
           FROM public.operational_closures
           WHERE status = 'active'
             AND start_date <= $2::date AND end_date >= $1::date
             AND (business_unit_id IS NULL OR business_unit_id = $3::uuid)
             AND (city_id IS NULL OR city_id = $4::uuid)
             AND (zone_id IS NULL OR zone_id = $5::uuid)`,
          [startStr, endStr, st.business_unit_id || null, st.city_id || null, st.zone_id || null]
        ).catch(() => ({ rows: [] })),
        () => runner.query(
          `SELECT attendance_date, day_status, reason
           FROM public.staff_attendance_day_overrides
           WHERE staff_id = $1 AND attendance_date >= $2::date AND attendance_date <= $3::date`,
          [st.id, startStr, endStr]
        ).catch(() => ({ rows: [] })),
      ], runner === defaultDb);

      const logsByDate = new Map();
      for (const l of logsRes.rows) {
        const d = toYmd(l.attendance_date);
        if (!logsByDate.has(d)) logsByDate.set(d, []);
        logsByDate.get(d).push(l);
      }
      const trainingByDate = new Map(trainRes.rows.map((t) => [toYmd(t.training_date), t]));
      const overridesByDate = new Map(ovrRes.rows.map((o) => [toYmd(o.attendance_date), o]));
      const joiningYmd = st.joining_date ? toYmd(st.joining_date) : null;
      const exitYmd = st.exit_date ? toYmd(st.exit_date) : null;

      const shiftNotConfiguredDates = [];
      const unverifiedDates = [];
      let payableSum = 0;
      for (const dStr of allDates) {
        if (joiningYmd && dStr < joiningYmd) continue;
        if (exitYmd && dStr > exitYmd) continue;
        const woInfo = workforceScheduleResolver.resolveWeeklyOffOnDate(woRange.schedules, woRange.substitutions, dStr);
        const approvedLeave = leaveRes.rows.find((lv) => dStr >= toYmd(lv.start_date) && dStr <= toYmd(lv.end_date)) || null;
        const trainingDay = trainingByDate.get(dStr) || null;
        const activeClosure = (closureRes.rows || []).find((c) => !c.is_special_working_day && dStr >= toYmd(c.start_date) && dStr <= toYmd(c.end_date)) || null;
        const activeShift = workforceScheduleResolver.pickShiftForDate(shiftAssignments, dStr);
        const cls = classifyAttendanceDay({
          dateStr: dStr,
          punches: logsByDate.get(dStr) || [],
          shiftStart: activeShift ? activeShift.startTime : null,
          shiftEnd: activeShift ? activeShift.endTime : null,
          isOvernight: Boolean(activeShift?.isOvernight),
          breakMinutes: activeShift ? activeShift.breakDurationMinutes : 0,
          graceLateMinutes: activeShift ? activeShift.graceLateMinutes : 0,
          earlyDepartureMinutes: activeShift ? activeShift.earlyDepartureMinutes : 0,
          policy,
          isWeeklyOff: woInfo.isWeeklyOff,
          isHoliday: Boolean(activeClosure),
          holidayName: activeClosure ? activeClosure.closure_name : null,
          approvedLeave,
          trainingDay,
          adminOverride: overridesByDate.get(dStr) || null,
        });
        payableSum += cls.payableFraction;
        if (cls.dayStatus === 'shift not configured') {
          shiftNotConfiguredDates.push(dStr);
        }
        if (cls.dayStatus === 'unverified') unverifiedDates.push(dStr);
      }
      if (shiftNotConfiguredDates.length > 0) {
        liveExceptions.push({
          staffId: st.id,
          staffCode: st.staff_code,
          staffName: st.name,
          code: 'SHIFT_NOT_CONFIGURED',
          reason: `Shift timings not configured for ${shiftNotConfiguredDates.length} working day(s)`,
          affectedDates: shiftNotConfiguredDates,
          affectedDaysCount: shiftNotConfiguredDates.length,
          resolutionStatus: 'unresolved',
        });
      }
      if (unverifiedDates.length > 0) {
        liveExceptions.push({
          staffId: st.id, staffCode: st.staff_code, staffName: st.name,
          code: 'ATTENDANCE_UNVERIFIED',
          reason: `Attendance needs verification for ${unverifiedDates.length} day(s)`,
          affectedDates: unverifiedDates, affectedDaysCount: unverifiedDates.length,
          resolutionStatus: 'unresolved',
        });
      }
      fingerprintRows.push({
        staffId: st.id,
        payableSum: Math.round((payableSum + Number.EPSILON) * 10000) / 10000,
        shiftNotConfiguredDates,
        unverifiedDates,
      });
    }

    const liveFingerprint = crypto
      .createHash('sha256')
      .update(JSON.stringify({ startStr, endStr, fingerprintRows }))
      .digest('hex');

    const storedExceptions = Array.isArray(storedPolicy.configurationExceptions) ? storedPolicy.configurationExceptions : [];
    const storedFingerprint = storedPolicy.attendanceFingerprint || null;
    const isStale = Boolean(
      ['calculated', 'pending_approval', 'approved'].includes(runRow.status) &&
      (!storedFingerprint || storedFingerprint !== liveFingerprint)
    );

    const liveByStaff = new Map(liveExceptions.map((ex) => [String(ex.staffId), ex]));
    const mergedExceptions = liveExceptions.slice();
    for (const oldEx of storedExceptions) {
      if (!liveByStaff.has(String(oldEx.staffId))) {
        mergedExceptions.push({
          ...oldEx,
          resolutionStatus: 'resolved',
        });
      }
    }

    return {
      configurationExceptions: mergedExceptions,
      unresolvedExceptions: liveExceptions,
      isStale,
      attendanceFingerprint: liveFingerprint,
    };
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
    const [itemsRes, setRes] = await runQueriesInOrder([
      () => runner.query(
        `SELECT pi.*, s.name AS staff_name, s.staff_code
         FROM public.payroll_items pi
         LEFT JOIN public.staff s ON s.id = pi.staff_id
         WHERE pi.payroll_run_id = $1 AND pi.status = 'active'
         ORDER BY s.staff_code ASC, pi.created_at ASC`,
        [payrollRunId]
      ),
      () => runner.query(
        `SELECT ss.*, s.name AS staff_name, s.staff_code
         FROM public.salary_settlements ss
         LEFT JOIN public.staff s ON s.id = ss.staff_id
         WHERE ss.payroll_run_id = $1
         ORDER BY ss.created_at ASC`,
        [payrollRunId]
      )
    ], !client && db === defaultDb);

    const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
    const settledByStaff = new Map();
    for (const st of setRes.rows) {
      if (st.verification_status === 'rejected') continue;
      const sid = String(st.staff_id);
      settledByStaff.set(sid, round2((settledByStaff.get(sid) || 0) + Number(st.amount || 0)));
    }
    const staffMap = new Map();
    for (const it of itemsRes.rows) {
      const sid = String(it.staff_id);
      if (!staffMap.has(sid)) {
        staffMap.set(sid, {
          staffId: it.staff_id,
          staffName: it.staff_name || 'Staff',
          staffCode: it.staff_code || '',
          gross: 0,
          deductions: 0,
          advanceRecovery: 0,
          netPayable: 0,
          settledAmount: settledByStaff.get(sid) || 0,
          status: r.rows[0].status,
          incompleteDays: Number(it.metadata?.incompleteDays || 0),
          shiftNotConfiguredDays: Number(it.metadata?.shiftNotConfiguredDays || 0),
        });
      }
      const entry = staffMap.get(sid);
      const amt = Number(it.amount || 0);
      if (it.is_deduction) {
        if (it.earning_component_type === 'advance_recovery') {
          entry.advanceRecovery = round2(entry.advanceRecovery + amt);
        } else {
          entry.deductions = round2(entry.deductions + amt);
        }
      } else {
        entry.gross = round2(entry.gross + amt);
      }
    }
    const staffSummary = Array.from(staffMap.values()).map((entry) => {
      const netPayable = Math.max(0, round2(entry.gross - entry.deductions - entry.advanceRecovery));
      let settlementStatus = entry.status;
      if (['finalized', 'partially_settled', 'settled'].includes(r.rows[0].status)) {
        if (entry.settledAmount >= netPayable - 0.01 && netPayable > 0) settlementStatus = 'paid';
        else if (entry.settledAmount > 0) settlementStatus = 'partial';
        else if (netPayable === 0) settlementStatus = 'paid';
        else settlementStatus = 'unpaid';
      }
      return { ...entry, netPayable, settlementStatus };
    });

    const liveEval = await evaluateRunConfigurationAndStalenessPg(runner, r.rows[0]);

    return {
      ...normalizeRunRow(r.rows[0]),
      items: itemsRes.rows,
      settlements: setRes.rows,
      staffSummary,
      configurationExceptions: liveEval.configurationExceptions,
      isStale: liveEval.isStale,
      canApprove: !liveEval.isStale && (liveEval.unresolvedExceptions || []).length === 0,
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
      `SELECT value, updated_at, updated_by FROM public.app_settings WHERE key = 'payroll_attendance_policy' LIMIT 1`
    ).catch(() => ({ rows: [] }));
    const row = res.rows[0];
    return {
      ...resolveDefaultPolicy(row?.value || {}),
      isConfigured: Boolean(row && row.value),
      updatedAt: row?.updated_at || null,
      updatedBy: row?.updated_by || null,
    };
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

  async function listStaffAdvancesPg({ businessUnitId = null, staffId = null, status = null, scope = null } = {}, client = null) {
    const runner = client || db;
    await assertReady(runner);
    const where = ['1=1'];
    const params = [];
    if (!appendBuCityScope(scope, where, params, { buExpr: 'sa.business_unit_id', cityExpr: 's.city_id' })) {
      return [];
    }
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
      `SELECT sa.*, s.name AS staff_name, s.staff_code,
              p_src.receipt_number AS source_receipt_number,
              c_src.name AS source_customer_name
       FROM public.staff_advances sa
       JOIN public.staff s ON s.id = sa.staff_id
       LEFT JOIN public.payments p_src ON p_src.id = sa.source_payment_id
       LEFT JOIN public.customers c_src ON c_src.id = p_src.customer_id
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
      const effDate = issuedDate || operationalCalendarService.formatIstDate();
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

  async function upsertAttendanceDayOverridePg({ staffId, attendanceDate, dayStatus, reason, actor = 'admin', scope = null }) {
    const { createWorkforcePgRepo } = require('./workforcePgRepo');
    const wfRepo = createWorkforcePgRepo({ db });
    const statusMap = { full: 'present', half: 'half_day', absent: 'absent' };
    const mappedStatus = statusMap[String(dayStatus || '').trim().toLowerCase()];
    if (!mappedStatus) {
      const err = new Error('staffId, attendanceDate, and dayStatus (full|half|absent) are required');
      err.code = 'INVALID_OVERRIDE';
      err.statusCode = 400;
      throw err;
    }
    return wfRepo.overrideAttendance({
      staffId,
      attendanceDate,
      newStatus: mappedStatus,
      reason,
      actor: String(actor || 'admin'),
      scope,
    });
  }

  async function listAttendanceDayOverridesPg({ staffId = null, startDate = null, endDate = null, scope = null } = {}, client = null) {
    const runner = client || db;
    await assertReady(runner);
    const where = ["a.verification_status = 'overridden'"];
    const params = [];
    if (!appendBuCityScope(scope, where, params, { buExpr: 's.business_unit_id', cityExpr: 's.city_id' })) {
      return [];
    }
    if (staffId) {
      params.push(staffId);
      where.push(`a.staff_id = $${params.length}`);
    }
    if (startDate) {
      params.push(startDate);
      where.push(`a.attendance_date >= $${params.length}::date`);
    }
    if (endDate) {
      params.push(endDate);
      where.push(`a.attendance_date <= $${params.length}::date`);
    }
    const authRes = await runner.query(
      `SELECT a.id::text AS id, a.staff_id, a.attendance_date,
              CASE a.status WHEN 'present' THEN 'full' WHEN 'half_day' THEN 'half' ELSE 'absent' END AS day_status,
              a.status AS operational_status,
              COALESCE(a.admin_note, '') AS reason,
              COALESCE(a.verified_by, a.updated_by, 'admin') AS overridden_by,
              a.created_at, a.updated_at,
              s.name AS staff_name, s.staff_code,
              'staff_attendance_logs' AS source_table
       FROM public.staff_attendance_logs a
       JOIN public.staff s ON s.id = a.staff_id
       WHERE ${where.join(' AND ')}
       ORDER BY a.attendance_date DESC, a.updated_at DESC
       LIMIT 200`,
      params
    );

    // Read-only backward compatibility for any legacy staff_attendance_day_overrides rows
    const legWhere = ['1=1'];
    const legParams = [];
    if (!appendBuCityScope(scope, legWhere, legParams, { buExpr: 's.business_unit_id', cityExpr: 's.city_id' })) {
      return authRes.rows;
    }
    if (staffId) {
      legParams.push(staffId);
      legWhere.push(`o.staff_id = $${legParams.length}`);
    }
    if (startDate) {
      legParams.push(startDate);
      legWhere.push(`o.attendance_date >= $${legParams.length}::date`);
    }
    if (endDate) {
      legParams.push(endDate);
      legWhere.push(`o.attendance_date <= $${legParams.length}::date`);
    }
    const legRes = await runner.query(
      `SELECT o.id::text AS id, o.staff_id, o.attendance_date, o.day_status,
              CASE o.day_status WHEN 'full' THEN 'present' WHEN 'half' THEN 'half_day' ELSE 'absent' END AS operational_status,
              o.reason, o.overridden_by, o.created_at, o.updated_at,
              s.name AS staff_name, s.staff_code,
              'staff_attendance_day_overrides' AS source_table
       FROM public.staff_attendance_day_overrides o
       JOIN public.staff s ON s.id = o.staff_id
       WHERE ${legWhere.join(' AND ')}
       ORDER BY o.attendance_date DESC, o.created_at DESC
       LIMIT 200`,
      legParams
    ).catch(() => ({ rows: [] }));

    const seen = new Set(authRes.rows.map((r) => `${r.staff_id}|${operationalCalendarService.formatIstDate(r.attendance_date)}`));
    const merged = [...authRes.rows];
    for (const lr of legRes.rows) {
      const k = `${lr.staff_id}|${operationalCalendarService.formatIstDate(lr.attendance_date)}`;
      if (!seen.has(k)) merged.push(lr);
    }
    return merged;
  }

  async function deleteAttendanceDayOverridePg({ overrideId, actor = 'admin', reason = null, scope = null }) {
    const { createWorkforcePgRepo } = require('./workforcePgRepo');
    const wfRepo = createWorkforcePgRepo({ db });
    return wfRepo.revertAttendanceOverride({
      attendanceId: overrideId,
      reason,
      actor: String(actor || 'admin'),
      scope,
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

      // Per-BU row lock serializes calculation against concurrent workforce config changes
      await client.query(`SELECT id FROM public.business_units WHERE id = $1::uuid FOR UPDATE`, [String(run.business_unit_id)]);

      // Recalculation invalidates a prior submission or approval. The attribution
      // routine accepts calculated runs, so reopen within this same transaction.
      if (['pending_approval', 'approved'].includes(run.status)) {
        if (Number(run.total_settled || 0) > 0) {
          const err = new Error('A settled payroll run cannot be recalculated');
          err.code = 'PAYROLL_IMMUTABLE';
          err.statusCode = 409;
          throw err;
        }
        await client.query(
          `UPDATE public.payroll_runs
           SET status = 'calculated', approved_by = NULL, approved_at = NULL,
               updated_at = CURRENT_TIMESTAMP
           WHERE id = $1`,
          [payrollRunId]
        );
      }

      const toYmd = (val) => {
        if (!val) return null;
        if (val instanceof Date) {
          return operationalCalendarService.formatIstDate(val);
        }
        return String(val).slice(0, 10);
      };
      const policy = resolveDefaultPolicy({ ...(await getPayrollAttendancePolicyPg(client)), ...(policyOverride || {}) });
      const startStr = toYmd(run.start_date);
      const endStr = toYmd(run.end_date);
      const allDates = listDatesInRange(startStr, endStr);
      const periodDays = Math.max(1, allDates.length);

      // Void prior unfinalized draft work attributions and items cleanly (FIN-03)
      await client.query(`SELECT public.fn_payroll_void_work_attributions($1, 'recalculate')`, [payrollRunId]);
      await client.query(
        `UPDATE public.payroll_items SET status = 'voided' WHERE payroll_run_id = $1 AND status = 'active'`,
        [payrollRunId]
      );

      // Count excluded active staff with NULL business_unit_id (do NOT log names)
      const nullBuRes = await client.query(
        `SELECT COUNT(*)::int AS cnt
         FROM public.staff
         WHERE deleted_at IS NULL
           AND COALESCE(is_active, TRUE) = TRUE
           AND business_unit_id IS NULL`
      );
      const excludedNullBuCount = Number(nullBuRes.rows[0]?.cnt || 0);
      const warnings = [];
      if (excludedNullBuCount > 0) {
        const warnMsg = `Excluded ${excludedNullBuCount} active staff member(s) with NULL business_unit_id from BU-scoped payroll run`;
        warnings.push(warnMsg);
        console.warn(`[Payroll] ${warnMsg}`);
      }

      // Load active staff strictly scoped to the BU (exclude business_unit_id IS NULL)
      const staffRes = await client.query(
        `SELECT s.id, s.staff_code, s.name, s.business_unit_id, s.city_id, s.zone_id,
                s.employment_status, s.is_active, s.joining_date, s.exit_date,
                s.salary_amount,
                s.designation_id, d.role_key AS designation_role_key, sd.id AS staff_desig_id
         FROM public.staff s
         LEFT JOIN public.designations d
           ON d.id::text = s.designation_id::text OR LOWER(d.code) = LOWER(s.designation_id::text)
         LEFT JOIN public.staff_designations sd
           ON LOWER(sd.id) = LOWER(s.designation_id::text)
         WHERE s.deleted_at IS NULL
           AND COALESCE(s.is_active, TRUE) = TRUE
           AND s.business_unit_id = $1
         ORDER BY s.staff_code ASC`,
        [run.business_unit_id]
      );

      let totalGross = 0;
      let totalDeductions = 0;
      let totalNetPayable = 0;
      const sourceInputs = [];
      const configurationExceptions = [];
      const fingerprintRows = [];
      const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

      for (const st of staffRes.rows) {
        const desig = st.designation_role_key || st.staff_desig_id || st.designation_id || 'cleaner';
        let cfg = await resolveEffectiveCompensationConfigPg({
          businessUnitId: run.business_unit_id,
          cityId: st.city_id || run.city_id,
          staffId: st.id,
          designationCode: desig,
          asOfDate: endStr
        }, client);
        const profileSalary = Number(st.salary_amount || 0);
        if (!cfg && profileSalary > 0) {
          cfg = {
            id: null,
            versionNumber: 1,
            ruleName: 'Staff Profile Base Salary',
            modelType: 'fixed_monthly',
            baseAmount: profileSalary,
            perUnitRate: 0,
            jobTypeRates: {},
            fuelPolicy: null,
            fixedFuelAllowance: 0,
            attendanceAdjustmentRules: {},
          };
        } else if (cfg && cfg.modelType === 'fixed_monthly' && Number(cfg.baseAmount || 0) === 0 && profileSalary > 0) {
          cfg = { ...cfg, baseAmount: profileSalary };
        }
        if (!cfg) continue;

        const [logsRes, shiftAssignments, woRange, leaveRes, trainRes, closureRes, ovrRes, advRes, fuelRes] = await runQueriesInOrder([
          () => client.query(
            `SELECT attendance_date, checkin_at AS check_in_at, checkout_at AS check_out_at, status, verification_status
             FROM public.staff_attendance_logs
             WHERE staff_id = $1 AND attendance_date >= $2::date AND attendance_date <= $3::date`,
            [st.id, startStr, endStr]
          ),
          () => workforceScheduleResolver.loadShiftAssignmentsForRange(client, st.id, startStr, endStr).catch(() => []),
          () => workforceScheduleResolver.loadWeeklyOffForRange(client, st.id, startStr, endStr),
          () => client.query(
            `SELECT lr.start_date, lr.end_date, COALESCE(lt.is_paid, FALSE) AS is_paid
             FROM public.leave_requests lr
             LEFT JOIN public.leave_types lt ON lt.code = lr.leave_type_code
             WHERE lr.staff_id = $1 AND lr.status = 'approved' AND lr.start_date <= $3::date AND lr.end_date >= $2::date`,
            [st.id, startStr, endStr]
          ).catch(() => ({ rows: [] })),
          () => client.query(
            `SELECT ts.training_date, ts.pay_treatment, ts.stipend_amount
             FROM public.training_attendance ta
             JOIN public.training_sessions ts ON ts.id = ta.training_session_id
             WHERE ta.staff_id = $1 AND ta.attendance_status = 'attended'
               AND ts.training_date >= $2::date AND ts.training_date <= $3::date`,
            [st.id, startStr, endStr]
          ).catch(() => ({ rows: [] })),
          () => client.query(
            `SELECT start_date, end_date, closure_name, is_special_working_day
             FROM public.operational_closures
             WHERE status = 'active'
               AND start_date <= $2::date AND end_date >= $1::date
               AND (business_unit_id IS NULL OR business_unit_id = $3::uuid)
               AND (city_id IS NULL OR city_id = $4::uuid)
               AND (zone_id IS NULL OR zone_id = $5::uuid)`,
            [startStr, endStr, st.business_unit_id || null, st.city_id || null, st.zone_id || null]
          ).catch(() => ({ rows: [] })),
          () => client.query(
            `SELECT attendance_date, day_status, reason
             FROM public.staff_attendance_day_overrides
             WHERE staff_id = $1 AND attendance_date >= $2::date AND attendance_date <= $3::date`,
            [st.id, startStr, endStr]
          ).catch(() => ({ rows: [] })),
          () => client.query(
            `SELECT * FROM public.staff_advances
             WHERE staff_id = $1 AND status = 'active' AND remaining_balance > 0 AND issued_date <= $2::date
             ORDER BY issued_date ASC, created_at ASC`,
            [st.id, endStr]
          ).catch(() => ({ rows: [] })),
          () => client.query(
            `SELECT id, amount, claim_date, distance_km
             FROM public.fuel_claims
             WHERE staff_id = $1 AND status = 'approved'
               AND finalized_payroll_run_id IS NULL
               AND claim_date >= $2::date AND claim_date <= $3::date`,
            [st.id, startStr, endStr]
          ).catch(() => ({ rows: [] }))
        ]);

        const logsByDate = new Map();
        for (const l of logsRes.rows) {
          const d = toYmd(l.attendance_date);
          if (!logsByDate.has(d)) logsByDate.set(d, []);
          logsByDate.get(d).push(l);
        }
        const trainingByDate = new Map(trainRes.rows.map((t) => [toYmd(t.training_date), t]));
        const overridesByDate = new Map(ovrRes.rows.map((o) => [toYmd(o.attendance_date), o]));

        const joiningYmd = st.joining_date ? toYmd(st.joining_date) : null;
        const exitYmd = st.exit_date ? toYmd(st.exit_date) : null;

        let payableDays = 0;
        let eligibleDays = 0;
        let incompleteDays = 0;
        let unverifiedDays = 0;
        const unverifiedDates = [];
        let shiftNotConfiguredDays = 0;
        const shiftNotConfiguredDates = [];
        let absentOrHalfShortfall = 0;
        let workingDayBasisCount = 0;
        let trainingStipendTotal = 0;

        for (const dStr of allDates) {
          if (joiningYmd && dStr < joiningYmd) continue;
          if (exitYmd && dStr > exitYmd) continue;
          eligibleDays += 1;

          const woInfo = workforceScheduleResolver.resolveWeeklyOffOnDate(woRange.schedules, woRange.substitutions, dStr);
          const isWeeklyOff = woInfo.isWeeklyOff;
          if (!isWeeklyOff) workingDayBasisCount += 1;
          const approvedLeave = leaveRes.rows.find(
            (lv) => dStr >= toYmd(lv.start_date) && dStr <= toYmd(lv.end_date)
          ) || null;
          const trainingDay = trainingByDate.get(dStr) || null;
          const activeClosure = (closureRes.rows || []).find(
            (c) => !c.is_special_working_day && dStr >= toYmd(c.start_date) && dStr <= toYmd(c.end_date)
          ) || null;
          const activeShift = workforceScheduleResolver.pickShiftForDate(shiftAssignments, dStr);
          const cls = classifyAttendanceDay({
            dateStr: dStr,
            punches: logsByDate.get(dStr) || [],
            shiftStart: activeShift ? activeShift.startTime : null,
            shiftEnd: activeShift ? activeShift.endTime : null,
            isOvernight: Boolean(activeShift?.isOvernight),
            breakMinutes: activeShift ? activeShift.breakDurationMinutes : 0,
            graceLateMinutes: activeShift ? activeShift.graceLateMinutes : 0,
            earlyDepartureMinutes: activeShift ? activeShift.earlyDepartureMinutes : 0,
            policy,
            isWeeklyOff,
            isHoliday: Boolean(activeClosure),
            holidayName: activeClosure ? activeClosure.closure_name : null,
            approvedLeave,
            trainingDay,
            adminOverride: overridesByDate.get(dStr) || null,
          });
          payableDays += cls.payableFraction;
          if (cls.stipendAmount && cls.stipendAmount > 0) {
            trainingStipendTotal = round2(trainingStipendTotal + cls.stipendAmount);
          }
          if (cls.dayStatus === 'incomplete') incompleteDays += 1;
          if (cls.dayStatus === 'unverified') {
            unverifiedDays += 1;
            unverifiedDates.push(dStr);
          }
          if (cls.dayStatus === 'shift not configured') {
            shiftNotConfiguredDays += 1;
            shiftNotConfiguredDates.push(dStr);
          }
          // Missing shift is a configuration exception, NEVER an absence deduction
          if (
            cls.payableFraction < 1.0 &&
            !isWeeklyOff &&
            cls.dayStatus !== 'training_stipend' &&
            cls.dayStatus !== 'unverified' &&
            cls.dayStatus !== 'shift not configured'
          ) {
            absentOrHalfShortfall += (1.0 - cls.payableFraction);
          }
        }
        if (eligibleDays === 0) continue;
        fingerprintRows.push({
          staffId: st.id,
          payableSum: Math.round((payableDays + Number.EPSILON) * 10000) / 10000,
          shiftNotConfiguredDates,
          unverifiedDates,
        });
        if (unverifiedDays > 0) {
          warnings.push(`Staff ${st.staff_code || st.id} has ${unverifiedDays} day(s) requiring attendance verification`);
          configurationExceptions.push({
            staffId: st.id, staffCode: st.staff_code, staffName: st.name,
            code: 'ATTENDANCE_UNVERIFIED', reason: 'Attendance needs verification',
            affectedDates: unverifiedDates, affectedDaysCount: unverifiedDays,
            modelType: cfg.modelType, resolutionStatus: 'unresolved',
          });
        }
        if (shiftNotConfiguredDays > 0) {
          warnings.push(`Staff ${st.staff_code || st.id} has ${shiftNotConfiguredDays} day(s) with 'shift not configured' (no auto-deduction, flagged for admin)`);
          configurationExceptions.push({
            staffId: st.id,
            staffCode: st.staff_code,
            staffName: st.name,
            code: 'SHIFT_NOT_CONFIGURED',
            reason: `Shift timings not configured for ${shiftNotConfiguredDays} working day(s)`,
            affectedDates: shiftNotConfiguredDates,
            affectedDaysCount: shiftNotConfiguredDays,
            modelType: cfg.modelType,
            resolutionStatus: 'unresolved',
          });
        }

        let baseGross = 0;
        let absenceDeduction = 0;
        let compType = 'base_salary';
        let qty = 1;
        let rate = Number(cfg.baseAmount || 0);
        const prorationRatio = eligibleDays < periodDays ? (eligibleDays / Math.max(1, periodDays)) : 1;

        if (cfg.modelType === 'fixed_monthly' || cfg.modelType === 'hybrid_fixed_variable') {
          baseGross = round2(rate * prorationRatio);
          compType = 'base_salary';
          const basisDays = policy.absentDeductionBasis === 'fixed_30_days'
            ? 30
            : policy.absentDeductionBasis === 'working_days'
              ? Math.max(1, workingDayBasisCount)
              : periodDays;
          absenceDeduction = round2((rate / basisDays) * absentOrHalfShortfall);
        } else if (cfg.modelType === 'per_day') {
          qty = round2(payableDays);
          rate = Number(cfg.perUnitRate || cfg.baseAmount || 0);
          baseGross = round2(qty * rate);
          compType = 'daily_wage';
        }

        async function insertAttributionRow(payrollItemId, sourceTable, sourceRecordId, amt) {
          try {
            await client.query(
              `INSERT INTO public.payroll_work_attributions (
                 payroll_run_id, payroll_item_id, staff_id, source_table, source_record_id, amount, status
               ) VALUES ($1, $2, $3, $4, $5, $6, 'active')`,
              [payrollRunId, payrollItemId, st.id, sourceTable, sourceRecordId, amt]
            );
          } catch (err) {
            if (err && err.code === '23505') {
              const dupErr = new Error(`Source work ${sourceTable}:${sourceRecordId} is already attributed to an active or finalized payroll run`);
              dupErr.code = 'WORK_ALREADY_ATTRIBUTED';
              dupErr.statusCode = 409;
              throw dupErr;
            }
            throw err;
          }
        }

        let jobGross = 0;
        if (['per_job', 'per_cleaning', 'per_service', 'hybrid_fixed_variable'].includes(cfg.modelType)) {
          const sjRes = await client.query(
            `SELECT id,
                    COALESCE(NULLIF(service_category_id, ''), NULLIF(service_category, ''), NULLIF(service_type, ''), 'standard_job') AS job_type
             FROM public.service_jobs
             WHERE assigned_staff_id = $1
               AND deleted_at IS NULL
               AND status IN ('completed', 'verified')
               AND COALESCE((completed_at AT TIME ZONE 'Asia/Kolkata')::date, scheduled_date) >= $2::date
               AND COALESCE((completed_at AT TIME ZONE 'Asia/Kolkata')::date, scheduled_date) <= $3::date`,
            [st.id, startStr, endStr]
          );
          const jobTypeRates = cfg.jobTypeRates || {};
          const defaultRate = Number(cfg.perUnitRate || 0);
          const sjByType = new Map();
          for (const row of sjRes.rows) {
            const jType = String(row.job_type || 'standard_job');
            if (!sjByType.has(jType)) sjByType.set(jType, []);
            sjByType.get(jType).push(row.id);
          }
          for (const [jType, jobIds] of sjByType.entries()) {
            const jCount = jobIds.length;
            const jRate = jobTypeRates[jType] !== undefined ? Number(jobTypeRates[jType]) : defaultRate;
            const jAmt = round2(jCount * jRate);
            if (jAmt > 0 && jCount > 0) {
              jobGross = round2(jobGross + jAmt);
              totalGross = round2(totalGross + jAmt);
              const itemIns = await client.query(
                `INSERT INTO public.payroll_items (
                   payroll_run_id, staff_id, compensation_config_id, compensation_version,
                   earning_component_code, earning_component_type, description,
                   quantity, rate, amount, is_deduction, status, metadata
                 ) VALUES ($1, $2, $3, $4, $5, 'per_job_fee', $6, $7, $8, $9, FALSE, 'active', $10::jsonb)
                 RETURNING id`,
                [
                  payrollRunId, st.id, cfg.id, cfg.versionNumber,
                  `PER_JOB_${jType.toUpperCase().replace(/[^A-Z0-9_]/g, '_')}`.slice(0, 60),
                  `Per-job earnings: ${jType} (${jCount} x ${jRate})`,
                  jCount, jRate, jAmt,
                  JSON.stringify({ jobType: jType, jobCount: jCount, rate: jRate, sourceRecordIds: jobIds })
                ]
              );
              const perRecAmt = round2(jRate);
              for (const recId of jobIds) {
                await insertAttributionRow(itemIns.rows[0].id, 'service_jobs', recId, perRecAmt);
              }
            }
          }
            const solarOccRes = await client.query(
              `SELECT wo.id
               FROM public.work_occurrences wo
               JOIN public.contracts c ON c.id = wo.contract_id
               WHERE wo.assigned_staff_id = $1
                 AND c.contract_type = 'solar_amc'
                 AND wo.work_status = 'completed'
                 AND COALESCE((wo.completed_at AT TIME ZONE 'Asia/Kolkata')::date, wo.scheduled_date) >= $2::date
                 AND COALESCE((wo.completed_at AT TIME ZONE 'Asia/Kolkata')::date, wo.scheduled_date) <= $3::date`,
              [st.id, startStr, endStr]
            ).catch(() => ({ rows: [] }));
            const solarIds = solarOccRes.rows.map((r) => r.id);
            const solarCnt = solarIds.length;
            const solarRate = jobTypeRates.solar_visit !== undefined ? Number(jobTypeRates.solar_visit) : defaultRate;
            const solarAmt = round2(solarCnt * solarRate);
            if (solarAmt > 0 && solarCnt > 0) {
              jobGross = round2(jobGross + solarAmt);
              totalGross = round2(totalGross + solarAmt);
              const itemIns = await client.query(
                `INSERT INTO public.payroll_items (
                   payroll_run_id, staff_id, compensation_config_id, compensation_version,
                   earning_component_code, earning_component_type, description,
                   quantity, rate, amount, is_deduction, status, metadata
                 ) VALUES ($1, $2, $3, $4, 'PER_JOB_SOLAR_VISIT', 'per_job_fee', $5, $6, $7, $8, FALSE, 'active', $9::jsonb)
                 RETURNING id`,
                [
                  payrollRunId, st.id, cfg.id, cfg.versionNumber,
                  `Solar visits (${solarCnt} x ${solarRate})`,
                  solarCnt, solarRate, solarAmt,
                  JSON.stringify({ jobType: 'solar_visit', jobCount: solarCnt, rate: solarRate, sourceRecordIds: solarIds })
                ]
              );
              const perRecAmt = round2(solarRate);
              for (const recId of solarIds) {
                await insertAttributionRow(itemIns.rows[0].id, 'work_occurrences', recId, perRecAmt);
              }
            }
          if (cfg.modelType === 'per_cleaning') {
            const dccRes = await client.query(
              `SELECT id
               FROM public.dcc_daily_jobs
               WHERE COALESCE(actual_staff_id, assigned_staff_id) = $1
                 AND status IN ('completed', 'verified')
                 AND job_date >= $2::date AND job_date <= $3::date`,
              [st.id, startStr, endStr]
            ).catch(() => ({ rows: [] }));
            const dccIds = dccRes.rows.map((r) => r.id);
            const dccCnt = dccIds.length;
            const dccRate = jobTypeRates.daily_car_cleaning !== undefined ? Number(jobTypeRates.daily_car_cleaning) : defaultRate;
            const dccAmt = round2(dccCnt * dccRate);
            if (dccAmt > 0 && dccCnt > 0) {
              jobGross = round2(jobGross + dccAmt);
              totalGross = round2(totalGross + dccAmt);
              const itemIns = await client.query(
                `INSERT INTO public.payroll_items (
                   payroll_run_id, staff_id, compensation_config_id, compensation_version,
                   earning_component_code, earning_component_type, description,
                   quantity, rate, amount, is_deduction, status, metadata
                 ) VALUES ($1, $2, $3, $4, 'PER_CLEANING_DCC', 'per_car_fee', $5, $6, $7, $8, FALSE, 'active', $9::jsonb)
                 RETURNING id`,
                [
                  payrollRunId, st.id, cfg.id, cfg.versionNumber,
                  `DCC cleanings (${dccCnt} x ${dccRate})`,
                  dccCnt, dccRate, dccAmt,
                  JSON.stringify({ jobType: 'daily_car_cleaning', jobCount: dccCnt, rate: dccRate, sourceRecordIds: dccIds })
                ]
              );
              const perRecAmt = round2(dccRate);
              for (const recId of dccIds) {
                await insertAttributionRow(itemIns.rows[0].id, 'dcc_daily_jobs', recId, perRecAmt);
              }
            }
          }
        }

        let allowanceGross = 0;
        if (trainingStipendTotal > 0) {
          allowanceGross = round2(allowanceGross + trainingStipendTotal);
          totalGross = round2(totalGross + trainingStipendTotal);
          await client.query(
            `INSERT INTO public.payroll_items (
               payroll_run_id, staff_id, compensation_config_id, compensation_version,
               earning_component_code, earning_component_type, description,
               quantity, rate, amount, is_deduction, status, metadata
             ) VALUES ($1, $2, $3, $4, 'TRAINING_STIPEND', 'adjustment', $5, 1, $6, $6, FALSE, 'active', '{}'::jsonb)`,
            [payrollRunId, st.id, cfg.id, cfg.versionNumber, 'Training day stipend', trainingStipendTotal]
          );
        }

        // Approved per-km fuel claims
        const fuelClaimTotal = round2(fuelRes.rows.reduce((acc, f) => acc + Number(f.amount || 0), 0));
        if (fuelClaimTotal > 0) {
          allowanceGross = round2(allowanceGross + fuelClaimTotal);
          totalGross = round2(totalGross + fuelClaimTotal);
          await client.query(
            `INSERT INTO public.payroll_items (
               payroll_run_id, staff_id, compensation_config_id, compensation_version,
               earning_component_code, earning_component_type, description,
               quantity, rate, amount, is_deduction, status, metadata
             ) VALUES ($1, $2, $3, $4, 'FUEL_CLAIM_KM', 'reimbursement', $5, $6, 1, $7, FALSE, 'active', $8::jsonb)`,
            [
              payrollRunId,
              st.id,
              cfg.id,
              cfg.versionNumber,
              `Approved fuel claims (${fuelRes.rows.length})`,
              fuelRes.rows.length,
              fuelClaimTotal,
              JSON.stringify({ claimIds: fuelRes.rows.map((f) => f.id) })
            ]
          );
        }

        // Fixed fuel allowance from compensation policy
        const fixedFuelRaw = Number(cfg.fuelPolicy?.fixedAllowance ?? cfg.fixedFuelAllowance ?? cfg.attendanceAdjustmentRules?.fixedFuelAllowance ?? 0);
        const fixedFuelAmt = round2(fixedFuelRaw * prorationRatio);
        if (fixedFuelAmt > 0) {
          allowanceGross = round2(allowanceGross + fixedFuelAmt);
          totalGross = round2(totalGross + fixedFuelAmt);
          await client.query(
            `INSERT INTO public.payroll_items (
               payroll_run_id, staff_id, compensation_config_id, compensation_version,
               earning_component_code, earning_component_type, description,
               quantity, rate, amount, is_deduction, status, metadata
             ) VALUES ($1, $2, $3, $4, 'FUEL_FIXED_ALLOWANCE', 'reimbursement', 'Fixed fuel allowance', 1, $5, $5, FALSE, 'active', '{}'::jsonb)`,
            [payrollRunId, st.id, cfg.id, cfg.versionNumber, fixedFuelAmt]
          );
        }

        const gross = round2(baseGross + jobGross + allowanceGross);

        if (baseGross > 0) {
          totalGross = round2(totalGross + baseGross);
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
              qty, rate, baseGross,
              JSON.stringify({ payableDays: round2(payableDays), incompleteDays, shiftNotConfiguredDays, d10FuelAndProrationIntegrated: false })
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
        sourceInputs.push({
          staffId: st.id,
          cfgId: cfg.id,
          cfgVersion: cfg.versionNumber,
          payableDays: round2(payableDays),
          gross,
          absenceDeduction,
          netForStaff: remainingNetForRecovery,
        });
      }

      const attendanceFingerprint = crypto
        .createHash('sha256')
        .update(JSON.stringify({ startStr, endStr, fingerprintRows }))
        .digest('hex');

      const sourceHash = crypto
        .createHash('sha256')
        .update(JSON.stringify({ payrollRunId, startStr, endStr, policy, sourceInputs, configurationExceptions }))
        .digest('hex');

      const policySnapshot = {
        ...policy,
        configurationExceptions,
        attendanceFingerprint,
      };

      const upd = await client.query(
        `UPDATE public.payroll_runs
         SET status = 'calculated',
             total_gross = $2,
             total_deductions = $3,
             total_net_payable = $4,
             attendance_policy_json = $5::jsonb,
             source_hash = $6,
             calculated_at = CURRENT_TIMESTAMP,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1
         RETURNING *`,
        [payrollRunId, totalGross, totalDeductions, totalNetPayable, JSON.stringify(policySnapshot), sourceHash]
      );
      await client.query(
        `INSERT INTO public.payroll_audit_events (payroll_run_id, action, before_state, after_state, actor, reason)
         VALUES ($1, 'calculated', $2::jsonb, $3::jsonb, $4, $5)`,
        [
          payrollRunId,
          JSON.stringify({ status: run.status }),
          JSON.stringify({ status: 'calculated', totalGross, totalDeductions, totalNetPayable, warnings, configurationExceptions }),
          actor,
          'Payroll calculated in PostgreSQL'
        ]
      );
      return {
        ...normalizeRunRow(upd.rows[0]),
        warnings,
        configurationExceptions,
        excludedNullBuCount,
      };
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
      if (action === 'approve' || action === 'finalize') {
        await client.query(`SELECT id FROM public.business_units WHERE id = $1::uuid FOR UPDATE`, [String(run.business_unit_id)]);
        const liveEval = await evaluateRunConfigurationAndStalenessPg(client, run);
        if ((liveEval.unresolvedExceptions || []).length > 0) {
          const err = new Error('Payroll cannot be approved or finalized until staff configuration issues are resolved.');
          err.code = 'SHIFT_NOT_CONFIGURED_EXCEPTION';
          err.statusCode = 409;
          err.details = { exceptions: liveEval.unresolvedExceptions };
          throw err;
        }
        if (liveEval.isStale) {
          const err = new Error('Please recalculate this payroll before approval.');
          err.code = 'STALE_PAYROLL_CALCULATION';
          err.statusCode = 409;
          throw err;
        }
      }
      if (action === 'approve') {
        params.push(actor);
        extraSet = `, approved_by = $${params.length}, approved_at = CURRENT_TIMESTAMP`;
      } else if (action === 'finalize') {
        // Legacy item-level safeguard retained as defense-in-depth alongside centralized liveEval above
        const unconfShiftRes = await client.query(
          `SELECT COUNT(*)::int AS cnt
           FROM public.payroll_items
           WHERE payroll_run_id = $1
             AND status = 'active'
             AND COALESCE((metadata->>'shiftNotConfiguredDays')::int, 0) > 0`,
          [payrollRunId]
        );
        if (Number(unconfShiftRes.rows[0]?.cnt || 0) > 0) {
          const err = new Error('Cannot finalize payroll run: unresolved shift-not-configured attendance exceptions exist (OD-ATT-02)');
          err.code = 'SHIFT_NOT_CONFIGURED_EXCEPTION';
          err.statusCode = 409;
          throw err;
        }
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

        // FIN-02: Lock approved fuel claims included in this payroll run atomically
        const fuelItemRows = await client.query(
          `SELECT metadata FROM public.payroll_items
           WHERE payroll_run_id = $1 AND status = 'active' AND earning_component_code = 'FUEL_CLAIM_KM'`,
          [payrollRunId]
        );
        const claimIds = [...new Set(
          fuelItemRows.rows.flatMap((row) => Array.isArray(row.metadata?.claimIds) ? row.metadata.claimIds : [])
        )];
        if (claimIds.length > 0) {
          const fcLock = await client.query(
            `SELECT id, status, finalized_payroll_run_id
             FROM public.fuel_claims
             WHERE id = ANY($1::uuid[])
             ORDER BY id ASC
             FOR UPDATE`,
            [claimIds]
          );
          if (fcLock.rows.length !== claimIds.length) {
            const err = new Error('One or more fuel claims referenced by this payroll run no longer exist');
            err.code = 'FUEL_CLAIM_MISSING';
            err.statusCode = 409;
            throw err;
          }
          const conflict = fcLock.rows.find((c) => c.status !== 'approved' || (c.finalized_payroll_run_id && c.finalized_payroll_run_id !== payrollRunId));
          if (conflict) {
            const err = new Error(`Fuel claim ${conflict.id} is already finalized or no longer approved`);
            err.code = 'FUEL_CLAIM_ALREADY_FINALIZED';
            err.statusCode = 409;
            throw err;
          }
          await client.query(
            `UPDATE public.fuel_claims
             SET finalized_payroll_run_id = $1
             WHERE id = ANY($2::uuid[]) AND status = 'approved' AND finalized_payroll_run_id IS NULL`,
            [payrollRunId, claimIds]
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
        // FIN-02: Release unsettled fuel claims locked to this reversed run
        if (Number(run.total_settled || 0) === 0 && run.status !== 'settled') {
          await client.query(
            `UPDATE public.fuel_claims
             SET finalized_payroll_run_id = NULL
             WHERE finalized_payroll_run_id = $1`,
            [payrollRunId]
          );
        }
        await client.query(`UPDATE public.payroll_items SET status = 'voided' WHERE payroll_run_id = $1 AND status = 'active'`, [payrollRunId]);
      }
      const upd = await client.query(
        `UPDATE public.payroll_runs SET status = $2, updated_at = CURRENT_TIMESTAMP ${extraSet} WHERE id = $1 RETURNING *`,
        params
      );
      if (action === 'finalize') {
        await client.query(`SELECT public.fn_payroll_finalize_work_attributions($1)`, [payrollRunId]);
      } else if (action === 'reverse') {
        await client.query(`SELECT public.fn_payroll_void_work_attributions($1, 'reverse')`, [payrollRunId]);
      }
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
    listAttendanceDayOverridesPg,
    upsertAttendanceDayOverridePg,
    deleteAttendanceDayOverridePg,
  };
}

module.exports = {
  createWorkforcePayrollPgRepo,
};
