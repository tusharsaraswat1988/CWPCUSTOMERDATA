/**
 * /api/v1/payroll Domain Router (Phase 7 — Objectives D, E, F)
 *
 * Enforces D-17 payroll & settlement boundaries:
 * - Superadmin & Finance Admin (BU-scoped) for approvals/finalization/settlement.
 * - Strictly denied for cleaners, customers, and supervisors.
 */
'use strict';

const { sendSuccess, sendError, readJsonBody } = require('./apiResponse');
const orgScopeService = require('../../services/orgScopeService');
const compensationService = require('../../services/compensationService');
const payrollEngineService = require('../../services/payrollEngineService');
const workforceMasterService = require('../../services/workforceMasterService');
const attendanceShiftService = require('../../services/attendanceShiftService');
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
      const rules = await wfPg.listCompensationConfigs({ businessUnitId, staffId: query && query.get('staffId') });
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
    const events = comp.listAuditEvents({ businessUnitId, scope });
    return sendSuccess(res, { events });
  }

  if (method === 'POST' && subPath === '/compensation-rules') {
    orgScopeService.assertPermission(scope, 'workforce.payroll.manage');
    const body = await readJsonBody(req);
    if (usePg) {
      const buId = body.businessUnitId || (await db.query('SELECT id FROM public.business_units WHERE is_active = TRUE LIMIT 1')).rows[0]?.id;
      if (buId) orgScopeService.assertBusinessUnitAccess(scope, buId);
      const rule = await wfPg.createCompensationConfig({ ...body, ruleName: body.ruleName || body.designationCode || 'Compensation Rule', modelType: body.modelType || 'fixed_monthly', businessUnitId: buId, actor: actorName });
      return sendSuccess(res, { rule }, 201);
    }
    const rule = comp.createRuleVersion({ ...body, actor: actorName, scope });
    return sendSuccess(res, { rule }, 201);
  }

  // --- D-10 Fuel Claims ---
  if (method === 'GET' && subPath === '/fuel-claims') {
    const businessUnitId = query && query.get('businessUnitId');
    if (businessUnitId && scope.role !== 'cleaner') orgScopeService.assertBusinessUnitAccess(scope, businessUnitId);
    const claims = payroll.listFuelClaims({
      businessUnitId,
      staffId: query && query.get('staffId'),
      status: query && query.get('status'),
      scope
    });
    return sendSuccess(res, { claims });
  }

  if (method === 'POST' && subPath === '/fuel-claims') {
    const body = await readJsonBody(req);
    const claim = payroll.submitFuelClaim({
      ...body,
      staffId: scope.role === 'cleaner' ? (scope.staffId || scope.actorId) : body.staffId,
      actor: actorName,
      scope
    });
    return sendSuccess(res, { claim }, 201);
  }

  if (method === 'POST' && subPath.startsWith('/fuel-claims/') && subPath.endsWith('/approve')) {
    const claimId = subPath.slice('/fuel-claims/'.length, -'/approve'.length);
    const body = await readJsonBody(req);
    const claim = payroll.approveFuelClaim({ claimId, approvedKilometers: body.approvedKilometers, actor: actorName, scope });
    return sendSuccess(res, { claim });
  }

  if (method === 'POST' && subPath.startsWith('/fuel-claims/') && subPath.endsWith('/reject')) {
    const claimId = subPath.slice('/fuel-claims/'.length, -'/reject'.length);
    const body = await readJsonBody(req);
    const claim = payroll.rejectFuelClaim({ claimId, reason: body.reason, actor: actorName, scope });
    return sendSuccess(res, { claim });
  }

  // --- Objectives E & F: Payroll Runs & Settlement ---
  if (method === 'GET' && subPath === '/runs') {
    orgScopeService.assertPermission(scope, 'workforce.payroll.view');
    const businessUnitId = query && query.get('businessUnitId');
    if (businessUnitId) orgScopeService.assertBusinessUnitAccess(scope, businessUnitId);
    if (usePg) {
      const conds = ['1=1'];
      const params = [];
      if (businessUnitId) { params.push(businessUnitId); conds.push(`business_unit_id = $${params.length}`); }
      const r = await db.query(`SELECT * FROM public.payroll_runs WHERE ${conds.join(' AND ')} ORDER BY start_date DESC, created_at DESC LIMIT 100`, params);
      return sendSuccess(res, { runs: r.rows, persistenceMode: 'postgresql' });
    }
    const runs = payroll.listRuns({ businessUnitId, scope });
    return sendSuccess(res, { runs });
  }

  if (method === 'POST' && subPath === '/runs') {
    orgScopeService.assertPermission(scope, 'workforce.payroll.manage');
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

  if (method === 'GET' && subPath.startsWith('/runs/') && !subPath.includes('/audit')) {
    const runId = subPath.slice('/runs/'.length);
    const run = payroll.getRunSummary(runId, { scope });
    return sendSuccess(res, { run });
  }

  if (method === 'POST' && subPath.startsWith('/runs/') && subPath.endsWith('/calculate')) {
    const payrollRunId = subPath.slice('/runs/'.length, -'/calculate'.length);
    const body = await readJsonBody(req);
    const run = payroll.calculatePayroll({ ...body, payrollRunId, actor: actorName, scope });
    return sendSuccess(res, { run });
  }

  if (method === 'POST' && subPath.startsWith('/runs/') && subPath.endsWith('/submit')) {
    const payrollRunId = subPath.slice('/runs/'.length, -'/submit'.length);
    const run = payroll.submitForApproval({ payrollRunId, actor: actorName, scope });
    return sendSuccess(res, { run });
  }

  if (method === 'POST' && subPath.startsWith('/runs/') && subPath.endsWith('/approve')) {
    const payrollRunId = subPath.slice('/runs/'.length, -'/approve'.length);
    const run = payroll.approvePayroll({ payrollRunId, actor: actorName, scope });
    return sendSuccess(res, { run });
  }

  if (method === 'POST' && subPath.startsWith('/runs/') && subPath.endsWith('/finalize')) {
    orgScopeService.assertPermission(scope, 'workforce.payroll.manage');
    const payrollRunId = subPath.slice('/runs/'.length, -'/finalize'.length);
    if (usePg) {
      const r = await db.query(`UPDATE public.payroll_runs SET status = 'finalized', finalized_by = $1, finalized_at = CURRENT_TIMESTAMP WHERE id = $2 RETURNING *`, [actorName, payrollRunId]);
      if (!r.rows[0]) return sendError(res, 'Payroll run not found', 404, 'NOT_FOUND');
      return sendSuccess(res, { run: r.rows[0] });
    }
    const run = payroll.finalizePayroll({ payrollRunId, actor: actorName, scope });
    return sendSuccess(res, { run });
  }

  if (method === 'POST' && subPath.startsWith('/runs/') && subPath.endsWith('/reverse')) {
    const payrollRunId = subPath.slice('/runs/'.length, -'/reverse'.length);
    const body = await readJsonBody(req);
    const run = payroll.reversePayrollRun({ ...body, payrollRunId, actor: actorName, scope });
    return sendSuccess(res, { run });
  }

  if (method === 'POST' && subPath.startsWith('/runs/') && subPath.endsWith('/settle')) {
    orgScopeService.assertPermission(scope, 'workforce.payroll.manage');
    const payrollRunId = subPath.slice('/runs/'.length, -'/settle'.length);
    const body = await readJsonBody(req);
    if (usePg) {
      const settlement = await wfPg.recordSalarySettlement({ ...body, payrollRunId, actor: actorName });
      return sendSuccess(res, { settlement }, 201);
    }
    const settlement = payroll.recordSettlement({ ...body, payrollRunId, actor: actorName, scope });
    return sendSuccess(res, { settlement }, 201);
  }

  if (method === 'GET' && subPath.startsWith('/runs/') && subPath.endsWith('/audit')) {
    const payrollRunId = subPath.slice('/runs/'.length, -'/audit'.length);
    payroll.getRunSummary(payrollRunId, { scope });
    const events = payroll.store.auditEvents.filter((e) => e.payrollRunId === payrollRunId);
    return sendSuccess(res, { events });
  }

  return false;
}

module.exports = {
  handlePayrollRoute
};
