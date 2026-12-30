# CWP Public Service Enquiry Page — Forensic Audit

**Date:** 2026-12-30  
**Scope:** `/book`, `/lead`, `POST /api/leads`, `POST /api/public/book`, CRM lead persistence, security, and Admin Leads integration.

## Root Causes Identified

1. **Modal-on-Homepage Coupling**
   - `server.js` routed `/book` and `/lead` to `public/home.html` (full marketing site).
   - `public/js/home.js` (`maybeAutoOpenBookingModal()`) auto-opened `#bookingModal` with `.modal-backdrop` overlay, close button (`✕`), nested scrolling inside `.modal-box`, and truncated `<select>` labels on 360px mobile viewports.

2. **Over-Constrained Mandatory Fields**
   - `utils/leadValidation.js` enforced `seaterType` (for Car/Both) and `panelCount` + `kwLoad` (for Solar/Both) as mandatory when `serviceChoice` was explicit.

3. **Unstructured Single-String Location**
   - `POST /api/leads` combined city, locality, and address into a single `address` string defaulting silently to `'Varanasi'`.
   - `public.cities` is an internal org-scoping table (BU/city access), not a comprehensive Indian city directory.

4. **Public API Security Gaps**
   - `POST /api/leads` and `POST /api/public/book` lacked rate limiting, anti-bot verification (Turnstile/challenge), honeypot checking, and idempotency keys.
   - Payload limit was 1 MB instead of a tight public-form limit.
   - Direct calls to `adminService.createCustomer()` could return internal CRM records and `duplicateType` / `match` metadata (leaking whether a mobile number existed).

5. **Misleading Booking / WhatsApp Terminology**
   - Copy used *"Book Doorstep Service"* and *"Confirm & Chat on WhatsApp"* instead of enquiry-first capture decoupled from WhatsApp.

## Existing Infrastructure Reused

- `public.customers` (`is_lead = TRUE`) and `public.service_locations` (structured V1 address foundation from Migrations 083/084).
- `public.auth_rate_limits` via `db/repositories/authRateLimitsRepo.js` (multi-instance PostgreSQL rate limiting & nonce replay tracking — no Redis required).
- `public.app_settings` for configurable city/service coverage (`public_service_coverage_v1`).
- `services/appBrandingService.js` (`getPublic()`) for admin-configured branding logo reuse.
- `GOOGLE_MAPS_API_KEY` (already present in `.env`) for lazy-loaded interactive map pin selection and server-side geocoding proxy.
