# CWP — Phase 1D Closure & Pending Work Report

**Branch:** `feat/phase-1b-financial-integrity` (base `2fc70e3436100ebd8aa1b8e156500d586635a23c`)  
**Status:** DDL-independent Admin V2 & Staff PWA hotfixes **COMPLETE**; `UX-PUB-01` & `UX-SEC-01` staging verification **PENDING EXTERNAL GATES** (exact proposed copy & staging checklist prepared below).

---

## 1. Completed Phase 1D Work (DDL-Independent)

- **Admin V2 Add-on Save (`UI-ACT-01`):** Fixed `ReferenceError: price` in [`public/admin-v2/js/v2-see-addons.js`](file:///d:/cwp%20customer%20data%20app/public/admin-v2/js/v2-see-addons.js#L436) (`price: defaultPrice`).
- **Admin V2 Payment Reclassification (`UI-ACT-07`):** Added explicit `#v2PayCorrDestAccount` selector in [`public/admin-v2/js/v2-payments.js`](file:///d:/cwp%20customer%20data%20app/public/admin-v2/js/v2-payments.js#L298-L395) instead of blindly selecting index `0`.
- **Admin V2 Sidebar & Leave Label + Cache-Busting:** Hid `#v2NavBtnUiLab` from prod sidebar, updated `Mark Leave / Status` fallback to `Mark Inactive`, and bumped `v2-payments.js?v=1.0.2` and `v2-see-addons.js?v=2.3.2` in [`public/admin-v2/index.html`](file:///d:/cwp%20customer%20data%20app/public/admin-v2/index.html).
- **Staff PWA Cleanup (`UX-PWA-01`):** Removed dead `onclick="triggerPwaInstallPrompt()"` in [`Index.html`](file:///d:/cwp%20customer%20data%20app/Index.html#L52-L75) and retired `/js/app.js` from [`sw.js`](file:///d:/cwp%20customer%20data%20app/sw.js#L24-L26).

---

## 2. Proposed `UX-PUB-01` Public Copy Changes (Pending `UX-P1D-COPY` Approval)

**Do NOT apply until owner approval `UX-P1D-COPY` is recorded.**

| File & Line | Current Wording | Proposed Honest Interim Wording |
|---|---|---|
| [`public/js/home.js:1142`](file:///d:/cwp%20customer%20data%20app/public/js/home.js#L1142) | `All published prices are exclusive of Goods and Services Tax (GST). Applicable 18% GST is added at billing. Official GST invoices are provided.` | `All published prices are indicative and exclusive of applicable taxes (GST). Final slot availability, applicable GST/billing terms, and confirmation are shared by our team on callback.` |
| [`public/js/home.js:1172`](file:///d:/cwp%20customer%20data%20app/public/js/home.js#L1172) | `Issuing GST-compliant invoices and handling recurring renewal notices.` | `Coordinating billing confirmations and handling recurring renewal notices.` |
| [`public/home.html:720`](file:///d:/cwp%20customer%20data%20app/public/home.html#L720) | `Fill in your details. We will save your booking and connect you directly with our team on WhatsApp.` | `Fill in your details. Our team will record your inquiry and confirm slot availability and final pricing via callback or WhatsApp.` |

---

## 3. `UX-SEC-01` Staff PWA Cookie-Switch Behaviour & Staging Verification Checklist

**Staging verification has NOT been run yet** (no authorized staging deployment/device run performed in this task).

### 3.1 Exact Cookie-Switch Behaviour (`Ph1A` Server + `Ph1D` Client)
- **Server-Side (`Ph1A` — already implemented):**
  - `server.js:3793, 3883` (`verifyStaffPin`) sets `HttpOnly` session cookie `cwp_stf_sess` and readable CSRF cookie `cwp_stf_csrf` via `securityPolicyService.setStaffAuthCookies(req, res, token, staffCsrf)` (`30d` TTL).
  - `server.js:3911` (`logoutStaff`) clears both cookies via `clearStaffAuthCookies`.
  - `services/securityPolicyService.js:6-10` enforces: explicit `Authorization: Bearer` wins if sent (and invalid Bearer returns `401` with zero cookie fallback — preserving transitional Bearer compatibility for un-refreshed devices); cookie-authenticated mutations require matching `X-CSRF-Token` header (`cwp_stf_csrf`) validated with `timingSafeEqual`.
- **Client-Side (`public/js/staff-portal.js:59-76` — pending staging verification):**
  - `apiCall` currently sends `Authorization: Bearer <state.token>` from `sessionStorage`/`localStorage` (`lines 62-64`) without `credentials: 'same-origin'` or `X-CSRF-Token`.
  - When switched in Phase 1D: `apiCall` adds `credentials: 'same-origin'` and reads `cwp_stf_csrf` from `document.cookie` to send `X-CSRF-Token`, while stopping new `localStorage`/`sessionStorage` `cwp_staff_token` persistence once cookie auth is verified on staging.

### 3.2 Focused Staging Device / Browser Verification Checklist
1. **Login (`verifyStaffPin`):** Android Chrome PWA & mobile Safari/desktop Chrome — confirm `cwp_stf_sess` (`HttpOnly`) and `cwp_stf_csrf` cookies are set on `/api`.
2. **Authenticated Reads & Mutations via Cookie + CSRF:** Load assigned route/jobs, punch attendance (`check-in`/`check-out`), upload before/after job photos, complete a job, and update GPS ping — confirm `200 OK` with `X-CSRF-Token` and `0` Bearer headers.
3. **CSRF Rejection Check:** Replay a cookie-authenticated `POST /api` mutation without `X-CSRF-Token` — confirm `403` rejection.
4. **Photo & SSE Endpoints:** Fetch `/uploads/*` job/customer images (`credentials: 'same-origin'`, `staff-portal.js:980`) and connect SSE stream — confirm authorized access without `?token=` leakage.
5. **Transitional Bearer Compatibility:** Send a request from an un-refreshed Bearer client (`Authorization: Bearer <valid_token>`, no cookies) — confirm `200 OK`; send an invalid Bearer token alongside valid cookies — confirm `401` (zero fallback).
6. **Logout (`logoutStaff`):** Confirm `cwp_stf_sess` and `cwp_stf_csrf` are cleared and subsequent requests return `401`.
