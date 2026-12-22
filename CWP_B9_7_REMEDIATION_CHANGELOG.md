# CWP WS-B9.7 — Remediation Changelog

**Timestamp (`Asia/Kolkata`):** 2026-12-22 18:04 IST  
**Scope:** Code changes implemented for Workstreams A, B, C, and D within existing architecture and safety boundaries.

---

## Files Created
1. [admin-react/src/components/CustomerSearchSelector.jsx](file:///d:/cwp%20customer%20data%20app/admin-react/src/components/CustomerSearchSelector.jsx) — Server-side debounced, paginated, BU/City-scoped customer selector with vehicle display and preserved active selection.
2. [services/reportsExportService.js](file:///d:/cwp%20customer%20data%20app/services/reportsExportService.js) — Canonical allowlisted multi-page streaming CSV/JSON export service for all 14 Reports Hub reports.
3. [routes/v1/reportsRouter.js](file:///d:/cwp%20customer%20data%20app/routes/v1/reportsRouter.js) — `POST /api/v1/reports/export` and `GET /api/v1/reports/definitions` domain router.
4. [tests/test_b9_7_gap_closure.js](file:///d:/cwp%20customer%20data%20app/tests/test_b9_7_gap_closure.js) — Comprehensive WS-B9.7 regression test suite across Workstreams A–D.

## Files Modified
5. [admin-react/src/modules/FinancePage.jsx](file:///d:/cwp%20customer%20data%20app/admin-react/src/modules/FinancePage.jsx) — Replaced static 50-row customer dropdown with `<CustomerSearchSelector />`.
6. [services/idempotencyService.js](file:///d:/cwp%20customer%20data%20app/services/idempotencyService.js) — Added `createPgIdempotencyStore({ db })` using canonical `public.idempotency_keys`.
7. [services/staffAttendanceService.js](file:///d:/cwp%20customer%20data%20app/services/staffAttendanceService.js) — Added `clientMutationId` idempotent replay and duplicate punch guards on `submitStaffCheckIn` and `submitStaffCheckOut`.
8. [routes/v1/workforceRouter.js](file:///d:/cwp%20customer%20data%20app/routes/v1/workforceRouter.js) — Forwarded `clientMutationId` on attendance check-in/check-out and solar visit completion.
9. [services/solarContractLifecycleService.js](file:///d:/cwp%20customer%20data%20app/services/solarContractLifecycleService.js) — Hardened `completeVisit` idempotent replay vs `409 VISIT_ALREADY_COMPLETED` conflict detection.
10. [staff-react/src/lib/offlineStore.js](file:///d:/cwp%20customer%20data%20app/staff-react/src/lib/offlineStore.js) — Added `saveAuthorizedSolarVisits` / `loadAuthorizedSolarVisits` and logout cleanup.
11. [staff-react/src/lib/syncEngine.jsx](file:///d:/cwp%20customer%20data%20app/staff-react/src/lib/syncEngine.jsx) — Added `solar_visit_complete` / `solar_visit_outcome` queue handlers, optional `clientMutationId` pass-through in `executeOrQueue`, and `['staffSolarVisits']` invalidation.
12. [staff-react/src/modules/AttendancePage.jsx](file:///d:/cwp%20customer%20data%20app/staff-react/src/modules/AttendancePage.jsx) — Added `activeAttemptRef` for stable `clientMutationId` across online execution and retries, plus `['staff-today-v1']` invalidation.
13. [staff-react/src/modules/StaffSolarVisitsPanel.jsx](file:///d:/cwp%20customer%20data%20app/staff-react/src/modules/StaffSolarVisitsPanel.jsx) — Integrated offline visit caching, `executeOrQueue`, durable base64 proof payloads, and per-visit sync status + Retry/Discard controls.
14. [routes/v1/router.js](file:///d:/cwp%20customer%20data%20app/routes/v1/router.js) — Mounted `/api/v1/reports` router.
15. [admin-react/src/modules/ReportsPage.jsx](file:///d:/cwp%20customer%20data%20app/admin-react/src/modules/ReportsPage.jsx) — Integrated `POST /api/v1/reports/export` complete multi-page CSV export with CSRF and metadata/truncation reporting.
16. Rebuilt static assets in `public/admin-react/*` and `public/staff-react/*`.
