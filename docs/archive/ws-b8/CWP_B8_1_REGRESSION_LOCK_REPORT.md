# CWP Phase B8 — WS-B8.1: Regression Lock Report

**Timestamp (IST):** 2026-12-22 11:13 IST  
**DB Target:** `ep-weathered-frost-bi6gwflo.c-5.ap-southeast-1.aws.neon.tech` (`neondb`, schema `075`)  
**Execution Mode:** Strictly sequential

---

## 1. Frontend Builds & TypeScript Verification

| Check | Command | Result | Details |
|---|---|---|---|
| Admin React Build | `npm run build:admin` | **PASS** | Built in `1.51s`, `129` modules, `0` warnings |
| Staff React Build | `npm run build:staff` | **PASS** | Built in `920ms`, `106` modules, `0` warnings |
| Staff TypeScript Check | `npm run typecheck:staff` | **PASS** | `0` errors (`tsc --noEmit`) |

---

## 2. Sequential Regression Suite Results (13 / 13 PASSED)

| # | Suite | Result | Observed Output |
|---|---|---|---|
| 1 | `tests/test_b7_b_task3b1_auth_remediation.js` | **PASS** | `8/8` checks passed |
| 2 | `tests/test_b7_a_v1_api_migration.js` | **PASS** | `7 passed, 0 failed` |
| 3 | `tests/test_b7_b1_canonical_decoupling.js` | **PASS** | `7 passed, 0 failed` |
| 4 | `tests/test_phase11_4_boot_safety.js` | **PASS** | `7 passed, 0 failed` |
| 5 | `tests/test_phase10_stage10_1_command_centre.js` | **PASS** | `6 passed, 0 failed` |
| 6 | `tests/test_phase10_stage10_2_operational_modules.js` | **PASS** | `5 passed, 0 failed` |
| 7 | `tests/test_phase10_stage10_3_admin_modules.js` | **PASS** | `8 passed, 0 failed` |
| 8 | `tests/test_geofence_unit.js` | **PASS** | `17/17` unit scenarios passed |
| 9 | `tests/test_geofence_pg.js` | **PASS** | `11/11` PG integration tests passed |
| 10 | `tests/test_b5_c_dcc_entitlements.js` | **PASS** | `16 passed, 0 failed` (historical checksums `63953903...` preserved 100%) |
| 11 | `tests/test_b5_d_dcc_renewal.js` | **PASS** | `15/15` test groups passed |
| 12 | `tests/test_b6_acceptance_audit.js` | **PASS** | `3 passed, 0 failed` |
| 13 | `tests/test_b6_browser_e2e.js` | **PASS** | `ALL CHECKS PASSED` (Admin Solar + Workforce + Staff Solar + proof upload + Staff IDOR) |
