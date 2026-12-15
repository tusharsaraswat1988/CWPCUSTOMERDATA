# CWP Phase 0 — Task 04: Core Business Domain & Workflow Forensic Audit

**Document ID:** `CWP_PHASE0_TASK04_CORE_BUSINESS_DOMAIN_WORKFLOW_AUDIT`  
**Phase / Task:** Phase 0 — Discovery, Audit and Architecture Freeze (Task 04)  
**Date:** 15 December 2026  
**Repository:** `https://github.com/tusharsaraswat1988/CWPCUSTOMERDATA.git` (`D:/cwp customer data app`)  
**Branch / Commit:** `main` @ `306728666dd46929739b6e2e4cd4b58aa3c7b0d5`  
**Governing Baselines:** `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` (v1.2), Task 01 Baseline, Task 02 Database Audit, Task 03 API/Auth/Security Audit  
**Audit Mode:** Strictly read-only static forensic inspection. Zero application edits, zero schema/SQL execution, zero Playwright/live server runs.

---

## 1. Executive Summary

End-to-end forensic tracing (`Frontend → POST /api / REST → server.js Handler → Service → Repository → PostgreSQL Schema`) across the five core CWP business domains confirms that while several individual primitives are well-engineered (most notably `customers`/`service_locations`/`vehicles`/`solar_installations` composite FKs in `001_brd_schema.sql`, atomic row-locking in `bookingService` and `paymentService`, `routeService` stop management, and `dcc_daily_jobs` IST date derivation + `client_mutation_id` idempotency), **core business workflows suffer from severe UI-to-backend mismatches, broken legacy couplings, missing business engines, and conflicting implementations**:

1. **Catalogue UI-to-Backend Disconnect & Historical Mutation (Domain B):**
   - `v2-see-services.js` (`lines 826–872`) collects service model, checklist, photo requirements, city/zone applicability, and duration in the UI, builds a rich payload, **discards it**, sends only `{ id, name, category, description, is_active }` to `saveService`, and calls hard `DELETE` (`deleteService`) from a UI button labelled *"Retire Service"*.
   - `v2-see-addons.js` (`lines 432–440`) discards its full payload and references undeclared JS variables (`price`, `status`), triggering a `ReferenceError` on save; meanwhile `booking_addons` has **zero** `per_visit` consumption tracking.
   - `catalogRepo.savePackage` (`lines 259, 292–331`) overwrites packages without versioning and mutates active customer `booking_consumables.total_qty` and `bookings.total_count`/`remaining_count`.
2. **Broken & Bypassed Booking / Slot / Settlement Workflows (Domain C):**
   - `v2-bookings.js:3128-3157` calls `createServiceBooking` (`bookingService.createBooking`), which for non-DCC work creates **only** a `service_jobs` row (no `bookings` commercial record), drops `addonIds` completely, and drops `servicePrice`/`paymentStatus` on `service_jobs`.
   - Operating hours, 15-minute duration increments, closures, Sunday rules, and the historical **8-concurrent-bookings** slot capacity limit are **completely absent** from the backend and `v2-bookings.js` (`index.html:10121` uses hardcoded 2-hour `<option>` labels).
   - `cancelAndSettleCentralBooking` (`bookingService.js:1679-1695`) mutates `bookings.total_amount` and `payment_status` directly outside the Phase 1A `payments` ledger; `completeSpecialJob`, `bookingService.completeJob`, and `offlineSyncService` can complete work while skipping/swallowing `booking_consumables` deductions.
   - Hourly auto-verify cron (`server.js:10752`) calls nonexistent `repos.serviceJobs.autoVerifyCompleted` (actual method is `autoVerifyExpiredJobs`), silently no-oping.
3. **Incomplete DCC Recurring Engine & Broken Admin Assignment Flows (Domain D):**
   - `dccDailyJobsRepo.generateForDate` (`lines 44–179`) generates only `daily` and `alternate` (`diffDays % 2 === 0`) jobs: **no anniversary cycle** (`29/30/31` month-end handling), **no configurable weekly off**, **no closure exclude-vs-reschedule workflow**, **no company-missed carry-forward queue**, and **no `customer_unavailable` vs `customer_skipped` vs `company_missed` status separation** (`001` CHECK allows only `auto_generated`, `completed`, `car_not_available`, `missed`).
   - `server.js:10738` calls undefined `dccService.markMissedJobs()` (while `dccDailyJobsRepo.sweepMissedForDate` sits unused), `adminService.deleteDailyCleanReport` (`line 2700`) calls removed `repos.serviceLogs`, and `v2-assign-jobs.js` (`lines 883, 1118`) calls `assignDailyCleanCustomer` / `unassignDailyCleanCustomer` (`adminService.js:3683, 3854`), which still invoke removed `repos.subscriptions` and `repos.staffAssignments`.
4. **Solar Quoting Conflict & Missing AMC Contracts (Domain E):**
   - `v2-bookings.js:2972-2985` **hardcodes stale slab brackets and rates** (`<=15 → ₹60`, `<=30 → ₹35`, `<=50 → ₹50`, `<=100 → ₹25`, `101+ → ₹45`), conflicting directly with `solar_pricing_tiers` + `catalogRepo.calculateSolarQuote` used by `createBooking` and `convertLead`.
   - Only one pricing formula (`Math.max(floor, panels * rate) * visitCount`) exists; half-yearly custom visit contracts, annual panel-based vs per-visit vs negotiated fixed AMC contracts, minimum-billing granularity, and immutable quote/contract snapshots do not exist.
5. **Broken QA Test References (Cross-Domain):** Existing tests `test_packages_and_entitlements_qa.js` and `test_dcc_core_operations_qa.js` require deleted `services/packageService` / `017_create_packages_and_entitlements.sql` or rely on `USE_LOCAL_*_TEST` in-memory mocks.

---

## 2. Repository & Commit Verification

Verified via `git remote -v`, `git branch --show-current`, `git rev-parse HEAD`, and `git status --short`:
- **Remote (`origin`):** `https://github.com/tusharsaraswat1988/CWPCUSTOMERDATA.git` (fetch & push)
- **Local Workspace:** `D:/cwp customer data app`
- **Branch:** `main`
- **HEAD Commit:** `306728666dd46929739b6e2e4cd4b58aa3c7b0d5` *(matches Task 01, 02, and 03 baselines exactly)*
- **Working Tree:** Only untracked markdown specs/audits (`CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md`, `docs/audits/CWP_PHASE0_TASK01_*.md` through `TASK03_*.md`, and this Task 04 report). Zero tracked files modified.
- **Baselines Read:** `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` (v1.2) and Task 01–03 audit reports were all present and read.

---

## 3. Scope and Methodology

Every domain workflow was traced statically across all architectural layers:
1. **Frontend UI:** `public/admin-v2/index.html`, `public/admin-v2/js/v2-*.js`, `public/js/staff-portal.js`, `home.js`.
2. **Transport / Handler:** `server.js` REST routes & `POST /api` action handlers.
3. **Domain Services:** `adminService.js`, `bookingService.js`, `dccService.js`, `routeService.js`, `offlineSyncService.js`, `staffPortalService.js`, `paymentService.js`.
4. **Repositories & Database:** `db/repositories/*.js` and migrations `001_brd_schema.sql`, `033`–`048`.

**Epistemic labels used throughout:**
- **Verified source-code finding:** Observed directly in source files and line numbers inspected in this session.
- **Inferred risk:** Consequence logically deduced from observed code without executing a live database/browser run.
- **Unverified runtime behaviour:** Live production database row counts, production legacy tables (`subscriptions`, `hybrid_packages`), and live Cloudinary/Google Indic HTTP calls were not executed under read-only constraints.

---

## 4. Domain-by-Domain Findings

### Domain A — CRM & Customer Management

#### Customer-Asset Relationship Diagram *(Verified Current Implementation)*

```mermaid
erDiagram
    CUSTOMERS ||--o{ SERVICE_LOCATIONS : "has many (id, customer_id)"
    CUSTOMERS ||--o{ VEHICLES : "owns many (registration_no unique per cust)"
    CUSTOMERS ||--o{ SOLAR_INSTALLATIONS : "owns many (panel_count > 0)"
    SERVICE_LOCATIONS ||--o{ VEHICLES : "hosts (composite FK)"
    SERVICE_LOCATIONS ||--o{ SOLAR_INSTALLATIONS : "hosts (composite FK)"
    CUSTOMERS ||--o{ BOOKINGS : "has many"
    VEHICLES ||--o{ BOOKINGS : "optional vehicle_id"
    SOLAR_INSTALLATIONS ||--o{ BOOKINGS : "optional solar_id"
```
*(Note: Lead and Customer share the same `public.customers` row (`is_lead` boolean). Composite FKs in `001` prevent attaching Vehicle A of Customer 1 to Location B of Customer 2, though `updateCustomer` and `saveCustomer` still exhibit single-asset `[0]` assumptions in several branches.)*

#### Domain A Findings

- **Finding ID:** `DOM-A-01` | **Severity:** `HIGH` | **Status:** Verified source-code finding
  - **Domain / Workflow:** CRM / Lead Conversion (`convertLead`)
  - **Location:** `services/adminService.js` → `convertLeadToCustomer` (`3190–3336`), `createConversionBooking` (`3042–3185`); `server.js` (`4463–4480`)
  - **Current implementation:** `convertLeadToCustomer` updates `is_lead = FALSE`, `lead_stage = 'converted'`, appends `[Converted ...]` notes, and if `packageId` or `serviceId` is present calls `createConversionBooking()`. Neither `convertLeadToCustomer` nor `repos.customers.convertLeadToCustomer` (`customersRepo.js:245-264`) checks if the record is already converted (`customer.is_lead === false`), and `server.js:4472` passes hardcoded `'admin'` instead of `adminSess.username`.
  - **Expected business behaviour (§4.1):** Lead conversion must be idempotent, prevent duplicate bookings/conversions, preserve full attribution (who converted and when), and preserve source/follow-up history.
  - **Actual gap or defect:** Repeated `convertLead` calls succeed silently and create **duplicate `bookings` rows**; actor attribution (`changed_by`) is overwritten as `'admin'`. Furthermore, `createConversionBooking:3141` computes `endDate = startMs + validityDays * 86400000` (fixed days, not anniversary).
  - **Business / Data-integrity impact:** Double-click or retry creates duplicate active bookings/consumables; audit logs misattribute conversions.
  - **Related findings:** Task 03 `S-03`/`Observability`.
  - **Recommended architectural direction:** Enforce state-guard (`WHERE is_lead = TRUE`) + idempotency key on `convertLead`, separate `leads` and `lead_conversions` entities, and attribute `adminSess.username`.

- **Finding ID:** `DOM-A-02` | **Severity:** `MEDIUM` | **Status:** Verified source-code finding
  - **Domain / Workflow:** CRM / Lead Capture, Source, Follow-up, Stage Validation & Merge
  - **Location:** `server.js` (`POST /api/leads` `2818–2892`, `updateLeadStage` `4558–4595`, `saveLead` `5653–5811`, `updateLead` `4598–4716`); `services/adminService.js` (`689–709`, `2954–2965`); `db/repositories/customersRepo.js` (`114–243`)
  - **Current implementation:**
    1. `customers.lead_source` exists in `033`, and `customersRepo.createCustomer` accepts `leadSource`, **but `POST /api/leads`, `adminService.saveCustomer`, and `adminService.updateLead` never pass `leadSource`**. No `follow_up_date` or `assigned_owner_id` column exists in `customers`.
    2. `POST /api/leads` (`2853–2882`) falls back to appending into in-memory `appState.customers` on any Neon error without rate limiting or duplicate phone check (`server.js:2870-2882`).
    3. `updateLeadStage` (`4558–4576`) accepts any arbitrary `stage` string without validating allowed transitions, without checking `is_lead = TRUE` (can mutate converted customers), and without requiring lost reasons.
    4. `customersRepo.createCustomer` (`114–156`) & `updateCustomer` (`158–243`) silently ignore `altPhone`, `sourceSheetName`, `sourceRowIndex`, `addressHi`, `secondaryAddressHi`, and `panelCount` passed by `adminService.js` (`693–708`, `1165–1174`). No customer merge workflow exists anywhere in backend or UI.
  - **Expected business behaviour (§4.1–4.2):** Validated lead stage state machine, lead source/follow-up/owner tracking, alternate contact support, and audited duplicate resolution/merge.
  - **Recommended architectural direction:** Model `leads` separately with enforced transition validation, follow-up tasks, `lead_source` capture, explicit `alt_phone` persistence, and controlled merge service.

- **Finding ID:** `DOM-A-03` | **Severity:** `HIGH` | **Status:** Verified source-code finding
  - **Domain / Workflow:** CRM / Multi-Asset Updates, Soft-Deletion & Single-Asset Assumptions
  - **Location:** `services/adminService.js` (`updateCustomer` `1414, 1442–1480, 1504–1650`); `server.js` (`saveCustomerLocation` `7653–7701`, `deleteCustomerLocation` `7712–7740`, `deleteVehicle` `7809–7828`, `saveSolarInstallation` `7868–7875`)
  - **Current implementation:**
    1. **`saveSolarInstallation` Create drops `kwLoad` (`server.js:7868-7875` vs `solarInstallationsRepo.js:54`):** Create passes `capacityKw` and `roofType`, whereas `solarInstallationsRepo.createSolarInstallation` destructures `kwLoad` (`null` every time on create!).
    2. **`deleteVehicle` (`server.js:7816`) & `deleteSolarInstallation` (`7893`):** Directly soft-delete the asset without checking or deallocating active `bookings`, active `route_stops`, or open `service_jobs`/`dcc_daily_jobs`! (`adminService.updateCustomer:1487-1500` cancels bookings when removing from `vehicles[]`, but direct `deleteVehicle` action bypasses it!)
    3. **`deleteCustomerLocation` (`7728`):** Checks `vehicles` and `solar_installations` references, but does not check active `bookings` or open `service_jobs` referencing `location_id`. `saveCustomerLocation` update (`7654`) does not verify `locId` belongs to `cust.id`.
    4. **Single-asset `[0]` fallback assumptions (`adminService.js:1508-1538, 1596-1645`):** String-based vehicle fallback edits `existingVehs[0]`, non-DCC update edits `existingJobs[0]`, and adding a new vehicle inside `updateCustomer` (`1414, 1463`) blindly creates a new `bookings` row cloning `activeBookingForVehs.package_id`.
    5. **`updateCustomer:1088` fresh-DB crash:** Queries `SELECT * FROM public.customers WHERE source_row_index = $1` (column absent in `001_brd_schema.sql`).
  - **Expected business behaviour (§4.3):** Customers own multiple independent vehicles and solar sites with consistent lifecycle checks, preserved historical links, and explicit asset selection per booking.
  - **Recommended architectural direction:** Standardize asset mutations through domain services that verify ownership, guard active bookings/stops on deactivation, and eliminate `[0]` heuristics.

- **Finding ID:** `DOM-A-04` | **Severity:** `CRITICAL` | **Status:** Verified source-code finding *(Cross-ref Task 03 S-02)*
  - **Domain / Workflow:** CRM / Customer Data Exposure
  - **Location:** `server.js` (`GET /api/customers` `2709–2731`), `services/adminService.js` (`getAllCustomers` `166–544`)
  - **Current implementation:** Any authenticated `staffSess` can call `GET /api/customers` and receive all customers, phones, emails, addresses, and booking data.
  - **Recommended architectural direction:** Restrict `GET /api/customers` to `adminSess` only and apply RBAC + city/BU scoping.

---

### Domain B — Services, Packages, Add-ons & Catalogue

- **Finding ID:** `DOM-B-01` | **Severity:** `CRITICAL` | **Status:** Verified source-code finding
  - **Domain / Workflow:** Catalogue / Services & Add-ons Admin UI vs Backend Contract
  - **Location:** `public/admin-v2/js/v2-see-services.js` (`826–872`, `983–1011`), `public/admin-v2/js/v2-see-addons.js` (`172–215`, `385–452`, `511–527`), `server.js` (`7393–7411`, `7480–7497`, `7531–7593`), `db/repositories/catalogRepo.js` (`81–134`, `469–516`)
  - **Current implementation:**
    1. `v2-see-services.js` builds a payload (`826–861`) containing `serviceModel`, `expectedDurationMinutes`, `checklistRequirements`, `photoRequirements`, `cityZoneApplicability`, `nameHi`, `tagline`, `details`—then throws it away and posts only `{ id, name, category, description, is_active }` to `saveService` (`864–872`). Service prices (`price_5_seater`, `price_5_plus_seater`) are not even sent!
    2. Clicking **"Retire Service"** (`v2-see-services.js:983-1003`) promises purchase snapshots stay intact, then calls `deleteService` (`catalogRepo.js:132` runs `DELETE FROM public.services`). Same for **"Retire Add-on"** (`v2-see-addons.js:516` → `deleteAddon` → `DELETE FROM public.addons`).
    3. `v2-see-addons.js:saveAddon` (`385–440`) declares `defaultPrice` (`line 392`) and `payload.status` (`line 419`), **never declares local `price` or `status`**, and then references `{ price, is_active: status !== 'retired' }` at `lines 436–438` → **guaranteed JS `ReferenceError` on save!**
    4. `v2-see-packages.js` displays hardcoded `v${pkg.version || 1}` (`line 139`) while no version column exists in DB.
  - **Expected business behaviour (§5.1–5.2, §5.4):** Full catalogue attributes persisted, soft-retirement instead of hard `DELETE`, functioning add-on save, and real versioned definitions.
  - **Recommended architectural direction:** Restore explicit service/addon schema columns (versioning, duration, photo/checklist policies, city/zone eligibility, soft retirement) and align UI payloads to canonical APIs.

- **Finding ID:** `DOM-B-02` | **Severity:** `CRITICAL` | **Status:** Verified source-code finding *(Cross-ref Task 02 R-02)*
  - **Domain / Workflow:** Catalogue / Package Immutability & Versioning
  - **Location:** `server.js` (`savePackage` `7413–7430`), `db/repositories/catalogRepo.js` (`savePackage` `199–337`)
  - **Current implementation:** Editing a package updates `public.packages` in place, deletes and re-inserts all `package_items` (`line 259`), and executes `UPDATE public.booking_consumables ...` + `UPDATE public.bookings ...` (`lines 292–331`) altering active customer entitlements! Furthermore, `048` / `savePackage:280` coerces non-DCC `daily`/`alternate` items silently to `'one_time'`.
  - **Expected business behaviour (§5.2):** Editing a package creates a new version/revision; purchased entitlements retain their purchase snapshot and never mutate silently.
  - **Recommended architectural direction:** Introduce `package_versions` + `package_version_items` + `purchase_snapshots` and treat published versions as immutable.

- **Finding ID:** `DOM-B-03` | **Severity:** `HIGH` | **Status:** Verified source-code finding *(Cross-ref Task 02 §6.D)*
  - **Domain / Workflow:** Add-ons / `per_visit` Consumption & Attachment
  - **Location:** `001_brd_schema.sql` (`booking_addons` `289–297`), `db/repositories/bookingsRepo.js` (`400–416`), `services/bookingService.js` (`createBooking` `267–564`), `public/admin-v2/js/v2-bookings.js` (`3146`)
  - **Current implementation:**
    1. `v2-bookings.js:3146` sends `addonIds` to `createServiceBooking` (`bookingService.createBooking`), which **completely ignores `addonIds`**!
    2. Even on `createBooking` (`server.js:8666-8680`), `booking_addons` only stores `(booking_id, addon_id, quantity, unit_price)` with **no frequency, no package-level vs visit-level distinction, no `reserved_qty`/`consumed_qty`, no staff confirmation UI, and no release on cancellation**.
  - **Expected business behaviour (§5.4):** Add-ons attached to bookings or packages track `per_visit` entitlement reservation and consumption only when confirmed performed on a visit, preventing duplicate deductions.
  - **Recommended architectural direction:** Implement `booking_addon_entitlements` + append-only consumption events tied to `service_jobs` completion & staff confirmation.

- **Finding ID:** `DOM-B-04` | **Severity:** `CRITICAL` | **Status:** Verified source-code finding *(Cross-ref Task 03 S-06)*
  - **Domain / Workflow:** Pricing Integrity / Client-Trusted Prices & Coupons
  - **Location:** `server.js` (`createBooking` `8663, 8677, 8703`, `updateBooking` `8405–8418`), `services/bookingService.js` (`459–460`), `migrations/001_brd_schema.sql` (`homepage_settings.coupons_json` `569`)
  - **Current implementation:**
    - `createBooking` (`server.js:8677`) trusts `a.unitPrice ?? a.unit_price` from the request payload (`₹0` override possible); line `8663` hardcodes `800`/`500` instead of reading `svc.price_5_seater`/`price_5_plus_seater` (unlike `createConversionBooking:3128-3132` which checks `svc` first!); line `8703` accepts client `paymentStatus`.
    - `createServiceBooking` (`bookingService.js:459-460`) takes client `servicePrice` & `paymentStatus` for DCC and discards them on `service_jobs`.
    - **Coupons/Discounts:** Zero coupon/discount tables or redemption logic exist outside `homepage_settings.coupons_json`.
  - **Expected business behaviour (§5.5, §12.3):** All pricing, discounts, coupons, and taxes calculated server-side from versioned catalogue policies; payment status derived strictly from the payment ledger.

---

### Domain C — Booking Lifecycle & Scheduling

- **Finding ID:** `DOM-C-01` | **Severity:** `CRITICAL` | **Status:** Verified source-code finding
  - **Domain / Workflow:** Bookings / Admin V2 `createServiceBooking` Commercial-vs-Job Overload & Missing Ledger
  - **Location:** `public/admin-v2/js/v2-bookings.js` (`3050–3157`), `server.js` (`createServiceBooking` `9170–9213`), `services/bookingService.js` (`createBooking` `267–564`), `db/repositories/serviceJobsRepo.js` (`createJob` `184–240`)
  - **Current implementation:** When Admin V2 creates a new one-time or standalone service booking (`createServiceBooking`), `bookingService.createBooking` only calls `repos.serviceJobs.createJob` (`499–513`) and **never creates a `public.bookings` purchase/order row** (unless redeeming an existing `entitlementAccountId`). `service_jobs` has no `total_amount` or `payment_status` column, so `servicePrice`, `paymentStatus`, and `addonIds` sent by `v2-bookings.js` are dropped; payments cannot even be allocated to that standalone job (`payment_allocations.booking_id` requires a `bookings.id`!). Moreover, `serviceJobsRepo.createJob:220` inserts `scheduled_time`, which does not exist in `001` or `033`–`048` (`Task 02 R-01`).
  - **Expected business behaviour (§3, §7.1):** Clear purchase/booking vs work-occurrence separation: every commercial sale creates a booking/order + advance invoice/payment target, which spawns one or more scheduled work occurrences.
  - **Recommended architectural direction:** Always create commercial `orders`/`bookings` for purchases, spawn `work_occurrences` for visits, and fix `service_jobs.scheduled_time` drift.

- **Finding ID:** `DOM-C-02` | **Severity:** `CRITICAL` | **Status:** Verified source-code finding
  - **Domain / Workflow:** Scheduling & Slot Engine / Operating Hours, Closures, 15-Min Increments & Concurrency
  - **Location:** `public/admin-v2/index.html` (`10119–10128`, `10300–10309`), `services/bookingService.js` (`267–564`, `1781–1894`), `server.js` (`8546–8738`, `9051–9213`, `9254–9280`)
  - **Current implementation:**
    - `index.html` hardcodes 7 static `<select>` strings (`07:00 AM - 09:00 AM`, `09:00 AM - 11:00 AM`, …, `Flexible / Anytime`).
    - Searching all of `server.js`, `services/`, `db/repositories/`, and `public/admin-v2/js/` reveals **ZERO backend validation** for operating hours, Sunday/weekly-off closures, holidays/closures, 15-minute slot intervals/service durations, concurrent capacity (e.g., the historically discussed default of **8 concurrent bookings/hour** is absent), double-booking locks, or idempotency keys on `createBooking` / `createServiceBooking` / `rescheduleServiceJob`.
    - `bookingService.js` & `server.js` use `Asia/Kolkata` via `Intl.DateTimeFormat` for dates (`getIstDateStr`), avoiding the old Sunday UTC shift bug on date strings, **but** have no slot time-window engine at all.
  - **Expected business behaviour (§7.6):** Configurable city/zone/service operating hours, operational closures, 15-minute steps & service durations, atomic concurrency checks with conflict/alternative slot responses, and idempotent booking/reschedule.

- **Finding ID:** `DOM-C-03` | **Severity:** `HIGH` | **Status:** Verified source-code finding *(Cross-ref Task 02 §8.3 & Task 03 §9–10)*
  - **Domain / Workflow:** Work Execution / Entitlement Deduction & Completion Atomicity
  - **Location:** `services/bookingService.js` (`completeJob` `703–780`, `createBooking` `515–530`), `server.js` (`completeSpecialJob` `10083–10270`, `deleteSpecialJob` `10273–10304`, `failServiceJob` `9351–9427`), `services/offlineSyncService.js` (`45–49`), `db/repositories/bookingsRepo.js` (`399`, `515`)
  - **Current implementation:**
    1. `bookingService.completeJob:767` uses `SAVEPOINT` (`runOptionalInTx`), allowing job completion to commit if `consumeReservedCredit` fails.
    2. `completeSpecialJob` (`server.js:10191-10228`) runs `completeJob` and `consumeReservedCredit` without `db.withTransaction`, swallows errors (`.catch(() => null)`), and never updates `bookings.remaining_count`.
    3. `offlineSyncService.processCompletionBatch:45-49` never calls `consumeReservedCredit`.
    4. `deleteSpecialJob` (`server.js:10297`) restores `bookings.remaining_count` but skips `releaseReservedCredit`; `failServiceJob` (`9380–9393`) executes outside a transaction and maps failure to `service_jobs.status = 'cancelled'` (not `unable_to_complete`, though `audit_logs` records `unable_to_complete`).
    5. `findDueConsumables` (`bookingConsumablesRepo.js:267`) filters `bc.reserved_qty = 0`, hiding customers who have remaining unscheduled credits whenever 1 visit is currently reserved.
  - **Expected business behaviour (§5.3, §7.3):** Atomic 1:1 completion + entitlement consumption event, explicit non-cancelled exception state (`unable_to_complete`), and no silent error swallowing.

- **Finding ID:** `DOM-C-04` | **Severity:** `HIGH` | **Status:** Verified source-code finding *(Cross-ref Task 02 §8.7 & Task 03 §12)*
  - **Domain / Workflow:** Booking Cancellation, Modification & Assignment History
  - **Location:** `services/bookingService.js` (`cancelAndSettleCentralBooking` `1637–1779`, `deallocateBookingOperationalState` `1338–1363`, `rescheduleJob` `1781–1894`), `server.js` (`updateBooking` `8219–8543`, `reassignSpecialJob` / `serviceJobsRepo.js:244, 432`), `services/adminService.js` (`reassignSpecialJob` `3467–3585`)
  - **Current implementation:**
    1. `cancelAndSettleCentralBooking` (`1679–1695`) directly overwrites `bookings.total_amount` and `payment_status` (`'paid'` / `'unpaid'`) without creating ledger records (`payments`, `payment_allocations`, or credit notes), and crashes on fresh DBs inside `deallocateBookingOperationalState` (`1339–1349`) due to unguarded `public.subscriptions` / `public.subscription_vehicles`.
    2. `updateBooking` (`8261–8418`) allows modifying `packageId`, `serviceId`, `totalCount`, `remainingCount`, `totalAmount`, `paymentStatus`, and `status` directly in place, even on partially executed bookings, and relies on `auditLogs` (which swallows errors via `.catch(() => null)`).
    3. Reassigning a `service_job` (`serviceJobsRepo.js:246, 442`) overwrites `assigned_staff_id` in place; no `work_assignments` history table exists (history lives only in best-effort `audit_logs` rows).
    4. Hourly auto-verify scheduler (`server.js:10752`) calls `repos.serviceJobs.autoVerifyCompleted(cutoff)`, whereas `serviceJobsRepo.js:416, 544` exports `autoVerifyExpiredJobs` — so completed jobs never auto-verify.

---

### Domain D — Daily Car Cleaning (DCC)

- **Finding ID:** `DOM-D-01` | **Severity:** `CRITICAL` | **Status:** Verified source-code finding
  - **Domain / Workflow:** DCC / Anniversary Cycle, Configurable Weekly Off & Closures
  - **Location:** `server.js` (`createBooking:8686-8688`, `10709–10733`), `services/adminService.js` (`createConversionBooking:3139-3141`), `db/repositories/dccDailyJobsRepo.js` (`generateForDate` `34–179`), `db/repositories/bookingConsumablesRepo.js` (`resolveCadence` `31`)
  - **Current implementation:**
    - `createBooking` & `createConversionBooking` calculate `endDate = startMs + validityDays * 86400000` (fixed 30-day offset, **not anniversary arithmetic** with 29th/30th/31st month-end rules).
    - `dccDailyJobsRepo.generateForDate` (`44–179`) generates one row per active `route_stop` for `daily` and `alternate` (`diffDays % 2 === 0`). There is **zero** weekly-off exclusion (even though `staff.weekly_off` exists on `staff`, `generateForDate` never reads any weekly-off for customer, city, or cleaner!) and **zero** holiday/closure entity or Admin exclude-vs-reschedule choice.
    - Generation runs only for `todayIst` at 05:00 IST / startup (`server.js:10716, 10728`) and is NOT automatically restricted from generating non-DCC wash items only because `route_stops` only holds DCC-matched vehicles; however, if `routesRepo` / `generateForDate` relies on `b.frequency IN ('daily', 'alternate')` on a legacy row without service/package check, non-DCC rows could leak unless blocked by `048`.
    - Wait: `047` and `dccDailyJobsRepo.js:82,229,342` crash on fresh `001` DBs (`subscription_vehicles`).
  - **Expected business behaviour (§7.4.1–7.4.3):** True anniversary cycles (`start_date` to day before next month's anniversary, `D-03`), configurable weekly off, configurable holidays/closures with per-closure Admin choice (exclude vs reschedule/carry-forward), and explainable expected counts.

- **Finding ID:** `DOM-D-02` | **Severity:** `CRITICAL` | **Status:** Verified source-code finding
  - **Domain / Workflow:** DCC / Daily Outcomes, Carry-Forward, Broken Missed-Job Cron & Mutable History
  - **Location:** `migrations/001_brd_schema.sql` (`dcc_daily_jobs` `445`), `server.js` (`updateDailyCleanReportStatus` `6529–6607`, `deleteDailyCleanReport` `6610–6665`, `scheduleDCCMissed` `10734–10746`), `db/repositories/dccDailyJobsRepo.js` (`updateStatusByAdmin` `602–619`, `sweepMissedForDate` `621–634`), `services/dccService.js` (`916–930`), `services/adminService.js` (`deleteDailyCleanReport` `2697–2732`)
  - **Current implementation:**
    1. **Collapsed Status Enum:** `dcc_daily_jobs.status` CHECK permits only `('auto_generated', 'completed', 'car_not_available', 'missed')`. Distinct **customer_unavailable**, **customer_skipped**, **company_missed**, **excluded_by_closure**, and **rescheduled** outcomes do not exist (furthermore, `staff-portal.js` sends `car_not_present`, which `server.js:6179` maps to `car_not_available`, while `v2-clean-reports.js:180` flips it back using `tag`/`notes` regexes!).
    2. **Broken Missed-Job Cron (`server.js:10738`):** Calls `dccService.markMissedJobs()`, which is **undefined** (`dccDailyJobsRepo.sweepMissedForDate` exists at `621` but is never called!).
    3. **Zero Carry-Forward Engine:** No `carry_forward_obligations` table, queue, original-date linkage, or completion-of-carry-forward tracking exists.
    4. **Mutable History Without Audit (`server.js:6553`):** `updateDailyCleanReportStatus` mutates `dcc_daily_jobs.status` without writing to `audit_logs`! And `deleteDailyCleanReport` (`adminService.js:2700`) calls removed `repos.serviceLogs.findById` → **runtime crash on Neon DB**.
  - **Expected business behaviour (§7.4.4–7.4.5):** Separate outcome categories, automatic + manual company-missed marking, persistent carry-forward obligation tracking (never auto-expiring until `D-04` is decided), immutable/audited corrections, and cycle expected-vs-completed reconciliation.

- **Finding ID:** `DOM-D-03` | **Severity:** `CRITICAL` | **Status:** Verified source-code finding *(Cross-ref Task 03 S-01, S-14)*
  - **Domain / Workflow:** DCC / Assignment, Substitution History, Admin Hub Crash & Offline Sync IDOR
  - **Location:** `services/offlineSyncService.js` (`79–98`), `server.js` (`recordDailyCleanWithPhoto` `6237`, `createTempRouteAssignment` `7907–7969`), `services/adminService.js` (`assignDailyCleanCustomer` `3683`, `unassignDailyCleanCustomer` `3854`), `public/admin-v2/js/v2-assign-jobs.js` (`883, 1118`)
  - **Current implementation:**
    1. **Offline Sync IDOR (`offlineSyncService.js:79-98`):** Any authenticated staff user can submit DCC completions via `syncCompletions` for **any `vehicleId`** with zero route-assignment or `can_dcc` capability validation.
    2. **Direct Punch Ownership Gap (`server.js:6237`):** `recordDailyCleanWithPhoto` skips route ownership if neither `existingDaily` nor `activeStop` exists.
    3. **Broken Legacy DCC Assignment Hub (`v2-assign-jobs.js` → `adminService.js:3683, 3854`):** Calling `assignDailyCleanCustomer` / `unassignDailyCleanCustomer` executes against removed `repos.subscriptions`, `repos.staffAssignments`, `public.subscription_vehicles`, and `public.staff_route_sequences` — **crashes on canonical BRD schema** (`v2-sequence.js` uses canonical `routeService`, creating split behavior across Admin tabs!).
    4. **Incomplete Assignment History:** `dcc_daily_jobs` records `assigned_staff_id` and `actual_staff_id`, and `route_temp_assignments` records route cover windows, **but** `routes.staff_id` & `bookings.assigned_dcc_staff_id` overwrite prior cleaner assignments with no permanent per-vehicle assignment-change history table. Meanwhile `server.js:7956` updates `dcc_daily_jobs` for temp cover only for `todayIst` (`route_temp_assignments` works dynamically for `generateForDate`, but pre-generated future rows or past edits aren't synced).
  - **Expected business behaviour (§7.4.6):** Strictly authorized DCC completion, canonical single assignment workflow (`routes`/`route_stops`/`route_temp_assignments`), and full cleaner substitution history.

- **Finding ID:** `DOM-D-04` | **Severity:** `HIGH` | **Status:** Verified source-code finding
  - **Domain / Workflow:** DCC / Monthly Cycle Expected vs Completed Reconciliation
  - **Location:** `services/routeService.js` (`getDailyRouteReconciliation` `459–470`), `db/repositories/dccDailyJobsRepo.js` (`queryDailyJobs` `292–510`), `server.js` (`getCustomerDccDetails` `9430–9514`)
  - **Current implementation:** `getDailyRouteReconciliation` returns today's routes + unassigned DCC vehicles only; `queryDailyJobs` aggregates calendar-date range rows (`completed`, `car_not_available`, `auto_generated`, `missed`) without cycle anchor dates, expected count derivation (excluding weekly off/closures), or carry-forward balances. `getCustomerDccDetails`, `renewCustomerDccSubscription`, `stopCustomerDccSubscription`, and `cancelCustomerDccSubscription` (`server.js:9430-9514`) call `dccService.js`, which crashes on Neon because `repos.subscriptions` and `repos.serviceLogs` no longer exist.

---

### Domain E — Solar Cleaning, Quotations & AMC

- **Finding ID:** `DOM-E-01` | **Severity:** `CRITICAL` | **Status:** Verified source-code finding
  - **Domain / Workflow:** Solar / Conflicting Frontend vs Backend Slab Pricing & Missing Quote Engine
  - **Location:** `public/admin-v2/js/v2-bookings.js` (`updateBookingCalculatedPrice` `2972–2985`), `db/repositories/catalogRepo.js` (`calculateSolarQuote` `380–397`), `server.js` (`createBooking` `8647, 8656`), `services/adminService.js` (`createConversionBooking` `3112, 3121`)
  - **Current implementation:**
    - `v2-bookings.js:2974-2984` **hardcodes 5 fabricated solar brackets & rates in JS** (`<=15: ₹60/panel min ₹600`, `<=30: ₹35 min ₹499`, `<=50: ₹50 min ₹800`, `<=100: ₹25 min ₹1199`, `>100: ₹45 min ₹800`), never calling `state.solarTiers` or any quote API!
    - Backend `catalogRepo.calculateSolarQuote` (`380–397`) implements only single-slab lookup (`min_panels <= N <= max_panels`), calculates `Math.max(floor, panels * per_panel_rate) * visitCount` (hardcoding **single applicable rate** and **per-visit minimum floor**), and is only called by `createBooking` and `convertLead` (NOT `createServiceBooking`!).
    - No `getSolarQuote` endpoint, no `solar_quotes` / `solar_quote_snapshots` table, no progressive slab mode, no configurable minimum-billing unit (`per_visit` vs `per_contract` vs `per_site`), no discounts/negotiated quote overrides, and no quote approval workflow exist.
  - **Expected business behaviour (§6.2–6.5, D-01, D-02):** Single backend-authoritative, DB-configured slab quote engine preserving immutable quote snapshots, configurable slab rule (`D-01`) and minimum-billing unit (`D-02`).

- **Finding ID:** `DOM-E-02` | **Severity:** `CRITICAL` | **Status:** Verified source-code finding
  - **Domain / Workflow:** Solar / Half-Yearly & Annual AMC Contracts + Execution Verification
  - **Location:** `001_brd_schema.sql` (`solar_installations`, `solar_pricing_tiers`, `bookings`), `db/repositories/catalogRepo.js` (`380–397`), `services/bookingService.js` (`createBooking` `499–513`), `server.js` (`completeSpecialJob` `10083–10270`)
  - **Current implementation:**
    1. **Missing 2 of 3 AMC Pricing Methods:** `calculateSolarQuote` supports only `per_visit_rate * panels * visitCount` (with per-visit minimum). **Annual panel-count rate (`panel_count × annual_rate`)** and **Negotiated fixed AMC price (with override reason & approval)** do not exist!
    2. **No Half-Yearly or Annual Contract Entity:** No `solar_contracts`, `solar_contract_visits`, planned visit schedule, amendment, or contract snapshot tables exist (`bookings` + `booking_consumables` only tracks coarse `total_count`/`remaining_count` with `cadence_mode` `intervalDays = 30` hardcoded for monthly!).
    3. **No Panel-Count Verification During Execution:** `completeSpecialJob` (`server.js:10083-10270`) and `service_jobs` capture only `before_photos`, `after_photos`, `checklist_results`, GPS, and `notes` — there is no verified-panel-count field, revisit flag, customer confirmation record, or panel-count audit check against `solar_installations.panel_count`.
    4. **Create Path Drops `kwLoad`:** Verified under `DOM-A-03` (`server.js:7868-7875`).
  - **Expected business behaviour (§6.1–6.7):** Dedicated solar contracts & visit entitlements supporting all 3 AMC models, custom half-yearly visits, immutable snapshots, and panel-count execution verification.

---

## 5. Complete Workflow Maps *(Actual Runtime Behaviour)*

### 5.1 Lead → Customer → Asset → Service/Package → Booking → Execution → Finance

```text
[Public Form] POST /api/leads ──(Neon fail fallback)──▶ appState.customers (in-memory, NO audit)
       │ (Neon OK)
       ▼
adminService.createCustomer ──▶ public.customers (is_lead=TRUE; lead_source DROPPED; no followUpDate)
       │
[Admin V2 Leads] POST /api { convertLead } ──(NOT idempotent; actor='admin')──▶ customers.is_lead=FALSE
       │ (optional pkg/svc)
       ▼
createConversionBooking ──▶ public.bookings (validityDays * 86400s) + booking_consumables (.catch null!)
                                  │
                                  ▼
[Admin V2 Bookings "New Booking"] POST /api { createServiceBooking }
  ├─ Uses hardcoded solar JS math (v2-bookings.js:2974) + hardcoded 2h slots (index.html:10121)
  ├─ Sends addonIds + servicePrice + paymentStatus
  └─ bookingService.createBooking:
       ├─ DROPS addonIds, DROPS servicePrice/paymentStatus on service_jobs
       ├─ No operating hours / closure / capacity (8/hr) / idempotency check
       ├─ Inserts ONLY public.service_jobs (NO bookings row for standalone new purchase!)
       └─ Inserts scheduled_time column MISSING from fresh 001 DB!
                                  │
[Staff Execution] startSpecialJob ─▶ completeSpecialJob (server.js:10083, non-tx)
                                        └─ consumeReservedCredit().catch(() => null)
                                        └─ hourly autoVerifyCompleted() Cron NO-OPS (wrong method name!)
                                  │
[Finance] paymentService (tx + FOR UPDATE + immutable) vs cancelAndSettleCentralBooking (bypasses ledger)
```

### 5.2 DCC Anniversary / Cycle → Daily Gen → Outcome → Reconciliation

```text
[Booking] createBooking ─▶ endDate = start + 30d (NOT anniversary); no weekly-off / closure table
       │
[05:00 IST / Startup] expireEndedBookings ─▶ reconcileInactiveDccOperationalState ─▶ dccDailyJobsRepo.generateForDate
                                                                                        ├─ Crashes on fresh DB (subscription_vehicles)
                                                                                        └─ Generates ONLY 'daily' / even-day 'alternate'
       │
[Staff Punch] recordDailyCleanWithPhoto (auth check skipped if no stop/job) OR syncCompletions (NO auth/can_dcc check!)
       │         └─ dcc_daily_jobs (status: completed | car_not_available | missed | auto_generated)
       ▼
[23:55 IST Cron] scheduleDCCMissed ─▶ dccService.markMissedJobs() (UNDEFINED -> silent NO-OP!)
[Admin Assign Jobs] v2-assign-jobs.js ─▶ assignDailyCleanCustomer ─▶ DEAD repos.subscriptions / staffAssignments
[Admin Reports] v2-clean-reports.js ─▶ updateDailyCleanReportStatus (NO audit log) / deleteDailyCleanReport (CRASHES: repos.serviceLogs)
```

---

## 6. Frontend → API → Handler → Service → Repository → Database Traceability Table

| Workflow | Frontend | API / Action | Handler (`server.js`) | Service | Repository | Tables | Status |
|---|---|---|---|---|---|---|---|
| **Public Lead Intake** | `public/js/home.js` | `POST /api/leads` | `2818–2892` | `adminService.createCustomer` | `customersRepo`, `serviceLocationsRepo` | `customers`, `service_locations`, `audit_logs` | **PARTIALLY IMPLEMENTED** (no rate limit; silent `appState` fallback; drops `leadSource`) |
| **Lead Management & Convert** | `v2-leads.js` | `getLeads`, `saveLead`, `updateLead`, `updateLeadStage`, `addLeadNote`, `convertLead` | `4463–4716`, `5653–5811` | `adminService.updateLead`, `convertLeadToCustomer`, `addLeadNote` | `customersRepo`, `bookingsRepo`, `routesRepo`, `auditLogsRepo` | `customers`, `service_locations`, `vehicles`, `solar_installations`, `bookings`, `audit_logs` | **CONFLICTING / UNSAFE** (not idempotent; `updateLeadStage` unchecked; `'admin'` actor) |
| **Customer & Multi-Asset CRUD** | `v2-customers.js` | `saveCustomer`, `updateCustomer`, `deleteCustomer`, `saveCustomerLocation`, `saveVehicle`, `deleteVehicle`, `saveSolarInstallation`, `deleteSolarInstallation` | `5653–6042`, `7633–7905` | `adminService` (customer CRUD); direct repo calls (asset actions) | `customersRepo`, `serviceLocationsRepo`, `vehiclesRepo`, `solarInstallationsRepo` | `customers`, `service_locations`, `vehicles`, `solar_installations`, `bookings`, `service_jobs` | **PARTIALLY IMPLEMENTED** (`kwLoad` dropped on solar create; `deleteVehicle` skips booking guard; `source_row_index` crash) |
| **Service & Add-on Catalogue** | `v2-see-services.js`, `v2-see-addons.js` | `getServices`, `saveService`, `deleteService`, `getAddons`, `saveAddon`, `deleteAddon` | `7382–7411`, `7469–7497`, `7531–7593` | None (direct repo) | `catalogRepo` | `services`, `addons` | **CONFLICTING / BROKEN** (`v2-see-services` drops payload; `v2-see-addons` throws `ReferenceError`; hard `DELETE`) |
| **Package & Hybrid Catalogue** | `v2-see-packages.js` (`v2-hybrid-packages.js` unlinked) | `getPackages`, `savePackage`, `deletePackage` | `7413–7430`, `7547–7561`, `8164–8175` | None (direct repo) | `catalogRepo` | `packages`, `package_items`, `booking_consumables`, `bookings` | **CONFLICTING / UNSAFE** (`savePackage` mutates active entitlements; no versioning) |
| **Central Booking Purchase** | No Admin V2 caller (`v2-bookings.js` uses `createServiceBooking`) | `createBooking` | `8546–8738` | None (direct repo + `routeService`) | `bookingsRepo`, `bookingConsumablesRepo`, `catalogRepo`, `routesRepo` | `bookings`, `booking_addons`, `booking_consumables`, `route_stops` | **CONFLICTING / UNSAFE** (trusts add-on `unitPrice` & `paymentStatus`; hardcodes `500/800`; swallows consumable errors) |
| **On-Demand & Package Visit Booking** | `v2-bookings.js` (`submitCreateModal` `3039`) | `createServiceBooking`, `bulkScheduleConsumables` | `9170–9316` | `bookingService.createBooking`, `bulkScheduleConsumables` | `serviceJobsRepo`, `bookingsRepo`, `bookingConsumablesRepo` | `service_jobs`, `bookings`, `booking_consumables`, `audit_logs` | **PARTIALLY IMPLEMENTED** (no slot/capacity engine; drops `addonIds` & `servicePrice`; missing `scheduled_time` on fresh DB) |
| **Reschedule / Fail / Reassign** | `v2-bookings.js`, `v2-special-jobs.js` | `rescheduleServiceJob`, `reassignSpecialJob`, `failServiceJob` | `9254–9280`, `9351–9427` | `bookingService.rescheduleJob`, `adminService.reassignSpecialJob` | `serviceJobsRepo`, `bookingsRepo`, `bookingConsumablesRepo`, `auditLogsRepo` | `service_jobs`, `bookings`, `booking_consumables`, `audit_logs` | **PARTIALLY IMPLEMENTED** (overwrites `assigned_staff_id`; `failServiceJob` non-tx; maps fail to `'cancelled'`) |
| **Job Execution & Auto-Verify** | `staff-portal.js`, `v2-special-jobs.js` | `enrollSpecialJob`, `startSpecialJob`, `completeSpecialJob`, `verifySpecialJob`, `deleteSpecialJob` | `8075`, `9896–10304`, `10747` | `bookingService` (part), inline in `server.js` | `serviceJobsRepo`, `bookingConsumablesRepo`, `bookingsRepo`, `auditLogsRepo` | `service_jobs`, `booking_consumables`, `bookings`, `audit_logs` | **CONFLICTING / DEFECTIVE** (`completeSpecialJob` non-tx + swallows credit deduction; `autoVerifyCompleted` undefined) |
| **Booking Cancel & Settle** | `v2-bookings.js` | `getBookingCancellationPreview`, `cancelAndSettleBooking`, `cancelBooking`, `cancelSpecialJob` | `8741–8795`, `10325–10459` | `bookingService.cancelAndSettleCentralBooking` | `bookingsRepo`, `routesRepo`, `serviceJobsRepo`, `auditLogsRepo` | `bookings`, `service_jobs`, `route_stops`, `dcc_daily_jobs`, legacy `subscriptions` | **CONFLICTING / UNSAFE** (mutates finance outside `payments`; crashes on fresh DB; broken audit call in `cancelSpecialJob`) |
| **DCC Route & Sequence Plan** | `v2-sequence.js` | `getAllRoutes`..`moveStopBetweenRoutes`, `getUnassignedDccVehicles`, `createTempRouteAssignment` | `7907–8037`, `9521–9843` | `routeService` | `routesRepo`, `dccDailyJobsRepo` | `routes`, `route_stops`, `route_temp_assignments`, `bookings` | **PARTIALLY IMPLEMENTED** (works on upgraded DBs; `routesRepo:109` fails fresh DBs; no route-stop history table) |
| **DCC Assign Jobs Hub & Subscriptions** | `v2-assign-jobs.js` | `assignDailyCleanCustomer`, `unassignDailyCleanCustomer`, `getDailyCleanAssignments`, `getCustomerDccDetails`..`cancelCustomerDccSubscription` | `7207–7305`, `9430–9514` | `adminService`, `dccService` | Removed `repos.subscriptions`, `repos.staffAssignments` | `subscriptions`, `subscription_vehicles`, `staff_assignments`, `staff_route_sequences` | **NOT IMPLEMENTED / BROKEN** (calls removed repositories) |
| **DCC Daily Execution, Sync & Reports** | `staff-portal.js`, `v2-clean-reports.js` | `recordDailyCleanWithPhoto`, `syncCompletions`, `getDailyCleanReports`, `updateDailyCleanReportStatus`, `deleteDailyCleanReport`, `generateDccDailyJobs` | `6045–6665`, `8039–8073`, `10709–10746` | `offlineSyncService`, `adminService` (`deleteDailyCleanReport`), `dccService` (cron) | `dccDailyJobsRepo`, `routesRepo` | `dcc_daily_jobs`, `bookings`, `route_stops` | **CONFLICTING / UNSAFE** (sync IDOR; undefined `markMissedJobs`; `deleteDailyCleanReport` crashes; no anniversary/closures/carry-forward) |
| **Solar Quotes & AMC Contracts** | `v2-bookings.js` (`updateBookingCalculatedPrice`), `v2-customers.js` | `getSolarPricingTiers`, `saveSolarPricingTier`, `createBooking`, `createServiceBooking` | `7432–7468`, `8647–8661`, `9170` | `adminService` (`3112`), `bookingService` | `catalogRepo.calculateSolarQuote`, `solarInstallationsRepo` | `solar_pricing_tiers`, `solar_installations`, `bookings` | **PARTIALLY IMPLEMENTED / CONFLICTING** (hardcoded JS slab math vs DB; no AMC contracts, fixed/annual methods, or quote snapshots) |

---

## 7. Business-Rule Compliance Matrix *(Against Source of Truth v1.2)*

| Requirement | Source of Truth | Implementation Evidence | Status | Gap | Finding ID |
|---|---|---|---|---|---|
| Lead creation, tracking, stage transitions & idempotent conversion preserving attribution | §4.1 | `customersRepo.js`, `adminService.js:3190`, `server.js:2818,4558` | **PARTIALLY IMPLEMENTED** | Unified in `customers`; no `follow_up_date`/owner; `leadSource` dropped; conversion not idempotent; `'admin'` actor | `DOM-A-01`, `DOM-A-02` |
| Customer single canonical record, alt contacts, duplicate prevention & merge | §4.2 | `customersRepo.js:114-243`, `adminService.js:599,2842` | **PARTIALLY IMPLEMENTED** | Phone dedup works on Neon; `altPhone` silently ignored by repo; no customer merge workflow; staff can dump `/api/customers` | `DOM-A-02`, `DOM-A-04` |
| One customer can own multiple assets (vehicles & solar sites) independently | §4.3 | `001_brd_schema.sql`, `vehiclesRepo.js`, `solarInstallationsRepo.js` | **PARTIALLY IMPLEMENTED** | DB schema supports multi-asset; `adminService.updateCustomer` retains `[0]` assumptions; `saveSolarInstallation` drops `kwLoad` on create; `deleteVehicle` unguarded | `DOM-A-03` |
| Full service catalogue config, soft retirement, city/zone availability | §5.1, §2.2 | `v2-see-services.js:826-872,1003`, `catalogRepo.js:81-134` | **CONFLICTING IMPLEMENTATION** | UI collects duration/checklist/photo/city-zone then discards all of it and hard-deletes on "Retire" | `DOM-B-01` |
| Multi-service packages with independent frequency/qty/validity & immutable snapshots | §5.2 | `packages`, `package_items`, `catalogRepo.savePackage:199-337` | **CONFLICTING IMPLEMENTATION** | `package_items` stores independent qty/freq, **but** editing mutates active entitlements; no versioning or purchase snapshots | `DOM-B-02` |
| Auditable entitlement ledger with transactional reserve/consume/release | §5.3 | `booking_consumables`, `bookingService.completeJob:767`, `server.js:10227` | **PARTIALLY IMPLEMENTED** | Mutable counters (no event log); `SAVEPOINT` & `.catch(() => null)` swallow deduction failures; `findDueConsumables` hides `reserved_qty > 0` | `DOM-C-03` |
| Add-ons (`per_visit` consumption, booking/package level, free/paid) | §5.4 | `booking_addons`, `v2-see-addons.js:432`, `v2-bookings.js:3146` | **NOT IMPLEMENTED** | Add-on UI save throws `ReferenceError`; `createServiceBooking` drops `addonIds`; zero `per_visit` tracking/confirmation | `DOM-B-01`, `DOM-B-03` |
| Coupons, fixed/% discounts & server-authoritative pricing | §5.5, §12.3 | `server.js:8663,8677`, `homepage_settings.coupons_json` | **NOT IMPLEMENTED** | `createBooking` trusts client add-on `unitPrice` & `paymentStatus` and hardcodes `500/800`; zero backend coupon/discount engine | `DOM-B-04` |
| Booking ≠ Purchase ≠ Occurrence ≠ Assignment ≠ Completion ≠ Invoice ≠ Payment | §3, §7.1–7.2 | `bookings`, `service_jobs`, `bookingService.js`, `042` | **PARTIALLY IMPLEMENTED** | `createServiceBooking` skips `bookings` row; `bookings` overloads purchase/staff; `service_jobs` overwrites `assigned_staff_id`; no `invoices` | `DOM-C-01`, `DOM-C-04` |
| Dynamic operating hours, closures, 15-min slots & atomic capacity (8/hr etc.) | §7.6 | `index.html:10121`, `bookingService.js:267` | **NOT IMPLEMENTED** | Only hardcoded 2h `<select>` labels in HTML; zero operating hours, closure, duration, or concurrency capacity logic in backend | `DOM-C-02` |
| DCC anniversary cycles (29/30/31 handling), configurable weekly off & closures | §7.4.1–7.4.3 | `dccDailyJobsRepo.js:44-179`, `server.js:8688` | **NOT IMPLEMENTED** | Uses `validityDays * 86400s`; generates `daily`/`alternate` only; no weekly-off or closure exclude/reschedule policies | `DOM-D-01` |
| Non-DCC package car washes NOT auto-generated as DCC daily jobs | §7.4, §7.5 | `048_fix_non_dcc_package_frequency.sql`, `catalogRepo.js:280` | **PARTIALLY IMPLEMENTED** | Guarded on new package saves & `048`, though DCC identification predicates are duplicated across 6 SQL sites | `DOM-D-01` |
| Separated DCC outcomes, company-missed carry-forward, reconciliation & cleaner history | §7.4.4–7.4.6 | `001` CHECK (`445`), `server.js:10738`, `offlineSyncService.js:79` | **PARTIALLY IMPLEMENTED** | Missing outcomes (`customer_skipped`, `excluded_by_closure`, `rescheduled`), no carry-forward queue, undefined `markMissedJobs`, offline IDOR, broken `v2-assign-jobs` | `DOM-D-02`, `DOM-D-03`, `DOM-D-04` |
| Solar slab pricing (single vs progressive, min billing unit, actual panels, quote snapshot) | §6.2–6.5 | `v2-bookings.js:2974`, `catalogRepo.calculateSolarQuote:380` | **CONFLICTING IMPLEMENTATION** | UI hardcodes contradictory slab rates; backend only computes single-tier × visits; no quote API, `D-01`/`D-02` flags, or snapshots | `DOM-E-01` |
| Solar half-yearly custom visits & 3 AMC models (annual panel, per-visit, negotiated fixed) | §6.1, §6.6–6.7 | `catalogRepo.js:380-397`, `server.js:10083` | **NOT IMPLEMENTED** | Only single formula exists; no contracts/schedules/amendments, no negotiated override approval, no panel-count execution check | `DOM-E-02` |

---

## 8. Data Integrity & Transaction Findings *(Cross-Referenced to Task 02 & Task 03)*

- **Confirmed from Task 02:**
  - `R-01` **Confirmed & Expanded:** Fresh `001` install still blocked by `047`, `serviceJobsRepo.js:220` (`scheduled_time`), `dccDailyJobsRepo.js` / `routesRepo.js` / `bookingService.deallocateBookingOperationalState:1338` (`subscription_vehicles`), `adminService.js:1088` (`source_row_index`), AND **newly found**: `adminService.js:3683, 3854, 4049, 4311` (`assignDailyCleanCustomer`, `unassignDailyCleanCustomer`, `assignCustomerService`, `stopCustomerService`) and `adminService.js:2700` (`deleteDailyCleanReport`).
  - `R-02` **Confirmed:** `catalogRepo.savePackage` mutates live `booking_consumables` & `bookings` and deletes `package_items`.
  - `R-03` **Confirmed:** `cancelAndSettleCentralBooking` mutates booking financial columns directly outside `payments`/`payment_allocations`.
  - `R-05` **Confirmed & Expanded:** `dccService.markMissedJobs` is undefined AND **`repos.serviceJobs.autoVerifyCompleted` (`server.js:10752`) is also undefined** (method is `autoVerifyExpiredJobs`).
  - `R-06` **Confirmed & Expanded:** `SAVEPOINT` in `bookingService.completeJob`, `.catch(() => null)` in `bookingsRepo.createBooking`/`updateBooking` and `completeSpecialJob`, missing `releaseReservedCredit` in `deleteSpecialJob`, and non-transactional `failServiceJob`.
- **Confirmed from Task 03:** `S-01` (offline DCC IDOR), `S-02` (`/api/customers` PII leak), `S-06` (client `unitPrice`/`paymentStatus`), `S-14` (`recordDailyCleanWithPhoto` ownership skip) all directly degrade domain integrity.

---

## 9. Cross-Domain Dependency Findings

1. **No Circular Service Imports:** `Select-String` across `services/*.js` confirms a clean DAG (`adminService` → `bookingService`/`staffPortalService`/`authService`; `dccService` → `bookingService`/`staffCapabilityService`; `routeService`/`staffPortalService`/`bookingService` → `staffCapabilityService`).
2. **Duplicate Domain Predicates & Business Rules:**
   - `ACTIVE_DCC_BOOKING_PREDICATE` / `DCC_BOOKING_MATCH_SQL` is duplicated with subtle variations across `037`, `047`, `bookingsRepo.js` (`104, 270`), `dccDailyJobsRepo.js` (`68, 215, 328`), `bookingService.js` (`1200`), `routeService.js` (`24`), and `adminService.js` (`246, 3968`).
   - Solar slab pricing is duplicated and **contradictory** between `v2-bookings.js:2974-2984` and `catalogRepo.js:380-397`.
3. **Direct SQL Bypassing Repositories:** Active domain services (`adminService.js` lines `180–286, 2402, 3703, 3994, 4143, 4311`, `bookingService.js` `1264–1618`, `routeService.js` `45–88`) and `server.js` (`7690–7700, 7956, 7990, 8021, 8714`) execute direct SQL rather than repository methods.
4. **Competing Sources of Truth:** `appState` / `local_data.json` (`server.js`), `localJobsStore` (`bookingService.js`), `localSubscriptionsStore`/`localServiceLogsStore` (`dccService.js`), and legacy PostgreSQL tables (`subscriptions`, `subscription_vehicles`, `staff_assignments`, `service_logs`, `staff_route_sequences`, `hybrid_packages`) continue to compete with canonical BRD tables (`bookings`, `route_stops`, `dcc_daily_jobs`, `service_jobs`).
5. **Unused / Orphaned Actions & Fields:**
   - **Backend actions without active Admin V2/Staff UI callers:** `createBooking` (replaced in UI by `createServiceBooking`), `createServiceJob`, `cancelSpecialJob`, `uploadSpecialJobProofPhotos`, `syncCompletions`, `getDailyRouteReconciliation`, `saveSolarPricingTier`, `deleteSolarPricingTier`, `getAdminSettings`, `saveAdminSettings`, `getStaffSequence`/`saveStaffSequence`/`resetStaffSequence`, `createTempRouteAssignment`/`endTempRouteAssignment`, `generateDccDailyJobs`/`getDccDailyJobs`, `renewCustomerDccSubscription`..`cancelCustomerDccSubscription`, plus dead `adminProtectedActions` entry `toggleCustomerActive`.
   - **UI-collected fields dropped before DB:** `v2-see-services.js` (`serviceModel`, `duration`, `checklist`, `photoRequirements`, `cityZone`), `v2-see-addons.js` (crashes / drops all extended fields), `v2-bookings.js` (`addonIds`, `servicePrice`/`paymentStatus` on non-DCC `createServiceBooking`), `server.js:7868` (`capacityKw`→`kwLoad` mismatch).

---

## 10. Critical and High-Risk Findings Summary

- **CRITICAL (10):** `DOM-A-04` (`/api/customers` staff PII leak), `DOM-B-01` (broken Services/Add-ons UI contracts & hard delete), `DOM-B-02` (package edit mutates live entitlements), `DOM-B-04` (client-trusted add-on `unitPrice`/`paymentStatus` & hardcoded `500/800`), `DOM-C-01` (`createServiceBooking` skips `bookings` row & `scheduled_time` drift), `DOM-C-02` (zero slot capacity, operating hours, or closures engine), `DOM-D-01` (no DCC anniversary cycle, weekly off, or closure policy), `DOM-D-02` (collapsed DCC statuses, undefined `markMissedJobs`, no carry-forward, `deleteDailyCleanReport` crash), `DOM-D-03` (offline sync IDOR & broken `v2-assign-jobs` legacy calls), `DOM-E-01` / `DOM-E-02` (conflicting hardcoded UI solar math, missing 2 of 3 AMC methods, no solar contracts/snapshots).
- **HIGH (5):** `DOM-A-01` (non-idempotent `convertLead` + hardcoded `'admin'`), `DOM-A-03` (`saveSolarInstallation` drops `kwLoad`, unguarded `deleteVehicle`, single-asset `[0]` code), `DOM-B-03` (`per_visit` add-ons unimplemented + `addonIds` ignored), `DOM-C-03` (swallowed consumable deduction & `findDueConsumables` filter bug), `DOM-C-04` (`cancelAndSettleCentralBooking` bypasses ledger, assignment history overwritten, `autoVerifyCompleted` typo).

---

## 11. Missing or Incomplete Functionality

1. **Separated `leads` + `lead_conversions` + `lead_source`/follow-up/owner workflows + Customer Merge.**
2. **Package & Service Versioning (`package_versions`, `purchase_snapshots`), `entitlement_events` append-only ledger, `per_visit` add-on entitlement tracking, and coupon/discount engine.**
3. **Operational Calendar (`operating_hours`, `operational_closures`), 15-minute slot/duration engine, and atomic concurrency locking.**
4. **DCC Anniversary Engine (29/30/31 month-end), Closure Exclude/Reschedule Workflow, Company-Missed Carry-Forward Queue, Separated Outcomes, and Cycle Expected-vs-Completed Report.**
5. **Solar Quote & AMC Contract Engine (single vs progressive slabs, configurable min-billing granularity, annual panel-count & negotiated fixed AMC, quote/contract snapshots, panel-count verification).**
6. **Invoices, GST/HSN/SAC & Credit Notes** *(cross-ref Task 02 §6.H)*.

---

## 12. Existing Functionality to Retain

- Composite customer-asset ownership FKs (`fk_vehicles_location_customer`, `fk_solar_location_customer`) and partial unique indexes (`001_brd_schema.sql`).
- Phase 1A immutable financial payment ledger (`payments`, `payment_allocations`, append-only verification/correction triggers, `v_payments_effective`, `paymentService` `FOR UPDATE` + `idempotency_key`).
- `routeService` stop management & `route_temp_assignments` cover window logic + partial unique `uq_route_stops_active_vehicle` (`041`).
- `dcc_daily_jobs` IST date derivation (`Asia/Kolkata`) + `client_mutation_id` idempotent offline-safe punch handling.
- `staffCapabilityService` fail-closed capability checks (once bypassed `offlineSyncService` path is fixed).

---

## 13. Functionality Requiring Refactoring

- `server.js` monolithic action dispatcher → domain-scoped REST routers with central validation & CSRF.
- `bookingService.completeJob`, `completeSpecialJob`, `failServiceJob`, `deleteSpecialJob`, `createBooking` → unified transactional domain pipeline with mandatory atomic entitlement ledger events.
- `adminService.js` → extract CRM/Staff/Reporting services, eliminate `[0]` asset assumptions, remove `source_row_index` & hardcoded `'admin'`, pass `altPhone` cleanly to `customersRepo`.
- Cron wiring in `server.js:10700-10763` (`sweepMissedForDate` + `autoVerifyExpiredJobs`, durable job runs).

---

## 14. Functionality Requiring Rebuilding

1. **Solar Pricing, Quote Snapshot & AMC Contract Engine** (replacing `v2-bookings.js` hardcoded JS brackets and extending `catalogRepo.calculateSolarQuote`).
2. **DCC Recurrence, Closure & Carry-Forward Engine** (replacing naive `validityDays * 86400s` & `generateForDate`).
3. **Booking Concurrency & Slot Engine** (replacing static 2h `<select>` HTML).
4. **Catalogue Versioning, Purchase Snapshots & `per_visit` Add-on Ledger** (replacing `catalogRepo.savePackage` in-place mutation and repairing Services/Add-ons API contracts).

---

## 15. Legacy Functionality Requiring Deprecation Assessment

- **Legacy DB tables & repo calls:** `subscriptions`, `subscription_vehicles`, `staff_assignments`, `service_logs`, `staff_route_sequences`, `hybrid_packages` (`047`, `adminService.js`, `dccService.js`, `bookingService.js`, `dccDailyJobsRepo.js`, `routesRepo.js`, `staffPortalService.js`) — reconcile live production rows first, migrate active DCC rows into `bookings`/`route_stops`, then eliminate code reads before archival/drop.
- **Duplicate/Legacy Endpoints & Assets:** `server.js:9430-9514` (`getCustomerDccDetails`..`cancelCustomerDccSubscription` calling dead `dccService` repos), duplicate `cancelBooking` (`8759` vs `10325`), `getStaffSequence`/`saveStaffSequence`/`resetStaffSequence`, `v2-hybrid-packages.js` / `v2-hybrid-packages.css` (calling 404 `/api/see/*`), `local_data.json` / `appState`, and in-memory `local*Store` arrays.

---

## 16. Test Coverage Gaps

- **Stale / Broken Test Imports Observed:** Both `tests/test_packages_and_entitlements_qa.js` (`lines 32, 56`) and `tests/test_dcc_core_operations_qa.js` (`line 28`) import deleted `services/packageService` / deleted migration `017_create_packages_and_entitlements.sql`.
- **In-Memory Store Illusion:** `test_dcc_core_operations_qa.js` enables `USE_LOCAL_DCC_TEST=true`, `USE_LOCAL_PACKAGES_TEST=true`, `USE_LOCAL_JOBS_TEST=true` — exercising in-memory arrays instead of Neon PostgreSQL SQL (allowing fresh-DB crashes like `service_jobs.scheduled_time` and `subscription_vehicles` to pass unnoticed).
- **UI/Mock-only Verification:** `test_leads_convert_catalog_qa.js` runs source regex + VM DOM mocks (`tests/e2e_brd` uses `mock_brd_server.js`), never exercising live `server.js` + PostgreSQL transactions end-to-end.
- **Missing Coverage:** Zero real-DB tests for `createServiceBooking` commercial record integrity, concurrent slot locking, DCC anniversary 29/30/31 arithmetic, closure exclude-vs-reschedule, company-missed carry-forward, `per_visit` add-on consumption, or all 3 solar AMC pricing modes.

---

## 17. Recommended Remediation Order *(Aligns with SOT Section 15)*

1. **Phase 1 — Foundation, Auth & Fresh-DB Convergence:** Fix `047` & unguarded `subscription_vehicles`/`scheduled_time`/`source_row_index` crashes, wire `sweepMissedForDate` & `autoVerifyExpiredJobs`, fix security/CSRF/IDOR (`S-01`..`S-14`), split `server.js` routers, unify error & audit attribution.
2. **Phase 2 — Multi-City & CRM Hardening:** Separate `leads` + `lead_conversions`, make `convertLead` idempotent, add `leadSource`/`followUpDate`/`altPhone`/merge, enforce `city_id`/`business_unit_id`, fix `saveSolarInstallation` (`kwLoad`) & asset deactivation guards, retire `[0]` asset code.
3. **Phase 3 — Catalogue Versioning, Add-ons & Entitlements:** Implement `package_versions`, `purchase_snapshots`, `entitlement_events`, `booking_addon_entitlements` (`per_visit`), align `v2-see-services`/`v2-see-addons` API contracts, add coupon/discount engine.
4. **Phase 4 — Booking Concurrency & Scheduling Engine:** Unify `createBooking` + `createServiceBooking` (`order` vs `work_occurrence`), add `operating_hours`, `operational_closures`, 15-minute slots, and atomic capacity locking.
5. **Phase 5 — DCC Anniversary, Closures & Carry-Forward Engine:** Replace fixed `30d` cycle with anniversary arithmetic, implement closure exclude/reschedule, separate outcome enum, add `carry_forward_obligations`, migrate `v2-assign-jobs` off dead `dccService`/`subscriptions` onto `routeService`.
6. **Phase 6 — Solar Quotation & AMC Contracts:** Replace hardcoded JS pricing, implement all 3 AMC methods, minimum-billing policy unit, quote/contract snapshots, and panel-count execution verification.
7. **Phase 7–11:** Workforce/Payroll, Invoices/GST, Reporting, and React Admin/Staff migration + Legacy retirement (Phases 12–15 remain future work).

---

## 18. Open Questions Requiring Business Decisions *(SOT Section 20)*

- **`D-01` (Solar Slab Rule):** Single applicable slab rate vs progressive tiering? *(Currently hardcoded single-tier in `catalogRepo.js`, contradicting hardcoded `v2-bookings.js`.)*
- **`D-02` (Solar Minimum Billing Unit):** Applies per visit, per contract, or per site for half-yearly & annual AMC plans?
- **`D-03` (DCC Anniversary 29th/30th/31st Rule):** Exact month-end clamping behavior for short months / leap years?
- **`D-04` (Carry-Forward Expiry):** Can company-missed DCC carry-forward ever expire, and who may resolve/write it off?
- **`D-05` & `D-06` (Closures & Customer Skip):** Exact target cycle/date for rescheduled closures, and whether `customer_unavailable` / `customer_skipped` are forfeited vs reschedulable?
- **`D-07` & `D-08` (Half-Yearly Validity & AMC Instalments):** Unused visit expiry treatment and whether AMC remains 100% advance invoicing?
- **`D-11`, `D-12`, `D-13` (Coupons, GST/HSN, Cancellation Fees):** Coupon stacking rules, HSN/SAC rates by service/city, and exact refund/cancellation fee schedule per service/timing.
- **Additional Code-Discovered Decision:** For `v2-see-services.js` and `v2-see-addons.js`, confirm which extended SEE fields (`checklist_requirements`, `photo_requirements`, `execution_mode`, `expected_duration_minutes`) are required in the refactored modular monolith vs simplified out of scope.

---

## 19. Unverified Assumptions & Runtime Limitations

1. **Read-Only Non-Execution:** No live HTTP server, Playwright suite, or SQL test was executed; runtime behaviour in `tests/test_*.js` (including legacy import failures) was established by static inspection rather than executing `npm test`.
2. **Production Database Contents:** Because no live database connection was made during Phase 0 discovery, it is unverified how many active rows currently reside in production legacy tables (`subscriptions`, `subscription_vehicles`, `service_logs`, `staff_assignments`, `hybrid_packages`) or whether `service_jobs.scheduled_time` and `customers.source_row_index` exist in production.
3. **Secondary Read Screens:** Secondary read modules (`v2-dashboard.js`, `v2-notifications.js`, `v2-search.js`) and Workstream A/B/C future specs were out of scope for Tasks 01–04 beyond verifying no gateway/messaging implementation exists today.
4. **Google Indic & Cloudinary Runtime:** Live external API failure/timeout behaviour (`indicTransliterateService`, `uploadToCloudinary`) was not exercised at runtime.
