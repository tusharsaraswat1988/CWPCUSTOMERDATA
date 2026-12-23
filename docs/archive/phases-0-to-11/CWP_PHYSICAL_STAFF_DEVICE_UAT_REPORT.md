# CWP Physical Staff Device UAT Report (Android & iOS)

**Document ID:** `CWP_PHYSICAL_STAFF_DEVICE_UAT_REPORT`  
**Date (`Asia/Kolkata`):** `2026-12-16 17:48 +05:30`  
**Overall Physical Device Status:** **NOT_TESTED** (Desktop Chromium `390x844` simulation `PASS`; physical Android & iOS hardware UAT pending)

---

## 1. Honest Separation: Simulation vs Physical Device Testing

| Check Area | Desktop Browser Simulation (`390x844` Chromium) | Physical Android Chrome (Android 12+) | Physical iOS Safari (iOS 16+) |
|---|---|---|---|
| **Login & Single-Device Session Lock (`401` / `409`)** | **PASS** (verified in Chromium + live API) | **NOT_TESTED** | **NOT_TESTED** |
| **Today & Jobs Tabs** | **PASS** (verified on `/staff/react`) | **NOT_TESTED** | **NOT_TESTED** |
| **Job Accept / Check-In / Checkout / Completion** | **PASS** (API + React Staff state verified) | **NOT_TESTED** | **NOT_TESTED** |
| **Camera & Proof Photo Upload (JPEG / iPhone HEIC)** | **NOT_TESTED** (requires physical camera) | **NOT_TESTED** | **NOT_TESTED** |
| **GPS Geolocation & Browser Permissions** | **NOT_TESTED** (requires physical GPS) | **NOT_TESTED** | **NOT_TESTED** |
| **Offline Queue & Network Reconnection** | **NOT_TESTED** (requires physical radio toggle) | **NOT_TESTED** | **NOT_TESTED** |
| **Attendance Check-In / Check-Out** | **PASS** (API verified) | **NOT_TESTED** | **NOT_TESTED** |
| **Logout, Session Expiry & `D-18` Zero Salary** | **PASS** (`ProfilePage.jsx` verified `0` salary exposure) | **NOT_TESTED** | **NOT_TESTED** |

---

## 2. Release Gate Requirement

Physical Android Chrome and iOS Safari execution of [CWP_STAFF_DEVICE_UAT_CHECKLIST.md](file:///E:/CWP%20DATA%20APP/cwp%20customer%20data%20app/CWP_STAFF_DEVICE_UAT_CHECKLIST.md) using an isolated UAT staff account is **required** before production cutover.
