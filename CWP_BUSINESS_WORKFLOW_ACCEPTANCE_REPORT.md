# CWP Business Workflow Acceptance Report (WF-01 to WF-08)

**Document ID:** `CWP_BUSINESS_WORKFLOW_ACCEPTANCE_REPORT`  
**Date (`Asia/Kolkata`):** `2026-12-16 17:15 +05:30`  
**Target Database:** `ep-round-glitter-bias6ik4-pooler.c-5.ap-southeast-1.aws.neon.tech` (`neondb`)  
**Overall Status:** **PASS** (with `OWNER_DECISION_REQUIRED` noted for deferred policy items)

---

## 1. Known Defects Resolved & Verified

| Defect ID | Description | Root Cause & Fix | Verification Evidence | Status |
|---|---|---|---|---|
| `DEF-WF01-01` | Customer field mapping between React Admin and backend persistence | `CustomersPage.jsx` expected `{ customers }` instead of raw array from `getAllCustomers` and lacked `customerName`/`customerNumber`/`carNumber` aliases. Updated `CustomersPage.jsx` & rebuilt `public/admin-react/`. | Playwright browser Add Customer + reload + server restart persistence (`Browser UI Test Customer`, `9719853451`) | **PASS** |
| `DEF-WF04-01` | Admin/Staff shared-origin cookie precedence | `server.js` `/api/v1/*` resolved `admin` before `staff` when both cookies existed on `/api/v1/workforce/me/*`. Updated `server.js` to prefer `staff` session on `/api/v1/workforce/me/*`. | Live `GET /api/v1/workforce/me/today` with both `cwp_adm_sess` + `cwp_stf_sess` returned `200 OK`; `test_wp02_staff_me_today_auth.js` 7/7 PASS | **PASS** |
| `DEF-WF04-02` | Staff record persistence across server restart | `saveStaffMember` persists to `public.staff` and `public.staff_auth` in Neon PG. | Live `saveStaffMember` persisted `TWF*` staff in `public.staff` & authenticated via `verifyStaffPin` | **PASS** |
| `DEF-WF07-01` | Finance receiving account creation & authorization | `financeRouter.js` used empty in-memory Map and had no `POST /api/v1/finance/receiving-accounts`. Wired `public.receiving_accounts` GET/POST with `finance.gst.policy.manage` permission. | Live `GET` (3 seeded accounts) + `POST` (`201 Created`) + payment + verify + allocate verified | **PASS** |

---

## 2. Business Workflows WF-01 through WF-08 (Live Neon PG)

| Workflow | Scope Tested | API / Browser Evidence | Status |
|---|---|---|---|
| **WF-01 CRM** | Create customer, `getAllCustomers`, browser UI create + reload + server restart persistence | `POST /api` `saveCustomer`, Playwright `02_admin_customers_desktop.png` | **PASS** |
| **WF-02 Catalogue & Pricing** | List PG services, create service version draft, publish version | `GET/POST /api/v1/catalogue/services`, `POST .../publish` | **PASS** |
| **WF-03 Booking & Calendar** | Operating hours config, 15-min slot validation (reject `10:07` with `400`), atomic slot reservation | `POST /api/v1/bookings/calendar/config`, `POST /api/v1/bookings/slots/reserve` | **PASS** |
| **WF-04 Staff & Work Execution** | Staff creation, PIN auth, single-device lock enforcement, shared-origin `/me/today`, IDOR `403` on `/payroll/runs`, D-18 zero-salary Staff Profile | `verifyStaffPin`, `/api/v1/workforce/me/today`, `06_staff_mobile_today.png` | **PASS** |
| **WF-05 DCC Contracts** | Create & activate DCC contract, append amendment, `contract_events` audit | `POST /api/v1/contracts`, `POST /api/v1/contracts/:id/amend` | **PASS** |
| **WF-06 Solar Contracts & Visits** | Create Solar AMC contract, record `solar_inspection_records` | `POST /api/v1/contracts`, `POST /api/v1/contracts/:id/inspections` | **PASS** |
| **WF-07 Finance, GST & Invoices** | Receiving accounts, GST invoice issuance, manual payment (`pending_verification` allocation blocked `409`), verification, invoice allocation, reconcile (`-₹300` variance preserved) | `/api/v1/finance/*`, `03_admin_finance_desktop.png` | **PASS** |
| **WF-08 Attendance & Payroll** | Compensation config creation, payroll run creation, finalization, `payroll_audit_events` | `/api/v1/payroll/compensation-rules`, `/api/v1/payroll/runs`, `.../finalize` | **PASS** |

---

## 3. Items Dependent on Owner Policy Decisions (`OWNER_DECISION_REQUIRED`)

- Historical `-₹300.00` booking balance discrepancy (`SUM(total_amount)` = ₹67,800.00 vs `SUM(due_amount)` = ₹68,100.00) — preserved untouched pending owner financial investigation.
- `49/49` legacy bookings `business_unit_id` backfill (`VNS-HQ`) and `19` legacy `subscriptions` retirement policy.
- Deferred policy decisions (`D-01`–`D-07`, `D-10`–`D-15`, `D-19`, `D-20`, `CUST-P10`) remain unfabricated and flagged `OWNER_DECISION_REQUIRED`.
