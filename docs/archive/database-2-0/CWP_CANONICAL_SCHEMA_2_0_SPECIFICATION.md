# CWP — Canonical Schema 2.0 Specification

**Document ID:** `CWP_CANONICAL_SCHEMA_2_0_SPECIFICATION`  
**Date (`Asia/Kolkata`):** 2026-12-22  
**Verified Public Base Tables:** **117** (`+ 1` view `v_payments_effective` `+ meta.schema_migrations`)

---

## 1. Domain Inventory (117 Canonical Tables + 1 View)

- **Org, Multi-City & Auth (`11`):** `admin_users`, `auth_sessions`, `admin_trusted_devices`, `admin_security_events`, `auth_rate_limits`, `business_units`, `cities`, `zones`, `user_business_unit_access`, `user_city_access`, `user_zone_access`.
- **CRM & Assets (`4`):** `customers`, `service_locations`, `vehicles`, `solar_installations`.
- **Catalogue, Pricing & Snapshots (`8`):** `services`, `service_versions`, `service_categories`, `service_frequencies`, `packages`, `package_items`, `package_versions`, `addons`, `addon_versions`, `solar_pricing_tiers`, `solar_plan_slabs`, `purchase_snapshots` (`12` total).
- **Bookings, Entitlements, Contracts & Calendar (`14`):** `bookings`, `booking_addons`, `booking_consumables`, `entitlement_accounts`, `entitlement_ledger`, `entitlement_visit_events`, `contracts`, `contract_staff_assignments`, `contract_amendments`, `contract_events`, `contract_renewal_runs`, `solar_inspection_records`, `operating_hours`, `operational_closures`, `slot_reservations`, `operating_calendar_audit_logs`, `work_occurrences`, `work_assignments`, `carry_forward_obligations` (`19` total).
- **Operations, Routes & Jobs (`6`):** `routes`, `route_stops`, `route_temp_assignments`, `dcc_daily_jobs`, `service_jobs`, `service_job_addons`.
- **Workforce, Attendance, Geofencing & Payroll (`22`):** `staff`, `staff_auth`, `staff_locations`, `staff_tracking_current`, `staff_stoppages`, `staff_location_pings`, `staff_tracking_events`, `staff_attendance_locations`, `staff_attendance_logs`, `attendance_geofences`, `attendance_geofence_audit_events`, `attendance_correction_requests`, `attendance_audit_events`, `designations`, `staff_designations`, `staff_capability_overrides`, `staff_service_capabilities`, `staff_employment_periods`, `staff_kyc_documents`, `staff_employment_audit_events`, `shift_definitions`, `staff_weekly_off_schedules`, `leave_types`, `leave_requests`, `staff_operational_assignments`, `work_substitution_history`, `staff_compensation_configs`, `payroll_runs`, `payroll_items`, `staff_advances`, `salary_settlements`, `payroll_audit_events`, `fuel_claims` (`33` total).
- **Finance & GST (`10`):** `document_sequences`, `receiving_accounts`, `payments`, `payment_verification_events`, `payment_correction_events`, `payment_allocations`, `v_payments_effective` (view), `financial_ledger_entries`, `gst_tax_policies`, `invoices`, `invoice_lines`, `refund_requests`, `write_off_records` (`12` tables + `1` view).
- **Platform, Notifications, Media & Audit (`10`):** `app_settings`, `homepage_settings`, `job_applications`, `media_assets`, `admin_notifications`, `admin_notification_reads`, `admin_push_config`, `admin_push_subscriptions`, `audit_logs`, `job_execution_logs`, `idempotency_keys`, `domain_outbox_events` (`12` total).
- **Migration Ledger:** `meta.schema_migrations` (`46` rows: `000`–`076`).

---

## 2. Restored Canonical Constraints & Partial Unique Indexes (`076`)

- `uq_locations_one_primary` on `public.service_locations (customer_id) WHERE is_primary = TRUE AND deleted_at IS NULL`
- `uq_vehicles_cust_reg` on `public.vehicles (customer_id, UPPER(TRIM(registration_no))) WHERE deleted_at IS NULL AND registration_no IS NOT NULL AND TRIM(registration_no) <> ''`
- `uq_route_stops_active_vehicle` on `public.route_stops (vehicle_id) WHERE is_active = TRUE`
- `uq_zones_city_code` UNIQUE `(city_id, code)` on `public.zones`
