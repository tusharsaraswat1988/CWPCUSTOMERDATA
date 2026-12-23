# CWP WS-B10.1 — Implementation Changelog

**Date (`Asia/Kolkata`):** 2026-12-22  
**Build Verified:** `npm run build:admin` (`vite build --config vite.config.js`, 131 modules transformed, exit 0)

---

## 1. Critical Runtime Crash & Functional Defect Fixes

| Area | File(s) Modified | Change Summary |
|---|---|---|
| **Command Centre Crash** | `admin-react/src/modules/DashboardPage.jsx` | Replaced leftover `alertsQuery.error` / `alertsQuery.refetch()` references (lines 598, 605, 612) with `overviewQuery.error` / `overviewQuery.refetch()`, resolving immediate `ReferenceError: alertsQuery is not defined`. |
| **Customer Profile Drawer Crash** | `admin-react/src/modules/CustomerProfileDrawer.jsx` | Imported `{ restRequest }` directly and unified 4 `getV1(...)` calls onto `restRequest(...)`, resolving `ReferenceError: restRequest is not defined` on drawer open. |
| **Routes Page Import Error** | `admin-react/src/modules/RoutesPage.jsx` | Added missing `import { restRequest } from '../lib/apiClient'` so route lists, stop management, and unassigned vehicle queries load cleanly. |
| **Global Search Field Mapping** | `admin-react/src/shell/AdminShell.jsx` | Mapped `/api/v1/crm/customers` response fields (`customerName`, `name`, `full_name`, `phone`, `customerNumber`, `vehicles[].registrationNo`) so search results display actual customer names and vehicle plates instead of `"Unnamed Customer"` / `"No vehicle"`. |
| **Finance Customer Names & Refund Search** | `routes/v1/financeRouter.js`, `admin-react/src/modules/FinancePage.jsx` | Added `LEFT JOIN public.customers cust ON cust.id = p.customer_id` returning `cust.name AS customer_name` in `GET /api/v1/finance/payments` and `GET /api/v1/finance/payments/pending`; replaced raw Customer UUID input in Finance Refunds lookup with `CustomerSearchSelector`. |
| **Bookings Vehicle Package Filtering** | `admin-react/src/modules/BookingsPage.jsx` | Fixed Create Booking modal package filter (`!hasSolar` / solar keyword check) so Solar AMC packages (including packages with empty `package_items`) do not appear under Vehicle bookings. |
| **Pricing Quote Simulator** | `admin-react/src/modules/PricingPackagesPage.jsx` | Added inline `quoteError` alert rendering inside the Quote Calculator, fixed `isQuoteSolarOnly` detection for empty-`items` solar packages, and standardized package labels. |
| **Payroll Advances Status Badges** | `admin-react/src/modules/PayrollAdvancesPanel.jsx` | Fixed `<StatusBadge status={...} />` prop bug to `<StatusBadge label={...} tone={statusToneFor(...)} dot />` so status pills render text instead of blank chips. |
| **Reports Switching & Copy Alignment** | `admin-react/src/modules/ReportsPage.jsx` | Keyed preview `DataTable` by `activeReport?.id`, cleared `exportMeta` on report selection change, and aligned empty-state copy with `"Preview Report"`. |
| **Native Confirm/Prompt Replacement** | `CataloguePage.jsx`, `BookingsPage.jsx`, `StaffFormDialog.jsx`, `PayrollPage.jsx` | Replaced all 4 `window.confirm` / `window.prompt` usages with styled `<Dialog>` components. |

---

## 2. Design System, Layout & Copy Cleanup Changes

| File | Summary of Changes |
|---|---|
| `admin-react/src/styles/tokens.css` | Updated header comment to `CWP Admin Design System`; added `@media (prefers-reduced-motion: reduce)`. |
| `admin-react/src/components/ui/Button.jsx` | Added `xs` size and `outline` variant. |
| `admin-react/src/components/ui/Card.jsx` | Removed `KpiCard` `truncate` clipping; added `tabular-nums`. |
| `admin-react/src/components/ui/DataTable.jsx` | Added `hidePagination`, keyboard-focusable horizontal scroll container (`tabIndex={0}`, `role="region"`, `aria-label`), `aria-sort`, sticky `thead`, function `keyField`. |
| `admin-react/src/components/ui/Tabs.jsx` | Enabled single-row horizontal scroll (`overflow-x-auto`) with `whitespace-nowrap shrink-0`. |
| `admin-react/src/components/ui/DateTimeControls.jsx` | Replaced `Time (IST · Asia/Kolkata)` with `Time (IST)`. |
| `admin-react/src/components/OperationalStatePanel.jsx` | Hid `PersistenceStatusPill` in live `'postgresql'` mode; removed migration IDs, endpoints, and `PostgreSQL` / `persistenceMode` jargon from notices and error cards. |
| `admin-react/src/App.jsx` | Replaced `"D-17 Role & Permission Enforcement"` with `"Permission Required"`. |
| `admin-react/src/shell/routeRegistry.js` | Removed `Canonical SEE`, `Canonical package`, `D-18`, `Asia/Kolkata` from route subtitles. |
| `admin-react/src/shell/LoginGate.jsx` | Removed test usernames from placeholder (`"Enter your username"`). |
| `admin-react/src/shell/AdminShell.jsx` | Added skip-to-content link + `id="main-content"`, updated footer (`CWP Operations · IST`, `Public Site`), removed `"Live Operations"` header noise, updated notifications subtitle, fixed Global Search fields. |
| `admin-react/src/modules/DashboardPage.jsx` | Fixed `sanitizeDashboardCopy` regex (`\(\s*\/?\s*\)` preserving closing `)`), mapped `customer_unavailable` / `customer_skipped`, removed `"Widget #N"`, `actualSource`, `missingDependencies`, `Migrations 001–058`, `PostgreSQL`, `D-17`. |
| `admin-react/src/modules/CustomersPage.jsx` | Removed duplicate `<h1>`, passed `hidePagination` to `DataTable`, consolidated responsive columns, replaced raw JSON merge preview with structured counts, cleaned `D-17` / `Canonical` / `SEE` copy. |
| `admin-react/src/modules/LeadsPage.jsx` | Merged duplicate Stage + Status columns, humanized labels, added `aria-label` on icon buttons. |
| `admin-react/src/modules/CataloguePage.jsx` | Replaced `window.confirm` with `<Dialog>`; humanized copy. |
| `admin-react/src/modules/PricingPackagesPage.jsx` | Removed `B2 Feature Flags` banner & `flagsQuery`, shortened tab labels, cleaned `Phase 3`/`Canonical`/`D-01`/`D-02` copy. |
| `admin-react/src/modules/SolarPriceBookPanel.jsx` | Replaced `"Calls POST /api/v1/catalogue/pricing/quote..."` subtitle with plain business text. |
| `admin-react/src/modules/ContractsPage.jsx` | Removed `/api/v1/contracts`, `/api/v1/catalogue/entitlements`, `booking_consumables`, and `canonical` strings from UI text. |
| `admin-react/src/modules/OperationsPage.jsx` | Removed duplicate heading; cleaned `dcc_daily_jobs` / `Migration 054` / `PostgreSQL` copy. |
| `admin-react/src/modules/StaffPage.jsx` | Added responsive column classes, shortened 7 tabs onto 1 row, cleaned `D-17` / `PostgreSQL` / `Canonical` / `Asia/Kolkata` copy. |
| `admin-react/src/modules/WorkforceOpsPanel.jsx`, `WorkforceRosterTrainingTab.jsx` | Humanized `paid_full`, `paid_half`, `attended`, `absent`, `excused`, and removed `PostgreSQL` labels. |
| `admin-react/src/modules/PayrollPage.jsx` | Replaced `window.prompt` reversal with `<Dialog>`; removed `D-09`, `D-10`, `D-17`, `PostgreSQL`, `Migrations 056–058`, `Not Integrated`, and raw permission key text. |
| `admin-react/src/modules/SecuritySettingsPage.jsx` | Shortened tab titles; removed `D-17`, `Opaque Refs`, `PostgreSQL`, `.env`, and `/api/v1/...` text. |
| `admin-react/src/modules/FinancePage.jsx` | Shortened tab titles; removed `No Payment Gateway`, `PostgreSQL`, `D-08`, `D-12`, `D-13`, `D-17`, `pending_verification`, `v_payments_effective`, and misleading `Invoice ID` label. |
| `public/admin-react/*` | Rebuilt production static assets via `npm run build:admin`. |
