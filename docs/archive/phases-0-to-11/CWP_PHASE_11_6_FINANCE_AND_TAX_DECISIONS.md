# CWP Phase 11.6 Priority Decision Pack A — Financial & Tax

**Document ID:** `CWP_PHASE_11_6_FINANCE_AND_TAX_DECISIONS`  
**Date (`Asia/Kolkata`):** `2026-12-16`

---

## Scope & Dependencies
- **D-12 (GST & Tax Policy):** `services/gstInvoiceService.js` fails closed (`TAX_POLICY_INCOMPLETE`) when `ratePct`, `sacCode`/`hsnCode`, `sellerGstin`, or `sellerStateCode` are missing. Accountant/Owner must provide verified GST rates, HSN/SAC codes per service, inclusive/exclusive mode, and seller GSTINs per Business Unit before live invoicing (`055`).
- **D-13 (Cancellation & Refunds):** `services/receivablesService.js` fails closed (`refundPolicy: { configured: false, maxThreshold: 0 }`). Owner must define cancellation fee/pro-rata rules and `D-17` refund approval thresholds before live refund processing (`055`).
- **D-08 (Advance vs Instalments):** `billingIntegrationService.js` default is aligned to `'advance'` (Stage 10.1); owner confirms Solar AMC instalments remain deferred.
- **Financial Reconciliation (`-₹300`):** Two drifted `bookings` rows (`0f1fa1c3`: `due 1900 -> 0`; `1b38c473`: `due 0 -> 1600`) require owner confirmation before `chk_bookings_balance_eq` validation (blocked by Neon hold).
- **Manual Payment Verification:** `pending_verification` remains strictly separated from confirmed receivables (`FinancePage.jsx`, `receivablesService.js`).
