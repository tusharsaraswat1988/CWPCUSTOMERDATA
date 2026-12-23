# CWP Legacy Customer Forensic Audit (Phase 1 & Phase 2 Baseline)

**Mode:** READ-ONLY FORENSIC ANALYSIS  
**Source Database:** Legacy CWP Production (`ep-round-glitter-bias6ik4-pooler.c-5.ap-southeast-1.aws.neon.tech`, database `neondb`, PostgreSQL 18.7)  
**Target Database:** New CWP Production (`ep-still-block-bifdmum1-pooler.c-5.ap-southeast-1.aws.neon.tech`, database `neondb`, PostgreSQL 18.7)  
**Audit Date:** 2026-12-23  
**Security Note:** All queries executed inside `BEGIN READ ONLY` transactions. Zero credentials, connection strings, or raw customer PII are included in this report.

---

## Owner Decision Record (Confirmed 2026-12-23)

- **D-MIG-01 (Lead Scope — Option A Approved):** Import all **60** active customers (**52** non-leads + **8** active leads retaining `is_lead = true`), **60** active `service_locations`, **59** active `vehicles`, and **5** active `solar_installations`.
- **D-MIG-02 (Same-Name Pair — Approved for Separate Import):** Import both `CUST_DC_R28_7355705802` and `CUST_DC_R29_9936355269` as separate records, preserving their respective mobile numbers and vehicles, and flag both for post-import manual review.
- **D-MIG-03 (Pre-Migration Snapshot — Mandatory):** Create and verify a Neon pre-migration snapshot / PITR recovery checkpoint on Target (`ep-still-block-bifdmum1`) before any Phase 7 write.

---

## 1. Executive Summary

Both the Legacy Source Database and the New Target Database share the core CWP PostgreSQL entity family (`business_units`, `cities`, `zones`, `customers`, `service_locations`, `vehicles`, `solar_installations`), but they are at **different schema migration levels** and have **different organizational UUIDs and stricter target constraints**:

| Metric / Dimension | Legacy Source (`ep-round-glitter-bias6ik4`) | New Target (`ep-still-block-bifdmum1`) |
|---|---:|---:|
| Applied Migrations (`meta.schema_migrations`) | 75 | 55 |
| `public.business_units` | 1 (`VNS-HQ`, `820ad6c1-...`) | 1 (`VNS`, `7b3aec58-...`) |
| `public.cities` | 1 (`DEFAULT` / Varanasi, `5bca8acc-...`) | 1 (`VNS` / Varanasi, `9c147d82-...`) |
| `public.zones` | 0 | 0 |
| `public.customers` | **62** (60 active, 2 soft-deleted) | **1** (existing seed/test customer) |
| `public.service_locations` | **72** (60 active, 12 soft-deleted) | **1** (belongs to existing target customer) |
| `public.vehicles` | **60** (59 active, 1 soft-deleted) | **0** |
| `public.solar_installations` | **5** (5 active, 0 soft-deleted) | **0** |
| `public.leads` | 0 (unified into `customers.is_lead`) | 0 (table not present or 0 rows) |

### Key Forensic Findings
1. **No Phone/Email/Reg-No Duplicates Among Active Records:** Every active customer has a valid 10-digit Indian mobile number (`^[6-9][0-9]{9}$`), zero duplicate phones, zero emails, and zero duplicate vehicle registration numbers.
2. **One Same-Name + Same-Address Pair:** Two active non-lead customers (`CUST_DC_R28_7355705802` and `CUST_DC_R29_9936355269`) share the exact same normalized name and normalized primary address text, but have **different** 10-digit mobile numbers and **different** vehicle registration numbers. Flagged for owner review (do not auto-merge).
3. **19 Active Vehicles Need Location Remapping:** 10 active vehicles have `default_location_id` pointing to a **soft-deleted** `service_locations` row (6 of which also have `location_id` soft-deleted), and 9 active vehicles have `default_location_id = NULL` with `location_id` populated. All 19 belong to customers who have a valid active primary `service_location` to which they can be safely remapped.
4. **Org/Geo UUID Mismatch:** Source and Target have **different UUIDs** for `business_units` and `cities`, and 59/62 source customers + 72/72 source locations + 5/5 solar installations have `city_id IS NULL` (and `business_unit_id IS NULL`). All migrated records must be mapped to Target's `VNS` Business Unit (`7b3aec58-f907-4086-8a48-9d8f8e8e9ec3`) and `VNS` City (`9c147d82-66fd-40b0-bf5a-9a87d7d3a835`).
5. **Stricter Target Constraints:**
   - Target `uq_customers_phone` enforces uniqueness on `phone WHERE phone IS NOT NULL` (even if `deleted_at IS NOT NULL`).
   - Target `uq_locations_one_primary` enforces at most one active `is_primary = true` location per customer.
   - Target `uq_vehicles_cust_reg` enforces unique `(customer_id, upper(trim(registration_no)))` for active vehicles.
   - Target `service_locations` adds V1 structured address fields (`legacy_address_text`, `needs_address_review`, `location_source`, `house_unit_details`, `locality`, etc.) and coordinate pair/range `CHECK` constraints.

---

## 2. Source Database Schema Overview (Customer & Asset Scope)

### 2.1 Relevant Source Tables & Row Counts

| Table | Total Rows | Active (`deleted_at IS NULL`) | Soft-Deleted (`deleted_at IS NOT NULL`) | Migration Scope |
|---|---:|---:|---:|---|
| `public.business_units` | 1 | 1 | 0 | Map to Target BU (do not overwrite) |
| `public.cities` | 1 | 1 | 0 | Map to Target City (do not overwrite) |
| `public.zones` | 0 | 0 | 0 | Empty |
| `public.customers` | 62 | 60 | 2 | **IN SCOPE** (60 active; 8 are `is_lead = true`) |
| `public.service_locations` | 72 | 60 | 12 | **IN SCOPE** (60 active) |
| `public.vehicles` | 60 | 59 | 1 | **IN SCOPE** (59 active) |
| `public.solar_installations` | 5 | 5 | 0 | **IN SCOPE** (5 active) |
| `public.vehicle_segments` | 2 | 2 | 0 | Reference lookup (`5_seater`, `5_plus_seater`); table absent in Target |
| `public.leads` | 0 | 0 | 0 | Empty |

**Explicitly Excluded Source Tables (Verified NOT Migrated):**
`bookings` (49), `subscriptions` (19), `packages` (8), `package_versions` (8), `package_items` (10), `payments` (2), `payment_allocations` (1), `financial_ledger_entries` (2), `dcc_daily_jobs` (1,048), `service_jobs` (13), `staff` (4), `staff_assignments` (19), `staff_locations` (890), `audit_logs` (168), `auth_sessions` (100), etc.

### 2.2 Source Relationship Diagram

```mermaid
erDiagram
    business_units ||--o{ customers : "business_unit_id (59 NULL)"
    cities ||--o{ customers : "city_id (62 NULL)"
    customers ||--o{ service_locations : "customer_id (1:N)"
    customers ||--o{ vehicles : "customer_id (1:N)"
    service_locations ||--o{ vehicles : "default_location_id / location_id"
    customers ||--o{ solar_installations : "customer_id (1:N)"
    service_locations ||--o{ solar_installations : "location_id (1:N)"
```

---

## 3. Detailed Forensic Data Quality Analysis (Source)

### 3.1 `public.customers` (62 rows)

- **Active vs Deleted:**
  - `active_not_deleted` (`is_active = true AND deleted_at IS NULL`): **60**
  - `inactive_not_deleted` (`is_active = false AND deleted_at IS NULL`): **0**
  - `soft_deleted` (`deleted_at IS NOT NULL`): **2**
    - `CUST_DC_R15_6666666666` (`Daily Clean`, dummy phone `6666666666`, 0 active locations, 0 active vehicles, 0 solar)
    - `LEAD_NOP_PQ1D_3849` (`Leads`, `is_lead = true`, `phone IS NULL`, 0 active locations, 0 active vehicles, 0 solar)
- **Lead vs Non-Lead Breakdown (among 60 active rows):**
  - `is_lead = false`: **52** (`Daily Clean`: 38, `App`: 10, `All Other Work`: 3, `Leads`: 1)
  - `is_lead = true`: **8** (`App`: 5, `Leads`: 3)
    - Of the 8 active leads: 1 owns an active vehicle (`LEAD_482826_3509`), 1 owns an active solar installation (`LEAD_807400_2191`), 4 more have an active `service_location`, and 2 have 0 locations and 0 assets.
  - Note: 4 non-lead active customers (`is_lead = false`) retain `LEAD_*` prefixes in `customer_code` (converted leads).
- **Identity & Contact Completeness (60 active rows):**
  - `name`: 60/60 populated (max length 21 chars).
  - `name_hi`: 59+/60 populated (61/62 total, max length 20 chars).
  - `phone`: 60/60 active customers have valid 10-digit Indian mobile numbers (`^[6-9][0-9]{9}$`). Only 1 row in the entire table has `phone IS NULL` (the soft-deleted lead `LEAD_NOP_PQ1D_3849`).
  - `alt_phone`: 0/62 populated.
  - `email`: 0/62 populated.
  - `notes`: 15/62 populated.
  - `address_hi`: 43/62 populated; `secondary_address_hi`: 3/62 populated.
  - `car_make` (on `customers`): 9/62 populated; `car_color` (on `customers`): 27/62 populated. **1 active customer** has `car_make`/`car_color` on the `customers` row with 0 rows in `vehicles`.
  - `merged_into_customer_id`: 0/62 populated.

### 3.2 `public.service_locations` (72 rows)

- **Active vs Deleted:**
  - `active_not_deleted` (`is_active = true AND deleted_at IS NULL`): **60**
  - `soft_deleted` (`deleted_at IS NOT NULL`): **12**
- **Customer-to-Location Distribution (60 active customers):**
  - 0 active locations: **2** customers (both are active leads: `LEAD_675414_4494`, `LEAD_092353_0866`)
  - 1 active location (`is_primary = true`): **56** customers
  - 2 active locations (1 `is_primary = true`, 1 `is_primary = false`): **2** customers
  - Multi-primary violations: **0** (58 active `is_primary = true` locations across 58 customers)
- **Address & Geo Quality:**
  - `address_text`: 0 empty (max length 110 chars). 2 rows contain a 6-digit Indian PIN code inside `address_text`.
  - `address_text_hi`: 62/72 populated.
  - `location_name`: 47/72 populated (max length 20 chars).
  - `google_maps_url`: 54/72 populated.
  - `latitude` / `longitude`: 1/72 populated; 0 partial coordinate violations; 0 out-of-range coordinates.
  - `parking_details`: 1/72 populated (max length 27 chars).
  - `city_id`: 72/72 `NULL`; `zone_id`: 0/72 populated.
  - `address_type` / `label` (active rows): 58 `('primary', 'Home', is_primary=true)` and 2 `('secondary', 'Home', is_primary=false)`.
- **Orphan Check:** 0 active `service_locations` point to soft-deleted or missing customers.

### 3.3 `public.vehicles` (60 rows)

- **Active vs Deleted:**
  - `active_not_deleted`: **59**
  - `soft_deleted`: **1** (belongs to soft-deleted customer `CUST_DC_R15_6666666666`)
- **Asset & Attribute Completeness:**
  - `registration_no`: 60/60 non-empty (max length 13 chars).
  - `vehicle_type`: 59/59 active are `'Car'`.
  - `seater_type`: 52 `'5_seater'`, 7 `'5_plus_seater'`.
  - `car_make`: 5/60; `car_model`: 18/60; `brand_or_model`: 8/60; `car_color`: 38/60.
  - `photo_url`: 16/59 active vehicles have `https://res.cloudinary.com/...` URLs; `photo_storage_key`: 0/59.
- **Duplicate & Orphan Checks:**
  - Duplicate `(customer_id, upper(trim(registration_no)))`: **0**
  - Duplicate `registration_no` across different customers: **0**
  - Orphan vehicles (missing or soft-deleted customer): **0** among active vehicles.
- **Location FK Anomaly (CRITICAL):**
  - 10 active vehicles have `default_location_id` pointing to a **soft-deleted** `service_locations` row (6 of those also have `location_id` soft-deleted).
  - 9 active vehicles have `default_location_id IS NULL` (while `location_id` points to a valid active location).
  - All 19 belong to customers with a valid active primary `service_locations` row.

### 3.4 `public.solar_installations` (5 rows)

- All **5** rows are active (`is_active = true`, `deleted_at IS NULL`), belonging to 5 distinct active customers (4 non-leads, 1 active lead `LEAD_807400_2191`) and 5 active `service_locations`.
- `panel_count`: All > 0 (values: 8, 8, 14, 17, 17).
- `kw_load`: 1 populated (`8.00`), 4 `NULL`.
- `notes`: 1 populated, 4 `NULL`.
- `business_unit_id` & `city_id`: 5/5 `NULL` in Source.

---

## 4. Target Database Schema Audit (Phase 2)

Inspected directly from `ep-still-block-bifdmum1-pooler.c-5.ap-southeast-1.aws.neon.tech` (`neondb`):

### 4.1 Canonical Entities & Existing Target Data
- **`public.business_units` (1 row):** `id = 7b3aec58-f907-4086-8a48-9d8f8e8e9ec3`, `code = 'VNS'`, `name = 'CWP Detailers and Motors'`, `city = 'Varanasi'`, `state_name = 'Uttar Pradesh'`, `state_code = '09'`.
- **`public.cities` (1 row):** `id = 9c147d82-66fd-40b0-bf5a-9a87d7d3a835`, `code = 'VNS'`, `name = 'Varanasi'`, `business_unit_id = 7b3aec58-...`.
- **`public.customers` (1 existing row):** `id = 57c0ce42-fab9-4edc-b28e-934f8a26f781`, `customer_code = 'CUST_DC_9889960999_9495'` (created `2026-12-23T11:21:09Z`). **Zero phone, UUID, or `customer_code` collision** with any Source customer.
- **`public.service_locations` (1 existing row):** belongs to `57c0ce42-...`, `address_type = 'house'`, `location_source = 'manual_pin'`, `needs_address_review = false`.
- **`public.vehicles` (0 rows)** and **`public.solar_installations` (0 rows)**.
- **`public.vehicle_segments`:** Does **not** exist in Target; `vehicles.seater_type` is an unconstrained `varchar(20)`.

### 4.2 Target Schema Differences & Constraints to Enforce
1. **`public.customers`:**
   - Column `merged_into_customer_id` does **not** exist in Target (present in Source, 0 rows populated).
   - Unique index `uq_customers_phone`: `ON public.customers (phone) WHERE (phone IS NOT NULL)` (applies even to soft-deleted rows).
   - Check constraint `chk_customer_active_deleted`: `(deleted_at IS NULL) OR (is_active = false)`.
2. **`public.service_locations`:**
   - Includes 13 V1 structured address columns absent in Source: `house_unit_details`, `locality`, `building_society`, `street_road`, `landmark`, `gate_entry_instructions`, `address_notes`, `onsite_contact_name`, `onsite_contact_mobile`, `legacy_address_text`, `needs_address_review` (NOT NULL, default `false`), `location_verified_at`, `location_source`.
   - `address_type` is `varchar(30)` (Source is `varchar(20)`).
   - Check constraints: `chk_service_locations_coords_pair`, `chk_service_locations_lat_range`, `chk_service_locations_lng_range`, `chk_service_locations_source` (`NULL` or `'manual_pin' | 'maps_url' | 'current_location' | 'imported'`).
   - Unique index `uq_locations_one_primary`: `ON public.service_locations (customer_id) WHERE (is_primary = true AND deleted_at IS NULL)`.
   - Composite FK target `uq_locations_id_customer`: `(id, customer_id)`.
3. **`public.vehicles`:**
   - Identical 17 columns to Source.
   - New unique index `uq_vehicles_cust_reg`: `ON public.vehicles (customer_id, upper(trim(registration_no))) WHERE (deleted_at IS NULL AND registration_no IS NOT NULL AND trim(registration_no) <> '')`.
   - Composite FK `fk_veh_location_same_customer`: `(default_location_id, customer_id) -> service_locations(id, customer_id)`.
4. **`public.solar_installations`:**
   - Identical 14 columns to Source.
   - Check constraints: `panel_count > 0`, `kw_load IS NULL OR kw_load > 0`.
   - Composite FK `fk_solar_location_customer`: `(location_id, customer_id) -> service_locations(id, customer_id)`.
