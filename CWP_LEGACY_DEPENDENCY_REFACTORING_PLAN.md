# CWP — Legacy Dependency Refactoring Plan & Execution

**Document ID:** `CWP_LEGACY_DEPENDENCY_REFACTORING_PLAN`  
**Date (`Asia/Kolkata`):** 2026-12-22

---

## 1. Refactoring of the 17 Legacy Active Dependencies

| Table(s) | Business Requirement | Canonical Replacement | Action Taken |
|---|---|---|---|
| `subscriptions`, `subscription_vehicles` | Active/stopped DCC vehicle eligibility & route cleanup | `public.bookings` + `public.contracts` + `public.entitlement_accounts` | Removed legacy `subscriptions`/`subscription_vehicles` SQL fallbacks in [routesRepo.js](file:///d:/cwp%20customer%20data%20app/db/repositories/routesRepo.js), [dccDailyJobsRepo.js](file:///d:/cwp%20customer%20data%20app/db/repositories/dccDailyJobsRepo.js), [bookingService.js](file:///d:/cwp%20customer%20data%20app/services/bookingService.js), [staffPortalService.js](file:///d:/cwp%20customer%20data%20app/services/staffPortalService.js), [crmService.js](file:///d:/cwp%20customer%20data%20app/services/crmService.js); guarded [dccCutoverService.js](file:///d:/cwp%20customer%20data%20app/services/dccCutoverService.js); updated [contractsPgRepo.js](file:///d:/cwp%20customer%20data%20app/db/repositories/contractsPgRepo.js); dropped `route_stops.subscription_id` & `subscription_vehicle_id` + tables in `076`. |
| `customer_packages` | Legacy package linkage on `service_jobs` | `public.bookings` + `public.entitlement_accounts` | Zero runtime SQL refs; dropped `service_jobs.package_id` & table in `076`. |
| `hybrid_packages`, `hybrid_memberships`, `hybrid_membership_*` (6 tables) | Eliminated Hybrid membership model | Canonical `packages` / `package_versions` | Guarded via `to_regclass` in `adminService.js`; dropped all 6 tables in `076`. |
| `staff_types`, `staff_type_service_capabilities`, `staff_type_addon_capabilities` | Staff service eligibility | 4 boolean capabilities on `public.staff` (`can_dcc`, `can_car_wash`, `can_solar`, `can_detailing`) + `designations` | Zero runtime SQL refs; dropped `staff.staff_type_id` & all 3 tables in `076`. |
| `vehicle_segments` | 5-seater vs 5+ seater pricing | `seater_type` / `pricing_json` on `service_versions` & `package_versions` | Zero runtime SQL refs; dropped `packages.vehicle_segment_id` & table in `076`. |
| `staff_assignments`, `service_logs`, `staff_route_sequences` | Legacy route/DCC checkoff | `routes`, `route_stops`, `route_temp_assignments`, `dcc_daily_jobs` | Superseded by canonical route/DCC repos; dropped all 3 tables in `076`. |
| `staff_attendance_locations` | Office/hub check-in & check-out geofence locations | **Retained as canonical active table** | Actively owned by [staffAttendanceRepo.js](file:///d:/cwp%20customer%20data%20app/db/repositories/staffAttendanceRepo.js) (`staff_attendance_logs.location_id` FK). |

---

## 2. Retirement of the 12 Legacy Unused Candidates

Verified zero runtime SQL queries across `db/`, `services/`, `routes/`, `server.js`, zero rows, and zero active FKs for all 12 tables (`addon_service_applicability`, `entity_marketing_tags`, `holiday_blackouts`, `leads` [CRM leads stored in `public.customers`], `legacy_service_mapping`, `marketing_tags`, `package_addons`, `package_benefits`, `package_pricing_rules`, `package_redemption_logs`, `service_executions`, `solar_verifications`). All 12 are dropped in `076`.
