# CWP D-09 Regression & Test Report

**Document ID:** `CWP_D09_REGRESSION_TEST_REPORT`  
**Date (`Asia/Kolkata`):** `2026-12-16`  
**Run ID:** `task-618` (Offline / In-Memory + Mocked HTTP + Vite Build; zero live DB connections)

---

| Check / Suite | Exit Code | Passed | Failed | Skipped |
|---|---|---|---|---|
| `node -c server.js` | `0` | 1 | 0 | 0 |
| `npm test` | `0` | All (17 scripts + 132 BRD E2E) | 0 | 0 |
| `npm run build:admin` | `0` | 1 (116 modules) | 0 | 0 |
| `npm run build:staff` | `0` | 1 (98 modules) | 0 | 0 |
| `tests/test_d09_training_pay_policy.js` | `0` | 3 | 0 | 0 |
| `tests/test_phase7_workforce_payroll.js` | `0` | 6 | 0 | 0 |
| `tests/test_phase10_stage10_3_admin_modules.js` | `0` | 8 | 0 | 0 |
| `tests/test_phase10_stage10_3_browser_e2e.js` | `0` | 7 | 0 | 0 |
| `tests/test_admin_security_basic_01_qa.js` | `0` | 47 | 0 | 0 |
