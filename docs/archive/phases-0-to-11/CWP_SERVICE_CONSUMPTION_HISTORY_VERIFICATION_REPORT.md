# CWP Service Consumption History & Entitlement Ledger Detail — Verification Report

**Date:** 2026-12-19  
**Target Environment:** Local development + isolated Neon DB-DEV (`dev-release-verify`, `br-noisy-morning-bifzqug4`, PostgreSQL 18.7)  
**Database Host Verified:** `ep-wild-wave-b3b9l7xf-pooler.c-4.ap-southeast-1.aws.neon.tech` (`cwp_customer_db`)

---

## 1. Test Execution Summary

| Suite | Scope | Result | Classification |
|---|---|---|---|
| `node tests/test_service_consumption_history_qa.js` | WS04 Unit (4 tests) + DB-DEV PostgreSQL Integration (hybrid, lifecycle, DCC isolation, IDOR/BU, zero-mutation) | **5 passed, 0 failed** | **PASS** |
| `node tests/test_ws04_history_browser_e2e.js` | Playwright Chromium E2E against `server.js` + DB-DEV (Booking Registry, Hybrid Detail, Wash History, Event Detail, Filter, DCC History, Empty State, No Raw UUIDs, Zero Mutation) | **8/8 steps passed, 0 page errors** | **PASS** |
| `npm run build:admin` | Vite production build (`admin-react/` -> `public/admin-react/`) | **121 modules transformed, exit 0** | **PASS** |
| `node tests/test_service_duration_qa.js` | Workstream 01 QA (Unit + DB-DEV) | **11 passed, 0 failed** | **PASS** |
| `node tests/test_operating_calendar_qa.js` | Workstream 02 QA (Unit + DB-DEV) | **5 passed, 0 failed** | **PASS** |
| `node tests/test_entitlement_scheduling_qa.js` | Workstream 03 QA (Unit + DB-DEV) | **3 passed, 0 failed** | **PASS** |
| `npm test` | Complete Node test suite (17 unit/contract suites + E2E BRD self-test & dry-run) | **Exit 0** | **PASS** |
| `node tests/test_phase8_react_admin.js` | React Admin V2 verification suite | **5 passed, 0 failed** | **PASS** |
| `node tests/test_phase1_pg_integration.js` | Legacy Phase 1 PG acceptance | **Exit 2 (`BLOCKED` by `preflight_phase1d.js`)** | **BLOCKED** |
| `node tests/test_phase2_pg_integration.js` | Legacy Phase 2 PG acceptance | **Exit 0 (`BLOCKED` by `preflight_phase1d.js`)** | **BLOCKED** |

*Note on Phase 1 / Phase 2 PG scripts:* Both scripts invoke `tests/preflight_phase1d.js`, which still contains a static endpoint blocklist treating `ep-wild-wave-b3b9l7xf-pooler.c-4.ap-southeast-1.aws.neon.tech` as stale DB-C rather than recognizing the newly provisioned DB-DEV branch (`dev-release-verify`).

---

## 2. Requirements Classification Matrix

| Requirement | Status | Evidence |
|---|---|---|
| Forensic audit & architecture doc | **PASS** | `CWP_SERVICE_CONSUMPTION_HISTORY_ARCHITECTURE_AUDIT.md` |
| `View History` button on every Package Consumables Ledger row | **PASS** | `BookingsPage.jsx` + Browser E2E |
| Authoritative summary (Customer, Booking Ref, Package, Service, Balances, Validity, Cadence) | **PASS** | `entitlementHistoryService.js` + `EntitlementHistoryModal.jsx` |
| Chronological event timeline & duplicate prevention | **PASS** | `test_service_consumption_history_qa.js` (1.1, 2.1) |
| Individual event detail drill-down (Visit, Consumption, Cancellation, Reschedule) | **PASS** | `getConsumableEventDetail` + Browser E2E Step 4 |
| DCC recurring history separated from Non-DCC consumables | **PASS** | `assembleDccTimeline` + DB-DEV + Browser E2E Step 6 |
| Filters (Event type, Date range, Search) & server-side pagination | **PASS** | `sortFilterAndPaginateTimeline` + Browser E2E Step 5 |
| D-17 RBAC, BU scope, booking/consumable ownership & IDOR protection | **PASS** | `bookingsRouter.js` + `test_service_consumption_history_qa.js` (404 & 403 checks) |
| Strictly read-only (zero balance/ledger/snapshot mutations) | **PASS** | Post-read DB assertions in `test_service_consumption_history_qa.js` & Browser E2E |
| No raw UUIDs exposed in Admin history UI | **PASS** | `shortRef()` formatting + Browser E2E `UUID_RE` assertion |
