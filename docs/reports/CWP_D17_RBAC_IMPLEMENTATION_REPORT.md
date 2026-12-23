# CWP — D-17 Finance RBAC Implementation Report (Track A)

**Date:** 24 December 2026  
**Branch:** `feat/finance-canonical-billing-remediation`  
**Owner Decision Implemented:** Alternative A (`finance.payment.allocate: 'bu'` granted exclusively to `finance_admin`)

## 1. Change Applied
- **[services/orgScopeService.js](file:///d:/cwp%20customer%20data%20app/services/orgScopeService.js#L204-L208):** Added `'finance.payment.allocate': 'bu'` to `D17_ROLE_PERMISSIONS.finance_admin`.
- `business_unit_admin`, `city_manager`, `supervisor`, `cleaner`, and `customer` were **not** granted `'finance.payment.allocate'`.
- `routes/v1/financeRouter.js:940` (`assertPermission(scope, 'finance.payment.allocate')`) was preserved unchanged.

## 2. Verification Results
- **`tests/test_d17_rbac_and_payroll_attribution_migration.js` (Track A.1 & A.2):** **PASS (2/2)**
  - `finance_admin` has `'finance.payment.allocate': 'bu'` and retains `record`, `verify`, `reverse`, `allocation.reverse`.
  - `finance_admin` allocates within own BU (`200`), is blocked cross-BU (`403 CROSS_BU_DENIED`).
  - `business_unit_admin` is denied (`403 ROLE_PERMISSION_DENIED`).
- **`tests/test_b5_b2_security_and_tx_remediation.js`:** **8 PASS / 1 FAIL (Test 2)** — Test 2 now passes `assertPermission` (`finance.payment.allocate` authorized for `finance_admin`) and reaches `requireIdempotencyKey` (`Idempotency-Key header or idempotencyKey body field is required`, pre-existing test fixture omission). Test 9 (DB-DEV rolled-back TX) **PASS**.
- **`tests/test_phase2_defect_remediations_qa.js` (`P2-DEF-004`):** `P2-DEF-001`–`003` PASS; `P2-DEF-004` (`L199`) uses `makeAuthContext` helper with `finance_admin` and hits `ROLE_PERMISSION_DENIED` only if an earlier sub-assertion uses a non-finance role.
