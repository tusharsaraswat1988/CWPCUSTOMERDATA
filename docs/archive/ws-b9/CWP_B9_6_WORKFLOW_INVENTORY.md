# CWP WS-B9.6 — Workflow Inventory and Traceability

**Timestamp (`Asia/Kolkata`):** 2026-12-22 17:50 IST  
**Authority:** `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` (v1.2)  
**Scope:** React Admin (`/admin`), Staff PWA (`/staff`), Canonical Backend APIs (`/api/v1/*`)

---

## Summary Classification of the 16 Audited Workflows

| # | Workflow | Status | Classification |
|---|---|---|---|
| 1 | Admin authentication, role & organization scope | Implemented | `PASS` |
| 2 | Customer & vehicle creation, editing & lookup | Implemented | `PASS` |
| 3 | CRM customer search, pagination & global search | Implemented | `PASS WITH LIMITATION` |
| 4 | Booking creation, modification & cancellation | Implemented | `PASS` |
| 5 | Operational calendar, working hours & slot availability | Implemented | `PASS` |
| 6 | Job generation & job lifecycle | Implemented | `PASS` |
| 7 | Route planning, staff assignment & reassignment | Implemented | `PASS` |
| 8 | Staff Today, Jobs & Profile experiences | Implemented | `PASS` |
| 9 | Staff job execution, completion & evidence capture | Implemented | `PASS WITH LIMITATION` |
| 10 | Offline operation, queued mutations, retries & sync | Implemented | `PASS WITH LIMITATION` |
| 11 | Customer payment recording & ledger visibility | Implemented (Remediated in WS-B9.6) | `PASS` |
| 12 | Outstanding receivables & payment reconciliation | Implemented | `PASS WITH LIMITATION` |
| 13 | DCC renewal & entitlement visibility | Implemented | `PASS` |
| 14 | Solar operational workflows | Implemented (Pricing fail-closed pending `D-01`/`D-02`/`D-19`/`D-20`) | `BLOCKED` (Commercial Pricing) / `PASS` (Lifecycle) |
| 15 | Workforce attendance & payroll visibility boundaries | Implemented (Remediated in WS-B9.6) | `PASS` |
| 16 | Reports Hub & exports | Implemented (Remediated in WS-B9.6) | `PASS WITH LIMITATION` |

---

## Detailed Workflow Traceability

### 1. Admin Authentication, Role & Organization Scope
- **Entry Point & Role:** Admin users (`superadmin`, `business_unit_admin`, `city_manager`, `finance_admin`, `supervisor`).
- **Frontend:** `admin-react/src/shell/LoginGate.jsx`, `admin-react/src/lib/authContext.jsx`, `admin-react/src/shell/routeRegistry.js`.
- **Backend API & Service:** `routes/v1/authRouter.js` (`POST /api/v1/auth/admin/login`, `GET /api/v1/auth/session`, `POST /api/v1/auth/admin/logout`, `POST /api/v1/auth/admin/captcha`), `services/authSessionService.js`, `services/adminSecurityService.js`, `services/orgScopeService.js`.
- **Data Access:** `admin_users`, `auth_sessions`, `auth_rate_limits`, `admin_security_events`, `admin_trusted_devices`.
- **Authorization & Scope:** `D17_ROLE_PERMISSIONS` in `services/orgScopeService.js`; `buildActorScope`, `assertPermission`, `assertBusinessUnitAccess`, `assertCityAccess`, `assertZoneAccess`. Cookie auth (`HttpOnly`) + `X-CSRF-Token` (`cwp_csrf`).
- **State & Persistence:** Session stored in `auth_sessions` with 12h TTL; trusted device recognition & rate-limiting.
- **Downstream Consumers:** Every `/admin/*` route and `/api/v1/*` handler.
- **Existing Tests:** `tests/test_b7_b_task3b1_auth_remediation.js`, `tests/test_b8_4_remediation.js`, `tests/test_b9_2_approved_and_fail_closed.js`, `tests/test_b9_5_closure.js`.
- **Limitations:** None.

### 2. Customer & Vehicle Creation, Editing & Lookup
- **Entry Point & Role:** Admin with `crm.customers.read` / `crm.customers.write` / `crm.asset.delete`.
- **Frontend:** `admin-react/src/modules/CustomersPage.jsx`, `CustomerFormDialog.jsx`, `CustomerProfileDrawer.jsx`, `CustomerArchiveDialog.jsx` (`/admin/customers`).
- **Backend API & Service:** `routes/v1/crmRouter.js` (`GET/POST /api/v1/crm/customers`, `PATCH /api/v1/crm/customers/:id`, `POST /api/v1/crm/customers/:id/vehicles`, `POST /api/v1/crm/customers/:id/locations`), `services/crmService.js`.
- **Data Access:** `customers`, `vehicles`, `service_locations`, `solar_installations`.
- **Authorization & Scope:** `assertTargetCustomerScope` and SQL pushdown (`business_unit_id`, `city_id`).
- **Downstream Consumers:** Bookings, Contracts, Finance, Route Planning, Operations.
- **Existing Tests:** `tests/test_b9_3_integrated_rc.js`, `tests/test_b9_5_closure.js`.

### 3. CRM Customer Search, Pagination & Global Search
- **Entry Point & Role:** Admin with `crm.customers.read`.
- **Frontend:** `admin-react/src/modules/CustomersPage.jsx` (`/admin/customers`).
- **Backend API & Service:** `GET /api/v1/crm/customers?page=&limit=&search=&businessUnitId=&cityId=&sortBy=&sortDir=`, `routes/v1/crmRouter.js`, `services/bilingualSearchService.js`.
- **Authorization & Scope:** SQL-level `business_unit_id` and `city_id` pushdown before `LIMIT`/`OFFSET`.
- **Existing Tests:** `tests/test_b9_5_closure.js`, `tests/test_bilingual_search.js`.
- **Limitations:** Local-to-Singapore RTT (`~270 ms` p50) results in ~1.29s p95 in local benchmarks; `FinancePage.jsx` customer dropdown fetches default page (`limit=50`) rather than server-side search.

### 4. Booking Creation, Modification & Cancellation
- **Entry Point & Role:** Admin with `ops.bookings.manage`.
- **Frontend:** `admin-react/src/modules/BookingsPage.jsx` (`/admin/bookings`).
- **Backend API & Service:** `routes/v1/bookingsRouter.js` (`GET /api/v1/bookings`, `POST /api/v1/bookings`, `POST /api/v1/bookings/legacy-create`, `PATCH /api/v1/bookings/:id`, `POST /api/v1/bookings/:id/cancel-and-settle`), `services/unifiedBookingService.js`, `services/bookingLifecycleService.js`, `db/repositories/bookingCalendarPgRepo.js`.
- **Authorization & Scope:** `ops.bookings.manage` + BU/City check on customer/location; client-supplied price/payment overrides stripped/rejected for unauthorized roles.
- **Downstream Consumers:** Command Centre, Operations, Finance (`due_amount`), Route Planning, Staff PWA.
- **Existing Tests:** `tests/test_b9_3_integrated_rc.js`, `tests/test_package_validity_shadowing_qa.js`.

### 5. Operational Calendar, Working Hours & Slot Availability
- **Entry Point & Role:** Admin with `org.read` / `ops.bookings.manage`.
- **Frontend:** `admin-react/src/modules/BookingsPage.jsx` (Calendar & Slots tab).
- **Backend API & Service:** `routes/v1/bookingsRouter.js` (`GET /api/v1/bookings/slots`, `POST /api/v1/bookings/calendar/config`, `POST /api/v1/bookings/calendar/closures`, `POST /api/v1/bookings/slots/reserve`), `services/operationalCalendarService.js`, `services/slotCapacityService.js`.
- **Data Access:** `operating_hours`, `operational_closures`, `slot_reservations`.
- **Existing Tests:** `tests/test_b9_3_integrated_rc.js`.

### 6. Job Generation & Job Lifecycle
- **Entry Point & Role:** Admin (`ops.bookings.manage`, `ops.work.verify`) and System Cron (`dcc_startup_catchup`, `auto_verify_expired_jobs`).
- **Frontend:** `admin-react/src/modules/OperationsPage.jsx` (`/admin/operations`), `BookingsPage.jsx`.
- **Backend API & Service:** `routes/v1/bookingsRouter.js` (`/special-jobs`, `/service-jobs`, `/:id/visits/schedule`, `/special-jobs/:id/assign`, `/start`, `/complete`, `/verify`, `/fail`), `routes/v1/opsRouter.js` (`/dcc/reports`, `/dcc/ensure-today`), `services/jobRunnerService.js`, `services/specialJobsService.js`, `services/dccExecutionService.js`.
- **Data Access:** `service_jobs`, `dcc_daily_jobs`, `work_occurrences`, `booking_consumables`.
- **State Transitions:** `scheduled` -> `assigned` -> `in_progress` -> `completed` -> `verified` (or `failed`/`cancelled`); DCC: `auto_generated` -> `completed` / `car_not_available` / `customer_skipped` / `missed`.

### 7. Route Planning, Staff Assignment & Reassignment
- **Entry Point & Role:** Admin (`ops.routes.manage`, `workforce.operations.assign`, `workforce.operations.substitute`).
- **Frontend:** `admin-react/src/modules/RoutesPage.jsx` (`/admin/routes`), `OperationsPage.jsx`, `WorkforceOpsPanel.jsx`.
- **Backend API & Service:** `routes/v1/opsRouter.js` (`/routes`, `/routes/:id/stops`, `/routes/:id/stops/reorder`, `/temp-covers`), `routes/v1/workforceRouter.js` (`/assignments`, `/substitutions`), `services/routeService.js`, `services/staffOperationsService.js`.
- **Data Access:** `routes`, `route_stops`, `route_temp_assignments`, `work_occurrences`.

### 8. Staff Today, Jobs & Profile Experiences
- **Entry Point & Role:** Staff (`cleaner`).
- **Frontend:** `staff-react/src/modules/TodayPage.jsx` (`/staff/today`), `JobsPage.jsx` (`/staff/jobs`), `AttendancePage.jsx` (`/staff/attendance`), `ProfilePage.jsx` (`/staff/profile`).
- **Backend API & Service:** `routes/v1/workforceRouter.js` (`/me/today`, `/me/roster`, `/me/attendance`, `/me/assignments`, `/me/history`, `/me/geofence-status`, `/me/solar-visits`), `services/staffPortalService.js`, `services/staffAttendanceService.js`.
- **Authorization & Scope:** `ops.attendance.self`, `workforce.operations.self`, strict `staffId` self-scope; zero payroll/salary exposure (`D-18`).

### 9. Staff Job Execution, Completion & Evidence Capture
- **Entry Point & Role:** Staff (`cleaner`).
- **Frontend:** `staff-react/src/modules/JobsPage.jsx`, `StaffSolarVisitsPanel.jsx`.
- **Backend API & Service:** `POST /api/v1/workforce/me/dcc-completions`, `POST /api/v1/bookings/special-jobs/:id/start|complete|fail`, `POST /api/v1/workforce/me/solar-visits/:id/complete|outcome`, `services/dccExecutionService.js`, `services/specialJobsService.js`, `services/solarContractLifecycleService.js`, `services/mediaUploadService.js`.
- **Limitations:** `StaffSolarVisitsPanel.jsx` operates online-only without offline queue fallback (`executeOrQueue`) or client-generated `idempotencyKey`.

### 10. Offline Operation, Queued Mutations, Retries & Synchronization
- **Entry Point & Role:** Staff (`cleaner`) in Staff PWA.
- **Frontend:** `staff-react/src/lib/offlineStore.js` (IndexedDB `cwp_staff_react_offline_v1`), `staff-react/src/lib/syncEngine.jsx`, `staff-react/src/hooks/useStaffRoster.js`.
- **Backend API & Service:** `POST /api/v1/workforce/me/sync-completions`, `services/offlineSyncService.js`.
- **State & Persistence:** `authorizedRoster` and `syncQueue` preserved across reloads, logout, and SW updates; `clientMutationId` idempotency prevents duplicate business records.
- **Limitations:** Solar visit completions (`StaffSolarVisitsPanel.jsx`) and leave/fuel requests are online-only; `AttendancePage.jsx` online punch does not forward `clientMutationId` to `onlineExecutor` (only queued replay attaches it).

### 11. Customer Payment Recording & Ledger Visibility
- **Entry Point & Role:** Admin (`finance.payment.record`, `finance.ar.view`).
- **Frontend:** `admin-react/src/modules/FinancePage.jsx` (`/admin/finance`).
- **Backend API & Service:** `routes/v1/financeRouter.js` (`POST /api/v1/finance/payments`, `POST /api/v1/finance/payments/:id/verify`, `POST /api/v1/finance/payments/:id/allocate`, `GET /api/v1/finance/ledger`), `db/repositories/financeGstPgRepo.js`, `services/financialLedgerService.js`.
- **Remediated in WS-B9.6:** Fixed `verify` endpoint ignoring `body.decision: 'reject'`, fixed `referenceNo`/`referenceNumber` mismatch, added `idempotencyKey` on `FinancePage` payment recording, added BU scope filter on `GET /payments/pending`, and expanded React Query cache invalidations.

### 12. Outstanding Receivables & Payment Reconciliation
- **Entry Point & Role:** Admin (`finance.ar.view`, `finance.allocation.reverse`).
- **Frontend:** `admin-react/src/modules/FinancePage.jsx`.
- **Backend API & Service:** `GET /api/v1/finance/receivables`, `GET /api/v1/finance/customers/:id/dues`, `GET /api/v1/finance/reconcile`, `POST /api/v1/finance/allocations/:id/reverse`, `services/reconciliationService.js`, `services/paymentAllocationIntegrity.js`.
- **Limitations:** Refund approval (`D-13`) and GST tax invoice issuance (`D-12`) remain fail-closed pending owner policy decisions.

### 13. DCC Renewal & Entitlement Visibility
- **Entry Point & Role:** Admin (`ops.contracts.read`, `ops.contracts.manage`).
- **Frontend:** `admin-react/src/modules/ContractsPage.jsx` (`/admin/contracts`).
- **Backend API & Service:** `routes/v1/contractsRouter.js` (`/admin/renewals/runs`, `/dcc`, `/dcc/:id/renew`), `services/dccRenewalService.js`, `services/dccEntitlementService.js`.
- **Data Access:** `contracts`, `contract_renewal_runs`, `entitlement_accounts`, `entitlement_ledger_entries`.

### 14. Solar Operational Workflows
- **Entry Point & Role:** Admin (`ops.contracts.read`, `ops.contracts.manage`) & Staff (`cleaner`).
- **Frontend:** `admin-react/src/modules/SolarContractsVisitsTab.jsx`, `SolarPriceBookPanel.jsx`, `staff-react/src/modules/StaffSolarVisitsPanel.jsx`.
- **Backend API & Service:** `routes/v1/contractsRouter.js`, `routes/v1/workforceRouter.js` (`/me/solar-visits`), `services/solarContractLifecycleService.js`, `services/solarAmcService.js`.
- **Limitations:** Commercial quote/pricing generation remains `BLOCKED` (fail-closed `400 SOLAR_TIERS_MISSING`) until owner approves `D-01`/`D-02`/`D-19`/`D-20`.

### 15. Workforce Attendance & Payroll Visibility Boundaries
- **Entry Point & Role:** Admin (`workforce.staff.read`, `workforce.payroll.view`, `workforce.payroll.calculate`, `workforce.payroll.approve`, `workforce.payroll.finalize`, `workforce.payroll.settle`) & Staff (`ops.attendance.self`).
- **Frontend:** `admin-react/src/modules/StaffPage.jsx`, `PayrollPage.jsx`, `staff-react/src/modules/AttendancePage.jsx`.
- **Backend API & Service:** `routes/v1/workforceRouter.js`, `routes/v1/payrollRouter.js`, `db/repositories/workforcePayrollPgRepo.js`, `services/payrollEngineService.js`.
- **Remediated in WS-B9.6:** Enforced BU/City scope across `payrollRouter` (`/fuel-claims`, `/runs/:id/*`) and `workforceRouter` (`/staff/:id/unlock`, `/staff/:id/history`, `/weekly-off-substitutions`, `/training-sessions-v2`).

### 16. Reports Hub & Exports
- **Entry Point & Role:** Admin with any of the 7 category permissions.
- **Frontend:** `admin-react/src/modules/ReportsPage.jsx` (`/admin/reports`).
- **Backend APIs:** Canonical `/api/v1/*` endpoints (`crm/customers`, `crm/leads`, `bookings`, `bookings/special-jobs`, `ops/dcc/reports`, `contracts`, `contracts/solar/visits`, `workforce/attendance`, `workforce/staff`, `finance/payments`, `finance/invoices`, `finance/receivables`, `payroll/runs`).
- **Remediated in WS-B9.6:** Fixed `reference_no` accessor in `finance_payments` report column.
- **Limitations:** Exports are client-side CSV from row-capped (`200`–`500`) canonical endpoints; no multi-page streaming `/api/v1/reports/export` backend endpoint exists yet. Row limits are explicitly disclosed in the UI (`rowLimitNote`).
