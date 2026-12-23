# CWP Customer Master Data — Field-by-Field Mapping Matrix (Phase 3)

**Source:** Legacy CWP Production (`ep-round-glitter-bias6ik4-pooler...`)  
**Target:** New CWP Production (`ep-still-block-bifdmum1-pooler...`)  
**Scope:** Active Customer Master Data (`customers`, `service_locations`, `vehicles`, `solar_installations`)  
**Excluded:** Packages, subscriptions, entitlements, payments, invoices, staff, jobs, schedules, auth/sessions.

---

## 1. Status Legend & Owner Decision Record

- **VERIFIED:** Direct 1:1 semantic and type match; no transformation beyond trimming/type safety.
- **NEEDS TRANSFORMATION:** Requires deterministic normalization, UUID remapping, or derived default.
- **AMBIGUOUS:** Requires explicit confirmation before import (none remaining).
- **UNSUPPORTED:** Source column has no destination in Target schema (documented, not imported).
- **VERIFIED (OWNER APPROVED):** Confirmed via Owner Decision Record (`D-MIG-01`, `D-MIG-02`, `D-MIG-03` on 2026-12-23).

**Confirmed Scope (`D-MIG-01` Option A):** 60 active `customers` (52 non-leads + 8 `is_lead = true` retaining lead status), 60 active `service_locations`, 59 active `vehicles`, 5 active `solar_installations`. Both `CUST_DC_R28_7355705802` and `CUST_DC_R29_9936355269` are imported separately (`D-MIG-02`).

---

## 2. Table 1: `public.customers` -> `public.customers`

**Scope Filter:** `WHERE deleted_at IS NULL` (60 active rows: 52 non-leads + 8 `is_lead = true`; excludes 2 soft-deleted rows).

| Source Table | Source Column | Source Type | Target Table | Target Column | Target Type | Transformation | Null Handling | Validation | Relationship / Constraint | Status |
|---|---|---|---|---|---|---|---|---|---|---|
| `customers` | `id` | `uuid` | `customers` | `id` | `uuid` | Preserve UUID (verified 0 collisions with Target) AND record in migration cross-ref log | NOT NULL | Must be valid UUID, not in Target | `PRIMARY KEY (id)` | **VERIFIED** |
| `customers` | `customer_code` | `varchar(32)` | `customers` | `customer_code` | `varchar(32)` | `TRIM(customer_code)` (max len 24, 0 collisions) | NOT NULL | Unique across Target `customers` | `UNIQUE (customer_code)` | **VERIFIED** |
| `customers` | `name` | `varchar(150)` | `customers` | `name` | `varchar(150)` | `TRIM(name)` (max len 21) | NOT NULL | Non-empty after trim | `NOT NULL` | **VERIFIED** |
| `customers` | `phone` | `varchar(10)` | `customers` | `phone` | `varchar(10)` | `TRIM(phone)` — all 60 active match `^[6-9][0-9]{9}$` | Nullable | Must match `^[6-9][0-9]{9}$` and not collide in Target | `uq_customers_phone` | **VERIFIED** |
| `customers` | `alt_phone` | `varchar(15)` | `customers` | `alt_phone` | `varchar(15)` | `NULLIF(TRIM(alt_phone), '')` (0 populated in Source) | `NULL` | If present, normalize digits | — | **VERIFIED** |
| `customers` | `email` | `varchar(150)` | `customers` | `email` | `varchar(150)` | `NULLIF(LOWER(TRIM(email)), '')` (0 populated in Source) | `NULL` | Valid email if non-null | — | **VERIFIED** |
| `customers` | `notes` | `text` | `customers` | `notes` | `text` | Preserve verbatim (`NULLIF(TRIM(notes), '')`) | `NULL` | — | — | **VERIFIED** |
| `customers` | `source_sheet_name` | `varchar(50)` | `customers` | `source_sheet_name` | `varchar(50)` | Preserve verbatim (provenance) | Default `'App'` | — | — | **VERIFIED** |
| `customers` | `source_row_index` | `int4` | `customers` | `source_row_index` | `int4` | Preserve verbatim (provenance) | Default `0` | — | — | **VERIFIED** |
| `customers` | `is_active` | `bool` | `customers` | `is_active` | `bool` | Preserve (`true` for all 60 active) | NOT NULL | `chk_customer_active_deleted` | — | **VERIFIED** |
| `customers` | `created_at` | `timestamptz` | `customers` | `created_at` | `timestamptz` | Preserve original timestamp | NOT NULL | — | — | **VERIFIED** |
| `customers` | `updated_at` | `timestamptz` | `customers` | `updated_at` | `timestamptz` | Preserve original timestamp | NOT NULL | — | — | **VERIFIED** |
| `customers` | `deleted_at` | `timestamptz` | `customers` | `deleted_at` | `timestamptz` | `NULL` (soft-deleted rows excluded) | `NULL` | — | — | **VERIFIED** |
| `customers` | `deleted_by` | `varchar(100)` | `customers` | `deleted_by` | `varchar(100)` | `NULL` | `NULL` | — | — | **VERIFIED** |
| `customers` | `deletion_reason` | `text` | `customers` | `deletion_reason` | `text` | `NULL` | `NULL` | — | — | **VERIFIED** |
| `customers` | `name_hi` | `varchar(150)` | `customers` | `name_hi` | `varchar(150)` | `NULLIF(TRIM(name_hi), '')` | `NULL` | Max len 20 <= 150 | — | **VERIFIED** |
| `customers` | `address_hi` | `text` | `customers` | `address_hi` | `text` | `NULLIF(TRIM(address_hi), '')` | `NULL` | — | — | **VERIFIED** |
| `customers` | `secondary_address_hi` | `text` | `customers` | `secondary_address_hi` | `text` | `NULLIF(TRIM(secondary_address_hi), '')` | `NULL` | — | — | **VERIFIED** |
| `customers` | `is_lead` | `bool` | `customers` | `is_lead` | `bool` | Preserve (`false` for 52, `true` for 8; do not convert leads) | NOT NULL | — | — | **VERIFIED (D-MIG-01)** |
| `customers` | `lead_status` | `varchar(30)` | `customers` | `lead_status` | `varchar(30)` | Preserve (`'open'`) | NOT NULL | — | — | **VERIFIED** |
| `customers` | `lead_notes` | `text` | `customers` | `lead_notes` | `text` | Preserve verbatim | `NULL` | — | — | **VERIFIED** |
| `customers` | `interested_service` | `varchar(50)` | `customers` | `interested_service` | `varchar(50)` | Preserve verbatim | `NULL` | — | — | **VERIFIED** |
| `customers` | `car_make` | `varchar(100)` | `customers` | `car_make` | `varchar(100)` | Preserve verbatim (needed for 1 customer w/o `vehicles` row) | `NULL` | — | — | **VERIFIED** |
| `customers` | `car_color` | `varchar(50)` | `customers` | `car_color` | `varchar(50)` | Preserve verbatim | `NULL` | — | — | **VERIFIED** |
| `customers` | `preferred_seater_type` | `varchar(20)` | `customers` | `preferred_seater_type` | `varchar(20)` | Preserve (0 populated) | `NULL` | — | — | **VERIFIED** |
| `customers` | `panel_count` | `int4` | `customers` | `panel_count` | `int4` | Preserve (0 populated) | `NULL` | — | — | **VERIFIED** |
| `customers` | `lead_stage` | `varchar(40)` | `customers` | `lead_stage` | `varchar(40)` | Preserve verbatim | `NULL` | — | — | **VERIFIED** |
| `customers` | `lead_source` | `varchar(60)` | `customers` | `lead_source` | `varchar(60)` | Preserve verbatim | `NULL` | — | — | **VERIFIED** |
| `customers` | `business_unit_id` | `uuid` | `customers` | `business_unit_id` | `uuid` | Map Source BU (`820ad6c1-...` or `NULL`) -> Target `VNS` BU (`7b3aec58-f907-4086-8a48-9d8f8e8e9ec3`) | Populate Target BU | Must exist in Target `business_units` | `FK -> business_units(id)` | **NEEDS TRANSFORMATION** |
| `customers` | `city_id` | `uuid` | `customers` | `city_id` | `uuid` | Map Source City (`5bca8acc-...` or `NULL`) -> Target `VNS` City (`9c147d82-66fd-40b0-bf5a-9a87d7d3a835`) | Populate Target City | Must exist in Target `cities` | `FK -> cities(id)` | **NEEDS TRANSFORMATION** |
| `customers` | `zone_id` | `uuid` | `customers` | `zone_id` | `uuid` | `NULL` (0 populated in Source; 0 zones in Target) | `NULL` | — | `FK -> zones(id)` | **VERIFIED** |
| `customers` | `merged_into_customer_id` | `uuid` | *(none)* | *(none)* | — | Not present in Target (0 populated in Source) | — | — | — | **UNSUPPORTED** |
| `customers` | `merged_at` | `timestamptz` | `customers` | `merged_at` | `timestamptz` | `NULL` (0 populated) | `NULL` | — | — | **VERIFIED** |
| `customers` | `merged_by` | `varchar(100)` | `customers` | `merged_by` | `varchar(100)` | `NULL` (0 populated) | `NULL` | — | — | **VERIFIED** |

---

## 3. Table 2: `public.service_locations` -> `public.service_locations`

**Scope Filter:** `WHERE deleted_at IS NULL` and parent customer is in migration scope (60 active rows; excludes 12 soft-deleted rows).

| Source Table | Source Column | Source Type | Target Table | Target Column | Target Type | Transformation | Null Handling | Validation | Relationship / Constraint | Status |
|---|---|---|---|---|---|---|---|---|---|---|
| `service_locations` | `id` | `uuid` | `service_locations` | `id` | `uuid` | Preserve UUID (0 collisions) | NOT NULL | Unique PK | `PRIMARY KEY (id)` | **VERIFIED** |
| `service_locations` | `customer_id` | `uuid` | `service_locations` | `customer_id` | `uuid` | Preserve `customer_id` | NOT NULL | Must exist in Target `customers` | `FK -> customers(id)` | **VERIFIED** |
| `service_locations` | `address_type` | `varchar(20)` | `service_locations` | `address_type` | `varchar(30)` | Preserve `'primary'` / `'secondary'` | NOT NULL | Non-empty | — | **VERIFIED** |
| `service_locations` | `address_text` | `text` | `service_locations` | `address_text` | `text` | `TRIM(address_text)` (max len 110) | NOT NULL | Non-empty | — | **VERIFIED** |
| `service_locations` | `address_text` | `text` | `service_locations` | `legacy_address_text` | `text` | Copy `TRIM(address_text)` per Migration 083 convention | `NULL` if empty | Preserves unparsed legacy address | — | **NEEDS TRANSFORMATION** |
| *(derived)* | — | — | `service_locations` | `needs_address_review` | `bool` | Set `TRUE` per Migration 083 (since structured V1 fields are `NULL`; never fabricate structured fields) | NOT NULL | Boolean | — | **NEEDS TRANSFORMATION** |
| *(derived)* | — | — | `service_locations` | `location_source` | `varchar(30)` | Set `'imported'` if `latitude IS NOT NULL AND longitude IS NOT NULL`, else `NULL` (per Migration 084) | `NULL` | `chk_service_locations_source` | — | **NEEDS TRANSFORMATION** |
| `service_locations` | `google_maps_url` | `text` | `service_locations` | `google_maps_url` | `text` | `NULLIF(TRIM(google_maps_url), '')` | `NULL` | — | — | **VERIFIED** |
| `service_locations` | `latitude` | `numeric` | `service_locations` | `latitude` | `numeric` | Preserve if both lat & lng non-null; else both `NULL` | `NULL` | `chk_service_locations_lat_range` (`[-90, 90]`) | `chk_service_locations_coords_pair` | **VERIFIED** |
| `service_locations` | `longitude` | `numeric` | `service_locations` | `longitude` | `numeric` | Preserve if both lat & lng non-null; else both `NULL` | `NULL` | `chk_service_locations_lng_range` (`[-180, 180]`) | `chk_service_locations_coords_pair` | **VERIFIED** |
| `service_locations` | `parking_details` | `varchar(255)` | `service_locations` | `parking_details` | `varchar(255)` | `NULLIF(TRIM(parking_details), '')` | `NULL` | — | — | **VERIFIED** |
| `service_locations` | `photo_url` | `text` | `service_locations` | `photo_url` | `text` | Preserve | `NULL` | — | — | **VERIFIED** |
| `service_locations` | `photo_storage_key` | `varchar(255)` | `service_locations` | `photo_storage_key` | `varchar(255)` | Preserve | `NULL` | — | — | **VERIFIED** |
| `service_locations` | `is_primary` | `bool` | `service_locations` | `is_primary` | `bool` | Preserve (0 multi-primary conflicts) | NOT NULL | `uq_locations_one_primary` | — | **VERIFIED** |
| `service_locations` | `is_active` | `bool` | `service_locations` | `is_active` | `bool` | Preserve (`true`) | NOT NULL | — | — | **VERIFIED** |
| `service_locations` | `created_at` | `timestamptz` | `service_locations` | `created_at` | `timestamptz` | Preserve | NOT NULL | — | — | **VERIFIED** |
| `service_locations` | `updated_at` | `timestamptz` | `service_locations` | `updated_at` | `timestamptz` | Preserve | NOT NULL | — | — | **VERIFIED** |
| `service_locations` | `deleted_at` | `timestamptz` | `service_locations` | `deleted_at` | `timestamptz` | `NULL` (soft-deleted excluded) | `NULL` | — | — | **VERIFIED** |
| `service_locations` | `address_text_hi` | `text` | `service_locations` | `address_text_hi` | `text` | `NULLIF(TRIM(address_text_hi), '')` | `NULL` | — | — | **VERIFIED** |
| `service_locations` | `location_name` | `varchar(120)` | `service_locations` | `location_name` | `varchar(120)` | `NULLIF(TRIM(location_name), '')` | `NULL` | — | — | **VERIFIED** |
| `service_locations` | `label` | `varchar(60)` | `service_locations` | `label` | `varchar(60)` | Preserve (`'Home'`) | NOT NULL | — | — | **VERIFIED** |
| `service_locations` | `city_id` | `uuid` | `service_locations` | `city_id` | `uuid` | Map to Target `VNS` City (`9c147d82-66fd-40b0-bf5a-9a87d7d3a835`) | Populate Target City | Must exist in Target `cities` | `FK -> cities(id)` | **NEEDS TRANSFORMATION** |
| `service_locations` | `zone_id` | `uuid` | `service_locations` | `zone_id` | `uuid` | `NULL` | `NULL` | — | `FK -> zones(id)` | **VERIFIED** |
| *(new in Target)* | — | — | `service_locations` | `house_unit_details`, `locality`, `building_society`, `street_road`, `landmark`, `gate_entry_instructions`, `address_notes`, `onsite_contact_name`, `onsite_contact_mobile`, `location_verified_at` | various | Leave `NULL` (do not invent structured components from free-text `address_text`) | `NULL` | — | — | **VERIFIED** |

---

## 4. Table 3: `public.vehicles` -> `public.vehicles`

**Scope Filter:** `WHERE deleted_at IS NULL` and parent customer is in migration scope (59 active rows; excludes 1 soft-deleted vehicle).

| Source Table | Source Column | Source Type | Target Table | Target Column | Target Type | Transformation | Null Handling | Validation | Relationship / Constraint | Status |
|---|---|---|---|---|---|---|---|---|---|---|
| `vehicles` | `id` | `uuid` | `vehicles` | `id` | `uuid` | Preserve UUID (0 collisions) | NOT NULL | Unique PK | `PRIMARY KEY (id)` | **VERIFIED** |
| `vehicles` | `customer_id` | `uuid` | `vehicles` | `customer_id` | `uuid` | Preserve `customer_id` | NOT NULL | Must exist in Target `customers` | `FK -> customers(id)` | **VERIFIED** |
| `vehicles` | `default_location_id` | `uuid` | `vehicles` | `default_location_id` | `uuid` | **Remap if NULL or pointing to soft-deleted location:** `COALESCE(active_loc_id, active_default_loc_id, customer_active_primary_loc_id)` (resolves all 19 anomalies) | `NULL` only if customer has 0 active locs | Must exist in Target `service_locations` for same `customer_id` | `fk_veh_location_same_customer` | **NEEDS TRANSFORMATION** |
| `vehicles` | `location_id` | `uuid` | `vehicles` | `location_id` | `uuid` | **Remap if pointing to soft-deleted location:** `COALESCE(active_loc_id, customer_active_primary_loc_id)` (resolves 6 soft-deleted refs) | `NULL` only if customer has 0 active locs | Must exist in Target `service_locations` | — | **NEEDS TRANSFORMATION** |
| `vehicles` | `registration_no` | `varchar(20)` | `vehicles` | `registration_no` | `varchar(20)` | `UPPER(TRIM(registration_no))` (max len 13, 0 duplicates) | NOT NULL | `chk_vehicles_reg_nonempty`, `uq_vehicles_cust_reg` | `uq_vehicles_cust_reg` | **NEEDS TRANSFORMATION** |
| `vehicles` | `brand_or_model` | `varchar(100)` | `vehicles` | `brand_or_model` | `varchar(100)` | `NULLIF(TRIM(brand_or_model), '')` | `NULL` | — | — | **VERIFIED** |
| `vehicles` | `vehicle_type` | `varchar(30)` | `vehicles` | `vehicle_type` | `varchar(30)` | Preserve (`'Car'`) | NOT NULL | — | — | **VERIFIED** |
| `vehicles` | `car_make` | `varchar(100)` | `vehicles` | `car_make` | `varchar(100)` | `NULLIF(TRIM(car_make), '')` | `NULL` | — | — | **VERIFIED** |
| `vehicles` | `car_model` | `varchar(100)` | `vehicles` | `car_model` | `varchar(100)` | `NULLIF(TRIM(car_model), '')` | `NULL` | — | — | **VERIFIED** |
| `vehicles` | `car_color` | `varchar(50)` | `vehicles` | `car_color` | `varchar(50)` | `NULLIF(TRIM(car_color), '')` | `NULL` | — | — | **VERIFIED** |
| `vehicles` | `seater_type` | `varchar(20)` | `vehicles` | `seater_type` | `varchar(20)` | Preserve (`'5_seater'` / `'5_plus_seater'`) | `NULL` | — | — | **VERIFIED** |
| `vehicles` | `photo_url` | `text` | `vehicles` | `photo_url` | `text` | Preserve Cloudinary URLs (16 rows) | `NULL` | — | — | **VERIFIED** |
| `vehicles` | `photo_storage_key` | `varchar(255)` | `vehicles` | `photo_storage_key` | `varchar(255)` | Preserve | `NULL` | — | — | **VERIFIED** |
| `vehicles` | `is_active` | `bool` | `vehicles` | `is_active` | `bool` | Preserve (`true`) | NOT NULL | — | — | **VERIFIED** |
| `vehicles` | `created_at` | `timestamptz` | `vehicles` | `created_at` | `timestamptz` | Preserve | NOT NULL | — | — | **VERIFIED** |
| `vehicles` | `updated_at` | `timestamptz` | `vehicles` | `updated_at` | `timestamptz` | Preserve | NOT NULL | — | — | **VERIFIED** |
| `vehicles` | `deleted_at` | `timestamptz` | `vehicles` | `deleted_at` | `timestamptz` | `NULL` | `NULL` | — | — | **VERIFIED** |

---

## 5. Table 4: `public.solar_installations` -> `public.solar_installations`

**Scope Filter:** `WHERE deleted_at IS NULL` and parent customer is in migration scope (5 active rows).

| Source Table | Source Column | Source Type | Target Table | Target Column | Target Type | Transformation | Null Handling | Validation | Relationship / Constraint | Status |
|---|---|---|---|---|---|---|---|---|---|---|
| `solar_installations` | `id` | `uuid` | `solar_installations` | `id` | `uuid` | Preserve UUID (0 collisions) | NOT NULL | Unique PK | `PRIMARY KEY (id)` | **VERIFIED** |
| `solar_installations` | `customer_id` | `uuid` | `solar_installations` | `customer_id` | `uuid` | Preserve `customer_id` | NOT NULL | Must exist in Target `customers` | `FK -> customers(id)` | **VERIFIED** |
| `solar_installations` | `location_id` | `uuid` | `solar_installations` | `location_id` | `uuid` | Preserve `location_id` (all 5 active & same customer) | NOT NULL | Must exist in Target `service_locations` | `fk_solar_location_customer` | **VERIFIED** |
| `solar_installations` | `panel_count` | `int4` | `solar_installations` | `panel_count` | `int4` | Preserve | NOT NULL | `> 0` | `chk_solar_panel_positive` | **VERIFIED** |
| `solar_installations` | `kw_load` | `numeric` | `solar_installations` | `kw_load` | `numeric` | Preserve | `NULL` | `IS NULL OR > 0` | `solar_installations_kw_load_check` | **VERIFIED** |
| `solar_installations` | `notes` | `text` | `solar_installations` | `notes` | `text` | Preserve | `NULL` | — | — | **VERIFIED** |
| `solar_installations` | `site_label` | `varchar(120)` | `solar_installations` | `site_label` | `varchar(120)` | Preserve | `NULL` | — | — | **VERIFIED** |
| `solar_installations` | `business_unit_id` | `uuid` | `solar_installations` | `business_unit_id` | `uuid` | Map to Target `VNS` BU (`7b3aec58-f907-4086-8a48-9d8f8e8e9ec3`) | Populate Target BU | Must exist in Target `business_units` | `FK -> business_units(id)` | **NEEDS TRANSFORMATION** |
| `solar_installations` | `city_id` | `uuid` | `solar_installations` | `city_id` | `uuid` | Map to Target `VNS` City (`9c147d82-66fd-40b0-bf5a-9a87d7d3a835`) | Populate Target City | Must exist in Target `cities` | `FK -> cities(id)` | **NEEDS TRANSFORMATION** |
| `solar_installations` | `zone_id` | `uuid` | `solar_installations` | `zone_id` | `uuid` | `NULL` | `NULL` | — | `FK -> zones(id)` | **VERIFIED** |
| `solar_installations` | `is_active`, `created_at`, `updated_at`, `deleted_at` | various | `solar_installations` | `is_active`, `created_at`, `updated_at`, `deleted_at` | various | Preserve (`deleted_at = NULL`) | NOT NULL / `NULL` | — | — | **VERIFIED** |
