# CWP — Customer Address Foundation V1: Implementation Report

**Date:** 2026-12-23  
**Scope:** Customer Address Foundation V1 (DB-DEV + Backend APIs + Admin Portal + Staff PWA)  
**DB-DEV Host Used:** `ep-weathered-frost-bi6gwflo-pooler.c-5.ap-southeast-1.aws.neon.tech` (`neondb`)

---

## 1. Data Model Changes (`migrations/083_customer_address_foundation_v1.sql`)

- **Extended `public.service_locations`** (reusing canonical entity; no parallel address table):
  - Widened `address_type` to `VARCHAR(30)`.
  - Added mandatory V1 structured columns (nullable at DB level only for unmigrated legacy rows):
    - `house_unit_details VARCHAR(255)`
    - `locality VARCHAR(160)`
  - Added optional V1 columns:
    - `building_society VARCHAR(160)`
    - `street_road VARCHAR(160)`
    - `landmark VARCHAR(160)`
    - `gate_entry_instructions TEXT`
    - `address_notes TEXT`
    - `onsite_contact_name VARCHAR(120)`
    - `onsite_contact_mobile VARCHAR(20)`
  - Added legacy compatibility columns:
    - `legacy_address_text TEXT`
    - `needs_address_review BOOLEAN NOT NULL DEFAULT FALSE`
  - Added partial index `idx_service_locations_locality` on `LOWER(TRIM(locality))` for fast autocomplete suggestions.
  - Preserved all 53 existing legacy rows in DB-DEV by copying `address_text` to `legacy_address_text` and setting `needs_address_review = TRUE` without fabricating structured fields.
  - **PIN code** is NOT a required column or constraint.
- **Operational Address Snapshots (`address_snapshot JSONB`):**
  - Added `address_snapshot JSONB NULL` to `public.bookings`, `public.service_jobs`, and `public.dcc_daily_jobs`.
  - Backfilled existing rows (if any) from `service_locations`.

---

## 2. Backend & Repository Changes

- **`services/addressFoundationService.js`:**
  - Centralized controlled `ADDRESS_IDENTITIES` (`Home`, `Office`, `Shop`, `Factory`, `Other`) and `ADDRESS_TYPES` (`house`, `flat_apartment`, `commercial`, `other`) with type-aware metadata.
  - `validateStructuredAddress()`: enforces the 4 mandatory V1 fields (`label`, `addressType`, `houseUnitDetails`, `locality`), rejects empty/whitespace-only values, validates optional `onsiteContactMobile`, and never requires PIN code.
  - `composeAddressText()`: composes human-readable `address_text` from structured fields.
  - `buildAddressSnapshot()`: builds immutable JSONB snapshots for bookings/jobs.
  - `formatLocationRecord()`: formats DB rows with structured fields and `needsAddressReview` / `isLegacyAddress` flags.
- **`db/repositories/serviceLocationsRepo.js`:**
  - Added support for all V1 columns on `createLocation` and `updateLocation` (including `addressType` updates).
  - Added `findDuplicateLocation()` (duplicate active address guard) and `listLocalitySuggestions()` (queries distinct entered localities without touching `cities` or `zones`).
- **`routes/v1/crmRouter.js`:**
  - Added `GET /api/v1/crm/locations/config`, `GET /api/v1/crm/locations/localities`, and `GET /api/v1/crm/customers/:id/locations` (with D-17 RBAC + customer self-read / BU-City scope enforcement).
  - Hardened `POST /api/v1/crm/locations` with structured V1 validation, cross-customer IDOR check (`loc.customer_id === cust.id`), primary-only toggle support, duplicate guard (`409 DUPLICATE_LOCATION`), and formatted response.
- **`services/adminService.js`:**
  - Updated `saveCustomer` and customer listing projections (`getAllCustomers` / `listCustomersPaginated`) to validate and persist structured V1 fields while keeping legacy one-line fallback compatibility.
- **`db/repositories/bookingsRepo.js`, `serviceJobsRepo.js`, `dccDailyJobsRepo.js`:**
  - Capture `address_snapshot` on `createBooking`, `createJob`, and `ensureDailyJobs`.
  - Serve frozen `address_snapshot` fields on completed/verified/cancelled jobs so customer address edits never mutate historical records.
- **`services/staffPortalService.js`:**
  - Exposed structured operational address fields (`locationLabel`, `addressType`, `addressTypeLabel`, `houseUnitDetails`, `buildingSociety`, `streetRoad`, `locality`, `landmark`, `gateEntryInstructions`, `addressNotes`, `onsiteContactName`, `onsiteContactMobile`) to Staff PWA.

---

## 3. Frontend Changes (Admin Portal & Staff PWA)

- **`admin-react/src/components/CustomerAddressForm.jsx`:**
  - Reusable, mobile-responsive, accessible V1 address form with segmented Address Identity pills (`Home`, `Office`, `Shop`, `Factory`, `Other` + custom label), 4 controlled Address Types with dynamic unit labels/placeholders/helper text, searchable Locality input (`<datalist>` backed by `/api/v1/crm/locations/localities`), expandable `<details>` section for optional details, and legacy review banner.
- **`admin-react/src/modules/CustomerFormDialog.jsx` & `CustomerProfileDrawer.jsx`:**
  - Integrated `CustomerAddressForm` for creating/editing primary & multiple addresses and displaying structured multi-line addresses (`Home · Flat / Apartment`, unit details, building/street/locality, landmark, entry/parking, on-site contact, legacy review badge).
- **`admin-react/src/modules/BookingsPage.jsx`:**
  - Updated Service Location dropdown labels to show identity, address type, unit details, and locality.
- **`staff-react/src/modules/JobsPage.jsx` & `TodayPage.jsx`:**
  - Upgraded job cards and next-stop cards to render full operational doorstep details (identity, type, unit, area, landmark, gate/entry instructions, parking, on-site contact).
  - Updated Staff navigation (`resolveStaffNavUrl`) to navigate using confirmed `latitude`/`longitude` coordinates first, falling back to validated `googleMapsUrl`, and hiding the button when neither is present.

---

## 4. Interactive Map & Exact Location Picker (`migrations/084_address_v1_map_location.sql`, `AddressMapPicker.jsx`)

- **Schema (`084_address_v1_map_location.sql`):** Added `location_verified_at` (`TIMESTAMPTZ`), `location_source` (`manual_pin | maps_url | current_location | imported`), and DB `CHECK` constraints enforcing paired lat/lng and valid ranges (`-90..90`, `-180..180`).
- **Backend (`addressFoundationService.js`, `crmRouter.js`, `serviceLocationsRepo.js`, `serviceJobsRepo.js`, `dccDailyJobsRepo.js`, `staffPortalService.js`):**
  - Added `parseGoogleMapsUrl`, `buildCanonicalMapsUrl`, and `isValidCoordinatePair`.
  - Added `GET /api/v1/crm/locations/map-config` and server-proxied `GET /api/v1/crm/locations/geocode`.
  - Resolved `latitude` and `longitude` from `address_snapshot` on frozen jobs and exposed them to Staff PWA.
- **UI (`admin-react/src/components/AddressMapPicker.jsx`, `CustomerAddressForm.jsx`):**
  - Retained `Google Maps Link` input alongside a compact `AddressMapPreview` card and `Select Exact Location` action.
  - Built responsive `AddressMapPickerDialog` with Google Maps JS API, search bar, `My Location`, Map/Satellite toggle, click-to-place & draggable marker, and lat/lng preview.
  - Implemented bidirectional sync (URL -> Map, Map -> Canonical URL, shortened URL notice, URL/pin mismatch warning, and address-text-changed pin review prompt).
