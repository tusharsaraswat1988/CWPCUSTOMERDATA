# CWP Staff Physical Device UAT Report

**Document ID:** `CWP_STAFF_PHYSICAL_DEVICE_UAT_REPORT`  
**Date (`Asia/Kolkata`):** `2026-12-16 17:45 +05:30`  
**Target Build / URL:** `cwp-staff-viewer@3.2.1` (`/staff/react`)  
**Overall Physical Device Status:** **`NOT_TESTED_DEVICE_UNAVAILABLE`**  
**Release Gate Impact:** **BLOCKING** (unless owner explicitly accepts as a known pre-cutover limitation or completes on physical hardware)

---

## 1. Hardware Availability Check

- **Android Hardware:** Checked via `adb devices` -> `adb` not installed; no physical Android device attached to the workstation.
- **iOS Hardware:** No physical iPhone / macOS Safari Web Inspector attached.
- **Desktop Browser Emulation Note:** Previous `390x844` Chromium emulation verified login, Today/Jobs tabs, API state, and D-18 zero-salary Profile UI, **but desktop emulation does not constitute physical device acceptance**.

---

## 2. Physical Device Test Matrix (Android Chrome & iOS Safari)

| # | Platform | Device Model | OS Version | Browser Version | Build Tested | Test Scenario | Expected Result | Actual Result | Status | Screenshot / Recording Ref | Defect ID |
|---|---|---|---|---|---|---|---|---|---|---|---|
| **AND-01** | Android Chrome | _Pending_ | _Android 12+_ | _Chrome_ | `3.2.1` | Staff authentication (valid & invalid PIN, `401` / `409` device lock) | Valid PIN logs in; invalid returns `401`; second device returns `409` | Not executed | **`NOT_TESTED_DEVICE_UNAVAILABLE`** | — | — |
| **AND-02** | Android Chrome | _Pending_ | _Android 12+_ | _Chrome_ | `3.2.1` | Session persistence across tab reload & app switch | Authenticated session persists until logout | Not executed | **`NOT_TESTED_DEVICE_UNAVAILABLE`** | — | — |
| **AND-03** | Android Chrome | _Pending_ | _Android 12+_ | _Chrome_ | `3.2.1` | Today's assigned jobs & job details | Assigned DCC/special jobs load in route order with full details | Not executed | **`NOT_TESTED_DEVICE_UNAVAILABLE`** | — | — |
| **AND-04** | Android Chrome | _Pending_ | _Android 12+_ | _Chrome_ | `3.2.1` | Customer contact, location info & job navigation | Phone/address/map links open native dialer/Maps cleanly | Not executed | **`NOT_TESTED_DEVICE_UNAVAILABLE`** | — | — |
| **AND-05** | Android Chrome | _Pending_ | _Android 12+_ | _Chrome_ | `3.2.1` | Start-work action & completion workflow (camera JPEG upload) | Work starts & completes with photo upload persisted | Not executed | **`NOT_TESTED_DEVICE_UNAVAILABLE`** | — | — |
| **AND-06** | Android Chrome | _Pending_ | _Android 12+_ | _Chrome_ | `3.2.1` | Attendance check-in / check-out with GPS | GPS coordinates & timestamps persisted in `staff_attendance_logs` | Not executed | **`NOT_TESTED_DEVICE_UNAVAILABLE`** | — | — |
| **AND-07** | Android Chrome | _Pending_ | _Android 12+_ | _Chrome_ | `3.2.1` | Offline behaviour, network interruption & reconnection sync | Offline action queues locally, syncs cleanly on reconnect | Not executed | **`NOT_TESTED_DEVICE_UNAVAILABLE`** | — | — |
| **AND-08** | Android Chrome | _Pending_ | _Android 12+_ | _Chrome_ | `3.2.1` | Duplicate completion prevention | Repeated tap / replay does not duplicate job completion | Not executed | **`NOT_TESTED_DEVICE_UNAVAILABLE`** | — | — |
| **AND-09** | Android Chrome | _Pending_ | _Android 12+_ | _Chrome_ | `3.2.1` | Unauthorized job access & `D-18` zero salary | Unassigned job / payroll endpoints return `403`; Profile shows no salary | Not executed | **`NOT_TESTED_DEVICE_UNAVAILABLE`** | — | — |
| **AND-10** | Android Chrome | _Pending_ | _Android 12+_ | _Chrome_ | `3.2.1` | Logout and session invalidation | Session cleared; back navigation cannot access protected views | Not executed | **`NOT_TESTED_DEVICE_UNAVAILABLE`** | — | — |
| **IOS-01** | iOS Safari | _Pending_ | _iOS 16+_ | _Safari_ | `3.2.1` | PWA installation (Add to Home Screen) & safe-area layout | Installs cleanly; notch/home-indicator safe areas respected | Not executed | **`NOT_TESTED_DEVICE_UNAVAILABLE`** | — | — |
| **IOS-02** | iOS Safari | _Pending_ | _iOS 16+_ | _Safari_ | `3.2.1` | Auth, session persistence & background/resume behaviour | Session survives Safari backgrounding and resume | Not executed | **`NOT_TESTED_DEVICE_UNAVAILABLE`** | — | — |
| **IOS-03** | iOS Safari | _Pending_ | _iOS 16+_ | _Safari_ | `3.2.1` | Today's jobs, navigation, start-work & completion (HEIC upload) | iPhone camera / HEIC photo upload succeeds without error | Not executed | **`NOT_TESTED_DEVICE_UNAVAILABLE`** | — | — |
| **IOS-04** | iOS Safari | _Pending_ | _iOS 16+_ | _Safari_ | `3.2.1` | Attendance, GPS permissions & offline queue reconnection | Location prompt works; offline queue flushes on reconnect | Not executed | **`NOT_TESTED_DEVICE_UNAVAILABLE`** | — | — |
| **IOS-05** | iOS Safari | _Pending_ | _iOS 16+_ | _Safari_ | `3.2.1` | Duplicate completion, unauthorized access, `D-18` & logout | Duplicate blocked; IDOR `403`; zero salary; clean logout | Not executed | **`NOT_TESTED_DEVICE_UNAVAILABLE`** | — | — |

---

## 3. Concise Owner Execution Checklist

1. Expose the dev/staging server over HTTPS (or local LAN HTTPS) and open `/staff/react` on a real **Android (Chrome)** and **iPhone (Safari)** using a dedicated **UAT staff account** (never a live crew account).
2. Run **AND-01..AND-10** and **IOS-01..IOS-05** above, capturing screenshots/recordings and filling in Device Model, OS/Browser versions, and PASS/FAIL.
3. Specifically verify:
   - iPhone **HEIC** photo upload & camera permissions.
   - Real **GPS** accuracy & permission prompts for attendance check-in/out.
   - Real **Airplane Mode** toggle during job completion followed by reconnect sync (confirming zero duplicate executions).
   - **Add to Home Screen** PWA safe-area layout on iOS.
