# CWP DB-DEV Migration Recovery Plan

**Date:** 2026-12-19  
**Target:** DB-DEV (`muddy-water-04232205` / `br-noisy-morning-bifzqug4` / `ep-royal-moon-bipdfo5t` / `neondb`)  
**Status:** **PLAN ONLY — AWAITING EXPLICIT OWNER APPROVAL**

---

## 1. Recovery Answers (12-Point Plan)

1. **Which migrations need to be applied?**
   - `061_service_operational_duration.sql`
   - `062_operating_calendar_capacity_engine.sql`
   - `063_entitlement_service_visit_scheduling.sql`
2. **In what exact order?**
   - `061` → `062` → `063` (matching ascending numeric order in `migrations/migrate.js`).
3. **Which migrations are safe to run as-is?**
   - All three (`061`, `062`, `063`) are forward-only and idempotent (`ADD COLUMN IF NOT EXISTS`, `CREATE TABLE IF NOT EXISTS`, `CREATE INDEX IF NOT EXISTS`, `DO $$ IF NOT EXISTS ... END $$`).
4. **Which migration requires a corrective migration?**
   - **None.**
5. **Does migration 064 need any repair?**
   - **No.** Migration `064` is orthogonal to `061`–`063`, has an `exact_match` checksum (`2717c5ca0328dee7`), and all its tables, columns, constraints, and indexes are intact on DB-DEV.
6. **Are there existing objects that would conflict?**
   - **No.** `operating_hours`, `operational_closures`, `slot_reservations`, `services`, and `service_jobs` exist from `001`/`052`/`053`, and `061`–`063` use `IF NOT EXISTS` clauses. `operating_calendar_audit_logs` and `entitlement_visit_events` are missing and will be created cleanly.
7. **Will any existing data be modified or backfilled?**
   - **No row updates or backfills.** New nullable columns (`services.duration_minutes`, `services.required_team_size`, `service_jobs.*`, etc.) default to `NULL`; new `NOT NULL` columns use schema defaults (`0`, `'{}'`, `'full_day'`, `'active'`, `'[]'`). Existing 7 `services` rows, 9 `service_jobs` rows, 88 `booking_consumables` rows, 870 `dcc_daily_jobs` rows, 192 `audit_logs` rows, and 6 `staff_attendance_logs` rows remain intact.
8. **Is there a transaction boundary?**
   - Yes. `migrations/migrate.js` wraps each migration in `BEGIN ... COMMIT` (and `ROLLBACK` on error) under PostgreSQL advisory lock `(742190, 1001)`.
9. **Preflight checks before execution:**
   - Verify Neon project `muddy-water-04232205`, branch `br-noisy-morning-bifzqug4`, endpoint `ep-royal-moon-bipdfo5t`, database `neondb`.
   - Set `EXPECTED_DB_NAME=neondb` and `EXPECTED_DB_HOST=ep-royal-moon-bipdfo5t.c-5.ap-southeast-1.aws.neon.tech` (direct/unpooled) alongside DB-DEV `DATABASE_URL` / `DATABASE_URL_UNPOOLED`.
   - Confirm `meta.schema_migrations` has 61 rows (`001`–`060`, `064`) before running.
10. **Post-migration checks:**
    - Verify `meta.schema_migrations` has 64 rows (`001`–`064`), with `061`, `062`, `063`, `064` checksums matching.
    - Verify `public.operating_calendar_audit_logs` and `public.entitlement_visit_events` exist.
    - Verify new columns on `services`, `operating_hours`, `operational_closures`, `slot_reservations`, `service_jobs`.
    - Verify pre-existing row counts (`services=7`, `service_jobs=9`, `booking_consumables=88`, `dcc_daily_jobs=870`, `audit_logs=192`, `staff_attendance_logs=6`).
11. **Rollback / recovery strategy:**
    - Neon branch snapshot / PITR restore on `br-noisy-morning-bifzqug4` (`dev-release-verify`), or recreate `dev-release-verify` from parent `br-nameless-sunset-bixv48r9` (`production`).
12. **What happens if a migration partially fails?**
    - `migrations/migrate.js` executes `ROLLBACK` for that migration's transaction, leaves `meta.schema_migrations` unchanged for the failed version, releases the advisory lock, and exits non-zero.

---

## 2. Proposed Commands Requiring Owner Approval

```powershell
# 1. Inject DB-DEV connection strings into process env (never commit or store in .env)
#    with EXPECTED_DB_NAME=neondb and EXPECTED_DB_HOST=ep-royal-moon-bipdfo5t.c-5.ap-southeast-1.aws.neon.tech
node migrations/migrate.js

# 2. After migration verification, run WS-01..WS-05 DB-DEV acceptance with explicit TEST_DATABASE_URL:
node tests/test_service_duration_qa.js
node tests/test_operating_calendar_qa.js
node tests/test_entitlement_scheduling_qa.js
node tests/test_service_consumption_history_qa.js
node tests/test_ws04_history_browser_e2e.js
node tests/test_geofence_pg.js
node tests/test_geofence_browser_e2e.js
```
