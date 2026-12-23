# CWP — Master Frontend Product Audit

**Project:** CWP MINOR App (React Admin + React Staff PWA)  
**Architecture Authority:** `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` (v1.2)  
**Target Environment Audited:** Local `server.js` + Vite Production Bundles (`public/admin-react`, `public/staff-react`) + Neon DB-DEV (`ep-weathered-frost-bi6gwflo`, schema `075`)  
**Audit Date:** 2026-12-21  

---

## 1. Executive Summary

A full product, architecture, API-to-UI, and live Chromium Playwright audit was conducted across the CWP React Admin portal (`/admin/*`, 13 registered modules + 404 + redirects) and the React Staff PWA (`/staff/*`, 4 screens + 404 + offline/sync).

### Baseline Findings Summary
- **P0 Critical Runtime Failures:**
  1. **`/admin/operations` crashed on load (`ErrorBoundary: TypeError: R.filter is not a function`)**: `GET /api/v1/ops/dcc/reports` in `routes/v1/opsRouter.js` wrapped the object returned by `dccDailyJobsRepo.queryDailyJobs()` inside `{ records: scoped }`, producing `{ records: { records: [...] } }` for superadmin (and crashing `.filter()` for non-superadmin). `OperationsPage.jsx` also lacked `Array.isArray(...)` guards and read `.vehicles` instead of `.unassigned` for unassigned DCC vehicles.
  2. **`GET /api/v1/ops/routes/temp-assignments?activeOnly=true` returned HTTP 500**: `routes/v1/opsRouter.js:86` called `repos.routes.listTempAssignments({ activeOnly })`, a method that does not exist on `db/repositories/routesRepo.js` (the actual method is `findActiveTempAssignments`).
  3. **`GET /api/v1/workforce/me/history` (and `/staff/:id/history`) returned HTTP 500**: `routes/v1/workforceRouter.js:66,454` passed an options object as the first argument to `staffPortalService.getStaffServiceHistory(staffCodeOrId, options)`, causing `Staff member '[object Object]' not found.` on `/staff/profile`.
- **P1 Missing / Unintegrated Frontend Workflows (Backend APIs Already Supported):**
  1. **Staff PWA (`ProfilePage.jsx`):** Missing **Fuel & Travel Claims** self-service (`GET/POST /api/v1/payroll/fuel-claims`, explicitly authorized for `cleaner` role).
  2. **Staff PWA (`TodayPage.jsx`):** Missing **Pending Operational Assignments & Accept** (`GET /api/v1/workforce/me/assignments`, `POST /api/v1/workforce/me/assignments/:id/accept`), plus raw Zone UUID rendered in header subtitle.
  3. **Admin CRM (`CustomersPage.jsx`):** Missing **Duplicate Customer Detection & Merge** (`GET /api/v1/crm/customers/duplicates`, `POST /api/v1/crm/customers/merge`).
  4. **Admin Finance (`FinancePage.jsx`):** Missing **Receiving Accounts Creation** (`POST /api/v1/finance/receiving-accounts`), **Financial Subledger Entries** (`GET /api/v1/finance/ledger`), and **Outstanding Receivables** (`GET /api/v1/finance/receivables`).
  5. **Admin Bookings (`BookingsPage.jsx`):** Missing **Closure Impact Preview** (`POST /api/v1/bookings/calendar/closures/preview`) and **Calendar Change History** (`GET /api/v1/bookings/calendar/history`).
  6. **Admin Solar Contracts (`SolarContractsVisitsTab.jsx`):** Missing **Expire Solar Contract** action (`POST /api/v1/contracts/:id/solar-expire`) for active contracts.
- **P2 Legacy Code & Silent Error Swallowing:**
  1. **`staff-react/src/lib/apiClient.js`:** Retained dead `postStaffAction` calling retired `fetch('/api', ...)`, imported by `useStaffRoster.js` and `staffAuthContext.jsx`.
  2. **`staff-react/src/modules/StaffSolarVisitsPanel.jsx`:** `.catch(() => ({ visits: [] }))` silently swallowed API/network errors, preventing React Query `isError` + `Retry` rendering.
- **Legacy Portal Retirement Verification:**
  - `public/admin-v2/*`, `public/js/app.js`, `public/js/staff-*.js`, `public/css/style.css`, `public/css/staff-*.css`, and `POST /api` are confirmed retired.
  - Legacy URLs (`/admin-v2`, `/admin/v2`, `/admin/react`, `/staff/react`) all return `302` redirects to `/admin` or `/staff`.

---

## 2. Complete Admin Route Inventory (`admin-react/src/shell/routeRegistry.js`)

| Route | Group | Module | D-17 Permission(s) | Baseline Browser Status |
|---|---|---|---|---|
| `/admin/dashboard` | Command Centre | `DashboardPage.jsx` | `org.read` | PASS (0 errors, 12 live PG widgets) |
| `/admin/customers` | Customers & Assets | `CustomersPage.jsx` | `crm.customers.read` | PASS (missing Duplicate/Merge UI) |
| `/admin/leads` | Sales & Catalogue | `LeadsPage.jsx` | `crm.leads.read` | PASS |
| `/admin/catalogue` | Sales & Catalogue | `CataloguePage.jsx` | `ops.bookings.manage` | PASS |
| `/admin/pricing` | Sales & Catalogue | `PricingPackagesPage.jsx` | `ops.bookings.manage` | PASS |
| `/admin/contracts` | Sales & Catalogue | `ContractsPage.jsx` | `ops.contracts.read` | PASS (Solar Expire missing) |
| `/admin/bookings` | Bookings & Operations | `BookingsPage.jsx` | `ops.bookings.manage` | PASS (Calendar History & Closure Preview missing) |
| `/admin/routes` | Bookings & Operations | `RoutesPage.jsx` | `ops.routes.manage`, `ops.work.verify` | PASS |
| `/admin/operations` | Bookings & Operations | `OperationsPage.jsx` | `ops.work.verify`, `ops.routes.manage` | **FAIL (P0 Crash: `R.filter is not a function` + 500 on `/ops/routes/temp-assignments`)** |
| `/admin/staff` | Workforce | `StaffPage.jsx` | `workforce.staff.read`, `staff.manage`, `ops.attendance.manage`, `workforce.attendance.verify`, `workforce.leave.approve` | PASS |
| `/admin/finance` | Finance | `FinancePage.jsx` | `finance.ar.view`, `finance.payment.record`, `finance.allocation.reverse`, `finance.refund.approve`, `finance.gst.policy.manage` | PASS (Receiving Accounts create, Subledger & Receivables views missing) |
| `/admin/payroll` | Finance | `PayrollPage.jsx` | `workforce.payroll.view` | PASS |
| `/admin/security` | Security & Settings | `SecuritySettingsPage.jsx` | `admin.users.manage`, `org.bu.manage` | PASS |
| `/admin/*` (404) | Admin | `NotFoundPage` | Authenticated | PASS |

---

## 3. Complete Staff PWA Route Inventory (`staff-react/src/App.jsx`)

| Route | Module | Baseline Browser Status | Notes |
|---|---|---|---|
| `/staff/today` | `TodayPage.jsx` | PASS | Missing `/me/assignments` accept UI; raw Zone UUID in subtitle |
| `/staff/jobs` | `JobsPage.jsx` + `StaffSolarVisitsPanel.jsx` | PASS | `StaffSolarVisitsPanel` swallowed errors via `.catch(() => ({ visits: [] }))` |
| `/staff/attendance` | `AttendancePage.jsx` | PASS | Geofence readiness, selfie punch, offline queue, leave request working |
| `/staff/profile` | `ProfilePage.jsx` | **FAIL (P0: HTTP 500 on `/me/history`)** | `[object Object]` error on history; missing Fuel Claims self-service |
| `/staff/*` (404) | `StaffNotFound` | PASS | Clean fallback to `/staff/today` |

---

## 4. API-to-UI Integration Gap Matrix

| Domain | Canonical Endpoint | Backend Support | Baseline UI Status | Remediation Action |
|---|---|---|---|---|
| Ops DCC | `GET /api/v1/ops/dcc/reports` | `opsRouter.js` + `dccDailyJobsRepo` | Broken (`{ records: { records: [] } }`) | Fixed `opsRouter.js` & `OperationsPage.jsx` |
| Ops Routes | `GET /api/v1/ops/routes/temp-assignments` | `opsRouter.js` + `routesRepo` | Broken (`500` missing method) | Fixed `opsRouter.js` to call `findActiveTempAssignments` |
| Staff History | `GET /api/v1/workforce/me/history` | `workforceRouter.js` + `staffPortalService` | Broken (`500` `[object Object]`) | Fixed `workforceRouter.js` argument order |
| Staff Fuel | `GET/POST /api/v1/payroll/fuel-claims` | `payrollRouter.js` (`cleaner` role) | Missing in Staff PWA | Added Fuel Claims card in `ProfilePage.jsx` |
| Staff Assign | `GET/POST /api/v1/workforce/me/assignments` | `workforceRouter.js` | Missing in Staff PWA | Added Pending Assignments & Accept in `TodayPage.jsx` |
| CRM Merge | `GET /api/v1/crm/customers/duplicates`, `POST /merge` | `crmRouter.js` + `crmService` | Missing in Admin CRM | Added Duplicates & Merge dialog in `CustomersPage.jsx` |
| Finance | `POST /api/v1/finance/receiving-accounts`, `GET /ledger`, `GET /receivables` | `financeRouter.js` | Missing in Admin Finance | Added Receiving Accounts, Subledger & Receivables in `FinancePage.jsx` |
| Bookings | `GET /api/v1/bookings/calendar/history`, `POST /closures/preview` | `bookingsRouter.js` | Missing in Admin Bookings | Added Calendar History & Closure Preview in `BookingsPage.jsx` |
| Solar | `POST /api/v1/contracts/:id/solar-expire` | `contractsRouter.js` | Missing in Solar Tab | Added Expire button in `SolarContractsVisitsTab.jsx` |
| Customer Portal | `GET /api/v1/contracts/my`, `GET /api/v1/finance/my` | `contractsRouter.js`, `financeRouter.js` | Customer-scoped (out of Admin/Staff scope) | Documented as customer-portal APIs |
| Workforce Admin | `GET/POST /staff/:id/kyc`, `POST /staff/:id/transfer`, `/shifts`, `/assignments`, `/substitutions`, `/unassigned-alerts`, `/workload` | `workforceRouter.js` | Not yet wired in `StaffPage.jsx` | Documented for next Admin Workforce UX enhancement |
| Bookings Slots | `POST /api/v1/bookings/slots/reserve` | `bookingsRouter.js` | Not yet wired in `BookingsPage.jsx` | Documented (booking creation handles slot assignment) |
| Catalogue | `POST /api/v1/catalogue/entitlements/issue` | `catalogueRouter.js` | Not yet wired in `ContractsPage.jsx` | Documented (contract activation issues entitlements automatically) |
| Contracts | `GET /api/v1/contracts/:id/reconciliation` | `contractsRouter.js` | Not yet wired in `ContractsPage.jsx` | Documented for contract detail drawer enhancement |

---

## 5. Responsive & Accessibility Findings

- **Desktop Admin (`1440x900`):** All 14 routes render with `scrollWidth === 1440` (`overflowX: false`).
- **Mobile Admin (`390x844`):** Tested `/admin/dashboard`, `/admin/bookings`, `/admin/operations`, `/admin/finance` — all `scrollWidth === 390` (`overflowX: false`).
- **Mobile Staff (`390x844`):** All 5 routes render with `scrollWidth === 390` (`overflowX: false`), `min-h-11` (`44px+`) touch targets, and bottom 4-tab navigation.
- **Screenshots:** Baseline evidence saved in `<Artifact Directory>/screenshots/baseline/` and post-remediation evidence in `<Artifact Directory>/screenshots/verified/`.
