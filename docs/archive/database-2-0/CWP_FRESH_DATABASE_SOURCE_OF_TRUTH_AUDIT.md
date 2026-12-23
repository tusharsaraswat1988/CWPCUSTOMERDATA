# CWP — Fresh Database Source of Truth Audit

**Document ID:** `CWP_FRESH_DATABASE_SOURCE_OF_TRUTH_AUDIT`  
**Date (`Asia/Kolkata`):** 2026-12-22  
**Authoritative References Inspected:** [CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md](file:///d:/cwp%20customer%20data%20app/CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md), [CWP_B8_5_CANONICAL_SCHEMA_CLASSIFICATION.md](file:///d:/cwp%20customer%20data%20app/CWP_B8_5_CANONICAL_SCHEMA_CLASSIFICATION.md), [CWP_B8_5_RUNTIME_DEPENDENCY_AUDIT.md](file:///d:/cwp%20customer%20data%20app/CWP_B8_5_RUNTIME_DEPENDENCY_AUDIT.md), `migrations/000_baseline.sql`, `migrations/067`–`075`

*(Note: `CWP_REARCHITECTURE_SOURCE_OF_TRUTH(2).md` does not exist in the repository; the authoritative living control document is [CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md](file:///d:/cwp%20customer%20data%20app/CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md) v1.2, 15 December 2026.)*

---

## 1. What Is the Intended Source of Truth?

[CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md](file:///d:/cwp%20customer%20data%20app/CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md) defines a modular-monolith Node.js + Neon PostgreSQL platform with:
- **Multi-city / Multi-BU isolation:** `business_units`, `cities`, `zones`, `user_business_unit_access`, `user_city_access`, `user_zone_access`.
- **Canonical CRM & Assets:** `customers` (including leads via stage/tag), `service_locations` (N addresses per customer), `vehicles` (5-seater / 5+ seater only), `solar_installations`.
- **Versioned Catalogue & Pricing:** `services`, `service_versions`, `packages`, `package_versions`, `addons`, `addon_versions`, `solar_plan_slabs` (GST-exclusive base pricing), `purchase_snapshots`.
- **Entitlements, Contracts & Recurring Work:** `entitlement_accounts`, `entitlement_ledger`, `entitlement_visit_events`, `contracts`, `contract_amendments`, `contract_events`, `contract_renewal_runs`, `work_occurrences`, `work_assignments`, `carry_forward_obligations`, `operating_hours`, `operational_closures`, `slot_reservations`.
- **Operations & Workforce:** `bookings`, `service_jobs`, `dcc_daily_jobs`, `routes`, `route_stops`, `route_temp_assignments`, `staff`, `staff_auth` (4 boolean capabilities: `can_dcc`, `can_car_wash`, `can_solar`, `can_detailing`), `staff_attendance_logs`, `attendance_geofences`, `payroll_runs`, `payroll_items`, `staff_advances`, `salary_settlements`, `fuel_claims`.
- **Finance & Audit:** `invoices`, `invoice_lines`, `payments`, `payment_allocations`, `v_payments_effective`, `financial_ledger_entries`, `gst_tax_policies`, `refund_requests`, `write_off_records`, `audit_logs`, `idempotency_keys`, `domain_outbox_events`.

---

## 2. Does Current Provisioning Implement This Source of Truth?

**Partially — as a hybrid.**
- **New Architecture Coverage:** All canonical domain tables above exist in `000_baseline.sql` + `067`–`075`, and `067`–`075` actively implement the latest B2–B6 rearchitecture requirements (solar slabs, immutable catalogue versioning, staff advances, DCC entitlements & renewal engine, solar contracts, fuel claims).
- **Historical Carryover:** Because `000_baseline.sql` was generated from a `pg_dump` of DB-DEV at `066`, it also carries **29 legacy tables** (`17` `LEGACY_ACTIVE_DEPENDENCY` + `12` `LEGACY_UNUSED_CANDIDATE`) and historical migration numbering (`001`–`066` pre-recorded).
- **Runtime Coupling:** The current Node.js backend (`routesRepo.js`, `dccDailyJobsRepo.js`, `contractsPgRepo.js`, `adminService.js`) and active FKs (`route_stops.subscription_id`, `service_jobs.package_id`, `staff.staff_type_id`, `packages.vehicle_segment_id`) **still depend** on those `17` `LEGACY_ACTIVE_DEPENDENCY` tables. Dropping them without first refactoring the backend would break the application.
