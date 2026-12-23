# CWP Phase B8 — WS-B8.5: Runtime & Repository Dependency Audit

**Date (`Asia/Kolkata`):** 2026-12-22  
**Scope:** Static scan across `routes/`, `services/`, `db/`, `server.js`, `admin-react/src/`, `staff-react/src/`, `public/js/`, `scripts/`, `migrations/`, and `tests/` for all 146 `public` tables/views.

---

## 1. Dependency Classification Summary

| Table / View | Rows | Runtime Backend Refs | Runtime Frontend Refs | Seed/Scripts Refs | Migration Refs | Test Refs | Dependency Category |
|---|---:|---:|---:|---:|---:|---:|---|
| `addon_service_applicability` | 0 | 0 | 0 | 0 | 1 | 1 | 3. Test-only dependency |
| `addon_versions` | 2 | 3 | 1 | 2 | 4 | 2 | 1. Active runtime dependency |
| `addons` | 2 | 12 | 3 | 2 | 7 | 24 | 1. Active runtime dependency |
| `admin_notification_reads` | 0 | 1 | 0 | 0 | 2 | 2 | 1. Active runtime dependency |
| `admin_notifications` | 0 | 1 | 0 | 0 | 3 | 2 | 1. Active runtime dependency |
| `admin_push_config` | 0 | 1 | 0 | 0 | 2 | 0 | 1. Active runtime dependency |
| `admin_push_subscriptions` | 0 | 1 | 0 | 0 | 2 | 0 | 1. Active runtime dependency |
| `admin_security_events` | 145 | 2 | 0 | 0 | 3 | 0 | 1. Active runtime dependency |
| `admin_trusted_devices` | 71 | 2 | 0 | 2 | 3 | 0 | 1. Active runtime dependency |
| `admin_users` | 5 | 4 | 0 | 4 | 5 | 10 | 1. Active runtime dependency |
| `app_settings` | 0 | 4 | 0 | 1 | 3 | 0 | 1. Active runtime dependency |
| `attendance_audit_events` | 1 | 2 | 0 | 0 | 2 | 3 | 1. Active runtime dependency |
| `attendance_correction_requests` | 0 | 0 | 0 | 0 | 2 | 0 | 5. Migration-only dependency |
| `attendance_geofence_audit_events` | 4 | 1 | 0 | 0 | 2 | 2 | 1. Active runtime dependency |
| `attendance_geofences` | 1 | 1 | 0 | 0 | 2 | 2 | 1. Active runtime dependency |
| `audit_logs` | 43 | 10 | 0 | 5 | 4 | 18 | 1. Active runtime dependency |
| `auth_rate_limits` | 0 | 3 | 0 | 0 | 2 | 0 | 1. Active runtime dependency |
| `auth_sessions` | 144 | 3 | 0 | 1 | 3 | 12 | 1. Active runtime dependency |
| `booking_addons` | 0 | 1 | 0 | 0 | 3 | 3 | 1. Active runtime dependency |
| `booking_consumables` | 0 | 7 | 1 | 1 | 6 | 9 | 1. Active runtime dependency |
| `bookings` | 0 | 38 | 15 | 4 | 22 | 69 | 1. Active runtime dependency |
| `business_units` | 17 | 12 | 0 | 1 | 17 | 18 | 1. Active runtime dependency |
| `carry_forward_obligations` | 0 | 2 | 0 | 1 | 2 | 1 | 1. Active runtime dependency |
| `cities` | 11 | 8 | 10 | 1 | 13 | 21 | 1. Active runtime dependency |
| `contract_amendments` | 0 | 1 | 0 | 1 | 2 | 1 | 1. Active runtime dependency |
| `contract_events` | 162 | 4 | 0 | 1 | 2 | 6 | 1. Active runtime dependency |
| `contract_renewal_runs` | 20 | 3 | 0 | 1 | 1 | 1 | 1. Active runtime dependency |
| `contract_staff_assignments` | 0 | 1 | 0 | 1 | 2 | 1 | 1. Active runtime dependency |
| `contracts` | 77 | 24 | 11 | 2 | 8 | 30 | 1. Active runtime dependency |
| `customer_packages` | 0 | 0 | 0 | 1 | 1 | 8 | 3. Test-only dependency |
| `customers` | 34 | 31 | 13 | 11 | 15 | 111 | 1. Active runtime dependency |
| `dcc_daily_jobs` | 5 | 13 | 1 | 5 | 5 | 11 | 1. Active runtime dependency |
| `designations` | 2 | 5 | 2 | 2 | 2 | 4 | 1. Active runtime dependency |
| `document_sequences` | 0 | 1 | 0 | 0 | 3 | 0 | 1. Active runtime dependency |
| `domain_outbox_events` | 0 | 1 | 0 | 0 | 2 | 0 | 1. Active runtime dependency |
| `entitlement_accounts` | 57 | 12 | 0 | 4 | 5 | 19 | 1. Active runtime dependency |
| `entitlement_ledger` | 112 | 7 | 0 | 2 | 5 | 14 | 1. Active runtime dependency |
| `entitlement_visit_events` | 0 | 2 | 0 | 0 | 2 | 3 | 1. Active runtime dependency |
| `entity_marketing_tags` | 0 | 0 | 0 | 0 | 1 | 2 | 3. Test-only dependency |
| `financial_ledger_entries` | 30 | 2 | 0 | 1 | 3 | 5 | 1. Active runtime dependency |
| `fuel_claims` | 1 | 2 | 0 | 0 | 1 | 4 | 1. Active runtime dependency |
| `gst_tax_policies` | 2 | 2 | 0 | 2 | 2 | 1 | 1. Active runtime dependency |
| `holiday_blackouts` | 0 | 0 | 0 | 0 | 1 | 1 | 3. Test-only dependency |
| `homepage_settings` | 0 | 2 | 0 | 2 | 2 | 0 | 1. Active runtime dependency |
| `hybrid_membership_components` | 0 | 0 | 0 | 0 | 1 | 2 | 3. Test-only dependency |
| `hybrid_membership_events` | 0 | 0 | 0 | 0 | 1 | 1 | 3. Test-only dependency |
| `hybrid_membership_renewal_components` | 0 | 0 | 0 | 0 | 1 | 1 | 3. Test-only dependency |
| `hybrid_membership_renewals` | 0 | 0 | 0 | 0 | 1 | 1 | 3. Test-only dependency |
| `hybrid_memberships` | 0 | 0 | 0 | 1 | 1 | 3 | 3. Test-only dependency |
| `hybrid_packages` | 0 | 1 | 0 | 0 | 1 | 5 | 6. Legacy code / SQL / identifier match |
| `idempotency_keys` | 0 | 1 | 0 | 0 | 2 | 0 | 1. Active runtime dependency |
| `invoice_lines` | 26 | 1 | 0 | 1 | 2 | 1 | 1. Active runtime dependency |
| `invoices` | 29 | 13 | 5 | 2 | 4 | 15 | 1. Active runtime dependency |
| `job_applications` | 0 | 2 | 0 | 2 | 2 | 0 | 1. Active runtime dependency |
| `job_execution_logs` | 56 | 2 | 0 | 0 | 2 | 1 | 1. Active runtime dependency |
| `leads` | 0 | 4 | 4 | 1 | 3 | 32 | 6. Legacy code / SQL / identifier match |
| `leave_requests` | 0 | 3 | 0 | 2 | 2 | 2 | 1. Active runtime dependency |
| `leave_types` | 3 | 2 | 0 | 1 | 2 | 1 | 1. Active runtime dependency |
| `legacy_service_mapping` | 0 | 0 | 0 | 0 | 1 | 1 | 3. Test-only dependency |
| `marketing_tags` | 0 | 0 | 0 | 0 | 1 | 1 | 3. Test-only dependency |
| `media_assets` | 0 | 0 | 0 | 0 | 1 | 2 | 3. Test-only dependency |
| `operating_calendar_audit_logs` | 0 | 1 | 0 | 0 | 2 | 2 | 1. Active runtime dependency |
| `operating_hours` | 2 | 4 | 0 | 2 | 4 | 5 | 1. Active runtime dependency |
| `operational_closures` | 1 | 4 | 0 | 2 | 3 | 5 | 1. Active runtime dependency |
| `package_addons` | 0 | 0 | 0 | 0 | 1 | 1 | 3. Test-only dependency |
| `package_benefits` | 0 | 0 | 0 | 0 | 1 | 1 | 3. Test-only dependency |
| `package_items` | 0 | 14 | 0 | 1 | 10 | 7 | 1. Active runtime dependency |
| `package_pricing_rules` | 0 | 0 | 0 | 0 | 1 | 1 | 3. Test-only dependency |
| `package_redemption_logs` | 0 | 0 | 0 | 0 | 1 | 6 | 3. Test-only dependency |
| `package_versions` | 17 | 5 | 0 | 2 | 7 | 9 | 1. Active runtime dependency |
| `packages` | 16 | 21 | 6 | 4 | 13 | 43 | 1. Active runtime dependency |
| `payment_allocations` | 7 | 6 | 0 | 1 | 6 | 3 | 1. Active runtime dependency |
| `payment_correction_events` | 0 | 1 | 0 | 0 | 2 | 0 | 1. Active runtime dependency |
| `payment_verification_events` | 0 | 1 | 0 | 0 | 2 | 0 | 1. Active runtime dependency |
| `payments` | 11 | 14 | 8 | 1 | 5 | 19 | 1. Active runtime dependency |
| `payroll_audit_events` | 24 | 1 | 1 | 1 | 2 | 2 | 1. Active runtime dependency |
| `payroll_items` | 0 | 1 | 0 | 1 | 3 | 4 | 1. Active runtime dependency |
| `payroll_runs` | 4 | 1 | 1 | 1 | 3 | 4 | 1. Active runtime dependency |
| `purchase_snapshots` | 71 | 8 | 0 | 3 | 5 | 8 | 1. Active runtime dependency |
| `receiving_accounts` | 10 | 2 | 0 | 1 | 4 | 3 | 1. Active runtime dependency |
| `refund_requests` | 0 | 2 | 0 | 1 | 2 | 2 | 1. Active runtime dependency |
| `route_stops` | 2 | 11 | 0 | 5 | 7 | 9 | 1. Active runtime dependency |
| `route_temp_assignments` | 0 | 6 | 1 | 0 | 3 | 1 | 1. Active runtime dependency |
| `routes` | 7 | 22 | 7 | 5 | 5 | 73 | 1. Active runtime dependency |
| `salary_settlements` | 0 | 1 | 0 | 1 | 2 | 3 | 1. Active runtime dependency |
| `service_categories` | 3 | 0 | 0 | 2 | 1 | 5 | 3. Test-only dependency |
| `service_executions` | 0 | 0 | 0 | 0 | 1 | 7 | 3. Test-only dependency |
| `service_frequencies` | 3 | 0 | 0 | 1 | 1 | 1 | 3. Test-only dependency |
| `service_job_addons` | 0 | 0 | 0 | 0 | 1 | 5 | 3. Test-only dependency |
| `service_jobs` | 0 | 15 | 1 | 5 | 7 | 40 | 1. Active runtime dependency |
| `service_locations` | 44 | 16 | 0 | 6 | 4 | 27 | 1. Active runtime dependency |
| `service_logs` | 0 | 2 | 0 | 4 | 1 | 17 | 6. Legacy code / SQL / identifier match |
| `service_versions` | 0 | 3 | 0 | 1 | 7 | 3 | 1. Active runtime dependency |
| `services` | 8 | 42 | 8 | 6 | 14 | 142 | 1. Active runtime dependency |
| `shift_definitions` | 0 | 2 | 0 | 0 | 2 | 2 | 1. Active runtime dependency |
| `slot_reservations` | 0 | 6 | 0 | 1 | 4 | 9 | 1. Active runtime dependency |
| `solar_inspection_records` | 5 | 3 | 0 | 1 | 2 | 4 | 1. Active runtime dependency |
| `solar_installations` | 15 | 10 | 0 | 3 | 5 | 9 | 1. Active runtime dependency |
| `solar_panel_count_history` | 0 | 1 | 0 | 0 | 1 | 1 | 1. Active runtime dependency |
| `solar_plan_slabs` | 0 | 1 | 0 | 0 | 1 | 3 | 1. Active runtime dependency |
| `solar_pricing_tiers` | 0 | 2 | 0 | 1 | 5 | 1 | 1. Active runtime dependency |
| `solar_quotes` | 18 | 2 | 0 | 0 | 1 | 4 | 1. Active runtime dependency |
| `solar_verifications` | 0 | 0 | 0 | 0 | 1 | 3 | 3. Test-only dependency |
| `solar_visit_addons` | 0 | 1 | 0 | 0 | 1 | 2 | 1. Active runtime dependency |
| `staff` | 13 | 55 | 28 | 12 | 16 | 167 | 1. Active runtime dependency |
| `staff_advance_recoveries` | 0 | 1 | 1 | 0 | 1 | 1 | 1. Active runtime dependency |
| `staff_advances` | 0 | 1 | 1 | 0 | 3 | 2 | 1. Active runtime dependency |
| `staff_assignments` | 0 | 1 | 0 | 5 | 2 | 12 | 6. Legacy code / SQL / identifier match |
| `staff_attendance_day_overrides` | 0 | 1 | 0 | 0 | 1 | 0 | 1. Active runtime dependency |
| `staff_attendance_locations` | 0 | 2 | 0 | 0 | 3 | 1 | 6. Legacy code / SQL / identifier match |
| `staff_attendance_logs` | 1 | 4 | 0 | 1 | 4 | 7 | 1. Active runtime dependency |
| `staff_auth` | 4 | 4 | 0 | 3 | 5 | 11 | 1. Active runtime dependency |
| `staff_capability_overrides` | 0 | 0 | 0 | 0 | 1 | 1 | 3. Test-only dependency |
| `staff_compensation_configs` | 0 | 1 | 1 | 1 | 2 | 4 | 1. Active runtime dependency |
| `staff_designations` | 4 | 0 | 0 | 1 | 1 | 1 | 3. Test-only dependency |
| `staff_employment_audit_events` | 0 | 1 | 0 | 0 | 2 | 2 | 1. Active runtime dependency |
| `staff_employment_periods` | 0 | 2 | 0 | 1 | 2 | 2 | 1. Active runtime dependency |
| `staff_kyc_documents` | 0 | 1 | 0 | 0 | 2 | 2 | 1. Active runtime dependency |
| `staff_location_pings` | 0 | 1 | 0 | 1 | 2 | 1 | 1. Active runtime dependency |
| `staff_locations` | 0 | 1 | 0 | 2 | 3 | 2 | 1. Active runtime dependency |
| `staff_operational_assignments` | 0 | 2 | 0 | 0 | 2 | 2 | 1. Active runtime dependency |
| `staff_route_sequences` | 0 | 1 | 0 | 5 | 1 | 7 | 6. Legacy code / SQL / identifier match |
| `staff_service_capabilities` | 0 | 0 | 0 | 0 | 2 | 0 | 5. Migration-only dependency |
| `staff_stoppages` | 0 | 1 | 0 | 2 | 2 | 2 | 1. Active runtime dependency |
| `staff_tracking_current` | 0 | 1 | 0 | 2 | 3 | 3 | 1. Active runtime dependency |
| `staff_tracking_events` | 0 | 1 | 0 | 0 | 2 | 1 | 1. Active runtime dependency |
| `staff_type_addon_capabilities` | 0 | 0 | 0 | 0 | 1 | 0 | 5. Migration-only dependency |
| `staff_type_service_capabilities` | 0 | 0 | 0 | 0 | 1 | 0 | 5. Migration-only dependency |
| `staff_types` | 0 | 0 | 0 | 0 | 1 | 1 | 3. Test-only dependency |
| `staff_weekly_off_schedules` | 0 | 3 | 0 | 0 | 2 | 2 | 1. Active runtime dependency |
| `staff_weekly_off_substitutions` | 0 | 2 | 0 | 0 | 1 | 1 | 1. Active runtime dependency |
| `subscription_vehicles` | 0 | 6 | 0 | 5 | 4 | 11 | 6. Legacy code / SQL / identifier match |
| `subscriptions` | 0 | 9 | 3 | 7 | 5 | 29 | 6. Legacy code / SQL / identifier match |
| `training_attendance` | 0 | 2 | 0 | 0 | 1 | 1 | 1. Active runtime dependency |
| `training_sessions` | 0 | 2 | 0 | 0 | 1 | 2 | 1. Active runtime dependency |
| `user_business_unit_access` | 2 | 2 | 0 | 1 | 2 | 1 | 1. Active runtime dependency |
| `user_city_access` | 1 | 1 | 0 | 1 | 2 | 1 | 1. Active runtime dependency |
| `user_zone_access` | 0 | 1 | 0 | 0 | 2 | 1 | 1. Active runtime dependency |
| `vehicle_segments` | 0 | 0 | 0 | 0 | 1 | 3 | 3. Test-only dependency |
| `vehicles` | 43 | 28 | 9 | 10 | 6 | 71 | 1. Active runtime dependency |
| `work_assignments` | 0 | 2 | 0 | 1 | 2 | 1 | 1. Active runtime dependency |
| `work_occurrences` | 10 | 9 | 0 | 1 | 4 | 11 | 1. Active runtime dependency |
| `work_substitution_history` | 5 | 2 | 0 | 0 | 2 | 2 | 1. Active runtime dependency |
| `write_off_records` | 0 | 1 | 0 | 1 | 2 | 1 | 1. Active runtime dependency |
| `zones` | 3 | 8 | 7 | 1 | 9 | 18 | 1. Active runtime dependency |
| `v_payments_effective` | VIEW | 2 | 1 | 0 | 2 | 2 | 1. Active runtime dependency |
