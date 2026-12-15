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
  const comp = deps.compensationService || defaultComp;
  const payroll = deps.payrollEngine || defaultPayroll;

  // --- Objective D: Compensation Configuration ---
  if (method === 'GET' && subPath === '/compensation-rules') {
    orgScopeService.assertPermission(scope, 'workforce.payroll.view');
    const businessUnitId = query && query.get('businessUnitId');
    if (businessUnitId) orgScopeService.assertBusinessUnitAccess(scope, businessUnitId);
    const rules = comp.listRules({
      businessUnitId,
      staffId: query && query.get('staffId')
    });
    return sendSuccess(res, { rules });
  }

  if (method === 'POST' && subPath === '/compensation-rules') {
    const body = await readJsonBody(req);
    const rule = comp.createRuleVersion({ ...body, actor: actorName, scope });
    return sendSuccess(res, { rule }, 201);
  }

  // --- Objectives E & F: Payroll Runs & Settlement ---
  if (method === 'GET' && subPath === '/runs') {
    const businessUnitId = query && query.get('businessUnitId');
    if (businessUnitId) orgScopeService.assertBusinessUnitAccess(scope, businessUnitId);
    const runs = payroll.listRuns({ businessUnitId, scope });
    return sendSuccess(res, { runs });
  }

  if (method === 'POST' && subPath === '/runs') {
    const body = await readJsonBody(req);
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
    const payrollRunId = subPath.slice('/runs/'.length, -'/finalize'.length);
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
    const payrollRunId = subPath.slice('/runs/'.length, -'/settle'.length);
    const body = await readJsonBody(req);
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
