# CWP — Complete Regression Test Results

**Document ID:** `CWP_COMPLETE_REGRESSION_TEST_RESULTS`  
**Date (`Asia/Kolkata`):** 2026-12-22

---

## 1. Executed Test Commands & Results

| Suite / Command | Result | Scope & Details |
|---|---|---|
| `node tests/test_startup_safety.js` | **PASS (Exit 0)** | Canonical Neon normalization, strict `PROD_DB_HOSTS` equality, `hasProdToken` negative tests, DB-DEV protection, `UNKNOWN` & `CONFLICT` rejection, `DB_ENVIRONMENT=production` bypass rejection, `validateStartupConfig`, mocked `migrate.js` |
| `node tests/test_connection_resolver.js` | **PASS (7/7, Exit 0)** | Pooled/unpooled auto-derivation, dynamic DB names, non-Neon URLs, explicit `DATABASE_URL_UNPOOLED`, invalid URLs, `db/index.js` integration |
| `node tests/test_phase1c_migration_safety.js` | **PASS (11/11, Exit 0)** | Ordering, duplicate rejection, CRLF/LF & drift checksums, advisory lock timeout, partial migration rollback, `EXPECTED_DB_NAME`/`EXPECTED_DB_HOST`, `schemaPreflight` |
| `node tests/test_baseline_and_readiness.js` | **PASS (5/5, Exit 0)** | `000_baseline.sql` (`134` tables, `0` missing tables/columns vs `001`–`066`), `Dockerfile` startup separation, `db.readinessCheck()` across unconfigured / conn-error / missing-table / pending / checksum-mismatch / missing-schema / full-recovery states, live HTTP `/health` (`200`) vs `/ready` (`503`) |
| `npm run typecheck:staff` | **PASS (Exit 0)** | TypeScript `noEmit` check on `staff-react/jsconfig.json` |
| `node tests/e2e_brd/run_e2e.js --self-test --tier=all --browser=http` | **PASS (Exit 0)** | 132 mock-BRD E2E tests (T1=55, T2=55, T3=16, T4=6) |
| `node tests/e2e_brd/run_e2e.js --dry-run` | **PASS (Exit 0)** | Coverage threshold validation across E2E-F1..E2E-F11 |
| `node tests/test_phase1_closure.js` | **7 passed, 3 failed (Exit 1)** | **Legacy test rot:** 7 service/unit checks pass; 3 failures are stale Phase 1 assertions checking for retired files (`public/js/staff-portal.js`, `public/admin-v2/js/v2-bookings.js`, and retired legacy `/api` actions removed in Phase B7-C). Not a regression in the current architecture. |

---

## 2. Skipped Tests & Environmental Reasons

- **PostgreSQL / DB-DEV integration suites** (e.g., `test_b9_2_approved_and_fail_closed.js`, `test_b9_6_workflow_assurance.js`, `test_b9_7_gap_closure.js`, `test_phase1_pg_integration.js`, `test_phase2_pg_integration.js`): **Skipped** because this audit is strictly read-only with zero database operations permitted, and DB-DEV must not be used as a substitute for Production verification.
- **Playwright Browser E2E (`npm run test:e2e`) & `npm run build:admin` / `build:staff`:** **Skipped** to avoid starting a full DB-backed server or overwriting pre-existing `public/admin-react/` and `public/staff-react/` working-tree build artifacts.
- **Docker container build/run (`docker build` / `docker run`):** **Unavailable** (`docker` CLI is not installed on this Windows host).
