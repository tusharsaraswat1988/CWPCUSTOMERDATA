/**
 * GST Invoice Engine (Phase 6 — Objective B)
 *
 * Supports tax_invoice, advance_receipt, credit_note, debit_note;
 * FY-scoped sequential numbering per Business Unit / Legal Entity;
 * configurable GST policy (CGST+SGST vs IGST, SAC/HSN, inclusive/exclusive, rounding);
 * fail-closed on unresolved tax config; immutable issued snapshots.
 */
const crypto = require('crypto');
const orgScopeService = require('./orgScopeService');
const operationalCalendarService = require('./operationalCalendarService');
const { round2, createFinanceError } = require('./financialLedgerService');

const DOC_TYPES = Object.freeze(['tax_invoice', 'advance_receipt', 'credit_note', 'debit_note']);
const BILLING_TRIGGERS = Object.freeze(['post_completion', 'periodic_contract', 'advance', 'one_time', 'cancellation_charge', 'adjustment']);

function getFinancialYear(dateStr = operationalCalendarService.formatIstDate()) {
  const [yStr, mStr] = String(dateStr).slice(0, 10).split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  const startYear = month >= 4 ? year : year - 1;
  const endShort = String((startYear + 1) % 100).padStart(2, '0');
  return `${startYear}-${endShort}`;
}

function createInMemoryInvoiceStore() {
  return {
    invoices: new Map(), // id -> invoice
    sequences: new Map(), // `${buId}:${fy}:${docType}` -> lastSeq
    seqLocks: new Set(),
    byIdempotencyKey: new Map(),
    taxPolicies: new Map() // buId -> policy
  };
}

function createGstInvoiceEngine({ ledgerEngine, store = createInMemoryInvoiceStore() } = {}) {
  function setTaxPolicy(businessUnitId, policy = {}) {
    if (!businessUnitId) throw createFinanceError('businessUnitId is required', 400, 'BU_REQUIRED');
    const saved = Object.freeze({
      businessUnitId: String(businessUnitId),
      taxEnabled: !!policy.taxEnabled,
      ratePct: policy.ratePct != null ? Number(policy.ratePct) : null,
      sacCode: policy.sacCode || null,
      hsnCode: policy.hsnCode || null,
      taxMode: policy.taxMode || 'exclusive',
      roundingMode: policy.roundingMode || 'paise',
      sellerGstin: policy.sellerGstin || null,
      sellerStateCode: policy.sellerStateCode || null,
      legalEntityName: policy.legalEntityName || null,
      prefix: policy.prefix || 'INV'
    });
    store.taxPolicies.set(String(businessUnitId), saved);
    return saved;
  }

  function validateTaxPolicy(policy) {
    if (!policy || !policy.taxEnabled) {
      return {
        taxEnabled: false,
        ratePct: 0,
        taxMode: (policy && policy.taxMode) || 'exclusive',
        roundingMode: (policy && policy.roundingMode) || 'paise',
        sellerGstin: (policy && policy.sellerGstin) || null,
        sellerStateCode: (policy && policy.sellerStateCode) || null,
        legalEntityName: (policy && policy.legalEntityName) || null,
        prefix: (policy && policy.prefix) || 'INV'
      };
    }
    if (
      policy.ratePct === null ||
      policy.ratePct === undefined ||
      !Number.isFinite(Number(policy.ratePct)) ||
      (!policy.sacCode && !policy.hsnCode) ||
      !policy.sellerGstin ||
      !policy.sellerStateCode
    ) {
      throw createFinanceError(
        'GST tax policy is incomplete (requires ratePct, sacCode/hsnCode, sellerGstin, sellerStateCode for owner/accountant confirmation)',
        409,
        'TAX_POLICY_INCOMPLETE'
      );
    }
    return policy;
  }

  function allocateInvoiceNumber({ businessUnitId, docType, issueDate, prefix = 'INV' }) {
    const fy = getFinancialYear(issueDate);
    const lockKey = `${businessUnitId}:${fy}:${docType}`;
    const nextSeq = (store.sequences.get(lockKey) || 0) + 1;
    store.sequences.set(lockKey, nextSeq);
    const docTag = docType === 'credit_note' ? 'CN' : docType === 'debit_note' ? 'DN' : docType === 'advance_receipt' ? 'ADV' : prefix;
    return {
      financialYear: fy,
      sequenceNumber: nextSeq,
      invoiceNumber: `${docTag}/${fy}/${String(nextSeq).padStart(5, '0')}`
    };
  }

  function computeGstTotals({ lines = [], policy, placeOfSupplyStateCode = null }) {
    const validPolicy = validateTaxPolicy(policy);
    const ratePct = validPolicy.taxEnabled ? Number(validPolicy.ratePct) : 0;
    const isInterState =
      validPolicy.taxEnabled &&
      placeOfSupplyStateCode &&
      validPolicy.sellerStateCode &&
      String(placeOfSupplyStateCode) !== String(validPolicy.sellerStateCode);

    let subtotal = 0;
    let discountAmount = 0;
    let taxableValue = 0;
    let cgstAmount = 0;
    let sgstAmount = 0;
    let igstAmount = 0;

    const computedLines = lines.map((line) => {
      const qty = Number(line.quantity || 1);
      const unitPrice = round2(line.unitPrice || 0);
      const lineDisc = round2(line.discountAmount || 0);
      const gross = round2(qty * unitPrice);
      const net = Math.max(0, round2(gross - lineDisc));
      const lineRate = line.taxRatePct != null && validPolicy.taxEnabled ? Number(line.taxRatePct) : ratePct;

      let lineTaxable = net;
      let lineTax = 0;
      if (validPolicy.taxEnabled && lineRate > 0) {
        if (validPolicy.taxMode === 'inclusive') {
          lineTaxable = round2(net / (1 + lineRate / 100));
          lineTax = round2(net - lineTaxable);
        } else {
          lineTaxable = net;
          lineTax = round2(lineTaxable * (lineRate / 100));
        }
      }

      const lineIgst = isInterState ? lineTax : 0;
      const lineCgst = isInterState ? 0 : round2(lineTax / 2);
      const lineSgst = isInterState ? 0 : round2(lineTax - lineCgst);
      const lineTotal = round2(lineTaxable + lineCgst + lineSgst + lineIgst);

      subtotal = round2(subtotal + gross);
      discountAmount = round2(discountAmount + lineDisc);
      taxableValue = round2(taxableValue + lineTaxable);
      cgstAmount = round2(cgstAmount + lineCgst);
      sgstAmount = round2(sgstAmount + lineSgst);
      igstAmount = round2(igstAmount + lineIgst);

      return Object.freeze({
        description: String(line.description || 'Service Charge'),
        sacHsnCode: line.sacHsnCode || validPolicy.sacCode || validPolicy.hsnCode || null,
        quantity: qty,
        unitPrice,
        discountAmount: lineDisc,
        taxableValue: lineTaxable,
        taxRatePct: lineRate,
        cgstAmount: lineCgst,
        sgstAmount: lineSgst,
        igstAmount: lineIgst,
        lineTotal
      });
    });

    const preRoundTotal = round2(taxableValue + cgstAmount + sgstAmount + igstAmount);
    const finalTotal = validPolicy.roundingMode === 'nearest_rupee' ? Math.round(preRoundTotal) : preRoundTotal;
    const roundOffAmount = round2(finalTotal - preRoundTotal);

    return {
      computedLines,
      subtotal,
      discountAmount,
      taxableValue,
      cgstAmount,
      sgstAmount,
      igstAmount,
      roundOffAmount,
      totalAmount: finalTotal,
      isInterState: !!isInterState,
      sellerGstin: validPolicy.sellerGstin,
      sellerStateCode: validPolicy.sellerStateCode
    };
  }

  function issueInvoice({
    docType = 'tax_invoice',
    billingTrigger = 'post_completion',
    businessUnitId,
    cityId = null,
    customerId,
    bookingId = null,
    contractId = null,
    parentInvoiceId = null,
    buyerGstin = null,
    placeOfSupplyStateCode = null,
    lines = [],
    gstPolicy = null,
    issueDate = operationalCalendarService.formatIstDate(),
    dueDate = null,
    idempotencyKey = null,
    actor = 'finance_admin',
    scope = null
  }) {
    if (!DOC_TYPES.includes(docType)) throw createFinanceError(`Invalid docType: ${docType}`, 400, 'INVALID_DOC_TYPE');
    if (!BILLING_TRIGGERS.includes(billingTrigger)) throw createFinanceError(`Invalid billingTrigger: ${billingTrigger}`, 400, 'INVALID_BILLING_TRIGGER');
    if (!businessUnitId || !customerId) throw createFinanceError('businessUnitId and customerId are required', 400, 'INVOICE_SCOPE_REQUIRED');
    if (!Array.isArray(lines) || lines.length === 0) throw createFinanceError('At least one invoice line is required', 400, 'INVOICE_LINES_REQUIRED');

    if (scope) {
      orgScopeService.assertBusinessUnitAccess(scope, businessUnitId);
      if (cityId) orgScopeService.assertCityAccess(scope, cityId, businessUnitId);
    }

    if (idempotencyKey) {
      const existing = store.byIdempotencyKey.get(idempotencyKey);
      if (existing) return { idempotentReplay: true, invoice: existing };
    }

    const effectivePolicy = gstPolicy || store.taxPolicies.get(String(businessUnitId)) || { taxEnabled: false };
    const totals = computeGstTotals({ lines, policy: effectivePolicy, placeOfSupplyStateCode });
    const seq = allocateInvoiceNumber({
      businessUnitId,
      docType,
      issueDate,
      prefix: effectivePolicy.prefix || 'INV'
    });

    const resolvedDueDate = dueDate || issueDate;
    const isReceivableDoc = docType === 'tax_invoice' || docType === 'debit_note';
    const initialOutstanding = isReceivableDoc ? totals.totalAmount : 0;

    const invoiceId = crypto.randomUUID();
    const immutableSnapshot = Object.freeze({
      invoiceNumber: seq.invoiceNumber,
      financialYear: seq.financialYear,
      docType,
      sellerGstin: totals.sellerGstin,
      sellerStateCode: totals.sellerStateCode,
      buyerGstin,
      placeOfSupplyStateCode,
      lines: totals.computedLines,
      subtotal: totals.subtotal,
      discountAmount: totals.discountAmount,
      taxableValue: totals.taxableValue,
      cgstAmount: totals.cgstAmount,
      sgstAmount: totals.sgstAmount,
      igstAmount: totals.igstAmount,
      roundOffAmount: totals.roundOffAmount,
      totalAmount: totals.totalAmount,
      issuedAt: new Date().toISOString()
    });

    const invoice = {
      id: invoiceId,
      invoiceNumber: seq.invoiceNumber,
      financialYear: seq.financialYear,
      docType,
      billingTrigger,
      status: 'issued',
      businessUnitId: String(businessUnitId),
      cityId: cityId ? String(cityId) : null,
      customerId: String(customerId),
      bookingId: bookingId ? String(bookingId) : null,
      contractId: contractId ? String(contractId) : null,
      parentInvoiceId: parentInvoiceId ? String(parentInvoiceId) : null,
      issueDate,
      dueDate: resolvedDueDate,
      totalAmount: totals.totalAmount,
      allocatedAmount: 0,
      creditedAmount: 0,
      writtenOffAmount: 0,
      outstandingBalance: initialOutstanding,
      immutableSnapshot,
      issuedBy: actor,
      issuedAt: immutableSnapshot.issuedAt,
      idempotencyKey: idempotencyKey || null
    };

    if (ledgerEngine && totals.totalAmount > 0) {
      const entryType =
        docType === 'credit_note' ? 'credit_note'
        : docType === 'debit_note' ? 'debit_note'
        : docType === 'advance_receipt' ? 'advance_receipt'
        : contractId ? 'contract_charge'
        : bookingId ? 'booking_charge'
        : 'customer_charge';
      const direction = docType === 'credit_note' || docType === 'advance_receipt' ? 'credit' : 'debit';

      ledgerEngine.postEntry({
        businessUnitId,
        cityId,
        customerId,
        sourceDocumentType: docType === 'credit_note' ? 'credit_note' : docType === 'debit_note' ? 'debit_note' : 'invoice',
        sourceDocumentId: invoice.id,
        entryType,
        direction,
        amount: totals.totalAmount,
        effectiveDate: issueDate,
        actor,
        idempotencyKey: idempotencyKey ? `inv-ledger:${idempotencyKey}` : `inv-ledger:${invoice.id}`,
        metadata: { invoiceNumber: invoice.invoiceNumber, docType }
      });
    }

    store.invoices.set(invoice.id, invoice);
    if (idempotencyKey) {
      store.byIdempotencyKey.set(idempotencyKey, invoice);
    }

    return { idempotentReplay: false, invoice };
  }

  function issueCreditNote(parentInvoiceId, { amount = null, reason = 'Credit note issued', issueDate = operationalCalendarService.formatIstDate(), idempotencyKey = null, actor = 'finance_admin', scope = null } = {}) {
    const parent = store.invoices.get(parentInvoiceId);
    if (!parent) throw createFinanceError('Parent invoice not found', 404, 'INVOICE_NOT_FOUND');
    if (parent.status === 'cancelled') throw createFinanceError('Cannot issue credit note for cancelled invoice', 409, 'INVOICE_CANCELLED');
    if (scope) orgScopeService.assertBusinessUnitAccess(scope, parent.businessUnitId);

    const maxCreditable = round2(parent.totalAmount - parent.creditedAmount);
    const creditAmt = amount != null ? round2(amount) : maxCreditable;
    if (!Number.isFinite(creditAmt) || creditAmt <= 0 || creditAmt > maxCreditable) {
      throw createFinanceError(`Credit note amount ${creditAmt} exceeds creditable balance ${maxCreditable}`, 409, 'CREDIT_NOTE_EXCEEDS_INVOICE');
    }

    const cnRes = issueInvoice({
      docType: 'credit_note',
      billingTrigger: 'adjustment',
      businessUnitId: parent.businessUnitId,
      cityId: parent.cityId,
      customerId: parent.customerId,
      bookingId: parent.bookingId,
      contractId: parent.contractId,
      parentInvoiceId: parent.id,
      lines: [{ description: reason, quantity: 1, unitPrice: creditAmt }],
      gstPolicy: { taxEnabled: false, prefix: 'CN' },
      issueDate,
      idempotencyKey,
      actor,
      scope
    });

    if (!cnRes.idempotentReplay) {
      parent.creditedAmount = round2(parent.creditedAmount + creditAmt);
      parent.outstandingBalance = Math.max(0, round2(parent.totalAmount - parent.allocatedAmount - parent.creditedAmount - parent.writtenOffAmount));
      if (parent.creditedAmount >= parent.totalAmount && parent.allocatedAmount === 0) {
        parent.status = 'cancelled';
        parent.cancelledBy = actor;
        parent.cancelledAt = new Date().toISOString();
        parent.cancellationReason = reason;
      }
    }

    return { creditNote: cnRes.invoice, parentInvoice: parent, idempotentReplay: cnRes.idempotentReplay };
  }

  function listInvoices({ scope = null, businessUnitId = null, customerId = null, docType = null, status = null } = {}) {
    let rows = Array.from(store.invoices.values());
    if (scope) {
      if (scope.role === 'customer') {
        rows = rows.filter((i) => scope.customerId && String(i.customerId) === String(scope.customerId));
      } else if (!scope.isSuperadmin) {
        rows = rows.filter((i) => scope.businessUnitIds.has(String(i.businessUnitId)));
      }
    }
    if (businessUnitId) rows = rows.filter((i) => String(i.businessUnitId) === String(businessUnitId));
    if (customerId) rows = rows.filter((i) => String(i.customerId) === String(customerId));
    if (docType) rows = rows.filter((i) => i.docType === docType);
    if (status) rows = rows.filter((i) => i.status === status);
    return rows;
  }

  return {
    store,
    getFinancialYear,
    setTaxPolicy,
    computeGstTotals,
    issueInvoice,
    issueCreditNote,
    listInvoices
  };
}

module.exports = {
  DOC_TYPES,
  BILLING_TRIGGERS,
  getFinancialYear,
  createInMemoryInvoiceStore,
  createGstInvoiceEngine
};
