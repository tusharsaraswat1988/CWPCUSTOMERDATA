# CWP Phase 10.4 API Contract Inventory

**Document ID:** `CWP_PHASE_10_4_API_CONTRACT_INVENTORY`  
**Date (`Asia/Kolkata`):** `2026-12-16`  
**Verified By:** `tests/test_phase10_4_integration_contracts.js` (71 Admin `POST /api` actions + 13 Staff `POST /api` actions + `/api/v1/*` REST routers)

---

## Persistence Classification Legend

1. **PostgreSQL-backed and verified:** Handler queries `001`–`048` PostgreSQL tables (`pgRepo`), verified via mocked/offline unit & E2E tests (live Neon execution ON HOLD).
2. **In-memory runtime:** Handler operates on `createInMemory*Store()` pending Migrations `050`–`056` and Track B PG adapter wiring.
3. **Mocked/test-only:** Verified via Playwright/HTTP mocks in offline tests.
4. **Unavailable:** Explicitly returns `status: 'unavailable'` (`metrics: null`) when required `050`–`056` schema is absent.
5. **Not verified:** Requires physical device or live staging PostgreSQL.

---

## 1. Authentication & Sessions

| Endpoint / Action | Method | Backend Handler | Frontend Caller | Auth / Role / Scope | Persistence Classification |
|---|---|---|---|---|---|
| `verifyAdminPassword` | `POST /api` | `server.js:3524` + `adminSecurityService` | `authContext.jsx:99` | Public (`HttpOnly` `cwp_adm_sess` + `cwp_csrf`, CAPTCHA/rate-limit) | **PostgreSQL-backed (`001`–`048`)** / Session in-memory+PG |
| `verifyAdminSession` | `POST /api` | `server.js` | `authContext.jsx:55` | Admin cookie | **PostgreSQL-backed (`001`–`048`)** |
| `getAdminCaptcha` | `POST /api` | `server.js:3503` | `authContext.jsx:131` | Public (rate-limited) | **In-memory runtime** (CAPTCHA store) |
| `logoutAdmin` | `POST /api` | `server.js` | `authContext.jsx:139` | Admin cookie + CSRF | **PostgreSQL-backed (`001`–`048`)** |
| `GET /api/v1/auth/session` | `GET` | `routes/v1/authRouter.js:8` | `authContext.jsx:32` | Admin/Staff session; returns D-17 `role`, `permissions`, `scope` | **PostgreSQL-backed (`001`–`048`)** / `050` org scope conditional |
| `verifyStaffPin` | `POST /api` | `server.js` + `authService` | `staffAuthContext.jsx:109` | Public (`HttpOnly` `cwp_stf_sess` + `cwp_stf_csrf`) | **PostgreSQL-backed (`001`–`048`)** |
| `logoutStaff` | `POST /api` | `server.js` | `staffAuthContext.jsx:146` | Staff cookie + CSRF | **PostgreSQL-backed (`001`–`048`)** |

## 2. Dashboard, Command Centre & Org Scope

| Endpoint / Action | Method | Backend Handler | Frontend Caller | Auth / Role / Scope | Persistence Classification |
|---|---|---|---|---|---|
| `/api/v1/command-centre/overview` | `GET` | `commandCentreRouter.js:33` | `DashboardPage.jsx:371`, `BookingsPage`, `ContractsPage`, `OperationsPage` | `org.read` + D-17 BU/City/Zone scope | **Partial PostgreSQL (`001`–`048`) / Unavailable (`050`, `053`, `054`)** |
| `/api/v1/command-centre/alerts` | `GET` | `commandCentreRouter.js:38` | `DashboardPage.jsx:377` | `org.read` + D-17 scope | **Partial PostgreSQL (`001`–`048`)** |
| `/api/v1/org/business-units`, `/cities`, `/zones` | `GET` | `orgRouter.js:19,28,43` | `DashboardPage.jsx:340,348,355`, `SecuritySettingsPage.jsx:69` | `org.read` + D-17 scope | **Unavailable / Conditional on `050`** |

## 3. Leads, Customers & Vehicles

| Endpoint / Action | Method | Backend Handler | Frontend Caller | Auth / Role / Scope | Persistence Classification |
|---|---|---|---|---|---|
| `getLeads`, `saveLead`, `updateLead`, `updateLeadStage`, `addLeadNote`, `convertLead` | `POST /api` | `server.js` + `crmService` | `LeadsPage.jsx`, `AdminShell.jsx:71` | `crm.leads.read` / `crm.leads.manage` + D-17 scope | **PostgreSQL-backed (`001`–`048`)** |
| `getAllCustomers`, `getCustomerProfile`, `getCustomerServiceJobs`, `getCustomerTimeline`, `saveCustomer`, `updateCustomer`, `deleteCustomer`, `saveSolarInstallation`, `deleteSolarInstallation`, `saveCustomerLocation`, `deleteCustomerLocation` | `POST /api` | `server.js` + `customersRepo` | `CustomersPage.jsx`, `BookingsPage.jsx`, `ContractsPage.jsx`, `AdminShell.jsx:70` | `crm.customers.read` / `crm.customers.manage` + D-17 scope | **PostgreSQL-backed (`001`–`048`)** |

## 4. Catalogue, Pricing, Bookings, Operations, DCC & Contracts

| Endpoint / Action | Method | Backend Handler | Frontend Caller | Auth / Role / Scope | Persistence Classification |
|---|---|---|---|---|---|
| `getServices`, `saveService`, `deleteService`, `getAddons`, `saveAddon`, `deleteAddon`, `getPackages`, `getPackageCatalog`, `savePackage` | `POST /api` | `server.js` | `CataloguePage.jsx`, `PricingPackagesPage.jsx`, `BookingsPage.jsx`, `CustomersPage.jsx` | `ops.bookings.manage` | **PostgreSQL-backed (`001`–`048`)** |
| `/api/v1/catalogue/pricing/quote` | `POST` | `catalogueRouter.js:116` | `PricingPackagesPage.jsx:55` | `org.read` + City access + CSRF | **In-memory runtime (`052` pending)** |
| `getBookings`, `createBooking`, `updateBooking`, `getBookingCancellationPreview`, `cancelAndSettleBooking`, `getConsumablesWatchlist`, `getDueConsumables` | `POST /api` | `server.js` + `bookingService` | `BookingsPage.jsx`, `ContractsPage.jsx` | `ops.bookings.manage` / `ops.contracts.read` + D-17 scope | **PostgreSQL-backed (`001`–`048`)** |
| `getSpecialJobs`, `createServiceJob`, `assignSpecialJob`, `reassignSpecialJob`, `verifySpecialJob`, `rescheduleServiceJob`, `cancelSpecialJob` | `POST /api` | `server.js` + `bookingService` | `BookingsPage.jsx`, `OperationsPage.jsx` | `ops.bookings.manage` / `ops.work.verify` + D-17 scope | **PostgreSQL-backed (`001`–`048`)** |
| `getDailyCleanReports`, `updateDailyCleanReportStatus`, `generateDccDailyJobs`, `getUnassignedDccVehicles`, `getAllRoutes`, `getTempRouteAssignments`, `createTempRouteAssignment`, `endTempRouteAssignment` | `POST /api` | `server.js` + `dccService` / `routesRepo` | `OperationsPage.jsx`, `StaffPage.jsx`, `CustomersPage.jsx` | `ops.work.verify` / `ops.routes.manage` + D-17 scope | **PostgreSQL-backed (`001`–`048`)** |

## 5. Staff, Attendance, Finance, Payroll & Security

| Endpoint / Action | Method | Backend Handler | Frontend Caller | Auth / Role / Scope | Persistence Classification |
|---|---|---|---|---|---|
| `getStaffList`, `toggleStaffActive`, `adminGetStaffAttendance`, `adminUpdateAttendanceStatus`, `getStaffServiceHistory`, `getStaffHierarchy` | `POST /api` | `server.js` + `staffRepo` / `staffAttendanceService` | `StaffPage.jsx`, `BookingsPage.jsx`, `OperationsPage.jsx`, `CustomersPage.jsx` | `workforce.staff.read` / `staff.manage` / `ops.attendance.manage` | **PostgreSQL-backed (`001`–`048`)** |
| `getStaffData`, `getStaffAttendanceStatus`, `submitStaffCheckIn`, `submitStaffCheckOut`, `recordDailyCleanWithPhoto`, `enrollSpecialJob`, `startSpecialJob`, `completeSpecialJob`, `failServiceJob`, `syncCompletions`, `getStaffServiceHistory` | `POST /api` | `server.js` + `staffPortalService` / `offlineSyncService` | `staff-react/` (`TodayPage`, `JobsPage`, `AttendancePage`, `ProfilePage`, `syncEngine`) | Staff `HttpOnly` cookie + CSRF (cross-staff IDOR blocked) | **PostgreSQL-backed (`001`–`048`)** |
| `/api/v1/workforce/me/today` | `GET` | `workforceRouter.js:35` | `useStaffRoster.js:39` | `ops.attendance.self` (`cleaner`) | **In-memory runtime (`056` pending)** |
| `getFinanceBootstrap`, `getPayments`, `getPaymentDetails`, `recordPayment`, `verifyStaffPayment`, `allocatePayment`, `reversePaymentAllocation`, `getAuditLogs` | `POST /api` | `server.js` + `paymentService` | `FinancePage.jsx`, `SecuritySettingsPage.jsx` | `finance.ar.view` / `finance.payment.record` / `finance.allocation.reverse` | **PostgreSQL-backed (`001`–`048`)** |
| `/api/v1/payroll/*` | `GET`, `POST` | `payrollRouter.js` | `PayrollPage.jsx` | `workforce.payroll.view` + action perms | **In-memory runtime (`056` pending)** |
| `getAdminSecurityOverview`, `revokeAdminDevice`, `logoutAdminSession`, `logoutOtherAdminSessions`, `getAdminSettings`, `saveAdminSettings` | `POST /api` | `server.js` + `adminSecurityService` | `SecuritySettingsPage.jsx` | `admin.users.manage` / `org.bu.manage` | **PostgreSQL + Session-backed (`001`–`048`)** |
