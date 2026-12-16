/**
 * Track B1 — Workstream E: Financial Ledger, GST Invoices & Receivables PostgreSQL Adapter
 * Target Migration: 055_phase6_financial_gst_receivables.sql (NOT YET EXECUTED)
 *
 * Enforces:
 *   - Append-only financial_ledger_entries
 *   - Configurable gst_tax_policies (NO hardcoded GST rates)
 *   - Invoice receivable invariant:
 *       total_amount = allocated_amount + credited_amount + written_off_amount + outstanding_balance
 *   - Phase 1A/1B manual payment integrity:
 *       pending_verification / unverified payments NEVER count as confirmed or get allocated/refunded
 *   - Parameterized SQL, explicit transactions, idempotency, zero silent fallback
 */
'use strict';

const defaultDb = require('../index');
const { withTransaction, createPersistenceUnavailableError } = require('./catalogueEntitlementsPgRepo');

function isConfirmedVerificationStatus(status) {
  const s = String(status || '').toLowerCase().trim();
  return s === 'confirmed' || s === 'verified' || s === 'approved';
}

function createFinanceGstPgRepo({ db = defaultDb } = {}) {
  async function checkReadiness(client = null) {
    const runner = client || db;
    const res = await runner.query(
      `SELECT (
         to_regclass('public.financial_ledger_entries') IS NOT NULL AND
         to_regclass('public.gst_tax_policies') IS NOT NULL AND
         to_regclass('public.invoices') IS NOT NULL AND
         to_regclass('public.invoice_lines') IS NOT NULL AND
         to_regclass('public.refund_requests') IS NOT NULL AND
         to_regclass('public.write_off_records') IS NOT NULL
       ) AS ready`
    );
    return {
      ready: Boolean(res.rows[0] && res.rows[0].ready),
      persistenceMode: res.rows[0] && res.rows[0].ready ? 'postgresql' : 'unavailable',
      requiredMigration: '055_phase6_financial_gst_receivables.sql',
    };
  }

  async function assertReady(client = null) {
    const status = await checkReadiness(client);
    if (!status.ready) {
      throw createPersistenceUnavailableError('Phase 6 PostgreSQL schema (migration 055) is not ready');
    }
    return status;
  }

  /**
   * Appends an immutable entry to financial_ledger_entries (idempotent by idempotency_key).
   */
  async function appendLedgerEntry(input, client = null) {
    const exec = async (c) => {
      await assertReady(c);
      if (input.idempotencyKey) {
        const dup = await c.query(
          `SELECT * FROM public.financial_ledger_entries WHERE idempotency_key = $1 LIMIT 1`,
          [input.idempotencyKey]
        );
        if (dup.rows[0]) return { entry: dup.rows[0], idempotentReplay: true };
      }

      const res = await c.query(
        `INSERT INTO public.financial_ledger_entries (
           transaction_ref, business_unit_id, city_id, customer_id,
           source_document_type, source_document_id, parent_entry_id,
           entry_type, direction, amount, currency, effective_date,
           actor, audit_ref, idempotency_key, metadata
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::date, $13, $14, $15, $16::jsonb)
         RETURNING *`,
        [
          input.transactionRef,
          input.businessUnitId,
          input.cityId || null,
          input.customerId,
          input.sourceDocumentType,
          input.sourceDocumentId,
          input.parentEntryId || null,
          input.entryType,
          input.direction,
          Number(input.amount),
          input.currency || 'INR',
          input.effectiveDate,
          input.actor,
          input.auditRef || null,
          input.idempotencyKey || null,
          JSON.stringify(input.metadata || {}),
        ]
      );
      return { entry: res.rows[0], idempotentReplay: false };
    };
    return client ? exec(client) : withTransaction(db, exec);
  }

  /**
   * Looks up configured GST policy for a BU/service. Never invents rates.
   */
  async function getGstPolicy({ businessUnitId, serviceCode = null }, client = null) {
    const runner = client || db;
    await assertReady(runner);
    const res = await runner.query(
      `SELECT * FROM public.gst_tax_policies
       WHERE business_unit_id = $1
         AND is_active = TRUE
         AND ($2::text IS NULL OR service_code = $2 OR service_code IS NULL)
       ORDER BY service_code NULLS LAST
       LIMIT 1`,
      [businessUnitId, serviceCode]
    );
    return res.rows[0] || null;
  }

  /**
   * Issues an invoice header and lines inside one transaction, enforcing
   * default billingTrigger = 'advance' (with explicit 'periodic_contract' supported).
   */
  async function issueInvoice({ header, lines = [] }) {
    return withTransaction(db, async (client) => {
      await assertReady(client);
      if (header.idempotencyKey) {
        const dup = await client.query(
          `SELECT * FROM public.invoices WHERE idempotency_key = $1 LIMIT 1`,
          [header.idempotencyKey]
        );
        if (dup.rows[0]) return { invoice: dup.rows[0], idempotentReplay: true };
      }

      const billingTrigger = header.billingTrigger || 'advance';
      const total = Number(header.totalAmount || 0);

      const invRes = await client.query(
        `INSERT INTO public.invoices (
           invoice_number, financial_year, doc_type, billing_trigger, status,
           business_unit_id, city_id, customer_id, booking_id, contract_id, parent_invoice_id,
           seller_gstin, seller_state_code, buyer_gstin, place_of_supply_state_code,
           subtotal, discount_amount, taxable_value, cgst_amount, sgst_amount, igst_amount,
           round_off_amount, total_amount, allocated_amount, credited_amount, written_off_amount,
           outstanding_balance, issue_date, due_date, immutable_snapshot, idempotency_key, issued_by, issued_at
         ) VALUES (
           $1, $2, $3, $4, 'issued',
           $5, $6, $7, $8, $9, $10,
           $11, $12, $13, $14,
           $15, $16, $17, $18, $19, $20,
           $21, $22, 0, 0, 0,
           $22, $23::date, $24::date, $25::jsonb, $26, $27, CURRENT_TIMESTAMP
         ) RETURNING *`,
        [
          header.invoiceNumber,
          header.financialYear,
          header.docType || 'tax_invoice',
          billingTrigger,
          header.businessUnitId,
          header.cityId || null,
          header.customerId,
          header.bookingId || null,
          header.contractId || null,
          header.parentInvoiceId || null,
          header.sellerGstin || null,
          header.sellerStateCode || null,
          header.buyerGstin || null,
          header.placeOfSupplyStateCode || null,
          Number(header.subtotal || 0),
          Number(header.discountAmount || 0),
          Number(header.taxableValue || 0),
          Number(header.cgstAmount || 0),
          Number(header.sgstAmount || 0),
          Number(header.igstAmount || 0),
          Number(header.roundOffAmount || 0),
          total,
          header.issueDate,
          header.dueDate,
          JSON.stringify(header.immutableSnapshot || {}),
          header.idempotencyKey || null,
          header.actor || null,
        ]
      );
      const invoice = invRes.rows[0];

      const insertedLines = [];
      for (const ln of lines) {
        const lRes = await client.query(
          `INSERT INTO public.invoice_lines (
             invoice_id, description, sac_hsn_code, quantity, unit_price,
             discount_amount, taxable_value, tax_rate_pct, cgst_amount, sgst_amount, igst_amount, line_total
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
           RETURNING *`,
          [
            invoice.id,
            ln.description,
            ln.sacHsnCode || null,
            Number(ln.quantity || 1),
            Number(ln.unitPrice || 0),
            Number(ln.discountAmount || 0),
            Number(ln.taxableValue || 0),
            Number(ln.taxRatePct || 0),
            Number(ln.cgstAmount || 0),
            Number(ln.sgstAmount || 0),
            Number(ln.igstAmount || 0),
            Number(ln.lineTotal || 0),
          ]
        );
        insertedLines.push(lRes.rows[0]);
      }

      return { invoice, lines: insertedLines, idempotentReplay: false };
    });
  }

  /**
   * Creates a refund request strictly rejecting unverified / pending_verification payments.
   */
  async function createRefundRequest({
    refundNumber,
    businessUnitId,
    customerId,
    paymentId,
    paymentVerificationStatus,
    creditNoteId = null,
    amount,
    reason,
    actor,
    idempotencyKey = null,
  }) {
    if (!isConfirmedVerificationStatus(paymentVerificationStatus)) {
      const err = new Error('Refund requests require a confirmed/verified payment');
      err.code = 'UNVERIFIED_PAYMENT_REJECTED';
      err.statusCode = 409;
      throw err;
    }

    return withTransaction(db, async (client) => {
      await assertReady(client);
      if (idempotencyKey) {
        const dup = await client.query(
          `SELECT * FROM public.refund_requests WHERE idempotency_key = $1 LIMIT 1`,
          [idempotencyKey]
        );
        if (dup.rows[0]) return { refundRequest: dup.rows[0], idempotentReplay: true };
      }

      const res = await client.query(
        `INSERT INTO public.refund_requests (
           refund_number, business_unit_id, customer_id, payment_id,
           credit_note_id, amount, status, reason, requested_by, idempotency_key
         ) VALUES ($1, $2, $3, $4, $5, $6, 'requested', $7, $8, $9)
         RETURNING *`,
        [refundNumber, businessUnitId, customerId, paymentId, creditNoteId, Number(amount), reason, actor, idempotencyKey]
      );
      return { refundRequest: res.rows[0], idempotentReplay: false };
    });
  }

  return {
    checkReadiness,
    assertReady,
    appendLedgerEntry,
    getGstPolicy,
    issueInvoice,
    createRefundRequest,
    isConfirmedVerificationStatus,
  };
}

module.exports = {
  createFinanceGstPgRepo,
  isConfirmedVerificationStatus,
};
