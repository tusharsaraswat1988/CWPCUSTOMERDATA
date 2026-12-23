# CWP Solar UI/UX Consolidation Audit

**Date:** 2026-12-23  
**Scope:** Admin Portal (`/admin/solar`, `/admin/pricing`, `/admin/catalogue`) & Staff PWA (`/staff`)  
**Database:** DB-DEV (`ep-weathered-frost-bi6gwflo`)

## 1. Root Causes Identified

1. **Hardcoded Rate Card & Discount Tables (`SolarWorkspacePage.jsx`):**
   - `MASTER_ONETIME_RATE_CARD` and `STANDARD_AMC_DISCOUNTS` were static JS arrays displaying ₹60/₹50/₹800/7.5%/15% independently of the database.
   - **Resolution:** Removed static arrays. The Master One-Time Solar Rate Card now reads live slabs from `GET /api/v1/catalogue/{kind}/{versionId}/slabs` for the active published One-Time version, and the Plan Discounts summary reads live `solarPackages` and their `planConfig.amc_discount_pct` and `visits_count`.
2. **React Query Cache Key Mismatch & Entity Filtering (`SolarPriceBookPanel.jsx`):**
   - `SolarPriceBookPanel` fetched `['catalogueServiceVersions']` without `includeInactive=true` and invalidated `['cataloguePackageVersions']` instead of `['packages']` and `['services']`, leaving parent props stale after draft creation, slab updates, or publishing.
   - `solarPackages` filter omitted `pricing_model === 'per_panel'`, `asset_type === 'solar'`, and `category === 'solar'`.
   - **Resolution:** Unified cache invalidation across `['packages']`, `['services']`, `['cataloguePackageVersions']`, `['catalogueServiceVersions']`, `['solarPlanSlabs']`, and `['solarMasterRateCardSlabs']`; expanded entity filtering; added version history pills and actionable empty-state explanations.
3. **Duplicate Configuration Entry Points:**
   - `/admin/pricing` (`PricingPackagesPage.jsx`) rendered a duplicate `Solar Rate Card` tab (`<SolarPriceBookPanel />`).
   - `/admin/catalogue` (`CataloguePage.jsx`) exposed `Solar Cleaning (solar)` in the generic `New Service` modal.
   - **Resolution:** Retired both duplicate entry points and replaced them with navigation links to `/admin/solar`.
4. **Business-Friendly Language:**
   - Replaced raw internal enum values (`discount_from_onetime`, `per_visit_panel`, `exclusive`, `customer_unavailable`, `unassigned`) with clear operator-facing labels in `SolarPriceBookPanel.jsx` and `SolarContractsVisitsTab.jsx`.

## 2. Final `/admin/solar` Structure

- **Solar Services:** Service Name, Operational Duration, Required Team Size, Operational Requirements, Status, and single authoritative `New Solar Service` / `Edit` modal.
- **Solar Rate Card:** Live Master One-Time Rate Card (slabs, minimum billing, version, publication status), Version History, editable Draft/Publish Slab Editor, and Quote Tester & Builder.
- **Solar AMC Plans:** Contract Validity, Default Visits & Frequency (explicitly noted as editable defaults, not fixed restrictions), Standard Discount, Published Version, Status, and `New Custom AMC Plan` builder.
- **Quotations, Contracts & Visits:** Saved Solar Quotes, Solar AMC Contracts (done/total/remaining visits, contract amount, status, activate/expire), and Solar Operations & Visit Schedule (staff assignment, reschedule, cancel, customer unavailable, company missed, entitlement credits, and inspection evidence).
