# CWP Staff Android — Blank Screen Root Cause Report

**Date:** 2026-12-30  
**Repository:** `tusharsaraswat1988/CWPCUSTOMERDATA` (`e:\CWP DATA APP`)

---

## 1. Confirmed Root Causes (Inspected Directly Inside APK `assets/public/index.html`)

| # | Severity | Root Cause | Evidence | Fix Implemented |
|---|---|---|---|---|
| **1** | **FATAL** | `vite.staff.config.js` hardcoded `base: '/staff-react/'` | Previous APK `index.html` referenced `/staff-react/assets/index-z_xrzDrz.js`, `/staff-react/assets/query-vendor-*.js`, `/staff-react/assets/react-vendor-*.js`, and `/staff-react/assets/index-*.css` — all returning **404** inside Capacitor local assets (`assets/public/assets/*`) → 100% blank screen on every phone | Created dedicated [vite.staff.android.config.js](file:///e:/CWP%20DATA%20APP/vite.staff.android.config.js) with `base: './'`, outputting to `public/staff-android/` (verified `./assets/*`, zero `/staff-react/` paths) |
| **2** | **FATAL** | `App.jsx` hardcoded `<Router base="/staff">` | Capacitor loads at `/` (not `/staff`), breaking wouter routes even after JS loads | Updated [App.jsx](file:///e:/CWP%20DATA%20APP/staff-react/src/App.jsx) to `<Router base={isNativeContainer() ? '' : '/staff'}>` |
| **3** | **FATAL** | Relative `/api/v1/*` requests inside Capacitor | Relative fetches hit fake local origin (`https://staff.local.cwpdetailers.in/api/v1/...`) instead of `https://cwpdetailers.in` | Added `resolveApiUrl()` in [apiClient.js](file:///e:/CWP%20DATA%20APP/staff-react/src/lib/apiClient.js) and applied it to [staffNotifications.jsx](file:///e:/CWP%20DATA%20APP/staff-react/src/lib/staffNotifications.jsx) & [BrandLogo.jsx](file:///e:/CWP%20DATA%20APP/staff-react/src/lib/BrandLogo.jsx) |
| **4** | **HIGH** | `target: 'es2022'` & no root error boundary / cold-boot fallback | Older Android System WebViews could fail parsing ES2022 syntax; any uncaught boot error rendered blank white | Set `target: 'es2019'` in `vite.staff.android.config.js`, wrapped root in `<ErrorBoundary>` in [main.jsx](file:///e:/CWP%20DATA%20APP/staff-react/src/main.jsx), and added `#0E141B` branded inline loading state inside `#root` in [index.html](file:///e:/CWP%20DATA%20APP/staff-react/index.html) |

## 2. Verification

- Web PWA build (`public/staff-react/`) preserved untouched (`base: '/staff-react/'`, `<Router base="/staff">`).
- Android build (`public/staff-android/`) verified: zero `/staff-react/` paths in `android/app/src/main/assets/public/index.html`, all scripts/styles use `./assets/*`.
- Note: Physical Android device re-install test is still required to confirm visual rendering on the owner's handset (`adb devices` had 0 devices attached here).
