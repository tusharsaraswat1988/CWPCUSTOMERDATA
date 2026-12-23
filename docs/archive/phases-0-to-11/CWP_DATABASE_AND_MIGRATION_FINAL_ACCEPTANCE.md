# CWP — Database and Migration Final Acceptance

**Document ID:** `CWP_DATABASE_AND_MIGRATION_FINAL_ACCEPTANCE`  
**Date (`Asia/Kolkata`):** 2026-12-22  
**Files Audited:** [lib/startupSafety.js](file:///d:/cwp%20customer%20data%20app/lib/startupSafety.js), [db/connectionResolver.js](file:///d:/cwp%20customer%20data%20app/db/connectionResolver.js), [db/index.js](file:///d:/cwp%20customer%20data%20app/db/index.js), [lib/schemaPreflight.js](file:///d:/cwp%20customer%20data%20app/lib/schemaPreflight.js), [migrations/migrate.js](file:///d:/cwp%20customer%20data%20app/migrations/migrate.js), `migrations/000_baseline.sql`–`075_b6_fuel_claims.sql`

---

## 1. Database Architecture & Import Isolation Acceptance

- **Strict Canonical Hostname Authorization:** Confirmed. `PROD_DB_HOSTS` uses `normalizeCanonicalDbHost()` (replacing `-pooler.` with `.`) and `list.includes(canonicalHost)` with zero substring/prefix/naming-token fallbacks.
- **DB-DEV, UNKNOWN & Conflict Protection:** Confirmed. `ep-weathered-frost-bi6gwflo` and `DEV_DB_HOSTS` are protected; unrecognized hosts classify as `UNKNOWN` (`BLOCKED_UNKNOWN_DATABASE_TARGET`); conflicting Dev+Prod hosts classify as `CONFLICT` (`BLOCKED_CONFLICTING_DATABASE_IDENTITY`); `BLOCKED_PRODUCTION_TARGET` blocks non-Railway/non-prod runtimes.
- **Post-Connect & Locking Guards:** Confirmed. Advisory lock `(742190, 1001)`, `EXPECTED_DB_NAME`, `EXPECTED_DB_HOST`, SHA-256 checksum verification, and per-migration `BEGIN`/`COMMIT`/`ROLLBACK` are enforced.
- **Import Isolation:** Confirmed. `migrations/migrate.js` only auto-loads `.env` when `require.main === module`; importing `db/index.js`, `lib/schemaPreflight.js`, or `lib/startupSafety.js` does not mutate `process.env` or execute migrations.

---

## 2. Baseline (`000_baseline.sql`) vs `001`–`066` & `067`–`075` Compatibility

- **Equivalent Objects:** `134` tables (all `100` tables from `001`–`066` + `34` legacy tables), all columns, `v_payments_effective` view, all `4` functions (`+3` legacy), all `5` triggers (`+3` legacy), sequences, and `pgcrypto` extension. (`0` custom enums, `0` RLS policies, `0` explicit grants, `0` identity columns.)
- **Known Differences (Documented):** `3` partial unique indexes from `001_brd_schema.sql` (`uq_locations_one_primary`, `uq_vehicles_cust_reg`, `uq_route_stops_active_vehicle`) and ~12 constraints from `001`/`050` (`chk_customers_nonlead_phone`, `uq_zones_city_code`, etc.) are absent from `000_baseline.sql` because it was dumped from DB-DEV at `066` (while `uq_service_version_num` from `052` is reconciled by `068`).
- **Pre-Recording & `067`–`075` Compatibility:** Safe. `000_baseline.sql` contains zero DML; `067`–`075` use idempotent DDL (`IF NOT EXISTS`, `DROP CONSTRAINT IF EXISTS`, `CREATE OR REPLACE FUNCTION`) and have no dependencies on the missing `001` indexes.
