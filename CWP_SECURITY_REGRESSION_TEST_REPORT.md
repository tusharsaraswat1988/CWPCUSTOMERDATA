# CWP — Security & Readiness Regression Test Report

**Document ID:** `CWP_SECURITY_REGRESSION_TEST_REPORT`  
**Date (`Asia/Kolkata`):** 2026-12-22  
**Execution Scope:** Local, static, mocked-PG, and isolated HTTP server verification (zero Neon or Production DB connections)

---

## 1. Test Commands & Observed Results (Post-Final-Edit)

| Suite | Command | Result | Verified Scenarios |
|---|---|---|---|
| **Startup Safety** | `node tests/test_startup_safety.js` | **PASS (Exit 0)** | Unauthorized `prod`/`production` naming tokens rejected as `UNKNOWN`/`BLOCKED_UNKNOWN_DATABASE_TARGET`; `PROD_DB_HOSTS` pooled/unpooled canonical authorization; DB-DEV protection; `CONFLICT` rejection; `DB_ENVIRONMENT=production` bypass rejection; `validateStartupConfig` allowlist validation |
| **Connection Resolver** | `node tests/test_connection_resolver.js` | **PASS (7/7, Exit 0)** | Pooled/unpooled Neon auto-derivation, dynamic DB names, non-Neon URLs, explicit `DATABASE_URL_UNPOOLED`, invalid URLs, `db/index.js` integration |
| **Migration Safety (Phase 1C)** | `node tests/test_phase1c_migration_safety.js` | **PASS (11/11, Exit 0)** | Ordering, duplicate rejection, checksum drift halt, advisory lock timeout, partial migration rollback, `EXPECTED_DB_NAME`/`EXPECTED_DB_HOST`, `schemaPreflight` |
| **Baseline & Readiness** | `node tests/test_baseline_and_readiness.js` | **PASS (5/5, Exit 0)** | `000_baseline.sql` vs `001`–`066` (`134` tables, `0` missing tables/columns), `Dockerfile` `CMD ["node", "server.js"]`, `db.readinessCheck()` fail-closed when unconfigured, live HTTP `/health` (`200`) vs `/ready` (`503`), and mocked `pg.Pool` coverage of connection failure, missing `meta.schema_migrations`, pending migrations, checksum mismatch, missing table, and full recovery (`schemaReady: true`) |
