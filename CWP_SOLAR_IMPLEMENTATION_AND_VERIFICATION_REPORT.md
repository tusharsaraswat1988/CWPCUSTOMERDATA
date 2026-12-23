# CWP Solar Domain — Implementation & Verification Report (Discount-Based AMC)

**Date (`Asia/Kolkata`):** 2026-12-23  
**Database Target:** Neon DB-DEV (`ep-weathered-frost-bi6gwflo`, database `neondb`)  
**Production / Railway / Google Sheets:** Untouched

---

## 1. Summary of Changes Implemented

### 1.1 Pricing Engine & Schema (`services/pricingService.js`, `services/catalogueService.js`, `routes/v1/catalogueRouter.js`, `migrations/085_solar_discount_from_onetime_pricing_model.sql`)
- **Superseded Model:** Independent AMC per-panel rates (`annual_panel`: 6-Month ₹50/₹45, 12-Month ₹45/₹40) are superseded for new purchases. Historical `annual_panel` and `per_visit_panel` remain supported for existing contract/quote compatibility.
- **Canonical `discount_from_onetime` Model:**
  - Uses the **Master One-Time Rate Card** (`1–30`: ₹60/panel, `31–100`: ₹50/panel, `101+`: custom negotiated quote).
  - Applies `7.5%` default discount for 6-Month AMC and `15%` default discount for 12-Month Annual AMC (`AMC Base = One-Time Price × Visits`, `AMC Final = AMC Base × (1 − Discount%)`).
  - Centrally configurable `min_billing_scope` (`per_visit` default ₹800 floor per One-Time visit before multiplying visits, or `per_contract` ₹800 floor once on contract total).
  - Role-gated custom discount overrides (`AMC_DISCOUNT_FORBIDDEN`, `AMC_DISCOUNT_REASON_REQUIRED`) with `audit_logs` (`v1.pricing.amc_discount_override`) and full snapshot preservation (`oneTimeRate`, `oneTimeAmount`, `amcBaseAmount`, `amcDiscountPct`, `amcDiscountAmount`, `pricingHash`).
- **Migration `085`:** Applied on DB-DEV via `DB_DEV_DATABASE_URL_UNPOOLED` to allow `'discount_from_onetime'` in `solar_quotes_pricing_model_check`.

### 1.2 Contract & Visit Lifecycle (`services/solarContractLifecycleService.js`, `routes/v1/contractsRouter.js`)
- `bookExistingContractVisit` (`POST /api/v1/contracts/:id/solar-book-visit`) with row-level `FOR UPDATE` locking preventing concurrent overbooking.
- `renewSolarContract` (`POST /api/v1/contracts/:id/solar-renew`) preserving historical purchase snapshots.
- IST `DATE` handling via `toIstDateStr` preventing UTC off-by-one-day shifts.

### 1.3 React Admin (`admin-react/src/`)
- **`SolarWorkspacePage.jsx` (`/admin/solar`):** Master One-Time Rate Card + Standard AMC Discount table, Custom Solar AMC Plan Builder (duration, visits, frequency, custom discount %, effective date, approval reason), Solar Services, and Quotations/Contracts/Visits.
- **`SolarPriceBookPanel.jsx`:** Supports `discount_from_onetime` + `amc_discount_pct` and displays One-Time Base, Visits, AMC Base, Discount %, Discount Amount, and Final Total.
- **`SolarContractsVisitsTab.jsx` & `BookingsPage.jsx`:** Updated quote tables and `New Booking` Solar quote preview to display One-Time Base, Visits, AMC Discount, and Standard vs Negotiated status; retired legacy `Solar Slabs` tab from `PricingPackagesPage.jsx`.

---

## 2. Canonical DB-DEV Catalogue State

| Entity | Code / Name | Database ID | Version ID | Status | Configuration |
|---|---|---|---|---|---|
| **Service** | `SOLAR-PANEL-CLEANING` | `c8e97b41-2275-4d15-bb66-1ac22fdfceb9` | `644fb672-322a-460c-8e51-abf2791a026a` (`v1`) | `active` / `published` | `discount_from_onetime`, `0%`, `1–30:60, 31–100:50, 101+:custom` |
| **Package 1** | `SOLAR-ONE-TIME` | `8009b6ca-aa52-4161-ad57-2bef2821f23a` | `b55a19d2-efe1-4d43-b630-973290fa70bc` (`v1`) | `active` / `published` | `discount_from_onetime`, `0%`, `30d`, `1` visit, Master One-Time slabs |
| **Package 2** | `SOLAR-AMC-6M` | `bd9fdf07-f8af-47dc-81d0-91aeb4574e47` | `6a2a76c1-56cc-41ba-974f-668bd870c21e` (`v1`) | `active` / `published` | `discount_from_onetime`, `7.5%`, `180d`, `2` visits, Master One-Time slabs |
| **Package 3** | `SOLAR-AMC-12M` | `fd45bd3d-c714-432d-992f-97c373a10649` | `d30e45ac-b49f-4514-93ee-473543a74be4` (`v1`) | `active` / `published` | `discount_from_onetime`, `15%`, `365d`, `4` visits, Master One-Time slabs |

---

## 3. Verification Results (Observed — Final Regression)

- `npm run build:admin`: **PASS** (`2.62s`)
- `node tests/test_solar_consolidated_e2e.js`: **PASS** (`ALL PASSED` — One-Time slabs, 6M `7.5%` = `₹9,250`, 12M `15%` = `₹17,000`, 18% GST = `₹20,060`, rounding `₹2,867.50`, `per_visit` vs `per_contract` min billing, custom discount role/reason guards, historical `per_visit_panel` & `annual_panel` compatibility, `101+` negotiated quote, quarterly 1..4 visits, schedule amendment snapshot/entitlement preservation, concurrent final-slot booking race, idempotent completion, renewal & expiry)
- `node tests/test_b6_a_solar_pricing.js`: **PASS** (`9/9`)
- `node tests/test_b6_b_solar_contracts_visits.js`: **PASS** (`6/6`)
- Headless Chromium (`1440×900` vs DB-DEV): **PASS** across `/admin/solar` (Master One-Time Rate Card, 100-panel 12M AMC Quote Simulator = `₹17,000`, Custom Solar AMC Plan Builder), `/admin/pricing` (legacy `Solar Slabs` retired), `/admin/catalogue` (`Solar Panel Cleaning`), `/admin/bookings` (`New Booking` guided Solar flow + `Custom Visit Dates`), and `/admin/contracts` (Solar KPIs) — `0` post-auth HTTP `>=400` errors.

---

## 4. Remaining Limitations & Unresolved Owner Decisions

1. **Production Cutover & Seed Pending:** Migration `085_solar_discount_from_onetime_pricing_model.sql` and the canonical Master One-Time Solar catalogue (`SOLAR-PANEL-CLEANING`, `SOLAR-ONE-TIME`, `SOLAR-AMC-6M`, `SOLAR-AMC-12M`) have been applied/verified on **DB-DEV only**; Production remains untouched until separate owner authorization.
2. **Legacy `bookings` Path (`POST /api/v1/bookings/legacy-create`):** Vehicle bookings still use `/api/v1/bookings/legacy-create`; all Solar bookings in React Admin now route through the canonical Solar quote → contract → activation pipeline.
3. **Unresolved Owner Decisions:**
   - `D-19`: Formal sign-off on contiguous slab boundaries (`1–30`, `31–100`, `101+`).
   - `D-01`: Formal sign-off on `single_slab` default.
   - `D-02`: Formal sign-off on `min_billing_scope = 'per_visit'` (`₹800` per underlying One-Time visit before multiplying visits) vs `'per_contract'`.
   - `D-07`: Formal sign-off on strict `180`-day six-month validity.
   - `D-12`: CA-verified GST rate %, HSN/SAC, and seller GSTIN (remains fail-closed until supplied).
