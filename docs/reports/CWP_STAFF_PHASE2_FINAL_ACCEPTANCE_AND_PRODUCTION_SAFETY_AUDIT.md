# CWP — Staff App Phase 2 Final Acceptance & Production Safety Audit

**Audit Date:** 23 December 2026  
**Mode:** Read-Only Investigation Only  
**Active Branch:** `feat/staff-app-phase2-remediation` (base `main` at `279bd3c2d63f6951d7f01139867468477d6c9bd6`)  
**Production Deployment Audited:** `ec02a0c3-9949-43f8-81c0-c6e5993fbeec` (`Cwpdetailers`, `production`, `https://cwpdetailers.in`)

---

## 1. B9.6 Failure Root-Cause Analysis (`POST /api/v1/payroll/fuel-claims/:id/approve`)

### 1.1 Observed Failure
- **File:** [tests/test_b9_6_workflow_assurance.js](file:///d:/cwp%20customer%20data%20app/tests/test_b9_6_workflow_assurance.js#L226-L234)
- **Assertion:** `assert.strictEqual(resFuelApprove.statusCode, 403)`
- **Actual Result:** `404 !== 403`

### 1.2 Root-Cause Verification
1. **Route Registration & Middleware Order:**
   - The route **is** registered in [routes/v1/payrollRouter.js](file:///d:/cwp%20customer%20data%20app/routes/v1/payrollRouter.js#L281-L282):
     `if (method === 'POST' && subPath.startsWith('/fuel-claims/') && subPath.endsWith('/approve'))`
   - Permission `orgScopeService.assertPermission(scope, 'workforce.fuel.approve')` runs first and passes for `buAAdmin` (`business_unit_admin`).
   - Authentication context (`buAAdmin` scoped to `BU_A`) and test fixture (`CLAIM_ID` owned by `BU_B`) are valid.
2. **Genuine Cause — Pre-Existing Uncommitted Diff in `routes/v1/payrollRouter.js`:**
   - In the committed baseline (`279bd3c` / `47303af`), the lookup SQL in `payrollRouter.js` selected:
     ```sql
     SELECT fc.business_unit_id, s.city_id
     FROM public.fuel_claims fc
     ```
   - In the **pre-existing uncommitted working-tree diff** in [routes/v1/payrollRouter.js](file:///d:/cwp%20customer%20data%20app/routes/v1/payrollRouter.js#L286-L290), the `SELECT` list was expanded to:
     ```sql
     SELECT fc.business_unit_id, fc.distance_km, fc.rate_per_km, fc.finalized_payroll_run_id, s.city_id
     FROM public.fuel_claims fc
     ```
   - In [tests/test_b9_6_workflow_assurance.js](file:///d:/cwp%20customer%20data%20app/tests/test_b9_6_workflow_assurance.js#L185-L187), `mockDb.query(sql)` matches only the exact substring regex:
     ```js
     if (/SELECT fc\.business_unit_id, s\.city_id/i.test(sql)) {
       return { rows: [{ business_unit_id: BU_B, city_id: CITY_B }] };
     }
     ```
   - Because `fc.distance_km, fc.rate_per_km, fc.finalized_payroll_run_id,` now sits between `fc.business_unit_id,` and `s.city_id`, `mockDb` falls through to `return { rows: [] }`, causing `payrollRouter.js` to return **`404 Fuel claim not found`** before reaching `orgScopeService.assertBusinessUnitAccess(scope, existing.rows[0].business_unit_id)` (`403`).
3. **Conclusion:** `test_b9_6_workflow_assurance.js` passes against committed `main` (`279bd3c`) and fails in the working tree solely because of the preserved uncommitted payroll changes in `routes/v1/payrollRouter.js` (not Staff App Phase 2).

### 1.3 Proposed Correction (Not Applied — Read-Only Audit)
When the owner is ready to commit/finalize the uncommitted payroll changes in `routes/v1/payrollRouter.js`, update `mockDb` in `tests/test_b9_6_workflow_assurance.js` (lines 185–187) to match `FROM public.fuel_claims fc` + `WHERE fc.id = $1` (e.g. `/SELECT\s+fc\.business_unit_id\b[\s\S]*FROM\s+public\.fuel_claims\s+fc/i`) and include `distance_km`, `rate_per_km`, and `finalized_payroll_run_id: null` in the mocked row. Do **not** alter authorization checks.

---

## 2. Production Deployment Verification (`ec02a0c3-9949-43f8-81c0-c6e5993fbeec`)

### 2.1 Checks Actually Performed (Read-Only)
| Check | Method | Observed Result |
|---|---|---|
| **Deployed Commit & Identity** | Railway MCP (`list-deployments`, `get-status`, `get-deployment-diagnosis`) | Deployment `ec02a0c3-9949-43f8-81c0-c6e5993fbeec` (`SUCCESS`, `2026-12-23T18:00:03.889Z`), service `Cwpdetailers`, env `production`, branch `main`, commit `279bd3c2d63f6951d7f01139867468477d6c9bd6` (`279bd3c`), region `asia-southeast1-eqsg3a`, `1` replica. |
| **`/staff` Phase 2 Bundle** | `GET https://cwpdetailers.in/staff` | `200 OK`. Serves exact Phase 2 asset hashes matching `public/staff-react/index.html` in `279bd3c`: `index-DLdFNvdq.js`, `query-vendor-CxzflZID.js`, `react-vendor-OBY_FU2D.js`, `index-C_DzaN05.css`. |
| **PWA Assets (`/staff/sw.js`, `/staff/manifest.json`)** | `GET https://cwpdetailers.in/staff/sw.js` & `/staff/manifest.json` | Both `200 OK`. |
| **Admin Portal Availability** | `GET https://cwpdetailers.in/admin` | `200 OK`. |
| **Staff API Auth Gate** | `GET https://cwpdetailers.in/api/v1/workforce/me/today` (unauthenticated) | `401` (rejects unauthenticated requests). |
| **Service Health / Migration Check** | `GET https://cwpdetailers.in/health` | `200 OK` (`status: "ok"`, `liveness: "alive"`, `databaseHealthy: true`, `appliedMigrations: 58`, `expectedMigrations: 58`, `pendingMigrations: 0`, `checksumErrors: 0`, `missingTables: 0`, `cloudinary: true`). **Note:** reports `readiness: "not_ready"`, `schemaReady: false`, `missingColumns: 4` (pre-existing schema condition; `279bd3c` contained zero DDL/migrations). |

### 2.2 Checks That Cannot Be Performed Safely (Without Mutating Production)
- **Raw Railway Startup/Runtime Log Streaming:** `get-logs` is unavailable in the active Railway MCP toolset and `railway` CLI is not installed locally.
- **Authenticated Production Workflows:** Staff login/session creation, attendance check-in/out submission, special-job acceptance/enrollment, staff job completion + Cloudinary photo upload, and customer booking creation/mutation were **not** executed against production (`cwpdetailers.in`) because they require real credentials and/or write transactions to production state.

---

## 3. Final Acceptance Matrix

| Domain | Status | Evidence & Notes |
|---|---|---|
| **A. Development implementation** | **COMPLETE (PHASE 2 SCOPE)** | All authorized items (`REM-01`–`REM-03`, `REM-05`–`REM-10`, Section 5 UX corrections) implemented; `REM-04` (Migration 089) cleanly deferred with zero runtime DDL. |
| **B. Automated test coverage** | **PASS (PHASE 2 & B9.7) / 1 PRE-EXISTING UNCOMMITTED FAILURE (B9.6)** | `typecheck:staff` PASS; Playwright E2E `4/4` PASS; `test_staff_app_phase2_remediation.js` `8/8` PASS; `test_b9_7_gap_closure.js` `4/4` PASS (with valid minimal JPEG fixture on `feat/staff-app-phase2-remediation`); `test_staff_app_remediation.js` `5/5`, `test_phase1_closure.js` `10/10`, `test_wp02`, `test_db_guard`, `test_startup_safety`, `test_connection_resolver` (`7/7`), `test_phase10_4` (`5/5`) all PASS. |
| **C. B9.6 outstanding failure** | **EXPLAINED — NOT PHASE 2 REGRESSION** | `test_b9_6_workflow_assurance.js` line 234 (`404 !== 403`) is caused strictly by the pre-existing uncommitted `SELECT` column expansion in `routes/v1/payrollRouter.js` breaking `mockDb`'s exact SQL regex in `test_b9_6_workflow_assurance.js`. |
| **D. Production deployment health** | **DEPLOYED (`SUCCESS`) — `readiness: not_ready` (`missingColumns: 4`)** | `ec02a0c3-9949-43f8-81c0-c6e5993fbeec` (`279bd3c`) is live and serving `200 OK` on `/staff`, `/admin`, `/staff/sw.js`, and `/staff/manifest.json` with `appliedMigrations: 58/58`, `pendingMigrations: 0`. `/health` reports `readiness: "not_ready"` due to `missingColumns: 4` (pre-existing DB column drift unrelated to `279bd3c`). |
| **E. Production workflow verification** | **UNVERIFIED (SAFE READ-ONLY BOUNDARY)** | Authenticated login, attendance, special-job enroll, photo completion, and booking mutations were **not** executed against production to avoid mutating live data. |
| **F. Database and migration safety** | **SAFE — ZERO MUTATIONS** | Zero DDL, zero DML, zero Migration 089 files, and zero production DB writes executed. |
| **G. Remaining release blockers** | **OPEN FOR OWNER REVIEW** | 1. Commit/sync `tests/test_b9_7_gap_closure.js` fixture fix (currently only on `feat/staff-app-phase2-remediation`).<br>2. Resolve pre-existing uncommitted payroll diff (`routes/v1/payrollRouter.js`) and update `test_b9_6_workflow_assurance.js` `mockDb` regex.<br>3. Owner review of `/health` `missingColumns: 4` (`readiness: "not_ready"`) on production.<br>4. Separate owner authorization if Migration 089 (`staff_push_subscriptions`) is desired later. |

---

## 4. Stop Condition

Investigation and audit report complete. Stopped on `feat/staff-app-phase2-remediation` with zero code, Git, Railway, DB, or Google Sheets changes. Awaiting explicit owner authorization before any further action.
