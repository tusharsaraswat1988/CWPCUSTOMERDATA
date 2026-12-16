# CWP Admin & Staff Root-Route Migration Report (Phases F, G, H)

**Date:** 2026-12-16  
**Workspace:** `E:\CWP DATA APP\cwp customer data app`  
**Previous Route Baseline:** `/admin/react` (React Admin), `/staff/react` (React Staff PWA), `/admin` (Legacy Admin V2 `public/admin-v2/index.html`), `/staff` (Legacy Staff `Index.html`).

---

## 1. Summary of Root-Route Architecture Changes

Both React applications are now independent first-class entry points mounted directly at their canonical production URLs without requiring `/react`:

| URL Pattern | Previous Behaviour | New Behaviour | Verified Code Location |
|---|---|---|---|
| `/admin`, `/admin/` | Served `public/admin-v2/index.html` | Serves `public/admin-react/index.html` (`200`, `no-store`) | `server.js` (`1c. Canonical Admin Portal Route`) |
| `/admin/dashboard`, `/admin/customers`, `/admin/bookings`, `/admin/finance`, etc. | Legacy V2 shell | React Admin client-side Wouter routes under `<Router base="/admin">` | `server.js`, `admin-react/src/App.jsx` |
| `/admin/react`, `/admin/react/*` | Served React Admin at `/admin/react` | HTTP `302` compatibility redirect preserving subpath & query string -> `/admin`, `/admin/*` | `server.js` (`1b-react-admin. Compatibility Redirect`) |
| `/admin-v2`, `/admin-v2/*`, `/admin/v2/*`, `/?admin=...` | `302` to `/admin`, static assets under `/admin-v2/*` still served | Static `/admin-v2/*` & `/admin/v2/*` blocked from static middleware; HTTP `302` -> `/admin` | `server.js` (`isBlockedLegacyStatic`, `1b. Canonical Admin Redirects`) |
| `/staff`, `/staff/`, `/staff/today`, `/staff/jobs`, `/staff/attendance`, `/staff/profile` | Fell through to legacy `Index.html` | Serves `public/staff-react/index.html` (`200`, `no-store`) under `<Router base="/staff">` | `server.js`, `staff-react/src/App.jsx` |
| `/staff/react`, `/staff/react/*`, `/?staff=...` | Served React Staff / Legacy Staff | HTTP `302` compatibility redirect preserving subpath & query string -> `/staff`, `/staff/*` | `server.js` (`1b-react-staff. Compatibility Redirect`) |
| `/staff/manifest.json` | Served root legacy `manifest.json` | Serves `public/staff-react/manifest.json` (`start_url: "/staff"`, `scope: "/staff"`) | `server.js`, `staff-react/public/manifest.json` |
| `/staff/sw.js` | Served root legacy `sw.js` | Serves `public/staff-react/sw.js` with `Service-Worker-Allowed: /staff` and cache `cwp-staff-react-v1.1.0`; unregisters prior `/staff/react/sw.js` and `/sw.js` on load | `server.js`, `staff-react/public/sw.js`, `staff-react/src/main.jsx` |
| `/api/*` | JSON API handlers & 404 JSON | Unshadowed; `/api/*` guard runs strictly before UI routing | `server.js` (`if (pathname.startsWith('/api/'))`) |
| Unknown top-level routes | Fell through silently to legacy `Index.html` | Returns explicit HTML `404 — Page Not Found` with links to `/`, `/admin`, `/staff` | `server.js` (`3. Unknown routes return explicit 404`) |
| Unknown subpaths inside `/admin/*` or `/staff/*` | Silent `<Redirect>` to home | Explicit in-app `404 — Admin Page Not Found` / `404 — Screen Not Found` screens | `admin-react/src/App.jsx`, `staff-react/src/App.jsx` |

---

## 2. React Independence & Coexistence Link Removal (Phase H)

- Removed `admin-react/src/shell/VanillaBridgePage.jsx` and stripped `vanillaTab` / `quickLinks` / `engine` bridge metadata from `admin-react/src/shell/routeRegistry.js`.
- Removed `"Classic Admin V2"` / `"Shared Session with Classic V2"` links and `REACT` pill badges from:
  - `admin-react/src/shell/AdminShell.jsx`
  - `admin-react/src/shell/LoginGate.jsx`
  - `admin-react/src/components/ui/ErrorBoundary.jsx`
- Removed `"Classic Staff App"` / `"Switch to Classic Staff App"` links from:
  - `staff-react/src/shell/StaffLoginGate.jsx`
  - `staff-react/src/modules/ProfilePage.jsx`
  - `staff-react/src/components/ui.jsx`
- Kept Vite asset paths at `/admin-react/assets/*` and `/staff-react/assets/*` (`vite.config.js` / `vite.staff.config.js`), completely isolated from legacy `/admin/css/*`, `/css/*`, `/js/*` paths and unshadowed across `/api/*`, `/health`, `/uploads/*`.

---

## 3. Verification Results (Local Real `server.js` + Playwright)

Verified against `node server.js` on port `4399` and freshly compiled bundles (`npm run build:admin`, `npm run build:staff`):
- `/admin`, `/admin/`, `/admin/dashboard`, `/admin/customers`, `/admin/bookings`, `/admin/finance`: `200`, React Admin HTML, zero legacy `/admin-v2/` script references.
- `/admin/react` -> `302` `/admin`; `/admin/react/dashboard` -> `302` `/admin/dashboard`; `/admin-v2` -> `302` `/admin`.
- `/staff`, `/staff/`, `/staff/today`, `/staff/jobs`, `/staff/attendance`, `/staff/profile`: `200`, React Staff PWA HTML + `/staff/manifest.json`.
- `/staff/react` -> `302` `/staff`; `/staff/react/today` -> `302` `/staff/today`; `/?staff=STF01` -> `302` `/staff?staff=STF01`.
- `/staff/manifest.json` (`200`, `scope: "/staff"`), `/staff/sw.js` (`200`, `Service-Worker-Allowed: /staff`).
- `/non-existent-top-level-path`: `404` HTML (no legacy `Index.html` fallback).
- `/api/does-not-exist`: `404` JSON (`application/json`).
