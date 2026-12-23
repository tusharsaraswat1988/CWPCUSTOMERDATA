# CWP Phase B9 — WS-B9.3: Regression Lock Report

**Timestamp (`Asia/Kolkata`):** 2026-12-22 12:55 IST  
**Target Database:** Verified DB-DEV (`ep-weathered-frost-bi6gwflo-pooler.c-5.ap-southeast-1.aws.neon.tech` / `neondb`)

---

## 1. Build & Typecheck Verification

| Check | Result | Timing / Notes |
|---|---|---|
| `npm run build:admin` | **PASS** | `8.29s`, 129 modules |
| `npm run build:staff` | **PASS** | `2.29s`, 106 modules |
| `npm run typecheck:staff` | **PASS** | 0 TypeScript errors |

---

## 2. Sequential Regression Lock (16 / 16 PASS)

| # | Suite | Result |
|---|---|---|
| 1 | `tests/test_b9_2_approved_and_fail_closed.js` | **PASS** (`3/3`) |
| 2 | `tests/test_b9_3_integrated_rc.js` | **PASS** (`6/6` cross-module scenarios + Admin/Staff Playwright) |
| 3 | `tests/test_b8_4_remediation.js` | **PASS** (`3/3`) |
| 4 | `tests/test_b8_2_isolation_and_offline.js` | **PASS** (`4/4`) |
| 5 | `tests/test_b7_a_v1_api_migration.js` | **PASS** (`7/7`) |
| 6 | `tests/test_b7_b1_canonical_decoupling.js` | **PASS** (`7/7`) |
| 7 | `tests/test_b7_b_task3b1_auth_remediation.js` | **PASS** (`8/8`) |
| 8 | `tests/test_d09_training_pay_policy.js` | **PASS** (`3/3`) |
| 9 | `tests/test_phase10_stage10_1_command_centre.js` | **PASS** (`6/6`) |
| 10 | `tests/test_phase10_stage10_2_operational_modules.js` | **PASS** (`5/5`) |
| 11 | `tests/test_phase10_stage10_3_admin_modules.js` | **PASS** (`8/8`) |
| 12 | `tests/test_geofence_unit.js` | **PASS** (`17/17`) |
| 13 | `tests/test_geofence_pg.js` | **PASS** (`11/11`) |
| 14 | `tests/test_b5_c_dcc_entitlements.js` | **PASS** (`16/16` + 5 PG concurrency tests; DB-DEV historical checksum preserved 100%) |
| 15 | `tests/test_b5_d_dcc_renewal.js` | **PASS** (`15/15`) |
| 16 | `tests/test_b6_acceptance_audit.js` | **PASS** (`3/3`) |
