# CWP Production Legacy Retirement, Customer Merge Elimination & Permanent Customer Mobile Identity — Implementation Report

**Date:** 2026-12-23  
**Branch:** `main`  
**Environment Executed:** DB-DEV (`ep-weathered-frost-bi6gwflo`, database `neondb`)  
**Production Status:** Untouched / Offline per `AGENTS.md` safety rules (migrations `077` and `078` are ready for owner-authorized production cutover after production preflight)

---

## 1. Executive Summary

Implemented all three authorized workstreams on `main` and verified against DB-DEV (`ep-weathered-frost-bi6gwflo`):
1. **Dead Legacy Subscription Retirement:** Removed 12 dead legacy subscription/sequence/report functions (`saveStaffSequence`, `resetStaffSequence`, `getDailyCleanReports`, `updateDailyCleanReportStatus`, `deleteDailyCleanReport`, `getDailyOperationsSummary`, `assignDailyCleanCustomer`, `unassignDailyCleanCustomer`, `getDailyCleanAssignments`, `assignCustomerService`, `stopCustomerService`, `getStaffSequence`), the legacy `GET /api/staff-sequence` endpoint, unused `staffPortalService`/`seeExecutionService` stubs in `adminService.js`, and all corresponding `securityPolicyService.js` registrations.
2. **Complete Customer Merge Elimination:** Removed `POST /api/v1/crm/customers/merge`, `GET /api/v1/crm/customers/duplicates`, `crmService.mergeCustomers()`, `crmService.detectDuplicateCustomers()`, `crm.customer.merge` from `D17_ROLE_PERMISSIONS`, the "Duplicates & Merge" UI button and dialog in `admin-react/src/modules/CustomersPage.jsx`, and dropped `customers_merged_into_customer_id_fkey` and `public.customers.merged_into_customer_id` via `migrations/077_retire_customer_merge.sql`.
3. **Permanent Customer Mobile Identity:** Created shared `utils/phoneUtils.js` (`normalizeIndianMobile`, `isValidIndianMobile`, `isUniquePhoneViolation`), enforced normalization at every entry point including `db/repositories/customersRepo.js` and `crmService.convertLead()`, fixed `server.js` `POST /api/leads` / `POST /api/public/book` error status propagation, replaced `uq_customers_phone` with permanent `UNIQUE (phone) WHERE (phone IS NOT NULL)` via `migrations/078_permanent_customer_phone_identity.sql`, and mapped PostgreSQL `23505` (`uq_customers_phone`) to controlled HTTP `409 Conflict`.

---

## 2. Exact Legacy Functions & Routes Removed

### Removed from `services/adminService.js` (and `module.exports`)
- `getStaffSequence`
- `saveStaffSequence`
- `resetStaffSequence`
- `computeConsecutiveTimes` (helper exclusively used by `getDailyCleanReports`)
- `getDailyCleanReports`
- `updateDailyCleanReportStatus`
- `deleteDailyCleanReport`
- `getDailyOperationsSummary`
- `assignDailyCleanCustomer`
- `unassignDailyCleanCustomer`
- `getDailyCleanAssignments`
- `assignCustomerService`
- `stopCustomerService`
- Removed unused `staffPortalService` import and `seeExecutionService` stub from `services/adminService.js`.

### Removed from `server.js`
- `GET /api/staff-sequence` route handler
- Stubs and exports: `getStaffSequences`, `saveStaffSequence`, `resetStaffSequence`, `applyStaffSequenceOrder`

### Removed from `services/securityPolicyService.js`
- Action policy registrations for `getDailyCleanReports`, `getStaffSequence`, `getDailyCleanAssignments`, `updateDailyCleanReportStatus`, `assignDailyCleanCustomer`, `unassignDailyCleanCustomer`, `assignCustomerService`, `stopCustomerService`, `deleteDailyCleanReport`, `saveStaffSequence`, `resetStaffSequence`.

---

## 3. Exact Customer Merge Functionality, Permissions & Events Removed

- **Routes (`routes/v1/crmRouter.js`):** Removed `POST /api/v1/crm/customers/merge` and `GET /api/v1/crm/customers/duplicates`.
- **Service (`services/crmService.js`):** Removed `mergeCustomers()`, `detectDuplicateCustomers()`, their exports, new `action: 'merge'` audit log writes, and `crm.customer.merged` outbox event emission.
- **Permissions (`services/orgScopeService.js`):** Removed `'crm.customer.merge'` from `D17_ROLE_PERMISSIONS.superadmin` and `D17_ROLE_PERMISSIONS.business_unit_admin`.
- **Frontend (`admin-react/src/modules/CustomersPage.jsx`):** Removed `canMerge`, `duplicatesOpen`, `dupPhone`, `dupLoading`, `duplicates`, `mergeSourceId`, `mergeTargetId`, `mergeReason`, `mergePreview`, `merging`, `loadDuplicates`, `executeMerge`, `"Duplicates & Merge"` button, and the merge `<Dialog>`.
- **UI Terminology Cleanup:** Updated obsolete `"Active DCC subscriptions"` subtitles to `"Active DCC bookings and contracts"` in `admin-react/src/modules/OperationsPage.jsx` and `admin-react/src/modules/RoutesPage.jsx`.

---

## 4. Database Migrations & Preflight Evidence

### Migrations Created & Applied on DB-DEV (`ep-weathered-frost-bi6gwflo`)
1. `migrations/077_retire_customer_merge.sql` — Drops `customers_merged_into_customer_id_fkey` and `merged_into_customer_id` from `public.customers`.
2. `migrations/078_permanent_customer_phone_identity.sql` — Drops partial `uq_customers_phone` (`WHERE deleted_at IS NULL AND phone IS NOT NULL`) and recreates `uq_customers_phone` permanently (`WHERE phone IS NOT NULL`).

### DB-DEV Preflight Evidence (Prior to Migration)
- `total_rows`: `40`
- `null_phones`: `0`
- `non_canonical_phones`: `0`
- `non_null_merged_into`: `0`
- `DUPLICATE_PHONES_ALL_ROWS`: `[]`

### Post-Migration Verification on DB-DEV
- `information_schema.columns` confirms `merged_into_customer_id` is absent.
- `pg_indexes` confirms `uq_customers_phone` definition is `CREATE UNIQUE INDEX uq_customers_phone ON public.customers USING btree (phone) WHERE (phone IS NOT NULL)`.

---

## 5. Phone Identity Implementation Details

- **`utils/phoneUtils.js`:** Single canonical implementation of `normalizeIndianMobile()`, `isValidIndianMobile()` (`/^[6-9][0-9]{9}$/`), and `isUniquePhoneViolation(err)` (`err.code === '23505'` on `uq_customers_phone`).
- **Repository Boundary (`db/repositories/customersRepo.js`):** `normalizePhoneBoundary()` enforces canonical 10-digit normalization and validation in `createCustomer()`, `updateCustomer()`, and `convertLeadToCustomer()`. `findByPhone(phone, client, { includeDeleted })` normalizes lookup input and supports permanent-identity checks across soft-deleted rows.
- **Service & Router Normalization:** Replaced `normalizePhone10()`/`isValidMobile10()` in `routes/v1/crmRouter.js`, duplicate `normalizeIndianMobile` in `server.js` and `services/adminService.js`, and added strict normalization + duplicate conflict checks in `services/crmService.js` (`convertLead`).
- **PostgreSQL `23505` -> HTTP `409`:** `adminService.saveCustomer()`, `adminService.updateCustomer()`, `adminService.updateLead()`, and `crmService.convertLead()` catch `isUniquePhoneViolation(err)` outside the aborted transaction, inspect the existing identity (`customer`, `lead`, `deleted_customer`, or `deleted_lead`), and return controlled HTTP `409 Conflict` without leaking raw SQL errors.
- **Public Lead Endpoint (`server.js`):** `POST /api/leads` and `POST /api/public/book` now validate using `isValidIndianMobile()`, propagate `saved.statusCode` (`409` on duplicate, `400` on validation), return `201` on creation, and return `500` on unexpected errors (never `200` on failure).

---

## 6. Test & Build Results

- **New Suite (`tests/test_legacy_retirement_and_phone_identity.js`):** `10 passed, 0 failed` on DB-DEV (`ep-weathered-frost-bi6gwflo`), including 5-way concurrent `POST /api/v1/crm/customers` formatting variants yielding `1x 201`, `4x 409`, `0x 500`, and `1` DB row.
- **Phase 2 D-17 RBAC (`tests/test_phase2_d17_rbac.js`):** `10 passed, 0 failed` (verifies `POST /api/v1/crm/customers/merge` returns `404`).
- **Phase 2 Platform Foundation (`tests/test_phase2_platform_foundation.js`):** `12 passed, 0 failed` (verifies `crmService.mergeCustomers` / `detectDuplicateCustomers` / `crm.customer.merge` are absent).
- **Frontend Builds:**
  - `npm run build:admin`: Succeeded (`vite build`, 131 modules, `2.50s`).
  - `npm run build:staff`: Succeeded (`vite build`, 106 modules, `1.04s`).
  - `npm run typecheck:staff`: Succeeded (`0` errors).
- **Core Regression (`npm test`):** Verified against DB-DEV (see final turn output for exact summary).

---

## 7. Preserved Partially Retired & Canonical Modules

- **Preserved:** `services/dccCutoverService.js` (`to_regclass('public.subscriptions')` guard), `services/adminService.js` (`updateCustomer` guarded `hybrid_packages` check), `services/adminPushService.js` (`admin_push_subscriptions`), and all canonical `contracts`, `purchase_snapshots`, `entitlement_accounts`, `entitlement_ledger`, `work_occurrences`, `routes`, `route_stops`, `dcc_daily_jobs`, `service_jobs`, and `contract_staff_assignments` modules.

---

## 8. Git & Deployment Confirmation

- **No `git commit`, `git push`, `git merge`, or Railway deployment was executed.**
- Production database (`.env.prod*`) was **not** accessed or modified.
