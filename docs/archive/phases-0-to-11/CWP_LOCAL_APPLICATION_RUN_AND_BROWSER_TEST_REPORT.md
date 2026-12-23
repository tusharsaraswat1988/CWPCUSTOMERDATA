# CWP Local Application Run & Browser Test Report

**Document ID:** `CWP_LOCAL_APPLICATION_RUN_AND_BROWSER_TEST_REPORT`  
**Date (`Asia/Kolkata`):** `2026-12-16 15:40 +05:30`  
**Server Command:** `NODE_ENV=development PORT=3199 ADMIN_PASSWORD=<redacted> DATA_FILE=<isolated_copy> node server.js`  
**Database Mode:** Isolated DB-less local mode (`DATABASE_URL` unset; Neon untouched)

---

## 1. Local Application URLs
- **Backend Health:** `http://127.0.0.1:3199/health` (`200 OK`)
- **React Admin V2:** `http://127.0.0.1:3199/admin/react` (`200 OK`)
- **React Staff PWA:** `http://127.0.0.1:3199/staff/react` (`200 OK`)

---

## 2. Test & Build Execution Summary

| Command | Exit Code | Passed | Failed | Skipped | Classification |
|---|---|---|---|---|---|
| `npm test` | 0 | All | 0 | 0 | Offline / Mocked / E2E Dry-Run |
| `npm run build:admin` | 0 | 116 modules | 0 | 0 | Production Vite Build |
| `npm run build:staff` | 0 | 98 modules | 0 | 0 | Production Vite Build |
| `node -c server.js` | 0 | 1 | 0 | 0 | Syntax Check |
| `node tests/test_admin_security_basic_01_qa.js` | 0 | 47 | 0 | 0 | Offline Security HTTP Matrix |
| `node tests/test_phase8_react_admin.js` | 0 | 5 | 0 | 0 | Offline Contract |
| `node tests/test_phase8_browser_e2e.js` | 0 | 6 | 0 | 0 | Browser (Chromium + Mocked API) |
| `node tests/test_phase9_staff_pwa.js` | 0 | 5 | 0 | 0 | Offline Contract |
| `node tests/test_phase9_browser_e2e.js` | 0 | 5 | 0 | 0 | Browser (Chromium + Mocked API + IndexedDB) |
| `node tests/test_phase10_stage10_1_command_centre.js` | 0 | 6 | 0 | 0 | Offline Contract |
| `node tests/test_phase10_stage10_2_operational_modules.js` | 0 | 5 | 0 | 0 | Offline Contract |
| `node tests/test_phase10_stage10_3_admin_modules.js` | 0 | All | 0 | 0 | Offline Contract |
| `node tests/test_phase10_stage10_3_browser_e2e.js` | 0 | 7 | 0 | 0 | Browser (Chromium + Mocked API) |
| `node tests/test_phase10_4_integration_contracts.js` | 0 | 4 | 0 | 0 | Offline Contract |
| `node tests/test_phase11_4_boot_safety.js` | 0 | 7 | 0 | 0 | Offline Boot Safety |
| `node tests/test_d09_training_pay_policy.js` | 0 | 3 | 0 | 0 | Offline Policy & HTTP RBAC |
| `node tests/test_track_b1_pg_adapters.js` | 0 | 6 | 0 | 0 | Mocked PG Adapters |
| `node tests/test_track_b2b1a_preflight_harness.js` | 0 | 9 | 0 | 0 | Mocked Preflight Safety |

---

## 3. Live Browser Verification (Real `server.js` at `127.0.0.1:3199`)
- **Uncaught JS Page Errors:** `0` across all 12 Admin routes and all 5 Staff views.
- **Expected DB-Less HTTP Errors Observed:** `500` on `/api/v1/org/business-units`, `/api/v1/org/cities`, `adminGetStaffAttendance`, `getAllRoutes`, `getStaffAttendance`; `400` on `getAuditLogs`; `403` on `getFinanceBootstrap`, `getPayments`, and `/api/v1/workforce/me/today` (staff token).
- **Screenshots Directory:** `E:\CWP DATA APP\cwp customer data app\test-artifacts\local-demo-2026-12-16\`
  - Admin: `admin_01_dashboard.png` .. `admin_12_security.png`, `admin_mobile_dashboard.png`, `admin_customer_dialog.png`
  - Staff: `staff_01_login.png` .. `staff_05_profile.png`
