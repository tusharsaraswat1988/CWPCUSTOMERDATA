# CWP Owner UAT Execution Report

**Document ID:** `CWP_OWNER_UAT_EXECUTION_REPORT`  
**Date (`Asia/Kolkata`):** `2026-12-16 17:42 +05:30`  
**UAT Tag:** `UAT-20261216-9619`  
**Active Environment:** `http://localhost:3000` + New Neon Dev DB (`ep-round-glitter-bias6ik4-pooler.c-5.ap-southeast-1.aws.neon.tech`)  
**Owner UAT Verdict:** **PASS** (Ready for Owner Sign-Off on Dev; Production Cutover Remains Separately Gated)

---

## 1. UI Integration Alignment Completed

- **`admin-react/src/modules/FinancePage.jsx`:** Replaced outdated `"In-Memory Only"` `NotIntegratedNotice` blocks with live PostgreSQL status cards (`invoices`, `gst_tax_policies`, `financial_ledger_entries`, `refund_requests`, `/api/v1/finance/reconcile`), while preserving fail-closed notices for unconfigured GST rates (`D-12`) and refund thresholds (`D-13`).
- **`admin-react/src/modules/PayrollPage.jsx`:** Replaced outdated `"In-Memory /api/v1/payroll"` and `"Awaiting PostgreSQL Persistence"` banners with live PostgreSQL status (`PersistenceStatusPill` bound to `persistenceMode === 'postgresql'`, `Migration 056` live card), while preserving `Not Integrated` status for `D-10` fuel allowance rates and unapproved proration/incentive formulas.
- Rebuilt `public/admin-react/` (`npm run build:admin`) and verified in Chromium (`03_uat_finance_desktop.png`, `04_uat_payroll_desktop.png`).

---

## 2. Isolated UAT Scenarios Executed (`UAT-20261216-9619`)

| Scenario | End-to-End Flow Verified | Evidence IDs & PostgreSQL Verification | Status |
|---|---|---|---|
| **Scenario A (Core E2E)** | CRM -> Customer (`UAT-20261216-9619 Customer`) -> Vehicle (`UP65UA0001`) -> 15-min Slot Reservation + Idempotency Replay -> Staff (`UAT3412`) + Shared-Origin `/me/today` -> Invoice (`₹800`) -> Payment (`₹800`) -> Verify (`confirmed`) -> Allocate (`outstanding_balance = 0`) -> Command Centre (`12/12 Live PG`) | Customer `b5865baf-50d6-4602-99da-0407572bc217`, Invoice `11c0cdc0-7c41-4379-866d-ec4fb648ae40`, Payment `eb2d8f7f-15b0-4511-b84e-443a75f77660` | **PASS** |
| **Scenario B (DCC Contract)** | DCC Contract (`VNS-HQ`) -> Activate -> `contract_events` audit (`1` event) -> Staff assignment | Contract `77f4dce0-72b8-488d-95ae-8310ab5994c0` | **PASS** |
| **Scenario C (Solar AMC)** | Solar AMC Contract -> Activate -> `solar_inspection_records` (`16` panels, `4.1 -> 5.0 kW`) | Contract `53756a93-679d-436e-a4a1-fe8826103636` | **PASS** |
| **Scenario D (Workforce & Payroll)** | Compensation Rule (`UAT-20261216-9619 Cleaner Rule`) -> Payroll Run (`UAT-20261216-9619-DEC`) -> Finalize (`status = 'finalized'`) -> `payroll_audit_events` -> Staff `403` role enforcement | Rule `89ebf359-fa0d-4695-b242-2be067a16691`, Run `2400a60c-d003-4232-9784-97d8c9430190` | **PASS** |

---

## 3. Fixture Cleanup Strategy & Historical Data Protection

- **Mutable UAT Fixtures Cleaned:** `payroll_audit_events`, `payroll_runs`, `staff_compensation_configs`, `solar_inspection_records`, `contract_events`, `contracts`, `slot_reservations`, `auth_sessions`, `staff_auth`, and `staff` (`UAT3412`) were deleted cleanly in a single transaction after verification.
- **Immutable Ledger Preservation:** `public.payments` enforces append-only immutability via PostgreSQL trigger `prevent_payments_mutation`, so UAT payment `eb2d8f7f-15b0-4511-b84e-443a75f77660` (and its linked customer/invoice) remains in the dev clone only.
- **Zero Historical Mutation:** All `49` original production-derived `bookings`, `58` original `customers`, and the `-₹300.00` discrepancy remain untouched.

---

## 4. Browser & Visual Evidence (`test-artifacts/owner-uat-2026-12-16/`)

- [01_uat_command_centre_desktop.png](file:///E:/CWP%20DATA%20APP/cwp%20customer%20data%20app/test-artifacts/owner-uat-2026-12-16/01_uat_command_centre_desktop.png) (`1440x900` — 12/12 `Live PG`)
- [02_uat_customers_desktop.png](file:///E:/CWP%20DATA%20APP/cwp%20customer%20data%20app/test-artifacts/owner-uat-2026-12-16/02_uat_customers_desktop.png) (`1440x900` — `UAT-20261216-9619 Customer` persisted)
- [03_uat_finance_desktop.png](file:///E:/CWP%20DATA%20APP/cwp%20customer%20data%20app/test-artifacts/owner-uat-2026-12-16/03_uat_finance_desktop.png) (`1440x900` — Live PG cards verified)
- [04_uat_payroll_desktop.png](file:///E:/CWP%20DATA%20APP/cwp%20customer%20data%20app/test-artifacts/owner-uat-2026-12-16/04_uat_payroll_desktop.png) (`1440x900` — Live PG banner verified)
- [05_uat_admin_mobile.png](file:///E:/CWP%20DATA%20APP/cwp%20customer%20data%20app/test-artifacts/owner-uat-2026-12-16/05_uat_admin_mobile.png) (`390x844` — Mobile responsive layout)
