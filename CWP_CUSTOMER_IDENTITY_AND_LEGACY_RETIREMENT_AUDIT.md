# CWP — Customer Identity & Legacy Subscription Retirement: Architecture Audit

**Audit Date:** 2026-12-23  
**Scope:** Read-only repository audit + DB-DEV (`ep-weathered-frost-bi6gwflo`) read-only verification  
**Authoritative Baseline:** `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` (v1.2), `CWP_B9_1_MASTER_OWNER_DECISION_REGISTER.md`, `migrations/076_canonical_v2_reconciliation.sql`  
**Status:** **Awaiting Owner Approval** (No code, schema, or data modifications performed)

---

## 1. Executive Conclusions

1. **Legacy Subscription SQL (`services/adminService.js`) is 100% Dead or Partially Retired:**
   - Migration `migrations/076_canonical_v2_reconciliation.sql` already dropped `public.subscriptions`, `public.subscription_vehicles`, `public.staff_assignments`, `public.staff_route_sequences`, `public.service_logs`, `public.hybrid_packages`, and 22 other legacy tables (verified `to_regclass(...) IS NULL` on DB-DEV).
   - `db/repositories/index.js` no longer exports `subscriptions`, `subscriptionVehicles`, `staffAssignments`, `staffRouteSequences`, or `serviceLogs`.
   - Every legacy subscription/sequence/report function in `services/adminService.js` (`saveStaffSequence`, `resetStaffSequence`, `getDailyCleanReports`, `updateDailyCleanReportStatus`, `deleteDailyCleanReport`, `getDailyOperationsSummary`, `assignDailyCleanCustomer`, `unassignDailyCleanCustomer`, `getDailyCleanAssignments`, `assignCustomerService`, `stopCustomerService`) has **zero** callers in `/api/v1/*`, `admin-react/src/`, `staff-react/src/`, or scheduled jobs, and would throw `TypeError` or PostgreSQL `42P01` (`undefined_table`) if invoked.
   - The only two non-dead-code touches are:
     - `server.js:2708-2723` (`GET /api/staff-sequence` -> `adminService.getStaffSequence`), which is an unreferenced legacy endpoint with no React UI caller and crashes on `repos.staffRouteSequences` (`undefined`).
     - `services/dccCutoverService.js:56-62` (called by `POST /api/v1/contracts/admin/dcc-cutover` in `routes/v1/contractsRouter.js:202` and `admin-react/src/modules/ContractsPage.jsx:439`), which safely guards with `to_regclass('public.subscriptions') IS NOT NULL` and returns `0` when the table is dropped.

2. **Customer Merge Architecture Can Be Cleanly Eliminated:**
   - `POST /api/v1/crm/customers/merge`, `crmService.mergeCustomers()`, `crm.customer.merge` permission, `crm.customer.merged` outbox event, and the "Duplicates & Merge" modal in `admin-react/src/modules/CustomersPage.jsx` are self-contained and have no downstream operational dependencies.
   - `public.customers.merged_into_customer_id` and FK `customers_merged_into_customer_id_fkey` exist in the database (`migrations/000_baseline.sql:486,2806`, `migrations/051_phase2_crm_and_constraints.sql:37`) but are **never read or written** anywhere in `db/`, `services/`, `routes/`, or frontends (even `mergeCustomers()` never populated `merged_into_customer_id`).

3. **Customer Mobile Identity Integrity Has Critical Gaps Despite Existing DB Index:**
   - **DB-DEV already has `uq_customers_phone`** (`CREATE UNIQUE INDEX uq_customers_phone ON public.customers USING btree (phone) WHERE ((deleted_at IS NULL) AND (phone IS NOT NULL))`) and currently has `40` active customers, `0` active leads, and `0` non-canonical phones.
   - **Critical Gap 1 (Concurrent Race -> HTTP 500):** Application-level `findByPhone()` SELECT-before-INSERT/UPDATE checks in `adminService.saveCustomer()`, `adminService.updateCustomer()`, `adminService.updateLead()`, and `crmService.convertLead()` do not catch PostgreSQL `23505` (`unique_violation`). Concurrent requests with the same mobile number race past `findByPhone()` and fail with an unhandled HTTP `500` instead of a controlled HTTP `409`.
   - **Critical Gap 2 (Inconsistent Normalization):** `routes/v1/crmRouter.js` uses `normalizePhone10()` (permissive `digits.slice(-10)`), `server.js:2412` uses `rawPhone.replace(/\D/g, '').slice(-10)`, `services/crmService.js:172` (`convertLead`) does not normalize at all, and `db/repositories/customersRepo.js` does not normalize at the repository boundary. Only `services/adminService.js:67` (`normalizeIndianMobile()`) enforces strict Indian 10-digit mobile rules.
   - **Critical Gap 3 (Public Lead Endpoint Error Masking):** `server.js:2440-2454` catches/swallows `{ success: false, statusCode: 409 }` from `adminService.createCustomer(leadData)` and returns HTTP `200` with `{ success: true, lead: { success: false, ... } }`.

---

## 2. Phase A — Full Legacy SQL Dependency Audit

### 2.1 Canonical Replacements Verified

| Domain | Canonical Tables | Canonical Repository / Service / Router |
|---|---|---|
| **Contracts & Entitlements** | `public.contracts`, `public.purchase_snapshots`, `public.entitlement_accounts`, `public.entitlement_ledger` | `db/repositories/contractsPgRepo.js`, `db/repositories/catalogueEntitlementsPgRepo.js`, `services/contractService.js`, `services/dccContractService.js`, `services/dccEntitlementService.js`, `routes/v1/contractsRouter.js` |
| **Scheduled Work Occurrences** | `public.work_occurrences`, `public.work_substitution_history` | `db/repositories/bookingCalendarPgRepo.js`, `services/solarContractLifecycleService.js`, `services/dccRenewalService.js` |
| **Routes & Stops** | `public.routes`, `public.route_stops` (partial unique `uq_route_stops_active_vehicle` on `vehicle_id WHERE is_active = TRUE`) | `db/repositories/routesRepo.js`, `services/routeService.js`, `routes/v1/routesRouter.js` |
| **DCC Daily Assignment & Execution** | `public.dcc_daily_jobs`, `public.contract_staff_assignments`, `public.routes`, `public.route_stops` | `db/repositories/dccDailyJobsRepo.js`, `services/dccExecutionService.js`, `services/staffPortalService.js`, `routes/v1/opsRouter.js` |
| **On-Demand / Special Jobs** | `public.service_jobs`, `public.service_job_staff_assignments` | `db/repositories/serviceJobsRepo.js`, `services/specialJobsService.js`, `routes/v1/opsRouter.js` |

### 2.2 Legacy SQL Reference Classification Matrix

| # | File & Line | Function & SQL / Repo Operation | Exported? | Called by `server.js` / Router? | Called by React UI? | Called by Service / Job? | Tests / Scripts? | Reachable? | Canonical Replacement Exists? | Classification | Proposed Retirement Action |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | `services/adminService.js:794,802` | `getCustomerById()`: returns stub `subscriptions: []`, `subscriptionVehicles: []` | Yes | No (`routes/v1/crmRouter.js` uses `customersRepo` + `contractsPgRepo`) | No | No | Legacy tests | Dead path | Yes (`contractsPgRepo`) | **DEAD** | Remove stub fields or retire `getCustomerById` if unused after test cleanup |
| 2 | `services/adminService.js:1344-1355` | `updateCustomer()`: `to_regclass('public.hybrid_packages')` + `SELECT id FROM public.hybrid_packages` | Yes | Yes (`PATCH /api/v1/crm/customers/:id`) | Yes (Edit Customer) | No | `test_package_catalogue_alignment.js` | Yes (guarded, no-op since table dropped) | Yes (`catalogueService` / `contracts`) | **PARTIALLY RETIRED** | Remove `hybrid_packages` query guard once `packageType`/`packageName` legacy routing is fully retired |
| 3 | `services/adminService.js:1705` | `updateCustomer()`: comment referencing `subscription_vehicles` | Yes | Yes | Yes | No | No | Comment only | Yes (`route_stops` / `vehicles`) | **DEAD** (comment) | Update comment to reference `route_stops` / `dcc_daily_jobs` |
| 4 | `services/adminService.js:2973-2998` | `getStaffSequence()`: calls `repos.staffRouteSequences.getStaffRoute()` (undefined) | Yes | `server.js:2723` (`GET /api/staff-sequence`) | No | No | `tests/test_phase1f_workflows_and_sync.js`, `test_phase1g_admin.js` | Reachable via legacy `GET /api/staff-sequence`, **crashes with `TypeError`** | Yes (`routeService` + `routesRouter.js`) | **DEAD** | Remove `GET /api/staff-sequence` from `server.js`, `getStaffSequence` from `adminService.js`, and `securityPolicyService.js:217` |
| 5 | `services/adminService.js:3000-3061` | `saveStaffSequence()`: `SELECT ... FROM public.staff_assignments sa JOIN public.subscriptions sub ... LEFT JOIN public.subscription_vehicles sv ...` + `repos.staffRouteSequences.setStaffRoute()` | Yes | No | No | No | `tests/test_phase1f_workflows_and_sync.js`, `test_phase1g_admin.js`, `tests/legacy_quarantine/` | **Unreachable** (would crash `42P01` + `TypeError`) | Yes (`routeService.reorderRouteStops`) | **DEAD** | Delete `saveStaffSequence` from `adminService.js`, `server.js:954,3328`, `securityPolicyService.js:372` |
| 6 | `services/adminService.js:3063-3090` | `resetStaffSequence()`: `repos.staffRouteSequences.resetStaffRoute()` | Yes | No | No | No | `tests/legacy_quarantine/` | **Unreachable** (would crash `TypeError`) | Yes (`routeService`) | **DEAD** | Delete `resetStaffSequence` from `adminService.js`, `server.js:955,3329`, `securityPolicyService.js:373` |
| 7 | `services/adminService.js:3122-3259` | `getDailyCleanReports()`: `repos.serviceLogs.queryDailyCleanReports()` + `FROM public.subscription_vehicles sv JOIN public.subscriptions sub ... LEFT JOIN public.staff_assignments sa ... FROM public.staff_route_sequences ... WHERE NOT EXISTS (SELECT 1 FROM public.service_logs sl ...)` | Yes | No | No | Only `getDailyOperationsSummary` (also dead) | `tests/e2e_brd/`, `tests/legacy_quarantine/` | **Unreachable** (would crash `TypeError` + `42P01`) | Yes (`dccDailyJobsRepo` + `routes/v1/opsRouter.js`) | **DEAD** | Delete `getDailyCleanReports`, `computeConsecutiveTimes`, `getDailyOperationsSummary` from `adminService.js` and `securityPolicyService.js:183` |
| 8 | `services/adminService.js:3261-3345` | `updateDailyCleanReportStatus()` & `deleteDailyCleanReport()`: `repos.serviceLogs.*` | Yes | No | No | No | `tests/test_p0_*.js`, `tests/e2e_brd/` | **Unreachable** (would crash `TypeError`) | Yes (`dccExecutionService` + `opsRouter.js`) | **DEAD** | Delete both functions from `adminService.js` and `securityPolicyService.js:235,359` |
| 9 | `services/adminService.js:4339-4505` | `assignDailyCleanCustomer()`: `repos.subscriptions.*`, `public.subscription_vehicles`, `public.subscriptions`, `repos.staffAssignments.assignStaffToSubscription()`, `public.staff_route_sequences` | Yes | No | No | No | `tests/legacy_quarantine/` | **Unreachable** (would crash `TypeError` + `42P01`) | Yes (`routeService` + `dccContractService`) | **DEAD** | Delete `assignDailyCleanCustomer` from `adminService.js` and `securityPolicyService.js:334` |
| 10 | `services/adminService.js:4510-4582` | `unassignDailyCleanCustomer()`: `repos.subscriptions.*`, `public.subscription_vehicles`, `public.subscriptions`, `repos.staffAssignments.unassignSubscription()`, `public.staff_route_sequences` | Yes | No | No | No | `tests/legacy_quarantine/` | **Unreachable** (would crash `TypeError` + `42P01`) | Yes (`routeService` + `dccContractService`) | **DEAD** | Delete `unassignDailyCleanCustomer` from `adminService.js` and `securityPolicyService.js:335` |
| 11 | `services/adminService.js:4588-4700` | `getDailyCleanAssignments()`: `route_stops` + `bookings` + `EXISTS (SELECT 1 FROM public.subscription_vehicles sv JOIN public.subscriptions s ...)` | Yes | No | No | No | `tests/legacy_quarantine/`, `tests/test_staff_and_assign_jobs_metrics_qa.js` | **Unreachable** (would crash `42P01`) | Yes (`routeService.listRoutes` / `opsRouter.js`) | **DEAD** | Delete `getDailyCleanAssignments` from `adminService.js` and `securityPolicyService.js:217` |
| 12 | `services/adminService.js:4705-4946` | `assignCustomerService()`: `public.subscription_vehicles`, `public.subscriptions`, `repos.subscriptions.*`, `repos.subscriptionVehicles.*`, `repos.staffAssignments.*`, `public.staff_route_sequences` | Yes | No | No | No | Legacy tests | **Unreachable** (would crash `TypeError` + `42P01`) | Yes (`bookingService` / `contractService` / `specialJobsService`) | **DEAD** | Delete `assignCustomerService` from `adminService.js` and `securityPolicyService.js:342` |
| 13 | `services/adminService.js:4952-5025` | `stopCustomerService()`: `UPDATE public.subscriptions SET status = 'stopped'` + `repos.staffAssignments.unassignJob()` | Yes | No | No | No | `tests/test_p0_*.js`, `tests/legacy_quarantine/` | **Unreachable** (would crash `42P01`) | Yes (`contractService` / `bookingService.cancelBooking`) | **DEAD** | Delete `stopCustomerService` from `adminService.js` and `securityPolicyService.js:343` |
| 14 | `services/dccCutoverService.js:56-62` | `generateCutoverDryRun()`: `to_regclass('public.subscriptions')` + `SELECT count(*) FROM public.subscriptions` | Yes | Yes (`POST /api/v1/contracts/admin/dcc-cutover`) | Yes (`ContractsPage.jsx:439`) | No | Cutover dry-run tests | **ACTIVE** (safely guarded; returns `0` post-076) | N/A (read-only cutover inspection) | **PARTIALLY RETIRED** | Keep guarded or remove `legacyActiveSubscriptionsCount` once D-06 cutover is closed |
| 15 | `services/adminService.js:5146,5199` | `getDashboardSummary()`: `active_subscriptions_count` alias from `public.bookings` | Yes | No direct `/api/v1` caller found | No | No | No | **DEAD** (queries `bookings`, not `subscriptions`, just legacy naming) | Yes (`commandCentreService.js`) | **DEAD** | Rename metric or retire `getDashboardSummary` if unused |
| 16 | `admin-react/src/modules/OperationsPage.jsx:1106`, `RoutesPage.jsx:603` | UI subtitle text `"Active DCC subscriptions..."` | N/A | N/A | Yes (UI copy only) | N/A | N/A | UI display text | N/A | **PARTIALLY RETIRED** (copy) | Update copy to `"Active DCC contracts / bookings..."` |
| 17 | `scripts/cleanup_legacy_plans.js`, `scripts/clone_dev_to_prod.js`, `scripts/export_legacy_data.js`, `scripts/import_google_sheets_to_neon.js`, `scripts/migrate_split_shared_subscriptions.js` | Direct SQL/repo calls to `subscriptions`, `subscription_vehicles`, `staff_assignments`, `staff_route_sequences`, `service_logs` | N/A | No | No | No | Scripts only | Legacy migration/import scripts | Canonical `contracts` / `bookings` | **DEAD** (post-076) | Archive or mark retired; do not execute against post-076 DB |

*(Note: `services/adminPushService.js` uses `admin_push_subscriptions` for Web Push VAPID keys, which is unrelated to `public.subscriptions` and remains **ACTIVE**.)*

---

## 3. Phase B — Customer Merge Elimination Plan

### 3.1 Merge Dependency Matrix

| Layer | File & Line | Symbol / Component | Current Role | Retirement Action |
|---|---|---|---|---|
| **API Router** | `routes/v1/crmRouter.js:124-137` | `POST /api/v1/crm/customers/merge` | Calls `crmService.mergeCustomers()` | **Remove route** (returns 404/route-not-found; no dormant backdoor) |
| **API Router (Companion)** | `routes/v1/crmRouter.js:103-122` | `GET /api/v1/crm/customers/duplicates` | Used only by "Duplicates & Merge" modal | **Remove route** (or repurpose if duplicate scan is ever needed; currently only feeds merge UI) |
| **Service** | `services/crmService.js:285-409,546` | `mergeCustomers()` | Reassigns locations, vehicles, solars, bookings, jobs, payments; soft-deletes source; logs audit & emits `crm.customer.merged` | **Remove function & export** |
| **Service (Companion)** | `services/crmService.js:261-278,545` | `detectDuplicateCustomers()` | Only called by `GET /api/v1/crm/customers/duplicates` | **Remove function & export** (creation-time duplicate prevention uses `lookupPhoneMatch` / DB unique index) |
| **RBAC Matrix** | `services/orgScopeService.js:61,105` | `'crm.customer.merge'` (`superadmin`, `business_unit_admin`) | Grants merge permission | **Remove permission key** from all role maps |
| **Audit / Outbox Events** | `services/crmService.js:377,398` | `action: 'merge'`, `eventType: 'crm.customer.merged'` | Emitted on merge | **Remove emission**; historical `audit_logs` / `outbox_events` rows remain immutable |
| **Frontend (Admin React)** | `admin-react/src/modules/CustomersPage.jsx:32,64-120,404-415,607-708` | `canMerge`, `duplicatesOpen`, `executeMerge`, `"Duplicates & Merge"` button & dialog | UI for scanning duplicates & executing merge | **Remove state, handler, button, and `<Dialog>`**; rebuild `admin-react` |
| **Database Schema** | `migrations/000_baseline.sql:486,2806`, `migrations/051_phase2_crm_and_constraints.sql:37` | `public.customers.merged_into_customer_id` + `customers_merged_into_customer_id_fkey` | Nullable UUID self-FK (`ON DELETE RESTRICT`); **never read or written anywhere in codebase** | **Drop FK and column** in a new forward migration (`ALTER TABLE public.customers DROP CONSTRAINT IF EXISTS customers_merged_into_customer_id_fkey, DROP COLUMN IF EXISTS merged_into_customer_id;`) |
| **Tests** | `tests/test_phase2_d17_rbac.js:207`, `tests/test_phase2_platform_foundation.js:422-431,641-675` | Unit/RBAC tests for `mergeCustomers` & `/customers/merge` | Tests merge RBAC, cross-BU denial, outbox emission | **Remove merge test cases**; add test asserting `POST /api/v1/crm/customers/merge` returns `404` |

### 3.2 Migration & Rollback Plan (Merge Column Retirement)

- **Forward Migration (new `077_*.sql`):**
  ```sql
  BEGIN;
  ALTER TABLE public.customers
    DROP CONSTRAINT IF EXISTS customers_merged_into_customer_id_fkey,
    DROP COLUMN IF EXISTS merged_into_customer_id;
  COMMIT;
  ```
- **Rollback Plan:**
  - Since `merged_into_customer_id` is `NULL` on all rows (never populated), rollback only requires re-adding the nullable column and FK:
  ```sql
  BEGIN;
  ALTER TABLE public.customers
    ADD COLUMN IF NOT EXISTS merged_into_customer_id UUID NULL
    REFERENCES public.customers(id) ON DELETE RESTRICT;
  COMMIT;
  ```
- **Regression Coverage:** Verify ordinary customer creation (`POST /api/v1/crm/customers`), update (`PATCH /api/v1/crm/customers/:id`), lead conversion (`POST /api/v1/crm/leads/:id/convert`), and customer profile/service history (`GET /api/v1/crm/customers/:id`) pass without referencing `merged_into_customer_id`.

---

## 4. Phase C — Customer Mobile Identity Integrity

### 4.1 Current Lifecycle & Identified Gaps

```
Client Input (raw phone: "+91 98765-43210" / "09876543210" / "9876543210")
  │
  ├─► POST /api/v1/crm/customers (crmRouter.js:252)
  │     ├─ Uses permissive normalizePhone10() [digits.slice(-10)]  <-- GAP: accepts >12 digits / letters
  │     └─ Calls adminService.saveCustomer()
  │           ├─ Uses strict normalizeIndianMobile()
  │           ├─ SELECT findByPhone(normPhone) -> 409 if active customer or lead found
  │           └─ INSERT INTO public.customers (NO 23505 catch!)   <-- GAP: concurrent race -> HTTP 500
  │
  ├─► PATCH /api/v1/crm/customers/:id (crmRouter.js:294)
  │     ├─ No router-level normalization
  │     └─ Calls adminService.updateCustomer()
  │           ├─ Uses strict normalizeIndianMobile()
  │           ├─ SELECT findByPhone() -> 409 if other active customer or lead found
  │           └─ UPDATE public.customers (NO 23505 catch!)         <-- GAP: concurrent race -> HTTP 500
  │
  ├─► POST /api/v1/crm/leads (crmRouter.js:595) & PATCH /api/v1/crm/leads/:id (crmRouter.js:625)
  │     ├─ Uses permissive normalizePhone10()
  │     └─ Calls saveCustomer() / updateLead() (NO 23505 catch!)   <-- GAP: concurrent race -> HTTP 500
  │
  ├─► POST /api/v1/crm/leads/:id/convert (crmRouter.js -> crmService.convertLead:120)
  │     ├─ Raw string trim only: (convertData.phone || lead.phone || '').trim() <-- GAP: NO normalization!
  │     └─ Calls customersRepo.convertLeadToCustomer() (NO 23505 catch!)       <-- GAP: 500 on collision
  │
  └─► Public Website Lead (server.js:2412-2454)
        ├─ Uses rawPhone.replace(/\D/g, '').slice(-10)             <-- GAP: permissive normalization
        └─ Calls adminService.createCustomer(leadData)
              └─ Returns HTTP 200 even when saved.success === false <-- GAP: masks 409/400 as 200!
```

### 4.2 Database Uniqueness Findings (Verified on DB-DEV)

- **Existing Index:** `uq_customers_phone` already exists on `public.customers`:
  ```sql
  CREATE UNIQUE INDEX uq_customers_phone
    ON public.customers USING btree (phone)
    WHERE ((deleted_at IS NULL) AND (phone IS NOT NULL));
  ```
- **What this enforces:** At most **one** non-deleted row (`deleted_at IS NULL`) across both Customers (`is_lead = FALSE`) and Leads (`is_lead = TRUE`) can hold a given `phone` value. Soft-deleted records (`deleted_at IS NOT NULL`) do **not** block reuse of a mobile number.
- **What is missing at DB level:**
  1. No `CHECK` constraint enforcing canonical 10-digit format (`phone ~ '^[6-9][0-9]{9}$'`) on non-deleted rows (optional hardening after preflight).
  2. Application code does not map PostgreSQL `23505` (`uq_customers_phone`) to HTTP `409`.

### 4.3 Target Architecture for Mobile Identity Integrity

1. **Single Canonical 10-Digit Normalizer (`utils/phoneUtils.js` or shared module):**
   - Extract `normalizeIndianMobile(value)` and `isValidIndianMobile(value)` (currently in `services/adminService.js:67-86`) into a shared utility used by `routes/v1/crmRouter.js` (replacing `normalizePhone10`), `server.js` (replacing `.slice(-10)`), `services/adminService.js`, `services/crmService.js`, `db/repositories/customersRepo.js`, and `scripts/import_google_sheets_to_neon.js`.
   - Canonical format: 10 digits matching `/^[6-9]\d{9}$/` (strips leading `+91`, `91` for 12 digits, `0` for 11 digits; rejects letters, non-`+91` country codes, and invalid lengths).
2. **Repository-Boundary Normalization (`db/repositories/customersRepo.js`):**
   - Normalize `phone` in `createCustomer()`, `updateCustomer()`, `convertLeadToCustomer()`, and `findByPhone()` so direct repository callers or scripts cannot insert unnormalized formats (`+91...`, spaces, dashes).
3. **PostgreSQL `23505` -> Controlled HTTP `409` Mapping:**
   - Wrap `INSERT`/`UPDATE` in `customersRepo` (or `saveCustomer`, `updateCustomer`, `updateLead`, `convertLead`) to catch `err.code === '23505'` (specifically `err.constraint === 'uq_customers_phone'`).
   - Inside the catch (outside the aborted TX, using a fresh query), call `lookupPhoneMatch(normPhone)` to determine whether the conflicting active row is a `customer` or `lead`, and return/throw a structured `409` domain error (`duplicateType: 'customer' | 'lead'`, `match`, actionable message directing Lead conversion if `is_lead === true`).
4. **Lead Conversion & Customer Update Consistency:**
   - In `crmService.convertLead()`, normalize and validate `convertData.phone || lead.phone` with `isValidIndianMobile` / `normalizeIndianMobile` before calling `convertLeadToCustomer`.
   - In `server.js:2440-2454` (public lead submission), honor `saved.statusCode` (e.g., `409` / `400`) instead of returning `200`.
5. **Soft-Deleted Record Policy:**
   - Keep `WHERE deleted_at IS NULL AND phone IS NOT NULL` on `uq_customers_phone`: archived/soft-deleted records release the mobile number for clean re-onboarding.
6. **Legacy Formatting & Preflight Check:**
   - DB-DEV currently has `0` non-canonical phones (`40/40` valid). Before deploying to any other environment, run a read-only preflight query for `deleted_at IS NULL AND phone IS NOT NULL AND phone !~ '^[6-9][0-9]{9}$'` and duplicate normalized phones.

---

## 5. Phase D — Consolidated Change & Verification Plan

### 5.1 Exact Files & Tables to Change (Upon Owner Approval)

| Area | Target | Change Summary |
|---|---|---|
| **Legacy SQL Removal** | `services/adminService.js`, `server.js`, `services/securityPolicyService.js` | Remove 11 dead subscription/sequence/report functions (`getStaffSequence`, `saveStaffSequence`, `resetStaffSequence`, `getDailyCleanReports`, `updateDailyCleanReportStatus`, `deleteDailyCleanReport`, `getDailyOperationsSummary`, `assignDailyCleanCustomer`, `unassignDailyCleanCustomer`, `getDailyCleanAssignments`, `assignCustomerService`, `stopCustomerService`), `GET /api/staff-sequence`, and their `securityPolicyService` registrations |
| **UI Copy Cleanup** | `admin-react/src/modules/OperationsPage.jsx`, `RoutesPage.jsx` | Replace `"Active DCC subscriptions"` subtitle text with canonical `"Active DCC contracts / bookings"` |
| **Merge Removal (Backend)** | `routes/v1/crmRouter.js`, `services/crmService.js`, `services/orgScopeService.js` | Remove `POST /customers/merge`, `GET /customers/duplicates`, `mergeCustomers()`, `detectDuplicateCustomers()`, and `crm.customer.merge` permission |
| **Merge Removal (Frontend)** | `admin-react/src/modules/CustomersPage.jsx` | Remove `canMerge`, `"Duplicates & Merge"` button, and merge dialog; rebuild `public/admin-react/` |
| **Merge Removal (Schema)** | `migrations/077_retire_customer_merge_and_harden_phone.sql` (new) | Drop `customers_merged_into_customer_id_fkey` and `merged_into_customer_id` |
| **Mobile Identity Integrity** | `utils/phoneUtils.js` (new), `routes/v1/crmRouter.js`, `services/adminService.js`, `services/crmService.js`, `db/repositories/customersRepo.js`, `server.js` | Unify `normalizeIndianMobile()`, normalize in `convertLead` and `customersRepo`, map PG `23505` (`uq_customers_phone`) to HTTP `409`, fix `server.js:2447` status handling |

### 5.2 Regression & Concurrency Test Plan

1. **Legacy Retirement Verification:**
   - Assert `adminService` no longer exports retired subscription/sequence functions and `GET /api/staff-sequence` is removed.
   - Verify `admin-react` and `staff-react` build cleanly (`npm run build:admin`, `npm run build:staff`, `npm run typecheck:staff`).
2. **Merge Retirement Verification:**
   - Assert `POST /api/v1/crm/customers/merge` returns `404`.
   - Assert `crm.customer.merge` is absent from `orgScopeService` role matrices.
   - Verify ordinary customer create, update, lead conversion, and customer profile/history endpoints pass.
3. **Mobile Identity & Concurrency Verification:**
   - Unit tests for `normalizeIndianMobile` (`+91 98765-43210`, `09876543210`, `919876543210` -> `9876543210`; reject `1234567890`, `+1-9876543210`, `9876543210123`, letters).
   - **Concurrency test (DB-DEV):** Fire `Promise.all` with 2–5 simultaneous `POST /api/v1/crm/customers` requests using the same mobile number (in different formats, e.g., `9876543210` and `+91 9876543210`). Assert **exactly 1** succeeds (`201`) and all others return controlled HTTP **`409`** (zero `500` errors).
   - **Lead collision & conversion:** Creating a customer with an existing active Lead's mobile returns `409` (`duplicateType: 'lead'`); converting that Lead via `POST /api/v1/crm/leads/:id/convert` succeeds idempotently.
   - **Soft-delete reuse:** Soft-deleting a customer allows creating a new customer with the same mobile number (`201`).

### 5.3 Risks & Unresolved Questions

1. **D-06 Legacy DCC Cutover (`dccCutoverService.js`):** `ContractsPage.jsx` still exposes the "Cutover Dry-Run" modal (`POST /api/v1/contracts/admin/dcc-cutover`), which queries `public.bookings` and checks `to_regclass('public.subscriptions')`. Confirm whether `legacyActiveSubscriptionsCount` should remain as `0` until D-06 is formally closed.
2. **Legacy Test Suite Cleanup:** Several files in `tests/legacy_quarantine/`, `tests/e2e_brd/`, and `tests/test_p0_*.js` still reference `stopCustomerService`, `getDailyCleanReports`, `updateDailyCleanReportStatus`, `deleteDailyCleanReport`, `saveStaffSequence`, and `mergeCustomers`. Confirm whether legacy test files should be updated/archived alongside code removal.
3. **Production Preflight:** Before applying `077` or strict mobile `CHECK` constraints to Production (when authorized), a read-only preflight must verify zero duplicate or non-canonical `phone` rows exist in Production `public.customers`.
