# CWP Master Product Gap Audit — Historical Requirements vs Current Production

**Project:** CWP Customer Data App (`https://github.com/tusharsaraswat1988/CWPCUSTOMERDATA`)  
**Production URL:** `https://cwpdetailers.in` (`/admin/*`, `/staff/*`, `/`)  
**Audit Date (`Asia/Kolkata`):** `2026-12-17`  
**Audit Mode:** **STRICT READ-ONLY FORENSIC AUDIT — NO IMPLEMENTATION PERFORMED**  

> **Unavailable Historical Document Notice:**  
> `docs/product/CWP_NOIDA_MULTI_CITY_PRD.md` (and its version history) was searched on disk and across `git log --all`. Neither `docs/product/` nor that file exists in the repository or git history. In strict compliance with audit rules, it is recorded as **Unavailable** and zero contents have been invented. Multi-city Noida requirements audited here are traced strictly from `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` (§2.1–§2.2) and `docs/architecture/CWP_PHASE_3_CATALOGUE_ARCHITECTURE.md` (§2).

---

## 1. Executive Summary & Mandatory Metrics (Section 11)

This forensic audit compares four sources of truth:
1. Historical specifications, PRDs, architecture documents, and Owner Decision Registers (`CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md`, `CWP_OWNER_DECISION_CLOSURE_REGISTER.md`, `CWP_OWNER_DECISION_STATUS_REGISTER.md`, `docs/architecture/*`, `docs/reports/*`, `docs/roadmap/*`, `CWP_ADMIN_CRUD_COMPLETENESS_AUDIT.md`, `CWP_SEE_14_REMAINING_GAPS.md`, `CWP_CUSTOMER_CRUD_IMPLEMENTATION_REPORT.md`, `CWP_STAFF_ADD_EDIT_IMPLEMENTATION_REPORT.md`, `CWP_ADMIN_STAFF_ROOT_ROUTE_MIGRATION_REPORT.md`).
2. Existing application codebase, API routers (`server.js`, `routes/v1/*`), service layer (`services/*`), repositories (`db/repositories/*`), and PostgreSQL schema (`migrations/001–058`).
3. Development updates across Phases A–M and recent Customer (`8a8949f`) and Staff (`cef7e18`) CRUD updates.
4. Observed production UI and the 13 attached production screenshots (`https://cwpdetailers.in/admin/*`).

### 1.1 Requirements Audit Summary (`REQ-001`–`REQ-078`)

Every count below maps 1-to-1 to entries in [CWP_HISTORICAL_REQUIREMENTS_TRACEABILITY.md](file:///d:/cwp%20customer%20data%20app/CWP_HISTORICAL_REQUIREMENTS_TRACEABILITY.md):

| Classification Status | Count | Linked Requirement IDs |
|---|---:|---|
| **Total requirements examined** | **78** | `REQ-001`–`REQ-078` |
| **Verified complete** (`VERIFIED COMPLETE`) | **10** | `REQ-003, REQ-004, REQ-025, REQ-027, REQ-031, REQ-045, REQ-048, REQ-059, REQ-068, REQ-069` |
| **Implemented — Not Verified** (`IMPLEMENTED — NOT VERIFIED`) | **4** | `REQ-007, REQ-008, REQ-033, REQ-047` |
| **Partially implemented** (`PARTIAL`) | **32** | `REQ-001, REQ-002, REQ-005, REQ-010, REQ-012, REQ-015, REQ-018, REQ-019, REQ-021, REQ-026, REQ-028, REQ-029, REQ-030, REQ-034, REQ-035, REQ-036, REQ-037, REQ-039, REQ-040, REQ-041, REQ-049, REQ-054, REQ-055, REQ-056, REQ-057, REQ-058, REQ-060, REQ-061, REQ-066, REQ-067, REQ-070, REQ-071` |
| **Legacy logic found** (`LEGACY LOGIC`) | **6** | `REQ-006, REQ-009, REQ-011, REQ-013, REQ-014, REQ-020` |
| **Missing** (`MISSING`) | **10** | `REQ-032, REQ-044, REQ-046, REQ-051, REQ-062, REQ-063, REQ-064, REQ-065, REQ-077, REQ-078` |
| **Backend only** (`BACKEND ONLY`) | **3** | `REQ-022, REQ-038, REQ-053` |
| **UI only** (`UI ONLY`) | **0** | — |
| **Blocked by owner decisions / hygiene** (`BLOCKED`) | **9** | `REQ-016, REQ-017, REQ-023, REQ-024, REQ-042, REQ-043, REQ-050, REQ-052, REQ-072` |
| **Not applicable / explicitly deferred** (`NOT APPLICABLE`) | **4** | `REQ-073, REQ-074, REQ-075, REQ-076` |

### 1.2 Consolidated Gap Priority Summary (`GAP-001`–`GAP-042`)

Every count below maps 1-to-1 to entries in [CWP_PRIORITIZED_REMEDIATION_ROADMAP.md](file:///d:/cwp%20customer%20data%20app/CWP_PRIORITIZED_REMEDIATION_ROADMAP.md):

| Priority | Severity Definition | Count | Linked Gap IDs |
|---|---|---:|---|
| **P0 — Critical** | Financial integrity, authorization, data corruption, security | **10** | `GAP-001, GAP-002, GAP-003, GAP-004, GAP-005, GAP-006, GAP-007, GAP-008, GAP-009, GAP-010` |
| **P1 — Operational Blocker** | Core operational work cannot be completed reliably | **11** | `GAP-011, GAP-012, GAP-013, GAP-014, GAP-015, GAP-016, GAP-017, GAP-018, GAP-019, GAP-020, GAP-021` |
| **P2 — Major Functional Gap** | Required module or workflow incomplete or missing | **11** | `GAP-022, GAP-023, GAP-024, GAP-025, GAP-026, GAP-027, GAP-028, GAP-029, GAP-030, GAP-031, GAP-032` |
| **P3 — UX / Usability** | Confusing labels, raw UUIDs, infra jargon, navigation | **7** | `GAP-033, GAP-034, GAP-035, GAP-036, GAP-037, GAP-038, GAP-039` |
| **P4 — Enhancement** | Valuable operational/technical improvement | **3** | `GAP-040, GAP-041, GAP-042` |
| **Total Gaps** | | **42** | **`GAP-001`–`GAP-042`** |

---

## 2. Deliverable Suite Index

All 9 audit deliverables are stored in `d:\cwp customer data app\`:

1. **[CWP_MASTER_PRODUCT_GAP_AUDIT.md](file:///d:/cwp%20customer%20data%20app/CWP_MASTER_PRODUCT_GAP_AUDIT.md)** — Consolidated executive audit (this document).
2. **[CWP_HISTORICAL_REQUIREMENTS_TRACEABILITY.md](file:///d:/cwp%20customer%20data%20app/CWP_HISTORICAL_REQUIREMENTS_TRACEABILITY.md)** — Requirement-by-requirement matrix for `REQ-001`–`REQ-078`.
3. **[CWP_MODULE_COMPLETENESS_MATRIX.md](file:///d:/cwp%20customer%20data%20app/CWP_MODULE_COMPLETENESS_MATRIX.md)** — Module A–P inventory across React UI, backend routers/services, and PostgreSQL tables.
4. **[CWP_LEGACY_VS_NEW_PLATFORM_COMPARISON.md](file:///d:/cwp%20customer%20data%20app/CWP_LEGACY_VS_NEW_PLATFORM_COMPARISON.md)** — Exact comparison of Legacy Monolith, Admin V2 vanilla, and current React Admin/Staff portals.
5. **[CWP_CROSS_MODULE_WORKFLOW_GAP_ANALYSIS.md](file:///d:/cwp%20customer%20data%20app/CWP_CROSS_MODULE_WORKFLOW_GAP_ANALYSIS.md)** — End-to-end forensic trace of all 17 cross-module business workflows.
6. **[CWP_UI_UX_AND_NAVIGATION_DEFECT_REGISTER.md](file:///d:/cwp%20customer%20data%20app/CWP_UI_UX_AND_NAVIGATION_DEFECT_REGISTER.md)** — All 13 screenshot investigations, exposed DB/UUID violations, Admin vs Staff PWA matrix, and Voice Alerts architecture.
7. **[CWP_BACKEND_API_DATABASE_GAP_REGISTER.md](file:///d:/cwp%20customer%20data%20app/CWP_BACKEND_API_DATABASE_GAP_REGISTER.md)** — D-17 `ACTION_POLICY` RBAC holes, `/api/v1/*` routes missing `usePg`, and DB/repository defects.
8. **[CWP_OWNER_DECISIONS_AND_DEPENDENCIES.md](file:///d:/cwp%20customer%20data%20app/CWP_OWNER_DECISIONS_AND_DEPENDENCIES.md)** — Preserved approved decisions (`D-08`, `D-09`, `D-17`, `D-18`) and pending owner blockers (`D-01`–`D-07`, `D-10`–`D-15`, `D-19`–`D-20`, hygiene).
9. **[CWP_PRIORITIZED_REMEDIATION_ROADMAP.md](file:///d:/cwp%20customer%20data%20app/CWP_PRIORITIZED_REMEDIATION_ROADMAP.md)** — Full 42-gap register (`GAP-001`–`GAP-042`), 4 systemic root-cause clusters, and Phases 1–5.

---

## 3. Why Tests Pass While Production Screens Break (Root Architectural Finding)

A critical finding of this audit is explaining why Phase 3–10 unit/contract tests pass (`EXIT=0`) even though core workflows fail or show `0` in production:

1. **Systemic Split-Brain Between Legacy `POST /api` and `/api/v1/*` Engines:**  
   Phases 3–7 built clean engines (`catalogueService`, `pricingService`, `slotCapacityService`, `contractService`, `gstInvoiceService`, `payrollEngineService`) and PostgreSQL migrations `049–058`. However:
   - Most React Admin screens (`CataloguePage`, `PricingPackagesPage`, `BookingsPage`, `ContractsPage`, `OperationsPage`, `FinancePage`) remained wired to legacy `POST /api` endpoints (`001–048` tables).
   - Meanwhile, key `/api/v1/*` endpoints in `catalogueRouter`, `bookingsRouter`, `contractsRouter`, `financeRouter`, `workforceRouter`, and `payrollRouter` still lack `usePg` branches and hit empty in-memory maps (`cat.store`, `contracts`, `workforce`, `payroll`), while offline Phase 3–7 tests (`test_phase3..7`) test those in-memory engines directly (`NODE_ENV=test` without PostgreSQL).
2. **Inconsistent D-17 RBAC Enforcement on `POST /api`:**  
   `/api/v1/*` and the redeveloped Staff/Customer flows enforce D-17 server-side, but `securityPolicyService.js:262-328` (`ACTION_POLICY`) leaves ~50 `POST /api` mutations with `requiredPermissions: null` (`GAP-001`).
3. **Vanilla Admin V2 Features Dropped During React Cutover:**  
   `v2-track-staff.js`, `v2-sequence.js`, `v2-notifications.js`, `v2-see-services.js`, and `admin-manifest.json`/`admin-sw.js` were dropped when `admin-react/` and `staff-react/` became canonical `/admin` and `/staff`.

---

## 4. Module-by-Module Findings Summary (Modules A–N + System-Wide)

### A. Services, Add-ons, Packages and SEE (`GAP-002, GAP-006, GAP-013, GAP-014`)
- **Planned vs Actual:** Screenshot 3 (`Services 7`, `Add-ons 0`) and Screenshots 4–5 prove `CataloguePage.jsx` reverted to flat legacy 6-field Service and 5-field Add-on modals calling `POST /api` (`catalogRepo.js`). Three services (`Car Foam Wash`, `Solar Panel Cleaning`, `Daily Car Cleaning`) show `—` rates because pricing is stored flat on `services` rather than `service_versions` (`052`).
- **Confirmed Bugs:**
  - `CataloguePage.jsx` sends `code`, `description`, `status: 'inactive'` on Add-on save, which `server.js:7890-7907` / `catalogRepo.js:479` ignores (persisting `is_active: true`).
  - `catalogRepo.deleteService` (`130`) and `deleteAddon` (`522`) perform hard `DELETE` SQL instead of soft retirement (`GAP-006`).
  - `catalogueRouter.js` `POST /addons/:versionId/publish` has no `usePg` branch.

### B. Pricing & Packages (`GAP-002, GAP-003, GAP-015`)
- **Entity Distinction:** Historically planned as `Service` -> `Package` (versioned bundle in `package_versions` with independent per-item frequency & validity) + `Add-on` -> `Contract` -> immutable `Purchase Snapshot` -> append-only `Entitlement Account/Ledger`. Currently, `services`, `packages`, `package_items` (`001–048`) coexist beside largely unwired `052`/`054` tables.
- **Confirmed P0 Defects:**
  - **Duplicate & Mutating Pricing:** `catalogRepo.savePackage` (`lines 292-331`) **explicitly runs `UPDATE public.booking_consumables` and `UPDATE public.bookings` for existing active bookings** when a package is edited (`GAP-002`).
  - **Broken Quote Simulator:** `PricingPackagesPage.jsx:225-229` sends `packages.id` + `unitPrice` to `POST /api/v1/catalogue/pricing/quote`, which looks up empty in-memory `cat.store.packageVersions` and throws `400 CLIENT_PRICE_REJECTED` (`GAP-003`).
  - `PricingPackagesPage.jsx` hides `items` on Edit, has no Retire button, and provides zero UI for `solar_pricing_tiers` (`D-01/02/19/20`) or coupons (`D-11`).

### C. Booking, Routes, Dispatch & Scheduling (`GAP-016, GAP-017, GAP-021, GAP-039`)
- **Operational Division Confirmed:** Separating recurring Daily Car Cleaning (`DCC` route-based) from individual one-time/scheduled services (`Car Wash`, `Detailing`, `Solar Cleaning`) in `OperationsPage.jsx` is **verified correct** per `SOT §7.4–7.5` (Screenshot 7; verified by `46ddb5a`).
- **Confirmed Bugs & Missing Features:**
  - **Missing Route Planning UI (`GAP-016`):** Legacy `v2-sequence.js` was dropped; `OperationsPage` (`Routes & Temp Cover`) and `StaffPage` (`Routes & Teams`) are read-only for route structure (only `Temp Cover` is interactive). `routeService.js` (`createRoute`, `updateRoute`, `addStopToRoute`, `reorderRouteStops`) has zero UI.
  - **Legacy Compulsory DCC Staff (`GAP-021`):** `BookingsPage.jsx:1740-1748` and `server.js:9241` mandate an active DCC staff member during booking creation, violating `SOT §7.1`. `Edit Booking` also omits `route_id` / `assigned_dcc_staff_id`.
  - **Static Slots & Closures (`GAP-017`):** `15-Min Slots & Closures` tab (`BookingsPage.jsx:1072-1097`) is static text; `/api/v1/bookings/slots`, `operating_hours`, `operational_closures`, and atomic `slot_reservations` (`053`) are backend-only. Timezones are consistently handled in `Asia/Kolkata`.

### D. Admin Manual Job Completion / Exception Handling (`GAP-007, GAP-012`)
- **Non-DCC Jobs (`GAP-012`):** `server.js:10831` already supports `adminManualOverride: true` inside `completeSpecialJob`, **but `OperationsPage.jsx` provides no UI button/modal for it**. Moreover, `completeSpecialJob` does not enforce a mandatory override reason, does not stamp `audit_logs.after_state` with override metadata (`isManualOverride`, `overrideActor`, `actualPerformer`), lacks a Reopen endpoint, and updates `booking_consumables` rather than `entitlement_ledger`.
- **DCC Jobs (`GAP-007`):** `OperationsPage.jsx:1105-1141` calls `updateDailyCleanReportStatus`, where reason is optional (`server.js:6936`) and `dccDailyJobsRepo.js:602` writes **zero `audit_logs` records** and fails to clear `completed_at` when reset to `auto_generated`.

### E. Staff Attendance & Job Completion Reconciliation (`GAP-011, GAP-020, GAP-031`)
- **Why Screenshot 8 Shows Empty Attendance:** Two distinct facts govern Screenshot 8 (`Operations` shows 3 verified Car Foam Wash jobs while `Staff Attendance & Exceptions` shows `No attendance records found`):
  1. **Domain separation (`SOT §8.4`):** Job completion and check-in/out are stored independently (`service_jobs` vs `staff_attendance_logs`), and staff currently are not blocked from completing jobs without checking in (`TodayPage.jsx` shows an advisory warning only).
  2. **Confirmed Admin UI Bug (`GAP-011`):** `StaffPage.jsx:210-216` checks `d?.records || d?.attendance || d?.rows`, whereas `staffAttendanceService.adminGetStaffAttendance` (`services/staffAttendanceService.js:204`) returns `{ logs }` — making **all real attendance logs invisible** in Admin.
- Additionally, `Leave Requests` tab in `StaffPage.jsx` is static text (`workforceRouter.js` is 100% in-memory, `GAP-031`), Geofence Locations Admin CRUD is missing (`GAP-020`), and `staff_attendance_logs` (`045`) is disconnected from PG payroll runs (`056`).

### F. Missing Live Staff Tracking (`GAP-022`)
- **Previously Implemented:** `public/admin-v2/js/v2-track-staff.js` (1,742 lines) provided Google Maps / Leaflet OSM / SVG fallback maps, freshness tiers (`live`/`recent`/`delayed`/`stale`), movement breadcrumbs, stoppage clustering, and manual ping; `staff-portal.js` sent periodic `recordStaffHeartbeat` telemetry; backend `/api/staff-ping-stream` and `staffTrackingRepo.js` enforce working hours (`06:00–21:00` IST) and Haversine jitter filtering.
- **Current State:** Completely removed from `OperationsPage.jsx` and `staff-react/` (though `routeRegistry.js:105` still falsely describes Operations as including `"live staff tracking"`). Restoration requires owner decision `D-15` covering working-hours-only purpose limitation and retention controls.

### G. Admin Work Notifications & Voice Alerts (`GAP-023, GAP-040`)
- **Current State:** `AdminShell.jsx:25-42` connects to `/api/admin-realtime-stream` solely to light up a green `Live` badge and discards all SSE events. Only 4 SSE families emit today, zero `admin_notifications` DB persistence exists, `adminPushService.js` Web Push opt-in has no UI, and legacy `v2-notifications.js` was dropped.
- **Voice Alerts Gap & Design:** Zero speech synthesis exists today. A practical, PII-safe implementation using Web Speech API (`en-IN` / `hi-IN` voice selection with Web Audio chime fallback, `BroadcastChannel` multi-tab dedup, mute/quiet-hour controls) is specified in [CWP_UI_UX_AND_NAVIGATION_DEFECT_REGISTER.md](file:///d:/cwp%20customer%20data%20app/CWP_UI_UX_AND_NAVIGATION_DEFECT_REGISTER.md) §4.

### H. Admin & Staff PWA (`GAP-026, GAP-029`)
- **Staff PWA (`staff-react/`):** `IMPLEMENTED — NOT VERIFIED`. Has `/staff/manifest.json`, `/staff/sw.js` (`Service-Worker-Allowed: /staff`), offline IndexedDB queue (`cwp_staff_react_offline_v1`), `HttpOnly` auth, and zero salary exposure (`D-18`), **but** lacks dynamic SEE checklists, `before_min` photo enforcement, offline `startSpecialJob`, and physical Android Chrome / iOS Safari UAT sign-off.
- **Admin PWA (`admin-react/`):** `MISSING`. Although `server.js:2358-2383` serves `/admin/manifest.json` and `/admin/sw.js`, `admin-react/index.html` omits `<link rel="manifest">` and iOS icons, and `admin-react/src/main.jsx` never registers `/admin/sw.js`.

### I. Payroll — Complete Business Workflow (`GAP-004, GAP-019`)
- **Why Screenshot 9 Shows `0` Rules & `0` Runs:**
  1. `workforcePayrollPgRepo.listCompensationConfigs` (`lines 48-55`) checks `WHERE business_unit_id = $1` unconditionally even when `businessUnitId` is `null`, guaranteeing `0` rows when `PayrollPage` loads rules.
  2. `PayrollPage.jsx:52` defaults `tpBuId` to `'VNS-HQ'` string instead of a UUID, failing PostgreSQL UUID parsing on D-09 policy lookup/save.
  3. `workforcePayrollPgRepo.createCompensationConfig` drops D-09 fields (`trainingPayMode`, `trainingStipendRate`, `replaceBasePayOnTrainingDays`).
  4. `payrollRouter.js` enforces `'workforce.payroll.manage'`, whereas `orgScopeService.js` grants `business_unit_admin` `'workforce.compensation.manage'` and `finance_admin` `'workforce.payroll.finalize'` / `'settle'` (`403` lockout).
  5. `calculate`, `submit`, `approve`, `reverse`, `audit`, `compensation-rules/effective`, and `fuel-claims` lack `usePg` branches (`GAP-004`).
  6. UI lacks New Payroll Run modal, `Submit` button, status-gated action buttons, payslips, and passes wrong `DataTable` props (`emptyMessage`/`rowKey` instead of `emptyTitle`/`keyField`, `GAP-036`).
- **Properly Blocked:** D-10 Fuel Allowance, Proration, and Incentives remain correctly marked `Not Integrated` until owner policy approval.

### J. GST & Tax Configuration (`GAP-005, GAP-009, GAP-025`)
- `gstInvoiceService.js` and `financeGstPgRepo.js` implement `gst_tax_policies`, intra/inter-state CGST/SGST/IGST math, fail-closed `TAX_POLICY_INCOMPLETE` (`D-12`), and threshold-gated refunds (`D-13`).
- **Gaps:** `FinancePage.jsx` (`Invoices, GST & Refunds` tab, Screenshot 10) is completely read-only (no GST Policy setup UI, no Invoice creation/Advance vs Periodic trigger, no Credit Note modal, no Refund request/approval UI, no PDF print, no GST reports). Furthermore, `financeRouter.js` `credit-note`, `write-off`, `allocations/:id/reverse`, `refunds/:id/approve|process`, and `billing/contract` have **no `usePg` branches** (`GAP-005`).

### K. Organization Scope / BU / City / Zone CRUD (`GAP-024`)
- Organization scope is **database-driven** (`business_units`, `cities`, `zones`, `admin_role_assignments` in `050`/`058`), **not** hardcoded, **but editable only via direct DB migrations/SQL**.
- `orgRouter.js` exposes only 3 `GET` endpoints; `SecuritySettingsPage.jsx:281-303` displays only the 1-row `VNS-HQ` table (Screenshot 11) with zero BU/City/Zone/Team creation, editing, or safe deactivation UI.

### L. Command Centre / Dashboard (`GAP-028, GAP-033`)
- All 12 widgets in `DashboardPage.jsx` read real PG tables (`commandCentreService.js`) with D-17 role filtering and Asia/Kolkata dates (`Screenshots 1 & 8` prove live `2 -> 3` DCC updates).
- **Gaps:** Widget #9 (`Solar AMC Scheduled Visits`) maps frontend `solar_amc_scheduled_visits` while backend returns `upcoming_solar_amc_visits` and drills down with `category: 'solar'` instead of `'solar_amc'`; Widget #7 tiles lack click drill-down; zero SSE auto-refresh; misses live staff tracking status, payroll run status, and customer complaints/SLA; exposes raw `PostgreSQL`, `Migrations 001–058`, and `public.dcc_daily_jobs + public.work_occurrences` strings (`GAP-033`).

### M. Customer Management (`GAP-027, GAP-034`)
- `8a8949f` delivered clean profile-only create/edit (`CustomerFormDialog.jsx`), guarded archive (`CustomerArchiveDialog.jsx`), and the 8-tab 360° drawer (`CustomerProfileDrawer.jsx`, tested locally in PG/E2E, pending live prod run).
- **Production Screenshot 2 Defects:** Directory still displays phone-embedded import codes (`CUST_AOM_9131138637_4857`, `LEAD_940001_4911`) in `CUSTOMER ID` (`CustomersPage.jsx:198`), and shows generic `Default` above actual street addresses on 4 of 6 rows (`CustomersPage.jsx:216`) when legacy rows lack `city_id`/`business_unit_id`.

### N. Contracts & Entitlements (`GAP-008, GAP-018`)
- Screenshot 12 (`Active Contracts 47`, `Available Visit Credits 73`, `Active Solar Plans 1`) comes from legacy `bookings` + `booking_consumables`, **not** `054` `contracts`.
- The 3rd tab (`/admin/contracts?tab=not_integrated`) renders static cards citing `public.entitlement_accounts`, `public.contracts`, and a **non-existent table `public.solar_amc_schedules`** (`054` uses `work_occurrences` + `solar_inspection_records`).
- `contractsRouter.js` lacks `usePg` on `activate`, `suspend`, `resume`, `terminate`, `renewal-quote`, `renew`, `staff-assign`, and `reconcile`; `catalogueRouter.js` entitlement `issue`/`consume`/`reverse` lacks `usePg` — leaving `entitlement_accounts`/`entitlement_ledger` (`052`) disconnected from live `POST /api` bookings (`GAP-008`).

### System-Wide & UI/UX Cleanup Summary (`GAP-001, GAP-010, GAP-030, GAP-033..GAP-042`)
- **Offline Test Execution Verified (`NODE_ENV=test`):** All 13 inspected test suites pass (`EXIT=0`): `test_phase2_d17_rbac.js` (10/10), `test_phase3_catalogue_pricing_entitlements.js` (6/6), `test_phase4_booking_calendar_slots.js` (5/5), `test_phase5`–`test_phase9`, `test_phase10_4_integration_contracts.js` (4/4), `test_d09_training_pay_policy.js` (3/3), `test_wp01_payroll_fuel_proration_incentives.js` (4/4), `test_admin_security_basic_01_qa.js` (47/47), `test_track_b1_pg_adapters.js` (6/6).
- **UI/UX Cleanup:** 9 React Admin screens expose `PostgreSQL`, `Migrations 001–058`, table/view names, and `/api/v1/*` paths (`GAP-033`); Finance/Bookings/Contracts/Operations/Staff Today expose or demand raw UUIDs (`GAP-034`); `AdminShell.jsx:214` still reads `Admin V2 · IST` (`GAP-038`); pending prod hygiene (`GAP-010`) covers 49 null-BU bookings, `-₹300` variance on 2 bookings, 19 legacy `subscriptions`, and `staff_auth.display_pin`.

---

## 5. Phased Remediation Roadmap (For Owner Prioritization Only — Not Yet Executed)

Full gap specs (`GAP-001`–`GAP-042`) and dependency details are in [CWP_PRIORITIZED_REMEDIATION_ROADMAP.md](file:///d:/cwp%20customer%20data%20app/CWP_PRIORITIZED_REMEDIATION_ROADMAP.md).

### Phase 1 — Immediate Critical Fixes
- **Scope:** `GAP-001` (D-17 `ACTION_POLICY` on ~50 `POST /api` actions), `GAP-002` (stop `savePackage` mutating historical `bookings`/`booking_consumables`), `GAP-003` (wire Pricing Quote Simulator to PG versions & strip client `unitPrice`), `GAP-004` (fix `listCompensationConfigs` NULL filter, `'VNS-HQ'` UUID string, D-09 fields, `payrollRouter` permissions & `usePg`), `GAP-006` (soft-retire instead of hard `DELETE`), `GAP-007` (mandatory reason + `audit_logs` on DCC override), `GAP-011` (fix `StaffPage` `d?.logs` mismatch), `GAP-012` (expose Admin manual Non-DCC job override + mandatory reason + audit), `GAP-010` (execute owner-approved 49-booking backfill & `-₹300` variance fix).
- **Dependencies:** Owner maintenance-window approval for `GAP-010`.
- **Deliverables:** Hardened RBAC (`securityPolicyService.js`, `server.js`, `payrollRouter.js`), immutable package edits (`catalogRepo.js`), functional Payroll D-09 PG persistence (`workforcePayrollPgRepo.js`, `PayrollPage.jsx`), visible Admin attendance (`StaffPage.jsx`), audited manual Non-DCC override (`OperationsPage.jsx`).
- **Testable Exit Criteria:** Unprivileged roles receive `403` across all `POST /api` actions; editing a package creates a version without changing existing bookings; Quote Simulator & D-09 PG rules succeed; check-ins appear immediately in Admin Attendance; `bookingBalanceVariance === 0` & `0` null-BU bookings.

### Phase 2 — Core Business Completion
- **Scope:** `GAP-005` (Finance PG `usePg` endpoints), `GAP-008` (single canonical `entitlement_accounts`/`entitlement_ledger`), `GAP-009` & `GAP-025` (GST policy, invoices, credit notes, refunds, PDF UI keeping fail-closed guards), `GAP-013` & `GAP-014` & `GAP-015` (full SEE Services/Add-ons/Packages/Solar Tiers UI wired to `/api/v1/catalogue/*`), `GAP-016` (DCC Route Planning & Stop Sequencing UI), `GAP-017` (interactive 15-min Slots & Closures UI), `GAP-018` (Contracts & Solar AMC lifecycle UI + `contractsRouter` `usePg`), `GAP-019` (Payroll Create Run / Submit / Payslip UI + `D-10` gated features), `GAP-020` & `GAP-031` (Leave Request PG UI + Geofence Locations CRUD + check-in policy), `GAP-021` (remove compulsory DCC staff on booking creation + Edit route/staff), `GAP-030` (Leads RBAC, detail drawer, notes, follow-ups).
- **Dependencies:** Owner decisions `D-01`–`D-07`, `D-10`, `D-11`, `D-12`, `D-13`, `D-19`, `D-20`.
- **Deliverables:** Unified `/api/v1/*` React integration across Catalogue, Pricing, Bookings, Contracts, Operations, Workforce, Payroll & Finance.
- **Testable Exit Criteria:** End-to-end PG & Playwright verification of Lead -> Customer -> Asset -> Versioned Quote -> Package Purchase -> Entitlement Ledger -> Slot/Route Assignment -> Staff Execution -> Consumption -> GST Invoice (`D-12`) -> Payment Allocation -> Payroll Run (`D-09`/`D-10`).

### Phase 3 — Operational Management
- **Scope:** `GAP-022` (Live Staff Tracking map & working-hours telemetry), `GAP-023` & `GAP-040` (persisted Admin Notification Centre covering 14 events, Web Push opt-in & PII-safe `en-IN`/`hi-IN` Voice Alerts), `GAP-024` (BU/City/Zone/Team Org CRUD in `orgRouter.js` & `SecuritySettingsPage.jsx`), `GAP-028` (Command Centre widget #9 drill-down, SSE auto-refresh, operational coverage), `GAP-041` (error monitoring & sync/push health diagnostics).
- **Dependencies:** Owner privacy/GPS policy `D-15`.
- **Deliverables:** `admin_notifications` table + API, `Org Access Scope` CRUD, Operations Live Map, SSE-driven Command Centre, Web Speech voice controller.
- **Testable Exit Criteria:** Superadmin creates City/Zone/Team safely (`409` on referenced delete); Live Tracking renders active staff freshness within `06:00–21:00` IST only; all 14 notification triggers persist, filter by role/BU, and announce PII-safely in Indian English/Hindi.

### Phase 4 — PWA & UX Completion
- **Scope:** `GAP-026` (Admin PWA manifest & `/admin/sw.js`), `GAP-027` (clean `CWP-*` customer codes & real primary city/address replacing `Default` and phone-embedded IDs), `GAP-029` (Staff PWA dynamic SEE checklists, `before_min` proof, offline job start, Android/iOS UAT), `GAP-033` (remove all `PostgreSQL`/migration/table jargon), `GAP-034` & `GAP-035` (searchable pickers replacing raw UUIDs & scoped Finance `reverseReason`), `GAP-036` (`DataTable` prop standardization), `GAP-037` (frontend `hasPermission` gating), `GAP-038` (`AdminShell` label & `UX-P1D-COPY`), `GAP-039` (`Operations` job reschedule & expanded `Ctrl+K`), `GAP-042` (server-side pagination).
- **Dependencies:** Physical Android & iOS test devices; owner approval on `UX-P1D-COPY` and customer code backfill.
- **Deliverables:** Clean, business-terminology React Admin & Staff PWAs passing Lighthouse & device install/offline checks.
- **Testable Exit Criteria:** Zero occurrences of `PostgreSQL`, `Migration`, `public.`, `/api/v1/`, or raw UUID inputs in standard business UI; both PWAs verified offline & installed on physical Android Chrome and iOS Safari.

### Phase 5 — Final Integrated Acceptance
- **Scope:** Full cross-module regression against production-equivalent PostgreSQL + Playwright E2E + physical mobile field test, formal legacy cleanup (`OBS-Q1-LEG` 19 subscriptions, `OPS-P1C-PIN` `display_pin`, archival of dead `public/admin-v2/` & `public/js/staff-portal.js`), and Owner Acceptance sign-off.
- **Dependencies:** Completion of Phases 1–4 and closure of `D-01`–`D-20`, `CUST-P10`, `D-14`.
- **Deliverables:** Signed UAT execution report, green CI suite (unit + PG integration + Playwright + mobile), production cutover & rollback playbook.
- **Testable Exit Criteria:** All 74 in-scope requirements (`REQ-001`–`REQ-072`, `REQ-077`–`REQ-078`) reach `VERIFIED COMPLETE` (`REQ-073`–`REQ-076` remain documented scope deferrals), with zero open `P0`/`P1` defects.
