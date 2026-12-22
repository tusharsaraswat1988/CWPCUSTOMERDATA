# CWP Phase B8 — WS-B8.3: Business Workflow Acceptance Audit

**Date (`Asia/Kolkata`):** 2026-12-22  
**Authority:** `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` (v1.2)  
**Scope:** Workstream B (`B1`–`B7`) end-to-end verification across `UI -> API -> Service -> Repository -> PostgreSQL`.

---

## B1. CRM and Customer Management

| Sub-Workflow | UI Layer | API Layer | Service / Repo / DB Layer | Status | Findings / Gaps |
|---|---|---|---|---|---|
| Customer creation & duplicate detection | `CustomersPage.jsx`, `CustomerFormDialog.jsx` | `POST /api/v1/crm/customers`, `GET /api/v1/crm/customers/duplicates`, `GET /api/v1/crm/customers/lookup-phone` | `crmService.js`, `adminService.js`, `customersRepo.js` -> `public.customers` | **VERIFIED** | Customer creation has no silent booking/job side-effects. |
| Customer identity & contact info | `CustomerProfileDrawer.jsx` | `GET /api/v1/crm/customers`, `PATCH /api/v1/crm/customers/:id` | `customersRepo.js` -> `public.customers`, `public.service_locations` | **VERIFIED** | Multi-contact / billing fields supported. **Carry-forward (B8.2):** `GET /api/v1/crm/customers` has `p95 = 1,930.8 ms` due to ~8 sequential hydration queries. |
| Vehicle ownership & multiple vehicles | `CustomerProfileDrawer.jsx` | `POST /api/v1/crm/vehicles`, `DELETE /api/v1/crm/vehicles/:id` | `vehiclesRepo.js` -> `public.vehicles` | **VERIFIED** | Supports 1:N vehicles per customer with segment (`5_seater` / `5_plus_seater`). |
| Customer status & history | `CustomerArchiveDialog.jsx`, `CustomerProfileDrawer.jsx` | `POST /api/v1/crm/customers/:id/archive` | `customersRepo.js` (`deleted_at`, `status`) | **VERIFIED** | Soft-archive preserves financial & service history. |
| Customer merge & audit trail | `CustomersPage.jsx` | `POST /api/v1/crm/customers/merge` (`crm.customer.merge`) | `crmService.js` + `auditLogsRepo.js` -> `public.audit_logs` | **VERIFIED** | Permission-gated and audited. |
| City & Business Unit association | `CustomerFormDialog.jsx`, `LeadsPage.jsx` | `routes/v1/crmRouter.js` (`orgScopeService`) | `public.customers` (`business_unit_id`, `city_id`) | **PARTIAL (P1 Legacy Gap)** | `/api/v1/crm/*` enforces BU/city scoping, **but** legacy `GET /api/customers` and `GET /api/leads` in `server.js:2173-2225` do not enforce `orgScopeService` BU/city filtering. |

---

## B2. Catalogue and Pricing

| Sub-Workflow | UI Layer | API Layer | Service / Repo / DB Layer | Status | Findings / Gaps |
|---|---|---|---|---|---|
| Service catalogue & versioning | `CataloguePage.jsx`, `PricingPackagesPage.jsx` | `GET/POST /api/v1/catalogue/services`, `/packages`, `/addons` | `catalogueService.js`, `catalogRepo.js`, `catalogueEntitlementsPgRepo.js` -> `services`, `packages`, `package_versions` (`068`, `069`) | **VERIFIED** | Canonical 4 categories (`dcc`, `car_wash`, `solar`, `detailing`); versioned & archivable without mutating active purchases. |
| City-specific services & vehicle segments | `PricingPackagesPage.jsx` | `/api/v1/catalogue/pricing/quote` | `pricingService.js`, `catalogRepo.js` | **VERIFIED** | City overrides and vehicle segments supported server-side. |
| Package, add-on & price snapshots | `PricingPackagesPage.jsx`, `BookingsPage.jsx` | `POST /api/v1/catalogue/pricing/quote`, `/quotes` | `pricingService.js` -> `public.quotes`, `public.purchase_snapshots` | **VERIFIED** | Server-authoritative pricing; client-supplied totals ignored. |
| Historical purchase integrity & GST | `ContractsPage.jsx`, `FinancePage.jsx` | `/api/v1/finance/invoices` | `gstInvoiceService.js` (`immutable_snapshot`) | **PARTIAL (D-12)** | Engine fails closed (`TAX_POLICY_INCOMPLETE`) until CA-verified GST matrix & BU GSTINs are configured. |
| Solar price book & admin pricing controls | `SolarPriceBookPanel.jsx` | `GET/POST /api/v1/catalogue/solar-pricing-tiers` | `catalogRepo.js` -> `public.solar_pricing_tiers` (`067`) | **PARTIAL (D-01/D-02/D-19/D-20)** | UI & DB ready with zero pre-filled rates; DB-DEV `solar_pricing_tiers` = `0` rows awaiting owner rate card. |

---

## B3. Bookings and Operations

| Sub-Workflow | UI Layer | API Layer | Service / Repo / DB Layer | Status | Findings / Gaps |
|---|---|---|---|---|---|
| Booking creation, slots & operational calendar | `BookingsPage.jsx` | `GET/POST /api/v1/bookings`, `GET /api/v1/bookings/slots` | `bookingService.js`, `unifiedBookingService.js`, `operationalCalendarService.js`, `slotCapacityService.js`, `bookingCalendarPgRepo.js` -> `public.bookings`, `public.operational_closures` | **VERIFIED** | 06:00–20:00 IST default operating hours (`065`), 15-min slots, closure policies (`exclude`, `reschedule`, `carry_forward`). |
| Confirmation, assignment, reassignment, cancellation, completion | `BookingsPage.jsx`, `OperationsPage.jsx`, `RoutesPage.jsx` | `/api/v1/bookings/*`, `/api/v1/ops/routes` | `bookingLifecycleService.js`, `bookingsRepo.js`, `serviceJobsRepo.js`, `routesRepo.js` | **VERIFIED** | **Carry-forward (B8.2):** `GET /api/v1/ops/routes` has `p95 = 795.5 ms` due to N+1 `getStopsByRouteId()` loop. |
| Special jobs | `OperationsPage.jsx`, `BookingsPage.jsx` | `/api/v1/bookings/*` | `specialJobsService.js`, `serviceJobsRepo.js` -> `public.service_jobs` | **VERIFIED** | Tracked distinctly from daily DCC occurrences. |
| Customer & Staff visibility | Staff `TodayPage.jsx`, `JobsPage.jsx` | `GET /api/v1/workforce/me/jobs` | `staffPortalService.js`, `workforcePgRepo.js` | **VERIFIED** | Staff sees only assigned work; Customer portal `/portal` deferred (`CUST-P10`). |

---

## B4. DCC Lifecycle

| Sub-Workflow | UI Layer | API Layer | Service / Repo / DB Layer | Status | Findings / Gaps |
|---|---|---|---|---|---|
| DCC activation & daily cleaning generation | `ContractsPage.jsx`, `OperationsPage.jsx` | `POST /api/v1/contracts`, `/api/v1/contracts/admin/dcc-cutover` | `dccContractService.js`, `dccRecurrenceService.js`, `dccDailyJobsRepo.js` -> `public.contracts`, `public.dcc_daily_jobs` (`071`) | **VERIFIED** | Unique `(booking_id, job_date)` / `(contract_id, job_date)` prevents duplicate daily generation; 16/16 `test_b5_c_dcc_entitlements.js` PASS. |
| Renewal eligibility, pricing & periods | `ContractsPage.jsx` | `POST /api/v1/contracts/admin/renewals/run-now`, `GET /api/v1/contracts/admin/renewals/runs` | `dccRenewalService.js` -> `public.contract_renewal_runs` (`073`) | **VERIFIED** | Advisory lock + `FOR UPDATE` + idempotent `renewal_pending` & advance invoice; 15/15 `test_b5_d_dcc_renewal.js` PASS. |
| Lapse, expiry, missed/completed jobs & entitlement ledger | `OperationsPage.jsx`, Staff `JobsPage.jsx` | `/api/v1/contracts/*`, `/api/v1/workforce/me/jobs/sync` | `dccEntitlementService.js`, `offlineSyncService.js`, `catalogueEntitlementsPgRepo.js` -> `public.entitlement_accounts`, `public.entitlement_ledger` | **VERIFIED** | Dual-date IST window, `dcc-reverse:<L.id>` reversal, `company_missed` vs `car_not_available` separation. |
| Outstanding dues, snapshots & continuity | `ContractsPage.jsx`, `FinancePage.jsx` | `/api/v1/finance/*` | `billingIntegrationService.js`, `financeGstPgRepo.js` | **VERIFIED** | Purchase snapshots preserved on `contracts.commercial_snapshot`. |

---

## B5. Solar Lifecycle

| Sub-Workflow | UI Layer | API Layer | Service / Repo / DB Layer | Status | Findings / Gaps |
|---|---|---|---|---|---|
| Solar customer, site, panel & capacity | `CustomerProfileDrawer.jsx`, `SolarContractsVisitsTab.jsx` | `POST /api/v1/crm/solar-installations` | `solarInstallationsRepo.js` -> `public.solar_installations` | **VERIFIED** | Multiple solar sites per customer with `panel_count` and capacity. |
| Contracts, service frequency & pricing | `SolarContractsVisitsTab.jsx` | `POST /api/v1/contracts/solar/from-quote` | `solarAmcService.js`, `solarContractLifecycleService.js`, `contractsPgRepo.js` (`074`) | **PARTIAL (D-01/D-02/D-19/D-20)** | Lifecycle implemented; production quoting awaits owner solar rate card (`solar_pricing_tiers` = 0 on DB-DEV). |
| Job generation, staff assignment, verification & completion evidence | `SolarContractsVisitsTab.jsx`, Staff `StaffSolarVisitsPanel.jsx` | `GET /api/v1/contracts/solar/visits`, `/api/v1/workforce/*` | `solarContractLifecycleService.js`, `serviceJobsRepo.js` | **VERIFIED** | Panel count checked, pre/post output kW & photo evidence supported. |
| Reconciliation, renewal & expiry | `SolarContractsVisitsTab.jsx` | `/api/v1/contracts/*` | `solarAmcService.js`, `entitlementService.js` | **VERIFIED** | Validity expiry enforced; grace window awaits D-07 owner decision. |

---

## B6. Workforce

| Sub-Workflow | UI Layer | API Layer | Service / Repo / DB Layer | Status | Findings / Gaps |
|---|---|---|---|---|---|
| Staff onboarding, KYC, PIN & auth | `StaffPage.jsx`, `StaffFormDialog.jsx` | `/api/v1/workforce/staff*`, `POST /api/v1/auth/staff/login` | `workforceMasterService.js`, `authService.js`, `staffRepo.js`, `staffAuthRepo.js` (`scrypt:`) | **VERIFIED** | PINs hashed with `scrypt:`; `staff_auth.display_pin` still present for transition (`OPS-P1C-PIN`). |
| City & BU scope, assignment, transfer, substitution, workload | `StaffPage.jsx`, `WorkforceOpsPanel.jsx` | `/api/v1/workforce/*` | `workforcePgRepo.js`, `staffOperationsService.js`, `orgScopeService.js` | **VERIFIED** | `city_manager` scope fix verified in WS-B8.2. |
| Attendance, shifts, weekly offs & geofence | `WorkforceRosterTrainingTab.jsx`, `GeofenceConfigTab.jsx`, Staff `AttendancePage.jsx` | `/api/v1/workforce/attendance*`, `/api/v1/geofence/*` | `staffAttendanceService.js`, `attendanceShiftService.js`, `geofenceService.js`, `geofencePgRepo.js` | **VERIFIED** | 17/17 geofence unit + 11/11 geofence PG tests in B8.1. |
| Fuel & travel claims & payroll dependencies | Admin `PayrollPage.jsx`, Staff `ProfilePage.jsx` | `GET/POST /api/v1/payroll/fuel-claims`, `POST .../approve`, `.../reject` | `payrollRouter.js`, `payrollEngineService.js`, `compensationService.js`, `workforcePayrollPgRepo.js` -> `public.fuel_claims` (`075`) | **PARTIAL (D-10)** | Fuel claims & payroll endpoints implemented; D-10 authoritative ₹/km rate & evidence policy still awaiting owner confirmation (`ProfilePage.jsx` hardcodes `'5'` default). |

---

## B7. Finance

| Sub-Workflow | UI Layer | API Layer | Service / Repo / DB Layer | Status | Findings / Gaps |
|---|---|---|---|---|---|
| Customer invoices, receivables & GST | `FinancePage.jsx` | `GET/POST /api/v1/finance/invoices`, `GET /api/v1/finance/receivables` | `gstInvoiceService.js`, `receivablesService.js`, `financeGstPgRepo.js` -> `public.invoices`, `public.invoice_lines` (`055`) | **PARTIAL (D-12)** | Fails closed (`TAX_POLICY_INCOMPLETE`) until BU GSTIN/HSN/rate configured. |
| Payment recording, allocation, partial/advance & receiving accounts | `FinancePage.jsx` | `POST /api/v1/finance/payments`, `/allocate`, `/reverse`, `/receiving-accounts` | `paymentService.js`, `paymentAllocationIntegrity.js`, `financeGstPgRepo.js` (`072`) | **VERIFIED** | `pending_verification` payments cannot be allocated; Global Lock Hierarchy 2 enforced. |
| Subledger, reconciliation & audit trail | `FinancePage.jsx` | `GET /api/v1/finance/ledger`, `/bootstrap` | `financialLedgerService.js`, `reconciliationService.js` -> `public.financial_ledger_entries` | **VERIFIED** | Immutable append-only ledger with `idempotency_key`. |
| Staff payroll & financial reporting | `PayrollPage.jsx`, `DashboardPage.jsx` | `/api/v1/payroll/*`, `/api/v1/command-centre/overview` | `payrollEngineService.js`, `commandCentreService.js` | **VERIFIED** | **Carry-forward (B8.2):** `GET /api/v1/command-centre/overview` `p95 = 3,414.3 ms`. |
