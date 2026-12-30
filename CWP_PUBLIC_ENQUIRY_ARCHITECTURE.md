# CWP Public Service Enquiry — Architecture & API Specification

**Date:** 2026-12-30  
**Target Environment:** Development verified on DB-DEV (`ep-weathered-frost-bi6gwflo`).

## Architecture Overview

1. **Standalone Public Frontend (`/book`, `/lead`)**
   - `public/book.html` — dedicated mobile-first single-page enquiry form (no modal overlay, no close button, no nested scrolling).
   - `public/css/book.css` — uses `public/css/m3-tokens.css` (CWP Aura / M3 tokens). Single-column natural scroll on mobile; balanced two-column sticky-intro layout on desktop (`>= 960px`).
   - `public/js/book.js` — accessible ARIA combobox city autocomplete, conditional Car/Solar/Both fields, lazy-loaded Google Maps pin picker with city-mismatch confirmation, dynamic Coming Soon toast, idempotent retry handling, and dedicated success view.

2. **Indian City Directory (`data/indianCities.js`, `services/indianCityDirectoryService.js`)**
   - 230+ cities across all 28 Indian States and 8 Union Territories.
   - Canonical `cityId`, `name`, `state`, `stateCode`, approximate coordinates, ranking tier, and searchable aliases (e.g. `Banaras`/`Kashi`/`Varnasi` → Varanasi, `Prayag`/`Allahabad` → Prayagraj, `Bombay` → Mumbai, `Bangalore` → Bengaluru, `Gurgaon` → Gurugram).
   - Bounded Levenshtein typo tolerance, minimum 3 characters, returns top 8 ranked results.
   - License/Provenance: Original curated compilation of public Indian administrative geography (zero external proprietary dependency).

3. **Configurable Service Coverage (`services/publicCoverageService.js`)**
   - Stored in `public.app_settings` key `public_service_coverage_v1`.
   - Decoupled from the city directory; supports per-city, per-service (`car`, `solar`) enablement.
   - Default seed: `in-up-varanasi` (`car: true, solar: true`).
   - Status classification: `operational`, `partial`, `expansion_interest`, `unknown`.

4. **Database Migration (`migrations/115_public_enquiry_and_coverage.sql`)**
   - Additive columns on `public.customers`: `enquiry_city_id`, `enquiry_city_name`, `enquiry_state_name`, `city_confirmed_by_user`, `service_coverage_status`, `enquiry_source_channel`, `campaign_attribution`, `solar_kw_load`, `last_enquiry_ref`.
   - Additive columns on `public.service_locations`: `city_canonical_id`, `city_name`, `state_name`, `location_accuracy_m`.
   - Additive table `public.public_enquiry_submissions` for idempotency keys, repeat enquiries without overwriting verified customer records, expansion demand analytics, and optional WhatsApp click timestamps.

## API Contract (`/api/v1/public-enquiry/*`)

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/config` | Public | Branding logo URLs, contact phone, default city, Maps key flag, Turnstile site key / non-prod dev challenge token |
| `GET` | `/cities?q=...` | Public (RL 60/min) | City autocomplete (min 3 chars, top 8 with coverage summary) |
| `GET` | `/localities?cityId=...&q=...` | Public (RL 60/min) | Returns active CWP locality master only for operational default city |
| `GET` | `/geocode?q=...` | Public (RL 30/min) | Server-side Google Maps Geocoding proxy |
| `GET` | `/reverse-geocode?lat=...&lng=...` | Public (RL 30/min) | Server-side reverse geocoding with canonical city resolution |
| `POST` | `/submit` | Public (Hardened) | Validates 3 mandatory fields + optional fields, checks honeypot/rate-limit/Turnstile, persists transactionally via `pg_advisory_xact_lock`, returns safe enquiry reference & optional WhatsApp URL (no GPS/full address) |
| `POST` | `/whatsapp-click` | Public (RL 20/min) | Records optional WhatsApp button click timestamp |
| `GET` | `/admin/coverage` | Admin (`org.read`) | Reads service coverage configuration |
| `PUT` | `/admin/coverage` | Super Admin + CSRF | Updates city-wise & service-category-wise coverage |
| `GET` | `/admin/demand-summary` | Admin (`crm.customers.read`) | City-wise expansion demand summary with date-range filters and deduplicated `unique_prospects` |

Legacy routes `POST /api/leads` and `POST /api/public/book` delegate directly to the same hardened `handlePublicSubmit` handler.

## Security Controls (`services/publicEnquirySecurity.js`)

- **Rate Limiting (PostgreSQL `public.auth_rate_limits`):** 5/IP/min, 20/IP/hr, 3/mobile/hr for submissions; 60/IP/min for autocomplete; 30/IP/min for geocoding.
- **Anti-Bot:** Cloudflare Turnstile server-side verification + SHA-256 nonce replay protection. In production, fails closed (`503 CAPTCHA_NOT_CONFIGURED`) if `TURNSTILE_SITE_KEY` / `TURNSTILE_SECRET_KEY` are unset. In non-production dev/test, requires a short-lived HMAC-signed single-use dev challenge token issued by `/config`.
- **Payload & Input Hardening:** 32 KB strict body cap, `application/json` required, honeypot rejection, control-character stripping, parameterised SQL queries, safe DOM rendering (`textContent`).
- **Privacy & Non-Disclosure:** Never exposes whether a mobile number already exists, never returns internal customer UUIDs, never overwrites verified customer data, and omits GPS coordinates and street addresses from WhatsApp URLs.

## Production Activation Dependencies

Before enabling `/book` in production:
1. Apply `migrations/115_public_enquiry_and_coverage.sql` to production DB (requires separate owner authorization).
2. Set `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY` in Railway production environment variables (required — production fails closed without them).
3. Verify `TRUST_PROXY` / `ALLOWED_ORIGINS` / `GOOGLE_MAPS_API_KEY` referrer restrictions on `cwpdetailers.in`.

## Optional Customer-Reported Lead Source (2026-12-30 Enhancement)

- **No schema migration required** — reuses canonical `public.customers.lead_source` and `public.customers.other_source_name` (Migration `092`).
- Strictly separates:
  - `enquiry_source_channel` (`public_web_book`): actual submission channel.
  - `lead_source` / `other_source_name`: optional customer-reported source (`website`, `facebook`, `instagram`, `google`, `justdial`, `reference`, `other`; defaults to `'website'` when omitted on new lead insert).
  - `campaign_attribution`: UTM / campaign query parameters.
- `otherSourceName` is validated, trimmed, length-capped (`120`), and accepted only when `leadSource === 'other'`.
- Repeat enquiries do not overwrite historical `lead_source` / `other_source_name`.
- Admin Leads displays `Other: <custom text>` in the existing **Source** column.
