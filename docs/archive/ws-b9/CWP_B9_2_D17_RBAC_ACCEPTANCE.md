# CWP Phase B9 — WS-B9.2: `D-17` RBAC Matrix Acceptance

**Date (`Asia/Kolkata`):** 2026-12-22  
**Approved Rule:** 7-role RBAC (`superadmin`, `business_unit_admin`, `city_manager`, `finance_admin`, `supervisor`, `cleaner`, `customer`) & 6-tier containment hierarchy (`Business Unit -> City -> Zone -> Team -> Route -> Work Occurrence`).

---

## End-to-End Trace & Verification
- **Central Policy Engine:** `services/orgScopeService.js:11-120` (`D17_POLICY_STATUS = 'OWNER_APPROVED'`).
- **Canonical APIs:** All `/api/v1/*` routers enforce `orgScopeService.assertPermission(...)` and BU/city containment.
- **Legacy Endpoints Hardened (WS-B8.4):** `server.js:2172-2270` (`GET /api/customers`, `GET /api/leads`) now enforce `crm.customers.read` and BU/city filtering (`authorizeLegacyCrmRead` / `filterLegacyCrmByScope`).
- **Frontend:** `admin-react/src/shell/LoginGate.jsx` supports named D-17 accounts (`test_superadmin`, `test_admin`, `test_ops_mgr`, `test_finance`).
- **Regression Evidence:** `test_b8_4_remediation.js` (`3/3` PASS), `test_b7_a_v1_api_migration.js` (`7/7` PASS), `test_phase10_stage10_1_command_centre.js` (`6/6` PASS), `test_b8_2_isolation_and_offline.js` (`4/4` PASS).
- **Mismatches Found:** None remaining.
