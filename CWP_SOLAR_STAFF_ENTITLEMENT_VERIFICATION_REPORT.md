# CWP Solar Staff & Entitlement Verification Report

**Date:** 2026-12-23  
**Database:** DB-DEV (`ep-weathered-frost-bi6gwflo`)

## 1. Staff Authorization, IDOR & Data Isolation

- `GET /api/v1/workforce/me/solar-visits` filters strictly by `wo.assigned_staff_id = $1` and exposes zero financial, salary, or contract pricing columns (D-18 compliant).
- `POST /api/v1/workforce/me/solar-visits/:visitId/(start|complete|outcome)` enforces `assertStaffOwnsVisit`, returning HTTP `403 STAFF_IDOR_FORBIDDEN` for any unassigned or unauthorized staff member (verified for `[TEST] Cleaner Mahesh`).
- Fixed Staff status toggle (`Invalid status: undefined`) in `admin-react/src/modules/StaffPage.jsx` and `routes/v1/workforceRouter.js`.

## 2. Entitlement Consumption & Exception Handling

- **Activation:** Issues exactly 1 `solar_visit` `entitlement_accounts` row (`purchased_qty = remaining_qty = 4`) and 1 `entitlement_ledger` `issue` entry (`+4`).
- **Start Job:** `POST /api/v1/workforce/me/solar-visits/:id/start` transitions `assigned` → `in_progress` and logs `contract_events` (`visit_started`).
- **Completion:** `POST /api/v1/workforce/me/solar-visits/:id/complete` atomically consumes `1` credit (`remaining_qty: 4 → 3`), writes `entitlement_ledger` (`consume`, `-1`), inserts `solar_inspection_records` (`100` panels, `normal` inverter, `42.5` → `49.2` kW), and updates `contracts.next_visit_date`.
- **Idempotency & Non-Consumption:** Retrying completion with the same `clientMutationId` returns `idempotentReplay: true` with zero duplicate consumption; `customer_unavailable`, `company_missed`, `cancelled`, and `rescheduled` preserve `remaining_qty = 3`.

## 3. Status Classification

- **Implemented:** `solarContractLifecycleService.js`, `workforceRouter.js`, `StaffSolarVisitsPanel.jsx`.
- **Verified through automated tests:** `test_b6_b_solar_contracts_visits.js` (6/6), `test_solar_consolidated_e2e.js`, `verify_solar_e2e_post_staff.js`.
- **Verified through actual browser interaction:** Staff PWA (`/staff/jobs`) Start Job + Complete Visit with inspection fields; Admin `/admin/solar` & `/admin/contracts` reflecting `3/4 credits (active)`.
- **Not verified:** Offline IndexedDB queue replay in browser (verified via automated unit/integration tests).
- **Outstanding owner decision:** None.
