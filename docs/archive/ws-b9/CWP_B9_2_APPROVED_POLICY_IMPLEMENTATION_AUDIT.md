# CWP Phase B9 — WS-B9.2: Approved Policy Implementation Audit

**Date (`Asia/Kolkata`):** 2026-12-22  
**Scope:** Verification of the 4 owner-approved decisions (`D-08`, `D-09`, `D-17`, `D-18`) plus historical cutover records (`VNS-HQ Backfill`, `Case A 0f1fa1c3`, `Case B 1b38c473`).

---

## 1. Approved Decisions Summary

| ID | Policy | Original Approval Evidence | Implementation & Test Evidence | Status |
|---|---|---|---|---|
| **D-08** | Solar AMC Full Advance Payment (`billingTrigger = 'advance'`) | `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` (§20), `CWP_OWNER_DECISION_STATUS_REGISTER.md` | `billingIntegrationService.js:49`, `solarContractLifecycleService.js:104, 439-464`, `SolarContractsVisitsTab.jsx:49`, `test_b6_acceptance_audit.js` (`3/3` PASS) | **VERIFIED** |
| **D-09** | Training-Day Pay (`cleaner` = `fixed_stipend`, others = `paid`, replaces base) | `CWP_OWNER_DECISION_SESSION_02_D09_CONSOLIDATED_APPROVAL.md` | `compensationService.js:30-120`, `payrollRouter.js:98`, `056_phase7_workforce_attendance_payroll.sql`, `test_d09_training_pay_policy.js` (`3/3` PASS) | **VERIFIED** |
| **D-17** | 7-Role RBAC & 6-Tier Org Containment Matrix | `services/orgScopeService.js:11-12` (`2026-12-16`) | `orgScopeService.js`, all `/api/v1/*` routers, `server.js` legacy `GET /api/customers` & `/api/leads` (`B83-SEC-01` fixed), `test_b8_4_remediation.js` (`3/3` PASS) | **VERIFIED** |
| **D-18** | Zero Staff App Payroll / Salary Exposure | `CWP_OWNER_DECISION_STATUS_REGISTER.md` | `staff-react/src/modules/ProfilePage.jsx`, `routes/v1/payrollRouter.js` (`403` for `cleaner` on payroll runs/rules), `test_b9_2_approved_and_fail_closed.js` | **VERIFIED** |

---

## 2. Historical Cutover Items (Read-Only Evidence)

- **`VNS-HQ Backfill` (49 Production Bookings):** Proposal SQL verified at `migrations/proposals/backfill_49_bookings_vns_hq.sql` (`UPDATE public.bookings SET business_unit_id = VNS-HQ WHERE business_unit_id IS NULL`). Not executed; DB-DEV currently has `0` null-BU bookings. Must execute in authorized Production cutover window.
- **Case A (`0f1fa1c3-5ce5-42bc-be42-ca6397527580`) & Case B (`1b38c473-e517-4db9-a7a0-460a1f315234`):** Documented in `CWP_OWNER_APPROVED_FINANCIAL_CORRECTIONS_REPORT.md` & `CWP_OWNER_DECISION_CLOSURE_REGISTER.md` (Case A: `₹1,900` waiver `ccea3305`, `audit_logs` `#168`; Case B: `₹1,600` cash receipt `VNS/RCPT/26-27/0001`, `c92e4653`, `audit_logs` `#169`). Preserved for Production cutover replication.
