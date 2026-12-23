# CWP Original Phase 10 — React Admin & Operational Command Centre Implementation Plan

**Document ID:** `CWP_PHASE_10_COMMAND_CENTRE_IMPLEMENTATION_PLAN`  
**Date:** 2026-12-16 (Asia/Kolkata `+05:30`)  
**Original SOT Authority:** [`CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md`](file:///d:/cwp%20customer%20data%20app/CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md) v1.2 §10, §11.2, §15 (Phase 10)  
**Foundation Inherited:** Implementation Phase 8 (`admin-react/` at `/admin/react` — React 19, Vite 6, Tailwind v4, Wouter, TanStack Query v5, M3 + CWP Brand tokens, 5 migrated pages + 7 Vanilla bridges)

---

## 1. Strategic Objective

Do **not** restart `admin-react/` or rewrite already-completed backend domain engines. Advance React Admin from its 5-page foundation into the **sole authoritative operational Admin workspace** and build a decision-first **Operational Command Centre** backed strictly by canonical, PostgreSQL-persisted APIs with `D-17` role and city/zone isolation.

---

## 2. Prerequisites & Architectural Clean-Up Before/During Phase 10

1. **Eliminate In-Memory `/api/v1/*` Persistence Gap (Critical Prerequisite):**
   - Today, `routes/v1/{catalogue,bookings,contracts,finance,workforce,payroll}Router.js` instantiate `createInMemory*Store()` services.
   - Before retiring any Vanilla Admin V2 bridge, wire PostgreSQL repository adapters against `050`–`056` (after staging/prod DDL authorization) so `/api/v1/*` mutations persist transactionally to Neon PostgreSQL.
2. **Fix React Permission-Key Mismatch Immediately (Zero-DB Change):**
   - Align `admin-react/src/shell/routeRegistry.js` permission strings (`crm.customers.view`, `crm.leads.view`, `bookings.view`, `contracts.view`, `ops.execution.view`, `workforce.staff.view`, `finance.ledger.view`) with `services/orgScopeService.js` `D17_ROLE_PERMISSIONS` (`crm.customers.read`, `crm.leads.read`, `ops.bookings.manage`, `ops.contracts.read`, `ops.work.verify`, `workforce.staff.read`, `finance.ar.view`, etc.) so `business_unit_admin`, `city_manager`, `finance_admin`, and `supervisor` roles work properly.
3. **Align Information Architecture to SOT §11.2 (6 Clean Areas):**
   - Consolidate navigation into: `Command Centre`, `Customers & Assets`, `Sales & Catalogue`, `Bookings & Operations`, `Workforce`, `Finance` (+ `Security & Settings` for Superadmin), and remove `UI Playground (Lab)` (`ui-lab`) from production navigation.
4. **Prevent Boot / Search Request Storms:**
   - Replace `AdminShell.jsx:65-68` full-dataset search (`getAllCustomers` + `getLeads`) with a server-side paginated/filtered search endpoint (`GET /api/v1/crm/search?q=...`).

---

## 3. Operational Command Centre Specification (SOT §10)

Every widget below must read from **verified underlying database data** (no decorative KPI cards, no mocked numbers) and respect the actor's `D-17` `businessUnitIds`, `cityIds`, and `zoneIds` (`orgScopeService`):

| # | Command Centre Widget (SOT §10) | Underlying Data & Business Definition | Required Backend API / Service | Actionable Drill-Down |
|---|---|---|---|---|
| **1** | **Today's DCC Expected Work** | Count & breakdown of today's (`Asia/Kolkata`) expected DCC occurrences from active DCC contracts/routes (excluding configured weekly offs & excluded closures) | `GET /api/v1/command-centre/overview?date=&cityId=` aggregating `dccContractService` / `dccRecurrenceService` (`dcc_daily_jobs` / `work_occurrences`) | Opens DCC Daily Execution view filtered to Today |
| **2** | **Today's Other Service Bookings** | Scheduled one-time Car Wash, Detailing, and Solar visits due today (distinct from DCC) | `GET /api/v1/command-centre/overview` querying `unifiedBookingService` / `service_jobs` (`category != 'dcc'`) | Opens Bookings & Special Jobs board for Today |
| **3** | **Unassigned Work Queue** | Confirmed bookings & due work occurrences (non-DCC and un-routed DCC vehicles) with no active `work_assignments` / `staff_id` | `GET /api/v1/workforce/unassigned-alerts` (`staffOperationsService`) + `routesRepo.getUnassignedDccVehicles` | Inline "Assign Staff" drawer without leaving Command Centre |
| **4** | **Overdue & Carry-Forward Work** | `company_missed` DCC carry-forward obligations (`D-04` ageing buckets, uncompleted past-due occurrences, and overdue Special Jobs) | `dccContractService` / `dccRecurrenceService` carry-forward ledger + `service_jobs` where `scheduled_date < todayIst` | Assign recovery cleaner or resolve carry-forward |
| **5** | **Work in Progress & Completed Work** | Live counts (`in_progress`, `completed` awaiting admin verification, `verified`) across DCC & Special Jobs; separates `performed` from `verified` | `GET /api/v1/command-centre/overview` + SSE `/api/admin-realtime-stream` invalidation | One-click review of photo proof & verify modal |
| **6** | **Customer Unavailable / Skipped Exceptions** | Today's & rolling 7-day `customer_unavailable` (`car_not_available`) and `customer_skipped` occurrences kept strictly distinct (`§7.4.5`), plus repeat-streak vehicles (`>= 2` days) | `dccContractService` outcome counts + `adminService.getDashboardSummary` `repeatCarNotAvailableCount` | Opens Customer Exception & Reschedule/Follow-up drawer |
| **7** | **Staff Attendance & Availability** | Today's active field staff vs punched-in, late, missing punch, on approved leave, weekly off, or in training (`attendanceShiftService` / `staff_attendance_logs`) | `GET /api/v1/workforce/attendance?date=` + `GET /api/v1/workforce/workload` | Opens Attendance verification / override or Temp Route Cover |
| **8** | **Closures & Schedule Conflicts** | Active/upcoming operational closures (`exclude` vs `reschedule` decision status), affected occurrences, and slot capacity contention warnings | `operationalCalendarService` (`GET /api/v1/bookings/closures` — to expose in `bookingsRouter`) + `slotCapacityService` | Opens Closure resolution / bulk reschedule modal |
| **9** | **Upcoming Solar AMC Visits** | Planned/due Solar Half-Yearly & Annual AMC visits within next 7/14/30 days + overdue Solar visits + panel count audit alerts | `solarAmcService` / `contractsRouter` (`GET /api/v1/contracts?contractType=solar_amc&visitWindow=30d`) | Schedule visit / assign `can_solar` crew |
| **10** | **Expiring Packages, Contracts & Entitlements** | DCC & Solar contracts/entitlements expiring within 7/15/30 days, low-credit entitlements (`remaining <= 1`), and expired-still-active anomalies | `contractService` + `entitlementService` + `bookings` end-date query (`expiringRenewals7d`, `expiredStillActive`) | One-click Renewal Quote (`contractService.renewContract`) |
| **11** | **Unpaid & Overdue Invoices** | Issued invoices with `outstandingBalance > 0`, overdue invoice count/amount, unverified manual payments (`pending_verification`), and unallocated customer credits | `GET /api/v1/finance/receivables` (`receivablesService`) + `paymentsRepo` pending verifications | Record/Verify Payment or Allocate Credit modal |
| **12** | **Alerts Requiring Manager Action** | Unified priority action inbox: unverified completions past `auto_verify_hours`, missing staff punches, unverified payments, carry-forward ageing > threshold, contract reconciliation anomalies, refund approvals pending | New `GET /api/v1/command-centre/alerts` aggregating domain alert emitters with severity + deep link | Direct inline action or 1-click navigation to target drawer |

*Role Visibility Enforcement:*
- `superadmin` / `business_unit_admin` / `city_manager`: Full operational widgets scoped to their BU/city (with `finance.ar.view` widgets gated for `city_manager` if `D-17` omits finance AR).
- `finance_admin`: Unpaid/Overdue Invoices, Unverified Payments, Pending Refunds, Payroll Approval Alerts (operational dispatch widgets hidden or read-only per `D-17`).
- `supervisor`: Only widgets #1–#7 scoped to assigned `zoneIds` / `teamIds` / `routeIds` (zero financial amounts).

---

## 4. Phased Execution Sequence for Phase 10

### Stage 10.1 — Command Centre Backend Aggregator & Permission Alignment
- Create `services/commandCentreService.js` + `GET /api/v1/command-centre/overview` & `/alerts` (scoped via `orgScopeService`, `Asia/Kolkata` date boundaries, paginated drill-downs).
- Align `admin-react/src/shell/routeRegistry.js` permissions to `orgScopeService.D17_ROLE_PERMISSIONS`.
- Replace `AdminShell.jsx` global search fan-out with server-side search.

### Stage 10.2 — Complete Remaining P0 Operational React Modules (Parity With Vanilla)
1. **Bookings & Calendar (`BookingsPage.jsx`):** Guided booking wizard (customer -> asset -> service/package -> server quote -> slot picker -> confirm without compulsory staff), 15-min slot & closure manager, reschedule & cancel/settle drawer.
2. **Operations & DCC (`OperationsPage.jsx`):** Tabbed workspace replacing `cleanReports`, `specialJobs`, `jobAssignment`, `sequence`, `staffTracking` with inline Temp Cover, photo proof verification, outcome breakdown, and carry-forward resolution.
3. **Contracts & Entitlements (`ContractsPage.jsx`):** DCC anniversary contracts, Solar AMC (3 pricing methods) & half-yearly visits, suspend/resume/renew/amend, entitlement ledger & reconciliation.
4. **Upgrade `DashboardPage.jsx` -> Full 12-Widget Command Centre:** Live SSE query invalidation + city/zone filter + actionable drawers.

### Stage 10.3 — Complete P1/P2 React Modules & Upgrade Initial 5 Pages to `/api/v1/*`
5. **Finance & Billing (`FinancePage.jsx`):** Manual payment verification queue, multi-invoice/partial allocation, unallocated credits, GST invoices (`advance` default), credit/debit notes, refunds, receiving accounts, AR ageing & reconciliation.
6. **Workforce & Attendance (`WorkforcePage.jsx`, `AttendancePage.jsx`):** Staff roster, capabilities, PIN reset, private KYC viewer, designations, shifts, weekly offs, leave approvals, attendance override modal (no `prompt()`).
7. **Payroll & Compensation (`PayrollPage.jsx`):** Versioned rules, fuel allowance (km + fixed), advances/deductions, payroll calculation/approval/finalization/settlement (Admin/Finance-only).
8. **Reports Hub (`ReportsPage.jsx`) & Security/Settings (`SecuritySettingsPage.jsx`):** 5 SOT §10.1 report packs + Admin users/BU/city/zone role assignments, trusted devices, settings, homepage CMS.
9. **Migrate `CustomersPage`, `LeadsPage`, `CataloguePage`, `PricingPackagesPage`** from legacy `POST /api` to PostgreSQL-backed `/api/v1/crm/*` and `/api/v1/catalogue/*`.

### Stage 10.4 — Bridge Removal & Verification Gate
- Remove each `VanillaBridgePage` route only after:
  1. Underlying `/api/v1/*` service persists cleanly to Neon PostgreSQL (`050`–`056`).
  2. Playwright E2E passes for every role (`superadmin`, `business_unit_admin`, `city_manager`, `finance_admin`, `supervisor`) and cross-city (`Varanasi` vs `Noida`) isolation.
  3. Zero `window.prompt()` / `confirm()` / `alert()` and WCAG/M3 accessibility checks pass.
