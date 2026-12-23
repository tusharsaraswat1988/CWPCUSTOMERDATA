# CWP Phase B8 — WS-B8.1: D-17 Role Mapping & RBAC Audit

**Timestamp (IST):** 2026-12-22 11:08 IST  
**Authority:** `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` v1.2, `services/orgScopeService.js` (`D17_POLICY_STATUS = 'OWNER_APPROVED'`, `D17_APPROVED_AT = '2026-12-16'`)

---

## 1. Canonical D-17 Roles (`services/orgScopeService.js`)

`APPROVED_ROLES`:
1. `superadmin` (aliases: `owner`, `superadmin`)
2. `business_unit_admin` (aliases: `business_unit_admin`, `bu_admin`)
3. `city_manager` (alias: `city_manager`)
4. `finance_admin` (alias: `finance_admin`)
5. `supervisor` (aliases: `supervisor`, `zone_lead`, `team_lead`, `team_leader`)
6. `cleaner` (aliases: `cleaner`, `field_staff`, `staff`)
7. `customer` (alias: `customer`)

Unrecognized role strings (including `'admin'`, `'ops_manager'`, `'finance'`) normalize to `'unknown'` (`evaluatePermission` returns `403 ROLE_DENIED` with `0` permissions).

---

## 2. Seeded Account Audit (`scripts/seed_dev_db.js` & Live DB-DEV Read-Only Inspection)

| Account | Deterministic UUID (`detUuid`) | Current DB-DEV Role | Target Canonical Role | Assigned Scope Required | Expected Permission Count & Key Boundaries | Prohibited Permissions (Sample) |
|---|---|---|---|---|---|---|
| `test_superadmin` | `70ef10f4-a480-477b-a51e-3c7eb1d20203` (`admin:super`) | `superadmin` | `superadmin` | Global (`isSuperadmin = true`) | **45** permissions (`global`) | None (full admin) |
| `test_admin` | `c6958c9d-3804-4622-abf4-5ea3c2b1dd53` (`admin:admin`) | `admin` *(unknown)* | `business_unit_admin` | `user_business_unit_access`: `TEST-BU-NORTH` (`bu:north`) | **29** permissions (`bu` boundary): `org.zone.manage`, `org.read`, `staff.manage`, `crm.*`, `ops.*`, `workforce.*` (incl. `payroll.view`, `payroll.calculate`) | `org.bu.manage`, `org.city.manage`, `admin.users.manage`, `staff.pin.reset`, `finance.*`, `workforce.payroll.approve/finalize/settle` |
| `test_ops_mgr` | `ca045fb6-dec5-4a97-a854-312246bfd6d0` (`admin:ops`) | `ops_manager` *(unknown)* | `city_manager` | `user_city_access`: `TEST-NOIDA` (`city:noida`) | **25** permissions (`city` boundary): `org.zone.manage`, `org.read`, `staff.manage`, `crm.leads.*`, `crm.customers.read/write`, `crm.asset.delete`, `ops.*`, `workforce.*` (`leave.approve`, `fuel.approve`, `staff.read`, `staff.kyc.read`, `attendance.*`, `operations.*`, `payroll.view`) | `org.bu.manage`, `org.city.manage`, `admin.users.manage`, `staff.pin.reset`, `crm.customer.merge`, `finance.*`, `workforce.staff.transfer`, `workforce.compensation.manage`, `workforce.payroll.calculate/approve/finalize/settle` |
| `test_finance` | `925a25bc-1e39-45c5-a0c6-cc66ea242c49` (`admin:fin`) | `finance` *(unknown)* | `finance_admin` | `user_business_unit_access`: `TEST-BU-NORTH` (`bu:north`) | **12** permissions (`bu` boundary): `org.read`, `crm.customers.read`, `ops.contracts.read`, `finance.ar.view`, `finance.payment.record`, `finance.allocation.reverse`, `finance.refund.approve` *(fails closed without `refundThresholdConfigured`)*, `workforce.payroll.view/calculate/approve/finalize/settle` | `staff.manage`, `staff.pin.reset`, `crm.customers.write`, `crm.leads.*`, `ops.bookings.manage`, `ops.contracts.manage`, `ops.routes.manage`, `ops.work.verify`, `finance.gst.policy.manage` |

---

## 3. Critical Finding on Scope Resolution (`db/repositories/orgAccessRepo.js`)

Read-only inspection of DB-DEV (`ep-weathered-frost-bi6gwflo`) confirmed:
- `public.user_business_unit_access`: **0 rows**
- `public.user_city_access`: **0 rows**

Because `orgAccessRepo.resolveActorScopeFromDb()` fails closed when assignment rows are absent, fixing `admin_users.role` alone without also seeding `user_business_unit_access` (`test_admin`, `test_finance`) and `user_city_access` (`test_ops_mgr`) would still cause `evaluatePermission()` to return `403 BU_SCOPE_REQUIRED` / `403 CITY_SCOPE_REQUIRED`.

**DML Hold:** Existing DB-DEV rows cannot be updated without separate owner DML approval. Therefore, `scripts/seed_dev_db.js` will be updated for future deterministic seeds, and exact account-level DML statements for DB-DEV will be presented for owner authorization.
