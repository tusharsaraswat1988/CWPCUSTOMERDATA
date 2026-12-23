# CWP — Phase 1D Finalization & Release Readiness Report

**Branch:** `feat/phase-1b-financial-integrity` (base `2fc70e3436100ebd8aa1b8e156500d586635a23c`)  
**Timestamp:** `2026-12-16T02:18:41+05:30` (Asia/Kolkata)  
**Scope:** Finalize all Phase 1D planning, static verification, reconciliation tracking, and release readiness without production database changes, deployments, or commits.

---

## 1. Public Website Copy (`UX-PUB-01` — Unmodified Pending `UX-P1D-COPY`)

Retrieved from [`CWP_PHASE_1D_CLOSURE_AND_PENDING_WORK_REPORT.md`](file:///d:/cwp%20customer%20data%20app/docs/architecture/CWP_PHASE_1D_CLOSURE_AND_PENDING_WORK_REPORT.md). **Files remain unmodified** pending explicit `UX-P1D-COPY` owner approval.

| File & Line | Existing Wording | Proposed Wording | Customer-Facing Impact |
|---|---|---|---|
| [`public/js/home.js:1142`](file:///d:/cwp%20customer%20data%20app/public/js/home.js#L1142) | `All published prices are exclusive of Goods and Services Tax (GST). Applicable 18% GST is added at billing. Official GST invoices are provided.` | `All published prices are indicative and exclusive of applicable taxes (GST). Final slot availability, applicable GST/billing terms, and confirmation are shared by our team on callback.` | Removes unbacked promise of automated official GST invoices before Phase 6 invoicing ships. |
| [`public/js/home.js:1172`](file:///d:/cwp%20customer%20data%20app/public/js/home.js#L1172) | `Issuing GST-compliant invoices and handling recurring renewal notices.` | `Coordinating billing confirmations and handling recurring renewal notices.` | Aligns Privacy Policy usage description with actual current billing workflow. |
| [`public/home.html:720`](file:///d:/cwp%20customer%20data%20app/public/home.html#L720) | `Fill in your details. We will save your booking and connect you directly with our team on WhatsApp.` | `Fill in your details. Our team will record your inquiry and confirm slot availability and final pricing via callback or WhatsApp.` | Sets honest expectation that public form submits a callback/WhatsApp inquiry rather than an instant confirmed slot. |

---

## 2. Staff PWA Cookie-Switch (`UX-SEC-01` — Static Verification & Staging Checklist)

**Staging verification has NOT been executed.**

### 2.1 Static Implementation Verification
- **`cwp_stf_sess`:** Defined in [`services/securityPolicyService.js:17`](file:///d:/cwp%20customer%20data%20app/services/securityPolicyService.js#L17); set as `HttpOnly` cookie on `verifyStaffPin` (`server.js:3793, 3883`) via `setStaffAuthCookies` (`line 636`), read on cookie auth (`line 493`), and cleared on `logoutStaff` (`server.js:3911`).
- **`cwp_stf_csrf` & `X-CSRF-Token`:** Defined in [`services/securityPolicyService.js:18`](file:///d:/cwp%20customer%20data%20app/services/securityPolicyService.js#L18); set via `setStaffAuthCookies` (`line 650`), allowed in CORS (`line 63`), and validated via `req.headers['x-csrf-token']` (`line 355`) against `STAFF_COOKIE_CSRF` (`line 341`) for all cookie-authenticated mutations.
- **Transitional Bearer Precedence:** [`services/securityPolicyService.js:6-7, 349, 391-417`](file:///d:/cwp%20customer%20data%20app/services/securityPolicyService.js#L391-L417) enforces strict Bearer precedence: if `Authorization: Bearer` is supplied, it is resolved directly (`authMethod: 'bearer'`), and an invalid/expired/revoked Bearer token returns `401` immediately with **zero** fallback to cookies.
- **Client Gap (`public/js/staff-portal.js:59-76`):** `apiCall` still sends `Authorization: Bearer` from `sessionStorage`/`localStorage` (`lines 62-64`) without `credentials: 'same-origin'` or `X-CSRF-Token` (except photo fetch at `line 980`). Switching `apiCall` to cookie + CSRF is gated on staging device verification.

### 2.2 Staging Environment, Test Account & Browser/Device Matrix
- **Staging Environment:** Isolated non-production Railway staging instance connected to the non-production Neon branch (`ep-wild-wave-b3b9l7xf...` / `cwp_customer_db` or dedicated staging branch), `NODE_ENV=staging` (or `test`), `HTTPS` enabled for `Secure` cookies.
- **Test Account Requirements:** Active staff record (`is_active = true`, `status = 'Active'`) with `scrypt:` `pin_hash` in `staff_auth`, assigned DCC route/stops and at least 1 on-demand `service_jobs` row, plus sample test image for upload.
- **Browser / Device Matrix:** (1) Android Chrome installed PWA (standalone mode), (2) iOS Safari / Home-Screen PWA, (3) Desktop Chrome (DevTools cookie/header inspection).

### 2.3 Six-Point Staging Verification Checklist
1. **Login (`verifyStaffPin`):** Confirm `cwp_stf_sess` (`HttpOnly`) and `cwp_stf_csrf` are set on `/api` across all 3 matrix targets.
2. **Cookie + CSRF Workflows:** Execute route load, attendance check-in/out, photo upload, job completion, and GPS ping using `credentials: 'same-origin'` + `X-CSRF-Token` with zero Bearer headers (`200 OK`).
3. **CSRF Enforcement:** Replay a cookie-authenticated `POST /api` mutation without `X-CSRF-Token` -> expect `403`.
4. **Media & SSE:** Fetch `/uploads/*` (`credentials: 'same-origin'`) and connect SSE stream without `?token=` query params.
5. **Transitional Bearer Precedence:** Valid Bearer without cookies -> `200 OK`; invalid Bearer with valid cookies -> `401` (no cookie fallback).
6. **Logout (`logoutStaff`):** Confirm `cwp_stf_sess` and `cwp_stf_csrf` are cleared and subsequent calls return `401`.

---

## 3. Production Reconciliation Status Tracker

| Item | Status | Details / Gate |
|---|---|---|
| **49 Historical `bookings` -> `VNS-HQ`** | **APPROVED** | Ready for `050a` packaging; **not executed** (no DDL/DML authorization). |
| **Two Financial Adjustments (`-₹300.00` net)** | **PENDING OWNER** | `0f1fa1c3` (`due: 1900 -> 0`) & `1b38c473` (`due: 0 -> 1600`) awaiting explicit owner confirmation. |
| **`OPS-P1C-PIN` Sign-Off** | **PENDING OWNER** | Required before removing `display_pin` from `staffAuthRepo.js` and dropping column (`051a`). |
| **Subscription Archival vs. Compatibility Retention** | **PENDING OWNER** | Choose Option 1 (Archive `'stopped'`), Option 2 (Retain Read-Only), or Option 3 (`DROP` after JS/047 cleanup). |
| **Production DDL/DML Execution Authorization** | **PENDING OWNER** | Required (plus Neon snapshot) before running `049`, `050a`, `050b`, `051a`, `051b`. |

---

## 4. Phase 1D Release Readiness Checklist

- **Completed Changes:**
  - `UI-ACT-01`: Fixed `ReferenceError: price` in `v2-see-addons.js:436` (`price: defaultPrice`).
  - `UI-ACT-07`: Added explicit `#v2PayCorrDestAccount` selector in `v2-payments.js`.
  - Admin V2 cleanup: Hid `#v2NavBtnUiLab` in `public/admin-v2/index.html`, updated `Mark Inactive` fallback, bumped `v2-payments.js?v=1.0.2` and `v2-see-addons.js?v=2.3.2`.
  - `UX-PWA-01`: Removed dead `triggerPwaInstallPrompt()` `onclick` in `Index.html:52,75` and `/js/app.js` precache in `sw.js:25`.
  - Phase 1C parser hardening: Fixed `lib/schemaPreflight.js` (`REFERENCES` + multi-column `ALTER TABLE`) and drafted `migrations/049_reconcile_baseline_columns.sql` (unexecuted).
- **Files Modified (Code/Tests/Migrations):** `lib/schemaPreflight.js`, `tests/test_phase1c_migration_safety.js`, `tests/test_phase1b_financial_integrity.js`, `migrations/049_reconcile_baseline_columns.sql`, `public/admin-v2/js/v2-see-addons.js`, `public/admin-v2/js/v2-payments.js`, `public/admin-v2/index.html`, `Index.html`, `sw.js`.
- **Test Results:**
  - `node --check` (`schemaPreflight.js`, `v2-see-addons.js`, `v2-payments.js`, `sw.js`): **PASS**.
  - `test_phase1c_migration_safety.js`: **`9 passed, 0 failed`**.
  - `test_startup_safety.js`: **PASS**.
  - `test_phase1b_financial_integrity.js`: **`13 passed, 0 failed`**.
  - `test_pwa_staff_qa.js`: **`7 passed, 0 failed`**.
- **Outstanding Owner Approvals:** `UX-P1D-COPY`, Financial Decisions 2–4, `OPS-P1C-PIN`, Production DDL/DML authorization.
- **Staging-Only Verification Requirements:** 6-point `UX-SEC-01` Staff PWA cookie-switch checklist across Android Chrome PWA, iOS Safari, and Desktop Chrome + Playwright smoke tests (`npm run test:e2e`).
- **Deployment Dependencies:** Phase 1A/1B already deployed/accepted; `staff-portal.js` cookie switch depends on staging verification; `050a`–`051b` depend on Neon snapshot + owner approvals.
- **Rollback Considerations:** UI/static hotfixes are forward-fixable or revertible via Git **except** never restore `Mark Leave -> toggleStaffActive(false)` or weaken CSRF/Bearer precedence. Database changes (`050+`) require Neon snapshot/branch restore if destructive (`051`).
