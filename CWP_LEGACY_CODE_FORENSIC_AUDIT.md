# CWP — Legacy Code Forensic Audit

**Audit Date:** 2026-12-23  
**Repository:** `d:\cwp customer data app`  
**Authoritative Baseline:** `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` (v1.2), `CWP_B9_1_MASTER_OWNER_DECISION_REGISTER.md`, `AGENTS.md`  
**DB-DEV Host Verified:** `ep-weathered-frost-bi6gwflo-pooler.c-5.ap-southeast-1.aws.neon.tech` (Production `.env.prod*` strictly untouched)

---

## 1. Classification Legend

| Classification | Meaning |
|---|---|
| `ACTIVE CANONICAL` | Authoritative runtime implementation serving active React portals, `/api/v1/*`, or canonical background jobs. |
| `LEGACY — SAFE TO DELETE` | Dead/unreferenced code with zero runtime callers and superseded by canonical implementation. |
| `DUPLICATE — CONSOLIDATE` | Parallel or overlapping implementation where one authoritative owner must be designated. |
| `COMPATIBILITY DEPENDENCY — MIGRATE FIRST` | Retained temporarily because an active caller (public homepage, React SSE, KYC stream, or automated regression test) depends on it. |
| `UNKNOWN — INVESTIGATE` | Insufficient evidence for safe removal without owner decision. |

---

## 2. Backend Forensic Inventory

### 2.1 `server.js` (Bootstrap & HTTP Layer)

| Symbol / Route | Classification | Evidence & Dependency Analysis | Action Taken |
|---|---|---|---|
| `parseCSV()` | `LEGACY — SAFE TO DELETE` | 0 occurrences anywhere outside definition. | **Deleted** |
| `normalizeBookingPaymentStatus()` | `LEGACY — SAFE TO DELETE` | 0 occurrences outside definition. | **Deleted** |
| `processVehiclePhotos()` | `LEGACY — SAFE TO DELETE` | 0 occurrences outside definition; replaced by `mediaUploadService`. | **Deleted** |
| `getCanonicalEntitlementsRepo()` | `LEGACY — SAFE TO DELETE` | 0 occurrences outside definition. | **Deleted** |
| `clearAllRateLimitsForIdentifier()` | `LEGACY — SAFE TO DELETE` | 0 occurrences outside definition. | **Deleted** |
| `recordMatchesAdminScope()` / `filterRecordsByAdminScope()` / `isRecordOutsideAdminScope()` | `LEGACY — SAFE TO DELETE` | Replaced by `services/orgScopeService.js`. | **Deleted** |
| `computePunchLocationMetrics()` | `DUPLICATE — CONSOLIDATE` | Duplicate of `services/dccExecutionService.js:computePunchLocationMetrics`; 0 callers in `server.js`. | **Deleted from `server.js`** |
| `extractAuthToken()` / `isAdminCookieAuth()` | `LEGACY — SAFE TO DELETE` | Replaced by `services/securityPolicyService.js`; 0 callers in `server.js`. | **Deleted** |
| `lastSyncTimestamp`, `liveCustomersCache`, `liveCustomersCacheExpiry` | `LEGACY — SAFE TO DELETE` | Write-only dead cache variables. | **Deleted** |
| `getCombinedCustomerRecords()` | `LEGACY — SAFE TO DELETE` | Stub returning `[]`; replaced by fail-closed `503` when DB not configured. | **Deleted** |
| `fetchLeads()` | `LEGACY — SAFE TO DELETE` | 0 callers anywhere. | **Deleted** |
| `_indexTemplateCache`, `_indexTemplateMtime`, `getCachedIndexTemplate()` | `LEGACY — SAFE TO DELETE` | Obsolete `Index.html` template cache; `Index.html` retired from routing. | **Deleted** |
| `enrichJobForApi()` | `LEGACY — SAFE TO DELETE` | 0 callers anywhere. | **Deleted** |
| `AUTH_BRIDGE_ACTIONS` | `LEGACY — SAFE TO DELETE` | Remnant of retired `POST /api` action switch; 0 callers. | **Deleted** |
| `GET /api/cloudinary-status` | `LEGACY — SAFE TO DELETE` | 0 callers in React apps, public site, or tests. | **Deleted** |
| Dead imports in `server.js`: `crmService`, `staffAttendanceService`, `offlineSyncService`, `bookingService`, `paymentService`, `dccEntitlementService`, `routeService` | `LEGACY — SAFE TO DELETE` | Only referenced at `require(...)` line after extracting scheduler & removing legacy routes. | **Deleted** |
| Inline DCC scheduler (`runDailyDccRenewalAndJobCycle`, `runDccMissedSweep`, `runAutoVerifyExpiredJobs`) | `DUPLICATE — CONSOLIDATE` | Business orchestration lived inline in `server.js`. | **Extracted to `services/dccSchedulerService.js`** |
| `GET /api/admin-realtime-stream` | `ACTIVE CANONICAL` | Active SSE stream consumed by `admin-react/src/shell/AdminShell.jsx`. | Retained |
| `GET /api/admin/staff-kyc/:staffId/:docType` | `ACTIVE CANONICAL` | Active private KYC stream consumed by `admin-react/src/modules/StaffPage.jsx`. | Retained |
| `GET /api/public/homepage-config`, `POST /api/leads`, `POST /api/careers/apply` | `ACTIVE CANONICAL` | Active public website endpoints consumed by `public/js/home.js` & `public/js/careers.js`. | Retained |
| `GET /api/staff`, `GET /api/customers`, `GET /api/leads`, `GET /api/staff-data`, `GET /api/staff-ping-stream`, `/api/admin-push/*`, `PUT/POST /api/admin/homepage-config`, `GET /api/admin/job-applications`, `POST /api/indic/transliterate*`, `POST /api/public/book` | `COMPATIBILITY DEPENDENCY — MIGRATE FIRST` | Zero callers in `admin-react/` or `staff-react/`; still referenced by legacy security/e2e test suites (`tests/test_phase1a_security.js`, `tests/test_b8_4_remediation.js`, `tests/e2e_brd/*`). | Retained with D-17 RBAC & auth guards; migrate tests before removal |
| `/api/see/*` | `COMPATIBILITY DEPENDENCY — MIGRATE FIRST` | Explicit `404 FEATURE_REMOVED` tombstone. | Retained |
| `/admin-v2`, `/admin/v2`, `/admin/react`, `/staff/react` | `COMPATIBILITY DEPENDENCY — MIGRATE FIRST` | HTTP `302` redirects to canonical `/admin` and `/staff`. | Retained |
| `server.js` `module.exports` helper exports (`hashPin`, `verifyPin`, `createAdminSession`, `resolveAdminSession`, `resolveStaffSession`, etc.) | `COMPATIBILITY DEPENDENCY — MIGRATE FIRST` | Imported by 132 test files and several services (`authService`, `authSessionService`, `securityPolicyService`). | Retained; future extraction to `services/authCrypto.js` recommended |

### 2.2 `services/` (67 Files Audited)

| Category | Modules | Classification | Notes |
|---|---|---|---|
| **Legacy DB remnants inside `services/adminService.js`** | `to_regclass('public.hybrid_packages')` check (L1337), `subscription_vehicles` comment (L1698) | `LEGACY — SAFE TO DELETE` | `hybrid_packages` and `subscription_vehicles` dropped in Migration `076`. **Removed.** |
| **Cutover Dry-Run Service** | `services/dccCutoverService.js` | `COMPATIBILITY DEPENDENCY — MIGRATE FIRST` | Guards `to_regclass('public.subscriptions')`; called by `ContractsPage.jsx` dry-run modal (`D-06`). Retain read-only until D-06 closes. |
| **Canonical PG Domain Services** | `catalogRepo`, `catalogueEntitlementsPgRepo`, `dccEntitlementService`, `dccExecutionService`, `dccRenewalService`, `dccSchedulerService`, `solarContractLifecycleService`, `bookingService`, `bookingLifecycleService`, `specialJobsService`, `routeService`, `billingEngineService`, `billingSeriesService`, `creditAndRefundService`, `financialLedgerService`, `paymentService`, `payrollEngineService`, `compensationService`, `attendanceShiftService`, `staffAttendanceService`, `staffOperationsService`, `staffPortalService`, `orgScopeService`, `securityPolicyService`, `adminSecurityService`, `authService`, `authSessionService`, `crmService`, `commandCentreService`, `reportsExportService`, `offlineSyncService`, `mediaUploadService`, `mediaSecurityService`, `realtimeEventService`, `adminPushService`, `jobRunnerService`, `outboxService`, `idempotencyService`, `idempotencyPgHelper`, `operationalCalendarService`, `cycleCalendarService`, `geofenceService`, `gstinLookupService`, `documentRenderService`, `bilingualSearchService`, `indicTransliterateService`, `homepageConfigService`, `careerService`, `seoConfig`, `staffCapabilityService`, `workforceMasterService`, `attendanceDayClassifier`, `paymentAllocationIntegrity`, `reconciliationService`, `billingIntegrationService`, `entitlementEligibilityService`, `entitlementHistoryService`, `slotCapacityService` | `ACTIVE CANONICAL` | Live runtime owners backing `/api/v1/*` and PostgreSQL persistence. |
| **In-Memory Phase 3–6 Engines (Test / Fallback Harnesses)** | `catalogueService.createCatalogueEngine`, `entitlementService.createEntitlementEngine`, `unifiedBookingService.createUnifiedBookingEngine`, `dccRecurrenceService.createDccRecurrenceEngine`, `contractService.createContractEngine`, `dccContractService.createDccContractService`, `solarAmcService.createSolarAmcService`, `gstInvoiceService.createGstInvoiceEngine`, `receivablesService.createReceivablesEngine` | `DUPLICATE — CONSOLIDATE` *(non-PG fallback only)* | Used **only** when `deps.*Engine` is injected by Phase 3–7 unit tests (`!usePg`). Live PostgreSQL requests route exclusively to canonical PG services/repos. Note: `catalogueService` pure validators (`validateSolarPackageConfig`, `validateSolarPlanSlabs`, `validateAddonCap`) and `dccRecurrenceService.computeAnniversaryCycleRange` are **active pure helpers**. |

### 2.3 `routes/v1/` (17 Routers)

All 17 files under `routes/v1/` are `ACTIVE CANONICAL` and mounted exclusively through `routes/v1/router.js`:
- `authRouter.js`, `orgRouter.js`, `crmRouter.js`, `catalogueRouter.js`, `bookingsRouter.js`, `contractsRouter.js`, `financeRouter.js`, `billingV23Router.js` (mounted by `financeRouter.js`), `workforceRouter.js`, `payrollRouter.js`, `commandCentreRouter.js`, `notificationsRouter.js`, `geofenceRouter.js`, `opsRouter.js`, `reportsRouter.js`, `apiResponse.js`.

### 2.4 `db/repositories/` (34 Repositories)

All 34 repository files are referenced by `db/repositories/index.js` or active v1 routers/services (`ACTIVE CANONICAL`). No orphaned repository files remain.

### 2.5 `lib/` & `utils/`

| File | Classification | Callers |
|---|---|---|
| `lib/featureFlags.js` | `ACTIVE CANONICAL` | `routes/v1/catalogueRouter.js` |
| `lib/logger.js` | `ACTIVE CANONICAL` | `routes/v1/router.js`, `services/jobRunnerService.js` |
| `lib/requestContext.js` | `ACTIVE CANONICAL` | `server.js`, routers, services |
| `lib/schemaPreflight.js` | `ACTIVE CANONICAL` | `db/index.js` |
| `lib/startupSafety.js` | `ACTIVE CANONICAL` | `server.js` |
| `lib/loadDevTestEnv.js` | `ACTIVE CANONICAL` *(test harness)* | 2 test suites |
| `lib/testDbGuard.js` | `ACTIVE CANONICAL` *(test harness)* | 25 test suites |
| `utils/phoneUtils.js` | `ACTIVE CANONICAL` | `server.js`, `crmRouter.js`, `adminService.js`, `crmService.js`, `customersRepo.js` |

---

## 3. Frontend Forensic Inventory

- **`admin-react/src/`**: 0 unreferenced source files. Every API call targets `/api/v1/*` except two approved non-v1 endpoints:
  - `GET /api/admin/staff-kyc/:staffId/:docType` (`StaffPage.jsx:1458`)
  - `GET /api/admin-realtime-stream` (`AdminShell.jsx:69`)
- **`staff-react/src/`**: 0 unreferenced source files. 100% of API calls target `/api/v1/*`.
- **`public/`**:
  - Active: `public/admin-react/`, `public/staff-react/`, `public/home.html`, `public/js/home.js`, `public/css/home.css`, `public/careers.html`, `public/js/careers.js`, `public/css/careers.css`, `public/css/m3-tokens.css`, `public/fonts/`, `public/images/`, `public/vendor/leaflet/`, `public/videos/`.
  - Retired legacy Vanilla portals (`public/admin-v2/`, `public/js/app.js`, `public/js/staff-portal.js`): **Already absent** from `public/`.
- **Root Legacy Files**:
  - `Index.html` (`LEGACY — SAFE TO DELETE`, 76 KB): No longer routed by `server.js`; left intact on disk pending owner sign-off to delete static root artifacts.
  - `sw.js` (`UNKNOWN — INVESTIGATE`, 9 KB): References `/api/staff-portal/`; superseded by `public/staff-react/sw.js` and `admin-sw.js`.
  - Root `run*.log`, `playwright-run*.log`, `test-server.*.log`: Temporary log files (excluded from architecture).

---

## 4. Database Schema Forensic Audit (DB-DEV)

- **Host:** `ep-weathered-frost-bi6gwflo-pooler.c-5.ap-southeast-1.aws.neon.tech`
- **Public Relations:** `128` (`126` tables + `2` views: `invoices`, `v_payments_effective`)
- **Retired Tables Verified Absent:** `subscriptions`, `subscription_vehicles`, `staff_assignments`, `staff_route_sequences`, `service_logs`, `hybrid_packages` (dropped in Migration `076`).
- **Retired Column Verified Absent:** `customers.merged_into_customer_id` (dropped in Migration `077`).
- **Critical Data Anomaly Found & Repaired (`migrations/082_canonical_service_categories.sql`):**
  - `[TEST] Daily Car Cleaning` (`SVC-DCC`) had legacy `category = 'daily_cleaning'` instead of canonical `'dcc'`, breaking Package Builder DCC detection!
  - `B5C DCC Service ...` rows had `category = NULL`.
  - `B5D_..._DCC_SVC` had `service_category_id = NULL` and `service_model = 'one_time'`.
  - All repaired idempotently by Migration `082` on DB-DEV (`DB_DEV_DATABASE_URL_UNPOOLED`).
- **Critical Catalogue Gap Found & Repaired:**
  - `public.package_items` had `0` rows while `public.packages` had `18` rows and `public.package_versions` had `19` rows with `included_services_json = []` (seeded synthetic test packages).
  - `GET /api/v1/catalogue/packages` did NOT join `package_items` or include `includes_dcc` / `includes_solar` / `includes_car`.
  - Repaired in `routes/v1/catalogueRouter.js` and `db/repositories/catalogRepo.js`.
