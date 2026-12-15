# CWP — Production Schema Difference Register (`AUTH-PROD-SCHEMA-READ`)

**Baseline:** `feat/phase-1b-financial-integrity` @ `2fc70e3436100ebd8aa1b8e156500d586635a23c`  
**Production Target:** Neon `CWP DATA PRODUCTION` (`tiny-band-64812059` / `br-icy-resonance-aoscu22e` / `neondb`, PG `18.7`)

---

## 1. Missing in Production (Expected by Repo Migrations)

| Object / Column | Repo Source | Prod Status | Classification | Notes |
|---|---|---|---|---|
| *None (tables)* | `001`, `033`–`048` | All `44` tables + `1` view present | — | Zero missing tables in production |
| `vehicles.references`, `solar_installations.references`, `bookings.references`, `service_jobs.references` | [`001_brd_schema.sql`](file:///d:/cwp%20customer%20data%20app/migrations/001_brd_schema.sql) | Not a column | **Harmless Parser Artifact** | [`lib/schemaPreflight.js`](file:///d:/cwp%20customer%20data%20app/lib/schemaPreflight.js#L34-L38) regex misparsed standalone `REFERENCES ...` FK lines as column `references` |

---

## 2. Present in Production, Missing from Repository Migration Definitions

| Category | Object(s) | Prod State | Impact |
|---|---|---|---|
| **Historical Migrations (`31`)** | `002`–`032` in `meta.schema_migrations` | Applied `2026-11-22`..`2026-11-28` | Fresh DB provisioned from Git lacks these DDL steps |
| **Active Legacy Tables (`2`)** | `public.subscriptions` (`18` cols, `19` active rows), `public.subscription_vehicles` (`7` cols, `0` rows) | Queried by `047` and app SQL | Fresh DB fails `047` & legacy queries; prod has `19/19` customer overlap with `bookings` |
| **Dormant / Legacy Tables (`38`)** | `cities`, `zones`, `purchase_snapshots`, `entitlement_accounts`, `entitlement_ledger`, `hybrid_*` (7), `staff_*` (8), `package_*` (4), `service_*` (4), `addon_service_applicability`, `customer_packages`, `entity_marketing_tags`, `holiday_blackouts`, `legacy_service_mapping`, `marketing_tags`, `media_assets`, `solar_verifications`, `vehicle_segments` | `0` or config-only rows | Untracked in Git `migrations/*.sql`; `purchase_snapshots`/`entitlement_ledger` have active immutability triggers |
| **Extra Columns on Repo Tables** | `service_jobs.scheduled_time` (`varchar`, `1/8` rows), `customers.source_row_index` (`int4`, `58/58` rows), plus legacy/extended cols on `customers` (+10), `service_locations` (+4), `vehicles` (+5), `staff` (+22), `services` (+15), `packages` (+16), `addons` (+18), `routes` (+7), `route_stops` (+5), `service_jobs` (+46) | Active in prod | `scheduled_time` and `source_row_index` are actively used by app code despite being absent from `001_brd_schema.sql` |
| **Neon Auth Schema (`9` tables)** | `neon_auth.*` | Owner `neon_auth` | `0` repo references; verify origin before any cleanup |

---

## 3. Present in Both, Structurally Different / Historical Checksum Drift

| Version | Prod Name / SHA-256 `(12ch)` | Repo Name / SHA-256 `(12ch)` | Classification | Notes |
|---|---|---|---|---|
| `001` | `001_initial_cwp_customer_db_schema.sql` (`32887c02ef07`) | `001_brd_schema.sql` (`80f676edd3c3` raw / `e4b63dc99177` LF) | **Historical Migration Checksum Drift** | Real name & SQL content divergence; Phase 1C runner fails closed unless `allowHistoricalDrift: true` |
| `033` | `033_upgrade_legacy_to_brd_v1.sql` (`5098e6593840`) | `033_upgrade_legacy_to_brd_v1.sql` (`f3743b554a33` raw & LF) | **Historical Migration Checksum Drift** | Real SQL content divergence |
| `036` | `036_add_staff_designation_and_hierarchy.sql` (`c5ce2ba602ea`) | Same (`14e68868cd7d` raw / `c5ce2ba602ea` LF) | **Harmless Formatting Difference** | CRLF vs LF only; normalized SHA-256 matches |
| `037` | `037_sync_dcc_route_booking_staff.sql` (`53fb485ffcaf`) | Same (`c1113e5c39dc` raw / `53fb485ffcaf` LF) | **Harmless Formatting Difference** | CRLF vs LF only; normalized SHA-256 matches |
| `048` | `048_fix_non_dcc_package_frequency.sql` (`a7fe16ee99f4`) | Same (`06726fe4c82a` raw / `a7fe16ee99f4` LF) | **Harmless Formatting Difference** | CRLF vs LF only; normalized SHA-256 matches |
| `042` | `bookings` (`paid_amount`, `due_amount`, `historical_classification`, `historical_reconciliation_status`), `service_jobs` (`is_billable`) | Present in `042_phase1a_financial_foundation.sql` | **Harmless Parser Limitation** | Multi-column `ADD COLUMN` in `042` missed by `schemaPreflight.js` single-column regex |

---

## 4. Application Code Expecting an Incompatible Structure

| Code Location | Expected Structure | Actual State | Risk |
|---|---|---|---|
| `dccService.js`, `adminService.js` | `repos.subscriptions.*` | Removed from `db/repositories/index.js` | **CRITICAL** — `TypeError` when invoked |
| `dccDailyJobsRepo.js`, `routesRepo.js`, `bookingService.js`, `staffPortalService.js`, `adminService.js`, `047` | `public.subscriptions`, `public.subscription_vehicles` | Present in prod (`19` / `0` rows), absent in Git `001`–`048` | **CRITICAL** — Fresh DB fails; prod retains stale duplicate rows |
| `serviceJobsRepo.js:220`, `bookingService.js:594,1826` | `service_jobs.scheduled_time` | Present in prod, absent in Git `001`–`048` | **HIGH** — Fresh DB `INSERT`/`SELECT` fails |
| `adminService.js:532,1089` | `customers.source_row_index` | Present in prod (`58/58` non-null), absent in Git `001` | **MEDIUM** — Fresh DB `SELECT` fails |

---

## 5. Production Data-Integrity Anomalies Relevant to Schema

| Table | Anomaly | Observed Aggregate | Schema / DDL Impact |
|---|---|---|---|
| `bookings` | `business_unit_id IS NULL` | `49 / 49` rows | Cannot add `NOT NULL` without `VNS-HQ` backfill |
| `bookings` | `total_amount <> paid_amount + due_amount` | `2 / 49` rows (`sum_total=67800.00`, `sum_due=68100.00`, diff `-300.00`) | Requires controlled data reconciliation before strict balance check constraint |
| `service_jobs` | `booking_id IS NULL` | `6 / 8` rows | Cannot enforce `booking_id NOT NULL` without breaking standalone jobs |
| `staff_auth` | `display_pin IS NOT NULL` | `4 / 4` rows (all `4/4` also have `scrypt:` `pin_hash`) | Safe to drop `display_pin` once app code stops reading/writing it |
