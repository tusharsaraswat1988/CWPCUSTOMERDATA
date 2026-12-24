# CWP Workforce Payroll Integrity — Final Remediation Report

**Date (`Asia/Kolkata`):** 2026-12-24  
**Environment:** Isolated DEV (`ep-weathered-frost-bi6gwflo.c-5.ap-southeast-1.aws.neon.tech`)  
**Git HEAD:** `a4df1e2944f129b04565c5f32e6b0b70f7cdc7db` (no commits/pushes performed in this phase)

---

## 1. Complete Root Cause Analysis
1. **Silent Absence Deduction on Missing Shift (`db/repositories/workforcePayrollPgRepo.js`):**
   - `classifyAttendanceDay` returns `dayStatus: 'shift not configured'` and `payableFraction: 0.0` (fail-closed per OD-ATT-02) when no effective shift assignment exists.
   - Previously, `calculatePayrollRunPg` added `1.0 - cls.payableFraction` (`1.0`) to `absentOrHalfShortfall` for any non-weekly-off, non-stipend day — including `'shift not configured'`. Consequently, `fixed_monthly` and `hybrid_fixed_variable` runs silently generated `ABSENCE_DEDUCTION` for administrative configuration gaps despite the warning stating `"(no auto-deduction, flagged for admin)"`.
2. **Item-Coupled Exception Tracking (`payroll_items.metadata`):**
   - `shiftNotConfiguredDays` was previously stored only inside `payroll_items.metadata` when `baseGross > 0`. Piece-rate (`per_cleaning`, `per_job`, `per_service`) staff with `baseGross === 0` or zero completed jobs had no `BASE` item, bypassing finalization validation.
3. **Missing Approval & Staleness Gates:**
   - `transitionPayrollRunStatusPg` only checked `payroll_items` on `finalize` (not `approve`), and did not detect when a staff member's shift/attendance configuration changed after `calculate` (stale calculation).

---

## 2. Authoritative Architecture Design
- **Single Source of Truth:** `calculatePayrollRunPg`, `getPayrollRunSummaryPg`, and `transitionPayrollRunStatusPg` now share `evaluateRunConfigurationAndStalenessPg(runner, runRow)` in `workforcePayrollPgRepo.js`, which invokes `workforceScheduleResolver` + `classifyAttendanceDay` across all active BU staff with an effective compensation rule or profile salary.
- **Centralized Exception & Staleness Snapshot (Zero DDL Required):**
  - `calculatePayrollRunPg` stores `{ ...policy, configurationExceptions, attendanceFingerprint }` inside the existing `payroll_runs.attendance_policy_json` JSONB column, independent of `payroll_items` or `baseGross > 0`.
  - `attendanceFingerprint` is a SHA-256 digest of `{ startStr, endStr, fingerprintRows }` (each staff's `payableSum` and `shiftNotConfiguredDates`).
  - Unfinalized runs (`draft`, `calculated`, `pending_approval`, `approved`) can be recalculated; `finalized`, `partially_settled`, `settled`, and `reversed` runs remain strictly immutable (`409 PAYROLL_IMMUTABLE`).

---

## 3. Files Modified / Added
- [db/repositories/workforcePayrollPgRepo.js](file:///d:/cwp%20customer%20data%20app/db/repositories/workforcePayrollPgRepo.js) — excluded `'shift not configured'` from `absentOrHalfShortfall`, added `evaluateRunConfigurationAndStalenessPg`, enforced `SHIFT_NOT_CONFIGURED_EXCEPTION` & `STALE_PAYROLL_CALCULATION` on `approve` and `finalize`, and returned `configurationExceptions`, `isStale`, `canApprove` in `getPayrollRunSummaryPg`.
- [admin-react/src/modules/PayrollPage.jsx](file:///d:/cwp%20customer%20data%20app/admin-react/src/modules/PayrollPage.jsx) — added the compact **"Configuration Required"** section inside the Payroll Run Audit & Details drawer (Staff name, Affected dates, Reason, Resolution badge, **"Configure Shift"** navigation to `/admin/security?tab=workforce_config`, and **"Recalculate Payroll"** when stale) + rebuilt `public/admin-react/`.
- [tests/test_payroll_integrity_remediation.js](file:///d:/cwp%20customer%20data%20app/tests/test_payroll_integrity_remediation.js) (new) — 23-case regression suite covering all models, lifecycle blocks, staleness, immutability, RBAC, and zero-legacy scan.

---

## 4. Before / After Payroll Calculation Examples
| Scenario (5-Day Period, `₹15,000/mo` `fixed_monthly`) | Before Remediation | After Remediation |
|---|---|---|
| Staff with 2 working days `shift not configured` | `ABSENCE_DEDUCTION = ₹1,000` (`2 × ₹500`) | `ABSENCE_DEDUCTION = ₹0`; `configurationExceptions` records `SHIFT_NOT_CONFIGURED` (`2` dates); `approve` & `finalize` blocked (`409`). |
| `per_cleaning` staff (`baseGross = ₹0`, 2 DCC jobs @ `₹150`, missing shift) | `Gross = ₹300`, `shiftNotConfiguredDays` **lost** (`finalize` bypassable) | `Gross = ₹300` preserved, `configurationExceptions` captured (`SHIFT_NOT_CONFIGURED`), `approve` & `finalize` blocked (`409`). |
| Genuine 0.5-day shortfall under valid shift | `ABSENCE_DEDUCTION = ₹250` | `ABSENCE_DEDUCTION = ₹250` (unchanged). |

---

## 5. Exception Model & Enforcement Points
- **Calculate (`calculatePayrollRunPg`):** Computes earnings without deducting missing-shift days; records staff-wise `configurationExceptions` and `attendanceFingerprint` in `attendance_policy_json`.
- **Review (`getPayrollRunSummaryPg`):** Evaluates live schedule state for unfinalized runs, marking previously flagged exceptions as `resolved` once shifts are assigned, and sets `isStale: true` if `attendanceFingerprint` changed.
- **Approve & Finalize (`transitionPayrollRunStatusPg`):** Inside `SELECT ... FROM public.payroll_runs WHERE id = $1 FOR UPDATE`, rejects with:
  - `409 SHIFT_NOT_CONFIGURED_EXCEPTION` if any live `configurationExceptions` remain.
  - `409 STALE_PAYROLL_CALCULATION` if schedule/attendance changed after `calculated_at`.

---

## 6. Compensation-Model Verification Matrix
- `fixed_monthly` (missing shift): **PASS** (`0` deduction, exception captured, approve/finalize blocked).
- `hybrid_fixed_variable` (missing shift + valid service job): **PASS** (`0` deduction, `jobGross` preserved, exception captured).
- `per_cleaning` (`baseGross = 0`, missing shift + DCC jobs): **PASS** (piece-rate earnings preserved, exception captured, approve/finalize blocked).
- `per_job` (`baseGross = 0`, missing shift + service job): **PASS** (piece-rate earnings preserved, exception captured, approve/finalize blocked).

---

## 7. Attendance & Payroll Verification Results
- `npm run build:admin` — **PASS**
- `npm run build:staff` — **PASS**
- `npm run typecheck:staff` — **PASS**
- `node tests/test_payroll_integrity_remediation.js` — **7/7 groups (23 scenarios) PASS**
- `node tests/test_authoritative_workforce_architecture.js` — **8/8 PASS**
- `node tests/test_d09_training_pay_policy.js` — **3/3 PASS**
- `node tests/test_od_phc_04_and_od_att_02.js` — **9/9 PASS**
- `node tests/test_wp01_payroll_fuel_proration_incentives.js` — **4/4 PASS**
- `node tests/test_wp02_staff_me_today_auth.js` — **7/7 PASS**

---

## 8. Finalized Payroll Immutability Evidence
- DB-DEV `public.payroll_runs` counts verified unchanged: `calculated: 3`, `draft: 4`, `finalized: 9`, `reversed: 5`.
- `calculatePayrollRunPg` rejects `finalized` runs with `409 PAYROLL_IMMUTABLE`, and `getPayrollRunSummaryPg` returns stored snapshot only (`isStale: false`).

---

## 9. Live DEV Browser QA (`http://localhost:3015/admin/payroll`)
- Verified all 4 `draft` and 3 `calculated` runs in Chromium at desktop (`1280×800`) and mobile (`390×844`):
  - Every `GET /api/v1/payroll/runs/<id>` and `/audit` returned **HTTP 200 OK** with **0 console errors** and **0 HTTP 500s**.
  - Screenshot: `C:/Users/ishit/.gemini/antigravity/brain/8f56206d-0c6e-42f4-91da-e72462914005/browser_evidence/ba775126-f41f-49c4-9a4e-4619c1b46a54/final_step_112.png`.
  - **Limitation disclosed:** None of the existing 7 unfinalized runs in DB-DEV had unconfigured staff (`configurationExceptions: []`), so the **"Configuration Required"** drawer panel and **"Configure Shift"** button navigation were verified via unit tests and build/JSX inspection rather than a live exception row in DB-DEV.

---

## 10. Production Readiness, Blockers & Recommended Release Sequence
1. **Production Staff Readiness Audit:** Blocked by `AGENTS.md` (`.env.prod.env` / `ep-still-block-*` prohibited for agent). Owner/DBA should run the read-only SQL queries in [CWP_WORKFORCE_PRODUCTION_STABILIZATION_REPORT.md](file:///d:/cwp%20customer%20data%20app/CWP_WORKFORCE_PRODUCTION_STABILIZATION_REPORT.md) directly against production.
2. **Release Governance:** Set `AUTO_MIGRATE=false` in Railway production and decouple Railway auto-deploy from `main` before promoting these payroll integrity fixes.
3. **Controlled Release Sequence:**
   - Owner reviews & commits `workforcePayrollPgRepo.js`, `PayrollPage.jsx`, `public/admin-react/`, `tests/test_payroll_integrity_remediation.js`, and this report (preserving `.agents/skills/*` and other concurrent changes).
   - Push to `main` (or promote via gated release branch) and verify `/admin/payroll` smoke test.
