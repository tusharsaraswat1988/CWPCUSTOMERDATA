# CWP Routing UI — Implementation Report (Local / Development)

**Mode:** LOCAL IMPLEMENTATION ONLY (Uncommitted, Undeployed per Boundary)  
**Date:** 2026-12-23  
**Production Impact:** **NONE** (Zero Production DB writes, zero Git commits/pushes, zero Railway deployments)

---

## 1. Files Created & Modified

| File | Change Type | Summary |
|---|---|---|
| [useOpsRoutesQueries.js](file:///d:/cwp%20customer%20data%20app/admin-react/src/lib/useOpsRoutesQueries.js) | **Created** | Centralized `normalizeOpsRoutesResponse`, `normalizeUnassignedVehiclesResponse`, and `useOpsRoutesQueries()` hook for both pages |
| [OperationsPage.jsx](file:///d:/cwp%20customer%20data%20app/admin-react/src/modules/OperationsPage.jsx) | **Modified** | Uses `useOpsRoutesQueries`, adds `Active Cover` column (`Route | Primary Cleaner | Active Cover | Active Stops | Status`), adds explicit error/retry banners, removes redundant `Unassigned Active DCC Vehicles` table, adds compact `Route Management` card with `Manage Routes & Unassigned Queue →` link (`/routes`) and unassigned count badge |
| [RoutesPage.jsx](file:///d:/cwp%20customer%20data%20app/admin-react/src/modules/RoutesPage.jsx) | **Modified** | Uses `useOpsRoutesQueries`, adds `Manage Temporary Cover →` button (`/operations?tab=routes`), displays `Primary: <Name> (<code>)` separately from read-only `Active Cover: <Name>` `StatusBadge` |
| `public/admin-react/*` | **Rebuilt** | Local Vite build (`npm run build:admin`, `4.71s`) |

---

## 2. Shared API Parser & Temporary Cover Data Flow

- **Shared Hook (`useOpsRoutesQueries.js`):** Normalizes both direct-array `GET /api/v1/ops/routes` responses and `{ routes: [...] }` payloads, plus `GET /api/v1/ops/routes/unassigned-vehicles` (`unassigned` / `vehicles` / array), exposing `routesQuery`, `unassignedDccQuery`, `routes`, `routesPersistence`, `unassignedVehicles`, and `unassignedCount`.
- **Temporary Cover Data Flow:** `routesRepo.findAll()` already attaches `active_cover` from `route_temp_assignments` (filtered to active IST date windows), so no backend changes were required. Permanent primary staff (`staff_name`, `staff_code`) and temporary cover (`active_cover.cover_staff_name`, `start_date`, `end_date`) are displayed in separate columns/badges without ever overwriting primary staff identity.
