/**
 * Billing Lifecycle Integration Service (Phase 6 — Objective F)
 *
 * Bridges Bookings, DCC Contracts, Solar AMC Contracts, One-Time Services,
 * Advance Receipts, and Cancellation Charges to GST Invoicing & Receivables,
 * while keeping work completion, invoice issuance, payment recording, allocation,
 * outstanding, and refund strictly distinct.
 */
const { createFinanceError } = require('./financialLedgerService');

function createBillingIntegrationService({ invoiceEngine, receivablesEngine }) {
  function billBooking({
    booking,
    gstPolicy = null,
    placeOfSupplyStateCode = null,
    dueDate = null,
    idempotencyKey = null,
    actor = 'finance_admin',
    scope = null
  }) {
    if (!booking || !booking.id) throw createFinanceError('Valid booking is required', 400, 'BOOKING_REQUIRED');
    const total = Number((booking.pricingQuote && booking.pricingQuote.totalAmount) || booking.totalAmount || 0);
    if (total <= 0) throw createFinanceError('Booking has no billable amount', 400, 'ZERO_BILLABLE_AMOUNT');

    return invoiceEngine.issueInvoice({
      docType: 'tax_invoice',
      billingTrigger: booking.workStatus === 'completed' ? 'post_completion' : 'one_time',
      businessUnitId: booking.businessUnitId,
      cityId: booking.cityId,
      customerId: booking.customerId,
      bookingId: booking.id,
      placeOfSupplyStateCode,
      lines: [{
        description: `Service Booking ${booking.id}`,
        quantity: 1,
        unitPrice: (booking.pricingQuote && booking.pricingQuote.taxableSubtotal) || total,
        discountAmount: 0
      }],
      gstPolicy,
      dueDate,
      idempotencyKey: idempotencyKey || `bill-bk:${booking.id}`,
      actor,
      scope
    });
  }

  function billContract({
    contract,
    billingTrigger = 'advance',
    amountOverride = null,
    description = null,
    gstPolicy = null,
    placeOfSupplyStateCode = null,
    dueDate = null,
    idempotencyKey = null,
    actor = 'finance_admin',
    scope = null
  }) {
    if (!contract || !contract.id) throw createFinanceError('Valid contract is required', 400, 'CONTRACT_REQUIRED');
    const snapshotTotal = Number((contract.commercialSnapshot && contract.commercialSnapshot.totalAmount) || 0);
    const amount = amountOverride != null ? Number(amountOverride) : snapshotTotal;
    if (amount <= 0) throw createFinanceError('Contract has no billable amount', 400, 'ZERO_BILLABLE_AMOUNT');

    return invoiceEngine.issueInvoice({
      docType: 'tax_invoice',
      billingTrigger,
      businessUnitId: contract.businessUnitId,
      cityId: contract.cityId,
      customerId: contract.customerId,
      contractId: contract.id,
      placeOfSupplyStateCode,
      lines: [{
        description: description || `${contract.contractType.toUpperCase()} Contract ${contract.contractNumber}`,
        quantity: 1,
        unitPrice: amount,
        discountAmount: 0
      }],
      gstPolicy,
      dueDate,
      idempotencyKey: idempotencyKey || `bill-cnt:${contract.id}:${billingTrigger}`,
      actor,
      scope
    });
  }

  function recordAdvanceAndApply({
    businessUnitId,
    cityId = null,
    customerId,
    receivingAccountId,
    paymentMode,
    amount,
    invoiceId = null,
    applyAmount = null,
    idempotencyKey = null,
    actor = 'finance_admin',
    scope = null
  }) {
    const payRes = receivablesEngine.recordManualPayment({
      businessUnitId,
      cityId,
      customerId,
      receivingAccountId,
      paymentMode,
      amount,
      isAdvance: true,
      idempotencyKey: idempotencyKey ? `adv-pay:${idempotencyKey}` : null,
      actor,
      scope
    });

    let allocationRes = null;
    if (invoiceId && applyAmount > 0 && payRes.payment.verificationStatus === 'confirmed') {
      allocationRes = receivablesEngine.allocatePayment({
        paymentId: payRes.payment.id,
        allocations: [{ invoiceId, amount: applyAmount }],
        idempotencyKey: idempotencyKey ? `adv-alloc:${idempotencyKey}` : null,
        actor,
        scope
      });
    }

    return {
      payment: payRes.payment,
      allocation: allocationRes,
      pendingVerification: payRes.payment.verificationStatus === 'pending_verification'
    };
  }

  return {
    billBooking,
    billContract,
    recordAdvanceAndApply
  };
}

module.exports = {
  createBillingIntegrationService
};
