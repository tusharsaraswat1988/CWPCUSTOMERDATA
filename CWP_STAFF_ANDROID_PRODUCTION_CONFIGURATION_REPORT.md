# CWP Staff Android — Production Configuration & Branding Verification Report

**Date:** 2026-12-30  
**Repository:** `tusharsaraswat1988/CWPCUSTOMERDATA` (`e:\CWP DATA APP`)

## 1. Build Variants

| Variant | Application ID | App Label | Version | Backend Origin | Cleartext / Debug |
|---|---|---|---|---|---|
| **Development (`devDebug`)** | `in.cwpdetailers.staff.dev` | `CWP Staff (Dev)` | `1.1-dev` (`versionCode 2`) | Configurable via `VITE_API_BASE_URL` | `cleartext: false` |
| **Production (`prodRelease`)** | `in.cwpdetailers.staff` | `CWP Staff` | `1.1` (`versionCode 2`) | `https://cwpdetailers.in` | `cleartext: false`, `webContentsDebuggingEnabled: false`, `allowBackup: false`, HTTPS-only `network_security_config.xml` |

## 2. Genuine CWP Android Branding Generated

- Script: [generate-android-branding.cjs](file:///e:/CWP%20DATA%20APP/scripts/generate-android-branding.cjs) using `sharp` and the approved repository asset [icon-512x512.png](file:///e:/CWP%20DATA%20APP/icons/icon-512x512.png).
- Replaced default Capacitor placeholders across:
  - 5 launcher icon density buckets (`mdpi`, `hdpi`, `xhdpi`, `xxhdpi`, `xxxhdpi`): `ic_launcher.png`, `ic_launcher_round.png`, `ic_launcher_foreground.png` (safe-zone padded at 56% inside 108dp adaptive canvas).
  - Adaptive background color updated to `#0E141B` (`values/ic_launcher_background.xml`).
  - 11 splash screen buckets (`drawable`, `drawable-port-*`, `drawable-land-*`) with `#0E141B` dark background and centered CWP logo.

## 3. Production Backend Deployment Checklist (Owner Approval Required)

Before distributing the production APK to staff, deploy the backend changes to Railway in order:
1. Run Migration `114_staff_android_device_security.sql` on Production DB (`ep-still-block-bifdmum1` — **NOT executed yet**, offline/no-touch).
2. Deploy updated `routes/v1/authRouter.js`, `routes/v1/trackingRouter.js`, `routes/v1/workforceRouter.js`, `services/staffDeviceSecurityService.js`, `services/operationalAnalyticsService.js`, `db/repositories/staffDevicesRepo.js`, `db/repositories/staffTrackingRepo.js`, and `admin-react/` (`StaffDevicesPanel.jsx`).
3. Verify CORS/cookie `SameSite` policy accepts authenticated requests from `https://staff.local.cwpdetailers.in` (Capacitor origin) if cookie auth is used cross-origin.
4. Provide production release keystore to sign `app-prod-release-unsigned.apk` (never distribute unsigned/debug APKs as production).
