# CWP Phase B9 — WS-B9.1: Solar Pricing Decision Brief (`D-01`, `D-02`, `D-19`, `D-20`)

**Date (`Asia/Kolkata`):** 2026-12-22  
**Status:** **OWNER INPUT REQUIRED** (Launch Blocker for automated Solar quoting/contracts)  
**Fail-Closed Guard:** `services/pricingService.js:38-40` (`400 SOLAR_TIERS_MISSING`); `public.solar_pricing_tiers` = `0` rows on DB-DEV.

---

## 1. Exact Business Questions
- **`D-01`:** Should solar slab pricing use **`single_slab`** (entire panel count priced at the matching slab rate) or **`progressive`** (tiered bracket accumulation)?
- **`D-02`:** At what granularity does the minimum billing floor apply (**`per_visit`**, **`per_contract`**, **`per_site`**, or **`per_tier`**)?
- **`D-19`:** What are the authoritative panel-count slab boundaries and ₹/panel rates per city (Varanasi, Noida)?
- **`D-20`:** What are the authoritative minimum billing ₹ floor values by plan (`one_time`, `half_yearly`, `annual`) and city?

## 2. Current Architecture & Fail-Closed Implementation
- **Pricing Engine (`services/pricingService.js:28-120`):**
  - Supports `single_slab` and `progressive` (`SOLAR_SLAB_CALCULATION_METHODS`).
  - Supports `annual_panel`, `per_visit_panel`, and `negotiated_fixed` models (`SOLAR_PRICING_MODELS`).
  - Resolves scoped minimum billing (`resolveScopedSolarMinBilling`) across city, BU, and model levels.
  - Throws `400 SOLAR_TIERS_MISSING` if no active solar tiers are configured (no hardcoded ₹ rates).
- **Admin UI (`admin-react/src/modules/SolarPriceBookPanel.jsx:75-90`):** Zero pre-filled rates; defaults `slab_calculation_method = 'single_slab'` and `pricing_model = 'per_visit_panel'`.
- **Snapshots:** `solar_quotes` and `contracts.commercial_snapshot` freeze `panel_count_snapshot`, rates, and totals at quote/contract time so future rate-card edits never mutate historical contracts or renewals.

## 3. Choices & Consequences
- **`D-01` (`single_slab` Recommended vs `progressive`):** `single_slab` is transparent and easy for customers to verify (`panels × rate`); `progressive` prevents cliff jumps at slab boundaries.
- **`D-02` (`per_visit` Recommended vs `per_contract`):** `per_visit` protects unit economics on every crew dispatch; `per_contract` allows low-value individual visits inside a larger contract.

## 4. Exact Owner Inputs Required
1. Confirm `D-01`: `single_slab` vs `progressive`.
2. Confirm `D-02`: `per_visit` vs `per_contract` / `per_site`.
3. Supply `D-19` city-wise panel brackets (e.g., `1–50`, `51–100`, `101–250`, `251–500`, `501+` negotiated) and ₹/panel rates.
4. Supply `D-20` minimum billing ₹ floors per plan and city.
