# CWP Solar Staff Operational Lifecycle Verification

**Date:** 2026-12-23  
**Database:** DB-DEV (`ep-weathered-frost-bi6gwflo`)

## 1. End-to-End Lifecycle Chain

`Customer → Solar Installation → Quote → Contract → Entitlement → Scheduled Visit → Staff Assignment → Staff Execution (Start → Inspection → Proof → Complete) → Entitlement Consumption → Customer History`

### A. Contract Activation (`services/solarContractLifecycleService.js`)
- `createContractFromQuote`: Locks `solar_quotes` row, creates `solar_amc` contract with immutable `commercial_snapshot` and `panel_count_snapshot`, logs `contract_events`.
- `activateSolarContract`: Creates `purchase_snapshots` row, issues `solar_visit` `entitlement_accounts` (`purchased_qty = remaining_qty = planned_visits`) with `entitlement_ledger` (`issue`), generates `work_occurrences` numbered `1..N` with frequency-based dates (`monthly`, `quarterly`, `semi_annual`, `customVisitDates`), and optionally issues advance GST invoice.

### B. Staff Assignment & Reassignment
- `assignVisitStaff`: Assigns/reassigns `assigned_staff_id`, records `work_substitution_history` when reassigning, and logs `contract_events` (`visit_staff_assigned`).

### C. Staff App Execution (`staff-react/src/modules/StaffSolarVisitsPanel.jsx` & `routes/v1/workforceRouter.js`)
- `GET /api/v1/workforce/me/solar-visits`: Returns only visits where `wo.assigned_staff_id = $1` with no financial/payroll fields.
- `POST /api/v1/workforce/me/solar-visits/:visitId/start`: Transitions `assigned`/`rescheduled` → `in_progress` with strict staff ownership (`assertStaffOwnsVisit`, HTTP 403 `STAFF_IDOR_FORBIDDEN` on mismatch).
- `POST /api/v1/workforce/me/solar-visits/:visitId/complete`: Requires `completionProof` (photo or notes), records `solar_inspection_records` (`panel_count_checked`, `inverter_status`, `hotspot_detected`, `pre_clean_output_kw`, `post_clean_output_kw`, `notes`), consumes **exactly 1** `solar_visit` credit idempotently via `entitlement_ledger`, and updates `contracts.next_visit_date`.
- `POST /api/v1/workforce/me/solar-visits/:visitId/outcome`: Records `customer_unavailable` or `company_missed` without consuming entitlement.

### D. Automated Verification Results
- `tests/test_b6_b_solar_contracts_visits.js`: 6 passed, 0 failed (multi-site, idempotent visit generation, reassignment substitution history, reschedule/cancel/missed/unavailable non-consumption, completion proof + exactly-once consumption + retry idempotency, staff IDOR).
- `tests/test_solar_consolidated_e2e.js`: ALL PASSED (pricing, AMC lifecycle, entitlement consumption, idempotency, existing-AMC visit booking, renewal).
- `tests/test_solar_consolidation_audit.js`: ALL PASSED (no hardcoded arrays, duplicate UI retired, live rate publish + quote immutability, `startVisit` exported).
