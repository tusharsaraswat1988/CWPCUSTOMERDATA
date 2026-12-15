/**
 * Financial Reconciliation & Accounting Integrity Service (Phase 6 — Section 10)
 *
 * Strictly diagnostic / read-only: verifies invariants across payments, allocations,
 * invoices, bookings, contracts, refunds, receiving accounts, and legacy discrepancies
 * without ever auto-settling or mutating historical discrepancies.
 */
const { round2 } = require('./financialLedgerService');

function createReconciliationService({ invoiceEngine, receivablesEngine }) {
  function runFullReconciliation({ businessUnitId = null, bookings = [], contracts = [] } = {}) {
    const exceptions = [];

    // 1. Payment totals vs allocations
    const payments = Array.from(receivablesEngine.store.payments.values())
      .filter((p) => !businessUnitId || String(p.businessUnitId) === String(businessUnitId));
    const pendingVerificationPayments = [];

    for (const p of payments) {
      const activeAllocs = receivablesEngine.store.allocations
        .filter((a) => a.paymentId === p.id && a.status === 'active')
        .reduce((s, a) => round2(s + a.amount), 0);

      if (p.verificationStatus === 'pending_verification') {
        pendingVerificationPayments.push({
          paymentId: p.id,
          receiptNumber: p.receiptNumber,
          amount: p.amount,
          customerId: p.customerId,
          paymentMode: p.paymentMode
        });
      }

      if (p.verificationStatus === 'confirmed') {
        if (Math.abs(activeAllocs - p.allocatedAmount) > 0.01) {
          exceptions.push({ type: 'PAYMENT_ALLOCATION_MISMATCH', paymentId: p.id, expected: activeAllocs, stored: p.allocatedAmount });
        }
        if (Math.abs(round2(p.allocatedAmount + p.unallocatedAmount) - p.amount) > 0.01) {
          exceptions.push({ type: 'PAYMENT_BALANCE_MISMATCH', paymentId: p.id, amount: p.amount, allocatedPlusUnallocated: round2(p.allocatedAmount + p.unallocatedAmount) });
        }
      } else {
        if (activeAllocs > 0.01 || p.allocatedAmount > 0.01 || p.unallocatedAmount > 0.01) {
          exceptions.push({
            type: 'UNVERIFIED_PAYMENT_ALLOCATION_VIOLATION',
            paymentId: p.id,
            verificationStatus: p.verificationStatus,
            allocatedAmount: p.allocatedAmount,
            unallocatedAmount: p.unallocatedAmount
          });
        }
      }

      // 5. Refund ceiling vs original payment
      const refunded = Array.from(receivablesEngine.store.refunds.values())
        .filter((r) => r.paymentId === p.id && !['rejected', 'failed'].includes(r.status))
        .reduce((s, r) => round2(s + r.amount), 0);
      if (refunded > p.amount + 0.01) {
        exceptions.push({ type: 'REFUND_EXCEEDS_PAYMENT', paymentId: p.id, paymentAmount: p.amount, refundTotal: refunded });
      }
    }

    // 2. Invoice invariant: total = allocated + credited + writtenOff + outstanding
    const invoices = Array.from(invoiceEngine.store.invoices.values())
      .filter((i) => !businessUnitId || String(i.businessUnitId) === String(businessUnitId));

    for (const inv of invoices) {
      if (inv.docType === 'tax_invoice' || inv.docType === 'debit_note') {
        const sum = round2(inv.allocatedAmount + inv.creditedAmount + inv.writtenOffAmount + inv.outstandingBalance);
        if (Math.abs(sum - inv.totalAmount) > 0.01 || inv.outstandingBalance < 0) {
          exceptions.push({
            type: 'INVOICE_INVARIANT_VIOLATION',
            invoiceId: inv.id,
            invoiceNumber: inv.invoiceNumber,
            totalAmount: inv.totalAmount,
            computedSum: sum,
            outstandingBalance: inv.outstandingBalance
          });
        }
      }
    }

    // 3. Booking financial summary & legacy_unverified surfacing (read-only)
    const legacyUnverifiedBookings = [];
    for (const b of bookings) {
      if (businessUnitId && String(b.businessUnitId || b.business_unit_id) !== String(businessUnitId)) continue;
      if (b.paymentStatus === 'legacy_unverified' || b.historicalClassification === 'legacy_unverified') {
        legacyUnverifiedBookings.push({ bookingId: b.id, status: 'legacy_unverified_pending_owner_authorization' });
        continue;
      }
      const total = round2(b.totalAmount ?? b.total_amount ?? 0);
      const paid = round2(b.paidAmount ?? b.paid_amount ?? 0);
      const due = round2(b.dueAmount ?? b.due_amount ?? 0);
      if (Math.abs(round2(paid + due) - total) > 0.01) {
        exceptions.push({ type: 'BOOKING_SUMMARY_MISMATCH', bookingId: b.id, total, paid, due });
      }
    }

    // 4. Contract billing summary
    const contractBilling = contracts
      .filter((c) => !businessUnitId || String(c.businessUnitId) === String(businessUnitId))
      .map((c) => {
        const cntInvoices = invoices.filter((i) => i.contractId === c.id);
        const billed = round2(cntInvoices.reduce((s, i) => s + i.totalAmount, 0));
        const outstanding = round2(cntInvoices.reduce((s, i) => s + i.outstandingBalance, 0));
        return { contractId: c.id, contractNumber: c.contractNumber, billed, outstanding };
      });

    // 6. Receiving account net balances (confirmed inflows - completed refunds)
    const receivingAccountBalances = {};
    for (const acc of receivablesEngine.store.receivingAccounts.values()) {
      if (businessUnitId && String(acc.businessUnitId) !== String(businessUnitId)) continue;
      const inflows = payments
        .filter((p) => p.receivingAccountId === acc.id && p.verificationStatus === 'confirmed')
        .reduce((s, p) => round2(s + p.amount), 0);
      const payouts = Array.from(receivablesEngine.store.refunds.values())
        .filter((r) => r.status === 'completed' && payments.some((p) => p.id === r.paymentId && p.receivingAccountId === acc.id))
        .reduce((s, r) => round2(s + r.amount), 0);
      receivingAccountBalances[acc.id] = {
        accountId: acc.id,
        name: acc.name,
        inflows,
        payouts,
        netBalance: round2(inflows - payouts)
      };
    }

    return {
      consistent: exceptions.length === 0,
      exceptions,
      pendingVerificationPayments,
      legacyUnverifiedBookings,
      contractBilling,
      receivingAccountBalances
    };
  }

  return {
    runFullReconciliation
  };
}

module.exports = {
  createReconciliationService
};
