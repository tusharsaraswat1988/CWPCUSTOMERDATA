# CWP Solar Domain — Implementation Plan

**Date (`Asia/Kolkata`):** 2026-12-23  
**Database Target:** DB-DEV only (`ep-weathered-frost-bi6gwflo`)

---

## 1. Unresolved Owner Decisions (Flagged Before/Alongside Implementation)

1. **`D-19` Slab Boundary Overlap (`30` and `100` panels):** Printed card shows `1 To 30` and `30 To 100`. Implementation uses contiguous non-overlapping validation (`1–30`, `31–100`, `101+`). Owner sign-off required before activating live production rate card.
2. **`D-01` Slab Calculation Method:** Default `single_slab` (`Panel Count × Applicable Rate`). `progressive` remains supported as an optional policy toggle.
3. **`D-02` Minimum Billing Granularity:** Default `₹800` applied once at quote/contract level (`annual_panel` / `one_time`), not per scheduled AMC visit.
4. **`D-07` Half-Yearly Expiry:** Strict `end_date` expiry (`180` days) with manual manager extension.
5. **`D-12` GST Configuration:** Remains fail-closed (`409 TAX_POLICY_INCOMPLETE`) when `CWP_GST_IN_QUOTES=true` until CA-verified HSN/SAC/rate/GSTIN are seeded.

---

## 2. Implementation Phases

### Phase 1 — Backend Solar Consolidation & Fixes
1. **`services/solarContractLifecycleService.js`:**
   - Support booking/scheduling an ad-hoc visit against an existing active `solar_amc` contract (`bookExistingContractVisit`), enforcing `remaining_qty > 0` and preventing over-booking beyond available entitlements (`active_scheduled + completed <= purchased_qty`).
   - Support `one_time` (`30` days), `6_month` (`180` days), and `12_month` (`365` days) validity resolution cleanly.
   - Support contract renewal (`renewSolarContract`) preserving historical `purchase_snapshots` and creating a linked renewed contract (`parent_contract_id`, `renewed_to_contract_id`).
2. **`routes/v1/contractsRouter.js`:**
   - Add `POST /api/v1/contracts/:id/solar-book-visit` (book a visit against an existing active Solar AMC contract).
   - Add `POST /api/v1/contracts/:id/solar-renew` (renew a Solar AMC contract).
3. **`services/bookingLifecycleService.js`:**
   - Ensure `POST /api/v1/bookings` for `assetType === 'solar'` checks canonical `solar_plan_slabs` / `calculateSolarPlanPrice` when a `packageVersionId` or `serviceVersionId` has slabs configured, rather than blindly using legacy `catalogRepo.calculateSolarQuote()`.
4. **DB-DEV Seed / Catalog Alignment:**
   - Ensure DB-DEV has clean active Solar service (`Solar Panel Cleaning`), draft/published Solar plans (`One-Time Solar Cleaning`, `6-Month Solar AMC`, `12-Month Annual Solar AMC`) with `package_versions` & `solar_plan_slabs` matching the owner rate card (`1–30`, `31–100`, `101+` custom, `₹800` min billing) for DB-DEV testing & UI verification.
5. **Fix `tests/test_b6_b_solar_contracts_visits.js`:**
   - Fix `uq_locations_one_primary` collision in test setup so the full B6-B suite runs cleanly.

### Phase 2 — React Admin Consolidated Solar Workspace & Guided Booking
1. **New `admin-react/src/modules/SolarWorkspacePage.jsx` + route `/admin/solar` (`routeRegistry.js`, `AdminShell.jsx`):**
   - Unified Solar workspace with 6 business-language tabs and clear subtitles (zero DB/API jargon):
     1. **Solar Services** — manage Solar Cleaning service definitions and operational settings.
     2. **Solar Rate Card** — manage One-Time, 6-Month, and 12-Month per-panel rates, ₹800 minimum billing, and 100+ custom quote rules (`SolarPriceBookPanel` refactored with business-friendly labels).
     3. **Solar AMC Plans** — define contract validity, visit quantity, cadence, and pricing method.
     4. **Solar Quotations** — generate, preview breakdown, and manage customer/site-specific quotes.
     5. **Solar Contracts** — manage active AMC contracts, renewals, and expiry.
     6. **Solar Visits** — manage upcoming, due, completed, rescheduled, and cancelled visits.
2. **Retire Legacy `Solar Slabs` Tab (`PricingPackagesPage.jsx`) & Fix `CataloguePage.jsx`:**
   - Remove the duplicate legacy `Solar Slabs` (`solar-pricing-tiers`) tab from `PricingPackagesPage.jsx` and link to `/admin/solar` (`Solar Rate Card`).
   - Update `CataloguePage.jsx` Solar notice to reference **Solar Workspace → Solar Rate Card** and default sensible Solar operational duration (`45` min) when creating a Solar service.
3. **Guided Solar Booking Flow (`BookingsPage.jsx`):**
   - When `Asset Type = Solar Installation`:
     - Show customer's solar installations (with panel count & kW), plus a quick inline "+ Add Solar Site" option if the customer has none.
     - Clearly separate **New Solar Purchase (One-Time / 6-Month AMC / 12-Month AMC)** vs **Book Visit Against Existing AMC**.
     - For New Purchase: show live backend pricing preview (`POST /api/v1/catalogue/pricing/quote`), panel count, slab rate, ₹800 minimum billing, configurable AMC visits & frequency, calculated end date, and 100+ panels custom-quote routing; confirm creates quote → contract → activation → scheduled visits.
     - For Existing AMC: list customer's active Solar AMC contracts with remaining visit credits and schedule a visit via `POST /api/v1/contracts/:id/solar-book-visit`.

## 3. Discount-Based AMC Update (23 December 2026) — Executed

1. **Canonical Pricing Engine (`services/pricingService.js`, `services/catalogueService.js`, `routes/v1/catalogueRouter.js`):**
   - Added `discount_from_onetime` pricing model, `DEFAULT_AMC_DISCOUNT_PCT` (`0%` / `7.5%` / `15%`), `min_billing_scope` (`per_visit` default vs `per_contract`), and `amcDiscount` role/reason/audit controls.
2. **Migration (`migrations/085_solar_discount_from_onetime_pricing_model.sql`):**
   - Extended `solar_quotes_pricing_model_check` (and `contracts_pricing_model_check` if present) to allow `'discount_from_onetime'` without altering historical records.
3. **React Admin UI (`SolarWorkspacePage.jsx`, `SolarPriceBookPanel.jsx`, `SolarContractsVisitsTab.jsx`, `BookingsPage.jsx`):**
   - Updated Solar Rate Card to Master One-Time Rate Card + discount formulas, added Custom Solar AMC Plan Builder, and updated quote breakdowns.
