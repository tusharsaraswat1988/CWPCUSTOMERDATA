# CWP Customer CRUD & Profile Redevelopment — Implementation Report

**Project:** CWP Customer Data App  
**Active Route:** `/admin/customers` (`public/admin-react/index.html` built from `admin-react/src/`)  
**Date:** 2026-12-16  

## Status Legend
- **Implemented:** Code written and built in workspace (`admin-react/src/`, `server.js`, `services/`, `db/repositories/`, `routes/v1/`).
- **Tested locally:** Verified via `npm test` (19 suites), `npm run build:admin`, and `tests/test_phase8_browser_e2e.js`.
- **Tested against isolated PostgreSQL:** Verified against local PostgreSQL 17.10 (`cwp_customer_test_db` with migrations `001`–`058`) via `tests/test_customer_crud_pg_rbac.js` and `tests/test_customer_crud_browser_e2e.js`.
- **Verified in production:** Not performed (production DB, Neon, Railway, and Google Sheets remain untouched per change control).

---

## 1. Summary of Findings & Fixes

### Finding 1 (Critical): Legacy Add Customer form violated CWP domain ownership & corrupted multi-vehicle edits
- **Evidence:** Previous `admin-react/src/modules/CustomersPage.jsx` (`EMPTY_FORM`) bundled Customer Identity with `serviceCategory`, `packageType`, `agreedPrice`, `status`, `staffId`, `route`, `vehicleNo`, `carMake`, and `carModel`. Editing multi-vehicle customers sent a 1-element `vehicles` array to `updateCustomer`, risking deactivation of vehicles #2+.
- **Business Impact:** Customer creation silently initialized service state/agreed prices outside SEE & Assign Booking; Edit Customer was missing/unsafe; multi-vehicle/multi-location customers could lose assets on edit.
- **Root Cause:** React Admin Customer page was ported from an early sheet-era form instead of the canonical PostgreSQL schema (`001`–`058`) and D-17/SEE/Assign Booking boundaries.
- **Fix (Implemented & Tested against isolated PostgreSQL):**
  - Replaced legacy form with modular M3 components:
    - [CustomerFormDialog.jsx](file:///e:/CWP%20DATA%20APP/cwp%20customer%20data%20app/admin-react/src/modules/CustomerFormDialog.jsx)
    - [CustomerProfileDrawer.jsx](file:///e:/CWP%20DATA%20APP/cwp%20customer%20data%20app/admin-react/src/modules/CustomerProfileDrawer.jsx)
    - [CustomerArchiveDialog.jsx](file:///e:/CWP%20DATA%20APP/cwp%20customer%20data%20app/admin-react/src/modules/CustomerArchiveDialog.jsx)
    - [CustomersPage.jsx](file:///e:/CWP%20DATA%20APP/cwp%20customer%20data%20app/admin-react/src/modules/CustomersPage.jsx)
  - `CustomerFormDialog.jsx` sends `profileOnly: true` and removes `serviceCategory`, `packageType`, `agreedPrice`, `staffId`, and `route`. Supports Customer Identity, BU/City/Zone scope, Primary + additional Service Locations, Notes, and optional 0..N Initial Vehicles.
  - `services/adminService.js` (`saveCustomer` & `updateCustomer`) rejects `agreedPrice` with HTTP `400 CLIENT_PRICE_REJECTED` when `profileOnly` or non-legacy profile mutation is invoked, stops auto-creating `bookings`/`service_jobs`/staff assignments on customer creation (`hasService: false`), and enforces strict partial updates (`corePatch`) preserving omitted fields, `id`, `customer_code`, `created_at`, bookings, payments, contracts, entitlements, and audit history.
- **Verification:** Passed `tests/test_customer_crud_pg_rbac.js` (Suites A & B) and `tests/test_customer_crud_browser_e2e.js` (Steps 1–8).

### Finding 2 (High): Customer Profile lacked 360° tabs and Asset/Location CRUD
- **Evidence:** Previous `CustomersPage.jsx` drawer had read-only vehicle display, no multi-location management, no solar installation CRUD, no SEE entitlements/ledger view, no Contracts & AMC view, no Finance summary tab, and no Audit log tab.
- **Fix (Implemented & Tested against isolated PostgreSQL):**
  - Built 8-tab `CustomerProfileDrawer.jsx`:
    1. **Overview:** Identity, BU/City/Zone, primary location, asset/contract/booking counters, navigation links to `/pricing` and `/bookings`.
    2. **Assets:** Add/Edit/Guarded Delete for Vehicles (`saveVehicle`, `deleteVehicle`) and Solar Installations (`saveSolarInstallation`, `deleteSolarInstallation`).
    3. **Locations:** Multi-address Add/Edit/Set Primary/Guarded Delete (`saveCustomerLocation`, `deleteCustomerLocation`).
    4. **Packages & Entitlements:** Wired to `GET /api/v1/catalogue/entitlements/customer/:customerId` & `GET /api/v1/catalogue/entitlements/:accountId/ledger` (`routes/v1/catalogueRouter.js`), displaying canonical SEE accounts, remaining quantities, `booking_consumables`, and immutable ledger modal.
    5. **Contracts & AMC:** Wired to `GET /api/v1/contracts?customerId=...` (`routes/v1/contractsRouter.js` + `db/repositories/contractsPgRepo.js`).
    6. **Service History (Read-Only):** Displays `bookings` and `serviceJobs` with explicit read-only banner and link to `/bookings` (Assign Booking). Zero booking create/edit/dispatch controls.
    7. **Financial Overview (`finance.ar.view` gated):** Wired to `GET /api/v1/finance/customer/:customerId/summary` (`routes/v1/financeRouter.js`), rendering server-computed totals for confirmed payments, pending verification, total invoiced, and outstanding receivables without frontend calculation.
    8. **Activity & Audit:** Displays `getAuditLogs` (`entityType: 'customer'`) including profile, location, vehicle, solar, and lifecycle mutations.
- **Verification:** Passed `tests/test_customer_crud_pg_rbac.js` (Suites B & C) and `tests/test_customer_crud_browser_e2e.js` (Steps 4–10).

### Finding 3 (High): Repository & API schema alignment gaps
- **Evidence:**
  - `db/repositories/customersRepo.js` omitted `business_unit_id`, `city_id`, `zone_id` (050) and referenced optional `alt_phone`/`car_make`/`car_color` without checking schema existence.
  - `db/repositories/serviceLocationsRepo.js` omitted `city_id` and `zone_id` (050).
  - `server.js` `saveSolarInstallation` passed `capacityKw` instead of `kwLoad`, dropping `kw_load` on create.
  - `db/index.js` & `migrations/migrate.js` forced TLS on `localhost`/`127.0.0.1`/`::1`.
  - `routes/v1/catalogueRouter.js` only queried in-memory `ent` store instead of PostgreSQL (`usePg`).
- **Fix (Implemented & Tested against isolated PostgreSQL):**
  - Added cached `information_schema.columns` introspection in `customersRepo.js` and `serviceLocationsRepo.js` and persisted `business_unit_id`, `city_id`, `zone_id`.
  - Fixed `kwLoad` handling in `server.js` and `solarInstallationsRepo.js`.
  - Added PostgreSQL `usePg` handlers for `/api/v1/catalogue/entitlements/customer/:customerId`, `/api/v1/catalogue/entitlements/:accountId/ledger`, and `/api/v1/finance/customer/:customerId/summary`.
  - Added `setCustomerActiveStatus` and guarded `archiveCustomer` in `server.js` and `services/adminService.js`.
- **Verification:** Passed `node --check` on all edited backend files, `npm run build:admin`, `tests/test_customer_crud_pg_rbac.js`, and `tests/test_customer_crud_browser_e2e.js`.

### Finding 4 (Medium): Hard delete vs Safe Lifecycle / Archive
- **Evidence:** `deleteCustomer` previously served as the only removal path without a dedicated status toggle or UI lifecycle workflow.
- **Fix (Implemented & Tested against isolated PostgreSQL):**
  - Implemented `CustomerArchiveDialog.jsx` supporting reversible `setCustomerActiveStatus` (`crm.customers.write`) and guarded `archiveCustomer` (`crm.asset.delete`), which checks active `bookings`, open `service_jobs`, active `contracts`, and unconsumed active `entitlement_accounts` inside a transaction and returns `409 CUSTOMER_HAS_ACTIVE_OBLIGATIONS` when blockers exist. Hard delete is not exposed.
- **Verification:** Passed `tests/test_customer_crud_pg_rbac.js` (Suite D).
