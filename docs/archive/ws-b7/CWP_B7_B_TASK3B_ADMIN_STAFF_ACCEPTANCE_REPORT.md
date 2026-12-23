# CWP — B7-B Task 3B: Admin & Staff Acceptance Report (Gate G)

**Timestamp (IST):** 2026-12-22 10:46:17 IST  
**Target Server:** `http://localhost:3005` (connected to `ep-weathered-frost-bi6gwflo` / `neondb`)  
**Status:** **PARTIAL — BLOCKERS IDENTIFIED**

---

## 1. Admin Workflows

| # | Workflow | Result | Evidence / Notes |
|---|---|---|---|
| 1a | Seeded Superadmin Login (`test_superadmin`) | **FAIL (401)** | **Defect:** `scripts/seed_dev_db.js` `hashTestPassword()` uses `crypto.scryptSync(pw, salt, 64)` (64 bytes), whereas `services/authService.js` `verifyPasswordScrypt()` expects 32 bytes (`scryptSync(..., 32)`). |
| 1b | Primary Admin Login (`admin` + `ADMIN_PASSWORD`) | **PASS (200)** | Authenticated and issued session + CSRF cookies. |
| 2 | Admin RBAC Session (`/api/v1/auth/session`) | **PASS (200)** | `role=superadmin`, `45` permissions returned. |
| 3 | Dashboard & Operations | **PASS (200)** | `/api/v1/command-centre/overview` (200), `/api/v1/ops/routes` (200). |
| 4 | Customers, Locations & Vehicles | **PASS (200)** | `/api/v1/crm/customers` (200, `count=6`). |
| 5a | Workforce Staff List | **PASS (200)** | `/api/v1/workforce/staff` (200, `count=4`). |
| 5b | Staff PIN Provisioning (`reset-pin`) | **FAIL (400)** | **Defect:** `routes/v1/workforceRouter.js` line 429 calls `authService.resetStaffPin(staffId, body.newPin, actorName)` positionally, but `services/authService.js` line 450 expects a destructured object `{ staffId, newPin, adminUser }`. Returns `400 PIN_RESET_FAILED`. |
| 6 | KYC Read | **PASS (200)** | `/api/v1/workforce/staff/:id/kyc` (200). |
| 7 | Bookings & Slot Reservations | **PASS (200)** | `/api/v1/bookings` (200), `/api/v1/bookings/slots?date=2026-12-22` (200). |
| 8 | DCC Contracts & Renewals | **PASS (200)** | `/api/v1/contracts` (200, `contracts=9`), `/api/v1/contracts/admin/renewals/runs` (200, `runs=3`). |
| 9 | Solar Catalogue & Visits | **PASS (200)** | `/api/v1/catalogue/services` (200, `services=3`), `/api/v1/contracts/solar/visits` (200). |
| 10 | Finance, Invoices, Payments & Receivables | **PASS (200)** | `/api/v1/finance/invoices` (200, `4`), `/api/v1/finance/payments` (200, `3`), `/api/v1/finance/receivables` (200). |
| 11 | Reports & Command Centre | **PASS (200)** | `/api/v1/command-centre/alerts` (200), `/api/v1/ops/dcc/reports` (200). |
| UI | `/admin` & `/staff` HTML Entry Points | **PASS (200)** | Both routes served HTTP `200`. |

---

## 2. Staff Workflows

| # | Workflow | Result | Blocker |
|---|---|---|---|
| 1 | Staff Authentication (`/api/v1/auth/staff/login`) | **BLOCKED (400/401)** | Blocked by Defect #2 (`workforceRouter.js` `reset-pin` positional args bug) + `staff_auth` unseeded in `seed_dev_db.js`. |
| 2 | PIN Provisioning via Admin API | **FAIL (400)** | `routes/v1/workforceRouter.js:429` positional argument mismatch with `services/authService.js:450`. |
| 3–8 | Today Jobs, Completion, Attendance/Geofence, Fuel Claims, History, Offline Sync | **BLOCKED (401)** | Could not obtain Staff session cookie due to Staff Auth blocker above. |
