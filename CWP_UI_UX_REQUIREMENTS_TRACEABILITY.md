# CWP UI/UX Requirements Traceability Matrix

**Document ID:** `CWP_UI_UX_REQUIREMENTS_TRACEABILITY`  
**Date (`Asia/Kolkata`):** `2026-12-16 18:45 +05:30`  
**Phase:** Phase B — Authoritative Documentation Review & Screen-to-Requirement Mapping  

---

## 1. Authoritative Reference Documents Reviewed

1. **Architecture & Product Source of Truth:**
   - `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` (v1.2 — domain separation, multi-city isolation, immutability, no payment gateway)
   - `docs/roadmap/CWP_LEGACY_PARITY_AND_RETIREMENT_READINESS.md` (Admin 12-module & Staff 4-module parity inventory)
2. **Design System & Material Design 3:**
   - `.agents/skills/material-design-3/SKILL.md` (M3 color roles, surface containers, 48x48px touch targets, 8dp grid, Material Symbols)
   - `CWP_UNIFIED_DESIGN_SYSTEM_PLAN.md` (CWP Aura Design System, WCAG 2.2 AA, Poppins + Noto Sans Devanagari `line-height: 1.5`, Material Symbols Outlined)
   - `docs/design-system/03-design-system-specification.md` & `06-responsive-and-accessibility-contract.md`
   - `admin-react/src/styles/tokens.css` & `staff-react/src/styles/tokens.css` (`#0E141B` Midnight Navy, `#05EAF5` Electric Cyan, `#F5F7FB` Off-white)
3. **Acceptance, Decision & Cutover Reports:**
   - `CWP_OWNER_DECISION_CLOSURE_REGISTER.md` (`D-08`, `D-09`, `D-17`, `D-18`, `D-12` fail-closed GST, `D-13` fail-closed refund, `D-10` deferred fuel, Case A `₹1,900` waiver, Case B `₹1,600` cash payment, `VNS-HQ` 49 bookings)
   - `CWP_COMMAND_CENTRE_LIVE_INTEGRATION_REPORT.md` (12/12 widgets Live PG)
   - `CWP_FINAL_BUSINESS_ACCEPTANCE_REPORT.md` (`WF-01`–`WF-08`)
   - `CWP_FINAL_TECHNICAL_AUDIT_REPORT.md` (Track B1 PG adapters)
   - `CWP_OWNER_UAT_EXECUTION_REPORT.md`
   - `CWP_FINAL_PRODUCTION_APPLICATION_ACCEPTANCE.md`
   - `CWP_FINAL_RAILWAY_CUTOVER_REPORT.md` (Deployment `ca290b64-a4cf-4315-8b13-018a922d11d5`, Migrations `001`–`058`)
   - `CWP_FINAL_PRODUCTION_SMOKE_TEST_REPORT.md` (`18/18` checks PASS, `₹67,800` / `₹1,600` / `₹66,200`, `0` variance)
   - `CWP_FINAL_GO_LIVE_AND_ROLLBACK_REPORT.md`

---

## 2. Admin V2 React Traceability Matrix (`admin-react/`)

| Screen / Module | Route (Target -> Current) | React Component | Primary Backend APIs | Approved Requirements & Constraints | Verification Status (Baseline) |
|---|---|---|---|---|---|
| **Admin Auth Gate** | `/admin` (currently `/admin/react`) | `admin-react/src/shell/LoginGate.jsx` | `POST /api` (`verifyAdminPassword`), `GET /api/v1/auth/session`, `GET /api/v1/auth/captcha` | Cookie + CSRF (`cwp_adm_sess`), rate limiting, accessible keyboard login | Baseline inspected; logo contrast defect observed; calls `POST /api` `401` on load |
| **Command Centre** | `/admin/dashboard` (`/admin/react/dashboard`) | `admin-react/src/modules/DashboardPage.jsx` | `GET /api/v1/command-centre/overview`, `GET /api/v1/command-centre/alerts`, `/api/v1/org/*` | 12 live PG widgets, BU/City/Zone/Date filters, Manager Action Inbox, drill-downs | **Defects found in code:** Stage 10.2 label, empty Widget #8/#9 renderer, stale `052/054`/`055` labels |
| **Customers & Assets** | `/admin/customers` | `admin-react/src/modules/CustomersPage.jsx` | `POST /api` (`getAllCustomers`, `saveCustomer`, `updateCustomer`, `getCustomerProfile`, `getCustomerTimeline`, etc.) | `crm.customers.read`/`write`, vehicle & solar asset management, bilingual search | Live browser audit pending auth |
| **Leads & Pipeline** | `/admin/leads` | `admin-react/src/modules/LeadsPage.jsx` | `POST /api` (`getLeads`, `saveLead`, `updateLeadStage`, `addLeadNote`, `convertLead`, `deleteLead`) | `crm.leads.read`/`write`/`convert`, pipeline stages, conversion to customer | Live browser audit pending auth |
| **Services & Add-ons** | `/admin/catalogue` | `admin-react/src/modules/CataloguePage.jsx` | `POST /api` (`getServices`, `saveService`, `deleteService`, `getAddons`, `saveAddon`, `deleteAddon`), `/api/v1/catalogue/*` | `ops.bookings.manage`, canonical SEE service definitions & media | Live browser audit pending auth |
| **Pricing & Packages** | `/admin/pricing` | `admin-react/src/modules/PricingPackagesPage.jsx` | `POST /api` (`getPackages`, `savePackage`), `POST /api/v1/catalogue/pricing/quote` | `ops.bookings.manage`, backend-only pricing calculation, live quote simulator | Live browser audit pending auth |
| **Contracts & Entitlements** | `/admin/contracts` | `admin-react/src/modules/ContractsPage.jsx` | `POST /api` (`getBookings`, `getConsumablesWatchlist`, `getDueConsumables`), `/api/v1/contracts/*`, `/api/v1/catalogue/entitlements/*` | `ops.contracts.read`/`manage`, DCC & Solar AMC lifecycle, `D-08` advance billing | **Defect found in code:** Stale `052/054` `NotIntegrated` / placeholder tabs despite `052`/`054` live |
| **Bookings & Calendar** | `/admin/bookings` | `admin-react/src/modules/BookingsPage.jsx` | `POST /api` (`getBookings`, `createBooking`, `updateBooking`, `cancelAndSettleBooking`, `createServiceJob`), `/api/v1/bookings/slots`, `/api/v1/bookings/closures` | `ops.bookings.manage`, 15-min slot validation, closures, idempotency, balance sync | **Defect found in code:** Stale `NotIntegrated` notice for slots/closures |
| **Operations & Execution** | `/admin/operations` | `admin-react/src/modules/OperationsPage.jsx` | `POST /api` (`getDailyCleanReports`, `getSpecialJobs`, `assignSpecialJob`, `reassignSpecialJob`, `verifySpecialJob`, `cancelSpecialJob`, `createTempRouteAssignment`, etc.), `/api/v1/contracts/carry-forwards` | `ops.work.verify`, `ops.routes.manage`, DCC & special job execution, no duplicate jobs | **Defect found in code:** Stale `054` `NotIntegrated` notice; backend `cancelSpecialJob` audit bug (`server.js:10744`) |
| **Staff & Attendance** | `/admin/staff` | `admin-react/src/modules/StaffPage.jsx` | `POST /api` (`getStaffList`, `adminGetStaffAttendance`, `adminUpdateAttendanceStatus`, `getStaffHierarchy`, `toggleStaffActive`, `resetStaffPin`), `/api/v1/workforce/*` | `workforce.staff.read`, `ops.attendance.manage`, PIN/KYC masking, device lock visibility | **Defect found in code:** Stale `056` `NotIntegrated` notice on leave requests |
| **Finance & Billing** | `/admin/finance` | `admin-react/src/modules/FinancePage.jsx` | `/api/v1/finance/*` (`reconcile`, `payments`, `invoices`, `receiving-accounts`, `gst-policy`, `refunds`) | `finance.*` RBAC, Case A (`₹1,900` waiver), Case B (`₹1,600` cash), no payment gateway, `D-12` fail-closed GST, `D-13` fail-closed refund | Live browser audit pending auth |
| **Payroll** | `/admin/payroll` | `admin-react/src/modules/PayrollPage.jsx` | `/api/v1/payroll/compensation-rules`, `/api/v1/payroll/runs`, `/api/v1/payroll/runs/:id/*` | `workforce.payroll.view`, `D-09` training stipend, `D-10` deferred automated fuel | **Defect found in code:** Copy still references `Migration 056` instead of `058` / current production schema |
| **Security & Settings** | `/admin/security` | `admin-react/src/modules/SecuritySettingsPage.jsx` | `POST /api` (`getAdminSecurityOverview`, `getAuditLogs`, `getAdminSettings`, `revokeAdminDevice`, `logoutAdminSession`, `saveAdminSettings`), `/api/v1/org/business-units` | `admin.users.manage`, `org.bu.manage`, sessions, trusted devices, role matrix | **Defect found in code:** Stale `NotIntegrated` notice for `/api/v1/org/business-units` |

---

## 3. Staff PWA React Traceability Matrix (`staff-react/`)

| Screen / Module | Route (Target -> Current) | React Component | Primary Backend APIs | Approved Requirements & Constraints | Verification Status (Baseline) |
|---|---|---|---|---|---|
| **Staff Login Gate** | `/staff` (`/staff/react`) | `staff-react/src/shell/StaffLoginGate.jsx` | `POST /api` (`verifyStaffPin`), `GET /api/v1/auth/session` | Single-device enforcement (`409` on mismatch), rate limit, mobile-first PIN entry | Baseline inspected; logo dark-box defect observed; `401` on initial load |
| **Today** | `/staff/today` (`/staff/react/today`) | `staff-react/src/modules/TodayPage.jsx` | `GET /api/v1/workforce/me/today`, `POST /api` (`getStaffData`, `getStaffAttendanceStatus`) | Next actionable job, route summary, attendance & offline sync status, outdoor legibility | Live browser audit pending auth |
| **Jobs** | `/staff/jobs` (`/staff/react/jobs`) | `staff-react/src/modules/JobsPage.jsx` | `POST /api` (`recordDailyCleanWithPhoto`, `startSpecialJob`, `completeSpecialJob`, `failServiceJob`, `syncCompletions`) | `48x48px` touch targets, photo/GPS proof, IndexedDB offline queue + idempotency | Live browser audit pending auth |
| **Attendance** | `/staff/attendance` (`/staff/react/attendance`) | `staff-react/src/modules/AttendancePage.jsx` | `POST /api` (`submitStaffCheckIn`, `submitStaffCheckOut`, `getStaffAttendanceStatus`) | Check-in/out, GPS validation, duplicate punch prevention, offline resilience | Live browser audit pending auth |
| **Profile** | `/staff/profile` (`/staff/react/profile`) | `staff-react/src/modules/ProfilePage.jsx` | `GET /api/v1/auth/session`, `POST /api` (`logoutStaff`) | **D-18 mandatory:** Zero salary, payroll, stipend, or internal financial info; PIN privacy | Live browser audit pending auth |
