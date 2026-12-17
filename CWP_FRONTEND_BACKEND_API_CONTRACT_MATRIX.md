# CWP Frontend-to-Backend API Contract Matrix

**Audit Date (`Asia/Kolkata`):** `2026-12-17`  
**Baseline:** `main` @ `f0fad2b`  
**Scope:** Every API call in `admin-react/src/` and `staff-react/src/` mapped against `routes/v1/*Router.js` and `server.js`.

---

## 1. Admin React (`/admin` — `admin-react/src/`)

### A. Auth & Shell (`authContext.jsx`, `AdminShell.jsx`)
| Frontend File & Line | Method & Endpoint / Action | Backend Handler | Perm / Auth | Status | Notes |
|---|---|---|---|---|---|
| `authContext.jsx:32` | `GET /api/v1/auth/session` | `authRouter.js:8` | Admin session | `VERIFIED` | Returns `role`, `isSuperadmin`, `permissions`, `scope`. |
| `authContext.jsx:55` | `POST /api` (`verifyAdminSession`) | `server.js` | Admin cookie | `VERIFIED` | Legacy session check + CSRF hydration. |
| `authContext.jsx:99-103` | `POST /api` (`verifyAdminPassword`) | `server.js` | Public (`csrfExempt`) | `VERIFIED` | Login endpoint. |
| `authContext.jsx:131` | `POST /api` (`getAdminCaptcha`) | `server.js` | Public | `VERIFIED` | Captcha challenge. |
| `authContext.jsx:139` | `POST /api` (`logoutAdmin`) | `server.js` | Admin | `VERIFIED` | Revokes session. |
| `AdminShell.jsx:27` | `GET /api/v1/notifications?unreadOnly=false&limit=20` | `notificationsRouter.js:21` | `org.read` + BU/City | `OPEN` (`P2-DEF-005`) | Shared `is_read` boolean across recipients. |
| `AdminShell.jsx:40` | `POST /api/v1/notifications/:id/read` | `notificationsRouter.js:84` | `org.read` + BU/City | `OPEN` (`P2-DEF-005`) | Marks row read globally for all admins. |
| `AdminShell.jsx:48` | `POST /api/v1/notifications/read-all` | `notificationsRouter.js:57` | `org.read` + BU/City | `OPEN` (`P2-DEF-005`) | Marks all scoped rows read globally. |
| `AdminShell.jsx:69` | `GET /api/admin-realtime-stream` (SSE) | `server.js` | Admin cookie | `VERIFIED` | Emits `ADMIN_NOTIFICATION` on `emitAdminNotification`. |
| `AdminShell.jsx:124-125` | `POST /api` (`getAllCustomers`, `getLeads`) | `server.js` | Admin + D-17 | `VERIFIED` | Global `Ctrl+K` quick search. |

### B. Command Centre (`DashboardPage.jsx`)
| Frontend File & Line | Method & Endpoint / Action | Backend Handler | Perm / Auth | Status | Notes |
|---|---|---|---|---|---|
| `DashboardPage.jsx:384` | `GET /api/v1/org/business-units` | `orgRouter.js:23` | `org.read` | `VERIFIED` | BU-filtered for non-superadmin. |
| `DashboardPage.jsx:392` | `GET /api/v1/org/cities` | `orgRouter.js:58` | `org.read` | `VERIFIED` | BU/City-filtered. |
| `DashboardPage.jsx:399` | `GET /api/v1/org/zones` | `orgRouter.js:99` | `org.read` | `OPEN` (`P2-DEF-004`) | Unfiltered by BU when `cityId` omitted for `business_unit_admin`. |
| `DashboardPage.jsx:415` | `GET /api/v1/command-centre/overview` | `commandCentreRouter.js:33` | `org.read` | `VERIFIED` | Live KPI aggregation. |
| `DashboardPage.jsx:421` | `GET /api/v1/command-centre/alerts` | `commandCentreRouter.js:38` | `org.read` | `VERIFIED` | Live exception alerts. |

### C. Customers & Leads (`CustomersPage.jsx`, `CustomerFormDialog.jsx`, `CustomerProfileDrawer.jsx`, `CustomerArchiveDialog.jsx`, `LeadsPage.jsx`)
| Frontend File & Line | Method & Endpoint / Action | Backend Handler | Perm / Auth | Status | Notes |
|---|---|---|---|---|---|
| `CustomersPage.jsx:62` | `POST /api` (`getAllCustomers`) | `server.js` | `crm.customers.read` | `VERIFIED` | Legacy action; PG-backed. |
| `CustomerFormDialog.jsx:204,325,382` | `POST /api` (`lookupPhoneMatch`, `updateCustomer`, `saveCustomer`) | `server.js` | `crm.customers.write` | `VERIFIED` | Uses `/api/v1/org/*` for BU/City/Zone dropdowns. |
| `CustomerArchiveDialog.jsx:44,55` | `POST /api` (`archiveCustomer`, `setCustomerActiveStatus`) | `server.js` | `crm.customers.write` | `VERIFIED` | Soft archive. |
| `CustomerProfileDrawer.jsx:87-367` | `POST /api` (`getCustomerProfile`, `getAuditLogs`, `saveCustomerLocation`, `saveVehicle`, `saveSolarInstallation`, `delete*`) | `server.js` | `crm.customers.*` / `crm.asset.delete` | `VERIFIED` | Mixed legacy `/api` + `/api/v1/*` reads. |
| `CustomerProfileDrawer.jsx:114,385` | `GET /api/v1/catalogue/entitlements/customer/:id`, `/entitlements/:id/ledger` | `catalogueRouter.js:240,316` | `crm.customers.read` | `VERIFIED` | Canonical `052` ledger read. |
| `CustomerProfileDrawer.jsx:130` | `GET /api/v1/contracts?customerId=...` | `contractsRouter.js:101` | `ops.contracts.read` | `VERIFIED` | BU/City scoped. |
| `CustomerProfileDrawer.jsx:140` | `GET /api/v1/finance/customer/:id/summary` | `financeRouter.js:373` | `finance.ar.view` | `VERIFIED` | BU/City scoped. |
| `LeadsPage.jsx:67-141` | `POST /api` (`getLeads`, `saveLead`, `updateLead`, `updateLeadStage`, `addLeadNote`, `convertLead`) | `server.js` | `crm.leads.*` | `VERIFIED` | D-17 UI button gating added in Wave 2. |

### D. Catalogue, Pricing & Contracts (`CataloguePage.jsx`, `PricingPackagesPage.jsx`, `ContractsPage.jsx`)
| Frontend File & Line | Method & Endpoint / Action | Backend Handler | Perm / Auth | Status | Notes |
|---|---|---|---|---|---|
| `CataloguePage.jsx:65-167` | `POST /api` (`getServices`, `getAddons`, `saveService`, `deleteService`, `saveAddon`, `deleteAddon`) | `server.js` | `ops.bookings.manage` | `OPEN` (`GAP-013/014`) | Dual legacy + v1 persistence path. |
| `CataloguePage.jsx:77-205` | `GET/POST /api/v1/catalogue/{services,addons}`, `POST .../:versionId/publish` | `catalogueRouter.js:34-170` | `org.read` / `ops.bookings.manage` | `VERIFIED` | Canonical `052` versioned catalogue. |
| `PricingPackagesPage.jsx:102-211` | `POST /api` (`getPackages`, `getServices`, `getSolarPricingTiers`, `savePackage`, `saveSolarPricingTier`) | `server.js` | `ops.bookings.manage` | `OPEN` (`GAP-015`) | Dual legacy + v1 persistence path. |
| `PricingPackagesPage.jsx:126,205,221,231` | `GET/POST /api/v1/catalogue/packages`, `/:versionId/publish`, `POST /pricing/quote` | `catalogueRouter.js:86-190` | `org.read` / `ops.bookings.manage` | `VERIFIED` | `unitPrice` stripped; server-computed quotes. |
| `ContractsPage.jsx:162,169` | `GET /api/v1/contracts`, `GET /api/v1/contracts/:id/events` | `contractsRouter.js:101,150` | `ops.contracts.read` | `VERIFIED` | `054` PG-backed. |
| `ContractsPage.jsx:272` | `POST /api/v1/contracts/:id/{suspend,resume,cancel,renew}` | `contractsRouter.js:291-398` | `ops.contracts.manage` | `OPEN` | Missing UI for `POST /` (create), `/:id/activate`, `/:id/terminate`, `/:id/amend`, `GET /:id/reconcile`. |
| `ContractsPage.jsx:291` | `POST /api/v1/contracts/:id/inspections` | `contractsRouter.js:464` | `ops.contracts.manage` | `VERIFIED` | Solar AMC inspection recording. |

### E. Bookings, Routes & Operations (`BookingsPage.jsx`, `RoutesPage.jsx`, `OperationsPage.jsx`)
| Frontend File & Line | Method & Endpoint / Action | Backend Handler | Perm / Auth | Status | Notes |
|---|---|---|---|---|---|
| `BookingsPage.jsx:283` | `GET /api/v1/bookings/slots` | `bookingsRouter.js:65` | `org.read` | `OPEN` (`P2-DEF-001`, `P2-DEF-005`) | Tab crashes UI (`BookingsPage.jsx:1176`); backend omits BU/City filter on `slot_reservations`. |
| `BookingsPage.jsx:518,531` | `POST /api/v1/bookings/calendar/{config,closures}` | `bookingsRouter.js:86,114` | `org.zone.manage` | `OPEN` (`P2-DEF-005`) | Inserts duplicate `operating_hours` rows; raw `db.query` without `assertReady`. |
| `BookingsPage.jsx:214-506` | `POST /api` (`getBookings`, `createBooking`, `updateBooking`, `cancelAndSettleBooking`, `createServiceJob`, `assignSpecialJob`, `rescheduleServiceJob`) | `server.js` | `ops.bookings.manage` | `VERIFIED` | `assignedDccStaffId` optional for DCC; bridged to `052` ledger. |
| `RoutesPage.jsx:52-186` | `POST /api` (`getAllRoutes`, `getUnassignedDccVehicles`, `createRoute`, `updateRoute`, `reorderRouteStops`, `removeStopFromRoute`, `addStopToRoute`) | `server.js` | `ops.routes.manage` | `VERIFIED` | Legacy `/api` actions; PG-backed. |
| `OperationsPage.jsx:196-441` | `POST /api` (`getDailyCleanReports`, `updateDailyCleanReportStatus`, `generateDccDailyJobs`, `verifySpecialJob`, `completeSpecialJob`, `reopenSpecialJob`, `cancelSpecialJob`, `createTempRouteAssignment`, `endTempRouteAssignment`) | `server.js` | `ops.work.verify` / `ops.routes.manage` | `VERIFIED` | Mandatory override reason + `audit_logs` + `052` entitlement bridge. |

### F. Workforce, Finance, Payroll & Security (`StaffPage.jsx`, `FinancePage.jsx`, `PayrollPage.jsx`, `SecuritySettingsPage.jsx`)
| Frontend File & Line | Method & Endpoint / Action | Backend Handler | Perm / Auth | Status | Notes |
|---|---|---|---|---|---|
| `StaffPage.jsx:251` | `GET /api/v1/workforce/leave-requests` | **MISSING** | — | `OPEN` (`P2-DEF-002`) | Returns `404`; UI silently returns empty list. |
| `StaffPage.jsx:418,443` | `POST /api/v1/workforce/leave-requests`, `POST .../review` | `workforceRouter.js:333,343` | `ops.attendance.manage` / `workforce.leave.approve` | `VERIFIED` | PG-backed (`056`). |
| `StaffPage.jsx:358,386` | `POST /api/v1/workforce/attendance/{verify,override}` | `workforceRouter.js:275,285` | `workforce.attendance.{verify,override}` | `VERIFIED` | PG-backed (`045`/`056`). |
| `StaffPage.jsx:185-397` | `POST /api` (`getStaffList`, `adminGetStaffAttendance`, `toggleStaffActive`, `resetStaffPin`, `unlockStaff`, `adminUpdateAttendanceStatus`) | `server.js` | `staff.manage` / `staff.pin.reset` | `VERIFIED` | Dual legacy + v1 attendance paths. |
| `FinancePage.jsx:204,213,220` | `GET /api/v1/finance/{invoices,reconcile,customer/:id/summary}` | `financeRouter.js:257,373,820` | `finance.ar.view` | `OPEN` (`P2-DEF-004`) | `/reconcile` ignores `businessUnitId` in SQL. |
| `FinancePage.jsx:317-432` | `POST /api/v1/finance/invoices/:id/{credit-note,write-off}`, `/billing/contract`, `/refunds`, `/refunds/:id/{approve,process}` | `financeRouter.js:331-800` | `finance.payment.record` / `finance.refund.approve` | `OPEN` (`P2-DEF-004`) | Missing `assertBusinessUnitAccess` on target records in 5 mutations; `/refunds/:id/approve` fail-closed (`D-13`). |
| `FinancePage.jsx:458` | `POST /api/v1/finance/gst-policy` | `financeRouter.js:226` | `finance.gst.policy.manage` | `VERIFIED` | `superadmin` only (`D-12`). |
| `PayrollPage.jsx:85-165` | `GET/POST /api/v1/payroll/compensation-rules*`, `/runs*` | `payrollRouter.js:42-262` | `workforce.payroll.*` / `workforce.compensation.manage` | `VERIFIED` | `D-10` fuel/proration remains fail-closed. |
| `SecuritySettingsPage.jsx:78-142` | `GET/POST/PATCH/DELETE /api/v1/org/{business-units,cities,zones,teams}` | `orgRouter.js:23-232` | `org.{bu,city,zone}.manage` | `OPEN` (`P2-DEF-004`) | `GET /zones` lacks BU filter for BU-scoped roles. |

---

## 2. Staff PWA (`/staff` — `staff-react/src/`)

| Frontend File & Line | Method & Endpoint / Action | Backend Handler | Perm / Auth | Status | Notes |
|---|---|---|---|---|---|
| `useStaffRoster.js:39` | `GET /api/v1/workforce/me/today?date=...` | `workforceRouter.js:40` | `ops.attendance.self` (`cleaner`) | `VERIFIED` | D-18 zero-salary enforced. |
| `AttendancePage.jsx:132` | `POST /api/v1/workforce/leave-requests` | `workforceRouter.js:333` | `workforce.leave.request` (`cleaner`) | `OPEN` (`P2-DEF-002`) | Persists to DB, but Admin `StaffPage` cannot list it (`GET` 404). |
| `JobsPage.jsx:441` | `POST /api` (`startSpecialJob`) | `server.js:10777` | Staff session + assigned | `OPEN` (`P2-DEF-003`) | Queued offline as `special_start`, but `syncEngine.jsx` skips `special_start`. |
| `JobsPage.jsx:342,516,525,602` | `POST /api` (`recordDailyCleanWithPhoto`, `uploadSpecialJobProofPhotos`, `completeSpecialJob`, `failServiceJob`) | `server.js` | Staff session + assigned | `VERIFIED` | Fail-closed photo upload; `syncCompletions` handles `daily_clean` & `special_complete`. |
| `syncEngine.jsx:61,99-101` | `POST /api` (`syncCompletions`, `submitStaffCheckIn`, `submitStaffCheckOut`, `failServiceJob`) | `server.js` | Staff session | `OPEN` (`P2-DEF-003`) | Missing `special_start` in `actionMap`. |
| `staffAuthContext.jsx:24-176` | `POST /api` (`verifyStaffPin`, `getStaffData`, `getStaffAttendanceStatus`, `logoutStaff`) | `server.js` | Staff cookie/PIN | `VERIFIED` | HttpOnly `cwp_stf_sess` + CSRF `cwp_stf_csrf`. |
