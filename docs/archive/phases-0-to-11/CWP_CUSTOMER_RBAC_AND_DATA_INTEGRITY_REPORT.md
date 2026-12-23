# CWP Customer Management — D-17 RBAC & Data Integrity Report

**Project:** CWP Customer Data App  
**Date:** 2026-12-16  

## Status Legend
- **Implemented:** Server-side RBAC, BU/City scope checks, and transaction/ledger integrity controls added.
- **Tested against isolated PostgreSQL:** Verified in `tests/test_customer_crud_pg_rbac.js` against `cwp_customer_test_db` (PostgreSQL 17.10, migrations `001`–`058`) and `tests/test_customer_crud_browser_e2e.js`.
- **Verified in production:** Not executed on production.

---

## 1. D-17 Role & Permission Matrix Verification

| Role | `crm.customers.read` | `crm.customers.write` | `crm.asset.delete` | `finance.ar.view` | Scope Boundary | Isolated PG Verification Result |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `superadmin` | Allowed | Allowed | Allowed | Allowed | `global` | Passed (CRUD, cross-BU read, SEE/Contracts/Finance/Archive) |
| `business_unit_admin` | Allowed | Allowed | Allowed | Denied (`403`) | `bu` | Passed (BU-A allowed; BU-B `403`; Finance summary `403`) |
| `city_manager` | Allowed | Allowed | Allowed | Denied (`403`) | `city` | Passed (City-A1 allowed; City-A2 `403`) |
| `finance_admin` | Allowed | Denied (`403`) | Denied (`403`) | Allowed | `bu` | Passed (BU-A customer & finance `200`; BU-B `403`; write/delete `403`) |
| `supervisor` | Denied (`403`) | Denied (`403`) | Denied (`403`) | Denied (`403`) | `zone_team_route` | Passed (all customer APIs `403`; UI shows Access Restricted) |
| `team_leader` (alias -> `supervisor`) | Denied (`403`) | Denied (`403`) | Denied (`403`) | Denied (`403`) | `zone_team_route` | Passed (all customer APIs `403`) |
| `field_staff` (alias -> `cleaner`) | Denied (`403`) | Denied (`403`) | Denied (`403`) | Denied (`403`) | `assigned_work` | Passed (all customer APIs `403`) |

---

## 2. Security & Scope Findings Remediated

### Finding 1 (Critical): Missing D-17 permission & BU/City enforcement on `POST /api` customer/asset handlers
- **Evidence:** Before remediation, `services/securityPolicyService.js` registered `getAllCustomers`, `lookupPhoneMatch`, `getCustomerServiceJobs`, `saveCustomer`, `updateCustomer`, `deleteCustomer`, `saveCustomerLocation`, `deleteCustomerLocation`, `saveVehicle`, `deleteVehicle`, `saveSolarInstallation`, `deleteSolarInstallation` without `requiredPermissions`. In `server.js`, `getAllCustomers` returned all records unfiltered and `saveCustomerLocation`/`saveVehicle`/`saveSolarInstallation`/deletes lacked customer BU/city scope verification.
- **Business Impact:** Any admin session regardless of D-17 role or BU assignment could list, read, mutate, or delete customers and assets across Business Units and Cities.
- **Root Cause:** `securityPolicyService.js` Stage 10.2 scoped `getCustomerProfile` and `getCustomerTimeline` but left the remaining customer and asset actions untagged; `server.js` lacked a shared `enforceCustomerAdminAction` helper.
- **Fix (Implemented & Tested against isolated PostgreSQL):**
  - Tagged all read (`crm.customers.read`), write (`crm.customers.write`), and delete/archive (`crm.asset.delete`) customer/location/asset actions in `services/securityPolicyService.js`.
  - Added `enforceCustomerAdminAction` in `server.js` using `resolvePostApiAdminScope` + `orgScopeService.evaluatePermission` + fail-closed `isRecordOutsideAdminScope` checks against target customer records.
  - Filtered `getAllCustomers` responses via `filterRecordsByAdminScope` plus fail-closed BU/City presence checks for non-superadmins.
  - Enforced customer BU/City scope checks on `getAuditLogs` (when `entityType === 'customer'`), `GET /api/v1/catalogue/entitlements/customer/:customerId`, `GET /api/v1/catalogue/entitlements/:accountId/ledger`, `GET /api/v1/contracts?customerId=...`, and `GET /api/v1/finance/customer/:customerId/summary`.
- **Verification:** Passed `tests/test_customer_crud_pg_rbac.js` Suite E (all 7 roles + cross-BU + cross-city assertions) and `tests/test_hardening_qa.js` (20/20).

### Finding 2 (High): Free-form `agreedPrice` bypass & accidental side-effects on Customer CRUD
- **Evidence:** Legacy `CustomersPage.jsx` allowed `agreedPrice` input and `saveCustomer` could create bookings/jobs/assignments when service fields were supplied.
- **Business Impact:** Bypassed canonical catalogue pricing, purchase snapshots, and Assign Booking ownership.
- **Fix (Implemented & Tested against isolated PostgreSQL):**
  - `saveCustomer` and `updateCustomer` in `services/adminService.js` reject `agreedPrice` with `400 CLIENT_PRICE_REJECTED`.
  - Profile creation (`profileOnly: true`) creates zero rows in `bookings`, `service_jobs`, `dcc_daily_jobs`, `route_stops`, `purchase_snapshots`, `entitlement_accounts`, `payments`, or `invoices`.
  - Confirmed GST tax invoice issuance continues to fail closed (`409 TAX_POLICY_INCOMPLETE`) when `gst_tax_policies` is not configured.
- **Verification:** Verified by direct SQL row-count assertions before and after Customer Create/Edit in `tests/test_customer_crud_pg_rbac.js` Suites A, B, and C.

### Finding 3 (High): Partial update safety & server restart persistence
- **Evidence:** Partial updates must preserve omitted fields (`email`, `notes`, `customer_code`, `created_at`, linked vehicles, locations, bookings, contracts, finance, audit logs).
- **Fix (Implemented & Tested against isolated PostgreSQL):**
  - `updateCustomer` builds a strict `corePatch` containing only explicitly supplied fields; `profileOnly: true` returns immediately after updating `customers` and writing an `audit_logs` diff without touching vehicles or locations.
- **Verification:** Verified before and after full `server.js` restart in `tests/test_customer_crud_pg_rbac.js` Suites B & F.
