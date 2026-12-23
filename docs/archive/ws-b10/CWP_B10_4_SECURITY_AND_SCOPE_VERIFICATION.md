# CWP WS-B10.4 — Security and Scope Verification

**Date (`Asia/Kolkata`):** 2026-12-23  
**Scope:** D-17 RBAC, D-18 Staff Payroll Isolation, BU/City/Zone scoping, Staff job/visit ownership (IDOR), CSRF enforcement, and session expiry.

---

## 1. Verified Security Controls

| Control | Verification Method | Result |
|---|---|---|
| **Staff Self-Scope & Job/Visit Ownership (IDOR)** | `test_wp02_staff_me_today_auth.js` (`4`, `5`, `7`), `test_b9_7_gap_closure.js` (`C`: `403 STAFF_IDOR_FORBIDDEN`), `test_phase1_closure.js` (`2.1`, `4.2`) | **PASS** |
| **D-18 Staff Payroll Exclusion** | Live Chromium inspection of `/staff/profile` (0 salary/wage/CTC fields) + `test_b9_6_workflow_assurance.js` (`3`: cleaner `403` on `/payroll/runs`) + `test_b9_2_approved_and_fail_closed.js` (`2`, `3`) + `test_b9_7_gap_closure.js` (`D`: supervisor `403` on payroll export) | **PASS** |
| **D-17 RBAC & BU/City/Zone Containment** | `test_phase10_stage10_1_command_centre.js` (`5`, `6`), `test_b9_6_workflow_assurance.js` (`1`, `2`), `test_b8_2_isolation_and_offline.js` (`2`: Noida vs Gurugram Playwright isolation) | **PASS** |
| **CSRF Protection (`X-CSRF-Token`)** | `test_phase10_4_integration_contracts.js` (`5`: `403 CSRF_INVALID`), `test_wp02_staff_me_today_auth.js` (`6`) | **PASS** |
| **Unauthenticated / Session Expiry (`401`/`403`)** | `test_phase10_4_integration_contracts.js` (`3`, `4`), `test_wp02_staff_me_today_auth.js` (`2`), `test_phase1_closure.js` (`7.1`), Chromium pre-login `/staff` gate | **PASS** |
| **DB Guard & Migration Safety** | `test_db_guard_security.js` (`13/13`), `test_phase1c_migration_safety.js`, `test_startup_safety.js` | **PASS** |
