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

async function handleContractsRoute({ method, subPath, query, req, res, authContext, deps = {} }) {
  if (!authContext || !authContext.actor) {
    return sendError(res, 'Authentication required', 401, 'UNAUTHORIZED');
  }

  const scope = authContext.scope || orgScopeService.buildActorScope(authContext.actor);
  const actorName = scope.username || scope.customerId || 'admin';
  const contracts = deps.contractEngine || defaultContractEngine;
  const dccSvc = deps.dccContractService || defaultDccContractService;
  const solarSvc = deps.solarAmcService || defaultSolarAmcService;

  // GET /api/v1/contracts/my (Customer self-scope portal view)
  if (method === 'GET' && subPath === '/my') {
    orgScopeService.assertPermission(scope, 'portal.self.read');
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
    const items = contracts.listContracts({ scope, status, contractType, customerId, cityId });
    return sendSuccess(res, { contracts: items });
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
    const contract = contracts.getContract(contractId, { scope });
    const reconciliation = contracts.reconcileContractEntitlements(contractId, { scope });
    return sendSuccess(res, { contract, reconciliation });
  }

  // POST /api/v1/contracts (Create canonical, DCC, or Solar AMC contract)
  if (method === 'POST' && (subPath === '' || subPath === '/')) {
    orgScopeService.assertPermission(scope, 'ops.contracts.manage');
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const idempotencyKey = (req.headers && req.headers['idempotency-key']) || body.idempotencyKey || null;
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
    const result = contracts.activateContract(contractId, { ...body, idempotencyKey, actor: actorName, scope });
    return sendSuccess(res, result);
  }

  // POST /api/v1/contracts/:id/suspend
  const suspendMatch = subPath.match(/^\/([^/]+)\/suspend$/);
  if (method === 'POST' && suspendMatch) {
    orgScopeService.assertPermission(scope, 'ops.contracts.manage');
    const contractId = decodeURIComponent(suspendMatch[1]);
    const body = await readJsonBody(req);
    const result = contracts.suspendContract(contractId, { reason: body.reason, actor: actorName, scope });
    return sendSuccess(res, result);
  }

  // POST /api/v1/contracts/:id/resume
  const resumeMatch = subPath.match(/^\/([^/]+)\/resume$/);
  if (method === 'POST' && resumeMatch) {
    orgScopeService.assertPermission(scope, 'ops.contracts.manage');
    const contractId = decodeURIComponent(resumeMatch[1]);
    const body = await readJsonBody(req);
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
    const result = contracts.terminateContract(contractId, { reason: body.reason, idempotencyKey, actor: actorName, scope });
    return sendSuccess(res, result);
  }

  // POST /api/v1/contracts/:id/renewal-quote
  const renQuoteMatch = subPath.match(/^\/([^/]+)\/renewal-quote$/);
  if (method === 'POST' && renQuoteMatch) {
    orgScopeService.assertPermission(scope, 'ops.contracts.manage');
    const contractId = decodeURIComponent(renQuoteMatch[1]);
    const body = await readJsonBody(req);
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
    const result = contracts.amendContract(contractId, { ...body, idempotencyKey, actor: actorName, scope });
    return sendSuccess(res, result);
  }

  // POST /api/v1/contracts/:id/staff-assign
  const staffMatch = subPath.match(/^\/([^/]+)\/staff-assign$/);
  if (method === 'POST' && staffMatch) {
    orgScopeService.assertPermission(scope, 'ops.contracts.manage');
    const contractId = decodeURIComponent(staffMatch[1]);
    const body = await readJsonBody(req);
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
    const result = solarSvc.recordInspectionAndService(contractId, { ...body, idempotencyKey, actor: actorName, scope });
    return sendSuccess(res, result, 201);
  }

  // GET /api/v1/contracts/:id/reconcile
  const recMatch = subPath.match(/^\/([^/]+)\/reconcile$/);
  if (method === 'GET' && recMatch) {
    orgScopeService.assertPermission(scope, 'ops.contracts.read');
    const contractId = decodeURIComponent(recMatch[1]);
    const result = contracts.reconcileContractEntitlements(contractId, { scope });
    return sendSuccess(res, result);
  }

  return false;
}

module.exports = {
  handleContractsRoute
};
