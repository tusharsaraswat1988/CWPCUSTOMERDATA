# CWP — B6 Acceptance Audit Test Fixture Isolation Remediation Report

**Date:** 2026-12-21  
**Target File:** `tests/test_b6_acceptance_audit.js`  
**Reference:** `CWP_POST_B7_C_PHASE10_REGRESSION_CLEANUP_REPORT.md`  
**Status:** **REMEDIATED & VERIFIED** (`tests/test_b6_acceptance_audit.js` passed `3/3` in 2 consecutive runs)

---

## 1. Root Cause Analysis

1. **Primary Failure (Shared `staff` Selection):**  
   In Test 3 (`Workforce & Payroll: exit_date proration, solar per_job, advance recovery, fuel approve/reject, and duplicate calc prevention`), `tests/test_b6_acceptance_audit.js` previously selected an arbitrary existing active staff record via:
   ```sql
   SELECT id, staff_code, joining_date, exit_date, shift_start_time, shift_end_time
   FROM public.staff WHERE business_unit_id = $1 AND is_active = TRUE LIMIT 1
   ```
   and temporarily mutated its `joining_date`, `exit_date`, `shift_start_time`, and `shift_end_time`.  
   Because that staff record (`d4009945-f919-4973-afbc-46e7a086fc95`) already had a pre-existing `active` row in `public.staff_advances` (`created_at: 2026-12-21T11:47:17.993Z`), creating the test's `1000` advance caused `calculatePayrollRunPg` to recover two active advances (`advItems.length === 2` instead of `1`), failing the assertion at `tests/test_b6_acceptance_audit.js:444` (`2 !== 1`).

2. **Secondary Isolation Dependency (Attendance Logs):**  
   When switching to a newly inserted test-owned staff record with zero attendance history, `calculatePayrollRunPg` evaluated all 13 non-Sunday days in `2026-12-01..2026-12-15` as absent, producing an absence deduction that consumed the prorated gross pay (`15350`) and capped `remainingNetForRecovery` at `0`, yielding `advItems.length === 0`. The previous shared-staff run had only succeeded when that staff member happened to have prior attendance logs in DB-DEV.

---

## 2. Exact Changes & Test-Owned Fixture Strategy

**File Modified:** `tests/test_b6_acceptance_audit.js`

1. **Dedicated Test-Owned Staff Record:**  
   Replaced `SELECT ... FROM public.staff ... LIMIT 1` and `UPDATE public.staff` with an isolated `INSERT INTO public.staff` using a unique per-run identifier:
   - `staff_code`: `B6-AUD-${uniqueTag}`
   - `name`: `[TEST] B6 Audit Staff ${uniqueTag}`
   - `joining_date`: `'2026-12-01'`, `exit_date`: `'2026-12-15'`
   - `shift_start_time`: `'09:00'`, `shift_end_time`: `'17:00'`
   - `is_active`: `TRUE`
   - Asserts `beforeSolarCnt === 0` to prove the newly created staff fixture starts completely clean.

2. **Deterministic Attendance Logs:**  
   Seeded `public.staff_attendance_logs` (`09:00+05:30` to `17:00+05:30`, `status = 'present'`) for `2026-12-01` through `2026-12-15` scoped exclusively to `st.id`, ensuring exit-date proration (`15000`) and advance recovery (`1000`) do not depend on pre-existing attendance records.

3. **Test-Scoped Cleanup (`finally`):**  
   - Cleans up `payroll_run_audit_events`, `payroll_items`, `payroll_runs` (`runId`), `solar_inspection_records`, `work_occurrences` (`contractId`), `staff_advances` (`advId`), `fuel_claims` (`fuelApproveId`, `fuelRejectId`), `staff_compensation_configs` (`compId`), and `staff_attendance_logs` (`st.id`).
   - Attempts `DELETE FROM public.staff WHERE id = $1` for `st.id`, with a safe fallback `UPDATE public.staff SET is_active = FALSE WHERE id = $1` when foreign-key references from immutable audit/payroll records prevent hard-deletion (preventing the test fixture from ever being picked up by future payroll runs or `is_active = TRUE` queries).
   - Zero pre-existing business records in DB-DEV were modified or deleted.

4. **Business Logic Preserved:**  
   Zero changes were made to `workforcePayrollPgRepo.js`, payroll recovery logic, or any test assertions.

---

## 3. Verification Results

### 3.1 Repeated `test_b6_acceptance_audit.js` Runs (DB-DEV `ep-weathered-frost-bi6gwflo`)
| Run | Result | Notes |
| :--- | :--- | :--- |
| Run 1 | **3 passed, 0 failed** | Edge Cases, Lifecycle Integrity, Workforce & Payroll all passed. |
| Run 2 | **3 passed, 0 failed** | Consecutive run confirmed deterministic behavior. |

### 3.2 Cleanup Verification (DB-DEV Read-Only Query)
- Querying `public.staff WHERE staff_code LIKE 'B6-AUD-%'` after the 2 runs returned `2` deactivated (`is_active = FALSE`) test-owned rows (retained only due to FK references from immutable payroll/work records, excluded from active payroll queries). Zero pre-existing staff records were altered.

### 3.3 Full Regression Suites
| Suite | Result |
| :--- | :--- |
| `tests/test_phase10_stage10_1_command_centre.js` | **6 passed, 0 failed** |
| `tests/test_phase10_stage10_2_operational_modules.js` | **5 passed, 0 failed** |
| `tests/test_phase10_stage10_3_admin_modules.js` | **8 passed, 0 failed** |
| `tests/test_b7_a_v1_api_migration.js` | **7 passed, 0 failed** |
| `tests/test_b7_b1_canonical_decoupling.js` | **7 passed, 0 failed** |
| `tests/test_phase11_4_boot_safety.js` | **7 passed, 0 failed** |
| `tests/test_b5_c_dcc_entitlements.js` (DB-DEV) | **16 passed, 0 failed** (historical snapshot checksums matched 100%) |
| `tests/test_b5_d_dcc_renewal.js` (DB-DEV) | **15/15 test groups passed** |
| `tests/test_geofence_browser_e2e.js` (Playwright + DB-DEV) | **ALL 10 CHECKS PASSED** |
| `tests/test_b6_browser_e2e.js` (Playwright + DB-DEV) | **TIMED OUT** at `tests/test_b6_browser_e2e.js:249` (`Timeout 30000ms exceeded` waiting for `Activate & Schedule Visits` button after `Quote accepted and solar contract created`; unrelated to `test_b6_acceptance_audit.js` — `contractsPgRepo.listContracts` returns the accepted contract in DB-DEV) |

---

## 4. Safety Confirmations

- **Production & `.env.prod*`:** Untouched; never read or accessed.
- **Database Schema & Migrations:** No DDL, no schema migrations, and no DB-DEV reset or reseed were executed.
- **Railway & Google Sheets:** Untouched.
- **B7-B Execution:** Not executed; awaiting separate owner authorization.
