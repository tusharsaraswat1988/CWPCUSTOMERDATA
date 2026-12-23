# CWP WS-B10.2 — Current Architecture Regression Coverage

**Date (`Asia/Kolkata`):** 2026-12-22

| Critical Architecture Requirement | Covered By | Latest Verified Status |
|---|---|---|
| **React Admin route registration (`14` routes, `7` groups)** | `tests/test_phase10_stage10_1_command_centre.js` (`1`, `2`) | **PASS** (`6/6`, exit `0`) |
| **Canonical `/api/v1/*` contracts (`admin-react` + `staff-react`)** | `tests/test_phase10_4_integration_contracts.js` (`1`, `2`, `3`, `4`) | **PASS** (`5/5`, exit `0`) |
| **D-17 RBAC & BU/City/Zone isolation** | `tests/test_phase10_stage10_1_command_centre.js` (`5`, `6`), `test_b5_b2_security_and_tx_remediation.js` (`1`–`3`), `test_b9_6_workflow_assurance.js` (`1`, `2`), `test_b8_2_isolation_and_offline.js` (`2`) | **PASS** |
| **D-18 Staff payroll restrictions** | `tests/test_b9_6_workflow_assurance.js` (`3`: cleaner 403 on `/payroll/runs`), `test_b9_7_gap_closure.js` (`D`: supervisor 403 on payroll export, staff export omits salary/KYC), `test_d09_training_pay_policy.js` (`3`) | **PASS** |
| **Finance payment rejection & ledger/receivables consistency** | `tests/test_b9_6_workflow_assurance.js` (`1`, `3`), `test_b5_b2_security_and_tx_remediation.js` (`1`, `2`, `4`) | **PASS** |
| **Payment idempotency & attendance idempotency** | `tests/test_b9_7_gap_closure.js` (`B`), `test_b8_2_isolation_and_offline.js` (`1`) | **PASS** |
| **Staff job ownership & IDOR** | `tests/test_wp02_staff_me_today_auth.js` (`4`, `5`, `7`), `test_b9_7_gap_closure.js` (`C`), `test_phase1_closure.js` (`2.1`, `4.2`, `6.1`) | **PASS** |
| **Offline queue persistence, replay & transient recovery** | `tests/test_b8_2_isolation_and_offline.js` (`1`, `3`, `4`), `test_b9_7_gap_closure.js` (`C` IndexedDB) | **PASS** |
| **Solar visit lifecycle & offline handling** | `tests/test_b9_7_gap_closure.js` (`C`) | **PASS** |
| **Reports export security, pagination & CSV sanitization** | `tests/test_b9_7_gap_closure.js` (`D`: all 14 live report IDs + RBAC + scope) | **PASS** |
| **CSRF protection (`CSRF_INVALID` 403 & `X-CSRF-Token`)** | `tests/test_phase10_4_integration_contracts.js` (`5`), `tests/test_wp02_staff_me_today_auth.js` (`6`) | **PASS** |
| **Booking & operational calendar workflows** | `tests/test_phase1_closure.js` (`7.1`), `tests/test_b5_b2_security_and_tx_remediation.js` (`3`) + live Chromium QA (`/admin/bookings`) | **PASS** |
| **Startup & migration safety** | `tests/test_startup_safety.js`, `tests/test_phase1c_migration_safety.js` | **PASS** |
