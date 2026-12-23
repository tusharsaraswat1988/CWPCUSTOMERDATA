# CWP Phase 11.4 Startup Regression Report

**Document ID:** `CWP_PHASE_11_4_STARTUP_REGRESSION_REPORT`  
**Date (`Asia/Kolkata`):** `2026-12-16`  
**Database Connection:** **NONE** (All tests executed offline with mocks/fixtures)

---

## 1. Phase 11.4 Verification Results

| Check / Suite | Exit Code | Passed | Failed | Skipped |
|---|---|---|---|---|
| `node -c server.js` | `0` | 1 | 0 | 0 |
| `tests/test_phase11_4_boot_safety.js` | `0` | 7 | 0 | 0 |
| `tests/test_startup_safety.js` | `0` | All | 0 | 0 |
| `npm test` | `0` | All (17 scripts + 132 BRD E2E) | 0 | 0 |
| `npm run build:admin` | `0` | 1 (116 modules) | 0 | 0 |
| `npm run build:staff` | `0` | 1 (98 modules) | 0 | 0 |
| `tests/test_admin_security_basic_01_qa.js` | `0` | 47 | 0 | 0 |
| `tests/test_phase10_4_integration_contracts.js` | `0` | 4 | 0 | 0 |
| `tests/test_phase9_staff_pwa.js` | `0` | 5 | 0 | 0 |
| `tests/test_phase9_browser_e2e.js` | `0` | 5 | 0 | 0 |
| `tests/test_phase8_react_admin.js` | `0` | 5 | 0 | 0 |
| `tests/test_phase8_browser_e2e.js` | `0` | 6 | 0 | 0 |

*(Note: Application-level boot safety is hardened offline; live PostgreSQL connectivity and production Railway deployment remain unverified while Neon is ON HOLD.)*
