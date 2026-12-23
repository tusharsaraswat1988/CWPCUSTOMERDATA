# CWP Phase 11.1 Owner Decision Priority Register (`D-01`–`D-20`)

**Document ID:** `CWP_PHASE_11_1_OWNER_DECISION_PRIORITY_REGISTER`  
**Date (`Asia/Kolkata`):** `2026-12-16`  
**Rule:** Only decisions that actually block legacy retirement, React acceptance, Staff workflows, Finance/Payroll, or Production transition are prioritized here. No business policies invented.

---

## Tier 1 — Immediate Blockers for Legacy Retirement & Staff/Production Cutover

| ID | Business Question | Affected Functionality | Can Implementation Proceed Without It? | Exact Owner Decision Required |
|---|---|---|---|---|
| **D-15** | Offline Staff scope, mandatory photo/GPS rules, and live GPS ping telemetry (`/api/staff-ping-stream`) | Staff PWA (`staff-react/`) vs Vanilla `/staff` retirement | Yes for core offline flows; **blocks retiring Vanilla `/staff`** | Confirm whether live GPS ping telemetry must be ported to `staff-react/` or deprecated |
| **UX-SEC-01 / OPS-P1C-PIN** | Verify 4 `scrypt:` staff logins on staging & drop `staff_auth.display_pin` | Staff authentication & legacy Bearer removal | Yes for React Staff PWA; **blocks retiring Bearer fallback & `049` cleanup** | Approve `OPS-P1C-PIN` after staging test |
| **OBS-Q1-LEG** | Disposition of `19` active legacy `subscriptions` rows (all 19 have canonical `bookings`) | Legacy DCC tables & `047` cleanup | Yes for React UI; **blocks Phase 2/11 legacy table retirement** | Choose Option 1 (Archive `'stopped'`), 2 (Read-only), or 3 (`DROP`) |
| **UX-P1D-COPY** | Approve honest interim booking/GST copy on `public/home.html` & `home.js` | Public homepage lead/booking form | Yes for React Admin/Staff; **blocks public-site Phase 1D closure** | Approve updated copy |

## Tier 2 — Blockers for Live Finance & Payroll Launch (`055`, `056`)

| ID | Business Question | Affected Functionality | Can Implementation Proceed Without It? | Exact Owner Decision Required |
|---|---|---|---|---|
| **D-12** | Verified GST rates %, HSN/SAC codes, inclusive/exclusive mode, BU GSTINs | `gstInvoiceService.js` (`TAX_POLICY_INCOMPLETE` fail-closed) | Yes in UI (`Not Integrated`); **blocks live GST invoicing** | Accountant/Owner supplies verified tax policies |
| **D-13** | Cancellation fees, pro-rata formulas, and refund approval thresholds | `receivablesService.js` (`refundPolicy.configured = false`) | Yes in UI; **blocks live refund approvals** | Confirm cancellation & refund threshold rules |
| **D-10** | Fuel allowance: km verification source & fixed allowance rates | `compensationService.js`, `payrollEngineService.js`, `056` | Yes for `PayrollPage` UI; **blocks Payroll launch** | Define fuel-by-km & fixed allowance formulas |
| **D-09** | Training-day default pay treatment (paid, stipend, unpaid) | `payrollEngineService.js` | Yes for `PayrollPage` UI; **blocks Payroll launch** | Confirm default per staff category |

## Tier 3 — Commercial Policy Defaults (`D-01`–`D-08`, `D-11`, `D-19`, `D-20`)

- **Solar & Pricing (`D-01`, `D-02`, `D-11`, `D-19`, `D-20`):** Confirm `single_slab` vs `progressive` default, minimum billing unit, coupon stacking, and initial Varanasi/Noida solar slab rates prior to `052` seed.
- **DCC & Solar AMC (`D-03`–`D-08`):** Confirm month-end clamping (`29/30/31`), `company_missed` carry-forward expiry, closure reschedule target, `customer_unavailable` forfeiture vs grace, half-yearly expiry, and confirm `advance` billing default (`D-08`).
- **Already Closed:** `D-16` (React stack de facto), `D-17` (7-role matrix approved), `D-18` (Payroll hidden from Staff App).
