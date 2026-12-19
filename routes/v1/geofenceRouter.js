/**
 * /api/v1/attendance/geofences Domain Router (WS-05)
 *
 * Enforces D-17 RBAC & BU/City/Zone scope containment for
 * Attendance Geofence Configuration & Audit History.
 */
'use strict';

const { sendSuccess, sendError, readJsonBody } = require('./apiResponse');
const orgScopeService = require('../../services/orgScopeService');
const defaultDb = require('../../db');
const { createGeofencePgRepo } = require('../../db/repositories/geofencePgRepo');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function assertReadPermission(scope) {
  if (scope.isSuperadmin) return;
  const perms = scope.permissions || {};
  if (perms['ops.attendance.manage'] || perms['workforce.attendance.verify'] || perms['workforce.staff.read']) {
    return;
  }
  orgScopeService.assertPermission(scope, 'ops.attendance.manage');
}

async function handleGeofenceRoute({ method, subPath, query, req, res, authContext, deps = {} }) {
  if (!authContext || !authContext.actor) {
    return sendError(res, 'Authentication required', 401, 'UNAUTHORIZED');
  }
  if (authContext.actorType !== 'admin') {
    return sendError(res, 'Admin session required for geofence configuration', 403, 'FORBIDDEN');
  }

  const scope = authContext.scope || orgScopeService.buildActorScope(authContext.actor);
  const actorName = scope.username || scope.actorId || 'admin';
  const db = deps.db || defaultDb;
  const repo = deps.geofenceRepo || createGeofencePgRepo({ db });

  // GET /api/v1/attendance/geofences
  if (method === 'GET' && (subPath === '' || subPath === '/')) {
    assertReadPermission(scope);
    const buId = query && query.get('businessUnitId');
    const cityId = query && query.get('cityId');
    const zoneId = query && query.get('zoneId');
    if (buId) orgScopeService.assertBusinessUnitAccess(scope, buId);

    const geofences = await repo.listGeofences({
      businessUnitId: buId || null,
      cityId: cityId || null,
      zoneId: zoneId || null,
      status: (query && query.get('status')) || 'all',
      search: (query && query.get('search')) || null,
      scope
    });
    return sendSuccess(res, { geofences });
  }

  // POST /api/v1/attendance/geofences
  if (method === 'POST' && (subPath === '' || subPath === '/')) {
    orgScopeService.assertPermission(scope, 'ops.attendance.manage');
    const body = req ? await readJsonBody(req) : {};
    const geofence = await repo.createGeofence(body, { actor: actorName, scope });
    return sendSuccess(res, { geofence }, 201);
  }

  // POST /api/v1/attendance/geofences/:id/activate
  const activateMatch = subPath.match(/^\/([^/]+)\/activate$/);
  if (method === 'POST' && activateMatch) {
    orgScopeService.assertPermission(scope, 'ops.attendance.manage');
    const id = decodeURIComponent(activateMatch[1]);
    if (!UUID_RE.test(id)) return sendError(res, 'Invalid geofence ID format', 400, 'INVALID_GEOFENCE_ID');
    const body = req ? await readJsonBody(req) : {};
    const geofence = await repo.activateGeofence(id, { reason: body.reason || null, actor: actorName, scope });
    return sendSuccess(res, { geofence });
  }

  // POST /api/v1/attendance/geofences/:id/deactivate
  const deactivateMatch = subPath.match(/^\/([^/]+)\/deactivate$/);
  if (method === 'POST' && deactivateMatch) {
    orgScopeService.assertPermission(scope, 'ops.attendance.manage');
    const id = decodeURIComponent(deactivateMatch[1]);
    if (!UUID_RE.test(id)) return sendError(res, 'Invalid geofence ID format', 400, 'INVALID_GEOFENCE_ID');
    const body = req ? await readJsonBody(req) : {};
    const geofence = await repo.deactivateGeofence(id, { reason: body.reason || null, actor: actorName, scope });
    return sendSuccess(res, { geofence });
  }

  // GET /api/v1/attendance/geofences/:id/history
  const historyMatch = subPath.match(/^\/([^/]+)\/history$/);
  if (method === 'GET' && historyMatch) {
    assertReadPermission(scope);
    const id = decodeURIComponent(historyMatch[1]);
    if (!UUID_RE.test(id)) return sendError(res, 'Invalid geofence ID format', 400, 'INVALID_GEOFENCE_ID');
    const history = await repo.getGeofenceHistory(id, { scope });
    return sendSuccess(res, { history });
  }

  // GET or PATCH /api/v1/attendance/geofences/:id
  const idMatch = subPath.match(/^\/([^/]+)$/);
  if (idMatch) {
    const id = decodeURIComponent(idMatch[1]);
    if (!UUID_RE.test(id)) return sendError(res, 'Invalid geofence ID format', 400, 'INVALID_GEOFENCE_ID');
    if (method === 'GET') {
      assertReadPermission(scope);
      const geofence = await repo.getGeofenceById(id, { scope });
      const history = await repo.getGeofenceHistory(id, { scope });
      return sendSuccess(res, { geofence, history });
    }
    if (method === 'PATCH') {
      orgScopeService.assertPermission(scope, 'ops.attendance.manage');
      const body = req ? await readJsonBody(req) : {};
      const geofence = await repo.updateGeofence(id, body, { actor: actorName, scope });
      return sendSuccess(res, { geofence });
    }
  }

  return false;
}

module.exports = {
  handleGeofenceRoute
};
