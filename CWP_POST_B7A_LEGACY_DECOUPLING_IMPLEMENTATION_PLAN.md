# CWP — Post-B7-A Legacy Decoupling Implementation Plan & B7 Gate Reconciliation

**Authority:** `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` (v1.2)  
**Audit Baseline:** `CWP — Final Legacy Independence & Master Roadmap Completion Audit (Pre-B7-B)`  
**Status:** Planning & Reconciliation Only — **Awaiting Owner Approval** (No code, DB, or config changes executed)

---

## 1. B7 Phase Naming & Gate Reconciliation

### 1.1 The Conflict
- **Previously Approved Gates:**
  - **B7-A:** Controlled API Migration (React Admin & React Staff off `POST /api` onto `/api/v1/*`) — **CLOSED**.
  - **B7-B:** Blank DB-DEV Initialization Rehearsal (clean schema bootstrap via `migrations/migrate.js`, deterministic seed, smoke verification).
  - **B7-C:** Legacy Retirement & Cleanup (removing `POST /api`, legacy UI assets, `appState`/`local_data.json`, and unused structures).
- **Audit Finding:** While B7-A eliminated all `POST /api` calls from `admin-react/src` and `staff-react/src`, **30 `/api/v1/*` endpoints** still delegate internally via `authBridge` (9 endpoints) and `opsBridge` (21 endpoints) into `server.js` (`handleSharedAuthAction` and `dispatchPostApiAction`), and `loadLocalData()` still executes at boot. The pre-B7-B audit placed `authBridge`/`opsBridge` removal inside "B7-B prerequisites", which conflicts with B7-B's approved scope (blank DB-DEV initialization rehearsal).

### 1.2 Authoritative Reconciled Phase Definitions (SOT v1.2 Phase 11 Aligned)
To preserve previously approved gates without silently redefining B7-B:

| Gate | Authoritative Definition | Scope & Exit Criteria | Status |
|---|---|---|---|
| **B7-A** | **Controlled Frontend API Migration** | React Admin and React Staff exclusively call `/api/v1/*` (`0` active `postAction`/`postStaffAction` calls). | **CLOSED** |
| **B7-B** | **Blank DB-DEV Initialization Rehearsal** *(Original Definition Preserved)* | Clean-slate schema initialization (`migrations/migrate.js` on blank DB-DEV), deterministic seed (`scripts/seed_dev_db.js`), startup safety, and canonical smoke verification. | **READY / INDEPENDENT** |
| **B7-B1** | **Canonical Backend Decoupling** *(New Explicit Pre-Retirement Gate)* | Remove `authBridge`, `opsBridge`, `dispatchPostApiAction` dependencies, `bookingService` legacy consumables coupling, and `loadLocalData()`/`appState` runtime coupling. Every bridged workflow executes in canonical domain services/repos. | **PLANNED (This Document)** |
| **B7-C** | **Legacy Retirement & Cleanup** *(Original Definition Preserved; Gated by B7-B1 + B7-B)* | Retire `POST /api`, `server.js` legacy dispatchers, `public/admin-v2/*`, `public/js/app.js`, `public/js/staff-*.js`, `services/dccService.js`, `local_data.json` runtime loading, and unused DB tables (per SOT §15 Phase 11). | **BLOCKED BY B7-B1 & B7-B** |

> **Rule:** B7-B (DB rehearsal) and B7-B1 (backend decoupling) may be scheduled in either order, **provided B7-B1 completes and passes full E2E verification before B7-C executes**.

---

## 2. Endpoint-by-Endpoint Migration Matrix (Bridged & Legacy-Coupled `/api/v1/*`)

### 2.1 `authBridge` Endpoints (`routes/v1/authRouter.js` → `server.js:handleSharedAuthAction`)
| # | Method & Path | Current Handler / File | Target Canonical Service & Repo | DB Tables | Auth / Scope / IDOR |
|---|---|---|---|---|---|
| 1 | `POST /api/v1/auth/admin/captcha` | `authBridge` → `handleSharedAuthAction` (`server.js:2293`) | `services/authSessionService.js` + `adminSecurityService` | `admin_security_events` | Public (IP/username rate-limited) |
| 2 | `POST /api/v1/auth/admin/login` | `authBridge` → `handleSharedAuthAction` (`server.js:2315`) | `services/authSessionService.js` + `adminSecurityService` + `adminUsersRepo` + `authSessionsRepo` | `admin_users`, `auth_sessions`, `admin_trusted_devices`, `admin_security_events`, `auth_rate_limits` | Public + CAPTCHA + scrypt + rate limit + HttpOnly cookie + CSRF |
| 3 | `POST /api/v1/auth/admin/logout` | `authBridge` → `handleSharedAuthAction` (`server.js:2576`) | `services/authSessionService.js` + `authSessionsRepo` | `auth_sessions`, `admin_security_events` | Admin session + CSRF |
| 4 | `POST /api/v1/auth/staff/login` | `authBridge` → `handleSharedAuthAction` (`server.js:2604`) | `services/authSessionService.js` + `staffAuthRepo` + `staffRepo` + `authSessionsRepo` | `staff`, `staff_auth`, `auth_sessions`, `auth_rate_limits` | Public + scrypt PIN + 5-attempt cooldown (remove `appState.staffList` fallback) |
| 5 | `POST /api/v1/auth/staff/logout` | `authBridge` → `handleSharedAuthAction` (`server.js:2753`) | `services/authSessionService.js` + `authSessionsRepo` | `auth_sessions` | Staff session + CSRF |
| 6 | `GET /api/v1/auth/admin/security-overview` | `authBridge` → `handleSharedAuthAction` (`server.js:2766`) | `services/authSessionService.js` + `adminSecurityRepo` + `authSessionsRepo` | `admin_security_events`, `admin_trusted_devices`, `auth_sessions` | Admin + `admin.users.manage` / superadmin |
| 7 | `POST /api/v1/auth/admin/devices/revoke` | `authBridge` → `handleSharedAuthAction` (`server.js:2834`) | `services/authSessionService.js` + `adminSecurityRepo` | `admin_trusted_devices`, `admin_security_events` | Admin + `admin.users.manage` + CSRF |
| 8 | `POST /api/v1/auth/admin/sessions/logout` | `authBridge` → `handleSharedAuthAction` (`server.js:2866`) | `services/authSessionService.js` + `authSessionsRepo` | `auth_sessions`, `admin_security_events` | Admin + `admin.users.manage` + CSRF |
| 9 | `POST /api/v1/auth/admin/sessions/logout-others` | `authBridge` → `handleSharedAuthAction` (`server.js:2909`) | `services/authSessionService.js` + `authSessionsRepo` | `auth_sessions`, `admin_security_events` | Admin + `admin.users.manage` + CSRF |

### 2.2 `opsBridge` Endpoints (`routes/v1/bookingsRouter.js`, `opsRouter.js`, `workforceRouter.js` → `server.js:dispatchPostApiAction`)
| # | Method & Path | Current Action in `server.js` | Target Canonical Service & Repo | DB Tables | Auth / Scope / IDOR |
|---|---|---|---|---|---|
| 10 | `POST /api/v1/bookings/legacy-create` | `createBooking` (`server.js:9989`) | `services/bookingLifecycleService.js` (new) + `bookingsRepo` + `catalogueEntitlementsPgRepo` | `bookings`, `booking_addons`, `booking_consumables`, `entitlement_accounts`, `entitlement_ledger`, `purchase_snapshots` | `ops.bookings.manage` + BU/City scope |
| 11 | `PATCH /api/v1/bookings/:id` | `updateBooking` (`server.js:9600`) | `services/bookingLifecycleService.js` + `bookingsRepo` | `bookings`, `audit_logs` | `ops.bookings.manage` + target customer BU/City scope |
| 12 | `GET /api/v1/bookings/:id/cancellation-preview` | `getBookingCancellationPreview` (`server.js:10257`) | `services/bookingService.js` (`getCancellationSettlementPreview`) — already wired as fallback in `bookingsRouter.js:1028`! | `bookings`, `booking_consumables`, `invoices`, `payments` | `ops.bookings.manage` + BU/City scope |
| 13 | `POST /api/v1/bookings/:id/cancel-and-settle` | `cancelAndSettleBooking` (`server.js:10283`) | `services/bookingService.js` (`cancelAndSettleCentralBooking`) — already wired as fallback in `bookingsRouter.js:1047`! | `bookings`, `entitlement_accounts`, `entitlement_ledger`, `refund_requests`, `audit_logs` | `ops.bookings.manage` + BU/City scope + TX |
| 14 | `POST /api/v1/bookings/service-jobs` | `createServiceJob` (`server.js:10651`) | `services/specialJobsService.js` (new) + `serviceJobsRepo` + `entitlementService` | `service_jobs`, `service_job_addons`, `entitlement_accounts`, `entitlement_ledger` | `ops.bookings.manage` + BU/City scope |
| 15 | `GET /api/v1/bookings/special-jobs` | `getSpecialJobs` (`server.js:8276`) | `services/specialJobsService.js` / `adminService.getSpecialJobsAdmin` (already fallback in `bookingsRouter.js:1068`) | `service_jobs`, `customers`, `vehicles`, `solar_installations`, `staff` | `ops.work.verify` + BU/City/Zone scope |
| 16–25 | `POST /api/v1/bookings/special-jobs/:id/(assign\|reassign\|reschedule\|start\|proof-photos\|complete\|verify\|reopen\|cancel\|fail)` | 10 actions (`server.js:8167..12169`) | `services/specialJobsService.js` + `serviceJobsRepo` + `jobExecutionLogsRepo` + `mediaUploadService.js` + `realtimeEventService.js` | `service_jobs`, `job_execution_logs`, `booking_consumables`, `entitlement_ledger`, `audit_logs` | Staff self-IDOR (`assigned_staff_id === staffId`) for `start`/`proof-photos`/`complete`/`cancel`/`fail`; Admin RBAC for `assign`/`reassign`/`reschedule`/`verify`/`reopen` |
| 26 | `POST /api/v1/ops/dcc/reports/:id/status` | `updateDailyCleanReportStatus` (`server.js:7614`) | `dccEntitlementService.overrideDccJobStatusWithEntitlement` (directly in `opsRouter.js`) | `dcc_daily_jobs`, `entitlement_accounts`, `entitlement_ledger`, `audit_logs` | `ops.work.verify` + BU/City/Route scope + mandatory reason |
| 27 | `POST /api/v1/workforce/me/dcc-completions` | `recordDailyCleanWithPhoto` (`server.js:7210`) | `services/dccExecutionService.js` (new) + `dccDailyJobsRepo` + `dccEntitlementService` + `mediaUploadService.js` + `realtimeEventService.js` | `dcc_daily_jobs`, `job_execution_logs`, `entitlement_accounts`, `entitlement_ledger` | `ops.attendance.self` + Staff IDOR (`staffId` from token) + mandatory photo proof |
| 28 | `POST /api/v1/workforce/me/sync-completions` | `syncCompletions` (`server.js:7136`) | `offlineSyncService.processCompletionBatch` + `mediaUploadService.js` + `realtimeEventService.js` | `dcc_daily_jobs`, `service_jobs`, `job_execution_logs`, `idempotency_keys` | `ops.attendance.self` + Staff IDOR + idempotent `clientMutationId` |
| 29 | `POST /api/v1/workforce/me/attendance/checkin` (with `photoBase64`) | `submitStaffCheckIn` (`server.js:5035`) | `staffAttendanceService.submitStaffCheckIn` + `mediaUploadService.js` | `staff_attendance_logs`, `attendance_geofences`, `attendance_audit_events` | `ops.attendance.self` + Staff IDOR + geofence check |
| 30 | `POST /api/v1/workforce/me/attendance/checkout` (with `photoBase64`) | `submitStaffCheckOut` (`server.js:5066`) | `staffAttendanceService.submitStaffCheckOut` + `mediaUploadService.js` | `staff_attendance_logs`, `attendance_geofences`, `attendance_audit_events` | `ops.attendance.self` + Staff IDOR + geofence check |

### 2.3 Remaining Legacy Service Couplings in `/api/v1/*`
| Router | Endpoint(s) | Current Service Coupling | Target Decoupling |
|---|---|---|---|
| `contractsRouter.js` | `GET /consumables/due`, `/consumables/watchlist` | `bookingService.getDueConsumables()`, `getConsumablesWatchlist()` (queries `booking_consumables` + `bookings`) | Migrate/unify into `entitlementEligibilityService` / `catalogueEntitlementsPgRepo` reading `entitlement_accounts` + `contracts` + `bookings` (keep `booking_consumables` read compatibility only if active records exist). |
| `crmRouter.js` | `GET/POST/PATCH /customers*`, `/leads*` | `adminService.js` (`getAllCustomers`, `saveCustomer`, `updateCustomer`, `toggleCustomerActive`, `archiveCustomer`, `getLeads`, `updateLead`, `addLeadNote`) | Extract CRM methods from `adminService.js` into `crmService.js` + `customersRepo.js` (no behavior change, removes monolith coupling). |
| `workforceRouter.js` | `GET /me/attendance`, `/me/roster`, `/me/history`, `POST /staff/save`, `/reset-pin`, `/unlock`, `GET /designations`, `/hierarchy` | `staffAttendanceService`, `staffPortalService`, `adminService`, `authService` | Retain PG-backed `staffAttendanceService`, `staffPortalService`, `authService` as canonical services; move `saveStaffMember`, `getDesignationsList`, `getStaffHierarchy` from `adminService.js` into `workforcePgRepo` / `workforceMasterService`. |

---

## 3. Legacy Decoupling Work Breakdown (Detailed Requirements per Workstream)

### Workstream A: Shared Infrastructure Extraction (`mediaUploadService`, `realtimeEventService`)
1. **Current:** `uploadToCloudinary` (`server.js:285`), `broadcastAuthoritativeDailyCleanEvent` (`server.js:1833`), `broadcastAuthoritativeSpecialJobEvent` (`server.js:1901`) live inside `server.js`.
2. **Replacement:** Create `services/mediaUploadService.js` (magic-byte validation, 5MB cap, Cloudinary upload) and `services/realtimeEventService.js` (SSE/push event broadcasting decoupled from `server.js`).
3. **Tests:** Unit tests for magic-byte rejection, size cap, and event payload sanitization.

### Workstream B: Auth & Session Independence (`authBridge` Removal — 9 Endpoints)
1. **Current:** `authRouter.js` delegates 9 routes to `deps.authBridge` → `handleSharedAuthAction` (`server.js:2291`), which still contains `isNeonPrimaryActive()` / `appState.staffList` fallback in `verifyStaffPin` (`server.js:2685`).
2. **Target:** `services/authSessionService.js` + `adminSecurityService.js` + `adminUsersRepo.js` + `staffAuthRepo.js` + `authSessionsRepo.js` + `adminSecurityRepo.js`.
3. **DB Tables:** `admin_users`, `staff`, `staff_auth`, `auth_sessions`, `auth_rate_limits`, `admin_security_events`, `admin_trusted_devices`.
4. **Security:** Scrypt verification, 5-attempt cooldown, CAPTCHA challenge, trusted-device recognition, HttpOnly + SameSite cookies, CSRF token issuance/verification, zero `appState` fallback.
5. **Tests:** `test_phase1f_auth_security.js`, `test_b7_a_v1_api_migration.js` (expanded without `authBridge` mock), Playwright login/logout E2E for Admin & Staff.

### Workstream C: Workforce Photo & Sync Independence (`workforceRouter` `opsBridge` Removal — 4 Endpoints)
1. **Current:** `POST /me/attendance/checkin|checkout` (when `photoBase64` present), `/me/dcc-completions`, `/me/sync-completions` call `deps.opsBridge`.
2. **Target:**
   - Check-in/out: Call `staffAttendanceService.submitStaffCheckIn` / `submitStaffCheckOut` directly in `workforceRouter.js` with `mediaUploadService.uploadPhoto`.
   - Offline Sync: Call `offlineSyncService.processCompletionBatch` directly in `workforceRouter.js` with `mediaUploadService.uploadPhoto` + `realtimeEventService`.
   - DCC Photo Completion: Extract `recordDailyCleanWithPhoto` from `server.js:7210` into `services/dccExecutionService.js` using `db.withTransaction`, `dccDailyJobsRepo`, `dccEntitlementService`, `mediaUploadService`, and `realtimeEventService`.
3. **Idempotency & Concurrency:** Preserve `clientMutationId` idempotency in `offlineSyncService` and `dcc_daily_jobs` unique `(vehicle_id, service_date)` / row locking.
4. **Security:** Staff IDOR (`staffId` derived strictly from `authContext.actor`, rejecting client-supplied spoofing), mandatory photo proof for `completed` DCC jobs.
5. **Tests:** `test_p0_e2e_offline_sync_qa.js`, `test_p0_e2e_completion_integrity_qa.js`, `test_geofence_browser_e2e.js`, `test_phase9_browser_e2e.js`.

### Workstream D: Ops DCC Override Independence (`opsRouter` `opsBridge` Removal — 1 Endpoint)
1. **Current:** `POST /api/v1/ops/dcc/reports/:id/status` checks `if (deps.opsBridge)` (`opsRouter.js:150`).
2. **Target:** Remove `opsBridge` branch; invoke `dccEntitlementService.overrideDccJobStatusWithEntitlement` inside `db.withTransaction` directly in `opsRouter.js` (with BU/City/Route scope check and mandatory `reason`).
3. **Tests:** `test_b5_c_dcc_entitlements.js`, `test_phase10_stage10_3_browser_e2e.js`.

### Workstream E: Bookings & Special Jobs Independence (`bookingsRouter` `opsBridge` Removal — 16 Endpoints)
1. **Current:** `bookingsRouter.js:988-1111` delegates 16 endpoints (`legacy-create`, `PATCH /:id`, `cancellation-preview`, `cancel-and-settle`, `service-jobs`, `special-jobs`, and 10 `special-jobs/:id/*` transitions) to `opsBridge`.
2. **Target:**
   - `cancellation-preview` & `cancel-and-settle`: Remove `if (deps.opsBridge)` so `bookingsRouter.js` uses its existing `bookingService` canonical path.
   - `legacy-create` & `PATCH /:id`: Extract `createBooking` and `updateBooking` from `server.js:9600,9989` into `services/bookingLifecycleService.js` (transactional entitlement/snapshot creation + audit log + BU/City scope check).
   - `service-jobs`, `special-jobs`, and 10 transitions (`assign`, `reassign`, `reschedule`, `start`, `proof-photos`, `complete`, `verify`, `reopen`, `cancel`, `fail`): Extract into `services/specialJobsService.js` using `serviceJobsRepo`, `jobExecutionLogsRepo`, `mediaUploadService`, `realtimeEventService`, and `entitlementService` inside `db.withTransaction`.
   - `contractsRouter.js` consumables (`/consumables/due`, `/consumables/watchlist`): Migrate queries to `entitlementEligibilityService` / canonical repo.
3. **Security & Concurrency:** Preserve Staff IDOR on `start`/`proof-photos`/`complete`/`cancel`/`fail`, D-17 RBAC on `assign`/`reassign`/`verify`/`reopen`, `SELECT ... FOR UPDATE` on job state transitions and entitlement consumption.
4. **Tests:** `test_booking_cancel_and_settle_qa.js`, `test_service_booking_and_lifecycle_qa.js`, `test_phase10_stage10_2_operational_modules.js`, Playwright E2E.

### Workstream F: Runtime `appState`, `local_data.json`, and `POST /api` Isolation (Pre-B7-C Verification)
1. **Current:** `server.js:1252` runs `loadLocalData()` unconditionally at module load; `POST /api` is mounted at `server.js:4226`.
2. **Target (B7-B1):** Guard `loadLocalData()` so it never runs when `isNeonConfigured()` is true (unless explicit `ALLOW_LOCAL_DATA_FALLBACK=1` in legacy unit tests), and verify zero runtime callers of `POST /api`, `authBridge`, or `opsBridge`.
3. **B7-C (Deferred until B7-B1 + B7-B pass):** Delete `POST /api` dispatcher, `appState`, `local_data.json` hooks, `public/admin-v2/*`, `public/js/app.js`, `public/js/staff-*.js`, `services/dccService.js`.

---

## 4. Database Ownership & Cleanup Plan

- **DB-DEV Safety:** No DDL, DML, reset, or seed during planning. All B7-B1 implementation targets existing canonical tables in `migrations/000_baseline.sql`–`075_b6_fuel_claims.sql`.
- **Active Canonical Tables (Retain & Authoritative):**
  - Org/Security: `business_units`, `cities`, `zones`, `admin_users`, `user_*_access`, `auth_sessions`, `auth_rate_limits`, `admin_security_events`, `admin_trusted_devices`, `staff_auth`, `admin_notifications`, `admin_notification_reads`, `app_settings`, `audit_logs`
  - CRM/Assets: `customers`, `service_locations`, `vehicles`, `solar_installations`, `solar_panel_count_history`
  - Catalogue/Pricing/Entitlements: `services`, `service_versions`, `service_categories`, `service_frequencies`, `packages`, `package_versions`, `package_items`, `addons`, `addon_versions`, `solar_plan_slabs`, `solar_quotes`, `purchase_snapshots`, `entitlement_accounts`, `entitlement_ledger`, `entitlement_visit_events`
  - Contracts: `contracts`, `contract_events`, `contract_amendments`, `contract_renewal_runs`, `contract_staff_assignments`, `solar_inspection_records`, `solar_visit_addons`
  - Bookings/Calendar/Execution: `bookings`, `booking_addons`, `booking_consumables`, `service_jobs`, `service_job_addons`, `job_execution_logs`, `dcc_daily_jobs`, `routes`, `route_stops`, `route_temp_assignments`, `operating_hours`, `operational_closures`, `slot_reservations`, `work_occurrences`, `work_assignments`, `carry_forward_obligations`, `work_substitution_history`
  - Workforce/Payroll: `staff`, `staff_attendance_logs`, `attendance_audit_events`, `attendance_geofences`, `attendance_geofence_audit_events`, `staff_operational_assignments`, `staff_employment_periods`, `staff_kyc_documents`, `staff_employment_audit_events`, `leave_requests`, `leave_types`, `shift_definitions`, `training_sessions`, `training_attendance`, `staff_weekly_off_schedules`, `staff_weekly_off_substitutions`, `staff_designations`, `payroll_runs`, `payroll_items`, `salary_settlements`, `staff_compensation_configs`, `fuel_claims`, `staff_advances`, `staff_advance_recoveries`, `staff_attendance_day_overrides`, `payroll_audit_events`
  - Finance: `payments`, `v_payments_effective`, `payment_allocations`, `payment_verification_events`, `payment_correction_events`, `invoices`, `invoice_lines`, `financial_ledger_entries`, `gst_tax_policies`, `receiving_accounts`, `refund_requests`, `write_off_records`, `document_sequences`
- **Unused / Duplicate Tables (Do NOT drop in B7-B1; evaluate for B7-C archive/drop):**
  - `leads`, `solar_pricing_tiers`, `subscriptions`, `subscription_vehicles`, `holiday_blackouts`, `staff_attendance_locations`, `designations`, `hybrid_packages`, `hybrid_memberships`, `hybrid_membership_*`, `package_benefits`, `package_redemption_logs`, `package_addons`, `package_pricing_rules`, `addon_service_applicability`, `customer_packages`, `legacy_service_mapping`, `marketing_tags`, `entity_marketing_tags`, `service_logs`, `service_executions`, `staff_route_sequences`, `staff_types`, `staff_type_*`, `staff_assignments`, `vehicle_segments`, `solar_verifications`.

---

## 5. Master Roadmap Reconciliation (SOT v1.2 Phases 2–11)

| Category | Phases / Capabilities |
|---|---|
| **Fully Implemented & Verified** | **Phase 3** (Catalogue, Versioning, Solar Slabs, Entitlements — except Coupons); **Phase 6** (Solar Contracts, Quotes, Half-Yearly/AMC Visits, Staff Solar Visits); **Phase 8** (Finance, GST Invoices, Payments, Allocations, Refunds, Reconciliation); **Phase 9** (Compensation, Fuel Claims, Advances, Payroll Runs & Settlements) |
| **Implemented but Legacy-Coupled (Resolved by B7-B1)** | **Phase 2** (CRM/Assets — `crmRouter` calls `adminService`); **Phase 4** (Bookings & Special Jobs — 16 `bookingsRouter` endpoints use `opsBridge`); **Phase 5** (DCC Engine — `opsRouter` override & `workforceRouter` DCC photo completion use `opsBridge`); **Phase 7** (Workforce & Staff PWA — photo check-in/out & sync-completions use `opsBridge`); **Phase 10** (Command Centre & Auth — 9 `authRouter` endpoints use `authBridge`) |
| **Functionally Incomplete** | **Phase 3 Coupons/Promotions (D-11):** `pricingService` has coupon math, but no `coupons` DB table, CRUD API, or Admin UI exists. **Phase 11 (Legacy Retirement):** `POST /api`, `local_data.json`, and legacy static files remain on disk pending B7-B1 & B7-B. |
| **Owner Policy Decisions Pending** | **D-01, D-02, D-12, D-19, D-20** (production solar slab method/rates, min billing units/amounts, GST/HSN/SAC rates); **D-03–D-07, D-09–D-10** (default operational policy confirmations); **D-11, D-13, D-14, D-15** (coupons, cancellation fees, reminder cadence, offline/evidence rules). |
| **Intentionally Deferred (Phases 12–15)** | **D-21–D-34:** Workstream A (WhatsApp BSP, Resend Email, SMS DLT), Workstream B (Owner-only Smart Assistant), Workstream C (Online Payment Gateway). |

---

## 6. Ordered Execution Sequence & Acceptance Criteria (B7-B1)

1. **Step 1 — Extract Shared Media & Realtime Services:** `mediaUploadService.js`, `realtimeEventService.js`.
2. **Step 2 — Decouple `authBridge` (9 endpoints):** Implement `authSessionService.js`, rewire `authRouter.js`, remove `authBridge` from `server.js` `deps`.
3. **Step 3 — Decouple `opsBridge` in `opsRouter` (1 endpoint) & `workforceRouter` (4 endpoints):** Direct `dccEntitlementService`, `dccExecutionService.js`, `staffAttendanceService`, `offlineSyncService`.
4. **Step 4 — Decouple `opsBridge` in `bookingsRouter` (16 endpoints) & `contractsRouter` consumables:** Implement `bookingLifecycleService.js` & `specialJobsService.js`; remove `opsBridge` from `server.js` `deps`.
5. **Step 5 — Decouple `adminService.js` CRM/Workforce & Guard `loadLocalData()`:** Move CRM & Workforce methods to canonical services; gate `loadLocalData()` when PG is configured.
6. **Step 6 — Verification:**
   - Assert `0` references to `authBridge` and `opsBridge` in `routes/v1/*` and `server.js`.
   - Run all backend unit/integration suites + `test_b7_a_v1_api_migration.js` (updated without bridge mocks) + Playwright E2E suites against DB-DEV (`ep-weathered-frost-bi6gwflo`).

---

## 7. Required Owner Approvals & Explicit No-Touch Boundaries

### Owner Approvals Required
1. Approve the **reconciled B7 gate sequence** (`B7-A [Closed]` → `B7-B [DB-DEV Blank Rehearsal]` + `B7-B1 [Backend Decoupling]` → `B7-C [Legacy Retirement]`).
2. Confirm whether **Coupons (D-11)** are required before production or deferred post-launch.
3. Provide/confirm production policy values for **D-01, D-02, D-12, D-13, D-15, D-19, D-20** prior to Production cutover.

### Explicit No-Touch Boundaries
- **Production & `.env.prod*`:** Strictly offline / untouched.
- **Railway & Google Sheets:** No deployments or configuration changes.
- **B7-C Legacy Deletion:** Prohibited until both B7-B1 and B7-B pass full acceptance.
- **Phases 12–15 (Workstreams A/B/C):** Out of scope.
