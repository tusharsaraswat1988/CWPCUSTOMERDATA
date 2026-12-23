# CWP Phase 6 — Billing Lifecycle Integration Specification

## 1. Strict Domain Separation

Phase 6 preserves strict separation between:
1. **Work Completion** (`work_status = 'completed'`)
2. **Invoice Issuance** (`invoice_status = 'issued'`)
3. **Payment Recording** (`payment_status = 'confirmed' | 'pending_verification'`)
4. **Payment Allocation** (`payment_allocations`)
5. **Outstanding Balance** (`outstanding_balance`)
6. **Refund Processing** (`refund_status`)

Completing a booking or activating a contract never fabricates a payment, and approving a refund never marks it settled.

---

## 2. Supported Billing Flows

- **Post-Completion Booking Billing:** Generates tax invoice from the booking's server-authoritative `commercialSnapshot` (base + add-ons - discount + GST).
- **Periodic Contract Billing (DCC & Solar AMC):** Generates periodic/annual/milestone invoices from the contract's immutable `commercialSnapshot` or approved amendment delta.
- **One-Time Service Billing:** Generates single tax invoice upon completion or advance confirmation.
- **Advance Receipts & Adjustments:** Records advance receipt, tracks unallocated advance, and applies advance adjustment against issued tax invoice.
- **Cancellation Charges:** Bills only approved `cancellationPolicy` fee when configured; never invents ad-hoc fees.
