# CWP Phase 0 — Task 03: Backend API, Authorization & Security Forensic Audit

**Document ID:** `CWP_PHASE0_TASK03_API_AUTH_SECURITY_AUDIT`  
**Phase / Task:** Phase 0 — Discovery, Audit and Architecture Freeze (Task 03)  
**Date:** 15 December 2026  
**Repository:** `https://github.com/tusharsaraswat1988/CWPCUSTOMERDATA.git` (`D:/cwp customer data app`)  
**Branch / Commit:** `main` @ `306728666dd46929739b6e2e4cd4b58aa3c7b0d5`  
**Governing Baselines:** `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` (v1.2), Task 01 Baseline, Task 02 Database & Integrity Audit  
**Audit Mode:** Strictly read-only code & security inspection. Zero code/schema/config modifications; zero live server/DB/Playwright tests executed.

---

## 1. Executive Summary

Forensic inspection of `server.js` (10,827 lines), `authService.js`, `adminSecurityService.js`, `staffPortalService.js`, `offlineSyncService.js`, `bookingService.js`, `paymentService.js`, `dccService.js`, `routeService.js`, `catalogRepo.js`, and all active frontend callers (`public/admin-v2/js/*.js`, `public/js/staff-*.js`, `home.js`, `careers.js`) yields the following verified surface:

- **Exact API Surface:**
  - **22 HTTP / REST / SSE / Push / Status routes** in `server.js` (lines 2163–3152, 10476–10489).
  - **160 `if (...payload.action === ...)` handler blocks** in `POST /api` (lines 3183–10459), dispatching **174 unique action names** (**175 total matches** because `cancelBooking` is registered twice, at `8759` and `10325`; 5 actions return `410 FEATURE_REMOVED`).
  - `adminProtectedActions` (`server.js:4075-4197`) lists **118 unique actions** (123 entries with 3 duplicates: `getCustomerTimeline`, `getConsumablesWatchlist`, `getDueConsumables`), of which **`toggleCustomerActive` (`line 4123`) has no backend handler**.
- **Key Confirmed Security & Integrity Findings:**
  1. **Critical Staff Authorization & Data Exposure Bypass (`offlineSyncService` + `GET /api/customers`):** `syncCompletions` (`server.js:6045` → `offlineSyncService.js:79-98`) lets **any** authenticated staff member submit DCC completions for **any** `vehicleId` without checking route assignment or `can_dcc` capability, and bypasses `booking_consumables` deduction on `jobId` completions (`lines 45–49`). Additionally, `GET /api/customers` (`server.js:2709-2731`) allows **any** `staffSess` to download the entire customer database (`adminService.getAllCustomers()`).
  2. **CSRF Bypass on 13+ Admin Mutations:** The CSRF check (`server.js:4251-4263`) only runs inside `if (adminProtectedActions.includes(payload.action))`. Every admin mutation handled outside that array—including **all Phase 1A finance mutations** (`recordPayment`, `verifyStaffPayment`, `allocatePayment`, `reversePaymentAllocation`, `correctOrReversePayment`, `saveBusinessUnit`, `saveReceivingAccount`), attendance admin mutations (`adminSaveAttendanceLocation`, `adminDeleteAttendanceLocation`, `adminUpdateAttendanceStatus`), and tracking mutations (`pingStaffLocation`, `acknowledgeTrackingAlert`)—**skips CSRF verification** when cookie-authenticated.
  3. **Wildcard Railway CORS (`server.js:2137-2141`):** `origin.endsWith('railway.app') || origin.includes('localhost')` grants `Access-Control-Allow-Credentials: true` to **any** `*.railway.app` domain (or `localhost.evil.com`), enabling cross-origin cookie-authenticated attacks from third-party Railway apps.
  4. **Admin Login Superadmin Fallback & Auto-Provisioning (`authService.js:173-185`, `server.js:3421-3441`):** Supplying `ADMIN_PASSWORD` with any arbitrary username auto-creates a `superadmin` in `admin_users` (`authService.js:178-182`), and if `authService.loginAdmin` rejects a deactivated DB admin, `server.js:3421` falls back to `verifyAdminPasswordNode(inputPass)` and still issues a `superadmin` session.
  5. **Staff Ping IDOR (`server.js:6869-6900`) & Plaintext `display_pin` (`staffAuthRepo.js:34`, `server.js:4868-4876`):** `respondToLocationPing` does not verify `pingId` ownership against `staffSess.staffId`; `staff_auth.display_pin` stores raw staff PINs alongside `scrypt` hashes, and `revealStaffPin` contains hardcoded fallback PINs (`'123456'` for `STF01`, `'654321'` for `STF02`).
  6. **Unauthenticated Public Exposure of Google Maps Key & Uploaded Staff Docs:** `POST /api { action: 'getMapsConfig' }` (`server.js:6954-6959`) returns `process.env.GOOGLE_MAPS_API_KEY` without auth; `GET /uploads/:filename` (`server.js:2494-2510`) serves local uploads without authentication or MIME validation on staff KYC/bank uploads.
  7. **Broken Transaction & Entitlement Boundaries:** `createBooking` (`server.js:8677`) trusts client-supplied `unitPrice` on add-ons and hardcodes `500`/`800` for direct vehicle service prices (`line 8663`); `completeSpecialJob` (`server.js:10191-10228`) runs `completeJob` and `consumeReservedCredit` outside a transaction and swallows errors; `cancelSpecialJob` (`lines 10409-10416`) calls `auditLogs.logChange` with wrong parameter keys (`tableName`/`recordId` instead of `entityType`/`entityId`).

---

## 2. Exact API / Action Inventory & Count

### 2.1 Non-Dispatcher HTTP / REST / SSE Endpoints (`server.js`)

| Route & Method | Lines | Auth Check | CSRF | Role / Scope | Service / Handler | Notes / Issues |
|---|---|---|---|---|---|---|
| `GET /health`, `/healthz`, `/ping` | `2163–2186` | None (Public) | N/A | N/A | `db.healthCheck()` | Exposes `domain`, DB name, `cloudinary` boolean |
| `GET /api/cloudinary-status` | `2189–2195` | None (Public) | N/A | N/A | `isCloudinaryConfigured()` | Exposes `cloudName` env var |
| `GET /api/admin-realtime-stream` | `2514–2552` | `resolveAdminSession(token)` | N/A (SSE) | Any admin | SSE stream | Accepts `?token=` query param (contradicts `line 968`) |
| `GET /api/admin-push/vapid-public-key` | `2566–2576` | `resolveAdminSession` | N/A | Any admin | `adminPushService` | OK |
| `POST /api/admin-push/subscribe\|unsubscribe\|test\|announce` | `2578–2627` | `resolveAdminSession` | **Missing** | Any admin | `adminPushService` / SSE | No `isAdminCookieAuth` CSRF check; no 1MB size limit |
| `GET /api/staff-ping-stream` | `2631–2682` | `resolveStaffSession` or `resolveAdminSession` | N/A | Staff self-only (`reqStaffId` checked `line 2642`) | `staffTracking.getPendingPings` | Accepts `?token=` query param |
| `GET /api/staff` | `2685–2706` | Optional `resolveAdminSession` | N/A | Public sanitized vs Admin sanitized | `adminService.getStaffList` | Public returns names/codes/capabilities (no PIN/phone) |
| `GET /api/customers` | `2709–2731` | `adminSess \|\| staffSess` (bypassed if `NODE_ENV==='test'`) | N/A | **NO staff scoping** | `adminService.getAllCustomers` | **IDOR/Leak:** Any staff can dump all customer records |
| `GET /api/leads` | `2734–2755` | `adminSess` (bypassed if `NODE_ENV==='test'`) | N/A | Any admin | `adminService.getLeads` | Returns all leads |
| `GET /api/public/homepage-config` | `2758–2765` | None (Public) | N/A | Public | `homepageConfigService` | Intentional public homepage rates/offers |
| `PUT/POST /api/admin/homepage-config` | `2768–2815` | `resolveAdminSession` | **Yes** (`2775`) | Any admin | `homepageConfigService.updateHomepageConfig` | Properly checks cookie CSRF |
| `POST /api/leads`, `/api/public/book` | `2818–2892` | None (Public) | N/A | Public | `adminService.createCustomer` | No rate limiting or CAPTCHA; falls back to `appState` |
| `POST /api/careers/apply` | `2895–2926` | None (Public) | N/A | Public | `careerService.submitJobApplication` | 15MB limit; no rate limiting |
| `GET /api/admin/job-applications` | `2929–2939` | `adminSess` (bypassed if `NODE_ENV==='test'`) | N/A | Any admin | `careerService.getJobApplications` | OK |
| `POST /api/indic/transliterate`, `/transliterate-customer` | `2942–3010` | **None (Public)** | N/A | Unauthenticated | `indicTransliterateService` | **Abuse risk:** Public unauthenticated proxy to Google Input Tools |
| `GET /api/staff-sequence` | `3013–3047` | `resolveAdminSession` | N/A | Any admin | `adminService.getStaffSequence` | OK |
| `GET /api/staff-data` | `3050–3152` | `staffSess \|\| adminSess` | N/A | Staff self-check (`3071`) | `staffPortalService.getStaffData` | Rejects cross-staff `?staffId=` (`403`) |
| `GET /uploads/*` | `2494–2510` | **None (Public)** | N/A | Public | Local disk `uploads/` | **Leak:** Serves staff KYC/bank docs if saved locally |
| `ALL /api/see/*`, `ALL /api/*` | `10476–10489` | N/A | N/A | N/A | 404 JSON | `/api/see/*` returns `FEATURE_REMOVED` |

### 2.2 `POST /api` Dispatcher Summary (160 Handler Blocks / 174 Unique Actions)

Grouped by protection tier (exact line ranges in `server.js`):

1. **Public / Pre-Auth & Logout Actions (5 blocks):** `getAdminCaptcha` (`3183`), `verifyAdminPassword` (`3204`), `logoutAdmin` (`3491`), `verifyStaffPin` (`3521`), `logoutStaff` (`3686`).
2. **Unauthenticated Public / Semi-Public Reads (4 blocks / 5 names):**
   - `getStaffList` (`4035`): optional `resolveAdminSession`; returns public-sanitized list if unauthenticated.
   - `getMapsConfig` (`6954`): **unauthenticated**, returns `GOOGLE_MAPS_API_KEY`.
   - `getServiceCatalog` (`7366`): **unauthenticated** static category metadata.
   - `getPackageCatalog` / `getPackages` (`8164`): **unauthenticated** live package catalog from `repos.catalog.findAllPackages()`.
3. **Removed Legacy Stubs (5 blocks, HTTP `410 FEATURE_REMOVED`):** `getCustomerPackages` (`8176`), `sellCustomerPackage` (`8182`), `redeemPackageEntitlement` (`8188`), `cancelCustomerPackage` (`8194`), `getPackageRedemptionHistory` (`8200`) — all listed in `adminProtectedActions` (`4148-4152`) so unauthenticated calls get `401` first.
4. **Central `adminProtectedActions` Gate (`server.js:4075-4263`, 118 unique actions):**
   - Enforces `resolveAdminSession(token)` AND `X-CSRF-Token` check (unless in `adminReadOnlyActions` set of 37 read actions).
   - **Dead entry:** `toggleCustomerActive` (`line 4123`) has **no handler** in `server.js`.
   - **Notable anomaly:** `backfillHindi` (`line 4189` / `5969`) IS inside `adminProtectedActions` (remediating the earlier audit lead—verify via `server.js:4189`), though `saveCustomer`, `updateCustomer`, `deleteCustomer`, `saveLead`, `updateLead`, `deleteLead`, `convertLead`, `saveStaffMember`, `deleteStaffMember`, `toggleStaffActive`, `resetStaffPin`, `unlockStaff`, `revealStaffPin`, `saveService`, `savePackage`, `saveSolarPricingTier`, `saveAddon`, `deleteService`, `deletePackage`, `deleteSolarPricingTier`, `deleteAddon`, `saveAdminSettings`, `saveCustomerLocation`, `deleteCustomerLocation`, `saveVehicle`, `deleteVehicle`, `saveSolarInstallation`, `deleteSolarInstallation`, `createTempRouteAssignment`, `endTempRouteAssignment`, `generateDccDailyJobs`, `createRoute`–`moveStopInRoute`, `renewCustomerDccSubscription`–`cancelCustomerDccSubscription`, `saveDesignation`, `deleteDesignation` **rely solely on `adminProtectedActions`** without per-handler `resolveAdminSession` checks (meaning they DO receive auth + CSRF protection, except where `adminSess.username` isn't passed to `adminService`, hardcoding `'admin'` at `5972, 6018, 9861, 9874`!).
   - **Unprotected-by-handler but protected-by-gate:** `getServices`, `getSolarPricingTiers`, `getAddons`, `getAdminSettings`, `getCustomerProfile`, `getTempRouteAssignments`, `getDccDailyJobs`, `getBookings`/`getAllBookings`, `getEligiblePackagesForBooking`, `getCustomerServiceJobs`, `getDueConsumables`, `getConsumablesWatchlist`, `getCustomerTimeline`, `getCustomerDccDetails`/`getCustomerDccSubscriptions`, `getAllRoutes`/`getRoutes`, `getRouteDetails`, `getUnassignedDccVehicles`, `getDailyRouteReconciliation`, `getDesignationsList`, `getStaffHierarchy` are all gated by `adminProtectedActions` (`4094-4188`) and marked read-only in `adminReadOnlyActions` (`4204-4235`).
5. **Handlers Outside `adminProtectedActions` with Inline Auth (40+ blocks, NO CSRF check when cookie-authenticated):**
   - **Staff-only (`resolveStaffSession`):** `getStaffAttendanceStatus` (`3855`), `submitStaffCheckIn` (`3872`), `submitStaffCheckOut` (`3898`), `syncCompletions` (`6045`).
   - **Admin-only inline (`resolveAdminSession`, MISSING CSRF!):** `adminResolveMapsUrl` (`3925`), `adminGetAttendanceLocations` (`3941`), `adminSaveAttendanceLocation` (`3957`), `adminDeleteAttendanceLocation` (`3974`), `adminGetStaffAttendance` (`3990`), `adminUpdateAttendanceStatus` (`4011`), `getStaffTrackingSummary`/`getStaffTrackingData` (`6759`), `pingStaffLocation`/`requestStaffLocationPing` (`6829`), `acknowledgeTrackingAlert` (`6963`), `getStaffTrackingEvents` (`6988`), `getFinanceBootstrap` (`8800`), `saveBusinessUnit` (`8825`), `saveReceivingAccount` (`8852`), `getPayments` (`8878`), `getPaymentDetails` (`8906`), `verifyStaffPayment` (`8963`), `allocatePayment` (`8986`), `reversePaymentAllocation` (`9009`), `correctOrReversePayment` (`9027`). *(Note: `getAuditLogs`, `getDailyCleanReports`, `updateDailyCleanReportStatus`, `deleteDailyCleanReport`, `assignSpecialJob`, `getDashboardSummary`, `getSpecialJobs`, `reassignSpecialJob`, `assignDailyCleanCustomer`, `unassignDailyCleanCustomer`, `getDailyCleanAssignments`, `assignCustomerService`, `stopCustomerService`, `verifySpecialJob`, `updateBooking`, `createBooking`, `getBookingCancellationPreview`, `cancelAndSettleBooking`, `createServiceJob`, `createServiceBooking`, `rescheduleServiceJob`, `bulkScheduleConsumables`, `deleteSpecialJob` are in `adminProtectedActions` AND also check `resolveAdminSession` inline, so they DO get CSRF protection.)*
   - **Dual Staff-or-Admin inline (`resolveStaffSession` + `resolveAdminSession`):** `getStaffData` (`3700`), `getStaffServiceHistory` (`3816`), `recordDailyCleanWithPhoto` (`6109`), `recordStaffHeartbeat`/`recordStaffLocationHeartbeat` (`6683`), `getStaffMovementHistory` (`6788`), `respondToLocationPing`/`respondStaffLocationPing` (`6869`), `getPendingStaffPings`/`checkStaffLocationPing` (`6913`), `enrollSpecialJob` (`8075`), `recordPayment` (`8935`), `failServiceJob`/`failServiceBooking`/`failSpecialJob` (`9351`), `getStaffRouteView` (`9756`), `getStaffRouteWorklist` (`9793`), `startSpecialJob` (`9896`), `uploadSpecialJobProofPhotos` (`10022`), `completeSpecialJob`/`completeServiceBooking` (`10083`), `cancelSpecialJob` (`10325` — note `cancelBooking` alias at `8759` is in `adminProtectedActions` so Staff cannot call `cancelBooking`).

---

## 3. Frontend-to-API-to-Service-to-Repository Mapping (Active Callers)

- **Admin V2 (`public/admin-v2/js/*.js` via `v2-api.js` `POST /api` + `X-CSRF-Token`):**
  - `v2-auth.js` → `verifyAdminSession`, `getAdminCaptcha`, `verifyAdminPassword`, `logoutAdmin`.
  - `v2-dashboard.js` → `getDashboardSummary`.
  - `v2-leads.js` → `getLeads`, `saveLead`, `updateLead`, `updateLeadStage`, `addLeadNote`, `convertLead`, `deleteLead`, `lookupPhoneMatch`, `getServices`, `getPackages`, `getStaffList`.
  - `v2-customers.js` → `getAllCustomers`, `getCustomerProfile`, `saveCustomer`, `updateCustomer`, `deleteCustomer`, `saveCustomerLocation`, `deleteCustomerLocation`, `saveSolarInstallation`, `deleteSolarInstallation`, `getBookings`, `getCustomerServiceJobs`, `getCustomerTimeline`, `stopCustomerService`, `getPackages`, `getAllRoutes`, `getStaffList`, `lookupPhoneMatch`.
  - `v2-bookings.js` → `getBookings`/`getAllBookings`, `createServiceBooking`, `updateBooking`, `getBookingCancellationPreview`, `cancelAndSettleBooking`, `cancelBooking`, `rescheduleServiceJob`, `failServiceJob`, `reassignSpecialJob`, `verifySpecialJob`, `getDueConsumables`, `bulkScheduleConsumables`, `getSpecialJobs`, `getCustomerProfile`, `saveVehicle`, `saveSolarInstallation`, `getServices`, `getPackages`, `getAddons`, `getSolarPricingTiers`, `getAllRoutes`, `getStaffList`.
  - `v2-see-services.js` / `v2-see-packages.js` / `v2-see-addons.js` → `getServices`/`saveService`/`deleteService`, `getPackages`/`savePackage`, `getAddons`/`saveAddon`/`deleteAddon`. *(Note: `deletePackage` has no UI caller detected in `v2-see-packages.js`; `v2-hybrid-packages.js` is not loaded by `index.html`.)*
  - `v2-clean-reports.js` → `getDailyCleanReports`, `updateDailyCleanReportStatus`, `deleteDailyCleanReport`.
  - `v2-special-jobs.js` → `getSpecialJobs`, `startSpecialJob`, `completeSpecialJob`, `failServiceJob`, `verifySpecialJob`, `getCustomerServiceJobs`, `getAllCustomers`, `getAllRoutes`, `getStaffList`.
  - `v2-assign-jobs.js` → `getDailyCleanAssignments`, `assignDailyCleanCustomer`, `unassignDailyCleanCustomer`, `saveCustomerLocation`, `getSpecialJobs`, `getStaffList`.
  - `v2-sequence.js` → `getAllRoutes`, `getRouteDetails`, `createRoute`, `updateRoute`, `deleteRoute`, `assignStaffToRoute`, `unassignStaffFromRoute`, `addStopToRoute`, `removeStopFromRoute`, `reorderRouteStops`, `moveStopBetweenRoutes`, `getUnassignedDccVehicles`, `getStaffList`.
  - `v2-staff.js` → `getStaffList`, `saveStaffMember`, `deleteStaffMember`, `toggleStaffActive`, `resetStaffPin`, `unlockStaff`, `revealStaffPin`, `getDesignationsList`, `assignDailyCleanCustomer`, `assignStaffToRoute`, `getDailyCleanAssignments`, `getDailyCleanReports`, `getSpecialJobs`, `getAllRoutes`, `getAllCustomers`.
  - `v2-staff-attendance.js` → `adminGetStaffAttendance`, `adminUpdateAttendanceStatus`, `adminGetAttendanceLocations`, `adminSaveAttendanceLocation`, `adminDeleteAttendanceLocation`, `adminResolveMapsUrl`, `getStaffList`.
  - `v2-track-staff.js` → `getStaffTrackingSummary`, `getStaffMovementHistory`, `pingStaffLocation`, `acknowledgeTrackingAlert`, `getMapsConfig`.
  - `v2-payments.js` → `getFinanceBootstrap`, `getPayments`, `getPaymentDetails`, `recordPayment`, `verifyStaffPayment`, `allocatePayment`, `reversePaymentAllocation`, `correctOrReversePayment`, `getAllCustomers`, `getBookings`.
  - `v2-security.js` → `getAdminSecurityOverview`, `renameAdminDevice`, `revokeAdminDevice`, `revokeOtherAdminDevices`, `logoutAdminSession`, `logoutOtherAdminSessions`, `logoutAllAdminSessions`.
  - `v2-notifications.js` & `v2-search.js` → `/api/admin-realtime-stream` (SSE), `/api/admin-push/*`, and read feeds (`getAuditLogs`, `getStaffTrackingSummary`, `getUnassignedDccVehicles`, etc.).
- *(Note: The Service-to-Repository leg for core transactional flows is traced in Sections 9–13; line-by-line service/repository mapping for every remaining read action was not enumerated individually.)*
- **Staff Portal (`public/js/staff-portal.js` & `staff-attendance.js`):**
  - `verifyStaffPin`, `logoutStaff`, `getStaffData`, `getStaffAttendanceStatus`, `submitStaffCheckIn`, `submitStaffCheckOut`, `enrollSpecialJob`, `startSpecialJob`, `completeSpecialJob`, `failServiceJob`, `recordDailyCleanWithPhoto`, `respondToLocationPing`, `getPendingStaffPings`, `recordStaffHeartbeat`. *(Note: `staff-portal.js` sends `Authorization: Bearer` without CSRF, which is safe because it does not use session cookies.)*
- **Public Pages (`home.js`, `careers.js`):** `GET /api/public/homepage-config`, `POST /api/leads`, `POST /api/careers/apply`.
- **Unreferenced Backend Actions (No active Admin V2 / Staff JS caller found):** `createBooking`, `createServiceJob`, `deleteSpecialJob`, `cancelSpecialJob`, `uploadSpecialJobProofPhotos`, `syncCompletions`, `getStaffServiceHistory`, `getStaffRouteView`, `getStaffRouteWorklist`, `getDailyRouteReconciliation`, `saveBusinessUnit`, `saveReceivingAccount`, `saveSolarPricingTier`, `deleteSolarPricingTier`, `getAdminSettings`, `saveAdminSettings`, `backfillHindi`, `cleanAndSyncStaff`, `getStaffSequence`/`saveStaffSequence`/`resetStaffSequence`, `createTempRouteAssignment`/`endTempRouteAssignment`/`getTempRouteAssignments`, `generateDccDailyJobs`/`getDccDailyJobs`, `saveDesignation`/`deleteDesignation`/`getStaffHierarchy`, `setRouteStatus`, `moveStopInRoute`, `getConsumablesWatchlist`, `renewCustomerDccSubscription`/`stopCustomerDccSubscription`/`cancelCustomerDccSubscription`, and the 5 `410` package stubs.

---

## 4. Authentication Architecture

1. **Admin Authentication (`authService.js:114-228`, `adminSecurityService.js`, `server.js:3204-3488`):**
   - Passwords hashed with `crypto.scryptSync` (`N=16384, r=8, p=1`), tokens prefixed `adm_` + 32 random bytes, SHA-256 hashed in `auth_sessions` (12h absolute TTL default, 30m idle timeout default).
   - Dual cookie (`cwp_adm_sess` `HttpOnly; SameSite=Lax`) + CSRF cookie (`cwp_csrf` readable by JS) + optional Trusted Device cookie (`cwp_adm_dev`, 30d).
   - **Critical Auth Flaws Found:**
     - **Auto-Superadmin Provisioning (`authService.js:173-185`):** Any unknown `username` combined with `ADMIN_PASSWORD` creates a new `superadmin` row in `admin_users`!
     - **Deactivated Admin Bypass (`server.js:3421-3441`):** If `authService.loginAdmin` rejects an inactive `admin_users` row, execution falls through to `verifyAdminPasswordNode(inputPass)` (`line 3421`) and issues a `superadmin` session.
     - **In-memory Rate Limiter & CAPTCHA (`adminSecurityService.js:163-167`):** Stored in process-local `Map`s (reset on container restart, bypassed across multiple workers/replicas).
2. **Staff Authentication (`authService.js:233-362`, `staffAuthRepo.js`):**
   - 4–6 digit PINs verified with `verifyPin` (`scrypt:` primary, auto-upgraded from `sha256:` or plaintext legacy PINs at `lines 303–308`).
   - **Plaintext PIN Persistence (`staffAuthRepo.js:34,40`):** `staff_auth.display_pin` stores the cleartext PIN in PostgreSQL so `revealStaffPin` (`server.js:4869-4877`) can read it back—plus hardcoded fallback `'123456'` / `'654321'` for `STF01` / `STF02`.
   - **Single-Device Session Shield (`authService.js:313-329`):** Blocks concurrent login from a second `deviceId`; 30-day sliding TTL (`STAFF_SESSION_TTL_MS`).
   - **Rate Limiting:** Persistent DB lockout in `staff_auth` (5 failed attempts → 5-minute `locked_until`), unlike admin's in-memory limiter.

---

## 5. Authorization & Permission Matrix

| Capability / Role | Actual Enforcement in `server.js` & Services | Gap vs Source of Truth v1.2 |
|---|---|---|
| **Admin RBAC (`superadmin` vs manager/supervisor/finance)** | **Virtually absent.** `adminProtectedActions` and `resolveAdminSession` treat **all** valid admin sessions equally (`superadmin`, `city_manager`, `finance_admin`, etc. have identical access to security, delete, payroll/staff, catalogue, and bookings). | **High:** No capability/role middleware; least privilege (§1.2, §17) not enforced. |
| **Business-Unit / City Scope** | Checked **only** in 7 Phase 1A finance handlers (`getFinanceBootstrap`, `getPayments`, `getPaymentDetails`, `recordPayment`, `verifyStaffPayment`, `allocatePayment`, `correctOrReversePayment`) via `paymentsRepo.checkAdminBusinessUnitAccess`. **Missing** on `saveBusinessUnit`, `saveReceivingAccount`, `reversePaymentAllocation` (`9009`), and all CRM/catalogue/booking/staff/route/job endpoints. | **High:** Env-password superadmin sessions bypass BU checks (`paymentsRepo.js:165-167`); zero city isolation on operations. |
| **Staff Role & Capabilities** | Enforced on `recordDailyCleanWithPhoto` (`staffCapabilityService.isDccEligible`, `line 6199`), `bookingService` assignment, and `completeSpecialJob` manual override (`line 10175`). **Bypassed** in `offlineSyncService.processCompletionBatch` (`lines 79–98`)! | **Critical:** Staff capability check bypassed via offline batch sync. |

---

## 6. Staff IDOR & Resource Ownership Analysis

| Resource / Action | Ownership Check Present? | Verified Finding |
|---|---|---|
| `GET /api/staff-data` & `getStaffData` (`3071, 3736`) | **Yes** | Staff cannot pass another `staffId`; forced to session `staffCode`/`staffId`. |
| `getStaffServiceHistory` (`3828`) | **Yes** | Rejects mismatched `payload.staffId` (`403`). |
| `getStaffAttendanceStatus`, `submitStaffCheckIn`, `submitStaffCheckOut` (`3862, 3879, 3905`) | **Yes** | Ignores payload `staffId`, uses `staffSess` directly. |
| `recordDailyCleanWithPhoto` (`6127-6135, 6223-6241`) | **Yes (Partial)** | Checks `payload.staffId`, `isDccEligible`, and route/temp-cover assignment **only if `existingDaily \|\| activeStop` exists** (`line 6237`). If a vehicle has **no** active route stop and no pre-generated `dcc_daily_jobs` row, `authorized` check at `6237` is skipped (`(existingDaily || activeStop)` is false)! |
| `syncCompletions` (`6045` → `offlineSyncService.js`) | **NO (CRITICAL IDOR)** | Checks `assigned_staff_id` for `item.jobId` (`line 42`), **but performs ZERO ownership or `can_dcc` capability check for `item.vehicleId` DCC completions (`lines 79–98`)!** Any staff can mark any customer's car cleaned! |
| `GET /api/customers` (`2709-2731`) | **NO (CRITICAL IDOR)** | Allows **any** `staffSess` to fetch **all** customers (`adminService.getAllCustomers()`). |
| `respondToLocationPing` (`6869-6900`) | **NO (IDOR)** | Checks `payload.staffId` if supplied (`6882`), **but never verifies `payload.pingId` belongs to `staffSess.staffId`**. |
| `enrollSpecialJob` (`8093`), `startSpecialJob` (`9918`), `uploadSpecialJobProofPhotos` (`10043`), `completeSpecialJob` (`10105`), `failServiceJob` (`9351`), `cancelSpecialJob` (`10347`) | **Yes** | All check `String(job.assigned_staff_id) !== String(staffSess.staffId)` → `403`. |
| `getStaffRouteView` (`9773`), `getStaffRouteWorklist` (`9810`) | **Yes** | Compares `requestedStaff` against `staffSess.staffCode` / `staffSess.staffId` → `403`. |
| `recordStaffHeartbeat` (`6696`), `getStaffMovementHistory` (`6801`), `getPendingStaffPings` (`6926`) | **Yes** | Rejects mismatched `payload.staffId` → `403`. |
| `GET /uploads/:filename` (`2494-2510`) | **NO** | Unauthenticated static download of any local upload (including staff Aadhaar/PAN/passbook if Cloudinary fallback was used). |

---

## 7. City / Business-Unit Isolation Analysis

- Only 7 payment read/write endpoints call `paymentsRepo.checkAdminBusinessUnitAccess` (`server.js:8808, 8885, 8918, 8943, 8971, 8994, 9035`).
- `reversePaymentAllocation` (`9009`), `saveBusinessUnit` (`8825`), and `saveReceivingAccount` (`8852`) do **not** call `checkAdminBusinessUnitAccess` at all (so a `finance_admin` scoped to BU-A can reverse an allocation or create/modify accounts in BU-B!).
- All CRM, Lead, Catalogue, Booking, DCC, Solar, Route, Staff, and Attendance endpoints have **zero** city/BU filtering or authorization checks.

---

## 8. Mutation Validation Audit (Input & Price/Status Trust)

- **No central schema validator:** Every endpoint uses ad-hoc `if` checks; unknown payload properties pass through to services/repos.
- **Client-Trusted Pricing & Statuses:**
  - `createBooking` (`server.js:8677`): `const unitPrice = Number(a.unitPrice ?? a.unit_price ?? catalogAddon.price ?? 0);` — **trusts client-supplied add-on price**, allowing ₹0 or arbitrary price overrides on server-created bookings!
  - `createBooking` (`server.js:8663`): Hardcodes `500` / `800` for direct non-solar vehicle service bookings instead of looking up `svc.price_5_seater` / `svc.price_5_plus_seater`!
  - `createBooking` (`server.js:8703`): Accepts `payload.paymentStatus` directly from the client (calling `normalizeBookingPaymentStatus`), allowing a newly created booking to be marked `'paid'` without a `payments` row!
  - `updateBooking` (`server.js:8219-8545` / `bookingsRepo.js:465-472`): Accepts direct `totalAmount` / `paymentStatus` updates bypassing the finance ledger.
- **SQL Parameterization:** Checked across `db/repositories/*.js` and `server.js`/`services/*.js` — queries consistently use `$1, $2` parameterized bindings (no string-interpolated user values into SQL `WHERE` clauses observed).
- **File Upload Validation:** `recordDailyCleanWithPhoto` checks MIME whitelist (`jpeg`, `jpg`, `png`, `webp`) and base64 length (`20MB`). `saveStaffMember` (`lines 5086–5160`), `saveCustomer` (`5702`), `startSpecialJob` (`9935`), `uploadSpecialJobProofPhotos` (`10065`), and `completeSpecialJob` (`10128`) pass `photoObj` straight to `uploadToCloudinary`/`saveLocalUpload` with **no MIME whitelist or magic-byte signature validation** (and `saveLocalUpload` defaults unknown MIME types to `.jpg` while writing arbitrary decoded bytes).

---

## 9. Transaction-Boundary Analysis

- **Dispatcher & Service Boundary:** `server.js` handles auth/dispatch without opening a request-scoped transaction; multi-step writes rely on individual service/repository calls (`db.withTransaction`) or execute autocommit queries sequentially.

### Booking & Job Transaction Boundaries (`bookingService`, `bookingsRepo`, `completeSpecialJob`, `offlineSyncService`)
- **`bookingService.completeJob` (`703-780`):** Wraps `consumeReservedCredit` in `runOptionalInTx` (`SAVEPOINT`, `lines 767–769`), so if consumable deduction throws, the `SAVEPOINT` rolls back and the job **still commits as `completed`** without deducting entitlement!
- **`server.js` `completeSpecialJob` (`10083-10270`):** Does **not** wrap `completeJob` (`10192`) and `consumeReservedCredit` (`10227`) in `db.withTransaction`, swallows errors via `.catch(() => null)`, and never updates `bookings.remaining_count`.
- **`bookingsRepo.createBooking` (`399`) & `updateBooking` (`515`):** Swallows `bookingConsumablesRepo` errors via `.catch(() => null)` inside `execute` (creating `25P02` aborted transaction if inside `withTransaction`, or orphaned bookings without consumables if not).
- **`offlineSyncService.processCompletionBatch` (`45-49`):** Calls `repos.serviceJobs.completeJob` without consuming `booking_consumables`, updating `bookings.remaining_count`, or writing `audit_logs`.
- **Add-ons:** Zero `per_visit` consumption tracking (`booking_addons` is static).
- **Direct Vehicle Pricing & Status (`createBooking`):** Hardcodes `500`/`800` for direct vehicle service prices (`server.js:8663`), trusts client-supplied `unitPrice` on add-ons (`line 8677`), and accepts client `paymentStatus` (`line 8703`).

---

## 10. Booking & Entitlement Integrity Findings

- **Job Completion vs Entitlement Deduction:** `bookingService.completeJob` (`SAVEPOINT`), `completeSpecialJob` (`server.js:10191-10228`), and `offlineSyncService.processCompletionBatch` (`45–49`) can all mark jobs `completed` without deducting `booking_consumables` or updating `bookings.remaining_count`.
- **Booking Creation vs Entitlement Reservation:** `bookingsRepo.createBooking` (`399`) and `updateBooking` (`515`) swallow `bookingConsumablesRepo` errors via `.catch(() => null)`, risking aborted PostgreSQL transactions (`25P02`) or bookings created without reserved consumables.
- **Add-On Consumption:** `per_visit` add-on consumption is not tracked or enforced in `booking_addons`.

---

## 11. Package Mutation & Historical Data Risks (`catalogRepo.savePackage`)
- Triggered by `POST /api { action: 'savePackage' }` (`server.js:7413` → `catalogRepo.js:199-337`).
- Deletes and recreates `package_items` (`line 259`), overwrites prices/validity, and **mutates active `booking_consumables.total_qty` and `bookings.total_count`/`remaining_count`** (`lines 292–331`). No versioning or purchase snapshots exist.

---

## 12. Payment & Cancellation Integrity Findings
- `paymentService` (`recordPayment`, `verifyStaffPayment`, `allocatePayment`, `reverseAllocation`, `correctOrReversePayment`) enforces `db.withTransaction`, `FOR UPDATE`, `idempotency_key`, and immutable triggers (`042`, `044`).
- **Bypass:** `cancelAndSettleBooking` (`server.js:8759` → `bookingService.cancelAndSettleCentralBooking:1637-1779`) directly sets `bookings.total_amount` and `bookings.payment_status = 'paid'` (`prorata_paid` mode) or `0`/`'unpaid'` (`waive`) without writing `payments`, `payment_allocations`, or credit notes.
- **Duplicate `cancelBooking` route (`server.js:8759` vs `10325`):** `cancelBooking` hits `8759` first; if `candidateId` exists in `bookings`, it routes to `cancelAndSettleCentralBooking`; otherwise it falls through to `cancelSpecialJob` (`10325`), which is blocked for Staff because `cancelBooking` is in `adminProtectedActions` (`4111`).
- **`cancelSpecialJob` Audit Bug (`server.js:10409-10416`):** Passes `{ tableName, recordId, oldData, newData }` instead of `{ entityType, entityId, beforeState, afterState }` expected by `auditLogsRepo.logChange`, causing audit log insertion to fail silently into the `catch` block (`line 10417`).

---

## 13. DCC & Solar API Analysis
- **Broken Missed-Job Cron (`server.js:10738`):** `scheduleDCCMissed()` at 23:55 IST checks `if (typeof dccService !== 'undefined' && dccService.markMissedJobs)`, which is **undefined** (`dccService.js:916-930` does not export `markMissedJobs`)—so DCC missed jobs are **never automatically marked**!
- **DCC API Broken on Fresh DB:** `getCustomerDccDetails`, `renewCustomerDccSubscription`, `stopCustomerDccSubscription`, `cancelCustomerDccSubscription` (`server.js:9430-9514`) invoke `dccService`, which references removed repositories (`repos.subscriptions`, `repos.serviceLogs`) and legacy tables.
- **Solar Quote API:** No dedicated `getSolarQuote` endpoint exists; `createBooking` (`8647, 8656`) calls `catalogRepo.calculateSolarQuote({ panelCount, isAmc, visitCount })`, which omits progressive-vs-single policy config, contract-level minimum billing, negotiated fixed overrides, and quote/contract persistence.

---

## 14. Security Risk Register

| ID | Vulnerability / Risk | Severity | Confirmed Evidence |
|---|---|---|---|
| **S-01** | **Cross-vehicle DCC completion IDOR & capability bypass in offline batch sync** | **CRITICAL** | `server.js:6045` → `offlineSyncService.js:79-98` (no `assigned_staff_id` or `isDccEligible` check on `vehicleId` completions) |
| **S-02** | **Staff mass customer PII dump via `GET /api/customers`** | **CRITICAL** | `server.js:2709-2731` (allows any `staffSess` to call `adminService.getAllCustomers()`) |
| **S-03** | **CSRF protection bypassed on 13+ Admin cookie-auth mutations (all finance & attendance admin writes)** | **HIGH** | `server.js:4251` CSRF check only runs inside `adminProtectedActions`; finance (`8825–9048`), attendance (`3957–4032`), tracking (`6829, 6963`) sit outside |
| **S-04** | **Wildcard `*.railway.app` & substring `localhost` CORS with `Allow-Credentials: true`** | **HIGH** | `server.js:2137-2141` |
| **S-05** | **Auto-provisioning `superadmin` on arbitrary username + deactivated admin bypass via env `ADMIN_PASSWORD` fallback** | **HIGH** | `authService.js:173-185`; `server.js:3421-3441` |
| **S-06** | **Client-supplied `unitPrice` accepted on booking add-ons + `paymentStatus` trusted on `createBooking`** | **HIGH** | `server.js:8677, 8703` |
| **S-07** | **Zero RBAC role/capability differentiation among Admins; BU bypass on `reversePaymentAllocation` & `saveBusinessUnit`/`saveReceivingAccount`** | **HIGH** | `server.js:8825, 8852, 9009`; `paymentsRepo.js:165-167` |
| **S-08** | **Unauthenticated `/uploads/:filename` exposure + missing MIME validation on KYC/bank/job uploads** | **HIGH** | `server.js:311-322, 2494-2510, 5086-5160, 9935, 10065, 10128` |
| **S-09** | **Plaintext `staff_auth.display_pin` storage & hardcoded `STF01`/`STF02` PIN fallbacks** | **HIGH** | `staffAuthRepo.js:34,40`; `server.js:4869-4877` |
| **S-10** | **`respondToLocationPing` IDOR (`pingId` not verified against `staffSess`)** | **MEDIUM** | `server.js:6869-6900` |
| **S-11** | **Unauthenticated `getMapsConfig` (exposes `GOOGLE_MAPS_API_KEY`) & `/api/indic/transliterate*` proxy** | **MEDIUM** | `server.js:2942-3010, 6954-6959` |
| **S-12** | **Tokens accepted via `?token=` URL query string on SSE streams (`/api/admin-realtime-stream`, `/api/staff-ping-stream`)** | **MEDIUM** | `server.js:2520, 2633` |
| **S-13** | **In-memory admin rate-limiter / CAPTCHA state lost on restart & not shared across replicas** | **MEDIUM** | `adminSecurityService.js:163-167` |
| **S-14** | **`recordDailyCleanWithPhoto` skips route ownership check if neither `existingDaily` nor `activeStop` exists** | **MEDIUM** | `server.js:6237` |

---

## 15. Error Handling & Observability Findings

- **Inconsistent Error Envelopes:** Mix of `{ success: false, error }`, `{ error }` (HTTP 401/500 in `/api/staff-data` `3150`, `/api/see/` `10478`), and silent `200` empty arrays (`getPackages` `line 8170` returns `200 { catalog: [], packages: [] }` on DB error!).
- **Silent Exception Swallowing:**
  - `bookingsRepo.createBooking:399` & `updateBooking:515` (`.catch(() => null)` on consumables).
  - `server.js:10227` (`.catch(() => null)` on `consumeReservedCredit`).
  - `server.js:10417` (catches `cancelSpecialJob` broken `auditLogs.logChange` call and proceeds with `200`).
  - `bookingService.completeJob:767` (`runOptionalInTx` `SAVEPOINT` swallows deduction error).
  - `GET /api/customers` (`2722`) & `GET /api/leads` (`2746`) catch Neon DB errors and silently serve stale `appState` fallback!
- **No Request / Correlation IDs:** Incoming requests do not generate or propagate a `correlation_id` / `request_id` across logs, transactions, or `audit_logs`.
- **Hardcoded Actor `'admin'`:** Many handlers inside `adminProtectedActions` (`5972, 6018, 7025, 7168, 7219, 7256, 7318, 7348, 9861, 9874`) ignore `adminSess.username` and log `'admin'` literally.
- **Background Scheduler Visibility:** `server.js:10700-10763` logs only to `console.log`/`console.error` with no persistent job-run table, dead-letter visibility, or alerting, and `scheduleDCCMissed` silently no-ops because `dccService.markMissedJobs` is undefined.

---

## 16. Requirement-by-Requirement Gap Matrix (API, Auth & Security)

| SOT Ref | Requirement | Classification | Evidence | Recommended Phase |
|---|---|---|---|---|
| **§1.2 / §12.3** | Canonical validated domain APIs, consistent errors, correlation IDs | **PARTIALLY IMPLEMENTED** | Monolithic 160-block `POST /api` dispatcher; mixed envelopes; no schema validator or correlation IDs | Phase 1 |
| **§12.6 / §17** | Admin & Staff session security, RBAC, least privilege, IDOR & CSRF protection | **IMPLEMENTED BUT UNSAFE** | Strong scrypt/cookie primitives, **but** S-01..S-14 (staff sync IDOR, `/api/customers` leak, CSRF gap on finance/attendance, wildcard Railway CORS, auto-superadmin provisioning, plaintext `display_pin`) | Phase 1 |
| **§2.2 / §12.6** | Backend city/zone/BU isolation | **PARTIALLY IMPLEMENTED** | Checked on 7 payment actions; missing on `reversePaymentAllocation`, `saveBusinessUnit`, `saveReceivingAccount`, and all non-finance endpoints | Phase 1–2 |
| **§12.7 / §17** | Secure file upload/download & private staff KYC storage | **IMPLEMENTED BUT UNSAFE** | `/uploads/` unauthenticated; missing MIME/signature check on KYC & special-job uploads | Phase 1 |
| **§12.5 / §5.3–5.4** | Transactional completion + entitlement deduction + add-ons | **IMPLEMENTED BUT DEFECTIVE** | `completeJob`, `completeSpecialJob`, `offlineSyncService`, `createBooking` swallow/skip entitlement updates; add-ons untracked | Phase 3–4 |
| **§5.2** | Package immutability via API | **IMPLEMENTED BUT UNSAFE** | `savePackage` (`server.js:7413` → `catalogRepo.js:244`) mutates active entitlements | Phase 3 |
| **§6** | Server-authoritative solar quote APIs | **PARTIALLY IMPLEMENTED** | Only internal `calculateSolarQuote` inside `createBooking`; no quote API, progressive rule, or contract snapshot | Phase 3 & 6 |
| **§7.4 / §18** | Reliable observable DCC schedulers | **IMPLEMENTED BUT DEFECTIVE** | `dccService.markMissedJobs` undefined (`10738`); console-only logging | Phase 1 & 5 |
| **§9.1–9.5** | Authoritative payment/invoice/cancellation APIs | **PARTIALLY IMPLEMENTED** | Phase 1A payment APIs strong (minus CSRF/BU gaps); `cancelAndSettleBooking` bypasses ledger; no invoice APIs | Phase 8 |

---

## 17. Recommended Remediation Sequence

1. **Immediate Security & Safety Hardening (Phase 1 — Priority 0):**
   - Enforce `offlineSyncService` route-ownership & `isDccEligible` checks on `vehicleId` completions (`S-01`).
   - Restrict `GET /api/customers` to `adminSess` only (or staff-scoped subset) (`S-02`).
   - Move CSRF verification to **all** cookie-authenticated state-changing POST/PUT/DELETE routes globally rather than inside `adminProtectedActions` (`S-03`).
   - Restrict CORS origin allowlist to exact configured domain(s) (`S-04`).
   - Remove auto-superadmin provisioning on arbitrary usernames and remove `verifyAdminPasswordNode` fallback bypass for deactivated DB admins (`S-05`).
   - Lock down `/uploads/` behind session auth (and private storage for staff KYC), validate MIME/magic bytes on all uploads, remove `display_pin` plaintext storage & hardcoded `STF01`/`STF02` PINs, enforce `pingId` ownership (`S-08`, `S-09`, `S-10`), remove `?token=` on SSE (`S-12`), and gate `getMapsConfig` & `/api/indic/transliterate*` (`S-11`).
2. **Backend Contract, Validation & Transaction Hardening (Phase 1 & 3–5):**
   - Decompose `server.js` dispatcher into domain routers with centralized schema validation, uniform error envelopes, `request_id`/`correlation_id`, and `adminSess.username` attribution.
   - Fix `createBooking` server-authoritative pricing (`addons` `unitPrice`, non-hardcoded service prices, server-derived `payment_status`), fix `completeSpecialJob` / `completeJob` / `offlineSyncService` transaction + entitlement coupling, fix `cancelSpecialJob` `auditLogs.logChange` args, remove dead `toggleCustomerActive` / duplicate `cancelBooking`, and repair `dccService.markMissedJobs`.
3. **RBAC & Multi-City Enforcement (Phase 1–2):** Enforce explicit role/capability matrix and mandatory `city_id`/`business_unit_id` scoping across all domain services.

---

## 18. Recommended Task 04

**Task 04 — Frontend Architecture, Staff Portal, Domain Workflows & Legacy Retirement Audit:**  
Audit `public/admin-v2/` (including `v2-bookings.js`, `v2-customers.js`, `v2-staff.js`, `v2-staff-attendance.js`, `v2-see-*.js`, `v2-payments.js`, `v2-playground.js`, unlinked `v2-hybrid-packages.js`), the Staff PWA (`Index.html`, `staff-portal.js`, `staff-attendance.js`, `staff-redesign.js`, `sw.js`), and legacy artifacts (`public/js/app.js`, `public/css/style.css`, `scripts/`) against Sections 10, 11, 13.3, and 14.3 of the Source of Truth—identifying UI/API contract mismatches, `prompt()` usage, stale `v2-staff.js` tabs, and exact legacy retirement dependencies.
