# CWP Phase B9 — WS-B9.5: Remediation Changelog

**Date (`Asia/Kolkata`):** 2026-12-22

---

## Modified & Created Files

| File | Change Summary |
|---|---|
| [db/index.js](file:///d:/cwp%20customer%20data%20app/db/index.js) | Added `PG_POOL_MAX` env configuration (clamped `5..100`, default `25`, up from hardcoded `10`). |
| [services/adminService.js](file:///d:/cwp%20customer%20data%20app/services/adminService.js) | Extracted `getCachedOrgLookups()` (60s metadata cache) and shared `hydrateCustomerRows()`; added `listCustomersPaginated()` with SQL-level D-17 scope pushdown, search, filters, deterministic sorting, `COUNT(*) OVER()`, and KPI summary. |
| [routes/v1/crmRouter.js](file:///d:/cwp%20customer%20data%20app/routes/v1/crmRouter.js) | Updated `GET /api/v1/crm/customers` to validate `page`, `limit` (`1..200`), `sortBy`, `sortDir`, enforce `assertBusinessUnitAccess`/`assertCityAccess`, and call `listCustomersPaginated()` (with mocked fallback). |
| [services/commandCentreService.js](file:///d:/cwp%20customer%20data%20app/services/commandCentreService.js) | Consolidated `service_jobs` (4 -> 1) and `dcc_daily_jobs` (3 -> 1) scans when using `defaultDb`; eliminated sequential `await` waterfalls in Widgets 4, 6, 7, and 11. |
| [admin-react/src/modules/CustomersPage.jsx](file:///d:/cwp%20customer%20data%20app/admin-react/src/modules/CustomersPage.jsx) | Replaced full-dataset client filtering with server-side pagination, debounced search, sort selector, and server KPIs. |
| [admin-react/src/shell/AdminShell.jsx](file:///d:/cwp%20customer%20data%20app/admin-react/src/shell/AdminShell.jsx) | Scoped global search `GET /api/v1/crm/customers` to `?search=...&limit=6&includeSummary=false`. |
| [admin-react/src/modules/DashboardPage.jsx](file:///d:/cwp%20customer%20data%20app/admin-react/src/modules/DashboardPage.jsx) | Derived `alertsData` from `overview` Widget 12 instead of firing a duplicate `/api/v1/command-centre/alerts` request. |
| [admin-react/src/modules/ReportsPage.jsx](file:///d:/cwp%20customer%20data%20app/admin-react/src/modules/ReportsPage.jsx) | **Created** dedicated `/reports` Hub covering 7 canonical categories with D-17/D-18 RBAC, IST formatting, and CSV formula-safe export. |
| [admin-react/src/shell/routeRegistry.js](file:///d:/cwp%20customer%20data%20app/admin-react/src/shell/routeRegistry.js) | Registered `/reports` route under `Command Centre` with canonical D-17 permissions. |
| [tests/test_phase10_stage10_1_command_centre.js](file:///d:/cwp%20customer%20data%20app/tests/test_phase10_stage10_1_command_centre.js) | Updated expected route visibility list for the added `reports` route. |
| [tests/test_b9_5_closure.js](file:///d:/cwp%20customer%20data%20app/tests/test_b9_5_closure.js) | **Created** WS-B9.5 regression & security acceptance suite. |
