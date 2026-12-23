# CWP Phase B8 — WS-B8.4: Remediation Changelog

**Date (`Asia/Kolkata`):** 2026-12-22

---

## Modified & Added Files

| File | Workstream | Change Summary |
|---|---|---|
| [server.js](file:///d:/cwp%20customer%20data%20app/server.js) | **Workstream A** (`B83-SEC-01`) | Added `authorizeLegacyCrmRead` and `filterLegacyCrmByScope` to enforce D-17 `crm.customers.read` and BU/city scoping on `GET /api/customers` and `GET /api/leads`. |
| [routes/v1/payrollRouter.js](file:///d:/cwp%20customer%20data%20app/routes/v1/payrollRouter.js) | **Workstream B** (`B83-FIN-01`) | Removed client-supplied `ratePerKm`/`amount` trust on `POST /api/v1/payroll/fuel-claims`; resolves server-side `staff_compensation_configs` policy and fails closed (`409 FUEL_POLICY_NOT_CONFIGURED`) when `D-10` is unconfigured. |
| [staff-react/src/modules/ProfilePage.jsx](file:///d:/cwp%20customer%20data%20app/staff-react/src/modules/ProfilePage.jsx) | **Workstream B** (`B83-FIN-01`) | Removed hardcoded `ratePerKm = '5'` default and client `Rate / km (INR)` input; added server-side D-10 policy notice. |
| [staff-react/src/lib/staffAuthContext.jsx](file:///d:/cwp%20customer%20data%20app/staff-react/src/lib/staffAuthContext.jsx) | **Workstream C** (`B83-TEST-01`) | Immediately awaits `saveAuthorizedRoster(sId, ...)` on PIN login and awaits roster hydration under `sId` so offline reloads always restore the authenticated session from IndexedDB. |
| [staff-react/src/lib/offlineStore.js](file:///d:/cwp%20customer%20data%20app/staff-react/src/lib/offlineStore.js) | **Workstream C** | Preserved `businessUnitId` inside `scrubRosterForOffline`. |
| [admin-react/src/shell/LoginGate.jsx](file:///d:/cwp%20customer%20data%20app/admin-react/src/shell/LoginGate.jsx) | **Workstream D** (`B82-UI-01`) | Added visible required `Username` input (`autoComplete="username"`) and removed hardcoded `username: 'admin'`. |
| [services/commandCentreService.js](file:///d:/cwp%20customer%20data%20app/services/commandCentreService.js) | **Workstream F** | Added 60s metadata-only `probeSchemaCapabilities` cache for `defaultDb` and parallelized Widgets 1–11 via `Promise.all`. |
| [db/repositories/routesRepo.js](file:///d:/cwp%20customer%20data%20app/db/repositories/routesRepo.js) | **Workstream F** | Replaced N+1 `getStopsByRouteId` loop in `findAll()` with batched `getStopsByRouteIds` (`ANY($1::uuid[])`) in parallel with `findActiveTempAssignments()`. |
| [services/adminService.js](file:///d:/cwp%20customer%20data%20app/services/adminService.js) | **Workstream F** | Parallelized 9 independent customer hydration queries in `getAllCustomers()` via `Promise.all`. |
| [tests/test_b8_4_remediation.js](file:///d:/cwp%20customer%20data%20app/tests/test_b8_4_remediation.js) | **Workstream H** | Added regression tests for `B83-SEC-01`, `B83-FIN-01`, and `B82-UI-01` (Playwright across all 4 named D-17 accounts). |
| `public/admin-react/*`, `public/staff-react/*` | **Build Artifacts** | Rebuilt via `npm run build:admin` and `npm run build:staff`. |
