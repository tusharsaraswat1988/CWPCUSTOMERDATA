# CWP Staff App v1.8 — Final UX Closure, Notification Verification, APK Signing & Release Report

**Date:** 2026-12-31  
**Branch:** `main` (pushed to `origin/main`)  
**Previous Latest APK:** `downloads/CWP-Staff-v1.7.apk` (`versionName "1.7"`, `versionCode 8`, SHA-256 `27FF6D562DFA7F73FAF97625DC1C6D5CE3F717C87BBAF41C0B4A21CE397AC7D2`) — preserved untouched  
**New Signed Release APK:** `downloads/CWP-Staff-v1.8.apk` (`versionName "1.8"`, `versionCode 9`, SHA-256 `958C6EAA753D419FE1D97C36EF66FFF1F8BEC08B52E899AD6A20C12C1967B630`)  
**Database Safety:** Production Neon (`ep-still-block`) and `.env.prod*` strictly **NO-TOUCH**. DB-DEV host verified: `ep-weathered-frost-bi6gwflo.c-5.ap-southeast-1.aws.neon.tech`.

---

## 1. Executive Summary

Completed the coordinated final closure cycle for CWP Staff PWA and Android APK v1.8:

- **Hinglish-first staff UI** (`hinglish` default mode alongside preserved `hi` and `en` options in `localStorage`).
- **Removed internal/technical terminology** (`Legacy:`, `[ADMIN OVERRIDE: done] [Customer Confirmed]`, `Session Ready`, raw ISO timestamps, misleading `Take or select cleaning photo`).
- **Centralized status chip & presentation model** (`staff-react/src/lib/staffPresentation.js`) with adaptive wrapping (`max-w-full leading-tight`) and strict separation of **Submitted** vs **Completed & verified by CWP**.
- **Compact operational job cards & accurate tab counts** (DCC remaining/total ratio, Wash & Solar active count excluding already-verified jobs, 3-column horizontal `Call | Rasta | Problem` row).
- **Actionable New Booking Popup** (`NewBookingAlertModal.jsx`) with staff-scoped persistent queue, deduplication, authoritative `/api/v1/workforce/me/today` reconciliation on startup/reconnect, 30-second sound silence, and camera-safe deferral.
- **Native Android sound, vibration & channel upgrade** (`CwpStaffAlertsPlugin.java`, bundled `res/raw/cwp_booking_alert.wav`, `VIBRATE` permission, upgraded `cwp_booking_alerts_v2` channel that auto-removes superseded `cwp_booking_alerts` on APK upgrade).
- **Login keyboard double-resize fix** (`android:windowSoftInputMode="adjustNothing"` + single authoritative `WindowInsetsCompat` handler in `MainActivity.java` + compact IME CSS & focus `scrollIntoView`).
- **Signed APK v1.8 built with existing production keystore** — identical certificate fingerprint to v1.7 for seamless upgrade-in-place without uninstalling.

---

## 2. Verification Matrix

| Check | Result | Notes |
|---|---|---|
| `npm run typecheck:staff` | **PASS** | 0 errors |
| `npm run build:staff` | **PASS** | i18n encoding check passed; `public/staff-react/assets/index-BJCCapXw.js` (`442.26 kB`, down 8 kB after removing top-level `@capacitor/core` import) |
| `npm run build:staff:android` | **PASS** | `public/staff-android/assets/index-CRNLKXW5.js` (`447.72 kB`) + assets copied |
| `npx cap sync android` | **PASS** | Synced cleanly |
| `staffPresentation.js` unit assertions | **PASS** | `Legacy:` stripping, `[ADMIN OVERRIDE]` parsing, ISO/midnight filtering, `completed` ≠ `verified` |
| Staff Security & P0 Regression Suite | **PASS (30/30)** | `evidence-capture-security.test.js`, `test_staff_phase1_remediation.test.js`, `test_staff_device_security.test.js`, `test_p0_staff_incident_remediation.test.js` |
| `tests/test_staff_camera_navigation_regression.cjs` | **9/10 PASS** | All 5 core capture+submit workflows, Retake/Escape/rapid double-tap/3x cycle, slow GPS instant preview (24–30ms), network failure offline save, camera permission denial pass. Scenario 10 (mocked Capacitor Android back button) timed out in the standalone Playwright harness and requires physical Android hardware verification. |
| Mobile Viewport Overflow (`320, 360, 375, 390, 412, 430, 480 px`) | **PASS (14/14)** | Zero horizontal overflow across DCC and Services tabs at every tested width |
| Login Screenshots (Light & Dark Mode) | **VERIFIED** | Captured in headless Chromium at `390x844` — Hinglish toggle, clean spacing, legible contrast |
| DB-DEV Host Verification | **PASS** | `ep-weathered-frost-bi6gwflo.c-5.ap-southeast-1.aws.neon.tech` |

---

## 3. Signed APK v1.8 Artifact Details

- **Artifact:** `downloads/CWP-Staff-v1.8.apk`
- **Previous APK Preserved:** `downloads/CWP-Staff-v1.7.apk`
- **Application ID:** `in.cwpdetailers.staff`
- **Version:** `versionName "1.8"`, `versionCode 9`
- **File Size:** `11,009,219 bytes`
- **APK File SHA-256:** `958C6EAA753D419FE1D97C36EF66FFF1F8BEC08B52E899AD6A20C12C1967B630`
- **Signing Certificate SHA-256 Digest (`apksigner`):** `9a6ac54f3bad036677bda0658996abd25c39d5eeeae2b0ca1a14d7c42f58834f` (**identical** to `CWP-Staff-v1.7.apk` — upgrade-in-place without uninstall)
- **Forced Updates:** Kept **disabled** pending physical Android hardware pilot acceptance.

---

## 4. Physical-Device Pilot Checklist (Pending Hardware)

- Audible ringtone volume, hardware vibration pattern, Do Not Disturb & battery-optimization behavior.
- Samsung keyboard & Gboard IME transition with `adjustNothing` + `WindowInsetsCompat`.
- Android hardware back button closing live camera portal before navigating away.
- Upgrade-in-place from v1.7 → v1.8 preserving Keystore login session and local offline queue.
- Real booking popup, 30s silence, reminder resumption, acceptance, and Admin sync.

## 5. Final Release Status

- **Staff PWA:** **GO**
- **Signed Android APK v1.8:** **GO for Pilot (1–2 staff devices; mandatory updates disabled)**
