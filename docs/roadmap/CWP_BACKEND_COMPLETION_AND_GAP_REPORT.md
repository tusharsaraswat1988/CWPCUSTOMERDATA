# CWP Backend Completion & Gap Report

**Document ID:** `CWP_BACKEND_COMPLETION_AND_GAP_REPORT`  
**Date (`Asia/Kolkata`):** `2026-12-16 15:40 +05:30`  
**Scope:** `server.js`, `routes/v1/*`, `services/*`, `db/repositories/*`, `migrations/*`

---

## 1. Backend Inventory Summary

- **Entry Point:** `server.js` (11,260 lines) — native Node HTTP server handling static portals (`/admin/react`, `/staff/react`, `/admin`, `/staff`), `/health`/`/healthz`/`/ping`, `POST /api` action dispatcher, and `/api/v1/*` modular router (`routes/v1/router.js`).
- **Modular `/api/v1/*` Routers (`11` domain routers):** `authRouter.js`, `orgRouter.js`, `crmRouter.js`, `catalogueRouter.js`, `bookingsRouter.js`, `contractsRouter.js`, `financeRouter.js`, `workforceRouter.js`, `payrollRouter.js`, `commandCentreRouter.js`, plus `apiResponse.js`.
- **Track B1 PostgreSQL Adapters (`5` files, `052`–`056`):** `catalogueEntitlementsPgRepo.js`, `bookingCalendarPgRepo.js`, `contractsPgRepo.js`, `financeGstPgRepo.js`, `workforcePayrollPgRepo.js` — implemented and mock-tested (`6/6 PASS`), awaiting live DB execution of `049`–`056` to wire into services.

---

## 2. Verified Gaps & Defects Found During Live Local Testing

1. **In-Memory Engines for Phases 3–7 (`/api/v1/*`):**
   - `catalogueService.js`, `pricingService.js`, `entitlementService.js`, `unifiedBookingService.js`, `operationalCalendarService.js`, `slotCapacityService.js`, `contractService.js`, `dccRecurrenceService.js`, `dccContractService.js`, `solarAmcService.js`, `financialLedgerService.js`, `gstInvoiceService.js`, `receivablesService.js`, `reconciliationService.js`, `workforceMasterService.js`, `attendanceShiftService.js`, `compensationService.js`, `payrollEngineService.js` all default to `createInMemory*Store()` until Migrations `052`–`056` are executed.
2. **PostgreSQL-Required `POST /api` & `/api/v1/*` Failures in DB-Less Local Mode:**
   - `POST /api` (`adminGetStaffAttendance`, `getAllRoutes`, `getAuditLogs`) -> `500`/`400` (`DATABASE_URL is not set in environment`).
   - `POST /api` (`getFinanceBootstrap`, `getPayments`) -> `403 Forbidden: Business unit access denied` because `db/repositories/paymentsRepo.js:160` requires a UUID `adminId` and queries `public.user_business_unit_access`.
   - `GET /api/v1/org/business-units` and `GET /api/v1/org/cities` -> `500` when `DATABASE_URL` is unset.
   - `GET /api/v1/workforce/me/today` -> `403` when called by Staff PWA (`staff/react`) in local cookie mode without `050`/`056` DB context.
   - `GET /api/v1/crm/customers`, `GET /api/v1/crm/leads`, `GET /api/v1/bookings` -> `404 ROUTE_NOT_FOUND` (CRUD is currently served via `POST /api` actions; `/api/v1/crm` and `/api/v1/bookings` expose specific sub-routes).
3. **Completed Offline in Completion Sprint (`WP-01` & `WP-02`):**
   - **Fuel Allowance Engine (`D-10`), Proration & Incentive Tiers (`WP-01`):** Implemented in `compensationService.js`, `payrollEngineService.js`, and `payrollRouter.js` (`test_wp01_payroll_fuel_proration_incentives.js` 4/4 PASS). No fictional `D-10` defaults invented; missing policy rates fail closed (`FUEL_RATE_NOT_CONFIGURED`).
   - **Staff `/api/v1/workforce/me/today` Auth Fix (`WP-02`):** Fixed `orgScopeService.buildActorScope` staff role normalization and `workforceRouter.js` self-scope `staffId` enforcement (`test_wp02_staff_me_today_auth.js` 7/7 PASS; live browser `200 OK`).
   - **Local `local_data.json` Staff Seed:** `local_data.json` ships with `staffList: []`; local Staff PWA login requires creating a staff member via Admin (`saveStaffMember`) in an isolated `DATA_FILE`.
4. **Legacy Coexistence & Cleanup Pending (`Phase 11`):**
   - `server.js` still retains `local_data.json` / `appState` fallback (`R-10`).
   - `staffAuthRepo.js` still writes `NULL` to `display_pin` (`OPS-P1C-PIN`).
   - `public/js/staff-portal.js` (legacy `/staff`) still uses `localStorage`/`sessionStorage` Bearer tokens (`UX-SEC-01`).
