# CWP — B7-B Task 3B.1: Sequential Regression Testing Report

**Timestamp (IST):** 2026-12-22 10:57:27 – 11:01:42 IST  
**Execution Mode:** Strictly sequential (no concurrent DB-mutating suites)

---

## 1. Regression Suite Results

| # | Suite | Result | Summary |
|---|---|---|---|
| 1 | `tests/test_b7_b_task3b1_auth_remediation.js` | **PASS (exit 0)** | 8/8 checks passed (32-byte scrypt, `reset-pin`, `unlock`, RBAC, audit, persistence) |
| 2 | `tests/test_b7_a_v1_api_migration.js` | **PASS (exit 0)** | 7/7 passed |
| 3 | `tests/test_b7_b1_canonical_decoupling.js` | **PASS (exit 0)** | 7/7 passed |
| 4 | `tests/test_phase11_4_boot_safety.js` | **PASS (exit 0)** | 7/7 passed |
| 5 | `tests/test_phase10_stage10_1_command_centre.js` | **PASS (exit 0)** | 6/6 passed |
| 6 | `tests/test_phase10_stage10_2_operational_modules.js` | **PASS (exit 0)** | 5/5 passed |
| 7 | `tests/test_phase10_stage10_3_admin_modules.js` | **PASS (exit 0)** | 8/8 passed |
| 8 | `tests/test_geofence_unit.js` | **PASS (exit 0)** | 17/17 unit scenarios passed |
| 9 | `tests/test_geofence_pg.js` | **PASS (exit 0)** | 11/11 PostgreSQL integration tests passed (with `.env` loaded into env) |
| 10 | `tests/test_b5_c_dcc_entitlements.js` | **PASS (exit 0)** | 16/16 passed (incl. C1–C5 PG concurrency matrix) |
| 11 | `tests/test_b5_d_dcc_renewal.js` | **PASS (exit 0)** | 15/15 B5-D test groups passed |
| 12 | `tests/test_b6_acceptance_audit.js` | **PASS (exit 0)** | 3/3 passed |
| 13 | `tests/test_b6_browser_e2e.js` | **PASS (exit 0)** | All Admin & Staff Playwright browser E2E checks passed |

**Total:** **13 / 13 regression suites passed** (`0` failures).
