# CWP WS-B9.7 — Complete Reports Export Architecture (Workstream D)

**Timestamp (`Asia/Kolkata`):** 2026-12-22 18:02 IST  
**Classification:** **`PASS WITH LIMITATION`** *(Bounded streaming export up to `10,000` default / `25,000` max rows per request)*

---

## 1. Architecture Implemented
- **Endpoint:** `POST /api/v1/reports/export` (and `GET /api/v1/reports/definitions`) in [reportsRouter.js](file:///d:/cwp%20customer%20data%20app/routes/v1/reportsRouter.js), mounted in [router.js](file:///d:/cwp%20customer%20data%20app/routes/v1/router.js).
- **Service:** [reportsExportService.js](file:///d:/cwp%20customer%20data%20app/services/reportsExportService.js)
- **Frontend:** [ReportsPage.jsx](file:///d:/cwp%20customer%20data%20app/admin-react/src/modules/ReportsPage.jsx)

## 2. Security, Scope & Reliability Controls
1. **Allowlisted Report IDs Only:** Supports strictly the 14 canonical reports across all 7 Reports Hub categories (`crm_customers`, `crm_leads`, `bookings_register`, `special_jobs`, `dcc_daily_reports`, `dcc_contracts`, `solar_contracts`, `solar_visits`, `workforce_attendance`, `workforce_staff`, `finance_payments`, `finance_invoices`, `finance_receivables`, `payroll_runs`). Rejects unknown `reportId` with `400 INVALID_REPORT_ID`; arbitrary table/column selection is impossible.
2. **D-17 / D-18 RBAC & SQL Scope Pushdown:** Blocks non-admin actors (`403 FORBIDDEN`), checks `spec.permission`, validates `businessUnitId` / `cityId` access, and pushes down `business_unit_id`, `city_id` (`city_manager`), and `zone_id` (`supervisor`) in parameterized SQL before `LIMIT`/`OFFSET`. `workforce_staff` excludes all salary and KYC columns (`D-18`).
3. **Input Validation:** Validates UUID filters (`400 INVALID_FILTER`), `YYYY-MM-DD` date ranges with `startDate <= endDate` (`400 INVALID_DATE_RANGE`), `format` in `{csv, json}` (`400 INVALID_FORMAT`), `pageSize` in `50..1000`, and `maxRows` in `1..25000`.
4. **Bounded Multi-Page Streaming:** Queries `COUNT(*)` first, streams CSV headers and paginated batches (`pageSize=500` default) directly via `res.write(...)` so memory stays bounded to one page at a time. Returns `X-Report-Row-Count`, `X-Report-Total-Matched`, `X-Report-Pages-Fetched`, `X-Report-Truncated`, and `X-Report-Max-Rows` headers.
5. **CSV Injection & Safe Filenames:** `sanitizeCsvCell` prefixes `=`, `+`, `-`, `@`, `\t`, `\r` with `'`; `buildSafeCsvFilename` produces `cwp-<cleanId>-<YYYY-MM-DD>.csv`; dates/timestamps format in `Asia/Kolkata`.

## 3. Documented Limitation
- To protect Node/PostgreSQL memory and avoid long-lived HTTP timeouts over WAN without introducing new background-job tables or DDL, exports are bounded to `10,000` rows by default (`25,000` hard cap) and explicitly signal truncation via `X-Report-Truncated: true` and a UI badge in `ReportsPage.jsx`.
