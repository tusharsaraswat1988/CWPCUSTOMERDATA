# CWP Solar Regression Closure Report

**Date:** 2026-12-23  
**Database:** DB-DEV (`ep-weathered-frost-bi6gwflo`)

## 1. Phase 10 Route Registry Synchronization Fix

- **Root Cause:** `tests/test_phase10_stage10_1_command_centre.js` (line 253) asserted a hardcoded route list for `superadmin`, `business_unit_admin`, and `city_manager` that predated the `'solar'` (`/solar`) route in `admin-react/src/shell/routeRegistry.js` (`permission: 'ops.bookings.manage'`).
- **Resolution:** Added `'solar'` to the expected route lists for `superadmin`, `business_unit_admin`, and `city_manager` (all three roles hold `'ops.bookings.manage'` under D-17), without skipping or weakening any assertions.

## 2. Complete Build & Test Results (All Exited 0)

| Check | Result | Details |
|---|---|---|
| `npm run build:admin` | **PASS** | Vite production build to `public/admin-react/` |
| `npm run build:staff` | **PASS** | Vite production build to `public/staff-react/` |
| `npm run typecheck:staff` | **PASS** | 0 TypeScript errors |
| `node tests/test_b6_a_solar_pricing.js` | **PASS** | 9 passed, 0 failed |
| `node tests/test_b6_b_solar_contracts_visits.js` | **PASS** | 6 passed, 0 failed |
| `node tests/test_solar_consolidated_e2e.js` | **PASS** | ALL PASSED |
| `node tests/test_solar_consolidation_audit.js` | **PASS** | ALL PASSED |
| `npm test` | **PASS** | All 10 suites (`test_phase1_closure.js`, `test_connection_resolver.js`, `test_db_guard_security.js`, `test_startup_safety.js`, `test_phase1c_migration_safety.js`, `test_phase10_stage10_1_command_centre.js` 6/6, `test_phase10_4_integration_contracts.js`, `test_wp02_staff_me_today_auth.js`, `test_b9_6_workflow_assurance.js`, `test_b9_7_gap_closure.js`) exited 0 |

## 3. Status Classification

- **Implemented:** Route registry test synchronization (`test_phase10_stage10_1_command_centre.js`), Solar audit test (`test_solar_consolidation_audit.js`), and all P0/P1/P2 fixes.
- **Verified through automated tests:** Full `npm test` + all 4 Solar test suites + production builds.
- **Verified through actual browser interaction:** Full Admin & Staff PWA E2E in Chromium.
- **Not verified:** Production (`ep-round-glitter`).
- **Outstanding owner decision:** None.
