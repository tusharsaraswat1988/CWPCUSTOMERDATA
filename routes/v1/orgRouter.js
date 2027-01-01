/**
 * /api/v1/org Domain Router (Packages A & B + WS-2C / GAP-024)
 * Enforces explicit BU / City / Zone scoping without sibling-city inference,
 * D-17 org.bu.manage / org.city.manage / org.zone.manage enforcement,
 * referential integrity checks, and soft-deactivation (is_active = FALSE).
 */
const adminStepUpService = require('../../services/adminStepUpService');
const { sendSuccess, sendError, readJsonBody } = require('./apiResponse');
const orgScopeService = require('../../services/orgScopeService');

async function handleOrgRoute({ method, subPath, query, req, res, authContext, deps = {} }) {
  if (!authContext || !authContext.actor) {
    return sendError(res, 'Authentication required', 401, 'UNAUTHORIZED');
  }
  if (authContext.actorType !== 'admin') {
    return sendError(res, 'Admin session required', 403, 'FORBIDDEN');
  }

  const scope = authContext.scope || orgScopeService.buildActorScope(authContext.actor);
  const orgRepo = deps.orgRepo || require('../../db/repositories/orgAccessRepo');
  const includeInactive = Boolean(query && query.get('includeInactive') === 'true');

  // --- Business Units ---
  if (method === 'GET' && subPath === '/business-units') {
    orgScopeService.assertPermission(scope, 'org.read');
    const allBus = await orgRepo.listBusinessUnits({ includeInactive });
    const filtered = scope.isSuperadmin
      ? allBus
      : allBus.filter((bu) => scope.businessUnitIds.has(String(bu.id)));
    return sendSuccess(res, { businessUnits: filtered });
  }

  if (method === 'POST' && subPath === '/business-units') {
    orgScopeService.assertPermission(scope, 'org.bu.manage');
    const rawBody = req ? await readJsonBody(req) : {};
    const body = orgScopeService.stripEscalationFields(rawBody);
    if (body.createOperationalCity) {
      orgScopeService.assertPermission(scope, 'org.city.manage');
    }
    const businessUnit = await orgRepo.createBusinessUnit(body);
    const operationalCity = businessUnit && businessUnit.operational_city ? businessUnit.operational_city : null;
    return sendSuccess(res, operationalCity ? { businessUnit, operationalCity } : { businessUnit }, 201);
  }

  const buIdMatch = subPath.match(/^\/business-units\/([^/]+)$/);
  if (buIdMatch) {
    const buId = decodeURIComponent(buIdMatch[1]);
    if (method === 'PATCH') {
      orgScopeService.assertPermission(scope, 'org.bu.manage', { businessUnitId: buId });
      const rawBody = req ? await readJsonBody(req) : {};
      const body = orgScopeService.stripEscalationFields(rawBody);
      const businessUnit = await orgRepo.updateBusinessUnit(buId, body);
      return sendSuccess(res, { businessUnit });
    }
    if (method === 'DELETE') {
      orgScopeService.assertPermission(scope, 'org.bu.manage', { businessUnitId: buId });
      const businessUnit = await orgRepo.deactivateBusinessUnit(buId);
      return sendSuccess(res, { businessUnit, deactivated: true });
    }
  }

  // --- Cities ---
  if (method === 'GET' && subPath === '/cities') {
    const buFilter = query && query.get('businessUnitId');
    orgScopeService.assertPermission(scope, 'org.read', { businessUnitId: buFilter || null });
    if (buFilter) {
      orgScopeService.assertBusinessUnitAccess(scope, buFilter);
    }
    const cities = await orgRepo.listCities({ businessUnitId: buFilter || null, includeInactive });
    const filtered = scope.isSuperadmin
      ? cities
      : (scope.role === 'business_unit_admin' || scope.role === 'finance_admin')
        ? cities.filter((c) => scope.businessUnitIds.has(String(c.business_unit_id)))
        : cities.filter((c) => scope.cityIds.has(String(c.id)));
    return sendSuccess(res, { cities: filtered });
  }

  if (method === 'POST' && subPath === '/cities') {
    orgScopeService.assertPermission(scope, 'org.city.manage');
    const rawBody = req ? await readJsonBody(req) : {};
    const body = orgScopeService.stripEscalationFields(rawBody);
    const buId = body.businessUnitId || body.business_unit_id || null;
    if (buId) orgScopeService.assertBusinessUnitAccess(scope, buId);
    const city = await orgRepo.createCity(body);
    return sendSuccess(res, { city }, 201);
  }

  const cityIdMatch = subPath.match(/^\/cities\/([^/]+)$/);
  if (cityIdMatch) {
    const cityId = decodeURIComponent(cityIdMatch[1]);
    if (method === 'PATCH') {
      orgScopeService.assertPermission(scope, 'org.city.manage', { cityId });
      const rawBody = req ? await readJsonBody(req) : {};
      const body = orgScopeService.stripEscalationFields(rawBody);
      const city = await orgRepo.updateCity(cityId, body);
      return sendSuccess(res, { city });
    }
    if (method === 'DELETE') {
      orgScopeService.assertPermission(scope, 'org.city.manage', { cityId });
      const city = await orgRepo.deactivateCity(cityId);
      return sendSuccess(res, { city, deactivated: true });
    }
  }

  // --- Zones ---
  if (method === 'GET' && subPath === '/zones') {
    const cityFilter = query && query.get('cityId');
    const buFilter = query && query.get('businessUnitId');
    orgScopeService.assertPermission(scope, 'org.read', { cityId: cityFilter || null, businessUnitId: buFilter || null });
    if (buFilter && !scope.isSuperadmin) {
      orgScopeService.assertBusinessUnitAccess(scope, buFilter);
    }
    if (cityFilter) {
      const targetCity = await orgRepo.getCityById(cityFilter);
      if (targetCity && !scope.isSuperadmin) {
        if (targetCity.business_unit_id) {
          orgScopeService.assertBusinessUnitAccess(scope, targetCity.business_unit_id);
        }
        if (scope.role === 'city_manager') {
          orgScopeService.assertCityAccess(scope, cityFilter, targetCity.business_unit_id || null);
        }
      } else if (!targetCity && scope.role === 'city_manager') {
        orgScopeService.assertCityAccess(scope, cityFilter);
      }
    }
    const zones = await orgRepo.listZones({ cityId: cityFilter || null, businessUnitId: buFilter || null, includeInactive });
    const filtered = scope.isSuperadmin
      ? zones
      : zones.filter((z) => {
        if (scope.role === 'supervisor') return scope.zoneIds.has(String(z.id));
        if (scope.role === 'city_manager') return scope.cityIds.has(String(z.city_id));
        if (scope.role === 'business_unit_admin' || scope.role === 'finance_admin') {
          return Boolean(z.business_unit_id && scope.businessUnitIds.has(String(z.business_unit_id)));
        }
        return false;
      });
    return sendSuccess(res, { zones: filtered });
  }

  if (method === 'POST' && subPath === '/zones') {
    const rawBody = req ? await readJsonBody(req) : {};
    const body = orgScopeService.stripEscalationFields(rawBody);
    const cityId = body.cityId || body.city_id || null;
    if (!cityId) {
      return sendError(res, 'cityId is required to create a zone', 400, 'VALIDATION_ERROR');
    }
    const city = await orgRepo.getCityById(cityId);
    if (!city) {
      return sendError(res, 'Target City not found', 404, 'CITY_NOT_FOUND');
    }
    orgScopeService.assertPermission(scope, 'org.zone.manage', {
      businessUnitId: city.business_unit_id,
      cityId: city.id
    });
    const zone = await orgRepo.createZone(body);
    return sendSuccess(res, { zone }, 201);
  }

  const zoneIdMatch = subPath.match(/^\/zones\/([^/]+)$/);
  if (zoneIdMatch) {
    const zoneId = decodeURIComponent(zoneIdMatch[1]);
    if (method === 'PATCH' || method === 'DELETE') {
      const existing = await orgRepo.getZoneById(zoneId);
      if (!existing) {
        return sendError(res, 'Zone not found', 404, 'NOT_FOUND');
      }
      orgScopeService.assertPermission(scope, 'org.zone.manage', {
        businessUnitId: existing.business_unit_id || null,
        cityId: existing.city_id || null
      });
      if (method === 'PATCH') {
        const rawBody = req ? await readJsonBody(req) : {};
        const body = orgScopeService.stripEscalationFields(rawBody);
        const zone = await orgRepo.updateZone(zoneId, body);
        return sendSuccess(res, { zone });
      }
      const zone = await orgRepo.deactivateZone(zoneId);
      return sendSuccess(res, { zone, deactivated: true });
    }
  }

  // --- Teams / Supervisors ---
  if (method === 'GET' && subPath === '/teams') {
    const buFilter = query && query.get('businessUnitId');
    const cityFilter = query && query.get('cityId');
    const zoneFilter = query && query.get('zoneId');
    orgScopeService.assertPermission(scope, 'org.read', {
      businessUnitId: buFilter || null,
      cityId: cityFilter || null,
      zoneId: zoneFilter || null
    });
    if (buFilter && !scope.isSuperadmin) {
      orgScopeService.assertBusinessUnitAccess(scope, buFilter);
    }
    if (cityFilter && !scope.isSuperadmin && scope.role === 'city_manager') {
      orgScopeService.assertCityAccess(scope, cityFilter, buFilter || null);
    }
    const teams = await orgRepo.listTeams({
      businessUnitId: buFilter || null,
      cityId: cityFilter || null,
      zoneId: zoneFilter || null,
      includeInactive
    });
    const filtered = scope.isSuperadmin
      ? teams
      : teams.filter((t) => {
        if (scope.role === 'supervisor') {
          return scope.zoneIds.has(String(t.zone_id)) || String(t.supervisor_id) === String(scope.staffId || scope.actorId || '');
        }
        if (scope.role === 'city_manager') return scope.cityIds.has(String(t.city_id));
        return scope.businessUnitIds.has(String(t.business_unit_id));
      });
    return sendSuccess(res, { teams: filtered });
  }

  if (method === 'POST' && subPath === '/teams') {
    const rawBody = req ? await readJsonBody(req) : {};
    const body = orgScopeService.stripEscalationFields(rawBody);
    const supervisorId = body.supervisorId || body.supervisor_id;
    if (!supervisorId) {
      return sendError(res, 'supervisorId is required', 400, 'VALIDATION_ERROR');
    }
    const supervisor = await orgRepo.getSupervisorById(supervisorId);
    if (!supervisor) {
      return sendError(res, 'Supervisor staff record not found', 404, 'NOT_FOUND');
    }
    orgScopeService.assertPermission(scope, 'org.zone.manage', {
      businessUnitId: body.businessUnitId || supervisor.business_unit_id || null,
      cityId: body.cityId || supervisor.city_id || null
    });
    const team = await orgRepo.assignTeamSupervisor(body);
    return sendSuccess(res, { team }, 201);
  }

  const teamIdMatch = subPath.match(/^\/teams\/([^/]+)$/);
  if (teamIdMatch) {
    const supervisorId = decodeURIComponent(teamIdMatch[1]);
    if (method === 'PATCH' || method === 'DELETE') {
      const supervisor = await orgRepo.getSupervisorById(supervisorId);
      if (!supervisor) {
        return sendError(res, 'Supervisor staff record not found', 404, 'NOT_FOUND');
      }
      orgScopeService.assertPermission(scope, 'org.zone.manage', {
        businessUnitId: supervisor.business_unit_id || null,
        cityId: supervisor.city_id || null
      });
      if (method === 'PATCH') {
        const rawBody = req ? await readJsonBody(req) : {};
        const body = orgScopeService.stripEscalationFields(rawBody);
        const team = await orgRepo.updateTeamSupervisor(supervisorId, body);
        return sendSuccess(res, { team });
      }
      const team = await orgRepo.updateTeamSupervisor(supervisorId, { isActive: false });
      return sendSuccess(res, { team, deactivated: true });
    }
  }

  // --- Operational Settings (getAdminSettings / saveAdminSettings parity) ---
  if (method === 'GET' && subPath === '/settings') {
    orgScopeService.assertPermission(scope, 'org.read');
    const settingsRepo = deps.settingsRepo || require('../../db/repositories').settings;
    try {
      const allSettings = (settingsRepo && typeof settingsRepo.getAllAppSettings === 'function')
        ? await settingsRepo.getAllAppSettings()
        : {};
      const rawH = allSettings.auto_verify_hours;
      const parsedH = (rawH && typeof rawH === 'object') ? Number(rawH.hours ?? rawH.value ?? 24) : Number(rawH ?? 24);
      const effectiveHours = (Number.isFinite(parsedH) && parsedH > 0) ? parsedH : 24;
      return sendSuccess(res, { settings: { ...allSettings, auto_verify_hours: effectiveHours } });
    } catch (_) {
      return sendSuccess(res, { settings: { auto_verify_hours: 24 } });
    }
  }

  if (method === 'PUT' && subPath === '/settings') {
    orgScopeService.assertPermission(scope, 'admin.users.manage');
    const body = req ? await readJsonBody(req) : {};
    const hours = Number(body.auto_verify_hours);
    if (!Number.isFinite(hours) || hours <= 0 || hours > 720) {
      return sendError(res, 'auto_verify_hours must be between 1 and 720', 400, 'VALIDATION_ERROR');
    }
    const polStep = await adminStepUpService.checkStepUpForRequest({
      req, authContext, actionKey: 'security.policy.modify', targetResourceId: 'auto_verify_hours', payload: { mode: String(hours) },
    });
    if (!polStep.ok) {
      return sendError(res, polStep.error, polStep.statusCode || 403, polStep.code || 'STEP_UP_REQUIRED', polStep.policy);
    }
    const settingsRepo = deps.settingsRepo || require('../../db/repositories').settings;
    if (settingsRepo && typeof settingsRepo.setAppSetting === 'function') {
      await settingsRepo.setAppSetting('auto_verify_hours', hours, scope.username || 'admin');
    }
    return sendSuccess(res, { settings: { auto_verify_hours: hours } });
  }

  // --- Audit Logs (getAuditLogs parity) ---
  if (method === 'GET' && subPath === '/audit-logs') {
    const entityType = query ? (query.get('entityType') || null) : null;
    const entityId = query ? (query.get('entityId') || null) : null;
    const rawLimit = query ? Number(query.get('limit') || 100) : 100;
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 500) : 100;

    if (entityType === 'customer' && entityId) {
      orgScopeService.assertPermission(scope, 'crm.customers.read');
      if (!scope.isSuperadmin) {
        const custRepo = deps.customersRepo || require('../../db/repositories').customers;
        const existing = custRepo && typeof custRepo.findById === 'function'
          ? await custRepo.findById(String(entityId).trim())
          : null;
        if (existing) {
          const missingBu = scope.businessUnitIds && scope.businessUnitIds.size > 0 && !existing.business_unit_id;
          const missingCity = scope.role === 'city_manager' && !existing.city_id;
          if (missingBu || missingCity) {
            return sendError(res, 'Forbidden: Customer is outside your assigned organizational scope', 403, 'ORG_SCOPE_DENIED');
          }
          orgScopeService.assertPermission(scope, 'crm.customers.read', {
            businessUnitId: existing.business_unit_id || null,
            cityId: existing.city_id || null
          });
        }
      }
    } else {
      orgScopeService.assertPermission(scope, 'org.read');
    }

    const auditRepo = deps.auditLogsRepo || require('../../db/repositories').auditLogs;
    const rawLogs = (auditRepo && typeof auditRepo.queryLogs === 'function')
      ? await auditRepo.queryLogs({ entityType, entityId, limit })
      : [];
    let logs = rawLogs;
    if (entityType === 'payment' && Array.isArray(rawLogs) && rawLogs.length > 0) {
      const dbMod = deps.db || require('../../db/index');
      if (dbMod && typeof dbMod.query === 'function') {
        const payIds = Array.from(new Set(
          rawLogs
            .map((l) => String(l.entity_id || l.entityId || '').trim())
            .filter((id) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))
        ));
        if (payIds.length > 0) {
          try {
            const pRes = await dbMod.query(
              `SELECT p.id, p.receipt_number, p.amount, cust.name AS customer_name
               FROM public.payments p
               LEFT JOIN public.customers cust ON cust.id = p.customer_id
               WHERE p.id = ANY($1::uuid[])`,
              [payIds]
            );
            const map = new Map(pRes.rows.map((r) => [String(r.id), r]));
            logs = rawLogs.map((l) => {
              const info = map.get(String(l.entity_id || l.entityId || '').trim());
              return info
                ? { ...l, customer_name: info.customer_name || null, receipt_number: info.receipt_number || null, payment_amount: info.amount }
                : l;
            });
          } catch {
            // Keep raw logs if enrichment lookup is unavailable
          }
        }
      }
    }
    return sendSuccess(res, { logs });
  }

  return false;
}

module.exports = {
  handleOrgRoute
};
