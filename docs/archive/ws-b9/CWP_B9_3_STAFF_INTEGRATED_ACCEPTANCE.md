# CWP Phase B9 — WS-B9.3: Staff Integrated Acceptance Report

**Date (`Asia/Kolkata`):** 2026-12-22  
**Scope:** Workstream C — End-to-end Staff PWA lifecycle, offline persistence, fail-closed fuel claims, and D-18 isolation.

| Capability | UI | API / Service | Verification Evidence | Status |
|---|---|---|---|---|
| **Login & Single-Device Session** | `StaffAuthContext` (`staffAuthContext.jsx`) | `POST /api/v1/auth/staff/login`, `/logout` (`authSessionService.js`) | `test_b9_3_integrated_rc.js` (verified single-device lock + logout + browser login) | **PASS** |
| **Today, Roster, Jobs & History** | `TodayPage.jsx`, `JobsPage.jsx`, `ProfilePage.jsx` | `/api/v1/workforce/me/roster`, `/history` (`staffPortalService.js`) | `test_b9_3_integrated_rc.js`, `test_b7_b1_canonical_decoupling.js` | **PASS** |
| **Attendance & Geofence** | `AttendancePage.jsx` | `/api/v1/workforce/me/attendance`, `/checkin`, `/checkout` | `test_geofence_pg.js` (`11/11`), `test_b9_3_integrated_rc.js` | **PASS** |
| **Offline Completion, Reload & 503 Sync** | `syncEngine.jsx`, `offlineStore.js` | `POST /api/v1/workforce/me/sync-completions` (`offlineSyncService.js`) | `test_b8_2_isolation_and_offline.js` (`4/4` PASS) | **PASS** |
| **Fuel Claim Fail-Closed (`D-10`)** | `ProfilePage.jsx` | `POST /api/v1/payroll/fuel-claims` (`payrollRouter.js`) | `test_b8_4_remediation.js` (`409 FUEL_POLICY_NOT_CONFIGURED`) | **PASS** |
| **Payroll & Admin Isolation (`D-17`/`D-18`)** | `ProfilePage.jsx` (zero salary) | `/api/v1/payroll/runs`, `/compensation-rules`, `/workforce/staff`, `/finance/invoices` | `test_b9_2_approved_and_fail_closed.js` (`403` on all 4) | **PASS** |
