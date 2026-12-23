# CWP — Migration Lifecycle Implementation

**Document ID:** `CWP_MIGRATION_LIFECYCLE_IMPLEMENTATION`  
**Date (`Asia/Kolkata`):** 2026-12-22  
**Primary Files:** [migrations/migrate.js](file:///d:/cwp%20customer%20data%20app/migrations/migrate.js), [lib/schemaPreflight.js](file:///d:/cwp%20customer%20data%20app/lib/schemaPreflight.js)

---

## 1. Authoritative Migration Runner & Guarantees

`migrations/migrate.js` remains the single authoritative migration runner:
- **Deterministic Ordering:** `discoverMigrations()` validates `<NNN>_<description>.sql`, rejects duplicate exact or numeric versions, and sorts numerically.
- **Advisory Locking:** Acquires PostgreSQL session advisory lock `(742190, 1001)` before inspecting `meta.schema_migrations` and releases it in `finally`.
- **Transaction Boundaries:** `000_baseline.sql` (plus pre-recording `001`–`066` when `existingMigrationCount === 0`) runs in a single `BEGIN ... COMMIT` transaction; each subsequent migration (`067`–`075`) runs in its own `BEGIN ... COMMIT` transaction with `ROLLBACK` on error.
- **Checksum Verification:** SHA-256 checksums (`rawChecksum`, `normalizedChecksum`, `crlfChecksum`) prevent silent modification of applied migrations (`MIGRATION_CHECKSUM_MISMATCH`), with documented historical exceptions restricted to `<= 048`.
- **Post-Connect Identity Guard:** `EXPECTED_DB_NAME` and `EXPECTED_DB_HOST` verify `current_database()` and resolved host before any DDL executes.
- **Sequence Synchronization:** `syncSequences(client)` runs only when `appliedCount > 0 || FORCE_SYNC_SEQUENCES === 'true'`.

---

## 2. Independent Baseline Verification (`000_baseline.sql` vs `001`–`066`)

- Updated [lib/schemaPreflight.js](file:///d:/cwp%20customer%20data%20app/lib/schemaPreflight.js#L24-L60) to parse double-quoted identifiers (`"?public"?."?table"?`) used by `000_baseline.sql`.
- Static comparison in [tests/test_baseline_and_readiness.js](file:///d:/cwp%20customer%20data%20app/tests/test_baseline_and_readiness.js) verified:
  - `000_baseline.sql` defines `134` tables and `1` view (`v_payments_effective`).
  - Cumulative `001`–`066` define `100` tables and `1` view (`v_payments_effective`).
  - **Missing tables:** `0` (`[]`).
  - **Missing columns:** `0` (`[]`).
- Therefore, pre-recording `001`–`066` in `meta.schema_migrations` after executing `000_baseline.sql` on a blank database is structurally consistent and safe.

---

## 3. Recovery Procedures

- **Failed Baseline on Blank DB:** `000_baseline.sql` rolls back atomically; fix the blocking condition (e.g., `PROD_DB_HOSTS` or connectivity) and re-run `node migrations/migrate.js`.
- **Failed Incremental Migration (`067`–`075`):** Rolls back only that migration's transaction; previously committed migrations remain recorded in `meta.schema_migrations`. Resolve the error and re-run `node migrations/migrate.js`.
- **Checksum Drift:** Never overwrite `meta.schema_migrations` manually; restore the exact migration file or investigate unauthorized schema edits.
