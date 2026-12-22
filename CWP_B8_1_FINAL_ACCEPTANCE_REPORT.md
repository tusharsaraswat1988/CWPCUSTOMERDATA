# CWP Phase B8 — WS-B8.1: Final Acceptance Report

**Timestamp (IST):** 2026-12-22 11:25 IST  
**Authority:** `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` (v1.2)  
**Final Verdict:** **WS-B8.1 CLOSED — REGRESSION LOCK ESTABLISHED**

---

## 1. Evidence Classification Summary

### A. Independently Verified Code Behavior
- `routes/v1/workforceRouter.js`: `resetStaffPin` and `unlockStaff` object-parameter fixes preserved and committed (`76642ab`).
- `scripts/seed_dev_db.js`: 32-byte `scryptSync` keylen preserved; D-17 canonical roles (`superadmin`, `business_unit_admin`, `city_manager`, `finance_admin`) and `user_business_unit_access` / `user_city_access` deterministic scope inserts added and committed (`76642ab`).
- `services/orgScopeService.js`, `routes/v1/orgRouter.js`, `routes/v1/financeRouter.js`, `routes/v1/workforceRouter.js`: D-17 permission matrix, cross-BU/cross-city denial (`CROSS_BU_DENIED`, `CROSS_CITY_DENIED`), and Staff-on-Admin `403` isolation verified via contract tests.

### B. Tests Actually Executed in This Session
- `npm run build:admin` (`1.51s`, 0 warnings), `npm run build:staff` (`920ms`, 0 warnings), `npm run typecheck:staff` (0 errors).
- D-17 RBAC contract verification script (all 4 canonical Admin roles + Staff isolation).
- **13 / 13** sequential regression suites passed against DB-DEV (`ep-weathered-frost-bi6gwflo`):
  1. `test_b7_b_task3b1_auth_remediation.js` (8/8)
  2. `test_b7_a_v1_api_migration.js` (7/7)
  3. `test_b7_b1_canonical_decoupling.js` (7/7)
  4. `test_phase11_4_boot_safety.js` (7/7)
  5. `test_phase10_stage10_1_command_centre.js` (6/6)
  6. `test_phase10_stage10_2_operational_modules.js` (5/5)
  7. `test_phase10_stage10_3_admin_modules.js` (8/8)
  8. `test_geofence_unit.js` (17/17)
  9. `test_geofence_pg.js` (11/11)
  10. `test_b5_c_dcc_entitlements.js` (16/16, checksum preserved)
  11. `test_b5_d_dcc_renewal.js` (15/15)
  12. `test_b6_acceptance_audit.js` (3/3)
  13. `test_b6_browser_e2e.js` (ALL CHECKS PASSED)

### C. DB-DEV Changes (Owner-Authorized)
- Executed `CWP_B8_1_D17_DML_EXECUTION_PLAN.sql` against verified DB-DEV (`ep-weathered-frost-bi6gwflo` / `neondb` / `br-fancy-darkness-bifuledy`):
  - Updated `public.admin_users`: `test_admin` → `business_unit_admin`, `test_ops_mgr` → `city_manager`, `test_finance` → `finance_admin`.
  - Inserted 2 `public.user_business_unit_access` rows (`test_admin`, `test_finance` → `TEST-BU-NORTH`) and 1 `public.user_city_access` row (`test_ops_mgr` → `TEST-NOIDA`).
- Live HTTP RBAC acceptance verified against DB-DEV for all 4 Admin accounts (`test_superadmin`, `test_admin`, `test_ops_mgr`, `test_finance`) including cross-scope and CSRF `403` enforcement.
- **Zero DDL, zero migrations, zero resets, and zero reseeds executed.**

### D. Report-Derived Claims
- Prior Staff PIN provisioning (`TST-SUP-01`, `TST-CLN-01..03`) and Staff `200`/Admin `403` isolation checks are referenced from `CWP_B7_B_TASK3B1_STAFF_AUTH_VERIFICATION.md` (with Staff IDOR also directly verified in `test_b6_browser_e2e.js` in this session).

### E. Unverified Items & Remaining Blockers
- **None for WS-B8.1.** All WS-B8.1 acceptance criteria are satisfied.

---

## 2. Safety & Boundary Confirmation

- **Production DB & `.env.prod*`:** Never accessed or touched.
- **DB-DEV:** Not reset, reseeded, or mutated.
- **Railway & Google Sheets:** Untouched.
- **B7-C Step 5:** Not executed.
- **B8.2 / B8.3 / B8.4 / Reports UI:** Not started.
