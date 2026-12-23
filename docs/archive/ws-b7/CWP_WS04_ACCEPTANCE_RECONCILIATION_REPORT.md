# CWP Workstream 04 — Acceptance Reconciliation Report

**Date:** 2026-12-19  
**Workstream:** Workstream 04 — Service Consumption History & Entitlement Ledger Detail  
**Final Status Classification:** **`D. REJECTED — WRONG DATABASE USED`**

---

## 1. Qualification of Previous WS-04 Results

Previous WS-04 verification results in `CWP_SERVICE_CONSUMPTION_HISTORY_VERIFICATION_REPORT.md` **do NOT qualify as DB-DEV acceptance**:

- **Tests executed against DB-C:** Both `tests/test_service_consumption_history_qa.js` and `tests/test_ws04_history_browser_e2e.js` loaded `.env` (`ep-wild-wave-b3b9l7xf-pooler.c-4.ap-southeast-1.aws.neon.tech`, `cwp_customer_db`), which is authoritatively verified as **DB-C** (Neon project `royal-river-43863980`, branch `br-holy-paper-b3dsx8nf`).
- **DB-DEV cannot run WS-04 yet:** Read-only inspection of the real **DB-DEV** (`ep-royal-moon-bipdfo5t-pooler.c-5.ap-southeast-1.aws.neon.tech`, `neondb`, project `muddy-water-04232205`, branch `br-noisy-morning-bifzqug4`) shows `public.entitlement_visit_events` does not exist (`TABLE_MISSING`), because migrations `061_service_operational_duration.sql`, `062_operating_calendar_capacity_engine.sql`, and `063_entitlement_service_visit_scheduling.sql` have not been applied to DB-DEV.

---

## 2. DB-DEV Rerun Status

- **Tests Rerun:** **None** (execution halted at Stage F per safety and schema preconditions).
- **Reason for Halt:**
  1. `public.entitlement_visit_events` is missing on DB-DEV (`TABLE_MISSING`).
  2. Audit safety rules (Section 3.2) strictly prohibit executing migrations during this audit.
  3. WS-04 test scripts (`test_service_consumption_history_qa.js`, `test_ws04_history_browser_e2e.js`) do not use `TEST_DATABASE_URL` or `lib/testDbGuard.js`.
- **DB Guard Verification (Read-Only):**
  - `lib/testDbGuard.js` (`assertSafeTestDatabaseUrl`) was verified to **BLOCK** DB-A (`ep-gentle-flower-aoym4u09`), DB-B (`ep-round-glitter-bias6ik4`), and DB-C (`ep-wild-wave-b3b9l7xf`) with `DB_GUARD_FORBIDDEN_TARGET`.
  - `lib/testDbGuard.js` (`assertSafeTestDatabaseUrl` + `verifyDbDevBaseline`) **ALLOWED** DB-DEV (`ep-royal-moon-bipdfo5t-pooler.c-5.ap-southeast-1.aws.neon.tech`, `neondb`) with `{ ok: true, maxVersion: '064', migrationCount: 61 }`.

---

## 3. Source-Code & Read-Only Integrity Verification (Stage E)

Inspected without modification:
- `services/entitlementHistoryService.js`
- `routes/v1/bookingsRouter.js`
- `services/entitlementEligibilityService.js`
- `admin-react/src/components/EntitlementHistoryModal.jsx`
- `admin-react/src/modules/BookingsPage.jsx`

| Check | Status | Evidence |
|---|---|---|
| History APIs remain read-only | **PASS** | `bookingsRouter.js` L458–509 exposes only `GET` routes; `entitlementHistoryService.js` executes only `SELECT` queries |
| Booking & consumable ownership checks | **PASS** | `loadAuthorizedBookingAndConsumable` enforces `WHERE bc.id = $1 AND bc.booking_id = $2`, throwing `404` on mismatch |
| D-17 authorization enforced | **PASS** | `bookingsRouter.js` L461 & L491 call `orgScopeService.assertPermission(scope, 'org.read')` |
| BU & customer isolation enforced | **PASS** | `assertScopeForBooking` enforces `scope.customerId` for customers and `orgScopeService.assertBusinessUnitAccess(scope, buId)` for staff/admin |
| Legacy `service_jobs` identified | **PASS** | `assembleNonDccTimeline` emits `isLegacyRecord: true` for `service_jobs` absent from `jobsWithEvents` |
| DCC separated from non-DCC | **PASS** | `isDcc` branches to `assembleDccTimeline` (`dcc_daily_jobs`) vs `assembleNonDccTimeline` (`entitlement_visit_events` + `service_jobs`) |
| Completed + consumed deduplicated | **PASS** | `assembleNonDccTimeline` skips `completed` when `consumed` exists and guards with `emittedCompletion` |
| Authoritative balances & non-mutating warnings | **PASS** | `buildSummary` computes from `booking_consumables` (`total_qty`, `reserved_qty`, `consumed_qty`); `integrityWarnings` are read-only |
| No raw UUIDs in Admin UI | **PASS** | `shortRef('BK'/'ENT'/'EV'/'JOB'/'DCC', id)` used in summary/timeline/detail; `EntitlementHistoryModal.jsx` renders `*Ref` fields |
| Server-side pagination & filtering | **PASS** | `sortFilterAndPaginateTimeline` executes server-side in `entitlementHistoryService.js` |
| Event detail scoped to booking & consumable | **PASS** | `getConsumableEventDetail` calls `loadAuthorizedBookingAndConsumable` before searching the consumable's timeline |

---

## 4. Zero-Leftover & No-Mutation Verification

No writes, fixtures, or migrations were executed against DB-A, DB-B, DB-C, or DB-DEV during this audit. All database checks were strictly `SELECT` queries.
