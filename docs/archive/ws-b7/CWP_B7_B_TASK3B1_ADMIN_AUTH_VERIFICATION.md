# CWP — B7-B Task 3B.1: Admin Authentication Verification Report

**Timestamp (IST):** 2026-12-22 10:55:50 IST  
**Target:** `http://localhost:3005` connected to `ep-weathered-frost-bi6gwflo` / `neondb`

---

## 1. Seeded Admin Account Verification

After updating the 4 seeded `admin_users` rows on DB-DEV to the corrected 32-byte scrypt hash (matching `scripts/seed_dev_db.js` fix):

| Account | Login (`POST /api/v1/auth/admin/login`) | Session (`GET /api/v1/auth/session`) | Observed Role & Permissions | Notes |
|---|---|---|---|---|
| `test_superadmin` | **PASS (200)** | **PASS (200)** | `superadmin` (`45` permissions, incl. `staff.pin.reset`) | Full superadmin access verified |
| `test_admin` | **PASS (200)** | **PASS (200)** | `unknown` (`0` D-17 permissions) | Seeded with legacy role `'admin'` not in `orgScopeService.ROLE_ALIASES` |
| `test_ops_mgr` | **PASS (200)** | **PASS (200)** | `unknown` (`0` D-17 permissions) | Seeded with legacy role `'ops_manager'` not in `orgScopeService.ROLE_ALIASES` |
| `test_finance` | **PASS (200)** | **PASS (200)** | `unknown` (`0` D-17 permissions) | Seeded with legacy role `'finance'` not in `orgScopeService.ROLE_ALIASES`; denied `staff.pin.reset` (`403`) |

---

## 2. CSRF & RBAC Enforcement

- **CSRF Enforcement:** `POST /api/v1/workforce/staff/:id/reset-pin` without `X-CSRF-Token` returned **403 (`CSRF_INVALID`)**.
- **RBAC Denial:** `test_finance` attempting `POST /api/v1/workforce/staff/:id/reset-pin` returned **403**.

*(Finding: `scripts/seed_dev_db.js` seeds `test_admin`, `test_ops_mgr`, and `test_finance` with legacy role strings `'admin'`, `'ops_manager'`, and `'finance'` rather than D-17 canonical roles `'business_unit_admin'`, `'city_manager'`, and `'finance_admin'`. Authentication succeeds (`200`), while D-17 RBAC treats unrecognized role strings as `unknown` with 0 permissions.)*
