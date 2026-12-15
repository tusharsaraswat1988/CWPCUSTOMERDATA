/**
 * Receivables, Manual Payments & Controlled Refunds Service (Phase 6 — Objectives C, D, E)
 *
 * - Separates payment recording from allocation
 * - Enforces invoice_total = allocated + credited + written_off + outstanding
 * - Supports partial/multi-invoice/multi-payment allocations, reversals & advances
 * - Supports ageing buckets, permission-gated write-offs, and fail-closed D-17 refunds
 */
const crypto = require('crypto');
const orgScopeService = require('./orgScopeService');
const operationalCalendarService = require('./operationalCalendarService');
const { round2, createFinanceError } = require('./financialLedgerService');

const DEFAULT_PAYMENT_METHODS = Object.freeze(['cash', 'upi', 'bank_transfer', 'netbanking']);
const VERIFICATION_STATUSES = Object.freeze(['pending_verification', 'confirmed', 'rejected', 'reversed']);
const REFUND_STATUSES = Object.freeze(['requested', 'approved', 'rejected', 'processing', 'completed', 'failed']);

function createInMemoryReceivablesStore() {
  return {
    receivingAccounts: new Map(), // id -> account
    payments: new Map(), // id -> payment
    verificationEvents: [], // audit trail for pending_verification -> confirmed/rejected
    allocations: [], // { id, paymentId, invoiceId, bookingId, contractId, amount, status, allocatedAt, reversedAt, ... }
    refunds: new Map(), // id -> refund
    writeOffs: [],
    byIdempotencyKey: new Map(),
    byReferenceKey: new Set(), // `${buId}:${mode}:${refNo}`
    configuredMethods: new Set(DEFAULT_PAYMENT_METHODS),
    refundPolicy: { configured: false, maxThreshold: 0 }
  };
}

function createReceivablesEngine({ ledgerEngine, invoiceEngine, store = createInMemoryReceivablesStore() } = {}) {
  function registerReceivingAccount({ id = crypto.randomUUID(), businessUnitId, name, accountType, accountIdentifier, ifscCode = null, upiId = null, isActive = true }) {
    const acc = { id: String(id), businessUnitId: String(businessUnitId), name, accountType, accountIdentifier, ifscCode, upiId, isActive };
    store.receivingAccounts.set(acc.id, acc);
    return acc;
  }

  function configureRefundThreshold({ configured = true, maxThreshold = 0 }) {
    store.refundPolicy = { configured: !!configured, maxThreshold: Number(maxThreshold || 0) };
    return store.refundPolicy;
  }

  function recordManualPayment({
    businessUnitId,
    cityId = null,
    customerId,
    receivingAccountId,
    paymentMode,
    amount,
    paymentDate = operationalCalendarService.formatIstDate(),
    referenceNo = null,
    notes = null,
    evidenceRef = null,
    isAdvance = false,
    idempotencyKey = null,
    actor = 'finance_admin',
    scope = null
  }) {
    if (scope) {
      orgScopeService.assertPermission(scope, 'finance.payment.record', { businessUnitId });
      orgScopeService.assertBusinessUnitAccess(scope, businessUnitId);
    }

    const mode = String(paymentMode || '').trim().toLowerCase();
    if (!store.configuredMethods.has(mode)) {
      throw createFinanceError(`Unsupported manual payment method: ${mode}`, 400, 'INVALID_PAYMENT_METHOD');
    }
    const amt = round2(amount);
    if (!Number.isFinite(amt) || amt <= 0) {
      throw createFinanceError('Payment amount must be positive', 400, 'INVALID_AMOUNT');
    }

    if (idempotencyKey) {
      const existing = store.byIdempotencyKey.get(`pay:${idempotencyKey}`);
      if (existing) return { idempotentReplay: true, payment: existing };
    }

    const recAcc = store.receivingAccounts.get(String(receivingAccountId));
    if (!recAcc || !recAcc.isActive) {
      throw createFinanceError('Active receiving account not found', 404, 'RECEIVING_ACCOUNT_NOT_FOUND');
    }
    if (String(recAcc.businessUnitId) !== String(businessUnitId)) {
      throw createFinanceError('Receiving account belongs to a different Business Unit', 403, 'CROSS_BU_ACCOUNT_DENIED');
    }

    const cleanRef = referenceNo ? String(referenceNo).trim() : null;
    if (cleanRef) {
      const refKey = `${businessUnitId}:${mode}:${cleanRef.toUpperCase()}`;
      if (store.byReferenceKey.has(refKey)) {
        throw createFinanceError(`Duplicate payment reference '${cleanRef}' for ${mode}`, 409, 'DUPLICATE_PAYMENT_REFERENCE');
      }
      store.byReferenceKey.add(refKey);
    }

    const payment = {
      id: crypto.randomUUID(),
      receiptNumber: `RCPT-${String(store.payments.size + 1).padStart(6, '0')}`,
      businessUnitId: String(businessUnitId),
      cityId: cityId ? String(cityId) : null,
      customerId: String(customerId),
      receivingAccountId: recAcc.id,
      paymentMode: mode,
      amount: amt,
      allocatedAmount: 0,
      unallocatedAmount: 0,
      pendingAmount: amt,
      refundedAmount: 0,
      paymentDate,
      recordedAt: new Date().toISOString(),
      referenceNo: cleanRef,
      verificationStatus: 'pending_verification',
      verifiedBy: null,
      verifiedAt: null,
      rejectedBy: null,
      rejectedAt: null,
      rejectionReason: null,
      isAdvance: !!isAdvance,
      notes,
      evidenceRef,
      recordedBy: actor,
      idempotencyKey: idempotencyKey || null
    };

    store.verificationEvents.push({
      id: crypto.randomUUID(),
      paymentId: payment.id,
      eventType: 'submitted_for_verification',
      previousStatus: null,
      newStatus: 'pending_verification',
      reason: notes || 'Manual payment recorded pending finance verification',
      actor,
      createdAt: payment.recordedAt
    });

    store.payments.set(payment.id, payment);
    if (idempotencyKey) {
      store.byIdempotencyKey.set(`pay:${idempotencyKey}`, payment);
    }

    return { idempotentReplay: false, payment };
  }

  function verifyManualPayment(paymentId, {
    action,
    reason = null,
    receivingAccountId = null,
    paymentDate = null,
    referenceNo = undefined,
    idempotencyKey = null,
    actor = 'finance_admin',
    scope = null
  } = {}) {
    const payment = store.payments.get(String(paymentId));
    if (!payment) throw createFinanceError('Payment not found', 404, 'PAYMENT_NOT_FOUND');
    if (scope) {
      orgScopeService.assertPermission(scope, 'finance.payment.record', { businessUnitId: payment.businessUnitId });
      orgScopeService.assertBusinessUnitAccess(scope, payment.businessUnitId);
    }

    if (idempotencyKey) {
      const existing = store.byIdempotencyKey.get(`verify:${idempotencyKey}`);
      if (existing) return { idempotentReplay: true, payment: existing };
    }

    const act = String(action || '').trim().toLowerCase();
    if (!['confirm', 'reject'].includes(act)) {
      throw createFinanceError("Verification action must be 'confirm' or 'reject'", 400, 'INVALID_VERIFICATION_ACTION');
    }
    if (payment.verificationStatus !== 'pending_verification') {
      throw createFinanceError(
        `Payment is already '${payment.verificationStatus}'`,
        409,
        'INVALID_PAYMENT_STATE'
      );
    }

    const now = new Date().toISOString();

    if (act === 'reject') {
      if (!reason || !String(reason).trim()) {
        throw createFinanceError('Rejection reason is required', 400, 'REJECTION_REASON_REQUIRED');
      }
      const cleanReason = String(reason).trim();
      payment.verificationStatus = 'rejected';
      payment.unallocatedAmount = 0;
      payment.pendingAmount = 0;
      payment.rejectedBy = actor;
      payment.rejectedAt = now;
      payment.rejectionReason = cleanReason;

      if (payment.referenceNo) {
        store.byReferenceKey.delete(`${payment.businessUnitId}:${payment.paymentMode}:${payment.referenceNo.toUpperCase()}`);
      }

      store.verificationEvents.push({
        id: crypto.randomUUID(),
        paymentId: payment.id,
        eventType: 'rejected_by_finance',
        previousStatus: 'pending_verification',
        newStatus: 'rejected',
        reason: cleanReason,
        actor,
        createdAt: now
      });

      if (idempotencyKey) store.byIdempotencyKey.set(`verify:${idempotencyKey}`, payment);
      return { idempotentReplay: false, payment };
    }

    if (receivingAccountId && String(receivingAccountId) !== payment.receivingAccountId) {
      const recAcc = store.receivingAccounts.get(String(receivingAccountId));
      if (!recAcc || !recAcc.isActive) {
        throw createFinanceError('Active receiving account not found', 404, 'RECEIVING_ACCOUNT_NOT_FOUND');
      }
      if (String(recAcc.businessUnitId) !== String(payment.businessUnitId)) {
        throw createFinanceError('Receiving account belongs to a different Business Unit', 403, 'CROSS_BU_ACCOUNT_DENIED');
      }
      payment.receivingAccountId = recAcc.id;
    }

    if (paymentDate && /^\d{4}-\d{2}-\d{2}$/.test(String(paymentDate))) {
      payment.paymentDate = String(paymentDate);
    }

    if (referenceNo !== undefined) {
      const nextRef = referenceNo ? String(referenceNo).trim() : null;
      if (nextRef !== payment.referenceNo) {
        if (payment.referenceNo) {
          store.byReferenceKey.delete(`${payment.businessUnitId}:${payment.paymentMode}:${payment.referenceNo.toUpperCase()}`);
        }
        if (nextRef) {
          const nextKey = `${payment.businessUnitId}:${payment.paymentMode}:${nextRef.toUpperCase()}`;
          if (store.byReferenceKey.has(nextKey)) {
            throw createFinanceError(`Duplicate payment reference '${nextRef}' for ${payment.paymentMode}`, 409, 'DUPLICATE_PAYMENT_REFERENCE');
          }
          store.byReferenceKey.add(nextKey);
        }
        payment.referenceNo = nextRef;
      }
    }

    payment.verificationStatus = 'confirmed';
    payment.pendingAmount = 0;
    payment.unallocatedAmount = round2(payment.amount - payment.allocatedAmount);
    payment.verifiedBy = actor;
    payment.verifiedAt = now;

    if (ledgerEngine) {
      ledgerEngine.postEntry({
        businessUnitId: payment.businessUnitId,
        cityId: payment.cityId,
        customerId: payment.customerId,
        sourceDocumentType: 'payment',
        sourceDocumentId: payment.id,
        entryType: payment.isAdvance ? 'advance_receipt' : 'manual_payment',
        direction: 'credit',
        amount: payment.amount,
        effectiveDate: payment.paymentDate,
        actor,
        idempotencyKey: `pay-ledger:${payment.id}`,
        metadata: {
          receiptNumber: payment.receiptNumber,
          paymentMode: payment.paymentMode,
          referenceNo: payment.referenceNo
        }
      });
    }

    store.verificationEvents.push({
      id: crypto.randomUUID(),
      paymentId: payment.id,
      eventType: 'confirmed_by_finance',
      previousStatus: 'pending_verification',
      newStatus: 'confirmed',
      reason: reason ? String(reason).trim() : 'Verified by finance',
      actor,
      createdAt: now
    });

    if (idempotencyKey) store.byIdempotencyKey.set(`verify:${idempotencyKey}`, payment);
    return { idempotentReplay: false, payment };
  }

  function allocatePayment({
    paymentId,
    allocations = [], // [{ invoiceId, amount }]
    idempotencyKey = null,
    actor = 'finance_admin',
    scope = null
  }) {
    const payment = store.payments.get(String(paymentId));
    if (!payment) throw createFinanceError('Payment not found', 404, 'PAYMENT_NOT_FOUND');
    if (scope) {
      orgScopeService.assertPermission(scope, 'finance.payment.record', { businessUnitId: payment.businessUnitId });
      orgScopeService.assertBusinessUnitAccess(scope, payment.businessUnitId);
    }
    if (payment.verificationStatus !== 'confirmed') {
      throw createFinanceError(
        `Cannot allocate payment in '${payment.verificationStatus}' status; payment must be confirmed first`,
        409,
        'PAYMENT_NOT_CONFIRMED'
      );
    }

    if (idempotencyKey) {
      const existing = store.byIdempotencyKey.get(`alloc:${idempotencyKey}`);
      if (existing) return { idempotentReplay: true, allocations: existing, payment };
    }

    const totalToAlloc = round2(allocations.reduce((s, a) => s + Number(a.amount || 0), 0));
    if (totalToAlloc <= 0) throw createFinanceError('Allocation total must be positive', 400, 'INVALID_ALLOCATION');
    if (totalToAlloc > payment.unallocatedAmount + 0.001) {
      throw createFinanceError(
        `Allocation total ${totalToAlloc} exceeds payment unallocated balance ${payment.unallocatedAmount}`,
        409,
        'ALLOCATION_EXCEEDS_PAYMENT'
      );
    }

    const created = [];
    for (const item of allocations) {
      const inv = invoiceEngine.store.invoices.get(String(item.invoiceId));
      if (!inv) throw createFinanceError(`Invoice ${item.invoiceId} not found`, 404, 'INVOICE_NOT_FOUND');
      if (String(inv.customerId) !== String(payment.customerId)) {
        throw createFinanceError('Cannot allocate payment to a different customer invoice', 403, 'CROSS_CUSTOMER_ALLOCATION_DENIED');
      }
      if (String(inv.businessUnitId) !== String(payment.businessUnitId)) {
        throw createFinanceError('Cannot allocate payment across Business Units', 403, 'CROSS_BU_ALLOCATION_DENIED');
      }
      const allocAmt = round2(item.amount);
      if (allocAmt <= 0 || allocAmt > inv.outstandingBalance + 0.001) {
        throw createFinanceError(
          `Allocation ${allocAmt} exceeds invoice ${inv.invoiceNumber} outstanding ${inv.outstandingBalance}`,
          409,
          'ALLOCATION_EXCEEDS_OUTSTANDING'
        );
      }

      inv.allocatedAmount = round2(inv.allocatedAmount + allocAmt);
      inv.outstandingBalance = round2(inv.totalAmount - inv.allocatedAmount - inv.creditedAmount - inv.writtenOffAmount);
      payment.allocatedAmount = round2(payment.allocatedAmount + allocAmt);
      payment.unallocatedAmount = round2(payment.amount - payment.allocatedAmount);

      const allocRecord = {
        id: crypto.randomUUID(),
        paymentId: payment.id,
        invoiceId: inv.id,
        bookingId: inv.bookingId,
        contractId: inv.contractId,
        amount: allocAmt,
        status: 'active',
        allocatedBy: actor,
        allocatedAt: new Date().toISOString()
      };
      store.allocations.push(allocRecord);
      created.push(allocRecord);

      if (ledgerEngine) {
        ledgerEngine.postEntry({
          businessUnitId: payment.businessUnitId,
          cityId: payment.cityId,
          customerId: payment.customerId,
          sourceDocumentType: 'invoice',
          sourceDocumentId: inv.id,
          entryType: payment.isAdvance ? 'advance_adjustment' : 'payment_allocation',
          direction: 'credit',
          amount: allocAmt,
          actor,
          idempotencyKey: `alloc-ledger:${allocRecord.id}`,
          metadata: { paymentId: payment.id, invoiceNumber: inv.invoiceNumber }
        });
      }
    }

    if (idempotencyKey) {
      store.byIdempotencyKey.set(`alloc:${idempotencyKey}`, created);
    }
    return { idempotentReplay: false, allocations: created, payment };
  }

  function reverseAllocation(allocationId, { reason = 'Allocation reversed', actor = 'finance_admin', scope = null } = {}) {
    const alloc = store.allocations.find((a) => a.id === allocationId);
    if (!alloc) throw createFinanceError('Allocation not found', 404, 'ALLOCATION_NOT_FOUND');
    if (alloc.status === 'reversed') throw createFinanceError('Allocation is already reversed', 409, 'ALLOCATION_ALREADY_REVERSED');

    const payment = store.payments.get(alloc.paymentId);
    const inv = invoiceEngine.store.invoices.get(alloc.invoiceId);
    if (scope) {
      orgScopeService.assertPermission(scope, 'finance.allocation.reverse', { businessUnitId: payment.businessUnitId });
      orgScopeService.assertBusinessUnitAccess(scope, payment.businessUnitId);
    }

    alloc.status = 'reversed';
    alloc.reversedBy = actor;
    alloc.reversedAt = new Date().toISOString();
    alloc.reversalReason = reason;

    inv.allocatedAmount = Math.max(0, round2(inv.allocatedAmount - alloc.amount));
    inv.outstandingBalance = round2(inv.totalAmount - inv.allocatedAmount - inv.creditedAmount - inv.writtenOffAmount);
    payment.allocatedAmount = Math.max(0, round2(payment.allocatedAmount - alloc.amount));
    payment.unallocatedAmount = round2(payment.amount - payment.allocatedAmount);

    if (ledgerEngine) {
      ledgerEngine.postEntry({
        businessUnitId: payment.businessUnitId,
        cityId: payment.cityId,
        customerId: payment.customerId,
        sourceDocumentType: 'invoice',
        sourceDocumentId: inv.id,
        entryType: 'allocation_reversal',
        direction: 'debit',
        amount: alloc.amount,
        actor,
        idempotencyKey: `rev-alloc:${alloc.id}`,
        metadata: { allocationId: alloc.id, reason }
      });
    }

    return { allocation: alloc, payment, invoice: inv };
  }

  function writeOffInvoice(invoiceId, { amount = null, reason, idempotencyKey = null, actor = 'superadmin', scope = null } = {}) {
    if (!reason || !String(reason).trim()) throw createFinanceError('Write-off reason is required', 400, 'WRITEOFF_REASON_REQUIRED');
    const inv = invoiceEngine.store.invoices.get(String(invoiceId));
    if (!inv) throw createFinanceError('Invoice not found', 404, 'INVOICE_NOT_FOUND');

    if (scope) {
      // Write-off requires superadmin or finance_admin with finance.ar.view + BU access
      if (scope.role !== 'superadmin' && scope.role !== 'finance_admin') {
        throw createFinanceError('Insufficient permissions for receivable write-off', 403, 'WRITEOFF_FORBIDDEN');
      }
      orgScopeService.assertBusinessUnitAccess(scope, inv.businessUnitId);
    }

    const writeOffAmt = amount != null ? round2(amount) : inv.outstandingBalance;
    if (writeOffAmt <= 0 || writeOffAmt > inv.outstandingBalance + 0.001) {
      throw createFinanceError('Write-off amount exceeds outstanding balance', 409, 'INVALID_WRITEOFF_AMOUNT');
    }

    inv.writtenOffAmount = round2(inv.writtenOffAmount + writeOffAmt);
    inv.outstandingBalance = round2(inv.totalAmount - inv.allocatedAmount - inv.creditedAmount - inv.writtenOffAmount);

    let ledgerEntry = null;
    if (ledgerEngine) {
      ledgerEntry = ledgerEngine.postEntry({
        businessUnitId: inv.businessUnitId,
        cityId: inv.cityId,
        customerId: inv.customerId,
        sourceDocumentType: 'write_off',
        sourceDocumentId: inv.id,
        entryType: 'write_off',
        direction: 'credit',
        amount: writeOffAmt,
        actor,
        idempotencyKey: idempotencyKey ? `wo:${idempotencyKey}` : `wo:${inv.id}:${store.writeOffs.length + 1}`,
        metadata: { reason }
      }).entry;
    }

    const record = {
      id: crypto.randomUUID(),
      businessUnitId: inv.businessUnitId,
      customerId: inv.customerId,
      invoiceId: inv.id,
      amount: writeOffAmt,
      reason,
      ledgerEntryId: ledgerEntry ? ledgerEntry.id : null,
      approvedBy: actor,
      createdAt: new Date().toISOString()
    };
    store.writeOffs.push(record);
    return { writeOff: record, invoice: inv };
  }

  function requestRefund({
    paymentId,
    creditNoteId = null,
    amount,
    reason,
    payoutAccountDetails = {},
    idempotencyKey = null,
    actor = 'finance_admin',
    scope = null
  }) {
    const payment = store.payments.get(String(paymentId));
    if (!payment) throw createFinanceError('Original payment not found', 404, 'PAYMENT_NOT_FOUND');
    if (payment.verificationStatus !== 'confirmed') {
      throw createFinanceError(
        `Cannot refund payment in '${payment.verificationStatus}' status`,
        409,
        'PAYMENT_NOT_CONFIRMED'
      );
    }
    if (scope) {
      orgScopeService.assertBusinessUnitAccess(scope, payment.businessUnitId);
    }
    if (!reason || !String(reason).trim()) throw createFinanceError('Refund reason is required', 400, 'REFUND_REASON_REQUIRED');

    if (idempotencyKey) {
      const existing = store.byIdempotencyKey.get(`ref-req:${idempotencyKey}`);
      if (existing) return { idempotentReplay: true, refund: existing };
    }

    const amt = round2(amount);
    if (!Number.isFinite(amt) || amt <= 0) throw createFinanceError('Refund amount must be positive', 400, 'INVALID_AMOUNT');

    const activeRefundsTotal = Array.from(store.refunds.values())
      .filter((r) => r.paymentId === payment.id && !['rejected', 'failed'].includes(r.status))
      .reduce((s, r) => s + r.amount, 0);

    if (round2(activeRefundsTotal + amt) > payment.amount + 0.001) {
      throw createFinanceError('Refund total exceeds original payment amount', 409, 'REFUND_EXCEEDS_PAYMENT');
    }

    const refund = {
      id: crypto.randomUUID(),
      refundNumber: `RFND-${String(store.refunds.size + 1).padStart(6, '0')}`,
      businessUnitId: payment.businessUnitId,
      customerId: payment.customerId,
      paymentId: payment.id,
      creditNoteId,
      amount: amt,
      status: 'requested',
      reason,
      payoutAccountDetails: Object.freeze({ ...payoutAccountDetails }),
      payoutReference: null,
      requestedBy: actor,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
    store.refunds.set(refund.id, refund);
    if (idempotencyKey) store.byIdempotencyKey.set(`ref-req:${idempotencyKey}`, refund);
    return { idempotentReplay: false, refund };
  }

  function approveRefund(refundId, { actor = 'finance_admin', scope = null } = {}) {
    const refund = store.refunds.get(String(refundId));
    if (!refund) throw createFinanceError('Refund request not found', 404, 'REFUND_NOT_FOUND');
    if (refund.status !== 'requested') throw createFinanceError(`Cannot approve refund in status '${refund.status}'`, 409, 'INVALID_REFUND_STATE');

    if (scope) {
      orgScopeService.assertPermission(scope, 'finance.refund.approve', {
        businessUnitId: refund.businessUnitId,
        refundThresholdConfigured: store.refundPolicy.configured,
        maxRefundThreshold: store.refundPolicy.maxThreshold,
        refundAmount: refund.amount
      });
    }

    // Approved != Paid/Completed
    refund.status = 'approved';
    refund.approvedBy = actor;
    refund.approvedAt = new Date().toISOString();
    refund.updatedAt = refund.approvedAt;
    return { refund };
  }

  function rejectRefund(refundId, { reason = 'Rejected', actor = 'finance_admin', scope = null } = {}) {
    const refund = store.refunds.get(String(refundId));
    if (!refund) throw createFinanceError('Refund request not found', 404, 'REFUND_NOT_FOUND');
    if (refund.status !== 'requested') throw createFinanceError(`Cannot reject refund in status '${refund.status}'`, 409, 'INVALID_REFUND_STATE');
    if (scope) orgScopeService.assertBusinessUnitAccess(scope, refund.businessUnitId);
    refund.status = 'rejected';
    refund.failureReason = reason;
    refund.updatedAt = new Date().toISOString();
    return { refund };
  }

  function processRefund(refundId, { outcome = 'completed', payoutReference = null, failureReason = null, actor = 'finance_admin', scope = null } = {}) {
    const refund = store.refunds.get(String(refundId));
    if (!refund) throw createFinanceError('Refund request not found', 404, 'REFUND_NOT_FOUND');
    if (!['approved', 'processing'].includes(refund.status)) {
      throw createFinanceError(`Refund must be approved before processing (current: '${refund.status}')`, 409, 'INVALID_REFUND_STATE');
    }
    if (scope) orgScopeService.assertBusinessUnitAccess(scope, refund.businessUnitId);

    if (outcome === 'failed') {
      refund.status = 'failed';
      refund.failureReason = failureReason || 'Payout failed';
      refund.processedBy = actor;
      refund.updatedAt = new Date().toISOString();
      return { refund };
    }

    const payment = store.payments.get(refund.paymentId);
    payment.refundedAmount = round2(payment.refundedAmount + refund.amount);
    refund.status = 'completed';
    refund.payoutReference = payoutReference;
    refund.processedBy = actor;
    refund.completedAt = new Date().toISOString();
    refund.updatedAt = refund.completedAt;

    if (ledgerEngine) {
      ledgerEngine.postEntry({
        businessUnitId: refund.businessUnitId,
        customerId: refund.customerId,
        sourceDocumentType: 'refund',
        sourceDocumentId: refund.id,
        entryType: 'refund',
        direction: 'debit',
        amount: refund.amount,
        actor,
        idempotencyKey: `refund-paid:${refund.id}`,
        metadata: { refundNumber: refund.refundNumber, paymentId: refund.paymentId, payoutReference }
      });
    }

    return { refund, payment };
  }

  function listPayments({ businessUnitId = null, customerId = null, verificationStatus = null, scope = null } = {}) {
    return Array.from(store.payments.values()).filter((p) => {
      if (customerId && String(p.customerId) !== String(customerId)) return false;
      if (businessUnitId && String(p.businessUnitId) !== String(businessUnitId)) return false;
      if (verificationStatus && verificationStatus !== 'all' && p.verificationStatus !== verificationStatus) return false;
      if (scope && scope.role === 'customer') return scope.customerId && String(p.customerId) === String(scope.customerId);
      if (scope && !scope.isSuperadmin) return scope.businessUnitIds.has(String(p.businessUnitId));
      return true;
    });
  }

  function listPendingPayments({ businessUnitId = null, customerId = null, scope = null } = {}) {
    return listPayments({ businessUnitId, customerId, verificationStatus: 'pending_verification', scope });
  }

  function getReceivablesSummary({ customerId = null, businessUnitId = null, asOfDate = operationalCalendarService.formatIstDate(), scope = null } = {}) {
    const invoices = invoiceEngine.listInvoices({ scope, businessUnitId, customerId }).filter((i) => i.docType === 'tax_invoice' || i.docType === 'debit_note');
    const payments = listPayments({ customerId, businessUnitId, scope });

    const ageing = { current: 0, days_1_30: 0, days_31_60: 0, days_61_90: 0, days_90_plus: 0 };
    let totalOutstanding = 0;
    const asOfMs = new Date(`${asOfDate}T12:00:00+05:30`).getTime();

    for (const inv of invoices) {
      if (inv.outstandingBalance <= 0) continue;
      totalOutstanding = round2(totalOutstanding + inv.outstandingBalance);
      const dueMs = new Date(`${inv.dueDate}T12:00:00+05:30`).getTime();
      const overdueDays = Math.floor((asOfMs - dueMs) / 86400000);
      if (overdueDays <= 0) ageing.current = round2(ageing.current + inv.outstandingBalance);
      else if (overdueDays <= 30) ageing.days_1_30 = round2(ageing.days_1_30 + inv.outstandingBalance);
      else if (overdueDays <= 60) ageing.days_31_60 = round2(ageing.days_31_60 + inv.outstandingBalance);
      else if (overdueDays <= 90) ageing.days_61_90 = round2(ageing.days_61_90 + inv.outstandingBalance);
      else ageing.days_90_plus = round2(ageing.days_90_plus + inv.outstandingBalance);
    }

    const confirmedPayments = payments.filter((p) => p.verificationStatus === 'confirmed');
    const pendingPayments = payments.filter((p) => p.verificationStatus === 'pending_verification');
    const advanceBalance = round2(confirmedPayments.reduce((s, p) => s + Number(p.unallocatedAmount || 0), 0));
    const confirmedCollections = round2(confirmedPayments.reduce((s, p) => s + Number(p.amount || 0), 0));
    const pendingVerificationAmount = round2(pendingPayments.reduce((s, p) => s + Number(p.amount || 0), 0));

    return {
      asOfDate,
      totalOutstanding,
      advanceBalance,
      confirmedCollections,
      pendingVerificationCount: pendingPayments.length,
      pendingVerificationAmount,
      ageing,
      invoices,
      payments
    };
  }

  return {
    store,
    registerReceivingAccount,
    configureRefundThreshold,
    recordManualPayment,
    verifyManualPayment,
    listPayments,
    listPendingPayments,
    allocatePayment,
    reverseAllocation,
    writeOffInvoice,
    requestRefund,
    approveRefund,
    rejectRefund,
    processRefund,
    getReceivablesSummary
  };
}

module.exports = {
  DEFAULT_PAYMENT_METHODS,
  VERIFICATION_STATUSES,
  REFUND_STATUSES,
  createInMemoryReceivablesStore,
  createReceivablesEngine
};
