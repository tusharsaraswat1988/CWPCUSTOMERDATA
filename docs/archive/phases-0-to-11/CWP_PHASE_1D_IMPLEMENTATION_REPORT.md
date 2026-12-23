# CWP — Phase 1D Implementation Report (DDL-Independent Hotfixes)

**Branch:** `feat/phase-1b-financial-integrity` (base `2fc70e3436100ebd8aa1b8e156500d586635a23c`)  
**Scope:** Urgent Admin V2 & Staff PWA hotfixes that are **100% independent of pending production DDL**, preserving all Phase 1A–1C controls.

---

## 1. Active UI Ownership Verification (`AGENTS.md` Protocol)

| Target | Entry Point / Route | Active UI | Target DOM / Element | Owning JS / CSS / SW | API / Evidence |
|---|---|---|---|---|---|
| **Admin V2 Save Add-on** | `server.js:10565` (`/admin` -> `public/admin-v2/index.html`) | Admin V2 | `#v2SeeProdAddonSaveBtn` / `v2SeeProdAddonModal` | [`v2-see-addons.js`](file:///d:/cwp%20customer%20data%20app/public/admin-v2/js/v2-see-addons.js#L385-L445) | `saveAddon` API; script loaded in `index.html:11134` |
| **Admin V2 Payment Reclassify** | `server.js:10565` (`/admin` -> `public/admin-v2/index.html`) | Admin V2 | `#v2PayCorrType`, `#v2PayCorrDestAccount`, `#v2PayCorrSubmitBtn` | [`v2-payments.js`](file:///d:/cwp%20customer%20data%20app/public/admin-v2/js/v2-payments.js#L291-L395) | `correctOrReversePayment` API; script loaded in `index.html:11119` |
| **Admin V2 Sidebar & Leave Label** | `server.js:10565` (`/admin` -> `public/admin-v2/index.html`) | Admin V2 | `#v2NavBtnUiLab`, `#v2StaffQaLeave` | [`index.html`](file:///d:/cwp%20customer%20data%20app/public/admin-v2/index.html#L211), [`v2-staff.js`](file:///d:/cwp%20customer%20data%20app/public/admin-v2/js/v2-staff.js#L882-L889) | Static HTML + `v2-staff.js` click handler |
| **Staff PWA Shell** | `server.js:10595` (`/staff`, `/` -> `Index.html`) | Staff Portal | `#staffPwaInstallBtn`, `.btn-pwa-install`, `APP_SHELL_ASSETS` | [`Index.html`](file:///d:/cwp%20customer%20data%20app/Index.html#L52-L75), [`sw.js`](file:///d:/cwp%20customer%20data%20app/sw.js#L24-L26) | `sw.js` precache & `Index.html` inline handlers |

---

## 2. Implemented Changes (DDL-Independent)

1. **Fix `Save Add-on` `ReferenceError: price` (`UI-ACT-01`):**
   - [`public/admin-v2/js/v2-see-addons.js`](file:///d:/cwp%20customer%20data%20app/public/admin-v2/js/v2-see-addons.js#L436): Changed `price,` to `price: defaultPrice,` in `saveAddon()` so saving/creating add-ons uses the validated `defaultPrice` input instead of throwing `ReferenceError`.
2. **Fix Payment Account Reclassification (`UI-ACT-07`):**
   - [`public/admin-v2/js/v2-payments.js`](file:///d:/cwp%20customer%20data%20app/public/admin-v2/js/v2-payments.js#L298-L395): Added explicit `<select id="v2PayCorrDestAccount">` populated with alternate active receiving accounts in the payment's `business_unit_id`, toggled visible when `account_reclassification` is selected, and validated in `v2PayCorrSubmitBtn` instead of blindly selecting index `0`.
3. **Admin V2 Sidebar & Staff Leave Label Cleanup + Cache-Busting:**
   - [`public/admin-v2/index.html`](file:///d:/cwp%20customer%20data%20app/public/admin-v2/index.html): Hid `#v2NavBtnUiLab` (`Playground`) from the production sidebar, updated static fallback `Mark Leave / Status` to `Mark Inactive` (matching `v2-staff.js:886`), and bumped `v2-payments.js?v=1.0.2` and `v2-see-addons.js?v=2.3.2`.
   - Updated [`tests/test_phase1b_financial_integrity.js`](file:///d:/cwp%20customer%20data%20app/tests/test_phase1b_financial_integrity.js#L757) regex from `1\.0\.1` to `1\.0\.[1-9]\d*` to accommodate the cache-buster bump.
4. **Staff PWA Dead Button & Precache Cleanup (`UX-PWA-01`):**
   - [`Index.html`](file:///d:/cwp%20customer%20data%20app/Index.html#L52-L75): Removed dead `onclick="triggerPwaInstallPrompt()"` attributes.
   - [`sw.js`](file:///d:/cwp%20customer%20data%20app/sw.js#L24-L26): Removed retired `/js/app.js` from `APP_SHELL_ASSETS`.

---

## 3. Deferred Phase 1D Items (Pending External Gates)

- **Public Website Copy (`UX-PUB-01` in `public/js/home.js`):** Deferred pending `UX-P1D-COPY` owner-approved wording.
- **Staff Portal Cookie Client Switch (`UX-SEC-01` step 2 in `public/js/staff-portal.js`):** Deferred pending staging device verification of cookie + CSRF login/attendance/upload/SSE flows while preserving transitional Bearer compatibility.
- **Playwright Browser Smoke Tests:** Syntax, Phase 1B, Phase 1C, Startup Safety, and PWA Staff QA suites ran and passed; live Playwright browser smoke tests against a running server remain pending.
