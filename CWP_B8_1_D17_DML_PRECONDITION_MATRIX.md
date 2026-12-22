# CWP B8.1 — DB-DEV D-17 DML Precondition Matrix

**Timestamp (IST):** 2026-12-22 11:20 IST  
**Source:** Read-Only `SELECT` against `ep-weathered-frost-bi6gwflo.c-5.ap-southeast-1.aws.neon.tech` (`neondb` / `br-fancy-darkness-bifuledy`)

---

## 1. Account Preconditions (`public.admin_users`)

| Username | Observed UUID (`id`) | Observed `role` | Observed `is_active` | Target `role` | Precondition Status |
|---|---|---|---|---|---|
| `test_superadmin` | `70ef10f4-a480-477b-a51e-3c7eb1d20203` | `superadmin` | `true` | `superadmin` *(unchanged)* | **PASS** |
| `test_admin` | `c6958c9d-3804-4622-abf4-5ea3c2b1dd53` | `admin` | `true` | `business_unit_admin` | **PASS** |
| `test_ops_mgr` | `ca045fb6-dec5-4a97-a854-312246bfd6d0` | `ops_manager` | `true` | `city_manager` | **PASS** |
| `test_finance` | `925a25bc-1e39-45c5-a0c6-cc66ea242c49` | `finance` | `true` | `finance_admin` | **PASS** |

---

## 2. Organization Scope Preconditions

| Entity | Observed `id` | Code | Name | `is_active` | Row Count | Status |
|---|---|---|---|---|---|---|
| Business Unit | `c1c40ddd-0a95-4b14-a0a7-4aaf6363a370` | `TEST-BU-NORTH` | `[TEST] CWP North Zone` | `true` | `1` | **PASS** |
| City | `aa96048f-71cc-4bff-ae08-c061a15ac179` | `TEST-NOIDA` | `[TEST] Noida` | `true` | `1` | **PASS** (`business_unit_id = c1c40ddd-...`) |

---

## 3. Existing Access & Deterministic ID Preconditions

| Table | Current Total Rows | Inactive / Conflicting Rows | Target Deterministic ID (`detUuid`) | Target Scope | Status |
|---|---|---|---|---|---|
| `public.user_business_unit_access` | `0` | `0` | `675528c6-0892-47a1-a444-de5a814efd3d` (`bua:admin`) | `test_admin` → `TEST-BU-NORTH` (`operations_admin`) | **PASS (No conflict)** |
| `public.user_business_unit_access` | `0` | `0` | `c59a1551-65ce-49f3-a141-e40a78ec7adb` (`bua:fin`) | `test_finance` → `TEST-BU-NORTH` (`finance_admin`) | **PASS (No conflict)** |
| `public.user_city_access` | `0` | `0` | `dc8f1a40-3e0a-47ef-ab44-bee20c98b72f` (`ca:ops`) | `test_ops_mgr` → `TEST-NOIDA` (`granted_by = 'b8_1_reconciliation'`) | **PASS (No conflict)** |
