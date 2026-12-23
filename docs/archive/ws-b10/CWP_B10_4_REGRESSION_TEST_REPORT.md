# CWP WS-B10.4 — Regression Test Report

**Date (`Asia/Kolkata`):** 2026-12-23

---

## 1. Build, Typecheck & Automated Suites Executed

| Check / Suite | Result | Exit Code | Notes |
|---|---|---|---|
| `npm run build:admin` | **PASS** (`131 modules transformed`, `1.39s`) | `0` | Built cleanly after final `OperationsPage.jsx` edit (`index-pWgk8zRz.js`). |
| `npm run typecheck:staff` | **PASS** | `0` | Zero TypeScript/JSConfig errors across `staff-react/`. |
| `npm run build:staff` | **PASS** (`106 modules transformed`, `1.76s`) | `0` | Production Staff PWA bundle (`index-OgIC-c3g.js`). |
| `npm test` (10-suite baseline) | **PASS** (`1m12s`) | `0` | Ran after final edit: `test_phase1_closure` (10/10), `test_connection_resolver` (7/7), `test_db_guard_security` (13/13), `test_startup_safety`, `test_phase1c_migration_safety`, `test_phase10_stage10_1_command_centre` (6/6), `test_phase10_4_integration_contracts` (5/5), `test_wp02_staff_me_today_auth` (7/7), `test_b9_6_workflow_assurance` (3/3), `test_b9_7_gap_closure` (4/4). |
| `node --env-file=.env tests/test_b9_2_approved_and_fail_closed.js` | **PASS** (`3/3`) | `0` | Fail-closed D-12/D-13/D-01/D-19/D-20/D-10 guards + D-08 + D-17/D-18 HTTP isolation. |
| `node tests/test_b8_2_isolation_and_offline.js` | **PASS** (`4/4`) | `0` | OfflineSyncService idempotency, Noida/Gurugram isolation, Chromium offline reload + `503` recovery. |
| `node --env-file=.env tests/test_b9_3_integrated_rc.js` | **Scenarios 1–6 PASS; Post-check `46 !== 45`** | `1` | All 6 Admin+Staff API & Playwright smoke scenarios passed; historical B9.3 migration count check expects `45` while DB-DEV has `46` (from B9.7 `076`). |
| `tests/test_b5_b2_security_and_tx_remediation.js` Block 9 | **BLOCKED** | `2` | Intentionally gated on `TEST_DATABASE_URL` per no-DML safety boundary. |
