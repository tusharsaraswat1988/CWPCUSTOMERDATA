# CWP Source Database Inventory Report (Phase B)

**Document ID:** `CWP_SOURCE_DATABASE_INVENTORY`  
**Date (`Asia/Kolkata`):** `2026-12-16 16:15 +05:30`  
**Source:** `ep-gentle-flower-aoym4u09-pooler.c-2.ap-southeast-1.aws.neon.tech` / `neondb` (Read-Only Inspection)  
**Status:** **`PASS`**

---

## 1. Schema & Object Summary

- **Schemas (`3`):** `meta`, `neon_auth`, `public`
- **Base Tables (`94`):** `meta.schema_migrations` (`1`), `neon_auth.*` (`9`), `public.*` (`84`)
- **Views (`1`):** `public.v_payments_effective` (0 materialized views)
- **Constraints (`1,250` total):** Primary Keys (`94`), Foreign Keys (`172`), Unique (`53`), Check (`153`), Not-Null (`778`)
- **Indexes (`310` total):** `meta` (`1`), `neon_auth` (`20`), `public` (`289`)
- **Sequences (`6`):** `admin_push_subscriptions_id_seq` (`15`), `admin_security_events_id_seq` (`74`), `audit_logs_id_seq` (`133`), `job_applications_id_seq` (`1`), `staff_attendance_locations_id_seq` (`3`), `staff_attendance_logs_id_seq` (`5`)
- **Functions (`44`) & Triggers (`16`):** Present across `public` / `neon_auth`
- **Extensions (`2`):** `pgcrypto (1.4)`, `plpgsql (1.0)`
- **Applied Migrations (`meta.schema_migrations`):** `48` (`001_initial_cwp_customer_db_schema.sql` through `048_fix_non_dcc_package_frequency.sql`; `049`–`056` pending, NOT applied here).

---

## 2. Non-Empty Tables & Row Counts

| Schema.Table | Exact Rows | Schema.Table | Exact Rows |
|---|---|---|---|
| `meta.schema_migrations` | `48` | `public.route_stops` | `44` |
| `neon_auth.project_config` | `1` | `public.routes` | `2` |
| `public.admin_push_subscriptions` | `2` | `public.service_categories` | `6` |
| `public.admin_security_events` | `73` | `public.service_frequencies` | `7` |
| `public.admin_trusted_devices` | `7` | `public.service_jobs` | `9` |
| `public.admin_users` | `1` | `public.service_locations` | `68` |
| `public.app_settings` | `1` | `public.service_versions` | `2` |
| `public.audit_logs` | `132` | `public.services` | `7` |
| `public.auth_sessions` | `71` | `public.solar_installations` | `4` |
| `public.booking_consumables` | `88` | `public.solar_pricing_tiers` | `3` |
| `public.bookings` | `49` | `public.staff` | `4` |
| `public.business_units` | `1` | `public.staff_assignments` | `19` |
| `public.cities` | `1` | `public.staff_attendance_locations` | `2` |
| `public.customers` | `58` | `public.staff_attendance_logs` | `4` |
| `public.dcc_daily_jobs` | `782` | `public.staff_auth` | `4` |
| `public.hybrid_packages` | `2` | `public.staff_designations` | `7` |
| `public.marketing_tags` | `7` | `public.staff_location_pings` | `8` |
| `public.package_benefits` | `1` | `public.staff_locations` | `886` |
| `public.package_items` | `8` | `public.staff_route_sequences` | `6` |
| `public.packages` | `6` | `public.staff_stoppages` | `127` |
| `public.receiving_accounts` | `3` | `public.staff_tracking_current` | `4` |
| `public.staff_tracking_events` | `29` | `public.staff_types` | `3` |
| `public.subscriptions` | `19` | `public.vehicle_segments` | `2` |
| `public.vehicles` | `59` | *(Remaining 47 tables)* | `0` |

---

## 3. Historical CWP Conditions Observed (Read-Only — Unmodified)

1. **`bookings.business_unit_id IS NULL`:** `49` / `49` rows (`100%` of bookings).
2. **`service_jobs.booking_id IS NULL`:** `6` / `9` rows (`3` linked).
3. **`staff_auth` PIN handling:** `4` rows total, `4` with `display_pin IS NOT NULL`, `0` with `pin_hash IS NULL`.
4. **Legacy `subscriptions`:** `19` rows preserved.
5. **SEE tables & triggers:** `services`, `service_categories`, `service_frequencies`, `service_versions`, `packages`, `package_items`, `package_benefits`, `addons`, `hybrid_packages`, `vehicle_segments`, `solar_pricing_tiers`, `marketing_tags` all inventoried and untouched.
6. **Applied migrations (`001`–`048`):** `48` rows in `meta.schema_migrations` (`001` & `033` checksums preserved as-is; `049`–`056` not executed).
