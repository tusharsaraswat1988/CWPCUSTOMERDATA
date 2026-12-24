# CWP Workforce Production Stabilization Report

**Date (`Asia/Kolkata`):** 2026-12-24  
**Project:** CWP Minor App (`CWP DETAILERS PROD` / `https://cwpdetailers.in`)  
**Task:** P0 Production Stabilization & Controlled Forward Fix (Option B)

---

## 1. Starting and Ending Git SHA
- **Starting `HEAD` / `origin/main`:** `056c654fd541baeaaf1751f8a76a16a1a3ada1f6`
- **Hotfix Commit SHA:** `a4df1e2944f129b04565c5f32e6b0b70f7cdc7db` (`fix(staff-portal): replace undefined getIstTodayDateString with operationalCalendarService.formatIstDate`)
- **Ending `HEAD` / `origin/main`:** `a4df1e2944f129b04565c5f32e6b0b70f7cdc7db`
- **Preserved Concurrent Changes:** All unrelated working-tree changes (`.agents/skills/*`, `AGENTS.md`, `lib/startupSafety.js`, `lib/testDbGuard.js`, `scripts/*`, `tests/test_startup_safety.js`, etc.) were preserved untouched; only `services/staffPortalService.js` and `tests/test_authoritative_workforce_architecture.js` were committed and pushed.

---

## 2. Hotfix Commit and Deployment Evidence
- **Staged & Pushed Files (`a4df1e2`):**
  - `services/staffPortalService.js` (`+2/-1`): imports `operationalCalendarService` and replaces undefined `getIstTodayDateString()` with `operationalCalendarService.formatIstDate()`.
  - `tests/test_authoritative_workforce_architecture.js` (`+46/-0`): adds Test 8 executing `staffPortalService.getStaffData` and asserting IST midnight boundary (`2026-12-24T18:35:00.000Z` → `2026-12-25` vs `2026-12-24T18:25:00.000Z` → `2026-12-24`).
- **Railway Deployment Evidence (`CWP DETAILERS PROD` / `Cwpdetailers`):**
  - **Deployment ID:** `872a4a39-5b7b-4635-87ce-b2f2bc88f762`
  - **Status:** **`SUCCESS`** (`asia-southeast1-eqsg3a`, live at `https://cwpdetailers.in`)
  - **Branch / Commit:** `main` · `a4df1e2`

---

## 3. Actual Production Database Identity & Governance Constraint
- **Canonical Production Target (per `AGENTS.md`):** `CWP MINOR APP NEW PROD` (`dawn-lab-73463951` / `ep-still-block-bifdmum1.c-5.ap-southeast-1.aws.neon.tech`).
- **Governance Limitation Disclosed:** Per `AGENTS.md` (`<user_rules>`), `.env.prod.env` and direct connections to `ep-still-block-*` remain strictly blocked in the agent's local execution environment. Therefore, **zero direct SQL queries were executed against production by the agent**; production schema & migration verification below relies on Railway's actual container startup logs and provides the exact read-only SQL queries for the owner/DBA to run directly.

---

## 4. Migration 095 Verification Evidence
- **Railway Startup Logs (`22285005-f33e-4b47-b78f-7f0b06a60f08`, `056c654`):**
  - `[Status]: Migration 095_authoritative_workforce_shifts_weekly_off.sql (095) verified (52864c6fee50).`
  - `ALL MIGRATIONS COMPLETED SUCCESSFULLY`
- **Migration Delta Audit (`d06fafc..a4df1e2`):** Only `migrations/095_authoritative_workforce_shifts_weekly_off.sql` was added; `092`, `093`, `094` were preserved.
- **Read-Only Production SQL Inspection Queries (For Owner/DBA Execution):**
  ```sql
  BEGIN READ ONLY;
  SELECT version, name, checksum, applied_at FROM public.schema_migrations WHERE version::int >= 90 ORDER BY version::int DESC;
  SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_name IN ('staff_shift_assignments', 'staff_shift_assignment_audit');
  SELECT column_name, data_type FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'shift_definitions' AND column_name IN ('break_duration_minutes', 'is_overnight', 'updated_at', 'updated_by');
  SELECT tgname FROM pg_trigger WHERE tgrelid = 'public.staff_shift_assignment_audit'::regclass AND NOT tgisinternal;
  SELECT status, COUNT(*)::int AS cnt, COALESCE(SUM(total_net_payable), 0) AS net_sum FROM public.payroll_runs GROUP BY status ORDER BY status;
  COMMIT;
  ```

---

## 5. Production Staff Configuration Readiness Report (SQL Template — Unexecuted on Prod)
Because direct production SQL access is blocked by `AGENTS.md` safety rules, live production per-staff counts are **unverified** from this environment. Execute the following read-only query against `ep-still-block-bifdmum1` to classify every production staff member into **A (Fully Configured)**, **B (Shift Missing)**, **C (Weekly Off Missing)**, **D (Both Missing)**, **E (Conflicting Configuration)**, or **F (Requires Admin Review)** without exposing Aadhaar/bank/PIN data:
```sql
BEGIN READ ONLY;
SELECT
  s.staff_code,
  s.name,
  s.is_active,
  bu.code AS business_unit_code,
  s.joining_date,
  (SELECT COUNT(*) FROM public.staff_shift_assignments a WHERE a.staff_id = s.id AND a.is_active = TRUE AND a.effective_from <= CURRENT_DATE AND (a.effective_to IS NULL OR a.effective_to >= CURRENT_DATE)) AS active_shift_count,
  (SELECT COUNT(*) FROM public.staff_weekly_off_schedules w WHERE w.staff_id = s.id AND w.effective_from <= CURRENT_DATE AND (w.effective_to IS NULL OR w.effective_to >= CURRENT_DATE)) AS active_wo_count,
  s.shift_start_time AS legacy_shift_start,
  s.shift_end_time AS legacy_shift_end,
  s.weekly_off AS legacy_weekly_off
FROM public.staff s
LEFT JOIN public.business_units bu ON bu.id = s.business_unit_id
WHERE s.deleted_at IS NULL
ORDER BY s.is_active DESC, s.staff_code ASC;
COMMIT;
```

---

## 6. Proposed Backfill Preview Strategy (Zero Guessed Dates, Zero DML Executed)
1. **Shift Definitions:** Group distinct `(business_unit_id, legacy_shift_start, legacy_shift_end)` pairs where `legacy_shift_end > legacy_shift_start` (or flag `<=` for overnight Admin Review) and create/reuse `shift_definitions` per BU.
2. **Permanent Shift Assignments:** Insert into `staff_shift_assignments` (`assignment_type = 'permanent'`, `effective_from = joining_date`) **only** where `joining_date` is non-null and unambiguous, and no active overlapping assignment exists.
3. **Independent Weekly-Off Schedules:** Insert into `staff_weekly_off_schedules` (`shift_id = NULL`, `weekly_off_days = [dow]`, `effective_from = joining_date`) **only** where `joining_date` is valid and `legacy_weekly_off` maps cleanly to `0..6`.
4. **Admin Review Routing:** Any staff missing `joining_date`, missing `business_unit_id`, or having conflicting/invalid legacy values must NOT receive guessed dates; they remain `SHIFT_NOT_CONFIGURED` for explicit Admin UI assignment.

---

## 7. Attendance and Payroll Integrity Findings
- **Staff Check-In / Check-Out (`SHIFT_NOT_CONFIGURED`):** Punches succeed and raw `checkin_at` / `checkout_at` evidence is preserved (`shift_id = NULL`), while late/early/overtime evaluation is skipped.
- **Finalization Protection:** `transitionPayrollRun` (`workforcePayrollPgRepo.js:1578-1591`) blocks `finalize` with `409 SHIFT_NOT_CONFIGURED_EXCEPTION` if active `payroll_items` have `metadata.shiftNotConfiguredDays > 0`.
- **P0/P1 Payroll Calculation Defects Identified (Not Yet Patched — Separate Authorization Required):**
  1. **P0 — Silent Deduction on `shift not configured` (`workforcePayrollPgRepo.js:1197`):** `calculatePayrollRunPg` adds `1.0 - cls.payableFraction` (`1.0`) to `absentOrHalfShortfall` whenever `cls.dayStatus === 'shift not configured'`, causing an unintended `ABSENCE_DEDUCTION` on `fixed_monthly` / `hybrid_fixed_variable` runs despite the warning claiming `(no auto-deduction, flagged for admin)`.
  2. **P1 — Piece-Rate (`per_cleaning` / `per_job`) Finalization Gate Gap (`workforcePayrollPgRepo.js:1419`):** `shiftNotConfiguredDays` metadata is only written when `baseGross > 0`. Piece-rate staff with `baseGross === 0` do not get a `BASE` item carrying `shiftNotConfiguredDays`, which can allow `finalize` to proceed without triggering `SHIFT_NOT_CONFIGURED_EXCEPTION`.
  3. **P1 — Approval Gate:** `approve` transitions do not currently check `shiftNotConfiguredDays > 0` (only `finalize` does).

---

## 8. Legacy Dependency Verification
- Static repository scan (`test_authoritative_workforce_architecture.js` Test 7) passed with **0 runtime references** to `staff.shift_start_time`, `staff.shift_end_time`, `staff.weekly_off`, `staff_profile_fallback`, or `source: 'staff_profile'` across `db/`, `services/`, `routes/`, `admin-react/src/`, and `staff-react/src/`.

---

## 9. Browser and API Verification Evidence
- **Local Verification (Against DB-DEV before `a4df1e2` push):**
  - `node tests/test_authoritative_workforce_architecture.js` → **8 passed, 0 failed**.
  - `node tests/test_wp02_staff_me_today_auth.js` → **7 passed, 0 failed**.
  - `node tests/test_d09_training_pay_policy.js` → **3 passed, 0 failed**.
  - `node tests/test_od_phc_04_and_od_att_02.js` → **9 passed, 0 failed**.
  - `node tests/test_wp01_payroll_fuel_proration_incentives.js` → **4 passed, 0 failed**.
  - Chromium verified Admin (`/admin/staff`, `/admin/security`) and Staff PWA (`/staff/today`, `/staff/attendance`, `/staff/profile` at `390×844`) with HTTP 200 and zero console errors.
- **Production Authenticated Verification (`https://cwpdetailers.in`):** **Unverified** (per strict prohibition against creating production test data or resetting production staff PINs).

---

## 10. Remaining Defects Classified (P0 / P1 / P2)
- **P0:** `calculatePayrollRunPg` (`workforcePayrollPgRepo.js:1197`) counts `shift not configured` days in `absentOrHalfShortfall`, deducting salary on `fixed_monthly` runs.
- **P1:** Piece-rate staff with `baseGross === 0` omit `shiftNotConfiguredDays` metadata (`workforcePayrollPgRepo.js:1419`), and `approve` lacks the `SHIFT_NOT_CONFIGURED_EXCEPTION` check.
- **P2:** Production staff members without `staff_shift_assignments` / `staff_weekly_off_schedules` rows will show `SHIFT_NOT_CONFIGURED` until backfilled or assigned in Admin UI; Staff PWA `offline` toggle was not simulated in `webview_browser` (`setOffline` unavailable).

---

## 11. Root Cause of Automatic Production Migration
- Railway `Cwpdetailers` has automatic GitHub deploy on `main` **AND** `AUTO_MIGRATE=true` set in its 23 environment variables.
- In `lib/startupSafety.js:265-270`, `AUTO_MIGRATE === 'true'` explicitly overrides the production default block (`Production startup migration explicitly enabled via AUTO_MIGRATE=true`), causing `server.js` to execute `migrate.runMigration({ source: 'server_startup' })` on every push to `main`.

---

## 12. Future Release Governance Recommendations
1. Set `AUTO_MIGRATE=false` in Railway production environment variables so schema migrations only run via explicit, pre-backed-up CLI execution.
2. Decouple Railway production auto-deploy from `main` (deploy via a dedicated `production` branch or manual Railway promotion after CI + DEV verification).
3. Add a mandatory GitHub Actions / pre-push gate running `npm run build:admin && npm run build:staff && npm run typecheck:staff` and all workforce/payroll/auth test suites.

---

## 13. Remaining Owner Decisions
1. **Authorize Payroll P0/P1 Fix:** Exclude `'shift not configured'` from `absentOrHalfShortfall` in `workforcePayrollPgRepo.js` and enforce `SHIFT_NOT_CONFIGURED_EXCEPTION` for piece-rate runs and `approve`.
2. **Execute Read-Only Production Inspection & Staff Backfill:** Run Section 4/5 read-only SQL against `ep-still-block-bifdmum1` and assign/backfill shifts and weekly-offs for active production staff.
3. **Update Railway Governance:** Set `AUTO_MIGRATE=false` and disable auto-deploy on `main`.
