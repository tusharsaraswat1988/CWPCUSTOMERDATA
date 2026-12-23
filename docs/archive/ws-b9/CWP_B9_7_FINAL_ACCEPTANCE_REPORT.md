# CWP WS-B9.7 — Final Acceptance Report

**Timestamp (`Asia/Kolkata`):** 2026-12-22 18:06 IST  
**Authority:** `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` (v1.2)  
**Final Verdict:** **`WS-B9.7 CLOSED WITH DOCUMENTED GAPS`**

---

## 1. Workstream Classification

| Workstream | Title | Classification | Notes |
|---|---|---|---|
| **A** | Finance Customer Selector | **`PASS`** | Debounced, paginated (`limit=25`), BU/City-scoped server-side search via `GET /api/v1/crm/customers` with vehicle display & independent active selection. |
| **B** | Staff Online Attendance Idempotency | **`PASS`** | Stable `clientMutationId` across `AttendancePage.jsx`, `syncEngine.jsx`, `workforceRouter.js`, and `staffAttendanceService.js` backed by `public.idempotency_keys` (`uq_idempotency_scope_key`). |
| **C** | Solar AMC Offline Visit Reliability | **`PASS`** | Safe IndexedDB visit caching, `executeOrQueue` offline queuing, `clientMutationId` idempotent replay, `409 VISIT_ALREADY_COMPLETED` conflict surfacing, and `403 STAFF_IDOR_FORBIDDEN` ownership preserved. |
| **D** | Complete Reports Export Architecture | **`PASS WITH LIMITATION`** | `POST /api/v1/reports/export` provides bounded multi-page CSV streaming (`pageSize=500`, `10,000` default / `25,000` hard cap) across all 14 Reports Hub reports with D-17/D-18 RBAC, SQL scope pushdown, and formula neutralization; exports >25,000 rows require narrowing filters or future async export infrastructure. |

---

## 2. APIs & Components Added or Modified

- **New Backend APIs:** `POST /api/v1/reports/export`, `GET /api/v1/reports/definitions` ([reportsRouter.js](file:///d:/cwp%20customer%20data%20app/routes/v1/reportsRouter.js), [reportsExportService.js](file:///d:/cwp%20customer%20data%20app/services/reportsExportService.js), [router.js](file:///d:/cwp%20customer%20data%20app/routes/v1/router.js))
- **Modified Backend:** [idempotencyService.js](file:///d:/cwp%20customer%20data%20app/services/idempotencyService.js), [staffAttendanceService.js](file:///d:/cwp%20customer%20data%20app/services/staffAttendanceService.js), [solarContractLifecycleService.js](file:///d:/cwp%20customer%20data%20app/services/solarContractLifecycleService.js), [workforceRouter.js](file:///d:/cwp%20customer%20data%20app/routes/v1/workforceRouter.js)
- **New/Modified Admin UI:** [CustomerSearchSelector.jsx](file:///d:/cwp%20customer%20data%20app/admin-react/src/components/CustomerSearchSelector.jsx), [FinancePage.jsx](file:///d:/cwp%20customer%20data%20app/admin-react/src/modules/FinancePage.jsx), [ReportsPage.jsx](file:///d:/cwp%20customer%20data%20app/admin-react/src/modules/ReportsPage.jsx)
- **Modified Staff UI:** [offlineStore.js](file:///d:/cwp%20customer%20data%20app/staff-react/src/lib/offlineStore.js), [syncEngine.jsx](file:///d:/cwp%20customer%20data%20app/staff-react/src/lib/syncEngine.jsx), [AttendancePage.jsx](file:///d:/cwp%20customer%20data%20app/staff-react/src/modules/AttendancePage.jsx), [StaffSolarVisitsPanel.jsx](file:///d:/cwp%20customer%20data%20app/staff-react/src/modules/StaffSolarVisitsPanel.jsx)
- **Tests Added:** [test_b9_7_gap_closure.js](file:///d:/cwp%20customer%20data%20app/tests/test_b9_7_gap_closure.js)

---

## 3. Intentionally Unchanged / Technical Blockers

- **Unresolved Owner Policies (Fail-Closed):** `D-12` (GST), `D-13` (Refunds), `D-01`/`D-02`/`D-19`/`D-20` (Solar commercial pricing), `D-10` (Fuel rate), `D-03`–`D-07`, `D-15`, `D-16`.
- **Deferred Scope:** `D-11` Coupons, `D-14` Automated Comms, Customer Portal (`/portal`).
- **Remaining Technical Limitation:** `POST /api/v1/reports/export` caps synchronous streaming exports at `10,000` default / `25,000` maximum rows per request without adding background job tables or DDL.
- **Safety Boundaries Confirmed:** Zero Production DB/env access, zero DDL/migrations/resets/B8.5 cleanup, zero Railway/Google Sheets changes, zero Git commit/push/tag/stash/reset, all existing working-tree entries preserved.

---

## 4. Updated Working-Tree Inventory (WS-B9.6 + WS-B9.7 Combined)

- **Modified Source (`M`):** `admin-react/src/modules/FinancePage.jsx`, `admin-react/src/modules/ReportsPage.jsx`, `routes/v1/financeRouter.js`, `routes/v1/payrollRouter.js`, `routes/v1/router.js`, `routes/v1/workforceRouter.js`, `services/idempotencyService.js`, `services/solarContractLifecycleService.js`, `services/staffAttendanceService.js`, `staff-react/src/lib/offlineStore.js`, `staff-react/src/lib/syncEngine.jsx`, `staff-react/src/modules/AttendancePage.jsx`, `staff-react/src/modules/StaffSolarVisitsPanel.jsx`
- **Rebuilt Static Bundles (`M`/`D`/`??`):** `public/admin-react/*`, `public/staff-react/*`
- **Added Source & Tests (`??`):** `admin-react/src/components/CustomerSearchSelector.jsx`, `routes/v1/reportsRouter.js`, `services/reportsExportService.js`, `tests/test_b9_6_workflow_assurance.js`, `tests/test_b9_7_gap_closure.js`
- **WS-B9.7 Deliverables (`??`):**
  1. [CWP_B9_7_FINANCE_CUSTOMER_SELECTOR.md](file:///d:/cwp%20customer%20data%20app/CWP_B9_7_FINANCE_CUSTOMER_SELECTOR.md)
  2. [CWP_B9_7_ATTENDANCE_IDEMPOTENCY.md](file:///d:/cwp%20customer%20data%20app/CWP_B9_7_ATTENDANCE_IDEMPOTENCY.md)
  3. [CWP_B9_7_SOLAR_OFFLINE_RELIABILITY.md](file:///d:/cwp%20customer%20data%20app/CWP_B9_7_SOLAR_OFFLINE_RELIABILITY.md)
  4. [CWP_B9_7_REPORTS_EXPORT_ARCHITECTURE.md](file:///d:/cwp%20customer%20data%20app/CWP_B9_7_REPORTS_EXPORT_ARCHITECTURE.md)
  5. [CWP_B9_7_SECURITY_REGRESSION_REPORT.md](file:///d:/cwp%20customer%20data%20app/CWP_B9_7_SECURITY_REGRESSION_REPORT.md)
  6. [CWP_B9_7_PERFORMANCE_AND_RELIABILITY_REPORT.md](file:///d:/cwp%20customer%20data%20app/CWP_B9_7_PERFORMANCE_AND_RELIABILITY_REPORT.md)
  7. [CWP_B9_7_REMEDIATION_CHANGELOG.md](file:///d:/cwp%20customer%20data%20app/CWP_B9_7_REMEDIATION_CHANGELOG.md)
  8. [CWP_B9_7_FINAL_ACCEPTANCE_REPORT.md](file:///d:/cwp%20customer%20data%20app/CWP_B9_7_FINAL_ACCEPTANCE_REPORT.md)
