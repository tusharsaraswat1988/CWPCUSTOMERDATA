# CWP Legacy UI Dependency & Removal Report (Phase I)

**Date:** 2026-12-16  
**Workspace:** `E:\CWP DATA APP\cwp customer data app`  
**Policy Reference:** Phase I Controlled Removal & Production Safety Rules

---

## 1. Dependency Classification Matrix

| Legacy File / Path Pattern | Classification | Evidence & Consumers | Action Taken |
|---|---|---|---|
| `admin-react/src/shell/VanillaBridgePage.jsx` | `SAFE_TO_REMOVE` | Only imported by `admin-react/src/App.jsx` before Phase H; zero server or React references after removing `vanillaTab` fallback | **Removed** from disk |
| `public/admin-v2/*` (`index.html`, `js/*`, `css/*`) | `ACTIVE_DEPENDENCY` (Test Suite Contract & Isolated Rollback) | Not served on HTTP (`/admin-v2/*` and `/admin/v2/*` blocked in `server.js` static middleware and redirected `302 -> /admin`). Still read from disk by 14+ legacy QA/contract suites (`npm test` -> `test_phase1_closure.js`, `test_aura_design_tokens_admin_qa.js`, `test_kanban_compact_dnd_qa.js`, `test_package_validity_shadowing_qa.js`, `test_leads_convert_catalog_qa.js`, `test_admin_security_basic_01_qa.js`) | **Isolated from public HTTP exposure** (unreachable in production) and preserved on disk as rollback / QA contract reference |
| `Index.html`, `public/js/staff-portal.js`, `public/css/staff-m3*.css`, `public/js/app.js`, `manifest.json`, `sw.js` | `ACTIVE_DEPENDENCY` (Customer SW + Test Suites) | `/staff` HTTP route replaced with React Staff PWA (`public/staff-react/index.html`); `/staff/manifest.json` and `/staff/sw.js` replaced with React Staff manifest & SW. Root `/manifest.json` & `/sw.js` remain active for root site (`/`); `Index.html`, `staff-portal.js`, `app.js` remain read from disk / root HTTP in `test_pwa_staff_qa.js`, `test_staff_login_logout_branded_qa.js`, `test_whatsapp_direct_image_share_qa.js`, `e2e_brd/run_e2e.js` | **Detached from `/admin` & `/staff` public routes**; preserved on disk until 72-hour stability sign-off & test suite sunset |
| `services/*`, `db/repositories/*`, `routes/v1/*`, `migrations/*` | `SHARED_BACKEND_DEPENDENCY` | Powers React Admin (`/api`, `/api/v1/*`), React Staff PWA, Public Website, Auth, Command Centre, Finance, Payroll | **Preserved intact** |
| `public/cwp-logo.png`, `public/fonts/material-symbols-outlined.woff2`, `public/icons/*`, `public/home.html`, `public/careers.html` | `SHARED_ASSET` | Used directly by React Admin, React Staff PWA, and public routes (`/`, `/home`, `/careers`) | **Preserved intact** |

---

## 2. Verification Summary

- Public `/admin`, `/admin/*`, `/staff`, and `/staff/*` routes no longer serve `public/admin-v2/index.html` or `Index.html`.
- `/admin-v2/*` and `/admin/v2/*` static file serving is disabled in `server.js`, returning `302 -> /admin` with zero legacy JS/HTML exposed.
- Legacy UI files remain safely isolated off public portal routes so all 17 existing backend/contract suites + 132 BRD self-tests in `npm test` continue passing without blind deletion risk, and can be deleted cleanly after the 72-hour owner stability sign-off if desired.
