# CWP — Canonical Architecture Map

**Date:** 2026-12-23  
**Baseline:** `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` (v1.2) — Node.js Modular Monolith + Neon PostgreSQL + React 19 Portals

---

## 1. High-Level System Architecture

```mermaid
flowchart TD
    AdminUI["Admin Portal (/admin)<br/>admin-react/ (React 19 + Vite 6 + Tailwind v4)"]
    StaffUI["Staff PWA (/staff)<br/>staff-react/ (React 19 + Vite 6 + Tailwind v4)"]
    PublicSite["Public Website (/, /careers)<br/>public/home.html & public/careers.html"]

    Server["server.js<br/>HTTP Bootstrap, Static Assets, Security Headers, SSE Streams"]
    V1Router["routes/v1/router.js<br/>Canonical /api/v1/* Dispatcher + Auth/CSRF/Request-Id"]

    Auth["services/authSessionService.js<br/>services/adminSecurityService.js<br/>services/securityPolicyService.js<br/>services/orgScopeService.js (D-17 RBAC)"]

    Catalogue["services/catalogueService.js (validators)<br/>services/pricingService.js<br/>db/repositories/catalogRepo.js<br/>db/repositories/catalogueEntitlementsPgRepo.js"]
    Bookings["services/bookingService.js<br/>services/bookingLifecycleService.js<br/>services/specialJobsService.js<br/>services/routeService.js"]
    DCC["services/dccEntitlementService.js<br/>services/dccExecutionService.js<br/>services/dccRenewalService.js<br/>services/dccSchedulerService.js<br/>db/repositories/dccDailyJobsRepo.js"]
    Solar["services/solarContractLifecycleService.js<br/>db/repositories/solarInstallationsRepo.js"]
    Finance["services/billingEngineService.js<br/>services/billingSeriesService.js<br/>services/creditAndRefundService.js<br/>services/paymentService.js<br/>services/financialLedgerService.js"]
    Workforce["services/staffPortalService.js<br/>services/staffAttendanceService.js<br/>services/attendanceShiftService.js<br/>services/compensationService.js<br/>services/payrollEngineService.js"]

    DB[("Neon PostgreSQL<br/>(Authoritative Source of Truth)")]

    AdminUI -->|"/api/v1/* (Cookie + X-CSRF-Token)"| Server
    AdminUI -->|"SSE /api/admin-realtime-stream"| Server
    AdminUI -->|"GET /api/admin/staff-kyc/:id/:doc"| Server
    StaffUI -->|"/api/v1/* (Cookie/Bearer)"| Server
    PublicSite -->|"GET /api/public/homepage-config<br/>POST /api/leads<br/>POST /api/careers/apply"| Server

    Server --> V1Router
    V1Router --> Auth
    V1Router --> Catalogue
    V1Router --> Bookings
    V1Router --> DCC
    V1Router --> Solar
    V1Router --> Finance
    V1Router --> Workforce

    Catalogue --> DB
    Bookings --> DB
    DCC --> DB
    Solar --> DB
    Finance --> DB
    Workforce --> DB
```

---

## 2. Canonical Domain Ownership Matrix

| Business Domain | API Router (`routes/v1/`) | Authoritative PG Service(s) | Primary Repository / Table(s) |
|---|---|---|---|
| **Identity, Sessions & Security** | `authRouter.js` | `authSessionService.js`, `authService.js`, `adminSecurityService.js`, `securityPolicyService.js`, `orgScopeService.js` | `authSessionsRepo`, `adminUsersRepo`, `adminSecurityRepo`, `authRateLimitsRepo`, `staffAuthRepo` |
| **Org Hierarchy & D-17 Scope** | `orgRouter.js` | `orgScopeService.js` | `orgAccessRepo` (`business_units`, `cities`, `zones`, `user_*_access`) |
| **CRM (Customers, Leads, Assets)** | `crmRouter.js` | `crmService.js`, `adminService.js`, `utils/phoneUtils.js` | `customersRepo`, `vehiclesRepo`, `serviceLocationsRepo`, `solarInstallationsRepo` |
| **Service Catalogue & Add-ons** | `catalogueRouter.js` | `catalogRepo.js`, `catalogueService.js` (validators) | `services`, `service_versions`, `addons`, `addon_versions` |
| **Packages & Versioning** | `catalogueRouter.js` | `catalogRepo.js` (`savePackage`, `hydratePackages`), `catalogueEntitlementsPgRepo.js` | `packages`, `package_items`, `package_versions`, `solar_plan_slabs`, `solar_pricing_tiers` |
| **Pricing & Quote Engine** | `catalogueRouter.js` | `pricingService.js` | `solar_quotes`, `solar_pricing_tiers`, `solar_plan_slabs`, `gst_tax_policies` |
| **Entitlements & Ledger** | `catalogueRouter.js`, `contractsRouter.js` | `catalogueEntitlementsPgRepo.js`, `dccEntitlementService.js` | `purchase_snapshots`, `entitlement_accounts`, `entitlement_ledger` (append-only) |
| **Bookings & Special Jobs** | `bookingsRouter.js`, `opsRouter.js` | `bookingService.js`, `bookingLifecycleService.js`, `specialJobsService.js`, `operationalCalendarService.js` | `bookings`, `booking_consumables`, `booking_addons`, `service_jobs`, `slot_reservations` |
| **DCC Daily Operations & Routes** | `opsRouter.js`, `contractsRouter.js` | `dccEntitlementService.js`, `dccExecutionService.js`, `dccRenewalService.js`, `dccSchedulerService.js`, `routeService.js` | `contracts`, `dcc_daily_jobs`, `routes`, `route_stops`, `contract_renewal_runs`, `carry_forward_obligations` |
| **Solar AMC Contracts & Visits** | `contractsRouter.js` | `solarContractLifecycleService.js` | `contracts`, `work_occurrences`, `solar_inspection_records`, `solar_visit_addons` |
| **Billing, GST, Payments & Credits** | `financeRouter.js`, `billingV23Router.js` | `billingEngineService.js`, `billingSeriesService.js`, `creditAndRefundService.js`, `paymentService.js`, `financialLedgerService.js` | `financeGstPgRepo`, `paymentsRepo` (`billing_documents`, `invoice_lines`, `payments`, `payment_allocations`, `financial_ledger_entries`, `customer_credit_balances`) |
| **Workforce, Attendance & Geofence** | `workforceRouter.js`, `geofenceRouter.js` | `staffPortalService.js`, `staffAttendanceService.js`, `attendanceShiftService.js`, `staffOperationsService.js`, `geofenceService.js` | `workforcePgRepo`, `staffAttendanceRepo`, `staffTrackingRepo`, `geofencePgRepo`, `staffRepo` |
| **Compensation & Payroll (D-18 Admin-Only)** | `payrollRouter.js` | `compensationService.js`, `payrollEngineService.js`, `workforceMasterService.js` | `workforcePayrollPgRepo` (`payroll_runs`, `payroll_items`, `salary_settlements`, `fuel_claims`, `staff_advances`) |
| **Command Centre & Reports** | `commandCentreRouter.js`, `reportsRouter.js`, `notificationsRouter.js` | `commandCentreService.js`, `reportsExportService.js`, `realtimeEventService.js` | `notificationsRepo`, `auditLogsRepo`, `jobExecutionLogsRepo` |

---

## 3. Canonical Package → Entitlement → Execution Flow

```
Service Catalogue (services: category ∈ {dcc, car_wash, detailing, solar})
  → Package Builder (packages + package_items; strict DCC vs non-DCC validation)
  → Package Version Snapshot (package_versions: draft → published → retired)
  → Customer Purchase (immutable purchase_snapshots keyed by sale_reference)
  → Contract (contracts: dcc / solar_amc / detailing_amc / custom)
  → Entitlement Issuance (entitlement_accounts + append-only entitlement_ledger 'issue')
  → Execution Owner:
      • DCC: dccSchedulerService + dccDailyJobsRepo.generateForDate + dccExecutionService
      • Non-DCC (car_wash, detailing): bookingLifecycleService + specialJobsService
      • Solar AMC: solarContractLifecycleService + work_occurrences
  → Completion: idempotent entitlement_ledger 'consume'
  → Correction / Reversal: append-only entitlement_ledger 'reverse'
```

---

## 4. Security & Containment Boundaries

- **D-17 RBAC & Org Containment:** Enforced server-side via `services/orgScopeService.js` across all `/api/v1/*` routes and legacy read endpoints.
- **D-18 Staff Payroll Isolation:** `/api/v1/workforce/me/*` and `staff-react/` never expose salary, compensation, or payroll data.
- **CSRF & Sessions:** HttpOnly cookies + double-submit `X-CSRF-Token` validation on cookie-authenticated mutations; `Bearer` override strictly isolated.
- **Append-Only Financial & Entitlement Ledgers:** Protected by PostgreSQL immutability triggers (`entitlement_ledger`, `purchase_snapshots`, `audit_logs`, `billing_documents`, `payments`, `payment_allocations`, `customer_credit_events`).
