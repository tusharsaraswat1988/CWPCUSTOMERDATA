# CWP Phase 8 — Screen & Module Inventory

**Assessment Date:** 2026-12-16 (IST +05:30)  
**Active Entry Point:** `/admin` (`server.js` -> `public/admin-v2/index.html`)  
**Legacy Redirects:** `/admin-v2`, `/admin/v2/*` -> 302 `/admin`  
**React Admin V2 Entry:** `/admin/react` (`server.js` -> `public/admin-react/index.html`)

---

## 1. Complete Screen & Module Classification

| # | Vanilla Module (`public/admin-v2/js/`) | Tab ID (`v2-shell.js`) | Classification | Phase 8 Status | Evidence & Notes |
|---|---|---|---|---|---|
| 1 | `v2-dashboard.js` | `dashboard` | **Ready for React migration** | **Migrated to React** (`DashboardPage.jsx`) | Uses `getDashboardSummary`, `getAllCustomers`, `getLeads`, `getStaffList` |
| 2 | `v2-customers.js` | `records` | **Ready for React migration** | **Migrated to React** (`CustomersPage.jsx`) | Customers CRUD + Vehicles, Solar Installations, Locations & History Drawer |
| 3 | `v2-leads.js` | `leads` | **Ready for React migration** | **Migrated to React** (`LeadsPage.jsx`) | Leads pipeline, stage updates, notes, conversion to customer |
| 4 | `v2-see-services.js` | `seeServices` | **Ready for React migration** | **Migrated to React** (`CataloguePage.jsx`) | Canonical SEE services CRUD |
| 5 | `v2-see-addons.js` | `seeAddons` | **Ready for React migration** | **Migrated to React** (`CataloguePage.jsx`) | Canonical SEE add-ons CRUD |
| 6 | `v2-see-packages.js` | `seePackages` | **Ready for React migration** | **Migrated to React** (`PricingPackagesPage.jsx`) | Packages CRUD + `/api/v1/catalogue/pricing/quote` simulator |
| 7 | `v2-bookings.js` | `serviceAssign` | **Must remain vanilla temporarily** | **Vanilla Coexistence** (`/bookings` -> `/admin?tab=serviceAssign`) | 35+ `/api` & `/api/v1/bookings/*` calls; complex calendar & slot allocation |
| 8 | `v2-contracts.js` | `contracts` | **Must remain vanilla temporarily** | **Vanilla Coexistence** (`/contracts` -> `/admin?tab=contracts`) | DCC & Solar AMC lifecycle, renewals, amendments & entitlement reconciliation |
| 9 | `v2-clean-reports.js`, `v2-special-jobs.js`, `v2-assign-jobs.js`, `v2-track-staff.js`, `v2-sequence.js` | `cleanReports`, `specialJobs`, `jobAssignment`, `staffTracking`, `sequence` | **Must remain vanilla temporarily** | **Vanilla Coexistence** (`/operations` -> `/admin?tab=cleanReports`) | Field telemetry, daily proof matrix & route planning |
| 10 | `v2-staff.js`, `v2-staff-attendance.js` | `staff`, `workforcePayroll` | **Requires API/UX preparation** | **Vanilla Coexistence** (`/staff` -> `/admin?tab=staff`) | Combines legacy `staff` roster with Phase 7 `/api/v1/workforce/*` |
| 11 | `v2-payments.js`, `v2-finance.js` | `payments`, `financeSuite` | **Must remain vanilla temporarily** | **Vanilla Coexistence** (`/finance` -> `/admin?tab=financeSuite`) | Phase 6 GST invoicing, receivables ageing & ledger reconciliation |
| 12 | `v2-workforce.js` | `workforcePayroll` | **Must remain vanilla temporarily** | **Vanilla Coexistence** (`/payroll` -> `/admin?tab=workforcePayroll`) | Phase 7 payroll runs, approval & settlement |
| 13 | `v2-security.js` | `security` | **Must remain vanilla temporarily** | **Vanilla Coexistence** (`/reports` -> `/admin?tab=security`) | Trusted devices, active sessions & security activity |
| 14 | `v2-playground.js` | `ui-lab` | **Deprecated / Internal Lab Only** | **Retained in Vanilla (Lazy)** | Loaded only on `/admin/ui-lab` or `?tab=ui-lab`; not a business module |
| 15 | `v2-hybrid-packages.js` + `v2-hybrid-packages.css` | `hybridPackages` (in `TAB_META` only) | **Deprecated / Unused** | **Not loaded** | **Evidence:** Not referenced in `public/admin-v2/index.html` `<script>` or `<link>` tags; no sidebar nav button exists |

---

## 2. Shared Vanilla Infrastructure Modules (Preserved for Coexistence)

- `v2-api.js`, `v2-auth.js`, `v2-shell.js`, `v2-app.js`, `v2-overlay.js`, `v2-toast.js`, `v2-ui-helpers.js`, `v2-search.js`, `v2-notifications.js`
- All preserved intact in `public/admin-v2/` so Classic Admin V2 (`/admin`) remains 100% operational.
