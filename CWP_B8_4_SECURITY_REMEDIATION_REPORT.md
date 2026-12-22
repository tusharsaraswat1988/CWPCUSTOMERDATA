# CWP Phase B8 — WS-B8.4: Security Remediation Report (`B83-SEC-01`)

**Date (`Asia/Kolkata`):** 2026-12-22  
**Finding:** `B83-SEC-01` (P1) — Legacy `GET /api/customers` and `GET /api/leads` bypassed D-17 BU/city scoping.

---

## 1. Root Cause & Caller Trace

- **Affected Endpoints:** `GET /api/customers` and `GET /api/leads` in `server.js:2172-2226`.
- **Root Cause:** Both routes authenticated an Admin session (`securityPolicyService.authenticateRequest(req, { actor: 'admin', readOnly: true }, ...)`) and returned `adminService.getAllCustomers()` / `adminService.getLeads()` without calling `orgScopeService.assertPermission(...)` or filtering records by `business_unit_id` / `city_id`.
- **Caller Trace:**
  - `admin-react/src/` and `staff-react/src/`: **0 callers** (use `/api/v1/crm/customers` and `/api/v1/crm/leads`).
  - `public/js/home.js:1253`: uses `POST /api/leads` (public lead capture, unaffected).
  - Existing tests (`test_phase1a_security.js`, `test_production_security_audit_qa.js`, `test_separated_address_columns_qa.js`, `e2e_brd/tiers/tier1_features.js`) still call `GET /api/customers` / `GET /api/leads` as `superadmin`. Therefore, the routes were **preserved and hardened** rather than deleted.

---

## 2. Remediation Implemented (`server.js`)

Added `authorizeLegacyCrmRead(authResult)` and `filterLegacyCrmByScope(scope, buFilter, cityFilter, rows)` in `server.js`:
1. Resolves canonical actor scope via `repos.orgAccess.resolveActorScopeFromDb(adminActor)` (or `orgScopeService.buildActorScope` when DB is unconfigured in unit tests).
2. Calls `orgScopeService.assertPermission(scope, 'crm.customers.read', { businessUnitId: buFilter, cityId: cityFilter })`.
3. Filters returned `records` / `leads` by `scope.businessUnitIds` and (for `city_manager`) `scope.cityIds`, plus optional `?businessUnitId=` / `?cityId=` query parameters.
4. Returns `401` for unauthenticated/Staff callers, `403` for cross-BU/cross-city queries, BU-scoped rows for `business_unit_admin` / `finance_admin`, city-scoped rows for `city_manager`, and global rows for `superadmin`.

---

## 3. Verification Evidence

Verified in `tests/test_b8_4_remediation.js` against live `server.js` + DB-DEV:
- Unauthenticated `GET /api/customers` and `GET /api/leads`: `401`
- Staff session `GET /api/customers`: `401` (50/50 in concurrency benchmark)
- `test_admin` (`business_unit_admin`, `TEST-BU-NORTH`): `200`, all rows strictly `TEST-BU-NORTH`; `?businessUnitId=<TEST-BU-SOUTH>` -> `403`
- `test_finance` (`finance_admin`, `TEST-BU-NORTH`): `200`, all rows strictly `TEST-BU-NORTH`; `?businessUnitId=<TEST-BU-SOUTH>` -> `403`
- `test_ops_mgr` (`city_manager`, `TEST-NOIDA`): `200`, all rows strictly `TEST-NOIDA`; `?cityId=<TEST-GGN>` -> `403`
- `test_superadmin` (`superadmin`): `200` global access
