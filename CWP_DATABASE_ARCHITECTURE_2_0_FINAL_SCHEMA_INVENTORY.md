# CWP Database Architecture 2.0 — Final Schema Inventory

**Document ID:** `CWP_DATABASE_ARCHITECTURE_2_0_FINAL_SCHEMA_INVENTORY`  
**Date (`Asia/Kolkata`):** 2026-12-22  
**Source:** Live PostgreSQL `information_schema` & `pg_catalog` extraction from verified DB-DEV (`ep-weathered-frost-bi6gwflo.c-5.ap-southeast-1.aws.neon.tech`, `neondb`, PostgreSQL 18.7)

---

## 1. Exact Catalogue Totals

| Object Type | Schema | Count |
|---|---|---:|
| Base Tables | `public` | **117** |
| Views | `public` | **1** (`v_payments_effective`) |
| Migration Ledger Table | `meta` | **1** (`meta.schema_migrations`) |
| Sequences | `public` | **6** |
| Constraints (PK / FK / Unique / Check) | `public` + `meta` | **1,822** |
| Indexes | `public` + `meta` | **365** |
| Functions | `public` + `meta` | **44** |
| Triggers | `public` | **14** |
| Applied Migrations | `meta.schema_migrations` | **46** (`000`–`076`) |

---

## 2. Reconciled Domain Inventory (117 `public` Base Tables + 1 View)

1. **Org, Multi-City & Auth (`11` tables):**
   `admin_users`, `auth_sessions`, `admin_trusted_devices`, `admin_security_events`, `auth_rate_limits`, `business_units`, `cities`, `zones`, `user_business_unit_access`, `user_city_access`, `user_zone_access`.
2. **CRM & Assets (`4` tables):**
   `customers`, `service_locations`, `vehicles`, `solar_installations`.
3. **Catalogue, Pricing & Snapshots (`12` tables):**
   `services`, `service_versions`, `service_categories`, `service_frequencies`, `packages`, `package_items`, `package_versions`, `addons`, `addon_versions`, `solar_pricing_tiers`, `solar_plan_slabs`, `purchase_snapshots`.
4. **Bookings, Entitlements, Contracts, Solar & Calendar (`22` tables):**
   `bookings`, `booking_addons`, `booking_consumables`, `entitlement_accounts`, `entitlement_ledger`, `entitlement_visit_events`, `contracts`, `contract_staff_assignments`, `contract_amendments`, `contract_events`, `contract_renewal_runs`, `solar_inspection_records`, `solar_panel_count_history`, `solar_quotes`, `solar_visit_addons`, `operating_hours`, `operational_closures`, `slot_reservations`, `operating_calendar_audit_logs`, `work_occurrences`, `work_assignments`, `carry_forward_obligations`.
5. **Operations, Routes & Jobs (`6` tables):**
   `routes`, `route_stops`, `route_temp_assignments`, `dcc_daily_jobs`, `service_jobs`, `service_job_addons`.
6. **Workforce, Attendance, Geofencing, Training & Payroll (`38` tables):**
   `staff`, `staff_auth`, `staff_locations`, `staff_tracking_current`, `staff_stoppages`, `staff_location_pings`, `staff_tracking_events`, `staff_attendance_locations`, `staff_attendance_logs`, `staff_attendance_day_overrides`, `attendance_geofences`, `attendance_geofence_audit_events`, `attendance_correction_requests`, `attendance_audit_events`, `designations`, `staff_designations`, `staff_capability_overrides`, `staff_service_capabilities`, `staff_employment_periods`, `staff_kyc_documents`, `staff_employment_audit_events`, `shift_definitions`, `staff_weekly_off_schedules`, `staff_weekly_off_substitutions`, `leave_types`, `leave_requests`, `staff_operational_assignments`, `work_substitution_history`, `staff_compensation_configs`, `payroll_runs`, `payroll_items`, `staff_advances`, `staff_advance_recoveries`, `salary_settlements`, `payroll_audit_events`, `fuel_claims`, `training_sessions`, `training_attendance`.
7. **Finance & GST (`12` tables + `1` view):**
   `document_sequences`, `receiving_accounts`, `payments`, `payment_verification_events`, `payment_correction_events`, `payment_allocations`, `financial_ledger_entries`, `gst_tax_policies`, `invoices`, `invoice_lines`, `refund_requests`, `write_off_records` + View `v_payments_effective`.
8. **Platform, Notifications, Media & Audit (`12` tables):**
   `app_settings`, `homepage_settings`, `job_applications`, `media_assets`, `admin_notifications`, `admin_notification_reads`, `admin_push_config`, `admin_push_subscriptions`, `audit_logs`, `job_execution_logs`, `idempotency_keys`, `domain_outbox_events`.

**Sum Check:** `11 + 4 + 12 + 22 + 6 + 38 + 12 + 12 = 117` `public` base tables (`+ 1` view `v_payments_effective` `+ 1` `meta.schema_migrations`).

### Reconciliation Note vs Earlier `CWP_CANONICAL_SCHEMA_2_0_SPECIFICATION.md`
Earlier `CWP_CANONICAL_SCHEMA_2_0_SPECIFICATION.md` had header count typos and omitted `8` tables from migrations `070`–`074` (`solar_panel_count_history`, `solar_quotes`, `solar_visit_addons`, `staff_advance_recoveries`, `staff_attendance_day_overrides`, `staff_weekly_off_substitutions`, `training_attendance`, `training_sessions`). All `117` tables are now reconciled above.

---

## 3. Sequences (`6`) & Triggers (`14`)

- **Sequences:** `admin_push_subscriptions_id_seq`, `admin_security_events_id_seq`, `audit_logs_id_seq`, `job_applications_id_seq`, `staff_attendance_locations_id_seq`, `staff_attendance_logs_id_seq`.
- **Triggers (`BEFORE UPDATE` & `BEFORE DELETE` immutability / validation):** `audit_logs` (`prevent_audit_logs_mutation`), `entitlement_ledger` (`trg_immutable_entitlement_ledger`), `payment_allocations` (`trg_validate_payment_allocation` on `INSERT`/`UPDATE`), `payment_correction_events` (`prevent_pce_mutation`), `payment_verification_events` (`prevent_pve_mutation`), `payments` (`prevent_payments_mutation`), `purchase_snapshots` (`trg_immutable_purchase_snapshot`).
