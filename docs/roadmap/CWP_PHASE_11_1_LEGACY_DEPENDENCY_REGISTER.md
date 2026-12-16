# CWP Phase 11.1 Legacy Dependency & Compatibility Register

**Document ID:** `CWP_PHASE_11_1_LEGACY_DEPENDENCY_REGISTER`  
**Date (`Asia/Kolkata`):** `2026-12-16`  
**Policy:** No legacy modules, compatibility routes, or transitional Staff Bearer flows have been removed.

---

## 1. Legacy File & Route Inventory

| Surface / Asset | Path | Current Role | Can Retire Independently? | Retirement Blocker |
|---|---|---|---|---|
| **Legacy Portal v1** | `public/js/app.js`, `public/css/style.css` | Pre-V2 portal assets (not loaded by `public/admin-v2/index.html`) | **Yes (after Phase 11 sign-off)** | Retained as emergency rollback artifact until Original Phase 11 closure |
| **Canonical Admin V2 Shell** | `public/admin-v2/index.html`, `public/admin-v2/js/v2-*.js` (30 files) | Active `/admin` coexistence fallback linked from `AdminShell.jsx` (`Classic Admin V2`) | **No** | Blocked until `049`–`056` PG cutover, `D-01`–`D-20` policy closure, and 7-day `/admin/react` burn-in |
| **Legacy `/admin-v2` Redirects** | `server.js:10887-10900` (`/admin-v2`, `/admin/v2`, `?admin=`) | `302` bookmark/deep-link compatibility redirects to `/admin` | **Keep long-term** | Bookmarks & external links depend on `302` redirect |
| **Vanilla Staff Portal** | `Index.html`, `public/js/staff-portal.js`, `staff-attendance.js`, `staff-redesign.js`, `sw.js` | Active `/staff` fallback linked from `StaffLoginGate.jsx` & `ProfilePage.jsx` | **No** | Blocked by physical Android/iOS Staff PWA acceptance, `D-15` (GPS ping telemetry), and `UX-SEC-01` |
| **Transitional Staff Bearer Auth** | `services/securityPolicyService.js` (Bearer & body-token rules) | Supports un-refreshed Vanilla `/staff` sessions | **No** | Blocked by `UX-SEC-01` staging validation & `OPS-P1C-PIN` (`display_pin` drop check) |
| **Public Website & Careers** | `public/home.html`, `public/js/home.js`, `public/careers.html`, `public/js/careers.js` | Customer-facing marketing, lead capture, and careers | **Never retire (keep)** | Pending `UX-P1D-COPY` owner copy approval (`home.js:1142`) |
