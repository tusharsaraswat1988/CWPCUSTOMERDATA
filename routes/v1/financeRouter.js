/**
 * /api/v1/finance Domain Router (Phase 6 — Objectives A–G)
 *
 * Enforces D-17 finance permissions, BU/city isolation, customer self-scope (/my),
 * redacts sensitive bank details for non-finance roles, and exposes ledger,
 * GST invoices, receivables ageing, manual payments, allocations, refunds,
 * credit notes, write-offs, and reconciliation.
 */
const crypto = require('crypto');
const adminStepUpService = require('../../services/adminStepUpService');
const { sendSuccess, sendError, readJsonBody } = require('./apiResponse');
const orgScopeService = require('../../services/orgScopeService');
const financialLedgerService = require('../../services/financialLedgerService');
const gstInvoiceService = require('../../services/gstInvoiceService');
const receivablesService = require('../../services/receivablesService');
const billingIntegrationService = require('../../services/billingIntegrationService');
const reconciliationService = require('../../services/reconciliationService');
const defaultDb = require('../../db');
const { createFinanceGstPgRepo } = require('../../db/repositories/financeGstPgRepo');
const { handleBillingV23Route } = require('./billingV23Router');
const { createCreditAndRefundService } = require('../../services/creditAndRefundService');
const { requireIdempotencyKey, runWithDbIdempotency } = require('../../services/idempotencyPgHelper');
const { initialManualPaymentStatus, normalizeRequestedAllocations, paymentVerificationDecision } = require('../../services/manualPaymentPolicy');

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

const VALID_RECEIVING_ACCOUNT_TYPES = ['cash', 'bank', 'upi', 'wallet'];

function sanitizeReceivingAccount(acc, scope) {
  if (scope.isSuperadmin || scope.role === 'finance_admin') return acc;
  return {
    id: acc.id,
    businessUnitId: acc.businessUnitId || acc.business_unit_id,
    businessUnitName: acc.businessUnitName || acc.business_unit_name || null,
    businessUnitCode: acc.businessUnitCode || acc.business_unit_code || null,
    name: acc.name,
    accountType: acc.accountType || acc.account_type,
    isDefault: Boolean(acc.isDefault !== undefined ? acc.isDefault : acc.is_default),
    isActive: acc.isActive !== undefined ? acc.isActive : acc.is_active
  };
}

function mapPgReceivingAccount(row) {
  return {
    id: row.id,
    businessUnitId: row.business_unit_id,
    businessUnitName: row.business_unit_name || null,
    businessUnitCode: row.business_unit_code || null,
    name: row.name,
    accountType: row.account_type,
    accountIdentifier: row.account_identifier || null,
    ifscCode: row.ifsc_code || null,
    upiId: row.upi_id || null,
    isDefault: Boolean(row.is_default),
    isActive: Boolean(row.is_active),
    createdAt: row.created_at,
    updatedAt: row.updated_at || null
  };
}

async function runReceivingAccountTx(db, fn) {
  if (db && typeof db.withTransaction === 'function') {
    return db.withTransaction(fn);
  }
  return fn(db);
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

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function enrichPaymentsWithAllocationDetails(db, rows = []) {
  if (!Array.isArray(rows) || rows.length === 0 || !db || typeof db.query !== 'function') return rows;
  const invIds = new Set();
  const bookIds = new Set();
  for (const row of rows) {
    const reqs = Array.isArray(row?.requested_allocations) ? row.requested_allocations : [];
    for (const a of reqs) {
      const iId = a?.invoiceId || a?.invoice_id || a?.documentId || a?.document_id;
      const bId = a?.bookingId || a?.booking_id;
      if (iId && UUID_RE.test(String(iId))) invIds.add(String(iId));
      if (bId && UUID_RE.test(String(bId))) bookIds.add(String(bId));
    }
  }
  if (invIds.size === 0 && bookIds.size === 0) return rows;

  const [invRes, bookRes] = await Promise.all([
    invIds.size > 0
      ? db.query(
          `SELECT bd.id, bd.document_number, bd.doc_type, bd.document_status,
                  bd.total_amount, bd.outstanding_balance, bd.issue_date, bd.due_date,
                  bd.billing_cycle_start, bd.billing_cycle_end, bd.cycle_number,
                  bk.start_date AS booking_start_date, bk.end_date AS booking_end_date,
                  bk.status AS booking_status, pkg.name AS package_name, srv.name AS service_name,
                  ct.contract_number
           FROM public.billing_documents bd
           LEFT JOIN public.bookings bk ON bk.id = bd.booking_id
           LEFT JOIN public.packages pkg ON pkg.id = bk.package_id
           LEFT JOIN public.services srv ON srv.id = bk.service_id
           LEFT JOIN public.contracts ct ON ct.id = COALESCE(bd.contract_id, bk.contract_id)
           WHERE bd.id = ANY($1::uuid[])`,
          [Array.from(invIds)]
        )
      : Promise.resolve({ rows: [] }),
    bookIds.size > 0
      ? db.query(
          `SELECT bk.id, bk.status AS booking_status, bk.start_date AS booking_start_date,
                  bk.end_date AS booking_end_date, bk.total_amount, bk.due_amount,
                  bk.asset_type, pkg.name AS package_name, srv.name AS service_name,
                  ct.contract_number
           FROM public.bookings bk
           LEFT JOIN public.packages pkg ON pkg.id = bk.package_id
           LEFT JOIN public.services srv ON srv.id = bk.service_id
           LEFT JOIN public.contracts ct ON ct.id = bk.contract_id
           WHERE bk.id = ANY($1::uuid[])`,
          [Array.from(bookIds)]
        ).catch(() => ({ rows: [] }))
      : Promise.resolve({ rows: [] }),
  ]);

  const invMap = new Map(invRes.rows.map((r) => [String(r.id), r]));
  const bookMap = new Map(bookRes.rows.map((r) => [String(r.id), r]));

  return rows.map((row) => {
    const reqs = Array.isArray(row?.requested_allocations) ? row.requested_allocations : [];
    if (reqs.length === 0) return row;
    const resolved = reqs.map((a) => {
      const iId = a?.invoiceId || a?.invoice_id || a?.documentId || a?.document_id || null;
      const bId = a?.bookingId || a?.booking_id || null;
      const amount = Number(a?.amount ?? a?.allocatedAmount ?? 0);
      if (iId) {
        const inv = invMap.get(String(iId));
        return inv
          ? {
              kind: 'invoice',
              id: String(iId),
              amount,
              found: true,
              document_number: inv.document_number || null,
              doc_type: inv.doc_type || null,
              status: inv.document_status || null,
              total_amount: inv.total_amount,
              due_amount: inv.outstanding_balance,
              issue_date: inv.issue_date || null,
              due_date: inv.due_date || null,
              billing_cycle_start: inv.billing_cycle_start || null,
              billing_cycle_end: inv.billing_cycle_end || null,
              cycle_number: inv.cycle_number || null,
              booking_start_date: inv.booking_start_date || inv.billing_cycle_start || null,
              booking_end_date: inv.booking_end_date || inv.billing_cycle_end || null,
              booking_status: inv.booking_status || null,
              package_name: inv.package_name || inv.service_name || null,
              contract_number: inv.contract_number || null,
            }
          : { kind: 'invoice', id: String(iId), amount, found: false };
      }
      const bk = bId ? bookMap.get(String(bId)) : null;
      return bk
        ? {
            kind: 'booking',
            id: String(bId),
            amount,
            found: true,
            status: bk.booking_status || null,
            total_amount: bk.total_amount,
            due_amount: bk.due_amount,
            booking_start_date: bk.booking_start_date || null,
            booking_end_date: bk.booking_end_date || null,
            booking_status: bk.booking_status || null,
            package_name: bk.package_name || bk.service_name || null,
            contract_number: bk.contract_number || null,
          }
        : { kind: 'booking', id: bId ? String(bId) : null, amount, found: false };
    });
    return { ...row, resolved_requested_allocations: resolved };
  });
}

async function autoAllocateConfirmedPayment(client, {
  payment,
  crSvc,
  actorName,
  scope,
  explicitAllocations = null,
}) {
  if (!payment || payment.verification_status !== 'confirmed') return [];
  const round2 = (n) => Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;
  const payAmount = round2(payment.amount || 0);
  if (!(payAmount > 0)) return [];

  const allocAgg = await client.query(
    `SELECT COALESCE(SUM(allocated_amount), 0)::numeric AS allocated
     FROM public.payment_allocations
     WHERE payment_id = $1 AND status = 'active'`,
    [payment.id]
  );
  const alreadyAllocated = Number(allocAgg.rows[0]?.allocated || 0);
  const reservedRes = await client.query(
    `SELECT COALESCE(SUM(amount), 0)::numeric AS reserved FROM public.refund_requests
     WHERE source_type = 'unallocated_payment' AND payment_id = $1
       AND status IN ('requested', 'approved', 'processing', 'completed')`, [payment.id]
  );
  let remaining = round2(payAmount - alreadyAllocated - Number(reservedRes.rows[0]?.reserved || 0));
  if (!(remaining > 0.001)) return [];

  const invoiceTotals = new Map();
  const invoiceCaps = new Map();
  const bookingTotals = new Map();
  const bookingCaps = new Map();

  const addInvoiceAlloc = (invId, maxOutstanding, desiredAmt) => {
    const key = String(invId);
    const alreadyQueued = invoiceTotals.get(key) || 0;
    const invRoom = round2(Number(maxOutstanding || 0) - alreadyQueued);
    const amt = round2(Math.min(remaining, desiredAmt, invRoom));
    if (amt > 0) {
      invoiceTotals.set(key, round2(alreadyQueued + amt));
      invoiceCaps.set(key, Number(maxOutstanding || 0));
      remaining = round2(remaining - amt);
    }
  };

  const addBookingAlloc = (bookingId, maxDue, desiredAmt) => {
    const key = String(bookingId);
    const alreadyQueued = bookingTotals.get(key) || 0;
    const bRoom = round2(Number(maxDue || 0) - alreadyQueued);
    const amt = round2(Math.min(remaining, desiredAmt, bRoom));
    if (amt > 0) {
      bookingTotals.set(key, round2(alreadyQueued + amt));
      bookingCaps.set(key, Number(maxDue || 0));
      remaining = round2(remaining - amt);
    }
  };

  const resolveBookingTarget = async (bookingId, desiredAmt) => {
    const bRes = await client.query(
      `SELECT id, customer_id, business_unit_id, contract_id, status,
              GREATEST(0, COALESCE(due_amount, COALESCE(total_amount, 0) - COALESCE(paid_amount, 0))) AS due_amount
       FROM public.bookings
       WHERE id = $1 LIMIT 1`,
      [bookingId]
    );
    const b = bRes.rows[0];
    if (
      !b
      || String(b.status || '').toLowerCase() === 'cancelled'
      || String(b.customer_id) !== String(payment.customer_id)
      || String(b.business_unit_id) !== String(payment.business_unit_id)
    ) {
      return;
    }
    const invRes = await client.query(
      `SELECT id, outstanding_balance
       FROM public.billing_documents
       WHERE (booking_id = $1 OR ($2::uuid IS NOT NULL AND contract_id = $2::uuid))
         AND doc_type IN ('standard_service_bill', 'tax_invoice', 'bill_of_supply', 'debit_note')
         AND document_status = 'issued'
       ORDER BY (outstanding_balance > 0) DESC, due_date ASC NULLS LAST, created_at ASC
       LIMIT 1`,
      [b.id, b.contract_id || null]
    );
    const issuedInv = invRes.rows[0];
    if (issuedInv) {
      addInvoiceAlloc(issuedInv.id, issuedInv.outstanding_balance, desiredAmt);
    } else if (Number(b.due_amount || 0) > 0) {
      addBookingAlloc(b.id, b.due_amount, desiredAmt);
    }
  };

  if (Array.isArray(explicitAllocations) && explicitAllocations.length > 0) {
    for (const raw of explicitAllocations) {
      if (!(remaining > 0.001)) break;
      const invoiceId = raw?.invoiceId || raw?.invoice_id || raw?.documentId || raw?.document_id || null;
      const bookingId = raw?.bookingId || raw?.booking_id || null;
      const requested = Number(raw?.amount ?? raw?.allocatedAmount ?? 0);
      if (!Number.isFinite(requested) || requested <= 0) continue;

      if (invoiceId) {
        const invRes = await client.query(
          `SELECT id, customer_id, business_unit_id, document_status, outstanding_balance, doc_type
           FROM public.billing_documents
           WHERE id = $1 LIMIT 1`,
          [invoiceId]
        );
        const inv = invRes.rows[0];
        if (
          inv
          && inv.document_status === 'issued'
          && ['standard_service_bill', 'tax_invoice', 'bill_of_supply', 'debit_note'].includes(String(inv.doc_type || '').toLowerCase())
          && String(inv.customer_id) === String(payment.customer_id)
          && String(inv.business_unit_id) === String(payment.business_unit_id)
          && Number(inv.outstanding_balance || 0) > 0
        ) {
          addInvoiceAlloc(inv.id, inv.outstanding_balance, requested);
        }
      } else if (bookingId) {
        await resolveBookingTarget(bookingId, requested);
      }
    }
  } else if (payment.booking_id) {
    await resolveBookingTarget(payment.booking_id, remaining);
  }

  const targets = [
    ...Array.from(invoiceTotals.entries()).map(([invoiceId, amount]) => ({ invoiceId, amount })),
    ...Array.from(bookingTotals.entries()).map(([bookingId, amount]) => ({ bookingId, amount })),
  ];
  if (Array.isArray(explicitAllocations) && explicitAllocations.length > 0) {
    const requested = round2(explicitAllocations.reduce((sum, item) => sum + Number(item.amount ?? item.allocatedAmount ?? 0), 0));
    const resolved = round2(targets.reduce((sum, item) => sum + item.amount, 0));
    if (requested !== resolved) {
      throw Object.assign(new Error('Requested allocations no longer match available outstanding balances. Review the payment allocation.'), {
        statusCode: 409, code: 'ALLOCATION_TARGET_CONFLICT',
      });
    }
  }
  if (targets.length === 0) return [];

  const allocResult = await crSvc.allocatePaymentToDocuments(client, {
    paymentId: payment.id,
    allocations: targets,
    idempotencyKey: `auto-alloc:${payment.id}`,
    actor: actorName,
    scope,
  });
  return allocResult?.allocations || [];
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

  // GET /api/v1/finance/my (Customer self-scope: invoices/documents without internal_notes, payments, outstanding, credits, refunds)
  if (method === 'GET' && subPath === '/my') {
    orgScopeService.assertPermission(scope, 'portal.self.read');
    if (usePg) {
      const [invRes, payRes, refRes, credRes] = await Promise.all([
        db.query(
          `SELECT id, document_number, document_number AS invoice_number, financial_year, doc_type,
                  document_status, document_status AS status, settlement_status, business_unit_id,
                  customer_id, buyer_gstin, place_of_supply_state_code, subtotal, discount_amount,
                  taxable_value, cgst_amount, sgst_amount, igst_amount, round_off_amount, total_amount,
                  allocated_amount, credited_amount, external_credit_applied_amount, written_off_amount,
                  cancelled_amount, outstanding_balance, issue_date, due_date, customer_notes,
                  paper_size_default, created_at
           FROM public.billing_documents
           WHERE customer_id = $1 AND document_status IN ('issued', 'cancelled')
           ORDER BY created_at DESC LIMIT 200`,
          [scope.customerId]
        ),
        db.query('SELECT * FROM public.payments WHERE customer_id = $1 ORDER BY recorded_at DESC LIMIT 200', [scope.customerId]),
        db.query('SELECT id, refund_number, source_type, amount, status, reason, created_at FROM public.refund_requests WHERE customer_id = $1 ORDER BY created_at DESC LIMIT 100', [scope.customerId]),
        db.query('SELECT id, source_credit_document_id, parent_document_id, excess_credit_generated, remaining_unapplied_credit, created_at FROM public.customer_credit_balances WHERE customer_id = $1 ORDER BY created_at DESC', [scope.customerId]).catch(() => ({ rows: [] }))
      ]);
      const totalOutstanding = invRes.rows.reduce((s, i) => s + Number(i.outstanding_balance || 0), 0);
      return sendSuccess(res, {
        customerId: scope.customerId,
        documents: invRes.rows,
        invoices: invRes.rows,
        payments: payRes.rows,
        customerCredits: credRes.rows,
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

  const v23Handled = await handleBillingV23Route({
    method,
    subPath,
    query,
    req,
    res,
    authContext,
    scope,
    actorName,
    db,
    deps
  });
  if (v23Handled !== false) {
    return v23Handled;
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
        conds.push(`fle.business_unit_id = $${params.length}`);
      } else if (!scope.isSuperadmin && scope.businessUnitIds && scope.businessUnitIds.size > 0) {
        params.push(Array.from(scope.businessUnitIds));
        conds.push(`fle.business_unit_id = ANY($${params.length}::uuid[])`);
      }
      const customerId = query && query.get('customerId');
      if (customerId) {
        params.push(customerId);
        conds.push(`fle.customer_id = $${params.length}`);
      }
      const r = await db.query(
        `SELECT fle.*,
                cust.name AS customer_name,
                pay.receipt_number AS payment_receipt_number,
                bd.document_number AS bill_document_number
         FROM public.financial_ledger_entries fle
         LEFT JOIN public.customers cust ON cust.id = fle.customer_id
         LEFT JOIN public.payments pay ON fle.source_document_type = 'payment' AND pay.id = fle.source_document_id
         LEFT JOIN public.billing_documents bd ON fle.source_document_type IN ('invoice', 'billing_document', 'credit_note', 'debit_note', 'commercial_adjustment_note') AND bd.id = fle.source_document_id
         WHERE ${conds.join(' AND ')}
         ORDER BY fle.recorded_at DESC
         LIMIT 250`,
        params
      );
      const entries = r.rows.map((row) => ({
        ...row,
        source_ref_label: row.payment_receipt_number || row.bill_document_number || row.transaction_ref || null,
      }));
      return sendSuccess(res, { entries });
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
    const businessUnitId = query && query.get('businessUnitId') && query.get('businessUnitId') !== 'all'
      ? query.get('businessUnitId')
      : null;
    const includeInactive = Boolean(query && query.get('includeInactive') === 'true');
    if (businessUnitId) orgScopeService.assertBusinessUnitAccess(scope, businessUnitId);
    if (usePg) {
      const conds = includeInactive ? ['1=1'] : ['ra.is_active = TRUE'];
      const params = [];
      if (businessUnitId) {
        params.push(businessUnitId);
        conds.push(`ra.business_unit_id = $${params.length}`);
      } else if (!scope.isSuperadmin && scope.businessUnitIds && scope.businessUnitIds.size > 0) {
        params.push(Array.from(scope.businessUnitIds));
        conds.push(`ra.business_unit_id = ANY($${params.length}::uuid[])`);
      }
      const r = await db.query(
        `SELECT ra.*, bu.name AS business_unit_name, bu.code AS business_unit_code
         FROM public.receiving_accounts ra
         LEFT JOIN public.business_units bu ON bu.id = ra.business_unit_id
         WHERE ${conds.join(' AND ')}
         ORDER BY bu.name ASC NULLS LAST, ra.account_type ASC, ra.is_default DESC, ra.is_active DESC, ra.name ASC`,
        params
      );
      return sendSuccess(res, { receivingAccounts: r.rows.map(mapPgReceivingAccount).map((a) => sanitizeReceivingAccount(a, scope)) });
    }
    const list = Array.from(receivables.store.receivingAccounts.values())
      .filter((a) => includeInactive || a.isActive !== false)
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
    const isDefault = Boolean(body.isDefault !== undefined ? body.isDefault : body.is_default);
    const upiId = body.upiId || body.upi_id ? String(body.upiId || body.upi_id).trim() : null;
    const ifscCode = body.ifscCode || body.ifsc_code ? String(body.ifscCode || body.ifsc_code).trim().toUpperCase() : null;
    const accountIdentifier = body.accountIdentifier || body.account_identifier
      ? String(body.accountIdentifier || body.account_identifier).trim()
      : (upiId || name);
    if (!name) return sendError(res, 'Receiving account name is required', 400, 'VALIDATION_ERROR');
    if (name.length > 120) return sendError(res, 'Receiving account name must be 120 characters or fewer', 400, 'VALIDATION_ERROR');
    if (!VALID_RECEIVING_ACCOUNT_TYPES.includes(accountType)) {
      return sendError(res, `Invalid accountType (expected ${VALID_RECEIVING_ACCOUNT_TYPES.join(', ')})`, 400, 'VALIDATION_ERROR');
    }
    if (businessUnitId) orgScopeService.assertBusinessUnitAccess(scope, businessUnitId);

    const raCreateStep = await adminStepUpService.checkStepUpForRequest({
      req, authContext, actionKey: 'finance.receiving_account.modify', targetResourceId: 'new', payload: body,
    });
    if (!raCreateStep.ok) {
      return sendError(res, raCreateStep.error, raCreateStep.statusCode || 403, raCreateStep.code || 'STEP_UP_REQUIRED', raCreateStep.policy);
    }

    if (usePg) {
      let resolvedBuId = businessUnitId;
      if (!resolvedBuId) {
        const buRes = await db.query('SELECT id FROM public.business_units WHERE is_active = TRUE ORDER BY created_at ASC LIMIT 1');
        resolvedBuId = buRes.rows[0]?.id || null;
      }
      if (!resolvedBuId) return sendError(res, 'businessUnitId is required', 400, 'VALIDATION_ERROR');
      try {
        const row = await runReceivingAccountTx(db, async (client) => {
          if (isDefault) {
            await client.query(
              `UPDATE public.receiving_accounts
               SET is_default = FALSE, updated_at = CURRENT_TIMESTAMP
               WHERE business_unit_id = $1 AND account_type = $2 AND is_default = TRUE AND is_active = TRUE`,
              [resolvedBuId, accountType]
            );
          }
          const ins = await client.query(
            `INSERT INTO public.receiving_accounts (
               business_unit_id, name, account_type, account_identifier, ifsc_code, upi_id, is_default, is_active
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, TRUE)
             RETURNING *`,
            [resolvedBuId, name, accountType, accountIdentifier, ifscCode, upiId, isDefault]
          );
          const buMeta = await client.query('SELECT name, code FROM public.business_units WHERE id = $1 LIMIT 1', [resolvedBuId]);
          return {
            ...ins.rows[0],
            business_unit_name: buMeta.rows[0]?.name || null,
            business_unit_code: buMeta.rows[0]?.code || null
          };
        });
        return sendSuccess(res, { receivingAccount: mapPgReceivingAccount(row) }, 201);
      } catch (err) {
        if (err && err.code === '23505') {
          return sendError(
            res,
            `A receiving account named "${name}" already exists in this Business Unit.`,
            409,
            'DUPLICATE_ACCOUNT_NAME'
          );
        }
        throw err;
      }
    }

    const id = body.id || crypto.randomUUID();
    const resolvedBuId = businessUnitId || 'default-bu';
    const dup = Array.from(receivables.store.receivingAccounts.values()).find(
      (a) => String(a.businessUnitId) === String(resolvedBuId) && String(a.name || '').toLowerCase() === name.toLowerCase()
    );
    if (dup) {
      return sendError(
        res,
        `A receiving account named "${name}" already exists in this Business Unit.`,
        409,
        'DUPLICATE_ACCOUNT_NAME'
      );
    }
    if (isDefault) {
      for (const existing of receivables.store.receivingAccounts.values()) {
        if (String(existing.businessUnitId) === String(resolvedBuId) && existing.accountType === accountType && existing.isDefault) {
          existing.isDefault = false;
        }
      }
    }
    const acc = {
      id,
      businessUnitId: resolvedBuId,
      name,
      accountType,
      accountIdentifier,
      ifscCode,
      upiId,
      isDefault,
      isActive: true
    };
    receivables.store.receivingAccounts.set(id, acc);
    return sendSuccess(res, { receivingAccount: acc }, 201);
  }

  // PATCH /api/v1/finance/receiving-accounts/:id
  const raPatchMatch = subPath.match(/^\/receiving-accounts\/([^/]+)$/);
  if (method === 'PATCH' && raPatchMatch) {
    orgScopeService.assertPermission(scope, 'finance.gst.policy.manage');
    const accountId = decodeURIComponent(raPatchMatch[1]);
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));

    const raPatchStep = await adminStepUpService.checkStepUpForRequest({
      req, authContext, actionKey: 'finance.receiving_account.modify', targetResourceId: accountId, payload: body,
    });
    if (!raPatchStep.ok) {
      return sendError(res, raPatchStep.error, raPatchStep.statusCode || 403, raPatchStep.code || 'STEP_UP_REQUIRED', raPatchStep.policy);
    }

    if (usePg) {
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(accountId)) {
        return sendError(res, 'Receiving account not found', 404, 'NOT_FOUND');
      }
      try {
        const result = await runReceivingAccountTx(db, async (client) => {
          const curRes = await client.query('SELECT * FROM public.receiving_accounts WHERE id = $1 LIMIT 1', [accountId]);
          const cur = curRes.rows[0];
          if (!cur) return { notFound: true };
          orgScopeService.assertBusinessUnitAccess(scope, cur.business_unit_id);

          const nextName = body.name !== undefined ? String(body.name || '').trim() : cur.name;
          if (!nextName) return { validationError: 'Receiving account name is required' };
          if (nextName.length > 120) return { validationError: 'Receiving account name must be 120 characters or fewer' };

          const nextType = body.accountType !== undefined || body.account_type !== undefined
            ? String(body.accountType !== undefined ? body.accountType : body.account_type).trim().toLowerCase()
            : cur.account_type;
          if (!VALID_RECEIVING_ACCOUNT_TYPES.includes(nextType)) {
            return { validationError: `Invalid accountType (expected ${VALID_RECEIVING_ACCOUNT_TYPES.join(', ')})` };
          }

          const nextActive = body.isActive !== undefined || body.is_active !== undefined
            ? Boolean(body.isActive !== undefined ? body.isActive : body.is_active)
            : Boolean(cur.is_active);
          const rawDefault = body.isDefault !== undefined || body.is_default !== undefined
            ? Boolean(body.isDefault !== undefined ? body.isDefault : body.is_default)
            : Boolean(cur.is_default);
          const nextDefault = nextActive ? rawDefault : false;

          const nextUpi = body.upiId !== undefined || body.upi_id !== undefined
            ? (String(body.upiId !== undefined ? body.upiId : body.upi_id || '').trim() || null)
            : cur.upi_id;
          const nextIfsc = body.ifscCode !== undefined || body.ifsc_code !== undefined
            ? (String(body.ifscCode !== undefined ? body.ifscCode : body.ifsc_code || '').trim().toUpperCase() || null)
            : cur.ifsc_code;
          const nextIdentifier = body.accountIdentifier !== undefined || body.account_identifier !== undefined
            ? (String(body.accountIdentifier !== undefined ? body.accountIdentifier : body.account_identifier || '').trim() || nextUpi || nextName)
            : (cur.account_identifier || nextUpi || nextName);

          if (nextActive && nextDefault) {
            await client.query(
              `UPDATE public.receiving_accounts
               SET is_default = FALSE, updated_at = CURRENT_TIMESTAMP
               WHERE business_unit_id = $1 AND account_type = $2 AND is_default = TRUE AND is_active = TRUE AND id <> $3`,
              [cur.business_unit_id, nextType, accountId]
            );
          }

          const upd = await client.query(
            `UPDATE public.receiving_accounts
             SET name = $2,
                 account_type = $3,
                 account_identifier = $4,
                 ifsc_code = $5,
                 upi_id = $6,
                 is_default = $7,
                 is_active = $8,
                 updated_at = CURRENT_TIMESTAMP
             WHERE id = $1
             RETURNING *`,
            [accountId, nextName, nextType, nextIdentifier, nextIfsc, nextUpi, nextDefault, nextActive]
          );
          const buMeta = await client.query('SELECT name, code FROM public.business_units WHERE id = $1 LIMIT 1', [cur.business_unit_id]);
          return {
            row: {
              ...upd.rows[0],
              business_unit_name: buMeta.rows[0]?.name || null,
              business_unit_code: buMeta.rows[0]?.code || null
            }
          };
        });
        if (result.notFound) return sendError(res, 'Receiving account not found', 404, 'NOT_FOUND');
        if (result.validationError) return sendError(res, result.validationError, 400, 'VALIDATION_ERROR');
        return sendSuccess(res, { receivingAccount: mapPgReceivingAccount(result.row) });
      } catch (err) {
        if (err && err.code === '23505') {
          return sendError(
            res,
            'Another receiving account with this name already exists in this Business Unit.',
            409,
            'DUPLICATE_ACCOUNT_NAME'
          );
        }
        throw err;
      }
    }

    const cur = receivables.store.receivingAccounts.get(accountId);
    if (!cur) return sendError(res, 'Receiving account not found', 404, 'NOT_FOUND');
    orgScopeService.assertBusinessUnitAccess(scope, cur.businessUnitId);
    const nextName = body.name !== undefined ? String(body.name || '').trim() : cur.name;
    if (!nextName) return sendError(res, 'Receiving account name is required', 400, 'VALIDATION_ERROR');
    const nextType = body.accountType !== undefined ? String(body.accountType).trim().toLowerCase() : cur.accountType;
    if (!VALID_RECEIVING_ACCOUNT_TYPES.includes(nextType)) {
      return sendError(res, `Invalid accountType (expected ${VALID_RECEIVING_ACCOUNT_TYPES.join(', ')})`, 400, 'VALIDATION_ERROR');
    }
    const nextActive = body.isActive !== undefined ? Boolean(body.isActive) : Boolean(cur.isActive !== false);
    const nextDefault = nextActive ? (body.isDefault !== undefined ? Boolean(body.isDefault) : Boolean(cur.isDefault)) : false;
    const dup = Array.from(receivables.store.receivingAccounts.values()).find(
      (a) => a.id !== accountId && String(a.businessUnitId) === String(cur.businessUnitId) && String(a.name || '').toLowerCase() === nextName.toLowerCase()
    );
    if (dup) {
      return sendError(res, 'Another receiving account with this name already exists in this Business Unit.', 409, 'DUPLICATE_ACCOUNT_NAME');
    }
    if (nextActive && nextDefault) {
      for (const existing of receivables.store.receivingAccounts.values()) {
        if (existing.id !== accountId && String(existing.businessUnitId) === String(cur.businessUnitId) && existing.accountType === nextType && existing.isDefault) {
          existing.isDefault = false;
        }
      }
    }
    const updated = {
      ...cur,
      name: nextName,
      accountType: nextType,
      accountIdentifier: body.accountIdentifier !== undefined ? (String(body.accountIdentifier || '').trim() || null) : cur.accountIdentifier,
      ifscCode: body.ifscCode !== undefined ? (String(body.ifscCode || '').trim().toUpperCase() || null) : cur.ifscCode,
      upiId: body.upiId !== undefined ? (String(body.upiId || '').trim() || null) : cur.upiId,
      isDefault: nextDefault,
      isActive: nextActive
    };
    receivables.store.receivingAccounts.set(accountId, updated);
    return sendSuccess(res, { receivingAccount: updated });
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
      if (status) { params.push(status); conds.push(`i.document_status = $${params.length}`); }
      const { toIstDateStr } = require('../../services/cycleCalendarService');
      const todayIst = toIstDateStr();
      const r = await db.query(
        `SELECT i.*,
                i.document_number AS invoice_number,
                i.document_status AS status,
                cust.name AS customer_name,
                c.contract_number,
                c.contract_type,
                c.status AS contract_status
         FROM public.billing_documents i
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
        const invStatus = inv.document_status || inv.status;
        let derivedStatus = invStatus;
        if (invStatus === 'issued') {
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
    const cnStep = await adminStepUpService.checkStepUpForRequest({
      req, authContext, actionKey: 'finance.credit_note.issue', targetResourceId: invoiceId, payload: body,
    });
    if (!cnStep.ok) {
      return sendError(res, cnStep.error, cnStep.statusCode || 403, cnStep.code || 'STEP_UP_REQUIRED', cnStep.policy);
    }
    if (usePg) {
      const invRes = await db.query('SELECT id, business_unit_id FROM public.billing_documents WHERE id = $1 LIMIT 1', [invoiceId]);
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
    orgScopeService.assertPermission(scope, 'finance.writeoff.approve');
    const invoiceId = decodeURIComponent(woMatch[1]);
    const body = await readJsonBody(req);
    const idempotencyKey = (req.headers && req.headers['idempotency-key']) || body.idempotencyKey || null;
    const woStep = await adminStepUpService.checkStepUpForRequest({
      req, authContext, actionKey: 'finance.writeoff.approve', targetResourceId: invoiceId, payload: body, alwaysRequire: true,
    });
    if (!woStep.ok) {
      return sendError(res, woStep.error, woStep.statusCode || 403, woStep.code || 'STEP_UP_REQUIRED', woStep.policy);
    }
    if (usePg) {
      const invRes = await db.query('SELECT id, business_unit_id FROM public.billing_documents WHERE id = $1 LIMIT 1', [invoiceId]);
      const inv = invRes.rows[0];
      if (!inv) return sendError(res, 'Document not found', 404, 'NOT_FOUND');
      assertRecordBuAccess(scope, inv, 'Document');
      const crSvc = deps.creditAndRefundService || createCreditAndRefundService({ db });
      const resData = await db.withTransaction((client) =>
        crSvc.writeOffDocument(client, {
          documentId: invoiceId,
          amount: body.amount ?? null,
          reason: body.reason,
          idempotencyKey,
          actor: actorName
        })
      );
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
        `SELECT (to_regclass('public.billing_documents') IS NOT NULL) AS inv_ready,
                (to_regclass('public.financial_ledger_entries') IS NOT NULL) AS led_ready,
                (to_regclass('public.refund_requests') IS NOT NULL) AS ref_ready`
      );
      const flags = tblRes.rows[0] || {};
      const round2 = (n) => Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;

      const payRes = await db.query(
        'SELECT p.*, e.unallocated_balance FROM public.payments p LEFT JOIN public.v_payments_effective e ON e.id = p.id WHERE p.customer_id = $1 ORDER BY p.recorded_at DESC LIMIT 100',
        [customerId]
      );
      const payments = payRes.rows;
      let invoices = [];
      let ledgerEntries = [];
      let refunds = [];

      if (flags.inv_ready) {
        const invRes = await db.query(
          `SELECT id, document_number, document_number AS invoice_number, financial_year, doc_type, billing_trigger,
                  document_status, document_status AS status, business_unit_id, city_id, customer_id, booking_id,
                  contract_id, parent_document_id, parent_document_id AS parent_invoice_id,
                  subtotal, discount_amount, taxable_value, cgst_amount, sgst_amount, igst_amount,
                  round_off_amount, total_amount, allocated_amount, credited_amount, written_off_amount,
                  outstanding_balance, settlement_status, issue_date, due_date, issued_at, created_at
           FROM public.billing_documents
           WHERE customer_id = $1
           ORDER BY created_at DESC LIMIT 100`,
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
      // Unallocated credit is not settlement of a specific invoice or booking.
      const creditRes = await db.query(
        `SELECT COALESCE(SUM(GREATEST(0, unallocated_balance)), 0)::numeric(12,2) AS total
         FROM public.v_payments_effective
         WHERE customer_id = $1 AND verification_status = 'confirmed'`,
        [customerId]
      );
      const unallocatedConfirmedTotal = round2(creditRes.rows[0]?.total || 0);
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
      const receivableDocTypes = new Set(['standard_service_bill', 'tax_invoice', 'bill_of_supply', 'debit_note']);
      const totalInvoiced = round2(
        invoices
          .filter((i) => receivableDocTypes.has(String(i.doc_type || '').toLowerCase()) && String(i.document_status || i.status || '').toLowerCase() === 'issued')
          .reduce((s, i) => s + Number(i.total_amount || 0), 0)
      );
      const invoiceOutstandingTotal = round2(
        invoices
          .filter((i) => receivableDocTypes.has(String(i.doc_type || '').toLowerCase()) && String(i.document_status || i.status || '').toLowerCase() === 'issued')
          .reduce((s, i) => s + Number(i.outstanding_balance || 0), 0)
      );
      const bookingDueRes = await db.query(
        `SELECT COALESCE(SUM(GREATEST(0, COALESCE(b.due_amount, COALESCE(b.total_amount, 0) - COALESCE(b.paid_amount, 0)))), 0)::numeric(12,2) AS booking_due_total,
                COUNT(*)::int AS booking_due_count
         FROM public.bookings b
         WHERE b.customer_id = $1
           AND LOWER(COALESCE(b.status, '')) <> 'cancelled'
           AND GREATEST(0, COALESCE(b.due_amount, COALESCE(b.total_amount, 0) - COALESCE(b.paid_amount, 0))) > 0
           ${flags.inv_ready ? `AND NOT EXISTS (
             SELECT 1 FROM public.billing_documents bd
             WHERE (bd.booking_id = b.id OR (b.contract_id IS NOT NULL AND bd.contract_id = b.contract_id))
               AND bd.doc_type IN ('standard_service_bill', 'tax_invoice', 'bill_of_supply', 'debit_note')
               AND bd.document_status = 'issued'
           )` : ''}`,
        [customerId]
      );
      const bookingDueTotal = round2(bookingDueRes.rows[0]?.booking_due_total || 0);
      const bookingDueCount = Number(bookingDueRes.rows[0]?.booking_due_count || 0);
      const totalOutstanding = round2(invoiceOutstandingTotal + bookingDueTotal);

      const openAdvanceDocs = invoices.filter(
        (i) => String(i.doc_type || '').toLowerCase() === 'advance_receipt'
          && String(i.document_status || i.status || '').toLowerCase() === 'issued'
          && Number(i.outstanding_balance || 0) > 0
      );
      const advanceRenewalPendingTotal = round2(
        openAdvanceDocs.reduce((s, i) => s + Number(i.outstanding_balance || 0), 0)
      );

      return sendSuccess(res, {
        customerId,
        confirmedPaymentsTotal,
        unallocatedConfirmedTotal,
        pendingPaymentsTotal,
        rejectedPaymentsTotal,
        totalInvoiced,
        invoiceOutstandingTotal,
        advanceRenewalPendingTotal,
        advanceRenewalPendingCount: openAdvanceDocs.length,
        bookingDueTotal,
        bookingDueCount,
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
    if (businessUnitId && businessUnitId !== 'all') orgScopeService.assertBusinessUnitAccess(scope, businessUnitId);
    if (usePg) {
      const conds = ['1=1'];
      const params = [];
      if (businessUnitId && businessUnitId !== 'all') { params.push(businessUnitId); conds.push(`vpe.business_unit_id = $${params.length}`); }
      else if (!scope.isSuperadmin && scope.businessUnitIds?.size > 0) { params.push(Array.from(scope.businessUnitIds)); conds.push(`vpe.business_unit_id = ANY($${params.length}::uuid[])`); }
      const customerId = query && query.get('customerId');
      if (customerId) { params.push(customerId); conds.push(`vpe.customer_id = $${params.length}`); }
      const vs = query && query.get('verificationStatus');
      if (vs && vs !== 'all') { params.push(vs); conds.push(`vpe.verification_status = $${params.length}`); }
      const raId = query && query.get('receivingAccountId');
      if (raId) { params.push(raId); conds.push(`vpe.effective_receiving_account_id = $${params.length}`); }
      const mode = query && query.get('paymentMode');
      if (mode) { params.push(mode); conds.push(`vpe.payment_mode = $${params.length}`); }
      const fromDate = query && query.get('fromDate');
      if (fromDate) { params.push(fromDate); conds.push(`vpe.effective_payment_date >= $${params.length}::date`); }
      const toDate = query && query.get('toDate');
      if (toDate) { params.push(toDate); conds.push(`vpe.effective_payment_date <= $${params.length}::date`); }
      const searchStr = query && query.get('search') ? query.get('search').trim() : '';
      if (searchStr) {
        params.push(`%${searchStr.toLowerCase()}%`);
        const idx = params.length;
        conds.push(`(LOWER(vpe.receipt_number) LIKE $${idx} OR LOWER(COALESCE(vpe.customer_name, '')) LIKE $${idx} OR COALESCE(vpe.customer_phone, '') LIKE $${idx} OR LOWER(COALESCE(vpe.reference_no, '')) LIKE $${idx})`);
      }
      const limit = Math.min(250, Math.max(1, Number((query && query.get('limit')) || 250)));
      const offset = Math.max(0, Number((query && query.get('offset')) || 0));
      params.push(limit, offset);
      const r = await db.query(
        `SELECT vpe.*, vpe.effective_receiving_account_name AS receiving_account_name,
                p_cust.collected_by_staff_id,
                p_cust.custody_status,
                p_cust.staff_collection_channel,
                p_cust.handed_over_at,
                p_cust.handed_over_by,
                p_cust.linked_advance_id,
                p_cust.booking_id,
                p_cust.requested_allocations,
                st.name AS collected_by_staff_name,
                st.staff_code AS collected_by_staff_code,
                bk.status AS booking_status,
                bk.start_date AS booking_start_date,
                bk.end_date AS booking_end_date,
                bk.total_amount AS booking_total_amount,
                bk.due_amount AS booking_due_amount,
                bk.asset_type AS booking_asset_type,
                pkg.name AS booking_package_name,
                srv.name AS booking_service_name
         FROM public.v_payments_effective vpe
         LEFT JOIN public.payments p_cust ON p_cust.id = vpe.id
         LEFT JOIN public.staff st ON st.id = p_cust.collected_by_staff_id
         LEFT JOIN public.bookings bk ON bk.id = p_cust.booking_id
         LEFT JOIN public.packages pkg ON pkg.id = bk.package_id
         LEFT JOIN public.services srv ON srv.id = bk.service_id
         WHERE ${conds.join(' AND ')}
         ORDER BY vpe.effective_payment_date DESC, vpe.recorded_at DESC
         LIMIT $${params.length - 1} OFFSET $${params.length}`,
        params
      );
      const enriched = await enrichPaymentsWithAllocationDetails(db, r.rows);
      return sendSuccess(res, { payments: enriched, total: enriched.length });
    }
    const list = receivables.listPayments({
      businessUnitId,
      customerId: query && query.get('customerId'),
      verificationStatus: query && query.get('verificationStatus'),
      scope
    });
    return sendSuccess(res, { payments: list, total: list.length });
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
        `SELECT p.*, cust.name AS customer_name, cust.phone AS customer_phone,
                bk.status AS booking_status,
                bk.start_date AS booking_start_date,
                bk.end_date AS booking_end_date,
                bk.total_amount AS booking_total_amount,
                bk.due_amount AS booking_due_amount,
                bk.asset_type AS booking_asset_type,
                pkg.name AS booking_package_name,
                srv.name AS booking_service_name
         FROM public.payments p
         LEFT JOIN public.customers cust ON cust.id = p.customer_id
         LEFT JOIN public.bookings bk ON bk.id = p.booking_id
         LEFT JOIN public.packages pkg ON pkg.id = bk.package_id
         LEFT JOIN public.services srv ON srv.id = bk.service_id
         WHERE ${conds.join(' AND ')}
         ORDER BY p.recorded_at DESC
         LIMIT 250`,
        params
      );
      const enriched = await enrichPaymentsWithAllocationDetails(db, r.rows);
      const totalAmount = enriched.reduce((sum, p) => sum + Number(p.amount || 0), 0);
      return sendSuccess(res, {
        payments: enriched,
        count: enriched.length,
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
    const [allocations, events, customerBookings, rcptRes, enrichedPaymentArr] = await Promise.all([
      paymentsRepo.listAllocations({ paymentId: payment.id, includeReversed: true }),
      paymentsRepo.listPaymentEvents(payment.id),
      bookingsRepo.findByCustomerId(payment.customer_id),
      db.query(`SELECT * FROM public.billing_documents WHERE payment_id = $1 AND doc_type = 'payment_receipt' LIMIT 1`, [payment.id]).catch(() => ({ rows: [] })),
      enrichPaymentsWithAllocationDetails(db, [payment]).catch(() => [payment])
    ]);
    const verificationEvents = events.filter((e) => e.kind === 'verification');
    const correctionEvents = events.filter((e) => e.kind === 'correction');
    return sendSuccess(res, {
      payment: enrichedPaymentArr[0] || payment,
      allocations,
      events,
      verificationEvents,
      correctionEvents,
      receiptDocument: rcptRes.rows[0] || null,
      customerBookings
    });
  }

  // POST /api/v1/finance/payments
  if (method === 'POST' && subPath === '/payments') {
    orgScopeService.assertPermission(scope, 'finance.payment.record');
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const idempotencyKey = (req.headers && req.headers['idempotency-key']) || body.idempotencyKey || null;
    if (usePg) {
      if (!deps.db && !idempotencyKey) {
        return sendError(res, 'Idempotency-Key is required', 400, 'IDEMPOTENCY_KEY_REQUIRED');
      }
      const amount = Number(body.amount);
      if (!Number.isFinite(amount) || amount <= 0) return sendError(res, 'amount must be > 0', 400, 'VALIDATION_ERROR');
      if (!body.customerId) return sendError(res, 'customerId is required', 400, 'VALIDATION_ERROR');
      const allowedModes = ['cash', 'upi', 'netbanking', 'bank_transfer', 'online'];
      const requestedMode = String(body.paymentMode || '').toLowerCase().trim();
      if (requestedMode && !allowedModes.includes(requestedMode)) {
        return sendError(res, `Invalid paymentMode '${requestedMode}' (expected cash, upi, netbanking, or bank_transfer)`, 400, 'VALIDATION_ERROR');
      }
      const requestedAllocations = normalizeRequestedAllocations(body.allocations, amount);
      const collectedByStaffId = body.collectedByStaffId ? String(body.collectedByStaffId).trim() : null;
      const rawChannel = body.staffCollectionChannel ? String(body.staffCollectionChannel).toLowerCase().trim() : null;
      const staffCollectionChannel = collectedByStaffId
        ? (rawChannel === 'staff_account' ? 'staff_account' : 'cash')
        : null;
      const effectiveModeForValidation = collectedByStaffId && staffCollectionChannel === 'cash'
        ? 'cash'
        : requestedMode;
      if (!body.receivingAccountId && effectiveModeForValidation !== 'cash' && !collectedByStaffId) {
        return sendError(res, 'Please select a receiving account for non-cash payments.', 400, 'VALIDATION_ERROR');
      }
      const pgIdempKey = toUuidIdempotencyKey(idempotencyKey);
      const paymentsRepo = deps.paymentsRepo || require('../../db/repositories').payments;
      const crSvc = deps.creditAndRefundService || createCreditAndRefundService({ db });

      const result = await db.withTransaction(async (client) => {
        const record = async () => {
        if (pgIdempKey) {
          const dup = await client.query('SELECT * FROM public.payments WHERE idempotency_key = $1 LIMIT 1', [pgIdempKey]);
          if (dup.rows[0]) {
            const rcptDup = !deps.db
              ? (await client.query(`SELECT * FROM public.billing_documents WHERE payment_id = $1 AND doc_type = 'payment_receipt' LIMIT 1`, [dup.rows[0].id])).rows[0] || null
              : null;
            return { payment: dup.rows[0], receiptDocument: rcptDup, idempotentReplay: true };
          }
        }
        let ra = null;
        if (body.receivingAccountId) {
          const raRes = await client.query('SELECT * FROM public.receiving_accounts WHERE id = $1 LIMIT 1', [body.receivingAccountId]);
          ra = raRes.rows[0];
          if (!ra) {
            const err = new Error('Receiving account not found');
            err.statusCode = 404;
            err.code = 'RECEIVING_ACCOUNT_NOT_FOUND';
            throw err;
          }
          if (!ra.is_active) {
            const err = new Error('Selected receiving account is inactive and cannot accept new payments');
            err.statusCode = 409;
            err.code = 'INACTIVE_RECEIVING_ACCOUNT';
            throw err;
          }
        }
        let staffRow = null;
        if (collectedByStaffId) {
          const stRes = await client.query('SELECT id, name, staff_code, business_unit_id FROM public.staff WHERE id = $1 LIMIT 1', [collectedByStaffId]);
          staffRow = stRes.rows[0];
          if (!staffRow) {
            const err = new Error('Selected staff member not found');
            err.statusCode = 404;
            err.code = 'STAFF_NOT_FOUND';
            throw err;
          }
        }
        let buId = body.businessUnitId || (ra && ra.business_unit_id) || (staffRow && staffRow.business_unit_id) || null;
        if (!buId && body.customerId) {
          const custBuRes = await client.query('SELECT business_unit_id FROM public.customers WHERE id = $1 LIMIT 1', [body.customerId]);
          buId = custBuRes.rows[0]?.business_unit_id || null;
        }
        if (!buId) {
          const err = new Error('Please select a Business Unit for this payment.');
          err.statusCode = 400;
          err.code = 'VALIDATION_ERROR';
          throw err;
        }
        orgScopeService.assertBusinessUnitAccess(scope, buId);

        if (!ra && (requestedMode === 'cash' || collectedByStaffId)) {
          const cashRes = await client.query(
            `SELECT * FROM public.receiving_accounts
             WHERE business_unit_id = $1 AND account_type = 'cash' AND is_active = TRUE
             ORDER BY is_default DESC, created_at ASC
             LIMIT 1`,
            [buId]
          );
          if (cashRes.rows[0]) {
            ra = cashRes.rows[0];
          } else {
            const createdCash = await client.query(
              `INSERT INTO public.receiving_accounts (
                 business_unit_id, name, account_type, account_identifier, is_default, is_active
               ) VALUES ($1, 'Cash in Hand', 'cash', 'CASH-DEFAULT', TRUE, TRUE)
               RETURNING *`,
              [buId]
            );
            ra = createdCash.rows[0];
          }
        }
        if (String(ra.business_unit_id) !== String(buId)) {
          const err = new Error('Receiving account belongs to a different Business Unit');
          err.statusCode = 409;
          err.code = 'SCOPE_FORBIDDEN';
          throw err;
        }
        if (!collectedByStaffId && ((requestedMode === 'cash' && ra.account_type !== 'cash') ||
            (requestedMode && requestedMode !== 'cash' && ra.account_type === 'cash'))) {
          throw Object.assign(new Error('Payment mode does not match the receiving account.'), {
            statusCode: 400, code: 'INVALID_RECEIVING_ACCOUNT_TYPE',
          });
        }
        const effectiveReceivingAccountId = ra.id;

        const pDate = body.paymentDate || new Date().toISOString().slice(0, 10);
        const receiptNumber = body.receiptNumber || (
          !deps.db && typeof paymentsRepo?.allocateDocumentNumber === 'function'
            ? await paymentsRepo.allocateDocumentNumber({ businessUnitId: buId, docType: 'receipt', paymentDate: pDate }, client)
            : `RCPT-${Date.now()}`
        );
        const custodyStatus = collectedByStaffId ? 'held_by_staff' : 'direct';
        const wantsConfirmImmediately = !collectedByStaffId && body.confirmImmediately === true;
        if (wantsConfirmImmediately) {
          orgScopeService.assertPermission(scope, 'finance.payment.verify');
        }
        const initialStatus = initialManualPaymentStatus({
          paymentMode: requestedMode || ra.account_type,
          collectedByStaffId,
          confirmImmediately: wantsConfirmImmediately,
        });

        const requestedBookingId = body.bookingId
          || (Array.isArray(body.allocations) && body.allocations.length === 1 && (body.allocations[0]?.bookingId || body.allocations[0]?.booking_id)
            ? String(body.allocations[0].bookingId || body.allocations[0].booking_id).trim()
            : null);

        if (requestedBookingId && !deps.db) {
          const linked = await client.query('SELECT id, customer_id, business_unit_id, status FROM public.bookings WHERE id = $1', [requestedBookingId]);
          const booking = linked.rows[0];
          if (!booking || String(booking.customer_id) !== String(body.customerId) || String(booking.business_unit_id) !== String(buId) || String(booking.status).toLowerCase() === 'cancelled') {
            throw Object.assign(new Error('Payment must reference an eligible booking belonging to the customer and business unit.'), { statusCode: 409, code: 'INVALID_PAYMENT_BOOKING' });
          }
        }
        const payRes = await client.query(
          `INSERT INTO public.payments (
             business_unit_id, receipt_number, customer_id, booking_id, currency_code,
             amount, payment_mode, receiving_account_id, payment_date, reference_no,
             verification_status, collected_by_staff_id, custody_status, staff_collection_channel,
             recorded_by, notes, idempotency_key, requested_allocations
           ) VALUES ($1, $2, $3, $4, 'INR', $5, $6, $7, $8::date, $9, $10, $11, $12, $13, $14, $15, $16, $17::jsonb)
           RETURNING *`,
          [
            buId,
            receiptNumber,
            body.customerId,
            requestedBookingId || null,
            amount,
            requestedMode || ra.account_type || 'upi',
            effectiveReceivingAccountId,
            pDate,
            body.referenceNo || body.referenceNumber || null,
            initialStatus,
            collectedByStaffId,
            custodyStatus,
            staffCollectionChannel,
            actorName,
            body.notes || null,
            pgIdempKey,
            initialStatus === 'pending_verification' && requestedAllocations.length ? JSON.stringify(requestedAllocations) : null
          ]
        );
        const insertedPay = payRes.rows[0];
        let receiptDocument = null;
        let autoAllocations = [];

        if (!deps.db) {
          await paymentsRepo.insertVerificationEvent({
            paymentId: insertedPay.id,
            eventType: initialStatus === 'confirmed' ? 'confirmed_by_admin' : collectedByStaffId ? 'submitted_by_staff' : 'submitted_by_admin',
            previousStatus: null,
            newStatus: initialStatus,
            reason: body.notes || 'Manual payment recorded',
            actor: actorName,
          }, client);

          if (initialStatus === 'confirmed') {
            await financePg.appendLedgerEntry({
              transactionRef: `PAY-${insertedPay.id.slice(0, 8)}-${Date.now()}`,
              businessUnitId: insertedPay.business_unit_id,
              customerId: insertedPay.customer_id,
              sourceDocumentType: 'payment',
              sourceDocumentId: insertedPay.id,
              entryType: 'manual_payment',
              direction: 'credit',
              amount: Number(insertedPay.amount),
              effectiveDate: pDate,
              actor: actorName,
              idempotencyKey: `pay-direct-${insertedPay.id}`,
            }, client);
            receiptDocument = await crSvc.projectPaymentReceipt(client, insertedPay, actorName);
            autoAllocations = await autoAllocateConfirmedPayment(client, {
              payment: insertedPay,
              crSvc,
              actorName,
              scope,
              explicitAllocations: requestedAllocations.length ? requestedAllocations : null,
            });
          }
        }
        return { payment: insertedPay, receiptDocument, allocations: autoAllocations, idempotentReplay: false };
        };
        if (!deps.db && idempotencyKey) {
          const out = await runWithDbIdempotency(client, {
            operation: 'record_manual_payment',
            scopeId: 'payments',
            idempotencyKey,
            payload: body,
            statusCode: 201,
            handler: record,
          });
          return out.body;
        }
        return record();
      });
      return sendSuccess(res, result, 201);
    }
    const resData = receivables.recordManualPayment({ ...body, idempotencyKey, actor: actorName, scope });
    return sendSuccess(res, resData, 201);
  }

  // GET /api/v1/finance/staff-custody — summary of customer payments currently held by field staff
  if (method === 'GET' && subPath === '/staff-custody') {
    orgScopeService.assertPermission(scope, 'finance.ar.view');
    const businessUnitId = query && query.get('businessUnitId');
    if (businessUnitId && businessUnitId !== 'all') orgScopeService.assertBusinessUnitAccess(scope, businessUnitId);
    if (!usePg) return sendSuccess(res, { summary: [], totalHeldAmount: 0, totalHeldCount: 0 });
    const conds = [`p.custody_status = 'held_by_staff'`, `p.verification_status = 'pending_verification'`, `p.collected_by_staff_id IS NOT NULL`];
    const params = [];
    if (businessUnitId && businessUnitId !== 'all') {
      params.push(businessUnitId);
      conds.push(`p.business_unit_id = $${params.length}`);
    } else if (!scope.isSuperadmin && scope.businessUnitIds?.size > 0) {
      params.push(Array.from(scope.businessUnitIds));
      conds.push(`p.business_unit_id = ANY($${params.length}::uuid[])`);
    }
    const r = await db.query(
      `SELECT p.collected_by_staff_id AS staff_id,
              COALESCE(st.name, 'Unknown Staff') AS staff_name,
              COALESCE(st.staff_code, '') AS staff_code,
              COUNT(*)::int AS payment_count,
              COALESCE(SUM(p.amount), 0)::numeric(12,2) AS total_amount,
              MIN(p.payment_date) AS oldest_payment_date
       FROM public.payments p
       LEFT JOIN public.staff st ON st.id = p.collected_by_staff_id
       WHERE ${conds.join(' AND ')}
       GROUP BY p.collected_by_staff_id, st.name, st.staff_code
       ORDER BY total_amount DESC, staff_name ASC`,
      params
    );
    const totalHeldAmount = Math.round(r.rows.reduce((s, row) => s + Number(row.total_amount || 0), 0) * 100) / 100;
    const totalHeldCount = r.rows.reduce((s, row) => s + Number(row.payment_count || 0), 0);
    return sendSuccess(res, { summary: r.rows, totalHeldAmount, totalHeldCount });
  }

  // POST /api/v1/finance/payments/:id/convert-to-advance
  // Atomic 2-stage settlement: confirms the customer payment AND creates a linked salary advance in public.staff_advances.
  const convertAdvMatch = subPath.match(/^\/payments\/([^/]+)\/convert-to-advance$/);
  if (method === 'POST' && convertAdvMatch) {
    orgScopeService.assertPermission(scope, 'finance.payment.verify');
    const paymentId = decodeURIComponent(convertAdvMatch[1]);
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const recoveryPerPeriod = Number(body.recoveryPerPeriod || 0);
    const reason = String(body.reason || '').trim();
    if (!Number.isFinite(recoveryPerPeriod) || recoveryPerPeriod < 0) {
      return sendError(res, 'recoveryPerPeriod must be >= 0', 400, 'VALIDATION_ERROR');
    }
    if (!reason) {
      return sendError(res, 'Reason is required to convert customer cash to a staff advance', 400, 'REASON_REQUIRED');
    }
    const paymentsRepo = deps.paymentsRepo || require('../../db/repositories').payments;
    const crSvc = deps.creditAndRefundService || createCreditAndRefundService({ db });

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
      if (!payment.collected_by_staff_id || payment.custody_status !== 'held_by_staff') {
        const err = new Error('Only payments currently held by a staff member can be converted to a staff advance.');
        err.statusCode = 409;
        err.code = 'INVALID_CUSTODY_STATE';
        throw err;
      }
      if (payment.linked_advance_id) {
        const err = new Error('This payment has already been converted to a staff advance.');
        err.statusCode = 409;
        err.code = 'ALREADY_CONVERTED';
        throw err;
      }
      const amt = Math.round(Number(payment.amount) * 100) / 100;
      const issuedDate = payment.payment_date instanceof Date
        ? `${payment.payment_date.getFullYear()}-${String(payment.payment_date.getMonth() + 1).padStart(2, '0')}-${String(payment.payment_date.getDate()).padStart(2, '0')}`
        : (/^\d{4}-\d{2}-\d{2}/.test(String(payment.payment_date || ''))
            ? String(payment.payment_date).slice(0, 10)
            : new Date().toISOString().slice(0, 10));
      const sourceNote = `${payment.receipt_number}: ${reason}`;
      const advRes = await client.query(
        `INSERT INTO public.staff_advances (
           staff_id, business_unit_id, amount, remaining_balance, recovery_per_period,
           issued_date, status, approved_by, source_type, source_payment_id, source_note
         ) VALUES ($1, $2, $3, $3, $4, $5::date, 'active', $6, 'customer_collection', $7, $8)
         RETURNING *`,
        [
          payment.collected_by_staff_id,
          payment.business_unit_id,
          amt,
          Math.round(recoveryPerPeriod * 100) / 100,
          issuedDate,
          actorName,
          payment.id,
          sourceNote,
        ]
      );
      const advance = advRes.rows[0];
      const updPay = await client.query(
        `UPDATE public.payments
         SET verification_status = 'confirmed',
             custody_status = 'converted_to_advance',
             linked_advance_id = $1,
             handed_over_at = NOW(),
             handed_over_by = $2
         WHERE id = $3
         RETURNING *`,
        [advance.id, actorName, payment.id]
      );
      const updatedPay = updPay.rows[0];

      await paymentsRepo.insertVerificationEvent({
        paymentId: payment.id,
        eventType: 'confirmed_by_admin',
        previousStatus: payment.verification_status,
        newStatus: 'confirmed',
        reason: `Converted to staff advance #${String(advance.id).slice(0, 8)} — ${reason}`,
        actor: actorName,
      }, client);

      await client.query(
        `INSERT INTO public.audit_logs (entity_type, entity_id, action, changed_by, before_state, after_state)
         VALUES ('staff_advance', $1, 'v1.payroll.advance_created_from_payment', $2, NULL, $3::jsonb)`,
        [String(advance.id), actorName, JSON.stringify(advance)]
      );

      await financePg.appendLedgerEntry({
        transactionRef: `PAY-ADV-${payment.id.slice(0, 8)}-${Date.now()}`,
        businessUnitId: payment.business_unit_id,
        customerId: payment.customer_id,
        sourceDocumentType: 'payment',
        sourceDocumentId: payment.id,
        entryType: 'manual_payment',
        direction: 'credit',
        amount: amt,
        effectiveDate: issuedDate,
        actor: actorName,
        idempotencyKey: `pay-adv-${payment.id}`,
      }, client);

      const receiptDocument = !deps.db ? await crSvc.projectPaymentReceipt(client, updatedPay, actorName) : null;
      return { payment: updatedPay, advance, receiptDocument };
    });
    return sendSuccess(res, result, 200);
  }

  // POST /api/v1/finance/payments/:id/verify
  const verifyMatch = subPath.match(/^\/payments\/([^/]+)\/verify$/);
  if (method === 'POST' && verifyMatch) {
    orgScopeService.assertPermission(scope, 'finance.payment.verify');
    const paymentId = decodeURIComponent(verifyMatch[1]);
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const idempotencyKey = (req.headers && req.headers['idempotency-key']) || body.idempotencyKey || null;
    if (usePg) {
      if (!deps.db && !idempotencyKey) {
        return sendError(res, 'Idempotency-Key is required', 400, 'IDEMPOTENCY_KEY_REQUIRED');
      }
      const rawDecision = String(body.status || body.decision || '').toLowerCase().trim();
      const targetStatus = paymentVerificationDecision(rawDecision);
      const rejectReason = String(body.reason || body.note || '').trim();
      if (targetStatus === 'rejected' && !rejectReason) {
        return sendError(res, 'Rejection reason is required', 400, 'REASON_REQUIRED');
      }
      const paymentsRepo = deps.paymentsRepo || require('../../db/repositories').payments;
      const crSvc = deps.creditAndRefundService || createCreditAndRefundService({ db });

      const result = await db.withTransaction(async (client) => {
        const execVerify = async () => {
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
            if (!deps.db) {
              const err = new Error(`Payment is already '${payment.verification_status}'`);
              err.statusCode = 409;
              err.code = 'INVALID_PAYMENT_STATE';
              throw err;
            }
            return { payment, idempotentReplay: true };
          }
          let nextReceivingAccountId = payment.receiving_account_id;
          if (targetStatus === 'confirmed' && body.receivingAccountId) {
            const raCheck = await client.query(
              'SELECT id, business_unit_id, is_active FROM public.receiving_accounts WHERE id = $1 LIMIT 1',
              [body.receivingAccountId]
            );
            const raRow = raCheck.rows[0];
            if (!raRow || !raRow.is_active || String(raRow.business_unit_id) !== String(payment.business_unit_id)) {
              const err = new Error('Selected handover receiving account is invalid or inactive for this Business Unit.');
              err.statusCode = 400;
              err.code = 'INVALID_RECEIVING_ACCOUNT';
              throw err;
            }
            nextReceivingAccountId = raRow.id;
          }
          const isHandover = targetStatus === 'confirmed' && payment.custody_status === 'held_by_staff';
          const upd = isHandover
            ? await client.query(
                `UPDATE public.payments
                 SET verification_status = $1,
                     receiving_account_id = $2,
                     custody_status = 'handed_over',
                     handed_over_at = NOW(),
                     handed_over_by = $3
                 WHERE id = $4
                 RETURNING *`,
                [targetStatus, nextReceivingAccountId, actorName, paymentId]
              )
            : await client.query(
                `UPDATE public.payments SET verification_status = $1, receiving_account_id = $2 WHERE id = $3 RETURNING *`,
                [targetStatus, nextReceivingAccountId, paymentId]
              );
          const updatedPay = upd.rows[0];
          let receiptDocument = null;
          let autoAllocations = [];

          if (!deps.db) {
            await paymentsRepo.insertVerificationEvent({
              paymentId,
              eventType: targetStatus === 'confirmed' ? 'confirmed_by_admin' : 'rejected_by_admin',
              previousStatus: 'pending_verification',
              newStatus: targetStatus,
              reason: rejectReason || (targetStatus === 'confirmed' ? 'Confirmed by finance' : 'Rejected'),
              actor: actorName,
            }, client);
          }

          if (targetStatus === 'confirmed') {
            const requestedAllocations = body.allocations !== undefined
              ? normalizeRequestedAllocations(body.allocations, Number(payment.amount))
              : payment.requested_allocations;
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

            if (!deps.db) {
              receiptDocument = await crSvc.projectPaymentReceipt(client, updatedPay, actorName);
              autoAllocations = body.allocations !== undefined && requestedAllocations.length === 0
                ? []
                : await autoAllocateConfirmedPayment(client, {
                payment: updatedPay,
                crSvc,
                actorName,
                scope,
                explicitAllocations: requestedAllocations || null,
              });
            }
          }
          return { payment: updatedPay, receiptDocument, allocations: autoAllocations, idempotentReplay: false };
        };

        if (!deps.db && idempotencyKey) {
          const out = await runWithDbIdempotency(client, {
            operation: 'verify_payment',
            scopeId: paymentId,
            idempotencyKey,
            payload: {
              paymentId, decision: targetStatus, reason: rejectReason || null,
              receivingAccountId: body.receivingAccountId || null,
              allocations: body.allocations ?? null,
            },
            statusCode: 200,
            handler: execVerify,
          });
          return out.body;
        }
        return execVerify();
      });
      return sendSuccess(res, result);
    }
    const resData = receivables.verifyManualPayment(paymentId, { ...body, idempotencyKey, actor: actorName, scope });
    return sendSuccess(res, resData);
  }

  // Repair explicitly linked confirmed receipts only; never guess from amount or customer alone.
  const reconcileLinkedMatch = subPath.match(/^\/payments\/([^/]+)\/reconcile-linked$/);
  if (method === 'POST' && reconcileLinkedMatch) {
    orgScopeService.assertPermission(scope, 'finance.payment.allocate');
    if (!usePg) return sendError(res, 'Reconciliation requires the canonical database', 409, 'CANONICAL_DB_REQUIRED');
    const paymentId = decodeURIComponent(reconcileLinkedMatch[1]);
    const body = await readJsonBody(req);
    const idempotencyKey = requireIdempotencyKey(req, body);
    const crSvc = deps.creditAndRefundService || createCreditAndRefundService({ db });
    const out = await db.withTransaction(async client => {
      const payment = (await client.query('SELECT * FROM public.payments WHERE id = $1 FOR UPDATE', [paymentId])).rows[0];
      if (!payment) throw Object.assign(new Error('Payment not found'), { statusCode: 404, code: 'NOT_FOUND' });
      assertRecordBuAccess(scope, payment, 'Payment');
      if (payment.verification_status !== 'confirmed' || !payment.booking_id) {
        throw Object.assign(new Error('Only confirmed receipts with an original booking reference may be reconciled automatically.'), { statusCode: 409, code: 'MANUAL_REVIEW_REQUIRED' });
      }
      return runWithDbIdempotency(client, {
        operation: 'reconcile_linked_payment', scopeId: paymentId, idempotencyKey,
        payload: { paymentId }, statusCode: 200,
        handler: async () => {
          const allocations = await autoAllocateConfirmedPayment(client, { payment, crSvc, actorName, scope });
          return { allocations, reconciled: allocations.length > 0, paymentId };
        }
      });
    });
    return sendSuccess(res, out.body, out.statusCode);
  }

  // POST /api/v1/finance/payments/:id/allocate
  const allocMatch = subPath.match(/^\/payments\/([^/]+)\/allocate$/);
  if (method === 'POST' && allocMatch) {
    orgScopeService.assertPermission(scope, 'finance.payment.allocate');
    const paymentId = decodeURIComponent(allocMatch[1]);
    const body = await readJsonBody(req);
    const idempotencyKey = requireIdempotencyKey(req, body);
    if (usePg) {
      const crSvc = deps.creditAndRefundService || createCreditAndRefundService({ db });
      const out = await db.withTransaction(async (client) => {
        // Authoritative source-payment ownership check BEFORE idempotency-key recording
        if (!scope.isSuperadmin) {
          const authPayRes = await client.query(
            `SELECT id, business_unit_id FROM public.payments WHERE id = $1 LIMIT 1 FOR UPDATE`,
            [paymentId]
          );
          const authPay = authPayRes.rows[0];
          if (!authPay) {
            const err = new Error('Payment not found');
            err.statusCode = 404;
            err.code = 'NOT_FOUND';
            throw err;
          }
          assertRecordBuAccess(scope, authPay, 'Payment');
        }
        return runWithDbIdempotency(client, {
          operation: 'allocate_payment',
          scopeId: paymentId,
          idempotencyKey,
          payload: { paymentId, ...body },
          statusCode: 200,
          handler: () => crSvc.allocatePaymentToDocuments(client, {
            paymentId,
            allocations: body.allocations || [],
            idempotencyKey,
            actor: actorName,
            scope,
          }),
        });
      });
      return sendSuccess(res, out.body, out.statusCode);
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
    const revAllocStep = await adminStepUpService.checkStepUpForRequest({
      req, authContext, actionKey: 'finance.allocation.reverse', targetResourceId: allocationId, payload: body,
    });
    if (!revAllocStep.ok) {
      return sendError(res, revAllocStep.error, revAllocStep.statusCode || 403, revAllocStep.code || 'STEP_UP_REQUIRED', revAllocStep.policy);
    }
    if (usePg) {
      const crSvc = deps.creditAndRefundService || createCreditAndRefundService({ db });
      const resData = await db.withTransaction(client => crSvc.reverseAllocationV23(client, { allocationId, reason: body.reason, actor: actorName, scope }));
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

    const [invRes, advRes, bookRes] = await Promise.all([
      db.query(
        `SELECT i.*, i.document_number AS invoice_number, i.document_status AS status, c.contract_number, c.contract_type, c.status AS contract_status
         FROM public.billing_documents i
         LEFT JOIN public.contracts c ON c.id = i.contract_id
         WHERE i.customer_id = $1
           AND i.doc_type IN ('standard_service_bill', 'tax_invoice', 'bill_of_supply', 'debit_note')
           AND i.document_status = 'issued'
           AND i.outstanding_balance > 0
         ORDER BY i.due_date ASC`,
        [customerId]
      ),
      db.query(
        `SELECT i.*, i.document_number AS invoice_number, i.document_status AS status, c.contract_number, c.contract_type, c.status AS contract_status
         FROM public.billing_documents i
         LEFT JOIN public.contracts c ON c.id = i.contract_id
         WHERE i.customer_id = $1
           AND i.doc_type = 'advance_receipt'
           AND i.document_status = 'issued'
           AND i.outstanding_balance > 0
         ORDER BY i.due_date ASC`,
        [customerId]
      ),
      db.query(
        `SELECT b.id, b.start_date, b.end_date, b.total_amount, b.paid_amount,
                GREATEST(0, COALESCE(b.due_amount, COALESCE(b.total_amount, 0) - COALESCE(b.paid_amount, 0))) AS due_amount,
                b.status, b.contract_id
         FROM public.bookings b
         WHERE b.customer_id = $1
           AND LOWER(COALESCE(b.status, '')) <> 'cancelled'
           AND GREATEST(0, COALESCE(b.due_amount, COALESCE(b.total_amount, 0) - COALESCE(b.paid_amount, 0))) > 0
           AND NOT EXISTS (
             SELECT 1 FROM public.billing_documents bd
             WHERE (bd.booking_id = b.id OR (b.contract_id IS NOT NULL AND bd.contract_id = b.contract_id))
               AND bd.doc_type IN ('standard_service_bill', 'tax_invoice', 'bill_of_supply', 'debit_note')
               AND bd.document_status = 'issued'
           )
         ORDER BY b.start_date DESC`,
        [customerId]
      ),
    ]);
    const canonicalTotal = invRes.rows.reduce((s, r) => s + Number(r.outstanding_balance || 0), 0);
    const advanceRenewalTotal = advRes.rows.reduce((s, r) => s + Number(r.outstanding_balance || 0), 0);
    const legacyTotal = bookRes.rows.reduce((s, r) => s + Number(r.due_amount || 0), 0);
    return sendSuccess(res, {
      customerId,
      customerName: customer.name,
      canonicalInvoices: invRes.rows,
      canonicalOutstandingTotal: Math.round((canonicalTotal + Number.EPSILON) * 100) / 100,
      advanceRenewalDocuments: advRes.rows,
      advanceRenewalPendingTotal: Math.round((advanceRenewalTotal + Number.EPSILON) * 100) / 100,
      advanceRenewalPendingCount: advRes.rows.length,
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
      const invConds = [
        `doc_type IN ('standard_service_bill', 'tax_invoice', 'bill_of_supply', 'debit_note')`,
        `document_status = 'issued'`,
        `outstanding_balance > 0`
      ];
      const invParams = [];
      const bConds = [
        `LOWER(COALESCE(b.status, '')) <> 'cancelled'`,
        `GREATEST(0, COALESCE(b.due_amount, COALESCE(b.total_amount, 0) - COALESCE(b.paid_amount, 0))) > 0`,
        `NOT EXISTS (
          SELECT 1 FROM public.billing_documents bd
          WHERE (bd.booking_id = b.id OR (b.contract_id IS NOT NULL AND bd.contract_id = b.contract_id))
            AND bd.doc_type IN ('standard_service_bill', 'tax_invoice', 'bill_of_supply', 'debit_note')
            AND bd.document_status = 'issued'
        )`
      ];
      const bParams = [];

      if (businessUnitId) {
        invParams.push(businessUnitId);
        invConds.push(`business_unit_id = $${invParams.length}`);
        bParams.push(businessUnitId);
        bConds.push(`b.business_unit_id = $${bParams.length}`);
      } else if (!scope.isSuperadmin) {
        const buList = Array.from(scope.businessUnitIds);
        invParams.push(buList);
        invConds.push(`business_unit_id = ANY($${invParams.length}::uuid[])`);
        bParams.push(buList);
        bConds.push(`b.business_unit_id = ANY($${bParams.length}::uuid[])`);
      }

      if (!scope.isSuperadmin && scope.cityIds && scope.cityIds.size > 0) {
        const cityList = Array.from(scope.cityIds);
        invParams.push(cityList);
        invConds.push(`(city_id IS NULL OR city_id = ANY($${invParams.length}::uuid[]))`);
        bParams.push(cityList);
        bConds.push(`(b.city_id IS NULL OR b.city_id = ANY($${bParams.length}::uuid[]))`);
      }

      const [invAgg, bAgg, invRowsRes, bRowsRes] = await Promise.all([
        db.query(`SELECT COUNT(*)::int AS cnt, COALESCE(SUM(outstanding_balance),0)::numeric AS outstanding FROM public.billing_documents WHERE ${invConds.join(' AND ')}`, invParams),
        db.query(`SELECT COUNT(*)::int AS cnt, COALESCE(SUM(GREATEST(0, COALESCE(b.due_amount, COALESCE(b.total_amount, 0) - COALESCE(b.paid_amount, 0)))),0)::numeric AS due_total FROM public.bookings b WHERE ${bConds.join(' AND ')}`, bParams),
        db.query(
          `SELECT bd.id, bd.document_number AS invoice_number, bd.doc_type, bd.customer_id,
                  cust.name AS customer_name, cust.phone AS customer_phone,
                  bd.total_amount, bd.outstanding_balance AS due_amount,
                  bd.due_date, bd.issue_date, 'invoice' AS item_kind
           FROM public.billing_documents bd
           LEFT JOIN public.customers cust ON cust.id = bd.customer_id
           WHERE ${invConds.map((c) => c.replace(/\b(doc_type|document_status|outstanding_balance|business_unit_id|city_id)\b/g, 'bd.$1')).join(' AND ')}
           ORDER BY bd.due_date ASC NULLS LAST, bd.outstanding_balance DESC
           LIMIT 50`,
          invParams
        ),
        db.query(
          `SELECT b.id, b.customer_id,
                  cust.name AS customer_name, cust.phone AS customer_phone,
                  b.start_date, b.end_date, b.total_amount,
                  GREATEST(0, COALESCE(b.due_amount, COALESCE(b.total_amount, 0) - COALESCE(b.paid_amount, 0))) AS due_amount,
                  'booking' AS item_kind
           FROM public.bookings b
           LEFT JOIN public.customers cust ON cust.id = b.customer_id
           WHERE ${bConds.join(' AND ')}
           ORDER BY b.end_date ASC NULLS LAST, due_amount DESC
           LIMIT 50`,
          bParams
        ),
      ]);
      const invOut = Number(invAgg.rows[0]?.outstanding || 0);
      const bookDue = Number(bAgg.rows[0]?.due_total || 0);
      const receivablesList = [
        ...invRowsRes.rows.map((row) => ({ ...row, kind: 'invoice' })),
        ...bRowsRes.rows.map((row) => ({ ...row, kind: 'booking', booking_id: row.id })),
      ].sort((a, b) => Number(b.due_amount || 0) - Number(a.due_amount || 0)).slice(0, 80);
      return sendSuccess(res, {
        persistenceMode: 'postgresql',
        invoiceOutstandingCount: invAgg.rows[0]?.cnt || 0,
        invoiceOutstandingTotal: invOut,
        bookingDueCount: bAgg.rows[0]?.cnt || 0,
        bookingDueTotal: bookDue,
        totalOutstanding: Math.round(((invOut + bookDue) + Number.EPSILON) * 100) / 100,
        receivables: receivablesList,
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
    orgScopeService.assertPermission(scope, 'finance.refund.request');
    const body = await readJsonBody(req);
    const idempotencyKey = requireIdempotencyKey(req, body);
    if (usePg) {
      const crSvc = deps.creditAndRefundService || createCreditAndRefundService({ db });
      const out = await db.withTransaction((client) =>
        runWithDbIdempotency(client, {
          operation: 'request_refund',
          scopeId: body.sourceId || body.creditBalanceId || body.paymentId || 'global',
          idempotencyKey,
          payload: body,
          statusCode: 201,
          handler: () => crSvc.requestRefund(client, {
            sourceType: body.sourceType || (body.creditBalanceId ? 'customer_credit' : 'unallocated_payment'),
            sourceId: body.sourceId || body.creditBalanceId || body.paymentId,
            amount: body.amount,
            reason: body.reason,
            idempotencyKey,
            actor: actorName,
            mixedSourceIds: body.sourceIds || null
          }),
        })
      );
      return sendSuccess(res, out.body, out.statusCode);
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
    const idempotencyKey = requireIdempotencyKey(req, body);
    if (usePg) {
      const refRes = await db.query('SELECT id, business_unit_id FROM public.refund_requests WHERE id = $1 LIMIT 1', [refundId]);
      const refRow = refRes.rows[0];
      if (!refRow) return sendError(res, 'Refund request not found', 404, 'NOT_FOUND');
      assertRecordBuAccess(scope, refRow, 'Refund request');
      const crSvc = deps.creditAndRefundService || createCreditAndRefundService({ db });
      const decision = body.decision || (body.approved === false ? 'reject' : 'approve');
      const out = await db.withTransaction((client) =>
        runWithDbIdempotency(client, {
          operation: 'decide_refund',
          scopeId: refundId,
          idempotencyKey,
          payload: { refundId, decision, reason: body.reason || null },
          statusCode: 200,
          handler: () => crSvc.decideRefund(client, {
            refundId,
            decision,
            reason: body.reason || null,
            idempotencyKey,
            actor: actorName,
            actorRole: scope.role
          }),
        })
      );
      return sendSuccess(res, { ...out.body, persistenceMode: 'postgresql' }, out.statusCode);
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
      const invConds = [
        `doc_type IN ('standard_service_bill', 'tax_invoice', 'bill_of_supply', 'debit_note')`,
        `document_status = 'issued'`,
      ];
      if (buWhere) invConds.push(buWhere);
      const invWhere = `WHERE ${invConds.join(' AND ')}`;
      const bookingWhere = buWhere
        ? `WHERE LOWER(COALESCE(status, '')) <> 'cancelled' AND ${buWhere}`
        : `WHERE LOWER(COALESCE(status, '')) <> 'cancelled'`;
      const payWhere = buWhere
        ? `WHERE verification_status IN ('confirmed','verified','approved') AND ${buWhere}`
        : `WHERE verification_status IN ('confirmed','verified','approved')`;

      const [bRes, iRes, pRes, lRes] = await Promise.all([
        db.query(`SELECT COUNT(*)::int AS count, COALESCE(SUM(total_amount),0)::numeric AS total_amount, COALESCE(SUM(paid_amount),0)::numeric AS paid_amount, COALESCE(SUM(due_amount),0)::numeric AS due_amount FROM public.bookings ${bookingWhere}`, buParams),
        db.query(`SELECT COUNT(*)::int AS count, COALESCE(SUM(total_amount),0)::numeric AS total_amount, COALESCE(SUM(outstanding_balance),0)::numeric AS outstanding_balance FROM public.billing_documents ${invWhere}`, buParams),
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
