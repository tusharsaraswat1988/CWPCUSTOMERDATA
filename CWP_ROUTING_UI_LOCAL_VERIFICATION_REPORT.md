# CWP Routing UI — Local Verification Report

**Environment:** Local Dev Server (`http://localhost:5998`, backed by Dev DB `ep-weathered-frost-bi6gwflo`)  
**Date:** 2026-12-23  
**Verification Status:** **`VERIFIED_PASS`** (Zero mutations performed)

---

## 1. Build & Unit Test Results
- `npm run build:admin`: **PASS** (`✓ 2386 modules transformed`, built in `4.71s`, emitted `useOpsRoutesQueries-v3EGu17d.js`, `RoutesPage-D16Zo2m3.js`, `OperationsPage-DtT5IjWw.js`).
- `NORMALIZER_UNIT_PASS`: Verified `normalizeOpsRoutesResponse` handles direct arrays, `{ routes: [...] }`, and `null` safely.

---

## 2. Local Browser Verification Results

### A. `/admin/routes` (`http://localhost:5998/admin/routes`)
- Header displays `Manage Temporary Cover →` button linking to `/admin/operations?tab=routes`.
- `DCC Routes` renders `8 route(s) shown` with `Primary: <Name> (<Code>)` labels clearly separated from `Active Cover` badges.
- `Unassigned DCC Vehicles Queue` renders (`1 unassigned`).
- Clicking `Manage Temporary Cover →` navigated cleanly to `/admin/operations?tab=routes`.
- Screenshot: `C:\Users\ishit\.gemini\antigravity\brain\211fd277-e31b-4a8e-be1e-9bc015574eef\browser_sandbox\screenshots\step_4_shot_1_admin_routes.png`

### B. `/admin/operations?tab=routes` (`http://localhost:5998/admin/operations?tab=routes`)
- `DCC Routes & Temporary Cover` table renders all 5 columns: `Route | Primary Cleaner | Active Cover | Active Stops | Status`.
- Redundant `Unassigned Active DCC Vehicles` full table is **removed** and replaced by the compact `Route Management` card showing the `1 Unassigned Vehicle` badge and `Manage Routes & Unassigned Queue →` button.
- Clicking `Manage Routes & Unassigned Queue →` navigated cleanly back to `/admin/routes`.
- Screenshots:
  - `C:\Users\ishit\.gemini\antigravity\brain\211fd277-e31b-4a8e-be1e-9bc015574eef\browser_sandbox\screenshots\step_8_shot_1_admin_operations_routes.png`
  - `C:\Users\ishit\.gemini\antigravity\brain\211fd277-e31b-4a8e-be1e-9bc015574eef\browser_sandbox\screenshots\step_10_shot_1_admin_operations_routes_card.png`

---

## 3. Production Integrity & Limitations
- **Production Data:** Untouched (`2` active routes, `44` DB route stops, `43` active contract-linked operational stops).
- **Limitation:** Local dev DB currently has `0` active temporary covers, so the `Active Cover` badge in `RoutesPage` and populated `Active Cover` cell in `OperationsPage` were verified structurally against the `active_cover` DTO shape.
- **Hold:** Changes remain local and uncommitted awaiting separate Owner authorization for Git commit, push, and Railway deployment.
