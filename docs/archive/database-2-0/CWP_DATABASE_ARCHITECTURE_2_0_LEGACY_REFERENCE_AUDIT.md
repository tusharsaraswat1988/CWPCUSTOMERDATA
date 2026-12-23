# CWP Database Architecture 2.0 — Legacy Reference Audit

**Document ID:** `CWP_DATABASE_ARCHITECTURE_2_0_LEGACY_REFERENCE_AUDIT`  
**Date (`Asia/Kolkata`):** 2026-12-22

---

## 1. Classification of Remaining References to the 28 Retired Tables

| Location | Table(s) Referenced | Classification | Action / Status |
|---|---|---|---|
| [services/staffPortalService.js](file:///d:/cwp%20customer%20data%20app/services/staffPortalService.js#L122-L134) | Formerly `subscription_vehicles`/`subscriptions` | **Fixed during audit** | Refactored to join `public.bookings` + `public.services` (`b.notes AS stopped_reason`), removing latent SQL mismatch caught by blank-DB audit |
| [services/dccCutoverService.js](file:///d:/cwp%20customer%20data%20app/services/dccCutoverService.js#L56-L63) | `public.subscriptions` | **2. Guarded compatibility code** | Guarded with `to_regclass('public.subscriptions') IS NOT NULL`; returns `0` cleanly on 2.0 schema |
| [services/adminService.js](file:///d:/cwp%20customer%20data%20app/services/adminService.js#L1344-L1357) | `public.hybrid_packages` | **2. Guarded compatibility code** | Guarded with `to_regclass('public.hybrid_packages')`; no-op on 2.0 schema |
| [services/adminService.js](file:///d:/cwp%20customer%20data%20app/services/adminService.js#L3000-L3200), [L4339-L4980](file:///d:/cwp%20customer%20data%20app/services/adminService.js#L4339-L4980) | `subscriptions`, `subscription_vehicles`, `staff_assignments`, `staff_route_sequences`, `service_logs` | **5. Obsolete reference (unreachable dead code)** | Zero callers in `routes/` or active services (`server.js` already stubs `saveStaffSequence`/`resetStaffSequence`, `repos.subscriptions` is removed); left untouched to avoid broad refactoring |
| [services/securityPolicyService.js](file:///d:/cwp%20customer%20data%20app/services/securityPolicyService.js#L183-L373) | Action names (`saveStaffSequence`, `assignDailyCleanCustomer`, etc.) | **4. Documentation/policy metadata** | RBAC policy registry strings only; zero SQL |
| `scripts/migrate_split_shared_subscriptions.js`, `scripts/purge_test_data_from_prod.js`, `scripts/rebuild_brd_schema.js` | `subscriptions`, `staff_assignments`, `service_logs`, `staff_route_sequences` | **5. Obsolete historical scripts** | One-off historical migration/cleanup scripts; not part of runtime or `package.json` |
| `tests/` | Legacy fixture tests | **3. Test-only reference** | Offline/legacy test files |
| `db/repositories/routesRepo.js`, `dccDailyJobsRepo.js`, `contractsPgRepo.js`, `services/bookingService.js`, `services/crmService.js` | None (or comments only) | **Clean** | Zero runtime SQL references to any of the 28 retired tables |
