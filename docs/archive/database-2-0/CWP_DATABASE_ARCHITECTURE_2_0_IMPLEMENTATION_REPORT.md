# CWP — Database Architecture 2.0 Implementation Report

**Document ID:** `CWP_DATABASE_ARCHITECTURE_2_0_IMPLEMENTATION_REPORT`  
**Date (`Asia/Kolkata`):** 2026-12-22

---

## 1. Files Modified & Added

| File | Change |
|---|---|
| [db/repositories/routesRepo.js](file:///d:/cwp%20customer%20data%20app/db/repositories/routesRepo.js) | Removed legacy `subscriptions`/`subscription_vehicles` fallback from route stop eligibility query |
| [db/repositories/dccDailyJobsRepo.js](file:///d:/cwp%20customer%20data%20app/db/repositories/dccDailyJobsRepo.js) | Removed 3 legacy `subscriptions`/`subscription_vehicles` fallbacks from DCC generation & reporting |
| [db/repositories/contractsPgRepo.js](file:///d:/cwp%20customer%20data%20app/db/repositories/contractsPgRepo.js) | Updated header comment to reflect canonical `contracts` & `entitlement_accounts` |
| [services/bookingService.js](file:///d:/cwp%20customer%20data%20app/services/bookingService.js) | Removed legacy `subscriptions`/`subscription_vehicles` updates & subqueries from cancellation/cleanup |
| [services/staffPortalService.js](file:///d:/cwp%20customer%20data%20app/services/staffPortalService.js) | Replaced `subscription_vehicles`/`subscriptions` stopped-status lookup with canonical `public.bookings` query |
| [services/crmService.js](file:///d:/cwp%20customer%20data%20app/services/crmService.js) | Removed legacy `public.subscriptions` customer merge update |
| [services/dccCutoverService.js](file:///d:/cwp%20customer%20data%20app/services/dccCutoverService.js) | Guarded `public.subscriptions` count with `to_regclass('public.subscriptions') IS NOT NULL` |
| [lib/schemaPreflight.js](file:///d:/cwp%20customer%20data%20app/lib/schemaPreflight.js) | Added `DROP TABLE` and `ALTER TABLE ... DROP COLUMN` tracking to `extractExpectedSchemaFromMigrations()` |
| [migrations/076_canonical_v2_reconciliation.sql](file:///d:/cwp%20customer%20data%20app/migrations/076_canonical_v2_reconciliation.sql) | New migration dropping 28 retired tables, dropping obsolete FK columns, normalizing duplicate primary locations, and restoring `uq_locations_one_primary`, `uq_vehicles_cust_reg`, `uq_route_stops_active_vehicle`, `uq_zones_city_code` |
