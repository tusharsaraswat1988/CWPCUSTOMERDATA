# CWP Test Infrastructure Security Audit

**Date:** 2026-12-19  
**Scope:** `tests/`, `lib/testDbGuard.js`, `db/connectionResolver.js`, `db/index.js`

---

## 1. Root Cause of WS-04 & WS-01..03 Environment Leakage

Local `.env` configures `DATABASE_URL` and `DATABASE_URL_UNPOOLED` to **DB-C** (`ep-wild-wave-b3b9l7xf-pooler.c-4.ap-southeast-1.aws.neon.tech` / `cwp_customer_db`). Several QA and Browser E2E scripts manually parsed `.env` into `process.env` and passed control directly to `require('../db')` without checking `TEST_DATABASE_URL` or invoking `lib/testDbGuard.js`.

---

## 2. Test Script Inventory & Classification

| Script | Classification | Guarded Before Remediation? | Defect / Status |
|---|---|---|---|
| `tests/test_service_consumption_history_qa.js` (WS-04) | Unit + PG Write/Integration | **No** | Loaded `.env` (DB-C), ignored `TEST_DATABASE_URL`, no `testDbGuard` -> **REMEDIATED** |
| `tests/test_ws04_history_browser_e2e.js` (WS-04) | Browser E2E with DB Writes | **No** | Loaded `.env` (DB-C), spawned `server.js` with `.env`, no `testDbGuard` -> **REMEDIATED** |
| `tests/test_service_duration_qa.js` (WS-01) | Unit + PG Write/Integration | **No** | Loaded `.env` (DB-C), ignored `TEST_DATABASE_URL`, no `testDbGuard` -> **REMEDIATED** |
| `tests/test_operating_calendar_qa.js` (WS-02) | Unit + PG Write/Integration | **No** | Loaded `.env` (DB-C), ignored `TEST_DATABASE_URL`, no `testDbGuard` -> **REMEDIATED** |
| `tests/test_entitlement_scheduling_qa.js` (WS-03) | Unit + PG Write/Integration | **No** | Loaded `.env` (DB-C), ignored `TEST_DATABASE_URL`, no `testDbGuard` -> **REMEDIATED** |
| `tests/test_geofence_pg.js` (WS-05) | PG Write/Integration | Partial | Uses `assertSafeTestDatabaseUrl` + `ep-royal-moon-bipdfo5t` check; falls back to `DATABASE_URL` if `TEST_DATABASE_URL` unset |
| `tests/test_geofence_browser_e2e.js` (WS-05) | Browser E2E with DB Writes | Partial | Uses `assertSafeTestDatabaseUrl` + `ep-royal-moon-bipdfo5t` check; falls back to `DATABASE_URL` if `TEST_DATABASE_URL` unset |
| `tests/test_geofence_unit.js` (WS-05) | Unit-only | N/A | No DB connection |
| `tests/test_phase1_pg_integration.js` | PG Write/Integration | **Yes** | Uses `lib/testDbGuard.js` (`assertSafeTestDatabaseUrl` + `verifyDbDevBaseline`) |
| `tests/test_phase2_pg_integration.js` | PG Write/Integration | **Yes** | Uses `lib/testDbGuard.js` (`assertSafeTestDatabaseUrl` + `verifyDbDevBaseline`) |
| `tests/e2e_brd/db-guard.js` | E2E BRD Guard Helper | **Yes** | Enforces `TEST_DATABASE_URL` / blocks DB-A, DB-B, DB-C |
| `tests/test_track_b2b1a_preflight_harness.js` | Mocked Safety Unit | N/A | Zero real DB connections |
| `npm test` (`package.json` L20) | Unit + Mocked + Dry-Run | N/A | `e2e_brd` runs `--self-test` and `--dry-run`; legacy unit suites use mocked/non-DB paths |

---

## 3. `lib/testDbGuard.js` Security Assessment

- **Strengths:** Rejects DB-A (`ep-gentle-flower-aoym4u09`), DB-B (`ep-round-glitter-bias6ik4`), DB-C (`ep-wild-wave-b3b9l7xf`), Railway production env, and schema `< minMigration`.
- **Gap Identified:** `assertSafeTestDatabaseUrl` previously only used a denylist (`FORBIDDEN_HOST_PREFIXES`), meaning an unknown `.neon.tech` endpoint would be allowed unless explicitly checked, and it did not enforce `TEST_DATABASE_URL` over `DATABASE_URL`.
- **Remediation Applied:** Added `resolveVerifiedTestDatabaseUrl()` and `assertSafeTestServerEnv()` in `lib/testDbGuard.js` to require explicit `TEST_DATABASE_URL`, forbid `.env`/`DATABASE_URL` fallback, reject DB-A/B/C, and allowlist only verified DB-DEV (`ep-royal-moon-bipdfo5t` / `neondb`).
