# CWP Solar Duplicate Configuration Retirement

**Date:** 2026-12-23

## Inventory of Solar Entry Points

| Component / File | Previous Usage | Canonical Replacement | Retirement Action | Regression Risk |
|---|---|---|---|---|
| `admin-react/src/modules/PricingPackagesPage.jsx` (`solar_price_book` tab + `SolarPriceBookPanel`) | Duplicate Solar Rate Card & Slab editor under `/admin/pricing` | `/admin/solar` (`SolarWorkspacePage.jsx`) | Removed `Solar Rate Card` tab and `SolarPriceBookPanel` import; added link to `/solar` | Low (non-Solar Packages & Versions tabs untouched) |
| `admin-react/src/modules/CataloguePage.jsx` (`New Service` modal Category select) | Allowed creating `solar` services under `/admin/catalogue` | `/admin/solar` (`New Solar Service` modal) | Removed `solar` option from new service creation; added link to `/solar`; existing Solar rows remain viewable | Low (Car Wash, DCC, Detailing untouched; no DB records deleted) |
| `admin-react/src/modules/SolarWorkspacePage.jsx` (`MASTER_ONETIME_RATE_CARD`, `STANDARD_AMC_DISCOUNTS`) | Hardcoded static rate/discount display arrays | Live `masterSlabsQuery` & `solarPackages` | Removed hardcoded arrays; replaced with DB-driven tables | Low |
| `admin-react/src/modules/SolarWorkspacePage.jsx` | Authoritative Solar commercial & operational workspace | Canonical (`/admin/solar`) | Retained & enhanced | None |
| `admin-react/src/modules/BookingsPage.jsx` | Operational Solar booking & AMC visit booking | Canonical operational flow | Retained (operational) | None |
| `admin-react/src/modules/CustomerProfileDrawer.jsx` | Customer Solar installations & history | Canonical operational flow | Retained (operational) | None |
| `staff-react/src/modules/StaffSolarVisitsPanel.jsx` | Staff Solar visit execution & inspection | Canonical Staff PWA flow | Retained & enhanced (`Start Job` + full inspection fields) | None |
