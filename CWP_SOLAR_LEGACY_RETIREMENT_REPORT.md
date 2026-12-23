# CWP Solar Domain — Legacy Retirement & Dependency Report

**Date (`Asia/Kolkata`):** 2026-12-23  
**Policy:** No blind deletion of database tables or historical financial/service records. Retire legacy UI/API paths only after canonical replacement and parity verification.

---

## 1. Legacy & Parallel Solar Components Inventory

| Component | File & Function | Endpoint / Route | Database Entities | Used by Current React? | Canonical Replacement | Retirement Action |
|---|---|---|---|---|---|---|
| **Superseded Independent AMC Per-Panel Rates** | `packages` / `package_versions` (`annual_panel` 6M ₹50/₹45, 12M ₹45/₹40) | `POST /api/v1/catalogue/pricing/quote` | `public.package_versions`, `public.solar_plan_slabs` | **No** (new purchases use `discount_from_onetime`) | `discount_from_onetime` (Master One-Time Rate Card × Visits − 7.5% / 15% AMC Discount) | **Superseded for new purchases**; `annual_panel` & `per_visit_panel` retained in `pricingService.js` for historical quote/contract compatibility only |
| **Legacy Solar Pricing Tiers UI** | `admin-react/src/modules/PricingPackagesPage.jsx` (`Solar Slabs` tab, `solarTierColumns`, `saveSolarTierMutation`, `tierForm`) | `GET/POST /api/v1/catalogue/solar-pricing-tiers` | `public.solar_pricing_tiers` | **No** (retired from UI) | Consolidated `Solar Rate Card` (`SolarPriceBookPanel` / `SolarWorkspacePage` using `solar_plan_slabs` + `package_versions`/`service_versions`) | **Retired from React Admin UI**; DB table preserved read-only |
| **Legacy Solar Tier Repo & Quote Math** | `db/repositories/catalogRepo.js` (`findAllSolarTiers`, `findSolarTierForPanels`, `calculateSolarQuote`, `saveSolarTier`, `deleteSolarTier`) | `/api/v1/catalogue/solar-pricing-tiers` | `public.solar_pricing_tiers` | Only via `Solar Slabs` tab | `services/pricingService.js` (`calculateSolarPlanPrice`, `calculateQuote`) + `solar_plan_slabs` | **Deprecate** `calculateSolarQuote` callers; retain repo methods read-only for backward compatibility until Prod `solar_pricing_tiers` is migrated |
| **Legacy Solar Booking Pricing Path** | `services/bookingLifecycleService.js:144,155` & `services/adminService.js:3394,3409` | `POST /api/v1/bookings` (when `assetType === 'solar'`) | `bookings`, `solar_pricing_tiers` | **Yes** (New Booking modal in `BookingsPage.jsx`) | `POST /api/v1/catalogue/pricing/quote` (`saveQuote: true`) + `POST /api/v1/contracts/solar/from-quote` + `POST /api/v1/contracts/:id/solar-activate` (and existing-AMC visit booking) | **Route Solar purchases in New Booking** to canonical Solar Quote -> Contract -> Entitlement -> Visit pipeline; update `bookingLifecycleService.js` to prefer `calculateSolarPlanPrice` when `packageVersionId`/`solar_plan_slabs` exist |
| **Legacy `solar_pricing_tiers` Fallback in Quote Repo** | `db/repositories/catalogueEntitlementsPgRepo.js:641` | `POST /api/v1/catalogue/pricing/quote` | `public.solar_pricing_tiers` | Indirectly when `CWP_PRICE_BOOK_ENFORCED` is false | `public.solar_plan_slabs` | Keep as fallback **only** when `solar_plan_slabs` is empty and `CWP_PRICE_BOOK_ENFORCED=false`; never use when `solar_plan_slabs` is configured |
| **Stale UI Copy in CataloguePage** | `admin-react/src/modules/CataloguePage.jsx:835` | `/admin/catalogue` | N/A | **Yes** | Point operators to **Solar Workspace → Solar Rate Card** | **Update copy & navigation link** |
| **Legacy In-Memory Solar AMC Service** | `services/solarAmcService.js` | `POST /api/v1/contracts` (non-PG memory mode) | In-memory `contractEngine` | **No** (PG mode uses `solarContractLifecycleService.js`) | `services/solarContractLifecycleService.js` (PostgreSQL) | Retain for unit tests / in-memory contract engine parity; do not use for PG production flows |

---

## 2. Database Table Retention Policy

- **`public.solar_pricing_tiers`**: **DO NOT DROP.** Contains `0` rows on DB-DEV, but may contain historical or active rows in Production. Mark deprecated in code/documentation; retire via a future owner-approved migration only after Production `solar_plan_slabs` are seeded and verified.
- **`public.bookings` (`asset_type='solar'`)**: **DO NOT DROP.** Historical solar bookings remain readable in `BookingsPage.jsx` and `CustomerProfileDrawer.jsx`.
- **`public.service_versions`**: Keep intact; used by `Solar One-Time Service` price book versions.

---

## 3. Verification Checklist Before Removing Legacy UI

1. Canonical replacement (`SolarWorkspacePage` + guided Solar booking flow) exists and uses `/api/v1/catalogue/*` and `/api/v1/contracts/solar/*`.
2. All existing `contracts` (`92` rows on DB-DEV, `21` `solar_amc`), `entitlement_accounts`, and `work_occurrences` remain valid and queryable.
3. No historical financial or service records (`solar_quotes`, `invoices`, `solar_inspection_records`) are modified or deleted.
4. Automated tests verify pricing, AMC scheduling, entitlement consumption, and booking parity.
