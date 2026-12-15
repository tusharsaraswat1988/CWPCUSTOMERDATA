/**
 * /api/v1/crm Domain Router (Packages A, C & D)
 */
const { sendSuccess, sendError, readJsonBody } = require('./apiResponse');
const defaultCrmService = require('../../services/crmService');
const orgScopeService = require('../../services/orgScopeService');

async function handleCrmRoute({ method, subPath, req, res, authContext, deps = {} }) {
  if (!authContext || !authContext.actor) {
    return sendError(res, 'Authentication required', 401, 'UNAUTHORIZED');
  }
  if (authContext.actorType !== 'admin') {
    return sendError(res, 'Admin session required', 403, 'FORBIDDEN');
  }

  const crmService = deps.crmService || defaultCrmService;
  const scope = authContext.scope || orgScopeService.buildActorScope(authContext.actor);
  const actorName = scope.username || 'admin';

  // POST /api/v1/crm/leads/:id/transition
  const transitionMatch = subPath.match(/^\/leads\/([^/]+)\/transition$/);
  if (method === 'POST' && transitionMatch) {
    orgScopeService.assertPermission(scope, 'crm.leads.transition');
    const leadId = decodeURIComponent(transitionMatch[1]);
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const result = await crmService.transitionLeadStage(leadId, body.nextStage || body.stage, {
      actor: actorName,
      reason: body.reason || null,
      scope,
      deps: deps.crmDeps || {}
    });
    return sendSuccess(res, result, 200);
  }

  // POST /api/v1/crm/leads/:id/convert
  const convertMatch = subPath.match(/^\/leads\/([^/]+)\/convert$/);
  if (method === 'POST' && convertMatch) {
    orgScopeService.assertPermission(scope, 'crm.leads.convert');
    const leadId = decodeURIComponent(convertMatch[1]);
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const idempotencyKey =
      (req.headers && (req.headers['idempotency-key'] || req.headers['x-idempotency-key'])) ||
      body.idempotencyKey ||
      null;
    const result = await crmService.convertLead(leadId, body, {
      actor: actorName,
      idempotencyKey,
      idempotencyStore: deps.idempotencyStore || null,
      scope,
      deps: deps.crmDeps || {}
    });
    return sendSuccess(res, result, 200);
  }

  // GET /api/v1/crm/customers/duplicates
  if (method === 'GET' && subPath === '/customers/duplicates') {
    orgScopeService.assertPermission(scope, 'crm.customers.read');
    const url = new URL(req.url, 'http://localhost');
    const phone = url.searchParams.get('phone');
    const customerCode = url.searchParams.get('customerCode');
    const businessUnitId = url.searchParams.get('businessUnitId');
    const cityId = url.searchParams.get('cityId');
    if (businessUnitId) orgScopeService.assertBusinessUnitAccess(scope, businessUnitId);
    if (cityId) orgScopeService.assertCityAccess(scope, cityId, businessUnitId || null);
    const matches = await crmService.detectDuplicateCustomers({ phone, customerCode, businessUnitId, cityId }, deps.crmDeps || {});
    const filtered = scope.isSuperadmin
      ? matches
      : matches.filter((m) => {
        if (m.business_unit_id && !scope.businessUnitIds.has(String(m.business_unit_id))) return false;
        if (scope.role === 'city_manager' && m.city_id && !scope.cityIds.has(String(m.city_id))) return false;
        return true;
      });
    return sendSuccess(res, { duplicates: filtered }, 200);
  }

  // POST /api/v1/crm/customers/merge
  if (method === 'POST' && subPath === '/customers/merge') {
    orgScopeService.assertPermission(scope, 'crm.customer.merge');
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const result = await crmService.mergeCustomers({
      sourceCustomerId: body.sourceCustomerId,
      targetCustomerId: body.targetCustomerId,
      reason: body.reason || 'Duplicate customer merge',
      actor: actorName,
      scope,
      dryRun: !!body.dryRun
    }, deps.crmDeps || {});
    return sendSuccess(res, result, 200);
  }

  // DELETE /api/v1/crm/vehicles/:id
  const deleteVehicleMatch = subPath.match(/^\/vehicles\/([^/]+)$/);
  if (method === 'DELETE' && deleteVehicleMatch) {
    orgScopeService.assertPermission(scope, 'crm.asset.delete');
    const vehicleId = decodeURIComponent(deleteVehicleMatch[1]);
    const result = await crmService.deleteVehicleGuarded(vehicleId, {
      scope,
      actor: actorName,
      deps: deps.crmDeps || {}
    });
    return sendSuccess(res, result, 200);
  }

  // DELETE /api/v1/crm/solar-installations/:id
  const deleteSolarMatch = subPath.match(/^\/solar-installations\/([^/]+)$/);
  if (method === 'DELETE' && deleteSolarMatch) {
    orgScopeService.assertPermission(scope, 'crm.asset.delete');
    const solarId = decodeURIComponent(deleteSolarMatch[1]);
    const result = await crmService.deleteSolarInstallationGuarded(solarId, {
      scope,
      actor: actorName,
      deps: deps.crmDeps || {}
    });
    return sendSuccess(res, result, 200);
  }

  return false;
}

module.exports = {
  handleCrmRoute
};
