# CWP WS-B10.1 — Admin Route and Screen Inventory

**Date (`Asia/Kolkata`):** 2026-12-22  
**Authority:** `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` (v1.2), `AGENTS.md` Active UI Ownership Protocol  
**Verified Active Entry Point:** `server.js:2982` (`isAdminRoute` for `/admin` and `/admin/*`) → `public/admin-react/index.html` (built from `admin-react/` via `vite.config.js`). Legacy `/admin-v2` and `/admin/v2` redirect 302 to `/admin`.

---

## 1. Active UI Ownership Evidence

| Field | Verified Value |
|---|---|
| **Active application entry point** | `server.js:2982` (`GET /admin`, `/admin/*` → `public/admin-react/index.html`) |
| **Build source** | `admin-react/index.html` → `admin-react/src/main.jsx` → `admin-react/src/App.jsx` → `admin-react/src/shell/AdminShell.jsx` |
| **Active UI generation** | React Admin (`React 19`, `Vite 6`, `Tailwind CSS v4`, `Wouter`, `TanStack Query v5`) |
| **Legacy / retired versions** | `public/admin-v2/` (retired in B7-C; `/admin-v2*` redirects 302 to `/admin`; static `/admin-v2/` blocked in `server.js:1819`); `public/js/app.js` & `public/css/style.css` (not loaded by `/admin`) |
| **API transport** | `admin-react/src/lib/apiClient.js` (`restRequest`) calling `/api/v1/*` (`routes/v1/router.js`) |

---

## 2. Global Shell & Authentication Screens

| Screen / Control | Owning File | Access Gate | Interactive Controls & Overlays | Pre-Remediation Browser Observation |
|---|---|---|---|---|
| **Login Gate** | `admin-react/src/shell/LoginGate.jsx` | Unauthenticated `/admin` | Username input, Password input + show/hide toggle, dynamic Math Security Challenge (`POST /api/v1/auth/admin/captcha`), Sign In submit, Public Website link | Loads HTTP 200; placeholder exposed internal test usernames (`test_admin, test_ops_mgr`) |
| **Global Shell** | `admin-react/src/shell/AdminShell.jsx` | Authenticated admin | Collapsible left sidebar (7 groups, 14 links + site link), Mobile slide-over drawer, Breadcrumbs, Global Search (`Ctrl+K` modal across Customers & Leads), Realtime SSE status indicator (`Live`/`Sync`), Notifications bell + Drawer (`Mark Read`, `Mark All Read`, `Refresh`), User info, Sign out | `Ctrl+K` and Notifications drawer work; footer displayed internal label `Admin V2 · IST`; page header showed redundant `Live Operations` badge on all routes |

---

## 3. Registered Admin Routes (14 Canonical Routes + 2 Aliases)

Aliases: `/` and `/command-centre` redirect to `/dashboard` (`App.jsx:77-82`). Unknown paths render `NotFoundPage`; unauthorized roles render `AccessDenied`.

| # | Route | Nav Group | Owning Module | Permission Key(s) | Sub-Tabs | Drawers / Modals |
|---|---|---|---|---|---|---|
| 1 | `/admin/dashboard` | Command Centre | `DashboardPage.jsx` | `org.read` | None | None (12-widget grid + Priority Manager Action Inbox; BU/City/Zone/Date/Status filters) |
| 2 | `/admin/reports` | Command Centre | `ReportsPage.jsx` | Any of 6 domain read perms | None (14 report selector) | None (Preview table + CSV export via `POST /api/v1/reports/export`) |
| 3 | `/admin/customers` | Customers & Assets | `CustomersPage.jsx` | `crm.customers.read` | None (5-tab drawer) | `CustomerProfileDrawer` (Overview, Vehicles & Locations, Solar Sites, Entitlements, Contracts, Finance, Audit), `CustomerFormDialog`, `CustomerArchiveDialog`, Duplicates & Merge Dialog |
| 4 | `/admin/leads` | Sales & Catalogue | `LeadsPage.jsx` | `crm.leads.read` | None | New/Edit Lead Dialog, Add Follow-up Note Dialog, inline Stage select & Convert action |
| 5 | `/admin/catalogue` | Sales & Catalogue | `CataloguePage.jsx` | `ops.bookings.manage` | 4: Services, Add-ons, Service Versions, Add-on Versions | New/Edit Service Dialog, New/Edit Add-on Dialog, New Service Version Dialog, New Add-on Version Dialog |
| 6 | `/admin/pricing` | Sales & Catalogue | `PricingPackagesPage.jsx` | `ops.bookings.manage` | 4: Packages & Plans, Solar Price Book, Solar Pricing Tiers (Legacy), Versions & City Scope | New/Edit Package Dialog, New Solar Tier Dialog, New Draft Package Version Dialog, inline Pricing Quote Simulator |
| 7 | `/admin/contracts` | Sales & Catalogue | `ContractsPage.jsx` | `ops.contracts.read` | 4: Contracts & Balances, Due Credits & Renewals, Contract Lifecycle & Solar AMC, Solar Quotes & Visits | Contract Detail Drawer (`EntitlementHistoryModal`-style ledger & timeline), Renewal / Suspend / Cancel / Stop-Renewal Dialogs, Issue Entitlement Dialog, Solar Inspection Dialog, Renewal History Dialog, Map Package Dialog |
| 8 | `/admin/bookings` | Bookings & Operations | `BookingsPage.jsx` | `ops.bookings.manage` | 4: Bookings List, IST Calendar & Schedule, Unassigned Queue, Operational Calendar & Slots | Create Central Booking Dialog, Booking Detail Drawer, Edit Booking Dialog, Cancel & Settle Dialog, Schedule Visit Dialog, Assign/Reschedule Job Dialogs, Closure Preview & Slot Hold Dialogs |
| 9 | `/admin/routes` | Bookings & Operations | `RoutesPage.jsx` | `ops.routes.manage`, `ops.work.verify` | None (master-detail split) | Create/Edit Route Dialog, Stop sequence reorder & remove, Quick Assign Unassigned DCC Vehicles |
| 10 | `/admin/operations` | Bookings & Operations | `OperationsPage.jsx` | `ops.work.verify`, `ops.routes.manage` | 4: Daily Cleaning (DCC), Other Service Jobs, Exceptions & Overdue, Routes & Temp Cover | DCC Detail Drawer, Service Job Detail Drawer, Assign Staff Dialog, Manual Completion Dialog, Reopen/Cancel Job Dialogs, Temp Cover Dialog |
| 11 | `/admin/staff` | Workforce | `StaffPage.jsx` | `workforce.staff.read`, `staff.manage`, `ops.attendance.manage`, `workforce.attendance.verify`, `workforce.leave.approve` | 7: Staff Directory, Attendance & Exceptions, Geofence Configuration, Leave Requests, Roster & Training, Workforce Operations, Routes & Teams | `StaffFormDialog` (6-step onboarding/edit), Staff Profile Drawer (Overview, Capabilities, KYC, Audit), Reset PIN Dialog, Deactivate Staff Dialog, Transfer Staff Dialog, Geofence Create/Edit/History Dialogs, Leave Review Dialog, Substitution Dialog |
| 12 | `/admin/finance` | Finance | `FinancePage.jsx` | `finance.ar.view`, `finance.payment.record`, `finance.allocation.reverse`, `finance.refund.approve`, `finance.gst.policy.manage` | 5: Payment Ledger, Verification Queue, Record Manual Payment, Invoices GST & Refunds, Audit & Reconciliation | Payment Inspection & Allocation Drawer, Reversal Dialog, Bill Contract Dialog, Credit Note / Write-Off Dialogs, Refund Request & Payout Dialogs |
| 13 | `/admin/payroll` | Finance | `PayrollPage.jsx` | `workforce.payroll.view` | 5: Payroll Overview & Policies, Compensation Structures, Payroll Runs & Settlement, Advances & Attendance Policy, Role & Approval Matrix | Create Payroll Run Dialog, Payroll Run Detail & Line-Items Drawer, Settle Payroll Dialog, Training Pay Form, Advances & Attendance Policy Panels |
| 14 | `/admin/security` | Security & Settings | `SecuritySettingsPage.jsx` | `admin.users.manage`, `org.bu.manage` | 5: Sessions & Devices, D-17 Role Matrix, Organization Scope, Security & Audit Logs, Approved Settings | Org Scope Create/Edit Dialog (BU / City / Zone / Team) |

---

## 4. Pre-Remediation Broken / Incomplete Screens Found in Live Browser QA

1. **`/admin/dashboard` (`DashboardPage.jsx`)**: Crashed immediately with `ReferenceError: alertsQuery is not defined` (lines 598, 605, 612).
2. **`/admin/customers` → Profile Drawer (`CustomerProfileDrawer.jsx`)**: Crashed immediately on View with `ReferenceError: restRequest is not defined` (line 16 aliased `restRequest as getV1`).
3. **`/admin/routes` (`RoutesPage.jsx`)**: Silently failed all queries/mutations because `restRequest` was missing from imports.
4. **`/admin/reports` (`ReportsPage.jsx`)**: Mismatched `"Preview Report"` vs `"Run Report"` instruction; table page state not reset on report switch.
5. **`/admin/bookings` (`BookingsPage.jsx`)**: Create Booking modal allowed Solar AMC packages when `Asset Type = Vehicle` because packages with empty `package_items` bypassed `!hasSolar`.
6. **`/admin/pricing` (`PricingPackagesPage.jsx`)**: Quote Simulator lacked inline error display when server rejected a quote (e.g., `SOLAR_TIERS_MISSING`, `VERSION_NOT_PUBLISHED`) and failed to classify solar packages with empty `items`.
7. **`/admin/finance` (`FinancePage.jsx` + `routes/v1/financeRouter.js`)**: Payment Ledger and Verification Queue rendered raw `customer_id` UUIDs instead of customer names; Refund lookup asked for raw Customer UUID instead of customer search.
8. **`/admin/payroll` (`PayrollAdvancesPanel.jsx`) & `/admin/staff` (`WorkforceRosterTrainingTab.jsx`) & `/admin/contracts` (`SolarContractsVisitsTab.jsx`)**: Blank `<StatusBadge status={...} />` badges and invalid `Button` props (`size="xs"`, `variant="outline"`).
