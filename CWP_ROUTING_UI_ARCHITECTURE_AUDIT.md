# CWP Routing UI — Duplicate Interface Architecture Audit

**Mode:** STRICTLY READ-ONLY ARCHITECTURE AUDIT (Zero Code, UI, DB, or Deployment Changes)  
**Date:** 2026-12-23  
**Audited Interfaces:**
1. `/admin/routes` — [RoutesPage.jsx](file:///d:/cwp%20customer%20data%20app/admin-react/src/modules/RoutesPage.jsx)
2. `/admin/operations?tab=routes` — [OperationsPage.jsx](file:///d:/cwp%20customer%20data%20app/admin-react/src/modules/OperationsPage.jsx#L992-L1150)

---

## 1. Why Two Interfaces Exist

Both entries live under the `Bookings & Operations` navigation group in [routeRegistry.js](file:///d:/cwp%20customer%20data%20app/admin-react/src/shell/routeRegistry.js#L135-L152) and share the same permission pair (`ops.routes.manage`, `ops.work.verify`):
- **`/admin/routes` (`Route Planning & Sequencing`):** Created as the dedicated configuration workspace for permanent DCC route structure, primary staff assignment, stop sequencing, and clearing unassigned vehicles.
- **`/admin/operations?tab=routes` (`Routes & Temp Cover`):** Created inside the daily Operations & Execution hub so operations supervisors can view today's active routes and assign/end **temporary staff cover** (`route_temp_assignments`) without leaving the daily operations screen.

---

## 2. Exact Feature Comparison Matrix

| Action / Capability | `/admin/routes` (`RoutesPage.jsx`) | `/admin/operations?tab=routes` (`OperationsPage.jsx`) | Overlap? |
|---|---|---|---|
| **Create route** | **YES** (`POST /api/v1/ops/routes`) | No | No |
| **Edit route** (name, area, primary staff) | **YES** (`PATCH /api/v1/ops/routes/:id`) | No | No |
| **Assign permanent primary staff** | **YES** (`PATCH /api/v1/ops/routes/:id`) | No | No |
| **Activate / deactivate route** | **YES** (`PATCH /api/v1/ops/routes/:id`) | No | No |
| **Add / remove route stops** | **YES** (`POST`/`DELETE .../stops`) | No | No |
| **Reorder stops** (`1..N`) | **YES** (`POST .../stops/reorder`) | No | No |
| **View active routes & stop counts** | **YES** (interactive list + sequencer) | **YES** (read-only table) | **Partial (Read-only)** |
| **Assign / end temporary staff cover** | No | **YES** (`POST .../temp-assignments`, `.../end`) | No |
| **View unassigned DCC vehicles queue** | **YES** (with `Add to Route` action) | **YES** (read-only table, no action) | **YES (Redundant)** |

**Key Finding:** Permanent route/stop editing is **already** isolated to `/admin/routes` — `OperationsPage.jsx` does not have duplicate edit/reorder mutations. The actual overlap is **read-only duplication** of the Routes overview and the **Unassigned Active DCC Vehicles** queue.

---

## 3. Shared vs. Duplicated APIs, State & Logic

- **Canonical Backend & Database (100% Shared):**
  - Both pages read from `public.routes`, `public.route_stops`, and `public.route_temp_assignments` via [opsRouter.js](file:///d:/cwp%20customer%20data%20app/routes/v1/opsRouter.js), [routeService.js](file:///d:/cwp%20customer%20data%20app/services/routeService.js), and [routesRepo.js](file:///d:/cwp%20customer%20data%20app/db/repositories/routesRepo.js).
  - Both call `GET /api/v1/ops/routes` and `GET /api/v1/ops/routes/unassigned-vehicles` and display identical live counts (`2` active routes, `43` stops, `0` unassigned vehicles).
- **Duplicated / Divergent Frontend Logic:**
  1. **Duplicate Response Parsing:** Both `RoutesPage.jsx` (`L68-73`) and `OperationsPage.jsx` (`L250`) independently unwrap `routesQuery.data`. Historically, `RoutesPage.jsx` broke when `OperationsPage.jsx` handled array payloads while `RoutesPage.jsx` only checked `data?.routes`.
  2. **Redundant Unassigned Vehicles Table:** `OperationsPage.jsx` (`L1110+`) renders `Unassigned Active DCC Vehicles` with no action buttons — users must still navigate to `/admin/routes` to assign them.
  3. **Missing Cross-Navigation & Cover Visibility:** `OperationsPage.jsx` does not link to `/admin/routes` for permanent edits, and `RoutesPage.jsx` does not link to `/admin/operations?tab=routes` for temporary cover.
  4. **Inconsistent Error Handling:** `OperationsPage.jsx` does not show an error banner if `routesQuery.isError` is true.

---

## 4. Current Architectural Risks

1. **API Contract Drift Risk:** Having two pages independently parse `/api/v1/ops/routes` and `/api/v1/ops/routes/unassigned-vehicles` caused the exact `/admin/routes` blank-list incident caught earlier when one page was updated and the other was not.
2. **Dead-End UX in Operations:** Showing `Unassigned Active DCC Vehicles` in `/admin/operations?tab=routes` without an assignment action forces users to hunt for `/admin/routes` manually.

---

## 5. Recommended Single-Source-of-Truth UI Structure

Follow the Owner's intended responsibility split cleanly:

1. **`/admin/routes` (`Route Planning & Sequencing`) — Canonical Route Management:**
   - Owns all permanent route CRUD, primary staff assignment, route activation/deactivation, stop add/remove/reorder, and the **Unassigned DCC Vehicles Queue**.
   - Add a read-only `Active Cover` indicator on any route currently under temporary cover, with a link to `/admin/operations?tab=routes`.
2. **`/admin/operations?tab=routes` (`Routes & Temp Cover`) — Simplified Daily Operational View:**
   - **Retain:** Read-only `Active DCC Routes` summary table (Route, Primary Cleaner, Active Cover badge, Active Stops, Status) + **Active Temporary Route Cover Windows** (`Assign Temp Cover` / `End Cover`) + operational exceptions in the sibling `Exceptions & Overdue` tab.
   - **Remove:** The redundant read-only `Unassigned Active DCC Vehicles` table (replace with a compact link button `"Manage Routes & Unassigned Queue →"` pointing to `/admin/routes`, plus an optional badge if `unassignedCount > 0`).

---

## 6. Proposed Navigation & User Workflow

- **Permanent Setup / Changes:** Admin opens **Bookings & Operations → Route Planning** (`/admin/routes`) to create routes, assign primary staff, sequence stops, or clear unassigned vehicles.
- **Daily Leave / Cover / Exceptions:** Supervisor opens **Bookings & Operations → Operations & Execution → Routes & Temp Cover** (`/admin/operations?tab=routes`) to view active routes at a glance and click **Assign Temp Cover** / **End Cover**, or click **Manage Routes** to jump to `/admin/routes`.

---

## 7. Files/Components for Future Implementation Phase (No Changes Made Now)

1. [OperationsPage.jsx](file:///d:/cwp%20customer%20data%20app/admin-react/src/modules/OperationsPage.jsx): Remove redundant `Unassigned Active DCC Vehicles` table, add `"Manage Routes"` link to `/admin/routes`, add `routesQuery.isError` state, and display `r.active_cover` in the routes overview table.
2. [RoutesPage.jsx](file:///d:/cwp%20customer%20data%20app/admin-react/src/modules/RoutesPage.jsx): Display active temporary cover badge (`route.active_cover`) with a link to `/admin/operations?tab=routes`.
3. *(Optional)* Extract a shared `useOpsRoutesQueries()` hook in `admin-react/src/lib/` so both pages share a single API response parser.
