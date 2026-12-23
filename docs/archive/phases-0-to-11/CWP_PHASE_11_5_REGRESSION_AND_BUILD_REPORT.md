# CWP Phase 11.5 Regression & Build Gate Report

**Document ID:** `CWP_PHASE_11_5_REGRESSION_AND_BUILD_REPORT`  
**Date (`Asia/Kolkata`):** `2026-12-16`  
**Run ID:** `task-417` (All tests executed offline with mocks/fixtures; zero live DB connections)

---

## 1. Exact Build & Test Gate Outcomes

| Command / Suite | Type | Exit Code | Passed | Failed | Skipped |
|---|---|---|---|---|---|
| `node -c server.js` | Syntax | `0` | 1 | 0 | 0 |
| `npm test` | Unit + QA + BRD HTTP Self-Test & Dry-Run | `0` | All (17 scripts + 132 BRD E2E) | 0 | 0 |
| `npm run build:admin` | Vite React Admin Build | `0` | 1 (116 modules) | 0 | 0 |
| `npm run build:staff` | Vite React Staff PWA Build | `0` | 1 (98 modules) | 0 | 0 |
| `tests/test_phase11_4_boot_safety.js` | Mocked / Unit | `0` | 7 | 0 | 0 |
| `tests/test_startup_safety.js` | Mocked / Unit | `0` | All | 0 | 0 |
| `tests/test_phase10_4_integration_contracts.js` | Mocked / HTTP | `0` | 4 | 0 | 0 |
| `tests/test_phase9_staff_pwa.js` | Contract / Build | `0` | 5 | 0 | 0 |
| `tests/test_phase9_browser_e2e.js` | Browser E2E (Chromium + Mocked API + IndexedDB) | `0` | 5 | 0 | 0 |
| `tests/test_phase8_react_admin.js` | Contract / Build | `0` | 5 | 0 | 0 |
| `tests/test_phase8_browser_e2e.js` | Browser E2E (Chromium + Mocked API) | `0` | 6 | 0 | 0 |
| `tests/test_phase10_stage10_1_command_centre.js` | Mocked / HTTP | `0` | 6 | 0 | 0 |
| `tests/test_phase10_stage10_2_operational_modules.js` | Mocked / Unit | `0` | 5 | 0 | 0 |
| `tests/test_phase10_stage10_3_admin_modules.js` | Mocked / Unit | `0` | 8 | 0 | 0 |
| `tests/test_phase10_stage10_3_browser_e2e.js` | Browser E2E (Chromium + Mocked API) | `0` | 7 | 0 | 0 |
| `tests/test_track_b1_pg_adapters.js` | Mocked PG Adapters | `0` | 6 | 0 | 0 |
| `tests/test_track_b2b1a_preflight_harness.js` | Mocked Preflight Safety | `0` | 9 | 0 | 0 |
| `tests/test_admin_security_basic_01_qa.js` | HTTP Security Matrix | `0` | 47 | 0 | 0 |

## 2. `npm test` Coverage Observation
`npm test` covers the Phase 1 / BRD baseline (17 QA scripts + 132 BRD E2E scenarios). Phases 8–11.4, Track B1/B2B-1A, and `test_admin_security_basic_01_qa.js` are executed explicitly outside `npm test` and all passed (`0` failures).
