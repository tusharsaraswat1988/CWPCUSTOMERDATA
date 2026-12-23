# CWP Final Production Smoke Test Report

**Document ID:** `CWP_FINAL_PRODUCTION_SMOKE_TEST_REPORT`  
**Target URL:** `https://cwpdetailers.in` (Railway Deployment `ca290b64-a4cf-4315-8b13-018a922d11d5`, Commit `2cab795`)  
**Target Database:** New Neon (`ep-round-glitter-bias6ik4-pooler.c-5.ap-southeast-1.aws.neon.tech` / `neondb`)  
**Executed At (`Asia/Kolkata`):** `2026-12-16 18:33:38 +05:30` (`2026-12-16T13:03:38Z`)  
**Verdict:** **`PASS` (`18/18` checks passed; zero post-smoke variance)**

---

## 1. Pre-Identified Test Entities & Cleanup Policy

In accordance with owner authorization (**A4**), the live smoke test created zero payments, zero invoices, and zero financial ledger rows, and avoided touching any real customer phone/WhatsApp or existing active staff device sessions:

| Temporary Entity | Exact Pre-Identified ID | Purpose | Post-Test Treatment |
|---|---|---|---|
| Synthetic Smoke Staff | `id = 99999999-9999-4999-8999-999999999999` (`staff_code = 'SMOKE99'`, `dcc_and_services`, `can_car_wash = TRUE`, `can_dcc = TRUE`) | Verify Staff login, `/api/v1/workforce/me/today`, D-18 zero salary, D-17 `403`, and booking assignment without disturbing `STF01`–`STF04` | Deleted in `finally` (`staff`, `staff_auth`, `auth_sessions`) |
| Reversible Non-Billable Smoke Booking (`service_jobs`) | `id = 94e51099-9533-4904-be42-0c0e445410eb` (`servicePrice = 0`, `isBillable = false`, `scheduledDate = '2026-12-28'`) | Verify `createServiceBooking` + assignment to `SMOKE99` + `cancelSpecialJob` end-to-end against live PG | Cancelled via `cancelSpecialJob` API (`200`), then deleted from `service_jobs` in `finally`; append-only `audit_logs` `#173` (`BOOKING_CREATED_AND_ASSIGNED`) remains as immutable audit evidence |

---

## 2. Live Production Smoke Test Results (`18/18 PASS`)

| # | Verification Dimension | Endpoint / Action Tested | Observed Result | Status |
|---:|---|---|---|---|
| 1 | Health & DB Identity | `GET /health` | `200`, `database: "neondb"`, `provider: "neon_postgresql"`, `databaseHealthy: true`, `adminConfigured: true`, `cloudinary: true` | **PASS** |
| 2 | Static & React Portals | `GET /`, `/admin`, `/admin/react`, `/staff/react` | HTTP `200, 200, 200, 200` | **PASS** |
| 3 | Unauthenticated API Protection | `GET /api/v1/finance/reconcile`, `/api/v1/command-centre/overview`, `POST /api` | HTTP `401, 401, 401` | **PASS** |
| 4 | Admin Authentication | `POST /api` (`verifyAdminPassword`) | HTTP `200`, session token + cookie issued | **PASS** |
| 5 | Admin Session Context | `GET /api/v1/auth/session` | HTTP `200`, `role = superadmin` | **PASS** |
| 6 | Customer & Vehicle Lookup | `POST /api` (`getAllCustomers`, `getLeads`, `getVehicles`) | `51` active customers, `5` leads, `58` vehicles (`vehicles` total `59`) | **PASS** |
| 7 | Service Catalogue | `GET /api/v1/catalogue/services` | HTTP `200`, `7` services | **PASS** |
| 8 | Booking Availability | `GET /api/v1/bookings/slots` | HTTP `200`, `persistence: "postgresql"` | **PASS** |
| 9 | Finance Reconciliation | `GET /api/v1/finance/reconcile` | HTTP `200`: `bookings.count = 49`, `total_amount = 67800.00`, `paid_amount = 1600.00`, `due_amount = 66200.00`, `variance = 0`, `invoices = 0`, `payments.count = 1 (1600.00)` | **PASS** |
| 10 | Receiving Accounts | `GET /api/v1/finance/receiving-accounts` | HTTP `200`, `count = 3` (`Cash Drawer`, `Bank`, `UPI`) | **PASS** |
| 11 | Fail-Closed GST Control (`D-12`) | `POST /api/v1/finance/invoices` (`docType: 'tax_invoice'`) | HTTP `409`, `code: "TAX_POLICY_INCOMPLETE"` (blocked without CA tax policy) | **PASS** |
| 12 | Command Centre | `GET /api/v1/command-centre/overview` | HTTP `200`, `12/12` widgets `available` | **PASS** |
| 13 | Single-Device Staff Protection | `POST /api` (`verifyStaffPin` for `STF02`) | HTTP `409` (existing device lock preserved) | **PASS** |
| 14 | Staff Authentication (`SMOKE99`) | `POST /api` (`verifyStaffPin` for `SMOKE99`) | HTTP `200` | **PASS** |
| 15 | Staff Today Feed & `D-18` Zero Salary | `GET /api/v1/workforce/me/today` | HTTP `200`, zero salary/payroll/stipend fields exposed | **PASS** |
| 16 | `D-17` Role Enforcement | `GET /api/v1/command-centre/overview` as `SMOKE99` | HTTP `403` | **PASS** |
| 17 | Booking Creation + Staff Assignment | `POST /api` (`createServiceBooking` assigned to `SMOKE99`) | HTTP `200`, `jobId = 94e51099-9533-4904-be42-0c0e445410eb`, persisted to `service_jobs` & `audit_logs` `#173` (`BOOKING_CREATED_AND_ASSIGNED`) | **PASS** |
| 18 | Reversible Booking Cancellation | `POST /api` (`cancelSpecialJob` on `94e51099-...`) | HTTP `200`, `success: true`, cleaned up post-test | **PASS** |

---

## 3. Post-Smoke Database Verification (`READ ONLY` Re-Check)

- `public.bookings`: `49` rows, `null_bu = 0`, `total_amount = ₹67,800.00`, `paid_amount = ₹1,600.00`, `due_amount = ₹66,200.00`, `variance = ₹0.00`.
- `public.payments`: `1` confirmed payment (`₹1,600.00` into `Cash Drawer (Office)`); `payment_allocations = ₹1,600.00`; `invoices = 0`; `financial_ledger_entries = 2`.
- `public.staff = 4`, `public.service_jobs = 9`, `meta.schema_migrations = 58` (`001`–`058`), `public.audit_logs.action` = `VARCHAR(100)`, disabled triggers = `0`.
- Active real staff locks (`STF01`: `dev_0cblucx7_mww530g1`, `STF02`: `dev_efvj4y35_mww5y8tg`, `STF04`: `dev-10s3vvfp`) completely untouched.
