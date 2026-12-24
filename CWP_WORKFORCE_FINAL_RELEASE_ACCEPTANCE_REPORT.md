# CWP Staff & Workforce — Final Release Acceptance Report

**Date (`Asia/Kolkata`):** 2026-12-24  
**Audit Scope:** Authoritative Workforce Architecture + Payroll Integrity Remediation (Read-Only Acceptance Audit)  
**Overall Verdict:** **PASS — `DEV ACCEPTED — READY FOR CONTROLLED RELEASE`**  
*(Full production acceptance remains held until controlled release of the 3 pending payroll integrity files + production staff configuration readiness verification.)*

---

## 1. Final Acceptance Checklist

| Gate | Status | Evidence |
|---|---|---|
| **1. Final Payroll Integrity** | **PASS** | Missing shifts generate `₹0` absence deduction across `fixed_monthly`, `hybrid_fixed_variable`, `per_cleaning`, and `per_job` (including `baseGross = 0`), preserve piece-rate income, and block `approve` & `finalize` (`409 SHIFT_NOT_CONFIGURED_EXCEPTION`). |
| **2. Attendance Fingerprint & Locking** | **PASS (with disclosed concurrency note)** | `attendanceFingerprint` deterministically hashes `{ startStr, endStr, fingerprintRows }` (`payableSum` + `shiftNotConfiguredDates` from punches, overrides, permanent/temp shifts, break/grace, weekly-offs/substitutions, leaves, holidays, training). `FOR UPDATE` on `payroll_runs` serializes run transitions; `READ COMMITTED` snapshot does not lock `staff_shift_assignments` rows (minor residual window noted). |
| **3. Payroll Data Compatibility** | **PASS** | Historical `finalized` runs (`9` in DB-DEV) remain immutable & untouched (`isStale: false`). Pre-fingerprint unfinalized runs (`storedFingerprint: null`) avoid false-positive staleness while still enforcing live `unresolvedExceptions` on `approve`/`finalize`. |
| **4. Admin UI Acceptance** | **PASS (with DEV data note)** | `/admin/payroll` (`Payroll Runs` → `Audit & Details`) verified across all 4 `draft` & 3 `calculated` DEV runs at `1280×800` and `390×844` (`200 OK`, zero console errors, zero `500`s). Because existing DEV runs had `0` unconfigured staff exceptions, **"Configuration Required"** → **"Configure Shift"** → **Recalculate** → **Approve** → **Finalize** UI flow is verified via unit tests (`test_payroll_integrity_remediation.js`) + JSX/route inspection (`navigate('/security?tab=workforce_config')`) rather than a live exception row. |
| **5. Final Legacy Retirement** | **PASS** | Repository-wide `git grep` across `db/`, `services/`, `routes/`, `admin-react/src/`, `staff-react/src/` returned **0 runtime references** to `staff.shift_start_time`, `staff.shift_end_time`, `staff.weekly_off`, `staff_profile_fallback`, or `source: 'staff_profile'`. |
| **6. Release Diff Audit** | **PASS** | `origin/main` is at `a4df1e2944f129b04565c5f32e6b0b70f7cdc7db`. Only the 3 approved source/test files + rebuilt `public/admin-react/` assets belong to this release; all concurrent changes (`.agents/skills/*`, `lib/startupSafety.js`, `AGENTS.md`, `NewBookingModal.jsx`, etc.) are cleanly isolated and excluded. |
| **7. Production Compatibility** | **PASS** | Railway `Cwpdetailers` is live on `a4df1e2` (`872a4a39-5b7b-4635-87ce-b2f2bc88f762`, `SUCCESS`). Migration `095` is already applied on production (`Migration 095... verified`). Pending payroll fixes use existing `payroll_runs.attendance_policy_json` — **zero additional DDL required**. |
| **8. Final Release Governance** | **PASS (Recommendations Ready)** | Railway auto-deploy on `main` + `AUTO_MIGRATE=true` confirmed; permanent governance sequence documented below. |

---

## 2. Verified Regression Results (All Executed After Final Code Edit)
- `node tests/test_payroll_integrity_remediation.js` — **7/7 groups (23 scenarios) PASS**
- `node tests/test_authoritative_workforce_architecture.js` — **8/8 PASS**
- `node tests/test_d09_training_pay_policy.js` — **3/3 PASS**
- `node tests/test_od_phc_04_and_od_att_02.js` — **9/9 PASS**
- `node tests/test_wp01_payroll_fuel_proration_incentives.js` — **4/4 PASS**
- `node tests/test_wp02_staff_me_today_auth.js` — **7/7 PASS**
- `npm run build:admin`, `npm run build:staff`, `npm run typecheck:staff` — **PASS**

---

## 3. Starting & Ending Git SHA and Approved Release File Manifest
- **Current `HEAD` & `origin/main`:** `a4df1e2944f129b04565c5f32e6b0b70f7cdc7db`
- **Approved Release File Manifest (Explicitly Staged — Do NOT use `git add -A`):**
  1. `db/repositories/workforcePayrollPgRepo.js`
  2. `admin-react/src/modules/PayrollPage.jsx`
  3. `public/admin-react/` (rebuilt static bundle for `PayrollPage.jsx`)
  4. `tests/test_payroll_integrity_remediation.js`
  5. `CWP_WORKFORCE_PRODUCTION_STABILIZATION_REPORT.md`
  6. `CWP_WORKFORCE_PAYROLL_INTEGRITY_FINAL_REPORT.md`
  7. `CWP_WORKFORCE_FINAL_RELEASE_ACCEPTANCE_REPORT.md`
- **Explicitly Excluded Unrelated Concurrent Changes:** `.agents/skills/*`, `.env.development.example`, `AGENTS.md`, `lib/startupSafety.js`, `lib/testDbGuard.js`, `scripts/*`, `admin-react/src/components/NewBookingModal.jsx`, `admin-react/src/modules/CustomerDetailPanel.jsx`, `CustomersPage.jsx`, `LeadsPage.jsx`, `tests/e2e/helpers/db-guard.js`, `tests/test_attendance_reminder_pg_dev.js`, `tests/test_db_guard_security.js`, `tests/test_startup_safety.js`, `docs/reports/CWP_P0_DB_SAFETY_GOVERNANCE_REMEDIATION_REPORT.md`, `tests/legacy_quarantine/README.md`.

---

## 4. Remaining Owner Authorizations & Controlled Release Sequence
1. **Owner Authorization 1 — Disable `AUTO_MIGRATE` & Auto-Deploy on `main` (Recommended First):** Set `AUTO_MIGRATE=false` in Railway and decouple automatic deploys from `main` (or gate via `production` branch).
2. **Owner Authorization 2 — Commit & Push Approved Manifest:** Stage **only** the 7 manifest paths above, verify `git diff --cached --check`, commit, and push to `origin/main`.
3. **Owner Authorization 3 — Production Staff Readiness Audit & Smoke Test:** Run the read-only SQL in `CWP_WORKFORCE_PRODUCTION_STABILIZATION_REPORT.md` against `ep-still-block-bifdmum1` to classify and assign shifts/weekly-offs for active production staff, then smoke-test `/admin/payroll` and `/staff/today` on `https://cwpdetailers.in`.
