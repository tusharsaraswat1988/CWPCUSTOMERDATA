# CWP Legacy Parity and Retirement Readiness Matrix

**Document ID:** `CWP_LEGACY_PARITY_AND_RETIREMENT_READINESS`  
**Date (`Asia/Kolkata`):** `2026-12-16`  
**Policy:** Documentation only. No legacy modules, compatibility routes, or transitional Staff Bearer flows have been removed.

---

## 1. Admin Portal Parity Matrix (Vanilla `/admin` vs React `/admin/react`)

| Capability | Vanilla Module (`public/admin-v2/`) | React Replacement (`admin-react/`) | API Dependency | Security Dependency | Test Coverage | Remaining Gaps & Retirement Blocker |
|---|---|---|---|---|---|---|
| **Command Centre / Dashboard** | `v2-dashboard.js` | `DashboardPage.jsx` (`/dashboard`) | `GET /api/v1/command-centre/*` | D-17 `org.read` + BU/City/Zone scope | `stage10_1`, `phase8_browser_e2e` | Widgets #8/#9 & `050` non-global scopes `unavailable` until `050`/`053`/`054` |
| **Customers & Assets** | `v2-customers.js` | `CustomersPage.jsx` (`/customers`) | `POST /api` (`getAllCustomers`, `saveCustomer`, etc.) | `crm.customers.read`, CSRF | `phase8_browser_e2e` | Live staging PG UAT |
| **Leads & Pipeline** | `v2-leads.js` | `LeadsPage.jsx` (`/leads`) | `POST /api` (`getLeads`, `convertLead`) | `crm.leads.read`, CSRF | `phase8_browser_e2e` | Live staging PG UAT |
| **Services & Add-ons** | `v2-see-services.js`, `v2-see-addons.js` | `CataloguePage.jsx` (`/catalogue`) | `POST /api` + `/api/v1/catalogue/*` | `ops.bookings.manage` | `phase8_browser_e2e` | `/api/v1/catalogue/*` in-memory until `052` |
| **Pricing & Packages** | `v2-see-packages.js` | `PricingPackagesPage.jsx` (`/pricing`) | `POST /api` + `/api/v1/catalogue/quote` | `ops.bookings.manage` | `phase8_browser_e2e` | `052` PG adapter wiring |
| **Bookings & Calendar** | `v2-bookings.js`, `v2-route.js` | `BookingsPage.jsx` (`/bookings`) | `POST /api` + `/api/v1/bookings/slots` | `ops.bookings.manage` | `stage10_2`, `phase8_browser_e2e` | 15-min slot locks & closures in-memory until `053` |
| **Operations & DCC** | `v2-clean-reports.js`, `v2-special-jobs.js`, `v2-tracking.js` | `OperationsPage.jsx` (`/operations`) | `POST /api` (`getDailyCleanReports`, `getSpecialJobs`, `getAllRoutes`) | `ops.work.verify`, `ops.routes.manage` | `stage10_2`, `phase8_browser_e2e` | Live SSE tracking parity check on staging |
| **Contracts & Entitlements** | `v2-contracts.js` | `ContractsPage.jsx` (`/contracts`) | `POST /api` + `/api/v1/contracts/*` | `ops.contracts.read` | `stage10_2`, `phase8_browser_e2e` | Solar AMC visit tree & carry-forward in-memory until `054` |
| **Staff & Attendance** | `v2-staff.js`, `v2-workforce.js` | `StaffPage.jsx` (`/staff`) | `POST /api` + `/api/v1/workforce/*` | `workforce.staff.read`, `ops.attendance.manage` | `stage10_3`, `stage10_3_browser_e2e` | Leave requests in-memory until `056` |
| **Finance & Billing** | `v2-payments.js`, `v2-finance.js` | `FinancePage.jsx` (`/finance`) | `POST /api` + `/api/v1/finance/*` | `finance.ar.view`, `finance.payment.record` | `stage10_3`, `stage10_3_browser_e2e` | GST invoices/refunds in-memory until `055` + `D-12`/`D-13` |
| **Payroll** | `v2-workforce.js` | `PayrollPage.jsx` (`/payroll`) | `/api/v1/payroll/*` | `workforce.payroll.view` | `stage10_3`, `stage10_3_browser_e2e` | In-memory until `056` + `D-09`/`D-10` |
| **Security & Settings** | `v2-security.js`, `v2-settings.js` | `SecuritySettingsPage.jsx` (`/security`) | `POST /api` (`getAdminSecurityOverview`, `saveAdminSettings`) | `admin.users.manage`, `org.bu.manage` | `stage10_3`, `test_admin_security_basic_01_qa` | Live staging PG UAT |

---

## 2. Staff Portal Parity Matrix (Vanilla `/staff` vs React `/staff/react`)

| Capability | Vanilla Module (`Index.html`, `public/js/staff-portal.js`) | React Replacement (`staff-react/`) | API & Security Dependency | Test Coverage | Retirement Blocker |
|---|---|---|---|---|---|
| **Auth & Session** | `localStorage`/`sessionStorage` `cwp_staff_token` + Bearer | `StaffLoginGate.jsx` (`HttpOnly` `cwp_stf_sess` + `X-CSRF-Token`) | `verifyStaffPin`, `logoutStaff` | `phase9_staff_pwa`, `phase9_browser_e2e` | `UX-SEC-01` staging cookie check & physical device acceptance |
| **Today & Route Progress** | `staff-portal.js` | `TodayPage.jsx` | `getStaffData`, `getStaffAttendanceStatus` | `phase9_staff_pwa`, `phase9_browser_e2e` | Physical Android/iOS acceptance |
| **DCC & Special Jobs** | `staff-portal.js` | `JobsPage.jsx` | `recordDailyCleanWithPhoto`, `completeSpecialJob`, `failServiceJob` | `phase9_browser_e2e` | iOS HEIC / camera upload verification on staging |
| **Offline Queue** | None (misleading copy) | `offlineStore.js` + `syncEngine.jsx` (IndexedDB + `syncCompletions`) | `syncCompletions` (`clientMutationId`) | `phase9_browser_e2e` | Real Airplane-mode & 3G/4G staging test |
| **Attendance** | `staff-portal.js` | `AttendancePage.jsx` | `submitStaffCheckIn`, `submitStaffCheckOut` | `phase9_browser_e2e` | Real GPS & selfie upload test on physical devices |
| **Live GPS Ping Telemetry** | `/api/staff-ping-stream` in `staff-portal.js` | **Not ported** | `recordStaffHeartbeat` | `test_staff_tracking_api.js` | `D-15` decision on porting vs deprecating |

---

## 3. Legacy Retirement Readiness Verdict

- **Legacy Portal (`public/js/app.js`, `public/css/style.css`):** Not loaded by `/admin`; retained for rollback safety until Original Phase 11 sign-off.
- **Vanilla Admin V2 (`public/admin-v2/`) & Vanilla `/staff`:** **MUST NOT BE RETIRED YET.** Blocked by: (1) Migrations `049`–`056` + Track B PG adapter cutover, (2) Physical Android/iOS Staff PWA acceptance (`CWP_STAFF_PWA_ACCEPTANCE_CHECKLIST.md`), (3) `UX-SEC-01` staging verification before retiring transitional Staff Bearer tokens, and (4) Owner sign-off on `D-01`–`D-20` and Original Phase 11 UAT.
