# CWP Phase 0 — Task 02: Database, Migration & Data Integrity Forensic Audit

**Document ID:** `CWP_PHASE0_TASK02_DATABASE_AND_DATA_INTEGRITY_AUDIT`  
**Phase / Task:** Phase 0 — Discovery, Audit and Architecture Freeze (Task 02)  
**Date:** 15 December 2026  
**Repository:** `https://github.com/tusharsaraswat1988/CWPCUSTOMERDATA.git` (`D:/cwp customer data app`)  
**Branch / Commit:** `main` @ `306728666dd46929739b6e2e4cd4b58aa3c7b0d5`  
**Governing Baselines:** `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` (v1.2), `docs/audits/CWP_PHASE0_TASK01_REPOSITORY_BASELINE.md`  
**Audit Mode:** Strictly read-only forensic inspection of SQL migrations, migration runner, repositories, services, and `server.js`. Zero DDL/DML executed, zero production DB connections made, zero tests/migrations run.

---

## 1. Executive Summary

A complete forensic audit of all 18 SQL migrations (`001_brd_schema.sql`, `033`–`048`), `migrations/migrate.js`, `lib/startupSafety.js`, `db/` connection/repository modules, and persistence paths across `services/` and `server.js` establishes the following critical facts:

1. **Why Migrations Jump from `001` to `033`:** Git commit `2efa811` deleted 32 legacy migration files (`001_initial_cwp_customer_db_schema.sql` through `032_restore_dcc_core_indexes.sql`, including `025_create_see_engine_schema.sql` and `028_create_hybrid_package_engine.sql`) and replaced them with a consolidated `001_brd_schema.sql`. Migration `033_upgrade_legacy_to_brd_v1.sql` was added to non-destructively upgrade existing production databases that already had version `'001'` recorded in `meta.schema_migrations`.
2. **Fresh Database Installation Is Currently BROKEN (Critical):** A clean database provisioned from `001_brd_schema.sql` through `048_fix_non_dcc_package_frequency.sql` **cannot run cleanly or safely operate at runtime** for four verified reasons:
   - `047_reconcile_inactive_dcc_operational_state.sql` (lines 88–96, 176–184) unconditionally queries `public.subscription_vehicles` and `public.subscriptions`, which do **not** exist in `001_brd_schema.sql`.
   - `db/repositories/serviceJobsRepo.js:220` inserts `scheduled_time` into `public.service_jobs`, but **no migration (`001` or `033`–`048`) defines a `scheduled_time` column** on `service_jobs`.
   - `dccDailyJobsRepo.js` (`lines 82, 229, 342`), `routesRepo.js` (`line 109`), and `bookingService.deallocateBookingOperationalState` (`lines 1338–1363`, unguarded inside a transaction) reference `public.subscription_vehicles` / `public.subscriptions` without table-existence guards.
   - `dccService.js` (`lines 660, 757, 835–841, 877–898`) still invokes removed repository modules (`repos.serviceLogs`, `repos.subscriptions`, `repos.subscriptionVehicles`, `repos.staffAssignments`) that are absent from `db/repositories/index.js`.
3. **PostgreSQL Is NOT Yet the Exclusive Single Source of Truth:** Multiple competing persistence/state layers coexist: `local_data.json` (`appState` in `server.js`), in-memory arrays in `dccService.js` and `bookingService.js`, orphaned legacy PostgreSQL tables (`subscriptions`, `subscription_vehicles`, `staff_assignments`, `service_logs`, `hybrid_packages`) still read/written on upgraded DBs, direct SQL bypassing `db/repositories/` across `server.js` and 8 service files, and mutable summary counters (`bookings.remaining_count`, `bookings.paid_amount`, `booking_consumables.consumed_qty`).
4. **Target Core Financial & Operational Gaps:** The Phase 1A financial subledger (`042`, `044`) provides a strong **immutable payment & allocation ledger** (`payments`, `payment_allocations`, append-only verification/correction events, `v_payments_effective`), **but no `invoices`, `invoice_lines`, `tax_rates`/`hsn_sac`, or `credit_notes` tables exist**. Multi-city isolation is only partially scaffolded (`business_units` + `user_business_unit_access`), with no `cities`/`zones` tables and no city scoping on customers, staff, routes, or bookings. Packages mutate active customer entitlements in-place on edit (`catalogRepo.js:292–331`) with zero versioning or purchase snapshots, and `booking_addons` lacks `per_visit` consumption tracking.

---

## 2. Migration Inventory

### 2.1 Resolution of the `002`–`032` Migration Gap

- **Verified via `git log --stat --diff-filter=AD -- migrations/`:** Migrations `001_initial_cwp_customer_db_schema.sql` through `032_restore_dcc_core_indexes.sql` previously existed in the repository and were **deleted in commit `2efa811`** (`feat(brd-v1): M1+M2 partial — BRD schema rebuild, IST schedulers, BRD repo layer`), which introduced `001_brd_schema.sql` (718 lines).
- **Consequence:** Existing upgraded databases (such as production/staging) retain legacy tables created by `001..032` (including `subscriptions`, `subscription_vehicles`, `staff_assignments`, `service_logs`, `hybrid_packages`, `scheduled_time` on `service_jobs`, and `source_sheet_name` on `customers`) AND already have `version = '001'` in `meta.schema_migrations`. Fresh databases skip `002..032` entirely and run `001_brd_schema.sql` + `033`–`048`.

### 2.2 Complete Inventory of Existing SQL Migrations (`001`, `033`–`048`)

*Note on reversibility: None of the 18 files include down-migration scripts (`DOWN` SQL); all are forward-only.*

| File / Ver | Purpose | Tables Created / Modified | Key Constraints, Indexes, Functions/Triggers & Data Backfills | Deps | Fresh DB Safe? | Assumes Existing Data? |
|---|---|---|---|---|---|---|
| `001_brd_schema.sql` (`001`) | Clean BRD v1.0 baseline schema | **Creates (31 tables + `meta.schema_migrations`):** `customers`, `service_locations`, `vehicles`, `solar_installations`, `staff`, `staff_auth`, `services`, `packages`, `package_items`, `solar_pricing_tiers`, `addons`, `bookings`, `booking_addons`, `routes`, `route_stops`, `route_temp_assignments`, `dcc_daily_jobs`, `service_jobs`, `admin_users`, `auth_sessions`, `admin_trusted_devices`, `admin_security_events`, `audit_logs`, `job_applications`, `homepage_settings`, `app_settings`, `staff_locations`, `staff_tracking_current`, `staff_stoppages`, `staff_location_pings`, `staff_tracking_events`, `meta.schema_migrations` | `pgcrypto`; composite FKs (`fk_vehicles_location_customer`, `fk_solar_location_customer`, `fk_bookings_*_customer`, `fk_service_jobs_*_customer`); `CHECK` constraints (`seater_type`, `category`, `status`, `asset_match`, `dates`); partial unique indexes (`uq_customers_phone`, `uq_locations_one_primary`, `uq_vehicles_cust_reg`, `uq_staff_phone`, `uq_route_stops_active_vehicle`, `uq_route_stops_active_seq`); immutable `audit_logs` trigger `prevent_audit_logs_mutation` (`trg_protect_audit_logs`). No seed rows. | None | **Partial** (misses `service_jobs.scheduled_time` used by `serviceJobsRepo`) | No |
| `033_upgrade_legacy_to_brd_v1.sql` (`033`) | Non-destructive upgrade from legacy `001..032` DBs to BRD v1.0 | **Alters:** `customers`, `service_locations`, `vehicles`, `staff`, `staff_auth`, `services`, `packages`, `addons`, `routes`, `route_stops`, `service_jobs`, `auth_sessions`, `staff_locations`, `staff_tracking_current`. **Creates if missing:** `solar_installations`, `package_items`, `solar_pricing_tiers`, `bookings`, `booking_addons`, `route_temp_assignments`, `dcc_daily_jobs`, `app_settings`, `admin_trusted_devices`, `admin_security_events` | Drops `NOT NULL` on legacy provenance/SEE columns; backfills `car_model`, `location_id`, `seater_type` (`7_seater`→`5_plus_seater`), staff 4-capability booleans from `staff_service_capabilities`, `services.category`, `packages.validity_days`, `routes.name`/`area`/`staff_id`, `service_jobs.assigned_staff_id` from `staff_assignments`. Seeds 6 canonical `services`, 3 `solar_pricing_tiers`, `app_settings('auto_verify_hours')`. **Does NOT add** several `001` composite FKs/CHECKs/triggers onto pre-existing legacy tables. | `001` (or legacy `001..032`) | Yes (no-ops if `001` ran; seeds defaults) | Designed for legacy upgrade; safe if empty |
| `034_make_source_provenance_nullable.sql` (`034`) | Drop legacy `NOT NULL` on Sheet provenance cols & sync lead stage | **Alters:** `customers` (`source_sheet_name`, `source_row_index`, `lead_stage`/`lead_status`) | Guarded by `information_schema.columns`; sets defaults `'App'` and `0`; syncs `lead_stage` ↔ `lead_status` if both exist. | `001`/`033` | Yes | Only if legacy cols exist |
| `035_add_vehicle_photo_url.sql` (`035`) | Vehicle photo support | **Alters:** `vehicles` (`ADD COLUMN IF NOT EXISTS photo_url TEXT NULL`) | None | `001` | Yes | No |
| `036_add_staff_designation_and_hierarchy.sql` (`036`) | Supervisor designation & reporting tree | **Alters:** `staff` (`designation_id`, `reports_to_id` FK→`staff(id) ON DELETE SET NULL`, `team_name`) | Partial indexes `idx_staff_designation`, `idx_staff_reports_to` (`WHERE deleted_at IS NULL`) | `001` | Yes | No |
| `037_sync_dcc_route_booking_staff.sql` (`037`) | Align `route_stops.booking_id` & `bookings.assigned_dcc_staff_id` | **Updates data:** `route_stops`, `bookings` | Links active `route_stops` missing `booking_id` to active DCC booking; syncs `bookings.assigned_dcc_staff_id = routes.staff_id` | `001`/`033` | Yes | Yes (remediation backfill) |
| `038_neutralize_legacy_package_columns.sql` (`038`) | Stop legacy `packages` defaults shadowing BRD fields | **Alters & Updates:** `packages` (`validity_value`, `validity_unit`, `base_price`) | Drops `NOT NULL` & `DEFAULT`, backfills `validity_days`, nulls out legacy columns | `033` (legacy) | Yes (guarded) | Only if legacy cols exist |
| `039_booking_consumables_ledger.sql` (`039`) | Per-item entitlement balance ledger | **Creates:** `booking_consumables` + backfill from `bookings`+`package_items` & direct `service_id` bookings | PK `id`, FKs to `bookings` (`CASCADE`), `customers`/`services` (`RESTRICT`), `staff` (`SET NULL`); `UNIQUE (booking_id, service_id)`; CHECKs on `service_category`, `cadence_mode`, `frequency`, qty ≥ 0, `status`; 3 indexes | `001`/`033` | Yes | Backfills existing bookings if present |
| `040_sync_booking_wash_counts.sql` (`040`) | Sync non-DCC wash quantities upward | **Updates data:** `booking_consumables`, `bookings` | Syncs `booking_consumables.total_qty` and `bookings.total_count`/`remaining_count` up to `package_items.quantity` | `039` | Yes | Yes (remediation backfill) |
| `041_fix_route_stops_sequence_constraint.sql` (`041`) | Replace unfiltered unique seq constraint on `route_stops` | **Alters & Updates:** `route_stops` | Drops legacy `uq_route_stop_sequence` / unfiltered unique indexes on `(route_id, sequence_order)`; two-phase re-compacts active stops `1..N`; ensures partial unique index `uq_route_stops_active_seq` | `001`/`033` | Yes | Compacts active stops |
| `042_phase1a_financial_foundation.sql` (`042`) | Phase 1A operational financial subledger (note stale header comment `-- Migration 041`) | **Alters:** `service_jobs` (`deleted_at`, `is_billable`), `bookings` (`business_unit_id`, `paid_amount`, `due_amount`, `historical_classification`, `historical_reconciliation_status`). **Creates:** `business_units`, `user_business_unit_access`, `document_sequences`, `receiving_accounts`, `payments`, `payment_verification_events`, `payment_correction_events`, `payment_allocations`, **View** `v_payments_effective` | Seeds `VNS-HQ` + 3 receiving accounts (`Cash`, `Bank`, `UPI`); replaces `bookings` `payment_status` CHECK (`v2`); marks pre-existing `'paid'` bookings as `'legacy_unverified'`; triggers `fn_prevent_payments_mutation`, `fn_prevent_append_only_mutation`, `fn_validate_payment_allocation` | `001`/`033` | Yes | Classifies pre-existing bookings |
| `043_admin_push_subscriptions.sql` (`043`) | Admin Web Push VAPID storage | **Creates:** `admin_push_subscriptions`, `admin_push_config` (no explicit `public.` prefix) | Unique `endpoint`; partial index `idx_admin_push_subs_active` | None | Yes | No |
| `044_phase1a_closure_fixes.sql` (`044`) | Enforce `business_unit_id` match in allocation trigger (stale header `-- Migration 043`) | **Replaces function:** `fn_validate_payment_allocation()` | Checks `bookings.business_unit_id = payments.business_unit_id` when non-null | `042` | Yes | No |
| `045_staff_attendance_and_locations.sql` (`045`) | Staff daily check-in/out & geofence locations | **Alters:** `staff` (`primary_device_id`). **Creates:** `staff_attendance_locations`, `staff_attendance_logs` | `UNIQUE (staff_id, attendance_date)`; CHECKs on `radius_meters`, `status` (`present`, `half_day`, `absent`, `on_leave`, `weekly_off`), geofence status; 3 indexes | `001`/`033` | Yes | No |
| `046_service_jobs_punch_gps.sql` (`046`) | Soft GPS punch columns on `service_jobs` | **Alters:** `service_jobs` (11 columns: `start_gps_*`, `complete_gps_*`, `punch_location_status`) | None | `001`/`033` | Yes | No |
| `047_reconcile_inactive_dcc_operational_state.sql` (`047`) | Purge orphaned route stops, future `auto_generated` DCC jobs, and stale staff links | **Updates/Deletes data:** `route_stops`, `dcc_daily_jobs`, `bookings` | Re-links stops to newer active DCC booking; deletes inactive/orphaned `route_stops` and uncompleted future `dcc_daily_jobs`; re-compacts sequences; clears `assigned_dcc_staff_id` on cancelled/expired bookings | `001`/`033` + **assumes legacy `subscriptions` & `subscription_vehicles`** | **NO — FAILS on fresh DB** (`public.subscription_vehicles` does not exist at lines 90, 178) | Yes |
| `048_fix_non_dcc_package_frequency.sql` (`048`) | Fix non-DCC `daily`/`alternate` frequency leakage | **Updates data:** `package_items`, `bookings`, `booking_consumables` | Normalizes non-DCC `package_items` & `bookings` to `'one_time'`, `booking_consumables.cadence_mode` to `'credit_pack'` | `039` | Yes | Yes (remediation backfill) |

---

## 3. Migration Runner Forensic Audit (`migrations/migrate.js` & `lib/startupSafety.js`)

| Aspect | Verified Behaviour & Source Reference | Risk Assessment |
|---|---|---|
| **Ordering** | `fs.readdirSync(migrationsDir).filter(f => f.endsWith('.sql')).sort()` (`migrate.js:46-48`). Lexicographical sort works for 3-digit zero-padded prefixes (`001`..`048`), but would misorder `1000_*` vs `100_*`. | Low |
| **Duplicate Version Handling** | Extracts `^(\d+)_` prefix; throws `Duplicate version ${version}` if two files share a numeric prefix (`migrate.js:49-57`). Good fail-fast guard. | Low |
| **Checksum Validation** | Computes SHA-256 of SQL file (`migrate.js:121`) and stores it in `meta.schema_migrations` (`lines 134–139`), **but never compares stored vs current checksum when skipping already-applied versions (`lines 123–127`)**. Silent post-apply edits to SQL files go undetected. | **Medium** |
| **Transaction Boundaries** | Wraps each SQL file in `BEGIN` ... `COMMIT` / `ROLLBACK` (`migrate.js:131-147`). However, `001_brd_schema.sql` (`lines 7, 718`) and `033` (`lines 15, 816`) and `034` (`lines 15, 52`) also have inner `BEGIN; ... COMMIT;`, creating redundant nested transaction warnings (`WARNING: there is already a transaction in progress` / premature `COMMIT` before `INSERT INTO meta.schema_migrations`!). **Critical hazard:** In `001`, `033`, `034`, the inner `COMMIT` commits the DDL *before* `migrate.js` inserts into `meta.schema_migrations`; if a failure happens right after `COMMIT` or in the `meta` insert, `schema_migrations` stays unrecorded! | **High** |
| **Partial Failure Behaviour** | On error, `ROLLBACK` runs (`line 145`) and throws (`line 146`), halting subsequent migrations. Because `meta.schema_migrations` is inserted inside the same transaction (except where inner `COMMIT` prematurely ends it), failed single-statement migrations without inner `BEGIN/COMMIT` roll back cleanly. | Medium |
| **Concurrent Migration Protection** | **NONE.** There is no `pg_advisory_lock` or table lock around `runMigration()` (`migrate.js:96-148`). Overlapping Railway container deployments or manual CLI + startup calls can race on `CREATE TABLE IF NOT EXISTS` / `DO $$` / `INSERT INTO meta.schema_migrations`. | **High** |
| **Tracking Table** | `meta.schema_migrations (version PK, name, checksum, applied_by, applied_at)` (`migrate.js:104-112`). | Low |
| **Startup Safety Guards** | `lib/startupSafety.js:109-214`: Blocks `server_startup` migrations if DB target is `PRODUCTION` (`neondb` or `*prod*` host/db or `DB_ENVIRONMENT=production`) or `UNKNOWN` unless running on Railway with `NODE_ENV=production` (`isProdRuntime`). Local/dev `server_startup` defaults to `DISABLED_BY_DEFAULT` unless `AUTO_MIGRATE=true`. | Low (Well designed) |
| **Production Accidental Run Risk** | On Railway with `NODE_ENV=production`, **both** `Procfile`/`Dockerfile` (`node migrations/migrate.js && node server.js`) AND `server.js:10659` (`migrate.runMigration({ source: 'server_startup' })` unless `AUTO_MIGRATE=false`) execute migrations automatically on every deploy/restart. Combined with missing advisory locks, multi-replica startup could race. Also note `lib/startupSafety.js:91` classifies `dbName === 'cwp_customer_db'` as `DEVELOPMENT` even though `README.md:6` and `db-guard.js:27` list `cwp_customer_db` as the production database name! | **High** |
| **Sequence Synchronization** | `syncSequences()` (`migrate.js:151-212`) resets all `public` serial sequences via `setval` whenever `appliedCount > 0` or `FORCE_SYNC_SEQUENCES=true`. | Low |
| **Fresh DB vs Upgrade** | Fresh DB executes `001` → `033`–`048`, failing on `047` (`subscription_vehicles` missing) and missing `service_jobs.scheduled_time`. Upgraded DB (`'001'` already in `meta.schema_migrations`) skips `001_brd_schema.sql` and relies on `033`–`048`. | **Critical** |

---

## 4. Complete Database Schema Inventory

**Schema Scope:** 31 tables in `001_brd_schema.sql` + `booking_consumables` (`039`) + 7 tables in `042` + 2 tables in `043` + 2 tables in `045` = **43 tables** (including `meta.schema_migrations`) + **1 view** (`v_payments_effective`) + **4 PL/pgSQL functions/triggers** (`trg_protect_audit_logs`, `fn_prevent_payments_mutation`, `fn_prevent_append_only_mutation`, `fn_validate_payment_allocation`).

### 4.1 Core Schema Tables (Verified from `001` and `033`–`048`)

| Table | Purpose | PK | Key FKs | Notable Columns / Types | Unique & Check Constraints / Triggers | Origin / Modified | Referencing Repos / Services | Status |
|---|---|---|---|---|---|---|---|---|
| `public.customers` | Customers AND Leads (unified table) | `id` (`UUID`) | — | `customer_code`, `name`, `name_hi`, `phone`, `email`, `is_active`, `is_lead`, `lead_stage`, `lead_source`, `interested_service`, `notes`, `lead_notes` (`JSONB`), `deleted_at` | `UNIQUE(customer_code)`; partial unique `uq_customers_phone(phone)` (`deleted_at IS NULL AND phone IS NOT NULL`); `chk_customers_nonlead_phone`, `chk_customers_active_deleted` | `001`, `033`, `034` | `customersRepo`, `adminService` | **Active** |
| `public.service_locations` | Multi-address sites per customer | `id` (`UUID`) | `customer_id` → `customers(id)` `RESTRICT` | `label`, `address_text`, `address_text_hi`, `latitude`, `longitude`, `google_maps_url`, `parking_details`, `is_primary`, `is_active`, `deleted_at` | `uq_locations_id_customer(id, customer_id)`, partial unique `uq_locations_one_primary(customer_id)`, `chk_locations_address_nonempty` | `001`, `033` | `serviceLocationsRepo`, `adminService`, `staffPortalService` | **Active** |
| `public.vehicles` | Customer vehicles | `id` (`UUID`) | `customer_id` → `customers`; `(location_id, customer_id)` → `service_locations` `RESTRICT` | `registration_no`, `seater_type`, `car_model`, `car_color`, `photo_url`, `is_active`, `deleted_at` | `uq_vehicles_id_customer(id, customer_id)`, partial unique `uq_vehicles_cust_reg(customer_id, UPPER(TRIM(registration_no)))`, `seater_type IN ('5_seater','5_plus_seater')` | `001`, `033`, `035` | `vehiclesRepo`, `adminService` | **Active** |
| `public.solar_installations` | Customer solar sites | `id` (`UUID`) | `customer_id` → `customers`; `(location_id, customer_id)` → `service_locations` `RESTRICT` | `panel_count` (`INT > 0`), `kw_load` (`NUMERIC(8,2) > 0`), `notes`, `is_active`, `deleted_at` | `uq_solar_id_customer(id, customer_id)`, `panel_count > 0` | `001`, `033` | `solarInstallationsRepo`, `adminService` | **Active** |
| `public.staff` | Staff profiles, capabilities & hierarchy | `id` (`UUID`) | `reports_to_id` → `staff(id)` `SET NULL` | `staff_code`, `name`, `phone`, `can_dcc`, `can_car_wash`, `can_solar`, `can_detailing`, `status`, `photo_url`, `weekly_off`, `salary_amount`, `joining_date`, `address`, `documents` (`JSONB`), `designation_id`, `team_name`, `primary_device_id`, `deleted_at` | `UNIQUE(staff_code)`, partial unique `uq_staff_phone(phone)`, `status IN ('Active','Inactive')` | `001`, `033`, `036`, `045` | `staffRepo`, `staffCapabilityService`, `adminService` | **Active** |
| `public.staff_auth` | Staff PIN hashes & lockout state | `staff_id` (`UUID`) | `staff_id` → `staff(id)` `CASCADE` | `pin_hash`, `pin_length` (4–6), `salt`, `display_pin`, `failed_attempts`, `locked_until`, `last_login_at` | `pin_length BETWEEN 4 AND 6` | `001`, `033` | `staffAuthRepo`, `authService` | **Active** |
| `public.services` | Service catalogue | `id` (`UUID`) | — | `category` (`dcc`/`car_wash`/`solar`/`detailing`), `name`, `description`, `price_5_seater`, `price_5_plus_seater`, `is_active`, `sort_order` | `uq_services_category_name(category, name)` | `001`, `033` | `catalogRepo`, `adminService` | **Active** |
| `public.packages` | Package definitions | `id` (`UUID`) | — | `name`, `description`, `validity_days`, `price_5_seater`, `price_5_plus_seater`, `is_active` | `UNIQUE(name)`, `validity_days > 0` | `001`, `033`, `038` | `catalogRepo`, `adminService` | **Active** |
| `public.package_items` | Services inside a package | `id` (`UUID`) | `package_id` → `packages` `CASCADE`; `service_id` → `services` `RESTRICT` | `quantity` (`>0`), `frequency` (`daily`/`alternate`/`weekly`/`biweekly`/`monthly`/`one_time`), `duration_months` | `uq_package_items_pkg_svc(package_id, service_id)` | `001`, `033`, `048` | `catalogRepo`, `bookingConsumablesRepo` | **Active** |
| `public.solar_pricing_tiers` | Panel-count slab pricing rules | `id` (`UUID`) | — | `tier_name`, `min_panels`, `max_panels`, `per_panel_rate`, `min_billing_onetime`, `min_billing_amc`, `is_active` | `UNIQUE(tier_name)`, `min_panels > 0`, `max_panels >= min_panels` | `001`, `033` | `catalogRepo`, `adminService` | **Active** |
| `public.addons` | Global add-ons catalogue | `id` (`UUID`) | — | `name`, `price`, `default_quantity`, `is_active` | `UNIQUE(name)`, `price >= 0`, `default_quantity >= 1` | `001`, `033` | `catalogRepo`, `bookingsRepo` | **Active** |
| `public.bookings` | Central commercial booking & financial summary | `id` (`UUID`) | `customer_id`, `package_id`, `service_id`, `assigned_dcc_staff_id`, `business_unit_id` (`RESTRICT`); `(location_id/vehicle_id/solar_id, customer_id)` (`RESTRICT`) | `asset_type`, `frequency`, `start_date`, `end_date`, `total_amount`, `payment_status`, `total_count`, `remaining_count`, `status`, `paid_amount`, `due_amount`, `historical_classification`, `historical_reconciliation_status` | `chk_bookings_package_or_service`, `chk_bookings_asset_match`, `chk_bookings_dates`, `chk_bookings_payment_status_v2`, `chk_bookings_hist_class` | `001`, `033`, `037`, `040`, `042`, `047`, `048` | `bookingsRepo`, `paymentsRepo`, `bookingService` | **Active** |
| `public.booking_addons` | Add-ons attached to a booking | `id` (`UUID`) | `booking_id` → `bookings` `CASCADE`; `addon_id` → `addons` `RESTRICT` | `quantity` (`>=1`), `unit_price` (`>=0`) | None (`(booking_id, addon_id)` not unique) | `001`, `033` | `bookingsRepo` | **Active (No usage ledger)** |
| `public.booking_consumables` | Per-item service entitlement ledger | `id` (`UUID`) | `booking_id` (`CASCADE`), `customer_id` (`RESTRICT`), `service_id` (`RESTRICT`), `preferred_staff_id` (`SET NULL`) | `service_category`, `cadence_mode`, `frequency`, `interval_days`, `total_qty`, `reserved_qty`, `consumed_qty`, `valid_from`, `valid_until`, `last_completed_at`, `next_due_date`, `status` | `uq_booking_consumables_booking_svc(booking_id, service_id)`; qty `>=0`; status/cadence CHECKs | `039`, `040`, `048` | `bookingConsumablesRepo`, `bookingService` | **Active** |
| `public.routes` | DCC cleaner routes | `id` (`UUID`) | `staff_id` → `staff` `SET NULL` | `name`, `area`, `is_active` | Index `idx_routes_staff` | `001`, `033` | `routesRepo`, `routeService` | **Active** |
| `public.route_stops` | Ordered vehicles on DCC routes | `id` (`UUID`) | `route_id` (`CASCADE`), `vehicle_id` (`RESTRICT`), `booking_id` (`SET NULL`) | `sequence_order` (`>0`), `is_active` | Partial unique `uq_route_stops_active_vehicle(vehicle_id)`, `uq_route_stops_active_seq(route_id, sequence_order)` | `001`, `033`, `037`, `041`, `047` | `routesRepo`, `routeService` | **Active** |
| `public.route_temp_assignments` | Temporary cover staff for routes | `id` (`UUID`) | `route_id` (`CASCADE`), `original_staff_id` (`SET NULL`), `cover_staff_id` (`RESTRICT`) | `start_date`, `end_date`, `reason`, `is_active` | `chk_route_temp_dates (end_date >= start_date)` | `001`, `033` | `routesRepo`, `server.js` | **Active** |
| `public.dcc_daily_jobs` | Daily Car Cleaning work occurrences | `id` (`UUID`) | `booking_id`/`route_id`/`route_stop_id`/`actual_staff_id` (`SET NULL`); `vehicle_id`/`customer_id`/`location_id`/`assigned_staff_id` (`RESTRICT`) | `job_date`, `frequency`, `status`, `photo_url`, `gps_*`, `client_mutation_id`, `notes`, `admin_notes`, `completed_at` | `uq_dcc_daily_jobs_date_vehicle(job_date, vehicle_id)`, `UNIQUE(client_mutation_id)`, `status IN ('auto_generated','completed','car_not_available','missed')` | `001`, `033`, `047` | `dccDailyJobsRepo`, `staffPortalService`, `server.js` | **Active** |
| `public.service_jobs` | Non-DCC service visits (wash, solar, detailing) | `id` (`UUID`) | `booking_id`/`service_id` (`SET NULL`); `customer_id`/`assigned_staff_id` (`RESTRICT`); composite `(location/vehicle/solar, customer_id)` | `service_category`, `asset_type`, `status`, `scheduled_date`, `enrolled_at`, `started_at`, `before_photos`, `after_photos`, `checklist_results`, `completed_at`, `verified_at`, `auto_verify_at`, `deleted_at`, `is_billable`, `start_gps_*`, `complete_gps_*`, `punch_location_status` | `chk_service_jobs_asset_match`, `status IN ('scheduled','assigned','enrolled','in_progress','completed','verified','cancelled')` *(Note: `scheduled_time` referenced in `serviceJobsRepo` is missing from migrations!)* | `001`, `033`, `042`, `046` | `serviceJobsRepo`, `bookingService` | **Active (Schema drift on `scheduled_time`)** |
| `public.business_units` | Financial/branch units (city-level scaffold) | `id` (`UUID`) | — | `code`, `name`, `city`, `state_name`, `state_code`, `legal_entity_name`, `gstin`, `receipt_prefix`, `is_active` | `UNIQUE(code)` (seeded `VNS-HQ`) | `042` | `paymentsRepo` | **Active** |
| `public.user_business_unit_access` | Admin user to BU scoping map | `id` (`UUID`) | `admin_user_id` → `admin_users` `CASCADE`; `business_unit_id` → `business_units` `CASCADE` | `role_scope` (`city_manager`/`finance_admin`/`operations_admin`/`auditor_readonly`), `is_active` | `uq_user_bu_access(admin_user_id, business_unit_id)` | `042` | `paymentsRepo.checkAdminBusinessUnitAccess` | **Partial (Admin finance only)** |
| `public.document_sequences` | FY monotonic counters | `id` (`UUID`) | `business_unit_id` → `business_units` `RESTRICT` | `financial_year`, `doc_type` (`receipt`/`invoice`/`credit_note`/`refund`/`estimate`), `last_seq` | `uq_doc_seq_bu_fy_type(business_unit_id, financial_year, doc_type)` | `042` | `paymentsRepo.allocateDocumentNumber` | **Active (Only `'receipt'` used)** |
| `public.receiving_accounts` | Cash/bank/UPI/wallet accounts | `id` (`UUID`) | `business_unit_id` → `business_units` `RESTRICT` | `name`, `account_type`, `account_identifier`, `ifsc_code`, `upi_id`, `is_default`, `is_active` | `uq_receiving_accounts_bu_name`, partial `uq_receiving_accounts_default_per_type` | `042` | `paymentsRepo` | **Active** |
| `public.payments` | Immutable payment receipts ledger | `id` (`UUID`) | `business_unit_id`, `customer_id`, `booking_id`, `receiving_account_id`, `collected_by_staff_id` (`RESTRICT`) | `receipt_number`, `currency_code`, `amount`, `payment_mode`, `payment_date`, `reference_no`, `verification_status`, `recorded_by`, `idempotency_key` | `UNIQUE(receipt_number)`, `UNIQUE(idempotency_key)`, trigger `prevent_payments_mutation` (`fn_prevent_payments_mutation`) | `042` | `paymentsRepo`, `paymentService` | **Active** |
| `public.payment_verification_events` | Append-only staff collection verification log | `id` (`UUID`) | `payment_id` → `payments` `RESTRICT` | `event_type`, `previous_status`, `new_status`, `reason`, `actor` | Trigger `prevent_pve_mutation` (`fn_prevent_append_only_mutation`) | `042` | `paymentsRepo`, `paymentService` | **Active** |
| `public.payment_correction_events` | Append-only payment reversal/reclassification log | `id` (`UUID`) | `payment_id` (`RESTRICT`), `effective_receiving_account_id` (`RESTRICT`) | `event_type`, `effective_payment_date`, `reason`, `actor`, `idempotency_key` | `UNIQUE(idempotency_key)`, trigger `prevent_pce_mutation` (`fn_prevent_append_only_mutation`) | `042` | `paymentsRepo`, `paymentService` | **Active** |
| `public.payment_allocations` | Payment-to-booking allocations | `id` (`UUID`) | `payment_id` (`RESTRICT`), `booking_id` (`RESTRICT`) | `invoice_id` (`UUID NULL`, **unconstrained FK**), `allocated_amount`, `status`, `reversed_by`, `reversal_reason`, `idempotency_key` | `UNIQUE(idempotency_key)`, trigger `trg_validate_payment_allocation` (`042` updated in `044`) | `042`, `044` | `paymentsRepo`, `paymentService` | **Active (`invoice_id` unused)** |
| `public.v_payments_effective` | *(VIEW)* Effective payment state + unallocated credit | — | Joins `payments`, `business_units`, `customers`, `receiving_accounts`, lateral `payment_correction_events`, `payment_allocations` | Exposes `effective_receiving_account_id`, `effective_payment_date`, `allocated_amount`, `unallocated_credit_amount` | N/A (Read-only view) | `042` | `paymentsRepo` | **Active** |
| `public.staff_attendance_locations` | Admin-defined geofence points | `id` (`SERIAL`) | — | `name`, `address_text`, `latitude`, `longitude`, `radius_meters`, `applies_to_checkin`, `applies_to_checkout`, `is_active` | `radius_meters` 10–10000 | `045` | `staffAttendanceRepo`, `staffAttendanceService` | **Active** |
| `public.staff_attendance_logs` | Daily staff punch & leave log | `id` (`SERIAL`) | `staff_id` (`CASCADE`), `checkin_location_id`/`checkout_location_id` (`SET NULL`) | `attendance_date`, `status` (`present`/`half_day`/`absent`/`on_leave`/`weekly_off`), `checkin_*`, `checkout_*`, `admin_note` | `UNIQUE(staff_id, attendance_date)` | `045` | `staffAttendanceRepo`, `staffAttendanceService` | **Active** |
| `public.admin_users` | Admin accounts | `id` (`UUID`) | — | `username`, `phone`, `password_hash`, `role` (default `'superadmin'`), `is_active` | `UNIQUE(username)` | `001` | `adminUsersRepo`, `authService` | **Active** |
| `public.auth_sessions` | Admin & Staff bearer/cookie sessions | `id` (`UUID`) | `staff_id` (`CASCADE`), `admin_id` (`CASCADE`) | `token_hash`, `user_type`, `expires_at`, `revoked_at`, `device_id`, `last_activity_at`, `trusted_device_id` | `UNIQUE(token_hash)`, 4 partial indexes | `001`, `033` | `authSessionsRepo`, `authService` | **Active** |
| `public.admin_trusted_devices` | Trusted admin browsers | `id` (`UUID`) | `admin_id` → `admin_users` `CASCADE` | `token_hash`, `device_label`, `browser`, `os`, `trust_expires_at`, `revoked_at` | `UNIQUE(token_hash)` | `001`, `033` | `adminSecurityRepo`, `adminSecurityService` | **Active** |
| `public.admin_security_events` | Security event log | `id` (`BIGSERIAL`) | — | `event_type`, `actor`, `ip_address`, `browser`, `os`, `summary` | 2 indexes | `001`, `033` | `adminSecurityRepo` | **Active** |
| `public.audit_logs` | Immutable audit ledger | `id` (`BIGSERIAL`) | — | `entity_type`, `entity_id`, `action`, `changed_by`, `before_state`, `after_state`, `ip_address` | Trigger `prevent_audit_logs_mutation` (`trg_protect_audit_logs`) | `001` | `auditLogsRepo` | **Active** |
| `public.job_applications` | Public careers form intake | `id` (`SERIAL`) | — | `name`, `mobile`, `age`, `gender`, `city`, `email`, `resume_url`, `status` | 3 indexes | `001` | `jobApplicationsRepo`, `careerService` | **Active** |
| `public.homepage_settings` | Public site rates/offers/coupons/GST config | `id` (`VARCHAR(50)`) | — | `rates_json`, `offers_json`, `coupons_json`, `contact_*`, `gst_percent` (`18.00`) | PK `'primary_config'` | `001` | `homepageConfigService` | **Active** |
| `public.app_settings` | Global JSON KV config | `key` (`VARCHAR(100)`) | — | `value` (`JSONB`), `updated_by` | PK `key` | `001`, `033` | `settingsRepo` | **Active** |
| `public.staff_locations` | Staff GPS breadcrumb telemetry | `id` (`UUID`) | `staff_id` → `staff` `CASCADE` | `latitude`, `longitude`, `accuracy`, `speed`, `battery_level`, `trigger_type`, `captured_at`, `client_event_id`, `device_id`, `is_valid_fix` | Partial unique `uq_staff_loc_client_event(staff_id, client_event_id)` | `001`, `033` | `staffTrackingRepo` | **Active** |
| `public.staff_tracking_current` | Latest staff tracking state | `staff_id` (`UUID`) | `staff_id` → `staff` `CASCADE` | `last_latitude`, `last_longitude`, `current_status`, `today_distance_meters`, `tracking_date`, `device_id` | PK `staff_id` | `001`, `033` | `staffTrackingRepo` | **Active** |
| `public.staff_stoppages` | Detected staff stoppages | `id` (`UUID`) | `staff_id` (`CASCADE`), `matched_customer_id` (`SET NULL`) | `latitude`, `longitude`, `arrived_at`, `departed_at`, `dwell_minutes`, `is_active` | 2 indexes | `001` | `staffTrackingRepo` | **Active** |
| `public.staff_location_pings` | Admin live location ping requests | `id` (`UUID`) | `staff_id` → `staff` `CASCADE` | `requested_by`, `status`, `latitude`, `longitude`, `expires_at` | Partial index `idx_pings_staff_status` | `001` | `staffTrackingRepo` | **Active** |
| `public.staff_tracking_events` | Tracking anomaly / arrival events | `id` (`UUID`) | `staff_id` (`CASCADE`), `job_id` → `service_jobs` (`SET NULL`) | `event_type`, `severity`, `title`, `distance_meters`, `acknowledged_at`, `metadata` | 2 indexes | `001` | `staffTrackingRepo` | **Active** |
| `admin_push_subscriptions` | Admin Web Push endpoints | `id` (`BIGSERIAL`) | — | `endpoint`, `p256dh`, `auth`, `admin_user`, `is_active`, `last_error` | `UNIQUE(endpoint)` (missing explicit `public.` schema prefix) | `043` | `adminPushService` | **Active** |
| `admin_push_config` | VAPID keys KV store | `config_key` | — | `config_value`, `updated_at` | PK `config_key` (missing explicit `public.` schema prefix) | `043` | `adminPushService` | **Active** |
| `meta.schema_migrations` | Migration tracking | `version` | — | `name`, `checksum`, `applied_by`, `applied_at` | PK `version` | `001`, `migrate.js` | `migrations/migrate.js` | **Active** |

### 4.2 Legacy Tables Referenced in Code / `047` (Absent from `001_brd_schema.sql`)

Verified via `Select-String` across `migrations/047`, `db/repositories/`, `services/`:
- `public.subscriptions` & `public.subscription_vehicles`: Referenced in `047` (`lines 90, 178`), `dccDailyJobsRepo.js` (`lines 82, 229, 342`), `routesRepo.js` (`line 109`), `staffPortalService.js` (`line 123`), `bookingService.js` (`lines 1339–1363, 1464, 1556, 1601`), `adminService.js` (`lines 2406, 2556, 3703–4184`), `dccService.js` (`lines 391, 446`).
- `public.staff_assignments`, `public.service_logs`, `public.staff_route_sequences`, `public.hybrid_packages`, `public.staff_service_capabilities`: Referenced in `adminService.js` (`lines 1104, 2404, 2561, 2572, 3907`) and `033` backfill blocks.

---

## 5. ER Diagrams

### 5.1 Current-State ER Diagram *(Existing Tables Verified in `001` + `033`–`048`)*

```mermaid
erDiagram
    CUSTOMERS ||--o{ SERVICE_LOCATIONS : owns
    CUSTOMERS ||--o{ VEHICLES : owns
    CUSTOMERS ||--o{ SOLAR_INSTALLATIONS : owns
    SERVICE_LOCATIONS ||--o{ VEHICLES : hosts
    SERVICE_LOCATIONS ||--o{ SOLAR_INSTALLATIONS : hosts

    SERVICES ||--o{ PACKAGE_ITEMS : included_in
    PACKAGES ||--o{ PACKAGE_ITEMS : contains

    CUSTOMERS ||--o{ BOOKINGS : purchases
    PACKAGES ||--o{ BOOKINGS : optional_pkg
    SERVICES ||--o{ BOOKINGS : optional_svc
    VEHICLES ||--o{ BOOKINGS : optional_vehicle
    SOLAR_INSTALLATIONS ||--o{ BOOKINGS : optional_solar
    SERVICE_LOCATIONS ||--o{ BOOKINGS : at_location
    BOOKINGS ||--o{ BOOKING_ADDONS : attaches
    ADDONS ||--o{ BOOKING_ADDONS : addon_def
    BOOKINGS ||--o{ BOOKING_CONSUMABLES : provisions

    STAFF ||--o| STAFF_AUTH : authenticates
    STAFF ||--o{ STAFF : reports_to
    STAFF ||--o{ STAFF_ATTENDANCE_LOGS : punches
    STAFF_ATTENDANCE_LOCATIONS ||--o{ STAFF_ATTENDANCE_LOGS : geofence
    STAFF ||--o{ ROUTES : assigned_to
    ROUTES ||--o{ ROUTE_STOPS : orders
    VEHICLES ||--o{ ROUTE_STOPS : on_route
    BOOKINGS ||--o{ ROUTE_STOPS : optional_booking
    ROUTES ||--o{ ROUTE_TEMP_ASSIGNMENTS : covered_by

    BOOKINGS ||--o{ DCC_DAILY_JOBS : generates
    ROUTES ||--o{ DCC_DAILY_JOBS : route_ref
    VEHICLES ||--o{ DCC_DAILY_JOBS : cleaned_vehicle
    STAFF ||--o{ DCC_DAILY_JOBS : assigned_or_actual

    BOOKINGS ||--o{ SERVICE_JOBS : optional_booking
    CUSTOMERS ||--o{ SERVICE_JOBS : for_customer
    STAFF ||--o{ SERVICE_JOBS : assigned_staff

    BUSINESS_UNITS ||--o{ RECEIVING_ACCOUNTS : owns
    BUSINESS_UNITS ||--o{ DOCUMENT_SEQUENCES : sequences
    BUSINESS_UNITS ||--o{ BOOKINGS : optional_bu
    BUSINESS_UNITS ||--o{ PAYMENTS : scopes
    ADMIN_USERS ||--o{ USER_BUSINESS_UNIT_ACCESS : granted
    BUSINESS_UNITS ||--o{ USER_BUSINESS_UNIT_ACCESS : scopes
    CUSTOMERS ||--o{ PAYMENTS : pays
    RECEIVING_ACCOUNTS ||--o{ PAYMENTS : receives
    PAYMENTS ||--o{ PAYMENT_VERIFICATION_EVENTS : verified_by
    PAYMENTS ||--o{ PAYMENT_CORRECTION_EVENTS : corrected_by
    PAYMENTS ||--o{ PAYMENT_ALLOCATIONS : allocated
    BOOKINGS ||--o{ PAYMENT_ALLOCATIONS : settles
```

*(Note: Legacy tables `subscriptions`, `subscription_vehicles`, `staff_assignments`, and `service_logs` exist only on upgraded DBs outside `001_brd_schema.sql` and act as uncertain/conflicting relationships with `bookings` and `dcc_daily_jobs`.)*

### 5.2 Conceptual Target-State ER Diagram *(Source of Truth v1.2 — Proposed Evolution)*

```mermaid
erDiagram
    CITIES ||--o{ ZONES : contains
    CITIES ||--o{ BUSINESS_UNITS : maps_to
    ZONES ||--o{ OPERATING_HOURS : schedules
    CITIES ||--o{ OPERATIONAL_CLOSURES : scopes
    ADMIN_USERS ||--o{ USER_SCOPE_GRANTS : authorized_for

    LEADS ||--o| CUSTOMERS : converts_to
    CUSTOMERS ||--o{ ASSETS : owns
    CUSTOMERS ||--o{ SERVICE_LOCATIONS : has
    ASSETS ||--o| VEHICLE_PROFILES : vehicle_ext
    ASSETS ||--o| SOLAR_SITE_PROFILES : solar_ext

    SERVICES ||--o{ SERVICE_VERSIONS : versioned_by
    PACKAGES ||--o{ PACKAGE_VERSIONS : versioned_by
    PACKAGE_VERSIONS ||--o{ PACKAGE_VERSION_ITEMS : defines
    SOLAR_PRICING_POLICIES ||--o{ SOLAR_POLICY_VERSIONS : versioned_by
    SOLAR_POLICY_VERSIONS ||--o{ SOLAR_PRICING_SLABS : tiers

    CUSTOMERS ||--o{ QUOTES : receives
    QUOTES ||--o| ORDERS_PURCHASES : accepted_as
    ORDERS_PURCHASES ||--o{ ENTITLEMENTS : grants
    ORDERS_PURCHASES ||--o| SOLAR_CONTRACTS : creates_amc
    ENTITLEMENTS ||--o{ ENTITLEMENT_LEDGER_EVENTS : immutable_log

    ORDERS_PURCHASES ||--o{ BOOKINGS : schedules
    BOOKINGS ||--o{ WORK_OCCURRENCES : generates
    SOLAR_CONTRACTS ||--o{ WORK_OCCURRENCES : schedules_visits
    WORK_OCCURRENCES ||--o{ WORK_ASSIGNMENTS : assignment_history
    WORK_OCCURRENCES ||--o{ JOB_EXECUTIONS : execution_proof
    WORK_OCCURRENCES ||--o{ ENTITLEMENT_LEDGER_EVENTS : consumes

    ORDERS_PURCHASES ||--o{ INVOICES : billed_by
    INVOICES ||--o{ INVOICE_LINES : itemizes
    INVOICES ||--o{ CREDIT_NOTES : adjusted_by
    PAYMENTS ||--o{ PAYMENT_ALLOCATIONS : allocates_to
    INVOICES ||--o{ PAYMENT_ALLOCATIONS : settled_by

    STAFF ||--o{ STAFF_ATTENDANCE_LOGS : punches
    STAFF ||--o{ STAFF_COMPENSATION_POLICIES : governed_by
    STAFF ||--o{ PAYROLL_SETTLEMENTS : paid_via
```

---

## 6. Domain-Wise Schema Analysis (vs Source of Truth v1.2)

### A. Identity & Multi-City
- **Verified present:** `admin_users`, `auth_sessions`, `admin_trusted_devices`, `admin_security_events`, `staff_auth`, `business_units` (`042`), `user_business_unit_access` (`042`).
- **Gaps:** No `cities` or `zones` tables exist. `business_units` only scopes `payments`, `receiving_accounts`, `document_sequences`, and optional `bookings.business_unit_id`. `customers`, `vehicles`, `solar_installations`, `staff`, `services`, `packages`, `routes`, and `service_jobs` have **no `city_id`, `zone_id`, or `business_unit_id`**. Furthermore, `paymentsRepo.checkAdminBusinessUnitAccess` (`lines 165–167`) bypasses BU access checks for env-based superadmin sessions (`!userId` or non-UUID `userId`), and `admin_users.role` is not enforced uniformly across `server.js` endpoints.

### B. CRM & Assets
- **Verified present:** `customers` supports multiple `service_locations`, `vehicles`, and `solar_installations` with composite FKs `(location_id, customer_id)` preventing cross-customer asset attachment (`001:94-95, 126-127`). `customers` supports multiple active `bookings`.
- **Gaps:** Leads and Customers are merged into `public.customers` (`is_lead`, `lead_stage`) rather than distinct Lead vs Customer entities with explicit conversion audit records and duplicate-resolution merge tooling; lead stage transitions are not constrained by DB `CHECK` or state-machine triggers.

### C. Catalogue & Packages
- **Verified present:** `services`, `packages`, `package_items` (each item has its own `quantity`, `frequency`, `duration_months`), `addons`.
- **Critical Defects:**
  1. **No versioning or purchase snapshots:** `catalogRepo.savePackage` (`lines 244–331`) overwrites `packages`, deletes and recreates `package_items` (`line 259`), and **retroactively mutates** `booking_consumables.total_qty` and `bookings.total_count`/`remaining_count` on existing active bookings (`lines 293–331`).
  2. **Hard deletes:** `catalogRepo.deletePackage` (`line 341`), `deleteService`, `deleteSolarTier` (`line 446`), and `deleteAddon` (`line 514`) run `DELETE FROM` instead of retiring/archiving referenced items (relying only on `ON DELETE RESTRICT` to fail rather than soft-archiving).
  3. **Missing coupon/discount tables:** `homepage_settings.coupons_json` exists only for homepage JSON config (`001:569`); there is no backend coupon redemption, stacking, or discount ledger.

### D. Purchases & Entitlements
- **Verified present:** `booking_consumables` (`039`) tracks `total_qty`, `reserved_qty`, `consumed_qty`, `cadence_mode`, `valid_from`, `valid_until`, `next_due_date` per `(booking_id, service_id)`.
- **Gaps & Defects:**
  1. **Mutable counters instead of append-only ledger:** No `entitlement_events` table exists; reversal/correction history is absent.
  2. **Add-ons have NO `per_visit` consumption tracking:** `booking_addons` (`001:289-297`) only stores `(booking_id, addon_id, quantity, unit_price)` with no `frequency`, `reserved_qty`, `consumed_qty`, or completion confirmation link.
  3. **`bookings.remaining_count` duplicates `booking_consumables`:** Both are updated separately (`bookingsRepo.decrementRemainingCount` vs `bookingConsumablesRepo.consumeReservedCredit`), and `bookingsRepo.createBooking:399` and `updateBooking:515` swallow consumables sync errors with `.catch(() => null)`.
  4. **Monthly cadence hardcoded to 30 days:** `bookingConsumablesRepo.resolveCadence` (`line 31`) sets `monthly` `intervalDays = 30`.

### E. Bookings & Work Execution
- **Verified present:** `bookings`, `dcc_daily_jobs`, `service_jobs`, `routes`, `route_stops`, `route_temp_assignments`.
- **Gaps & Defects:**
  1. **Schema drift on `service_jobs.scheduled_time`:** `serviceJobsRepo.createJob:220` inserts `scheduled_time`, which does not exist in `001` or `033`–`048`.
  2. **Overloaded `bookings` & missing `assignments` history:** `bookings` combines commercial purchase/contract terms, financial summary, and DCC staff assignment (`assigned_dcc_staff_id`). `service_jobs` stores only current `assigned_staff_id`, overwriting prior assignees on reassignment (`serviceJobsRepo.js:244`).
  3. **Missing operational calendar & closures:** No `operating_hours`, `operational_closures` (with exclude-vs-reschedule choice), or slot-capacity/concurrency tables exist.
  4. **DCC recurrence & carry-forward incomplete:** `dccDailyJobsRepo.generateForDate` only handles `daily` and `alternate` (`even-day diff % 2 === 0`), with **no** anniversary cycle arithmetic (`29/30/31` month-end), **no** customer/city weekly-off calendar, **no** carry-forward queue for `missed` (`company_missed`), and `dcc_daily_jobs.status` CHECK (`'auto_generated','completed','car_not_available','missed'`) lacks distinct `customer_unavailable`, `customer_skipped`, `company_missed`, `excluded_by_closure`, and `rescheduled` states.

### F. Solar Pricing & Contracts
- **Verified present:** `solar_installations` (`panel_count`, `kw_load`), `solar_pricing_tiers` (`min_panels`, `max_panels`, `per_panel_rate`, `min_billing_onetime`, `min_billing_amc`).
- **Gaps:** `catalogRepo.calculateSolarQuote` (`lines 380–397`) implements only single-tier lookup × `visitCount` with `Math.max(floor, panels * rate)` applied per visit. **Missing:** configurable single-vs-progressive slab rule, configurable minimum-billing unit (per visit vs per contract vs per site), annual panel-based vs negotiated fixed AMC pricing methods with override approval, half-yearly plan structure, immutable `solar_quotes` / `solar_contracts` / `solar_contract_visits` snapshots.

### G. Workforce
- **Verified present:** `staff` (`joining_date`, `weekly_off`, `salary_amount`, `designation_id`, `reports_to_id`, `documents` JSONB), `staff_attendance_locations`, `staff_attendance_logs` (`present`, `half_day`, `absent`, `on_leave`, `weekly_off`).
- **Gaps:** No `training` status in `staff_attendance_logs.status` CHECK (`045:34`); no attendance-event ledger (only 1 summary row per `(staff_id, attendance_date)`); and **zero database tables** for compensation policies (per-job, per-car, incentives), fuel claims/rates (per-km or fixed), advances, deductions, allowances, or payroll settlements (`staff.salary_amount` is a single unversioned numeric column).

### H. Finance & Invoices
- **Verified present:** `business_units`, `user_business_unit_access`, `document_sequences`, `receiving_accounts`, `payments` (immutable trigger), `payment_verification_events` (append-only trigger), `payment_correction_events` (append-only trigger), `payment_allocations` (validated trigger), `v_payments_effective`.
- **Invoice Investigation Result:** Verified across all 18 migrations, 21 repositories, 17 services, and `server.js`: **no `invoices`, `invoice_lines`, `tax_rates`/`hsn_sac`, or `credit_notes` tables exist**. The only placeholders are `document_sequences.doc_type IN ('receipt','invoice','credit_note','refund','estimate')` (`042:47`), `payment_allocations.invoice_id UUID NULL` (no FK, `042:260`), and `homepage_settings.gst_percent` (`001:574`). Phase 1A is strictly an **operational payment & booking-allocation subledger**, not an invoicing/GST/credit-note system.

---

## 7. Competing Sources of Truth Analysis

| # | Competing Store / Mechanism | What Data Is Stored | Authoritative System | Divergence / Loss Risk & Runtime Scope | Safe Architecture Direction |
|---|---|---|---|---|---|
| 1 | `local_data.json` & `appState` (`server.js:223, 522–820, 1008–1096`) | `staffList`, `customers`, `staffSequences`, `serviceLogs`, `bookings`, `staffSessions`, `adminSessions`, `adminPasswordHash` | Neon PostgreSQL (when `isNeonPrimaryActive()` is true) | **Active in `NODE_ENV=test` or when `DATABASE_URL` is absent.** `saveLocalData` returns early only if `isNeonConfigured() && NODE_ENV === 'production'` (`line 1015`). In local dev without `NODE_ENV=production` or in test runs, fallback code mutates `local_data.json` while Neon stays untouched, creating divergent state; sessions in `appState` can diverge across restarts. | Isolate test fixtures behind explicit repository mocks; remove production `appState` dual paths in `server.js`. |
| 2 | `dccService.js` in-memory arrays (`lines 27–30, 696–914`) & `bookingService.js` `localJobsStore` (`lines 131, 588–1808`) | `localSubscriptionsStore`, `localSubscriptionVehiclesStore`, `localServiceLogsStore`, `localStaffAssignmentsStore`, `localJobsStore` | Neon PostgreSQL | Active whenever `isNeonActive()` is false (`NODE_ENV === 'test'` or `USE_LOCAL_DCC_TEST` or missing DB). Lost completely on process restart; causes test/local execution paths to diverge entirely from PostgreSQL SQL paths (hiding missing-table bugs like `subscriptions`!). | Replace in-memory stores with disposable test PostgreSQL integration tests and strict repository contracts. |
| 3 | Legacy PostgreSQL tables (`subscriptions`, `subscription_vehicles`, `staff_assignments`, `service_logs`, `hybrid_packages`) | DCC subscriptions, route sequences, staff assignments, service logs | Split between `bookings`/`route_stops`/`dcc_daily_jobs` and legacy tables | **Active on upgraded DBs (prod), absent on fresh `001` DBs.** `adminService.js`, `dccService.js`, `bookingService.js`, `dccDailyJobsRepo.js`, `routesRepo.js`, `staffPortalService.js`, and `047` still query or mutate them, creating split-brain updates and crashing fresh installs. | Complete data migration from legacy tables into canonical BRD tables, guard/remove legacy reads, and retire tables only after parity proof. |
| 4 | Direct SQL outside `db/repositories/` (`server.js` + 8 services) | Locations, temp route assignments, bookings, `service_jobs`, `subscriptions`, `payments`, `routes`, `homepage_settings`, `admin_push_*` | Neon PostgreSQL | `server.js` (`lines 6251, 7690–8021, 8481, 8714, 9129, 10287, 10378–10390`) and 8 services bypass repositories with raw `db.query` / `db.withTransaction`, duplicating predicates (e.g. `ACTIVE_DCC_BOOKING_PREDICATE` duplicated across `037`, `047`, `bookingsRepo`, `dccDailyJobsRepo`, `routesRepo`, `bookingService`). | Consolidate all SQL inside domain repositories and canonical predicate helpers. |
| 5 | Cached/denormalized counters (`bookings.remaining_count`, `bookings.paid_amount`, `bookings.due_amount`, `bookings.assigned_dcc_staff_id`) | Remaining wash credits, payment totals, DCC cleaner | `booking_consumables`, `payment_allocations`, `routes.staff_id` | `bookings.remaining_count` can drift from `booking_consumables`; `cancelAndSettleCentralBooking` (`bookingService.js:1685`) overwrites `bookings.payment_status = 'paid'` & `total_amount` without inserting a `payments` row; `bookingsRepo.BOOKING_SELECT_BASE` (`lines 67–78`) dynamically overrides `assigned_dcc_staff_id` with `routes.staff_id`. | Make append-only ledgers (`entitlement_events`, `invoices`, `payments`/`allocations`) authoritative; derive or transactionally trigger summaries. |

---

## 8. Transaction & Data Integrity Findings (By Business Boundary)

| Boundary | Code & DB Operations Traced | Integrity / Concurrency Findings |
|---|---|---|
| **1. Booking creation & slot allocation** | `bookingService.createBooking` (`267+`) → `bookingsRepo.createBooking` (`294–422`) → `bookingConsumablesRepo.provisionForBooking` (`399`) → `serviceJobsRepo.createJob` | **No slot capacity / concurrency locking** (no `operating_hours` or max-concurrent check). `bookingsRepo.createBooking:399` swallows `provisionForBooking` errors with `.catch(() => null)`—if it fails inside `withTransaction`, PostgreSQL enters `25P02` aborted transaction; if outside, booking is created without consumables. `serviceJobsRepo.createJob:220` inserts nonexistent `scheduled_time` on fresh `001` schema. Duplicate active DCC check (`findActiveDccByVehicleId`, `line 324`) has no DB partial unique index backing it, leaving a TOCTOU race under concurrent requests. |
| **2. Package purchase & entitlement creation** | `catalogRepo.savePackage` (`199–337`), `bookingsRepo.createBooking` (`341–418`) | Package edits delete/recreate `package_items` and retroactively inflate active `booking_consumables` & `bookings.total_count` (`catalogRepo.js:259, 292–331`). No package versioning or purchase snapshot exists. |
| **3. Work completion & entitlement consumption** | `bookingService.completeJob` (`703–780`) → `serviceJobsRepo.findByIdForUpdate` (`FOR UPDATE`) → `serviceJobsRepo.completeJob` → `runOptionalInTx` `consumeReservedCredit` (`767–769`) | `serviceJobsRepo` row lock (`FOR UPDATE`) + terminal-state guard prevent double completion on `service_jobs`, **but** wrapping `consumeReservedCredit` in `runOptionalInTx` (`SAVEPOINT`) means if credit consumption fails, `completeJob` still commits `completed` while silently skipping entitlement deduction! Also `service_jobs.booking_id` -> `consumeReservedCredit` updates `booking_consumables` without updating `bookings.remaining_count` in the same call. |
| **4. Add-on completion & consumption** | `bookingsRepo.createBooking:401–415` inserts `booking_addons` | **MISSING:** `booking_addons` has no `frequency`, `reserved_qty`, `consumed_qty`, or completion linkage. `per_visit` add-on consumption cannot currently be enforced or tracked. |
| **5. Payment recording & allocation** | `paymentService.recordPayment` (`20–145`), `allocatePayment` (`216–283`), `reverseAllocation` (`285–314`), `correctOrReversePayment` (`316–393`) + DB triggers (`042`, `044`) | **Strongest boundary in codebase:** Uses `db.withTransaction`, `FOR UPDATE` row locks on `payments` and `bookings`, `idempotency_key` unique constraints, immutable/append-only triggers, `fn_validate_payment_allocation` (`044` enforces customer & BU match + over-allocation prevention), and atomic `document_sequences` upsert (`paymentsRepo.js:119-126`). *Minor gap:* `allocatePayment` only honors `idempotencyKey` on `payment_allocations` when `allocations.length === 1` (`paymentService.js:260`), so multi-booking split allocations do not persist an idempotency key. |
| **6. Invoice issuance** | None implemented | **MISSING:** No `invoices` or `invoice_lines` tables; `payment_allocations.invoice_id` is an unconstrained nullable UUID (`042:260`). |
| **7. Booking cancellation & financial adjustments** | `bookingService.cancelAndSettleCentralBooking` (`1637–1779`), `deallocateBookingOperationalState` (`1232–1433`), `cancelBooking` (`816–894`) | **Critical issues:** (a) `deallocateBookingOperationalState:1338-1363` runs unguarded `UPDATE public.subscriptions ... FROM public.subscription_vehicles`, which crashes & rolls back transactions on fresh `001` DBs; (b) `cancelAndSettleCentralBooking` (`1679–1695`) mutates `bookings.total_amount` and sets `payment_status = 'paid'` in `prorata_paid` mode without recording a `payments` / `payment_allocations` or credit-note entry, bypassing the Phase 1A ledger; (c) `serviceJobsRepo.cancelJob:478` allows `status NOT IN ('verified', 'cancelled')`, which would allow cancelling a `completed` job if invoked directly. |
| **8. DCC recurrence generation & carry-forward** | `server.js:10709–10746`, `dccDailyJobsRepo.generateForDate` (`44–179`), `dccService` | `dccDailyJobs.uq_dcc_daily_jobs_date_vehicle` prevents same-day duplicate rows (`generateForDate` is idempotent on `(job_date, vehicle_id)`), **but** `dccDailyJobsRepo` crashes on fresh DBs (`subscription_vehicles`), `server.js:10738` calls `dccService.markMissedJobs()` which does **not exist** on `dccService.js`, and no carry-forward obligation table/queue exists. |

---

## 9. Financial & Entitlement Integrity Findings

1. **Dual Financial Truth Between Phase 1A Subledger & Booking Mutations:** `payments` / `payment_allocations` enforce immutability via triggers (`042`), yet `bookingService.cancelAndSettleCentralBooking` (`lines 1683–1695`) directly edits `bookings.total_amount` and `bookings.payment_status`, and `bookingsRepo.updateBooking` (`lines 465–472`) permits direct overwrites of `payment_status` and `total_amount` without ledger entries.
2. **Legacy Unverified Classification:** `042_phase1a_financial_foundation.sql:124-144` prudently avoided fabricating fake payment rows by marking pre-existing `'paid'` bookings as `'legacy_unverified'`, preserving audit honesty.
3. **Unallocated Customer Credit:** Supported accurately via `v_payments_effective.unallocated_credit_amount` (`042:340-343`) and `payment_allocations`.
4. **Entitlement Split & Silent Failure Risk:** `booking_consumables` (`039`) tracks per-service credits, while `bookings.total_count`/`remaining_count` maintains a coarse aggregate. Because `bookingService.completeJob:767` swallows `consumeReservedCredit` failures inside a `SAVEPOINT`, a job can be marked `completed` without deducting credit. Furthermore, `findDueConsumables` (`bookingConsumablesRepo.js:267`) filters `bc.reserved_qty = 0`, hiding remaining credits whenever any single visit is currently reserved.
5. **No Tax/GST/HSN/Invoice Snapshot:** Only `homepage_settings.gst_percent` (`18.00`) and `business_units.gstin` exist; no per-service HSN/SAC, CGST/SGST/IGST split, or immutable invoice snapshot exists.

---

## 10. Multi-City Isolation Analysis

- **What exists:** `public.business_units` (`042:12-25`, seeded with `VNS-HQ`) and `public.user_business_unit_access` (`042:32-40`). `paymentsRepo.checkAdminBusinessUnitAccess` (`lines 156–178`) checks BU access for UUID-based admin users when listing/recording payments, and `fn_validate_payment_allocation` (`044:28-30`) blocks allocating a payment in BU A to a booking in BU B.
- **What is missing:**
  - `bookings.business_unit_id` is **nullable** (`042:87`), and `fn_validate_payment_allocation` skips the BU check when `b_rec.business_unit_id IS NULL`.
  - **Zero city/zone/BU columns** exist on `customers`, `service_locations`, `vehicles`, `solar_installations`, `staff`, `services`, `packages`, `solar_pricing_tiers`, `routes`, `dcc_daily_jobs`, or `service_jobs`.
  - No `cities` or `zones` master tables exist, and `checkAdminBusinessUnitAccess` (`paymentsRepo.js:165-167`) returns `true` for env-password superadmin sessions.
  - **Conclusion:** Multi-city data isolation is **not** enforceable today for CRM, catalogue, bookings, DCC, solar, or staff operations.

---

## 11. Legacy Database Dependency Analysis

Despite commit `2efa811` consolidating schema into `001_brd_schema.sql`, **upgraded production databases and active code still depend on legacy schema objects**:
- **`subscriptions` & `subscription_vehicles`:** Queried directly in `047`, `dccDailyJobsRepo.js`, `routesRepo.js`, `bookingService.js`, `staffPortalService.js`, `adminService.js`, and `dccService.js`.
- **`staff_assignments`, `service_logs`, `staff_route_sequences`, `hybrid_packages`:** Referenced in `adminService.js` (`lines 1104, 2404, 2561, 2572, 3907`) and `dccService.js` (`lines 660, 877–898`).
- **`customers.source_sheet_name` / `source_row_index`:** Still queried by `adminService.js:1088` (`SELECT * FROM public.customers WHERE source_row_index = $1`), which would **crash on a fresh `001_brd_schema.sql` DB** because `001_brd_schema.sql` omits `source_row_index`!
- **Schema Divergence Between Fresh vs Upgraded DBs:** `033_upgrade_legacy_to_brd_v1.sql` adds missing columns to legacy tables but omits several `001_brd_schema.sql` `CHECK` constraints, composite `FOREIGN KEY` constraints (`fk_vehicles_location_customer`, `fk_bookings_location_customer`), and unique indexes (`uq_vehicles_cust_reg`), meaning upgraded production DBs have weaker relational enforcement than `001_brd_schema.sql`.

---

## 12. Source-of-Truth Requirement Gap Matrix

| Source-of-Truth Ref | Requirement Summary | Classification | Actual Tables / Columns & File References | Impact & Risk | Recommended Remediation & Phase |
|---|---|---|---|---|---|
| **§2.2 Multi-city** | City/zone serviceability & strict backend data isolation | **PARTIALLY IMPLEMENTED** | Only `business_units` & `user_business_unit_access` (`042`); `paymentsRepo.js:156-178`. Missing on customers, staff, services, packages, routes, bookings. | Noida pilot could leak Varanasi services/customers/staff. **High.** | Add `cities`, `zones`, mandatory `city_id`/`zone_id` scoping & query filters (Phase 1–2). |
| **§3 Domain distinctions** | Package ≠ Booking ≠ Occurrence ≠ Assignment ≠ Completion ≠ Invoice ≠ Payment | **PARTIALLY IMPLEMENTED** | `bookings` overloads purchase + DCC staff; `service_jobs` overwrites `assigned_staff_id`; no `invoices` or `work_assignments` history table. | Lost assignment history & blurred commercial/execution state. **High.** | Separate `orders_purchases`, `work_occurrences`, `work_assignments`, `invoices` (Phase 1, 3, 4, 8). |
| **§4.1–4.3 CRM & Assets** | Separate Lead vs Customer, multiple assets/services per customer | **IMPLEMENTED BUT DEFECTIVE** | `customers` (unified with `is_lead`), `service_locations`, `vehicles`, `solar_installations` (`001`). Multi-asset & multi-booking work, but `adminService.js:1088` queries nonexistent `source_row_index` on fresh DBs. | Fresh DB lookup crash; no formal lead-to-customer conversion audit table. **Medium.** | Remove `source_row_index` dependency; add explicit lead conversion entity/history (Phase 2). |
| **§5.2 Package versioning** | Versioned packages & immutable purchase snapshots | **IMPLEMENTED BUT UNSAFE** | `packages`, `package_items` (`001`), `catalogRepo.js:244-343`. Editing mutates active `booking_consumables`; hard `DELETE` on `packages`. | Corrupts historical purchases & customer entitlements. **Critical.** | Add `package_versions` + immutable `purchase_snapshots`; replace hard delete with archive (Phase 3). |
| **§5.3–5.4 Entitlements & Add-ons** | Auditable entitlement ledger; `per_visit` add-on consumption | **PARTIALLY IMPLEMENTED** | `booking_consumables` (`039`), `booking_addons` (`001:289`). Mutable counters; `booking_addons` lacks usage tracking; `completeJob:767` swallows errors in `SAVEPOINT`. | Add-on usage untracked; possible silent non-deduction on completion. **High.** | Add append-only `entitlement_events` and `booking_addon_entitlements` (Phase 3). |
| **§5.5 Coupons & Discounts** | Fixed/% coupons, eligibility, stacking, discount snapshots | **MISSING** | Only `homepage_settings.coupons_json` (`001:569`). No coupon/discount tables or booking snapshot columns. | No server-authoritative promo/discount audit. **Medium.** | Design `coupons`, `coupon_redemptions`, `discount_allocations` (Phase 3). |
| **§6 Solar Pricing & AMC** | Slab rules (single vs progressive), min billing unit, one-time/half-yearly/AMC, negotiated fixed, snapshots | **PARTIALLY IMPLEMENTED** | `solar_pricing_tiers` (`001`), `catalogRepo.calculateSolarQuote` (`380–397`). Only single-tier × visits with per-visit floor; no `solar_contracts`, visits, or snapshots. | Cannot support annual panel-based, half-yearly custom, or negotiated AMC snapshots. **High.** | Implement `solar_pricing_policies`, `solar_quotes`, `solar_contracts`, `solar_contract_visits` (Phase 3 & 6; resolve D-01, D-02). |
| **§7.1–7.3, 7.6 Booking & Slots** | Unassigned queue, dynamic hours, closures, 15-min slots, concurrency | **PARTIALLY IMPLEMENTED** | `bookings`, `service_jobs` (`001`); `serviceJobsRepo.js:220` uses missing `scheduled_time`. No `operating_hours`, `operational_closures`, or slot capacity locks. | Fresh DB insert crash (`scheduled_time`); overbooking & closure conflicts unguarded. **Critical.** | Add `scheduled_time` fix, `operating_hours`, `operational_closures`, slot capacity locking (Phase 4). |
| **§7.4 DCC Recurring Engine** | Anniversary cycles, closures (exclude/reschedule), company-missed carry-forward, separated outcomes, cleaner history | **IMPLEMENTED BUT DEFECTIVE** | `routes`, `route_stops`, `dcc_daily_jobs` (`001`); `dccDailyJobsRepo`, `dccService`. `047` & `dccDailyJobsRepo` crash on fresh DB (`subscription_vehicles`); `server.js:10738` calls missing `dccService.markMissedJobs`; no anniversary/carry-forward engine. | Broken fresh installs; missed-job timer is a no-op; cannot reconcile anniversary cycles or carry-forward. **Critical.** | Decouple from `subscription_vehicles`, build anniversary cycle + carry-forward & outcome enum (Phase 5; resolve D-03–D-06). |
| **§8 Workforce & Payroll** | Attendance, joining-date calendar, leave, configurable training, fuel (km/fixed), payroll | **PARTIALLY IMPLEMENTED** | `staff` (`001`, `036`, `045`), `staff_attendance_locations`, `staff_attendance_logs` (`045`). Missing `training` status, event log, fuel & payroll tables. | Cannot compute salary, incentives, advances, deductions, or fuel claims. **High.** | Extend attendance calendar (`training`) and add compensation/fuel/payroll tables (Phase 7 & 9; resolve D-09, D-10). |
| **§9.1, 9.4–9.5 Payments & Ledger** | Immutable manual payments, allocations, unallocated credit, reversals | **IMPLEMENTED BUT UNSAFE (Bypassed)** | `payments`, `payment_allocations`, `payment_verification_events`, `payment_correction_events`, `v_payments_effective` (`042`, `044`). Bypassed by `cancelAndSettleCentralBooking` (`bookingService.js:1685`) & `updateBooking` (`bookingsRepo.js:465`). | Direct `bookings.payment_status` mutation breaks ledger reconciliation. **High.** | Route all settlements/refunds through `paymentService` / credit notes (Phase 8). |
| **§9.2–9.3 Invoices & GST** | Advance/periodic/completion invoices, GST/HSN/SAC, credit notes | **MISSING** | Only `document_sequences.doc_type` (`042:47`), `payment_allocations.invoice_id` (`042:260`), `homepage_settings.gst_percent` (`001:574`). | No legal tax invoices or credit notes. **Critical.** | Add `invoices`, `invoice_lines`, `tax_policies`, `credit_notes` (Phase 8; resolve D-12). |
| **§12.5 Fresh Install & Migration Integrity** | Clean replay `001`→`048` & concurrency-safe runner | **IMPLEMENTED BUT UNSAFE** | `migrations/migrate.js`, `001`, `033`–`048`, `lib/startupSafety.js`. Inner `COMMIT` in `001`/`033`/`034`; no advisory lock; `047` crashes on fresh DB. | Fresh environment provisioning fails; concurrent deploy race risk. **Critical.** | Fix `047` guard, remove inner `BEGIN/COMMIT`, add `pg_advisory_lock`, fix `startupSafety` DB classification (Phase 1). |

---

## 13. Risk Register

| ID | Risk | Severity | Evidence |
|---|---|---|---|
| **R-01** | Fresh database install crashes on `047` & runtime crashes on `service_jobs.scheduled_time` and `subscription_vehicles` | **CRITICAL** | `047:90,178`; `serviceJobsRepo.js:220`; `dccDailyJobsRepo.js:82`; `routesRepo.js:109`; `bookingService.js:1339`; `adminService.js:1088` |
| **R-02** | Package edits retroactively overwrite active customer entitlements & hard deletes exist | **CRITICAL** | `catalogRepo.js:259,292-343` |
| **R-03** | No `invoices` / `invoice_lines` / GST snapshot or credit-note schema; `cancelAndSettleCentralBooking` bypasses payment ledger | **CRITICAL** | `042:47,260`; `bookingService.js:1683-1695`; `bookingsRepo.js:465` |
| **R-04** | Migration runner lacks advisory lock, ignores checksum drift, has inner `BEGIN/COMMIT` in `001`/`033`/`034`, and `startupSafety` misclassifies `cwp_customer_db` | **HIGH** | `migrate.js:121-147`; `001:7,718`; `033:15,816`; `startupSafety.js:91` |
| **R-05** | `dccService.markMissedJobs()` does not exist & `dccService.js` calls removed `repos.subscriptions` / `repos.serviceLogs` | **HIGH** | `server.js:10738`; `dccService.js:660,757,835-898`; `db/repositories/index.js` |
| **R-06** | `completeJob` swallows `consumeReservedCredit` errors in `SAVEPOINT`; `createBooking` swallows `provisionForBooking` errors | **HIGH** | `bookingService.js:767-769`; `bookingsRepo.js:399,515` |
| **R-07** | Multi-city isolation missing across CRM, catalogue, bookings, DCC, solar, and staff; env-admin bypasses BU check | **HIGH** | `042:12-40,87`; `paymentsRepo.js:165-167` |
| **R-08** | No booking slot capacity/concurrency lock, no operational closures, no add-on `per_visit` usage ledger | **HIGH** | `001:289-297,395-432`; `bookingService.js:267+` |
| **R-09** | Upgraded production DBs lack several `001_brd_schema.sql` constraints/triggers (`033` did not retrofit all FKs/CHECKs) | **MEDIUM** | `033_upgrade_legacy_to_brd_v1.sql` vs `001_brd_schema.sql` |
| **R-10** | Dual persistence (`local_data.json`, in-memory stores) and direct SQL in `server.js` / 8 services | **MEDIUM** | `server.js:1014-1096`; `dccService.js:27`; `bookingService.js:131` |

---

## 14. Recommended Target Database Architecture

Keep **Neon PostgreSQL (`pg`)** as the single authoritative store and evolve incrementally within the modular monolith:
1. **Harden Foundation (Phase 1):** Single migration runner with `pg_advisory_lock`, checksum verification, no inner `BEGIN/COMMIT` inside SQL files, fixed `service_jobs.scheduled_time`, removed unguarded legacy table queries, central `domain_outbox_events` & `idempotency_keys` patterns.
2. **Multi-City & Identity (Phase 1–2):** `cities`, `zones`, non-null `city_id`/`business_unit_id` scoping on core tables, and dedicated `leads` + `lead_conversions` history.
3. **Versioned Catalogue, Solar & Entitlements (Phase 3 & 6):** `service_versions`, `package_versions`, `package_version_items`, `addons`, `purchase_snapshots`, append-only `entitlement_events`, `booking_addon_entitlements`, `coupons`/`coupon_redemptions`, `solar_pricing_policies`/`slabs`/`quotes`/`contracts`/`contract_visits`.
4. **Calendar, Occurrences & DCC Engine (Phase 4–5):** `operating_hours`, `operational_closures`, `slot_capacity_policies`, distinct `work_occurrences` & `work_assignments` history, DCC `service_cycles` (anniversary), and `carry_forward_obligations`.
5. **Complete Finance & Payroll (Phase 8–9):** `invoices`, `invoice_lines`, `tax_policies` (HSN/SAC), `credit_notes`, `refunds` (linked to `payment_allocations.invoice_id`), plus `staff_compensation_policies`, `fuel_claims`, `staff_advances_deductions`, and `payroll_settlements`.
6. **Future Workstreams (Phases 12–15, NOT now):** Reserve only clean entity references and outbox seams (`Section 12.9` of Source of Truth); do not create `communication_messages`, `assistant_*`, or `gateway_*` tables until Phases 1–11 are verified.

---

## 15. Migration & Data Preservation Strategy

1. **Snapshot & Verify Production First (Before Any DDL):** Run a read-only schema introspection diff comparing actual production Neon `pg_catalog` / `information_schema` against `001_brd_schema.sql` + `033`–`048` to capture every legacy column/table (`subscriptions`, `subscription_vehicles`, `service_logs`, `staff_assignments`, `scheduled_time`, missing constraints from `033`).
2. **Make Fresh Install & Upgraded DB Converge:** Fix `047` / `service_jobs.scheduled_time` / legacy queries via a new forward migration (e.g., `049+` — never edit already-applied migrations on production without checksum reconciliation) and backfill missing `001` constraints only after running orphan-detection queries on production.
3. **Zero-Loss Legacy Retirement:** Migrate any remaining active `subscriptions`/`subscription_vehicles` rows into canonical `bookings`/`route_stops`, verify zero code reads legacy tables, archive legacy tables (`ALTER TABLE ... RENAME TO legacy_*` before eventual drop), and eliminate `local_data.json` / in-memory business stores outside isolated unit-test mocks.

---

## 16. Open Questions

1. **Production Schema Drift:** Which legacy tables (`subscriptions`, `subscription_vehicles`, `service_logs`, `staff_assignments`, `hybrid_packages`) and columns (`service_jobs.scheduled_time`, `customers.source_row_index`) currently exist and still hold live/active rows in the production Neon database?
2. **Active Legacy Endpoints:** Are `getCustomerDccDetails`, `renewCustomerDccSubscription`, `stopCustomerDccSubscription`, and `cancelCustomerDccSubscription` (`server.js:9430-9514`) still invoked by any screen, given `dccService.js` calls removed repositories?
3. **Owner Policy Decisions Blocking Schema Design:** Resolve `D-01` (solar slab single vs progressive), `D-02` (solar minimum billing unit), `D-03` (29/30/31 anniversary rule), `D-04`–`D-06` (DCC carry-forward expiry, closure reschedule target, customer-skip forfeiture), `D-09`–`D-13` (training pay, fuel km approval, coupons, GST/HSN, cancellation refunds) before designing Phase 3–9 migrations.

---

## 17. Recommended Next Audit Task (Task 03)

**Task 03 — API Surface, Authentication, Authorization & Security Forensic Audit:**  
Map every HTTP route and all ~130+ `POST /api` `payload.action` branches in `server.js` to their exact auth check (`resolveAdminSession` / `resolveStaffSession`), CSRF verification, RBAC/IDOR/BU scoping, input validation, caller UI modules, and side effects—verifying audit leads such as `backfillHindi`, unauthenticated `dccService` routes (`server.js:9430-9514`), `cancelSpecialJob` signatures, list pagination limits, and `v2-staff.js` / `v2-hybrid-packages.js` wiring.
