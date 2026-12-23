# CWP WS-B10.4.1 — D-10 Policy Presentation Audit

**Date (`Asia/Kolkata`):** 2026-12-23  
**Components:** `routes/v1/payrollRouter.js`, `admin-react/src/modules/WorkforceRosterTrainingTab.jsx`, `staff-react/src/modules/ProfilePage.jsx`

---

## 1. Source Trace of `₹5.00/km`

- Querying `GET /api/v1/payroll/fuel-claims` on DB-DEV returned **1** row: `{ rate_per_km: "5.00", distance_km: "12.50", amount: "62.50", status: "pending", notes: "[TEST] B7-B 3B1 claim" }`.
- `routes/v1/payrollRouter.js:187-199` confirms **D-10 remains unresolved and fail-closed**: `resolveEffectiveCompensationConfigPg()` returns `policyRate = 0`, so any new fuel claim submission returns `409 FUEL_POLICY_NOT_CONFIGURED` (`"Fuel per-km policy rate is not configured for this Business Unit or staff member (D-10 owner policy required)."`).
- Therefore, the `₹5.00/km` (`₹62.50`) value is **seeded test fixture data** (`[TEST] B7-B 3B1 claim`), NOT an owner-approved payable policy.

## 2. Presentation Clarifications Applied

1. **Admin `/admin/staff` (`WorkforceRosterTrainingTab.jsx`):**
   - Renamed card to **`Fuel Claims (Pending D-10 Policy)`** with subtitle: `"Fuel per-km policy is pending owner setup (new claim submissions fail closed). Any seeded/test rows below are not approved payable entitlements."`
   - Renamed `Amount` column to `Calculated`, and labeled `[TEST]` fixture rows explicitly with **`Seeded test rate (unapproved)`** and **`Non-payable fixture`**.
2. **Staff `/staff/profile` (`ProfilePage.jsx`):**
   - Updated Fuel Claims helper text to plain operational English: `"Fuel reimbursement policy is pending management setup. New claims cannot be submitted until your branch rate is active."`
3. **Fail-Closed Policy Preserved:**
   - Zero changes to `payrollRouter.js` rate logic or `FUEL_POLICY_NOT_CONFIGURED` (`409`) enforcement.

## 3. Owner Decision Required to Resolve D-10

- Owner must approve per-km fuel reimbursement rate(s) per Business Unit / role in `CWP_B9_1_FUEL_CLAIM_POLICY_DECISION_BRIEF.md` before enabling live fuel claim submissions and payouts.
