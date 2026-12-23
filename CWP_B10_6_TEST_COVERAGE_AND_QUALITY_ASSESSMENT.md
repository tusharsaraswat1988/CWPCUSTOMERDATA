# CWP WS-B10.6 — Test Coverage and Quality Assessment

**Date (`Asia/Kolkata`):** 2026-12-23

---

## 1. Current Test Baseline (`npm test` & Supporting Suites)

| Suite / Command | Latest Observed Result | What It Exercises |
|---|---|---|
| `npm test` (10-suite chain) | **PASS (`exit 0`)** | `test_phase1_closure` (10/10), `test_connection_resolver` (7/7), `test_db_guard_security` (13/13), `test_startup_safety`, `test_phase1c_migration_safety`, `test_phase10_stage10_1_command_centre` (6/6), `test_phase10_4_integration_contracts` (5/5), `test_wp02_staff_me_today_auth` (7/7), `test_b9_6_workflow_assurance` (3/3), `test_b9_7_gap_closure` (4/4). |
| `npm run build:admin` | **PASS (`exit 0`, 131 modules)** | Full Vite/React production bundle of `admin-react/`. |
| `npm run typecheck:staff` & `build:staff` | **PASS (`exit 0`, 106 modules)** | JSConfig TypeScript check + Vite/React production bundle of `staff-react/`. |
| `node --env-file=.env tests/test_b9_3_integrated_rc.js` | **PASS (`exit 0`, Scenarios 1–6 + migration check)** | Integrated Admin + Staff API & Playwright smoke + `migCntAfter === migCntBefore` invariant. |
| `node --env-file=.env tests/test_b9_2_approved_and_fail_closed.js` | **PASS (`exit 0`, 3/3)** | D-12/D-13/D-01/D-19/D-20/D-10 fail-closed guards & D-17/D-18 isolation. |
| `node tests/test_b8_2_isolation_and_offline.js` | **PASS (`exit 0`, 4/4)** | OfflineSyncService idempotency, Noida/Gurugram isolation, Chromium offline reload + `503` recovery. |
| `tests/test_b5_b2_security_and_tx_remediation.js` Block 9 | **BLOCKED (`exit 2`)** | Intentionally gated on `TEST_DATABASE_URL` (`lib/testDbGuard.js`) until a separately authorized disposable test DB is exported. **Not counted as passed.** |

## 2. Coverage Gaps, Legacy Tests & Environment Observations

1. **Blocked DB-Writing TX Test (`B5.B2 Block 9`):** Live Postgres transaction rollback verification of `billContractPg` requires explicit `TEST_DATABASE_URL`.
2. **Legacy Unreferenced Test Files in `tests/`:** Pre-PostgreSQL JSON-file / Vanilla-DOM scripts (`test_hardening_qa.js`, `test_regression_p2_3.js`, `test_staff_auto_sync_qa.js`, `test_daily_clean_reports_backend.js`, `test_phase9_browser_e2e.js`, etc.) remain in `tests/` outside `npm test`; they do not exercise the current React + `/api/v1/*` architecture.
3. **Missing `typecheck:admin` Script:** `admin-react/` has no `jsconfig.json`/`tsconfig.json` typecheck step in `package.json` (unlike `staff-react/`).
4. **Test Data Isolation:** Active suites use `lib/testDbGuard.js` (refusing prod/frozen hosts) and `lib/loadDevTestEnv.js` (reading `.env` safely), with deterministic `[TEST]` fixtures (`TST-CLN-01`, `TST-C001`) and zero persistent writes in read-only suites.
5. **Browser Tool Limitation:** Interactive `webview_browser` subagent lacks `context.setOffline()` and `page.route()`; offline browser verification relies on Playwright (`test_b8_2_isolation_and_offline.js`).
