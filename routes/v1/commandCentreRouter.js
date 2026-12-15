/**
 * /api/v1/command-centre Domain Router (Original Phase 10 — Stage 10.1)
 *
 * Exposes the Operational Command Centre overview & alerts endpoints with
 * strict D-17 permission & organizational-scope enforcement.
 */
'use strict';

const { sendSuccess, sendError } = require('./apiResponse');
const orgScopeService = require('../../services/orgScopeService');
const defaultCommandCentreService = require('../../services/commandCentreService');

async function handleCommandCentreRoute({ method, subPath, query, res, authContext, deps = {} }) {
  if (!authContext || !authContext.actor) {
    return sendError(res, 'Authentication required', 401, 'UNAUTHORIZED');
  }
  if (authContext.actorType !== 'admin') {
    return sendError(res, 'Admin session required', 403, 'FORBIDDEN');
  }

  const scope = authContext.scope || orgScopeService.buildActorScope(authContext.actor);
  const service = deps.commandCentreService || defaultCommandCentreService;

  const params = {
    date: query && query.get('date'),
    businessUnitId: query && query.get('businessUnitId'),
    cityId: query && query.get('cityId'),
    zoneId: query && query.get('zoneId'),
    scope,
    deps: deps.commandCentreDeps || {}
  };

  if (method === 'GET' && subPath === '/overview') {
    const overview = await service.getOverview(params);
    return sendSuccess(res, overview);
  }

  if (method === 'GET' && subPath === '/alerts') {
    const alerts = await service.getAlerts(params);
    return sendSuccess(res, alerts);
  }

  return false;
}

module.exports = {
  handleCommandCentreRoute
};
