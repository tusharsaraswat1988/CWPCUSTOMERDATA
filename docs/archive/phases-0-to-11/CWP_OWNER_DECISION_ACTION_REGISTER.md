# CWP Owner Decision Action Register

**Document ID:** `CWP_OWNER_DECISION_ACTION_REGISTER`  
**Date (`Asia/Kolkata`):** `2026-12-16 17:52 +05:30`

---

## 1. Approved & Implemented Decisions

| ID | Decision | Approved Policy | Status |
|---|---|---|---|
| **D-08** | Solar AMC Payment Terms | **Option A — Full Advance Payment (`billingTrigger = 'advance'`)** | **OWNER_APPROVED & IMPLEMENTED (`PASS`)** |
| **D-09** | Training-Day Pay & Attendance | `cleaner` = `fixed_stipend`; `supervisor`/`city_manager`/`bu_admin`/`finance_admin` = `paid`; Monthly/Hybrid replacement = `YES`; authority = `workforce.compensation.manage` | **OWNER_APPROVED & IMPLEMENTED (`PASS`)** |
| **D-17** | RBAC & Org Scope Matrix | 7-role matrix in `services/orgScopeService.js` | **OWNER_APPROVED & IMPLEMENTED (`PASS`)** |
| **D-18** | Staff App Salary Visibility | Zero salary/payroll exposure in Staff PWA | **OWNER_APPROVED & IMPLEMENTED (`PASS`)** |
| **Case A (`0f1fa1c3`)** | Cancelled Booking `₹1,900` Waiver | Waive full `₹1,900` due (`Dilesh Motwani`, cancelled) | **OWNER_APPROVED & IMPLEMENTED (`PASS`)** *(Dev DB; replicate on Prod at cutover)* |
| **Case B (`1b38c473`)** | Cash Payment `₹1,600` | Record manual cash payment `VNS/RCPT/26-27/0001` (`Rohit Rupani`) | **OWNER_APPROVED & IMPLEMENTED (`PASS`)** *(Dev DB; replicate on Prod at cutover)* |
| **Booking BU Backfill** | Assign `49` legacy bookings to `VNS-HQ` | Approved by owner; awaiting authorized DDL window | **OWNER_APPROVED (Pending Prod Execution)** |

---

## 2. Pending Owner Policy Decisions (`OWNER_DECISION_REQUIRED`)

- `D-01`–`D-07`, `D-10`–`D-16`, `D-19`–`D-20`, `CUST-P10`, `OPS-P1C-PIN`, `OBS-Q1-LEG`, `UX-P1D-COPY` (see [CWP_FINAL_OWNER_DECISION_PACK.md](file:///E:/CWP%20DATA%20APP/cwp%20customer%20data%20app/CWP_FINAL_OWNER_DECISION_PACK.md)).
