# CWP Phase B8 — WS-B8.4: Fuel Claim Policy Integrity Report (`B83-FIN-01`)

**Date (`Asia/Kolkata`):** 2026-12-22  
**Finding:** `B83-FIN-01` (P2) — Client-supplied `ratePerKm` and hardcoded `'5'` default on fuel claims.

---

## 1. Root Cause & Lifecycle Trace

- **UI (`staff-react/src/modules/ProfilePage.jsx:27, 234, 270-277`):** Initialized `ratePerKm` to `'5'` and rendered an editable `Rate / km (INR)` input sent in `POST /api/v1/payroll/fuel-claims`.
- **Backend (`routes/v1/payrollRouter.js:152-160`):** Accepted `body.ratePerKm` and `body.amount` directly from the client in PostgreSQL mode, bypassing `staff_compensation_configs` and D-10 policy governance.
- **Policy State (`D-10`):** `D-10` remains `OWNER INPUT REQUIRED` for fuel kilometre evidence and authoritative ₹/km rates. `workforcePayrollPgRepo.js:1144` explicitly records `d10FuelAndProrationIntegrated: false`.

---

## 2. Remediation Implemented

1. **`routes/v1/payrollRouter.js` (`POST /fuel-claims`):**
   - Validates `distanceKm > 0` (`400 VALIDATION_ERROR`).
   - Ignores any client-supplied `ratePerKm`, `rate_per_km`, or `amount`.
   - Resolves the staff member's effective `staff_compensation_configs` via `wfPg.resolveEffectiveCompensationConfigPg({ businessUnitId, staffId, asOfDate })`.
   - If no approved server-side `ratePerKm` (`> 0`) is configured, **fails closed** with HTTP `409 FUEL_POLICY_NOT_CONFIGURED` (`"Fuel per-km policy rate is not configured for this Business Unit or staff member (D-10 owner policy required)."`).
   - In non-PG mode, strips client `ratePerKm`/`amount` and passes `ratePerKm: null` to `payroll.submitFuelClaim(...)`.
2. **`staff-react/src/modules/ProfilePage.jsx`:**
   - Removed `useState('5')` and the editable `Rate / km (INR)` input.
   - Added a clear notice that the reimbursement rate is applied server-side from the Business Unit's approved D-10 fuel policy.

---

## 3. Verification Evidence & Owner Dependency

- Verified in `tests/test_b8_4_remediation.js`:
  - `POST /api/v1/payroll/fuel-claims` with manipulated `ratePerKm: 999, amount: 99999` returns `409 FUEL_POLICY_NOT_CONFIGURED` when D-10 is unconfigured.
  - Negative `distanceKm` returns `400`.
  - `ProfilePage.jsx` contains zero hardcoded `'5'` rate or editable `ratePerKm` input.
- **Owner Decision Required (`D-10`):** Owner must define kilometre evidence rules and authoritative ₹/km rates per Business Unit/role before enabling automated fuel claim submissions in Production.
