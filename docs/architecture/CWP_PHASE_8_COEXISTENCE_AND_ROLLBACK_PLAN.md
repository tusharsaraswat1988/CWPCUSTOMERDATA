# CWP Phase 8 — Coexistence & Rollback Plan

## 1. Controlled Coexistence Strategy
- **Canonical Vanilla Route Preserved:** `/admin` and `/admin/*` (excluding `/admin/react`) continue to serve `public/admin-v2/index.html` with zero changes to existing DOM IDs, CSS, or JS handlers.
- **Canonical React Route:** `/admin/react` and `/admin/react/*` serve `public/admin-react/index.html` (built from `admin-react/`).
- **Zero DOM/CSS/Handler Collision:** React and Vanilla never mount into the same document simultaneously.
- **Bidirectional Navigation:**
  - Vanilla Admin V2 profile menu includes `#v2OpenReactAdminLink` -> `/admin/react`.
  - React Admin V2 sidebar footer includes `Classic Admin V2` -> `/admin?tab=<vanillaTab>`.
  - Unmigrated modules (`Bookings`, `Contracts`, `Operations`, `Staff`, `Finance`, `Payroll`, `Reports & Security`) render `VanillaBridgePage` with direct deep-links to `/admin?tab=...`.
- **Shared Auth & CSRF:** Both shells share the same `cwp_adm_sess` HttpOnly cookie and `cwp_csrf` / `X-CSRF-Token`.

## 2. Instant Rollback Procedure
1. **Route-Level Rollback:** Remove or disable `isReactAdminRoute` in `server.js` (lines ~10566–10620) and `#v2OpenReactAdminLink` in `public/admin-v2/index.html`.
2. **Module-Level Rollback:** In `admin-react/src/shell/routeRegistry.js`, change any module's `engine: 'react'` back to `engine: 'vanilla'` and rebuild (`npm run build:admin`).
3. **Zero Data Risk:** No database schema or backend business-logic changes were made for Phase 8.
