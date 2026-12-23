# CWP Solar UI/UX Final Audit

**Date:** 2026-12-23  
**Scope:** `/admin/solar`, `/admin/pricing`, `/admin/catalogue`, `/admin/contracts`, `/admin/customers`, `/admin/staff`, `/staff`

## 1. Findings & Resolutions

| ID | Severity | Finding | Resolution |
|---|---|---|---|
| **SOL-UX-01** | P1 | Hardcoded `MASTER_ONETIME_RATE_CARD` and `STANDARD_AMC_DISCOUNTS` in `SolarWorkspacePage.jsx` | Removed static arrays; wired live `masterSlabsQuery` and `solarPackages` |
| **SOL-UX-02** | P1 | Stale React Query cache keys & narrow entity filter in `SolarPriceBookPanel.jsx` | Unified invalidation across `['packages']`, `['services']`, `['catalogue*']`, `['solar*']`; expanded filters; added version pills & empty-state messages |
| **SOL-UX-03** | P1 | Duplicate `Solar Rate Card` tab in `/admin/pricing` (`PricingPackagesPage.jsx`) | Removed tab & editor; added navigation link to `/solar` |
| **SOL-UX-04** | P1 | Generic `New Service` modal in `/admin/catalogue` (`CataloguePage.jsx`) exposed `Solar Cleaning (solar)` | Removed `solar` option from new service creation; added link to `/solar` |
| **SOL-UX-05** | P0 | `GET /api/v1/contracts/solar/visits` returned HTTP 500 (`column reference "created_at" is ambiguous`) | Fixed `ORDER BY inspected_at DESC` in `contractsRouter.js` |
| **SOL-UX-06** | P1 | `/admin/staff` Deactivate/Activate threw `Invalid status: undefined` | Added `newStatus` in `StaffPage.jsx` and normalized in `workforceRouter.js` |
| **SOL-UX-07** | P2 | `StaffSolarVisitsPanel.jsx` lacked `Start Job` action & full inspection fields | Added `Start Job` button, Maps/contract/kW details, and inverter/hotspot/kW inspection inputs |

## 2. Status Classification

- **Implemented:** All P0, P1, and P2 fixes above.
- **Verified through automated tests:** `test_solar_consolidation_audit.js`, `npm run build:admin`, `npm run build:staff`, `npm run typecheck:staff`.
- **Verified through actual browser interaction:** Desktop (1280×800) & Mobile (390×844) on `/admin/solar`, plus `/admin/pricing`, `/admin/catalogue`, `/admin/customers`, `/admin/contracts`, and `/staff` with zero console or 500 errors.
- **Not verified:** Production UI (`cwpdetailers.in`).
- **Outstanding owner decision:** None.
