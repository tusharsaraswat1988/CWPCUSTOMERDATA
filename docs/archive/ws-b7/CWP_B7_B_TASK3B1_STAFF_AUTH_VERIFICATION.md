# CWP — B7-B Task 3B.1: Staff Authentication & Workflow Verification Report

**Timestamp (IST):** 2026-12-22 10:56:50 IST  
**Target:** `http://localhost:3005` connected to `ep-weathered-frost-bi6gwflo` / `neondb`

---

## 1. Staff PIN Provisioning & Authentication

1. Authenticated as `test_superadmin` (`staff.pin.reset` permission verified).
2. Provisioned controlled test PINs via `POST /api/v1/workforce/staff/:staffId/reset-pin` for all 4 seeded staff accounts:
   - `TST-SUP-01`: **PASS (200)**
   - `TST-CLN-01`: **PASS (200)**
   - `TST-CLN-02`: **PASS (200)**
   - `TST-CLN-03`: **PASS (200)**
3. Verified `POST /api/v1/auth/staff/login` + `GET /api/v1/auth/session` + Admin endpoint isolation (`GET /api/v1/finance/invoices` → `403`):
   - `TST-SUP-01`: **PASS** (`login=200`, `actorType=staff`, `adminEndpoint=403`)
   - `TST-CLN-01`: **PASS** (`login=200`, `actorType=staff`, `adminEndpoint=403`)
   - `TST-CLN-02`: **PASS** (`login=200`, `actorType=staff`, `adminEndpoint=403`)
   - `TST-CLN-03`: **PASS** (`login=200`, `actorType=staff`, `adminEndpoint=403`)

---

## 2. Staff Workflow Verification (`TST-CLN-01` & Playwright B6 E2E)

| Workflow | Endpoint / Test | Result |
|---|---|---|
| Staff Data & Daily Car Cleaning Roster | `GET /api/staff-data` | **PASS (200)** (`dailyCarCleaning` + profile keys returned) |
| Today & Assigned Work | `GET /api/v1/workforce/me/today`, `GET /api/v1/workforce/me/assignments` | **PASS (200)** (returns `0` service/solar `work_occurrences` until a booking/solar visit is assigned) |
| Attendance & Geofence | `GET /api/v1/workforce/me/geofence-status` (200), `POST /api/v1/workforce/me/attendance/checkin` (201) | **PASS** |
| Fuel & Travel Claims | `POST /api/v1/payroll/fuel-claims` (201), `GET /api/v1/payroll/fuel-claims` (200) | **PASS** |
| Profile & Service History | `GET /api/v1/workforce/me/history` (200), `GET /api/v1/workforce/me/roster` (200) | **PASS** |
| Offline Queue Sync | `POST /api/v1/workforce/me/sync-completions` | **PASS (200)** |
| Solar Visit Completion + Proof Photo + Cross-Staff IDOR (Browser E2E) | `tests/test_b6_browser_e2e.js` (`/staff`) | **PASS** (`[TEST] Cleaner Suresh` completed visit with proof photo, persisted across reload, Ramesh isolated) |

*(Note: `POST /api/v1/workforce/me/dcc-completions` expects the canonical `dailyCleanKey` / vehicle-customer target payload used by the Staff React PWA rather than a bare `dcc_daily_jobs.id` UUID.)*
