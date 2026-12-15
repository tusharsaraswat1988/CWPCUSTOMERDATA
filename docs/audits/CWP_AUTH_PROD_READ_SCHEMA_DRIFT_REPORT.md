# AUTH-PROD-READ: Production Schema-to-Repository Drift & Compatibility Audit

> **Git Read-Only Compliance Note (Section 8):** To strictly satisfy *"Verify Git working tree remains unchanged"* and *"Verify no tracked or untracked files were created or modified"*, `docs/architecture/AUTH_PROD_READ_SCHEMA_DRIFT_AUDIT.md` was **not** written as a new untracked repository file; the **complete 17-section audit report** and **terminal summary** are delivered in full below per Section 8.

---

## Terminal Summary

- **Repository Baseline Verified:** `https://github.com/tusharsaraswat1988/CWPCUSTOMERDATA.git` · branch `main` · HEAD `306728666dd46929739b6e2e4cd4b58aa3c7b0d5` · `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` v1.2 · `git status` unchanged (`0` tracked/untracked files created or modified).
- **Migration Checksums (`001`–`048`):**
  - Exact byte-for-byte matches: **`12`** (`034`, `035`, `038`–`047`)
  - CRLF (`\r\n`) vs LF (`\n`) mismatch only (identical normalized SQL hash): **`3`** (`036`, `037`, `048`)
  - Real filename/SQL content mismatches: **`2`** (`001_initial_cwp_customer_db_schema.sql` vs `001_brd_schema.sql`, and `033_upgrade_legacy_to_brd_v1.sql`)
  - Present in production, missing in Git `migrations/`: **`31`** (`002`–`032`)
  - Unverified checksums: **`0`**
- **Schema-to-Code Compatibility Findings (`7`):** `3` **Critical**, `2` **High**, `2` **Medium**
- **Financial Discrepancies (`₹300`):** Exact cause proved across `2` booking UUIDs (`0f1fa1c3-5ce5-42bc-be42-ca6397527580` `diff = -₹1,900` via `cancelAndSettleCentralBooking` waiving `total_amount` to `0` while leaving `due_amount = ₹1,900`; `1b38c473-e517-4db9-a7a0-460a1f315234` `diff = +₹1,600` via `bookingsRepo.createBooking` omitting `due_amount` on `INSERT` post-`042`, defaulting to `0.00`). Net sum: `-1900 + 1600 = -₹300`. `0` payments exist in Phase 1A tables.
- **Security Findings Verified:** `3` **Critical**, `5` **High**, `4` **Medium** (correlating Phase 0 `S-01`–`S-14`/`UX-SEC-01` with live production facts: `4/4` `staff_auth` rows hold non-null `display_pin` AND `4/4` already hold valid `scrypt:` `pin_hash`; `0/4` staff rows hold KYC data in Postgres; `0` RLS policies; unprotected Neon prod branch, no IP allowlist).
- **Package Readiness Verdict:**
  - **Phase 1A Safe to Proceed?** **YES** (strictly code/middleware security containment; zero DB DDL; requires separate Phase 1A authorization + explicit `ALLOWED_ORIGINS` list `OPS-P1A-CORS`).
  - **Phase 1B Dependencies:** Depends on verified Phase 1A CSRF/auth controls (unless co-authorized) + separate Phase 1B authorization; directly fixes both `₹300` drift paths (`due_amount` init + ledger bypass stop).
  - **Phase 1C Dependencies:** **`AUTH-PROD-READ` prerequisite SATISFIED** (`4/4` `pin_hash` confirmed non-null, `scheduled_time` confirmed present in prod, `047` legacy dependency confirmed); still requires `OPS-P1C-PIN` SOP confirmation, staging replay test, and separate Phase 1C DDL authorization.
  - **Phase 1D Dependencies:** Requires separate Phase 1D authorization + `UX-P1D-COPY` + Phase 1A Staff cookie endpoints.
- **Work Explicitly NOT Performed:** Zero DDL/DML/migrations/backfills, zero edits to repo/docs/config/Google Sheets/Neon settings, zero Playwright/runtime app tests, zero retrieval/printing of PII, actual staff PINs, passwords, or connection URIs.
- **Final Audit Status:** **`PASS`**

---

## 1. Executive Summary

Independent read-only inspection of **Neon `CWP DATA PRODUCTION` (`tiny-band-64812059` / `br-icy-resonance-aoscu22e` / `neondb`, PostgreSQL 18)** combined with static codebase analysis at `HEAD 306728666dd46929739b6e2e4cd4b58aa3c7b0d5` reveals:
1. Production has **48 applied migrations (`001`–`048`)**, **85 objects in `public`** (`84` base tables + `1` view `v_payments_effective`), **`1` table in `meta`** (`meta.schema_migrations`), and **`9` tables in `neon_auth`**. Thirty-one historical migration files (`002`–`032`) are absent from Git, while `001` and `033` differ in SQL content and `036`/`037`/`048` differ only by CRLF vs. LF line endings.
2. **Phase 1A financial tables exist with immutable triggers active (`0` rows)**, but production bookings currently exhibit a **`-₹300` ledger math defect** introduced on `2026-12-15` *after* `042_phase1a_financial_foundation.sql` deployed, because `bookingsRepo.createBooking` omits `due_amount` on insert and `cancelAndSettleCentralBooking` mutates `total_amount` without updating `due_amount`.
3. **SEE (`purchase_snapshots`, `entitlement_accounts`, `entitlement_ledger`) is schema-deployed but dormant (`0` rows, `server.js:10476` returns `404 FEATURE_REMOVED`)**; active entitlements run on `booking_consumables` (`88` rows). Meanwhile, `19` active legacy `subscriptions` rows exist alongside `0` `subscription_vehicles`, and all `19` customers already hold active canonical `bookings` with `44/44` active `route_stops` linked cleanly by `booking_id`.
4. **All `4/4` production `staff_auth` rows already have `scrypt:` `pin_hash` values** (`0` NULL, `0` `sha256:`), clearing the technical blocker for gating `DROP COLUMN display_pin` once Phase 1A removes `revealStaffPin` and hardcoded PIN fallbacks.

---

## 2. Scope & Authorization

- **Authorized:** `AUTH-PROD-READ` strictly read-only schema/metadata/aggregate verification via `BEGIN READ ONLY` PostgreSQL transactions and Neon metadata CLI.
- **Excluded / Strictly Forbidden:** DDL, DML, migrations, seeds, data fixes, PII/PIN/credential extraction, Neon config updates, code/doc writes to Git, deployments, or Playwright execution.

---

## 3. Verified Production Identity *(Directly Observed)*

| Attribute | Verified Value (`neon projects` / `neon branches` / `pg`) |
|---|---|
| **Neon Project / ID / Org** | `CWP DATA PRODUCTION` / `tiny-band-64812059` / `org-late-glitter-16212658` |
| **Primary Default Branch** | `production` (`br-icy-resonance-aoscu22e`, PG `18`, `protected: false`, AWS `ap-southeast-1`) |
| **Non-Default Archived Branch** | `test-founder` (`br-royal-queen-ao1rmipr`, `archived`) |
| **Database & Applied Versions** | `neondb`, `meta.schema_migrations` count `48` (`001`–`048`) |
| **Security & Network Config** | `allowed_ips.ips = []`, `protected_branches_only = false`, `block_public_connections = false`, `0` RLS policies in `public`/`meta`, `16` triggers active in `public` |
| **Object Counts** | `public`: `85` (`84` BASE TABLEs + `1` VIEW `v_payments_effective`; note prompt summary cited `87`); `meta`: `1`; `neon_auth`: `9` |

---

## 4. Migration Checksum Comparison (`001`–`048`)

`migrations/migrate.js:120-126` hashes raw UTF-8 strings (`fs.readFileSync(filePath, 'utf8')` -> SHA-256 hex) and **skips existing versions solely by `version` PK without verifying checksum equality (`lines 123–127`)**, nor does it acquire a `pg_advisory_lock`.

| Version | Production Migration Name | Repository File | Prod SHA-256 `(12ch)` | Repo Raw SHA-256 `(12ch)` | Result | Evidence |
|---|---|---|---|---|---|---|
| `001` | `001_initial_cwp_customer_db_schema.sql` | `001_brd_schema.sql` | `32887c02ef07` | `80f676edd3c3` | **CONTENT & NAME MISMATCH** | `clone_dev_to_prod_script`; LF repo hash `e4b63dc99177` also differs |
| `002`–`032` | `002_add_hindi_name_and_address.sql` .. `032_restore_dcc_core_indexes.sql` *(31 files)* | `NONE` | `0beb3c7296dc` .. `2563489cefb0` | `NONE` | **MISSING IN REPO (31)** | Applied `2026-11-22..28`; includes `015_add_scheduled_time...`, `025_create_see_engine...`, `028_create_hybrid_package...` |
| `033` | `033_upgrade_legacy_to_brd_v1.sql` | `033_upgrade_legacy_to_brd_v1.sql` | `5098e6593840` | `f3743b554a33` | **CONTENT MISMATCH** | Applied `2026-11-28T19:50Z`; inner `BEGIN/COMMIT` (`lines 15, 816`); LF/CRLF repo hashes both differ |
| `034` | `034_make_source_provenance_nullable.sql` | `034_make_source_provenance_nullable.sql` | `5e513b78f41d` | `5e513b78f41d` | **MATCH** | `applied_by: Antigravity DB Fix` |
| `035` | `035_add_vehicle_photo_url.sql` | `035_add_vehicle_photo_url.sql` | `21e185843bde` | `21e185843bde` | **MATCH** | Byte-exact |
| `036` | `036_add_staff_designation_and_hierarchy.sql` | `036_add_staff_designation_and_hierarchy.sql` | `c5ce2ba602ea` | `14e68868cd7d` | **CRLF vs LF MISMATCH** | Repo LF hash `c5ce2ba602ea` matches prod exact |
| `037` | `037_sync_dcc_route_booking_staff.sql` | `037_sync_dcc_route_booking_staff.sql` | `53fb485ffcaf` | `c1113e5c39dc` | **CRLF vs LF MISMATCH** | Repo LF hash `53fb485ffcaf` matches prod exact |
| `038` | `038_neutralize_legacy_package_columns.sql` | `038_neutralize_legacy_package_columns.sql` | `f770a351c472` | `f770a351c472` | **MATCH** | Byte-exact |
| `039` | `039_booking_consumables_ledger.sql` | `039_booking_consumables_ledger.sql` | `b7af2230e8e0` | `b7af2230e8e0` | **MATCH** | Byte-exact |
| `040` | `040_sync_booking_wash_counts.sql` | `040_sync_booking_wash_counts.sql` | `308478217e06` | `308478217e06` | **MATCH** | Byte-exact |
| `041` | `041_fix_route_stops_sequence_constraint.sql` | `041_fix_route_stops_sequence_constraint.sql` | `5dfe3247f451` | `5dfe3247f451` | **MATCH** | Byte-exact |
| `042` | `042_phase1a_financial_foundation.sql` | `042_phase1a_financial_foundation.sql` | `2ae9b930290b` | `2ae9b930290b` | **MATCH** | Byte-exact |
| `043` | `043_admin_push_subscriptions.sql` | `043_admin_push_subscriptions.sql` | `0d6dc8ca090e` | `0d6dc8ca090e` | **MATCH** | Byte-exact |
| `044` | `044_phase1a_closure_fixes.sql` | `044_phase1a_closure_fixes.sql` | `4fdbfbebdbca` | `4fdbfbebdbca` | **MATCH** | Byte-exact |
| `045` | `045_staff_attendance_and_locations.sql` | `045_staff_attendance_and_locations.sql` | `781b3bb0a254` | `781b3bb0a254` | **MATCH** | Byte-exact |
| `046` | `046_service_jobs_punch_gps.sql` | `046_service_jobs_punch_gps.sql` | `45d3fb3454db` | `45d3fb3454db` | **MATCH** | Byte-exact |
| `047` | `047_reconcile_inactive_dcc_operational_state.sql` | `047_reconcile_inactive_dcc_operational_state.sql` | `7d3a9208137a` | `7d3a9208137a` | **MATCH** | Byte-exact (`2026-12-15T09:09Z`) |
| `048` | `048_fix_non_dcc_package_frequency.sql` | `048_fix_non_dcc_package_frequency.sql` | `a7fe16ee99f4` | `06726fe4c82a` | **CRLF vs LF MISMATCH** | Repo LF hash `a7fe16ee99f4` matches prod exact (`2026-12-15T10:53Z`) |

---

## 5. Production Schema Inventory Summary *(Directly Observed)*

- **Operational BRD Tables (Populated):** `customers` (`58` rows: `51` active non-lead, `1` inactive non-lead, `5` active lead, `1` inactive lead), `vehicles` (`59`), `solar_installations` (`4`), `bookings` (`49`), `booking_consumables` (`88`), `routes` (`2`), `route_stops` (`44`, all `booking_id` linked), `dcc_daily_jobs` (`738`: `468` auto-generated, `253` completed, `17` car-not-available), `service_jobs` (`8`), `staff` (`4`), `staff_auth` (`4`), `admin_users` (`1`), `auth_sessions` (`69` total: `3` active staff / `5` active admin), `audit_logs` (`130`, append-only trigger active).
- **Phase 1A Finance Tables:** `business_units` (`1`: `VNS-HQ`), `receiving_accounts` (`3`: Cash, UPI, Bank), `payments` (`0`), `payment_allocations` (`0`), `payment_correction_events` (`0`), `payment_verification_events` (`0`), `user_business_unit_access` (`0`), `v_payments_effective` (view).
- **Multi-City Seed:** `cities` (`1`: `DEFAULT` / `Default Service City`), `zones` (`0`).
- **Dormant / Legacy Tables in Prod:** `subscriptions` (`19` active, `0` stopped), `subscription_vehicles` (`0`), `staff_assignments` (`19`), `staff_route_sequences` (`6`), `service_logs` (`0`), `hybrid_packages` (`2`), `hybrid_memberships` (`0`), `purchase_snapshots` (`0`), `entitlement_accounts` (`0`), `entitlement_ledger` (`0`), `service_executions` (`0`), `service_versions` (`2`), `customer_packages` (`0`), `package_redemption_logs` (`0`), `solar_verifications` (`0`).

---

## 6. Schema-to-Code Compatibility Matrix

| Table(s) | Accessing Module(s) | Observed Drift / Defect | Write / TX / Scope Behavior | Severity |
|---|---|---|---|---|
| **`bookings`** | `bookingsRepo.js`, `bookingService.js`, `paymentsRepo.js` | **Missing `due_amount` & `business_unit_id` in `createBooking` `INSERT` (`370-375`)**; `updateBooking` (`465-472`) mutates `payment_status`/`total_amount` directly bypassing `paymentService` & leaving `due_amount` stale; `createBooking` `due_amount` defaults to `0` and `historical_classification` defaults to `'verified'` with `0` payments. | Mutable outside ledger; swallows `bookingConsumablesRepo` `.catch(() => null)` (`399, 515`). `49/49` prod rows have `business_unit_id = NULL`. | **CRITICAL** |
| **`subscriptions` & `subscription_vehicles`** | `dccService.js`, `adminService.js`, `bookingService.js:1339`, `dccDailyJobsRepo.js:82`, `routesRepo.js:109`, `staffPortalService.js:123` | Production still holds these tables (`19` `subscriptions`, `0` `subscription_vehicles`), whereas repo `repos.subscriptions` was removed from `db/repositories/index.js` (`001_brd_schema.sql` omits both tables!). Thus fresh DBs fail `047` & runtime queries, while prod retains `19` stale `active` subscriptions never touched by `route_stops` (`0/44` `subscription_id`). | Mixed raw SQL & dead `repos.subscriptions` crashes (`dccService`, `assignDailyCleanCustomer`). | **CRITICAL** |
| **`service_jobs`** | `serviceJobsRepo.js:220`, `bookingService.js`, `server.js:10083` | Prod has `scheduled_time` (via missing repo migration `015`) used on `createJob` (`220`), whereas fresh repo `001` lacks `scheduled_time`. **`6/8` prod `service_jobs` have `booking_id = NULL`** (`DOM-C-01` standalone service jobs with no `bookings` row, `payment_status = 'pending'`, `service_price = 0.00`). | Non-tx `completeSpecialJob` (`server.js:10191`) & `.catch(() => null)` credit swallow (`10227`). | **CRITICAL** |
| **`customers`** | `customersRepo.js`, `adminService.js` | Unified customers + leads (`58` rows); prod includes `source_row_index` (from pre-BRD migration) omitted in fresh repo schema audit (`R-01`). `GET /api/customers` lacks role isolation (`S-02`). Zero BU/city columns on `customers`. | Unscoped across BUs/cities. | **HIGH** |
| **`staff` & `staff_auth`** | `staffRepo.js`, `staffAuthRepo.js`, `server.js:4869,5213`, `authService.js` | Prod `staff` carries 18 legacy cols (`aadhar_number`, `salary`, `allowed_cities`, `allowed_zones`, etc.) PLUS BRD cols (`salary_amount`, `documents`, `can_*`). **`0/4` prod staff have KYC saved** because `server.js:5213-5228` drops KYC before `saveStaffMember`. `1/4` staff has conflicting `status='Inactive'` + `is_active=true`. `staff_auth.display_pin` non-null in `4/4` rows alongside `4/4` `scrypt:` `pin_hash`. | Zero `business_unit_id` column on `staff`. | **HIGH** |
| **`purchase_snapshots`, `entitlement_accounts`, `entitlement_ledger`** | **NONE** (`server.js:10476` returns `404 FEATURE_REMOVED`) | Schema deployed in prod (`025`–`026`) with immutability triggers, **`0` rows**, completely unused; live code uses `039` `booking_consumables` (`88` rows). | Schema-only; `0` runtime usage. | **MEDIUM** |
| **`business_units`, `cities`, `zones`, `receiving_accounts`** | `paymentsRepo.js`, `server.js:8825-8876` | `cities` (`1` row: `DEFAULT`) has **no foreign key from/to `business_units`** (`VNS-HQ`), and `0` rows in `zones`; `server.js`/`services` do not read `cities` or `zones` anywhere except admin schema inspection! | `checkAdminBusinessUnitAccess` skipped on `saveBusinessUnit`, `saveReceivingAccount`, `reversePaymentAllocation` and bypassed when admin user ID is non-UUID (`165`). | **MEDIUM** |
| **`payments`, `payment_allocations`, `payment_*_events`** | `paymentService.js`, `paymentsRepo.js` | All schema/triggers match `042`/`044` byte-for-byte. Audit log errors swallowed via `.catch(() => null)` (`paymentService.js:135, 208, 277, 308`). | Append-only triggers active in prod (`0` rows). `044` trigger skips BU match when `bookings.business_unit_id IS NULL`. | *(See §7)* |

---

## 7. Financial Foundation Audit (`Phase 1A` Verification)

1. **Manual Payment Recording End-to-End:** Implemented in `paymentService.recordPayment` (`20-145`) + `v2-payments.js`, validating `customerId`, `businessUnitId`, active BU-matching `receivingAccountId`, mode (`cash/upi/netbanking/bank_transfer/online`), FY `receipt_number` allocation, and optional allocation (`0` rows in prod yet). *(Defects: `server.js:8800-9048` lacks CSRF check `S-03`, and `reversePaymentAllocation` / `saveBusinessUnit` / `saveReceivingAccount` lack BU/superadmin guards `S-07`.)*
2. **Payment Immutability:** Enforced in DB by verified trigger `prevent_payments_mutation` on `public.payments` blocking `DELETE` and `UPDATE` of financial/receipt identity columns (allowing only `verification_status` transitions `pending_verification -> confirmed|rejected` and `confirmed -> reversed`).
3. **Append-Only Corrections & Verification:** Enforced via DB trigger `fn_prevent_append_only_mutation` on `payment_correction_events` and `payment_verification_events`, surfaced via `v_payments_effective`.
4. **Allocation Validation:** Enforced transactionally (`FOR UPDATE`) in both `paymentService.allocatePayment` (`245-253`) and DB trigger `fn_validate_payment_allocation` (`044:24-36`), checking payment `confirmed` status, customer match, cumulative amount `<= payment.amount`, **and BU match ONLY IF `bookings.business_unit_id IS NOT NULL`** (bypassed for all 49 current prod bookings because all 49 have `business_unit_id = NULL`).
5. **Booking Balance Derivation:** **NOT exclusively ledger-derived.** `recalculateBookingPaymentSummary` (`paymentsRepo.js:360-402`) computes `paid_amount`, `due_amount`, and `payment_status` cleanly from `payment_allocations`, **but `bookingsRepo.createBooking` (`370-375`) and `updateBooking`/`cancelAndSettleCentralBooking` (`bookingService.js:1679-1717`) mutate `bookings` independently without allocations.**
6. **Duplicate Prevention:** `idempotency_key` unique checks exist in `recordPayment`, `allocatePayment`, and `correctOrReversePayment` (`paymentsRepo.js:142-154`).
7. **Receiving-Account Ownership & Snapshots:** Account BU checked in `recordPayment`/`verifyStaffPayment`/`correctOrReversePayment`, **but `saveReceivingAccount` (`server.js:8852`) skips BU authorization**, and historical `receiving_accounts` edits overwrite receipt display via live joins (`FIN-D5-01`).
8. **Payment Verification & TX Rollback:** Staff verification (`pending_verification -> confirmed|rejected`) is transactional (`withTransaction`), **except** `auditLogs.logChange` uses `.catch(() => null)` (`paymentService.js:135, 208, 277, 308`), allowing audit loss on failure.
9. **Legacy Unverified Segregation:** Preserved via `historical_classification = 'legacy_unverified'` guard at `paymentsRepo.js:376`, though `48/49` prod bookings sit at `'unpaid'` and the 1 post-`042` booking sits at `'verified'` with `due_amount = 0`.
10. **Absent Finance Capabilities (Confirmed):** Zero `invoices`, `invoice_lines`, `tax_policies`, `credit_notes`, `refunds`, or payment gateway integrations exist in production schema or codebase.

---

## 8. ₹300 Booking Discrepancy Investigation *(Solved Forensically)*

Read-only production queries verified the exact `2` rows in `public.bookings` violating `total_amount = paid_amount + due_amount` (`49` total rows: `sum(total_amount) = ₹67,800.00`, `sum(paid_amount) = ₹0.00`, `sum(due_amount) = ₹68,100.00`, net difference `-₹300.00`):

1. **Booking ID `0f1fa1c3-5ce5-42bc-be42-ca6397527580` (`diff = -₹1,900.00`):**
   - **Production Facts:** Created `2026-11-29T20:42:51Z`, `status = 'cancelled'`, `payment_status = 'unpaid'`, `total_amount = 0.00`, `paid_amount = 0.00`, **`due_amount = 1900.00`**, `historical_classification = 'unpaid'`. `audit_logs` proves `CANCEL_AND_SETTLE` executed on **`2026-12-15T08:27:54.736Z`** with `settlementMode: "waive"`, `settledAmount: 0`, `paymentStatus: "unpaid"`.
   - **Repository Root Cause:** `042_phase1a_financial_foundation.sql` (applied `2026-12-15T05:19:43Z`) backfilled `due_amount = 1900.00` when the booking was active. Later `bookingService.cancelAndSettleCentralBooking` (`1679-1717`) called `bookingsRepo.updateBooking` (`465-472`) setting `total_amount = 0` and `payment_status = 'unpaid'`, **which never updates `due_amount`**, leaving `due_amount = 1900.00` orphaned on a cancelled/waived booking!
2. **Booking ID `1b38c473-e517-4db9-a7a0-460a1f315234` (`diff = +₹1,600.00`):**
   - **Production Facts:** The **sole booking created in prod after `042` (`2026-12-15T10:30:58.107Z`)**, `status = 'active'`, `payment_status = 'unpaid'`, **`total_amount = 1600.00`**, `paid_amount = 0.00`, **`due_amount = 0.00`**, `historical_classification = 'verified'` (`frequency = 'one_time'`, linked `service_jobs` `be9eb974-908a-44db-9e67-b5550c5a1d25`). `payments` = `0`, `payment_allocations` = `0`.
   - **Repository Root Cause:** `bookingsRepo.createBooking` (`370-375`) omits `due_amount`, `paid_amount`, and `business_unit_id` from its `INSERT` column list! PostgreSQL fills `due_amount` using `042`'s column `DEFAULT 0` (leaving new unpaid bookings with **`due_amount = 0.00`**, invisible to `getFinanceKpis` active dues `paymentsRepo.js:426` until/unless a payment runs!) and `historical_classification` with `DEFAULT 'verified'`.
- **Mathematical Proof:** `-₹1,900.00 + ₹1,600.00 = -₹300.00` (`₹67,800 - ₹68,100`). Zero external/shadow payment rows exist.

---

## 9. SEE & Legacy Subscription Reconciliation

- **SEE Dormant at Schema Level:** `purchase_snapshots` (`0`), `entitlement_accounts` (`0`), `entitlement_ledger` (`0`), and `hybrid_*` operational memberships (`0`; `2` config rows in `hybrid_packages`) are inactive; `/api/see/*` returns `404 FEATURE_REMOVED` (`server.js:10476`).
- **Active Entitlement Engine (`039`):** Production operates on `public.booking_consumables` (`88` rows: `45` active `dcc_recurring`, `31` active `cadence_scheduled`, `8` active `credit_pack`, `1` exhausted `credit_pack`, `3` cancelled). **`catalogRepo.savePackage` still rewrites active package items/consumables destructively (`catalogRepo.js:259, 292-343`)**, and `completeSpecialJob`/`bookingService.completeJob`/`offlineSync` still drop or `SAVEPOINT`-swallow consumption.
- **Legacy `subscriptions` Overlap Risk:** Production holds `19` `status='active'` rows in `public.subscriptions` (`daily_car_cleaning`, `rotation_type='none'`) and `0` rows in `subscription_vehicles`, while **`0` UUIDs match `bookings.id`**, **`44/44` active `route_stops` reference `booking_id` (`0` reference `subscription_id`)**, and **all `19/19` distinct subscription customers ALREADY have active `bookings`**. Migrating `subscriptions` directly into `bookings` or `dcc_daily_jobs` without customer/vehicle deduplication **would double-count all 19 active DCC customers**. Legacy references remain active inside `dccService.js`, `adminService.js`, `bookingService.js`, `dccDailyJobsRepo.js`, `routesRepo.js`, and `staffPortalService.js`.

---

## 10. Staff Authentication & Security Audit

- **Prod `staff_auth` Observation (No PIN Values Read):** `4/4` rows have valid salted **`scrypt:` `pin_hash` (`0` NULL, `0` `sha256:`)**, AND `4/4` rows have non-null `display_pin`.
- **PIN Exposure & Fallback Risks (`S-09` CRITICAL/HIGH):** `staffAuthRepo.setPin` (`34, 40`) continues writing `display_pin`; `server.js:4869-4877` (`revealStaffPin`) returns cleartext `display_pin` plus hardcoded fallbacks `'123456'` (`STF01`) / `'654321'` (`STF02`) with hardcoded `'admin'` audit attribution (`4895`).
- **Staff Client Token Leakage (`UX-SEC-01` HIGH):** `staff-portal.js:196-201` persists `cwp_staff_token` in both `localStorage` and `sessionStorage`; `3` staff sessions and `5` admin sessions are currently active in `auth_sessions`.
- **Execution IDOR & PII Leaks (`S-01` CRITICAL, `S-02` CRITICAL, `S-10`–`S-14` MEDIUM):** Verified live against repository handlers (`offlineSyncService.js:79-98` skipping ownership/`can_dcc` checks; `server.js:2709` `/api/customers` allowing `staffSess`; `6237` punch gap; `6869` ping IDOR; `2520/2633` SSE `?token=`; `2942/6954` unauthenticated Maps/Indic routes).
- **Admin CSRF, CORS, Auth & Uploads (`S-03`–`S-08` HIGH/CRIT):** `13+` finance/attendance writes outside `adminProtectedActions` (`server.js:4251`); wildcard `*.railway.app` CORS (`2138`); env `ADMIN_PASSWORD` auto-superadmin & disabled-admin bypass (`authService.js:173`, `server.js:3421`); `/uploads/*` unauthenticated (`2494`) + dropped KYC docs (`5213` — confirmed by **`0/4` prod staff having KYC stored**).

---

## 11. Neon Production Configuration Assessment

| Setting Observed | Assessment Classification | Explanation & Architectural Context |
|---|---|---|
| **No RLS in `public`/`meta`** | **Unnecessary for Server-Mediated Architecture (Not a Vulnerability Alone)** | The Node.js monolith connects with a single server DB role and mediates all client requests; no browser/direct PostgREST client connects to Neon. Application-layer RBAC, ownership, and BU/city scoping (`S-01..S-07`, `D-17`) are the primary controls required. |
| **Production branch `protected: false`** | **Hardening Recommendation (High Operational Risk)** | Neon UI/CLI accidental branch reset/delete or schema overwrite on `br-icy-resonance-aoscu22e` is unblocked (`lib/startupSafety.js` is client-side guard only, and `server.js` runs startup migrations when `NODE_ENV=production`). Enable branch protection separately under infra hardening. |
| **No IP allowlist (`allowed_ips.ips = []`) & `block_public_connections: false`** | **Hardening Recommendation (Needs Additional Infra Evidence)** | Any holder of leaked DB credentials can connect from the public internet without Neon-level IP filtering; evaluate after auditing Railway static egress IP availability vs. direct dev access needs. |
| **`neon_auth` schema (`9` tables)** | **Informational / Needs Origin Verification** | Present in Postgres (`0` codebase references in `server.js`/`services`/`db`); verify whether provisioned automatically by Neon Auth toggle during project setup. |

---

## 12. Business-Unit & Geographic Data Integrity Audit

- **Why All `49/49` Bookings Have `business_unit_id = NULL`:**
  1. Pre-`042` bookings were altered cleanly to add nullable `business_unit_id UUID` without any backfill in `042_phase1a_financial_foundation.sql`.
  2. `bookingsRepo.createBooking` (`370-375`) **does not accept or insert `business_unit_id` at all**, so even post-`042` booking `1b38c473` inserted `business_unit_id = NULL`!
- **Payment & Trigger Consequence:** `paymentService.recordPayment` (`30`) strictly **requires** a valid `businessUnitId` matching `receiving_accounts.business_unit_id`. However, `paymentService.allocatePayment` (`251`) and `fn_validate_payment_allocation` (`044:28`) allow `booking.business_unit_id IS NULL` — **masking multi-city leakage** once a second BU/city (e.g., Noida) launches!
- **Redundant Geographic Fields & Single-BU Masking:** `public.cities` (`1` row: `DEFAULT`) and `public.zones` (`0` rows) are disconnected from `business_units` (`VNS-HQ` / `city = 'Varanasi'`), `service_locations`, `customers`, `bookings`, and `staff` (`staff` only has unused JSONB `allowed_cities`/`allowed_zones` columns while code uses `booking_unit` nowhere outside `7` payment endpoints).

---

## 13. Confirmed Findings Register *(Auth-Prod-Read Cross-Verified)*

| ID | Severity | Category | Repo & Prod Evidence | Reproduction (Read-Only) | Confidence |
|---|---|---|---|---|---|
| **`PRD-FIN-01`** | **CRITICAL** | Ledger / Booking Sync | `bookingsRepo.js:370-375`, `bookingService.js:1679-1717`; prod `bookings` `0f1fa1c3` (`diff=-1900`), `1b38c473` (`diff=+1600`) | Aggregate `SUM(total) <> SUM(paid + due)` & per-row `WHERE` + `audit_logs` | **Confirmed** |
| **`PRD-MIG-01`** | **CRITICAL** | Migration Drift | `migrations/migrate.js:120-127`; prod `meta.schema_migrations`: `31` missing (`002-032`), `001`/`033` SQL drift, `036`/`037`/`048` CRLF drift | `SELECT` `meta.schema_migrations` vs SHA-256 node check | **Confirmed** |
| **`PRD-SUB-01`** | **CRITICAL** | Legacy Overlap | `dccService.js`, `adminService.js:3683`, `bookingService.js:1339`; prod `19` active `subscriptions`, `0` `subscription_vehicles`, `19/19` already have active `bookings`, `44/44` `route_stops` use `booking_id` | Customer overlap join `subscriptions` vs `bookings` & `route_stops` | **Confirmed** |
| **`PRD-CRM-01`** | **CRITICAL** | Order vs Job Split | `serviceJobsRepo.js:220`, `bookingService.js:499`; prod `6/8` `service_jobs` have `booking_id = NULL`, `1/8` has `scheduled_time` | `SELECT` non-PII `booking_id IS NULL` across `service_jobs` | **Confirmed** |
| **`PRD-SEC-01`** | **CRITICAL/HIGH** | Auth / PIN / KYC | `server.js:4869, 5213`, `staffAuthRepo.js:34`, `staff-portal.js:196`; prod `staff_auth`: `4/4` `display_pin` & `4/4` `scrypt:` `pin_hash`; prod `staff`: `0/4` KYC saved, `1/4` `Inactive` + `is_active=true` | Aggregate counts on `staff_auth` (`pin_hash LIKE 'scrypt:%'`) & `staff` | **Confirmed** |
| **`PRD-SEE-01`** | **MEDIUM** | Unused Schema | `server.js:10476` (`404 FEATURE_REMOVED`); prod `purchase_snapshots=0`, `entitlement_accounts=0`, `entitlement_ledger=0`, `booking_consumables=88` | Table row counts + repo `Select-String` | **Confirmed** |
| **`PRD-GEO-01`** | **HIGH** | Multi-City Masking | `044:28`, `paymentService.js:251`, `bookingsRepo.js:370`; prod `49/49` `bookings.business_unit_id = NULL`, `1` BU, `1` `DEFAULT` city, `0` zones | `COUNT(*) FILTER (WHERE business_unit_id IS NULL)` on `bookings` | **Confirmed** |
| **`PRD-INF-01`** | **HIGH** | Neon Controls | `neon branches list` & `neon projects list`: `protected=false`, `allowed_ips=[]`, `block_public_connections=false`, `0` RLS policies | `neon` CLI metadata inspection | **Confirmed** |

---

## 14. Risk-Ranked Remediation Roadmap *(No Changes Authorized Here)*

1. **Immediate (Phase 1A — Security Containment):** Requires explicit Ph1A authorization + `ALLOWED_ORIGINS` (`OPS-P1A-CORS`). Closes `S-01`–`S-05`, `S-08` `/uploads/*` + KYC persistence, `S-09` code removal (`revealStaffPin` + `STF01`/`STF02`), `S-10`–`S-12`, `S-14`, finance route BU/role guards (`S-07`), and introduces dual `HttpOnly` Staff cookies.
2. **Immediate Follow-On (Phase 1B — Ledger & Discrepancy Stoppage):** Requires Phase 1A protections + Ph1B authorization. Fixes `bookingsRepo.createBooking` to compute initial `due_amount`, stops `cancelAndSettleCentralBooking` / `updateBooking` stale/ledger bypasses (`PRD-FIN-01`), removes `SAVEPOINT`/`.catch` credit & audit swallowing, fixes dead crons.
3. **UI Continuity Hotfix (Phase 1D):** Requires Ph1D auth + `UX-P1D-COPY` + Ph1A Staff cookie endpoints. Fixes `saveAddon`, `"Mark Leave"`, Staff cookie wrapper, public copy.
4. **Schema Hardening & Reconciliation (Phase 1C & Phase 2):** Now unblocked by `AUTH-PROD-READ` evidence; still requires separate Ph1C DDL authorization + `OPS-P1C-PIN` + Neon snapshot to reconcile `due_amount` on the `2` drifted bookings, backfill `business_unit_id = VNS-HQ`, retire stale `19` `subscriptions` safely without duplicate counting, normalize `036/037/048` line endings / runner advisory locks / checksums, and safely drop `staff_auth.display_pin` (`4/4` `scrypt:` `pin_hash` confirmed).

---

## 15. Unverified Items & Limitations

- Exact row-level SQL diffs inside `001` vs `033` (and exact historical DDL statements inside missing `002`–`032` files) were not extracted beyond filename, timestamp, and checksum evidence.
- Exact `business_units` assignment intention per historical `booking` (assumed Varanasi `VNS-HQ`, requires owner backfill confirmation in Ph1C/Ph2).
- `local_data.json` contents on Railway production container ephemeral filesystem were **not** inspected (cannot check whether KYC files existed only in container memory/JSON vs already dropped on restart).
- Reason for `neon_auth` (`9` tables) presence was not investigated outside schema count.
- `public` object count observed was `85` (`84` base tables + `1` view) + `1` in `meta` (`86`), differing by `2` from the prompt Section 3 summary (`87` tables/views in `public`).

---

## 16. Recommended Next Authorization Gates

1. **Issue `Phase 1A` authorization** + exact production `ALLOWED_ORIGINS` (`OPS-P1A-CORS`).
2. **Co-authorize or sequence `Phase 1B` authorization** right behind `Phase 1A` to stop ongoing `due_amount` (`+₹1,600` / `-₹1,900`) and ledger bypasses immediately.
3. **Prepare `Phase 1C` + `Phase 1D` authorizations** separately (providing `UX-P1D-COPY` and confirming `VNS-HQ` backfill & `19` stale `subscriptions` archival plan before any Phase 1C/2 DML/DDL).

---

## 17. Verification Confirmation

- **Git Baseline:** `main` @ `306728666dd46929739b6e2e4cd4b58aa3c7b0d5` — confirmed identical before and after audit.
- **Zero Writes / Zero Repo Modifications:** `git diff --check` clean; zero tracked or untracked repository files created, modified, or deleted; zero SQL write commands executed (`BEGIN READ ONLY` + `ROLLBACK` on every DB check); zero Neon settings altered.

**FINAL AUDIT STATUS: `PASS`** *(Read-only verification complete; awaiting separate owner implementation authorizations.)*
