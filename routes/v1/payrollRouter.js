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
      const events = await wfPg.listCompensationAuditEventsPg({ businessUnitId });
      return sendSuccess(res, { events, persistenceMode: 'postgresql' });
    }
    const events = comp.listAuditEvents({ businessUnitId, scope });
    return sendSuccess(res, { events });
  }

  if (method === 'POST' && subPath === '/compensation-rules') {
    orgScopeService.assertPermission(scope, 'workforce.compensation.manage');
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
    if (scope.role !== 'cleaner') orgScopeService.assertPermission(scope, 'workforce.payroll.view');
    if (usePg) {
      return sendError(res, 'Fuel claims are disabled (D-10) and not backed by PostgreSQL', 501, 'D10_FUEL_CLAIMS_DISABLED');
    }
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
    if (scope.role !== 'cleaner') orgScopeService.assertPermission(scope, 'workforce.payroll.view');
    if (usePg) {
      return sendError(res, 'Fuel claims are disabled (D-10) and not backed by PostgreSQL', 501, 'D10_FUEL_CLAIMS_DISABLED');
    }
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
    orgScopeService.assertPermission(scope, 'workforce.fuel.approve');
    if (usePg) {
      return sendError(res, 'Fuel claims are disabled (D-10) and not backed by PostgreSQL', 501, 'D10_FUEL_CLAIMS_DISABLED');
    }
    const claimId = subPath.slice('/fuel-claims/'.length, -'/approve'.length);
    const body = await readJsonBody(req);
    const claim = payroll.approveFuelClaim({ claimId, approvedKilometers: body.approvedKilometers, actor: actorName, scope });
    return sendSuccess(res, { claim });
  }

  if (method === 'POST' && subPath.startsWith('/fuel-claims/') && subPath.endsWith('/reject')) {
    orgScopeService.assertPermission(scope, 'workforce.fuel.approve');
    if (usePg) {
      return sendError(res, 'Fuel claims are disabled (D-10) and not backed by PostgreSQL', 501, 'D10_FUEL_CLAIMS_DISABLED');
    }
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
      const runs = await wfPg.listPayrollRunsPg({ businessUnitId });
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

  if (method === 'GET' && subPath.startsWith('/runs/') && !subPath.includes('/audit')) {
    orgScopeService.assertPermission(scope, 'workforce.payroll.view');
    const runId = subPath.slice('/runs/'.length);
    if (usePg) {
      const run = await wfPg.getPayrollRunSummaryPg(runId);
      orgScopeService.assertBusinessUnitAccess(scope, run.businessUnitId);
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
      const run = await wfPg.transitionPayrollRunStatusPg({ payrollRunId, action: 'submit', actor: actorName });
      return sendSuccess(res, { run, persistenceMode: 'postgresql' });
    }
    const run = payroll.submitForApproval({ payrollRunId, actor: actorName, scope });
    return sendSuccess(res, { run });
  }

  if (method === 'POST' && subPath.startsWith('/runs/') && subPath.endsWith('/approve')) {
    orgScopeService.assertPermission(scope, 'workforce.payroll.approve');
    const payrollRunId = subPath.slice('/runs/'.length, -'/approve'.length);
    if (usePg) {
      const run = await wfPg.transitionPayrollRunStatusPg({ payrollRunId, action: 'approve', actor: actorName });
      return sendSuccess(res, { run, persistenceMode: 'postgresql' });
    }
    const run = payroll.approvePayroll({ payrollRunId, actor: actorName, scope });
    return sendSuccess(res, { run });
  }

  if (method === 'POST' && subPath.startsWith('/runs/') && subPath.endsWith('/finalize')) {
    orgScopeService.assertPermission(scope, 'workforce.payroll.finalize');
    const payrollRunId = subPath.slice('/runs/'.length, -'/finalize'.length);
    if (usePg) {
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
    if (usePg) {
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
    if (usePg) {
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
      });
      return sendSuccess(res, { override, persistenceMode: 'postgresql' });
    }
    return sendError(res, 'PostgreSQL required', 503, 'PERSISTENCE_UNAVAILABLE');
  }

  if (method === 'DELETE' && subPath.startsWith('/attendance-overrides/')) {
    orgScopeService.assertPermission(scope, 'workforce.attendance.override');
    const overrideId = subPath.slice('/attendance-overrides/'.length);
    if (usePg) {
      const removed = await wfPg.deleteAttendanceDayOverridePg({ overrideId, actor: actorName });
      return sendSuccess(res, { removed, persistenceMode: 'postgresql' });
    }
    return sendError(res, 'PostgreSQL required', 503, 'PERSISTENCE_UNAVAILABLE');
  }

  return false;
}

module.exports = {
  handlePayrollRoute
};
