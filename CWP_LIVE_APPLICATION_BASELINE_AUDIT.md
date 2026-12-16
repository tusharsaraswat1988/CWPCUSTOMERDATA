# CWP Live Application Baseline Audit

**Document ID:** `CWP_LIVE_APPLICATION_BASELINE_AUDIT`  
**Audit Date (`Asia/Kolkata`):** `2026-12-16 18:45 +05:30`  
**Production URL:** `https://cwpdetailers.in`  
**Production Platform / Deployment:** Railway (`CWP DETAILERS PROD` / `Cwpdetailers`) — Deployment `ca290b64-a4cf-4315-8b13-018a922d11d5` (`main` @ `2cab795`)  
**Production Database:** New Neon PostgreSQL (`ep-round-glitter-bias6ik4-pooler.c-5.ap-southeast-1.aws.neon.tech` / `neondb`, Migrations `001`–`058`)  
**Local Workspace:** `E:\CWP DATA APP\cwp customer data app`  
**Phase:** Phase A — Live Application Baseline  

---

## 1. Live URL Inspection Results (Browser Subagent Verified)

Real browser inspection was executed on `https://cwpdetailers.in` across all four target entry points without mutating any production data.

| Requested URL | Final URL / Redirect | HTTP | HTML Entry & Root | Active UI Generation | Loaded Assets / Bundles | Auth State & Network Observations |
|---|---|---|---|---|---|---|
| `https://cwpdetailers.in/admin` | `https://cwpdetailers.in/admin` (No redirect) | `200` | `public/admin-v2/index.html` (no `#root`; title `CWP Admin — Operations & Management Shell`) | **Legacy Vanilla Admin V2** | `19` `/admin-v2/css/*.css` files + `28` `/admin-v2/js/*.js` files; manifest `/admin/manifest.json` | Login modal shown; unauthenticated `POST /api` session check returned `401`. Console: `0` uncaught errors. |
| `https://cwpdetailers.in/admin/react` | `https://cwpdetailers.in/admin/react` (No redirect) | `200` | `public/admin-react/index.html` (`<div id="root">`; title `CWP Admin — React Operations Shell`) | **React Admin V2 SPA** | `/admin-react/assets/index-Xbc3Mdg2.js`, `react-vendor-CXGmMF6j.js`, `query-vendor-ioon5oAN.js`, `index-CykHlqS2.css` | Login card (`LoginGate`) shown with link `"Open Classic Admin V2"` -> `/admin`; `POST /api` session check returned `401`. Logo box rendered as dark rounded square (`cwp-logo.png` on `#0E141B` background). |
| `https://cwpdetailers.in/staff` | `https://cwpdetailers.in/staff` (No redirect) | `200` | `Index.html` (no `#root`; `<header id="staffHeader">` + `.main-container`; title `CWP Detailers & Motors - Portal`) | **Legacy Staff HTML Portal** | `/css/style.css?v=3.7.5`, `/css/m3-tokens.css?v=3.5.5`, `/css/staff-m3.css?v=3.5.8`, `/css/staff-redesign.css?v=1.0.24`, Google Fonts CDN, `/js/staff-attendance.js?v=1.0.2`, `/js/staff-portal.js?v=3.7.5`, `/js/staff-redesign.js?v=1.0.8`; manifest `/manifest.json` | Bilingual Hindi/English Staff login screen shown; `21/21` requests `200`. |
| `https://cwpdetailers.in/staff/react` | `https://cwpdetailers.in/staff/react` (No redirect) | `200` | `public/staff-react/index.html` (`<div id="root">`; title `CWP Staff — Field Operations`) | **React Staff PWA** | `/staff-react/assets/index-C41RS8Z5.js`, `react-vendor-DHJ1RGGb.js`, `query-vendor-CxzflZID.js`, `index-BPbmMptG.css`; manifest `/staff/react/manifest.json` | Login card (`StaffLoginGate`) shown with link `"Classic Staff App"` -> `/staff`; `POST /api` session check returned `401`. Logo box rendered as dark rounded square (`cwp-logo.png` on `#0E141B` background). |

---

## 2. Deployed Production vs. Local Repository Comparison

1. **Git Branch & Commit Alignment (`E:\CWP DATA APP\cwp customer data app`):**
   - Deployed Railway commit: `2cab795` (`fix(schema): add migration 058 to widen legacy audit_logs.action from varchar(20) to varchar(100)`).
   - Local `HEAD`: `2cab795` (identical commit hash on `main`).
   - Built React asset hashes in local `public/admin-react/assets/` (`index-Xbc3Mdg2.js`, `react-vendor-CXGmMF6j.js`, `query-vendor-ioon5oAN.js`, `index-CykHlqS2.css`) and `public/staff-react/assets/` (`index-C41RS8Z5.js`, `react-vendor-DHJ1RGGb.js`, `query-vendor-CxzflZID.js`, `index-BPbmMptG.css`) match the live production bundles served by `https://cwpdetailers.in` byte-for-byte in filename/hash.
2. **Uncommitted Local Workspace Changes (Preserved):**
   - Modified tracked docs/data: `CWP_FINAL_NEON_FINANCIAL_AND_DATA_RECONCILIATION.md`, `CWP_FINAL_PRODUCTION_APPLICATION_ACCEPTANCE.md`, `CWP_FINAL_PRODUCTION_MIGRATION_SAFETY.md`, `CWP_LAUNCH_SCOPE_AND_POLICY_APPROVAL.md`, `local_data.json`.
   - Untracked cutover evidence: `CWP_FINAL_GO_LIVE_AND_ROLLBACK_REPORT.md`, `CWP_FINAL_PRODUCTION_SMOKE_TEST_REPORT.md`, `CWP_FINAL_RAILWAY_CUTOVER_REPORT.md`, `test-artifacts/`.
   - Note: Parent folder `E:\CWP DATA APP` contains an older snapshot at commit `3067286`; the authoritative repository is `E:\CWP DATA APP\cwp customer data app` (`2cab795`).

---

## 3. Baseline Routing & Independence Findings (`server.js` + Vite + Wouter)

Verified directly in `server.js`, `vite.config.js`, `vite.staff.config.js`, `admin-react/src/App.jsx`, `staff-react/src/App.jsx`, `staff-react/public/manifest.json`, and `staff-react/public/sw.js`:

1. **Root Route Gap (Requirement 2):**
   - `server.js:10942-10953` serves `public/admin-v2/index.html` on `/admin` and `/admin/*` (excluding `/admin/react`).
   - `server.js:10914-10925` serves `public/admin-react/index.html` ONLY on `/admin/react` and `/admin/react/*`.
   - `server.js:10928-10939` serves `public/staff-react/index.html` ONLY on `/staff/react` and `/staff/react/*`.
   - `server.js:10974-10995` falls through for `/staff` to legacy `Index.html` (`staff-portal.js?v=3.7.5`).
2. **Hardcoded `/react` Base Paths in React Apps:**
   - `admin-react/src/App.jsx:107` uses `<Router base="/admin/react">`.
   - `staff-react/src/App.jsx:76` uses `<Router base="/staff/react">`.
   - `staff-react/index.html:12` references `/staff/react/manifest.json`; `staff-react/src/main.jsx:9` registers `/staff/react/sw.js` with `{ scope: '/staff/react' }`; `staff-react/public/manifest.json` sets `"id": "/staff/react"`, `"start_url": "/staff/react"`, `"scope": "/staff/react"`; `staff-react/public/sw.js` precaches `/staff/react` and checks `url.pathname.startsWith('/staff/react')`; `server.js:2326-2348` serves manifest/SW with `Service-Worker-Allowed: /staff/react`.
3. **Coexistence Links & Unauthenticated Session Check Noise:**
   - `LoginGate.jsx:124-127` and `AdminShell.jsx:114, 221-228` link back to Classic Admin V2 (`/admin`).
   - `StaffLoginGate.jsx:99-101` links back to Classic Staff (`/staff`).
   - Both React login gates trigger a `POST /api` call on initial unauthenticated load that logs a `401` in DevTools Network.
4. **Immediate Baseline Defects Identified for Phase C/E Verification:**
   - **Logo visibility on `LoginGate` & `StaffLoginGate`:** `cwp-logo.png` inside `bg-[#0E141B]` renders as a solid dark square in live Chrome.
   - **Stale Phase/Migration Labels & Empty Widget Bodies in `DashboardPage.jsx`:** Hardcodes `'Stage 10.2 · Partial PostgreSQL + Drill-Downs Active'`, `'052/054 pending'`, `'055 pending'`, and omits `renderWidgetMetrics` cases for Widget #8 (`closures_and_schedule_conflicts`) and Widget #9 (`upcoming_solar_amc_visits`).
   - **Stale Migration Notices in Modules:** `ContractsPage.jsx`, `OperationsPage.jsx`, `BookingsPage.jsx`, `PayrollPage.jsx`, `StaffPage.jsx`, `SecuritySettingsPage.jsx` still display stale migration (`052`/`054`/`056`) or non-integrated panels despite Migrations `001`–`058` being active.
   - **Tracked Backend Runtime Warning (`CWP_FINAL_GO_LIVE_AND_ROLLBACK_REPORT.md`):** `server.js:10744` (`cancelSpecialJob`) passes `tableName`/`recordId` instead of `entityType`/`entityId` to `auditLogs.logChange`, causing a non-fatal warning in Railway logs.
