# CWP WS-B10.3 — Test Baseline Reconciliation

**Date (`Asia/Kolkata`):** 2026-12-23  
**Scope:** Root `package.json` `"test"` script reconciliation (`cwp.setDataFile is not a function`)

---

## 1. Root Cause Investigation

- Previously, `npm test` in `package.json` chained 19 pre-PostgreSQL JSON-file / Google Apps Script era scripts, failing at the 3rd script (`tests/test_hardening_qa.js:91`) with `TypeError: cwp.setDataFile is not a function`.
- `cwp.setDataFile` and `cwp.loadLocalData` were intentionally retired and removed from `server.js` during B7-B1 canonical PostgreSQL decoupling (explicitly enforced by `tests/test_b7_b1_canonical_decoupling.js:303`).
- Four scripts in the old chain (`test_hardening_qa.js`, `test_regression_p2_3.js`, `test_staff_auto_sync_qa.js`, `test_daily_clean_reports_backend.js`) depended on `cwp.setDataFile` and mock `APPS_SCRIPT_URL` JSON fixtures, so they are no longer active supported tests.

## 2. Safe Reconciliation Applied (`package.json`)

Replaced the retired JSON/GAS chain in `package.json` `"test"` with the active, non-DB-mutating current-architecture regression suites (zero weakened assertions, zero restored `setDataFile` stubs):

1. `node tests/test_phase1_closure.js` (**10/10 PASS**)
2. `node tests/test_connection_resolver.js` (**7/7 PASS**)
3. `node tests/test_db_guard_security.js` (**13/13 PASS**)
4. `node tests/test_startup_safety.js` (**PASS**)
5. `node tests/test_phase1c_migration_safety.js` (**PASS**)
6. `node tests/test_phase10_stage10_1_command_centre.js` (**6/6 PASS**)
7. `node tests/test_phase10_4_integration_contracts.js` (**5/5 PASS**)
8. `node tests/test_wp02_staff_me_today_auth.js` (**7/7 PASS**)
9. `node tests/test_b9_6_workflow_assurance.js` (**3/3 PASS**)
10. `node tests/test_b9_7_gap_closure.js` (**4/4 PASS**)

- **Result of `npm test` after reconciliation:** **PASS (exit `0`, duration `1m13s`)**.
- **Blocked B5.B2 Transaction Test:** `tests/test_b5_b2_security_and_tx_remediation.js` Block 9 (`resolveVerifiedTestDatabaseUrl`) remains intentionally blocked (`TEST_DATABASE_URL` not set) until a separately authorized disposable test database is available.
