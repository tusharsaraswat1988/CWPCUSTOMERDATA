/**
 * /api/v1/payroll Domain Router (Phase 7 — Objectives D, E, F)
 *
 * Enforces D-17 payroll & settlement boundaries:
 * - Superadmin & Finance Admin (BU-scoped) for approvals/finalization/settlement.
 * - Strictly denied for cleaners, customers, and supervisors.
 */
'use strict';

const adminStepUpService = require('../../services/adminStepUpService');
const { sendSuccess, sendError, readJsonBody } = require('./apiResponse');
const orgScopeService = require('../../services/orgScopeService');
const compensationService = require('../../services/compensationService');
const payrollEngineService = require('../../services/payrollEngineService');
const workforceMasterService = require('../../services/workforceMasterService');
const attendanceShiftService = require('../../services/attendanceShiftService');
const operationalCalendarService = require('../../services/operationalCalendarService');
const defaultDb = require('../../db');
const { createWorkforcePayrollPgRepo } = require('../../db/repositories/workforcePayrollPgRepo');

const defaultWf = workforceMasterService.createWorkforceMasterService();
const defaultAtt = attendanceShiftService.createAttendanceShiftService({ workforceMaster: defaultWf });
const defaultComp = compensationService.createCompensationService();
const defaultPayroll = payrollEngineService.createPayrollEngineService({
  workforceMaster: defaultWf,
  attendanceService: defaultAtt,
  compensationService: defaultComp
});

async function handlePayrollRoute({ method, subPath, query, req, res, authContext, deps = {} }) {
  if (!authContext || !authContext.actor) {
    return sendError(res, 'Authentication required', 401, 'UNAUTHORIZED');
  }

  const scope = authContext.scope || orgScopeService.buildActorScope(authContext.actor);
  const actorName = scope.username || 'finance';
  const db = deps.db || defaultDb;
  const usePg = !deps.compensationService && !deps.payrollEngine && db && typeof db.isConfigured === 'function' && db.isConfigured();
  const wfPg = usePg ? createWorkforcePayrollPgRepo({ db }) : null;
  const comp = deps.compensationService || defaultComp;
  const payroll = deps.payrollEngine || defaultPayroll;

  // --- Objective D: Compensation Configuration ---
  if (method === 'GET' && subPath === '/compensation-rules') {
    orgScopeService.assertPermission(scope, 'workforce.payroll.view');
    const businessUnitId = query && query.get('businessUnitId');
    if (businessUnitId) orgScopeService.assertBusinessUnitAccess(scope, businessUnitId);
    if (usePg) {
      const rules = await wfPg.listCompensationConfigs({ businessUnitId, staffId: query && query.get('staffId'), scope });
      return sendSuccess(res, { rules, persistenceMode: 'postgresql' });
    }
    const rules = comp.listRules({
      businessUnitId,
      staffId: query && query.get('staffId'),
      designationCode: query && query.get('designationCode'),
      scope
    });
    return sendSuccess(res, { rules });
  }

  if (method === 'GET' && subPath === '/compensation-rules/effective') {
    orgScopeService.assertPermission(scope, 'workforce.payroll.view');
    const businessUnitId = query && query.get('businessUnitId');
    if (!businessUnitId) {
      return sendError(res, 'businessUnitId is required', 400, 'BU_REQUIRED');
    }
    orgScopeService.assertBusinessUnitAccess(scope, businessUnitId);
    if (usePg) {
      const rule = await wfPg.resolveEffectiveCompensationConfigPg({
        businessUnitId,
        cityId: (query && query.get('cityId')) || null,
        staffId: (query && query.get('staffId')) || null,
        designationCode: (query && query.get('designationCode')) || null,
        asOfDate: (query && query.get('asOfDate')) || undefined
      });
      return sendSuccess(res, { rule, persistenceMode: 'postgresql' });
    }
    const rule = comp.resolveEffectiveRule({
      businessUnitId,
      cityId: (query && query.get('cityId')) || null,
      staffId: (query && query.get('staffId')) || null,
      designationCode: (query && query.get('designationCode')) || null,
      asOfDate: (query && query.get('asOfDate')) || undefined
    });
    return sendSuccess(res, { rule });
  }

  if (method === 'GET' && subPath === '/compensation-rules/audit') {
    orgScopeService.assertPermission(scope, 'workforce.payroll.view');
    const businessUnitId = query && query.get('businessUnitId');
    if (businessUnitId) orgScopeService.assertBusinessUnitAccess(scope, businessUnitId);
    if (usePg) {
      const events = await wfPg.listCompensationAuditEventsPg({ businessUnitId, scope });
      return sendSuccess(res, { events, persistenceMode: 'postgresql' });
    }
    const events = comp.listAuditEvents({ businessUnitId, scope });
    return sendSuccess(res, { events });
  }

  if (method === 'POST' && subPath === '/compensation-rules') {
    orgScopeService.assertPermission(scope, 'workforce.compensation.manage');
    const body = await readJsonBody(req);
    const compStep = await adminStepUpService.checkStepUpForRequest({
      req, authContext, actionKey: 'payroll.salary.modify', targetResourceId: String(body.staffId || body.designationCode || 'rule'), payload: body,
    });
    if (!compStep.ok) {
      return sendError(res, compStep.error, compStep.statusCode || 403, compStep.code || 'STEP_UP_REQUIRED', compStep.policy);
    }
    if (usePg) {
      const buId = body.businessUnitId || (await db.query('SELECT id FROM public.business_units WHERE is_active = TRUE LIMIT 1')).rows[0]?.id;
      if (buId) orgScopeService.assertBusinessUnitAccess(scope, buId);
      const rule = await wfPg.createCompensationConfig({ ...body, ruleName: body.ruleName || body.designationCode || 'Compensation Rule', modelType: body.modelType || 'fixed_monthly', businessUnitId: buId, actor: actorName });
      return sendSuccess(res, { rule }, 201);
    }
    const rule = comp.createRuleVersion({ ...body, actor: actorName, scope });
    return sendSuccess(res, { rule }, 201);
  }

  // --- B6-C Fuel Claims (PostgreSQL + In-Memory) ---
  if (method === 'GET' && subPath === '/fuel-claims') {
    if (scope.role !== 'cleaner') orgScopeService.assertPermission(scope, 'workforce.payroll.view');
    const businessUnitId = query && query.get('businessUnitId');
    if (businessUnitId && scope.role !== 'cleaner') orgScopeService.assertBusinessUnitAccess(scope, businessUnitId);
    if (usePg) {
      const staffId = scope.role === 'cleaner' ? (scope.staffId || scope.actorId) : (query && query.get('staffId'));
      const status = query && query.get('status');
      const params = [];
      const where = [];
      if (businessUnitId) {
        params.push(businessUnitId);
        where.push(`fc.business_unit_id = $${params.length}`);
      } else if (!scope.isSuperadmin && scope.role !== 'cleaner') {
        if (!scope.businessUnitIds || scope.businessUnitIds.size === 0) {
          return sendError(res, 'Forbidden: Business unit scope required', 403, 'SCOPE_FORBIDDEN');
        }
        params.push(Array.from(scope.businessUnitIds));
        where.push(`fc.business_unit_id = ANY($${params.length}::uuid[])`);
      }
      if (!scope.isSuperadmin && scope.role === 'city_manager') {
        if (!scope.cityIds || scope.cityIds.size === 0) {
          return sendError(res, 'Forbidden: City scope required', 403, 'CITY_SCOPE_REQUIRED');
        }
        params.push(Array.from(scope.cityIds));
        where.push(`s.city_id = ANY($${params.length}::uuid[])`);
      }
      if (staffId) { params.push(staffId); where.push(`fc.staff_id = $${params.length}`); }
      if (status) { params.push(status); where.push(`fc.status = $${params.length}`); }
      const r = await db.query(
        `SELECT fc.*, s.name AS staff_name, s.staff_code
         FROM public.fuel_claims fc
         JOIN public.staff s ON s.id = fc.staff_id
         ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
         ORDER BY fc.claim_date DESC, fc.created_at DESC
         LIMIT 200`,
        params
      );
      let policyStatus = null;
      if (staffId) {
        try {
          const stRes = await db.query(
            'SELECT id, business_unit_id, is_active, employment_status FROM public.staff WHERE id = $1::uuid LIMIT 1',
            [staffId]
          );
          const stRow = stRes.rows[0];
          if (!stRow || !stRow.is_active || (stRow.employment_status && stRow.employment_status !== 'active')) {
            policyStatus = { status: 'staff_not_eligible', eligible: false, configured: false };
          } else if (!stRow.business_unit_id) {
            policyStatus = { status: 'staff_not_eligible', eligible: false, configured: false, missingBranch: true };
          } else {
            const todayIst = operationalCalendarService.formatIstDate();
            const eff = await wfPg.resolveEffectiveCompensationConfigPg({
              businessUnitId: stRow.business_unit_id,
              staffId: stRow.id,
              asOfDate: todayIst,
            });
            const rate = Number(eff?.fuelPolicy?.ratePerKm ?? eff?.attendanceAdjustmentRules?.fuelRatePerKm ?? 0);
            const mode = eff?.fuelPolicy?.mode || 'none';
            if (mode === 'none' || !Number.isFinite(rate) || rate <= 0) {
              policyStatus = { status: 'policy_not_configured', eligible: true, configured: false };
            } else {
              policyStatus = { status: 'eligible', eligible: true, configured: true, ratePerKm: rate };
            }
          }
        } catch {
          policyStatus = { status: 'policy_not_configured', eligible: true, configured: false };
        }
      }
      let d10PolicyConfigured = false;
      try {
        const polRes = await db.query(
          `SELECT 1
           FROM public.staff_compensation_configs
           WHERE is_active = TRUE
             AND (
               COALESCE((attendance_adjustment_rules->>'fuelRatePerKm')::numeric, 0) > 0
               OR COALESCE((attendance_adjustment_rules->'fuelPolicy'->>'ratePerKm')::numeric, 0) > 0
             )
           LIMIT 1`
        );
        d10PolicyConfigured = polRes.rows.length > 0;
      } catch {
        d10PolicyConfigured = false;
      }
      return sendSuccess(res, { claims: r.rows, d10PolicyConfigured, ...(policyStatus ? { policyStatus } : {}) });
    }
    const claims = payroll.listFuelClaims({
      businessUnitId,
      staffId: query && query.get('staffId'),
      status: query && query.get('status'),
      scope
    });
    return sendSuccess(res, { claims });
  }

  if (method === 'POST' && subPath === '/fuel-claims') {
    if (scope.role !== 'cleaner') orgScopeService.assertPermission(scope, 'workforce.payroll.view');
    const body = await readJsonBody(req);
    const effectiveStaffId = scope.role === 'cleaner' ? (scope.staffId || scope.actorId) : body.staffId;
    const distanceKm = Number(body.distanceKm ?? body.distance_km ?? 0);
    if (!Number.isFinite(distanceKm) || distanceKm <= 0) {
      return sendError(res, 'Valid positive distanceKm is required.', 400, 'VALIDATION_ERROR');
    }
    if (usePg) {
      if (!effectiveStaffId || !body.businessUnitId || !body.claimDate) {
        return sendError(res, 'businessUnitId, staffId, and claimDate are required', 400, 'VALIDATION_ERROR');
      }
      if (scope.role === 'cleaner') {
        const stRes = await db.query('SELECT business_unit_id FROM public.staff WHERE id = $1 LIMIT 1', [effectiveStaffId]);
        const stBu = stRes.rows[0]?.business_unit_id;
        if (stBu && String(stBu) !== String(body.businessUnitId)) {
          return sendError(res, 'Forbidden: Cannot submit fuel claim for another Business Unit', 403, 'CROSS_BU_DENIED');
        }
      } else {
        orgScopeService.assertBusinessUnitAccess(scope, body.businessUnitId);
      }
      const claimDateStr = String(body.claimDate).slice(0, 10);
      const effectiveCfg = await wfPg.resolveEffectiveCompensationConfigPg({
        businessUnitId: body.businessUnitId,
        staffId: effectiveStaffId,
        asOfDate: claimDateStr
      });
      const policyRate = Number(
        effectiveCfg?.fuelPolicy?.ratePerKm ??
        effectiveCfg?.attendanceAdjustmentRules?.fuelRatePerKm ??
        0
      );
      if (!Number.isFinite(policyRate) || policyRate <= 0) {
        return sendError(
          res,
          'Fuel per-km policy rate is not configured for this Business Unit or staff member (D-10 owner policy required).',
          409,
          'FUEL_POLICY_NOT_CONFIGURED'
        );
      }
      const ratePerKm = Math.round((policyRate + Number.EPSILON) * 100) / 100;
      const amount = Math.round((distanceKm * ratePerKm + Number.EPSILON) * 100) / 100;
      const idempotencyKey = body.idempotencyKey || body.idempotency_key || (req.headers && req.headers['idempotency-key']) || null;
      if (idempotencyKey) {
        const existingIdem = await db.query(
          `SELECT * FROM public.fuel_claims WHERE idempotency_key = $1 LIMIT 1`,
          [String(idempotencyKey)]
        );
        if (existingIdem.rows[0]) {
          return sendSuccess(res, { claim: existingIdem.rows[0], idempotentReplay: true }, 200);
        }
      }
      try {
        const ins = await db.query(
          `INSERT INTO public.fuel_claims (
             business_unit_id, staff_id, claim_date, distance_km, rate_per_km, amount, notes, created_by, idempotency_key
           ) VALUES ($1, $2, $3::date, $4, $5, $6, $7, $8, $9)
           RETURNING *`,
          [body.businessUnitId, effectiveStaffId, claimDateStr, distanceKm, ratePerKm, amount, body.notes || null, actorName, idempotencyKey ? String(idempotencyKey) : null]
        );
        return sendSuccess(res, { claim: ins.rows[0] }, 201);
      } catch (err) {
        if (err && err.code === '23505') {
          if (idempotencyKey && String(err.constraint || '').includes('idempotency')) {
            const existingIdem = await db.query(
              `SELECT * FROM public.fuel_claims WHERE idempotency_key = $1 LIMIT 1`,
              [String(idempotencyKey)]
            );
            if (existingIdem.rows[0]) {
              return sendSuccess(res, { claim: existingIdem.rows[0], idempotentReplay: true }, 200);
            }
          }
          return sendError(res, 'An active (pending or approved) fuel claim already exists for this staff member on this date.', 409, 'DUPLICATE_FUEL_CLAIM');
        }
        throw err;
      }
    }
    const { ratePerKm: _ignoredRate, rate_per_km: _ignoredRateSnake, amount: _ignoredAmount, ...safeBody } = body || {};
    const claim = payroll.submitFuelClaim({
      ...safeBody,
      distanceKm,
      ratePerKm: null,
      staffId: effectiveStaffId,
      actor: actorName,
      scope
    });
    return sendSuccess(res, { claim }, 201);
  }

  if (method === 'POST' && subPath.startsWith('/fuel-claims/') && subPath.endsWith('/approve')) {
    orgScopeService.assertPermission(scope, 'workforce.fuel.approve');
    const claimId = subPath.slice('/fuel-claims/'.length, -'/approve'.length);
    const body = await readJsonBody(req);
    if (usePg) {
      const existing = await db.query(
        `SELECT fc.business_unit_id, fc.staff_id, fc.claim_date, fc.distance_km, fc.rate_per_km, fc.finalized_payroll_run_id, s.city_id
         FROM public.fuel_claims fc
         JOIN public.staff s ON s.id = fc.staff_id
         WHERE fc.id = $1 LIMIT 1`,
        [claimId]
      );
      if (!existing.rows[0]) return sendError(res, 'Fuel claim not found', 404, 'NOT_FOUND');
      orgScopeService.assertBusinessUnitAccess(scope, existing.rows[0].business_unit_id);
      if (scope.role === 'city_manager') {
        orgScopeService.assertCityAccess(scope, existing.rows[0].city_id, existing.rows[0].business_unit_id);
      }
      if (existing.rows[0].finalized_payroll_run_id) {
        return sendError(res, 'Fuel claim is already locked to a finalized payroll run', 409, 'FUEL_CLAIM_LOCKED');
      }
      const claimDateStr = existing.rows[0].claim_date instanceof Date
        ? operationalCalendarService.formatIstDate(existing.rows[0].claim_date)
        : String(existing.rows[0].claim_date).slice(0, 10);
      const effectiveCfg = await wfPg.resolveEffectiveCompensationConfigPg({
        businessUnitId: existing.rows[0].business_unit_id,
        staffId: existing.rows[0].staff_id,
        asOfDate: claimDateStr,
      });
      const policyRate = Number(
        effectiveCfg?.fuelPolicy?.ratePerKm ??
        effectiveCfg?.attendanceAdjustmentRules?.fuelRatePerKm ??
        0
      );
      if (!Number.isFinite(policyRate) || policyRate <= 0) {
        return sendError(
          res,
          'Fuel per-km policy rate is not configured for this Business Unit or staff member (D-10 owner policy required).',
          409,
          'FUEL_POLICY_NOT_CONFIGURED'
        );
      }
      const requestedKm = body && (body.approvedKilometers ?? body.approved_kilometers);
      const approvedKm = requestedKm != null ? Number(requestedKm) : Number(existing.rows[0].distance_km);
      if (!Number.isFinite(approvedKm) || approvedKm <= 0) {
        return sendError(res, 'Valid positive approvedKilometers is required', 400, 'VALIDATION_ERROR');
      }
      const recomputedAmt = Math.round((approvedKm * policyRate + Number.EPSILON) * 100) / 100;
      const upd = await db.query(
        `UPDATE public.fuel_claims
         SET status = 'approved',
             approved_kilometers = $3,
             amount = $4,
             approved_by = $2,
             approved_at = CURRENT_TIMESTAMP
         WHERE id = $1 AND status = 'pending' AND finalized_payroll_run_id IS NULL
         RETURNING *`,
        [claimId, actorName, approvedKm, recomputedAmt]
      );
      if (!upd.rows[0]) return sendError(res, 'Fuel claim not found or already processed', 404, 'NOT_FOUND');
      return sendSuccess(res, { claim: upd.rows[0] });
    }
    const claim = payroll.approveFuelClaim({ claimId, approvedKilometers: body.approvedKilometers, actor: actorName, scope });
    return sendSuccess(res, { claim });
  }

  if (method === 'POST' && subPath.startsWith('/fuel-claims/') && subPath.endsWith('/reject')) {
    orgScopeService.assertPermission(scope, 'workforce.fuel.approve');
    const claimId = subPath.slice('/fuel-claims/'.length, -'/reject'.length);
    const body = await readJsonBody(req);
    if (usePg) {
      const existing = await db.query(
        `SELECT fc.business_unit_id, s.city_id
         FROM public.fuel_claims fc
         JOIN public.staff s ON s.id = fc.staff_id
         WHERE fc.id = $1 LIMIT 1`,
        [claimId]
      );
      if (!existing.rows[0]) return sendError(res, 'Fuel claim not found', 404, 'NOT_FOUND');
      orgScopeService.assertBusinessUnitAccess(scope, existing.rows[0].business_unit_id);
      if (scope.role === 'city_manager') {
        orgScopeService.assertCityAccess(scope, existing.rows[0].city_id, existing.rows[0].business_unit_id);
      }
      const upd = await db.query(
        `UPDATE public.fuel_claims
         SET status = 'rejected', rejection_reason = $2, approved_by = $3, approved_at = CURRENT_TIMESTAMP
         WHERE id = $1 AND status = 'pending' AND finalized_payroll_run_id IS NULL
         RETURNING *`,
        [claimId, body.reason || 'Rejected', actorName]
      );
      if (!upd.rows[0]) return sendError(res, 'Fuel claim not found or already processed', 404, 'NOT_FOUND');
      return sendSuccess(res, { claim: upd.rows[0] });
    }
    const claim = payroll.rejectFuelClaim({ claimId, reason: body.reason, actor: actorName, scope });
    return sendSuccess(res, { claim });
  }

  // --- Objectives E & F: Payroll Runs & Settlement ---
  if (method === 'GET' && subPath === '/runs') {
    orgScopeService.assertPermission(scope, 'workforce.payroll.view');
    const businessUnitId = query && query.get('businessUnitId');
    if (businessUnitId) orgScopeService.assertBusinessUnitAccess(scope, businessUnitId);
    if (usePg) {
      const runs = await wfPg.listPayrollRunsPg({ businessUnitId, scope });
      return sendSuccess(res, { runs, persistenceMode: 'postgresql' });
    }
    const runs = payroll.listRuns({ businessUnitId, scope });
    return sendSuccess(res, { runs });
  }

  if (method === 'POST' && subPath === '/runs') {
    orgScopeService.assertPermission(scope, 'workforce.payroll.calculate');
    const body = await readJsonBody(req);
    if (usePg) {
      const buId = body.businessUnitId || (await db.query('SELECT id FROM public.business_units WHERE is_active = TRUE LIMIT 1')).rows[0]?.id;
      if (buId) orgScopeService.assertBusinessUnitAccess(scope, buId);
      const run = await wfPg.createPayrollRun({ ...body, startDate: body.startDate || body.periodStart, endDate: body.endDate || body.periodEnd, businessUnitId: buId, actor: actorName });
      return sendSuccess(res, { run }, 201);
    }
    const run = payroll.createPeriod({ ...body, actor: actorName, scope });
    return sendSuccess(res, { run }, 201);
  }

  function assertRunScope(existingRun) {
    orgScopeService.assertBusinessUnitAccess(scope, existingRun.businessUnitId);
    if (scope.role === 'city_manager' && existingRun.cityId) {
      orgScopeService.assertCityAccess(scope, existingRun.cityId, existingRun.businessUnitId);
    }
  }

  if (method === 'GET' && subPath.startsWith('/runs/') && !subPath.includes('/audit')) {
    orgScopeService.assertPermission(scope, 'workforce.payroll.view');
    const runId = subPath.slice('/runs/'.length);
    if (usePg) {
      const run = await wfPg.getPayrollRunSummaryPg(runId);
      assertRunScope(run);
      return sendSuccess(res, { run, persistenceMode: 'postgresql' });
    }
    const run = payroll.getRunSummary(runId, { scope });
    return sendSuccess(res, { run });
  }

  if (method === 'POST' && subPath.startsWith('/runs/') && subPath.endsWith('/calculate')) {
    orgScopeService.assertPermission(scope, 'workforce.payroll.calculate');
    const payrollRunId = subPath.slice('/runs/'.length, -'/calculate'.length);
    const body = await readJsonBody(req);
    if (usePg) {
      if (!scope.isSuperadmin) {
        const existingRun = await wfPg.getPayrollRunSummaryPg(payrollRunId);
        assertRunScope(existingRun);
      }
      const run = await wfPg.calculatePayrollRunPg({ payrollRunId, actor: actorName });
      return sendSuccess(res, { run, persistenceMode: 'postgresql' });
    }
    const run = payroll.calculatePayroll({ ...body, payrollRunId, actor: actorName, scope });
    return sendSuccess(res, { run });
  }

  if (method === 'POST' && subPath.startsWith('/runs/') && subPath.endsWith('/submit')) {
    orgScopeService.assertPermission(scope, 'workforce.payroll.calculate');
    const payrollRunId = subPath.slice('/runs/'.length, -'/submit'.length);
    if (usePg) {
      if (!scope.isSuperadmin) {
        const existingRun = await wfPg.getPayrollRunSummaryPg(payrollRunId);
        assertRunScope(existingRun);
      }
      const run = await wfPg.transitionPayrollRunStatusPg({ payrollRunId, action: 'submit', actor: actorName });
      return sendSuccess(res, { run, persistenceMode: 'postgresql' });
    }
    const run = payroll.submitForApproval({ payrollRunId, actor: actorName, scope });
    return sendSuccess(res, { run });
  }

  if (method === 'POST' && subPath.startsWith('/runs/') && subPath.endsWith('/approve')) {
    orgScopeService.assertPermission(scope, 'workforce.payroll.approve');
    const payrollRunId = subPath.slice('/runs/'.length, -'/approve'.length);
    const prStep = await adminStepUpService.checkStepUpForRequest({
      req, authContext, actionKey: 'payroll.run.finalize', targetResourceId: payrollRunId, payload: { action: 'approve' },
    });
    if (!prStep.ok) return sendError(res, prStep.error, prStep.statusCode || 403, prStep.code || 'STEP_UP_REQUIRED', prStep.policy);
    if (usePg) {
      if (!scope.isSuperadmin) {
        const existingRun = await wfPg.getPayrollRunSummaryPg(payrollRunId);
        assertRunScope(existingRun);
      }
      const run = await wfPg.transitionPayrollRunStatusPg({ payrollRunId, action: 'approve', actor: actorName });
      return sendSuccess(res, { run, persistenceMode: 'postgresql' });
    }
    const run = payroll.approvePayroll({ payrollRunId, actor: actorName, scope });
    return sendSuccess(res, { run });
  }

  if (method === 'POST' && subPath.startsWith('/runs/') && subPath.endsWith('/finalize')) {
    orgScopeService.assertPermission(scope, 'workforce.payroll.finalize');
    const payrollRunId = subPath.slice('/runs/'.length, -'/finalize'.length);
    const prStep = await adminStepUpService.checkStepUpForRequest({
      req, authContext, actionKey: 'payroll.run.finalize', targetResourceId: payrollRunId, payload: { action: 'finalize' },
    });
    if (!prStep.ok) return sendError(res, prStep.error, prStep.statusCode || 403, prStep.code || 'STEP_UP_REQUIRED', prStep.policy);
    if (usePg) {
      if (!scope.isSuperadmin) {
        const existingRun = await wfPg.getPayrollRunSummaryPg(payrollRunId);
        assertRunScope(existingRun);
      }
      const run = await wfPg.transitionPayrollRunStatusPg({ payrollRunId, action: 'finalize', actor: actorName });
      return sendSuccess(res, { run, persistenceMode: 'postgresql' });
    }
    const run = payroll.finalizePayroll({ payrollRunId, actor: actorName, scope });
    return sendSuccess(res, { run });
  }

  if (method === 'POST' && subPath.startsWith('/runs/') && subPath.endsWith('/reverse')) {
    orgScopeService.assertPermission(scope, 'workforce.payroll.reverse');
    const payrollRunId = subPath.slice('/runs/'.length, -'/reverse'.length);
    const body = await readJsonBody(req);
    const prStep = await adminStepUpService.checkStepUpForRequest({
      req, authContext, actionKey: 'payroll.run.finalize', targetResourceId: payrollRunId, payload: { ...body, action: 'reverse' },
    });
    if (!prStep.ok) return sendError(res, prStep.error, prStep.statusCode || 403, prStep.code || 'STEP_UP_REQUIRED', prStep.policy);
    if (usePg) {
      if (!scope.isSuperadmin) {
        const existingRun = await wfPg.getPayrollRunSummaryPg(payrollRunId);
        assertRunScope(existingRun);
      }
      const run = await wfPg.transitionPayrollRunStatusPg({ payrollRunId, action: 'reverse', actor: actorName, reason: body.reason || 'Admin reversal' });
      return sendSuccess(res, { run, persistenceMode: 'postgresql' });
    }
    const run = payroll.reversePayrollRun({ ...body, payrollRunId, actor: actorName, scope });
    return sendSuccess(res, { run });
  }

  if (method === 'POST' && subPath.startsWith('/runs/') && subPath.endsWith('/settle')) {
    orgScopeService.assertPermission(scope, 'workforce.payroll.settle');
    const payrollRunId = subPath.slice('/runs/'.length, -'/settle'.length);
    const body = await readJsonBody(req);
    const prStep = await adminStepUpService.checkStepUpForRequest({
      req, authContext, actionKey: 'payroll.run.finalize', targetResourceId: payrollRunId, payload: { ...body, action: 'settle' },
    });
    if (!prStep.ok) return sendError(res, prStep.error, prStep.statusCode || 403, prStep.code || 'STEP_UP_REQUIRED', prStep.policy);
    if (usePg) {
      if (!scope.isSuperadmin) {
        const existingRun = await wfPg.getPayrollRunSummaryPg(payrollRunId);
        assertRunScope(existingRun);
      }
      const result = await wfPg.recordSalarySettlement({ ...body, payrollRunId, actor: actorName });
      return sendSuccess(res, result, 201);
    }
    const settlement = payroll.recordSettlement({ ...body, payrollRunId, actor: actorName, scope });
    return sendSuccess(res, { settlement }, 201);
  }

  if (method === 'GET' && subPath.startsWith('/runs/') && subPath.endsWith('/audit')) {
    orgScopeService.assertPermission(scope, 'workforce.payroll.view');
    const payrollRunId = subPath.slice('/runs/'.length, -'/audit'.length);
    if (usePg) {
      if (!scope.isSuperadmin) {
        const existingRun = await wfPg.getPayrollRunSummaryPg(payrollRunId);
        assertRunScope(existingRun);
      }
      const events = await wfPg.listPayrollAuditEventsPg(payrollRunId);
      return sendSuccess(res, { events, persistenceMode: 'postgresql' });
    }
    payroll.getRunSummary(payrollRunId, { scope });
    const events = payroll.store.auditEvents.filter((e) => e.payrollRunId === payrollRunId);
    return sendSuccess(res, { events });
  }

  // --- B4: Staff Advances, Attendance Policy & Day Overrides ---
  if (method === 'GET' && subPath === '/advances') {
    orgScopeService.assertPermission(scope, 'workforce.payroll.view');
    if (usePg) {
      const advances = await wfPg.listStaffAdvancesPg({
        businessUnitId: query && query.get('businessUnitId'),
        staffId: query && query.get('staffId'),
        status: query && query.get('status'),
        scope,
      });
      return sendSuccess(res, { advances, persistenceMode: 'postgresql' });
    }
    return sendSuccess(res, { advances: [] });
  }

  if (method === 'POST' && subPath === '/advances') {
    orgScopeService.assertPermission(scope, 'workforce.payroll.approve');
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    if (usePg) {
      const advance = await wfPg.createStaffAdvancePg({
        staffId: body.staffId,
        businessUnitId: body.businessUnitId || null,
        amount: body.amount,
        recoveryPerPeriod: body.recoveryPerPeriod || 0,
        issuedDate: body.issuedDate || null,
        approvedBy: actorName,
      });
      return sendSuccess(res, { advance, persistenceMode: 'postgresql' }, 201);
    }
    return sendError(res, 'PostgreSQL required for staff advances', 503, 'PERSISTENCE_UNAVAILABLE');
  }

  if (method === 'POST' && subPath.startsWith('/advances/') && subPath.endsWith('/cancel')) {
    orgScopeService.assertPermission(scope, 'workforce.payroll.approve');
    const advanceId = subPath.slice('/advances/'.length, -'/cancel'.length);
    const body = await readJsonBody(req);
    if (usePg) {
      const advance = await wfPg.cancelStaffAdvancePg({ advanceId, actor: actorName, reason: body.reason || null });
      return sendSuccess(res, { advance, persistenceMode: 'postgresql' });
    }
    return sendError(res, 'PostgreSQL required for staff advances', 503, 'PERSISTENCE_UNAVAILABLE');
  }

  if (method === 'GET' && subPath === '/attendance-policy') {
    orgScopeService.assertPermission(scope, 'workforce.payroll.view');
    if (usePg) {
      const policy = await wfPg.getPayrollAttendancePolicyPg();
      return sendSuccess(res, { policy, persistenceMode: 'postgresql' });
    }
    return sendSuccess(res, { policy: {} });
  }

  if (method === 'PUT' && subPath === '/attendance-policy') {
    orgScopeService.assertPermission(scope, 'workforce.compensation.manage');
    const body = await readJsonBody(req);
    if (usePg) {
      const policy = await wfPg.savePayrollAttendancePolicyPg(body.policy || body, actorName);
      return sendSuccess(res, { policy, persistenceMode: 'postgresql' });
    }
    return sendError(res, 'PostgreSQL required', 503, 'PERSISTENCE_UNAVAILABLE');
  }

  if (method === 'GET' && subPath === '/attendance-overrides') {
    orgScopeService.assertPermission(scope, 'workforce.payroll.view');
    if (usePg) {
      const overrides = await wfPg.listAttendanceDayOverridesPg({
        staffId: query && query.get('staffId'),
        startDate: query && query.get('startDate'),
        endDate: query && query.get('endDate'),
        scope,
      });
      return sendSuccess(res, { overrides, persistenceMode: 'postgresql' });
    }
    return sendSuccess(res, { overrides: [] });
  }

  if (method === 'POST' && subPath === '/attendance-overrides') {
    orgScopeService.assertPermission(scope, 'workforce.attendance.override');
    const body = await readJsonBody(req);
    if (usePg) {
      const override = await wfPg.upsertAttendanceDayOverridePg({
        staffId: body.staffId,
        attendanceDate: body.attendanceDate,
        dayStatus: body.dayStatus,
        reason: body.reason,
        actor: actorName,
        scope,
      });
      return sendSuccess(res, { override, persistenceMode: 'postgresql' });
    }
    return sendError(res, 'PostgreSQL required', 503, 'PERSISTENCE_UNAVAILABLE');
  }

  if (method === 'DELETE' && subPath.startsWith('/attendance-overrides/')) {
    orgScopeService.assertPermission(scope, 'workforce.attendance.override');
    const overrideId = decodeURIComponent(subPath.slice('/attendance-overrides/'.length));
    let reason = (query && query.get('reason')) || null;
    if (!reason) {
      try {
        const body = await readJsonBody(req);
        reason = body?.reason || null;
      } catch {
        reason = null;
      }
    }
    if (usePg) {
      const reverted = await wfPg.deleteAttendanceDayOverridePg({ overrideId, actor: actorName, reason, scope });
      return sendSuccess(res, { reverted, persistenceMode: 'postgresql' });
    }
    return sendError(res, 'PostgreSQL required', 503, 'PERSISTENCE_UNAVAILABLE');
  }

  return false;
}

module.exports = {
  handlePayrollRoute
};
