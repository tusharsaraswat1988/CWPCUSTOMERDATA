# CWP Phase B8 — WS-B8.2: Multi-City Isolation Audit

**Timestamp (IST):** 2026-12-22 11:35 IST  
**Baseline:** `main` (`76642ab`), DB-DEV (`ep-weathered-frost-bi6gwflo`, schema `075`)  
**Scope:** Varanasi (`B5D1_*`), Noida (`TEST-NOIDA` / `TEST-BU-NORTH`), Gurugram (`TEST-GGN` / `TEST-BU-SOUTH`)

---

## 1. Findings & Remediation Summary

### Finding A1 (P0 — FIXED): Unscoped Route & Unassigned DCC Vehicle Endpoints
- **Evidence & File Refs:** `routes/v1/opsRouter.js`, `services/routeService.js`, `db/repositories/routesRepo.js` (`findAll`, `findUnassignedDccVehicles`).
- **Reproduction:** `GET /api/v1/ops/routes` called by `test_ops_mgr` (`city_manager` for `TEST-NOIDA`) and `test_admin` (`business_unit_admin` for `TEST-BU-NORTH`) returned `4` routes (`3` cross-city/cross-BU leaks).
- **Root Cause:** `routesRepo.findAll()` ignored `scope`, `findUnassignedDccVehicles()` did not select `c.business_unit_id`/`c.city_id`, and `opsRouter.js` did not enforce BU/City scope on route mutations or temp-assignments.
- **Remediation:** Added `isRecordInScope()` and `assertRouteInScope()` in `routes/v1/opsRouter.js`, selected `staff_business_unit_id`/`staff_city_id` and customer `business_unit_id`/`city_id`/`zone_id` in `routesRepo.js`, and enforced BU/City filtering on all route reads and mutations.
- **Test Evidence:** Live probe confirmed `/api/v1/ops/routes` dropped from `4` (3 leaks) to `OPS:1 ADM:1` (`0` leaks); Playwright `test_b8_2_isolation_and_offline.js` confirmed Noida-only route visibility.

### Finding A2 (P1 — FIXED): `city_manager` Blocked From Own City's Staff & Attendance
- **Evidence & File Refs:** `db/repositories/workforcePgRepo.js` (`listStaff`, `listAttendanceLogs`, `listTrainingSessions`, `listUnassignedAlerts`, `getWorkloadSummary`).
- **Reproduction:** `GET /api/v1/workforce/staff` and `GET /api/v1/workforce/attendance` called by `test_ops_mgr` (`city_manager` with `user_city_access` for `TEST-NOIDA`) returned `0` rows instead of Noida's `3` staff and `1` attendance record.
- **Root Cause:** `workforcePgRepo.js` checked `if (buList.length === 0) return [];` before checking `scope.role === 'city_manager'` (`scope.cityIds`), and also allowed `city_id IS NULL OR ...` when `buList` was present.
- **Remediation:** Extracted shared `appendOrgScopeFilter(scope, where, params, ...)` helper in `workforcePgRepo.js` so `city_manager` filters strictly by `cityIds` and `supervisor` filters strictly by `zoneIds`.
- **Test Evidence:** Live probe confirmed `/api/v1/workforce/staff => OPS:3 ADM:3` and `/api/v1/workforce/attendance => OPS:1 ADM:1`; Playwright `test_b8_2_isolation_and_offline.js` confirmed `TST-CLN-01` visible and Gurugram `TST-CLN-03` hidden.

### Finding A3 (P2 — FIXED): Hardcoded `'Varanasi'` Default in `RoutesPage.jsx`
- **Evidence & File Refs:** `admin-react/src/modules/RoutesPage.jsx:44,211,244`.
- **Root Cause:** Route creation modal defaulted `area` to `'Varanasi'`.
- **Remediation:** Removed hardcoded `'Varanasi'` default (`area: ''`, `area: routeForm.area.trim() || null`).
- **Remaining Hardcoded Examples (P3, Non-Blocking):** Placeholder text (`placeholder="e.g. Varanasi HQ Depot"` in `GeofenceConfigTab.jsx:456`, `placeholder="e.g., Varanasi / Lanka"` in `RoutesPage.jsx:730`).

### Finding A4 (P2 — OPEN, DOCUMENTED): `LoginGate.jsx` Single-Username Form
- **Evidence & File Refs:** `admin-react/src/shell/LoginGate.jsx:28-30`.
- **Root Cause:** Admin login UI only renders a password input and hardcodes `username: 'admin'`, preventing named city/BU admins (`test_ops_mgr`, `test_finance`) from signing in via the UI form without API session setup.
- **Remaining Limitation:** Tracked for Admin UI completeness (next workstream / UI polish).

---

## 2. Endpoint Isolation Matrix (Live DB-DEV Verified)

| Endpoint | `test_ops_mgr` (`TEST-NOIDA`) | `test_admin` (`TEST-BU-NORTH`) | `test_finance` (`TEST-BU-NORTH`) | Leaks |
|---|---|---|---|---|
| `GET /api/v1/crm/customers` | `6` (Noida only) | `6` (North only) | `403` (or `crm.customers.read`) | **0** |
| `GET /api/v1/ops/routes` | `1` (Noida route) | `1` (North route) | `403` | **0** |
| `GET /api/v1/ops/routes/unassigned-vehicles` | `0` | `0` | `403` | **0** |
| `GET /api/v1/workforce/staff` | `3` (Noida staff) | `3` (North staff) | `403` | **0** |
| `GET /api/v1/workforce/attendance` | `1` (Noida log) | `1` (North log) | `403` | **0** |
| `GET /api/v1/contracts` | `12` (scoped) | `14` (scoped) | — | **0** |
| `GET /api/v1/finance/invoices` | `403` | `403` | `8` (`200`, North only) | **0** |
