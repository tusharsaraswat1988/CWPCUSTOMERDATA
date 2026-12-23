# CWP Phase B8 — WS-B8.5: Complete Database Inventory (DB-DEV)

**Date (`Asia/Kolkata`):** 2026-12-22  
**Verified Host:** `ep-weathered-frost-bi6gwflo-pooler.c-5.ap-southeast-1.aws.neon.tech` (`neondb`)  
**Mode:** 100% Read-Only Catalog Inspection (Zero DDL / Zero DML)

---

## 1. Object Summary

| Object Category | Count | Notes |
|---|---:|---|
| Schemas | 3 persistent | `public`, `meta`, `neon_auth` (+ session temp schemas) |
| `public` Base Tables | 145 | Exact `COUNT(*)` recorded below |
| `public` Views | 1 | `v_payments_effective` |
| `meta` Tables | 1 | `meta.schema_migrations` (45 applied rows) |
| `neon_auth` Tables | 9 | System-managed Neon Auth (`account`, `invitation`, `jwks`, `member`, `organization`, `project_config`, `session`, `user`, `verification`) — **PRESERVE** |
| Materialized Views | 0 | None |
| Sequences | 6 | `public.admin_push_subscriptions_id_seq`, `public.admin_security_events_id_seq`, `public.audit_logs_id_seq`, `public.job_applications_id_seq`, `public.staff_attendance_locations_id_seq`, `public.staff_attendance_logs_id_seq` |
| Enum Types | 0 | Domain constraints enforced via `CHECK` constraints |
| Extensions | 2 | `pgcrypto` (1.4), `plpgsql` (1.0) |
| `public` Functions | 44 | Trigger & helper functions |
| `public` Triggers | 16 | Immutability, sync, and allocation triggers |
| `public` Foreign Keys | 408 | Referential integrity constraints |
| `public` Indexes | 458 | PK, unique, and query indexes |

---

## 2. `public` Schema Tables & Views Inventory (146 Objects)

| Table / View | Type | Exact Rows | Origin Migration | In FKs | Out FKs | Triggers | Indexes | Domain | Classification | Proposed Disposition |
|---|---|---:|---|---:|---:|---:|---:|---|---|---|
| `addon_service_applicability` | BASE TABLE | 0 | `000/001` | 0 | 2 | 0 | 1 | Catalogue & Pricing | `LEGACY_UNUSED_CANDIDATE` | Potential DROP candidate (with explicit owner approval) |
| `addon_versions` | BASE TABLE | 2 | `052_phase3_catalogue_pricing_entitlements.sql` | 1 | 1 | 0 | 3 | Catalogue & Pricing | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `addons` | BASE TABLE | 2 | `001_brd_schema.sql` | 8 | 1 | 0 | 2 | Catalogue & Pricing | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `admin_notification_reads` | BASE TABLE | 0 | `060_admin_notification_reads.sql` | 0 | 1 | 0 | 2 | Platform, Auth & Org | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `admin_notifications` | BASE TABLE | 0 | `059_admin_notifications.sql` | 1 | 3 | 0 | 6 | Platform, Auth & Org | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `admin_push_config` | BASE TABLE | 0 | `043_admin_push_subscriptions.sql` | 0 | 0 | 0 | 1 | Platform, Auth & Org | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `admin_push_subscriptions` | BASE TABLE | 0 | `043_admin_push_subscriptions.sql` | 0 | 0 | 0 | 3 | Platform, Auth & Org | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `admin_security_events` | BASE TABLE | 145 | `001_brd_schema.sql` | 0 | 0 | 0 | 3 | Platform, Auth & Org | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `admin_trusted_devices` | BASE TABLE | 71 | `001_brd_schema.sql` | 0 | 1 | 0 | 4 | Platform, Auth & Org | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `admin_users` | BASE TABLE | 5 | `001_brd_schema.sql` | 5 | 0 | 0 | 2 | Platform, Auth & Org | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `app_settings` | BASE TABLE | 0 | `001_brd_schema.sql` | 0 | 0 | 0 | 1 | Platform, Auth & Org | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `attendance_audit_events` | BASE TABLE | 1 | `056_phase7_workforce_attendance_payroll.sql` | 0 | 2 | 0 | 2 | Workforce & Attendance | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `attendance_correction_requests` | BASE TABLE | 0 | `056_phase7_workforce_attendance_payroll.sql` | 0 | 1 | 0 | 1 | Workforce & Attendance | `CANONICAL_SUPPORTING` | Retain (Canonical) |
| `attendance_geofence_audit_events` | BASE TABLE | 4 | `064_attendance_geofence_configuration.sql` | 0 | 1 | 0 | 2 | Workforce & Attendance | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `attendance_geofences` | BASE TABLE | 1 | `064_attendance_geofence_configuration.sql` | 3 | 3 | 0 | 3 | Workforce & Attendance | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `audit_logs` | BASE TABLE | 43 | `001_brd_schema.sql` | 0 | 0 | 2 | 3 | Platform, Auth & Org | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `auth_rate_limits` | BASE TABLE | 0 | `050_phase2_platform_foundation.sql` | 0 | 0 | 0 | 2 | Platform, Auth & Org | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `auth_sessions` | BASE TABLE | 144 | `001_brd_schema.sql` | 0 | 2 | 0 | 6 | Platform, Auth & Org | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `booking_addons` | BASE TABLE | 0 | `001_brd_schema.sql` | 0 | 2 | 0 | 2 | Bookings & Operations | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `booking_consumables` | BASE TABLE | 0 | `039_booking_consumables_ledger.sql` | 2 | 4 | 0 | 5 | Bookings & Operations | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `bookings` | BASE TABLE | 0 | `001_brd_schema.sql` | 14 | 20 | 0 | 7 | Bookings & Operations | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `business_units` | BASE TABLE | 17 | `042_phase1a_financial_foundation.sql` | 38 | 0 | 0 | 2 | Platform, Auth & Org | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `carry_forward_obligations` | BASE TABLE | 0 | `053_phase4_booking_calendar_slots.sql` | 0 | 1 | 0 | 1 | DCC & Contracts | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `cities` | BASE TABLE | 11 | `050_phase2_platform_foundation.sql` | 29 | 1 | 0 | 3 | Platform, Auth & Org | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `contract_amendments` | BASE TABLE | 0 | `054_phase5_contract_management.sql` | 0 | 1 | 0 | 3 | DCC & Contracts | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `contract_events` | BASE TABLE | 162 | `054_phase5_contract_management.sql` | 0 | 1 | 0 | 2 | DCC & Contracts | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `contract_renewal_runs` | BASE TABLE | 20 | `073_b5_dcc_renewal_engine.sql` | 0 | 4 | 0 | 5 | DCC & Contracts | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `contract_staff_assignments` | BASE TABLE | 0 | `054_phase5_contract_management.sql` | 0 | 3 | 0 | 2 | Workforce & Attendance | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `contracts` | BASE TABLE | 77 | `054_phase5_contract_management.sql` | 17 | 11 | 0 | 10 | DCC & Contracts | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `customer_packages` | BASE TABLE | 0 | `000/001` | 2 | 12 | 0 | 5 | CRM & Assets | `LEGACY_ACTIVE_DEPENDENCY` | Must not drop (active FK / SQL dependency) |
| `customers` | BASE TABLE | 34 | `001_brd_schema.sql` | 27 | 4 | 0 | 11 | CRM & Assets | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `dcc_daily_jobs` | BASE TABLE | 5 | `001_brd_schema.sql` | 0 | 11 | 0 | 7 | DCC & Contracts | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `designations` | BASE TABLE | 2 | `056_phase7_workforce_attendance_payroll.sql` | 1 | 0 | 0 | 2 | Workforce & Attendance | `CANONICAL_SUPPORTING` | Retain (Canonical) |
| `document_sequences` | BASE TABLE | 0 | `042_phase1a_financial_foundation.sql` | 0 | 1 | 0 | 2 | Legacy / Auxiliary | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `domain_outbox_events` | BASE TABLE | 0 | `050_phase2_platform_foundation.sql` | 0 | 2 | 0 | 2 | Platform, Auth & Org | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `entitlement_accounts` | BASE TABLE | 57 | `052_phase3_catalogue_pricing_entitlements.sql` | 6 | 10 | 0 | 6 | DCC & Contracts | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `entitlement_ledger` | BASE TABLE | 112 | `052_phase3_catalogue_pricing_entitlements.sql` | 3 | 1 | 2 | 5 | Finance & GST | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `entitlement_visit_events` | BASE TABLE | 0 | `063_entitlement_service_visit_scheduling.sql` | 0 | 4 | 0 | 1 | DCC & Contracts | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `entity_marketing_tags` | BASE TABLE | 0 | `000/001` | 0 | 1 | 0 | 3 | Legacy / Auxiliary | `LEGACY_UNUSED_CANDIDATE` | Potential DROP candidate (with explicit owner approval) |
| `financial_ledger_entries` | BASE TABLE | 30 | `055_phase6_financial_gst_receivables.sql` | 3 | 4 | 0 | 5 | Finance & GST | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `fuel_claims` | BASE TABLE | 1 | `075_b6_fuel_claims.sql` | 0 | 2 | 0 | 2 | Payroll & Compensation | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `gst_tax_policies` | BASE TABLE | 2 | `055_phase6_financial_gst_receivables.sql` | 0 | 1 | 0 | 1 | Finance & GST | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `holiday_blackouts` | BASE TABLE | 0 | `000/001` | 0 | 1 | 0 | 2 | Legacy / Auxiliary | `LEGACY_UNUSED_CANDIDATE` | Potential DROP candidate (with explicit owner approval) |
| `homepage_settings` | BASE TABLE | 0 | `001_brd_schema.sql` | 0 | 0 | 0 | 1 | Platform, Auth & Org | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `hybrid_membership_components` | BASE TABLE | 0 | `000/001` | 1 | 1 | 0 | 4 | Payroll & Compensation | `LEGACY_ACTIVE_DEPENDENCY` | Must not drop (active FK / SQL dependency) |
| `hybrid_membership_events` | BASE TABLE | 0 | `000/001` | 0 | 2 | 0 | 2 | Legacy / Auxiliary | `LEGACY_ACTIVE_DEPENDENCY` | Defer until SQL/trigger refs removed |
| `hybrid_membership_renewal_components` | BASE TABLE | 0 | `000/001` | 0 | 1 | 0 | 3 | Payroll & Compensation | `LEGACY_ACTIVE_DEPENDENCY` | Defer until SQL/trigger refs removed |
| `hybrid_membership_renewals` | BASE TABLE | 0 | `000/001` | 1 | 1 | 0 | 5 | DCC & Contracts | `LEGACY_ACTIVE_DEPENDENCY` | Must not drop (active FK / SQL dependency) |
| `hybrid_memberships` | BASE TABLE | 0 | `000/001` | 4 | 4 | 0 | 4 | Legacy / Auxiliary | `LEGACY_ACTIVE_DEPENDENCY` | Must not drop (active FK / SQL dependency) |
| `hybrid_packages` | BASE TABLE | 0 | `000/001` | 1 | 0 | 0 | 3 | Catalogue & Pricing | `LEGACY_ACTIVE_DEPENDENCY` | Must not drop (active FK / SQL dependency) |
| `idempotency_keys` | BASE TABLE | 0 | `050_phase2_platform_foundation.sql` | 0 | 0 | 0 | 3 | Legacy / Auxiliary | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `invoice_lines` | BASE TABLE | 26 | `055_phase6_financial_gst_receivables.sql` | 0 | 1 | 0 | 1 | Finance & GST | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `invoices` | BASE TABLE | 29 | `055_phase6_financial_gst_receivables.sql` | 5 | 6 | 0 | 6 | Finance & GST | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `job_applications` | BASE TABLE | 0 | `001_brd_schema.sql` | 0 | 0 | 0 | 4 | Bookings & Operations | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `job_execution_logs` | BASE TABLE | 56 | `050_phase2_platform_foundation.sql` | 0 | 0 | 0 | 2 | Bookings & Operations | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `leads` | BASE TABLE | 0 | `051_phase2_crm_and_constraints.sql` | 0 | 4 | 0 | 4 | CRM & Assets | `LEGACY_UNUSED_CANDIDATE` | Potential DROP candidate (with explicit owner approval) |
| `leave_requests` | BASE TABLE | 0 | `056_phase7_workforce_attendance_payroll.sql` | 0 | 4 | 0 | 1 | Workforce & Attendance | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `leave_types` | BASE TABLE | 3 | `056_phase7_workforce_attendance_payroll.sql` | 1 | 0 | 0 | 1 | Workforce & Attendance | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `legacy_service_mapping` | BASE TABLE | 0 | `000/001` | 0 | 2 | 0 | 2 | Catalogue & Pricing | `LEGACY_UNUSED_CANDIDATE` | Potential DROP candidate (with explicit owner approval) |
| `marketing_tags` | BASE TABLE | 0 | `000/001` | 1 | 0 | 0 | 2 | Legacy / Auxiliary | `LEGACY_UNUSED_CANDIDATE` | Potential DROP candidate (with explicit owner approval) |
| `media_assets` | BASE TABLE | 0 | `000/001` | 0 | 0 | 0 | 2 | CRM & Assets | `CANONICAL_SUPPORTING` | Retain (Canonical) |
| `operating_calendar_audit_logs` | BASE TABLE | 0 | `062_operating_calendar_capacity_engine.sql` | 0 | 0 | 0 | 1 | Bookings & Operations | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `operating_hours` | BASE TABLE | 2 | `053_phase4_booking_calendar_slots.sql` | 0 | 4 | 0 | 1 | Bookings & Operations | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `operational_closures` | BASE TABLE | 1 | `053_phase4_booking_calendar_slots.sql` | 0 | 3 | 0 | 1 | Bookings & Operations | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `package_addons` | BASE TABLE | 0 | `000/001` | 0 | 3 | 0 | 2 | Catalogue & Pricing | `LEGACY_UNUSED_CANDIDATE` | Potential DROP candidate (with explicit owner approval) |
| `package_benefits` | BASE TABLE | 0 | `000/001` | 0 | 3 | 0 | 1 | Catalogue & Pricing | `LEGACY_UNUSED_CANDIDATE` | Potential DROP candidate (with explicit owner approval) |
| `package_items` | BASE TABLE | 0 | `001_brd_schema.sql` | 0 | 2 | 0 | 2 | Catalogue & Pricing | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `package_pricing_rules` | BASE TABLE | 0 | `000/001` | 0 | 2 | 0 | 2 | Catalogue & Pricing | `LEGACY_UNUSED_CANDIDATE` | Potential DROP candidate (with explicit owner approval) |
| `package_redemption_logs` | BASE TABLE | 0 | `000/001` | 0 | 5 | 0 | 4 | Catalogue & Pricing | `LEGACY_UNUSED_CANDIDATE` | Potential DROP candidate (with explicit owner approval) |
| `package_versions` | BASE TABLE | 17 | `052_phase3_catalogue_pricing_entitlements.sql` | 3 | 1 | 0 | 3 | Catalogue & Pricing | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `packages` | BASE TABLE | 16 | `001_brd_schema.sql` | 10 | 2 | 0 | 3 | Catalogue & Pricing | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `payment_allocations` | BASE TABLE | 7 | `042_phase1a_financial_foundation.sql` | 0 | 3 | 2 | 6 | Finance & GST | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `payment_correction_events` | BASE TABLE | 0 | `042_phase1a_financial_foundation.sql` | 0 | 2 | 2 | 2 | Finance & GST | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `payment_verification_events` | BASE TABLE | 0 | `042_phase1a_financial_foundation.sql` | 0 | 1 | 2 | 1 | Finance & GST | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `payments` | BASE TABLE | 11 | `042_phase1a_financial_foundation.sql` | 4 | 5 | 2 | 6 | Finance & GST | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `payroll_audit_events` | BASE TABLE | 24 | `056_phase7_workforce_attendance_payroll.sql` | 0 | 2 | 0 | 1 | Payroll & Compensation | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `payroll_items` | BASE TABLE | 0 | `056_phase7_workforce_attendance_payroll.sql` | 1 | 3 | 0 | 3 | Payroll & Compensation | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `payroll_runs` | BASE TABLE | 4 | `056_phase7_workforce_attendance_payroll.sql` | 4 | 2 | 0 | 2 | Payroll & Compensation | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `purchase_snapshots` | BASE TABLE | 71 | `052_phase3_catalogue_pricing_entitlements.sql` | 4 | 15 | 2 | 3 | Catalogue & Pricing | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `receiving_accounts` | BASE TABLE | 10 | `042_phase1a_financial_foundation.sql` | 3 | 1 | 0 | 3 | Finance & GST | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `refund_requests` | BASE TABLE | 0 | `055_phase6_financial_gst_receivables.sql` | 0 | 4 | 0 | 3 | Finance & GST | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `route_stops` | BASE TABLE | 2 | `001_brd_schema.sql` | 1 | 7 | 0 | 7 | Bookings & Operations | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `route_temp_assignments` | BASE TABLE | 0 | `001_brd_schema.sql` | 0 | 3 | 0 | 2 | Bookings & Operations | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `routes` | BASE TABLE | 7 | `001_brd_schema.sql` | 3 | 5 | 0 | 4 | Bookings & Operations | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `salary_settlements` | BASE TABLE | 0 | `056_phase7_workforce_attendance_payroll.sql` | 0 | 5 | 0 | 3 | Payroll & Compensation | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `service_categories` | BASE TABLE | 3 | `000/001` | 5 | 0 | 0 | 1 | Catalogue & Pricing | `CANONICAL_SUPPORTING` | Retain (Canonical) |
| `service_executions` | BASE TABLE | 0 | `000/001` | 0 | 2 | 0 | 4 | Catalogue & Pricing | `LEGACY_UNUSED_CANDIDATE` | Potential DROP candidate (with explicit owner approval) |
| `service_frequencies` | BASE TABLE | 3 | `000/001` | 3 | 0 | 0 | 2 | Catalogue & Pricing | `CANONICAL_SUPPORTING` | Retain (Canonical) |
| `service_job_addons` | BASE TABLE | 0 | `000/001` | 0 | 3 | 0 | 2 | Bookings & Operations | `CANONICAL_SUPPORTING` | Retain (Canonical) |
| `service_jobs` | BASE TABLE | 0 | `001_brd_schema.sql` | 9 | 12 | 0 | 21 | Bookings & Operations | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `service_locations` | BASE TABLE | 44 | `001_brd_schema.sql` | 32 | 3 | 0 | 4 | CRM & Assets | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `service_logs` | BASE TABLE | 0 | `000/001` | 0 | 4 | 0 | 12 | Catalogue & Pricing | `LEGACY_ACTIVE_DEPENDENCY` | Defer until SQL/trigger refs removed |
| `service_versions` | BASE TABLE | 0 | `052_phase3_catalogue_pricing_entitlements.sql` | 2 | 1 | 0 | 4 | Catalogue & Pricing | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `services` | BASE TABLE | 8 | `001_brd_schema.sql` | 15 | 1 | 0 | 4 | Catalogue & Pricing | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `shift_definitions` | BASE TABLE | 0 | `056_phase7_workforce_attendance_payroll.sql` | 3 | 2 | 0 | 2 | Workforce & Attendance | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `slot_reservations` | BASE TABLE | 0 | `053_phase4_booking_calendar_slots.sql` | 2 | 5 | 0 | 3 | Bookings & Operations | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `solar_inspection_records` | BASE TABLE | 5 | `054_phase5_contract_management.sql` | 0 | 5 | 0 | 2 | Solar Lifecycle | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `solar_installations` | BASE TABLE | 15 | `001_brd_schema.sql` | 7 | 8 | 0 | 3 | Solar Lifecycle | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `solar_panel_count_history` | BASE TABLE | 0 | `074_b6_solar_contracts_staff_rules.sql` | 0 | 2 | 0 | 2 | Solar Lifecycle | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `solar_plan_slabs` | BASE TABLE | 0 | `067_catalogue_solar_price_book.sql` | 0 | 2 | 0 | 3 | Solar Lifecycle | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `solar_pricing_tiers` | BASE TABLE | 0 | `001_brd_schema.sql` | 0 | 0 | 0 | 2 | Solar Lifecycle | `CANONICAL_SUPPORTING` | Retain (Canonical) |
| `solar_quotes` | BASE TABLE | 18 | `074_b6_solar_contracts_staff_rules.sql` | 1 | 8 | 0 | 4 | Solar Lifecycle | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `solar_verifications` | BASE TABLE | 0 | `000/001` | 0 | 2 | 0 | 2 | Solar Lifecycle | `LEGACY_UNUSED_CANDIDATE` | Potential DROP candidate (with explicit owner approval) |
| `solar_visit_addons` | BASE TABLE | 0 | `074_b6_solar_contracts_staff_rules.sql` | 0 | 6 | 0 | 4 | Solar Lifecycle | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `staff` | BASE TABLE | 13 | `001_brd_schema.sql` | 55 | 6 | 0 | 11 | Workforce & Attendance | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `staff_advance_recoveries` | BASE TABLE | 0 | `070_b4_payroll_advances_and_hours_policy.sql` | 0 | 4 | 0 | 3 | Payroll & Compensation | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `staff_advances` | BASE TABLE | 0 | `056_phase7_workforce_attendance_payroll.sql` | 1 | 2 | 0 | 1 | Payroll & Compensation | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `staff_assignments` | BASE TABLE | 0 | `000/001` | 0 | 3 | 2 | 4 | Workforce & Attendance | `LEGACY_ACTIVE_DEPENDENCY` | Defer until SQL/trigger refs removed |
| `staff_attendance_day_overrides` | BASE TABLE | 0 | `070_b4_payroll_advances_and_hours_policy.sql` | 0 | 1 | 0 | 2 | Workforce & Attendance | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `staff_attendance_locations` | BASE TABLE | 0 | `045_staff_attendance_and_locations.sql` | 2 | 0 | 0 | 2 | Workforce & Attendance | `LEGACY_ACTIVE_DEPENDENCY` | Must not drop (active FK / SQL dependency) |
| `staff_attendance_logs` | BASE TABLE | 1 | `045_staff_attendance_and_locations.sql` | 1 | 8 | 0 | 4 | Workforce & Attendance | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `staff_auth` | BASE TABLE | 4 | `001_brd_schema.sql` | 0 | 1 | 0 | 1 | Workforce & Attendance | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `staff_capability_overrides` | BASE TABLE | 0 | `000/001` | 0 | 1 | 0 | 2 | Workforce & Attendance | `CANONICAL_SUPPORTING` | Retain (Canonical) |
| `staff_compensation_configs` | BASE TABLE | 0 | `056_phase7_workforce_attendance_payroll.sql` | 1 | 3 | 0 | 2 | Payroll & Compensation | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `staff_designations` | BASE TABLE | 4 | `000/001` | 1 | 0 | 0 | 3 | Workforce & Attendance | `CANONICAL_SUPPORTING` | Retain (Canonical) |
| `staff_employment_audit_events` | BASE TABLE | 0 | `056_phase7_workforce_attendance_payroll.sql` | 0 | 1 | 0 | 2 | Workforce & Attendance | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `staff_employment_periods` | BASE TABLE | 0 | `056_phase7_workforce_attendance_payroll.sql` | 0 | 6 | 0 | 3 | Workforce & Attendance | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `staff_kyc_documents` | BASE TABLE | 0 | `056_phase7_workforce_attendance_payroll.sql` | 0 | 1 | 0 | 2 | Workforce & Attendance | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `staff_location_pings` | BASE TABLE | 0 | `001_brd_schema.sql` | 0 | 1 | 0 | 2 | Workforce & Attendance | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `staff_locations` | BASE TABLE | 0 | `001_brd_schema.sql` | 0 | 1 | 0 | 4 | Workforce & Attendance | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `staff_operational_assignments` | BASE TABLE | 0 | `056_phase7_workforce_attendance_payroll.sql` | 0 | 7 | 0 | 2 | Workforce & Attendance | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `staff_route_sequences` | BASE TABLE | 0 | `000/001` | 0 | 4 | 0 | 5 | Workforce & Attendance | `LEGACY_ACTIVE_DEPENDENCY` | Defer until SQL/trigger refs removed |
| `staff_service_capabilities` | BASE TABLE | 0 | `000/001` | 0 | 2 | 0 | 4 | Workforce & Attendance | `CANONICAL_SUPPORTING` | Retain (Canonical) |
| `staff_stoppages` | BASE TABLE | 0 | `001_brd_schema.sql` | 0 | 2 | 0 | 3 | Workforce & Attendance | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `staff_tracking_current` | BASE TABLE | 0 | `001_brd_schema.sql` | 0 | 1 | 0 | 1 | Workforce & Attendance | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `staff_tracking_events` | BASE TABLE | 0 | `001_brd_schema.sql` | 0 | 2 | 0 | 3 | Workforce & Attendance | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `staff_type_addon_capabilities` | BASE TABLE | 0 | `000/001` | 0 | 2 | 0 | 1 | Workforce & Attendance | `LEGACY_ACTIVE_DEPENDENCY` | Defer until SQL/trigger refs removed |
| `staff_type_service_capabilities` | BASE TABLE | 0 | `000/001` | 0 | 2 | 0 | 1 | Workforce & Attendance | `LEGACY_ACTIVE_DEPENDENCY` | Defer until SQL/trigger refs removed |
| `staff_types` | BASE TABLE | 0 | `000/001` | 3 | 0 | 0 | 2 | Workforce & Attendance | `LEGACY_ACTIVE_DEPENDENCY` | Must not drop (active FK / SQL dependency) |
| `staff_weekly_off_schedules` | BASE TABLE | 0 | `056_phase7_workforce_attendance_payroll.sql` | 0 | 2 | 0 | 2 | Workforce & Attendance | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `staff_weekly_off_substitutions` | BASE TABLE | 0 | `074_b6_solar_contracts_staff_rules.sql` | 0 | 1 | 0 | 2 | Workforce & Attendance | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `subscription_vehicles` | BASE TABLE | 0 | `000/001` | 2 | 12 | 0 | 5 | CRM & Assets | `LEGACY_ACTIVE_DEPENDENCY` | Must not drop (active FK / SQL dependency) |
| `subscriptions` | BASE TABLE | 0 | `000/001` | 8 | 3 | 0 | 9 | Legacy / Auxiliary | `LEGACY_ACTIVE_DEPENDENCY` | Must not drop (active FK / SQL dependency) |
| `training_attendance` | BASE TABLE | 0 | `074_b6_solar_contracts_staff_rules.sql` | 0 | 2 | 0 | 2 | Workforce & Attendance | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `training_sessions` | BASE TABLE | 0 | `074_b6_solar_contracts_staff_rules.sql` | 1 | 2 | 0 | 2 | Platform, Auth & Org | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `user_business_unit_access` | BASE TABLE | 2 | `042_phase1a_financial_foundation.sql` | 0 | 2 | 0 | 2 | Platform, Auth & Org | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `user_city_access` | BASE TABLE | 1 | `050_phase2_platform_foundation.sql` | 0 | 2 | 0 | 2 | Platform, Auth & Org | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `user_zone_access` | BASE TABLE | 0 | `050_phase2_platform_foundation.sql` | 0 | 2 | 0 | 2 | Platform, Auth & Org | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `vehicle_segments` | BASE TABLE | 0 | `000/001` | 2 | 0 | 0 | 1 | CRM & Assets | `LEGACY_ACTIVE_DEPENDENCY` | Must not drop (active FK / SQL dependency) |
| `vehicles` | BASE TABLE | 43 | `001_brd_schema.sql` | 25 | 5 | 0 | 7 | CRM & Assets | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `work_assignments` | BASE TABLE | 0 | `053_phase4_booking_calendar_slots.sql` | 0 | 2 | 0 | 1 | Workforce & Attendance | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `work_occurrences` | BASE TABLE | 10 | `053_phase4_booking_calendar_slots.sql` | 3 | 10 | 0 | 5 | Bookings & Operations | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `work_substitution_history` | BASE TABLE | 5 | `056_phase7_workforce_attendance_payroll.sql` | 0 | 2 | 0 | 1 | Legacy / Auxiliary | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `write_off_records` | BASE TABLE | 0 | `055_phase6_financial_gst_receivables.sql` | 0 | 4 | 0 | 2 | Finance & GST | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `zones` | BASE TABLE | 3 | `050_phase2_platform_foundation.sql` | 17 | 1 | 0 | 3 | Platform, Auth & Org | `CANONICAL_ACTIVE` | Retain (Canonical) |
| `v_payments_effective` | VIEW | VIEW | `044_phase1a_closure_fixes.sql` | 0 | 0 | 0 | 0 | Finance & GST | `CANONICAL_ACTIVE` | Retain (Canonical) |
