# CWP Solar Pricing Source-of-Truth Audit

**Date:** 2026-12-23  
**Database:** DB-DEV (`ep-weathered-frost-bi6gwflo`)

## 1. Source-of-Truth Matrix

| Displayed Value | React Source | API Source | DB Entity | Editable? |
|---|---|---|---|---|
| Master One-Time Panel Slabs (e.g., 1–30, 31–100, 101+) | `SolarWorkspacePage.jsx` (`masterSlabsQuery`), `SolarPriceBookPanel.jsx` (`slabsQuery`) | `GET /api/v1/catalogue/services/:versionId/slabs` or `/packages/:versionId/slabs` | `public.solar_plan_slabs` | Yes (Draft version only; published versions immutable) |
| Minimum Billing Floor | `SolarWorkspacePage.jsx` (`masterRateTarget.cfg`), `SolarPriceBookPanel.jsx` (`planForm.min_visit_charge`) | `GET /api/v1/catalogue/services?includeInactive=true` / `/packages?includeInactive=true` | `public.service_versions.config_json` / `public.package_versions.pricing_json->'planConfig'` | Yes (Draft version only) |
| Standard AMC Discounts & Visit Defaults | `SolarWorkspacePage.jsx` (`solarPackages`), `SolarPriceBookPanel.jsx` (`planForm.amc_discount_pct`) | `GET /api/v1/catalogue/packages?includeInactive=true` | `public.package_versions.pricing_json->'planConfig'` | Yes (Draft version only; custom discounts require approval reason) |
| Live Quote Calculation | `SolarPriceBookPanel.jsx` (`testQuoteMutation`) | `POST /api/v1/catalogue/pricing/quote` (`services/pricingService.js`) | `public.solar_plan_slabs`, `public.package_versions`, `public.service_versions` | Server-authoritative |
| Saved & Accepted Quotes | `SolarContractsVisitsTab.jsx` (`quotesQuery`) | `GET /api/v1/catalogue/quotes` | `public.solar_quotes` (`quote_snapshot`, `total_amount`) | Immutable once saved/accepted |
| Active Contract Pricing | `SolarContractsVisitsTab.jsx` (`contractsQuery`) | `GET /api/v1/contracts?contractType=solar_amc` | `public.contracts.commercial_snapshot`, `public.purchase_snapshots` | Immutable snapshot |

## 2. Classification of Constants

- **Category A (Backend Pricing Configuration):** All panel rates, minimum billing, and AMC discounts used in calculations come from `solar_plan_slabs`, `service_versions.config_json`, and `package_versions.pricing_json` via `services/pricingService.js`.
- **Category B (Static UI Content — Removed):** Previously `MASTER_ONETIME_RATE_CARD` and `STANDARD_AMC_DISCOUNTS` in `SolarWorkspacePage.jsx` displayed static ₹60/₹50/₹800/7.5%/15% text. Both were removed and replaced with live DB queries.
- **Category C (Initialization Defaults):** `planModalOpen` in `SolarWorkspacePage.jsx` initializes new plan creation form fields (`30`/`180`/`365` days, `1`/`2`/`4` visits, `0`/`7.5`/`15`% discount) as editable starting values for a new draft, not authoritative pricing.
- **Category D (Historical / Fallback):** `pricingService.DEFAULT_AMC_DISCOUNT_PCT` (`{ one_time: 0, '6_month': 7.5, '12_month': 15, custom: 0 }`) is only used if a legacy `planConfig` omits `amc_discount_pct`.

## 3. DB-DEV Rate Change & Immutability Proof

Verified in `tests/test_solar_consolidation_audit.js` against `ep-weathered-frost-bi6gwflo`:
1. Created a draft `service_version` with updated panel rate (`₹75/panel` for 1–30 panels).
2. Published the new version (retiring the previous published version).
3. Calculated a 20-panel quote via `pricingService.calculateSolarPlanPrice`: returned `₹1,500` (`20 × ₹75`).
4. Verified an existing accepted quote in `public.solar_quotes` retained its original `total_amount`.
5. Restored the original published version in DB-DEV.
