# CWP Phase B9 — WS-B9.5: Admin Reports & Export Hub Acceptance

**Date (`Asia/Kolkata`):** 2026-12-22  
**Workstream:** D — Dedicated Admin Reports/Export Hub (`/reports`)  
**Status:** **IMPLEMENTED & VERIFIED**

---

## 1. Active UI Ownership

- **Entry Point:** `server.js` (`/admin` & `/admin/*` -> `public/admin-react/index.html`)
- **Route:** `/reports` registered in [routeRegistry.js](file:///d:/cwp%20customer%20data%20app/admin-react/src/shell/routeRegistry.js) under `'Command Centre'` group
- **Component:** [ReportsPage.jsx](file:///d:/cwp%20customer%20data%20app/admin-react/src/modules/ReportsPage.jsx)

---

## 2. Supported Reports & Verified Backend Endpoints

| Category | Report | Canonical Endpoint | Required D-17 Permission | Scope / Filters | Row Limit |
|---|---|---|---|---|---|
| CRM & Customers | Customer Directory | `GET /api/v1/crm/customers` | `crm.customers.read` | BU, City | `200` / fetch |
| CRM & Customers | Leads Pipeline | `GET /api/v1/crm/leads` | `crm.leads.read` | BU, City | Server-scoped |
| Bookings & Operations | Bookings Register | `GET /api/v1/bookings` | `ops.bookings.manage` | Server-scoped | `250` |
| Bookings & Operations | Special Service Jobs | `GET /api/v1/bookings/special-jobs` | `ops.work.verify` | Server-scoped | Server-scoped |
| DCC Contracts & Jobs | DCC Daily Cleaning Reports | `GET /api/v1/ops/dcc/reports` | `ops.work.verify` | IST `startDate`, `endDate` | `500` |
| DCC Contracts & Jobs | DCC Contracts | `GET /api/v1/contracts?contractType=dcc` | `ops.contracts.read` | City | Server-scoped |
| Solar Contracts & Visits | Solar AMC Contracts | `GET /api/v1/contracts?contractType=solar_amc` | `ops.contracts.read` | City | Server-scoped |
| Solar Contracts & Visits | Solar Scheduled Visits | `GET /api/v1/contracts/solar/visits` | `ops.contracts.read` | Server-scoped | `200` |
| Workforce & Attendance | Staff Attendance Log | `GET /api/v1/workforce/attendance` | `workforce.staff.read` | BU, IST `startDate`, `endDate` | Server-scoped |
| Workforce & Attendance | Staff Roster | `GET /api/v1/workforce/staff` | `workforce.staff.read` | Server-scoped | Server-scoped |
| Finance & Receivables | Payments Register | `GET /api/v1/finance/payments` | `finance.ar.view` | BU | `250` |
| Finance & Receivables | GST Invoices & Dues | `GET /api/v1/finance/invoices` | `finance.ar.view` | BU | `250` |
| Finance & Receivables | Receivables Summary | `GET /api/v1/finance/receivables` | `finance.ar.view` | BU | Aggregate (1 row) |
| Payroll (D-18 Restricted) | Payroll Runs Summary | `GET /api/v1/payroll/runs` | `workforce.payroll.view` | BU | Server-scoped |

---

## 3. Export & Security Controls

- **CSV Formula Injection Protection:** `sanitizeCsvCell()` prefixes leading `=`, `+`, `-`, `@`, `\t`, `\r` with `'`.
- **Safe Filenames:** `buildSafeCsvFilename()` produces `cwp-<report-id>-<yyyy-mm-dd>.csv`.
- **IST Formatting:** All dates/timestamps formatted via `formatIstDateDisplay` / `formatIstDateTime` (`Asia/Kolkata`).
- **D-18 Payroll Isolation:** `Payroll Runs Summary` is hidden in UI unless `hasPermission('workforce.payroll.view')` and strictly returns `403` on backend for `supervisor`, `cleaner` (Staff), and `customer`.
- **Documented Backend Gap:** No dedicated streaming multi-page server-side `/api/v1/reports/export` endpoint exists; CSV exports are generated from the canonical, permission-checked, row-capped API responses above.
