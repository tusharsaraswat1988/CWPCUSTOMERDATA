# CWP B8.1 — DB-DEV D-17 RBAC Reconciliation: Final SQL Safety Review

**Timestamp (IST):** 2026-12-22 11:20 IST  
**Mode:** SQL Preparation & Static + Read-Only Verification ONLY (**Zero DML Executed**)  
**Target:** `ep-weathered-frost-bi6gwflo` / `neondb` / `br-fancy-darkness-bifuledy`  
**Verdict:** **SQL SAFETY REVIEW PASS WITH CONDITIONS** *(Ready for owner execution authorization; hardened transaction replaces raw statements)*

---

## 1. Validation of Proposed Statements (`CWP_B8_1_D17_RBAC_ACCEPTANCE_REPORT.md` §2)

| Check | Result | Verification Evidence |
|---|---|---|
| **Account IDs match usernames** | **PASS** | `c6958c9d-3804-4622-abf4-5ea3c2b1dd53` (`test_admin`), `ca045fb6-dec5-4a97-a854-312246bfd6d0` (`test_ops_mgr`), `925a25bc-1e39-45c5-a0c6-cc66ea242c49` (`test_finance`) |
| **Current roles match pre-remediation** | **PASS** | `test_admin` = `'admin'`, `test_ops_mgr` = `'ops_manager'`, `test_finance` = `'finance'` (all `is_active = true`) |
| **`TEST-BU-NORTH` uniqueness** | **PASS** | Exactly 1 active row: `c1c40ddd-0a95-4b14-a0a7-4aaf6363a370` |
| **`TEST-NOIDA` uniqueness** | **PASS** | Exactly 1 active row: `aa96048f-71cc-4bff-ae08-c061a15ac179` (`business_unit_id = c1c40ddd-...`) |
| **`operations_admin` & `finance_admin` valid `role_scope`** | **PASS** | `042_phase1a_financial_foundation.sql:36` `CHECK (role_scope IN ('city_manager', 'finance_admin', 'operations_admin', 'auditor_readonly'))`; `orgAccessRepo.resolveActorScopeFromDb` reads `business_unit_id` where `is_active = TRUE` |
| **`granted_by` column compatibility** | **PASS** | `050_phase2_platform_foundation.sql:57` defines `granted_by VARCHAR(100) NULL`; `'b8_1_reconciliation'` (19 chars) fits cleanly |
| **Unique constraints & FKs** | **PASS** | `uq_user_bu_access (admin_user_id, business_unit_id)` and `uq_user_city_access (admin_user_id, city_id)`; FKs to `admin_users(id)`, `business_units(id)`, `cities(id)` all satisfied |

---

## 2. Hardening Improvements Applied in `CWP_B8_1_D17_DML_EXECUTION_PLAN.sql`

The original 6 raw SQL statements in `CWP_B8_1_D17_RBAC_ACCEPTANCE_REPORT.md` lacked transaction wrapping, DB/branch guards, old-role `WHERE` guards, `ROW_COUNT` checks, conflict detection for inactive/mismatched rows, and deterministic seed UUID alignment. The hardened plan adds:

1. **Single Atomic Transaction (`BEGIN; ... COMMIT;`):** Any failed assertion raises an exception and rolls back the entire transaction.
2. **Environment & Branch Guard:** Asserts `current_database() = 'neondb'` and `current_setting('neon.branch_id', true) = 'br-fancy-darkness-bifuledy'`.
3. **Strict Precondition Assertions:** Verifies exact IDs, usernames, old roles, active status, BU/city uniqueness, and zero conflicting/inactive access rows.
4. **Conflict-Safe Idempotency:** If a correct active access row already exists, it is verified without duplication; if an inactive or mismatched row exists, the transaction aborts with `RAISE EXCEPTION` (never silently overwrites).
5. **Deterministic Seed UUIDs:** Uses `detUuid('bua:admin')`, `detUuid('bua:fin')`, and `detUuid('ca:ops')` matching `scripts/seed_dev_db.js` (collision-checked before insert).
6. **Postcondition & Scope-Count Assertions:** Verifies exact target roles (`business_unit_admin`, `city_manager`, `finance_admin`), unchanged `superadmin` accounts, and exact final row counts (`user_business_unit_access = 2`, `user_city_access = 1`).

---

## 3. Conditions for Execution

1. Execute **only** against `ep-weathered-frost-bi6gwflo` / `neondb` (`br-fancy-darkness-bifuledy`) via `DB_DEV_DATABASE_URL_UNPOOLED` after **explicit owner authorization**.
2. Do **not** execute against Production (`ep-round-glitter-bias6ik4`).
