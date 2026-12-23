# CWP WS-B10.2 — Security Regression Audit

**Date (`Asia/Kolkata`):** 2026-12-22  
**Suite Inspected:** `tests/test_b5_b2_security_and_tx_remediation.js` + `tests/test_phase10_4_integration_contracts.js` + `tests/test_wp02_staff_me_today_auth.js` + `tests/test_b9_6_workflow_assurance.js` + `tests/test_b9_7_gap_closure.js`

---

## 1. B5.B2 Security Failure Investigation

The B5.B2 suite (`tests/test_b5_b2_security_and_tx_remediation.js`) previously reported two failures (Tests `7` and `8`) and one blocked block (Block `9`):

1. **Test 7 (`Legacy Containment & UI docType`)**:
   - **Why it failed:** Attempted `require.resolve('../services/dccService')`, which no longer exists on disk.
   - **Security meaning:** Previously ensured legacy `dccService` could not bypass PostgreSQL cutover, and ensured `FinancePage.jsx` defaulted `docType` to `'advance_receipt'` (never invalid `'non_tax_receipt'`).
   - **Reconciliation:** Verified `services/dccService.js` remains deleted, `routes/v1/contractsRouter.js` enforces `ops.contracts.*` permissions, and `FinancePage.jsx` still enforces `docType: 'advance_receipt'`. **Status: PASS.**

2. **Test 8 (`POST /api static auth & stopCustomerService TX error propagation`)**:
   - **Why it failed:** Checked `server.js` for removed legacy `if (payload.action === 'generateDccDailyJobs')` and `if (payload.action === 'stopCustomerService')` blocks.
   - **Security meaning:** Verified unauthenticated/unscoped callers cannot trigger DCC job generation or stop customer services, and `stopCustomerService` never swallows inner TX errors with `.catch(() => null)`.
   - **Reconciliation:** Verified `server.js` no longer exposes `generateDccDailyJobs` on `POST /api` (returns `404 Endpoint Not Found`), verified canonical `routes/v1/opsRouter.js` enforces `assertPermission(scope, 'ops.routes.manage')` on `/dcc/daily-jobs/generate`, and preserved the `stopCustomerService` TX error-propagation check. **Status: PASS.**

3. **Block 9 (`Real DB-DEV Rolled-Back TX Verification`)**:
   - **Status: `BLOCKED_BY_SAFETY_BOUNDARY` (exit `2`).**
   - **Reason:** `lib/testDbGuard.js` (`resolveVerifiedTestDatabaseUrl`) strictly requires `TEST_DATABASE_URL` to be explicitly provided for DB-writing tests and refuses to auto-load `.env` or fall back to `DATABASE_URL`. Per WS-B10.2 no-DML/safety rules, `TEST_DATABASE_URL` was intentionally not exported.
   - **Authorization needed to unblock:** Explicit owner authorization to run rolled-back DB-DEV transaction tests with `TEST_DATABASE_URL` pointing to `ep-weathered-frost-bi6gwflo / neondb`.

---

## 2. Preserved & Strengthened Security Guarantees

- **Tests 1–6 of B5-B2 (`PASS`):**
  1. `GET /api/v1/finance/receivables` BU/city SQL scoping & empty-scope `403`.
  2. `POST /api/v1/finance/payments/:id/allocate` cross-BU `403`, targetless `400`, target conflict `409`, over-allocation `409`.
  3. `GET /api/v1/bookings/calendar/history` & `POST /api/v1/bookings` fail-closed city scope `403`.
  4. `billContractPg` single-TX rollback on ledger insert failure.
  5. `POST /api/v1/contracts` (`autoActivate: true`) single-TX atomicity.
  6. `applyEntitlementEvent('expire')` sets `status = 'expired'`.
- **Added CSRF Contract Test (`test_phase10_4_integration_contracts.js` Check 5):** Verified cookie-authenticated `POST /api/v1/bookings` without `X-CSRF-Token` is rejected with `403 CSRF_INVALID`, and `admin-react/src/lib/apiClient.js` attaches `X-CSRF-Token` on mutations.
