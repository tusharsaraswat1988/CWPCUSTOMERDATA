# CWP WS-B10.2 — Legacy Test Reconciliation

**Date (`Asia/Kolkata`):** 2026-12-22  
**Policy:** Zero restoration of deleted legacy scripts (`public/js/staff-portal.js`, `public/admin-v2/js/v2-bookings.js`, `services/dccService.js`) or retired `POST /api` actions (`getBookings`, `getAllBookings`, `updateBooking`, `generateDccDailyJobs`).

---

## 1. Reconciliation Summary

| Legacy Reference | Retired Artifact / Pattern | Active Replacement Verified | Action Taken |
|---|---|---|---|
| `public/js/staff-portal.js` (`enrollJob`) | Legacy Vanilla Staff Portal script | `staff-react/src/modules/JobsPage.jsx` (`transitionSpecialJob`) | Updated `test_phase1_closure.js` (`6.1`) to assert retired file absence and verify `transitionSpecialJob` shows `toast.error` without opening `setSpecialStartTarget` on failure. |
| `public/admin-v2/js/v2-bookings.js` (`v2-assign-jobs.js`, `v2-sequence.js`) | Legacy Admin V2 static scripts | `admin-react/src/modules/BookingsPage.jsx`, `RoutesPage.jsx` | Updated `test_phase1_closure.js` (`6.2`) to assert retired file absence, zero `/api/see/` calls, and `staff.can_dcc !== false` eligibility checks. |
| `services/dccService.js` | Legacy JSON/subscription DCC service | `routes/v1/contractsRouter.js` + `contractsPgRepo.js` | Updated `test_b5_b2_security_and_tx_remediation.js` (`7`) to verify `services/dccService.js` remains absent and `contractsRouter.js` enforces `ops.contracts.*` permissions. |
| Retired `POST /api` (`getBookings`, `getAllBookings`, `updateBooking`, `generateDccDailyJobs`) | Legacy single-endpoint `POST /api` action switch | `/api/v1/bookings` (`GET`/`PATCH`) & `/api/v1/ops/dcc/daily-jobs/generate` (`POST`) | Updated `test_phase1_closure.js` (`7.1`) and `test_b5_b2_security_and_tx_remediation.js` (`8`) to assert retired `POST /api` returns `404` and verify `401`/`403`/`400`/`404`/mass-assignment guards on canonical `/api/v1/*` handlers. |
| `postAction()` / `postStaffAction()` in React bundles | Pre-B7-C action wrapper calls | `restRequest('/api/v1/...')` & `restStaffRequest('/api/v1/...')` | Updated `test_phase10_4_integration_contracts.js` (`1`, `2`, `3`) to forbid `postAction`/`postStaffAction`, verify `124` Admin + `15` Staff `/api/v1/*` endpoint integrations, and verify `401`/`403` separation in `restRequest`. |
| `npm test` JSON-era scripts (`test_hardening_qa.js`) | Pre-PostgreSQL `data.json` persistence helpers (`cwp.setDataFile`) | PostgreSQL-backed `/api/v1/*` & `db/repositories/*` suites | Left `test_hardening_qa.js` retired without re-adding `setDataFile`; documented modern release regression suite in `CWP_B10_2_CURRENT_ARCHITECTURE_TEST_COVERAGE.md`. |
