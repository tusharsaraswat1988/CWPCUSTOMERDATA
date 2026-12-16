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
      const cRes = await db.query('SELECT * FROM public.contracts WHERE id = $1 LIMIT 1', [contractId]);
      if (!cRes.rows[0]) return sendError(res, 'Contract not found', 404, 'NOT_FOUND');
      const [evRes, insRes] = await Promise.all([
        db.query('SELECT * FROM public.contract_events WHERE contract_id = $1 ORDER BY created_at DESC LIMIT 50', [contractId]),
        db.query('SELECT * FROM public.solar_inspection_records WHERE contract_id = $1 ORDER BY inspected_at DESC LIMIT 50', [contractId])
      ]);
      return sendSuccess(res, { contract: cRes.rows[0], events: evRes.rows, solarInspections: insRes.rows });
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
      if (!body.customerId) return sendError(res, 'customerId is required', 400, 'VALIDATION_ERROR');
      const buId = body.businessUnitId || (await db.query('SELECT id FROM public.business_units WHERE is_active = TRUE LIMIT 1')).rows[0]?.id || null;
      if (buId) orgScopeService.assertBusinessUnitAccess(scope, buId);
      const startDate = body.startDate || new Date().toISOString().slice(0, 10);
      const endDate = body.endDate || startDate;
      const resData = await contractsPg.createContract({
        ...body,
        businessUnitId: buId,
        contractNumber: body.contractNumber || `CNT-${Date.now()}`,
        contractType: body.contractType || 'dcc',
        status: body.autoActivate ? 'active' : (body.status || 'draft'),
        startDate,
        endDate,
        idempotencyKey,
        actor: actorName
      });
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
    if (usePg) {
      const cRes = await db.withTransaction(async (client) => {
        const cur = await client.query('SELECT * FROM public.contracts WHERE id = $1 FOR UPDATE', [contractId]);
        if (!cur.rows[0]) { const e = new Error('Contract not found'); e.statusCode = 404; throw e; }
        const upd = await client.query(`UPDATE public.contracts SET status = 'cancelled', updated_by = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2 RETURNING *`, [actorName, contractId]);
        await client.query(`INSERT INTO public.contract_events (contract_id, event_type, from_status, to_status, actor, reason) VALUES ($1, 'cancelled', $2, 'cancelled', $3, $4)`, [contractId, cur.rows[0].status, actorName, body.reason || null]);
        return { contract: upd.rows[0] };
      });
      return sendSuccess(res, cRes);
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
    if (usePg) {
      const result = await contractsPg.appendAmendment({ ...body, contractId, idempotencyKey, actor: actorName });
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
      const result = await contractsPg.recordSolarInspection({ ...body, contractId, actor: actorName });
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
    const result = contracts.reconcileContractEntitlements(contractId, { scope });
    return sendSuccess(res, result);
  }

  return false;
}

module.exports = {
  handleContractsRoute
};
