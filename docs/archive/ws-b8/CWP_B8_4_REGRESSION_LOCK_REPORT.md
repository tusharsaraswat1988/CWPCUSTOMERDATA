# CWP Phase B8 — WS-B8.4: Regression & Security Lock Report

**Date (`Asia/Kolkata`):** 2026-12-22  
**Target Database:** Verified DB-DEV (`ep-weathered-frost-bi6gwflo-pooler.c-5.ap-southeast-1.aws.neon.tech` / `neondb`)

---

## 1. Build & Typecheck Verification

| Check | Result | Timing / Notes |
|---|---|---|
| `npm run build:admin` | **PASS** | `2.54s`, 129 modules |
| `npm run build:staff` | **PASS** | `1.77s`, 106 modules |
| `npm run typecheck:staff` | **PASS** | 0 TypeScript errors |

---

## 2. Sequential Regression Suites Executed (13 / 13 PASS)

| # | Suite | Result |
|---|---|---|
| 1 | `tests/test_b8_2_isolation_and_offline.js` | **PASS** (`4/4`, including offline reload persistence & 503 recovery) |
| 2 | `tests/test_b8_4_remediation.js` | **PASS** (`3/3`: legacy `/api/customers` & `/api/leads` D-17 scope, fuel-claim fail-closed, `LoginGate.jsx` 4-account Playwright login) |
| 3 | `tests/test_b7_a_v1_api_migration.js` | **PASS** (`7/7`) |
| 4 | `tests/test_b7_b1_canonical_decoupling.js` | **PASS** (`7/7`) |
| 5 | `tests/test_b7_b_task3b1_auth_remediation.js` | **PASS** (`8/8`) |
| 6 | `tests/test_phase10_stage10_1_command_centre.js` | **PASS** (`6/6`) |
| 7 | `tests/test_phase10_stage10_2_operational_modules.js` | **PASS** (`5/5`) |
| 8 | `tests/test_phase10_stage10_3_admin_modules.js` | **PASS** (`8/8`) |
| 9 | `tests/test_geofence_unit.js` | **PASS** (`17/17`) |
| 10 | `tests/test_geofence_pg.js` | **PASS** (`11/11`) |
| 11 | `tests/test_b5_c_dcc_entitlements.js` | **PASS** (`16/16` + 5 PG concurrency tests; DB-DEV historical checksum preserved 100%) |
| 12 | `tests/test_b5_d_dcc_renewal.js` | **PASS** (`15/15`) |
| 13 | `tests/test_b6_acceptance_audit.js` | **PASS** (`3/3`) |

*(Note: In `tests/test_b6_acceptance_audit.js:353`, the isolated test compensation fixture was updated to include `fuelRatePerKm: 10` so its fuel approve/reject test operates under the new server-authoritative D-10 policy check rather than relying on client-supplied `ratePerKm`.)*
