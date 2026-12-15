/**
 * /api/v1/org Domain Router (Packages A & B)
 * Enforces explicit BU / City / Zone scoping without sibling-city inference.
 */
const { sendSuccess, sendError } = require('./apiResponse');
const orgScopeService = require('../../services/orgScopeService');

async function handleOrgRoute({ method, subPath, query, res, authContext, deps = {} }) {
  if (!authContext || !authContext.actor) {
    return sendError(res, 'Authentication required', 401, 'UNAUTHORIZED');
  }
  if (authContext.actorType !== 'admin') {
    return sendError(res, 'Admin session required', 403, 'FORBIDDEN');
  }

  const scope = authContext.scope || orgScopeService.buildActorScope(authContext.actor);
  const orgRepo = deps.orgRepo || require('../../db/repositories/orgAccessRepo');

  if (method === 'GET' && subPath === '/business-units') {
    orgScopeService.assertPermission(scope, 'org.read');
    const allBus = await orgRepo.listBusinessUnits();
    const filtered = scope.isSuperadmin
      ? allBus
      : allBus.filter((bu) => scope.businessUnitIds.has(String(bu.id)));
    return sendSuccess(res, { businessUnits: filtered });
  }

  if (method === 'GET' && subPath === '/cities') {
    const buFilter = query && query.get('businessUnitId');
    orgScopeService.assertPermission(scope, 'org.read', { businessUnitId: buFilter || null });
    if (buFilter) {
      orgScopeService.assertBusinessUnitAccess(scope, buFilter);
    }
    const cities = await orgRepo.listCities({ businessUnitId: buFilter || null });
    const filtered = scope.isSuperadmin
      ? cities
      : (scope.role === 'business_unit_admin' || scope.role === 'finance_admin')
        ? cities.filter((c) => scope.businessUnitIds.has(String(c.business_unit_id)))
        : cities.filter((c) => scope.cityIds.has(String(c.id)));
    return sendSuccess(res, { cities: filtered });
  }

  if (method === 'GET' && subPath === '/zones') {
    const cityFilter = query && query.get('cityId');
    orgScopeService.assertPermission(scope, 'org.read', { cityId: cityFilter || null });
    if (cityFilter && scope.role === 'city_manager') {
      orgScopeService.assertCityAccess(scope, cityFilter);
    }
    const zones = await orgRepo.listZones({ cityId: cityFilter || null });
    const filtered = scope.isSuperadmin
      ? zones
      : zones.filter((z) => {
        if (scope.role === 'supervisor') return scope.zoneIds.has(String(z.id));
        if (scope.role === 'city_manager') return scope.cityIds.has(String(z.city_id));
        return scope.businessUnitIds.size > 0;
      });
    return sendSuccess(res, { zones: filtered });
  }

  return false;
}

module.exports = {
  handleOrgRoute
};
