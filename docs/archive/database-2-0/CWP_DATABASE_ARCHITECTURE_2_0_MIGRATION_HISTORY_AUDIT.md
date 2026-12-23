# CWP Database Architecture 2.0 — Migration History & Counter Audit

**Document ID:** `CWP_DATABASE_ARCHITECTURE_2_0_MIGRATION_HISTORY_AUDIT`  
**Date (`Asia/Kolkata`):** 2026-12-22

---

## 1. Counter Reconciliation (`migrate.js` vs `db.readinessCheck()`)

| Counter | Source | Value on Clean 2.0 DB | Exact Meaning |
|---|---|---|---|
| `appliedCount` | [migrations/migrate.js](file:///d:/cwp%20customer%20data%20app/migrations/migrate.js#L302-L393) | `11` on fresh blank DB (`000` + `067`–`076`), `1` on `075`->`076` upgrade, `0` on already-reconciled DB | Number of migration executions performed during the current `runMigration()` invocation (`000_baseline.sql` counts as `1` execution when `existingMigrationCount === 0`, even though it pre-records `000`–`066`). |
| `verifiedCount` | [migrations/migrate.js](file:///d:/cwp%20customer%20data%20app/migrations/migrate.js#L303-L358) | `35` on fresh blank DB (`001`–`066` pre-recorded & verified in loop), `44` on `075`->`076` upgrade, `45` on already-reconciled DB | Number of **non-baseline** (`001`–`076`, `45` files) migrations whose `meta.schema_migrations` row was checksum-verified in the loop (`000_baseline.sql` is handled before the loop, hence max `verifiedCount` = `45`). |
| `appliedMigrationCount` | [db/index.js](file:///d:/cwp%20customer%20data%20app/db/index.js#L162) | **46** | Total rows in `meta.schema_migrations` (`000` + `001` + `033`–`076` = `46` rows). |
| `expectedMigrationCount` | [db/index.js](file:///d:/cwp%20customer%20data%20app/db/index.js#L163) | **46** | Total SQL files discovered by `discoverMigrations()` in `migrations/` (`46` files). |

---

## 2. Path Verification Summary

- **Fresh-install path (`cwp_v2_blank_audit`):** `000` executed + `001`–`066` pre-recorded + `067`–`076` executed -> `46/46` rows in `meta.schema_migrations`, `0` pending, `0` checksum errors.
- **Pre-076 upgrade path (DB-DEV `075`->`076`):** `001`–`075` (`44` files) verified, `076` executed -> `46/46` rows, `0` pending, `0` checksum errors.
- **Already-reconciled 076 path (repeat run):** `0` applied, `45` non-baseline verified, `0` pending, `0` checksum errors.
