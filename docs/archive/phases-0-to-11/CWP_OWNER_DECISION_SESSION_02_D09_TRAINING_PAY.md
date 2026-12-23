# CWP Owner Decision Session 02 — `D-09` Training-Day Pay Policy

**Document ID:** `CWP_OWNER_DECISION_SESSION_02_D09_TRAINING_PAY`  
**Date (`Asia/Kolkata`):** `2026-12-16`  
**Workspace:** `E:\CWP DATA APP\cwp customer data app`  
**Branch / HEAD:** `handoff/office-laptop-dec-2026` @ `3855f7eab9837dea5dad1d6f4ac11b257083c71a`  
**Status:** **PARTIALLY DECIDED / PENDING OWNER DECISION** (`cleaner`: Fixed Stipend selected, stipend amount pending; `supervisor`, `city_manager`, `business_unit_admin`, `finance_admin`: pending; zero code/DB changes).

---

## A. Existing Policy & Implementation Evidence

- **Official `D-09` Scope (`CWP_MASTER_PENDING_DECISIONS_AND_BLOCKERS.md:23`):** Exact training-day default pay treatment (Paid, Fixed Stipend, or Unpaid) per staff category. *(Joining-date salary proration, incentives, and `D-10` fuel allowance are separate decisions/gaps.)*
- **Current Software Behaviour (`services/payrollEngineService.js:323-328`, `services/compensationService.js:59`):**
  - Attendance status `'training'` is supported.
  - By default, `attendanceAdjustmentRules` is `{}` (`payTrainingDays` is unset/falsy), so training days add **`0` payable days** (**Unpaid** by default universally across all categories unless a rule explicitly sets `payTrainingDays: true`).
  - When `rule.attendanceAdjustmentRules.payTrainingDays === true`, `payrollEngineService.js` adds `+1` to `payableDays`, which pays the staff member's normal rate **only** for `fixed_monthly`, `hybrid_fixed_variable`, or `per_day` models.
  - **Not Implemented:** **Fixed Stipend** (`trainingStipendRate` / `TRAINING_STIPEND` component) is **not** implemented in `payrollEngineService.js` or `compensationService.js`. Additionally, for pure piece-rate rules (`per_cleaning`, `per_job`, `per_service`), `payableDays` does not generate base pay without a stipend or daily rate.

---

## B. Staff Category Matrix (Verified Designations Only)

Verified from `services/workforceMasterService.js:33-39`:

| Staff Category (`designationCode`) | Current Behaviour | Paid (Normal Rate) | Fixed Stipend | Unpaid (`0`) | Owner Decision |
|---|---|---|---|---|---|
| **`cleaner`** (`Cleaner / Field Executive` — DCC / Wash / Solar / Detailing) | Unpaid unless `payTrainingDays: true` (note: piece-rate models earn ₹0 from `payableDays` alone) | Supported for `fixed_monthly` / `per_day` / `hybrid` | Requires new stipend field + component | Supported (`default`) | **Fixed Stipend Selected (`2026-12-16`); Amount Pending** |
| **`supervisor`** (`Zone Supervisor`) | Unpaid unless `payTrainingDays: true` | Supported (`fixed_monthly` / `per_day` / `hybrid`) | Requires new stipend field + component | Supported (`default`) | *Pending* |
| **`city_manager`** (`City Manager`) | Unpaid unless `payTrainingDays: true` | Supported (`fixed_monthly` / `hybrid`) | Requires new stipend field + component | Supported (`default`) | *Pending* |
| **`business_unit_admin`** (`Business Unit Admin`) | Unpaid unless `payTrainingDays: true` | Supported (`fixed_monthly` / `hybrid`) | Requires new stipend field + component | Supported (`default`) | *Pending* |
| **`finance_admin`** (`Finance Admin`) | Unpaid unless `payTrainingDays: true` | Supported (`fixed_monthly` / `hybrid`) | Requires new stipend field + component | Supported (`default`) | *Pending* |

---

## Business & Technical Impact Analysis

- **Payroll Calculation Impact:** Choosing **Paid** or **Unpaid** works immediately with the existing `payTrainingDays` boolean in `payrollEngineService.js` once `compensation_rules` are seeded (`056`). Choosing **Fixed Stipend** requires adding a `trainingStipendRate` field to `compensationService.js`, a `TRAINING_STIPEND` earning component in `payrollEngineService.js`, and corresponding `056` rule configuration.
- **Attendance & Training-Record Impact:** Attendance logs with `status = 'training'` are recorded independently; `D-09` only governs how those days convert into payable compensation.
- **Neon / Database Dependency:** Code changes (if Fixed Stipend is chosen) can be implemented and unit-tested offline without Neon; live payroll persistence and seeding remain **BLOCKED** by Migration `056` and the Neon hold.
- **Risk of Deferring:** Live Payroll (`056` / `PayrollPage.jsx`) cannot launch because training-day payouts would silently default to Unpaid (`0`) without owner authorization.

---

## C. Owner Approval Section (Blank — For Owner Completion Only)

| Staff Category | Approved Treatment (`Paid` / `Fixed Stipend` / `Unpaid`) | Stipend Amount (If Fixed Stipend) | Custom Instruction | Deferred / Needs Clarification |
|---|---|---|---|---|
| **`cleaner`** (`Cleaner / Field Executive`) | `[ ] Paid  [X] Stipend  [ ] Unpaid` | `PENDING OWNER INPUT (₹/day)` | `Owner selected Fixed Stipend (2026-12-16); amount pending` | `[ ]` |
| **`supervisor`** (`Zone Supervisor`) | `[ ] Paid  [ ] Stipend  [ ] Unpaid` | `₹ _________ / day` | | `[ ]` |
| **`city_manager`** (`City Manager`) | `[ ] Paid  [ ] Stipend  [ ] Unpaid` | `₹ _________ / day` | | `[ ]` |
| **`business_unit_admin`** (`Business Unit Admin`) | `[ ] Paid  [ ] Stipend  [ ] Unpaid` | `₹ _________ / day` | | `[ ]` |
| **`finance_admin`** (`Finance Admin`) | `[ ] Paid  [ ] Stipend  [ ] Unpaid` | `₹ _________ / day` | | `[ ]` |

---

## D. Recommendation *(Advisory Only — Not Approved Policy)*

- For salaried/fixed-monthly management & supervisory roles (`supervisor`, `city_manager`, `business_unit_admin`, `finance_admin`), **Paid** (`payTrainingDays: true`) avoids unexpected salary deductions during mandatory onboarding/refresher sessions and requires zero new code.
- For field `cleaner` staff, decide explicitly between **Paid** (if on `fixed_monthly` / `per_day`) or **Fixed Stipend** (if on piece-rate / probationary onboarding, noting that Fixed Stipend requires adding a `trainingStipendRate` rule field).

---

## Chronological Execution Timeline (`Asia/Kolkata`)

- **2026-12-16 15:14 +05:30:** Verified workspace `E:\CWP DATA APP\cwp customer data app`, branch `handoff/office-laptop-dec-2026`, HEAD `3855f7eab9837dea5dad1d6f4ac11b257083c71a`.
- **2026-12-16 15:15 +05:30:** Inspected `services/payrollEngineService.js:290-365`, `services/workforceMasterService.js:30-45`, `services/compensationService.js:1-90`, and `docs/roadmap/CWP_MASTER_PENDING_DECISIONS_AND_BLOCKERS.md`.
- **2026-12-16 15:17 +05:30:** Authored `docs/roadmap/CWP_OWNER_DECISION_SESSION_02_D09_TRAINING_PAY.md` (zero source-code, DB, or status modifications).
- **2026-12-16 15:16 +05:30 (`D-09` Cleaner Decision Recorded):** Owner selected **`Fixed Stipend`** for `cleaner` (`Cleaner / Field Executive`) for training days only; exact stipend amount remains **`PENDING OWNER INPUT`**. Other 4 categories (`supervisor`, `city_manager`, `business_unit_admin`, `finance_admin`) remain **`PENDING OWNER DECISION`**. Implementation remains unauthorized until stipend amount & remaining categories are finalized.
