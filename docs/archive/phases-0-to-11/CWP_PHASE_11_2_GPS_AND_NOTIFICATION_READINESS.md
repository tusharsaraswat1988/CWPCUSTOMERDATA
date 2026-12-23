# CWP Phase 11.2 GPS & Push Notification Readiness

**Document ID:** `CWP_PHASE_11_2_GPS_AND_NOTIFICATION_READINESS`  
**Date (`Asia/Kolkata`):** `2026-12-16`

---

## 1. GPS & Location Readiness

- **Attendance Geolocation (`staff-react/src/modules/AttendancePage.jsx`):**
  - Captures one-shot GPS (`enableHighAccuracy: true, timeout: 4000, maximumAge: 60000`) at check-in/check-out punch time only—zero continuous background tracking.
  - **Hardened in Phase 11.2:** Added `gpsStatusMsg` (`role="status"`) so field staff see clear non-blocking feedback when location permission is denied (`code === 1`), GPS is unavailable, or coordinates are captured (`±Xm`).
- **Route & Stop Display (`TodayPage.jsx`, `JobsPage.jsx`):**
  - Displays customer address, stop order, and external `https://` Google Maps directions links (`rel="noopener noreferrer"`).
- **Live GPS Ping Telemetry (`/api/staff-ping-stream`):**
  - Remains in Vanilla `public/js/staff-portal.js` only; **not implemented** in `staff-react/`. Requires owner `D-15` decision before porting or deprecating.

## 2. Push Notifications Readiness

- **Current Implementation:** **NOT IMPLEMENTED in React Staff PWA.**
  - `staff-react/` contains zero `Notification.requestPermission()` calls, zero `pushManager.subscribe()` calls, and zero `push` event handlers in `staff-react/public/sw.js`.
  - Existing backend `services/adminPushService.js` (`web-push` / `/api/admin-push/vapid-public-key`) is **Admin-only**.
- **Readiness Verdict:** Staff push notifications are **not ready** and not prematurely requesting permissions; no paid provider or unapproved notification infrastructure was added.
