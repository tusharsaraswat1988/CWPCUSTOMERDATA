# CWP Phase 6 — Implementation Plan

**Phase:** 6 — Financial Completion, GST Invoicing & Receivables  
**Baseline:** Phase 5 (`PHASE 5 IMPLEMENTATION COMPLETE — READY FOR INTEGRATION`)  
**Scope:** Local implementation, unexecuted migration draft (`055`), tests, Admin V2 Finance & customer-surface integration, and documentation.  
**Guardrails:** No production/staging DB access, no DDL/DML execution (`049`–`055`), no historical financial corrections, no payment gateway integration, no git commit/push/merge/deploy.

---

## 1. Objectives & Deliverables Mapping

| Objective | Scope | Target Artifacts |
|---|---|---|
| **A — Canonical Financial Ledger** | Append-only ledger (`customer_charge`, `booking_charge`, `contract_charge`, `manual_payment`, `payment_allocation`, `allocation_reversal`, `refund`, `credit_note`, `debit_note`, `adjustment`, `write_off`, `advance_adjustment`), unique transaction IDs, BU ownership, effective/recorded timestamps, idempotency, rollback on failure | `services/financialLedgerService.js`, `CWP_PHASE_6_FINANCIAL_LEDGER_SPECIFICATION.md` |
| **B — GST Invoice Engine** | Tax invoices, advance receipts, post-completion & periodic contract invoices, credit/debit notes, cancelled invoices, FY-scoped sequential numbering per legal entity/BU, immutable issued snapshots, configurable GST policy (intra-state CGST+SGST vs inter-state IGST, SAC/HSN, inclusive/exclusive, rounding) | `services/gstInvoiceService.js`, `CWP_PHASE_6_GST_INVOICE_SPECIFICATION.md` |
| **C — Receivables & Outstanding Dues** | Customer/booking/contract/invoice outstanding, advance balances, partial payments, overpayments, due dates, ageing buckets (`current`, `1_30`, `31_60`, `61_90`, `90_plus`), credit adjustments, permission-gated write-offs, `invoice_total = allocated_payments + outstanding_balance`, `legacy_unverified` preservation | `services/receivablesService.js`, `CWP_PHASE_6_RECEIVABLES_AND_REFUNDS_SPECIFICATION.md` |
| **D — Manual Payment Operations** | Cash, UPI, bank transfer, net banking, configured methods; receipt numbering; partial/multi-invoice/multi-payment allocation; unallocated advances; allocation reversal with audit; duplicate UTR/idempotency detection; no fabricated gateway refs | `services/receivablesService.js`, `services/paymentService.js` (reused) |
| **E — Refunds & Credit Notes** | Refund lifecycle (`requested` -> `approved`/`rejected` -> `processing` -> `completed`/`failed`), partial refunds, original payment & credit note linkage, payout account details, fail-closed `D-17` refund thresholds, approved != paid | `services/receivablesService.js`, `CWP_PHASE_6_RECEIVABLES_AND_REFUNDS_SPECIFICATION.md` |
| **F — Billing Lifecycle Integration** | Bookings, DCC contracts, Solar AMC contracts, one-time services, advances, post-completion & periodic billing, cancellation charges, add-ons; strict separation of work completion, invoice issuance, payment recording, allocation, outstanding, and refund | `services/billingIntegrationService.js`, `CWP_PHASE_6_BILLING_INTEGRATION_SPECIFICATION.md` |
| **G — Admin V2 Finance & Customer Integration** | Admin V2 Finance tab (`v2-finance.js`, `v2-finance.css`, `index.html` cache-busted) + `/api/v1/finance/*` with `D-17` RBAC & BU/city scope + customer self-scope (`/api/v1/finance/my/*`) | `routes/v1/financeRouter.js`, `public/admin-v2/js/v2-finance.js`, `public/admin-v2/css/v2-finance.css`, `public/admin-v2/index.html` |
