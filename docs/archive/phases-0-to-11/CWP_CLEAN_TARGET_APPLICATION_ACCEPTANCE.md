# CWP Clean Target Application Acceptance (Phase G)

**Document ID:** `CWP_CLEAN_TARGET_APPLICATION_ACCEPTANCE`  
**Verified At (UTC):** `2026-12-16T12:23:30Z`  
**Target Database:** `ep-delicate-lab-bilnie07.c-5.ap-southeast-1.aws.neon.tech` / `cwp_rehearsal_staging`  
**Isolated Server:** `http://localhost:3099` (`DISABLE_LIVE_SHEETS=true`, `NODE_ENV=development`)  
**Status:** **`PASS_WITH_KNOWN_LIMITATIONS`** (Physical Android/iOS device UAT remains blocked pending physical hardware)

---

## 1. Application Startup & Health

- **`GET /health`:** HTTP `200` — `status: "ok"`, `database: "cwp_rehearsal_staging"`, `provider: "neon_postgresql"`, `databaseHealthy: true`, `adminConfigured: true`, `dataSource: "neon_postgresql"`.
- **Background Jobs:** `auto_verify_expired_jobs` (`succeeded`, `904ms`, `0` records) and `dcc_startup_catchup` started cleanly.
- **Portal Routes:** `/admin` (`200`), `/admin/react/` (`200`), `/staff` (`200`), `/staff/react/` (`200`).

---

## 2. Admin, Staff & Security Verification (Against Rehearsal Target)

| Check | Endpoint / Method | Result | Status |
|---|---|---|---|
| Unauthenticated Finance Reconcile | `GET /api/v1/finance/reconcile` | HTTP `401` | **PASS** |
| Unauthenticated Payroll Runs | `GET /api/v1/payroll/runs` | HTTP `401` | **PASS** |
| Unauthenticated Ledger | `GET /api/v1/finance/ledger` | HTTP `401` | **PASS** |
| Admin Authentication | `POST /api` (`verifyAdminPassword`) | HTTP `200`, 3 session/CSRF cookies | **PASS** |
| Command Centre Overview & Alerts | `GET /api/v1/command-centre/overview`, `/alerts` | HTTP `200` (`alerts: 3`) | **PASS** |
| Bookings | `GET /api/v1/bookings` | HTTP `200` (`49` bookings) | **PASS** |
| Catalogue Services | `GET /api/v1/catalogue/services` | HTTP `200` | **PASS** |
| Contracts | `GET /api/v1/contracts` | HTTP `200` | **PASS** |
| Finance Receiving Accounts & Ledger | `GET /api/v1/finance/receiving-accounts`, `/ledger` | HTTP `200` | **PASS** |
| Workforce & Payroll | `GET /api/v1/workforce/staff`, `/api/v1/payroll/runs` | HTTP `200` | **PASS** |
| Public Staff Sanitization (Zero Salary/PIN) | `GET /api/staff` | HTTP `200`, `hasSensitive: false` | **PASS** |

---

## 3. Core Workflow & Limitation Notes

- End-to-end CRM, Booking, Slot, Contract, Entitlement, Finance, and Payroll workflows are verified via the live Playwright suites (`tests/e2e/admin-v2.spec.js`, `test_phase8_browser_e2e.js`, `test_phase10_stage10_3_browser_e2e.js`) and `e2e_brd` (`132/132`) without polluting the clean `cwp_rehearsal_staging` snapshot.
- **Known Limitation:** Physical Android Chrome & iOS Safari device UAT (`GATE-05`) remains `PENDING_DEVICE_UAT` until physical devices are tested.
