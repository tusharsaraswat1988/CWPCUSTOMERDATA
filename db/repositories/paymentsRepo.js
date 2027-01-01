/**
 * Repository for Phase 1A Operational Financial Subledger:
 * business_units, receiving_accounts, document_sequences,
 * payments, payment_verification_events, payment_correction_events,
 * payment_allocations, and v_payments_effective.
 */

'use strict';

const db = require('../index');

function getCurrentFinancialYear(dateStr = null) {
  const d = dateStr ? new Date(`${String(dateStr).slice(0, 10)}T00:00:00Z`) : new Date();
  const year = d.getUTCFullYear();
  const month = d.getUTCMonth() + 1;
  const startYear = month >= 4 ? year : year - 1;
  const endShort = String((startYear + 1) % 100).padStart(2, '0');
  return `${startYear}-${endShort}`;
}

async function listBusinessUnits({ includeInactive = false, client = null } = {}) {
  const runner = client || db;
  const where = includeInactive ? '' : 'WHERE is_active = TRUE';
  const res = await runner.query(
    `SELECT * FROM public.business_units ${where} ORDER BY code ASC`
  );
  return res.rows;
}

async function findBusinessUnitById(id, client = null) {
  const runner = client || db;
  const res = await runner.query('SELECT * FROM public.business_units WHERE id = $1 LIMIT 1', [id]);
  return res.rows[0] || null;
}

async function saveBusinessUnit({ id = null, code, name, city, stateName, stateCode, legalEntityName, gstin = null, receiptPrefix = 'RCPT', isActive = true }, client = null) {
  const runner = client || db;
  if (id) {
    const res = await runner.query(
      `UPDATE public.business_units
       SET name = $2, city = $3, state_name = $4, state_code = $5,
           legal_entity_name = $6, gstin = $7, receipt_prefix = $8, is_active = $9,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $1 RETURNING *`,
      [id, name, city, stateName, stateCode, legalEntityName, gstin, receiptPrefix, isActive]
    );
    return res.rows[0] || null;
  }
  const res = await runner.query(
    `INSERT INTO public.business_units (code, name, city, state_name, state_code, legal_entity_name, gstin, receipt_prefix, is_active)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     RETURNING *`,
    [code.toUpperCase(), name, city, stateName, stateCode, legalEntityName, gstin, receiptPrefix, isActive]
  );
  return res.rows[0];
}

async function listReceivingAccounts({ businessUnitId = null, includeInactive = false, client = null } = {}) {
  const runner = client || db;
  const conds = [];
  const params = [];
  if (businessUnitId) {
    params.push(businessUnitId);
    conds.push(`ra.business_unit_id = $${params.length}`);
  }
  if (!includeInactive) {
    conds.push('ra.is_active = TRUE');
  }
  const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
  const res = await runner.query(
    `SELECT ra.*, bu.code AS business_unit_code, bu.name AS business_unit_name
     FROM public.receiving_accounts ra
     JOIN public.business_units bu ON ra.business_unit_id = bu.id
     ${where}
     ORDER BY bu.code ASC, ra.account_type ASC, ra.is_default DESC, ra.name ASC`,
    params
  );
  return res.rows;
}

async function findReceivingAccountById(id, client = null) {
  const runner = client || db;
  const res = await runner.query('SELECT * FROM public.receiving_accounts WHERE id = $1 LIMIT 1', [id]);
  return res.rows[0] || null;
}

async function saveReceivingAccount({ id = null, businessUnitId, name, accountType, accountIdentifier, ifscCode = null, upiId = null, isDefault = false, isActive = true }, client = null) {
  const runner = client || db;
  if (isDefault && isActive) {
    await runner.query(
      `UPDATE public.receiving_accounts
       SET is_default = FALSE, updated_at = CURRENT_TIMESTAMP
       WHERE business_unit_id = $1 AND account_type = $2 AND is_default = TRUE`,
      [businessUnitId, accountType]
    );
  }
  if (id) {
    const res = await runner.query(
      `UPDATE public.receiving_accounts
       SET name = $2, account_type = $3, account_identifier = $4, ifsc_code = $5,
           upi_id = $6, is_default = $7, is_active = $8, updated_at = CURRENT_TIMESTAMP
       WHERE id = $1 RETURNING *`,
      [id, name, accountType, accountIdentifier, ifscCode, upiId, isDefault, isActive]
    );
    return res.rows[0] || null;
  }
  const res = await runner.query(
    `INSERT INTO public.receiving_accounts (business_unit_id, name, account_type, account_identifier, ifsc_code, upi_id, is_default, is_active)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
    [businessUnitId, name, accountType, accountIdentifier, ifscCode, upiId, isDefault, isActive]
  );
  return res.rows[0];
}

async function allocateDocumentNumber({ businessUnitId, docType = 'receipt', paymentDate = null }, client) {
  const fy = getCurrentFinancialYear(paymentDate);
  const bu = await findBusinessUnitById(businessUnitId, client);
  if (!bu) throw new Error(`Business unit '${businessUnitId}' not found.`);
  const res = await client.query(
    `INSERT INTO public.document_sequences (business_unit_id, financial_year, doc_type, last_seq)
     VALUES ($1, $2, $3, 1)
     ON CONFLICT (business_unit_id, financial_year, doc_type)
     DO UPDATE SET last_seq = public.document_sequences.last_seq + 1, updated_at = CURRENT_TIMESTAMP
     RETURNING last_seq`,
    [businessUnitId, fy, docType]
  );
  const seq = String(res.rows[0].last_seq).padStart(4, '0');
  const shortFy = `${fy.slice(2, 4)}-${fy.slice(5, 7)}`;
  const prefix = bu.receipt_prefix || bu.code;
  const tag = docType === 'receipt' ? 'RCPT' : docType.toUpperCase();
  return `${prefix}/${tag}/${shortFy}/${seq}`;
}

async function findPaymentByIdempotencyKey(idempotencyKey, client = null) {
  if (!idempotencyKey) return null;
  const runner = client || db;
  const res = await runner.query('SELECT id FROM public.payments WHERE idempotency_key = $1 LIMIT 1', [idempotencyKey]);
  if (!res.rows[0]) return null;
  return findEffectivePaymentById(res.rows[0].id, runner);
}

async function findAllocationByIdempotencyKey(idempotencyKey, client = null) {
  if (!idempotencyKey) return null;
  const runner = client || db;
  const res = await runner.query('SELECT * FROM public.payment_allocations WHERE idempotency_key = $1 LIMIT 1', [idempotencyKey]);
  return res.rows[0] || null;
}

async function findCorrectionEventByIdempotencyKey(idempotencyKey, client = null) {
  if (!idempotencyKey) return null;
  const runner = client || db;
  const res = await runner.query('SELECT * FROM public.payment_correction_events WHERE idempotency_key = $1 LIMIT 1', [idempotencyKey]);
  return res.rows[0] || null;
}

async function checkAdminBusinessUnitAccess(adminSess, businessUnitId, client = null) {
  if (!adminSess) return false;
  const role = String(adminSess.adminRole || adminSess.role || '').toLowerCase();
  const userId = adminSess.adminId || adminSess.adminUserId || adminSess.id;
  if (!userId || !/^[0-9a-f]{8}-[0-9a-f]{4}/i.test(String(userId))) {
    return false;
  }
  if (!businessUnitId || businessUnitId === 'all') {
    if (role === 'superadmin') return true;
  }
  const runner = client || db;
  const accessRes = await runner.query(
    `SELECT business_unit_id FROM public.user_business_unit_access WHERE admin_user_id = $1 AND is_active = TRUE`,
    [userId]
  );
  if (accessRes.rows.length === 0) {
    return role === 'superadmin';
  }
  if (!businessUnitId || businessUnitId === 'all') return false;
  return accessRes.rows.some(r => r.business_unit_id === businessUnitId);
}

async function insertPayment(data, client) {
  const res = await client.query(
    `INSERT INTO public.payments (
       business_unit_id, receipt_number, customer_id, booking_id, currency_code,
       amount, payment_mode, receiving_account_id, payment_date, reference_no,
       verification_status, collected_by_staff_id, recorded_by, notes, idempotency_key
     ) VALUES ($1,$2,$3,$4,'INR',$5,$6,$7,$8::date,$9,$10,$11,$12,$13,$14)
     RETURNING *`,
    [
      data.businessUnitId,
      data.receiptNumber,
      data.customerId,
      data.bookingId || null,
      data.amount,
      data.paymentMode,
      data.receivingAccountId,
      data.paymentDate,
      data.referenceNo || null,
      data.verificationStatus || 'confirmed',
      data.collectedByStaffId || null,
      data.recordedBy || 'admin',
      data.notes || null,
      data.idempotencyKey || null
    ]
  );
  return res.rows[0];
}

async function insertVerificationEvent(data, client) {
  const res = await client.query(
    `INSERT INTO public.payment_verification_events (
       payment_id, event_type, previous_status, new_status, reason, actor
     ) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
    [data.paymentId, data.eventType, data.previousStatus || null, data.newStatus, data.reason || null, data.actor]
  );
  return res.rows[0];
}

async function insertCorrectionEvent(data, client) {
  const res = await client.query(
    `INSERT INTO public.payment_correction_events (
       payment_id, event_type, effective_receiving_account_id, effective_payment_date, reason, actor, idempotency_key
     ) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
    [
      data.paymentId,
      data.eventType,
      data.effectiveReceivingAccountId || null,
      data.effectivePaymentDate || null,
      data.reason,
      data.actor,
      data.idempotencyKey || null
    ]
  );
  return res.rows[0];
}

async function updatePaymentVerificationStatus(paymentId, nextStatus, client) {
  const res = await client.query(
    `UPDATE public.payments SET verification_status = $2 WHERE id = $1 RETURNING *`,
    [paymentId, nextStatus]
  );
  return res.rows[0] || null;
}

async function insertAllocation(data, client) {
  const res = await client.query(
    `INSERT INTO public.payment_allocations (
       payment_id, booking_id, invoice_id, contract_id, allocated_amount, status, allocated_by, idempotency_key
     ) VALUES ($1,$2,$3,$4,$5,'active',$6,$7) RETURNING *`,
    [data.paymentId, data.bookingId || null, data.invoiceId || null, data.contractId || null, data.allocatedAmount, data.allocatedBy, data.idempotencyKey || null]
  );
  return res.rows[0];
}

async function reverseAllocation(allocationId, actor, reason, client) {
  const res = await client.query(
    `UPDATE public.payment_allocations
     SET status = 'reversed', reversed_by = $2, reversed_at = CURRENT_TIMESTAMP, reversal_reason = $3
     WHERE id = $1 AND status = 'active'
     RETURNING *`,
    [allocationId, actor, reason || 'Reversed']
  );
  return res.rows[0] || null;
}

async function findEffectivePaymentById(id, client = null) {
  const runner = client || db;
  const res = await runner.query('SELECT * FROM public.v_payments_effective WHERE id = $1 LIMIT 1', [id]);
  return res.rows[0] || null;
}

async function listEffectivePayments({
  businessUnitId = null,
  customerId = null,
  verificationStatus = null,
  onlyUnallocated = false,
  search = null,
  limit = 200,
  offset = 0,
  client = null
} = {}) {
  const runner = client || db;
  const conds = [];
  const params = [];
  if (businessUnitId && businessUnitId !== 'all') {
    params.push(businessUnitId);
    conds.push(`business_unit_id = $${params.length}`);
  }
  if (customerId) {
    params.push(customerId);
    conds.push(`customer_id = $${params.length}`);
  }
  if (verificationStatus && verificationStatus !== 'all') {
    params.push(verificationStatus);
    conds.push(`verification_status = $${params.length}`);
  }
  if (onlyUnallocated) {
    conds.push(`verification_status = 'confirmed' AND unallocated_credit_amount > 0`);
  }
  if (search && search.trim()) {
    params.push(`%${search.trim().toLowerCase()}%`);
    const i = params.length;
    conds.push(`(LOWER(receipt_number) LIKE $${i} OR LOWER(customer_name) LIKE $${i} OR COALESCE(customer_phone,'') LIKE $${i} OR LOWER(COALESCE(reference_no,'')) LIKE $${i})`);
  }
  const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
  params.push(limit, offset);
  const res = await runner.query(
    `SELECT vpe.*, (SELECT p.requested_allocations FROM public.payments p WHERE p.id = vpe.id) AS requested_allocations
     FROM public.v_payments_effective vpe
     ${where} ORDER BY effective_payment_date DESC, recorded_at DESC LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params
  );
  return res.rows;
}

async function listAllocations({ paymentId = null, bookingId = null, invoiceId = null, contractId = null, includeReversed = false, client = null } = {}) {
  const runner = client || db;
  const conds = [];
  const params = [];
  if (paymentId) {
    params.push(paymentId);
    conds.push(`pa.payment_id = $${params.length}`);
  }
  if (bookingId) {
    params.push(bookingId);
    conds.push(`pa.booking_id = $${params.length}`);
  }
  if (invoiceId) {
    params.push(invoiceId);
    conds.push(`pa.invoice_id = $${params.length}`);
  }
  if (contractId) {
    params.push(contractId);
    conds.push(`pa.contract_id = $${params.length}`);
  }
  if (!includeReversed) {
    conds.push(`pa.status = 'active'`);
  }
  const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
  const res = await runner.query(
    `SELECT pa.*, p.receipt_number, p.payment_mode, p.payment_date, p.verification_status,
            b.total_amount AS booking_total_amount, b.status AS booking_status,
            inv.document_number AS invoice_number, inv.doc_type AS invoice_doc_type, inv.outstanding_balance AS invoice_outstanding_balance, b.start_date AS booking_start_date, b.end_date AS booking_end_date, pkg.name AS package_name, srv.name AS service_name, ct.contract_number
     FROM public.payment_allocations pa
     JOIN public.payments p ON pa.payment_id = p.id
     LEFT JOIN public.bookings b ON pa.booking_id = b.id
     LEFT JOIN public.billing_documents inv ON pa.invoice_id = inv.id LEFT JOIN public.packages pkg ON pkg.id = b.package_id LEFT JOIN public.services srv ON srv.id = b.service_id LEFT JOIN public.contracts ct ON ct.id = COALESCE(pa.contract_id, inv.contract_id, b.contract_id)
     ${where}
     ORDER BY pa.allocated_at DESC`,
    params
  );
  return res.rows;
}

async function listPaymentEvents(paymentId, client = null) {
  const runner = client || db;
  const verRes = await runner.query(
    `SELECT 'verification' AS kind, id, event_type, previous_status, new_status, reason, actor, created_at
     FROM public.payment_verification_events WHERE payment_id = $1`,
    [paymentId]
  );
  const corRes = await runner.query(
    `SELECT 'correction' AS kind, pce.id, pce.event_type, pce.effective_receiving_account_id,
            ra.name AS effective_account_name, pce.effective_payment_date, pce.reason, pce.actor, pce.created_at
     FROM public.payment_correction_events pce
     LEFT JOIN public.receiving_accounts ra ON pce.effective_receiving_account_id = ra.id
     WHERE pce.payment_id = $1`,
    [paymentId]
  );
  return [...verRes.rows, ...corRes.rows].sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
}

async function recalculateBookingPaymentSummary(bookingId, client) {
  if (!bookingId) return null;
  const bRes = await client.query('SELECT * FROM public.bookings WHERE id = $1 FOR UPDATE', [bookingId]);
  const booking = bRes.rows[0];
  if (!booking) return null;

  const allocRes = await client.query(
    `SELECT COALESCE(SUM(pa.allocated_amount), 0)::NUMERIC(12,2) AS paid
     FROM public.payment_allocations pa
     JOIN public.payments p ON pa.payment_id = p.id
     LEFT JOIN public.billing_documents bd ON bd.id = pa.invoice_id
     WHERE COALESCE(pa.booking_id, bd.booking_id) = $1 AND pa.status = 'active' AND p.verification_status = 'confirmed'`,
    [bookingId]
  );
  const confirmedPaid = Number(allocRes.rows[0]?.paid || 0);
  const totalAmt = Math.max(0, Number(booking.total_amount || 0));

  const dueAmt = Math.max(0, Number((totalAmt - confirmedPaid).toFixed(2)));

  // Preserve legacy_unverified classification when no real confirmed payments exist,
  // while still enforcing total_amount = paid_amount + due_amount.
  if (booking.historical_classification === 'legacy_unverified' && confirmedPaid === 0) {
    const updLegacy = await client.query(
      `UPDATE public.bookings
       SET paid_amount = 0,
           due_amount = $2::numeric,
           payment_status = CASE WHEN $2::numeric = 0 THEN 'unpaid' ELSE payment_status END,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $1
       RETURNING *`,
      [bookingId, dueAmt]
    );
    return updLegacy.rows[0] || booking;
  }
  let nextPayStatus = 'unpaid';
  if (confirmedPaid > totalAmt && totalAmt >= 0) {
    nextPayStatus = 'overpaid';
  } else if (totalAmt > 0 && confirmedPaid >= totalAmt) {
    nextPayStatus = 'paid';
  } else if (confirmedPaid > 0) {
    nextPayStatus = 'partial';
  }

  const upd = await client.query(
    `UPDATE public.bookings
     SET paid_amount = $2::numeric,
         due_amount = $3::numeric,
         payment_status = $4,
         historical_classification = CASE WHEN $2::numeric > 0 THEN 'verified' ELSE historical_classification END,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = $1
     RETURNING *`,
    [bookingId, confirmedPaid, dueAmt, nextPayStatus]
  );
  return upd.rows[0];
}

const RECEIVABLE_DOC_TYPES_SQL = `('standard_service_bill', 'tax_invoice', 'bill_of_supply', 'debit_note')`;

async function getFinanceKpis({ businessUnitId = null, customerId = null, client = null, asOfDate = null } = {}) {
  const runner = client || db;
  const hasBu = Boolean(businessUnitId && businessUnitId !== 'all');
  const buFilter = hasBu ? 'AND business_unit_id = $1' : '';
  const params = hasBu ? [businessUnitId] : [];
  if (customerId) params.push(customerId);
  const customerFilter = customerId ? "AND customer_id = $" + params.length : "";
  const effectiveDate = asOfDate && /^\d{4}-\d{2}-\d{2}$/.test(String(asOfDate))
    ? String(asOfDate)
    : new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

  const payRes = await runner.query(
    `SELECT
       COALESCE(SUM(amount) FILTER (WHERE verification_status = 'confirmed'), 0)::NUMERIC(12,2) AS confirmed_collections,
       COUNT(*) FILTER (WHERE verification_status = 'confirmed')::int AS confirmed_count,
       COALESCE(SUM(amount) FILTER (WHERE verification_status = 'pending_verification'), 0)::NUMERIC(12,2) AS pending_verification_amount,
       COUNT(*) FILTER (WHERE verification_status = 'pending_verification')::int AS pending_verification_count,
       COALESCE(SUM(unallocated_credit_amount) FILTER (WHERE verification_status = 'confirmed'), 0)::NUMERIC(12,2) AS unallocated_credit_amount,
       COUNT(*) FILTER (WHERE verification_status = 'confirmed' AND unallocated_credit_amount > 0)::int AS unallocated_credit_count
     FROM public.v_payments_effective
     WHERE 1=1 ${buFilter} ${customerFilter}`,
    params
  );

  const tblRes = await runner.query(
    `SELECT (to_regclass('public.billing_documents') IS NOT NULL) AS has_billing_docs`
  );
  const hasBillingDocs = Boolean(tblRes.rows && tblRes.rows[0] && tblRes.rows[0].has_billing_docs);

  const notAlreadyInvoicedClause = hasBillingDocs
    ? `AND NOT EXISTS (
         SELECT 1 FROM public.billing_documents bd
         WHERE (bd.booking_id = b.id OR (b.contract_id IS NOT NULL AND bd.contract_id = b.contract_id))
           AND bd.doc_type IN ${RECEIVABLE_DOC_TYPES_SQL}
           AND bd.document_status = 'issued'
       )`
    : '';

  const bookingBuFilter = hasBu ? 'AND b.business_unit_id = $1' : '';
  const bookingCustomerFilter = customerId ? 'AND b.customer_id = $' + params.length : '';
  const legRes = await runner.query(
    `SELECT
       COALESCE(SUM(b.total_amount) FILTER (WHERE b.historical_classification = 'legacy_unverified'), 0)::NUMERIC(12,2) AS legacy_unverified_amount,
       COUNT(*) FILTER (WHERE b.historical_classification = 'legacy_unverified')::int AS legacy_unverified_count,
       COALESCE(SUM(GREATEST(0, COALESCE(b.due_amount, COALESCE(b.total_amount, 0) - COALESCE(b.paid_amount, 0))))
         FILTER (WHERE LOWER(COALESCE(b.status, '')) = 'active'
           AND GREATEST(0, COALESCE(b.due_amount, COALESCE(b.total_amount, 0) - COALESCE(b.paid_amount, 0))) > 0
           ${notAlreadyInvoicedClause}), 0)::NUMERIC(12,2) AS active_dues_amount,
       COUNT(*)
         FILTER (WHERE LOWER(COALESCE(b.status, '')) = 'active'
           AND GREATEST(0, COALESCE(b.due_amount, COALESCE(b.total_amount, 0) - COALESCE(b.paid_amount, 0))) > 0
           ${notAlreadyInvoicedClause})::int AS active_dues_count,
       COALESCE(SUM(GREATEST(0, COALESCE(b.due_amount, COALESCE(b.total_amount, 0) - COALESCE(b.paid_amount, 0))))
         FILTER (WHERE LOWER(COALESCE(b.status, '')) <> 'cancelled'
           AND GREATEST(0, COALESCE(b.due_amount, COALESCE(b.total_amount, 0) - COALESCE(b.paid_amount, 0))) > 0
           ${notAlreadyInvoicedClause}), 0)::NUMERIC(12,2) AS open_booking_dues_amount,
       COUNT(*)
         FILTER (WHERE LOWER(COALESCE(b.status, '')) <> 'cancelled'
           AND GREATEST(0, COALESCE(b.due_amount, COALESCE(b.total_amount, 0) - COALESCE(b.paid_amount, 0))) > 0
           ${notAlreadyInvoicedClause})::int AS open_booking_dues_count
     FROM public.bookings b
     WHERE 1=1 ${bookingBuFilter} ${bookingCustomerFilter}`,
    params
  );

  let invoiceRow = {
    invoice_open_amount: 0,
    invoice_open_count: 0,
    overdue_invoices_amount: 0,
    overdue_invoices_count: 0
  };
  if (hasBillingDocs) {
    const invParams = hasBu ? [effectiveDate, businessUnitId] : [effectiveDate];
    if (customerId) invParams.push(customerId);
    const invBuFilter = hasBu ? 'AND business_unit_id = $2' : '';
    const invCustomerFilter = customerId ? 'AND customer_id = $' + invParams.length : '';
    const invRes = await runner.query(
      `SELECT
         COALESCE(SUM(outstanding_balance), 0)::NUMERIC(12,2) AS invoice_open_amount,
         COUNT(*)::int AS invoice_open_count,
         COALESCE(SUM(outstanding_balance) FILTER (WHERE due_date < $1::date), 0)::NUMERIC(12,2) AS overdue_invoices_amount,
         COUNT(*) FILTER (WHERE due_date < $1::date)::int AS overdue_invoices_count
       FROM public.billing_documents
       WHERE doc_type IN ${RECEIVABLE_DOC_TYPES_SQL}
         AND document_status = 'issued'
         AND outstanding_balance > 0
         ${invBuFilter} ${invCustomerFilter}`,
      invParams
    );
    invoiceRow = invRes.rows[0] || invoiceRow;
  }

  const legRow = legRes.rows[0] || {};
  const openBookingDuesAmount = Number(legRow.open_booking_dues_amount || 0);
  const openBookingDuesCount = Number(legRow.open_booking_dues_count || 0);
  const invoiceOpenAmount = Number(invoiceRow.invoice_open_amount || 0);
  const invoiceOpenCount = Number(invoiceRow.invoice_open_count || 0);
  const totalReceivablesAmount = Math.round(((openBookingDuesAmount + invoiceOpenAmount) + Number.EPSILON) * 100) / 100;
  const totalReceivablesCount = openBookingDuesCount + invoiceOpenCount;

  return {
    ...(payRes.rows[0] || {}),
    ...legRow,
    ...invoiceRow,
    total_receivables_amount: totalReceivablesAmount.toFixed(2),
    total_receivables_count: totalReceivablesCount
  };
}

module.exports = {
  getCurrentFinancialYear,
  listBusinessUnits,
  findBusinessUnitById,
  saveBusinessUnit,
  listReceivingAccounts,
  findReceivingAccountById,
  saveReceivingAccount,
  allocateDocumentNumber,
  findPaymentByIdempotencyKey,
  findAllocationByIdempotencyKey,
  findCorrectionEventByIdempotencyKey,
  checkAdminBusinessUnitAccess,
  insertPayment,
  insertVerificationEvent,
  insertCorrectionEvent,
  updatePaymentVerificationStatus,
  insertAllocation,
  reverseAllocation,
  findEffectivePaymentById,
  listEffectivePayments,
  listAllocations,
  listPaymentEvents,
  recalculateBookingPaymentSummary,
  getFinanceKpis
};
