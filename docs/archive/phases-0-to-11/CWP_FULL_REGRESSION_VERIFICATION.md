# CWP — Full Regression Verification

**Document ID:** `CWP_FULL_REGRESSION_VERIFICATION`  
**Date (`Asia/Kolkata`):** 2026-12-22  
**Execution Scope:** Offline / Mocked-PG / Static / Local HTTP only (zero Neon or Production DB connections)

---

## 1. Commands Executed & Observed Results

| Suite | Command | Result | Coverage |
|---|---|---|---|
| **Startup Safety** | `node tests/test_startup_safety.js` | **PASS (Exit 0)** | Production authorization via `PROD_DB_HOSTS` (pooled/unpooled), DB-DEV protection, `UNKNOWN` rejection, partial/wildcard rejection, `CONFLICT` rejection, `DB_ENVIRONMENT=production` bypass rejection, `validateStartupConfig` |
| **Connection Resolver** | `node tests/test_connection_resolver.js` | **PASS (7/7, Exit 0)** | Pooled/unpooled Neon derivation, dynamic DB names, non-Neon URLs, explicit `DATABASE_URL_UNPOOLED`, invalid URLs |
| **Migration Safety (Phase 1C)** | `node tests/test_phase1c_migration_safety.js` | **PASS (11/11, Exit 0)** | Ordering, duplicate version rejection, checksum drift halt, advisory lock timeout, partial migration rollback, `EXPECTED_DB_NAME`/`EXPECTED_DB_HOST`, `schemaPreflight` |
| **Baseline & Readiness** | `node tests/test_baseline_and_readiness.js` | **PASS (4/4, Exit 0)** | `000_baseline.sql` tables/columns/views vs `001`–`066`, `Dockerfile` startup separation, `db.readinessCheck()` unconfigured fail-closed, live HTTP `/health` (`200`) vs `/ready` (`503`) |

---

## 2. Gaps Remaining in Automated Test Coverage

1. **Naming-token bypass negative test:** Missing test asserting `dbName = 'prod'` / `host = 'ep-unapproved-prod.neon.tech'` is rejected as `UNKNOWN` unless explicitly listed in `PROD_DB_HOSTS`.
2. **Partially provisioned & checksum-corrupted `/ready` tests:** `test_baseline_and_readiness.js` currently tests unconfigured DB (`/ready` -> `503`), but does not yet test mocked partially provisioned (`pendingMigrations > 0`), checksum-mismatched, or recovered (`pendingMigrations === 0`, `schemaReady === true` -> `200`) scenarios.
