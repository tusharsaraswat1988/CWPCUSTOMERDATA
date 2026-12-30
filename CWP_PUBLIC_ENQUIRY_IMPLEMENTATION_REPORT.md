# CWP Public Service Enquiry — Implementation & Acceptance Report

**Date:** 2026-12-30  
**Branch:** `main` (HEAD `2f690c0`, unrelated working-tree changes preserved)  
**Database Tested:** DB-DEV (`ep-weathered-frost-bi6gwflo`) — production untouched.

## Summary of Changes

### New Files
- `migrations/115_public_enquiry_and_coverage.sql`
- `data/indianCities.js`
- `services/indianCityDirectoryService.js`
- `services/publicCoverageService.js`
- `services/publicEnquirySecurity.js`
- `services/publicEnquiryService.js`
- `routes/v1/publicEnquiryRouter.js`
- `public/book.html`
- `public/css/book.css`
- `public/js/book.js`
- `admin-react/src/modules/ServiceCoveragePanel.jsx`
- `tests/test_public_enquiry_suite.js`
- `CWP_PUBLIC_ENQUIRY_FORENSIC_AUDIT.md`
- `CWP_PUBLIC_ENQUIRY_ARCHITECTURE.md`
- `CWP_PUBLIC_ENQUIRY_IMPLEMENTATION_REPORT.md`

### Modified Files
- `utils/leadValidation.js` — Strictly 3 mandatory fields (`serviceChoice`, `name`, `phone`), empty optional numerics as `null`, conditional stripping, canonical city ID validation, honeypot check, campaign attribution sanitization.
- `routes/v1/router.js` — Mounted `/api/v1/public-enquiry`.
- `server.js` — Routed `/book` and `/lead` to standalone `public/book.html`; delegated `POST /api/leads` and `POST /api/public/book` to hardened `handlePublicSubmit`; allowlisted only public non-admin `/api/v1/public-enquiry/*` endpoints in `isPreAuthV1`.
- `services/seoConfig.js` — Added `getBookSeoHead(config)` for OpenGraph / WhatsApp sharing previews.
- `services/adminService.js` — Exposed additive enquiry/coverage fields in `getAllCustomers` / `getLeads` and allowed `'website'` lead source.
- `admin-react/src/modules/LeadsPage.jsx` — Added City & Coverage column, Website source option, Coverage & City filters, and collapsible City-wise Expansion Demand Summary (deduplicated unique prospects across Car/Solar/Both).
- `admin-react/src/modules/CwpSettingsPage.jsx` — Mounted `ServiceCoveragePanel` in Application settings.
- `public/admin-react/*` — Rebuilt via `npm run build:admin`.

## Verification Results

1. **Migration 115 (DB-DEV):** Applied cleanly and re-verified idempotent on `ep-weathered-frost-bi6gwflo`.
2. **Admin Production Build:** `npm run build:admin` succeeded cleanly (`✓ built in 5.08s`).
3. **Unit, Security & DB-DEV Suite (`tests/test_public_enquiry_suite.js`):** **18 / 18 PASSED**
   - City directory min-length, alias, typo tolerance (`Var`, `Varnasi`, `Banaras`, `Kashi`, `Luck`, `Mum`, `Banglore`, `Gurgoan`, `Prayag`).
   - Service coverage logic (operational, partial, expansion_interest, unknown).
   - Strictly 3 mandatory fields, null numerics, conditional field stripping, Boat Care & invalid city rejection, honeypot detection.
   - Anti-bot challenge enforcement, replay rejection, fail-closed production check (`503 CAPTCHA_NOT_CONFIGURED`).
   - Transactional persistence, idempotency replay, concurrent phone race protection (`pg_advisory_xact_lock` → 1 lead row with merged `'Car and Solar'`), demand summary uniqueness.
4. **Playwright Responsive & E2E Acceptance Matrix:**
   - Direct API & legacy `/api/leads` calls without challenge token rejected (`400`).
   - Standalone `/book`: zero modal overlays (`#bookingModal` count = `0`).
   - Zero horizontal overflow across all 10 viewports: `320×568`, `360×800`, `375×812`, `390×844`, `412×915`, `430×932`, `768×1024`, `1024×768`, `1440×900`, `1920×1080`.
   - Conditional Solar / Both toggles verified.
   - Lucknow autocomplete → dynamic `"Coming soon to Lucknow!"` toast + CTA switches to `"Register Your Interest"`.
   - End-to-end submission → dedicated `"Interest registered!"` success state with `ENQ-2026-XXXXXXXX` reference.
   - Synthetic test records cleaned up from DB-DEV after verification.

## Remaining Production Blockers (Owner Action Required)

- Set `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY` in Railway production before cutover (production fails closed without them).
- Run `migrations/115_public_enquiry_and_coverage.sql` on production DB with owner authorization.
- Commit/push/deploy remains owner-reserved per `AGENTS.md`.

## Optional Lead Source Integration (2026-12-30)

- Added optional **"How did you hear about us? (Optional)"** selector (`website`, `facebook`, `instagram`, `google`, `justdial`, `reference`, `other`) with conditional **"Please specify"** input for `other`.
- Updated `utils/leadValidation.js`, `services/publicEnquiryService.js`, `public/book.html`, `public/js/book.js`, `admin-react/src/modules/LeadsPage.jsx`, and `tests/test_public_enquiry_suite.js`.
- Rebuilt `public/admin-react/` (`npm run build:admin`).
- **Database migrations:** None required (reuses `customers.lead_source` and `customers.other_source_name`).
- **Verification:** `node tests/test_public_enquiry_suite.js` (**19 / 19 passed**) + Playwright UI check across `320×568`, `360×800`, `390×844`, `430×932`, and `1440×900`.
