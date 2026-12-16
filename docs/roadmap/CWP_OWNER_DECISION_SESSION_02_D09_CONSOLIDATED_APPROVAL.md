# CWP Owner Decision Session 02 — `D-09` Consolidated Policy & Implementation Design

**Document ID:** `CWP_OWNER_DECISION_SESSION_02_D09_CONSOLIDATED_APPROVAL`  
**Date (`Asia/Kolkata`):** `2026-12-16`  
**Workspace / Branch / HEAD:** `E:\CWP DATA APP\cwp customer data app` (`handoff/office-laptop-dec-2026` @ `3855f7eab9837dea5dad1d6f4ac11b257083c71a`)  
**Status:** **DESIGN READY FOR OWNER APPROVAL** (Zero code, DB, or payroll formula changes made).

---

## 1. Confirmed Owner Decision — `cleaner` (`Cleaner / Field Executive`)

- **Approved Treatment:** **`FIXED_STIPEND`** (`Cleaner / Field Executive`).
- **Confirmed Requirements:**
  1. Stipend amount must be **Admin-configurable in INR per training day (`₹/day`)**—no hardcoded rate.
  2. Calculated using **actual approved training days** (`status = 'training'`), supporting variable planned training durations.
  3. Unattended, cancelled, or non-payable days are excluded from payable training days.
  4. Dynamic per-category configuration with effective dates, non-negative validation, audit history, and historical payroll snapshots (`compensationConfigId` + `compensationVersion` on `payroll_items`).

---

## 2. Current Verified Architecture & Gaps

| Area | Current State in Repository | Gap for Dynamic `D-09` |
|---|---|---|
| **Staff Categories (`workforceMasterService.js:33-39`)** | `cleaner`, `supervisor`, `city_manager`, `business_unit_admin`, `finance_admin` | None (all 5 verified) |
| **Compensation Versioning (`compensationService.js`)** | Versioned rules by `businessUnitId`, `cityId`, `staffId`, `designationCode`, `effectiveFrom`/`effectiveTo` | Add `trainingPayMode` (`paid` \| `fixed_stipend` \| `unpaid`) & `trainingStipendRate` (`>= 0` INR/day) |
| **Payroll Engine (`payrollEngineService.js:323-365`)** | Boolean `payTrainingDays` only; snapshots `compensationConfigId`/`compensationVersion` onto `payroll_items`; locks finalized runs | Add `TRAINING_STIPEND` earning component (`approvedTrainingDays * trainingStipendRate`) + Question E replacement rule |
| **Training Attendance (`attendanceShiftService.js:17,223`)** | Supports `status: 'training'` | Add planned training duration / session tracking (`training_sessions` in `056` / service) so planned vs attended/approved days are explicit |
| **RBAC (`orgScopeService.js:86,122`)** | `workforce.compensation.manage` granted to `superadmin` (`global`) & `business_unit_admin` (`bu`) | Confirm Question F (retain both roles or restrict to `superadmin` only) |
| **Admin UI (`PayrollPage.jsx`)** | Read-only rules list + `Not Integrated` notice (`056` pending) | Add Compensation Rule creation/edit drawer (INR/day, mode, effectiveFrom, audit log) |

---

## 3. Remaining Owner Decisions (Answer Together in One Reply)

### Question A — `supervisor` (`Zone Supervisor`)
- Choose: **Paid** (normal rate) | **Fixed Stipend** (Admin-configurable `₹/day`) | **Unpaid** (`₹0`)

### Question B — `city_manager` (`City Manager`)
- Choose: **Paid** | **Fixed Stipend** (Admin-configurable `₹/day`) | **Unpaid**

### Question C — `business_unit_admin` (`Business Unit Admin`)
- Choose: **Paid** | **Fixed Stipend** (Admin-configurable `₹/day`) | **Unpaid**

### Question D — `finance_admin` (`Finance Admin`)
- Choose: **Paid** | **Fixed Stipend** (Admin-configurable `₹/day`) | **Unpaid**

### Question E — Fixed Monthly / Hybrid Salary Replacement
For a staff member receiving `fixed_monthly` or `hybrid_fixed_variable` compensation, should a fixed training stipend replace that training day's normal base-pay component?
- **YES (Recommended):** Exclude the training day from normal `payableDays` and pay `TRAINING_STIPEND` instead (prevents double payment for the same day).
- **NO:** Retain normal base pay and add `TRAINING_STIPEND` on top.

### Question F — Configuration Authority (`orgScopeService.js`)
Currently, `workforce.compensation.manage` is granted to **`superadmin` (`global`)** and **`business_unit_admin` (`bu`)**.
- **Option 1:** Keep existing `workforce.compensation.manage` (`superadmin` + `business_unit_admin`).
- **Option 2:** Restrict training stipend rate changes to **`superadmin` only**.

---

## 4. Technical Implementation Plan (Post-Approval; DB Execution Blocked Until Neon Hold Lifts)

1. **Backend (`compensationService.js`, `payrollEngineService.js`, `attendanceShiftService.js`, `routes/v1/payrollRouter.js`):**
   - Extend `createRuleVersion` with `trainingPayMode` and `trainingStipendRate` (`>= 0` validation, audit event).
   - Update `payrollEngineService.js` to compute `TRAINING_STIPEND` from verified `'training'` attendance days (respecting Question E), snapshotted by `compensationConfigId`/`compensationVersion`.
   - Support planned training duration metadata without auto-paying unattended/cancelled days.
   - *(Can be implemented and unit-tested offline against in-memory services; live PG persistence requires Migration `056` + Track B1 `workforcePayrollPgRepo.js` once Neon hold lifts.)*
2. **Admin Panel (`admin-react/src/modules/PayrollPage.jsx`):**
   - Add per-category Training Stipend Configuration drawer (`₹/day`, mode, `effectiveFrom`, audit history) gated by Question F's approved permission.

---

## 5. Blank Owner Response Sheet

```text
Question A (supervisor): [Paid | Fixed Stipend (Admin-configurable ₹/day) | Unpaid]
Question B (city_manager): [Paid | Fixed Stipend (Admin-configurable ₹/day) | Unpaid]
Question C (business_unit_admin): [Paid | Fixed Stipend (Admin-configurable ₹/day) | Unpaid]
Question D (finance_admin): [Paid | Fixed Stipend (Admin-configurable ₹/day) | Unpaid]
Question E (Monthly/Hybrid replacement): [YES (Recommended) | NO]
Question F (Configuration authority): [Option 1: superadmin + business_unit_admin | Option 2: superadmin only]
```

---

## Chronological Timeline (`Asia/Kolkata`)
- **2026-12-16 15:19 +05:30:** Inspected `services/orgScopeService.js:47-188`, `services/attendanceShiftService.js:17,223,322`, `services/payrollEngineService.js`, `services/compensationService.js`, `services/workforceMasterService.js`.
- **2026-12-16 15:21 +05:30:** Updated `docs/roadmap/CWP_OWNER_DECISION_SESSION_02_D09_CONSOLIDATED_APPROVAL.md` with confirmed dynamic `cleaner` stipend design, Questions A–F, and Technical Implementation Plan (zero code, DB, or policy mutations).
