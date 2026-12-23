# CWP — Legacy Retirement Implementation Report

**Date:** 2026-12-23  
**Environment:** DB-DEV (`ep-weathered-frost-bi6gwflo`) — Production untouched / offline  
**Git Safety:** Zero `git commit`, `git push`, `git tag`, `git reset`, or `git restore` executed. Existing uncommitted frontend changes were preserved and built upon.

---

## 1. Modules Created

| File | Purpose |
|---|---|
| `services/dccSchedulerService.js` | Single authoritative background scheduler service for daily DCC renewal/job generation cycle (with PostgreSQL advisory lock), nightly missed-job sweep, and hourly auto-verification of expired service jobs. |
| `migrations/082_canonical_service_categories.sql` | Idempotent forward migration normalizing legacy `daily_cleaning` / `daily_car_cleaning` → canonical `'dcc'`, backfilling `service_category_id`, `service_model`, `asset_type`, and aligning `services.status` and `packages.status` with `is_active`. |
| `tests/test_package_engine_and_legacy_retirement.js` | Automated regression suite covering legacy retirement assertions, full Service & Package CRUD, DCC vs non-DCC validation, draft→publish→archive lifecycle, entitlement idempotency/consume/reverse, DCC anniversary arithmetic, D-17/D-18 guards, and UI rule assertions. |

---

## 2. Files Modified

| File | Summary of Changes |
|---|---|
| `server.js` | Removed **~474 lines** of dead legacy code & unused imports (`parseCSV`, `normalizeBookingPaymentStatus`, `processVehiclePhotos`, `getCanonicalEntitlementsRepo`, `clearAllRateLimitsForIdentifier`, `recordMatchesAdminScope`, `filterRecordsByAdminScope`, `isRecordOutsideAdminScope`, `computePunchLocationMetrics`, `extractAuthToken`, `isAdminCookieAuth`, `lastSyncTimestamp`, `liveCustomersCache`, `liveCustomersCacheExpiry`, `getCombinedCustomerRecords`, `fetchLeads`, `_indexTemplateCache`, `_indexTemplateMtime`, `getCachedIndexTemplate`, `enrichJobForApi`, `AUTH_BRIDGE_ACTIONS`, `GET /api/cloudinary-status`, and 7 unused service imports). Delegated scheduler jobs to `services/dccSchedulerService.js`. Updated `GET /api/customers` non-DB fallback from stub `[]` to explicit `503`. |
| `services/adminService.js` | Removed dead `to_regclass('public.hybrid_packages')` query block (`hybrid_packages` dropped in Migration `076`) and updated stale `subscription_vehicles` comment to reference canonical `route_stops` / `contracts`. |
| `db/repositories/catalogRepo.js` | Added canonical category normalization (`canonicalizeServiceCategory`, `SERVICE_CATEGORY_METADATA`, `DCC_ALLOWED_FREQUENCIES`, `NON_DCC_ALLOWED_FREQUENCIES`, `PACKAGE_STATUSES`). Fixed `saveService()` to keep `category`, `service_category_id`, `service_model`, `asset_type`, `status`, and `is_active` synchronized with explicit `$10::boolean` PG typing. Rewrote `savePackage()` validation to: fix broken `arguments[0]?.addons` closure bug; reject empty, duplicate, missing, or inactive services; reject invalid DCC vs non-DCC frequency combinations with HTTP `400`; validate `quantity`, `durationMonths`, `validityDays`, and mandatory 5/5+ seater car pricing; sync `packages.status`, `package_items`, and `package_versions.included_services_json` atomically; fix PG parameter type deduction (`$8::varchar`). Exported `hydratePackages()` for canonical loading. |
| `routes/v1/catalogueRouter.js` | Updated `GET /api/v1/catalogue/packages` to hydrate `items`, `includes_dcc`, `includes_solar`, `includes_car`, and `versions` via `catalogRepo.hydratePackages()`, and honor `?includeInactive=true`. Updated `GET /api/v1/catalogue/services` to canonicalize categories. Updated `POST /api/v1/catalogue/packages/:versionId/publish` to sync parent `packages.status = 'active', is_active = TRUE`. Updated `POST /api/v1/catalogue/:kind/:id/archive` to set `status = 'retired'`. Added explicit `404` return on `packages/upsert` when target ID does not exist. |
| `admin-react/src/modules/PricingPackagesPage.jsx` | Queries `?includeInactive=true` so draft, active, and retired packages are all visible. Eliminated ALL auto-preselection (`New Package`, `Add Service`, `Edit Package` empty fallback, `New Draft Version`). Enabled removal of **all rows including the final row** with a clear empty state. Added comprehensive inline pre-save validation (`pkgFormError`). Added `Draft` / `Active` / `Retired` lifecycle selector. Switched Retire action to canonical `POST /api/v1/catalogue/packages/:id/archive`. |
| `admin-react/src/modules/CataloguePage.jsx` | Removed auto-preselection of first service/add-on in version draft modals; added `['packages']` cache invalidation when saving or retiring services. |

---

## 3. APIs & Dead Code Retired

- **`GET /api/cloudinary-status`** — Removed (zero callers).
- **Dead `hybrid_packages` query** in `services/adminService.js` — Removed.
- **Duplicate `computePunchLocationMetrics`** in `server.js` — Consolidated into `services/dccExecutionService.js`.
- **Inline scheduler logic** in `server.js` — Consolidated into `services/dccSchedulerService.js`.
- **21 dead functions/constants + 7 unused imports** in `server.js` — Removed.

---

## 4. Remaining Exceptions (Documented with Removal Plan)

| Exception | Reason Retained | Removal Plan |
|---|---|---|
| Legacy read/compat routes in `server.js` (`GET /api/staff`, `/api/customers`, `/api/leads`, `/api/staff-data`, `/api/staff-ping-stream`, `POST /api/public/book`, `/api/admin-push/*`, `/api/admin/homepage-config`, `/api/admin/job-applications`, `/api/indic/transliterate*`) | Referenced by existing security/e2e test suites (zero callers in React portals). | Migrate test suites to `/api/v1/*`, then remove routes from `server.js`. |
| In-memory Phase 3–6 engines (`*Engine` / `createDccContractService` / `createSolarAmcService`) | Used strictly as unit-test harnesses when `deps.*Engine` is injected (`!usePg`). Zero live PostgreSQL traffic uses them. | Retain as test doubles or move under `tests/helpers/` in a dedicated test-refactor PR. |
| `services/dccCutoverService.js` | Guarded read-only dry-run endpoint for D-06 (`ContractsPage.jsx`). | Remove once D-06 cutover is formally closed by owner. |
| Root `Index.html` & `sw.js` | Static root files no longer routed by `server.js` (safe to remove after confirming no external bookmarks/SW caches require `sw.js`). | Delete after owner sign-off. |
| `server.js` helper exports (`hashPin`, `verifyPin`, `createAdminSession`, etc.) | Imported by 132 tests and 3 auth/security services. | Extract into `services/authCrypto.js` / `services/sessionStore.js` in a dedicated refactor. |
