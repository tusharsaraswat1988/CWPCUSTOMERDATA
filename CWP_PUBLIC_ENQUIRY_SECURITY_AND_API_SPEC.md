# CWP Public Enquiry — Security & API Specification

**Date:** 2026-12-30  
**Scope:** Hardened public endpoints, Cloudflare Turnstile, CSP, rate limiting, idempotency, Google Maps proxy, and privacy controls.

## 1. Content Security Policy (CSP)

Configured in `server.js`:
- `script-src`: `'self' 'unsafe-inline' https://maps.googleapis.com https://challenges.cloudflare.com`
- `connect-src`: `'self' https://res.cloudinary.com https://fonts.googleapis.com https://fonts.gstatic.com https://maps.googleapis.com https://maps.gstatic.com https://challenges.cloudflare.com https://tile.openstreetmap.org https://*.tile.openstreetmap.org`
- `frame-src`: `'self' https://challenges.cloudflare.com`
- `X-Frame-Options`: `DENY` on `/book` and `/lead` responses.

## 2. Cloudflare Turnstile Configuration

- **Client widget (`public/js/book.js`):** renders explicitly with `action: 'public_service_enquiry'` when `TURNSTILE_SITE_KEY` is provided by `GET /api/v1/public-enquiry/config`.
- **Server verification (`services/publicEnquirySecurity.js`):**
  - Verifies token server-side against `https://challenges.cloudflare.com/turnstile/v0/siteverify`.
  - Validates `data.action === 'public_service_enquiry'` (when returned).
  - Validates `data.hostname` against `TURNSTILE_ALLOWED_HOSTNAMES` (or `CUSTOM_DOMAIN` / `RAILWAY_PUBLIC_DOMAIN`).
  - SHA-256 hashes every accepted token and stores it in `public.auth_rate_limits` (`bucket_type = 'public_enq_nonce'`, key prefix `enq_nonce:`) for replay protection.
  - **Fail-closed in production:** when `NODE_ENV=production` and Turnstile keys are missing, returns `503 CAPTCHA_NOT_CONFIGURED`.
  - **Non-production dev mode:** requires a short-lived HMAC-signed single-use challenge token issued by `/config`.

## 3. Rate Limiting & Namespace Isolation

Backed by PostgreSQL `public.auth_rate_limits` (multi-instance safe, no Redis required):
- Dedicated `bucket_type`: `public_enquiry` / `public_enq_nonce`
- Dedicated `bucket_key` prefixes: `enq_sub_ip_m:`, `enq_sub_ip_h:`, `enq_sub_ph_h:`, `enq_autocomplete_ip_m:`, `enq_geocode_ip_m:`, `enq_waclick_ip_m:`, `enq_nonce:`
- **Cannot collide with or lock out Admin/Staff authentication rate limits.**
- Initial limits (configurable via env):
  - Submit: `PUBLIC_ENQ_LIMIT_IP_MIN=5`, `PUBLIC_ENQ_LIMIT_IP_HOUR=20`, `PUBLIC_ENQ_LIMIT_PHONE_HOUR=3`
  - Autocomplete: `PUBLIC_ENQ_LIMIT_AUTOCOMPLETE_MIN=60`
  - Geocoding proxy: `PUBLIC_ENQ_LIMIT_GEOCODE_MIN=30`
  - WhatsApp click log: `PUBLIC_ENQ_LIMIT_WACLICK_MIN=20`

## 4. Idempotency & Concurrency

- Strict `32 KB` body limit and `application/json` content-type enforcement.
- Transactional `pg_advisory_xact_lock(hashtext('cwp_pub_enq:' || phone))` serializes concurrent submissions per normalized mobile number.
- Repeated `idempotencyKey` with matching `(submitted_phone, service_choice)` returns original enquiry with `idempotentReplay: true`.
- Repeated `idempotencyKey` with **mismatched** `(submitted_phone, service_choice)` returns **`409 IDEMPOTENCY_CONFLICT`**.

## 5. Privacy & Non-Disclosure

- Never exposes whether a mobile number exists in CRM.
- Never returns internal customer UUIDs or `duplicateType`.
- Never overwrites verified customer profile records (`is_lead = FALSE`).
- WhatsApp handoff URL includes only customer name, service category, city (if set), and enquiry reference — **never** GPS coordinates or full street address.
- Client IP and user agent are stored only as SHA-256 hashes in `public.public_enquiry_submissions`.

## 6. Required Production Environment Variables (Names Only)

| Variable | Required in Prod | Purpose |
|---|---|---|
| `TURNSTILE_SITE_KEY` | **Yes** | Cloudflare Turnstile public site key |
| `TURNSTILE_SECRET_KEY` | **Yes** | Cloudflare Turnstile secret key (server-side only) |
| `TURNSTILE_ALLOWED_HOSTNAMES` | Recommended | Comma-separated hostnames (e.g. `cwpdetailers.in,www.cwpdetailers.in`) |
| `GOOGLE_MAPS_API_KEY` | Optional | Maps JS picker & server geocoding proxy (form works without it) |
| `TRUST_PROXY` | Recommended | `true` behind Railway reverse proxy |
| `ALLOWED_ORIGINS` | Yes | Exact HTTPS origins for CORS |
