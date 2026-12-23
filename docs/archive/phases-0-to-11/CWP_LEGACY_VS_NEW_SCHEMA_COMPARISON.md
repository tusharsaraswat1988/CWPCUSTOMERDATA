# CWP — Legacy vs. Current Baseline vs. New Schema Comparison

**Document ID:** `CWP_LEGACY_VS_NEW_SCHEMA_COMPARISON`  
**Date (`Asia/Kolkata`):** 2026-12-22

---

## 1. Three-Architecture Comparison

| Dimension | A. Historical Architecture (Pre-Rework / 001–033) | B. Current `000_baseline.sql` + `067`–`075` | C. Latest Intended CWP Rearchitecture (`CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md`) |
|---|---|---|---|
| **Total `public` Objects** | ~45–55 legacy/BRD v1 tables | **146** (`134` baseline tables + `067`–`075` tables + `v_payments_effective`) | **~117** canonical tables/views (zero legacy/hybrid tables) |
| **Packages & Pricing** | `hybrid_packages`, `hybrid_memberships`, `customer_packages`, `package_pricing_rules`, `vehicle_segments` | **Both** legacy (`hybrid_*`, `customer_packages`) **and** canonical (`packages`, `package_versions`, `service_versions`, `solar_plan_slabs`) | Canonical versioned catalogue + `solar_plan_slabs` + `purchase_snapshots` only |
| **Subscriptions / Contracts** | `subscriptions`, `subscription_vehicles` | **Both** `subscriptions` (with FK from `route_stops`) **and** canonical `contracts`, `entitlement_accounts` | Canonical `contracts` + `entitlement_accounts` + `entitlement_ledger` only |
| **Staff Capabilities** | `staff_types`, `staff_type_service_capabilities`, `staff_type_addon_capabilities` | **Both** `staff_types` (FK from `staff.staff_type_id`) **and** 4 boolean capabilities on `staff` | 4 boolean capabilities + `designations` only |
| **Leads & Blackouts** | `leads`, `holiday_blackouts` | **Both** `leads`/`holiday_blackouts` **and** `customers` + `operational_closures` | `customers` + `operational_closures` |
| **Finance & GST** | Basic `payments` | Full `invoices`, `invoice_lines`, `payments`, `payment_allocations`, `gst_tax_policies`, `financial_ledger_entries` | Same as B |
| **Multi-City / BU** | Single-city implicit | Full `business_units`, `cities`, `zones`, `user_*_access` | Same as B |

---

## 2. Component Classification

- **Retained & Redesigned Components:** `customers`, `service_locations`, `vehicles`, `solar_installations`, `bookings`, `service_jobs`, `dcc_daily_jobs`, `routes`, `route_stops`, `staff`, `staff_auth`, `payments`, `audit_logs`.
- **New Rearchitecture Components (Present in B & C):** `business_units`, `cities`, `zones`, `service_versions`, `package_versions`, `addon_versions`, `purchase_snapshots`, `entitlement_accounts`, `entitlement_ledger`, `entitlement_visit_events`, `contracts`, `contract_renewal_runs`, `work_occurrences`, `work_assignments`, `carry_forward_obligations`, `operating_hours`, `operational_closures`, `slot_reservations`, `solar_plan_slabs`, `invoices`, `gst_tax_policies`, `payroll_runs`, `payroll_items`, `staff_advances`, `fuel_claims`, `attendance_geofences`.
- **Retired / Unused Legacy Components (Present in B, Absent in C):** `12` `LEGACY_UNUSED_CANDIDATE` tables (`addon_service_applicability`, `entity_marketing_tags`, `holiday_blackouts`, `leads`, `legacy_service_mapping`, `marketing_tags`, `package_addons`, `package_benefits`, `package_pricing_rules`, `package_redemption_logs`, `service_executions`, `solar_verifications`).
- **Retired Conceptually, Still Coupled in Runtime (Present in B, Must Be Decoupled for C):** `17` `LEGACY_ACTIVE_DEPENDENCY` tables (`subscriptions`, `subscription_vehicles`, `customer_packages`, `hybrid_*`, `staff_types`, `staff_type_*`, `vehicle_segments`, `staff_assignments`, `staff_attendance_locations`, `service_logs`, `staff_route_sequences`).
- **Missing from `000_baseline.sql`:** `3` partial unique indexes (`uq_locations_one_primary`, `uq_vehicles_cust_reg`, `uq_route_stops_active_vehicle`) and ~12 constraints from `001_brd_schema.sql` / `050` (`chk_customers_nonlead_phone`, `uq_zones_city_code`, etc.).
