# CWP — Automated Verification Report

**Document ID:** `CWP_AUTOMATED_VERIFICATION_REPORT`  
**Date (`Asia/Kolkata`):** 2026-12-22  
**Scope:** Local static, unit, mocked-PG, and isolated HTTP liveness/readiness tests (zero Neon or Production DB connections).

---

## 1. Test Execution Results (Post-Final-Edit)

| Suite | Command | Result | Scope & Coverage |
|---|---|---|---|
| **Startup Safety** | `node tests/test_startup_safety.js` | **PASS** | Environment/hosting classification, host sanitization, migration policy matrix, pooled/unpooled Neon normalization, strict canonical equality, partial/wildcard rejection, conflict rejection (`BLOCKED_CONFLICTING_DATABASE_IDENTITY`), `DB_ENVIRONMENT=production` bypass rejection, `validateStartupConfig` allowlist validation, mocked `migrate.js` gating |
| **Connection Resolver** | `node tests/test_connection_resolver.js` | **PASS (7/7)** | Neon pooled/unpooled auto-derivation, dynamic DB names, non-Neon URLs, explicit `DATABASE_URL_UNPOOLED`, invalid URL handling, `db/index.js` integration |
| **Migration Safety (Phase 1C)** | `node tests/test_phase1c_migration_safety.js` | **PASS (11/11)** | Deterministic ordering, duplicate version rejection, CRLF/LF checksum handling, drift halt, advisory lock timeout, partial migration rollback, `schemaPreflight` static & snapshot checks, `EXPECTED_DB_NAME`/`EXPECTED_DB_HOST` guards |
| **Baseline & Readiness** | `node tests/test_baseline_and_readiness.js` | **PASS (4/4)** | `000_baseline.sql` (`134` tables, `0` missing tables/columns vs `001`–`066`), `Dockerfile` `CMD ["node", "server.js"]` separation, `db.readinessCheck()` fail-closed when unconfigured, live HTTP `/health` (`200`, `liveness: 'alive'`, `readiness: 'not_ready'`) and `/ready` (`503`, `status: 'not_ready'`) |

---

## 2. Verification Boundaries

- **No live Neon or Production database was connected** during any test.
- **No DB-DEV mutations, Railway changes, or Git commits/pushes** were executed.
- Live end-to-end provisioning against the new Production Neon database will occur only after owner authorization of the Railway Pre-Deploy Command and `PROD_DB_HOSTS` variable.
