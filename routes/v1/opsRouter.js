/**
 * /api/v1/ops Domain Router (Routes, Temp Covers & DCC Daily Operations)
 */
'use strict';

const { sendSuccess, sendError, readJsonBody } = require('./apiResponse');
const orgScopeService = require('../../services/orgScopeService');
const defaultDb = require('../../db');

function isRecordInScope(scope, rec = {}) {
  if (!scope || scope.isSuperadmin) return true;
  const buId = rec.businessUnitId || rec.business_unit_id || rec.staff_business_unit_id || null;
  const cityId = rec.cityId || rec.city_id || rec.staff_city_id || null;
  if (scope.role === 'city_manager') {
    return Boolean(cityId && scope.cityIds?.has(String(cityId)));
  }
  if (scope.role === 'supervisor') {
    const zoneId = rec.zoneId || rec.zone_id || null;
    if (zoneId && scope.zoneIds?.has(String(zoneId))) return true;
    return Boolean(cityId && scope.cityIds?.has(String(cityId)));
  }
  return Boolean(buId && scope.businessUnitIds?.has(String(buId)));
}

async function assertRouteInScope(scope, routeId, repos) {
  if (!scope || scope.isSuperadmin) return null;
  const route = await repos.routes.findById(routeId, { includeStops: false });
  if (!route) return null;
  let buId = route.business_unit_id || null;
  let cityId = route.city_id || null;
  if ((!buId || !cityId) && route.staff_id && repos.staff?.findById) {
    const st = await repos.staff.findById(route.staff_id).catch(() => null);
    if (st) {
      buId = buId || st.business_unit_id || null;
      cityId = cityId || st.city_id || null;
    }
  }
  if (!isRecordInScope(scope, { business_unit_id: buId, city_id: cityId, zone_id: route.zone_id || null })) {
    const err = new Error('Forbidden: Route is outside your assigned organizational scope');
    err.statusCode = 403;
    err.code = scope.role === 'city_manager' ? 'CROSS_CITY_DENIED' : 'CROSS_BU_DENIED';
    throw err;
  }
  return route;
}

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
  const notifyRoute = async (routeId, extra = []) => {
    try {
      const route = await repos.routes.findById(routeId,{includeStops:false});
      const ids = new Set([route?.staff_id,...extra].filter(Boolean));
      for(const staffId of ids) (deps.realtimeEventService || require("../../services/realtimeEventService")).emitStaffEvent?.({staffId,type:"STAFF_ROUTE_CHANGED",data:{routeId}});
    } catch(err) { console.warn("[Staff route event]",err.message); }
  };

  // --- Routes ---
  if (method === 'GET' && subPath === '/routes') {
    orgScopeService.assertPermission(scope, 'ops.routes.manage');
    const activeOnly = query && query.get('activeOnly') === 'true';
    const result = await routeService.getAllRoutes({ activeOnly, scope });
    const routes = Array.isArray(result)
      ? result.filter((r) => isRecordInScope(scope, r))
      : Array.isArray(result?.routes)
        ? { ...result, routes: result.routes.filter((r) => isRecordInScope(scope, r)) }
        : result;
    return sendSuccess(res, routes);
  }

  if (method === 'POST' && subPath === '/routes') {
    orgScopeService.assertPermission(scope, 'ops.routes.manage');
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    if (!scope.isSuperadmin) {
      if (!body.businessUnitId && !body.business_unit_id && scope.businessUnitIds?.size > 0) {
        body.businessUnitId = Array.from(scope.businessUnitIds)[0];
      }
      if (scope.role === 'city_manager' && !body.cityId && !body.city_id && scope.cityIds?.size > 0) {
        body.cityId = Array.from(scope.cityIds)[0];
      }
    }
    const result = await routeService.createRoute(body, actorName);
    return sendSuccess(res, result, 201);
  }

  const routeIdMatch = subPath.match(/^\/routes\/([^/]+)$/);
  if (method === 'PATCH' && routeIdMatch) {
    orgScopeService.assertPermission(scope, 'ops.routes.manage');
    const routeId = decodeURIComponent(routeIdMatch[1]);
    await assertRouteInScope(scope, routeId, repos);
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const result = await routeService.updateRoute(routeId, body, actorName);
    await notifyRoute(routeId);
    return sendSuccess(res, result);
  }

  const addStopMatch = subPath.match(/^\/routes\/([^/]+)\/stops$/);
  if (method === 'POST' && addStopMatch) {
    orgScopeService.assertPermission(scope, 'ops.routes.manage');
    const routeId = decodeURIComponent(addStopMatch[1]);
    await assertRouteInScope(scope, routeId, repos);
    const body = await readJsonBody(req);
    const result = await routeService.addStopToRoute({ ...body, routeId }, actorName);
    await notifyRoute(routeId);
    return sendSuccess(res, result);
  }

  const removeStopMatch = subPath.match(/^\/routes\/([^/]+)\/stops\/([^/]+)$/);
  if (method === 'DELETE' && removeStopMatch) {
    orgScopeService.assertPermission(scope, 'ops.routes.manage');
    const routeId = decodeURIComponent(removeStopMatch[1]);
    await assertRouteInScope(scope, routeId, repos);
    const stopId = decodeURIComponent(removeStopMatch[2]);
    const result = await routeService.removeStopFromRoute({ routeId, stopId }, actorName);
    await notifyRoute(routeId);
    return sendSuccess(res, result);
  }

  const reorderStopsMatch = subPath.match(/^\/routes\/([^/]+)\/stops\/reorder$/);
  if (method === 'POST' && reorderStopsMatch) {
    orgScopeService.assertPermission(scope, 'ops.routes.manage');
    const routeId = decodeURIComponent(reorderStopsMatch[1]);
    await assertRouteInScope(scope, routeId, repos);
    const body = await readJsonBody(req);
    const result = await routeService.reorderRouteStops({ ...body, routeId }, actorName);
    await notifyRoute(routeId);
    return sendSuccess(res, result);
  }

  if (method === 'GET' && subPath === '/routes/unassigned-vehicles') {
    orgScopeService.assertPermission(scope, 'ops.routes.manage');
    const result = await routeService.getUnassignedDccVehicles({ scope });
    if (result && Array.isArray(result.unassigned)) {
      const filtered = result.unassigned.filter((u) => isRecordInScope(scope, u));
      return sendSuccess(res, { ...result, count: filtered.length, unassigned: filtered });
    }
    return sendSuccess(res, result);
  }

  // --- Temp Route Assignments ---
  if (method === 'GET' && subPath === '/routes/temp-assignments') {
    orgScopeService.assertPermission(scope, 'ops.routes.manage');
    const activeOnly = query ? query.get('activeOnly') === 'true' : false;
    const assignments = typeof repos.routes.listTempAssignments === 'function'
      ? await repos.routes.listTempAssignments({ activeOnly })
      : await repos.routes.findActiveTempAssignments({});
    const allList = Array.isArray(assignments) ? assignments : [];
    const scoped = scope.isSuperadmin ? allList : allList.filter((a) => isRecordInScope(scope, a));
    return sendSuccess(res, { assignments: scoped });
  }

  if (method === 'POST' && subPath === '/routes/temp-assignments') {
    orgScopeService.assertPermission(scope, 'workforce.operations.substitute');
    const body = await readJsonBody(req);
    if (body.routeId || body.route_id) {
      await assertRouteInScope(scope, body.routeId || body.route_id, repos);
    }
    const assignment = await repos.routes.createTempAssignment({
      ...body,
      assignedBy: actorName
    });
    if(assignment) await notifyRoute(assignment.route_id,[assignment.original_staff_id,assignment.cover_staff_id]);
    return sendSuccess(res, { assignment }, 201);
  }

  const endTempMatch = subPath.match(/^\/routes\/temp-assignments\/([^/]+)\/end$/);
  if (method === 'POST' && endTempMatch) {
    orgScopeService.assertPermission(scope, 'workforce.operations.substitute');
    const id = decodeURIComponent(endTempMatch[1]);
    const assignment = await repos.routes.endTempAssignment(id);
    if(assignment) await notifyRoute(assignment.route_id,[assignment.original_staff_id,assignment.cover_staff_id]);
    return sendSuccess(res, { assignment });
  }

  // --- DCC Daily Reports ---
  if (method === 'GET' && subPath === '/dcc/reports') {
    orgScopeService.assertPermission(scope, 'ops.work.verify');
    const startDate = (query && query.get('startDate')) || null;
    const endDate = (query && query.get('endDate')) || null;
    const staffId = (query && query.get('staffId')) || null;
    const routeId = (query && query.get('routeId')) || null;
    const vehicleId = (query && query.get('vehicleId')) || null;
    const contractId = (query && query.get('contractId')) || null;
    const status = (query && query.get('status')) || null;
    const limit = query && query.get('limit') ? Number(query.get('limit')) : 500;
    const qRes = await repos.dccDailyJobs.queryDailyJobs({
      startDate,
      endDate,
      staffId,
      routeId,
      vehicleId,
      contractId,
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

  // Record a genuinely missing historical DCC job (Admin only)
  if (method === 'POST' && subPath === '/dcc/reports/historical') {
    orgScopeService.assertPermission(scope, 'ops.work.verify');
    const body = await readJsonBody(req);
    const dccExec = deps.dccExecutionService || require('../../services/dccExecutionService');
    const ipAddress = (req.headers && (req.headers['x-forwarded-for'] || req.headers['x-real-ip'])) || req.socket?.remoteAddress || null;
    const result = await dccExec.recordHistoricalDccJob({
      vehicleId: body.vehicleId,
      jobDate: body.jobDate,
      status: body.status || 'completed',
      actualStaffId: body.actualStaffId || null,
      reasonCode: body.reasonCode || 'missing_historical_entry',
      reason: body.reason || '',
      remarks: body.remarks || body.notes || '',
      photoData: body.photoData || null,
      idempotencyKey: body.idempotencyKey || null,
      actor: actorName,
      scope,
      ipAddress: ipAddress ? String(ipAddress).split(',')[0].trim() : null
    });
    return sendSuccess(res, result, 201);
  }

  // Unified DCC Correction History & Restricted Evidence Audit (Admin only)
  const dccHistoryMatch = subPath.match(/^\/dcc\/reports\/([^/]+)\/history$/);
  if (method === 'GET' && dccHistoryMatch) {
    orgScopeService.assertPermission(scope, 'ops.work.verify');
    const reportId = decodeURIComponent(dccHistoryMatch[1]);
    const dccExec = deps.dccExecutionService || require('../../services/dccExecutionService');
    const result = await dccExec.getDccCorrectionHistory({
      reportId,
      scope
    });
    return sendSuccess(res, result);
  }

  // Authorized single-day vehicle substitution for shared multi-asset DCC job
  const dccSubMatch = subPath.match(/^\/dcc\/jobs\/([^/]+)\/substitute-vehicle$/);
  if (method === 'POST' && dccSubMatch) {
    orgScopeService.assertPermission(scope, 'ops.bookings.manage');
    const jobId = decodeURIComponent(dccSubMatch[1]);
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const { createMultiAssetPackageService } = require('../../services/multiAssetPackageService');
    const maSvc = createMultiAssetPackageService({ db });
    const result = await maSvc.substituteDailyJobVehicle({
      jobId,
      newVehicleId: body.newVehicleId || body.vehicleId,
      reason: body.reason,
      actor: actorName,
      assertScope: (contract) => {
        if (!scope.isSuperadmin && contract.business_unit_id) {
          orgScopeService.assertBusinessUnitAccess(scope, contract.business_unit_id);
        }
        if (!scope.isSuperadmin && contract.city_id && ['city_manager', 'supervisor'].includes(scope.role)) {
          orgScopeService.assertCityAccess(scope, contract.city_id, contract.business_unit_id || null);
        }
      },
    });
    return sendSuccess(res, result);
  }

  // Unified DCC Admin Correction endpoint (/status and /correct share the exact same handler)
  const dccStatusMatch = subPath.match(/^\/dcc\/reports\/([^/]+)\/(?:status|correct)$/);
  if (method === 'POST' && dccStatusMatch) {
    orgScopeService.assertPermission(scope, 'ops.work.verify');
    const reportId = decodeURIComponent(dccStatusMatch[1]);
    const body = await readJsonBody(req);
    const dccExec = deps.dccExecutionService || require('../../services/dccExecutionService');
    const ipAddress = (req.headers && (req.headers['x-forwarded-for'] || req.headers['x-real-ip'])) || req.socket?.remoteAddress || null;
    const result = await dccExec.correctDailyCleanJob({
      reportId,
      expectedVersion: body.expectedVersion ?? null,
      idempotencyKey: body.idempotencyKey || null,
      status: body.status,
      actualStaffId: body.actualStaffId !== undefined ? body.actualStaffId : undefined,
      reasonCode: body.reasonCode || null,
      reason: body.reason || body.adminNotes || '',
      remarks: body.remarks || body.notes || '',
      photoAction: body.photoAction || 'keep',
      photoData: body.photoData || null,
      actor: actorName,
      scope,
      ipAddress: ipAddress ? String(ipAddress).split(',')[0].trim() : null
    });
    return sendSuccess(res, result);
  }

  return false;
}

module.exports = {
  handleOpsRoute
};
