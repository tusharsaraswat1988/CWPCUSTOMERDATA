# CWP Phase 1C — Schema Compatibility Preflight Report

**Status:** `STATIC & SNAPSHOT PREFLIGHT VERIFIED — FRESH LIVE PRODUCTION COMPARISON PENDING SEPARATE AUTHORIZATION`

---

## 1. Scope & Evidence Used

- **Tooling:** [schemaPreflight.js](file:///d:/cwp%20customer%20data%20app/lib/schemaPreflight.js) (`runSchemaPreflight`)
- **Repository Sources Inspected:**
  - `migrations/*.sql` (`17` files: `001`, `033`–`048`)
  - `db/repositories/*.js` (all repository SQL table references)
- **Historical Production Evidence Referenced (Read-Only Point-in-Time Snapshot):**
  - [CWP_AUTH_PROD_READ_SCHEMA_DRIFT_REPORT.md](file:///d:/cwp%20customer%20data%20app/docs/audits/CWP_AUTH_PROD_READ_SCHEMA_DRIFT_REPORT.md) (`AUTH-PROD-READ`, captured `2026-12-15` in read-only transactions)
- **Zero Production Access:** No live production database connection, DDL, or DML was executed during this preflight.

---

## 2. Static Repository-vs-Migrations Findings

Running `schemaPreflight.runSchemaPreflight()` in static mode produced:
- **Repository Migrations Discovered:** `17` (`001_brd_schema.sql`, `033_upgrade_legacy_to_brd_v1.sql` through `048_fix_non_dcc_package_frequency.sql`)
- **Expected Tables from Repo Migrations:** `44`
- **Expected Views from Repo Migrations:** `1` (`v_payments_effective`)
- **Tables Referenced by `db/repositories/*.js`:** `45`
- **Repo-Referenced Tables Absent from Repo `migrations/*.sql` (`2`):**
  - `subscriptions`
  - `subscription_vehicles`

*(Corroborates `AUTH-PROD-READ` §6: these tables exist in production from missing historical migrations `002`–`032`, which are absent from Git `migrations/`.)*

---

## 3. Correlated Historical Production Drift (`AUTH-PROD-READ` Reference)

Per the previously captured `AUTH-PROD-READ` snapshot (`48` applied migrations in `meta.schema_migrations`):
1. **Exact Checksum Matches (`12`):** `034`, `035`, `038`–`047`.
2. **CRLF vs LF Line-Ending Differences Only (`3`):** `036`, `037`, `048` (normalized `\n` SHA-256 matches production). Phase 1C `verifyAppliedMigrationChecksum` logs a structured warning and skips without rewriting historical checksums.
3. **Real Content / Name Mismatches (`2`):** `001` (`001_initial_cwp_customer_db_schema.sql` vs `001_brd_schema.sql`) and `033` (`033_upgrade_legacy_to_brd_v1.sql`). Phase 1C `runMigration` fails closed on real mismatches unless explicit `allowHistoricalDrift` is passed.
4. **Missing in Git `migrations/` (`31`):** `002`–`032` (includes `015` adding `service_jobs.scheduled_time`, `025`/`028` SEE/hybrid tables).

---

## 4. What Remains Unverified

- **Fresh Live Production Schema State:** Because `AUTH-PROD-READ` is a prior point-in-time snapshot and live production access is prohibited in Phase 1C, any schema changes or drift occurring after `2026-12-15` remain **unverified** until a separately authorized live read-only preflight (`runSchemaPreflight({ client })`) is run against production or an isolated staging clone.
- **Live PostgreSQL Advisory Lock & Sequence Sync:** Verified via mocked `pg` client in isolated tests; live PostgreSQL execution requires an isolated staging DB test run.
