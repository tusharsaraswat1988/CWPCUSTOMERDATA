# CWP Phase 6 — Reconciliation & Accounting Integrity Specification

## 1. Reconciliation Checks

`services/reconciliationService.js` runs deterministic checks across:
1. **Payment vs Allocations:** `payment.allocatedAmount + payment.unallocatedAmount === payment.amount` (and no allocation exceeds payment or invoice).
2. **Invoice Invariant:** `invoice.totalAmount === invoice.allocatedAmount + invoice.creditedAmount + invoice.writtenOffAmount + invoice.outstandingBalance` (and `outstandingBalance >= 0`).
3. **Booking Financial Summary:** `booking.paidAmount + booking.dueAmount === booking.totalAmount` (excluding `legacy_unverified` from settled totals).
4. **Contract Billing Summary:** Contract billed total vs issued invoices and unbilled/advance amounts.
5. **Refund Ceiling:** Sum of active/completed refunds per payment <= `payment.amount`.
6. **Receiving Account Balances:** Net confirmed inflows minus completed payouts per receiving account.
7. **Legacy Financial Discrepancies:** Surfaces `legacy_unverified` and known historical discrepancies as read-only exceptions without auto-settling or mutating them.

---

## 2. Non-Mutation Guarantee

- Reconciliation is strictly **read-only / diagnostic**: it never silently alters historical balances, never settles the two pending production booking discrepancies, and never treats the VNS-HQ 49-booking mapping as financial correction authorization.
