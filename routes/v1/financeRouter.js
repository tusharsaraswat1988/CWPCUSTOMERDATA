/**
 * /api/v1/finance Domain Router (Phase 6 — Objectives A–G)
 *
 * Enforces D-17 finance permissions, BU/city isolation, customer self-scope (/my),
 * redacts sensitive bank details for non-finance roles, and exposes ledger,
 * GST invoices, receivables ageing, manual payments, allocations, refunds,
 * credit notes, write-offs, and reconciliation.
 */
const { sendSuccess, sendError, readJsonBody } = require('./apiResponse');
const orgScopeService = require('../../services/orgScopeService');
const financialLedgerService = require('../../services/financialLedgerService');
const gstInvoiceService = require('../../services/gstInvoiceService');
const receivablesService = require('../../services/receivablesService');
const billingIntegrationService = require('../../services/billingIntegrationService');
const reconciliationService = require('../../services/reconciliationService');

const defaultLedger = financialLedgerService.createFinancialLedgerEngine();
const defaultInvoices = gstInvoiceService.createGstInvoiceEngine({ ledgerEngine: defaultLedger });
const defaultReceivables = receivablesService.createReceivablesEngine({
  ledgerEngine: defaultLedger,
  invoiceEngine: defaultInvoices
});
const defaultBilling = billingIntegrationService.createBillingIntegrationService({
  invoiceEngine: defaultInvoices,
  receivablesEngine: defaultReceivables
});
const defaultRecon = reconciliationService.createReconciliationService({
  invoiceEngine: defaultInvoices,
  receivablesEngine: defaultReceivables
});

function sanitizeReceivingAccount(acc, scope) {
  if (scope.isSuperadmin || scope.role === 'finance_admin') return acc;
  return {
    id: acc.id,
    businessUnitId: acc.businessUnitId,
    name: acc.name,
    accountType: acc.accountType,
    isActive: acc.isActive
  };
}

async function handleFinanceRoute({ method, subPath, query, req, res, authContext, deps = {} }) {
  if (!authContext || !authContext.actor) {
    return sendError(res, 'Authentication required', 401, 'UNAUTHORIZED');
  }

  const scope = authContext.scope || orgScopeService.buildActorScope(authContext.actor);
  const actorName = scope.username || scope.customerId || 'admin';
  const ledger = deps.ledgerEngine || defaultLedger;
  const invoices = deps.invoiceEngine || defaultInvoices;
  const receivables = deps.receivablesEngine || defaultReceivables;
  const billing = deps.billingIntegration || defaultBilling;
  const recon = deps.reconciliationService || defaultRecon;

  // GET /api/v1/finance/my (Customer self-scope: invoices, payments, outstanding, advances, refunds)
  if (method === 'GET' && subPath === '/my') {
    orgScopeService.assertPermission(scope, 'portal.self.read');
    const summary = receivables.getReceivablesSummary({ scope });
    const myRefunds = Array.from(receivables.store.refunds.values()).filter(
      (r) => scope.customerId && String(r.customerId) === String(scope.customerId)
    );
    return sendSuccess(res, {
      ...summary,
      refunds: myRefunds.map((r) => ({
        id: r.id,
        refundNumber: r.refundNumber,
        amount: r.amount,
        status: r.status,
        reason: r.reason,
        createdAt: r.createdAt
      }))
    });
  }

  // GET /api/v1/finance/ledger
  if (method === 'GET' && subPath === '/ledger') {
    orgScopeService.assertPermission(scope, 'finance.ar.view');
    const businessUnitId = query && query.get('businessUnitId');
    if (businessUnitId) orgScopeService.assertBusinessUnitAccess(scope, businessUnitId);
    const entries = ledger.listEntries({
      scope,
      businessUnitId,
      customerId: query && query.get('customerId'),
      entryType: query && query.get('entryType'),
      fromDate: query && query.get('fromDate'),
      toDate: query && query.get('toDate')
    });
    return sendSuccess(res, { entries });
  }

  // GET /api/v1/finance/receiving-accounts
  if (method === 'GET' && subPath === '/receiving-accounts') {
    orgScopeService.assertPermission(scope, 'finance.ar.view');
    const businessUnitId = query && query.get('businessUnitId');
    if (businessUnitId) orgScopeService.assertBusinessUnitAccess(scope, businessUnitId);
    const list = Array.from(receivables.store.receivingAccounts.values())
      .filter((a) => (!businessUnitId || String(a.businessUnitId) === String(businessUnitId)))
      .filter((a) => scope.isSuperadmin || scope.businessUnitIds.has(String(a.businessUnitId)))
      .map((a) => sanitizeReceivingAccount(a, scope));
    return sendSuccess(res, { receivingAccounts: list });
  }

  // POST /api/v1/finance/gst-policy
  if (method === 'POST' && subPath === '/gst-policy') {
    orgScopeService.assertPermission(scope, 'finance.gst.policy.manage');
    const body = await readJsonBody(req);
    const policy = invoices.setTaxPolicy(body.businessUnitId, body);
    return sendSuccess(res, { policy });
  }

  // GET /api/v1/finance/invoices
  if (method === 'GET' && subPath === '/invoices') {
    orgScopeService.assertPermission(scope, 'finance.ar.view');
    const businessUnitId = query && query.get('businessUnitId');
    if (businessUnitId) orgScopeService.assertBusinessUnitAccess(scope, businessUnitId);
    const list = invoices.listInvoices({
      scope,
      businessUnitId,
      customerId: query && query.get('customerId'),
      docType: query && query.get('docType'),
      status: query && query.get('status')
    });
    return sendSuccess(res, { invoices: list });
  }

  // POST /api/v1/finance/invoices
  if (method === 'POST' && subPath === '/invoices') {
    orgScopeService.assertPermission(scope, 'finance.payment.record');
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const idempotencyKey = (req.headers && req.headers['idempotency-key']) || body.idempotencyKey || null;
    const resData = invoices.issueInvoice({ ...body, idempotencyKey, actor: actorName, scope });
    return sendSuccess(res, resData, 201);
  }

  // POST /api/v1/finance/invoices/:id/credit-note
  const cnMatch = subPath.match(/^\/invoices\/([^/]+)\/credit-note$/);
  if (method === 'POST' && cnMatch) {
    orgScopeService.assertPermission(scope, 'finance.payment.record');
    const invoiceId = decodeURIComponent(cnMatch[1]);
    const body = await readJsonBody(req);
    const idempotencyKey = (req.headers && req.headers['idempotency-key']) || body.idempotencyKey || null;
    const resData = invoices.issueCreditNote(invoiceId, { ...body, idempotencyKey, actor: actorName, scope });
    return sendSuccess(res, resData, 201);
  }

  // POST /api/v1/finance/invoices/:id/write-off
  const woMatch = subPath.match(/^\/invoices\/([^/]+)\/write-off$/);
  if (method === 'POST' && woMatch) {
    orgScopeService.assertPermission(scope, 'finance.ar.view');
    const invoiceId = decodeURIComponent(woMatch[1]);
    const body = await readJsonBody(req);
    const idempotencyKey = (req.headers && req.headers['idempotency-key']) || body.idempotencyKey || null;
    const resData = receivables.writeOffInvoice(invoiceId, { ...body, idempotencyKey, actor: actorName, scope });
    return sendSuccess(res, resData, 201);
  }

  // GET /api/v1/finance/payments
  if (method === 'GET' && subPath === '/payments') {
    orgScopeService.assertPermission(scope, 'finance.ar.view');
    const businessUnitId = query && query.get('businessUnitId');
    if (businessUnitId) orgScopeService.assertBusinessUnitAccess(scope, businessUnitId);
    const list = receivables.listPayments({
      businessUnitId,
      customerId: query && query.get('customerId'),
      verificationStatus: query && query.get('verificationStatus'),
      scope
    });
    return sendSuccess(res, { payments: list });
  }

  // GET /api/v1/finance/payments/pending
  if (method === 'GET' && subPath === '/payments/pending') {
    orgScopeService.assertPermission(scope, 'finance.ar.view');
    const businessUnitId = query && query.get('businessUnitId');
    if (businessUnitId) orgScopeService.assertBusinessUnitAccess(scope, businessUnitId);
    const pending = receivables.listPendingPayments({
      businessUnitId,
      customerId: query && query.get('customerId'),
      scope
    });
    const totalAmount = pending.reduce((sum, p) => sum + Number(p.amount || 0), 0);
    return sendSuccess(res, {
      payments: pending,
      count: pending.length,
      totalAmount: Math.round((totalAmount + Number.EPSILON) * 100) / 100
    });
  }

  // POST /api/v1/finance/payments
  if (method === 'POST' && subPath === '/payments') {
    orgScopeService.assertPermission(scope, 'finance.payment.record');
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const idempotencyKey = (req.headers && req.headers['idempotency-key']) || body.idempotencyKey || null;
    const resData = receivables.recordManualPayment({ ...body, idempotencyKey, actor: actorName, scope });
    return sendSuccess(res, resData, 201);
  }

  // POST /api/v1/finance/payments/:id/verify
  const verifyMatch = subPath.match(/^\/payments\/([^/]+)\/verify$/);
  if (method === 'POST' && verifyMatch) {
    orgScopeService.assertPermission(scope, 'finance.payment.record');
    const paymentId = decodeURIComponent(verifyMatch[1]);
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const idempotencyKey = (req.headers && req.headers['idempotency-key']) || body.idempotencyKey || null;
    const resData = receivables.verifyManualPayment(paymentId, { ...body, idempotencyKey, actor: actorName, scope });
    return sendSuccess(res, resData);
  }

  // POST /api/v1/finance/payments/:id/allocate
  const allocMatch = subPath.match(/^\/payments\/([^/]+)\/allocate$/);
  if (method === 'POST' && allocMatch) {
    orgScopeService.assertPermission(scope, 'finance.payment.record');
    const paymentId = decodeURIComponent(allocMatch[1]);
    const body = await readJsonBody(req);
    const idempotencyKey = (req.headers && req.headers['idempotency-key']) || body.idempotencyKey || null;
    const resData = receivables.allocatePayment({ paymentId, allocations: body.allocations || [], idempotencyKey, actor: actorName, scope });
    return sendSuccess(res, resData);
  }

  // POST /api/v1/finance/allocations/:id/reverse
  const revAllocMatch = subPath.match(/^\/allocations\/([^/]+)\/reverse$/);
  if (method === 'POST' && revAllocMatch) {
    orgScopeService.assertPermission(scope, 'finance.allocation.reverse');
    const allocationId = decodeURIComponent(revAllocMatch[1]);
    const body = await readJsonBody(req);
    const resData = receivables.reverseAllocation(allocationId, { reason: body.reason, actor: actorName, scope });
    return sendSuccess(res, resData);
  }

  // GET /api/v1/finance/receivables
  if (method === 'GET' && subPath === '/receivables') {
    orgScopeService.assertPermission(scope, 'finance.ar.view');
    const businessUnitId = query && query.get('businessUnitId');
    if (businessUnitId) orgScopeService.assertBusinessUnitAccess(scope, businessUnitId);
    const resData = receivables.getReceivablesSummary({
      businessUnitId,
      customerId: query && query.get('customerId'),
      asOfDate: (query && query.get('asOfDate')) || undefined,
      scope
    });
    return sendSuccess(res, resData);
  }

  // POST /api/v1/finance/refunds
  if (method === 'POST' && subPath === '/refunds') {
    orgScopeService.assertPermission(scope, 'finance.ar.view');
    const body = await readJsonBody(req);
    const idempotencyKey = (req.headers && req.headers['idempotency-key']) || body.idempotencyKey || null;
    const resData = receivables.requestRefund({ ...body, idempotencyKey, actor: actorName, scope });
    return sendSuccess(res, resData, 201);
  }

  // POST /api/v1/finance/refunds/:id/approve
  const appRefMatch = subPath.match(/^\/refunds\/([^/]+)\/approve$/);
  if (method === 'POST' && appRefMatch) {
    const refundId = decodeURIComponent(appRefMatch[1]);
    const resData = receivables.approveRefund(refundId, { actor: actorName, scope });
    return sendSuccess(res, resData);
  }

  // POST /api/v1/finance/refunds/:id/process
  const procRefMatch = subPath.match(/^\/refunds\/([^/]+)\/process$/);
  if (method === 'POST' && procRefMatch) {
    orgScopeService.assertPermission(scope, 'finance.ar.view');
    const refundId = decodeURIComponent(procRefMatch[1]);
    const body = await readJsonBody(req);
    const resData = receivables.processRefund(refundId, { ...body, actor: actorName, scope });
    return sendSuccess(res, resData);
  }

  // POST /api/v1/finance/billing/contract
  if (method === 'POST' && subPath === '/billing/contract') {
    orgScopeService.assertPermission(scope, 'finance.payment.record');
    const body = await readJsonBody(req);
    const resData = billing.billContract({ ...body, actor: actorName, scope });
    return sendSuccess(res, resData, 201);
  }

  // GET /api/v1/finance/reconcile
  if (method === 'GET' && subPath === '/reconcile') {
    orgScopeService.assertPermission(scope, 'finance.ar.view');
    const businessUnitId = query && query.get('businessUnitId');
    if (businessUnitId) orgScopeService.assertBusinessUnitAccess(scope, businessUnitId);
    const resData = recon.runFullReconciliation({ businessUnitId });
    return sendSuccess(res, resData);
  }

  return false;
}

module.exports = {
  handleFinanceRoute
};
