# CWP Phase B9 — WS-B9.2: Fail-Closed Verification Report

**Date (`Asia/Kolkata`):** 2026-12-22  
**Scope:** Verification that `D-12` (GST), `D-13` (Refunds), `D-01`/`D-02`/`D-19`/`D-20` (Solar Pricing), and `D-10` (Fuel Claims) remain strictly fail-closed with zero silent bypasses.

---

## 1. Fail-Closed Verification Matrix

| Policy | Guard Location | Fail-Closed Behavior | Bypass Check | Verified By |
|---|---|---|---|---|
| **D-12 (GST)** | `services/gstInvoiceService.js:56-84`, `services/dccRenewalService.js:123` | Throws `409 TAX_POLICY_INCOMPLETE` if `taxEnabled` lacks `ratePct`, `sacCode/hsnCode`, `sellerGstin`, or `sellerStateCode`. | No hardcoded GST % or GSTIN in `financeGstPgRepo.js` or UI. | `test_b9_2_approved_and_fail_closed.js`, `test_b5_d_dcc_renewal.js`, `test_b6_acceptance_audit.js` |
| **D-13 (Refunds)** | `services/receivablesService.js:29, 543-550` | `refundPolicy` defaults to `{ configured: false, maxThreshold: 0 }`; non-superadmin `approveRefund` throws `403`. | No UI or seed configures `maxThreshold > 0`. | `test_b9_2_approved_and_fail_closed.js` |
| **D-01/D-02/D-19/D-20 (Solar)** | `services/pricingService.js:38-40`, `admin-react/src/modules/SolarPriceBookPanel.jsx:75-90` | Throws `400 SOLAR_TIERS_MISSING` when `tiers` is empty; `SolarPriceBookPanel.jsx` has zero pre-filled rates; DB-DEV `public.solar_pricing_tiers` = `0` rows. | Verified `COUNT(*) = 0` in DB-DEV `solar_pricing_tiers`. | `test_b9_2_approved_and_fail_closed.js` |
| **D-10 (Fuel Claims)** | `routes/v1/payrollRouter.js:144-185`, `staff-react/src/modules/ProfilePage.jsx` | Ignores client `ratePerKm`/`amount`; throws `409 FUEL_POLICY_NOT_CONFIGURED` when `staff_compensation_configs` has no `D-10` rate. | `ProfilePage.jsx` hardcoded `'5'` removed in WS-B8.4. | `test_b8_4_remediation.js`, `test_b9_2_approved_and_fail_closed.js` |
