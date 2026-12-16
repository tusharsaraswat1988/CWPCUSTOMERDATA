# CWP Phase 11.2 Android Device Acceptance Report

**Document ID:** `CWP_PHASE_11_2_ANDROID_DEVICE_ACCEPTANCE_REPORT`  
**Date (`Asia/Kolkata`):** `2026-12-16`  
**Host Environment:** Windows 11 (`10.0.26100.0`), `adb: NOT_INSTALLED`, Google Chrome `147.0.7727.56` + Playwright `1.66.0`  
**Physical Android Device Status:** **NOT AVAILABLE IN THIS ENVIRONMENT** (No physical Android verification claimed)

---

## 1. Asset, Manifest & Service Worker Verification (Verified on Built Output)

- **Manifest (`staff-react/public/manifest.json`):** `id: /staff/react`, `start_url: /staff/react`, `scope: /staff/react`, `display: standalone`, `theme_color: #0E141B`, `background_color: #0E141B`, `orientation: portrait-primary`.
- **Icons (`icons/` -> served at `/icons/*` by `server.js:2391`):** Verified `icon-192x192.png`, `icon-512x512.png`, `maskable-icon-192x192.png`, `maskable-icon-512x512.png`, `favicon-32x32.png`, `apple-touch-icon.png` exist on disk.
- **Service Worker (`staff-react/public/sw.js`):** Registered with `{ scope: '/staff/react' }` (`Service-Worker-Allowed: /staff/react`), cache `cwp-staff-react-v1.0.0`, `skipWaiting()` + `clients.claim()`, never caches `/api`, `/admin`, `/staff`, and never clears IndexedDB `cwp_staff_react_offline_v1`.
- **Browser-Verified vs Physical-Device-Pending:**
  - *Verified in Chromium + Mocked API (`test_phase9_browser_e2e.js` 5/5):* PIN login, zero `localStorage` tokens, Attendance check-in, Offline `carNotPresent` IndexedDB queueing, reconnection `syncCompletions` batch sync, `sync_failed` Retry/Discard.
  - *Pending Physical Android Device:* Chrome install prompt / Add to Home Screen, standalone splash screen, real rear/front camera capture (< 5 MB), real Airplane-mode cold launch, background/foreground transitions, and HTTPS `Secure` cookie persistence across app restarts.
