# CWP Phase B9 — WS-B9.1: Fuel Claim Policy Decision Brief (`D-10`)

**Date (`Asia/Kolkata`):** 2026-12-22  
**Status:** **OWNER INPUT REQUIRED** (Launch Blocker if automated fuel claims are enabled)  
**Fail-Closed Guard:** `routes/v1/payrollRouter.js:144-185` (`409 FUEL_POLICY_NOT_CONFIGURED`); `workforcePayrollPgRepo.js:1144` (`d10FuelAndProrationIntegrated: false`).

---

## 1. Exact Business Question
What kilometre evidence is required for field fuel claims (odometer photo, GPS route log, or supervisor verification), and what is the authoritative ₹/km rate (or fixed allowance) per Business Unit, city, and staff designation?

## 2. Current Architecture & Fail-Closed Implementation
- **Staff PWA (`staff-react/src/modules/ProfilePage.jsx:252-295`):** Collects `claimDate`, `distanceKm`, and `notes` only; the hardcoded `'5'` ₹/km client default was removed in WS-B8.4.
- **Backend (`routes/v1/payrollRouter.js:144-185`):**
  - Ignores any client-supplied `ratePerKm` or `amount`.
  - Resolves `wfPg.resolveEffectiveCompensationConfigPg({ businessUnitId, staffId, asOfDate })`.
  - **Fails closed** with `409 FUEL_POLICY_NOT_CONFIGURED` if no approved server-side `fuelRatePerKm > 0` exists in `staff_compensation_configs`.
  - Stores `distance_km`, `rate_per_km`, and `amount` snapshot on `public.fuel_claims` (`075_b6_fuel_claims.sql`) pending supervisor/finance approval (`workforce.fuel.approve`).

## 3. Choices & Consequences
- **Option A (Enable Automated Claims):** Owner specifies km evidence rule and authoritative ₹/km rates per BU/designation, seeded into `staff_compensation_configs`.
- **Option B (Recommended at Launch — Defer Automated Fuel Claims):** Keep `D-10` fail-closed at launch (`409 FUEL_POLICY_NOT_CONFIGURED`) and handle fuel reimbursements via manual payroll adjustments until field UAT establishes km evidence standards.

## 4. Exact Owner Inputs Required
1. Confirm **Option B (Defer at launch)** OR provide **Option A** inputs:
   - Required km evidence (odometer photo vs supervisor verification vs GPS).
   - Authoritative ₹/km rate (or fixed daily/monthly allowance) per BU/city/designation.
