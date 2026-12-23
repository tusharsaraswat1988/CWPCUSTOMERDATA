# CWP — Production Schema Comparison Report (`AUTH-PROD-SCHEMA-READ`)

**Authorization:** `AUTH-PROD-SCHEMA-READ` (Strictly Read-Only Production Schema Inspection)  
**Target Branch / Commit:** `feat/phase-1b-financial-integrity` @ `2fc70e3436100ebd8aa1b8e156500d586635a23c`  
**Inspection Timestamp:** `2026-12-16T02:04:06+05:30` – `2026-12-16T02:06:21+05:30` (Asia/Kolkata)  
**Final Verdict:** **`PRODUCTION SCHEMA RECONCILIATION REQUIRED — DDL PLAN READY`**

---

## 1. Inspection Scope & Evidence

All production database queries were executed against Neon project `CWP DATA PRODUCTION` (`tiny-band-64812059`, branch `production` / `br-icy-resonance-aoscu22e`, host `ep-gentle-flower-aoym4u09-pooler.c-2.ap-southeast-1.aws.neon.tech`, database `neondb`, PostgreSQL `18.7`) strictly inside a single `BEGIN TRANSACTION READ ONLY` session (`tx_read_only = 'on'`) terminated with `ROLLBACK`. Zero DDL, zero DML, zero configuration changes, and zero PII/credential retrievals were performed.

**Evidence Sources:**
- Live PostgreSQL catalog inspection (`pg_catalog`, `information_schema`, `meta.schema_migrations`, `pg_constraint`, `pg_indexes`, `pg_trigger`, `pg_policies`, `pg_extension`) and non-PII aggregate counts.
- Live Phase 1C preflight execution via [`lib/schemaPreflight.js`](file:///d:/cwp%20customer%20data%20app/lib/schemaPreflight.js) (`runSchemaPreflight({ client })`).
- Neon CLI project/branch metadata (`neon projects list --org-id org-late-glitter-16212658 --output json`, `neon branches list --project-id tiny-band-64812059 --output json`).
- Repository migration files [`migrations/001_brd_schema.sql`](file:///d:/cwp%20customer%20data%20app/migrations/001_brd_schema.sql) through [`migrations/048_fix_non_dcc_package_frequency.sql`](file:///d:/cwp%20customer%20data%20app/migrations/048_fix_non_dcc_package_frequency.sql) (`17` SQL files) and [`migrations/migrate.js`](file:///d:/cwp%20customer%20data%20app/migrations/migrate.js).
- Application repository code in `db/repositories/`, `services/`, `lib/`, and [`server.js`](file:///d:/cwp%20customer%20data%20app/server.js).

---

## 2. Repository vs. Production Schema Comparison

| Dimension | Repository (`migrations/*.sql`) | Production (`neondb`) | Notes |
|---|---|---|---|
| **PostgreSQL Version** | Target PG 15+ | `PostgreSQL 18.7` (aarch64) | Compatible |
| **Schemas** | `public`, `meta` | `public`, `meta`, `neon_auth` | `neon_auth` (`9` tables, owner `neon_auth`) has `0` repo references |
| **Extensions** | `pgcrypto` | `pgcrypto` (`1.4` in `public`), `plpgsql` (`1.0` in `pg_catalog`) | Compatible |
| **Base Tables (`public`)** | `44` expected | `84` present | All `44` repo tables exist; `40` extra/legacy tables in prod |
| **Views (`public`)** | `1` (`v_payments_effective`) | `1` (`v_payments_effective`) | Exact match |
| **Materialized Views** | `0` | `0` | Exact match |
| **Meta Tables (`meta`)** | `1` (`meta.schema_migrations`) | `1` (`meta.schema_migrations`) | Exact match |
| **Triggers (`public`)** | Append-only/immutability/allocation triggers | `8` non-internal triggers active (`enabled=O`) | Includes `audit_logs`, `payments`, `payment_allocations`, `payment_correction_events`, `payment_verification_events`, `staff_assignments`, `entitlement_ledger`, `purchase_snapshots` |
| **Sequences (`public`)** | `6` serial/identity sequences | `6` sequences | Exact match |
| **Enum Types** | `0` | `0` | Uses `VARCHAR` + `CHECK` constraints |
| **Constraints (`public`/`meta`)** | PK, FK, UNIQUE, CHECK, NOT NULL | `85` PK, `166` FK, `49` UNIQUE, `153` CHECK, `726` NOT NULL | Active and enforced |
| **RLS & Policies** | `0` | `0` RLS-enabled tables, `0` policies | Server-mediated architecture (`neondb_owner` owns `public`/`meta` objects) |
| **Neon Branch Protection** | N/A | `protected: false`, `allowed_ips: []`, `block_public_connections: false` | Infra hardening recommended separately |

---

## 3. Migration-History & Checksum Findings

Production `meta.schema_migrations` records **`48` applied migrations (`001`–`048`)**, whereas Git `migrations/` contains **`17` files (`001`, `033`–`048`)**:

| Category | Count | Versions | Details |
|---|---|---|---|
| **Exact SHA-256 Match** | `12` | `034`, `035`, `038`–`047` | Byte-for-byte identical to production `meta.schema_migrations.checksum` |
| **CRLF vs LF Only** | `3` | `036`, `037`, `048` | Normalized LF (`\n`) SHA-256 matches production exactly (`c5ce2ba602ea`, `53fb485ffcaf`, `a7fe16ee99f4`); Phase 1C runner logs warning and continues |
| **Real Content / Name Drift** | `2` | `001`, `033` | `001`: prod `001_initial_cwp_customer_db_schema.sql` (`32887c02ef07`) vs repo `001_brd_schema.sql` (`80f676edd3c3` raw / `e4b63dc99177` LF). `033`: prod `5098e6593840` vs repo `f3743b554a33` (both raw/LF). Phase 1C runner fails closed unless `allowHistoricalDrift: true` |
| **Present in Prod, Missing in Repo** | `31` | `002`–`032` | Applied `2026-11-22` to `2026-11-28` (`clone_dev_to_prod_script` / `Automated Provisioner`); includes `015` (`scheduled_time`), `025`–`026` (SEE), `028`–`031` (Hybrid) |
| **Unapplied Repo Migrations** | `0` | — | All `17` repo versions are recorded in production |

---

## 4. Missing, Mismatched, and Parser-Artifact Objects

1. **`subscriptions` & `subscription_vehicles`:** Present in production (`18` cols and `7` cols respectively) with `19` active `subscriptions` rows and `0` `subscription_vehicles` rows. Absent from `001_brd_schema.sql` and `033`–`048`. Yet [`migrations/047_reconcile_inactive_dcc_operational_state.sql`](file:///d:/cwp%20customer%20data%20app/migrations/047_reconcile_inactive_dcc_operational_state.sql) queries both tables directly without `to_regclass(...)` guards, which will fail on any fresh database provisioned from Git migrations.
2. **`service_jobs.scheduled_time`:** Present in production (`varchar`, nullable, `1/8` rows populated, introduced by missing `015`). Absent from `001_brd_schema.sql` and `033`–`048`, yet actively written by [`db/repositories/serviceJobsRepo.js`](file:///d:/cwp%20customer%20data%20app/db/repositories/serviceJobsRepo.js#L220) and [`services/bookingService.js`](file:///d:/cwp%20customer%20data%20app/services/bookingService.js#L594).
3. **`customers.source_row_index`:** Present in production (`int4`, nullable, default `0`, `58/58` rows non-null), altered in `033`/`034` via `IF EXISTS` guard, but omitted from `001_brd_schema.sql` while actively queried by [`services/adminService.js`](file:///d:/cwp%20customer%20data%20app/services/adminService.js#L1089).
4. **40 Production-Only Tables:** Legacy/dormant tables from `002`–`032` (`cities`, `zones`, `purchase_snapshots`, `entitlement_accounts`, `entitlement_ledger`, `hybrid_*`, `staff_assignments`, `staff_route_sequences`, `service_logs`, `customer_packages`, etc.).
5. **Phase 1C Preflight Parser Artifacts (`lib/schemaPreflight.js`):**
   - `missingColumns` reported `references` on `vehicles`, `solar_installations`, `bookings`, and `service_jobs` — confirmed as a regex false-positive in [`lib/schemaPreflight.js`](file:///d:/cwp%20customer%20data%20app/lib/schemaPreflight.js#L34-L38) matching standalone `REFERENCES` lines in `001_brd_schema.sql`. All real columns of all `44` repo-expected tables exist in production.
   - `schemaPreflight.js` also only parses the first `ADD COLUMN` in multi-clause `ALTER TABLE` statements (such as `042_phase1a_financial_foundation.sql` on `bookings` and `service_jobs`).

Full item-by-item classification is in [`CWP_PRODUCTION_SCHEMA_DIFFERENCE_REGISTER.md`](file:///d:/cwp%20customer%20data%20app/docs/architecture/CWP_PRODUCTION_SCHEMA_DIFFERENCE_REGISTER.md).

---

## 5. Application Compatibility Impact

- **Removed Repo Export vs. Active Callers:** `repos.subscriptions` was removed from [`db/repositories/index.js`](file:///d:/cwp%20customer%20data%20app/db/repositories/index.js), but `dccService.js` and `adminService.js` still invoke `repos.subscriptions.*`, which throws `TypeError` at runtime if those code paths are hit.
- **Direct Raw SQL on Legacy Tables:** `dccDailyJobsRepo.js`, `routesRepo.js`, `bookingService.js`, `staffPortalService.js`, and `adminService.js` still execute raw SQL against `public.subscriptions` and `public.subscription_vehicles`.
- **Fresh DB Provisioning Broken:** A clean database provisioned from `001_brd_schema.sql` + `033`–`048` lacks `subscriptions`, `subscription_vehicles`, `service_jobs.scheduled_time`, and `customers.source_row_index`, causing `047` and runtime queries to fail.

---

## 6. Data-Preservation & Integrity Risks

- **Legacy `subscriptions` Overlap (`19` rows):** All `19/19` customers with active `subscriptions` already have active canonical `bookings`, and `44/44` `route_stops` link via `booking_id` (`0` via `subscription_id`). Migrating `subscriptions` into `bookings` without deduplication would double-count all `19` DCC customers; dropping `subscriptions` before removing code references would break legacy SQL queries.
- **Unreconciled Historical `bookings` Data:**
  - `49/49` bookings have `business_unit_id IS NULL` (requires owner-confirmed `VNS-HQ` backfill before enforcing `NOT NULL`).
  - `2/49` bookings still exhibit the `-₹300.00` ledger discrepancy (`SUM(total_amount) = 67800.00`, `SUM(paid_amount) = 0.00`, `SUM(due_amount) = 68100.00`).
- **Standalone `service_jobs`:** `6/8` `service_jobs` have `booking_id IS NULL` (expected for standalone/legacy jobs; must not be forced `NOT NULL` without backfill/classification).
- **Phase 1A Finance & Staff Auth Readiness:** `0` rows in `payments`, `payment_allocations`, `payment_correction_events`, `payment_verification_events`. `4/4` `staff_auth` rows have valid `scrypt:` `pin_hash` AND non-null `display_pin` (safe to drop `display_pin` only after all code references to `display_pin` are removed and verified).

---

## 7. Recommended Migration Sequence (Summary)

1. **Pre-Flight & Snapshot:** Take a Neon branch/snapshot before any future DDL; deploy code fixes removing `repos.subscriptions` / `display_pin` reads and fixing `lib/schemaPreflight.js` parser + CRLF line endings (`036`, `037`, `048`).
2. **Forward-Only Migration `049` (Idempotent Baseline & `047` Guard):** Idempotently ensure `service_jobs.scheduled_time` and `customers.source_row_index` in repo migrations, and guard `047` / fresh-DB paths.
3. **Forward-Only Migration `050` (Financial & BU Data Reconciliation — Separate Auth):** Backfill `bookings.business_unit_id` to `VNS-HQ` (pending owner confirmation) and reconcile the `2` drifted bookings (`-₹300.00`).
4. **Forward-Only Migration `051` (Legacy Retirement):** Archive/retire `subscriptions` & `subscription_vehicles` after code cleanup, and drop `staff_auth.display_pin` after `OPS-P1C-PIN` confirmation.

See [`CWP_PRODUCTION_MIGRATION_READINESS_PLAN.md`](file:///d:/cwp%20customer%20data%20app/docs/architecture/CWP_PRODUCTION_MIGRATION_READINESS_PLAN.md) for exact DDL, validation queries, locking analysis, and rollback plans.

---

## 8. Explicit Unverified Assumptions

1. Exact SQL statements inside the `31` missing historical migrations (`002`–`032`) and production's historical `001`/`033` were not reconstructed beyond catalog state and `meta.schema_migrations` metadata.
2. Owner confirmation is assumed (not yet formally recorded) that all `49` `bookings` with `business_unit_id IS NULL` belong to `VNS-HQ`.
3. Origin and necessity of the `9` `neon_auth` tables were not investigated beyond schema/table presence (`0` codebase references).
4. Ephemeral container state (`local_data.json`) on Railway production was not inspected.

---

## 9. Chronological Summary

Inspection ran from `2026-12-16T02:04:06+05:30` to `2026-12-16T02:06:21+05:30`: verified Git baseline `2fc70e34`, inspected Neon project/branch metadata via CLI, executed read-only catalog and aggregate queries in `BEGIN TRANSACTION READ ONLY` + `ROLLBACK`, reconciled all `48` migrations and `85` `public` objects, and generated the four architecture deliverables. Full step-by-step log is in [`CWP_PRODUCTION_SCHEMA_COMPARISON_TIMELINE.md`](file:///d:/cwp%20customer%20data%20app/docs/architecture/CWP_PRODUCTION_SCHEMA_COMPARISON_TIMELINE.md).

---

**FINAL VERDICT:** **`PRODUCTION SCHEMA RECONCILIATION REQUIRED — DDL PLAN READY`**
