# CWP Address V1 — Interactive Map & Exact Location Picker Audit

**Date:** 2026-12-23  
**Scope:** Customer Address V1 — Map Preview, Interactive Location Picker, Coordinate Validation, and Staff Navigation  
**DB-DEV Host Verified:** `ep-weathered-frost-bi6gwflo-pooler.c-5.ap-southeast-1.aws.neon.tech` (`neondb`)

---

## 1. Existing Implementation Audit

### 1.1 Google Maps URL Input & Storage
- **Frontend (`admin-react/src/components/CustomerAddressForm.jsx`):**
  - Renders an optional `Google Maps Link` (`type="url"`) inside the expandable `Additional Address Details (Optional)` section.
  - No map preview, no interactive pin picker, no coordinate preview, and no bidirectional URL <-> coordinate synchronization.
- **Database (`public.service_locations`):**
  - Already has `google_maps_url TEXT NULL`, `latitude NUMERIC(10,7) NULL`, and `longitude NUMERIC(10,7) NULL`.
  - **Missing:** `location_verified_at TIMESTAMPTZ NULL` and `location_source VARCHAR(30) NULL` (`manual_pin`, `maps_url`, `current_location`, `imported`).
  - **Missing DB/Backend validation:** No range check (`latitude` -90..90, `longitude` -180..180) or paired-coordinate check (both supplied together or both null).

### 1.2 Coordinate Parsing & Map URL Generation
- **`services/adminService.js` (`extractCoordinates`):**
  - Parses `@lat,lng`, `?q=lat,lng`, `?ll=lat,lng`, `?query=lat,lng`, `?destination=lat,lng`, and raw `lat, lng` strings.
  - **Gaps:** Only called in `adminService.js`, not in `addressFoundationService.js` or `POST /api/v1/crm/locations`. Does not validate `-90..90` / `-180..180` ranges, does not detect shortened URLs (`maps.app.goo.gl`, `goo.gl/maps`, `share.google`), and does not generate a canonical Google Maps URL from confirmed coordinates.

### 1.3 Map Libraries, API Key, & CSP Configuration
- **Packages (`package.json`):** No third-party map SDK (`leaflet`, `@googlemaps/*`) is installed.
- **Environment (`.env`):** `GOOGLE_MAPS_API_KEY` is present (39-character key) and **verified active** against Google Maps Geocoding API (`GEOCODE_STATUS: OK` for `"Lanka, Varanasi"`).
- **Content Security Policy (`server.js`):** Already allowlists `https://maps.googleapis.com` in `script-src`, `https://maps.googleapis.com`, `https://maps.gstatic.com`, `https://*.ggpht.com`, and `https://*.tile.openstreetmap.org` in `img-src` and `connect-src`.

### 1.4 Current Google Maps URL Lifecycle Assessment
- **Stored directly?** Yes — stored verbatim in `service_locations.google_maps_url`.
- **Parsed into coordinates?** Partially — only in `adminService.js` during `saveCustomer`/`updateCustomer` if `latitude`/`longitude` are omitted; not in `POST /api/v1/crm/locations`.
- **Used only as a navigation URL?** Yes, in `CustomerProfileDrawer` (`Open Map Link`) and Staff PWA (`JobsPage.jsx`).
- **Displayed in staff jobs?** Yes, `JobsPage.jsx` renders a directions icon button if `job.googleMapsUrl` matches `^https?://`. However, `staffPortalService.js` does not expose top-level `latitude`/`longitude` on jobs, so jobs with coordinates but no URL (or vice versa) cannot navigate from coordinates.
- **Validated or transformed by backend?** Only basic string trimming; no URL format validation, no coordinate range validation, and no mismatch detection.

### 1.5 Staff PWA Navigation
- `staff-react/src/modules/JobsPage.jsx` renders a directions button only when `job.googleMapsUrl` is an HTTP(S) URL.
- `serviceJobsRepo.js` and `dccDailyJobsRepo.js` already resolve `address_snapshot` for completed/frozen jobs, though `latitude` and `longitude` in those queries should also resolve from `address_snapshot` when frozen so historical snapshots remain self-contained.

---

## 2. Map Provider Selection & Operational Notes

- **Selected Primary Provider:** **Google Maps JavaScript API** (`https://maps.googleapis.com/maps/api/js`) + backend-proxied **Google Geocoding API** (`GET /api/v1/crm/locations/geocode`).
  - **Rationale:** `GOOGLE_MAPS_API_KEY` is already configured and active with billing/Geocoding enabled, `server.js` CSP already allowlists `maps.googleapis.com` and `maps.gstatic.com`, and Google Maps JS API natively supports **Map/Satellite toggle**, **click-to-place**, **draggable marker**, and **high-accuracy Indian locality/building tiles** without adding npm bloat or relying on rate-limited public OSM tile servers.
  - **Key & Quota Hygiene:** Geocoding requests are proxied server-side so raw Geocoding calls stay controlled and rate-bounded; the Maps JS API key is served via authenticated `/api/v1/crm/locations/map-config` (never hardcoded in source) and should be HTTP-referrer-restricted in Google Cloud Console for production domains.
  - **Graceful Fallback:** When `GOOGLE_MAPS_API_KEY` is unset (e.g., isolated CI/E2E), the UI degrades gracefully with manual coordinate entry and clear status messaging without crashing.
