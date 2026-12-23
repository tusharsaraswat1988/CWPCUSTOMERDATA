# CWP Phase 11.1 Legacy-to-React Functional Parity Matrix

**Document ID:** `CWP_PHASE_11_1_LEGACY_REACT_PARITY_MATRIX`  
**Date (`Asia/Kolkata`):** `2026-12-16`  
**Baseline:** `CWP_LEGACY_PARITY_AND_RETIREMENT_READINESS.md`, `CWP_PHASE_10_4_LEGACY_PARITY_GAP_REGISTER.md`

---

## Classification Legend
- **PARITY VERIFIED:** React replacement covers legacy capability and passes offline/mocked verification.
- **PARTIAL PARITY:** Core workflow works on `001`–`048` PG contracts; extended `050`–`056` or secondary actions remain in-memory/pending.
- **MISSING:** Capability exists in Vanilla only.
- **DATABASE BLOCKED:** Blocked by unexecuted Migrations `049`–`056` / Neon hold.
- **POLICY BLOCKED:** Blocked by unresolved owner decision (`D-01`–`D-20`).
- **NOT VERIFIED:** Requires physical device or live staging verification.

---

## 1. Capability-Level Parity Matrix

| Legacy Module / Capability | React Replacement | Backend API Dependency | Auth / Role / Scope | Test Coverage | Status | Remaining Gap & Retirement Blocker |
|---|---|---|---|---|---|---|
| `v2-dashboard.js` (Dashboard KPIs) | `DashboardPage.jsx` (`/dashboard`) | `GET /api/v1/command-centre/*` | `org.read` + D-17 BU/City/Zone scope | `stage10_1`, `phase10_4` | **PARTIAL PARITY** | Widgets #8/#9 & `050` non-global scopes **DATABASE BLOCKED** (`050`, `053`, `054`) |
| `v2-customers.js` (CRM, Vehicles, Solar, Locations) | `CustomersPage.jsx` (`/customers`) | `POST /api` (`getAllCustomers`, `saveCustomer`, etc.) | `crm.customers.read/manage` + D-17 scope | `phase8_browser_e2e` | **PARITY VERIFIED** | Live staging PG UAT (**NOT VERIFIED** on live Neon) |
| `v2-leads.js` (Pipeline & Conversion) | `LeadsPage.jsx` (`/leads`) | `POST /api` (`getLeads`, `convertLead`) | `crm.leads.read/manage` + D-17 scope | `phase8_browser_e2e`, `leads_convert_catalog` | **PARITY VERIFIED** | Live staging PG UAT |
| `v2-see-services.js`, `v2-see-addons.js` | `CataloguePage.jsx` (`/catalogue`) | `POST /api` (`getServices`, `saveService`, `getAddons`, `saveAddon`) | `ops.bookings.manage` | `phase8_browser_e2e` | **PARITY VERIFIED** | `/api/v1/catalogue/*` versioning **DATABASE BLOCKED** (`052`) |
| `v2-see-packages.js`, `v2-hybrid-packages.js` | `PricingPackagesPage.jsx` (`/pricing`) | `POST /api` (`getPackages`, `savePackage`) + `/api/v1/catalogue/pricing/quote` | `ops.bookings.manage` | `phase8_browser_e2e` | **PARTIAL PARITY** | Quote engine in-memory (**DATABASE BLOCKED** `052`, **POLICY BLOCKED** `D-01`/`D-02`/`D-11`) |
| `v2-bookings.js`, `v2-assign-jobs.js` | `BookingsPage.jsx` (`/bookings`) | `POST /api` (`getBookings`, `createBooking`, `cancelAndSettleBooking`, `assignSpecialJob`) | `ops.bookings.manage` + D-17 scope | `stage10_2`, `phase8_browser_e2e` | **PARTIAL PARITY** | 15-min slot locks & closures **DATABASE BLOCKED** (`053`, `D-05`/`D-13`) |
| `v2-clean-reports.js`, `v2-special-jobs.js`, `v2-sequence.js` | `OperationsPage.jsx` (`/operations`) | `POST /api` (`getDailyCleanReports`, `getSpecialJobs`, `getAllRoutes`, `createTempRouteAssignment`) | `ops.work.verify`, `ops.routes.manage` | `stage10_2`, `phase8_browser_e2e` | **PARITY VERIFIED** | Live SSE tracking parity (**NOT VERIFIED** on staging) |
| `v2-track-staff.js` (Live GPS Map) | Partial in `OperationsPage.jsx` | `/api/staff-ping-stream` | `ops.work.verify` | `test_staff_tracking_api` | **PARTIAL PARITY** | Live GPS stream parity with `staff-react/` (**POLICY BLOCKED** `D-15`) |
| `v2-contracts.js` (DCC & Solar AMC) | `ContractsPage.jsx` (`/contracts`) | `POST /api` (`getBookings`, `getConsumablesWatchlist`) | `ops.contracts.read` | `stage10_2`, `phase8_browser_e2e` | **PARTIAL PARITY** | Solar AMC visit tree & carry-forward **DATABASE BLOCKED** (`054`, `D-03`–`D-08`) |
| `v2-staff.js`, `v2-staff-attendance.js` | `StaffPage.jsx` (`/staff`) | `POST /api` (`getStaffList`, `adminGetStaffAttendance`, `adminUpdateAttendanceStatus`) | `workforce.staff.read`, `ops.attendance.manage` | `stage10_3`, `stage10_3_browser_e2e` | **PARTIAL PARITY** | Leave request approval **DATABASE BLOCKED** (`056`) |
| `v2-payments.js`, `v2-finance.js` | `FinancePage.jsx` (`/finance`) | `POST /api` (`getPayments`, `recordPayment`, `verifyStaffPayment`, `allocatePayment`) | `finance.ar.view`, `finance.payment.record` | `stage10_3`, `stage10_3_browser_e2e` | **PARTIAL PARITY** | GST invoices, refunds & reconciliation **DATABASE BLOCKED** (`055`) & **POLICY BLOCKED** (`D-12`, `D-13`) |
| `v2-workforce.js` (Payroll) | `PayrollPage.jsx` (`/payroll`) | `/api/v1/payroll/*` | `workforce.payroll.view` | `stage10_3`, `stage10_3_browser_e2e` | **DATABASE BLOCKED** | In-memory only until `056` + **POLICY BLOCKED** (`D-09`, `D-10`) |
| `v2-security.js` (Security Center & Settings) | `SecuritySettingsPage.jsx` (`/security`) | `POST /api` (`getAdminSecurityOverview`, `revokeAdminDevice`, `saveAdminSettings`) | `admin.users.manage`, `org.bu.manage` | `stage10_3`, `test_admin_security_basic_01_qa` | **PARITY VERIFIED** | Live staging PG UAT |
| `v2-playground.js` (`ui-lab`) | Intentionally excluded from prod nav | None | Dev-only | `stage10_1` | **PARITY VERIFIED** | Retained in Vanilla only |
| `staff-portal.js` (PIN Login, Today, Jobs, Attendance, Offline) | `staff-react/` (`/staff/react`) | `POST /api` (`verifyStaffPin`, `getStaffData`, `syncCompletions`, `submitStaffCheckIn`) | Staff `HttpOnly` cookie + CSRF + IDOR guard | `phase9_staff_pwa`, `phase9_browser_e2e` | **PARITY VERIFIED** | Physical Android/iOS acceptance (**NOT VERIFIED**), `UX-SEC-01` staging check |
| `staff-portal.js` (Live GPS Ping Telemetry) | Not in `staff-react/` | `/api/staff-ping-stream` | Staff session | `test_staff_tracking_api` | **MISSING** | **POLICY BLOCKED** (`D-15`: port vs deprecate) |
