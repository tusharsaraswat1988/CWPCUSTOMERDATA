/**
 * /api/v1/finance Domain Router (Phase 6 — Objectives A–G)
 *
 * Enforces D-17 finance permissions, BU/city isolation, customer self-scope (/my),
 * redacts sensitive bank details for non-finance roles, and exposes ledger,
 * GST invoices, receivables ageing, manual payments, allocations, refunds,
 * credit notes, write-offs, and reconciliation.
 */
const crypto = require('crypto');
const { sendSuccess, sendError, readJsonBody } = require('./apiResponse');
const orgScopeService = require('../../services/orgScopeService');
const financialLedgerService = require('../../services/financialLedgerService');
const gstInvoiceService = require('../../services/gstInvoiceService');
const receivablesService = require('../../services/receivablesService');
const billingIntegrationService = require('../../services/billingIntegrationService');
const reconciliationService = require('../../services/reconciliationService');
const defaultDb = require('../../db');
const { createFinanceGstPgRepo } = require('../../db/repositories/financeGstPgRepo');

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
    businessUnitId: acc.businessUnitId || acc.business_unit_id,
    name: acc.name,
    accountType: acc.accountType || acc.account_type,
    isActive: acc.isActive !== undefined ? acc.isActive : acc.is_active
  };
}

function mapPgReceivingAccount(row) {
  return {
    id: row.id,
    businessUnitId: row.business_unit_id,
    name: row.name,
    accountType: row.account_type,
    accountIdentifier: row.account_identifier || null,
    ifscCode: row.ifsc_code || null,
    upiId: row.upi_id || null,
    isDefault: Boolean(row.is_default),
    isActive: Boolean(row.is_active),
    createdAt: row.created_at
  };
}

function toUuidIdempotencyKey(raw) {
  if (!raw) return null;
  const s = String(raw).trim();
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s)) return s;
  const hex = crypto.createHash('sha256').update(s).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

function assertRecordBuAccess(scope, record, entityLabel = 'Record') {
  if (!record || scope.isSuperadmin) return;
  if (record.business_unit_id) {
    orgScopeService.assertBusinessUnitAccess(scope, record.business_unit_id);
  } else if (scope.businessUnitIds && scope.businessUnitIds.size > 0) {
    const err = new Error(`Forbidden: ${entityLabel} is outside assigned business unit scope`);
    err.statusCode = 403;
    err.code = 'SCOPE_FORBIDDEN';
    throw err;
  }
}

async function handleFinanceRoute({ method, subPath, query, req, res, authContext, deps = {} }) {
  if (!authContext || !authContext.actor) {
    return sendError(res, 'Authentication required', 401, 'UNAUTHORIZED');
  }

  const scope = authContext.scope || orgScopeService.buildActorScope(authContext.actor);
  const actorName = scope.username || scope.customerId || 'admin';
  const db = deps.db || defaultDb;
  const usePg = !deps.receivablesEngine && !deps.invoiceEngine && !deps.ledgerEngine && db && typeof db.isConfigured === 'function' && db.isConfigured();
  const financePg = usePg ? createFinanceGstPgRepo({ db }) : null;
  const ledger = deps.ledgerEngine || defaultLedger;
  const invoices = deps.invoiceEngine || defaultInvoices;
  const receivables = deps.receivablesEngine || defaultReceivables;
  const billing = deps.billingIntegration || defaultBilling;
  const recon = deps.reconciliationService || defaultRecon;

  // GET /api/v1/finance/my (Customer self-scope: invoices, payments, outstanding, advances, refunds)
  if (method === 'GET' && subPath === '/my') {
    orgScopeService.assertPermission(scope, 'portal.self.read');
    if (usePg) {
      const [invRes, payRes, refRes] = await Promise.all([
        db.query('SELECT * FROM public.invoices WHERE customer_id = $1 ORDER BY created_at DESC LIMIT 200', [scope.customerId]),
        db.query('SELECT * FROM public.payments WHERE customer_id = $1 ORDER BY recorded_at DESC LIMIT 200', [scope.customerId]),
        db.query('SELECT id, refund_number, amount, status, reason, created_at FROM public.refund_requests WHERE customer_id = $1 ORDER BY created_at DESC LIMIT 100', [scope.customerId])
      ]);
      const totalOutstanding = invRes.rows.reduce((s, i) => s + Number(i.outstanding_balance || 0), 0);
      return sendSuccess(res, {
        customerId: scope.customerId,
        invoices: invRes.rows,
        payments: payRes.rows,
        totalOutstanding: Math.round((totalOutstanding + Number.EPSILON) * 100) / 100,
        refunds: refRes.rows
      });
    }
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
    if (usePg) {
      const conds = ['1=1'];
      const params = [];
      if (businessUnitId) {
        params.push(businessUnitId);
        conds.push(`business_unit_id = $${params.length}`);
      } else if (!scope.isSuperadmin && scope.businessUnitIds && scope.businessUnitIds.size > 0) {
        params.push(Array.from(scope.businessUnitIds));
        conds.push(`business_unit_id = ANY($${params.length}::uuid[])`);
      }
      const customerId = query && query.get('customerId');
      if (customerId) {
        params.push(customerId);
        conds.push(`customer_id = $${params.length}`);
      }
      const r = await db.query(`SELECT * FROM public.financial_ledger_entries WHERE ${conds.join(' AND ')} ORDER BY recorded_at DESC LIMIT 250`, params);
      return sendSuccess(res, { entries: r.rows });
    }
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
    if (usePg) {
      const conds = ['is_active = TRUE'];
      const params = [];
      if (businessUnitId) {
        params.push(businessUnitId);
        conds.push(`business_unit_id = $${params.length}`);
      } else if (!scope.isSuperadmin && scope.businessUnitIds && scope.businessUnitIds.size > 0) {
        params.push(Array.from(scope.businessUnitIds));
        conds.push(`business_unit_id = ANY($${params.length}::uuid[])`);
      }
      const r = await db.query(`SELECT * FROM public.receiving_accounts WHERE ${conds.join(' AND ')} ORDER BY is_default DESC, name ASC`, params);
      return sendSuccess(res, { receivingAccounts: r.rows.map(mapPgReceivingAccount).map((a) => sanitizeReceivingAccount(a, scope)) });
    }
    const list = Array.from(receivables.store.receivingAccounts.values())
      .filter((a) => (!businessUnitId || String(a.businessUnitId) === String(businessUnitId)))
      .filter((a) => scope.isSuperadmin || scope.businessUnitIds.has(String(a.businessUnitId)))
      .map((a) => sanitizeReceivingAccount(a, scope));
    return sendSuccess(res, { receivingAccounts: list });
  }

  // POST /api/v1/finance/receiving-accounts (DEF-WF07-01)
  if (method === 'POST' && subPath === '/receiving-accounts') {
    orgScopeService.assertPermission(scope, 'finance.gst.policy.manage');
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const name = String(body.name || '').trim();
    const accountType = String(body.accountType || body.account_type || 'bank').trim().toLowerCase();
    const businessUnitId = body.businessUnitId || body.business_unit_id || (scope.businessUnitIds && Array.from(scope.businessUnitIds)[0]) || null;
    if (!name) return sendError(res, 'Receiving account name is required', 400, 'VALIDATION_ERROR');
    if (!['cash', 'bank', 'upi', 'card', 'wallet', 'other'].includes(accountType)) {
      return sendError(res, 'Invalid accountType (expected cash, bank, upi, card, wallet, other)', 400, 'VALIDATION_ERROR');
    }
    if (businessUnitId) orgScopeService.assertBusinessUnitAccess(scope, businessUnitId);

    if (usePg) {
      let resolvedBuId = businessUnitId;
      if (!resolvedBuId) {
        const buRes = await db.query('SELECT id FROM public.business_units WHERE is_active = TRUE ORDER BY created_at ASC LIMIT 1');
        resolvedBuId = buRes.rows[0]?.id || null;
      }
      if (!resolvedBuId) return sendError(res, 'businessUnitId is required', 400, 'VALIDATION_ERROR');
      const r = await db.query(
        `INSERT INTO public.receiving_accounts (
           business_unit_id, name, account_type, account_identifier, ifsc_code, upi_id, is_default, is_active
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, TRUE)
         RETURNING *`,
        [resolvedBuId, name, accountType, body.accountIdentifier || body.upiId || name, body.ifscCode || null, body.upiId || null, Boolean(body.isDefault)]
      );
      return sendSuccess(res, { receivingAccount: mapPgReceivingAccount(r.rows[0]) }, 201);
    }

    const id = body.id || crypto.randomUUID();
    const acc = {
      id,
      businessUnitId: businessUnitId || 'default-bu',
      name,
      accountType,
      accountIdentifier: body.accountIdentifier || null,
      ifscCode: body.ifscCode || null,
      upiId: body.upiId || null,
      isDefault: Boolean(body.isDefault),
      isActive: true
    };
    receivables.store.receivingAccounts.set(id, acc);
    return sendSuccess(res, { receivingAccount: acc }, 201);
  }

  // POST /api/v1/finance/gst-policy
  if (method === 'POST' && subPath === '/gst-policy') {
    orgScopeService.assertPermission(scope, 'finance.gst.policy.manage');
    const body = await readJsonBody(req);
    if (usePg) {
      const buId = body.businessUnitId || (await db.query('SELECT id FROM public.business_units WHERE is_active = TRUE LIMIT 1')).rows[0]?.id;
      if (!buId) return sendError(res, 'businessUnitId is required', 400, 'VALIDATION_ERROR');
      orgScopeService.assertBusinessUnitAccess(scope, buId);
      const r = await db.query(
        `INSERT INTO public.gst_tax_policies (
           business_unit_id, service_code, tax_enabled, rate_pct, sac_code, hsn_code, tax_mode, rounding_mode, is_active, updated_by
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, TRUE, $9)
         RETURNING *`,
        [
          buId,
          body.serviceCode || null,
          Boolean(body.taxEnabled),
          body.ratePct != null ? Number(body.ratePct) : null,
          body.sacCode || null,
          body.hsnCode || null,
          body.taxMode || 'exclusive',
          body.roundingMode || 'paise',
          actorName
        ]
      );
      return sendSuccess(res, { policy: r.rows[0] });
    }
    const policy = invoices.setTaxPolicy(body.businessUnitId, body);
    return sendSuccess(res, { policy });
  }

  // GET /api/v1/finance/invoices
  if (method === 'GET' && subPath === '/invoices') {
    orgScopeService.assertPermission(scope, 'finance.ar.view');
    const businessUnitId = query && query.get('businessUnitId');
    if (businessUnitId) orgScopeService.assertBusinessUnitAccess(scope, businessUnitId);
    if (usePg) {
      const conds = ['1=1'];
      const params = [];
      if (businessUnitId) { params.push(businessUnitId); conds.push(`i.business_unit_id = $${params.length}`); }
      else if (!scope.isSuperadmin && scope.businessUnitIds?.size > 0) { params.push(Array.from(scope.businessUnitIds)); conds.push(`i.business_unit_id = ANY($${params.length}::uuid[])`); }
      const customerId = query && query.get('customerId');
      if (customerId) { params.push(customerId); conds.push(`i.customer_id = $${params.length}`); }
      const contractId = query && query.get('contractId');
      if (contractId) { params.push(contractId); conds.push(`i.contract_id = $${params.length}`); }
      const docType = query && query.get('docType');
      if (docType) { params.push(docType); conds.push(`i.doc_type = $${params.length}`); }
      const status = query && query.get('status');
      if (status) { params.push(status); conds.push(`i.status = $${params.length}`); }
      const { toIstDateStr } = require('../../services/cycleCalendarService');
      const todayIst = toIstDateStr();
      const r = await db.query(
        `SELECT i.*,
                cust.name AS customer_name,
                c.contract_number,
                c.contract_type,
                c.status AS contract_status
         FROM public.invoices i
         LEFT JOIN public.customers cust ON cust.id = i.customer_id
         LEFT JOIN public.contracts c ON c.id = i.contract_id
         WHERE ${conds.join(' AND ')}
         ORDER BY i.created_at DESC
         LIMIT 250`,
        params
      );
      const enriched = r.rows.map((inv) => {
        const out = Number(inv.outstanding_balance || 0);
        const alloc = Number(inv.allocated_amount || 0);
        let derivedStatus = inv.status;
        if (inv.status === 'issued') {
          if (out <= 0 && alloc > 0) derivedStatus = 'paid';
          else if (out > 0 && inv.due_date && String(inv.due_date).slice(0, 10) < todayIst) derivedStatus = alloc > 0 ? 'partially_paid_overdue' : 'overdue';
          else if (alloc > 0 && out > 0) derivedStatus = 'partially_paid';
          else if (out > 0) derivedStatus = 'unpaid';
        }
        return {
          ...inv,
          derived_status: derivedStatus,
          service_continues_while_unpaid: inv.contract_type === 'dcc' && ['active', 'renewal_pending'].includes(inv.contract_status),
        };
      });
      return sendSuccess(res, { invoices: enriched });
    }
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
    if (usePg) {
      const buId = body.businessUnitId || (await db.query('SELECT id FROM public.business_units WHERE is_active = TRUE LIMIT 1')).rows[0]?.id;
      if (buId) orgScopeService.assertBusinessUnitAccess(scope, buId);
      const docType = body.docType || 'tax_invoice';
      if (docType === 'tax_invoice') {
        const policy = await financePg.getGstPolicy({ businessUnitId: buId, serviceCode: body.serviceCode || null });
        const buRes = await db.query('SELECT gstin, state_code FROM public.business_units WHERE id = $1 LIMIT 1', [buId]);
        const bu = buRes.rows[0] || {};
        const sellerGstin = body.sellerGstin || bu.gstin || null;
        const sellerStateCode = body.sellerStateCode || bu.state_code || null;
        const hasTaxRate = policy && policy.rate_pct !== null && policy.rate_pct !== undefined && Number.isFinite(Number(policy.rate_pct));
        const hasCode = policy && Boolean(policy.sac_code || policy.hsn_code);
        if (!policy || (policy.tax_enabled && (!hasTaxRate || !hasCode || !sellerGstin || !sellerStateCode))) {
          return sendError(
            res,
            'GST tax policy is incomplete (requires owner/CA-verified GST rate, SAC/HSN code, and seller GSTIN/state code); taxable invoice issuance is blocked.',
            409,
            'TAX_POLICY_INCOMPLETE'
          );
        }
      }
      const resData = await financePg.issueInvoice({
        header: {
          ...body,
          businessUnitId: buId,
          invoiceNumber: body.invoiceNumber || `INV-${Date.now()}`,
          financialYear: body.financialYear || '2026-27',
          issueDate: body.issueDate || new Date().toISOString().slice(0, 10),
          dueDate: body.dueDate || new Date().toISOString().slice(0, 10),
          idempotencyKey,
          issuedBy: actorName
        },
        lines: Array.isArray(body.lines) ? body.lines : []
      });
      return sendSuccess(res, resData, 201);
    }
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
    if (usePg) {
      const invRes = await db.query('SELECT id, business_unit_id FROM public.invoices WHERE id = $1 LIMIT 1', [invoiceId]);
      const inv = invRes.rows[0];
      if (!inv) return sendError(res, 'Invoice not found', 404, 'NOT_FOUND');
      assertRecordBuAccess(scope, inv, 'Invoice');
      const resData = await financePg.issueCreditNotePg({
        parentInvoiceId: invoiceId,
        amount: body.amount,
        reason: body.reason || 'Credit note issued',
        actor: actorName,
        idempotencyKey
      });
      return sendSuccess(res, resData, 201);
    }
    const resData = invoices.issueCreditNote(invoiceId, { ...body, idempotencyKey, actor: actorName, scope });
    return sendSuccess(res, resData, 201);
  }

  // POST /api/v1/finance/invoices/:id/write-off
  const woMatch = subPath.match(/^\/invoices\/([^/]+)\/write-off$/);
  if (method === 'POST' && woMatch) {
    orgScopeService.assertPermission(scope, 'finance.payment.record');
    const invoiceId = decodeURIComponent(woMatch[1]);
    const body = await readJsonBody(req);
    const idempotencyKey = (req.headers && req.headers['idempotency-key']) || body.idempotencyKey || null;
    if (usePg) {
      const invRes = await db.query('SELECT id, business_unit_id FROM public.invoices WHERE id = $1 LIMIT 1', [invoiceId]);
      const inv = invRes.rows[0];
      if (!inv) return sendError(res, 'Invoice not found', 404, 'NOT_FOUND');
      assertRecordBuAccess(scope, inv, 'Invoice');
      const resData = await financePg.writeOffInvoicePg({
        invoiceId,
        amount: body.amount ?? null,
        reason: body.reason,
        actor: actorName,
        idempotencyKey
      });
      return sendSuccess(res, resData, 201);
    }
    const resData = receivables.writeOffInvoice(invoiceId, { ...body, idempotencyKey, actor: actorName, scope });
    return sendSuccess(res, resData, 201);
  }

  // GET /api/v1/finance/customer/:customerId/summary
  const custFinMatch = subPath.match(/^\/customer\/([^/]+)\/summary$/);
  if (method === 'GET' && custFinMatch) {
    orgScopeService.assertPermission(scope, 'finance.ar.view');
    const customerId = decodeURIComponent(custFinMatch[1]);
    if (usePg) {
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

      const tblRes = await db.query(
        `SELECT (to_regclass('public.invoices') IS NOT NULL) AS inv_ready,
                (to_regclass('public.financial_ledger_entries') IS NOT NULL) AS led_ready,
                (to_regclass('public.refund_requests') IS NOT NULL) AS ref_ready`
      );
      const flags = tblRes.rows[0] || {};
      const round2 = (n) => Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;

      const payRes = await db.query(
        'SELECT * FROM public.payments WHERE customer_id = $1 ORDER BY recorded_at DESC LIMIT 100',
        [customerId]
      );
      const payments = payRes.rows;
      let invoices = [];
      let ledgerEntries = [];
      let refunds = [];

      if (flags.inv_ready) {
        const invRes = await db.query(
          'SELECT * FROM public.invoices WHERE customer_id = $1 ORDER BY created_at DESC LIMIT 100',
          [customerId]
        );
        invoices = invRes.rows;
      }
      if (flags.led_ready) {
        const ledRes = await db.query(
          'SELECT * FROM public.financial_ledger_entries WHERE customer_id = $1 ORDER BY recorded_at DESC LIMIT 100',
          [customerId]
        );
        ledgerEntries = ledRes.rows;
      }
      if (flags.ref_ready) {
        const refRes = await db.query(
          'SELECT id, refund_number, amount, status, reason, created_at FROM public.refund_requests WHERE customer_id = $1 ORDER BY created_at DESC LIMIT 50',
          [customerId]
        );
        refunds = refRes.rows;
      }

      const confirmedStatuses = new Set(['confirmed', 'verified', 'approved']);
      const confirmedPaymentsTotal = round2(
        payments
          .filter((p) => confirmedStatuses.has(String(p.verification_status || '').toLowerCase()))
          .reduce((s, p) => s + Number(p.amount || 0), 0)
      );
      const pendingPaymentsTotal = round2(
        payments
          .filter((p) => String(p.verification_status || '').toLowerCase() === 'pending_verification')
          .reduce((s, p) => s + Number(p.amount || 0), 0)
      );
      const rejectedPaymentsTotal = round2(
        payments
          .filter((p) => String(p.verification_status || '').toLowerCase() === 'rejected')
          .reduce((s, p) => s + Number(p.amount || 0), 0)
      );
      const totalInvoiced = round2(invoices.reduce((s, i) => s + Number(i.total_amount || 0), 0));
      const totalOutstanding = round2(invoices.reduce((s, i) => s + Number(i.outstanding_balance || 0), 0));

      return sendSuccess(res, {
        customerId,
        confirmedPaymentsTotal,
        pendingPaymentsTotal,
        rejectedPaymentsTotal,
        totalInvoiced,
        totalOutstanding,
        payments,
        invoices,
        ledgerEntries,
        refunds
      });
    }
    const summary = receivables.getReceivablesSummary({ scope, customerId });
    return sendSuccess(res, { customerId, ...summary });
  }

  // GET /api/v1/finance/bootstrap
  if (method === 'GET' && subPath === '/bootstrap') {
    orgScopeService.assertPermission(scope, 'finance.ar.view');
    const buId = query && query.get('businessUnitId') && query.get('businessUnitId') !== 'all'
      ? query.get('businessUnitId')
      : null;
    if (buId) orgScopeService.assertBusinessUnitAccess(scope, buId);
    const paymentsRepo = deps.paymentsRepo || require('../../db/repositories').payments;
    const [businessUnits, receivingAccounts, kpis] = await Promise.all([
      paymentsRepo.listBusinessUnits({ includeInactive: true }),
      paymentsRepo.listReceivingAccounts({ businessUnitId: buId, includeInactive: true }),
      paymentsRepo.getFinanceKpis({ businessUnitId: buId })
    ]);
    const scopedBus = scope.isSuperadmin
      ? businessUnits
      : businessUnits.filter((bu) => scope.businessUnitIds.has(String(bu.id)));
    return sendSuccess(res, { businessUnits: scopedBus, receivingAccounts, kpis, persistenceMode: 'postgresql' });
  }

  // GET /api/v1/finance/payments
  if (method === 'GET' && subPath === '/payments') {
    orgScopeService.assertPermission(scope, 'finance.ar.view');
    const businessUnitId = query && query.get('businessUnitId');
    if (businessUnitId) orgScopeService.assertBusinessUnitAccess(scope, businessUnitId);
    if (usePg) {
      const conds = ['1=1'];
      const params = [];
      if (businessUnitId) { params.push(businessUnitId); conds.push(`p.business_unit_id = $${params.length}`); }
      else if (!scope.isSuperadmin && scope.businessUnitIds?.size > 0) { params.push(Array.from(scope.businessUnitIds)); conds.push(`p.business_unit_id = ANY($${params.length}::uuid[])`); }
      const customerId = query && query.get('customerId');
      if (customerId) { params.push(customerId); conds.push(`p.customer_id = $${params.length}`); }
      const vs = query && query.get('verificationStatus');
      if (vs) { params.push(vs); conds.push(`p.verification_status = $${params.length}`); }
      const r = await db.query(
        `SELECT p.*, cust.name AS customer_name
         FROM public.payments p
         LEFT JOIN public.customers cust ON cust.id = p.customer_id
         WHERE ${conds.join(' AND ')}
         ORDER BY p.recorded_at DESC
         LIMIT 250`,
        params
      );
      return sendSuccess(res, { payments: r.rows });
    }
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
    if (usePg) {
      if (!scope.isSuperadmin && (!scope.businessUnitIds || scope.businessUnitIds.size === 0)) {
        return sendError(res, 'Forbidden: Business unit scope required', 403, 'SCOPE_FORBIDDEN');
      }
      const conds = [`p.verification_status = 'pending_verification'`];
      const params = [];
      if (businessUnitId) { params.push(businessUnitId); conds.push(`p.business_unit_id = $${params.length}`); }
      else if (!scope.isSuperadmin && scope.businessUnitIds?.size > 0) {
        params.push(Array.from(scope.businessUnitIds));
        conds.push(`p.business_unit_id = ANY($${params.length}::uuid[])`);
      }
      const customerId = query && query.get('customerId');
      if (customerId) { params.push(customerId); conds.push(`p.customer_id = $${params.length}`); }
      const r = await db.query(
        `SELECT p.*, cust.name AS customer_name
         FROM public.payments p
         LEFT JOIN public.customers cust ON cust.id = p.customer_id
         WHERE ${conds.join(' AND ')}
         ORDER BY p.recorded_at DESC
         LIMIT 250`,
        params
      );
      const totalAmount = r.rows.reduce((sum, p) => sum + Number(p.amount || 0), 0);
      return sendSuccess(res, {
        payments: r.rows,
        count: r.rows.length,
        totalAmount: Math.round((totalAmount + Number.EPSILON) * 100) / 100
      });
    }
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

  // GET /api/v1/finance/payments/:id
  const paymentDetailMatch = subPath.match(/^\/payments\/([^/]+)$/);
  if (method === 'GET' && paymentDetailMatch && paymentDetailMatch[1] !== 'pending') {
    orgScopeService.assertPermission(scope, 'finance.ar.view');
    const paymentId = decodeURIComponent(paymentDetailMatch[1]);
    const paymentsRepo = deps.paymentsRepo || require('../../db/repositories').payments;
    const bookingsRepo = deps.bookingsRepo || require('../../db/repositories').bookings;
    const payment = await paymentsRepo.findEffectivePaymentById(paymentId);
    if (!payment) return sendError(res, 'Payment not found', 404, 'NOT_FOUND');
    if (payment.business_unit_id) orgScopeService.assertBusinessUnitAccess(scope, payment.business_unit_id);
    const [allocations, events, customerBookings] = await Promise.all([
      paymentsRepo.listAllocations({ paymentId: payment.id, includeReversed: true }),
      paymentsRepo.listPaymentEvents(payment.id),
      bookingsRepo.findByCustomerId(payment.customer_id)
    ]);
    return sendSuccess(res, { payment, allocations, events, customerBookings });
  }

  // POST /api/v1/finance/payments
  if (method === 'POST' && subPath === '/payments') {
    orgScopeService.assertPermission(scope, 'finance.payment.record');
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const idempotencyKey = (req.headers && req.headers['idempotency-key']) || body.idempotencyKey || null;
    if (usePg) {
      const amount = Number(body.amount);
      if (!Number.isFinite(amount) || amount <= 0) return sendError(res, 'amount must be > 0', 400, 'VALIDATION_ERROR');
      if (!body.customerId) return sendError(res, 'customerId is required', 400, 'VALIDATION_ERROR');
      if (!body.receivingAccountId) return sendError(res, 'receivingAccountId is required', 400, 'VALIDATION_ERROR');
      const pgIdempKey = toUuidIdempotencyKey(idempotencyKey);
      const result = await db.withTransaction(async (client) => {
        if (pgIdempKey) {
          const dup = await client.query('SELECT * FROM public.payments WHERE idempotency_key = $1 LIMIT 1', [pgIdempKey]);
          if (dup.rows[0]) return { payment: dup.rows[0], idempotentReplay: true };
        }
        const raRes = await client.query('SELECT * FROM public.receiving_accounts WHERE id = $1 AND is_active = TRUE LIMIT 1', [body.receivingAccountId]);
        if (!raRes.rows[0]) {
          const err = new Error('Receiving account not found or inactive');
          err.statusCode = 404;
          err.code = 'RECEIVING_ACCOUNT_NOT_FOUND';
          throw err;
        }
        const buId = body.businessUnitId || raRes.rows[0].business_unit_id;
        orgScopeService.assertBusinessUnitAccess(scope, buId);
        const receiptNumber = body.receiptNumber || `RCPT-${Date.now()}`;
        const payRes = await client.query(
          `INSERT INTO public.payments (
             business_unit_id, receipt_number, customer_id, booking_id, currency_code,
             amount, payment_mode, receiving_account_id, payment_date, reference_no,
             verification_status, recorded_by, notes, idempotency_key
           ) VALUES ($1, $2, $3, $4, 'INR', $5, $6, $7, $8::date, $9, 'pending_verification', $10, $11, $12)
           RETURNING *`,
          [
            buId,
            receiptNumber,
            body.customerId,
            body.bookingId || null,
            amount,
            body.paymentMode || raRes.rows[0].account_type || 'upi',
            body.receivingAccountId,
            body.paymentDate || new Date().toISOString().slice(0, 10),
            body.referenceNo || body.referenceNumber || null,
            actorName,
            body.notes || null,
            pgIdempKey
          ]
        );
        return { payment: payRes.rows[0], idempotentReplay: false };
      });
      return sendSuccess(res, result, 201);
    }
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
    if (usePg) {
      const rawDecision = String(body.status || body.decision || '').toLowerCase().trim();
      const targetStatus = (rawDecision === 'rejected' || rawDecision === 'reject') ? 'rejected' : 'confirmed';
      const result = await db.withTransaction(async (client) => {
        const pRes = await client.query('SELECT * FROM public.payments WHERE id = $1 FOR UPDATE', [paymentId]);
        const payment = pRes.rows[0];
        if (!payment) {
          const err = new Error('Payment not found');
          err.statusCode = 404;
          err.code = 'NOT_FOUND';
          throw err;
        }
        orgScopeService.assertBusinessUnitAccess(scope, payment.business_unit_id);
        if (payment.verification_status !== 'pending_verification') {
          return { payment, idempotentReplay: true };
        }
        const upd = await client.query(
          `UPDATE public.payments SET verification_status = $1 WHERE id = $2 RETURNING *`,
          [targetStatus, paymentId]
        );
        if (targetStatus === 'confirmed') {
          await financePg.appendLedgerEntry({
            transactionRef: `PAY-VER-${paymentId.slice(0, 8)}-${Date.now()}`,
            businessUnitId: payment.business_unit_id,
            customerId: payment.customer_id,
            sourceDocumentType: 'payment',
            sourceDocumentId: paymentId,
            entryType: 'manual_payment',
            direction: 'credit',
            amount: Number(payment.amount),
            effectiveDate: payment.payment_date || new Date().toISOString().slice(0, 10),
            actor: actorName,
            idempotencyKey: idempotencyKey ? `${idempotencyKey}:ledger` : `pay-verify-${paymentId}`
          }, client);
        }
        return { payment: upd.rows[0], idempotentReplay: false };
      });
      return sendSuccess(res, result);
    }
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
    if (usePg) {
      const allocations = Array.isArray(body.allocations)
        ? body.allocations
        : (body.bookingId ? [{ bookingId: body.bookingId, amount: Number(body.amount) }] : []);
      if (allocations.length === 0) return sendError(res, 'allocations array is required', 400, 'VALIDATION_ERROR');
      const result = await db.withTransaction(async (client) => {
        const pRes = await client.query('SELECT * FROM public.payments WHERE id = $1 FOR UPDATE', [paymentId]);
        const payment = pRes.rows[0];
        if (!payment) { const e = new Error('Payment not found'); e.statusCode = 404; throw e; }

        if (payment.business_unit_id) {
          orgScopeService.assertBusinessUnitAccess(scope, payment.business_unit_id);
        } else if (!scope.isSuperadmin && scope.businessUnitIds && scope.businessUnitIds.size > 0) {
          const e = new Error('Forbidden: Payment is outside assigned business unit scope');
          e.statusCode = 403;
          e.code = 'SCOPE_FORBIDDEN';
          throw e;
        }

        if (!financePg.isConfirmedVerificationStatus(payment.verification_status)) {
          const e = new Error('Cannot allocate unverified payment');
          e.statusCode = 409;
          e.code = 'PAYMENT_NOT_VERIFIED';
          throw e;
        }

        const lockedAllocsRes = await client.query(
          `SELECT id, allocated_amount
           FROM public.payment_allocations
           WHERE payment_id = $1 AND status = 'active'
           ORDER BY id
           FOR UPDATE`,
          [paymentId]
        );
        const alreadyAllocated = lockedAllocsRes.rows.reduce(
          (sum, r) => sum + Number(r.allocated_amount || 0),
          0
        );
        const {
          normalizeAllocationItems,
          lockAndValidateAllocationTargets,
        } = require('../../services/paymentAllocationIntegrity');
        const normalizedItems = normalizeAllocationItems(allocations, payment);
        const requestedTotal = normalizedItems.reduce((sum, i) => sum + i.amt, 0);
        if (alreadyAllocated + requestedTotal > Number(payment.amount) + 0.001) {
          const e = new Error('Total allocations exceed available unallocated payment amount');
          e.statusCode = 409;
          e.code = 'ALLOCATION_EXCEEDS_PAYMENT_AMOUNT';
          throw e;
        }

        const { contractMap, bookingMap, invoiceMap } = await lockAndValidateAllocationTargets(client, {
          payment,
          items: normalizedItems,
        });

        const paymentsRepo = require('../../db/repositories/paymentsRepo');
        const created = [];
        for (const item of normalizedItems) {
          const contract = item.contractId ? contractMap.get(String(item.contractId)) : null;
          const booking = item.bookingId ? bookingMap.get(String(item.bookingId)) : null;
          const inv = item.invoiceId ? invoiceMap.get(String(item.invoiceId)) : null;

          if (inv) {
            await client.query(
              `UPDATE public.invoices
               SET allocated_amount = allocated_amount + $1,
                   outstanding_balance = outstanding_balance - $1
               WHERE id = $2`,
              [item.amt, inv.id]
            );
          }

          const allocIdem = idempotencyKey ? `${idempotencyKey}:${item.idx}` : null;
          const paRes = await client.query(
            `INSERT INTO public.payment_allocations (
               payment_id, booking_id, invoice_id, contract_id, allocated_amount, status, allocated_by, idempotency_key
             ) VALUES ($1, $2, $3, $4, $5, 'active', $6, $7)
             RETURNING *`,
            [paymentId, item.bookingId || null, item.invoiceId || null, item.contractId || null, item.amt, actorName, allocIdem]
          );
          const createdAlloc = paRes.rows[0];
          created.push(createdAlloc);

          if (item.bookingId && typeof paymentsRepo.recalculateBookingPaymentSummary === 'function') {
            await paymentsRepo.recalculateBookingPaymentSummary(item.bookingId, client);
          }

          await financePg.appendLedgerEntry({
            transactionRef: `PALL-${String(createdAlloc.id).slice(0, 8)}-${Date.now()}`,
            businessUnitId: payment.business_unit_id,
            cityId: booking?.city_id || inv?.city_id || contract?.city_id || null,
            customerId: payment.customer_id,
            sourceDocumentType: item.invoiceId ? 'invoice' : (item.contractId ? 'contract' : 'booking'),
            sourceDocumentId: item.invoiceId || item.contractId || item.bookingId,
            entryType: 'payment_allocation',
            direction: 'credit',
            amount: item.amt,
            effectiveDate: new Date().toISOString().slice(0, 10),
            actor: actorName,
            auditRef: payment.receipt_number || paymentId,
            idempotencyKey: allocIdem ? `${allocIdem}:ledger` : `alloc-ledger-${createdAlloc.id}`,
            metadata: {
              paymentId,
              allocationId: createdAlloc.id,
              bookingId: item.bookingId || null,
              invoiceId: item.invoiceId || null,
              contractId: item.contractId || null,
            }
          }, client);
        }
        return { paymentId, allocations: created };
      });
      return sendSuccess(res, result);
    }
    const resData = receivables.allocatePayment({ paymentId, allocations: body.allocations || [], idempotencyKey, actor: actorName, scope });
    return sendSuccess(res, resData);
  }

  // POST /api/v1/finance/allocations/:id/reverse
  const revAllocMatch = subPath.match(/^\/allocations\/([^/]+)\/reverse$/);
  if (method === 'POST' && revAllocMatch) {
    orgScopeService.assertPermission(scope, 'finance.allocation.reverse');
    const allocationId = decodeURIComponent(revAllocMatch[1]);
    const body = await readJsonBody(req);
    if (usePg) {
      const resData = await financePg.reverseAllocationPg({
        allocationId,
        reason: body.reason,
        actor: actorName,
        assertScope: (payment) => {
          if (payment.business_unit_id) {
            orgScopeService.assertBusinessUnitAccess(scope, payment.business_unit_id);
          } else if (!scope.isSuperadmin && scope.businessUnitIds && scope.businessUnitIds.size > 0) {
            const e = new Error('Forbidden: Payment is outside assigned business unit scope');
            e.statusCode = 403;
            e.code = 'SCOPE_FORBIDDEN';
            throw e;
          }
        },
      });
      return sendSuccess(res, { ...resData, persistenceMode: 'postgresql' });
    }
    const resData = receivables.reverseAllocation(allocationId, { reason: body.reason, actor: actorName, scope });
    return sendSuccess(res, resData);
  }

  // GET /api/v1/finance/customers/:customerId/dues (Unified Customer AR: canonical invoices vs legacy uninvoiced bookings)
  const custDuesMatch = subPath.match(/^\/customers\/([^/]+)\/dues$/);
  if (method === 'GET' && custDuesMatch) {
    const customerId = decodeURIComponent(custDuesMatch[1]);
    if (scope.role === 'customer') {
      orgScopeService.assertPermission(scope, 'portal.self.read');
      if (String(scope.customerId) !== String(customerId)) {
        return sendError(res, 'Forbidden: Cannot access another customer dues', 403, 'CUSTOMER_SCOPE_DENIED');
      }
    } else {
      orgScopeService.assertPermission(scope, 'finance.ar.view');
    }
    if (!usePg) {
      return sendSuccess(res, { customerId, canonicalInvoices: [], legacyUninvoicedBookings: [], serviceContinuesWhileUnpaid: true });
    }
    const custRes = await db.query(`SELECT id, name, business_unit_id, city_id FROM public.customers WHERE id = $1 LIMIT 1`, [customerId]);
    const customer = custRes.rows[0];
    if (!customer) return sendError(res, 'Customer not found', 404, 'NOT_FOUND');
    if (scope.role !== 'customer') assertRecordBuAccess(scope, customer, 'Customer');

    const [invRes, bookRes] = await Promise.all([
      db.query(
        `SELECT i.*, c.contract_number, c.contract_type, c.status AS contract_status
         FROM public.invoices i
         LEFT JOIN public.contracts c ON c.id = i.contract_id
         WHERE i.customer_id = $1 AND i.status = 'issued' AND i.outstanding_balance > 0
         ORDER BY i.due_date ASC`,
        [customerId]
      ),
      db.query(
        `SELECT id, start_date, end_date, total_amount, paid_amount, due_amount, status, contract_id
         FROM public.bookings
         WHERE customer_id = $1 AND due_amount > 0 AND contract_id IS NULL
         ORDER BY start_date DESC`,
        [customerId]
      ),
    ]);
    const canonicalTotal = invRes.rows.reduce((s, r) => s + Number(r.outstanding_balance || 0), 0);
    const legacyTotal = bookRes.rows.reduce((s, r) => s + Number(r.due_amount || 0), 0);
    return sendSuccess(res, {
      customerId,
      customerName: customer.name,
      canonicalInvoices: invRes.rows,
      canonicalOutstandingTotal: Math.round((canonicalTotal + Number.EPSILON) * 100) / 100,
      legacyUninvoicedBookings: bookRes.rows,
      legacyBookingDueTotal: Math.round((legacyTotal + Number.EPSILON) * 100) / 100,
      combinedOutstanding: Math.round(((canonicalTotal + legacyTotal) + Number.EPSILON) * 100) / 100,
      serviceContinuesWhileUnpaid: true,
      note: 'Service continues while renewal invoice is unpaid.',
    });
  }

  // GET /api/v1/finance/receivables
  if (method === 'GET' && subPath === '/receivables') {
    orgScopeService.assertPermission(scope, 'finance.ar.view');
    const businessUnitId = query && query.get('businessUnitId');
    if (businessUnitId) orgScopeService.assertBusinessUnitAccess(scope, businessUnitId);
    if (usePg) {
      if (!scope.isSuperadmin && (!scope.businessUnitIds || scope.businessUnitIds.size === 0)) {
        return sendError(res, 'Forbidden: Business unit scope required for receivables summary', 403, 'SCOPE_FORBIDDEN');
      }
      const invConds = [`status = 'issued'`];
      const invParams = [];
      const bConds = [`due_amount > 0`];
      const bParams = [];

      if (businessUnitId) {
        invParams.push(businessUnitId);
        invConds.push(`business_unit_id = $${invParams.length}`);
        bParams.push(businessUnitId);
        bConds.push(`business_unit_id = $${bParams.length}`);
      } else if (!scope.isSuperadmin) {
        const buList = Array.from(scope.businessUnitIds);
        invParams.push(buList);
        invConds.push(`business_unit_id = ANY($${invParams.length}::uuid[])`);
        bParams.push(buList);
        bConds.push(`business_unit_id = ANY($${bParams.length}::uuid[])`);
      }

      if (!scope.isSuperadmin && scope.cityIds && scope.cityIds.size > 0) {
        const cityList = Array.from(scope.cityIds);
        invParams.push(cityList);
        invConds.push(`(city_id IS NULL OR city_id = ANY($${invParams.length}::uuid[]))`);
        bParams.push(cityList);
        bConds.push(`(city_id IS NULL OR city_id = ANY($${bParams.length}::uuid[]))`);
      }

      const [invAgg, bAgg] = await Promise.all([
        db.query(`SELECT COUNT(*)::int AS cnt, COALESCE(SUM(outstanding_balance),0)::numeric AS outstanding FROM public.invoices WHERE ${invConds.join(' AND ')}`, invParams),
        db.query(`SELECT COUNT(*)::int AS cnt, COALESCE(SUM(due_amount),0)::numeric AS due_total FROM public.bookings WHERE ${bConds.join(' AND ')}`, bParams)
      ]);
      const invOut = Number(invAgg.rows[0]?.outstanding || 0);
      const bookDue = Number(bAgg.rows[0]?.due_total || 0);
      return sendSuccess(res, {
        persistenceMode: 'postgresql',
        invoiceOutstandingCount: invAgg.rows[0]?.cnt || 0,
        invoiceOutstandingTotal: invOut,
        bookingDueCount: bAgg.rows[0]?.cnt || 0,
        bookingDueTotal: bookDue,
        totalOutstanding: Math.round(((invOut + bookDue) + Number.EPSILON) * 100) / 100
      });
    }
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
    orgScopeService.assertPermission(scope, 'finance.payment.record');
    const body = await readJsonBody(req);
    const idempotencyKey = (req.headers && req.headers['idempotency-key']) || body.idempotencyKey || null;
    if (usePg) {
      let resolvedBuId = body.businessUnitId || null;
      if (body.customerId) {
        const custRes = await db.query('SELECT id, business_unit_id, city_id FROM public.customers WHERE id = $1 LIMIT 1', [body.customerId]);
        const cust = custRes.rows[0];
        if (!cust) return sendError(res, 'Customer not found', 404, 'NOT_FOUND');
        assertRecordBuAccess(scope, cust, 'Customer');
        if (cust.city_id) orgScopeService.assertCityAccess(scope, cust.city_id, cust.business_unit_id || null);
        if (cust.business_unit_id) resolvedBuId = cust.business_unit_id;
      }
      if (body.invoiceId) {
        const invRes = await db.query('SELECT id, business_unit_id FROM public.invoices WHERE id = $1 LIMIT 1', [body.invoiceId]);
        const inv = invRes.rows[0];
        if (!inv) return sendError(res, 'Invoice not found', 404, 'NOT_FOUND');
        assertRecordBuAccess(scope, inv, 'Invoice');
        if (inv.business_unit_id) resolvedBuId = inv.business_unit_id;
      }
      if (body.paymentId) {
        const payRes = await db.query('SELECT id, business_unit_id FROM public.payments WHERE id = $1 LIMIT 1', [body.paymentId]);
        const pay = payRes.rows[0];
        if (!pay) return sendError(res, 'Payment not found', 404, 'NOT_FOUND');
        assertRecordBuAccess(scope, pay, 'Payment');
        if (pay.business_unit_id) resolvedBuId = pay.business_unit_id;
      }
      const buId = resolvedBuId || (await db.query('SELECT id FROM public.business_units WHERE is_active = TRUE LIMIT 1')).rows[0]?.id;
      if (buId) orgScopeService.assertBusinessUnitAccess(scope, buId);
      const resData = await financePg.createRefundRequest({
        ...body,
        businessUnitId: buId,
        refundNumber: body.refundNumber || `REF-${Date.now()}`,
        idempotencyKey,
        actor: actorName
      });
      return sendSuccess(res, resData, 201);
    }
    const resData = receivables.requestRefund({ ...body, idempotencyKey, actor: actorName, scope });
    return sendSuccess(res, resData, 201);
  }

  // POST /api/v1/finance/refunds/:id/approve
  const appRefMatch = subPath.match(/^\/refunds\/([^/]+)\/approve$/);
  if (method === 'POST' && appRefMatch) {
    orgScopeService.assertPermission(scope, 'finance.refund.approve', {
      refundThresholdConfigured: false,
      maxRefundThreshold: 0
    });
    const refundId = decodeURIComponent(appRefMatch[1]);
    const body = await readJsonBody(req);
    if (usePg) {
      const refRes = await db.query('SELECT id, business_unit_id FROM public.refund_requests WHERE id = $1 LIMIT 1', [refundId]);
      const refRow = refRes.rows[0];
      if (!refRow) return sendError(res, 'Refund request not found', 404, 'NOT_FOUND');
      assertRecordBuAccess(scope, refRow, 'Refund request');
      const resData = await financePg.approveRefundPg({
        refundId,
        approved: body.approved !== false,
        actor: actorName,
        reason: body.reason || null
      });
      return sendSuccess(res, { ...resData, persistenceMode: 'postgresql' });
    }
    const resData = receivables.approveRefund(refundId, { actor: actorName, scope });
    return sendSuccess(res, resData);
  }

  // POST /api/v1/finance/refunds/:id/process
  const procRefMatch = subPath.match(/^\/refunds\/([^/]+)\/process$/);
  if (method === 'POST' && procRefMatch) {
    orgScopeService.assertPermission(scope, 'finance.payment.record');
    const refundId = decodeURIComponent(procRefMatch[1]);
    const body = await readJsonBody(req);
    if (usePg) {
      const refRes = await db.query('SELECT id, business_unit_id FROM public.refund_requests WHERE id = $1 LIMIT 1', [refundId]);
      const refRow = refRes.rows[0];
      if (!refRow) return sendError(res, 'Refund request not found', 404, 'NOT_FOUND');
      assertRecordBuAccess(scope, refRow, 'Refund request');
      const resData = await financePg.processRefundPg({
        refundId,
        status: body.status || 'completed',
        payoutReference: body.payoutReference || null,
        failureReason: body.failureReason || null,
        actor: actorName
      });
      return sendSuccess(res, { ...resData, persistenceMode: 'postgresql' });
    }
    const resData = receivables.processRefund(refundId, { ...body, actor: actorName, scope });
    return sendSuccess(res, resData);
  }

  // POST /api/v1/finance/billing/contract
  if (method === 'POST' && subPath === '/billing/contract') {
    orgScopeService.assertPermission(scope, 'finance.payment.record');
    const body = await readJsonBody(req);
    const idempotencyKey = (req.headers && req.headers['idempotency-key']) || body.idempotencyKey || null;
    if (usePg) {
      const ctrRes = await db.query('SELECT id, business_unit_id, city_id FROM public.contracts WHERE id = $1 LIMIT 1', [body.contractId]);
      const ctr = ctrRes.rows[0];
      if (!ctr) return sendError(res, 'Contract not found', 404, 'NOT_FOUND');
      assertRecordBuAccess(scope, ctr, 'Contract');
      if (ctr.city_id) orgScopeService.assertCityAccess(scope, ctr.city_id, ctr.business_unit_id || null);
      const resData = await financePg.billContractPg({
        contractId: body.contractId,
        billingTrigger: body.billingTrigger || null,
        docType: body.docType || null,
        amount: body.amount ?? null,
        actor: actorName,
        idempotencyKey
      });
      return sendSuccess(res, { ...resData, persistenceMode: 'postgresql' }, 201);
    }
    const resData = billing.billContract({ ...body, actor: actorName, scope });
    return sendSuccess(res, resData, 201);
  }

  // GET /api/v1/finance/reconcile
  if (method === 'GET' && subPath === '/reconcile') {
    orgScopeService.assertPermission(scope, 'finance.ar.view');
    const businessUnitId = query && query.get('businessUnitId');
    if (businessUnitId) orgScopeService.assertBusinessUnitAccess(scope, businessUnitId);
    if (usePg) {
      let buWhere = '';
      let buParams = [];
      if (businessUnitId) {
        buWhere = 'business_unit_id = $1';
        buParams = [businessUnitId];
      } else if (!scope.isSuperadmin) {
        const allowedBus = Array.from(scope.businessUnitIds || []);
        if (allowedBus.length === 0) {
          return sendError(res, 'Forbidden: No business unit scope assigned', 403, 'CROSS_BU_DENIED');
        }
        buWhere = 'business_unit_id = ANY($1::uuid[])';
        buParams = [allowedBus];
      }
      const whereClause = buWhere ? `WHERE ${buWhere}` : '';
      const payWhere = buWhere
        ? `WHERE verification_status IN ('confirmed','verified','approved') AND ${buWhere}`
        : `WHERE verification_status IN ('confirmed','verified','approved')`;

      const [bRes, iRes, pRes, lRes] = await Promise.all([
        db.query(`SELECT COUNT(*)::int AS count, COALESCE(SUM(total_amount),0)::numeric AS total_amount, COALESCE(SUM(paid_amount),0)::numeric AS paid_amount, COALESCE(SUM(due_amount),0)::numeric AS due_amount FROM public.bookings ${whereClause}`, buParams),
        db.query(`SELECT COUNT(*)::int AS count, COALESCE(SUM(total_amount),0)::numeric AS total_amount, COALESCE(SUM(outstanding_balance),0)::numeric AS outstanding_balance FROM public.invoices ${whereClause}`, buParams),
        db.query(`SELECT COUNT(*)::int AS count, COALESCE(SUM(amount),0)::numeric AS total_amount FROM public.payments ${payWhere}`, buParams),
        db.query(`SELECT COUNT(*)::int AS count FROM public.financial_ledger_entries ${whereClause}`, buParams)
      ]);
      const b = bRes.rows[0];
      const bookingVariance = Math.round(((Number(b.total_amount) - Number(b.paid_amount) - Number(b.due_amount)) + Number.EPSILON) * 100) / 100;
      return sendSuccess(res, {
        persistenceMode: 'postgresql',
        businessUnitId: businessUnitId || null,
        bookings: b,
        bookingBalanceVariance: bookingVariance,
        invoices: iRes.rows[0],
        confirmedPayments: pRes.rows[0],
        ledgerEntriesCount: lRes.rows[0]?.count || 0
      });
    }
    const resData = recon.runFullReconciliation({ businessUnitId });
    return sendSuccess(res, resData);
  }

  return false;
}

module.exports = {
  handleFinanceRoute
};
