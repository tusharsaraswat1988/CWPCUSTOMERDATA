# CWP Phase B8 — WS-B8.1: D-17 RBAC Acceptance Report

**Timestamp (IST):** 2026-12-22 11:25 IST  
**Status:** **PASS — LIVE DB-DEV D-17 RBAC ACCEPTED** *(Owner-authorized DML executed & verified on `ep-weathered-frost-bi6gwflo`)*

---

## 1. Contract & Code-Level Verification (Executed & Passed)

All four seeded Admin roles and negative RBAC boundaries were verified against `services/orgScopeService.js`, `routes/v1/orgRouter.js`, `routes/v1/workforceRouter.js`, `routes/v1/financeRouter.js`, and `scripts/seed_dev_db.js`:

| Account | Target D-17 Role | Contract / Scope Verification | Negative RBAC Verification |
|---|---|---|---|
| `test_superadmin` | `superadmin` (global, 45 permissions) | **PASS** (`staff.pin.reset` = allowed, `org.bu.manage` = allowed) | N/A (full admin) |
| `test_admin` | `business_unit_admin` (`TEST-BU-NORTH`) | **PASS** (`ops.bookings.manage` in `BU_NORTH` = allowed) | **PASS** (`BU_SOUTH` → `CROSS_BU_DENIED`; `org.bu.manage`, `staff.pin.reset`, `finance.payment.record` → `ROLE_PERMISSION_DENIED`) |
| `test_ops_mgr` | `city_manager` (`TEST-NOIDA`) | **PASS** (`ops.bookings.manage` in `CITY_NOIDA` = allowed) | **PASS** (`CITY_GGN` → `CROSS_CITY_DENIED`; `finance.ar.view`, `staff.pin.reset` → `ROLE_PERMISSION_DENIED`) |
| `test_finance` | `finance_admin` (`TEST-BU-NORTH`) | **PASS** (`finance.ar.view`, `finance.payment.record` in `BU_NORTH` = allowed) | **PASS** (`BU_SOUTH` → `CROSS_BU_DENIED`; `staff.pin.reset`, `ops.bookings.manage` → `ROLE_PERMISSION_DENIED`) |
| Staff (`TST-CLN-01`) | `cleaner` (`assigned_work`) | **PASS** (Staff self-scope) | **PASS** (`GET /api/v1/org/business-units` → `403`, `GET /api/v1/finance/invoices` → `403 ROLE_PERMISSION_DENIED`) |

Additional verified protections (`tests/test_b7_b_task3b1_auth_remediation.js`, `tests/test_b7_a_v1_api_migration.js`, `tests/test_b7_b1_canonical_decoupling.js`):
- Finance role rejected on `POST /api/v1/workforce/staff/:id/reset-pin`.
- CSRF enforcement (`403 CSRF_INVALID`) and IDOR / cross-BU / cross-city / cross-staff isolation verified.

---

## 2. Live DB-DEV DML Execution & Post-Execution Acceptance

Following explicit owner authorization (`ep-weathered-frost-bi6gwflo` / `neondb` / `br-fancy-darkness-bifuledy`), `CWP_B8_1_D17_DML_EXECUTION_PLAN.sql` executed and committed atomically (`0` errors, all pre/postconditions passed):

- `public.admin_users`: `test_admin` → `business_unit_admin`, `test_ops_mgr` → `city_manager`, `test_finance` → `finance_admin`, `test_superadmin` & `admin` → `superadmin` (unchanged).
- `public.user_business_unit_access`: `test_admin` → `TEST-BU-NORTH` (`operations_admin`, `is_active: true`, `id: 675528c6-0892-47a1-a444-de5a814efd3d`); `test_finance` → `TEST-BU-NORTH` (`finance_admin`, `is_active: true`, `id: c59a1551-65ce-49f3-a141-e40a78ec7adb`).
- `public.user_city_access`: `test_ops_mgr` → `TEST-NOIDA` (`is_active: true`, `granted_by: 'b8_1_reconciliation'`, `id: dc8f1a40-3e0a-47ef-ab44-bee20c98b72f`).

### Live HTTP RBAC Verification Against DB-DEV (`ep-weathered-frost-bi6gwflo`)

| Account | Live Login & Session | Observed Scope & Permissions | Negative RBAC Checks | Result |
|---|---|---|---|---|
| `test_superadmin` | `200` (`role=superadmin`) | `45` permissions, sees all BUs | N/A | **LIVE PASS** |
| `test_admin` | `200` (`role=business_unit_admin`) | `1` BU (`TEST-BU-NORTH`) | `GET /api/v1/finance/invoices` → `403`, `POST /api/v1/workforce/staff/:id/reset-pin` → `403` | **LIVE PASS** |
| `test_ops_mgr` | `200` (`role=city_manager`) | `1` City (`TEST-NOIDA`) | `GET /api/v1/finance/invoices` → `403` | **LIVE PASS** |
| `test_finance` | `200` (`role=finance_admin`) | `1` BU (`TEST-BU-NORTH`), `GET /api/v1/finance/invoices` → `200` | No-CSRF `POST` → `403`, `POST /api/v1/workforce/staff/:id/reset-pin` → `403` | **LIVE PASS** |

### Exact Account-Level DML Awaiting Owner Authorization (DB-DEV Only)

```sql
UPDATE public.admin_users SET role = 'business_unit_admin' WHERE id = 'c6958c9d-3804-4622-abf4-5ea3c2b1dd53' AND username = 'test_admin';
UPDATE public.admin_users SET role = 'city_manager'        WHERE id = 'ca045fb6-dec5-4a97-a854-312246bfd6d0' AND username = 'test_ops_mgr';
UPDATE public.admin_users SET role = 'finance_admin'       WHERE id = '925a25bc-1e39-45c5-a0c6-cc66ea242c49' AND username = 'test_finance';

INSERT INTO public.user_business_unit_access (id, admin_user_id, business_unit_id, role_scope, is_active)
SELECT gen_random_uuid(), a.id, b.id, 'operations_admin', true
FROM public.admin_users a, public.business_units b
WHERE a.username = 'test_admin' AND b.code = 'TEST-BU-NORTH'
ON CONFLICT (admin_user_id, business_unit_id) DO NOTHING;

INSERT INTO public.user_business_unit_access (id, admin_user_id, business_unit_id, role_scope, is_active)
SELECT gen_random_uuid(), a.id, b.id, 'finance_admin', true
FROM public.admin_users a, public.business_units b
WHERE a.username = 'test_finance' AND b.code = 'TEST-BU-NORTH'
ON CONFLICT (admin_user_id, business_unit_id) DO NOTHING;

INSERT INTO public.user_city_access (id, admin_user_id, city_id, is_active, granted_by)
SELECT gen_random_uuid(), a.id, c.id, true, 'b8_1_reconciliation'
FROM public.admin_users a, public.cities c
WHERE a.username = 'test_ops_mgr' AND c.code = 'TEST-NOIDA'
ON CONFLICT (admin_user_id, city_id) DO NOTHING;
```
