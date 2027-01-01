/**
 * /api/v1/crm Domain Router (Packages A, C & D)
 */
const adminStepUpService = require('../../services/adminStepUpService');
const { sendSuccess, sendError, readJsonBody } = require('./apiResponse');
const defaultCrmService = require('../../services/crmService');
const orgScopeService = require('../../services/orgScopeService');
const defaultDb = require('../../db');
const { normalizeIndianMobile, isValidIndianMobile } = require('../../utils/phoneUtils');
const addressFoundationService = require('../../services/addressFoundationService');

function filterRecordsByScope(scope, records) {
  if (!Array.isArray(records)) return [];
  if (!scope || scope.isSuperadmin) return records;
  return records.filter((rec) => {
    const buId = rec.businessUnitId || rec.business_unit_id || null;
    const cityId = rec.cityId || rec.city_id || null;
    if (scope.businessUnitIds && scope.businessUnitIds.size > 0 && (!buId || !scope.businessUnitIds.has(String(buId)))) {
      return false;
    }
    if (scope.role === 'city_manager' && (!cityId || !scope.cityIds.has(String(cityId)))) {
      return false;
    }
    return true;
  });
}

async function assertTargetCustomerScope(scope, permission, customerId, repos) {
  if (!customerId || !scope || scope.isSuperadmin) return null;
  const existing = await repos.customers.findById(String(customerId).trim());
  if (!existing) return null;
  const missingBu = scope.businessUnitIds && scope.businessUnitIds.size > 0 && !existing.business_unit_id;
  const missingCity = scope.role === 'city_manager' && !existing.city_id;
  if (missingBu || missingCity) {
    const err = new Error('Forbidden: Customer is outside your assigned organizational scope');
    err.statusCode = 403;
    err.code = 'ORG_SCOPE_DENIED';
    throw err;
  }
  orgScopeService.assertPermission(scope, permission, {
    businessUnitId: existing.business_unit_id || null,
    cityId: existing.city_id || null
  });
  return existing;
}

async function handleCrmRoute({ method, subPath, req, res, authContext, deps = {} }) {
  if (!authContext || !authContext.actor) {
    return sendError(res, 'Authentication required', 401, 'UNAUTHORIZED');
  }

  const scope = authContext.scope || orgScopeService.buildActorScope(authContext.actor);
  const actorName = scope.username || scope.customerId || 'admin';
  const db = deps.db || defaultDb;
  const repos = deps.repos || require('../../db/repositories');
  const { createGstinLookupService } = require('../../services/gstinLookupService');
  const { requireIdempotencyKey, runWithDbIdempotency } = require('../../services/idempotencyPgHelper');
  const gstinSvc = deps.gstinLookupService || createGstinLookupService({ db, repos });

  // GET /api/v1/crm/customers/:id/gst-registrations (Admin BU/City OR customer self-read)
  const gstListMatch = subPath.match(/^\/customers\/([^/]+)\/gst-registrations$/);
  if (method === 'GET' && gstListMatch) {
    const custId = decodeURIComponent(gstListMatch[1]);
    if (authContext.actorType === 'customer' || scope.role === 'customer') {
      orgScopeService.assertPermission(scope, 'portal.self.read', { customerId: custId });
      if (String(scope.customerId) !== String(custId)) {
        return sendError(res, 'Forbidden: Cannot access another customer GST registrations', 403, 'SCOPE_FORBIDDEN');
      }
    } else {
      try {
        orgScopeService.assertPermission(scope, 'crm.gstin.lookup');
      } catch (_) {
        orgScopeService.assertPermission(scope, 'crm.customers.read');
      }
      const existingCust = await repos.customers.findById(custId);
      if (!existingCust) return sendError(res, 'Customer not found', 404, 'CUSTOMER_NOT_FOUND');
      await assertTargetCustomerScope(scope, 'crm.customers.read', custId, repos);
    }
    const registrations = await gstinSvc.listCustomerGstRegistrations(custId);
    if (repos?.auditLogs?.logChange) {
      await repos.auditLogs.logChange({
        entityType: 'customer_gst_registration',
        entityId: custId,
        action: 'CUSTOMER_GSTIN_LIST_ACCESSED',
        changedBy: actorName,
        afterState: { count: registrations.length },
      }).catch(() => null);
    }
    return sendSuccess(res, { registrations });
  }

  if (authContext.actorType !== 'admin') {
    return sendError(res, 'Admin session required', 403, 'FORBIDDEN');
  }

  // POST /api/v1/crm/gstin/lookup (Preview only; never silently overwrites customer master)
  if (method === 'POST' && subPath === '/gstin/lookup') {
    orgScopeService.assertPermission(scope, 'crm.gstin.lookup');
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const result = await gstinSvc.lookupGstin({
      gstin: body.gstin,
      forceRefresh: Boolean(body.forceRefresh),
      customerId: body.customerId || null,
      actor: actorName,
      scope,
    });
    return sendSuccess(res, result);
  }

  // POST /api/v1/crm/customers/:id/gst-registrations (Review-before-save)
  const gstSaveMatch = subPath.match(/^\/customers\/([^/]+)\/gst-registrations$/);
  if (method === 'POST' && gstSaveMatch) {
    const custId = decodeURIComponent(gstSaveMatch[1]);
    orgScopeService.assertPermission(scope, 'crm.gstin.manage');
    const existingCust = await repos.customers.findById(custId);
    if (!existingCust) return sendError(res, 'Customer not found', 404, 'CUSTOMER_NOT_FOUND');
    await assertTargetCustomerScope(scope, 'crm.gstin.manage', custId, repos);
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const idempotencyKey = requireIdempotencyKey(req, body);

    const out = await db.withTransaction(async (client) => {
      return runWithDbIdempotency(client, {
        operation: 'save_customer_gstin',
        scopeId: custId,
        idempotencyKey,
        payload: { custId, ...body },
        statusCode: 201,
        handler: async () => {
          const registration = await gstinSvc.saveCustomerGstRegistration(client, {
            customerId: custId,
            gstin: body.gstin,
            legalName: body.legalName,
            tradeName: body.tradeName || null,
            stateCode: body.stateCode || null,
            principalPlaceOfBusiness: body.principalPlaceOfBusiness || null,
            constitutionOfBusiness: body.constitutionOfBusiness || null,
            registrationDate: body.registrationDate || null,
            jurisdictionInfo: body.jurisdictionInfo || {},
            isDefault: Boolean(body.isDefault),
            verificationLogId: body.verificationLogId || null,
            manualPortalEvidence: body.manualPortalEvidence || null,
            actor: actorName,
          });
          return { registration };
        },
      });
    });
    return sendSuccess(res, out.body, out.statusCode);
  }

  // PATCH /api/v1/crm/customers/:id/gst-registrations/:regId (Set default or deactivate)
  const gstPatchMatch = subPath.match(/^\/customers\/([^/]+)\/gst-registrations\/([^/]+)$/);
  if (method === 'PATCH' && gstPatchMatch) {
    const custId = decodeURIComponent(gstPatchMatch[1]);
    const regId = decodeURIComponent(gstPatchMatch[2]);
    orgScopeService.assertPermission(scope, 'crm.gstin.manage');
    const existingCust = await repos.customers.findById(custId);
    if (!existingCust) return sendError(res, 'Customer not found', 404, 'CUSTOMER_NOT_FOUND');
    await assertTargetCustomerScope(scope, 'crm.gstin.manage', custId, repos);
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const idempotencyKey = requireIdempotencyKey(req, body);

    const out = await db.withTransaction(async (client) => {
      return runWithDbIdempotency(client, {
        operation: 'update_customer_gstin',
        scopeId: regId,
        idempotencyKey,
        payload: { custId, regId, ...body },
        statusCode: 200,
        handler: async () => {
          const registration = await gstinSvc.updateCustomerGstRegistration(client, {
            customerId: custId,
            regId,
            isDefault: body.isDefault,
            isActive: body.isActive,
            deactivationReason: body.deactivationReason || null,
            actor: actorName,
          });
          return { registration };
        },
      });
    });
    return sendSuccess(res, out.body, out.statusCode);
  }

  const crmService = deps.crmService || defaultCrmService;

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

  // DELETE /api/v1/crm/vehicles/:id
  const deleteVehicleMatch = subPath.match(/^\/vehicles\/([^/]+)$/);
  if (method === 'DELETE' && deleteVehicleMatch) {
    orgScopeService.assertPermission(scope, 'crm.asset.delete');
    const vehicleId = decodeURIComponent(deleteVehicleMatch[1]);
    const dvStep = await adminStepUpService.checkStepUpForRequest({
      req, authContext, actionKey: 'ops.bulk_destructive', targetResourceId: vehicleId, payload: { entityType: 'vehicle', operation: 'delete' },
    });
    if (!dvStep.ok) return sendError(res, dvStep.error, dvStep.statusCode || 403, dvStep.code || 'STEP_UP_REQUIRED', dvStep.policy);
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
    const dsStep = await adminStepUpService.checkStepUpForRequest({
      req, authContext, actionKey: 'ops.bulk_destructive', targetResourceId: solarId, payload: { entityType: 'solar_installation', operation: 'delete' },
    });
    if (!dsStep.ok) return sendError(res, dsStep.error, dsStep.statusCode || 403, dsStep.code || 'STEP_UP_REQUIRED', dsStep.policy);
    const result = await crmService.deleteSolarInstallationGuarded(solarId, {
      scope,
      actor: actorName,
      deps: deps.crmDeps || {}
    });
    return sendSuccess(res, result, 200);
  }

  const adminService = deps.adminService || require('../../services/adminService');
  const bookingService = deps.bookingService || require('../../services/bookingService');
  const urlObj = new URL(req.url, 'http://localhost');

  // GET /api/v1/crm/customers
  if (method === 'GET' && subPath === '/customers') {
    const buFilter = urlObj.searchParams.get('businessUnitId') || null;
    const cityFilter = urlObj.searchParams.get('cityId') || null;
    orgScopeService.assertPermission(scope, 'crm.customers.read', { businessUnitId: buFilter, cityId: cityFilter });
    if (buFilter) orgScopeService.assertBusinessUnitAccess(scope, buFilter);
    if (cityFilter) orgScopeService.assertCityAccess(scope, cityFilter, buFilter || null);

    const rawPage = urlObj.searchParams.get('page');
    const rawLimit = urlObj.searchParams.get('limit') ?? urlObj.searchParams.get('pageSize');
    const page = rawPage === null || rawPage === '' ? 1 : Number(rawPage);
    const limit = rawLimit === null || rawLimit === '' ? 50 : Number(rawLimit);
    if (!Number.isInteger(page) || page < 1) {
      return sendError(res, 'page must be a positive integer (>= 1)', 400, 'INVALID_PAGINATION');
    }
    if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
      return sendError(res, 'limit must be an integer between 1 and 200', 400, 'INVALID_PAGINATION');
    }

    const sortBy = (urlObj.searchParams.get('sortBy') || 'created_at').trim();
    const sortDir = (urlObj.searchParams.get('sortDir') || 'desc').trim().toLowerCase();
    const allowedSortBy = new Set(['created_at', 'updated_at', 'name', 'phone', 'status', 'customer_code']);
    if (!allowedSortBy.has(sortBy)) {
      return sendError(res, 'Invalid sortBy parameter', 400, 'INVALID_SORT');
    }
    if (sortDir !== 'asc' && sortDir !== 'desc') {
      return sendError(res, 'sortDir must be asc or desc', 400, 'INVALID_SORT');
    }

    const search = (urlObj.searchParams.get('search') || '').trim();
    const status = (urlObj.searchParams.get('status') || 'all').trim();
    const relationship = (urlObj.searchParams.get('relationship') || 'all').trim();
    const serviceCategory = (urlObj.searchParams.get('serviceCategory') || 'all').trim();
    const routeId = urlObj.searchParams.get('routeId') || null;
    const staffAssignment = (urlObj.searchParams.get('staffAssignment') || 'all').trim();
    const seaterType = (urlObj.searchParams.get('seaterType') || 'all').trim();
    const includeSummary = urlObj.searchParams.get('includeSummary') !== 'false';

    if (typeof adminService.listCustomersPaginated === 'function') {
      const result = await adminService.listCustomersPaginated({
        page,
        limit,
        search,
        status,
        businessUnitId: buFilter,
        cityId: cityFilter,
        relationship,
        serviceCategory,
        routeId,
        staffAssignment,
        seaterType,
        sortBy,
        sortDir,
        scope,
        includeSummary
      });
      return sendSuccess(res, result);
    }

    // Fallback for mocked deps.adminService in unit tests
    const all = await adminService.getAllCustomers();
    const scoped = filterRecordsByScope(scope, all);
    const total = scoped.length;
    const start = (page - 1) * limit;
    const paged = scoped.slice(start, start + limit);
    return sendSuccess(res, {
      customers: paged,
      pagination: {
        page,
        limit,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / limit),
        hasNext: start + paged.length < total,
        hasPrev: page > 1
      }
    });
  }

  // GET /api/v1/crm/customers/lookup-phone
  if (method === 'GET' && subPath === '/customers/lookup-phone') {
    orgScopeService.assertPermission(scope, 'crm.customers.read');
    const rawPhone = (urlObj.searchParams.get('phone') || '').trim();
    const excludeId = urlObj.searchParams.get('excludeId') || null;
    if (!rawPhone || !isValidIndianMobile(rawPhone)) {
      return sendSuccess(res, { valid: false, phone: '', customer: null, lead: null });
    }
    const matchRes = await adminService.lookupPhoneMatch(rawPhone, { excludeId });
    return sendSuccess(res, matchRes);
  }

  // POST /api/v1/crm/customers/onboard (Canonical atomic onboarding orchestration)
  if (method === 'POST' && subPath === '/customers/onboard') {
    orgScopeService.assertPermission(scope, 'crm.customers.write');
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const requestedItems = Array.isArray(body.items) ? body.items : [];
    const profileOnly = Boolean(body.profileOnly || requestedItems.length === 0);
    if (!profileOnly && requestedItems.length > 0) {
      orgScopeService.assertPermission(scope, 'ops.bookings.manage');
    }
    const onboardingService = deps.customerOnboardingService || require('../../services/customerOnboardingService');
    const result = await onboardingService.onboardCustomerWithServices(body, {
      actor: actorName,
      scope,
    });
    deps.invalidateLiveCustomersCache?.();
    const statusCode = result.customerCreated ? 201 : 200;
    return sendSuccess(res, result, statusCode);
  }

  // POST /api/v1/crm/customers/:id/onboard-items (Safe retry of failed/incomplete onboarding items only)
  const onboardItemsMatch = subPath.match(/^\/customers\/([^/]+)\/onboard-items$/);
  if (method === 'POST' && onboardItemsMatch) {
    const custId = decodeURIComponent(onboardItemsMatch[1]);
    orgScopeService.assertPermission(scope, 'ops.bookings.manage');
    await assertTargetCustomerScope(scope, 'ops.bookings.manage', custId, repos);
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const onboardingService = deps.customerOnboardingService || require('../../services/customerOnboardingService');
    const result = await onboardingService.onboardItemsForExistingCustomer(custId, body, {
      actor: actorName,
      scope,
    });
    deps.invalidateLiveCustomersCache?.();
    return sendSuccess(res, result, 200);
  }

  // POST /api/v1/crm/customers
  if (method === 'POST' && subPath === '/customers') {
    const raw = await readJsonBody(req);
    const cust = raw.customerData || raw;
    const isLeadSave = Boolean(cust.isLead || cust.tag === 'lead');
    orgScopeService.assertPermission(scope, isLeadSave ? 'crm.leads.write' : 'crm.customers.write', {
      businessUnitId: cust.businessUnitId || cust.business_unit_id || null,
      cityId: cust.cityId || cust.city_id || null
    });
    if (!scope.isSuperadmin) {
      if (!cust.businessUnitId && !cust.business_unit_id && scope.businessUnitIds?.size > 0) {
        cust.businessUnitId = Array.from(scope.businessUnitIds)[0];
      }
      if (scope.role === 'city_manager' && !cust.cityId && !cust.city_id && scope.cityIds?.size > 0) {
        cust.cityId = Array.from(scope.cityIds)[0];
      }
    }
    const rawName = String(cust.customerName || cust.name || '').trim();
    if (!rawName) return sendError(res, 'Customer name is required.', 400, 'VALIDATION_ERROR');
    const rawPhone = String(cust.customerNumber || cust.phone || cust.custPhone || cust.mobile || '').trim();
    if (rawPhone) {
      if (!isValidIndianMobile(rawPhone)) return sendError(res, 'Please enter a valid 10-digit Indian mobile number.', 400, 'VALIDATION_ERROR');
      const norm = normalizeIndianMobile(rawPhone);
      cust.customerNumber = norm;
      if (cust.phone !== undefined) cust.phone = norm;
    } else if (!isLeadSave) {
      return sendError(res, 'Please enter a valid 10-digit Indian mobile number.', 400, 'VALIDATION_ERROR');
    }
    const resObj = await adminService.saveCustomer(cust, actorName, { scope });
    if (!resObj || resObj.success === false) {
      return sendError(res, resObj?.error || 'Failed to save customer.', resObj?.statusCode || 400, 'SAVE_FAILED');
    }
    deps.invalidateLiveCustomersCache?.();
    return sendSuccess(res, resObj, 201);
  }

  // PATCH /api/v1/crm/customers/:id
  const custPatchMatch = subPath.match(/^\/customers\/([^/]+)$/);
  if (method === 'PATCH' && custPatchMatch) {
    const custId = decodeURIComponent(custPatchMatch[1]);
    const raw = await readJsonBody(req);
    const cust = { ...(raw.customerData || raw), id: custId };
    orgScopeService.assertPermission(scope, 'crm.customers.write', {
      businessUnitId: cust.businessUnitId || cust.business_unit_id || null,
      cityId: cust.cityId || cust.city_id || null
    });
    await assertTargetCustomerScope(scope, 'crm.customers.write', custId, repos);
    const rawPatchPhone = (cust.customerNumber ?? cust.phone ?? cust.custPhone ?? cust.mobile);
    if (rawPatchPhone !== undefined && String(rawPatchPhone).trim() !== '') {
      if (!isValidIndianMobile(rawPatchPhone)) {
        return sendError(res, 'Please enter a valid 10-digit Indian mobile number.', 400, 'VALIDATION_ERROR');
      }
      const normPatch = normalizeIndianMobile(rawPatchPhone);
      if (cust.customerNumber !== undefined) cust.customerNumber = normPatch;
      if (cust.phone !== undefined) cust.phone = normPatch;
      if (cust.custPhone !== undefined) cust.custPhone = normPatch;
      if (cust.mobile !== undefined) cust.mobile = normPatch;
    }
    const resObj = await adminService.updateCustomer(cust, actorName);
    if (!resObj || resObj.success === false) {
      return sendError(res, resObj?.error || 'Failed to update customer.', resObj?.statusCode || 400, 'UPDATE_FAILED');
    }
    deps.invalidateLiveCustomersCache?.();
    return sendSuccess(res, resObj);
  }

  // POST /api/v1/crm/customers/:id/status
  const custStatusMatch = subPath.match(/^\/customers\/([^/]+)\/status$/);
  if (method === 'POST' && custStatusMatch) {
    const custId = decodeURIComponent(custStatusMatch[1]);
    const body = await readJsonBody(req);
    orgScopeService.assertPermission(scope, 'crm.customers.write');
    await assertTargetCustomerScope(scope, 'crm.customers.write', custId, repos);
    const resObj = await adminService.toggleCustomerActive(custId, {
      isActive: body.isActive,
      reason: body.reason || null,
      adminUser: actorName
    });
    if (!resObj || resObj.success === false) {
      return sendError(res, resObj?.error || 'Failed to update status.', resObj?.statusCode || 400, resObj?.code || 'STATUS_FAILED');
    }
    deps.invalidateLiveCustomersCache?.();
    return sendSuccess(res, resObj);
  }

  // POST /api/v1/crm/customers/:id/archive
  const custArchiveMatch = subPath.match(/^\/customers\/([^/]+)\/archive$/);
  if (method === 'POST' && custArchiveMatch) {
    const custId = decodeURIComponent(custArchiveMatch[1]);
    const body = await readJsonBody(req);
    orgScopeService.assertPermission(scope, 'crm.asset.delete');
    await assertTargetCustomerScope(scope, 'crm.asset.delete', custId, repos);
    const caStep = await adminStepUpService.checkStepUpForRequest({
      req, authContext, actionKey: 'ops.bulk_destructive', targetResourceId: custId, payload: { entityType: 'customer', operation: 'archive' },
    });
    if (!caStep.ok) return sendError(res, caStep.error, caStep.statusCode || 403, caStep.code || 'STEP_UP_REQUIRED', caStep.policy);
    const resObj = await adminService.archiveCustomer(custId, {
      reason: body.reason || 'Archived by administrator',
      adminUser: actorName
    });
    if (!resObj || resObj.success === false) {
      return sendError(res, resObj?.error || 'Failed to archive customer.', resObj?.statusCode || 400, resObj?.code || 'ARCHIVE_FAILED');
    }
    deps.invalidateLiveCustomersCache?.();
    return sendSuccess(res, resObj);
  }

  // GET /api/v1/crm/customers/:id/profile
  const custProfileMatch = subPath.match(/^\/customers\/([^/]+)\/profile$/);
  if (method === 'GET' && custProfileMatch) {
    const customerId = decodeURIComponent(custProfileMatch[1]);
    orgScopeService.assertPermission(scope, 'crm.customers.read');
    const customer = await repos.customers.findById(customerId);
    if (!customer) return sendError(res, 'Customer not found', 404, 'NOT_FOUND');
    await assertTargetCustomerScope(scope, 'crm.customers.read', customer.id, repos);
    const tblFlagsRes = await db.query(
      `SELECT (to_regclass('public.entitlement_accounts') IS NOT NULL) AS ent_ready,
              (to_regclass('public.contracts') IS NOT NULL) AS contracts_ready,
              (to_regclass('public.work_occurrences') IS NOT NULL) AS wo_ready`
    ).catch(() => ({ rows: [{}] }));
    const tblFlags = tblFlagsRes.rows[0] || {};
    const [addresses, vehicles, solarInstallations, bookings, serviceJobs, workOccurrences, consumables, contracts, entitlements] = await Promise.all([
      repos.serviceLocations.findByCustomerId(customer.id),
      repos.vehicles.findByCustomerId(customer.id),
      repos.solarInstallations.findByCustomerId(customer.id),
      repos.bookings.findAll({ customerId: customer.id }),
      repos.serviceJobs.findByCustomerId(customer.id),
      tblFlags.wo_ready
        ? db.query(
            `SELECT wo.*,
                    c.contract_number,
                    c.contract_type,
                    p.name AS package_name,
                    st.name AS assigned_staff_name,
                    si.site_label,
                    si.panel_count
             FROM public.work_occurrences wo
             LEFT JOIN public.contracts c ON c.id = wo.contract_id
             LEFT JOIN public.packages p ON p.id = c.package_id
             LEFT JOIN public.staff st ON st.id = wo.assigned_staff_id
             LEFT JOIN public.solar_installations si ON si.id = wo.solar_installation_id
             WHERE wo.customer_id = $1
             ORDER BY wo.scheduled_date ASC, wo.contract_visit_number ASC NULLS LAST`,
            [customer.id]
          ).then((r) => r.rows).catch(() => [])
        : Promise.resolve([]),
      repos.bookingConsumables ? repos.bookingConsumables.findByCustomerId(customer.id).catch(() => []) : Promise.resolve([]),
      tblFlags.contracts_ready
        ? db.query(
            `SELECT cnt.*,
                    p.name AS package_name,
                    st.name AS assigned_staff_name,
                    (SELECT r.name
                     FROM public.route_stops rs
                     JOIN public.routes r ON r.id = rs.route_id AND r.is_active = TRUE
                     WHERE rs.is_active = TRUE
                       AND (rs.vehicle_id = cnt.asset_id OR EXISTS (
                         SELECT 1 FROM public.contract_assets ca2
                         WHERE ca2.contract_id = cnt.id AND ca2.is_active = TRUE AND ca2.asset_id = rs.vehicle_id
                       ))
                     ORDER BY rs.updated_at DESC NULLS LAST
                     LIMIT 1) AS route_name,
                    (SELECT COALESCE(json_agg(json_build_object(
                       'id', ca.id,
                       'asset_type', ca.asset_type,
                       'asset_id', ca.asset_id,
                       'rotation_order', ca.rotation_order,
                       'effective_from', ca.effective_from,
                       'effective_to', ca.effective_to,
                       'is_active', ca.is_active,
                       'registration_no', v.registration_no,
                       'car_model', v.car_model
                     ) ORDER BY ca.rotation_order ASC), '[]'::json)
                     FROM public.contract_assets ca
                     LEFT JOIN public.vehicles v ON ca.asset_type = 'vehicle' AND v.id = ca.asset_id
                     WHERE ca.contract_id = cnt.id AND ca.is_active = TRUE) AS contract_assets
             FROM public.contracts cnt
             LEFT JOIN public.packages p ON p.id = cnt.package_id
             LEFT JOIN public.staff st ON st.id = cnt.assigned_staff_id
             WHERE cnt.customer_id = $1
             ORDER BY cnt.created_at DESC`,
            [customer.id]
          ).then((r) => r.rows).catch(() =>
            db.query('SELECT * FROM public.contracts WHERE customer_id = $1 ORDER BY created_at DESC', [customer.id]).then((r) => r.rows).catch(() => [])
          )
        : Promise.resolve([]),
      tblFlags.ent_ready
        ? db.query(
            `SELECT ea.*, ps.sale_reference, ps.pricing_snapshot, p.name AS package_name, s.name AS service_name
             FROM public.entitlement_accounts ea
             LEFT JOIN public.purchase_snapshots ps ON ps.id = ea.purchase_snapshot_id
             LEFT JOIN public.packages p ON p.id = ps.package_id
             LEFT JOIN public.services s ON s.id = ea.service_id
             WHERE ea.customer_id = $1
             ORDER BY ea.created_at DESC`,
            [customer.id]
          ).then((r) => r.rows).catch(() => [])
        : Promise.resolve([])
    ]);
    return sendSuccess(res, {
      persistenceMode: 'postgresql',
      profile: {
        viewOnly: true,
        customer: typeof adminService.omitLeadAttributionFields === 'function'
          ? adminService.omitLeadAttributionFields(customer)
          : customer,
        addresses: (addresses || []).map(addressFoundationService.formatLocationRecord),
        vehicles,
        solarInstallations,
        bookings,
        serviceJobs,
        workOccurrences,
        consumables,
        contracts,
        entitlements
      }
    });
  }

  // GET /api/v1/crm/locations/config
  if (method === 'GET' && subPath === '/locations/config') {
    orgScopeService.assertPermission(scope, 'crm.customers.read');
    return sendSuccess(res, {
      identities: addressFoundationService.ADDRESS_IDENTITIES,
      addressTypes: addressFoundationService.ADDRESS_TYPES,
      pinCodeRequired: false
    });
  }

  // GET /api/v1/crm/locations/localities
  if (method === 'GET' && subPath === '/locations/localities') {
    orgScopeService.assertPermission(scope, 'crm.customers.read');
    const q = urlObj.searchParams.get('q') || '';
    const limit = urlObj.searchParams.get('limit') || 20;
    const localities = await repos.serviceLocations.listLocalitySuggestions(q, { limit });
    return sendSuccess(res, { localities });
  }

  // GET /api/v1/crm/locations/map-config
  if (method === 'GET' && subPath === '/locations/map-config') {
    orgScopeService.assertPermission(scope, 'crm.customers.read');
    const apiKey = String(process.env.GOOGLE_MAPS_API_KEY || '').trim();
    return sendSuccess(res, {
      provider: apiKey ? 'google_maps' : 'manual',
      googleMapsEnabled: Boolean(apiKey),
      googleMapsApiKey: apiKey || null
    });
  }

  // GET /api/v1/crm/locations/geocode?q=...
  if (method === 'GET' && subPath === '/locations/geocode') {
    orgScopeService.assertPermission(scope, 'crm.customers.read');
    const q = String(urlObj.searchParams.get('q') || '').trim();
    if (!q || q.length < 2) {
      return sendSuccess(res, { results: [], geocodeEnabled: Boolean(process.env.GOOGLE_MAPS_API_KEY) });
    }
    const apiKey = String(process.env.GOOGLE_MAPS_API_KEY || '').trim();
    if (!apiKey) {
      return sendSuccess(res, { results: [], geocodeEnabled: false });
    }
    try {
      const geoRes = await fetch(
        `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(q)}&region=in&key=${encodeURIComponent(apiKey)}`
      );
      const geoJson = await geoRes.json();
      const results = Array.isArray(geoJson?.results)
        ? geoJson.results.slice(0, 5).map((item) => ({
            formattedAddress: item.formatted_address,
            latitude: item.geometry?.location?.lat ?? null,
            longitude: item.geometry?.location?.lng ?? null,
            placeId: item.place_id || null
          })).filter((r) => r.latitude !== null && r.longitude !== null)
        : [];
      return sendSuccess(res, {
        geocodeEnabled: true,
        status: geoJson?.status || 'UNKNOWN',
        results
      });
    } catch (err) {
      return sendSuccess(res, { geocodeEnabled: true, results: [], error: 'Geocoding lookup failed' });
    }
  }

  // GET /api/v1/crm/locations/resolve-maps-url?url=...
  if (method === 'GET' && subPath === '/locations/resolve-maps-url') {
    orgScopeService.assertPermission(scope, 'crm.customers.read');
    const rawUrl = String(urlObj.searchParams.get('url') || '').trim();
    if (!rawUrl) {
      return sendError(res, 'Google Maps URL is required.', 400, 'INVALID_URL');
    }
    const result = await addressFoundationService.resolveGoogleMapsUrl(rawUrl);
    if (!result.validUrl) {
      return sendError(res, result.error || 'Invalid Google Maps URL.', 400, 'INVALID_URL');
    }
    return sendSuccess(res, result);
  }

  // GET /api/v1/crm/customers/:id/locations
  const custLocListMatch = subPath.match(/^\/customers\/([^/]+)\/locations$/);
  if (method === 'GET' && custLocListMatch) {
    const customerId = decodeURIComponent(custLocListMatch[1]);
    if (authContext.actorType === 'customer' || scope.role === 'customer') {
      orgScopeService.assertPermission(scope, 'portal.self.read', { customerId });
      if (String(scope.customerId) !== String(customerId)) {
        return sendError(res, 'Forbidden: Cannot access another customer locations', 403, 'SCOPE_DENIED');
      }
    } else {
      orgScopeService.assertPermission(scope, 'crm.customers.read');
      const existingCust = await repos.customers.findById(customerId);
      if (!existingCust) return sendError(res, 'Customer not found', 404, 'CUSTOMER_NOT_FOUND');
      await assertTargetCustomerScope(scope, 'crm.customers.read', customerId, repos);
    }
    const locations = await repos.serviceLocations.findByCustomerId(customerId);
    return sendSuccess(res, {
      locations: (locations || []).map(addressFoundationService.formatLocationRecord)
    });
  }

  // GET /api/v1/crm/customers/:id/timeline
  const custTimelineMatch = subPath.match(/^\/customers\/([^/]+)\/timeline$/);
  if (method === 'GET' && custTimelineMatch) {
    const customerId = decodeURIComponent(custTimelineMatch[1]);
    orgScopeService.assertPermission(scope, 'crm.customers.read');
    await assertTargetCustomerScope(scope, 'crm.customers.read', customerId, repos);
    const limitParam = urlObj.searchParams.get('limit');
    const result = await bookingService.getCustomerTimeline(customerId, { limit: limitParam ? Number(limitParam) : undefined });
    return sendSuccess(res, { ...result, persistenceMode: 'postgresql' });
  }

  // POST /api/v1/crm/locations
  if (method === 'POST' && subPath === '/locations') {
    orgScopeService.assertPermission(scope, 'crm.customers.write');
    const raw = await readJsonBody(req);
    const d = raw.location || raw;
    const customerId = d.customerId || d.customer_id || raw.customerId;
    const cust = customerId ? await repos.customers.findById(customerId) : null;
    if (!cust) return sendError(res, 'Customer not found', 404, 'NOT_FOUND');
    await assertTargetCustomerScope(scope, 'crm.customers.write', cust.id, repos);

    const locId = d.locationId || d.id || null;
    if (locId) {
      const existingLoc = await repos.serviceLocations.findById(locId);
      if (!existingLoc) return sendError(res, 'Location not found', 404, 'NOT_FOUND');
      if (String(existingLoc.customer_id) !== String(cust.id)) {
        return sendError(res, 'Forbidden: Location does not belong to target customer', 403, 'SCOPE_DENIED');
      }
      // Primary-only toggle without re-submitting full address fields
      const isPrimaryToggleOnly = d.isPrimary !== undefined &&
        d.label === undefined && d.addressType === undefined && d.address_type === undefined &&
        d.houseUnitDetails === undefined && d.house_unit_details === undefined &&
        d.locality === undefined && d.addressText === undefined && d.address_text === undefined;
      if (isPrimaryToggleOnly) {
        const updated = await repos.serviceLocations.setPrimary(cust.id, existingLoc.id);
        deps.invalidateLiveCustomersCache?.();
        return sendSuccess(res, { location: addressFoundationService.formatLocationRecord(updated) });
      }
    }

    const hasStructuredSignal = Boolean(
      d.addressVersion === 'v1' ||
      d.addressType !== undefined || d.address_type !== undefined ||
      d.houseUnitDetails !== undefined || d.house_unit_details !== undefined ||
      d.locality !== undefined ||
      d.buildingSociety !== undefined || d.building_society !== undefined ||
      d.streetRoad !== undefined || d.street_road !== undefined ||
      d.landmark !== undefined ||
      d.gateEntryInstructions !== undefined || d.gate_entry_instructions !== undefined ||
      d.addressNotes !== undefined || d.address_notes !== undefined ||
      d.onsiteContactName !== undefined || d.onsite_contact_name !== undefined ||
      d.onsiteContactMobile !== undefined || d.onsite_contact_mobile !== undefined
    );
    const hasLegacyText = Boolean(String(d.addressText || d.address_text || '').trim());
    const allowLegacyFallback = !hasStructuredSignal && hasLegacyText && d.addressVersion !== 'v1';

    const validation = addressFoundationService.validateStructuredAddress(d, { allowLegacyFallback });
    if (!validation.valid) {
      return sendError(res, validation.message, 400, 'VALIDATION_ERROR', { errors: validation.errors });
    }
    const vData = validation.data;

    let location = null;
    if (locId) {
      location = await repos.serviceLocations.updateLocation(locId, {
        label: vData.label,
        locationName: vData.locationName,
        addressType: vData.addressType,
        addressText: vData.addressText,
        addressTextHi: d.addressTextHi !== undefined ? d.addressTextHi : d.address_text_hi,
        houseUnitDetails: vData.houseUnitDetails,
        locality: vData.locality,
        buildingSociety: vData.buildingSociety,
        streetRoad: vData.streetRoad,
        landmark: vData.landmark,
        gateEntryInstructions: vData.gateEntryInstructions,
        addressNotes: vData.addressNotes,
        onsiteContactName: vData.onsiteContactName,
        onsiteContactMobile: vData.onsiteContactMobile,
        needsAddressReview: vData.needsAddressReview,
        parkingDetails: vData.parkingDetails,
        googleMapsUrl: vData.googleMapsUrl,
        latitude: vData.latitude,
        longitude: vData.longitude,
        locationSource: vData.locationSource,
        locationVerifiedAt: vData.locationVerifiedAt,
        cityId: vData.cityId !== undefined ? vData.cityId : undefined,
        zoneId: vData.zoneId !== undefined ? vData.zoneId : undefined,
        isPrimary: d.isPrimary ?? d.is_primary
      });
      if (!location) return sendError(res, 'Location not found', 404, 'NOT_FOUND');
    } else {
      if (vData.houseUnitDetails && vData.locality) {
        const dup = await repos.serviceLocations.findDuplicateLocation({
          customerId: cust.id,
          label: vData.label,
          addressType: vData.addressType,
          houseUnitDetails: vData.houseUnitDetails,
          locality: vData.locality
        });
        if (dup) {
          return sendError(res, 'An identical active address already exists for this customer.', 409, 'DUPLICATE_LOCATION');
        }
      }
      location = await repos.serviceLocations.createLocation({
        customerId: cust.id,
        label: vData.label,
        locationName: vData.locationName,
        addressType: vData.addressType,
        addressText: vData.addressText,
        addressTextHi: d.addressTextHi || d.address_text_hi || null,
        houseUnitDetails: vData.houseUnitDetails,
        locality: vData.locality,
        buildingSociety: vData.buildingSociety,
        streetRoad: vData.streetRoad,
        landmark: vData.landmark,
        gateEntryInstructions: vData.gateEntryInstructions,
        addressNotes: vData.addressNotes,
        onsiteContactName: vData.onsiteContactName,
        onsiteContactMobile: vData.onsiteContactMobile,
        legacyAddressText: vData.legacyAddressText,
        needsAddressReview: vData.needsAddressReview,
        parkingDetails: vData.parkingDetails,
        googleMapsUrl: vData.googleMapsUrl,
        latitude: vData.latitude,
        longitude: vData.longitude,
        locationSource: vData.locationSource,
        locationVerifiedAt: vData.locationVerifiedAt,
        cityId: vData.cityId || cust.city_id || null,
        zoneId: vData.zoneId || cust.zone_id || null,
        isPrimary: vData.isPrimary
      });
    }
    await repos.auditLogs.logChange({
      entityType: 'customer',
      entityId: cust.id,
      action: locId ? 'LOCATION_UPDATED' : 'LOCATION_ADDED',
      changedBy: actorName,
      oldValues: null,
      newValues: {
        locationId: location.id,
        label: location.label,
        addressType: location.address_type,
        locality: location.locality,
        addressText: location.address_text
      }
    }).catch(() => null);
    deps.invalidateLiveCustomersCache?.();
    return sendSuccess(res, { location: addressFoundationService.formatLocationRecord(location) });
  }

  // DELETE /api/v1/crm/locations/:id
  const delLocMatch = subPath.match(/^\/locations\/([^/]+)$/);
  if (method === 'DELETE' && delLocMatch) {
    orgScopeService.assertPermission(scope, 'crm.asset.delete');
    const locId = decodeURIComponent(delLocMatch[1]);
    const loc = await repos.serviceLocations.findById(locId);
    if (!loc) return sendError(res, 'Location not found', 404, 'NOT_FOUND');
    await assertTargetCustomerScope(scope, 'crm.asset.delete', loc.customer_id, repos);
    const [vehicles, solars] = await Promise.all([
      repos.vehicles.findByCustomerId(loc.customer_id),
      repos.solarInstallations.findByCustomerId(loc.customer_id)
    ]);
    if (vehicles.some((v) => String(v.location_id) === String(loc.id)) || solars.some((s) => String(s.location_id) === String(loc.id))) {
      return sendError(res, 'Cannot delete location referenced by active vehicles or solar installations', 409, 'LOCATION_IN_USE');
    }
    await repos.serviceLocations.softDelete(loc.id);
    await repos.auditLogs.logChange({
      entityType: 'customer',
      entityId: loc.customer_id,
      action: 'LOCATION_DELETED',
      changedBy: actorName,
      oldValues: { locationId: loc.id, label: loc.label, addressText: loc.address_text },
      newValues: null
    }).catch(() => null);
    deps.invalidateLiveCustomersCache?.();
    return sendSuccess(res, { deleted: true });
  }

  // POST /api/v1/crm/vehicles
  if (method === 'POST' && subPath === '/vehicles') {
    orgScopeService.assertPermission(scope, 'crm.customers.write');
    const avService = require('../../services/assetVerificationService');
    const raw = await readJsonBody(req);
    const d = raw.vehicle || raw;
    const customerId = d.customerId || d.customer_id || raw.customerId;
    const cust = customerId ? await repos.customers.findById(customerId) : null;
    if (!cust) return sendError(res, 'Customer not found', 404, 'NOT_FOUND');
    await assertTargetCustomerScope(scope, 'crm.customers.write', cust.id, repos);
    const locationId = d.locationId || d.location_id || null;
    const loc = locationId ? await repos.serviceLocations.findById(locationId) : null;
    if (!loc || String(loc.customer_id) !== String(cust.id)) {
      return sendError(res, 'Valid locationId belonging to customer is required', 400, 'VALIDATION_ERROR');
    }
    const seaterType = d.seaterType || d.seater_type || d.carType || d.car_type;
    if (!['5_seater', '5_plus_seater'].includes(seaterType)) {
      return sendError(res, 'seaterType must be 5_seater or 5_plus_seater', 400, 'VALIDATION_ERROR');
    }
    const rawRegInput = String(d.registrationNo ?? d.registration_no ?? d.carReg ?? '').trim();
    const isPending = Boolean(d.platePending || d.plate_pending) || avService.isArtificialPlaceholder(rawRegInput) || (d.verificationStatus === 'pending_registration');
    const regNo = isPending && !rawRegInput ? null : (isPending && avService.isArtificialPlaceholder(rawRegInput) ? null : rawRegInput.toUpperCase());
    if (!isPending && !regNo) {
      return sendError(res, 'Enter a registration number or mark "Registration number not available yet".', 400, 'VALIDATION_ERROR');
    }
    if (regNo) {
      const regVal = avService.validateRegistrationInput(regNo);
      if (!regVal.valid) {
        return sendError(res, regVal.reason, 400, 'INVALID_REGISTRATION');
      }
    }
    const vehicleId = d.vehicleId || d.id || null;
    // SECURITY FIX: verify existing vehicle belongs to target customer before update (prevents cross-customer IDOR)
    let existingVehicle = null;
    if (vehicleId) {
      existingVehicle = await repos.vehicles.findById(vehicleId);
      if (!existingVehicle) return sendError(res, 'Vehicle not found', 404, 'NOT_FOUND');
      if (String(existingVehicle.customer_id) !== String(cust.id)) {
        return sendError(res, 'Forbidden: Vehicle does not belong to target customer', 403, 'ASSET_CUSTOMER_MISMATCH');
      }
    }
    if (regNo) {
      const existingDup = await repos.vehicles.findByCustomerAndReg(cust.id, regNo);
      if (existingDup && String(existingDup.id) !== String(vehicleId || '')) {
        return sendError(res, `Vehicle with registration '${regNo}' already exists for this customer`, 409, 'DUPLICATE_VEHICLE');
      }
    }
    const nextVerificationStatus = d.markForRecheck
      ? 'recheck_required'
      : isPending
        ? 'pending_registration'
        : (existingVehicle?.verification_status === 'verified' && avService.normalizeReg(existingVehicle.registration_no) === avService.normalizeReg(regNo)
            ? 'verified'
            : (d.verificationStatus || (existingVehicle?.verification_status === 'recheck_required' ? 'recheck_required' : 'unverified')));

    let vehicle = null;
    if (vehicleId) {
      vehicle = await repos.vehicles.updateVehicle(vehicleId, {
        locationId: loc.id,
        registrationNo: regNo,
        platePending: isPending,
        verificationStatus: nextVerificationStatus,
        verificationNotes: d.verificationNotes ?? undefined,
        seaterType,
        carModel: d.carModel ?? d.car_model ?? d.model,
        carColor: d.carColor ?? d.car_color ?? d.color
      });
      if (!vehicle) return sendError(res, 'Vehicle not found', 404, 'NOT_FOUND');
    } else {
      try {
        vehicle = await repos.vehicles.createVehicle({
          customerId: cust.id,
          locationId: loc.id,
          registrationNo: regNo,
          platePending: isPending,
          verificationStatus: nextVerificationStatus,
          verificationNotes: d.verificationNotes || null,
          seaterType,
          carModel: d.carModel || d.car_model || d.model || null,
          carColor: d.carColor || d.car_color || d.color || null
        });
      } catch (err) {
        if (err.code === '23505' && (err.constraint === 'uq_vehicles_cust_reg' || err.constraint === 'uq_vehicles_cust_reg_norm')) {
          return sendError(res, `Vehicle with registration '${regNo}' already exists for this customer`, 409, 'DUPLICATE_VEHICLE');
        }
        throw err;
      }
    }
    await repos.auditLogs.logChange({
      entityType: 'customer',
      entityId: cust.id,
      action: vehicleId ? 'VEHICLE_UPDATED' : 'VEHICLE_ADDED',
      changedBy: actorName,
      oldValues: existingVehicle ? { registrationNo: existingVehicle.registration_no, verificationStatus: existingVehicle.verification_status } : null,
      newValues: { vehicleId: vehicle.id, registrationNo: vehicle.registration_no, verificationStatus: vehicle.verification_status, seaterType: vehicle.seater_type }
    }).catch(() => null);
    deps.invalidateLiveCustomersCache?.();
    return sendSuccess(res, { vehicle });
  }

  // POST /api/v1/crm/solar-installations
  if (method === 'POST' && subPath === '/solar-installations') {
    orgScopeService.assertPermission(scope, 'crm.customers.write');
    const raw = await readJsonBody(req);
    const d = raw.solarInstallation || raw.solar || raw;
    const customerId = d.customerId || d.customer_id || raw.customerId;
    const cust = customerId ? await repos.customers.findById(customerId) : null;
    if (!cust) return sendError(res, 'Customer not found', 404, 'NOT_FOUND');
    await assertTargetCustomerScope(scope, 'crm.customers.write', cust.id, repos);
    const locationId = d.locationId || d.location_id || null;
    const loc = locationId ? await repos.serviceLocations.findById(locationId) : null;
    if (!loc || String(loc.customer_id) !== String(cust.id)) {
      return sendError(res, 'Valid locationId belonging to customer is required', 400, 'VALIDATION_ERROR');
    }
    const panelCount = Number(d.panelCount ?? d.panel_count);
    if (!Number.isInteger(panelCount) || panelCount <= 0) {
      return sendError(res, 'panelCount must be an integer greater than 0', 400, 'VALIDATION_ERROR');
    }
    const solarId = d.solarId || d.id || null;
    const isEstimated = d.isEstimated !== undefined ? Boolean(d.isEstimated) : (d.is_estimated !== undefined ? Boolean(d.is_estimated) : undefined);
    const verificationStatus = d.markForRecheck
      ? 'recheck_required'
      : (d.verificationStatus || (isEstimated === true ? 'estimated' : (isEstimated === false ? 'verified' : undefined)));
    let solarInstallation = null;
    if (solarId) {
      const existingSolar = await repos.solarInstallations.findById(solarId);
      if (!existingSolar) return sendError(res, 'Solar installation not found', 404, 'NOT_FOUND');
      if (String(existingSolar.customer_id) !== String(cust.id)) {
        return sendError(res, 'Forbidden: Solar installation does not belong to target customer', 403, 'ASSET_CUSTOMER_MISMATCH');
      }
      solarInstallation = await repos.solarInstallations.updateSolarInstallation(solarId, {
        locationId: loc.id,
        siteLabel: d.siteLabel !== undefined ? d.siteLabel : d.site_label,
        panelCount,
        isEstimated,
        verificationStatus,
        verificationNotes: d.verificationNotes ?? undefined,
        kwLoad: d.kwLoad ?? d.kw_load ?? d.capacityKw ?? d.capacity_kw,
        notes: d.notes,
        changedBy: actorName,
        panelChangeReason: d.reason || d.panelChangeReason || null,
      });
      if (!solarInstallation) return sendError(res, 'Solar installation not found', 404, 'NOT_FOUND');
    } else {
      solarInstallation = await repos.solarInstallations.createSolarInstallation({
        customerId: cust.id,
        locationId: loc.id,
        siteLabel: d.siteLabel ?? d.site_label ?? null,
        panelCount,
        isEstimated: Boolean(isEstimated),
        verificationStatus: verificationStatus || (isEstimated ? 'estimated' : 'unverified'),
        verificationNotes: d.verificationNotes || null,
        kwLoad: d.kwLoad ?? d.kw_load ?? d.capacityKw ?? d.capacity_kw ?? null,
        businessUnitId: cust.business_unit_id || null,
        cityId: loc.city_id || cust.city_id || null,
        zoneId: loc.zone_id || cust.zone_id || null,
        notes: d.notes || null
      });
    }
    await repos.auditLogs.logChange({
      entityType: 'customer',
      entityId: cust.id,
      action: solarId ? 'SOLAR_UPDATED' : 'SOLAR_ADDED',
      changedBy: actorName,
      oldValues: null,
      newValues: { solarId: solarInstallation.id, panelCount: solarInstallation.panel_count, isEstimated: solarInstallation.is_estimated, verificationStatus: solarInstallation.verification_status, kwLoad: solarInstallation.kw_load }
    }).catch(() => null);
    deps.invalidateLiveCustomersCache?.();
    return sendSuccess(res, { solarInstallation });
  }

  // GET /api/v1/crm/leads
  if (method === 'GET' && subPath === '/leads') {
    orgScopeService.assertPermission(scope, 'crm.customers.read');
    const leads = await adminService.getLeads();
    const scoped = filterRecordsByScope(scope, leads);
    return sendSuccess(res, { leads: scoped });
  }

  // POST /api/v1/crm/leads
  if (method === 'POST' && subPath === '/leads') {
    orgScopeService.assertPermission(scope, 'crm.leads.write');
    const raw = await readJsonBody(req);
    const lead = { ...(raw.customerData || raw.leadData || raw), isLead: true, tag: 'lead' };
    if (!scope.isSuperadmin) {
      if (!lead.businessUnitId && !lead.business_unit_id && scope.businessUnitIds?.size > 0) {
        lead.businessUnitId = Array.from(scope.businessUnitIds)[0];
      }
      if (scope.role === 'city_manager' && !lead.cityId && !lead.city_id && scope.cityIds?.size > 0) {
        lead.cityId = Array.from(scope.cityIds)[0];
      }
    }
    const rawName = String(lead.customerName || lead.name || '').trim();
    if (!rawName) return sendError(res, 'Customer name is required.', 400, 'VALIDATION_ERROR');
    const rawPhone = String(lead.customerNumber || lead.phone || '').trim();
    if (rawPhone) {
      if (!isValidIndianMobile(rawPhone)) return sendError(res, 'Please enter a valid 10-digit Indian mobile number.', 400, 'VALIDATION_ERROR');
      const norm = normalizeIndianMobile(rawPhone);
      lead.customerNumber = norm;
      if (lead.phone !== undefined) lead.phone = norm;
    }
    const resObj = await adminService.saveCustomer(lead, actorName, { scope });
    if (!resObj || resObj.success === false) {
      return sendError(res, resObj?.error || 'Failed to save lead.', resObj?.statusCode || 400, 'SAVE_FAILED');
    }
    deps.invalidateLiveCustomersCache?.();
    return sendSuccess(res, resObj, 201);
  }

  // PATCH /api/v1/crm/leads/:id
  const leadPatchMatch = subPath.match(/^\/leads\/([^/]+)$/);
  if (method === 'PATCH' && leadPatchMatch) {
    orgScopeService.assertPermission(scope, 'crm.leads.write');
    const leadId = decodeURIComponent(leadPatchMatch[1]);
    await assertTargetCustomerScope(scope, 'crm.leads.write', leadId, repos);
    const raw = await readJsonBody(req);
    const leadData = { ...(raw.leadData || raw.customerData || raw), id: leadId };
    const rawName = String(leadData.customerName || leadData.name || '').trim();
    if (!rawName) return sendError(res, 'Lead name is required.', 400, 'VALIDATION_ERROR');
    const rawPhone = String(leadData.customerNumber || leadData.phone || '').trim();
    if (rawPhone) {
      if (!isValidIndianMobile(rawPhone)) return sendError(res, 'Please enter a valid 10-digit Indian mobile number.', 400, 'VALIDATION_ERROR');
      const norm = normalizeIndianMobile(rawPhone);
      leadData.customerNumber = norm;
      if (leadData.phone !== undefined) leadData.phone = norm;
    }
    const resObj = await adminService.updateLead(leadData, actorName, { scope });
    if (!resObj || resObj.success === false) {
      return sendError(res, resObj?.error || 'Failed to update lead.', resObj?.statusCode || 400, 'UPDATE_FAILED');
    }
    deps.invalidateLiveCustomersCache?.();
    return sendSuccess(res, resObj);
  }

  // POST /api/v1/crm/leads/:id/notes
  const leadNoteMatch = subPath.match(/^\/leads\/([^/]+)\/notes$/);
  if (method === 'POST' && leadNoteMatch) {
    orgScopeService.assertPermission(scope, 'crm.leads.write');
    const leadId = decodeURIComponent(leadNoteMatch[1]);
    await assertTargetCustomerScope(scope, 'crm.leads.write', leadId, repos);
    const body = await readJsonBody(req);
    const noteText = body.note || body.notes || body.leadNotes;
    if (!noteText) return sendError(res, 'Lead ID and note text are required.', 400, 'VALIDATION_ERROR');
    const resObj = await adminService.addLeadNote(leadId, noteText, actorName);
    deps.invalidateLiveCustomersCache?.();
    return sendSuccess(res, resObj);
  }

  return false;
}

module.exports = {
  handleCrmRoute
};
