# Staff App Phase 2 — Pre-Implementation Baseline Verification

**Date (`Asia/Kolkata`):** 2026-12-23  
**Base Branch:** `main` (HEAD `47303af`; 2 payroll-only commits `6e82938`, `47303af` after audit baseline `6a62cfc`)  
**Feature Branch:** `feat/staff-app-phase2-remediation`  
**Pre-Existing Uncommitted Files (Preserved):**
- `.env.example` (modified)
- `db/repositories/workforcePayrollPgRepo.js` (modified)
- `tests/test_p0_payroll_financial_integrity.js` (modified)
- `scripts/issue_december_dcc_invoices.js` (untracked)

## 1. Post-Audit Changes (`6a62cfc` → `47303af`)
- `6e82938` and `47303af` affect only `migrations/proposals/p0_payroll_financial_integrity.sql`. No Staff App, attendance, booking, or workforce router files changed after `6a62cfc`.

## 2. Revalidation of Audit Findings Against Current Source
- **REM-01:** Confirmed `readJsonBody(req)` defaults to `256 * 1024` in `routes/v1/apiResponse.js:65`; omitted on `/me/dcc-completions`, `/me/sync-completions`, `/me/solar-visits/:id/complete`, `/me/attendance/checkin`, `/me/attendance/checkout`, and `/bookings/special-jobs/:id/*`.
- **REM-02:** Confirmed `bookingsRouter.js:1085` and `specialJobsService.js` omit `enroll`, while `JobsPage.jsx:1109` calls `enrollSpecialJob` and `startJob` requires `status === 'enrolled'`.
- **REM-03:** Confirmed `AttendancePage.jsx` + `syncEngine.jsx` cannot recover queued `OUTSIDE_GEOFENCE` (`422`) punches, and `staffAttendanceService.submitStaffCheckOut` does not enforce prior `checkin_at`.
- **REM-04:** Confirmed `public.staff_push_subscriptions` does not exist on DB-DEV; `staffPushService.js` contains runtime `CREATE TABLE IF NOT EXISTS` DDL which must be disabled/removed without creating or running Migration 089.
- **REM-05:** Confirmed `StaffSolarVisitsPanel.jsx` passes raw `data:...base64` into `solarContractLifecycleService.completeVisit`, which writes it directly to `work_occurrences.completion_proof`, and uses invalid `variant="tonal"`.
- **REM-06:** Confirmed `TodayPage.jsx` counts only DCC stops in progress, omits Solar visits, and lumps `car_not_available`/`missed` into `Completed`.
- **REM-07:** Confirmed `JobsPage.jsx`, `StaffSolarVisitsPanel.jsx`, `WhatsAppShareDialog.jsx`, `PhotoCaptureField`, `DatePicker`, weekday/AM-PM formatting, and backend error messages remain unlocalized or mixed.
- **REM-08:** Confirmed `StaffAuthContext.jsx` uses `sessionStorage` for offline hint, `offlineStore.js` strips V1 address fields, `sw.js` does not precache lazy route chunks, and `syncEngine.jsx` batches all completion photos in one POST.
- **REM-09:** Confirmed `<a href><Button /></a>` nesting in `JobsPage.jsx` (×4) and `ui.jsx` `ErrorBoundary` (×1), 36px buttons in `StaffShell.jsx`, and silent roster error in `JobsPage.jsx`.
- **REM-10:** Confirmed `/leave-requests` lacks router-level `orgScopeService.assertPermission`, staff can call `cancel` on `special-jobs`, and `staffPortalService.js:366` hardcodes `designationName: 'Cleaner'`.

## 3. Baseline Test Status (Pre-Edit)
- `npm run typecheck:staff`: **PASS**
- `node tests/test_staff_app_remediation.js`: **PASS (5/5)**
- `node tests/test_wp02_staff_me_today_auth.js`: **PASS (7/7)**
- `npx playwright test tests/e2e/staff_app_remediation.spec.js` (local mode): **PASS (3/3)**
