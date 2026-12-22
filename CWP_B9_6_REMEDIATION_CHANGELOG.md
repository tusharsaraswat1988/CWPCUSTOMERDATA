# CWP WS-B9.6 — Remediation Changelog

**Timestamp (`Asia/Kolkata`):** 2026-12-22 17:52 IST  
**Scope:** Safe code-level remediations within existing architecture, RBAC, and fail-closed policy boundaries.

---

## Files Modified

1. **`routes/v1/financeRouter.js`**
   - `GET /payments/pending`: Added mandatory `business_unit_id = ANY(...)` scope pushdown for non-superadmins when `businessUnitId` query param is omitted (`403 SCOPE_FORBIDDEN` if no BUs assigned).
   - `POST /payments`: Normalized `body.referenceNo || body.referenceNumber || null` so payment reference numbers persist regardless of client key casing.
   - `POST /payments/:id/verify`: Normalized `body.status || body.decision` so `{ decision: 'reject' }` from `FinancePage.jsx` sets `verification_status = 'rejected'` instead of `'confirmed'`.

2. **`admin-react/src/modules/FinancePage.jsx`**
   - `recordPaymentMutation`: Added `referenceNo` alongside `referenceNumber` and a stable `recordIdempKey` (`idempotencyKey`) to prevent duplicate payment creation on double-click/retry.
   - Expanded `onSuccess` React Query cache invalidations across `recordPaymentMutation`, `verifyMutation`, `allocateMutation`, and `reverseAllocationMutation` to include `admin-finance-subledger`, `admin-finance-receivables`, `admin-finance-reconcile`, `admin-finance-invoices`, `admin-finance-customer-bookings`, and `admin-finance-audit-logs`.

3. **`admin-react/src/modules/ReportsPage.jsx`**
   - `finance_payments` report column: Updated `reference_number` accessor to `r.reference_no || r.reference_number || '—'`.

4. **`routes/v1/payrollRouter.js`**
   - `GET /fuel-claims`: Added BU and `city_manager` city scope pushdown when `businessUnitId` is omitted.
   - `POST /fuel-claims`: Added BU validation for both `cleaner` (against staff's own `business_unit_id`) and admin roles (`assertBusinessUnitAccess`).
   - `POST /fuel-claims/:id/approve` & `/reject`: Added target claim lookup and `assertBusinessUnitAccess` / `assertCityAccess` enforcement.
   - `POST /runs/:id/calculate|submit|approve|finalize|reverse|settle` & `GET /runs/:id/audit`: Added `assertBusinessUnitAccess` check on target payroll run for non-superadmins.

5. **`routes/v1/workforceRouter.js`**
   - `POST /staff/:id/unlock` & `GET /staff/:id/history`: Added target staff BU/City/Zone scope enforcement for non-superadmins.
   - `GET /weekly-off-substitutions` & `POST /weekly-off-substitutions`: Added BU/City scope filtering and target staff scope check.
   - `GET /training-sessions-v2` & `POST /training-sessions-v2/:id/attendance`: Added BU scope filtering and target session BU check.

6. **`public/admin-react/*`**
   - Rebuilt via `npm run build:admin`.

## Files Added
7. **`tests/test_b9_6_workflow_assurance.js`** — Regression test suite covering all WS-B9.6 remediations and read-only DB-DEV consistency checks.
