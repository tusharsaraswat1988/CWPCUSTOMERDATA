# CWP — P1 Security Remediation Report: Payment Allocation Cross-BU IDOR

**Date:** 24 December 2026  
**Priority:** P1 — Security  
**Branch:** `feat/finance-canonical-billing-remediation` (base `c3959d5`, `main` strictly frozen at `279bd3c`)

---

## 1. Root Cause Analysis

`POST /api/v1/finance/payments/:id/allocate` (`routes/v1/financeRouter.js:940-960`) verified D-17 role permission (`finance.payment.allocate`) and then called `creditAndRefundService.allocatePaymentToDocuments(client, { paymentId, allocations, idempotencyKey, actor })` **without**:
1. Checking the source payment's `business_unit_id` against the authenticated actor's `scope` (`403 CROSS_BU_DENIED`) before `runWithDbIdempotency`.
2. Passing `scope` into `allocatePaymentToDocuments` for defense-in-depth verification on both source payment and every destination entity (`billing_documents`, `bookings`, `contracts`).

*(Note: `lockAndValidateAllocationTargets` in `services/paymentAllocationIntegrity.js` already verified BU consistency between payment and targets, but did not verify either against the authenticated actor's BU scope.)*

---

## 2. Before / After Authorization Flow

- **Before:** `assertPermission('finance.payment.allocate')` → `runWithDbIdempotency` → `allocatePaymentToDocuments` (no actor BU check on source payment or targets).
- **After:**
  1. `assertPermission(scope, 'finance.payment.allocate')` (`finance_admin` only; `business_unit_admin` and others denied `403 ROLE_PERMISSION_DENIED`).
  2. Inside `db.withTransaction`, **before** `runWithDbIdempotency`: lock authoritative source payment (`SELECT id, business_unit_id FROM public.payments WHERE id = $1 LIMIT 1 FOR UPDATE`) and enforce `assertRecordBuAccess(scope, authPay, 'Payment')` (`403 CROSS_BU_DENIED` / `404 NOT_FOUND`).
  3. Inside `allocatePaymentToDocuments(..., { scope })`: re-verify locked source payment `business_unit_id` via `orgScopeService.assertBusinessUnitAccess`, lock targets via `lockAndValidateAllocationTargets`, and verify every destination `document`, `booking`, and `contract` matches both `payment.business_unit_id` and actor `scope` (`403 CROSS_BU_DENIED`).
  4. Reject cancelled/non-issued documents (`409 INVALID_DOCUMENT_STATE`), preserve `requireIdempotencyKey` (`400`), and roll back the entire transaction on any failure.

---

## 3. Files Changed

- [routes/v1/financeRouter.js](file:///d:/cwp%20customer%20data%20app/routes/v1/financeRouter.js#L944-L976)
- [services/creditAndRefundService.js](file:///d:/cwp%20customer%20data%20app/services/creditAndRefundService.js#L1168-L1255)
- [tests/test_p1_payment_allocation_idor.js](file:///d:/cwp%20customer%20data%20app/tests/test_p1_payment_allocation_idor.js) *(new 8-case suite)*
- [tests/test_b5_b2_security_and_tx_remediation.js](file:///d:/cwp%20customer%20data%20app/tests/test_b5_b2_security_and_tx_remediation.js) *(updated over-allocation assertion to accept canonical Billing v2.3 `INSUFFICIENT_UNALLOCATED_BALANCE`)*
- [tests/test_d17_rbac_and_payroll_attribution_migration.js](file:///d:/cwp%20customer%20data%20app/tests/test_d17_rbac_and_payroll_attribution_migration.js) *(updated Track A.2 mock to return authoritative payment rows `BU_A`/`BU_B`)*

---

## 4. Exact Regression Test Results

| Suite | Result |
|---|---|
| `node tests/test_p1_payment_allocation_idor.js` | **PASS (8/8)** |
| `node tests/test_b5_b2_security_and_tx_remediation.js` (DB-DEV `TEST_DATABASE_URL`) | **PASS (9/9)** |
| `node --env-file=.env tests/test_finance_canonical_billing_remediation.js` | **PASS (6/6)** |
| `node tests/test_p0_payroll_financial_integrity.js` (DB-DEV `TEST_DATABASE_URL`) | **PASS (7/7 checks)** |
| `node --env-file=.env tests/test_d17_rbac_and_payroll_attribution_migration.js` | **PASS (5/5)** |
| `node tests/test_phase1c_migration_safety.js` | **PASS (11/11)** |
| `node tests/test_b9_6_workflow_assurance.js` | **PASS (3/3)** |
| `node tests/test_track_b1_pg_adapters.js` | **PASS (6/6)** |

---

## 5. Protected-File Integrity & Release Boundaries Confirmed

- **Untouched:** `services/orgScopeService.js`, `migrations/089_attendance_rejected_status.sql`, `migrations/090_payroll_work_attributions.sql`, `db/repositories/workforcePayrollPgRepo.js`, `routes/v1/payrollRouter.js`, `tests/test_p0_payroll_financial_integrity.js`, `.env.example`, `scripts/issue_december_dcc_invoices.js`.
- **Zero** Production DB access, **zero** Railway actions, **zero** `main` merges/pushes, **zero** Google Sheets modifications, and **zero** additional migrations.

**STOPPED — Awaiting owner review before any release action.**
