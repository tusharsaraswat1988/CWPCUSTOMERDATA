# CWP Phase 11.2 iOS Safari / PWA Compatibility Report

**Document ID:** `CWP_PHASE_11_2_IOS_COMPATIBILITY_REPORT`  
**Date (`Asia/Kolkata`):** `2026-12-16`  
**Physical iOS Device Status:** **NOT AVAILABLE IN THIS ENVIRONMENT** (Windows host; zero iOS Safari hardware testing performed)

---

## 1. Code & Markup Readiness

- **iOS Meta Tags (`staff-react/index.html`):**
  - `viewport-fit=cover`
  - `apple-mobile-web-app-capable="yes"`
  - `apple-mobile-web-app-status-bar-style="black-translucent"`
  - `apple-mobile-web-app-title="CWP Staff"`
  - `<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png">`
- **Safe-Area Layout (`StaffShell.jsx:112`):** Bottom navigation uses `pb-[env(safe-area-inset-bottom)]` to clear the iPhone home indicator.
- **Session & Storage:** Uses `HttpOnly` `cwp_stf_sess` + `cwp_stf_csrf` (`SameSite=Lax`) and IndexedDB (`cwp_staff_react_offline_v1`).

## 2. Known iOS Safari / Home-Screen Risks Requiring Physical Verification

1. **Camera HEIC/HEIF Output:** `mediaSecurityService.js` only accepts JPEG, PNG, and WebP magic bytes. If iOS Safari emits HEIC on `<input type="file" accept="image/*" capture>`, client-side canvas JPEG conversion will be required.
2. **7-Day ITP Eviction (Non-Installed Safari):** Safari ITP may evict IndexedDB after 7 days of inactivity if not added to Home Screen; Home-Screen WebApp mode must be verified on physical iOS.
3. **App-Switch & Restart Cookie/Queue Persistence:** `cwp_stf_sess` (`HttpOnly`) and `cwp_staff_react_offline_v1` durability across iOS app switching must be tested on HTTPS staging.
