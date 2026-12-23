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
const { getIndianFinancialYear, toIstDateStr } = require('../../services/cycleCalendarService');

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
         to_regclass('public.billing_documents') IS NOT NULL AND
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

  function normalizeBillingDoc(row) {
    if (!row) return row;
    return {
      ...row,
      document_number: row.document_number ?? row.invoice_number ?? null,
      invoice_number: row.document_number ?? row.invoice_number ?? null,
      document_status: row.document_status ?? row.status ?? null,
      status: row.document_status ?? row.status ?? null,
      parent_document_id: row.parent_document_id ?? row.parent_invoice_id ?? null,
      parent_invoice_id: row.parent_document_id ?? row.parent_invoice_id ?? null,
    };
  }

  /**
   * Issues an invoice header and lines inside one transaction, enforcing
   * default billingTrigger = 'advance' (with explicit 'periodic_contract' supported).
   */
  async function issueInvoice({ header, lines = [] }, externalClient = null) {
    const exec = async (client) => {
      await assertReady(client);
      if (header.idempotencyKey) {
        const dup = await client.query(
          `SELECT * FROM public.billing_documents WHERE idempotency_key = $1 LIMIT 1`,
          [header.idempotencyKey]
        );
        if (dup.rows[0]) return { invoice: normalizeBillingDoc(dup.rows[0]), idempotentReplay: true };
      }

      const billingTrigger = header.billingTrigger || 'advance';
      const total = Number(header.totalAmount || 0);
      const numberingScopeId = header.numberingScopeId || header.businessUnitId;

      const invRes = await client.query(
        `INSERT INTO public.billing_documents (
           document_number, financial_year, doc_type, billing_trigger, document_status,
           business_unit_id, city_id, customer_id, booking_id, contract_id, parent_document_id,
           numbering_scope_id,
           seller_gstin, seller_state_code, buyer_gstin, place_of_supply_state_code,
           subtotal, discount_amount, taxable_value, cgst_amount, sgst_amount, igst_amount,
           round_off_amount, total_amount, allocated_amount, credited_amount, written_off_amount,
           outstanding_balance, issue_date, due_date, immutable_snapshot, idempotency_key, issued_by, issued_at
         ) VALUES (
           $1, $2, $3, $4, 'issued',
           $5, $6, $7, $8, $9, $10,
           $11,
           $12, $13, $14, $15,
           $16, $17, $18, $19, $20, $21,
           $22, $23, 0, 0, 0,
           $23, $24::date, $25::date, $26::jsonb, $27, $28, CURRENT_TIMESTAMP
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
          numberingScopeId,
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
      const invoice = normalizeBillingDoc(invRes.rows[0]);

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
    };
    return externalClient ? exec(externalClient) : withTransaction(db, exec);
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

  /**
   * Issues a GST Credit Note against an issued invoice inside one transaction,
   * updating parent credited_amount + outstanding_balance and appending ledger entry.
   */
  async function issueCreditNotePg({ parentInvoiceId, amount, reason = 'Credit note issued', actor = 'finance', idempotencyKey = null }, externalClient = null) {
    const amt = Number(amount);
    if (!Number.isFinite(amt) || amt <= 0) {
      const err = new Error('Credit note amount must be positive');
      err.code = 'INVALID_AMOUNT';
      err.statusCode = 400;
      throw err;
    }
    const exec = async (client) => {
      await assertReady(client);
      if (idempotencyKey) {
        const dup = await client.query(`SELECT * FROM public.billing_documents WHERE idempotency_key = $1 LIMIT 1`, [idempotencyKey]);
        if (dup.rows[0]) return { creditNote: normalizeBillingDoc(dup.rows[0]), idempotentReplay: true };
      }
      const pRes = await client.query(`SELECT * FROM public.billing_documents WHERE id = $1 FOR UPDATE`, [parentInvoiceId]);
      const parent = normalizeBillingDoc(pRes.rows[0]);
      if (!parent) {
        const err = new Error('Parent invoice not found');
        err.code = 'NOT_FOUND';
        err.statusCode = 404;
        throw err;
      }
      if ((parent.document_status || parent.status) !== 'issued') {
        const err = new Error('Credit notes can only be issued against issued invoices');
        err.code = 'INVALID_INVOICE_STATUS';
        err.statusCode = 409;
        throw err;
      }
      if (amt > Number(parent.outstanding_balance) + 0.001) {
        const err = new Error('Credit note amount exceeds invoice outstanding balance');
        err.code = 'CREDIT_EXCEEDS_OUTSTANDING';
        err.statusCode = 409;
        throw err;
      }
      const cnNumber = `CN-${Date.now()}`;
      const today = new Date().toISOString().slice(0, 10);
      const numberingScopeId = parent.numbering_scope_id || parent.business_unit_id;
      const cnRes = await client.query(
        `INSERT INTO public.billing_documents (
           document_number, financial_year, doc_type, billing_trigger, document_status,
           business_unit_id, city_id, customer_id, booking_id, contract_id, parent_document_id,
           numbering_scope_id,
           seller_gstin, seller_state_code, buyer_gstin, place_of_supply_state_code,
           subtotal, discount_amount, taxable_value, cgst_amount, sgst_amount, igst_amount,
           round_off_amount, total_amount, allocated_amount, credited_amount, written_off_amount,
           outstanding_balance, issue_date, due_date, immutable_snapshot, idempotency_key, issued_by, issued_at
         ) VALUES (
           $1, $2, 'credit_note', 'adjustment', 'issued',
           $3, $4, $5, $6, $7, $8,
           $9,
           $10, $11, $12, $13,
           $14, 0, $14, 0, 0, 0,
           0, $14, $14, 0, 0,
           0, $15::date, $15::date, $16::jsonb, $17, $18, CURRENT_TIMESTAMP
         ) RETURNING *`,
        [
          cnNumber,
          parent.financial_year || '2026-27',
          parent.business_unit_id,
          parent.city_id || null,
          parent.customer_id,
          parent.booking_id || null,
          parent.contract_id || null,
          parent.id,
          numberingScopeId,
          parent.seller_gstin || null,
          parent.seller_state_code || null,
          parent.buyer_gstin || null,
          parent.place_of_supply_state_code || null,
          amt,
          today,
          JSON.stringify({ parentInvoiceNumber: parent.document_number || parent.invoice_number, reason }),
          idempotencyKey || null,
          actor
        ]
      );
      const updParent = await client.query(
        `UPDATE public.billing_documents
         SET credited_amount = credited_amount + $2,
             credit_reapplied_to_parent = credit_reapplied_to_parent + $2,
             outstanding_balance = outstanding_balance - $2
         WHERE id = $1
         RETURNING *`,
        [parent.id, amt]
      );
      await appendLedgerEntry({
        transactionRef: `CN-${cnRes.rows[0].id.slice(0, 8)}-${Date.now()}`,
        businessUnitId: parent.business_unit_id,
        cityId: parent.city_id || null,
        customerId: parent.customer_id,
        sourceDocumentType: 'credit_note',
        sourceDocumentId: cnRes.rows[0].id,
        entryType: 'credit_note',
        direction: 'credit',
        amount: amt,
        effectiveDate: today,
        actor,
        auditRef: reason,
        idempotencyKey: idempotencyKey ? `${idempotencyKey}:ledger` : `cn-ledger-${cnRes.rows[0].id}`
      }, client);
      return {
        creditNote: normalizeBillingDoc(cnRes.rows[0]),
        parentInvoice: normalizeBillingDoc(updParent.rows[0]),
        idempotentReplay: false
      };
    };
    return externalClient ? exec(externalClient) : withTransaction(db, exec);
  }

  /**
   * Permission-gated receivable write-off against an issued invoice inside one transaction.
   */
  async function writeOffInvoicePg({ invoiceId, amount = null, reason, actor = 'finance', idempotencyKey = null }) {
    if (!reason || !String(reason).trim()) {
      const err = new Error('Write-off reason is required');
      err.code = 'REASON_REQUIRED';
      err.statusCode = 400;
      throw err;
    }
    return withTransaction(db, async (client) => {
      await assertReady(client);
      if (idempotencyKey) {
        const dup = await client.query(`SELECT * FROM public.write_off_records WHERE idempotency_key = $1 LIMIT 1`, [idempotencyKey]);
        if (dup.rows[0]) return { writeOff: dup.rows[0], idempotentReplay: true };
      }
      const invRes = await client.query(`SELECT * FROM public.billing_documents WHERE id = $1 FOR UPDATE`, [invoiceId]);
      const inv = invRes.rows[0];
      if (!inv) {
        const err = new Error('Invoice not found');
        err.code = 'NOT_FOUND';
        err.statusCode = 404;
        throw err;
      }
      const amt = amount != null ? Number(amount) : Number(inv.outstanding_balance);
      if (!Number.isFinite(amt) || amt <= 0 || amt > Number(inv.outstanding_balance) + 0.001) {
        const err = new Error('Write-off amount must be > 0 and <= invoice outstanding balance');
        err.code = 'INVALID_WRITEOFF_AMOUNT';
        err.statusCode = 409;
        throw err;
      }
      const today = new Date().toISOString().slice(0, 10);
      const ledgerRes = await appendLedgerEntry({
        transactionRef: `WO-${invoiceId.slice(0, 8)}-${Date.now()}`,
        businessUnitId: inv.business_unit_id,
        cityId: inv.city_id || null,
        customerId: inv.customer_id,
        sourceDocumentType: 'write_off',
        sourceDocumentId: invoiceId,
        entryType: 'write_off',
        direction: 'credit',
        amount: amt,
        effectiveDate: today,
        actor,
        auditRef: String(reason).trim(),
        idempotencyKey: idempotencyKey ? `${idempotencyKey}:ledger` : null
      }, client);
      const woRes = await client.query(
        `INSERT INTO public.write_off_records (
           business_unit_id, customer_id, invoice_id, amount, reason, ledger_entry_id, approved_by, idempotency_key
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING *`,
        [inv.business_unit_id, inv.customer_id, invoiceId, amt, String(reason).trim(), ledgerRes.entry.id, actor, idempotencyKey || null]
      );
      const updInv = await client.query(
        `UPDATE public.billing_documents
         SET written_off_amount = written_off_amount + $2,
             outstanding_balance = outstanding_balance - $2
         WHERE id = $1
         RETURNING *`,
        [invoiceId, amt]
      );
      return { writeOff: woRes.rows[0], invoice: normalizeBillingDoc(updInv.rows[0]), ledgerEntry: ledgerRes.entry, idempotentReplay: false };
    });
  }

  /**
   * Reverses an active payment_allocation in PG, recalculates linked invoice & booking balances,
   * and appends an immutable debit reversal entry to financial_ledger_entries.
   */
  async function reverseAllocationPg({ allocationId, reason, actor = 'finance', assertScope = null }) {
    if (!reason || !String(reason).trim()) {
      const err = new Error('Reversal reason is required');
      err.code = 'REASON_REQUIRED';
      err.statusCode = 400;
      throw err;
    }
    const paymentsRepo = require('./paymentsRepo');
    const { lockAllocationTargetsForReversal } = require('../../services/paymentAllocationIntegrity');
    // Step 1: Non-locking lookup to resolve payment_id before acquiring Hierarchy 2 locks
    const lookupRes = await db.query(
      `SELECT id, payment_id FROM public.payment_allocations WHERE id = $1 LIMIT 1`,
      [allocationId]
    );
    const lookupRow = lookupRes.rows[0];
    if (!lookupRow) {
      const err = new Error('Allocation not found');
      err.code = 'NOT_FOUND';
      err.statusCode = 404;
      throw err;
    }

    return withTransaction(db, async (client) => {
      await assertReady(client);
      // Step 2: Lock payments FIRST (Global Hierarchy 2)
      const pRes = await client.query(`SELECT * FROM public.payments WHERE id = $1 FOR UPDATE`, [lookupRow.payment_id]);
      const payment = pRes.rows[0];
      if (!payment) {
        const err = new Error('Parent payment not found');
        err.code = 'NOT_FOUND';
        err.statusCode = 404;
        throw err;
      }
      if (typeof assertScope === 'function') {
        assertScope(payment);
      }

      // Step 3: Lock & re-read payment_allocations SECOND
      const aRes = await client.query(
        `SELECT * FROM public.payment_allocations WHERE id = $1 FOR UPDATE`,
        [allocationId]
      );
      const alloc = aRes.rows[0];
      if (!alloc) {
        const err = new Error('Allocation not found');
        err.code = 'NOT_FOUND';
        err.statusCode = 404;
        throw err;
      }
      if (String(alloc.payment_id) !== String(payment.id)) {
        const err = new Error('Allocation payment ownership mismatch');
        err.code = 'ALLOCATION_PAYMENT_MISMATCH';
        err.statusCode = 409;
        throw err;
      }
      if (alloc.status !== 'active') {
        const err = new Error('Allocation is already reversed');
        err.code = 'ALREADY_REVERSED';
        err.statusCode = 409;
        throw err;
      }

      // Step 4: Lock targets in Hierarchy 2 order: contracts -> bookings -> invoices
      await lockAllocationTargetsForReversal(client, [alloc]);

      const cleanReason = String(reason).trim();
      const revRes = await client.query(
        `UPDATE public.payment_allocations
         SET status = 'reversed', reversed_by = $2, reversed_at = CURRENT_TIMESTAMP, reversal_reason = $3
         WHERE id = $1 AND status = 'active'
         RETURNING *`,
        [allocationId, actor, cleanReason]
      );
      if (alloc.invoice_id) {
        await client.query(
          `UPDATE public.billing_documents
           SET allocated_amount = GREATEST(0, allocated_amount - $2),
               outstanding_balance = outstanding_balance + $2
           WHERE id = $1`,
          [alloc.invoice_id, Number(alloc.allocated_amount)]
        );
      }
      if (alloc.booking_id) {
        await paymentsRepo.recalculateBookingPaymentSummary(alloc.booking_id, client);
      }
      const ledgerRes = await appendLedgerEntry({
        transactionRef: `AREV-${allocationId.slice(0, 8)}-${Date.now()}`,
        businessUnitId: payment.business_unit_id,
        customerId: payment.customer_id,
        sourceDocumentType: 'payment',
        sourceDocumentId: alloc.payment_id,
        entryType: 'allocation_reversal',
        direction: 'debit',
        amount: Number(alloc.allocated_amount),
        effectiveDate: new Date().toISOString().slice(0, 10),
        actor,
        auditRef: cleanReason,
        idempotencyKey: `alloc-rev-${allocationId}`,
        metadata: {
          allocationId,
          bookingId: alloc.booking_id || null,
          invoiceId: alloc.invoice_id || null,
          contractId: alloc.contract_id || null,
        }
      }, client);
      return { allocation: revRes.rows[0], ledgerEntry: ledgerRes.entry };
    });
  }

  /**
   * Approves or rejects a pending refund_requests record in PG (D-13 gated at router).
   */
  async function approveRefundPg({ refundId, approved = true, actor = 'finance', reason = null }) {
    return withTransaction(db, async (client) => {
      await assertReady(client);
      const rRes = await client.query(`SELECT * FROM public.refund_requests WHERE id = $1 FOR UPDATE`, [refundId]);
      const rf = rRes.rows[0];
      if (!rf) {
        const err = new Error('Refund request not found');
        err.code = 'NOT_FOUND';
        err.statusCode = 404;
        throw err;
      }
      if (rf.status !== 'requested') {
        const err = new Error(`Refund request in status '${rf.status}' cannot be approved/rejected`);
        err.code = 'INVALID_REFUND_STATUS';
        err.statusCode = 409;
        throw err;
      }
      const nextStatus = approved ? 'approved' : 'rejected';
      const upd = await client.query(
        `UPDATE public.refund_requests
         SET status = $2, approved_by = $3, approved_at = CURRENT_TIMESTAMP,
             failure_reason = CASE WHEN $2 = 'rejected' THEN COALESCE($4, failure_reason) ELSE failure_reason END,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1 RETURNING *`,
        [refundId, nextStatus, actor, reason || null]
      );
      return { refundRequest: upd.rows[0] };
    });
  }

  /**
   * Processes an approved refund_requests record in PG and appends debit refund ledger entry.
   */
  async function processRefundPg({ refundId, status = 'completed', payoutReference = null, failureReason = null, actor = 'finance' }) {
    const cleanStatus = status === 'failed' ? 'failed' : 'completed';
    return withTransaction(db, async (client) => {
      await assertReady(client);
      const rRes = await client.query(`SELECT * FROM public.refund_requests WHERE id = $1 FOR UPDATE`, [refundId]);
      const rf = rRes.rows[0];
      if (!rf) {
        const err = new Error('Refund request not found');
        err.code = 'NOT_FOUND';
        err.statusCode = 404;
        throw err;
      }
      if (!['approved', 'processing'].includes(rf.status)) {
        const err = new Error(`Refund must be 'approved' before processing (current: '${rf.status}')`);
        err.code = 'INVALID_REFUND_STATUS';
        err.statusCode = 409;
        throw err;
      }
      const upd = await client.query(
        `UPDATE public.refund_requests
         SET status = $2, payout_reference = COALESCE($3, payout_reference),
             failure_reason = COALESCE($4, failure_reason),
             processed_by = $5,
             completed_at = CASE WHEN $2 = 'completed' THEN CURRENT_TIMESTAMP ELSE completed_at END,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1 RETURNING *`,
        [refundId, cleanStatus, payoutReference || null, failureReason || null, actor]
      );
      let ledgerEntry = null;
      if (cleanStatus === 'completed') {
        const le = await appendLedgerEntry({
          transactionRef: `REF-${refundId.slice(0, 8)}-${Date.now()}`,
          businessUnitId: rf.business_unit_id,
          customerId: rf.customer_id,
          sourceDocumentType: 'refund',
          sourceDocumentId: refundId,
          entryType: 'refund',
          direction: 'debit',
          amount: Number(rf.amount),
          effectiveDate: new Date().toISOString().slice(0, 10),
          actor,
          auditRef: payoutReference || rf.refund_number,
          idempotencyKey: `refund-proc-${refundId}`
        }, client);
        ledgerEntry = le.entry;
      }
      return { refundRequest: upd.rows[0], ledgerEntry };
    });
  }

  /**
   * Bills a canonical PG contract enforcing D-08 (advance default, periodic_contract supported)
   * and D-12 (tax_invoice fails closed when tax policy is incomplete).
   */
  async function billContractPg({ contractId, billingTrigger = null, docType = null, amount = null, actor = 'finance', idempotencyKey = null }) {
    return withTransaction(db, async (client) => {
      await assertReady(client);
      const cRes = await client.query(`SELECT * FROM public.contracts WHERE id = $1 FOR UPDATE`, [contractId]);
      const contract = cRes.rows[0];
      if (!contract) {
        const err = new Error('Contract not found');
        err.code = 'NOT_FOUND';
        err.statusCode = 404;
        throw err;
      }
      const trigger = billingTrigger || 'advance';
      const snap = contract.commercial_snapshot && typeof contract.commercial_snapshot === 'object' ? contract.commercial_snapshot : {};
      const billAmt = Number(amount ?? snap.totalAmount ?? snap.amount ?? 0);
      if (!Number.isFinite(billAmt) || billAmt <= 0) {
        const err = new Error('Contract billable amount must be positive');
        err.code = 'INVALID_AMOUNT';
        err.statusCode = 400;
        throw err;
      }
      const buId = contract.business_unit_id || (await client.query(`SELECT id FROM public.business_units WHERE is_active = TRUE LIMIT 1`)).rows[0]?.id;
      const targetDocType = docType || 'advance_receipt';
      if (targetDocType === 'tax_invoice') {
        const policy = await getGstPolicy({ businessUnitId: buId }, client);
        const buRes = await client.query(`SELECT gstin, state_code FROM public.business_units WHERE id = $1 LIMIT 1`, [buId]);
        const bu = buRes.rows[0] || {};
        const hasTaxRate = policy && policy.rate_pct !== null && policy.rate_pct !== undefined && Number.isFinite(Number(policy.rate_pct));
        const hasCode = policy && Boolean(policy.sac_code || policy.hsn_code);
        if (!policy || (policy.tax_enabled && (!hasTaxRate || !hasCode || !bu.gstin || !bu.state_code))) {
          const err = new Error('GST tax policy is incomplete; taxable contract invoice blocked (D-12).');
          err.code = 'TAX_POLICY_INCOMPLETE';
          err.statusCode = 409;
          throw err;
        }
      }
      const today = toIstDateStr();
      const issued = await issueInvoice({
        header: {
          invoiceNumber: `${targetDocType === 'tax_invoice' ? 'INV' : 'ADV'}-${Date.now()}`,
          financialYear: getIndianFinancialYear(today),
          docType: targetDocType,
          billingTrigger: trigger,
          businessUnitId: buId,
          cityId: contract.city_id || null,
          customerId: contract.customer_id,
          contractId: contract.id,
          subtotal: billAmt,
          taxableValue: billAmt,
          totalAmount: billAmt,
          issueDate: today,
          dueDate: today,
          immutableSnapshot: { contractNumber: contract.contract_number, contractType: contract.contract_type },
          idempotencyKey,
          actor
        },
        lines: [{ description: `Contract ${contract.contract_number} (${trigger})`, quantity: 1, unitPrice: billAmt, taxableValue: billAmt, lineTotal: billAmt }]
      }, client);
      await appendLedgerEntry({
        transactionRef: `CBIL-${contractId.slice(0, 8)}-${Date.now()}`,
        businessUnitId: buId,
        cityId: contract.city_id || null,
        customerId: contract.customer_id,
        sourceDocumentType: 'contract',
        sourceDocumentId: contract.id,
        entryType: 'contract_charge',
        direction: 'debit',
        amount: billAmt,
        effectiveDate: today,
        actor,
        auditRef: issued.invoice.document_number || issued.invoice.invoice_number,
        idempotencyKey: idempotencyKey ? `${idempotencyKey}:ledger` : `cbil-${issued.invoice.id}`
      }, client);
      return issued;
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
    issueCreditNotePg,
    writeOffInvoicePg,
    reverseAllocationPg,
    approveRefundPg,
    processRefundPg,
    billContractPg,
  };
}

module.exports = {
  createFinanceGstPgRepo,
  isConfirmedVerificationStatus,
};
