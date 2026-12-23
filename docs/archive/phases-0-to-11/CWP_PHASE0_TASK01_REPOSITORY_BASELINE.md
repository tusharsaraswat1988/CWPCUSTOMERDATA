# CWP Phase 0 — Task 01: Repository Baseline & Architecture Discovery

**Document ID:** `CWP_PHASE0_TASK01_REPOSITORY_BASELINE`  
**Phase / Task:** Phase 0 — Discovery, Audit and Architecture Freeze (Task 01)  
**Date:** 15 December 2026  
**Baseline Reference:** `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` (Version 1.2)  
**Audit Mode:** Strictly read-only reconnaissance (no code, schema, data, configuration, or deployment changes; no browser/Playwright or mutating test execution).

---

## 1. Executive Summary

The local checkout at `D:/cwp customer data app` matches the authoritative repository `https://github.com/tusharsaraswat1988/CWPCUSTOMERDATA.git` on branch `main` at commit `306728666dd46929739b6e2e4cd4b58aa3c7b0d5`.

**Verified architectural picture:**
- **Backend:** Native Node.js HTTP server (`server.js`, 10,827 lines) with zero web framework (no Express/Fastify) and a central `POST /api` action dispatcher (~130+ `payload.action` branches across lines 3157–10463), backed by 17 domain service files in `services/` and 21 repository modules in `db/repositories/`.
- **Database:** PostgreSQL (`pg` `^8.23.1`) targeting Neon PostgreSQL (`db/index.js`, `db/connectionResolver.js`), provisioned by a custom SQL migration runner (`migrations/migrate.js`) containing 18 SQL files (`001_brd_schema.sql` and `033`–`048`). A legacy JSON fallback (`local_data.json` / `appState`) still exists inside `server.js` (e.g., lines 223, 522–721) and `dccService.js` (lines 27–35) for test/offline isolation.
- **Frontends:** No React or SPA bundler is present. All portals are vanilla HTML/CSS/JS:
  - **Admin Portal (`/admin`):** **Admin V2** (`public/admin-v2/index.html`, 11,163 lines; 25 loaded JS modules + lazy `v2-playground.js`, 16 CSS stylesheets).
  - **Staff Portal (`/staff`):** Mobile-first PWA served from `Index.html` (932 lines) using `public/js/staff-portal.js`, `public/js/staff-attendance.js`, and `public/js/staff-redesign.js`.
  - **Public Site (`/`, `/home`, `/careers`):** Static/templated pages `public/home.html` and `public/careers.html`.
  - **Legacy Artifacts:** `public/js/app.js` (>20,000 lines) and `public/css/style.css` remain on disk; `Index.html` no longer loads `app.js`, though `sw.js` still precaches `/js/app.js` (line 25) and `Index.html` still loads `/css/style.css` (line 32).

**Key baseline findings requiring deeper Phase 0 audits:**
1. **Structural concentration:** `server.js` (10,827 lines), `services/adminService.js` (4,609 lines), `public/admin-v2/index.html` (11,163 lines), and several `v2-*.js` modules (`v2-bookings.js`, `v2-customers.js`, `v2-playground.js`) remain very large monoliths.
2. **Domain & Source-of-Truth gaps visible at baseline:** No `invoices` table, no `cities`/`zones` multi-city isolation tables (only `business_units` from `042_phase1a_financial_foundation.sql`), and no staff payroll/fuel calculation engine are evident in the migration files inspected; solar pricing (`catalogRepo.js:380`) and booking/work-occurrence separation require line-by-line forensic verification against `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` v1.2.
3. **Migration numbering gap:** `migrations/` jumps from `001_brd_schema.sql` directly to `033_upgrade_legacy_to_brd_v1.sql`, and `/api/see/*` returns `404 FEATURE_REMOVED` (`server.js:10476-10479`) even though Admin V2 catalogue tabs are named `v2-see-services.js`, `v2-see-packages.js`, and `v2-see-addons.js` (which actually call canonical `POST /api` actions).

---

## 2. Repository Identity and Git Status

**Verified facts** (via `git rev-parse`, `git remote`, `git branch`, `git status`):

| Property | Observed Value |
|---|---|
| Repository root | `D:/cwp customer data app` |
| Git remote (`origin`) | `https://github.com/tusharsaraswat1988/CWPCUSTOMERDATA.git` (fetch & push) |
| Current branch | `main` |
| HEAD commit hash | `306728666dd46929739b6e2e4cd4b58aa3c7b0d5` |
| Working-tree status | `?? CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` (no tracked modifications) |
| Target repository match | **CONFIRMED** (`tusharsaraswat1988/CWPCUSTOMERDATA`) |

---

## 3. Technology Stack

**Verified facts** (from `package.json`, `Dockerfile`, `Procfile`, `playwright.config.js`, `public/admin-v2/index.html`, `Index.html`):

| Layer | Technology / Version Observed | Evidence |
|---|---|---|
| Runtime | Node.js `>=18.0.0` (package manifest); Docker base `node:22-slim` | `package.json:6-8`, `Dockerfile:1` |
| Backend Server | Native Node `http` module (`http.createServer`), no Express/Fastify | `server.js:24,2119` |
| Database | PostgreSQL via `pg` `^8.23.1` targeting Neon PostgreSQL (`Pool` + `Client`) | `package.json:32`, `db/index.js:9-51` |
| Migration Tooling | Custom Node SQL runner (`migrations/migrate.js`) tracking `meta.schema_migrations` | `migrations/migrate.js:45-148` |
| Admin Frontend | Vanilla ES6+ IIFE modules (`window.CWP_ADMIN_V2`), HTML5, Scoped CSS (`--cwp-v2-*`) | `public/admin-v2/index.html:40-56,11110-11160` |
| Staff Frontend | Vanilla JS IIFE/global scripts, HTML5 PWA, M3 CSS tokens (`m3-tokens.css`, `staff-m3.css`, `staff-redesign.css`) | `Index.html:32-35,927-929` |
| Icons / Fonts | Self-hosted `material-symbols` `^0.49.0` (`/fonts/material-symbols-outlined.woff2`) + Google Fonts (`Index.html`) | `package.json:31`, `public/admin-v2/index.html:18`, `Index.html:31` |
| Maps (Admin) | Leaflet (`public/vendor/leaflet/`) with optional Google Maps JS API (`GOOGLE_MAPS_API_KEY`) | `.env.example:33-35`, `server.js:2129` |
| Media / CDN | `cloudinary` `^2.11.0` with local `/uploads/` fallback | `package.json:30`, `server.js:224-302,2494` |
| Push Notifications | `web-push` `^4.0.0` with VAPID keys stored in DB (`admin_push_config`) | `package.json:33`, `services/adminPushService.js:9,83`, `043_admin_push_subscriptions.sql` |
| Testing | Node CLI scripts (`tests/test_*.js`), custom BRD E2E harness (`tests/e2e_brd/`), `@playwright/test` `^1.66.0` | `package.json:14-17,36`, `playwright.config.js` |
| Deployment | Docker (`Dockerfile`) & `Procfile` running `node migrations/migrate.js && node server.js` (Railway) | `Dockerfile:14`, `Procfile:1`, `README.md:107-112` |

---

## 4. Application Structure

**Verified directory layout** (excluding `node_modules/`, `uploads/`, `.git/`):

```text
D:/cwp customer data app/
├── server.js                      # Monolithic HTTP server, static server, SSE, schedulers & POST /api dispatcher (10,827 lines)
├── Index.html                     # Staff portal HTML shell (932 lines; Admin V1 retired)
├── manifest.json / sw.js          # Staff PWA manifest & service worker
├── admin-manifest.json / admin-sw.js # Admin V2 PWA manifest & Web Push service worker
├── offline.html                   # Offline fallback page for Staff PWA
├── package.json / Dockerfile / Procfile / playwright.config.js
├── AGENTS.md / README.md / CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md (v1.2)
├── db/
│   ├── index.js                   # pg Pool, query retry, withTransaction, healthCheck
│   ├── connectionResolver.js      # Neon pooled/direct URL auto-derivation
│   └── repositories/              # 21 domain repositories + index.js barrel
├── lib/
│   └── startupSafety.js           # Environment classification & prod migration safety blocks
├── services/                      # 17 backend service modules
├── migrations/                    # migrate.js + 18 SQL files (001, 033–048)
├── public/
│   ├── admin-v2/                  # Active Admin V2 HTML, 16 CSS files, 27 JS files (25 loaded + playground + unlinked hybrid-packages)
│   ├── css/                       # Legacy style.css + M3 tokens + staff/public CSS
│   ├── js/                        # Legacy app.js + staff-portal.js, staff-attendance.js, staff-redesign.js, home.js, careers.js
│   ├── home.html / careers.html   # Public customer & recruitment pages
│   ├── fonts/ / images/ / vendor/ / videos/
├── scripts/                       # 15 operational, import, clone, cleanup & verification scripts
├── tests/                         # 164 root test_*.js / verify_*.js files + e2e/ (Playwright) + e2e_brd/ + helpers/
└── docs/                          # Audits, architecture, admin-v2, design-system, migration(s), reports, templates
```

*Observation:* Root also contains untracked/historical log artifacts (`run*.log`, `playwright-run*.log`, `test-server.*.log`, `browser-install.log`) and top-level UX/SEE audit markdown files (`CWP_*_AUDIT.md`, `CWP_SEE_14_*.md`).

---

## 5. Frontend Architecture

### 5.1 Admin Portal (`Admin V2` — Active at `/admin`)
- **Entry & Routing:** `server.js:10532-10543` serves `public/admin-v2/index.html` for `/admin` and `/admin/*` with `no-store` cache headers; `/admin-v2`, `/admin/v2`, and `?admin=...` issue `302` redirects to `/admin` (`server.js:10517-10529`).
- **Shell & State:** `v2-app.js` orchestrates login (`v2LoginGate` with captcha support via `v2-auth.js`), 401/403 lockout handling, and initialization; `v2-shell.js` manages the collapsible navy sidebar, URL/history routing (`?tab=`, `#admin/<tab>`), EN/HI labels, and 10+ navigation tabs grouped under **OPERATIONS** (`dashboard`, `cleanReports`, `specialJobs`, `jobAssignment`, `staffTracking`, `sequence`), **MANAGEMENT** (`records`, `serviceAssign`, `payments`, `leads`, `staff`), **CATALOGUE** (`seeServices`, `seePackages`, `seeAddons`), and **PLAYGROUND** (`ui-lab`) (`public/admin-v2/index.html:105-217`).
- **API & Data Fetching:** `v2-api.js` (`window.CWP_ADMIN_V2.api.request(action, payload, opts)`) sends `POST /api` JSON requests with `credentials: 'same-origin'`, `X-CSRF-Token` from `cwp_csrf` cookie, and optional `Authorization: Bearer` header (`v2-api.js:24-77`). Live updates arrive via `EventSource` on `/api/admin-realtime-stream` (`v2-notifications.js`) and Web Push (`admin-sw.js`).
- **CSS / Design System:** Isolated under `.cwp-v2-root` and `--cwp-v2-*` tokens across 16 stylesheets (`v2-tokens.css` through `v2-mobile.css`).

### 5.2 Staff Portal (Active at `/staff`)
- **Entry & Routing:** `server.js:10564-10585` serves root `Index.html` (injecting `initialStaffId`, `initialMode='staff'`, and cache-busted asset query strings `ACTIVE_ASSET_REV = '3.7.5'`).
- **JS Architecture:** `public/js/staff-portal.js` handles bilingual (`hi`/`en`) state, `localStorage`/`sessionStorage` token persistence, `POST /api` calls (`cwpStaffApiCall`, lines 59–76), offline queuing, and job actions; `public/js/staff-attendance.js` handles live selfie camera + GPS attendance check-in/out; `public/js/staff-redesign.js` acts as a layout/presentation adapter (`staff-redesign.js:1`).
- **CSS / Design System:** Loads `/css/style.css`, `/css/m3-tokens.css`, `/css/staff-m3.css`, and `/css/staff-redesign.css` (`Index.html:32-35`).

### 5.3 Public Customer & Careers Pages
- `/` and `/home` (`/terms`, `/privacy`, `/refund`) serve `public/home.html` + `public/js/home.js` (`GET /api/public/homepage-config`, `POST /api/leads`) (`server.js:10548-10561`).
- `/careers` (`/career`, `/jobs`, `/job`) serves `public/careers.html` + `public/js/careers.js` (`POST /api/careers/apply`) (`server.js:10501-10514`).

---

## 6. Backend Architecture

- **Server & Transport:** Native `http.createServer` in `server.js:2119` sets CSP/security headers (`server.js:2129`), parses URLs, serves static files with 24h cache (`Cache-Control: public, max-age=86400`, per `AGENTS.md:44`), hosts SSE streams, and routes API requests.
- **API Style (Hybrid):**
  1. **Dominant RPC Dispatcher:** `POST /api` (and `POST /`) at `server.js:3157-10463` switches sequentially across `if (payload.action === ...)` blocks (~130+ action names spanning auth, attendance, leads, customers, vehicles, solar, staff, catalog, bookings, payments, consumables, DCC jobs, routes, special jobs, and tracking).
  2. **REST / Streaming Endpoints:** `GET /health`, `/api/cloudinary-status`, `GET /api/admin-realtime-stream` (SSE), `/api/admin-push/*`, `GET /api/staff-ping-stream` (SSE), `GET /api/staff`, `GET /api/customers`, `GET /api/leads`, `GET/PUT/POST /api/public/homepage-config` & `/api/admin/homepage-config`, `POST /api/leads` & `/api/public/book`, `POST /api/careers/apply`, `GET /api/admin/job-applications`, `POST /api/indic/transliterate*`, `GET /api/staff-sequence`, `GET /api/staff-data` (`server.js:2163-3156`).
  3. **Removed Endpoints:** `/api/see/*` explicitly returns `404 FEATURE_REMOVED` (`server.js:10476-10479`).
- **Authentication & Sessions:** Implemented in `services/authService.js`, `services/adminSecurityService.js`, `db/repositories/authSessionsRepo.js`, `db/repositories/adminUsersRepo.js`, and `db/repositories/staffAuthRepo.js` (and legacy fallback helpers in `server.js`). Uses `crypto.scrypt` password/PIN hashing, SHA-256 hashed session tokens, 12-hour Admin TTL (with configurable idle timeout 5–240 min), 30-day sliding Staff TTL, rate limiting (5 attempts → 5-minute cooldown), trusted device management, and CSRF cookie checks.
- **Background Schedulers (In-Process):** Started inside `server.listen` (`server.js:10700-10763`):
  - Daily 05:00 IST (`scheduleDCCGeneration`) + startup catch-up (`catchUpDCCGeneration`): expires ended bookings, reconciles inactive DCC state, and generates `dcc_daily_jobs`.
  - Daily 23:55 IST (`scheduleDCCMissed`): invokes `dccService.markMissedJobs()`.
  - Hourly (`setInterval(..., 3600000)`): runs `autoVerifyServiceJobs()` based on `auto_verify_hours` setting.

---

## 7. Database Architecture Overview

- **Connection Layer:** `db/connectionResolver.js` parses `DATABASE_URL` / `DATABASE_URL_UNPOOLED` and automatically derives Neon `-pooler` vs direct hostnames (`connectionResolver.js:60-74`). `db/index.js` maintains a `pg.Pool` (`max: 10`), `withTransaction` helper, and single transient retry (`ECONNRESET`/`ETIMEDOUT`).
- **Safety Guards:** `lib/startupSafety.js` classifies runtime/hosting/DB targets (`PRODUCTION`, `DEVELOPMENT`, `LOCAL`, `UNKNOWN`) and blocks automated migrations on `PRODUCTION` or `UNKNOWN` databases when not running on Railway in `NODE_ENV=production` (`startupSafety.js:128-150`).
- **Migrations Inventory (`migrations/`):**
  - `001_brd_schema.sql`: Core schema (`customers`, `service_locations`, `vehicles`, `solar_installations`, `staff`, `staff_auth`, `services`, `packages`, `package_items`, `solar_pricing_tiers`, `addons`, `bookings`, `booking_addons`, `routes`, `route_stops`, `route_temp_assignments`, `dcc_daily_jobs`, `service_jobs`, `admin_users`, `auth_sessions`, `admin_trusted_devices`, `admin_security_events`, `audit_logs`, `job_applications`, `homepage_settings`, `app_settings`, `staff_locations`, `staff_tracking_current`, `staff_stoppages`, `staff_location_pings`, `staff_tracking_events`, `meta.schema_migrations`).
  - `033_upgrade_legacy_to_brd_v1.sql` through `048_fix_non_dcc_package_frequency.sql`: Incremental upgrades adding vehicle photos (`035`), staff hierarchy (`036`), DCC route/staff sync (`037`), legacy package neutralization (`038`), `booking_consumables` ledger (`039`), wash count sync (`040`), route stop constraint fix (`041`), Phase 1A financial foundation (`042`, `044`: `business_units`, `user_business_unit_access`, `document_sequences`, `receiving_accounts`, `payments`, `payment_verification_events`, `payment_correction_events`, `payment_allocations`), push subscriptions (`043`), staff attendance & geofence locations (`045`: `staff_attendance_locations`, `staff_attendance_logs`), job punch GPS (`046`), inactive DCC reconciliation (`047`), and non-DCC frequency normalization (`048`).
- **Repository Layer (`db/repositories/`):** 21 repository files export via `db/repositories/index.js` (note stale header comment citing "18 BRD v1.0 database repositories" at `index.js:2`).

---

## 8. Major Module Inventory

*Status classification legend: **Active** (wired into active routes/portals), **Partial** (present in part vs Source of Truth v1.2 requirements), **Legacy** (superseded/unloaded artifact), **Unclear** (requires deeper Task 02+ inspection).*

| # | Module | Frontend Entry Points | Backend Entry Points (`server.js`) | Services & Repositories | Established DB Dependencies (from migrations/code) | Status |
|---|---|---|---|---|---|---|
| 1 | **Auth & Authorization** | `v2-auth.js`, `v2-security.js`; `staff-portal.js` | `verifyAdminPassword`, `logoutAdmin`, `verifyAdminSession`, `getAdminCaptcha`, `verifyStaffPin`, `logoutStaff`, device/session actions (`3183–3699, 4265, 5412–5652`) | `authService.js`, `adminSecurityService.js`; `adminUsersRepo`, `authSessionsRepo`, `adminSecurityRepo`, `staffAuthRepo` | `admin_users`, `auth_sessions`, `admin_trusted_devices`, `admin_security_events`, `staff_auth`, `user_business_unit_access` (schema only) | **Active / Partial** (RBAC/city-scope enforcement needs Task 02 audit) |
| 2 | **Leads & CRM** | `v2-leads.js`; `home.js` (`POST /api/leads`) | `GET /api/leads`, `POST /api/leads`, `getLeads`, `saveLead`, `updateLead`, `updateLeadStage`, `addLeadNote`, `convertLead`, `lookupPhoneMatch`, `deleteLead` (`2734, 2818, 4410–4718, 5653, 6008`) | `adminService.js`; `customersRepo`, `auditLogsRepo` | `customers` (`is_lead`, `lead_stage`, `lead_source`, `interested_service`, `lead_notes` in `033`) | **Active** |
| 3 | **Customers & Assets** | `v2-customers.js` | `GET /api/customers`, `getAllCustomers`, `getCustomerProfile`, `saveCustomer`, `updateCustomer`, `deleteCustomer`, `saveCustomerLocation`, `deleteCustomerLocation`, `saveVehicle`, `deleteVehicle`, `saveSolarInstallation`, `deleteSolarInstallation`, `getCustomerTimeline` (`2709, 4402, 5653–6044, 7595–7906, 9333`) | `adminService.js`, `bilingualSearchService.js`, `indicTransliterateService.js`; `customersRepo`, `serviceLocationsRepo`, `vehiclesRepo`, `solarInstallationsRepo` | `customers`, `service_locations`, `vehicles`, `solar_installations` | **Active** |
| 4 | **Services & Catalogue** | `v2-see-services.js` | `getServiceCatalog`, `getServices`, `saveService`, `deleteService` (`7366–7412, 7531`); `/api/see/*` returns 404 (`10476`) | `adminService.js`; `catalogRepo` | `services` | **Active** (SEE REST router removed; canonical `/api` active) |
| 5 | **Packages & Add-ons** | `v2-see-packages.js`, `v2-see-addons.js` (`v2-hybrid-packages.js` exists, unlinked in `index.html`) | `getPackageCatalog`/`getPackages`, `savePackage`, `deletePackage`, `getAddons`, `saveAddon`, `deleteAddon`, `getCustomerPackages`, `sellCustomerPackage`, `redeemPackageEntitlement`, `cancelCustomerPackage`, `getPackageRedemptionHistory`, `getDueConsumables`, `bulkScheduleConsumables`, `getConsumablesWatchlist` (`7413, 7469, 7547, 7579, 8164–8206, 9283–9332`) | `adminService.js`, `bookingService.js`; `catalogRepo`, `bookingConsumablesRepo` | `packages`, `package_items`, `addons`, `booking_addons`, `booking_consumables` (`039`, `048`) | **Active / Partial** (versioning & snapshot immutability require audit) |
| 6 | **Pricing & Quotations** | `v2-bookings.js`, `v2-customers.js` (UI calculation needs trace) | Solar tier CRUD: `getSolarPricingTiers`, `saveSolarPricingTier`, `deleteSolarPricingTier` (`7432–7468, 7563`); quote call in `adminService.js:3112,3121` | `adminService.js`, `catalogRepo.calculateSolarQuote` (`380`) | `solar_pricing_tiers` | **Partial / Unclear** (no standalone `quotes` or coupon tables observed) |
| 7 | **Bookings & Scheduling** | `v2-bookings.js`, `v2-special-jobs.js` | `getBookings`/`getAllBookings`, `createBooking`, `updateBooking`, `getBookingCancellationPreview`, `cancelBooking`/`cancelAndSettleBooking`, `createServiceBooking`, `createServiceJob`, `rescheduleServiceJob`, `getEligiblePackagesForBooking`, `getCustomerServiceJobs`, `failServiceBooking` (`8207–8799, 9051–9429`) | `bookingService.js`, `adminService.js`; `bookingsRepo`, `serviceJobsRepo`, `bookingConsumablesRepo` | `bookings`, `service_jobs`, `booking_addons`, `booking_consumables` | **Active / Partial** (slot engine, closures & booking-vs-occurrence boundaries require audit) |
| 8 | **DCC Operations** | `v2-clean-reports.js`, `v2-assign-jobs.js`, `v2-sequence.js`; `staff-portal.js` | `recordDailyCleanWithPhoto`, `getDailyCleanReports`, `updateDailyCleanReportStatus`, `deleteDailyCleanReport`, `generateDccDailyJobs`, `getDccDailyJobs`, `assignDailyCleanCustomer`, `unassignDailyCleanCustomer`, `getDailyCleanAssignments`, `getAllRoutes`–`getDailyRouteReconciliation`, temp route assignments (`6109–6667, 7207–7305, 7907–8074, 9430–9845`) + IST schedulers (`10709–10746`) | `dccService.js`, `routeService.js`, `bookingService.js`; `dccDailyJobsRepo`, `routesRepo`, `bookingsRepo` | `routes`, `route_stops`, `route_temp_assignments`, `dcc_daily_jobs`, `bookings` | **Active / Partial** (anniversary cycle, closures & carry-forward require audit) |
| 9 | **Solar Cleaning & AMC** | `v2-bookings.js`, `v2-customers.js`, `v2-special-jobs.js`; `staff-portal.js` | `saveSolarInstallation`, `deleteSolarInstallation`, `getSolarPricingTiers`, `saveSolarPricingTier`, `createBooking` / `service_jobs` (`7432, 7886, 8546, 9051`) | `adminService.js`, `bookingService.js`; `solarInstallationsRepo`, `catalogRepo`, `bookingsRepo`, `serviceJobsRepo` | `solar_installations`, `solar_pricing_tiers`, `bookings`, `service_jobs` | **Partial** (no dedicated `solar_contracts` / `solar_contract_visits` tables observed) |
| 10 | **Staff Management** | `v2-staff.js`; `careers.js` | `GET /api/staff`, `getStaffList`, `saveStaffMember`, `toggleStaffActive`, `deleteStaffMember`, `resetStaffPin`, `unlockStaff`, `revealStaffPin`, `cleanAndSyncStaff`, `getDesignationsList`, `saveDesignation`, `deleteDesignation`, `getStaffHierarchy`, `POST /api/careers/apply` (`2685, 2895, 4035, 4719–5411, 6668, 9846–9895`) | `adminService.js`, `staffCapabilityService.js`, `careerService.js`; `staffRepo`, `staffAuthRepo`, `jobApplicationsRepo` | `staff`, `staff_auth`, `job_applications` | **Active** (payroll/compensation/fuel engine absent beyond `staff.salary_amount`) |
| 11 | **Attendance** | `v2-staff-attendance.js`; `staff-attendance.js` | `getStaffAttendanceStatus`, `submitStaffCheckIn`, `submitStaffCheckOut`, `adminResolveMapsUrl`, `adminGetAttendanceLocations`, `adminSaveAttendanceLocation`, `adminDeleteAttendanceLocation`, `adminGetStaffAttendance`, `adminUpdateAttendanceStatus` (`3855–4034`) | `staffAttendanceService.js`; `staffAttendanceRepo` | `staff_attendance_locations`, `staff_attendance_logs` (`045`) | **Active / Partial** (training day & payroll integration not built) |
| 12 | **Staff Assignments & Execution** | `v2-assign-jobs.js`, `v2-sequence.js`, `v2-special-jobs.js`, `v2-track-staff.js`; `staff-portal.js` | `GET /api/staff-data`, `getStaffData`, `getStaffServiceHistory`, `assignSpecialJob`, `getSpecialJobs`, `reassignSpecialJob`, `startSpecialJob`, `uploadSpecialJobProofPhotos`, `completeSpecialJob`/`completeServiceBooking`, `verifySpecialJob`, `deleteSpecialJob`, `cancelSpecialJob`, `getStaffRouteView`, `getStaffRouteWorklist`, `syncCompletions`, tracking actions (`3050, 3700–3854, 6045, 6683–7206, 8075–8163, 9756–9833, 9896–10459`) | `staffPortalService.js`, `offlineSyncService.js`, `bookingService.js`, `routeService.js`, `dccService.js`; `serviceJobsRepo`, `dccDailyJobsRepo`, `staffTrackingRepo`, `routesRepo` | `service_jobs`, `dcc_daily_jobs`, `route_stops`, `staff_locations`, `staff_tracking_current`, `staff_stoppages`, `staff_location_pings`, `staff_tracking_events` | **Active** |
| 13 | **Finance & Payments** | `v2-payments.js` | `getFinanceBootstrap`, `saveBusinessUnit`, `saveReceivingAccount`, `getPayments`, `getPaymentDetails`, `recordPayment`, `verifyStaffPayment`, `allocatePayment`, `reversePaymentAllocation`, `correctOrReversePayment` (`8800–9050`) | `paymentService.js`; `paymentsRepo` | `business_units`, `receiving_accounts`, `document_sequences`, `payments`, `payment_verification_events`, `payment_correction_events`, `payment_allocations` (`042`, `044`) | **Active / Partial** (Phase 1A manual payment subledger; no payment gateway) |
| 14 | **Invoices & Billing** | `v2-payments.js` / `v2-bookings.js` (no standalone invoice UI tab) | `document_sequences` supports `'invoice'` doc type (`042_phase1a_financial_foundation.sql:47`), but no `invoices` table or invoice endpoints observed | `paymentService.js` (`paymentsRepo`) | `document_sequences` (`042`), `bookings` payment fields, `homepage_settings.gst_percent` (`001:574`) | **Missing / Partial** (invoice ledger & GST/HSN engine not yet built) |
| 15 | **Reports & Dashboards** | `v2-dashboard.js`, `v2-clean-reports.js`, `v2-special-jobs.js` | `getDashboardSummary`, `getDailyCleanReports`, `getDailyRouteReconciliation`, `getAuditLogs`, `getConsumablesWatchlist` (`6089, 6415, 7060, 9319, 9834`) | `adminService.js`, `dccService.js`, `routeService.js`; `auditLogsRepo`, `dccDailyJobsRepo` | `dcc_daily_jobs`, `service_jobs`, `bookings`, `audit_logs` | **Active / Partial** (DCC monthly reconciliation & finance/solar/payroll reports need audit) |
| 16 | **Notifications & Integrations** | `v2-notifications.js`; WhatsApp share in `staff-portal.js` / `home.js` | `/api/admin-realtime-stream` (SSE), `/api/staff-ping-stream` (SSE), `/api/admin-push/*` (Web Push), `/api/indic/transliterate*`, `/api/cloudinary-status` (`2189, 2514–2684, 2942–3012`) | `adminPushService.js`, `indicTransliterateService.js`, `homepageConfigService.js` (`wa.me` links) | `admin_push_subscriptions`, `admin_push_config` (`043`) | **Active (SSE/Push) / Planned (Workstreams A–C)** |

---

## 9. Legacy and Admin V2 Coexistence

**Verified facts:**
- **Admin V2 (`/admin`):** Sole active Admin UI (`server.js:10532-10543`); `AGENTS.md` enforces Active UI Ownership Protocol requiring verification before editing UI files. Legacy `/admin-v2`, `/admin/v2`, and `?admin=...` redirect (`302`) to `/admin` (`server.js:10517-10529`).
- **Legacy `public/js/app.js` & `public/css/style.css`:**
  - `public/admin-v2/index.html` does **not** load `app.js` or `style.css`.
  - `Index.html` (Staff Portal) does **not** load `app.js`, loading `staff-portal.js`, `staff-attendance.js`, and `staff-redesign.js` instead (`Index.html:927-929`). However, `Index.html:32` **still loads** `/css/style.css?v=3.6.0`, `sw.js:25,145-153` **still precaches/references** `/js/app.js`, and `staff-redesign.js:1` contains a stale comment referencing `app.js`.
- **Unloaded Admin V2 Asset:** `public/admin-v2/js/v2-hybrid-packages.js` (97 lines) and `public/admin-v2/css/v2-hybrid-packages.css` exist on disk but are **not** included in `public/admin-v2/index.html`.
- **Removed SEE REST Routes vs Naming:** `/api/see/*` returns 404 (`FEATURE_REMOVED`, `server.js:10476-10479`), while Admin V2 retains `v2-see-services.js`, `v2-see-packages.js`, and `v2-see-addons.js` filenames that call canonical `POST /api` actions (`v2-see-packages.js:4`).
- **Legacy JSON / Local State:** `server.js` retains `local_data.json` (`DATA_FILE`, `appState`, `lastKnownGoodDataset`) for `NODE_ENV=test` / non-Neon fallback (`server.js:79-84, 223, 522-721`), and `dccService.js:27-35` retains in-memory test arrays.

---

## 10. External Integrations

| Integration | Status in Codebase | Evidence |
|---|---|---|
| **Neon PostgreSQL** | Active primary database (`pg`) | `db/index.js`, `db/connectionResolver.js` |
| **Cloudinary CDN** | Active media upload (`cloudinary` v2) with local `/uploads/` fallback | `server.js:28,231-302,2189` |
| **Web Push (VAPID)** | Active Admin browser push notifications (`web-push`) | `services/adminPushService.js:9`, `admin-sw.js`, `043_admin_push_subscriptions.sql` |
| **Google Indic Input Tools** | Active HTTPS transliteration call (`https://inputtools.google.com/request`) with in-memory cache | `services/indicTransliterateService.js:8,58` |
| **Leaflet / Google Maps** | Active in Admin fleet tracking (`public/vendor/leaflet/`; optional `GOOGLE_MAPS_API_KEY` in CSP/config) | `.env.example:33-35`, `server.js:2129,6954` |
| **WhatsApp (`wa.me` / client share)** | Deep links (`https://wa.me/91...`) and client-side Web Share only; **no BSP API integration** | `services/homepageConfigService.js:23,200`, `public/js/staff-portal.js` |
| **Google Sheets / Apps Script** | Decoupled from runtime per `README.md:15`; legacy import/export scripts remain in `scripts/` | `scripts/import_google_sheets_to_neon.js`, `scripts/export_legacy_data.js` |
| **Email (Resend), SMS, Telegram, Payment Gateways** | **Not implemented** (Zero matches for `resend`, `telegram`, `razorpay`, `cashfree`, `nodemailer`, `smtp` in `server.js`, `services/`, `public/`) | Search verified in Step 4 (`FUTURE PLANNED WORK`, Section 19 of Source of Truth v1.2) |

---

## 11. Test and CI Overview

- **CI Workflows:** No `.github/` directory or CI workflow configuration exists in the repository (verified via directory check).
- **Unit / Integration / QA Test Scripts (`tests/`):** 164 `.js` files at `tests/` root (`test_*.js`, `verify_*.js`). `npm test` (`package.json:14`) chains 17 targeted `node tests/test_*.js` scripts plus `tests/e2e_brd/run_e2e.js --self-test --tier=all --browser=http` and `--dry-run`.
- **BRD E2E Framework (`tests/e2e_brd/`):** Tiered test runner (`tier1_features` through `tier4_scenarios`) with a `mock_brd_server.js` (`tests/e2e_brd/run_e2e.js:8`).
- **Playwright E2E (`tests/e2e/admin-v2.spec.js`):** Configured in `playwright.config.js` (`workers: 1`, `TEST_PORT=5999`), protected by `tests/e2e/helpers/db-guard.js` which blocks production hostnames (`ep-wild-wave-b3b9l7xf`) and database names (`cwp_customer_db`, `neondb`), failing closed if `TEST_DATABASE_URL` is unsafe (`db-guard.js:19-68`).
- **Baseline Safety Note:** No tests were executed in Task 01 to uphold strict read-only discovery before inspecting individual test suites for side effects.

---

## 12. Initial Architectural Concerns

1. **Monolithic Concentration (`server.js`, `adminService.js`, `v2-bookings.js`, `v2-customers.js`):** Routing, auth helpers, CSV parsing, image uploads, SSE streams, schedulers, and ~130+ API actions reside in a single 10,827-line `server.js` file, increasing coupling and regression risk.
2. **Dual Runtime Modes (PostgreSQL vs `local_data.json` / In-Memory Stores):** Having fallback `appState` logic in `server.js` and local arrays in `dccService.js` creates potential divergence between test/local behavior and Neon PostgreSQL production behavior.
3. **Missing Target Core Domains vs Source of Truth v1.2:** Initial inspection shows no `invoices` table, no `cities`/`zones` serviceability tables (beyond `business_units` added in `042`), no `quotes` snapshot tables, no coupon/discount tables, and no staff payroll/fuel calculation tables.
4. **Missing Migration Prefix Range (`002`–`032`):** Only `001_brd_schema.sql` and `033`–`048` exist in `migrations/`, and `migrate.js:55` throws on duplicate numeric prefixes. Fresh-install replay from `001` through `048` has not yet been verified.
5. **Orphaned / Stale Legacy References:** `public/js/app.js` (>20k lines) remains cached in `sw.js:25`, `Index.html:32` still loads legacy `style.css`, and `v2-hybrid-packages.js` exists in `public/admin-v2/js/` without being loaded.
6. **In-Process Schedulers Without Distributed Lock / Outbox:** `setTimeout` / `setInterval` schedulers in `server.js:10700-10763` run inside the HTTP process; multi-instance scaling or missed-run recovery relies on startup catch-up (`catchUpDCCGeneration`).
7. **Unverified Authorization & Validation Uniformity:** With ~130 `if (payload.action === ...)` branches in `server.js`, every action must be audited individually for auth, CSRF, input validation, IDOR, and city/BU scoping.

---

## 13. Important Unknowns Requiring Deeper Inspection

- Exact contents and constraints of `migrations/001_brd_schema.sql` and `033`–`047` (triggers, FKs, enums, indexes, and whether `001` cleanly bootstraps an empty database).
- Complete action-by-action auth, validation, and caller mapping across all ~130+ `POST /api` actions and REST routes in `server.js`.
- Whether `services/bookingService.js`, `services/dccService.js`, and `db/repositories/catalogRepo.js` satisfy Source of Truth v1.2 rules on DCC anniversary cycles, closures, company-missed carry-forward, `per_visit` add-on consumption, package versioning/immutability, and solar slab/minimum-billing calculations.
- Actual implementation of `services/staffPortalService.js`, `services/staffAttendanceService.js`, `services/paymentService.js`, and `services/adminSecurityService.js` (e.g., IDOR checks, `backfillHindi` exposure, `cancelSpecialJob` signatures, and `v2-staff.js` tab wiring).
- Whether `scripts/` or any tests mutate external state or non-isolated databases if invoked.

---

## 14. Recommended Next Audit Tasks

1. **Task 02 — Authentication, Authorization, Security & API Surface Inventory:** Map every HTTP endpoint and `POST /api` action in `server.js` to its auth check, CSRF check, role/capability check, validation, caller, and side effects (including leads like `backfillHindi`, `toggleCustomerActive`, and staff IDOR).
2. **Task 03 — Database Schema & Migration Replay Audit:** Perform a complete table/column/constraint/index/trigger inventory of `migrations/001` and `033`–`048`, verify `migrate.js` fresh-install consistency, and reconcile against the target domain model in Section 3 of `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md`.
3. **Task 04 — Core Operations Forensic Audit (Bookings, DCC, Catalogue, Solar & Entitlements):** Audit `bookingService.js`, `dccService.js`, `routeService.js`, `catalogRepo.js`, `bookingConsumablesRepo.js`, and Admin V2 booking/catalogue UIs against Sections 5–7 and 13.3 of the Source of Truth.
4. **Task 05 — Workforce, Attendance, Finance & Legacy Retirement Audit:** Audit `staffPortalService.js`, `staffAttendanceService.js`, `paymentService.js`, `staffTrackingRepo.js`, Staff Portal (`Index.html` + `public/js/staff-*.js`), and map all dependencies of legacy files (`public/js/app.js`, `public/css/style.css`, `scripts/`).
