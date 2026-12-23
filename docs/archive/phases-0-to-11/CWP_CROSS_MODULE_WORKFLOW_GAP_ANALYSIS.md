# CWP Cross-Module Workflow Gap Analysis

**Audit Date (`Asia/Kolkata`):** `2026-12-17`  
**Scope:** End-to-end dependency trace across all 17 critical CWP business workflows, comparing triggers, roles, UI entry points, API routes, DB tables, validation, audit events, retry/idempotency, and broken links.

---

## Workflow Status Summary

| # | Cross-Module Workflow | Status | Primary Broken / Missing Link |
|---|---|---|---|
| 1 | Lead → Customer | `PARTIAL` | `LeadsPage` missing D-17 RBAC (`crm.leads.convert`), multi-asset/quote conversion, & `'converted'` stage (`GAP-001, GAP-030`) |
| 2 | Customer → Asset | `VERIFIED COMPLETE` | `CustomerProfileDrawer` + `vehicles`/`solar_installations` CRUD works cleanly (`8a8949f`) |
| 3 | Service → Package → Pricing | `BROKEN / LEGACY` | `CataloguePage` & `PricingPackagesPage` use legacy `POST /api`; Quote Simulator crashes (`GAP-003`); `savePackage` mutates active bookings (`GAP-002`) |
| 4 | Package Purchase → Payment → Entitlement | `BROKEN / SPLIT` | `createBooking` never creates `purchase_snapshots`/`entitlement_accounts`; `/api/v1/catalogue/entitlements/issue` is in-memory only (`GAP-008`) |
| 5 | Customer → Booking | `PARTIAL` | `BookingsPage` & `server.js:9241` force compulsory DCC staff assignment (`GAP-021`); 15-min slot locks & closures not wired (`GAP-017`) |
| 6 | Booking → Staff Assignment | `PARTIAL` | Non-DCC assignment works (`assignSpecialJob`), but DCC route placement/sequencing UI is missing (`GAP-016`) |
| 7 | Staff Assignment → Job Execution | `PARTIAL` | Staff PWA works for basic flow, but lacks dynamic SEE checklists, offline job start, and live telemetry (`GAP-022, GAP-029`) |
| 8 | Job Execution → Evidence → Verification | `PARTIAL` | Staff proof + Admin verification works (`verifySpecialJob`), but Admin manual override UI is missing (`GAP-012`) & DCC override has no `audit_logs` (`GAP-007`) |
| 9 | Job Execution → Entitlement Consumption | `SPLIT` | `completeSpecialJob` updates `booking_consumables` + `bookings.remaining_count`, NOT `entitlement_accounts` / `entitlement_ledger` (`GAP-008`) |
| 10 | Job Completion → Billing | `DISCONNECTED` | Completing a job or contract does NOT trigger `billingIntegrationService.billContract` or `invoices` creation in PG (`GAP-005, GAP-025`) |
| 11 | Staff Check-in → Attendance | `BROKEN IN ADMIN UI` | Staff check-in writes `staff_attendance_logs`, but Admin `StaffPage.jsx` reads `d?.records` instead of `d?.logs` so Admin sees 0 records (`GAP-011`) |
| 12 | Attendance + Work → Payroll | `BROKEN / INCOMPLETE` | `staff_attendance_logs` (`045`) not wired to `payrollRouter` PG runs (`calculate` is in-memory only, `GAP-004`); D-10 fuel & proration `Not Integrated` (`GAP-019`) |
| 13 | DCC Contract → Recurring Job Generation | `LEGACY / PARTIAL` | `generateDccDailyJobs` reads `bookings` + `routes` (`001–048`), NOT `contracts` (`054`) or `operational_closures` (`053`); carry-forward obligations unlinked (`GAP-018`) |
| 14 | Solar AMC → Scheduled Inspection | `BACKEND ONLY / PARTIAL` | `contracts` & `solar_inspection_records` (`054`) have no UI in `ContractsPage.jsx` (`not_integrated` tab is static cards, `GAP-018`) |
| 15 | Payment → Allocation → Ledger → Receivable | `PARTIAL` | Manual record/verify/allocate via `POST /api` works (`paymentService.js`), but `verify`/`allocate` lack D-17 RBAC (`GAP-001`), `reverse` in `/api/v1/finance` lacks `usePg` (`GAP-005`), and UI uses raw UUIDs (`GAP-034`) |
| 16 | Contract → Renewal → Customer Notification | `BROKEN / DEFERRED` | `/api/v1/contracts/:id/renew` lacks `usePg` (`GAP-018`); `ContractsPage` has no Renew action; customer messaging deferred (`D-14`) |
| 17 | Exception → Admin Alert → Resolution | `PARTIAL` | Command Centre surfaces PG alerts, but Admin real-time notification drawer, sound, Web Push & voice alerts are missing (`GAP-023`) |

---

## 2. Detailed Cross-Module Dependency Trace

### Workflow 1: Lead → Customer
- **Trigger:** Operator clicks `Convert` in `LeadsPage.jsx` (`convertLead`).
- **Responsible Role:** `crm.leads.convert` (`superadmin`, `business_unit_admin`, `city_manager`).
- **Frontend:** `admin-react/src/modules/LeadsPage.jsx:136-144`.
- **API & DB:** `POST /api` `convertLead` -> `server.js` -> `public.customers` (`is_lead = FALSE`), `vehicles`/`solar_installations`, `audit_logs`. Also `/api/v1/crm/leads/:id/convert` exists (`crmRouter.js`).
- **Broken Links:**
  1. `securityPolicyService.js:264` does NOT require `crm.leads.convert` on `POST /api` `convertLead` (`GAP-001`).
  2. `LeadsPage.jsx` does not gate actions by `hasPermission`, has no `'converted'` filter option, and does not open the guided Customer 360/Booking flow after conversion (`GAP-030`).

### Workflow 2: Customer → Asset
- **Trigger:** Operator creates customer or adds Vehicle / Solar Site in Customer 360 Drawer.
- **Responsible Role:** `crm.customers.write` (`superadmin`, `business_unit_admin`, `city_manager`).
- **Frontend:** `CustomerFormDialog.jsx` (`profileOnly: true`), `CustomerProfileDrawer.jsx` (`Assets` & `Locations` tabs).
- **API & DB:** `POST /api` (`saveCustomer`, `saveVehicle`, `saveSolarInstallation`, `saveCustomerLocation`) -> `customers`, `customer_service_locations`, `vehicles`, `solar_installations`, `audit_logs`.
- **Status:** Verified locally against PG (`test_customer_crud_pg_rbac.js`), pending live prod verification. Directory display still leaks phone-embedded `customer_code` & `Default` city (`GAP-027`).

### Workflow 3: Service → Package → Pricing
- **Trigger:** Admin creates/edits Service, Add-on, Package, or simulates Quote.
- **Responsible Role:** `ops.bookings.manage` (publish requires `superadmin` or `business_unit_admin` in `/api/v1/catalogue/*`).
- **Frontend:** `CataloguePage.jsx`, `PricingPackagesPage.jsx`.
- **API & DB:** `POST /api` (`catalogRepo.js`) -> `services`, `packages`, `package_items`, `addons`; Quote Simulator -> `POST /api/v1/catalogue/pricing/quote`.
- **Broken Links:**
  1. `PricingPackagesPage.jsx:225-229` sends `packages.id` + `unitPrice` to `/api/v1/catalogue/pricing/quote`, which looks up empty in-memory `cat.store.packageVersions` and throws `400 CLIENT_PRICE_REJECTED` (`GAP-003`).
  2. `catalogRepo.js:292-331` mutates active `booking_consumables` & `bookings` when editing a package (`GAP-002`).
  3. `CataloguePage.jsx` bypasses `service_versions`/`addon_versions` (`052`) and hard-deletes via `catalogRepo` (`GAP-006, GAP-013, GAP-014`).

### Workflow 4: Package Purchase → Payment → Entitlement
- **Trigger:** Customer buys a package / booking created + payment recorded.
- **Frontend:** `BookingsPage.jsx` (`New Booking`), `FinancePage.jsx` (`Record Manual Payment`).
- **API & DB:** `POST /api` `createBooking` -> `public.bookings`, `public.booking_consumables`.
- **Broken Links:**
  1. `createBooking` does NOT create immutable `public.purchase_snapshots`, `public.entitlement_accounts`, or `public.entitlement_ledger` (`052`).
  2. `POST /api/v1/catalogue/entitlements/issue` (`catalogueRouter.js:336`) has NO `usePg` branch (in-memory only) (`GAP-008`).
  3. Result: `CustomerProfileDrawer` reads `entitlement_accounts` (empty for `POST /api` bookings) + `booking_consumables`, while `BookingsPage` reads `bookings.remaining_count` — causing split entitlement truth (`GAP-008`).

### Workflow 5: Customer → Booking
- **Trigger:** Admin creates booking in `BookingsPage.jsx`.
- **Responsible Role:** `ops.bookings.manage`.
- **API & DB:** `POST /api` `createBooking` (`server.js:9152`) -> `public.bookings`, `public.service_jobs` (if immediate), `public.booking_consumables`.
- **Broken Links:**
  1. `BookingsPage.jsx:1740-1748` and `server.js:9241-9243` force compulsory `assignedDccStaffId` for DCC bookings, violating SOT §7.1 (`GAP-021`).
  2. `BookingsPage.jsx` does not query `/api/v1/bookings/slots` or `/api/v1/bookings/closures` (`053`), so 15-minute capacity & closure exclusions are bypassed (`GAP-017`).

### Workflow 6: Booking → Staff Assignment
- **Trigger:** Dispatcher assigns non-DCC job from `Unassigned Queue` or places DCC vehicle on a Route.
- **Responsible Role:** `workforce.operations.assign` / `ops.bookings.manage` / `ops.routes.manage`.
- **Broken Links:**
  1. Non-DCC assignment works (`assignSpecialJob` / `reassignSpecialJob`), but does not check `/api/v1/bookings/slots` resource contention (`GAP-017`).
  2. DCC route assignment & stop sequencing (`createRoute`, `addStopToRoute`, `reorderRouteStops`) has **no UI** in `OperationsPage.jsx` or `StaffPage.jsx` (`GAP-016`).

### Workflow 7: Staff Assignment → Job Execution
- **Trigger:** Staff views `Today` / `Jobs` in `staff-react/`, starts job (`startSpecialJob`), captures proof.
- **Responsible Role:** `cleaner` (`ops.work.execute`, `workforce.operations.self`).
- **Broken Links:**
  1. `staff-react/` omitted `recordStaffHeartbeat` telemetry (`GAP-022`).
  2. `JobsPage.jsx` does not load dynamic SEE `checklist_requirements` or enforce `before_min` photo rules (`GAP-029`).
  3. `startSpecialJob` cannot be queued offline (`GAP-029`).

### Workflow 8: Job Execution → Evidence → Verification
- **Trigger:** Staff completes job (`completeSpecialJob` / `recordDailyCleanWithPhoto` / `syncCompletions`); Admin verifies in `OperationsPage.jsx` (`verifySpecialJob` / `updateDailyCleanReportStatus`).
- **Broken Links:**
  1. When staff phone/app fails, Admin has **no UI** in `OperationsPage.jsx` to perform manual completion (`adminManualOverride: true` exists in `server.js:10831` but has no UI and optional reason, `GAP-012`).
  2. Admin DCC status override (`updateDailyCleanReportStatus`) writes zero `audit_logs` rows and requires no reason (`GAP-007`).

### Workflow 9: Job Execution → Entitlement Consumption
- **Trigger:** `completeSpecialJob` (`server.js:10937-10939`) or `failServiceJob` (`server.js:10089-10093`).
- **DB:** Updates `public.booking_consumables` (`consumeReservedCredit` / `releaseReservedCredit`) and `public.bookings.remaining_count`.
- **Broken Links:** Does NOT write append-only events to `public.entitlement_ledger` or lock `public.entitlement_accounts` (`GAP-008`).

### Workflow 10: Job Completion → Billing
- **Trigger:** Completion of post-completion job or periodic contract milestone.
- **Expected:** `billingIntegrationService.billContract` / `gstInvoiceService.issueInvoice` generates invoice (`advance` default per `D-08`, `periodic_contract` supported).
- **Broken Links:**
  1. No automatic or manual UI trigger connects `bookings`/`contracts`/`service_jobs` completion to `/api/v1/finance/invoices` (`GAP-025`).
  2. `POST /api/v1/finance/billing/contract` (`financeRouter.js:756`) has NO `usePg` branch (in-memory only) (`GAP-005`).
  3. `tax_invoice` fails closed (`TAX_POLICY_INCOMPLETE`) until `D-12` GST policy is configured (`GAP-009`).

### Workflow 11: Staff Check-in → Attendance
- **Trigger:** Staff submits selfie + GPS check-in/out in `staff-react/src/modules/AttendancePage.jsx` (`submitStaffCheckIn` / `submitStaffCheckOut` or offline queue).
- **API & DB:** `staffAttendanceService.js` -> `public.staff_attendance_logs` (`045`).
- **Broken Links:**
  1. **Critical UI mismatch (`GAP-011`):** `StaffPage.jsx:210-216` looks for `d?.records || d?.attendance || d?.rows`, but `adminGetStaffAttendance` returns `{ logs }`, causing Admin Attendance tab to always show 0 records!
  2. Staff can execute & complete jobs without checking in (`GAP-020`).
  3. Admin Geofence Location CRUD has no UI in `StaffPage.jsx` (`GAP-020`).

### Workflow 12: Attendance + Work → Payroll
- **Trigger:** Finance/BU Admin creates payroll run & calculates pay for period.
- **Expected:** Reads verified attendance (`staff_attendance_logs`), leaves (`leave_requests`), training days (`D-09`), completed work (`service_jobs`/`dcc_daily_jobs`), compensation rules (`staff_compensation_configs`), and approved fuel/incentives (`D-10`).
- **Broken Links:**
  1. `POST /api/v1/payroll/runs/:id/calculate` (`payrollRouter.js:170`) has **NO `usePg` branch** — runs only in-memory!
  2. `listCompensationConfigs` returns 0 rows when `businessUnitId` is omitted; `PayrollPage` sends string `'VNS-HQ'` to UUID column; `createCompensationConfig` drops D-09 fields (`GAP-004`).
  3. `staff_attendance_logs` (`045`) and `leave_requests` (`056`, in-memory only) are not wired into PG payroll calculation (`GAP-020, GAP-031`).
  4. `D-10` fuel allowance, joining-date proration, and incentives are `Not Integrated` (`GAP-019`).

### Workflow 13: DCC Contract → Recurring Job Generation
- **Trigger:** Daily cron / Admin clicks `Generate DCC` in `OperationsPage.jsx` (`generateDccDailyJobs`).
- **API & DB:** `dccService.js` / `dccDailyJobsRepo.js` reads active `bookings` + `routes` + `route_stops` + `route_temp_assignments` -> inserts `dcc_daily_jobs`.
- **Broken Links:**
  1. Does NOT read `public.contracts` (`054`), `public.operational_closures` (`053` `exclude` vs `reschedule`), or `public.work_occurrences` (`053`) (`GAP-017, GAP-018`).
  2. `public.carry_forward_obligations` (`053`) is not linked to `OperationsPage.jsx` Exceptions tab or `dccDailyJobsRepo` (`GAP-018`).

### Workflow 14: Solar AMC → Scheduled Inspection
- **Trigger:** Solar Half-Yearly / Annual AMC contract created and visits scheduled/inspected.
- **Broken Links:**
  1. `ContractsPage.jsx` (`Entitlement Ledger & Solar AMC` tab) renders static cards only; no UI calls `POST /api/v1/contracts` or `POST /api/v1/contracts/:id/inspections` (`GAP-018`).
  2. Solar pricing tiers UI missing (`GAP-015`), and `D-01`/`D-02`/`D-07`/`D-19`/`D-20` owner decisions remain open.

### Workflow 15: Payment → Allocation → Ledger → Receivable
- **Trigger:** Manual payment recorded (`recordPayment`), verified (`verifyStaffPayment`), allocated (`allocatePayment`), or reversed (`reversePaymentAllocation`).
- **Broken Links:**
  1. `verifyStaffPayment`, `allocatePayment`, `correctOrReversePayment` lack D-17 role permission checks in `ACTION_POLICY` & `server.js` (`GAP-001`).
  2. `/api/v1/finance/allocations/:id/reverse`, `credit-note`, `write-off`, `refunds/:id/approve|process` lack `usePg` (`GAP-005`).
  3. `FinancePage.jsx` uses raw UUID inputs for Customer/Booking IDs (`GAP-034`) and shared `reverseReason` state (`GAP-035`).

### Workflow 16: Contract → Renewal → Customer Notification
- **Trigger:** Contract approaches `end_date` (shown in `ContractsPage` `Due Credits & Renewals` watchlist).
- **Broken Links:**
  1. No `Renew` button/workflow in `ContractsPage.jsx`, and `POST /api/v1/contracts/:id/renew` + `renewal-quote` have NO `usePg` branch (`GAP-018`).
  2. Automated customer reminder notifications deferred to Phase 12/13 (`D-14`).

### Workflow 17: Exception → Admin Alert → Resolution
- **Trigger:** Overdue job, `car_not_available >= 2d`, outside-geofence punch, pending payment verification, or expired-active contract.
- **Current:** Command Centre `GET /api/v1/command-centre/alerts` computes alerts on page load/refresh.
- **Broken Links:**
  1. No live push/SSE notification drawer, unread badge, sound, or voice alert in `AdminShell.jsx` (`GAP-023`).
  2. No automatic SSE invalidation of Command Centre queries when field events happen.
