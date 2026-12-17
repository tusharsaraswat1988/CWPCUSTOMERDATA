/**
 * /api/v1/notifications Domain Router (GAP-023 / WS-2C)
 * Enforces D-17 org.read & role + BU + City scoping on persistent notifications.
 */
'use strict';

const { sendSuccess, sendError, readJsonBody } = require('./apiResponse');
const orgScopeService = require('../../services/orgScopeService');

async function handleNotificationsRoute({ method, subPath, query, req, res, authContext, deps = {} }) {
  if (!authContext || !authContext.actor) {
    return sendError(res, 'Authentication required', 401, 'UNAUTHORIZED');
  }
  if (authContext.actorType !== 'admin') {
    return sendError(res, 'Admin session required', 403, 'FORBIDDEN');
  }

  const scope = authContext.scope || orgScopeService.buildActorScope(authContext.actor);
  const notificationsRepo = deps.notificationsRepo || require('../../db/repositories/notificationsRepo');

  if (method === 'GET' && (subPath === '/' || subPath === '')) {
    const buFilter = query && query.get('businessUnitId');
    const cityFilter = query && query.get('cityId');
    const unreadOnly = query && query.get('unreadOnly') === 'true';
    const category = query && query.get('category');
    const severity = query && query.get('severity');
    const limit = query && query.get('limit') ? Number(query.get('limit')) : 50;
    const offset = query && query.get('offset') ? Number(query.get('offset')) : 0;

    orgScopeService.assertPermission(scope, 'org.read', {
      businessUnitId: buFilter || null,
      cityId: cityFilter || null
    });
    if (buFilter && !scope.isSuperadmin) {
      orgScopeService.assertBusinessUnitAccess(scope, buFilter);
    }
    if (cityFilter && !scope.isSuperadmin && scope.role === 'city_manager') {
      orgScopeService.assertCityAccess(scope, cityFilter, buFilter || null);
    }

    const result = await notificationsRepo.listNotifications({
      actorId: scope.actorId || authContext.actor.id || null,
      username: scope.username || authContext.actor.username || null,
      role: scope.role,
      isSuperadmin: scope.isSuperadmin,
      businessUnitIds: [...scope.businessUnitIds],
      cityIds: [...scope.cityIds],
      businessUnitId: buFilter || null,
      cityId: cityFilter || null,
      unreadOnly,
      category: category || null,
      severity: severity || null,
      limit,
      offset
    });
    return sendSuccess(res, result);
  }

  if (method === 'POST' && subPath === '/read-all') {
    orgScopeService.assertPermission(scope, 'org.read');
    const rawBody = req ? await readJsonBody(req) : {};
    const body = orgScopeService.stripEscalationFields(rawBody);
    const buFilter = body.businessUnitId || null;
    const cityFilter = body.cityId || null;

    if (buFilter && !scope.isSuperadmin) {
      orgScopeService.assertBusinessUnitAccess(scope, buFilter);
    }
    if (cityFilter && !scope.isSuperadmin && scope.role === 'city_manager') {
      orgScopeService.assertCityAccess(scope, cityFilter, buFilter || null);
    }

    const result = await notificationsRepo.markAllNotificationsRead({
      role: scope.role,
      isSuperadmin: scope.isSuperadmin,
      businessUnitIds: [...scope.businessUnitIds],
      cityIds: [...scope.cityIds],
      businessUnitId: buFilter,
      cityId: cityFilter,
      actorId: scope.actorId,
      username: scope.username
    });
    return sendSuccess(res, result);
  }

  const readMatch = method === 'POST' && subPath.match(/^\/([^/]+)\/read$/);
  if (readMatch) {
    orgScopeService.assertPermission(scope, 'org.read');
    const id = decodeURIComponent(readMatch[1]);
    const notification = await notificationsRepo.markNotificationRead({
      id,
      actorId: scope.actorId,
      username: scope.username,
      role: scope.role,
      isSuperadmin: scope.isSuperadmin,
      businessUnitIds: [...scope.businessUnitIds],
      cityIds: [...scope.cityIds]
    });
    return sendSuccess(res, { notification });
  }

  return false;
}

module.exports = {
  handleNotificationsRoute
};
