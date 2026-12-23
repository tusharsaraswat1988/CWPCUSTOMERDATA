# CWP WS-B10.6 — Security and Data Integrity Audit

**Date (`Asia/Kolkata`):** 2026-12-23  
**Scope:** Code-level and test-evidence review of authentication, D-17 RBAC, D-18 payroll exclusion, IDOR, CSRF, validation, and offline security.

---

## 1. Security Control Matrix

| Domain | Mechanism | Verification Evidence | Status |
|---|---|---|---|
| **Authentication & Session** | HttpOnly cookies (`cwp_admin_sess`, `cwp_stf_sess`), `scrypt:` PIN/password hashing, staff single-device session lock, admin login math captcha + lockout | `test_b9_3_integrated_rc.js`, `test_wp02_staff_me_today_auth.js`, Chromium `/admin` & `/staff` | **Verified** |
| **D-17 RBAC & Org Containment** | `orgScopeService.js` enforces 7 roles & 6-tier BU/City/Zone/Route/Self containment on all `/api/v1/*` routers | `test_phase10_stage10_1_command_centre.js`, `test_b9_6_workflow_assurance.js`, `test_b8_2_isolation_and_offline.js` | **Verified** |
| **D-18 Staff Payroll Exclusion** | `cleaner` receives `403` on `/payroll/runs`, `/finance/*`, `/reports/export` (payroll); `ProfilePage.jsx` & `offlineStore.scrubRosterForOffline()` omit salary/KYC | `test_b9_6_workflow_assurance.js` (`3`), `test_b9_7_gap_closure.js` (`D`), `test_b9_2_approved_and_fail_closed.js`, Chromium | **Verified** |
| **Staff Ownership / IDOR** | `/api/v1/workforce/me/*` derives `staffId` from session (ignores query overrides); `assertStaffOwnsVisit` & `bookingService` reject cross-staff access (`403`) | `test_wp02_staff_me_today_auth.js` (`3`, `4`, `5`, `7`), `test_b9_7_gap_closure.js` (`C`), `test_phase1_closure.js` (`2.1`, `4.2`) | **Verified** |
| **CSRF Protection** | `router.js` enforces `X-CSRF-Token` on all cookie-authenticated mutations (`403 CSRF_INVALID`) | `test_phase10_4_integration_contracts.js` (`5`), `test_wp02_staff_me_today_auth.js` (`6`) | **Verified** |
| **Input Validation & Mass Assignment** | UUID/enum/date validation (`400`), SQL parameterized queries (`$1..$n`), CSV formula injection sanitization (`reportsExportService.js`) | `test_phase1_closure.js` (`7.1`), `test_b9_7_gap_closure.js` (`D`) | **Verified** |
| **Offline Mutation Security** | `offlineStore.js` never stores tokens/PINs/KYC/salary; `clientMutationId` idempotency prevents duplicate punches/completions/credit consumption | `test_b8_2_isolation_and_offline.js` (`1`, `3`, `4`), `test_b9_7_gap_closure.js` (`B`, `C`) | **Verified** |

## 2. Findings Classified by Severity

- **Critical:** **0**
- **High:** **0**
- **Medium:**
  1. **M-01 (`OPS-P1C-PIN`):** Legacy `staff_auth.display_pin` column still retains `4` non-null rows on DB-DEV (per `CWP_B9_1_MASTER_OWNER_DECISION_REGISTER.md`); scheduled for post-cutover drop once `scrypt:` hash parity is confirmed.
  2. **M-02 (B5.B2 TX Atomicity Test Gated):** `tests/test_b5_b2_security_and_tx_remediation.js` Block 9 (live DB-DEV rolled-back `billContractPg` single-TX test) remains blocked until `TEST_DATABASE_URL` is explicitly authorized.
- **Low:**
  1. **L-01 (Pre-login Staff 401 Message):** Unauthenticated `GET /api/v1/workforce/me/attendance` during `StaffAuthProvider` mount returns `401`/`403` with `"Unauthorized: Valid Admin session required"` in DevTools network logs (harmless functionally, slightly noisy).
  2. **L-02 (Hindi 409 Lock Message on English Login):** `authSessionService.js` returns a Hindi-only `409` single-device lock message on an English login form.
