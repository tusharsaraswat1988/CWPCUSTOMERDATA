# CWP — Customer Address Foundation V1: Forensic Audit

**Date:** 2026-12-23  
**Scope:** Customer Address Foundation V1 (DB-DEV + Canonical Node.js + React 19 Admin & Staff Portals)  
**DB-DEV Host Verified:** `ep-weathered-frost-bi6gwflo-pooler.c-5.ap-southeast-1.aws.neon.tech` (`neondb`)  
**Production Status:** Untouched / Offline (`.env.prod.env` not accessed)

---

## 1. Executive Summary

The repository already has a canonical multi-location table (`public.service_locations`) with `1:N` customer ownership, partial unique primary enforcement (`uq_locations_one_primary`), and composite foreign keys (`(id, customer_id)`) referenced by `bookings`, `service_jobs`, `vehicles`, and `solar_installations`. Therefore, **no new parallel address table is needed** — `public.service_locations` should be extended cleanly.

However, the current implementation stores addresses as an unstructured one-line `address_text` string, conflates address identity (`Home`, `Office`) with property type (`Apartment`, `primary`, `secondary`), lacks mandatory structured fields (`house_unit_details`, `locality`), lacks historical address snapshots on `bookings`, `service_jobs`, and `dcc_daily_jobs`, and exposes only `address_text` + `parking_details` to the Staff PWA.

---

## 2. Audit Findings (1–8)

### 2.1 Canonical Existing Address Entity & Fields
- **Table:** `public.service_locations` (`migrations/000_baseline.sql`, `migrations/050_phase2_platform_foundation.sql`, `migrations/076_canonical_v2_reconciliation.sql`)
- **Repository:** `db/repositories/serviceLocationsRepo.js`
- **Existing Columns:**
  - `id` (UUID PK), `customer_id` (UUID NOT NULL FK -> `customers.id`)
  - `label` (VARCHAR(60) NOT NULL DEFAULT `'Home'`)
  - `location_name` (VARCHAR(120) NULL)
  - `address_type` (VARCHAR(20) NOT NULL DEFAULT `'primary'`)
  - `address_text` (TEXT NOT NULL)
  - `address_text_hi` (TEXT NULL)
  - `google_maps_url` (TEXT NULL), `latitude` (NUMERIC(10,7)), `longitude` (NUMERIC(10,7))
  - `parking_details` (VARCHAR(255) NULL)
  - `photo_url` (TEXT NULL), `photo_storage_key` (VARCHAR(255) NULL)
  - `city_id` (UUID NULL FK -> `cities.id`), `zone_id` (UUID NULL FK -> `zones.id`)
  - `is_primary` (BOOLEAN NOT NULL DEFAULT TRUE), `is_active` (BOOLEAN NOT NULL DEFAULT TRUE)
  - `created_at`, `updated_at`, `deleted_at`
- **Existing Constraints & Indexes:**
  - `uq_locations_id_customer`: `UNIQUE (id, customer_id)`
  - `uq_locations_one_primary`: `CREATE UNIQUE INDEX ... ON public.service_locations (customer_id) WHERE is_primary = TRUE AND deleted_at IS NULL`
- **DB-DEV Live State (Aggregates Only):**
  - `customers`: 74 active rows
  - `service_locations`: 53 active rows (`address_type='primary', label='Home'`: 32; `address_type='home', label='Home'`: 9; `address_type='primary', label='WF Site'`: 6; `address_type='primary', label='Conc Site'`: 6)
  - `bookings`: 0 rows; `service_jobs`: 0 rows

### 2.2 One-Line String Storage
- Currently, all address details are stored as a single free-text `address_text` string in `service_locations`.
- `customers` table does not store English address text (only legacy `address_hi`, `secondary_address_hi`), and `services/adminService.js` synthesizes `customer.address` and `customer.secondaryAddress` from `service_locations`.

### 2.3 Multiple Address Support
- `service_locations` already supports multiple addresses per customer (`1:N`) and enforces a single primary address via `uq_locations_one_primary` + transactional `setPrimary` / `createLocation` / `updateLocation`.
- `CustomerFormDialog.jsx` (create mode) supports primary + extra locations; `CustomerProfileDrawer.jsx` (Locations tab) supports adding, editing, deleting (when unused by vehicles/solar), and setting primary.
- **Gap:** `CustomerFormDialog.jsx` in edit mode does not manage locations (defers to `CustomerProfileDrawer`).

### 2.4 Booking & Job References vs. Address Snapshots
- `bookings.location_id`, `service_jobs.location_id`, and `dcc_daily_jobs.location_id` all reference `service_locations(id)` via foreign key.
- **Critical Gap:** None of `bookings`, `service_jobs`, or `dcc_daily_jobs` currently store an address snapshot column. Repository queries (`bookingsRepo.js`, `serviceJobsRepo.js`, `dccDailyJobsRepo.js`) `JOIN public.service_locations` at read time. Consequently, editing a customer's `service_locations` row would retroactively alter the displayed address of completed jobs and historical bookings.

### 2.5 Where Address Snapshots Are Required
1. `bookings.address_snapshot` (JSONB) — captured at booking creation and refreshed only if `location_id` is explicitly reassigned on an active booking.
2. `service_jobs.address_snapshot` (JSONB) — captured at job creation/dispatch and preserved immutably once a job reaches `completed`, `verified`, or `cancelled`.
3. `dcc_daily_jobs.address_snapshot` (JSONB) — captured when daily jobs are generated/completed so historical daily clean logs remain immutable.

### 2.6 Conflicting Address Formats Across UI & APIs
- `CustomerFormDialog.jsx` & `CustomerProfileDrawer.jsx` use `LOCATION_LABELS = ['Home', 'Office', 'Apartment', 'Other']` — conflating **Address Identity** (`Home`, `Office`) with **Address Type** (`Apartment`).
- `routes/v1/crmRouter.js` (`POST /api/v1/crm/locations`) requires only `addressText` and defaults `label` to `'Primary'`, ignoring `addressType`, `houseUnitDetails`, and `locality`.
- `services/adminService.js` mixes `label`, `locationName`, and `addressType` (`'primary'`, `'secondary'`, `'home'`, `'office'`, `'site'`, `'other'`).
- `admin-react/src/modules/BookingsPage.jsx` selects `locationId` from `customerAssets.addresses` displaying `${a.label} — ${a.address_text}`.
- `services/staffPortalService.js` and `staff-react/src/modules/JobsPage.jsx` / `TodayPage.jsx` only surface `address` (`address_text`) and `parkingDetails`, omitting identity, address type, structured unit details, locality, landmark, and gate/entry instructions.
- `CustomerFormDialog.jsx`, `CustomerProfileDrawer.jsx`, and `crmRouter.js` do **not** require PIN code (consistent with V1 policy; must remain optional/omitted from required validation).

### 2.7 Duplicate Address Risk
- `service_locations` has no duplicate-submission guard or normalized uniqueness check for identical active addresses under the same customer.
- Rapid double-clicks or repeated `POST /api/v1/crm/locations` calls without `id` can insert duplicate rows.

### 2.8 Legacy Address Handling & Billing / Invoice Impact
- **Legacy `address_text` rows:** 53 existing rows in DB-DEV have one-line `address_text` and `address_type IN ('primary', 'home')` without structured `house_unit_details` or `locality`. Per V1 rules, these must **not** be destructively parsed or guessed; `address_text` must be preserved in `legacy_address_text` / `address_text` and flagged `needs_address_review = TRUE` until reviewed/edited.
- **Billing / Invoice (`billingEngineService.js`, `documentRenderService.js`):** Invoices use `billing_documents.immutable_snapshot.buyerSnapshot` (`buyerGstin`, `buyerLegalName`, `name`, `phone`, `placeOfSupplyStateCode`) and `supplier_gst_registrations.registered_address`. They do **not** read `service_locations`. Thus, service address changes will not corrupt invoices, and future billing-address separation (e.g., `customer_gst_registrations` or dedicated billing address) remains cleanly decoupled.
- **Legacy tests:** `tests/test_separated_address_columns_qa.js` references retired `Index.html` / `public/js/app.js` (non-canonical); `tests/test_multi_location_and_dispatch_qa.js` tests `adminService.saveCustomer` + `serviceLocationsRepo`.

---

## 3. Recommended V1 Architecture (No Parallel System)

1. **Extend `public.service_locations`** via a clean forward migration (`083_customer_address_foundation_v1.sql`) with:
   - `address_type` normalized to controlled property types (`house`, `flat_apartment`, `commercial`, `other`) with controlled lookup/config support, while preserving legacy rows safely.
   - `label` for Address Identity (`Home`, `Office`, `Shop`, `Factory`, or custom label).
   - Mandatory V1 structured fields (enforced in backend/UI for all new/edited structured addresses, nullable at DB column level only for unmigrated legacy rows): `house_unit_details`, `locality`.
   - Optional V1 fields: `building_society`, `street_road`, `landmark`, `gate_entry_instructions`, `address_notes`, `onsite_contact_name`, `onsite_contact_mobile`.
   - Legacy compatibility columns: `legacy_address_text`, `needs_address_review` (BOOLEAN DEFAULT FALSE).
   - Composed `address_text` maintained automatically from structured fields for backward-compatible search/display.
2. **Add `address_snapshot` (JSONB)** to `bookings`, `service_jobs`, and `dcc_daily_jobs` so completed jobs and historical bookings never mutate when a customer edits an address.
3. **Extend `/api/v1/crm/locations` & `/api/v1/crm/customers`** with strict server-side validation, RBAC + BU/City/Zone scope checks, customer ownership checks (IDOR prevention), and duplicate-submit protection.
4. **Upgrade Admin UI (`CustomerAddressForm`, `CustomerFormDialog`, `CustomerProfileDrawer`, `CustomersPage`, `BookingsPage`) & Staff PWA (`JobsPage`, `TodayPage`, `staffPortalService`)** with type-aware guidance, searchable locality suggestions (from existing localities, never auto-creating City/Zone), expandable optional details, and full operational doorstep display.
