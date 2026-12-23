# CWP Solar Domain — Complete Forensic Audit Report

**Date (`Asia/Kolkata`):** 2026-12-23  
**Scope:** Full Solar Domain (Database Schema, Backend Services/Routes/Repositories, React Admin UI)  
**Environment Audited:** Local Repository (`tusharsaraswat1988/CWPCUSTOMERDATA`) & Neon DB-DEV (`ep-weathered-frost-bi6gwflo`, database `neondb`)  
**Authority Baseline:** `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` (v1.2), `CWP_B10_8_MASTER_OWNER_DECISION_REGISTER.md`

---

## 1. Executive Summary

A complete read-only forensic audit of the CWP Solar domain revealed **two competing pricing engines**, **fragmented Admin UI screens**, **stale/unseeded catalogue data on DB-DEV**, and **a broken New Booking flow for Solar**. While the B6-A/B6-B backend (`pricingService.calculateSolarPlanPrice` + `solar_plan_slabs` + `solar_quotes` + `solarContractLifecycleService`) provides a strong canonical foundation for versioned Solar quotes, contracts, entitlements, and visits, legacy paths (`solar_pricing_tiers` + `catalogRepo.calculateSolarQuote`) remain wired into `PricingPackagesPage.jsx`, `bookingLifecycleService.js`, and `adminService.js`.

---

## 2. Database Schema & DB-DEV State Inventory

Inspected `public` schema on DB-DEV (`ep-weathered-frost-bi6gwflo`):

| Table | Role | DB-DEV Row Count | Status / Findings |
|---|---|---:|---|
| `service_categories` | Canonical categories (`car_wash`, `daily_cleaning`, `solar`) | 3 | `solar` (`Solar Panel Cleaning`) active |
| `services` | Service definitions | 13 | 1 solar service: `[TEST] Solar Panel Wash` (`SVC-SOLAR`, `asset_type='solar_installation'`, `service_model='site_quantity'`) |
| `service_versions` | Versioned service configs | 0 | **Empty** — causes "No versions" in Solar Price Book when targeting Services |
| `packages` | Package definitions | 22 | 3 solar packages: all `[TEST] Solar AMC B6 E2E`, `status='draft'`, `main_service_id=NULL`, `pricing_model='fixed'` |
| `package_versions` | Versioned package configs | 19 | **0 solar package versions** (all 19 are DCC test versions) |
| `package_items` | Package-to-service items | 0 | Empty |
| `solar_pricing_tiers` | **Legacy** flat tier table (`min_billing_onetime`, `min_billing_amc`) | 0 | Legacy table; in live screenshot environment had Domestic (₹60, min ₹800/₹8,400) & Commercial (₹50, min ₹800/₹8,400) |
| `solar_plan_slabs` | **Canonical** versioned slabs (`package_version_id` / `service_version_id`) | 0 | Empty on DB-DEV; no published solar price book versions exist |
| `solar_installations` | Customer solar assets (`panel_count`, `kw_load`, `site_label`, `location_id`) | 17 | Canonical asset table |
| `solar_quotes` | Immutable quote snapshots | 21 | All `pricing_model='per_visit_panel'`, `status='accepted'` |
| `contracts` | Canonical contracts (`contract_type='solar_amc'`) | 92 | 21 `solar_amc` rows (9 `active`, 6 `accepted`, 6 `completed`) |
| `entitlement_accounts` | Visit credit accounts (`entitlement_kind='solar_visit'`) | 72 | Linked via `contract_id` |
| `entitlement_ledger` | Immutable issue/consume/reversal ledger | 148 | Enforces idempotency & balance integrity |
| `work_occurrences` | Scheduled/completed AMC visits | 12 | Linked via `contract_id`, `solar_installation_id`, `entitlement_account_id` |
| `solar_inspection_records` | Visit completion inspection metrics | 6 | Linked via `work_occurrence_id` |
| `solar_visit_addons` | Visit-level add-ons | 0 | Canonical |
| `bookings` | On-demand/legacy bookings | 0 | Empty on DB-DEV |

---

## 3. Backend Code Trace & Findings

### 3.1 Competing Pricing Engines
1. **Canonical Engine (`services/pricingService.js`):**
   - `calculateSolarPlanPrice()` (lines 118–317) + `calculateQuote()` (lines 352–622).
   - Supports `annual_panel` (Model A), `per_visit_panel` (Model B), `negotiated_fixed` (Model C), `single_slab` and `progressive`, `requires_negotiated_quote` for 100+ panels, and scoped minimum billing (`resolveScopedSolarMinBilling`).
   - Used by `POST /api/v1/catalogue/pricing/quote` (`routes/v1/catalogueRouter.js:461`).
2. **Legacy Engine (`db/repositories/catalogRepo.js`):**
   - `calculateSolarQuote()` (lines 770–787) + `findSolarTierForPanels()` (lines 740–754).
   - Reads `public.solar_pricing_tiers`, always multiplies `perVisitPrice * visitCount`, and applies `min_billing_amc` per visit.
   - **Still called by:**
     - `services/bookingLifecycleService.js:144, 155` (`POST /api/v1/bookings`)
     - `services/adminService.js:3394, 3409` (legacy lead/booking conversion)
     - `db/repositories/catalogueEntitlementsPgRepo.js:641` (fallback when `solar_plan_slabs` absent and `CWP_PRICE_BOOK_ENFORCED` is off)

### 3.2 Contract & Visit Lifecycle (`services/solarContractLifecycleService.js`)
- Canonical PostgreSQL lifecycle: `draft -> quoted -> accepted -> active -> visits_due -> completed | expired -> renewal_pending -> renewed -> closed`.
- `createContractFromQuote()` (`routes/v1/contractsRouter.js:280`) converts `solar_quotes` to `contracts` (`contract_type='solar_amc'`).
- `activateSolarContract()` (`routes/v1/contractsRouter.js:301`) creates `purchase_snapshots`, `entitlement_accounts` (`entitlement_kind='solar_visit'`, `purchased_qty = plannedVisits`), `work_occurrences` (1 per planned visit), and optional advance invoice via `financeGstPgRepo`.
- `completeVisit()` (`routes/v1/contractsRouter.js:411`) consumes **exactly 1** entitlement idempotently, inserts `solar_inspection_records`, and updates `contracts.next_visit_date` / `status='completed'` when 0 open visits remain.
- `cancelVisit()` does **not** consume entitlement.
- `rescheduleVisit()` updates `scheduled_date` without creating duplicate entitlements.
- **Gap:** `test_b6_b_solar_contracts_visits.js` failed on `uq_locations_one_primary` in test setup when reusing an existing customer who already had a primary location.

---

## 4. Screenshot-Specific Bug Root Causes

### Bug A — New Booking Modal (`admin-react/src/modules/BookingsPage.jsx`)
- **Customer Solar System empty:** `customerAssets.solarInstallations` is fetched from `GET /api/v1/crm/customers/:id/profile`. Customers without a `solar_installations` record (e.g., `Indu Saraswat` with 0 assets) have an empty dropdown with no inline creation or guidance.
- **Package dropdown shows "No active Solar packages found":** `BookingsPage.jsx:3002-3016` filters `GET /api/v1/catalogue/packages` for active, non-retired Solar packages. No active/published Solar packages exist on DB-DEV (the 3 test packages are `status='draft'`).
- **Architectural defect:** `BookingsPage.jsx` submits Solar bookings to `POST /api/v1/bookings` (vehicle-centric `bookingLifecycleService`), which calls legacy `catalogRepo.calculateSolarQuote()`, cannot distinguish a **new Solar purchase** from a **visit against an existing AMC**, and does not create `solar_quotes` / `solar_amc` contracts.

### Bug B — New Service Modal (`admin-react/src/modules/CataloguePage.jsx`)
- Vehicle-seater pricing fields are hidden for `category === 'solar'`, which is correct, **but**:
  - The amber notice (`CataloguePage.jsx:835`) refers operators to `Solar Pricing Tiers (Pricing & Packages → Solar Pricing Tiers)` — the legacy screen.
  - `OPERATIONAL SETTINGS: Not Configured` appears because `duration_minutes` defaults to empty rather than sensible Solar defaults.

### Bug C — Solar Slabs (`admin-react/src/modules/PricingPackagesPage.jsx`)
- The `Solar Slabs` tab (`PricingPackagesPage.jsx:145, 745`) queries `GET /api/v1/catalogue/solar-pricing-tiers` (`public.solar_pricing_tiers`), which stores `min_billing_onetime` and `min_billing_amc` separately.
- The ₹8,400 AMC minimum billing in the screenshot was historical/test data entered in `solar_pricing_tiers.min_billing_amc` (not from the owner rate card, which specifies ₹800 minimum billing).

### Bug D — Solar Price Book (`admin-react/src/modules/SolarPriceBookPanel.jsx`)
- `SolarPriceBookPanel.jsx` defaults `targetKind` to `'packages'`, and when switched to `'services'` ("Solar One-Time Service"), filters `services` for `category === 'solar' || /solar/i.test(name)`.
- When no active Solar service exists, `Plan / Service` shows `"No solar items found"`.
- Even when a Solar service exists, `public.service_versions` has **0 rows**, so `Version` shows `"No versions — click New Draft Version"`.
- The UI exposes raw technical enums (`one_time`, `6_month`, `12_month`, `per_visit_panel`, `annual_panel`, `negotiated_fixed`, `single_slab`) rather than business language.

---

## 5. Summary of Unresolved Owner Decisions Affecting Solar

| Decision ID | Question | Current Code / Proposed Default | Status |
|---|---|---|---|
| **D-01** | Single applicable slab rate (`single_slab`) vs `progressive`? | `single_slab` default in `pricingService.js` | **OWNER INPUT REQUIRED** |
| **D-02** | Minimum billing unit (`per_contract` vs `per_visit`)? | Owner rate card implies `per_contract` / quote-level (`₹800`); `pricingService.js` supports both | **OWNER INPUT REQUIRED** |
| **D-07** | Half-yearly plan validity & unused visit expiry? | Strict `end_date` expiry (`180` days) | **OWNER INPUT REQUIRED** |
| **D-19** | Exact slab boundaries at 30 and 100 panels? | Printed card overlaps at 30 & 100; proposed contiguous `1–30`, `31–100`, `101+` | **OWNER INPUT REQUIRED** |
| **D-20** | Minimum billing ₹ floor values by plan/city? | Owner rate card specifies ₹800 | **OWNER INPUT REQUIRED** (confirm ₹800 across all 3 plans) |
## 6. Post-Audit Commercial Model Update (23 December 2026)

- **Superseded Pricing:** The previous independent AMC per-panel rate card (`annual_panel`: 6-Month ₹50/₹45, 12-Month ₹45/₹40) was superseded by the Owner Business Decision for **Discount-Based AMC Pricing** (`discount_from_onetime`: Master One-Time Rate Card `1–30` @ ₹60, `31–100` @ ₹50, `101+` custom, with `7.5%` 6-Month and `15%` 12-Month discounts).
- **Schema Finding Resolved:** `solar_quotes_pricing_model_check` originally only permitted `('annual_panel', 'per_visit_panel', 'negotiated_fixed')`. Migration `085_solar_discount_from_onetime_pricing_model.sql` added `'discount_from_onetime'` on DB-DEV while preserving all historical `solar_quotes` and `contracts`.
