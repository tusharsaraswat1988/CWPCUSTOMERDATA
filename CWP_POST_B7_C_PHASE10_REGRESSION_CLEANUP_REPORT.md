# CWP — Post B7-C Phase 10 Regression Cleanup Report

**Date:** 2026-12-21  
**Architecture Authority:** `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` v1.2  
**Baseline Reference:** `CWP_B7_C_LEGACY_RETIREMENT_EXECUTION_REPORT.md`  
**Status:** **COMPLETE** (with 1 pre-existing DB-DEV fixture-isolation failure in `test_b6_acceptance_audit.js`, zero new regressions)

---

## 1. Executive Summary

Following the authorized B7-C Legacy Retirement (Steps 1–4), the Phase 10 contract test suites and legacy QA test directory were cleaned up so that tests validate the canonical React Admin (`/admin`), React Staff (`/staff`), and `/api/v1/*` architecture without relying on retired `public/admin-v2/*`, legacy `POST /api`, `public/js/staff-portal.js`, or deleted `services/dccService.js`.

- **No application business logic was modified.**
- **No security, RBAC, IDOR, financial, DCC, or workforce assertions were weakened or removed.**
- **All updated Phase 10 suites (`10.1`, `10.2`, `10.3`), B7-A, B7-B1, Phase 11.4, B5-C, B5-D, production builds, and Playwright Browser E2E suites passed 100%.**

---

## 2. Outdated Assertions & Root Causes

### 2.1 `tests/test_phase10_stage10_2_operational_modules.js` (Test #5)
- **Root Cause:** Test #5 still asserted that `BookingsPage.jsx`, `OperationsPage.jsx`, and `ContractsPage.jsx` rendered legacy placeholder strings (`Migration 053 Pending`, `Migration 054 Pending`, `Migration 052 Pending`). Those placeholders had already been replaced in the React Admin UI by live `/api/v1/*` data integrations and `DatabaseUnavailableCard` 503 persistence-unavailable fallbacks when the corresponding migrations were completed.
- **Fix Applied:** Updated Test #5 to verify that `BookingsPage.jsx`, `OperationsPage.jsx`, and `ContractsPage.jsx` integrate with their canonical `/api/v1/*` endpoints and render `DatabaseUnavailableCard` for persistence-unavailable fallback.

### 2.2 `tests/test_phase10_stage10_3_admin_modules.js`
- **Root Cause:**
  - Test 1 expected 12 routes in `routeRegistry.js`, whereas the canonical Admin SPA has 13 native React routes.
  - Test 2 checked stale module expectations for lazy-loaded Stage 10.3 chunks.
  - Test 3 still referenced `public/admin-v2/index.html`, which was retired and deleted during B7-C Step 2.
  - Tests 4–7 contained historical `postAction` assertions from the pre-B7-A/B7-C era when Admin modules called `POST /api`.
- **Fix Applied:**
  - Updated Test 1 to verify all 13 native React routes in `routeRegistry.js`.
  - Updated Test 2 to verify the 4 lazy-loaded Stage 10.3 modules and their built chunks.
  - Updated Test 3 to confirm `public/admin-v2/index.html` is retired (absent).
  - Updated Tests 4–7 to assert canonical `/api/v1/*` endpoints in `StaffPage.jsx`, `FinancePage.jsx`, `PayrollPage.jsx`, and `SecuritySettingsPage.jsx`, while **preserving all masking, RBAC, `team_lead`, `Opaque Ref`, and D-17 7-role matrix assertions**.

---

## 3. Legacy QA Tests Archived

13 legacy-only QA tests in `tests/` that exclusively depended on retired `public/admin-v2/*`, `public/js/staff-portal.js`, legacy `POST /api`, or deleted `services/dccService.js` were moved to `tests/legacy_quarantine/`:

1. `test_admin_v2_customer_edit_ownership.js` — Exclusively tested retired `public/admin-v2/*` DOM/scripts.
2. `test_v2_sequence_unassigned_selection_qa.js` — Exclusively tested retired `public/admin-v2/*` sequence UI.
3. `test_dcc_core_operations_qa.js` — Exclusively coupled to deleted `services/dccService.js` / legacy dispatcher.
4. `test_dcc_package_booking_creation_qa.js` — Exclusively coupled to legacy DCC booking creation / `dccService.js`.
5. `test_daily_route_execution_qa.js` — Exclusively coupled to retired `admin-v2` / legacy route execution.
6. `test_assign_jobs_migration_qa.js` — Exclusively coupled to retired `admin-v2` / legacy job assignment migration.
7. `test_no_legacy_plan_display.js` — Exclusively asserted DOM in retired `public/admin-v2/*`.
8. `test_staff_settings_tab_qa.js` — Exclusively tested retired `public/js/staff-portal.js` / `admin-v2`.
9. `test_staff_status_button_qa.js` — Exclusively tested retired `public/js/staff-portal.js` UI.
10. `test_supervisor_designation_staff_ui_qa.js` — Exclusively tested retired `admin-v2` / legacy staff UI.
11. `test_hybrid_package_admin_form.js` — Exclusively tested retired `public/admin-v2/*` package form.
12. `test_vehicle_photo_and_color_qa.js` — Exclusively tested retired `public/admin-v2/*` vehicle UI.
13. `test_special_jobs_hydration_qa.js` — Exclusively coupled to retired `admin-v2` / legacy special jobs hydration.

All meaningful financial, security, RBAC, IDOR, booking cancellation/settlement, DCC entitlement/renewal, and workforce tests (including `test_phase1a_financial_foundation.js`, `test_phase1a_security.js`, `test_phase1b_financial_integrity.js`, `test_phase1_closure.js`, `test_b5_b2_security_and_tx_remediation.js`, `test_booking_cancel_and_settle_qa.js`) were preserved in `tests/`.

---

## 4. Files Changed

| File | Change |
| :--- | :--- |
| `tests/test_phase10_stage10_2_operational_modules.js` | Updated Test #5 assertions from obsolete `Migration 052/053/054 Pending` placeholders to canonical `/api/v1/*` + `DatabaseUnavailableCard` checks. |
| `tests/test_phase10_stage10_3_admin_modules.js` | Updated Tests 1–7 from `postAction` / `public/admin-v2/index.html` / 12-route expectations to canonical `/api/v1/*`, 13-route `routeRegistry.js`, and retired `admin-v2` checks. |
| `tests/legacy_quarantine/*` (13 files) | Archived 13 obsolete legacy-only QA scripts from `tests/`. |
| `CWP_POST_B7_C_PHASE10_REGRESSION_CLEANUP_REPORT.md` | Created this final cleanup report. |

---

## 5. Verification Results (Before vs. After)

### 5.1 Production Builds
| Command | Result |
| :--- | :--- |
| `npm run build:admin` | **PASS** (`✓ built in 1.85s`, 0 warnings) |
| `npm run build:staff` | **PASS** (`✓ built in 1.40s`, 0 warnings) |

### 5.2 Unit & Contract Suites
| Suite | Before Cleanup | After Cleanup |
| :--- | :--- | :--- |
| `tests/test_phase10_stage10_1_command_centre.js` | 6 passed, 0 failed | **6 passed, 0 failed** |
| `tests/test_phase10_stage10_2_operational_modules.js` | 4 passed, 1 failed (Test #5) | **5 passed, 0 failed** |
| `tests/test_phase10_stage10_3_admin_modules.js` | Outdated `postAction` / `admin-v2` assertions | **8 passed, 0 failed** |
| `tests/test_b7_a_v1_api_migration.js` | 7 passed, 0 failed | **7 passed, 0 failed** |
| `tests/test_b7_b1_canonical_decoupling.js` | 7 passed, 0 failed | **7 passed, 0 failed** |
| `tests/test_phase11_4_boot_safety.js` | 7 passed, 0 failed | **7 passed, 0 failed** |

### 5.3 DB-DEV Suites (`ep-weathered-frost-bi6gwflo-pooler.c-5.ap-southeast-1.aws.neon.tech`)
| Suite | Result | Notes |
| :--- | :--- | :--- |
| `tests/test_b5_c_dcc_entitlements.js` | **16 passed, 0 failed** | Historical pre/post-test snapshot checksums matched 100%. |
| `tests/test_b5_d_dcc_renewal.js` | **15/15 test groups passed** | All renewal, cycle, cutover, and IDOR checks passed. |
| `tests/test_b6_acceptance_audit.js` | **2 passed, 1 failed** | Pre-existing DB-DEV fixture-isolation issue (see §6). |

### 5.4 Playwright Browser E2E Suites (DB-DEV)
| Suite | Result |
| :--- | :--- |
| `tests/test_b6_browser_e2e.js` | **ALL CHECKS PASSED** (Admin solar pricing/quotes/contracts/workforce + Staff visit completion + cross-staff IDOR). |
| `tests/test_geofence_browser_e2e.js` | **ALL 10 CHECKS PASSED** (Admin geofence CRUD + Staff 422 `OUTSIDE_GEOFENCE` / `LOCATION_INACCURATE` + 403 RBAC). |

---

## 6. Pre-Existing Failure Analysis (`test_b6_acceptance_audit.js`)

- **Observed Failure:** `Workforce & Payroll: exit_date proration, solar per_job, advance recovery, fuel approve/reject, and duplicate calc prevention` failed at `tests/test_b6_acceptance_audit.js:444:14` (`AssertionError: 2 !== 1` on `advItems.length`).
- **Root Cause:** `test_b6_acceptance_audit.js` (line 270) selects an existing active staff row via `LIMIT 1` (`d4009945-f919-4973-afbc-46e7a086fc95`), which already had an `active` row in `public.staff_advances` (`created_at: 2026-12-21T11:47:17.993Z`, prior to this session). When the test created its own advance and ran `calculatePayrollRunPg`, payroll correctly recovered both active advances (`advItems.length === 2`), tripping the test's `assert.strictEqual(advItems.length, 1)` assumption.
- **Classification:** **Pre-existing DB-DEV fixture-isolation issue**, not a regression from B7-C or Phase 10 test cleanup. Per the no-DDL/DML constraint, DB-DEV data was not altered and the test assertion was not weakened.

---

## 7. Safety & Boundary Confirmations

- **Database Schema & Data:** No DDL, no DML, no migrations, and no DB-DEV reset/reseed were executed.
- **Production & `.env.prod*`:** Strictly untouched; never read, opened, or accessed.
- **Railway & Google Sheets:** Strictly untouched.
- **B7-B & B7-C Step 5:** Not executed; awaiting separate owner authorization.
