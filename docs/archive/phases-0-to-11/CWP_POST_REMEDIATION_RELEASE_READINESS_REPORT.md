# CWP — Post-Remediation Release Readiness Report

**Review Date (`Asia/Kolkata`):** `2026-12-17`  
**Repository Baseline:** `main` @ `ac7ce51` + local post-review fix in [staff-react/src/lib/offlineStore.js](file:///d:/cwp%20customer%20data%20app/staff-react/src/lib/offlineStore.js#L93-L97) (uncommitted per read-only/no-push directive)  
**Release Readiness Verdict:** **`NOT READY FOR FULL SIGN-OFF — BLOCKED ON LIVE `DB-DEV` POSTGRESQL ACCEPTANCE (`P1-01`) & OWNER POLICY DECISIONS (`D-10`, `D-12`, `D-13`, `D-15`)`**

---

## 1. Executive Summary

All code-level Phase 1 and Phase 2 defects (`P2-DEF-001` through `P2-DEF-005`) plus the newly discovered `offlineStore.js` SEE checklist stripping bug (`P2-DEF-006`) have been remediated and verified in isolated tests and headless Chromium. However, **genuine production-readiness sign-off cannot be granted** until:
1. **`DB-DEV` (`P1-01`)** is provisioned (cloned from `DB-B` at schema `058`, with migrations `059` + `060` applied) and the real PostgreSQL acceptance suite (`CWP_REAL_POSTGRESQL_ACCEPTANCE_CHECKLIST.md`) passes without mocks.
2. **Owner decisions** `D-10` (Payroll fuel/proration/incentives), `D-12` (GST tax matrix), `D-13` (Non-superadmin refund thresholds), and `D-15` (Live GPS tracking) are either approved and configured or explicitly deferred from launch scope.
3. **Remaining `OPEN` UX/catalogue items** (`GAP-013`–`GAP-015` versioned catalogue/pricing UI, `GAP-018` Contract Create/Activate UI, `GAP-026` Admin PWA manifest/SW, `GAP-027`–`GAP-028`, `GAP-033`–`GAP-036`, `GAP-038`–`GAP-042`) are triaged for Phase 3.

---

## 2. Browser E2E Resolution (`8 / 8 PASS`)

- **Root Cause of Prior Step 8 Failure in `tests/test_phase2_browser_workflows_e2e.js`:**
  1. **Genuine Application Defect (`P2-DEF-006`):** [staff-react/src/lib/offlineStore.js](file:///d:/cwp%20customer%20data%20app/staff-react/src/lib/offlineStore.js#L60-L97) (`scrubRosterForOffline` -> `scrubJobs`) omitted `checklistItems` and `checklist` from the allowed job fields, stripping dynamic SEE checklists even when online (via `useStaffRoster.js:18-19`).
  2. **Test Fixture Mismatch:** `test_phase2_browser_workflows_e2e.js` returned `specialJobs` instead of `otherJobs` on `getStaffData` (the canonical key used by `server.js` and `offlineStore.js:111`).
- **Resolution:** Preserved `checklistItems` and `checklist` in `offlineStore.js:95-96`, rebuilt `staff-react`, and aligned `otherJobs` in `test_phase2_browser_workflows_e2e.js`. Re-run passed **8/8 with 0 page errors**.

---

## 3. Code & Security Verification Matrix

| Control / Remediation | Verified File(s) | Status |
|---|---|---|
| IST Date Parsing & Calendar Stability (`P2-DEF-001`) | [apiClient.js](file:///d:/cwp%20customer%20data%20app/admin-react/src/lib/apiClient.js#L174-L202), [BookingsPage.jsx](file:///d:/cwp%20customer%20data%20app/admin-react/src/modules/BookingsPage.jsx#L1176) | **`VERIFIED` (UI Contract)** |
| Workforce Leave GET + D-17 Scope (`P2-DEF-002`) | [workforcePgRepo.js](file:///d:/cwp%20customer%20data%20app/db/repositories/workforcePgRepo.js#L1398-L1490), [workforceRouter.js](file:///d:/cwp%20customer%20data%20app/routes/v1/workforceRouter.js#L333-L352), [StaffPage.jsx](file:///d:/cwp%20customer%20data%20app/admin-react/src/modules/StaffPage.jsx#L246-L253) | **`FIXED` (`DB-DEV` pending)** |
| Offline `special_start` Sync + Idempotent Replay (`P2-DEF-003`) | [syncEngine.jsx](file:///d:/cwp%20customer%20data%20app/staff-react/src/lib/syncEngine.jsx#L53-L135), [server.js](file:///d:/cwp%20customer%20data%20app/server.js#L10815-L10828) | **`FIXED` (Device UAT pending)** |
| Dynamic SEE Checklist Preservation (`P2-DEF-006`) | [offlineStore.js](file:///d:/cwp%20customer%20data%20app/staff-react/src/lib/offlineStore.js#L93-L97), [JobsPage.jsx](file:///d:/cwp%20customer%20data%20app/staff-react/src/modules/JobsPage.jsx#L628-L666) | **`VERIFIED` (UI Contract)** |
| Cross-BU Finance IDOR & `/reconcile` SQL (`P2-DEF-004`) | [financeRouter.js](file:///d:/cwp%20customer%20data%20app/routes/v1/financeRouter.js#L69-L80), [L342-L388](file:///d:/cwp%20customer%20data%20app/routes/v1/financeRouter.js#L342-L388), [L756-L885](file:///d:/cwp%20customer%20data%20app/routes/v1/financeRouter.js#L756-L885) | **`FIXED` (`DB-DEV` pending)** |
| Org Zones BU/City Isolation (`P2-DEF-004`) | [orgAccessRepo.js](file:///d:/cwp%20customer%20data%20app/db/repositories/orgAccessRepo.js#L39-L58), [orgRouter.js](file:///d:/cwp%20customer%20data%20app/routes/v1/orgRouter.js#L73-L140) | **`FIXED` (`DB-DEV` pending)** |
| Recipient-Specific Notification Read State (`P2-DEF-005`) | [059_admin_notifications.sql](file:///d:/cwp%20customer%20data%20app/migrations/059_admin_notifications.sql), [060_admin_notification_reads.sql](file:///d:/cwp%20customer%20data%20app/migrations/060_admin_notification_reads.sql), [notificationsRepo.js](file:///d:/cwp%20customer%20data%20app/db/repositories/notificationsRepo.js) | **`FIXED` (`060` & `DB-DEV` pending)** |
| BU/City/Zone Booking Slot Isolation (`P2-DEF-005`) | [bookingCalendarPgRepo.js](file:///d:/cwp%20customer%20data%20app/db/repositories/bookingCalendarPgRepo.js#L73-L105), [bookingsRouter.js](file:///d:/cwp%20customer%20data%20app/routes/v1/bookingsRouter.js#L64-L125) | **`FIXED` (`DB-DEV` pending)** |

---

## 4. Full Post-Edit Regression Evidence

All checks below ran **after** the final edit to `staff-react/src/lib/offlineStore.js`:
- **Node QA & Contract Suites (`NODE_ENV=test`):** **22 / 22 PASS** (`NODE_FAILED: 0`). *(Note: PG adapter suites run against `MOCK PG / PENDING DB-DEV`.)*
- **Builds & Typecheck:** `npm run build:admin` **PASS**, `npm run build:staff` **PASS** (`1.35s`), `npm run typecheck:staff` **PASS** (Exit `0`).
- **Playwright Browser Suites (`MOCKED API / UI CONTRACT`):**
  - `tests/test_phase10_stage10_3_browser_e2e.js`: **7 / 7 PASS**, 0 page errors.
  - `tests/test_phase1_browser_workflows_e2e.js`: **8 / 8 PASS**, 0 page errors.
  - `tests/test_phase2_browser_workflows_e2e.js`: **8 / 8 PASS**, 0 page errors.
- **Live PostgreSQL (`DB-DEV`):** **`BLOCKED`** (`test_phase1_pg_integration.js` refuses `DB-C` `ep-wild-wave-b3b9l7xf`, schema `046`).
