/**
 * /api/v1/auth Domain Router (Package A)
 */
const { sendSuccess, sendError } = require('./apiResponse');
const orgScopeService = require('../../services/orgScopeService');

async function handleAuthRoute({ method, subPath, res, authContext }) {
  if (method === 'GET' && subPath === '/session') {
    if (!authContext || !authContext.actor) {
      return sendError(res, 'Authentication required', 401, 'UNAUTHORIZED');
    }
    const scope = authContext.scope || orgScopeService.buildActorScope(authContext.actor);
    const permissions = Object.keys(orgScopeService.D17_ROLE_PERMISSIONS[scope.role] || {});
    return sendSuccess(res, {
      actorType: scope.actorType,
      actorId: scope.actorId,
      username: scope.username,
      role: scope.role,
      isSuperadmin: scope.isSuperadmin,
      d17PolicyStatus: orgScopeService.D17_POLICY_STATUS,
      d17ApprovedAt: orgScopeService.D17_APPROVED_AT,
      permissions,
      scope: {
        businessUnitIds: Array.from(scope.businessUnitIds),
        cityIds: Array.from(scope.cityIds),
        zoneIds: Array.from(scope.zoneIds),
        teamIds: Array.from(scope.teamIds),
        routeIds: Array.from(scope.routeIds)
      }
    });
  }
  return false;
}

module.exports = {
  handleAuthRoute
};
