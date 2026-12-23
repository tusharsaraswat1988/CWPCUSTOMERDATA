# CWP — B7-C Legacy Retirement Readiness & Execution Plan

**Authority:** `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` (v1.2, Phase 11)  
**Predecessor Gates:** `B7-A` (CLOSED), `B7-B1` (PASS — CLOSED)  
**Execution Order (Owner Priority):** `B7-C` (Legacy Retirement) → `B7-B` (Blank DB-DEV Initialization Rehearsal)  
**Status:** Pre-Execution Audit & Plan Only — **Awaiting Explicit Owner Authorization** (No files, routes, code, or tables deleted)

---

## 1. Runtime Dependency Proof & Workflow Replacement Matrix

### 1.1 Active Entry Points & Callers
- **React Admin (`/admin`, `/admin/*`):** `public/admin-react/index.html` — **0** `POST /api` calls (`test_b7_a_v1_api_migration.js` PASS); all endpoints use `/api/v1/*` with **0** `authBridge`/`opsBridge` delegation (`test_b7_b1_canonical_decoupling.js` PASS).
- **React Staff PWA (`/staff`, `/staff/*`):** `public/staff-react/index.html` — **0** `POST /api` calls; all endpoints use `/api/v1/*` with **0** `opsBridge` delegation.
- **Public Customer Homepage (`/`, `/home`, `/terms`, `/privacy`, `/refund`):** `public/home.html` + `public/js/home.js` — calls `/api/public/homepage-config` and `/api/leads` (**does NOT call `POST /api`**).
- **Public Careers Page (`/careers`, `/career`, `/jobs`, `/job`):** `public/careers.html` + `public/js/careers.js` — calls `/api/careers/apply` (**does NOT call `POST /api`**).
- **Legacy Redirects in `server.js`:** `/admin-v2*`, `/admin/v2*`, `/admin/react*`, `/staff/react*`, `?admin=`, `?staff=` all `302` redirect to `/admin` or `/staff`.

### 1.2 Replacement Workflow Matrix (Every Active Workflow Verified on `/api/v1/*`)
| Workflow Domain | Legacy Path (Retiring) | Canonical Replacement (Verified Active) |
|---|---|---|
| Admin & Staff Auth, CAPTCHA, Devices, Sessions | `POST /api` (`handleSharedAuthAction`) | `/api/v1/auth/*` → `authSessionService.js` + `authService.js` + `adminSecurityService.js` |
| Org, Settings, Audit Logs, Notifications | `POST /api` (`getAdminSettings`, `getAuditLogs`, etc.) | `/api/v1/org/*`, `/api/v1/notifications/*`, `/api/v1/command-centre/*` |
| CRM (Customers, Leads, Vehicles, Solar Sites) | `POST /api` (`saveCustomer`, `getLeads`, etc.) | `/api/v1/crm/*` → `crmService.js` + `adminService.js` (PG) |
| Catalogue, Versioning, Pricing, Solar Slabs, Entitlements | `POST /api` (`getPackages`, `savePackage`, etc.) | `/api/v1/catalogue/*` → `catalogueService.js`, `pricingService.js`, `catalogueEntitlementsPgRepo.js` |
| Bookings, Calendar, Slots, Cancel-and-Settle | `POST /api` (`createBooking`, `updateBooking`, `cancelAndSettleBooking`) | `/api/v1/bookings/*` → `bookingLifecycleService.js`, `bookingService.js`, `bookingCalendarPgRepo.js` |
| Special Jobs (10 Transitions) | `POST /api` (`startSpecialJob` .. `cancelSpecialJob`) | `/api/v1/bookings/special-jobs/*` → `specialJobsService.js` + `serviceJobsRepo.js` |
| DCC Contracts, Renewals, Daily Jobs, Overrides | `POST /api` (`updateDailyCleanReportStatus`, `dccService.js`) | `/api/v1/contracts/*`, `/api/v1/ops/dcc/*` → `dccContractService.js`, `dccRenewalService.js`, `dccExecutionService.js` |
| Solar Contracts, Quotes, Inspections, Staff Visits | `POST /api` | `/api/v1/contracts/solar/*`, `/api/v1/workforce/me/solar-visits*` → `solarContractLifecycleService.js` |
| Workforce, Geofences, Attendance Photo, Offline Sync | `POST /api` (`submitStaffCheckIn/Out`, `syncCompletions`, `recordDailyCleanWithPhoto`) | `/api/v1/workforce/*`, `/api/v1/attendance/geofences/*` → `workforcePgRepo.js`, `staffAttendanceService.js`, `offlineSyncService.js`, `dccExecutionService.js` |
| Finance, GST Invoices, Payments, Allocations, Refunds | `POST /api` (`getFinanceBootstrap`, etc.) | `/api/v1/finance/*` → `financeGstPgRepo.js`, `gstInvoiceService.js`, `receivablesService.js` |
| Payroll, Fuel Claims, Advances, Settlements | N/A (New in React) | `/api/v1/payroll/*` → `workforcePayrollPgRepo.js`, `payrollEngineService.js` |

---

## 2. Exact Deletion Inventory (Pending Owner Authorization)

### 2.1 Legacy Runtime Code in `server.js`
- `POST /api` (and `POST /`) route block (`server.js:4226-4272`) and `dispatchPostApiAction` (`server.js:4274-12325`)
- `handleSharedAuthAction` (`server.js:2291-2937`)
- `appState`, `DATA_FILE` (`local_data.json`), `loadLocalData()`, `saveLocalData()` (`server.js:1164-1252`), and `isNeonPrimaryActive()` (`server.js:88-93`)
- `local_data.json` file in repository root (after verifying zero test dependence or migrating remaining unit tests to explicit fixtures)
- Duplicate `uploadToCloudinary` / `broadcastAuthoritative*` bodies in `server.js` (replace with imports from `services/mediaUploadService.js` and `services/realtimeEventService.js`)

### 2.2 Legacy UI & Static Assets (`public/`)
| Asset Path | Status | Notes |
|---|---|---|
| `public/admin-v2/*` (21 CSS, 29 JS, `index.html`) | Retired (302 redirected to `/admin`) | **Note:** `test_phase10_stage10_1_command_centre.js:236` currently asserts `public/admin-v2/index.html` contains `v2View_ui-lab`. Update that test assertion when deleting `public/admin-v2/`. |
| `public/js/app.js`, `public/css/style.css` | Retired Legacy Portal | Not loaded by `admin-react`, `staff-react`, `home.html`, or `careers.html`. |
| `public/js/staff-portal.js`, `public/js/staff-attendance.js`, `public/js/staff-redesign.js`, `public/css/staff-m3.css`, `public/css/staff-redesign.css` | Retired Legacy Staff UI | Replaced by `public/staff-react/*`. |
| `apiRequest()` in `admin-react/src/lib/apiClient.js` | Dead helper (0 callers) | Safe to remove during B7-C. |
| **KEEP (Active Public & React Assets):** | `public/admin-react/*`, `public/staff-react/*`, `public/home.html`, `public/careers.html`, `public/js/home.js`, `public/js/careers.js`, `public/css/home.css`, `public/css/careers.css`, `public/css/m3-tokens.css`, `public/images/*`, `public/fonts/*`, `public/vendor/*`, `public/videos/*` | **DO NOT DELETE.** |

### 2.3 Legacy Services (`services/`)
- `services/dccService.js` — Imported **only** by `server.js` for legacy `dispatchPostApiAction` handlers. Superseded by `dccContractService.js`, `dccEntitlementService.js`, `dccRenewalService.js`, `dccExecutionService.js`, `dccDailyJobsRepo.js`. **Safe to retire alongside `dispatchPostApiAction`.**
- **Keep:** `adminService.js`, `bookingService.js`, `staffPortalService.js`, `staffAttendanceService.js`, `offlineSyncService.js`, `authService.js`, `routeService.js`, `careerService.js`, `homepageConfigService.js`, `seoConfig.js` (still actively used by `/api/v1/*` or public routes).

### 2.4 Legacy Tests (`tests/`)
- ~70 legacy QA tests in `tests/` reference `admin-v2`, `js/app.js`, `staff-portal.js`, `POST /api`, or `dccService.js`. In B7-C, archive/remove legacy-UI-only tests while **preserving and updating** `test_phase10_stage10_1_command_centre.js`, `test_phase8_react_admin.js`, `test_phase10_stage10_2_operational_modules.js`, `test_phase10_stage10_3_admin_modules.js` so they do not assert on deleted `public/admin-v2/*` files.

---

## 3. Database Cleanup Matrix (Read-Only DB-DEV Inspection)

> **Critical Rule:** Zero-row tables with incoming foreign keys from active tables (`subscriptions`, `subscription_vehicles`, `customer_packages`, `staff_attendance_locations`, `staff_types`, `vehicle_segments`, `designations`) **MUST NOT BE DROPPED** without first altering/removing those FK columns in canonical migrations.

| Candidate Table | DB-DEV Rows | Incoming FKs (from other tables) | Triggers / Views | Runtime Reads/Writes | Canonical Replacement | B7-C Recommendation |
|---|---:|---|---|---|---|---|
| `leads` | 0 | None | None | None (leads stored in `customers`) | `customers` (`tag='lead'`) | **SAFE_TO_DROP** *(with owner approval)* |
| `solar_pricing_tiers` | 0 | None | None | `catalogRepo.findAllSolarTiers` (legacy fallback) | `solar_plan_slabs` | **DEFER / CHECK `catalogRepo` FIRST** |
| `holiday_blackouts` | 0 | None | None | None | `operational_closures` | **SAFE_TO_DROP** *(with owner approval)* |
| `legacy_service_mapping` | 0 | None | None | None | `services` / `service_versions` | **SAFE_TO_DROP** *(with owner approval)* |
| `service_logs` | 0 | None | None | None | `dcc_daily_jobs` / `job_execution_logs` | **SAFE_TO_DROP** *(with owner approval)* |
| `service_executions` | 0 | None | None | None | `work_occurrences` / `job_execution_logs` | **SAFE_TO_DROP** *(with owner approval)* |
| `staff_route_sequences` | 0 | None | None | None | `route_stops` | **SAFE_TO_DROP** *(with owner approval)* |
| `solar_verifications` | 0 | None | None | None | `solar_inspection_records` | **SAFE_TO_DROP** *(with owner approval)* |
| `package_benefits`, `package_addons`, `package_pricing_rules`, `addon_service_applicability`, `package_redemption_logs` | 0 | None | None | None | `package_items`, `entitlement_accounts`, `entitlement_ledger` | **SAFE_TO_DROP** *(with owner approval; drop `package_redemption_logs` before `customer_packages`)* |
| `marketing_tags`, `entity_marketing_tags` | 0 | `entity_marketing_tags.tag_id` → `marketing_tags` | None | None | None | **SAFE_TO_DROP** *(drop `entity_marketing_tags` then `marketing_tags`)* |
| `hybrid_packages`, `hybrid_memberships`, `hybrid_membership_components`, `hybrid_membership_events`, `hybrid_membership_renewals`, `hybrid_membership_renewal_components` | 0 | `subscriptions.hybrid_membership_id` → `hybrid_memberships` | None | None | `packages`, `contracts`, `entitlement_accounts` | **KEEP / DEFER** *(until `subscriptions.hybrid_membership_id` FK is dropped)* |
| `staff_assignments` | 0 | None | `trg_staff_assignments_immutability` (DEL/UPD) | None | `work_assignments`, `staff_operational_assignments` | **DEFER** *(has immutability trigger)* |
| `subscriptions`, `subscription_vehicles` | 0 | `route_stops.subscription_id`, `route_stops.subscription_vehicle_id`, `service_logs`, `staff_assignments`, `staff_route_sequences` | None | `routesRepo` / `dccDailyJobsRepo` legacy joins | `contracts`, `bookings` | **KEEP / DO NOT DROP** *(active `route_stops` FK)* |
| `customer_packages` | 0 | `service_jobs.package_id`, `package_redemption_logs.package_id` | None | None | `contracts`, `entitlement_accounts` | **KEEP / DO NOT DROP** *(active `service_jobs` FK)* |
| `staff_attendance_locations` | 0 | `staff_attendance_logs.checkin_location_id`, `checkout_location_id` | None | `staffAttendanceRepo` | `attendance_geofences` | **KEEP / DO NOT DROP** *(active `staff_attendance_logs` FK)* |
| `designations` | 2 | `staff_employment_periods.designation_id` | None | Active (`staff_employment_periods`) | `designations` / `staff_designations` | **KEEP (ACTIVE)** |
| `staff_types`, `staff_type_service_capabilities`, `staff_type_addon_capabilities` | 0 | `staff.staff_type_id` | None | None | `staff_designations` | **KEEP / DO NOT DROP** *(active `staff.staff_type_id` FK)* |
| `vehicle_segments` | 0 | `packages.vehicle_segment`, `package_pricing_rules.vehicle_segment` | None | None | `packages.vehicle_segment` | **KEEP / DO NOT DROP** *(active `packages` FK)* |

---

## 4. Ordered B7-C Retirement Tasks & Verification Plan

### Ordered Execution Sequence (After Owner Approval)
1. **Step 1 — Pre-Removal Build & Test Baseline:** Run `npm run build` (Admin + Staff Vite builds) and baseline canonical test suites.
2. **Step 2 — Remove Legacy UI Files (`public/admin-v2/*`, `public/js/app.js`, `public/js/staff-*.js`, legacy CSS) & Dead `apiRequest()`:** Update `test_phase10_stage10_1_command_centre.js` (remove `v2View_ui-lab` file check) and `admin-react/src/lib/apiClient.js`. Keep `302` redirects in `server.js` (`/admin-v2` → `/admin`, `/staff/react` → `/staff`) for bookmark compatibility.
3. **Step 3 — Remove `POST /api` Dispatcher, `dispatchPostApiAction`, `handleSharedAuthAction`, `appState`, `local_data.json`, `loadLocalData()`, `saveLocalData()`, `isNeonPrimaryActive()` from `server.js`:** Wire `server.js` to `mediaUploadService` and `realtimeEventService`. Keep dedicated public endpoints (`/api/public/homepage-config`, `/api/leads`, `/api/careers/apply`).
4. **Step 4 — Retire `services/dccService.js` & Archive Legacy-Only Tests:** Remove `services/dccService.js` and archive/remove tests that only test deleted `admin-v2` / `POST /api` paths.
5. **Step 5 — Optional DB Schema Cleanup (Only With Separate Explicit DDL Approval):** Create a forward migration (`076_b7c_drop_unused_legacy_tables.sql`) dropping only the **14 `SAFE_TO_DROP` tables** (`leads`, `holiday_blackouts`, `legacy_service_mapping`, `service_logs`, `service_executions`, `staff_route_sequences`, `solar_verifications`, `package_benefits`, `package_addons`, `package_pricing_rules`, `addon_service_applicability`, `package_redemption_logs`, `entity_marketing_tags`, `marketing_tags`), leaving all FK-referenced tables intact.
6. **Step 6 — Full Regression & Browser E2E Verification:**
   - `npm run build` (Admin + Staff)
   - `test_b7_b1_canonical_decoupling.js`, `test_b7_a_v1_api_migration.js`, `test_phase11_4_boot_safety.js`
   - `test_phase10_stage10_1_command_centre.js`, `test_phase10_stage10_2_operational_modules.js`, `test_phase10_stage10_3_admin_modules.js`
   - `test_b5_c_dcc_entitlements.js`, `test_b5_d_dcc_renewal.js`, `test_b6_acceptance_audit.js`
   - `test_b6_browser_e2e.js`, `test_geofence_browser_e2e.js`, `test_phase10_stage10_3_browser_e2e.js`
   - Verify `POST /api` returns `404` and `/admin`, `/staff`, `/`, `/careers` render cleanly in headless Chromium.

---

## 5. Risks, Rollback & Explicit Owner Authorizations Required

### Risks & Rollback
- **Risk:** Deleting `POST /api` or `public/admin-v2/*` is reversible via `git revert` on the B7-C commit, **except** DB table drops (`076_b7c_*.sql`), which are irreversible once applied.
- **Mitigation:** Execute Code/UI retirement (Steps 1–4) first and verify all E2E suites before any DB table drop (Step 5).

### Items Requiring Explicit Owner Authorization
1. **Authorize B7-C Code & Legacy UI Retirement (Steps 1–4):** Removal of `POST /api`, `dispatchPostApiAction`, `handleSharedAuthAction`, `appState`, `local_data.json`, `public/admin-v2/*`, `public/js/app.js`, `public/js/staff-*.js`, and `services/dccService.js`.
2. **Separate Explicit Approval for Irreversible DB Table Drops (Step 5):** Approve dropping the 14 `SAFE_TO_DROP` 0-row tables (or defer DB drops until after B7-B blank DB-DEV rehearsal).
3. **Confirm Retention of `302` Bookmark Redirects:** Confirm keeping `/admin-v2*` → `/admin` and `/staff/react*` → `/staff` redirects in `server.js`.
