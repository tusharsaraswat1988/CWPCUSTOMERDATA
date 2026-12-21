/**
 * /api/v1/ops Domain Router (Routes, Temp Covers & DCC Daily Operations)
 */
'use strict';

const { sendSuccess, sendError, readJsonBody } = require('./apiResponse');
const orgScopeService = require('../../services/orgScopeService');
const defaultDb = require('../../db');

async function handleOpsRoute({ method, subPath, query, req, res, authContext, deps = {} }) {
  if (!authContext || !authContext.actor) {
    return sendError(res, 'Authentication required', 401, 'UNAUTHORIZED');
  }
  if (authContext.actorType !== 'admin') {
    return sendError(res, 'Admin session required', 403, 'FORBIDDEN');
  }

  const scope = authContext.scope || orgScopeService.buildActorScope(authContext.actor);
  const actorName = scope.username || 'admin';
  const routeService = deps.routeService || require('../../services/routeService');
  const adminService = deps.adminService || require('../../services/adminService');
  const repos = deps.repos || require('../../db/repositories');
  const db = deps.db || defaultDb;

  // --- Routes ---
  if (method === 'GET' && subPath === '/routes') {
    orgScopeService.assertPermission(scope, 'ops.routes.manage');
    const activeOnly = query && query.get('activeOnly') === 'true';
    const result = await routeService.getAllRoutes({ activeOnly, scope });
    return sendSuccess(res, result);
  }

  if (method === 'POST' && subPath === '/routes') {
    orgScopeService.assertPermission(scope, 'ops.routes.manage');
    const body = await readJsonBody(req);
    const result = await routeService.createRoute(body, actorName);
    return sendSuccess(res, result, 201);
  }

  const routeIdMatch = subPath.match(/^\/routes\/([^/]+)$/);
  if (method === 'PATCH' && routeIdMatch) {
    orgScopeService.assertPermission(scope, 'ops.routes.manage');
    const routeId = decodeURIComponent(routeIdMatch[1]);
    const body = await readJsonBody(req);
    const result = await routeService.updateRoute({ ...body, routeId }, actorName);
    return sendSuccess(res, result);
  }

  const addStopMatch = subPath.match(/^\/routes\/([^/]+)\/stops$/);
  if (method === 'POST' && addStopMatch) {
    orgScopeService.assertPermission(scope, 'ops.routes.manage');
    const routeId = decodeURIComponent(addStopMatch[1]);
    const body = await readJsonBody(req);
    const result = await routeService.addStopToRoute({ ...body, routeId }, actorName);
    return sendSuccess(res, result);
  }

  const removeStopMatch = subPath.match(/^\/routes\/([^/]+)\/stops\/([^/]+)$/);
  if (method === 'DELETE' && removeStopMatch) {
    orgScopeService.assertPermission(scope, 'ops.routes.manage');
    const routeId = decodeURIComponent(removeStopMatch[1]);
    const stopId = decodeURIComponent(removeStopMatch[2]);
    const result = await routeService.removeStopFromRoute({ routeId, stopId }, actorName);
    return sendSuccess(res, result);
  }

  const reorderStopsMatch = subPath.match(/^\/routes\/([^/]+)\/stops\/reorder$/);
  if (method === 'POST' && reorderStopsMatch) {
    orgScopeService.assertPermission(scope, 'ops.routes.manage');
    const routeId = decodeURIComponent(reorderStopsMatch[1]);
    const body = await readJsonBody(req);
    const result = await routeService.reorderRouteStops({ ...body, routeId }, actorName);
    return sendSuccess(res, result);
  }

  if (method === 'GET' && subPath === '/routes/unassigned-vehicles') {
    orgScopeService.assertPermission(scope, 'ops.routes.manage');
    const result = await routeService.getUnassignedDccVehicles({ scope });
    return sendSuccess(res, result);
  }

  // --- Temp Route Assignments ---
  if (method === 'GET' && subPath === '/routes/temp-assignments') {
    orgScopeService.assertPermission(scope, 'ops.routes.manage');
    const activeOnly = query ? query.get('activeOnly') === 'true' : false;
    const assignments = typeof repos.routes.listTempAssignments === 'function'
      ? await repos.routes.listTempAssignments({ activeOnly })
      : await repos.routes.findActiveTempAssignments({});
    return sendSuccess(res, { assignments: Array.isArray(assignments) ? assignments : [] });
  }

  if (method === 'POST' && subPath === '/routes/temp-assignments') {
    orgScopeService.assertPermission(scope, 'workforce.operations.substitute');
    const body = await readJsonBody(req);
    const assignment = await repos.routes.createTempAssignment({
      ...body,
      assignedBy: actorName
    });
    return sendSuccess(res, { assignment }, 201);
  }

  const endTempMatch = subPath.match(/^\/routes\/temp-assignments\/([^/]+)\/end$/);
  if (method === 'POST' && endTempMatch) {
    orgScopeService.assertPermission(scope, 'workforce.operations.substitute');
    const id = decodeURIComponent(endTempMatch[1]);
    const assignment = await repos.routes.endTempAssignment(id, actorName);
    return sendSuccess(res, { assignment });
  }

  // --- DCC Daily Jobs & Reports ---
  if (method === 'POST' && subPath === '/dcc/daily-jobs/generate') {
    orgScopeService.assertPermission(scope, 'ops.routes.manage');
    const body = await readJsonBody(req);
    const targetDate = body.date || new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
    const result = await repos.dccDailyJobs.generateDailyJobs(targetDate, actorName);
    return sendSuccess(res, { ...result, date: targetDate });
  }

  if (method === 'GET' && subPath === '/dcc/reports') {
    orgScopeService.assertPermission(scope, 'ops.work.verify');
    const startDate = (query && query.get('startDate')) || null;
    const endDate = (query && query.get('endDate')) || null;
    const staffId = (query && query.get('staffId')) || null;
    const routeId = (query && query.get('routeId')) || null;
    const status = (query && query.get('status')) || null;
    const limit = query && query.get('limit') ? Number(query.get('limit')) : 500;
    const qRes = await repos.dccDailyJobs.queryDailyJobs({
      startDate,
      endDate,
      staffId,
      routeId,
      status,
      limit
    });
    const records = Array.isArray(qRes) ? qRes : (Array.isArray(qRes?.records) ? qRes.records : []);
    const scoped = scope.isSuperadmin
      ? records
      : records.filter((rec) => {
          const buId = rec.businessUnitId || rec.business_unit_id || null;
          const cityId = rec.cityId || rec.city_id || null;
          if (scope.businessUnitIds?.size > 0 && (!buId || !scope.businessUnitIds.has(String(buId)))) return false;
          if (scope.role === 'city_manager' && (!cityId || !scope.cityIds.has(String(cityId)))) return false;
          return true;
        });
    return sendSuccess(res, { records: scoped, persistenceMode: 'postgresql' });
  }

  const dccStatusMatch = subPath.match(/^\/dcc\/reports\/([^/]+)\/status$/);
  if (method === 'POST' && dccStatusMatch) {
    orgScopeService.assertPermission(scope, 'ops.work.verify');
    const reportId = decodeURIComponent(dccStatusMatch[1]);
    const body = await readJsonBody(req);
    const dccExec = deps.dccExecutionService || require('../../services/dccExecutionService');
    const result = await dccExec.overrideDailyCleanReportStatus({
      reportId,
      status: body.status,
      reason: body.reason || body.adminNotes || '',
      actor: actorName,
      scope
    });
    return sendSuccess(res, result);
  }

  return false;
}

module.exports = {
  handleOpsRoute
};
