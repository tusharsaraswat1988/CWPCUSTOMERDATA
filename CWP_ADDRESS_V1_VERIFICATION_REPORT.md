# CWP — Customer Address Foundation V1: Verification Report

**Date:** 2026-12-23  
**DB-DEV Host Verified:** `ep-weathered-frost-bi6gwflo-pooler.c-5.ap-southeast-1.aws.neon.tech` (`neondb`)

---

## 1. Migration & Build Verification

| Check | Command | Result |
|---|---|---|
| Migration 083 (Unpooled DB-DEV) | `node migrations/migrate.js` via `DB_DEV_DATABASE_URL_UNPOOLED` | **PASS** (083 applied in 679ms; 50 prior migrations verified) |
| Admin React Build | `npm run build:admin` | **PASS** (2371 modules, built in 2.62s) |
| Staff PWA Typecheck | `npm run typecheck:staff` | **PASS** (0 errors) |
| Staff PWA Build | `npm run build:staff` | **PASS** (106 modules, built in 1.94s) |

---

## 2. Automated Backend, Security & Snapshot Suite (`tests/test_address_foundation_v1.js`)

Executed against DB-DEV (`ep-weathered-frost-bi6gwflo-pooler.c-5.ap-southeast-1.aws.neon.tech`):

- **PASS 1 — Validation & PIN-Code Non-Requirement:** Empty/whitespace `label`, `addressType`, `houseUnitDetails`, and `locality` rejected; 4 mandatory fields without PIN code or optional fields saved cleanly.
- **PASS 2 — Multiple Addresses:** Created customer with `Home` (`flat_apartment`) and `Office` (`commercial`) addresses; verified single primary enforcement.
- **PASS 3 — Edit Isolation, Primary Toggle & Duplicate Guard:** Editing `Office` and toggling it to primary preserved `Home` untouched, maintained exactly 1 primary address, rejected whitespace updates (`400`), and rejected duplicate active address (`409`).
- **PASS 4 — Security (RBAC, IDOR & Scope):** Unauthenticated request (`401`), cross-customer location read (`403`), cross-customer location IDOR (`403`), and invalid customer ID (`404`) all enforced.
- **PASS 5 — Locality Suggestions:** `/api/v1/crm/locations/localities` returned entered localities with zero mutations to `public.cities` or `public.zones`.
- **PASS 6 — Booking/Job Snapshots & Completed Job Immutability:** Created booking + completed service job with `address_snapshot`; edited customer's `service_locations` row afterwards and verified `serviceJobs.findById` still returned the original frozen doorstep address.
- **PASS 7 — Legacy Address Compatibility:** Confirmed all 53 existing DB-DEV `service_locations` rows preserved with `needs_address_review = TRUE` and `legacy_address_text` intact.

---

## 3. Core Regression Suite (`npm test`)

- **Result:** **PASS** (all 10 regression test suites passed, exit code 0).
- Note: `tests/test_customer_crud_pg_rbac.js` could not run in this environment because it targets a local `127.0.0.1:5432` PostgreSQL instance (`ECONNREFUSED`) rather than DB-DEV.

---

## 4. Browser E2E Verification (`tests/test_address_ui_browser_e2e.js` in Chromium)

Executed against local server (`http://127.0.0.1:5998`) connected to DB-DEV:

- **PASS E2E 1:** Admin Portal login on desktop (`1280x800`).
- **PASS E2E 2:** All 4 Address Types (`House`, `Flat / Apartment`, `Commercial`, `Other`) dynamically updated unit field labels & placeholders.
- **PASS E2E 3:** Created customer via UI with `Home` (`Flat / Apartment`, optional Landmark) + `Office` (`Commercial`) addresses with no PIN code (`HTTP 201`).
- **PASS E2E 4:** Verified zero horizontal overflow on mobile (`390x844`) for both Admin Portal (`/admin/customers`, including the Map Picker dialog) and Staff PWA (`/staff`).
- **PASS E2E 5:** Zero unexpected console or page errors.

---

## 5. Map & Exact Location Picker Verification (`tests/test_address_map_picker_v1.js` + Chromium)

- **Migration 084 (`ep-weathered-frost-bi6gwflo.c-5.ap-southeast-1.aws.neon.tech`):** Applied cleanly in 575ms.
- **Backend/API Suite (`tests/test_address_map_picker_v1.js`):**
  - **PASS 1:** URL parsing (`@lat,lng`, `?q=`), shortened URL detection (`maps.app.goo.gl`), invalid URL rejection, paired lat/lng + range checks (`-90..90`, `-180..180`), and canonical URL auto-generation.
  - **PASS 2:** Live Google Maps Geocoding API (`GET /api/v1/crm/locations/geocode?q=Lanka,Varanasi`) returned `status: OK` with real coordinates.
  - **PASS 3:** DB persistence of `manual_pin` (`location_source`, `location_verified_at`, canonical URL) alongside a no-pin address.
  - **PASS 4:** Unauthorized `geocode` / `map-config` rejected with `401`.
- **Browser UI & Screenshots:**
  - Verified live Google Maps JS SDK rendering (tiles, draggable marker, Map/Satellite toggle), shortened URL warning, URL -> preview sync, Search -> Confirm -> canonical URL auto-populate, URL/pin mismatch prompt, and address-changed pin review prompt.
  - Screenshots captured:
    - `C:/Users/ishit/.gemini/antigravity/brain/3cd2fb28-7a7b-4a8d-a08a-2253d2760872/screenshots/desktop_map_picker_dialog.png`
    - `C:/Users/ishit/.gemini/antigravity/brain/3cd2fb28-7a7b-4a8d-a08a-2253d2760872/screenshots/desktop_address_map_preview.png`
    - `C:/Users/ishit/.gemini/antigravity/brain/3cd2fb28-7a7b-4a8d-a08a-2253d2760872/screenshots/mobile_map_picker_dialog.png`
