# CWP Solar Pricing Reconciliation Report

**Date:** 2026-12-23  
**Database:** DB-DEV (`ep-weathered-frost-bi6gwflo`)

## 1. Reconciliation of Previously Observed ₹4,080 Quote (20 Panels)

The ₹4,080 quote observed in the `/admin/solar` Quote Tester was **100% mathematically accurate** for the selected plan (`12-Month Annual Solar AMC`):
- **Selected Plan:** `12-Month Annual Solar AMC` (v1 published: 4 visits, 15% AMC discount)
- **Panel Count:** `20` panels
- **Matched Slab (`public.solar_plan_slabs`):** `1–30 panels` @ `₹60.00 / panel`
- **One-Time Base:** `20 × ₹60 = ₹1,200` (`≥ ₹800` minimum billing floor, `minFloorApplied = false`)
- **AMC Base (`4` visits):** `₹1,200 × 4 = ₹4,800`
- **AMC Discount (`15%`):** `₹4,800 × 0.15 = ₹720`
- **Taxable Subtotal:** `₹4,800 − ₹720 = ₹4,080`
- **GST (Preview Only, no BU/Customer GST policy):** `₹0`
- **Final Total:** `₹4,080`

## 2. Boundary & Commercial Model Verification

- **1–30 panels (`₹60/panel`, `₹800` min):** Verified (`1` panel → `₹800` min floor; `20` panels → `₹1,200` one-time / `₹4,080` 12M AMC; `30` panels → `₹1,800` one-time).
- **31–100 panels (`₹50/panel`):** Verified (`31` panels → `₹1,550`; `100` panels → `₹5,000` one-time, `₹9,250` 6M AMC @ 7.5%, `₹17,000` 12M AMC @ 15%).
- **101+ panels:** Requires `NEGOTIATED_QUOTE_REQUIRED` with authorized role + mandatory reason.
- **Version Immutability & Rate Updates:** Verified in `test_solar_consolidation_audit.js` — publishing a new draft rate (`₹75/panel`) updates new quotes (`20 × ₹75 = ₹1,500`) while preserving historical accepted quotes in `public.solar_quotes`.

## 3. Status Classification

- **Implemented:** Database-driven `solar_plan_slabs` + `service_versions` + `package_versions` pricing engine.
- **Verified through automated tests:** `test_b6_a_solar_pricing.js` (9/9), `test_solar_consolidated_e2e.js`, `test_solar_consolidation_audit.js`.
- **Verified through actual browser interaction:** `/admin/solar` Master Rate Card & Quote Tester (`POST /api/v1/catalogue/pricing/quote` HTTP 200).
- **Not verified:** Production DB (`ep-round-glitter`).
- **Outstanding owner decision:** None.
