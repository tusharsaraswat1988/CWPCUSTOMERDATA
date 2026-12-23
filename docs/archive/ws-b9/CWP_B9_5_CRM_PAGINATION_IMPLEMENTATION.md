# CWP Phase B9 — WS-B9.5: CRM Server-Side Pagination Implementation

**Date (`Asia/Kolkata`):** 2026-12-22  
**Workstream:** A — CRM Server-Side Pagination  
**Status:** **IMPLEMENTED & VERIFIED**

---

## 1. Investigation Findings

Before WS-B9.5:
- `GET /api/v1/crm/customers` in [crmRouter.js](file:///d:/cwp%20customer%20data%20app/routes/v1/crmRouter.js) called `adminService.getAllCustomers()`, hydrating up to `500` customers and filtering BU/city scope in memory *after* DB hydration.
- [CustomersPage.jsx](file:///d:/cwp%20customer%20data%20app/admin-react/src/modules/CustomersPage.jsx) performed client-side filtering/searching over the full response payload.
- [AdminShell.jsx](file:///d:/cwp%20customer%20data%20app/admin-react/src/shell/AdminShell.jsx) global search (`Ctrl+K`) fetched `/api/v1/crm/customers` without `search` or `limit` parameters on keystrokes.

---

## 2. Implemented Changes

1. **Paginated Service (`adminService.listCustomersPaginated`)** in [adminService.js](file:///d:/cwp%20customer%20data%20app/services/adminService.js):
   - Shared `hydrateCustomerRows()` helper (zero duplication with `getAllCustomers()`, which remains intact for legacy/test callers).
   - `getCachedOrgLookups()` caches `business_units`, `cities`, and `zones` metadata for 60s, eliminating 3 lookup queries per request.
   - SQL-level D-17 org scope pushdown (`business_unit_id`, `city_id`) enforced **before** `LIMIT` / `OFFSET`.
   - Server-side `search` (`name`, `name_hi`, `phone`, `customer_code`, `email`, `id`, and vehicle `registration_no` via `EXISTS`), `status` (`active` / `inactive`), `relationship` (`with_contracts`, `with_vehicles`, `with_solar`, `no_active_services`), and deterministic `ORDER BY` with `c.id DESC` tie-breaker to prevent cross-page duplicates.
   - Single-query `COUNT(*) OVER()::int AS _total_count` plus parallel `summary` KPI aggregate (`total`, `activeCount`, `totalAssets`, `activeContracts`).

2. **Router Contract (`GET /api/v1/crm/customers`)** in [crmRouter.js](file:///d:/cwp%20customer%20data%20app/routes/v1/crmRouter.js):
   - Validates `page` (`>= 1`), `limit`/`pageSize` (`1..200`, default `50`), `sortBy` (`created_at`, `updated_at`, `name`, `customer_code`), `sortDir` (`asc`, `desc`); returns `400 INVALID_PAGINATION` or `400 INVALID_SORT` on invalid input.
   - Enforces `orgScopeService.assertPermission(scope, 'crm.customers.read', ...)` plus `assertBusinessUnitAccess` / `assertCityAccess`.
   - Preserves backward compatibility for mocked `deps.adminService` callers lacking `listCustomersPaginated`.

3. **Active React Admin UI** ([CustomersPage.jsx](file:///d:/cwp%20customer%20data%20app/admin-react/src/modules/CustomersPage.jsx) & [AdminShell.jsx](file:///d:/cwp%20customer%20data%20app/admin-react/src/shell/AdminShell.jsx)):
   - `CustomersPage.jsx` passes debounced `search`, `status`, `businessUnitId`, `cityId`, `relationship`, `page`, `limit` (`25`/`50`/`100`), `sortBy`, and `sortDir` to `/api/v1/crm/customers` and renders server-side pagination controls + server-computed KPIs.
   - `AdminShell.jsx` global search passes `?search=...&limit=6&includeSummary=false`.

---

## 3. Verification Evidence (`tests/test_b9_5_closure.js`)

- First page, second page (zero cross-page duplicates), last page (`hasNext: false`), beyond-last page (empty array `[]`).
- Invalid `page=0`, `page=-1`, `limit=0`, `limit=201`, `sortBy=nonexistent`, `sortDir=sideways` -> all return `400`.
- Search, status filter, and sorting (`name asc`, `created_at desc`) verified.
- Cross-BU (`TEST-BU-NORTH` vs `TEST-BU-SOUTH`) and cross-city (`TEST-NOIDA` vs `TEST-GGN`) isolation verified (`403`).
