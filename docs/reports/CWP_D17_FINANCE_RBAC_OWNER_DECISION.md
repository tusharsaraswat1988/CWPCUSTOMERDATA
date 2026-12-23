# CWP — Track A: D-17 Finance Payment Allocation RBAC Owner Decision

**Audit Date:** 24 December 2026  
**Branch:** `feat/finance-canonical-billing-remediation` (`211e7bb`)  
**Mode:** Read-Only Investigation (Zero RBAC or route modifications made)

---

## 1. Current State & Observed Gap

- **Route Check (`routes/v1/financeRouter.js:940`):** `POST /api/v1/finance/payments/:id/allocate` enforces:
  ```js
  orgScopeService.assertPermission(scope, 'finance.payment.allocate');
  ```
- **Role Matrix (`services/orgScopeService.js`):**
  - `finance_admin` (`L198–221`) is granted: `finance.ar.view`, `finance.payment.record`, `finance.payment.verify`, `finance.payment.reverse`, `finance.allocation.reverse`, `finance.bill.draft.edit`, `finance.bill.standard.issue`, `finance.discount.approve`, `finance.invoice.statutory.issue`, `finance.invoice.cancel`, `finance.series.manage`, `finance.refund.approve`.
  - `business_unit_admin` (`L119–160`) is granted **zero** `finance.*` permissions (enforcing D-17 Finance-vs-Operations separation).
  - `'finance.payment.allocate'` is **not present anywhere in `services/orgScopeService.js`**.
- **Runtime Consequence:** Currently **only `superadmin`** can call `POST /api/v1/finance/payments/:id/allocate`. `finance_admin` is rejected with `403 ROLE_PERMISSION_DENIED`, causing `test_b5_b2` (Test 2) and `test_phase2_defect_remediations_qa` (`P2-DEF-004`) to fail.
- **Admin UI (`admin-react/src/modules/FinancePage.jsx:99,101,467`):** Checks `canRecordPayment` (`finance.payment.record`) / `canReversePayment` (`finance.payment.reverse`) and calls `POST /api/v1/finance/payments/:id/allocate`.

---

## 2. Alternatives for Owner Decision

### Alternative A — Grant `'finance.payment.allocate': 'bu'` to `finance_admin` (Recommended)
- **Change:** Add `'finance.payment.allocate': 'bu'` to `D17_ROLE_PERMISSIONS.finance_admin` in `services/orgScopeService.js` (keeping `business_unit_admin` without Finance allocation privileges).
- **Security Implications:**
  - Preserves **D-17 Finance-vs-Ops separation** (`business_unit_admin`, `city_manager`, `supervisor`, `cleaner` remain denied).
  - Preserves **least-privilege granularity**: payment recording (`finance.payment.record`), verification (`finance.payment.verify`), allocation (`finance.payment.allocate`), and allocation reversal (`finance.allocation.reverse`) remain distinct auditable permissions.
  - BU isolation (`orgScopeService.assertBusinessUnitAccess`) inside `allocatePaymentToDocuments` continues to block cross-BU allocation (`403 CROSS_BU_DENIED`).

### Alternative B — Change `financeRouter.js:940` to Check `'finance.payment.record'`
- **Change:** Replace `'finance.payment.allocate'` with `'finance.payment.record'` at `routes/v1/financeRouter.js:940`.
- **Security Implications:**
  - Avoids adding a new permission key to `orgScopeService.js`, **but** couples recording an unverified payment with allocating confirmed funds against invoices/bookings, reducing future role-splitting flexibility (e.g., if an AR clerk can record payments without allocating them).

---

## 3. Recommendation

Approve **Alternative A**: grant `'finance.payment.allocate': 'bu'` strictly to `finance_admin` in `services/orgScopeService.js` (and optionally surface `canAllocatePayment` in `FinancePage.jsx`). Do **not** grant it to `business_unit_admin`.

**STOPPED — Awaiting owner decision before editing `services/orgScopeService.js` or `routes/v1/financeRouter.js`.**
