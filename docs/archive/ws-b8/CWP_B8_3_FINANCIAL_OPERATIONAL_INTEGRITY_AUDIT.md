# CWP Phase B8 — WS-B8.3: Financial & Operational Integrity Audit

**Date (`Asia/Kolkata`):** 2026-12-22  
**Authority:** `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` (v1.2)  
**Scope:** Workstream C — Verification of idempotency, transactional locking, ledger invariants, and scope isolation across financial and operational mutations.

---

## 1. Integrity Verification Matrix

| Control / Invariant | Mechanism Verified in Codebase | File & Line Evidence | Result |
|---|---|---|---|
| **No duplicate payment allocation** | Global Lock Hierarchy 2 (`payments -> payment_allocations -> contracts -> bookings -> invoices`) with `ORDER BY id FOR UPDATE` + `idempotency_key` deduplication + DB trigger (`072_b5_fix_payment_allocation_trigger.sql`). `pending_verification` payments cannot be allocated. | `services/paymentAllocationIntegrity.js:49-88`, `db/repositories/financeGstPgRepo.js:11` | **PASS** |
| **No duplicate invoice generation** | `issueInvoice` checks `public.invoices WHERE idempotency_key = $1 LIMIT 1` inside transaction and returns `idempotentReplay: true` if present; FY-scoped sequential numbering per BU. | `db/repositories/financeGstPgRepo.js:124-130`, `services/gstInvoiceService.js:86-97` | **PASS** |
| **No duplicate entitlement consumption** | Global Lock Hierarchy 1 (`contracts -> bookings -> dcc_daily_jobs -> entitlement_accounts -> work_occurrences -> service_jobs -> slot_reservations -> entitlement_ledger`) + `clientMutationId` idempotency in `offlineSyncService.js` + unique `(booking_id, job_date)`. | `services/dccEntitlementService.js:8-11`, `services/offlineSyncService.js:37` | **PASS** |
| **No unintended negative balances** | Invoice invariant enforced: `total_amount = allocated_amount + credited_amount + written_off_amount + outstanding_balance`; `receivablesService` / `paymentAllocationIntegrity` validate remaining `outstanding_balance` before allocation. | `db/repositories/financeGstPgRepo.js:8-10`, `services/paymentAllocationIntegrity.js:70-73` | **PASS** |
| **No cross-customer ledger access** | `lockAndValidateAllocationTargets` asserts `contract.customer_id === payment.customer_id` (`409 CUSTOMER_MISMATCH`), and same for booking/invoice. | `services/paymentAllocationIntegrity.js:82-84` | **PASS** |
| **No cross-BU financial visibility** | `financeRouter.js` enforces `finance.ar.view` / `finance.payment.record` with `orgScopeService.assertBusinessUnitAccess(scope, businessUnitId)`; `receivablesService` & `paymentAllocationIntegrity` reject cross-BU receiving accounts/targets (`403 CROSS_BU_ACCOUNT_DENIED` / `SCOPE_FORBIDDEN`). | `routes/v1/financeRouter.js:134, 618`, `services/receivablesService.js:84-86`, `services/paymentAllocationIntegrity.js:85-87` | **PASS** |
| **Immutable purchase snapshots & historical pricing** | `invoices.immutable_snapshot` and `contracts.commercial_snapshot` capture point-in-time commercial & tax state; `pricingService.js` computes totals server-side from published `package_versions`. | `db/repositories/financeGstPgRepo.js:142`, `services/pricingService.js:4-6`, `services/billingIntegrationService.js:60` | **PASS** |
| **Correct payment-to-invoice association** | `payment_allocations` explicitly links `payment_id` to `invoice_id` / `booking_id` / `contract_id`; reversal creates compensating ledger/allocation state rather than deleting history. | `services/paymentAllocationIntegrity.js:28-45`, `db/repositories/financeGstPgRepo.js:54` | **PASS** |
| **Correct DCC renewal continuity** | `dccRenewalService.js` uses `pg_try_advisory_xact_lock(hashtext('dcc_renewal'), hashtext($1))` + `SELECT ... FOR UPDATE` on parent contract, `contract_renewal_runs` idempotency, and fails closed if BU GST policy is incomplete (`D-12`). | `services/dccRenewalService.js:123-124, 198-268` | **PASS** |
| **Correct Staff job ownership & atomic mutations** | `offlineSyncService.js` verifies staff active status, validates photo payloads, and executes completion atomically with `clientMutationId`; `workforcePgRepo.js` scopes staff/jobs to BU/city. | `services/offlineSyncService.js:21-99` | **PASS** |

---

## 2. Identified Financial / Operational Gaps

1. **`D-12` GST Tax Policy Fail-Closed State (Expected / Operational Blocker):** Live `tax_invoice` issuance and taxable DCC renewals intentionally fail closed (`409 TAX_POLICY_INCOMPLETE`) until CA-verified GST rates, HSN/SAC codes, and seller GSTINs are configured per Business Unit.
2. **`D-13` Refund Threshold Fail-Closed State (Expected):** Non-superadmin refunds are blocked (`maxThreshold: 0`) until owner defines delegated refund thresholds or confirms superadmin-only refunds.
3. **`D-10` Fuel Claim Rate Governance (P2):** `POST /api/v1/payroll/fuel-claims` accepts `ratePerKm` from the request body (`routes/v1/payrollRouter.js:153`), and `ProfilePage.jsx:27` defaults `ratePerKm` to `'5'` in the client. Before enabling automated fuel payouts in payroll, the backend should derive or validate `ratePerKm` against an owner-approved BU/city fuel policy rather than trusting client-supplied rates.
