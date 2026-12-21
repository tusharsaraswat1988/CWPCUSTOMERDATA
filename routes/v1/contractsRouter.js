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
      const items = await contractsPg.listContracts({
        businessUnitId: (!scope.isSuperadmin && scope.businessUnitIds?.size === 1) ? Array.from(scope.businessUnitIds)[0] : null,
        cityId: cityId || ((!scope.isSuperadmin && scope.cityIds?.size === 1 && !scope.businessUnitIds?.size) ? Array.from(scope.cityIds)[0] : null),
        customerId,
        status,
        contractType
      });
      const scopedItems = scope.isSuperadmin
        ? items
        : items.filter((c) => {
            if (scope.businessUnitIds && scope.businessUnitIds.size > 0 && c.business_unit_id && !scope.businessUnitIds.has(String(c.business_unit_id))) {
              return false;
            }
            if (scope.cityIds && scope.cityIds.size > 0 && c.city_id && !scope.cityIds.has(String(c.city_id))) {
              return false;
            }
            return true;
          });
      return sendSuccess(res, { contracts: scopedItems });
    }
    const items = contracts.listContracts({ scope, status, contractType, customerId, cityId });
    return sendSuccess(res, { contracts: items });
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
      const buId = body.businessUnitId || (await db.query('SELECT id FROM public.business_units WHERE is_active = TRUE LIMIT 1')).rows[0]?.id || null;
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

  // POST /api/v1/contracts/:id/cancel
  const cancelMatch = subPath.match(/^\/([^/]+)\/cancel$/);
  if (method === 'POST' && cancelMatch) {
    orgScopeService.assertPermission(scope, 'ops.contracts.manage');
    const contractId = decodeURIComponent(cancelMatch[1]);
    const body = await readJsonBody(req);
    const idempotencyKey = (req.headers && req.headers['idempotency-key']) || body.idempotencyKey || null;
    if (usePg) {
      const { contract: existingContract } = await contractsPg.getContractById(contractId, {
        assertScope: (c) => assertPgContractScope(c, scope)
      });
      if (existingContract && existingContract.contract_type === 'dcc') {
        const dccEntSvc = createDccEntitlementService({ db });
        const result = await dccEntSvc.cancelDccContractAndEntitlements({
          contractId,
          actor: actorName,
          reason: body.reason !== undefined ? body.reason : 'Cancelled by admin',
          reconcileReservationMismatch: Boolean(body.reconcileReservationMismatch),
          isSuperadmin: Boolean(scope && scope.isSuperadmin),
          assertScope: (c) => assertPgContractScope(c, scope)
        });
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

  return false;
}

module.exports = {
  handleContractsRoute
};
