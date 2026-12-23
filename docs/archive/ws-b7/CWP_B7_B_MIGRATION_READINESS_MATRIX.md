# CWP — B7-B: Migration Readiness Matrix

**Runner:** `migrations/migrate.js`  
**Advisory Lock:** PostgreSQL `(742190, 1001)`  
**Ledger Table:** `meta.schema_migrations (version, name, checksum, applied_by, applied_at)`

---

## 1. Blank-Database Execution Behavior

When `meta.schema_migrations` has `0` rows (`existingMigrationCount === 0`), `migrations/migrate.js` executes:
1. `000_baseline.sql` inside a single `BEGIN ... COMMIT` transaction.
2. Inserts `'000'` (`000_baseline.sql`) into `meta.schema_migrations`.
3. Marks versions `001` through `066` as applied in `meta.schema_migrations` (since `000_baseline.sql` is the consolidated schema-only baseline at schema `066`).
4. Sequentially executes `067` through `075`, each in its own `BEGIN ... COMMIT` transaction, recording its SHA-256 checksum in `meta.schema_migrations`.
5. Runs `syncSequences(client)` across all `public` sequences when `appliedCount > 0`.

---

## 2. Migration Inventory & Ordering

| Version | Filename | Blank-DB Action | Idempotency & Transaction | Pre-existing Data Assumptions | Status |
|---|---|---|---|---|---|
| `000` | `000_baseline.sql` | Executed | `CREATE EXTENSION IF NOT EXISTS "pgcrypto"`, `CREATE SCHEMA IF NOT EXISTS meta`, `CREATE TABLE IF NOT EXISTS`, `CREATE SEQUENCE IF NOT EXISTS`; wrapped in `BEGIN/COMMIT` by `migrate.js` | **None** (schema-only dump; zero `INSERT INTO` or `OWNER TO` statements) | **READY** |
| `001`–`066` | `001_brd_schema.sql` … `066_quarterly_semi_annual_annual_frequencies.sql` | Marked applied in `meta.schema_migrations` by baseline provisioner | N/A on blank DB (covered by `000_baseline.sql`) | N/A on blank DB | **READY** |
| `067` | `067_catalogue_solar_price_book.sql` | Executed | `BEGIN/COMMIT`; `ADD COLUMN IF NOT EXISTS`, `DROP/ADD CONSTRAINT`, `CREATE TABLE IF NOT EXISTS solar_plan_slabs` | None | **READY** |
| `068` | `068_catalogue_version_unique.sql` | Executed | `BEGIN/COMMIT`; `DO $$` checks `pg_constraint` for `uq_service_version_num` | None | **READY** |
| `069` | `069_b3_catalogue_versioning_and_archive.sql` | Executed | `BEGIN/COMMIT`; `ADD COLUMN IF NOT EXISTS`, `CREATE UNIQUE INDEX IF NOT EXISTS` | Backfills `v1` versions via `INSERT ... SELECT WHERE NOT EXISTS`; inserts 0 rows cleanly on blank DB | **READY** |
| `070` | `070_b4_payroll_advances_and_hours_policy.sql` | Executed | `BEGIN/COMMIT`; `ADD COLUMN IF NOT EXISTS`, `CREATE TABLE IF NOT EXISTS` (`staff_advance_recoveries`, `staff_attendance_day_overrides`) | None | **READY** |
| `071` | `071_b5_dcc_entitlement_foundation.sql` | Executed | `BEGIN/COMMIT`; `ADD COLUMN IF NOT EXISTS`, `DO $$` constraint guards, `CREATE UNIQUE INDEX IF NOT EXISTS` | None | **READY** |
| `072` | `072_b5_fix_payment_allocation_trigger.sql` | Executed | `CREATE OR REPLACE FUNCTION public.fn_validate_payment_allocation()` | None | **READY** |
| `073` | `073_b5_dcc_renewal_engine.sql` | Executed | `BEGIN/COMMIT`; `ADD COLUMN IF NOT EXISTS`, `DO $$` constraint guards, `CREATE TABLE IF NOT EXISTS contract_renewal_runs` | None | **READY** |
| `074` | `074_b6_solar_contracts_staff_rules.sql` | Executed | `BEGIN/COMMIT`; `CREATE TABLE IF NOT EXISTS` (`solar_panel_count_history`, `solar_quotes`, `solar_visit_addons`, `staff_weekly_off_substitutions`, `training_sessions`, `training_attendance`) | None | **READY** |
| `075` | `075_b6_fuel_claims.sql` | Executed | `BEGIN/COMMIT`; `CREATE TABLE IF NOT EXISTS fuel_claims` | None | **READY** |

---

## 3. Environment & Policy Guards

- `migrations/migrate.js` evaluates `startupSafety.evaluateMigrationPolicy` before connecting:
  - Rejects `NODE_ENV` missing/ambiguous (`BLOCKED_AMBIGUOUS_RUNTIME`).
  - Rejects production DB hosts when running outside Railway production (`BLOCKED_PRODUCTION_TARGET`).
  - Rejects unknown DB targets (`BLOCKED_UNKNOWN_DATABASE_TARGET`).
- **Pre-Execution Requirement:** `DB_DEV_DATABASE_URL_UNPOOLED` in `.env` must be updated from `ep-mute-breeze-bi93y919` to `ep-weathered-frost-bi6gwflo` before running `scripts/reset_dev_db.js`.
