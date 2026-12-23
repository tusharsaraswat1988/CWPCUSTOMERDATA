# CWP — Production Deployment Impact Assessment & Updated Phase 2 Test Report

**Report Date:** 23 December 2026  
**Branch:** `feat/staff-app-phase2-remediation` (Git Freeze active on `main`; no further commits/pushes to `main`)  
**Previous Phase 2 Report:** [STAFF_APP_PHASE2_IMPLEMENTATION_AND_VERIFICATION.md](file:///d:/cwp%20customer%20data%20app/docs/reports/STAFF_APP_PHASE2_IMPLEMENTATION_AND_VERIFICATION.md)

---

## 1. Existing Production Deployment — Read-Only Assessment

### 1.1 Deployment Identity
- **Railway Project:** `CWP DETAILERS PROD` (`b235e7c0-a6bf-4940-9196-fbade39540c4`)
- **Service:** `Cwpdetailers` (`52075d79-293f-49f5-8a3c-ac5fcccd8136`)
- **Environment:** `production` (`4d991359-9924-4529-a523-bd8de7e6bdb4`)
- **Railway Deployment ID:** `ec02a0c3-9949-43f8-81c0-c6e5993fbeec`
- **Deployed Branch & Commit SHA:** `main` · `279bd3c2d63f6951d7f01139867468477d6c9bd6` (`279bd3c`)
- **Created Timestamp:** `2026-12-23T18:00:03.889Z` (auto-triggered by Railway GitHub integration watching `tusharsaraswat1988/CWPCUSTOMERDATA` branch `main`)

### 1.2 Files and Functionality Included in `279bd3c`
Commit `279bd3c` (`49 files changed, +2668 / -988`) contains **only** the Staff App Phase 2 remediation and verification artifacts:
- **Backend (`routes/v1/*`, `services/*`):**
  - `routes/v1/apiResponse.js`, `routes/v1/workforceRouter.js`, `routes/v1/bookingsRouter.js`
  - `services/authService.js`, `services/authSessionService.js`, `services/solarContractLifecycleService.js`, `services/specialJobsService.js`, `services/staffAttendanceService.js`, `services/staffPortalService.js`, `services/staffPushService.js`
- **Staff PWA (`staff-react/src/*` & rebuilt `public/staff-react/*`):**
  - All Phase 2 fixes (`REM-01`–`REM-03`, `REM-05`–`REM-10`) and Section 5 owner-approved UX corrections across `TodayPage`, `JobsPage`, `AttendancePage`, `ProfilePage`, `StaffSolarVisitsPanel`, `StaffLoginGate`, `StaffShell`, `syncEngine`, `offlineStore`, `i18n`, `dateTime`, `imageUpload`, `main.jsx`, `App.jsx`, and `public/staff-react/` assets.
- **Tests & Reports:** `tests/test_staff_app_phase2_remediation.js`, `tests/e2e/staff_app_remediation.spec.js`, `docs/reports/STAFF_APP_PHASE2_BASELINE.md`, `docs/reports/STAFF_APP_PHASE2_IMPLEMENTATION_AND_VERIFICATION.md`.
- **Excluded:** Unrelated pre-existing uncommitted payroll/script files (`.env.example`, `db/repositories/workforcePayrollPgRepo.js`, `routes/v1/payrollRouter.js`, `tests/test_p0_payroll_financial_integrity.js`, `scripts/issue_december_dcc_invoices.js`) were **not** included in `279bd3c`.

### 1.3 Does It Contain Staff App Phase 2 Changes?
- **Yes.** `279bd3c` is the complete Staff App Phase 2 remediation (`REM-01`–`REM-03`, `REM-05`–`REM-10` + Section 5 UX corrections), with `REM-04` (Migration 089) deferred.

### 1.4 Deployment Health & Startup Status
- Railway `get-status` and `get-deployment-diagnosis` confirm deployment `ec02a0c3-9949-43f8-81c0-c6e5993fbeec` is **`SUCCESS`** on `asia-southeast1-eqsg3a` with `1` replica and no pending staged changes or failure diagnosis.
- *(Note: Raw runtime/startup log streaming was not fetched because `get-logs` is unavailable in the active Railway MCP toolset and `railway` CLI is not installed locally; health is confirmed from Railway deployment status `SUCCESS`.)*

### 1.5 Production Database Schema / Data Impact
- **Zero migrations, zero DDL, and zero DML were authored or executed in `279bd3c`.**
- Migration 089 (`staff_push_subscriptions`) was **not** created or included.
- `services/staffPushService.js` removed runtime `CREATE TABLE` DDL and safely checks `to_regclass('public.staff_push_subscriptions')`, returning `{ schemaPending: true }` if absent.
- No production database access or mutation was performed.

### 1.6 Production API & Customer-Facing Workflow Impact
- **Admin Portal (`/admin`):** Untouched; `admin-react/src/` and `public/admin-react/` were not modified.
- **Customer-Facing Bookings / Invoices / Payments:** Existing booking status transitions, entitlement consumption, and finance/payroll routes remain unchanged; cleaners are explicitly blocked from cancelling special jobs (`403`) and from payroll routes (`403`), while `POST /api/v1/bookings/special-jobs/:id/enroll` enables the missing staff acceptance step.
- **Staff App (`/staff`):** Serves the updated `public/staff-react/` bundle with `REM-01`–`REM-03` and `REM-05`–`REM-10` fixes.

---

## 2. Git Freeze & Feature Branch Status

- **Main Branch Freeze:** No further commits, merges, or pushes were made to `main` (`main` remains at `279bd3c`).
- **Active Branch:** `feat/staff-app-phase2-remediation`
- **Railway Config:** Untouched (`source.branch = "main"` auto-deploy remains as-is per owner freeze).

---

## 3. B9.7 Test C Fixture Correction (On `feat/staff-app-phase2-remediation`)

- **Changed File:** [tests/test_b9_7_gap_closure.js](file:///d:/cwp%20customer%20data%20app/tests/test_b9_7_gap_closure.js)
- **Change:** Replaced the invalid synthetic `'data:image/jpeg;base64,ZmFrZQ=='` (`"fake"`) in Workstream C (`testWorkstreamCSolarOfflineReliability`) with `VALID_MINIMAL_JPEG_DATA_URI` (`FF D8 FF E0 ... FF D9` minimal JFIF JPEG header/EOI).
- **Security Preserved:** `services/solarContractLifecycleService.js` and `services/mediaSecurityService.js` magic-byte validation (`REM-05`) were **not** weakened or modified.

---

## 4. Updated Phase 2 & Regression Test Results

| Test / Suite | Result | Details |
|---|---|---|
| `node tests/test_b9_7_gap_closure.js` | **PASS (4/4: A, B, C, D)** | `PASS: C. Solar AMC offline reliability, idempotent replay, conflict & IDOR protection verified` |
| `npm run typecheck:staff` | **PASS** | 0 TypeScript/jsconfig errors |
| `npx playwright test tests/e2e/staff_app_remediation.spec.js --trace=off --reporter=list` | **PASS (4/4)** | Chromium mobile (`390x844` & `320x640`), isolated local mode (`NODE_ENV=test`, `TEST_PORT=5999`) |
| `node tests/test_staff_app_phase2_remediation.js` | **PASS (8/8)** | REM-01..05 & REM-10 |
| `node tests/test_staff_app_remediation.js` | **PASS (5/5)** | Outside-geofence confirm, leave codes, SSE, history |
| `node tests/test_phase1_closure.js` | **PASS (10/10)** | Capabilities, eligibility, booking lifecycle, UI checks |
| `node tests/test_wp02_staff_me_today_auth.js` | **PASS** | `/api/v1/workforce/me/today` auth & IDOR |
| `node tests/test_db_guard_security.js` | **PASS** | DB isolation guard |
| `node tests/test_startup_safety.js` | **PASS** | Startup & migration gating |
| `node tests/test_connection_resolver.js` | **PASS (7/7)** | Neon/Postgres URL resolution |
| `node tests/test_phase10_4_integration_contracts.js` | **PASS (5/5)** | V1 contract & CSRF checks |
| `node tests/test_b9_6_workflow_assurance.js` | **FAIL at line 234 (`404 !== 403`)** | Fails on `POST /api/v1/payroll/fuel-claims/:id/approve` due to pre-existing uncommitted user diff in `routes/v1/payrollRouter.js` (preserved untouched per Git freeze). |

---

## 5. Strict Restrictions Confirmation

- **Production DB:** Untouched (zero queries, zero DDL/DML).
- **Railway Config / Deployments:** Untouched after freeze (no redeploy, rollback, restart, or variable/config change).
- **Google Sheets:** Untouched.
- **Migration 089:** Not created and not executed.
- **Waiting for Owner Review:** Stopped on `feat/staff-app-phase2-remediation`; no further Git or deployment action taken.
