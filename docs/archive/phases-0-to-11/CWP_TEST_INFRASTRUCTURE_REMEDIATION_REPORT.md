# CWP Test Infrastructure Remediation Report

**Date:** 2026-12-19  
**Verification Mode:** Mocked Guard Security Tests + Unit-Only Tests + Vite Builds (Zero DB Writes)

---

## 1. Changes Implemented

1. **`lib/testDbGuard.js`:**
   - Added `VERIFIED_DB_DEV_HOST_PREFIX = 'ep-royal-moon-bipdfo5t'` and `VERIFIED_DB_DEV_DATABASE = 'neondb'`.
   - Added `resolveVerifiedTestDatabaseUrl(env, options)` — requires explicit `TEST_DATABASE_URL`, never falls back to `DATABASE_URL` or `.env`, rejects DB-A/B/C, rejects malformed URLs, and rejects any unverified Neon host or wrong database name.
   - Added `assertSafeTestServerEnv(serverEnv)` — validates spawned browser-E2E `server.js` environments against DB-DEV.
2. **WS-04 Scripts Remediated:**
   - `tests/test_service_consumption_history_qa.js`: Removed `.env` loader; unit tests (1.1–1.4) run standalone (`--unit-only` supported); DB integration requires `resolveVerifiedTestDatabaseUrl()` + `verifyDbDevBaseline(db, { minMigration: '063' })` + live `current_database()` check before any fixture.
   - `tests/test_ws04_history_browser_e2e.js`: Removed `.env` loader; requires `resolveVerifiedTestDatabaseUrl()` + `verifyDbDevBaseline(db, { minMigration: '063' })` before fixtures; validates spawned `server.js` env with `assertSafeTestServerEnv` and verifies `/health` `database`.
3. **WS-01..03 Scripts Remediated:**
   - `tests/test_service_duration_qa.js` (`minMigration: '061'`), `tests/test_operating_calendar_qa.js` (`minMigration: '062'`), `tests/test_entitlement_scheduling_qa.js` (`minMigration: '063'`): Removed `.env` loader, added `--unit-only` support, and enforced `resolveVerifiedTestDatabaseUrl()` + `verifyDbDevBaseline()`.
4. **New Security Test Suite:**
   - `tests/test_db_guard_security.js`: Tests all 10 Stage 4 guard scenarios plus live fail-closed exit-code-2 verification of WS-04 QA & Browser E2E when `TEST_DATABASE_URL` is unset.

---

## 2. Guard Security Test Results (`node tests/test_db_guard_security.js`)

| # | Scenario | Expected | Result |
|---|---|---|---|
| 1 | DB-DEV explicit `TEST_DATABASE_URL` | Allowed | **PASS** |
| 2 | DB-C endpoint | Rejected (`DB_GUARD_FORBIDDEN_TARGET`) | **PASS** |
| 3 | DB-A endpoint | Rejected (`DB_GUARD_FORBIDDEN_TARGET`) | **PASS** |
| 4 | DB-B endpoint | Rejected (`DB_GUARD_FORBIDDEN_TARGET`) | **PASS** |
| 5 | `TEST_DATABASE_URL` missing | Rejected (`DB_DEV_NOT_CONFIGURED`) | **PASS** |
| 6 | `DATABASE_URL=DB-C`, `TEST_DATABASE_URL=DB-DEV` | Only DB-DEV used | **PASS** |
| 7 | `TEST_DATABASE_URL=DB-C`, `DATABASE_URL=DB-DEV` | Rejected (`DB_GUARD_FORBIDDEN_TARGET`) | **PASS** |
| 8 | Browser server inherits unsafe `DATABASE_URL` | Rejected | **PASS** |
| 9 | Invalid/unverified Neon host or wrong DB name | Rejected (`DB_GUARD_UNVERIFIED_TARGET`) | **PASS** |
| 10 | Malformed connection string | Rejected (`DB_DEV_NOT_CONFIGURED`) | **PASS** |
| 11 | WS-04 QA & E2E fail closed when `TEST_DATABASE_URL` unset | Exit code `2` (`BLOCKED`) | **PASS** |

**Total:** **11 passed, 0 failed** (zero network/DB writes).

---

## 3. Non-Destructive Unit & Build Results

- `node tests/test_service_duration_qa.js --unit-only`: **10 passed, 0 failed**
- `node tests/test_operating_calendar_qa.js --unit-only`: **4 passed, 0 failed**
- `node tests/test_entitlement_scheduling_qa.js --unit-only`: **2 passed, 0 failed**
- `node tests/test_service_consumption_history_qa.js --unit-only`: **4 passed, 0 failed**
- `node tests/test_geofence_unit.js`: **17 passed, 0 failed**
- `npm run build:admin`: **PASS** (122 modules transformed)
- `npm run build:staff`: **PASS** (102 modules transformed)
