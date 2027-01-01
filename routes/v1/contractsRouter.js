/**
 * /api/v1/contracts Domain Router (Phase 5 — Objectives A–G)
 *
 * Enforces D-17 RBAC, explicit BU/city/zone & customer/asset ownership,
 * server-authoritative pricing, idempotency, transactional entitlement issuance,
 * and customer self-scope (/api/v1/contracts/my).
 */
const { sendSuccess, sendError, readJsonBody } = require('./apiResponse');
const orgScopeService = require('../../services/orgScopeService');
const contractService = require('../../services/contractService');
const dccContractService = require('../../services/dccContractService');
const solarAmcService = require('../../services/solarAmcService');
const operationalCalendarService = require('../../services/operationalCalendarService');
const dccRecurrenceService = require('../../services/dccRecurrenceService');
const entitlementService = require('../../services/entitlementService');
const defaultDb = require('../../db');
const { createContractsPgRepo } = require('../../db/repositories/contractsPgRepo');
const { createDccEntitlementService } = require('../../services/dccEntitlementService');
const { createDccRenewalService } = require('../../services/dccRenewalService');
const { createSolarContractLifecycleService } = require('../../services/solarContractLifecycleService');
const { createDccCutoverService } = require('../../services/dccCutoverService');

const defaultEntitlementEngine = entitlementService.createEntitlementEngine();
const defaultCalendarEngine = operationalCalendarService.createCalendarEngine();
const defaultDccRecurrenceEngine = dccRecurrenceService.createDccRecurrenceEngine(defaultCalendarEngine);
const defaultContractEngine = contractService.createContractEngine({
  entitlementEngine: defaultEntitlementEngine
});
const defaultDccContractService = dccContractService.createDccContractService({
  contractEngine: defaultContractEngine,
  calendarEngine: defaultCalendarEngine,
  dccRecurrenceEngine: defaultDccRecurrenceEngine
});
const defaultSolarAmcService = solarAmcService.createSolarAmcService({
  contractEngine: defaultContractEngine
});

function assertPgContractScope(contract, scope) {
  if (!scope || scope.isSuperadmin) return true;
  if (scope.role === 'customer') {
    if (!scope.customerId || String(contract.customer_id) !== String(scope.customerId)) {
      const err = new Error('Forbidden: Contract belongs to another customer');
      err.statusCode = 403;
      err.code = 'CUSTOMER_SCOPE_DENIED';
      throw err;
    }
    return true;
  }
  if (contract.business_unit_id) {
    orgScopeService.assertBusinessUnitAccess(scope, contract.business_unit_id);
  } else if (scope.businessUnitIds && scope.businessUnitIds.size > 0) {
    const err = new Error('Access denied: Contract is outside assigned Business Unit scope');
    err.statusCode = 403;
    err.code = 'CROSS_BU_DENIED';
    throw err;
  }
  if (contract.city_id && ['city_manager', 'supervisor', 'cleaner'].includes(scope.role)) {
    orgScopeService.assertCityAccess(scope, contract.city_id, contract.business_unit_id || null);
  }
  if (contract.zone_id && scope.role === 'supervisor') {
    orgScopeService.assertZoneAccess(scope, contract.zone_id, {
      targetCityId: contract.city_id || null,
      targetBusinessUnitId: contract.business_unit_id || null
    });
  }
  return true;
}

async function handleContractsRoute({ method, subPath, query, req, res, authContext, deps = {} }) {
  if (!authContext || !authContext.actor) {
    return sendError(res, 'Authentication required', 401, 'UNAUTHORIZED');
  }

  const scope = authContext.scope || orgScopeService.buildActorScope(authContext.actor);
  const actorName = scope.username || scope.customerId || 'admin';
  const db = deps.db || defaultDb;
  const usePg = !deps.contractEngine && !deps.dccContractService && !deps.solarAmcService && db && typeof db.isConfigured === 'function' && db.isConfigured();
  const contractsPg = usePg ? createContractsPgRepo({ db }) : null;
  const contracts = deps.contractEngine || defaultContractEngine;
  const dccSvc = deps.dccContractService || defaultDccContractService;
  const solarSvc = deps.solarAmcService || defaultSolarAmcService;

  // GET /api/v1/contracts/admin/dcc-lifecycle (Series-grouped operational read model)
  if (method === 'GET' && subPath === '/admin/dcc-lifecycle') {
    orgScopeService.assertPermission(scope, 'ops.contracts.read');
    if (!usePg) {
      return sendSuccess(res, { series: [], summary: { totalSeries: 0, activeSeries: 0, upcomingRenewals: 0, renewalsDueToday: 0, renewalFailures: 0, endingContracts: 0, entitlementExceptions: 0, expiredSeries: 0, cancelledSeries: 0 } });
    }
    const requestedBuId = query && query.get('businessUnitId');
    if (requestedBuId) orgScopeService.assertBusinessUnitAccess(scope, requestedBuId);
    const cityId = query && query.get('cityId');
    if (cityId) orgScopeService.assertCityAccess(scope, cityId, requestedBuId || null);
    const scopedBuIds = !scope.isSuperadmin && scope.businessUnitIds?.size > 0
      ? Array.from(scope.businessUnitIds)
      : null;
    const scopedCityIds = !scope.isSuperadmin && scope.cityIds?.size > 0
      ? Array.from(scope.cityIds)
      : null;
    const includeHistoricalRaw = query && query.get('includeHistorical');
    const includeHistorical = includeHistoricalRaw === null || includeHistoricalRaw === ''
      ? true
      : includeHistoricalRaw === 'true' || includeHistoricalRaw === '1';
    const result = await contractsPg.listDccLifecycleSeries({
      businessUnitId: requestedBuId || (scopedBuIds && scopedBuIds.length === 1 ? scopedBuIds[0] : null),
      businessUnitIds: !requestedBuId && scopedBuIds && scopedBuIds.length > 1 ? scopedBuIds : null,
      cityId: cityId || null,
      cityIds: !cityId && scopedCityIds ? scopedCityIds : null,
      search: (query && query.get('search')) || null,
      status: (query && query.get('status')) || null,
      autoRenew: (query && query.get('autoRenew')) || null,
      staffId: (query && query.get('staffId')) || null,
      renewalDateFrom: (query && query.get('renewalDateFrom')) || null,
      renewalDateTo: (query && query.get('renewalDateTo')) || null,
      includeHistorical,
    });
    return sendSuccess(res, result);
  }

  // GET /api/v1/contracts/admin/renewals/runs
  if (method === 'GET' && subPath === '/admin/renewals/runs') {
    orgScopeService.assertPermission(scope, 'ops.contracts.read');
    if (!usePg) return sendSuccess(res, { runs: [] });
    const statusFilter = query && query.get('status');
    const searchFilter = query && String(query.get('search') || '').trim();
    const params = [];
    const where = [];
    if (statusFilter && statusFilter !== 'all') {
      params.push(statusFilter);
      where.push(`r.status = $${params.length}`);
    }
    if (searchFilter) {
      params.push(`%${searchFilter}%`);
      const rawIdx = params.length;
      const searchClauses = [
        `c.contract_number ILIKE $${rawIdx}`,
        `cust.name ILIKE $${rawIdx}`,
        `cust.phone ILIKE $${rawIdx}`,
        `cust.alt_phone ILIKE $${rawIdx}`,
        `cust.customer_code ILIKE $${rawIdx}`,
        `v.registration_no ILIKE $${rawIdx}`,
        `pkg.name ILIKE $${rawIdx}`,
        `inv.document_number ILIKE $${rawIdx}`,
      ];
      const compactPlate = searchFilter.replace(/[\s-]+/g, '');
      if (compactPlate.length >= 2) {
        if (compactPlate.toLowerCase() !== searchFilter.toLowerCase()) {
          params.push(`%${compactPlate}%`);
          searchClauses.push(`REGEXP_REPLACE(COALESCE(v.registration_no, ''), '[[:space:]-]+', '', 'g') ILIKE $${params.length}`);
        } else {
          searchClauses.push(`REGEXP_REPLACE(COALESCE(v.registration_no, ''), '[[:space:]-]+', '', 'g') ILIKE $${rawIdx}`);
        }
      }
      const rawDigits = searchFilter.replace(/\D/g, '');
      const normalizedDigits =
        rawDigits.length === 12 && rawDigits.startsWith('91')
          ? rawDigits.slice(2)
          : rawDigits.length === 11 && rawDigits.startsWith('0')
            ? rawDigits.slice(1)
            : rawDigits;
      if (normalizedDigits.length >= 3 && !/[a-z]/i.test(searchFilter)) {
        params.push(`%${normalizedDigits}%`);
        const phoneIdx = params.length;
        searchClauses.push(`REGEXP_REPLACE(COALESCE(cust.phone, ''), '[^0-9]', '', 'g') LIKE $${phoneIdx}`);
        searchClauses.push(`REGEXP_REPLACE(COALESCE(cust.alt_phone, ''), '[^0-9]', '', 'g') LIKE $${phoneIdx}`);
      }
      where.push(`(${searchClauses.join(' OR ')})`);
    }
    if (!scope.isSuperadmin && scope.businessUnitIds && scope.businessUnitIds.size > 0) {
      params.push(Array.from(scope.businessUnitIds));
      where.push(`c.business_unit_id = ANY($${params.length}::uuid[])`);
    }
    if (!scope.isSuperadmin && scope.cityIds && scope.cityIds.size > 0) {
      params.push(Array.from(scope.cityIds));
      where.push(`(c.city_id IS NULL OR c.city_id = ANY($${params.length}::uuid[]))`);
    }
    const sql = `
      SELECT r.*,
             c.contract_number AS parent_contract_number,
             c.customer_id,
             c.asset_id,
             c.package_id,
             c.business_unit_id,
             c.city_id,
             cust.name AS customer_name,
             cust.phone AS customer_phone,
             cust.alt_phone AS customer_alt_phone,
             cust.customer_code AS customer_code,
             v.registration_no AS vehicle_registration_no,
             pkg.name AS package_name,
             inv.document_number AS invoice_number,
             inv.doc_type AS invoice_doc_type,
             inv.settlement_status AS invoice_settlement_status,
             inv.due_date AS invoice_due_date,
             inv.allocated_amount AS invoice_allocated_amount,
             inv.total_amount AS invoice_total_amount,
             inv.outstanding_balance AS invoice_outstanding_balance,
             inv.document_status AS invoice_status,
             ch.status AS child_contract_status
      FROM public.contract_renewal_runs r
      JOIN public.contracts c ON c.id = r.parent_contract_id
      LEFT JOIN public.contracts ch ON ch.id = r.child_contract_id
      LEFT JOIN public.customers cust ON cust.id = c.customer_id
      LEFT JOIN public.vehicles v ON v.id = c.asset_id
      LEFT JOIN public.packages pkg ON pkg.id = COALESCE(r.replacement_package_id, c.package_id)
      LEFT JOIN public.billing_documents inv ON inv.id = r.invoice_id
      ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY r.created_at DESC
      LIMIT 200
    `;
    const rRes = await db.query(sql, params);
    return sendSuccess(res, { runs: rRes.rows });
  }

  // POST /api/v1/contracts/admin/renewals/run-now
  if (method === 'POST' && subPath === '/admin/renewals/run-now') {
    orgScopeService.assertPermission(scope, 'ops.contracts.manage');
    if (!scope.isSuperadmin) {
      return sendError(res, 'Forbidden: Superadmin required to trigger global renewal batch', 403, 'FORBIDDEN');
    }
    if (!usePg) return sendSuccess(res, { skipped: true });
    const body = await readJsonBody(req);
    const renewalSvc = createDccRenewalService({ db });
    const asOfIst = body.asOfIst || undefined;
    const stageB = await renewalSvc.activateDueRenewalContracts({ asOfIst, actor: actorName });
    const expired = await renewalSvc.expireStoppedContracts({ asOfIst, actor: actorName });
    const stageA = await renewalSvc.generateDueRenewals({ asOfIst, actor: actorName });
    return sendSuccess(res, { stageA, stageB, expired });
  }

  // POST /api/v1/contracts/admin/renewals/:runId/map-package
  const mapPkgMatch = subPath.match(/^\/admin\/renewals\/([^/]+)\/map-package$/);
  if (method === 'POST' && mapPkgMatch) {
    orgScopeService.assertPermission(scope, 'ops.contracts.manage');
    if (!usePg) return sendError(res, 'PostgreSQL required', 503, 'PERSISTENCE_UNAVAILABLE');
    const runId = decodeURIComponent(mapPkgMatch[1]);
    const body = await readJsonBody(req);
    const renewalSvc = createDccRenewalService({ db });
    const result = await renewalSvc.mapReplacementPackage({
      runId,
      replacementPackageId: body.replacementPackageId,
      reason: body.reason,
      actor: actorName,
      assertScope: (c) => assertPgContractScope(c, scope),
    });
    return sendSuccess(res, result);
  }

  // POST /api/v1/contracts/admin/renewals/:runId/retry
  const retryRunMatch = subPath.match(/^\/admin\/renewals\/([^/]+)\/retry$/);
  if (method === 'POST' && retryRunMatch) {
    orgScopeService.assertPermission(scope, 'ops.contracts.manage');
    if (!usePg) return sendSuccess(res, { skipped: true });
    const runId = decodeURIComponent(retryRunMatch[1]);
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const renewalSvc = createDccRenewalService({ db });
    const result = await renewalSvc.retryFailedRenewalRun({
      runId,
      asOfIst: body.asOfIst || undefined,
      actor: actorName,
      actorScope: scope,
      manualDiscount: body.manualDiscount || null,
      docType: body.docType || null,
      assertScope: (c) => assertPgContractScope(c, scope),
    });
    return sendSuccess(res, result);
  }

  // POST /api/v1/contracts/admin/entitlement-recovery (defaults to dryRun=true)
  if (method === 'POST' && subPath === '/admin/entitlement-recovery') {
    orgScopeService.assertPermission(scope, 'ops.contracts.manage');
    if (!scope.isSuperadmin) {
      return sendError(res, 'Forbidden: Superadmin required for entitlement recovery', 403, 'FORBIDDEN');
    }
    if (!usePg) return sendError(res, 'PostgreSQL required', 503, 'PERSISTENCE_UNAVAILABLE');
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const { createEntitlementRecoveryService } = require('../../services/entitlementRecoveryService');
    const recSvc = createEntitlementRecoveryService({ db });
    const dryRun = body.dryRun !== false;
    const result = await recSvc.recoverMissingEntitlements({
      dryRun,
      asOfIst: body.asOfIst || undefined,
      contractIds: Array.isArray(body.contractIds) ? body.contractIds : null,
      customerIds: Array.isArray(body.customerIds) ? body.customerIds : null,
      actor: actorName,
      reason: body.reason || undefined,
    });
    return sendSuccess(res, result);
  }

  // POST /api/v1/contracts/admin/dcc-cutover (DRY-RUN ONLY per D-06)
  if (method === 'POST' && subPath === '/admin/dcc-cutover') {
    orgScopeService.assertPermission(scope, 'ops.contracts.manage');
    if (!scope.isSuperadmin) {
      return sendError(res, 'Forbidden: Superadmin required for DCC cutover inspection', 403, 'FORBIDDEN');
    }
    const body = await readJsonBody(req);
    if (body.dryRun === false || body.execute === true) {
      return sendError(
        res,
        'Legacy DCC cutover execution is not authorized; dryRun=true only (D-06).',
        403,
        'CUTOVER_EXECUTION_NOT_AUTHORIZED'
      );
    }
    const cutoverSvc = createDccCutoverService({ db });
    const manifest = await cutoverSvc.generateCutoverDryRun({ asOfIst: body.asOfIst || undefined });
    return sendSuccess(res, manifest);
  }

  // GET /api/v1/contracts/my (Customer self-scope portal view)
  if (method === 'GET' && subPath === '/my') {
    orgScopeService.assertPermission(scope, 'portal.self.read');
    if (usePg) {
      const list = await contractsPg.listContracts({ customerId: scope.customerId });
      return sendSuccess(res, { contracts: list });
    }
    const list = contracts.listContracts({ scope });
    const enriched = list.map((c) => {
      const accounts = (c.entitlementAccountIds || [])
        .map((id) => contracts.entitlementEngine.store.accounts.get(id))
        .filter(Boolean);
      return {
        ...c,
        entitlements: accounts,
        remainingCredits: accounts.reduce((sum, a) => sum + Number(a.remainingQty || 0), 0)
      };
    });
    return sendSuccess(res, { contracts: enriched });
  }

  // GET /api/v1/contracts
  if (method === 'GET' && (subPath === '' || subPath === '/')) {
    orgScopeService.assertPermission(scope, 'ops.contracts.read');
    const status = query && query.get('status');
    const contractType = query && query.get('contractType');
    const customerId = query && query.get('customerId');
    const cityId = query && query.get('cityId');
    if (cityId) orgScopeService.assertCityAccess(scope, cityId, null);
    if (usePg) {
      if (customerId) {
        const custRes = await db.query(
          'SELECT id, business_unit_id, city_id FROM public.customers WHERE id = $1 LIMIT 1',
          [customerId]
        );
        const customer = custRes.rows[0];
        if (!customer) return sendError(res, 'Customer not found', 404, 'NOT_FOUND');
        if (customer.business_unit_id) {
          orgScopeService.assertBusinessUnitAccess(scope, customer.business_unit_id);
        } else if (!scope.isSuperadmin && scope.businessUnitIds && scope.businessUnitIds.size > 0) {
          return sendError(res, 'Forbidden: Customer is outside assigned business unit scope', 403, 'SCOPE_FORBIDDEN');
        }
        if (customer.city_id) {
          orgScopeService.assertCityAccess(scope, customer.city_id, customer.business_unit_id || null);
        }
      }
      const requestedBuId = query && query.get('businessUnitId');
      if (requestedBuId) orgScopeService.assertBusinessUnitAccess(scope, requestedBuId);
      const search = query && query.get('search');
      const page = Math.max(Number(query && query.get('page')) || 1, 1);
      const limit = Math.min(Math.max(Number(query && query.get('limit')) || 100, 1), 500);
      const scopedBuIds = !scope.isSuperadmin && scope.businessUnitIds?.size > 0
        ? Array.from(scope.businessUnitIds)
        : null;
      const scopedCityIds = !scope.isSuperadmin && scope.cityIds?.size > 0
        ? Array.from(scope.cityIds)
        : null;
      const result = await contractsPg.listContractsPaginated({
        businessUnitId: requestedBuId || (scopedBuIds && scopedBuIds.length === 1 ? scopedBuIds[0] : null),
        businessUnitIds: !requestedBuId && scopedBuIds && scopedBuIds.length > 1 ? scopedBuIds : null,
        cityId: cityId || (!requestedBuId && scopedCityIds && scopedCityIds.length === 1 && !scopedBuIds ? scopedCityIds[0] : null),
        cityIds: !cityId && scopedCityIds && (scopedCityIds.length > 1 || Boolean(scopedBuIds)) ? scopedCityIds : null,
        customerId,
        status,
        contractType,
        search,
        page,
        limit
      });
      return sendSuccess(res, {
        contracts: result.rows,
        pagination: {
          page: result.page,
          limit: result.limit,
          total: result.total,
          totalPages: result.totalPages,
          hasMore: result.hasMore,
        },
      });
    }
    const items = contracts.listContracts({ scope, status, contractType, customerId, cityId });
    return sendSuccess(res, { contracts: items });
  }

  // -------------------------------------------------------------------------
  // B6-B: Solar Contract & Visit Lifecycle Endpoints
  // -------------------------------------------------------------------------
  // POST /api/v1/contracts/solar/from-quote
  if (method === 'POST' && subPath === '/solar/from-quote') {
    orgScopeService.assertPermission(scope, 'ops.contracts.manage');
    if (!usePg) return sendError(res, 'PostgreSQL required', 503, 'PERSISTENCE_UNAVAILABLE');
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    if (!body.quoteId) return sendError(res, 'quoteId is required', 400, 'VALIDATION_ERROR');
    const solarLifecycle = createSolarContractLifecycleService({ db });
    const data = await solarLifecycle.createContractFromQuote({
      quoteId: body.quoteId,
      startDate: body.startDate || null,
      endDate: body.endDate || null,
      billingFrequency: body.billingFrequency || 'annual',
      serviceFrequency: body.serviceFrequency || 'quarterly',
      billingModel: body.billingModel || 'advance',
      idempotencyKey: (req.headers && req.headers['idempotency-key']) || body.idempotencyKey || null,
      actor: actorName,
      assertScope: (q) => assertPgContractScope(q, scope)
    });
    await db.query(
      `UPDATE public.solar_site_visit_requests
       SET status = 'converted', updated_at = CURRENT_TIMESTAMP
       WHERE quote_id = $1::text AND status = 'quoted'`,
      [body.quoteId]
    ).catch(() => {});
    return sendSuccess(res, data, 201);
  }

  // -------------------------------------------------------------------------
  // Pre-Sale Solar Site Visit Requests (101+ panel negotiated quotes)
  // -------------------------------------------------------------------------
  // GET /api/v1/contracts/solar/site-visits
  if (method === 'GET' && subPath === '/solar/site-visits') {
    orgScopeService.assertPermission(scope, 'ops.contracts.read');
    if (!usePg) return sendSuccess(res, { siteVisits: [] });
    const statusFilter = query && query.get('status');
    const params = [];
    const where = ['1=1'];
    if (statusFilter) {
      params.push(statusFilter);
      where.push(`r.status = $${params.length}`);
    }
    if (!scope.isSuperadmin && scope.businessUnitIds && scope.businessUnitIds.size > 0) {
      params.push(Array.from(scope.businessUnitIds));
      where.push(`COALESCE(si.business_unit_id, cust.business_unit_id) = ANY($${params.length}::uuid[])`);
    }
    if (!scope.isSuperadmin && scope.cityIds && scope.cityIds.size > 0 && ['city_manager', 'supervisor', 'cleaner'].includes(scope.role)) {
      params.push(Array.from(scope.cityIds));
      where.push(`COALESCE(si.city_id, loc.city_id, cust.city_id) = ANY($${params.length}::uuid[])`);
    }
    const resRows = await db.query(
      `SELECT r.*,
              cust.name AS customer_name, cust.phone AS customer_phone,
              si.site_label, si.panel_count AS site_panel_count, si.kw_load,
              loc.label AS location_label, loc.address_text, loc.google_maps_url,
              st.name AS assigned_staff_name,
              q.quote_number, q.total_amount AS quote_total_amount, q.status AS quote_status
       FROM public.solar_site_visit_requests r
       LEFT JOIN public.customers cust ON cust.id::text = r.customer_id
       LEFT JOIN public.solar_installations si ON si.id::text = r.solar_installation_id
       LEFT JOIN public.service_locations loc ON loc.id = si.location_id
       LEFT JOIN public.staff st ON st.id::text = r.assigned_staff_id
       LEFT JOIN public.solar_quotes q ON q.id::text = r.quote_id
       WHERE ${where.join(' AND ')}
       ORDER BY
         CASE r.status
           WHEN 'visited' THEN 1
           WHEN 'requested' THEN 2
           WHEN 'assigned' THEN 3
           WHEN 'quoted' THEN 4
           WHEN 'converted' THEN 5
           ELSE 6
         END,
         r.created_at DESC
       LIMIT 200`,
      params
    );
    return sendSuccess(res, { siteVisits: resRows.rows, persistenceMode: 'postgresql' });
  }

  // POST /api/v1/contracts/solar/site-visits
  if (method === 'POST' && subPath === '/solar/site-visits') {
    orgScopeService.assertPermission(scope, 'ops.bookings.manage');
    if (!usePg) return sendError(res, 'PostgreSQL required', 503, 'PERSISTENCE_UNAVAILABLE');
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const customerId = String(body.customerId || '').trim();
    const targetKind = body.targetKind === 'services' ? 'services' : 'packages';
    const targetVersionId = String(body.targetVersionId || '').trim();
    const requestedPanelCount = Number(body.requestedPanelCount || 0);
    if (!customerId) return sendError(res, 'customerId is required', 400, 'VALIDATION_ERROR');
    if (!targetVersionId) return sendError(res, 'targetVersionId is required', 400, 'VALIDATION_ERROR');
    if (!Number.isInteger(requestedPanelCount) || requestedPanelCount < 1) {
      return sendError(res, 'requestedPanelCount must be a positive integer', 400, 'VALIDATION_ERROR');
    }
    const id = `SSV-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
    const reqNum = `SV-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`;
    const assignedStaffId = body.assignedStaffId ? String(body.assignedStaffId).trim() : null;
    const status = assignedStaffId ? 'assigned' : 'requested';
    const ins = await db.query(
      `INSERT INTO public.solar_site_visit_requests (
         id, request_number, customer_id, solar_installation_id,
         target_kind, target_version_id, target_plan_name,
         requested_panel_count, status, assigned_staff_id,
         scheduled_date, scheduled_time, request_notes, requested_by
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::date,$12,$13,$14)
       RETURNING *`,
      [
        id, reqNum, customerId, body.solarInstallationId || null,
        targetKind, targetVersionId, body.targetPlanName || null,
        requestedPanelCount, status, assignedStaffId,
        body.scheduledDate || null, body.scheduledTime || null,
        body.requestNotes || null, actorName
      ]
    );
    return sendSuccess(res, { siteVisit: ins.rows[0], persistenceMode: 'postgresql' }, 201);
  }

  // POST /api/v1/contracts/solar/site-visits/:id/(assign|survey|approve-quote|cancel)
  const svrActionMatch = subPath.match(/^\/solar\/site-visits\/([^/]+)\/(assign|survey|approve-quote|cancel)$/);
  if (method === 'POST' && svrActionMatch) {
    if (!usePg) return sendError(res, 'PostgreSQL required', 503, 'PERSISTENCE_UNAVAILABLE');
    const svrId = decodeURIComponent(svrActionMatch[1]);
    const action = svrActionMatch[2];
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));

    const svrActionId = svrId;
    if (!scope.isSuperadmin) {
      const svrScopeRes = await db.query(
        `SELECT r.id, COALESCE(si.business_unit_id, cust.business_unit_id) AS business_unit_id,
                COALESCE(si.city_id, loc.city_id, cust.city_id) AS city_id,
                COALESCE(si.zone_id, loc.zone_id) AS zone_id
         FROM public.solar_site_visit_requests r
         LEFT JOIN public.customers cust ON cust.id::text = r.customer_id
         LEFT JOIN public.solar_installations si ON si.id::text = r.solar_installation_id
         LEFT JOIN public.service_locations loc ON loc.id = si.location_id
         WHERE r.id = $1 LIMIT 1`,
        [svrActionId]
      );
      const sRow = svrScopeRes.rows[0];
      if (!sRow) return sendError(res, 'Site visit request not found', 404, 'NOT_FOUND');
      if (sRow.business_unit_id) orgScopeService.assertBusinessUnitAccess(scope, sRow.business_unit_id);
      if (sRow.city_id && ['city_manager', 'supervisor', 'cleaner'].includes(scope.role)) {
        orgScopeService.assertCityAccess(scope, sRow.city_id, sRow.business_unit_id || null);
      }
    }

    if (action === 'assign') {
      orgScopeService.assertPermission(scope, 'ops.contracts.manage');
      const staffId = String(body.staffId || '').trim();
      if (!staffId) return sendError(res, 'staffId is required', 400, 'VALIDATION_ERROR');
      const upd = await db.query(
        `UPDATE public.solar_site_visit_requests
         SET assigned_staff_id = $1,
             scheduled_date = COALESCE($2::date, scheduled_date, CURRENT_DATE),
             scheduled_time = COALESCE($3, scheduled_time),
             status = CASE WHEN status = 'requested' THEN 'assigned' ELSE status END,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $4 AND status NOT IN ('converted', 'cancelled')
         RETURNING *`,
        [staffId, body.scheduledDate || null, body.scheduledTime || null, svrId]
      );
      if (!upd.rows[0]) return sendError(res, 'Site visit request not found or closed', 404, 'NOT_FOUND');
      return sendSuccess(res, { siteVisit: upd.rows[0] });
    }

    if (action === 'survey') {
      orgScopeService.assertPermission(scope, 'ops.contracts.manage');
      const verifiedPanels = Number(body.verifiedPanelCount || 0);
      if (!Number.isInteger(verifiedPanels) || verifiedPanels < 1) {
        return sendError(res, 'verifiedPanelCount must be a positive integer', 400, 'VALIDATION_ERROR');
      }
      const upd = await db.query(
        `UPDATE public.solar_site_visit_requests
         SET verified_panel_count = $1,
             roof_access_type = $2,
             water_available = $3,
             inverter_condition = $4,
             cleaning_difficulty = $5,
             survey_notes = $6,
             status = CASE WHEN status IN ('requested', 'assigned', 'visited') THEN 'visited' ELSE status END,
             survey_submitted_at = CURRENT_TIMESTAMP,
             survey_submitted_by = $7,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $8 AND status NOT IN ('converted', 'cancelled')
         RETURNING *`,
        [
          verifiedPanels,
          body.roofAccessType || null,
          typeof body.waterAvailable === 'boolean' ? body.waterAvailable : null,
          body.inverterCondition || null,
          body.cleaningDifficulty || null,
          body.surveyNotes || null,
          actorName,
          svrId
        ]
      );
      if (!upd.rows[0]) return sendError(res, 'Site visit request not found or closed', 404, 'NOT_FOUND');
      return sendSuccess(res, { siteVisit: upd.rows[0] });
    }

    if (action === 'cancel') {
      orgScopeService.assertPermission(scope, 'ops.contracts.manage');
      const upd = await db.query(
        `UPDATE public.solar_site_visit_requests
         SET status = 'cancelled',
             request_notes = COALESCE($1, request_notes),
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $2 AND status NOT IN ('converted')
         RETURNING *`,
        [body.reason ? `Cancelled: ${body.reason}` : null, svrId]
      );
      if (!upd.rows[0]) return sendError(res, 'Site visit request not found or already converted', 404, 'NOT_FOUND');
      return sendSuccess(res, { siteVisit: upd.rows[0] });
    }

    if (action === 'approve-quote') {
      if (!scope.isSuperadmin && scope.role !== 'business_unit_admin') {
        return sendError(res, 'Negotiated quote approval requires superadmin or business_unit_admin', 403, 'NEGOTIATED_QUOTE_FORBIDDEN');
      }
      const negAmount = Number(body.amount);
      const reason = String(body.reason || '').trim();
      if (!Number.isFinite(negAmount) || negAmount <= 0) {
        return sendError(res, 'A valid negotiated amount (> 0) is required', 400, 'INVALID_NEGOTIATED_AMOUNT');
      }
      if (!reason) {
        return sendError(res, 'Approval reason is required', 400, 'NEGOTIATED_QUOTE_REASON_REQUIRED');
      }

      const curRes = await db.query(
        `SELECT r.*, si.business_unit_id AS site_bu_id, si.city_id AS site_city_id, si.zone_id AS site_zone_id
         FROM public.solar_site_visit_requests r
         LEFT JOIN public.solar_installations si ON si.id::text = r.solar_installation_id
         WHERE r.id = $1`,
        [svrId]
      );
      const svr = curRes.rows[0];
      if (!svr) return sendError(res, 'Site visit request not found', 404, 'NOT_FOUND');
      if (svr.status === 'converted' || svr.status === 'cancelled') {
        return sendError(res, `Cannot approve quote for status '${svr.status}'`, 409, 'INVALID_STATE');
      }

      const finalPanels = Number(body.panelCount || svr.verified_panel_count || svr.requested_panel_count || 1);
      const tbl = svr.target_kind === 'services' ? 'public.service_versions' : 'public.package_versions';
      const vRes = await db.query(`SELECT * FROM ${tbl} WHERE id::text = $1`, [svr.target_version_id]);
      const ver = vRes.rows[0];
      const cfg = (ver && (ver.pricing_json?.planConfig || ver.config_json)) || {};
      const visits = Math.max(1, Number(body.visitCount || cfg.visits_count || 1));
      const taxRatePct = Number(body.taxRatePct ?? 18);
      const taxDisplayMode = (ver && ver.tax_display_mode) || 'exclusive';
      const baseAmount = Math.round(negAmount * 100) / 100;
      const taxAmount =
        taxDisplayMode === 'inclusive'
          ? Math.round((baseAmount - baseAmount / (1 + taxRatePct / 100)) * 100) / 100
          : Math.round(baseAmount * (taxRatePct / 100) * 100) / 100;
      const taxableSubtotal = taxDisplayMode === 'inclusive' ? Math.round((baseAmount - taxAmount) * 100) / 100 : baseAmount;
      const totalAmount = taxDisplayMode === 'inclusive' ? baseAmount : Math.round((baseAmount + taxAmount) * 100) / 100;

      const quoteNumber = `SQ-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
      const snapshot = {
        baseAmount: taxableSubtotal,
        taxAmount,
        totalAmount,
        taxDisplayMode,
        visitCount: visits,
        siteVisitRequestId: svr.id,
        siteVisitRequestNumber: svr.request_number,
        solarMeta: {
          pricingModel: 'negotiated_fixed',
          requiresNegotiatedQuote: true,
          tierName: '101+ Site Visit Negotiated',
          visitCount: visits,
          perVisitAmount: Math.round((taxableSubtotal / visits) * 100) / 100,
          negotiatedQuote: {
            amount: baseAmount,
            reason,
            approver: actorName,
            approverRole: scope.role || (scope.isSuperadmin ? 'superadmin' : null),
          },
          surveySummary: {
            verifiedPanelCount: finalPanels,
            roofAccessType: svr.roof_access_type,
            waterAvailable: svr.water_available,
            inverterCondition: svr.inverter_condition,
            cleaningDifficulty: svr.cleaning_difficulty,
            surveyNotes: svr.survey_notes,
          },
        },
      };

      const saved = await db.withTransaction(async (client) => {
        const qIns = await client.query(
          `INSERT INTO public.solar_quotes (
             quote_number, customer_id, solar_installation_id, business_unit_id, city_id, zone_id,
             package_version_id, service_version_id, panel_count_snapshot, pricing_model,
             slab_calculation_method, visit_count, base_amount, addons_subtotal, discount_amount,
             taxable_subtotal, tax_rate_pct, tax_amount, total_amount, pricing_hash,
             quote_snapshot, status, valid_until, created_by
           ) VALUES (
             $1, $2, $3, $4, $5, $6,
             $7, $8, $9, 'negotiated_fixed',
             'single_slab', $10, $11, 0, 0,
             $12, $13, $14, $15, $16,
             $17::jsonb, 'quoted', (CURRENT_DATE + 15), $18
           ) RETURNING *`,
          [
            quoteNumber, svr.customer_id, svr.solar_installation_id || null,
            svr.site_bu_id || null, svr.site_city_id || null, svr.site_zone_id || null,
            svr.target_kind === 'packages' ? svr.target_version_id : null,
            svr.target_kind === 'services' ? svr.target_version_id : null,
            finalPanels, visits, taxableSubtotal, taxableSubtotal, taxRatePct, taxAmount, totalAmount,
            `svr:${svr.id}:${totalAmount}`, JSON.stringify(snapshot), actorName
          ]
        );
        const q = qIns.rows[0];
        const rUpd = await client.query(
          `UPDATE public.solar_site_visit_requests
           SET status = 'quoted',
               verified_panel_count = $1,
               quote_id = $2,
               approved_amount = $3,
               approval_reason = $4,
               approved_by = $5,
               approved_at = CURRENT_TIMESTAMP,
               updated_at = CURRENT_TIMESTAMP
           WHERE id = $6
           RETURNING *`,
          [finalPanels, String(q.id), totalAmount, reason, actorName, svr.id]
        );
        return { quote: q, siteVisit: rUpd.rows[0] };
      });
      return sendSuccess(res, saved, 201);
    }
  }

  // POST /api/v1/contracts/:id/solar-activate
  const solarActMatch = subPath.match(/^\/([^/]+)\/solar-activate$/);
  if (method === 'POST' && solarActMatch) {
    orgScopeService.assertPermission(scope, 'ops.contracts.manage');
    if (!usePg) return sendError(res, 'PostgreSQL required', 503, 'PERSISTENCE_UNAVAILABLE');
    const contractId = decodeURIComponent(solarActMatch[1]);
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const solarLifecycle = createSolarContractLifecycleService({ db });
    const data = await solarLifecycle.activateSolarContract({
      contractId,
      customVisitDates: body.customVisitDates || null,
      issueAdvanceInvoice: body.issueAdvanceInvoice !== false,
      checkout: body.checkout || null,
      scope,
      idempotencyKey: (req.headers && req.headers['idempotency-key']) || body.idempotencyKey || null,
      actor: actorName,
      assertScope: (c) => assertPgContractScope(c, scope)
    });
    return sendSuccess(res, data);
  }

  // POST /api/v1/contracts/:id/solar-evaluate-expiry
  const solarExpMatch = subPath.match(/^\/([^/]+)\/solar-evaluate-expiry$/);
  if (method === 'POST' && solarExpMatch) {
    orgScopeService.assertPermission(scope, 'ops.contracts.manage');
    if (!usePg) return sendError(res, 'PostgreSQL required', 503, 'PERSISTENCE_UNAVAILABLE');
    const contractId = decodeURIComponent(solarExpMatch[1]);
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const solarLifecycle = createSolarContractLifecycleService({ db });
    const data = await solarLifecycle.evaluateExpiry({
      contractId,
      asOfDate: body.asOfDate || undefined,
      actor: actorName
    });
    return sendSuccess(res, data);
  }

  // POST /api/v1/contracts/:id/solar-book-visit
  const solarBookVisitMatch = subPath.match(/^\/([^/]+)\/solar-book-visit$/);
  if (method === 'POST' && solarBookVisitMatch) {
    orgScopeService.assertPermission(scope, 'ops.bookings.manage');
    if (!usePg) return sendError(res, 'PostgreSQL required', 503, 'PERSISTENCE_UNAVAILABLE');
    const contractId = decodeURIComponent(solarBookVisitMatch[1]);
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const solarLifecycle = createSolarContractLifecycleService({ db });
    const data = await solarLifecycle.bookExistingContractVisit({
      contractId,
      scheduledDate: body.scheduledDate || undefined,
      scheduledTime: body.scheduledTime || null,
      assignedStaffId: body.assignedStaffId || null,
      notes: body.notes || null,
      actor: actorName,
      assertScope: (c) => assertPgContractScope(c, scope)
    });
    return sendSuccess(res, data, 201);
  }

  // POST /api/v1/contracts/:id/solar-renew
  const solarRenewMatch = subPath.match(/^\/([^/]+)\/solar-renew$/);
  if (method === 'POST' && solarRenewMatch) {
    orgScopeService.assertPermission(scope, 'ops.contracts.manage');
    if (!usePg) return sendError(res, 'PostgreSQL required', 503, 'PERSISTENCE_UNAVAILABLE');
    const contractId = decodeURIComponent(solarRenewMatch[1]);
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    if (!body.quoteId) return sendError(res, 'quoteId is required', 400, 'VALIDATION_ERROR');
    const solarLifecycle = createSolarContractLifecycleService({ db });
    const data = await solarLifecycle.renewSolarContract({
      contractId,
      quoteId: body.quoteId,
      startDate: body.startDate || null,
      endDate: body.endDate || null,
      billingFrequency: body.billingFrequency || 'annual',
      serviceFrequency: body.serviceFrequency || 'quarterly',
      billingModel: body.billingModel || 'advance',
      idempotencyKey: (req.headers && req.headers['idempotency-key']) || body.idempotencyKey || null,
      actor: actorName,
      assertScope: (c) => assertPgContractScope(c, scope)
    });
    return sendSuccess(res, data, 201);
  }

  // GET /api/v1/contracts/consumables/due
  if (method === 'GET' && subPath === '/consumables/due') {
    orgScopeService.assertPermission(scope, 'ops.contracts.read');
    const bookingService = deps.bookingService || require('../../services/bookingService');
    const result = await bookingService.getDueConsumables();
    const filterByScope = (rows) => (scope.isSuperadmin || !Array.isArray(rows)) ? rows : rows.filter((r) => {
      const buId = r.business_unit_id || r.businessUnitId || null;
      const cityId = r.city_id || r.cityId || null;
      if (scope.businessUnitIds?.size > 0 && buId && !scope.businessUnitIds.has(String(buId))) return false;
      if (scope.role === 'city_manager' && cityId && !scope.cityIds.has(String(cityId))) return false;
      return true;
    });
    return sendSuccess(res, {
      ...result,
      ...(Array.isArray(result?.items) ? { items: filterByScope(result.items) } : {})
    });
  }

  // GET /api/v1/contracts/consumables/watchlist
  if (method === 'GET' && subPath === '/consumables/watchlist') {
    orgScopeService.assertPermission(scope, 'ops.contracts.read');
    const bookingService = deps.bookingService || require('../../services/bookingService');
    const result = await bookingService.getConsumablesWatchlist();
    const filterByScope = (rows) => (scope.isSuperadmin || !Array.isArray(rows)) ? rows : rows.filter((r) => {
      const buId = r.business_unit_id || r.businessUnitId || null;
      const cityId = r.city_id || r.cityId || null;
      if (scope.businessUnitIds?.size > 0 && buId && !scope.businessUnitIds.has(String(buId))) return false;
      if (scope.role === 'city_manager' && cityId && !scope.cityIds.has(String(cityId))) return false;
      return true;
    });
    return sendSuccess(res, {
      ...result,
      ...(Array.isArray(result?.items) ? { items: filterByScope(result.items) } : {})
    });
  }

  // GET /api/v1/contracts/solar/visits
  if (method === 'GET' && subPath === '/solar/visits') {
    orgScopeService.assertPermission(scope, 'ops.contracts.read');
    if (!usePg) return sendSuccess(res, { visits: [] });
    const contractId = query && query.get('contractId');
    const customerId = query && query.get('customerId');
    const workStatus = query && query.get('workStatus');
    const assignedStaffId = query && query.get('assignedStaffId');
    const params = [];
    const where = [`c.contract_type = 'solar_amc'`];
    if (contractId) { params.push(contractId); where.push(`wo.contract_id = $${params.length}`); }
    if (customerId) { params.push(customerId); where.push(`wo.customer_id = $${params.length}`); }
    if (workStatus) { params.push(workStatus); where.push(`wo.work_status = $${params.length}`); }
    if (assignedStaffId) { params.push(assignedStaffId); where.push(`wo.assigned_staff_id = $${params.length}`); }
    if (!scope.isSuperadmin && scope.businessUnitIds && scope.businessUnitIds.size > 0) {
      params.push(Array.from(scope.businessUnitIds));
      where.push(`wo.business_unit_id = ANY($${params.length}::uuid[])`);
    }
    if (!scope.isSuperadmin && scope.cityIds && scope.cityIds.size > 0 && ['city_manager', 'supervisor', 'cleaner'].includes(scope.role)) {
      params.push(Array.from(scope.cityIds));
      where.push(`wo.city_id = ANY($${params.length}::uuid[])`);
    }
    const r = await db.query(
      `SELECT wo.*,
              c.contract_number, c.panel_count_snapshot, c.pricing_model,
              cust.name AS customer_name, cust.phone AS customer_phone,
              si.site_label, si.panel_count AS current_panel_count,
              loc.address_text,
              st.name AS assigned_staff_name,
              ea.purchased_qty AS entitlement_purchased_qty,
              ea.remaining_qty AS entitlement_remaining_qty,
              ea.status AS entitlement_status,
              sir.id AS inspection_id,
              sir.panel_count_checked,
              sir.inverter_status,
              sir.hotspot_detected
       FROM public.work_occurrences wo
       JOIN public.contracts c ON c.id = wo.contract_id
       JOIN public.customers cust ON cust.id = wo.customer_id
       LEFT JOIN public.solar_installations si ON si.id = wo.solar_installation_id
       LEFT JOIN public.service_locations loc ON loc.id = si.location_id
       LEFT JOIN public.staff st ON st.id = wo.assigned_staff_id
       LEFT JOIN public.entitlement_accounts ea ON ea.id = wo.entitlement_account_id
       LEFT JOIN LATERAL (
         SELECT id, panel_count_checked, inverter_status, hotspot_detected
         FROM public.solar_inspection_records
         WHERE work_occurrence_id = wo.id
         ORDER BY inspected_at DESC
         LIMIT 1
       ) sir ON TRUE
       WHERE ${where.join(' AND ')}
       ORDER BY wo.scheduled_date ASC, wo.contract_visit_number ASC
       LIMIT 200`,
      params
    );
    return sendSuccess(res, { visits: r.rows });
  }

  // POST /api/v1/contracts/solar/visits/:visitId/:action
  const solarVisitActionMatch = subPath.match(/^\/solar\/visits\/([^/]+)\/(assign|reschedule|cancel|outcome|complete)$/);
  if (method === 'POST' && solarVisitActionMatch) {
    orgScopeService.assertPermission(scope, 'ops.contracts.manage');
    if (!usePg) return sendError(res, 'PostgreSQL required', 503, 'PERSISTENCE_UNAVAILABLE');
    const visitId = decodeURIComponent(solarVisitActionMatch[1]);
    const action = solarVisitActionMatch[2];
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const solarLifecycle = createSolarContractLifecycleService({ db });
    const assertVisitScope = (occ) => assertPgContractScope(occ, scope);

    if (action === 'assign') {
      const data = await solarLifecycle.assignVisitStaff({
        workOccurrenceId: visitId,
        staffId: body.staffId,
        reason: body.reason || 'Admin staff assignment',
        actor: actorName,
        assertScope: assertVisitScope
      });
      return sendSuccess(res, data);
    }
    if (action === 'reschedule') {
      const data = await solarLifecycle.rescheduleVisit({
        workOccurrenceId: visitId,
        newDate: body.newDate,
        reason: body.reason,
        actor: actorName,
        assertScope: assertVisitScope
      });
      return sendSuccess(res, data);
    }
    if (action === 'cancel') {
      const data = await solarLifecycle.cancelVisit({
        workOccurrenceId: visitId,
        reason: body.reason,
        actor: actorName,
        assertScope: assertVisitScope
      });
      return sendSuccess(res, data);
    }
    if (action === 'outcome') {
      const data = await solarLifecycle.markVisitOutcome({
        workOccurrenceId: visitId,
        outcome: body.outcome,
        notes: body.notes || null,
        actor: actorName,
        assertScope: assertVisitScope
      });
      return sendSuccess(res, data);
    }
    if (action === 'complete') {
      const data = await solarLifecycle.completeVisit({
        workOccurrenceId: visitId,
        completionProof: body.completionProof,
        inspection: body.inspection || {},
        performedAddonIds: body.performedAddonIds || [],
        idempotencyKey: (req.headers && req.headers['idempotency-key']) || body.idempotencyKey || null,
        actor: actorName,
        assertScope: assertVisitScope
      });
      return sendSuccess(res, data);
    }
  }

  // GET /api/v1/contracts/:id/events
  const eventsMatch = subPath.match(/^\/([^/]+)\/events$/);
  if (method === 'GET' && eventsMatch) {
    const contractId = decodeURIComponent(eventsMatch[1]);
    if (scope.role === 'customer') {
      orgScopeService.assertPermission(scope, 'portal.self.read');
    } else {
      orgScopeService.assertPermission(scope, 'ops.contracts.read');
    }
    if (usePg) {
      const limit = Number((query && query.get('limit')) || 100);
      const data = await contractsPg.listContractEvents(contractId, {
        limit,
        assertScope: (c) => assertPgContractScope(c, scope)
      });
      return sendSuccess(res, data);
    }
    const contract = contracts.getContract(contractId, { scope });
    return sendSuccess(res, { contractId: contract.id, events: contract.auditTrail || [] });
  }

  // GET /api/v1/contracts/:id
  const detailMatch = subPath.match(/^\/([^/]+)$/);
  if (method === 'GET' && detailMatch) {
    const contractId = decodeURIComponent(detailMatch[1]);
    if (scope.role === 'customer') {
      orgScopeService.assertPermission(scope, 'portal.self.read');
    } else {
      orgScopeService.assertPermission(scope, 'ops.contracts.read');
    }
    if (usePg) {
      const data = await contractsPg.getContractById(contractId, {
        assertScope: (c) => assertPgContractScope(c, scope)
      });
      return sendSuccess(res, data);
    }
    const contract = contracts.getContract(contractId, { scope });
    const reconciliation = contracts.reconcileContractEntitlements(contractId, { scope });
    return sendSuccess(res, { contract, reconciliation });
  }

  // POST /api/v1/contracts (Create canonical, DCC, or Solar AMC contract)
  if (method === 'POST' && (subPath === '' || subPath === '/')) {
    orgScopeService.assertPermission(scope, 'ops.contracts.manage');
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const idempotencyKey = (req.headers && req.headers['idempotency-key']) || body.idempotencyKey || null;
    if (usePg) {
      if (
        body.unitPrice !== undefined ||
        body.totalAmount !== undefined ||
        body.discountAmount !== undefined ||
        body.taxAmount !== undefined ||
        body.paidAmount !== undefined ||
        body.paymentStatus !== undefined
      ) {
        return sendError(res, 'Client-supplied pricing or payment fields are rejected; contract pricing is server-authoritative', 400, 'CLIENT_PRICE_REJECTED');
      }
      if (!body.customerId) return sendError(res, 'customerId is required', 400, 'VALIDATION_ERROR');
      let buId = body.businessUnitId;
      if (!buId) {
        const candidates = (await db.query('SELECT id FROM public.business_units WHERE is_active = TRUE ORDER BY id LIMIT 2')).rows;
        if (candidates.length !== 1) return sendError(res, 'Select a business unit explicitly', 400, 'BUSINESS_UNIT_REQUIRED');
        buId = candidates[0].id;
      }
      if (buId) {
        orgScopeService.assertBusinessUnitAccess(scope, buId);
      } else if (!scope.isSuperadmin) {
        return sendError(res, 'Forbidden: Business unit scope is required', 403, 'SCOPE_FORBIDDEN');
      }
      if (body.cityId) orgScopeService.assertCityAccess(scope, body.cityId, buId);
      const startDate = body.startDate || new Date().toISOString().slice(0, 10);
      const endDate = body.endDate || startDate;
      const contractInput = {
        ...body,
        businessUnitId: buId,
        contractNumber: body.contractNumber || `CNT-${Date.now()}`,
        contractType: body.contractType || 'dcc',
        status: body.autoActivate ? 'draft' : (body.status || 'draft'),
        startDate,
        endDate,
        idempotencyKey,
        actor: actorName
      };
      const resData = body.autoActivate
        ? await db.withTransaction(async (client) => {
            const created = await contractsPg.createContract(contractInput, client);
            if (created.idempotentReplay && created.contract?.status === 'active') {
              return created;
            }
            return contractsPg.activateContract({
              contractId: created.contract.id,
              entitlementQuantity: body.entitlementQuantity,
              serviceId: body.serviceId || null,
              packageVersionId: body.packageVersionId || null,
              validTo: body.validTo || null,
              idempotencyKey: idempotencyKey ? `${idempotencyKey}:activate` : null,
              actor: actorName
            }, client);
          })
        : await contractsPg.createContract(contractInput);
      return sendSuccess(res, resData, 201);
    }
    const clientSuppliedFields = {
      unitPrice: body.unitPrice,
      totalAmount: body.totalAmount,
      discountAmount: body.discountAmount,
      taxAmount: body.taxAmount,
      paidAmount: body.paidAmount,
      paymentStatus: body.paymentStatus
    };

    if (body.contractType === 'dcc' && body.autoActivate) {
      const resData = dccSvc.createAndActivateDccContract({
        ...body,
        idempotencyKey,
        actor: actorName,
        scope,
        clientSuppliedFields
      });
      return sendSuccess(res, resData, 201);
    }

    if (body.contractType === 'solar_amc' && body.autoActivate) {
      const resData = solarSvc.createAndActivateSolarContract({
        ...body,
        idempotencyKey,
        actor: actorName,
        scope,
        clientSuppliedFields
      });
      return sendSuccess(res, resData, 201);
    }

    const resData = contracts.createContract({
      ...body,
      idempotencyKey,
      actor: actorName,
      scope,
      clientSuppliedFields
    });
    return sendSuccess(res, resData, 201);
  }

  // POST /api/v1/contracts/:id/activate
  const activateMatch = subPath.match(/^\/([^/]+)\/activate$/);
  if (method === 'POST' && activateMatch) {
    orgScopeService.assertPermission(scope, 'ops.contracts.manage');
    const contractId = decodeURIComponent(activateMatch[1]);
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const idempotencyKey = (req.headers && req.headers['idempotency-key']) || body.idempotencyKey || null;
    if (usePg) {
      const result = await contractsPg.activateContract({
        contractId,
        entitlementQuantity: body.entitlementQuantity ?? body.entitlementQuantityOverride ?? null,
        serviceId: body.serviceId || null,
        packageVersionId: body.packageVersionId || null,
        validTo: body.validTo || null,
        idempotencyKey,
        actor: actorName,
        assertScope: (c) => assertPgContractScope(c, scope)
      });
      return sendSuccess(res, result);
    }
    const result = contracts.activateContract(contractId, { ...body, idempotencyKey, actor: actorName, scope });
    return sendSuccess(res, result);
  }

  // POST /api/v1/contracts/:id/suspend
  const suspendMatch = subPath.match(/^\/([^/]+)\/suspend$/);
  if (method === 'POST' && suspendMatch) {
    orgScopeService.assertPermission(scope, 'ops.contracts.manage');
    const contractId = decodeURIComponent(suspendMatch[1]);
    const body = await readJsonBody(req);
    if (usePg) {
      const result = await contractsPg.transitionContractStatus({
        contractId,
        targetStatus: 'suspended',
        eventType: 'suspended',
        reason: body.reason || 'Suspended by admin',
        actor: actorName,
        assertScope: (c) => assertPgContractScope(c, scope)
      });
      return sendSuccess(res, result);
    }
    const result = contracts.suspendContract(contractId, { reason: body.reason, actor: actorName, scope });
    return sendSuccess(res, result);
  }

  // POST /api/v1/contracts/:id/resume
  const resumeMatch = subPath.match(/^\/([^/]+)\/resume$/);
  if (method === 'POST' && resumeMatch) {
    orgScopeService.assertPermission(scope, 'ops.contracts.manage');
    const contractId = decodeURIComponent(resumeMatch[1]);
    const body = await readJsonBody(req);
    if (usePg) {
      const result = await contractsPg.transitionContractStatus({
        contractId,
        targetStatus: 'active',
        eventType: 'resumed',
        reason: body.reason || 'Resumed by admin',
        actor: actorName,
        assertScope: (c) => assertPgContractScope(c, scope)
      });
      return sendSuccess(res, result);
    }
    const result = contracts.resumeContract(contractId, { reason: body.reason, actor: actorName, scope });
    return sendSuccess(res, result);
  }

  const stopNoticeHistoryMatch=subPath.match(/^\/([^/]+)\/stop-notices$/);
  if(method==='GET'&&stopNoticeHistoryMatch){
    orgScopeService.assertPermission(scope,'ops.contracts.read');
    if(!usePg)return sendError(res,'PostgreSQL required',503,'PERSISTENCE_UNAVAILABLE');
    const contractId=decodeURIComponent(stopNoticeHistoryMatch[1]);
    await contractsPg.getContractById(contractId,{assertScope:c=>assertPgContractScope(c,scope)});
    const notices=await require('../../services/dccStopNoticeService').historyForSource(db,'contract',contractId);
    return sendSuccess(res,{notices});
  }

  // Read-only impact & billing settlement preview: cancellation is scoped to the exact DCC contract + asset.
  // Finance-only roles may read preview for already-cancelled contracts to settle remaining bills.
  const cancelPreviewMatch = subPath.match(/^\/([^/]+)\/cancel-preview$/);
  if (method === 'GET' && cancelPreviewMatch) {
    const canManageContracts = orgScopeService.evaluatePermission(scope, 'ops.contracts.manage').allowed;
    const canViewFinance = orgScopeService.evaluatePermission(scope, 'finance.ar.view').allowed;
    if (!canManageContracts && !canViewFinance) {
      orgScopeService.assertPermission(scope, 'ops.contracts.manage');
    }
    if (!usePg) return sendError(res, 'PostgreSQL required', 503, 'PERSISTENCE_UNAVAILABLE');
    const contractId = decodeURIComponent(cancelPreviewMatch[1]);
    const { contract } = await contractsPg.getContractById(contractId, { assertScope: (c) => assertPgContractScope(c, scope) });
    if (!contract || contract.contract_type !== 'dcc') return sendError(res, 'DCC contract required', 400, 'INVALID_CONTRACT_TYPE');
    if (!canManageContracts && contract.status !== 'cancelled') {
      return sendError(res, 'Forbidden: Contract management permission required to preview cancellation of an active contract.', 403, 'ROLE_PERMISSION_DENIED');
    }
    const { loadCancellationImpact } = require('../../services/dccCancellationImpactService');
    const { enrichCancellationPreview } = require('../../services/dccCancellationSettlementService');
    const { toIstDateStr } = require('../../services/dccEntitlementService');
    const effectiveDate = (query && query.get('effectiveDate') && /^\d{4}-\d{2}-\d{2}$/.test(query.get('effectiveDate')))
      ? query.get('effectiveDate')
      : toIstDateStr();
    const impact = await loadCancellationImpact(db, contract, effectiveDate);
    const preview = await enrichCancellationPreview(db, { contract, impact, actorScope: scope, todayIst: effectiveDate });
    return sendSuccess(res, { impact, preview });
  }

  // POST /api/v1/contracts/:id/settle-billing (already-cancelled DCC contract billing-only settlement)
  // STRICT: finance.ar.view (read-only) NEVER grants write/settlement authority.
  const settleBillingMatch = subPath.match(/^\/([^/]+)\/settle-billing$/);
  if (method === 'POST' && settleBillingMatch) {
    const canManageContracts = orgScopeService.evaluatePermission(scope, 'ops.contracts.manage').allowed;
    const canSettleFinance = orgScopeService.evaluatePermission(scope, 'finance.invoice.cancel').allowed
      || orgScopeService.evaluatePermission(scope, 'finance.bill.standard.issue').allowed
      || orgScopeService.evaluatePermission(scope, 'finance.invoice.statutory.issue').allowed;
    if (!canManageContracts && !canSettleFinance) {
      return sendError(
        res,
        'Forbidden: Finance write permission (invoice cancel or billing issue) is required to settle bills. Read-only Finance access cannot modify settlements.',
        403,
        'FINANCE_WRITE_PERMISSION_DENIED'
      );
    }
    if (!usePg) return sendError(res, 'PostgreSQL required', 503, 'PERSISTENCE_UNAVAILABLE');
    const contractId = decodeURIComponent(settleBillingMatch[1]);
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const idempotencyKey = (req.headers && req.headers['idempotency-key']) || body.idempotencyKey || null;
    const { contract: existingContract } = await contractsPg.getContractById(contractId, {
      assertScope: (c) => assertPgContractScope(c, scope)
    });
    if (!existingContract || existingContract.contract_type !== 'dcc') {
      return sendError(res, 'DCC contract required', 400, 'INVALID_CONTRACT_TYPE');
    }
    if (existingContract.status !== 'cancelled') {
      return sendError(res, 'Billing-only settlement is only available for already cancelled contracts. Use cancel endpoint for active contracts.', 409, 'CONTRACT_NOT_CANCELLED');
    }
    const dccEntSvc = createDccEntitlementService({ db });
    const result = await dccEntSvc.cancelDccContractAndEntitlements({
      contractId,
      actor: actorName,
      reason: body.reason !== undefined ? body.reason : 'Billing settlement reviewed',
      effectiveDate: body.effectiveDate || null,
      settlements: Array.isArray(body.settlements) ? body.settlements : [],
      previewVersion: body.previewVersion || null,
      idempotencyKey,
      actorScope: scope,
      reconcileReservationMismatch: Boolean(body.reconcileReservationMismatch),
      isSuperadmin: Boolean(scope && scope.isSuperadmin),
      assertScope: (c) => assertPgContractScope(c, scope)
    });
    deps.invalidateLiveCustomersCache?.();
    return sendSuccess(res, result);
  }

  // POST /api/v1/contracts/:id/cancel
  // STRICT: finance.ar.view (read-only) NEVER grants cancellation or settlement write authority.
  const cancelMatch = subPath.match(/^\/([^/]+)\/cancel$/);
  if (method === 'POST' && cancelMatch) {
    const canManageContracts = orgScopeService.evaluatePermission(scope, 'ops.contracts.manage').allowed;
    const canSettleFinance = orgScopeService.evaluatePermission(scope, 'finance.invoice.cancel').allowed
      || orgScopeService.evaluatePermission(scope, 'finance.bill.standard.issue').allowed
      || orgScopeService.evaluatePermission(scope, 'finance.invoice.statutory.issue').allowed;
    if (!canManageContracts && !canSettleFinance) {
      orgScopeService.assertPermission(scope, 'ops.contracts.manage');
    }
    const contractId = decodeURIComponent(cancelMatch[1]);
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const idempotencyKey = (req.headers && req.headers['idempotency-key']) || body.idempotencyKey || null;
    if (usePg) {
      const { contract: existingContract } = await contractsPg.getContractById(contractId, {
        assertScope: (c) => assertPgContractScope(c, scope)
      });
      if (!canManageContracts && existingContract?.status !== 'cancelled') {
        orgScopeService.assertPermission(scope, 'ops.contracts.manage');
      }
      if (existingContract && existingContract.contract_type === 'dcc') {
        const dccEntSvc = createDccEntitlementService({ db });
        const result = await dccEntSvc.cancelDccContractAndEntitlements({
          contractId,
          actor: actorName,
          reason: body.reason !== undefined ? body.reason : 'Cancelled by admin',
          effectiveDate: body.effectiveDate || null,
          settlements: Array.isArray(body.settlements) ? body.settlements : null,
          previewVersion: body.previewVersion || null,
          idempotencyKey,
          actorScope: scope,
          reconcileReservationMismatch: Boolean(body.reconcileReservationMismatch),
          isSuperadmin: Boolean(scope && scope.isSuperadmin),
          assertScope: (c) => assertPgContractScope(c, scope)
        });
        deps.invalidateLiveCustomersCache?.();
        return sendSuccess(res, result);
      }
      const result = await contractsPg.transitionContractStatus({
        contractId,
        targetStatus: 'cancelled',
        eventType: 'cancelled',
        reason: body.reason || 'Cancelled by admin',
        actor: actorName,
        assertScope: (c) => assertPgContractScope(c, scope)
      });
      return sendSuccess(res, result);
    }
    const result = contracts.cancelContract(contractId, { reason: body.reason, idempotencyKey, actor: actorName, scope });
    return sendSuccess(res, result);
  }

  // POST /api/v1/contracts/:id/terminate
  const termMatch = subPath.match(/^\/([^/]+)\/terminate$/);
  if (method === 'POST' && termMatch) {
    orgScopeService.assertPermission(scope, 'ops.contracts.manage');
    const contractId = decodeURIComponent(termMatch[1]);
    const body = await readJsonBody(req);
    const idempotencyKey = (req.headers && req.headers['idempotency-key']) || body.idempotencyKey || null;
    if (usePg) {
      const result = await contractsPg.transitionContractStatus({
        contractId,
        targetStatus: 'terminated',
        eventType: 'terminated',
        reason: body.reason || 'Terminated by admin',
        actor: actorName,
        assertScope: (c) => assertPgContractScope(c, scope)
      });
      return sendSuccess(res, result);
    }
    const result = contracts.terminateContract(contractId, { reason: body.reason, idempotencyKey, actor: actorName, scope });
    return sendSuccess(res, result);
  }

  // POST /api/v1/contracts/:id/renewal-quote
  const renQuoteMatch = subPath.match(/^\/([^/]+)\/renewal-quote$/);
  if (method === 'POST' && renQuoteMatch) {
    orgScopeService.assertPermission(scope, 'ops.contracts.manage');
    const contractId = decodeURIComponent(renQuoteMatch[1]);
    const body = await readJsonBody(req);
    if (usePg) {
      const result = await contractsPg.generateRenewalQuote({
        contractId,
        startDate: body.startDate || null,
        endDate: body.endDate || null,
        actor: actorName,
        assertScope: (c) => assertPgContractScope(c, scope)
      });
      return sendSuccess(res, result);
    }
    const result = contracts.generateRenewalQuote(contractId, { ...body, actor: actorName, scope });
    return sendSuccess(res, result);
  }

  // POST /api/v1/contracts/:id/stop-renewal (End-of-cycle auto-renew stop; separate from immediate cancel)
  const stopRenMatch = subPath.match(/^\/([^/]+)\/stop-renewal$/);
  if (method === 'POST' && stopRenMatch) {
    const contractId = decodeURIComponent(stopRenMatch[1]);
    if (scope.role === 'customer') {
      orgScopeService.assertPermission(scope, 'portal.self.read');
    } else {
      orgScopeService.assertPermission(scope, 'ops.contracts.manage');
    }
    if (!usePg) return sendError(res, 'PostgreSQL required', 503, 'PERSISTENCE_UNAVAILABLE');
    const body = await readJsonBody(req);
    const renewalSvc = createDccRenewalService({ db });
    const result = await renewalSvc.stopAutoRenewal({
      contractId,
      stopSource: scope.role === 'customer' ? 'customer' : (body.stopSource || 'admin'),
      reason: body.reason,
      actor: actorName,
      assertScope: (c) => assertPgContractScope(c, scope),
    });
    return sendSuccess(res, result);
  }

  // POST /api/v1/contracts/:id/resume-renewal
  const resumeRenMatch = subPath.match(/^\/([^/]+)\/resume-renewal$/);
  if (method === 'POST' && resumeRenMatch) {
    orgScopeService.assertPermission(scope, 'ops.contracts.manage');
    if (!usePg) return sendError(res, 'PostgreSQL required', 503, 'PERSISTENCE_UNAVAILABLE');
    const contractId = decodeURIComponent(resumeRenMatch[1]);
    const body = await readJsonBody(req);
    const renewalSvc = createDccRenewalService({ db });
    const result = await renewalSvc.resumeAutoRenewal({
      contractId,
      reason: body.reason,
      actor: actorName,
      assertScope: (c) => assertPgContractScope(c, scope),
    });
    return sendSuccess(res, result);
  }

  // GET /api/v1/contracts/:id/renewal-history
  const renHistMatch = subPath.match(/^\/([^/]+)\/renewal-history$/);
  if (method === 'GET' && renHistMatch) {
    const contractId = decodeURIComponent(renHistMatch[1]);
    if (scope.role === 'customer') {
      orgScopeService.assertPermission(scope, 'portal.self.read');
    } else {
      orgScopeService.assertPermission(scope, 'ops.contracts.read');
    }
    if (!usePg) return sendSuccess(res, { contractId, cycles: [], renewalRuns: [], entitlementAccounts: [], invoices: [] });
    const renewalSvc = createDccRenewalService({ db });
    const history = await renewalSvc.getRenewalHistory(contractId, {
      assertScope: (c) => assertPgContractScope(c, scope),
    });
    return sendSuccess(res, history);
  }

  // POST /api/v1/contracts/:id/renew
  const renewMatch = subPath.match(/^\/([^/]+)\/renew$/);
  if (method === 'POST' && renewMatch) {
    orgScopeService.assertPermission(scope, 'ops.contracts.manage');
    const contractId = decodeURIComponent(renewMatch[1]);
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const idempotencyKey = (req.headers && req.headers['idempotency-key']) || body.idempotencyKey || null;
    if (usePg) {
      const result = await contractsPg.renewContract({
        contractId,
        contractNumber: body.contractNumber || null,
        startDate: body.startDate || null,
        endDate: body.endDate || null,
        idempotencyKey,
        actor: actorName,
        assertScope: (c) => assertPgContractScope(c, scope)
      });
      return sendSuccess(res, result, 201);
    }
    const result = contracts.renewContract(contractId, { ...body, idempotencyKey, actor: actorName, scope });
    return sendSuccess(res, result, 201);
  }

  // POST /api/v1/contracts/:id/amend
  const amendMatch = subPath.match(/^\/([^/]+)\/amend$/);
  if (method === 'POST' && amendMatch) {
    orgScopeService.assertPermission(scope, 'ops.contracts.manage');
    const contractId = decodeURIComponent(amendMatch[1]);
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const idempotencyKey = (req.headers && req.headers['idempotency-key']) || body.idempotencyKey || null;
    if (usePg) {
      const result = await contractsPg.appendAmendment({
        ...body,
        contractId,
        idempotencyKey,
        actor: actorName,
        assertScope: (c) => assertPgContractScope(c, scope)
      });
      return sendSuccess(res, result);
    }
    const result = contracts.amendContract(contractId, { ...body, idempotencyKey, actor: actorName, scope });
    return sendSuccess(res, result);
  }

  // POST /api/v1/contracts/:id/staff-assign
  const staffMatch = subPath.match(/^\/([^/]+)\/staff-assign$/);
  if (method === 'POST' && staffMatch) {
    orgScopeService.assertPermission(scope, 'ops.contracts.manage');
    const contractId = decodeURIComponent(staffMatch[1]);
    const body = await readJsonBody(req);
    if (usePg) {
      const result = await contractsPg.assignOrSubstituteStaff({
        contractId,
        staffId: body.staffId || (body.staff && body.staff.id) || null,
        assignmentType: body.assignmentType || 'primary',
        effectiveFrom: body.effectiveFrom || null,
        effectiveTo: body.effectiveTo || null,
        reason: body.reason || null,
        actor: actorName,
        assertScope: (c) => assertPgContractScope(c, scope)
      });
      return sendSuccess(res, result);
    }
    const result = dccSvc.assignOrSubstituteStaff(contractId, { ...body, actor: actorName, scope });
    return sendSuccess(res, result);
  }

  // POST /api/v1/contracts/:id/inspections
  const inspMatch = subPath.match(/^\/([^/]+)\/inspections$/);
  if (method === 'POST' && inspMatch) {
    orgScopeService.assertPermission(scope, 'ops.contracts.manage');
    const contractId = decodeURIComponent(inspMatch[1]);
    const body = await readJsonBody(req);
    const idempotencyKey = (req.headers && req.headers['idempotency-key']) || body.idempotencyKey || null;
    if (usePg) {
      const result = await contractsPg.recordSolarInspectionWithAudit({
        ...body,
        contractId,
        actor: actorName,
        assertScope: (c) => assertPgContractScope(c, scope)
      });
      return sendSuccess(res, result, 201);
    }
    const result = solarSvc.recordInspectionAndService(contractId, { ...body, idempotencyKey, actor: actorName, scope });
    return sendSuccess(res, result, 201);
  }

  // GET /api/v1/contracts/:id/reconcile
  const recMatch = subPath.match(/^\/([^/]+)\/reconcile$/);
  if (method === 'GET' && recMatch) {
    orgScopeService.assertPermission(scope, 'ops.contracts.read');
    const contractId = decodeURIComponent(recMatch[1]);
    if (usePg) {
      const result = await contractsPg.reconcileContractEntitlements(contractId, {
        assertScope: (c) => assertPgContractScope(c, scope)
      });
      return sendSuccess(res, result);
    }
    const result = contracts.reconcileContractEntitlements(contractId, { scope });
    return sendSuccess(res, result);
  }

  // GET /api/v1/contracts/:id/assets
  const listAssetsMatch = subPath.match(/^\/([^/]+)\/assets$/);
  if (method === 'GET' && listAssetsMatch) {
    orgScopeService.assertPermission(scope, 'ops.contracts.read');
    const contractId = decodeURIComponent(listAssetsMatch[1]);
    if (!usePg) return sendSuccess(res, { assets: [] });
    const cRes = await db.query(`SELECT * FROM public.contracts WHERE id = $1 LIMIT 1`, [contractId]);
    if (!cRes.rows[0]) return sendError(res, 'Contract not found', 404, 'CONTRACT_NOT_FOUND');
    assertPgContractScope(cRes.rows[0], scope);
    const { createMultiAssetPackageService } = require('../../services/multiAssetPackageService');
    const maSvc = createMultiAssetPackageService({ db });
    const activeOnly = !query || query.get('includeInactive') !== 'true';
    const assets = await maSvc.getContractAssets(contractId, { activeOnly });
    return sendSuccess(res, { assets, contract: cRes.rows[0] });
  }

  // POST /api/v1/contracts/:id/assets
  const addAssetMatch = subPath.match(/^\/([^/]+)\/assets$/);
  if (method === 'POST' && addAssetMatch) {
    orgScopeService.assertPermission(scope, 'ops.contracts.manage');
    if (!usePg) return sendError(res, 'PostgreSQL required', 503, 'PERSISTENCE_UNAVAILABLE');
    const contractId = decodeURIComponent(addAssetMatch[1]);
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const { createMultiAssetPackageService } = require('../../services/multiAssetPackageService');
    const maSvc = createMultiAssetPackageService({ db });
    const result = await maSvc.addContractAsset({
      contractId,
      assetType: body.assetType || 'vehicle',
      assetId: body.assetId,
      effectiveFrom: body.effectiveFrom || null,
      rotationOrder: body.rotationOrder || null,
      actor: actorName,
      assertScope: (c) => assertPgContractScope(c, scope),
    });
    return sendSuccess(res, result, result.idempotentReplay ? 200 : 201);
  }

  // POST /api/v1/contracts/:id/assets/:assetId/remove
  const removeAssetMatch = subPath.match(/^\/([^/]+)\/assets\/([^/]+)\/remove$/);
  if (method === 'POST' && removeAssetMatch) {
    orgScopeService.assertPermission(scope, 'ops.contracts.manage');
    if (!usePg) return sendError(res, 'PostgreSQL required', 503, 'PERSISTENCE_UNAVAILABLE');
    const contractId = decodeURIComponent(removeAssetMatch[1]);
    const assetId = decodeURIComponent(removeAssetMatch[2]);
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const { createMultiAssetPackageService } = require('../../services/multiAssetPackageService');
    const maSvc = createMultiAssetPackageService({ db });
    const result = await maSvc.removeContractAsset({
      contractId,
      assetId,
      effectiveTo: body.effectiveTo || null,
      reason: body.reason,
      actor: actorName,
      assertScope: (c) => assertPgContractScope(c, scope),
    });
    return sendSuccess(res, result);
  }

  // POST /api/v1/contracts/:id/assets/replace
  const replaceAssetMatch = subPath.match(/^\/([^/]+)\/assets\/replace$/);
  if (method === 'POST' && replaceAssetMatch) {
    orgScopeService.assertPermission(scope, 'ops.contracts.manage');
    if (!usePg) return sendError(res, 'PostgreSQL required', 503, 'PERSISTENCE_UNAVAILABLE');
    const contractId = decodeURIComponent(replaceAssetMatch[1]);
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const { createMultiAssetPackageService } = require('../../services/multiAssetPackageService');
    const maSvc = createMultiAssetPackageService({ db });
    const result = await maSvc.replaceContractAsset({
      contractId,
      oldAssetId: body.oldAssetId,
      newAssetId: body.newAssetId,
      assetType: body.assetType || 'vehicle',
      effectiveDate: body.effectiveDate || null,
      reason: body.reason,
      actor: actorName,
      assertScope: (c) => assertPgContractScope(c, scope),
    });
    return sendSuccess(res, result);
  }

  return false;
}

module.exports = {
  handleContractsRoute
};
