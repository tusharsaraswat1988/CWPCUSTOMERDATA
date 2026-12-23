# CWP WS-B10.3 — Staff Route and Screen Inventory

**Date (`Asia/Kolkata`):** 2026-12-23  
**Entry Point:** `server.js` (`/staff`, `/staff/*`, `/staff/manifest.json`, `/staff/sw.js`) → `public/staff-react/index.html` (`staff-react/src/App.jsx`, `wouter` `<Router base="/staff">`)  
**Target Environment:** `http://127.0.0.1:3005/staff` (DB-DEV `ep-weathered-frost-bi6gwflo-pooler.c-5.ap-southeast-1.aws.neon.tech`)

---

## 1. Registered Staff PWA Routes (`staff-react/src/App.jsx`)

| Route Path | Component | Purpose | Auth Required | Verified Mobile (`390×844`) | Verified Tablet (`768×1024`) |
|---|---|---|---|---|---|
| `/staff` (Unauthenticated) | `StaffLoginGate.jsx` | Mobile number + 4–6 digit PIN sign-in | No | Yes | Yes |
| `/staff` & `/staff/today` | `TodayPage.jsx` | Attendance summary, shift assignments, Today's Progress, Next Job, Updates & Connection | Yes (`cleaner`+) | Yes | Yes |
| `/staff/jobs` | `JobsPage.jsx` | Daily Route (`dcc`), Service Jobs (`special`), Solar Visits (`solar` → `StaffSolarVisitsPanel.jsx`) | Yes (`cleaner`+) | Yes | Yes |
| `/staff/attendance` | `AttendancePage.jsx` | Today's Attendance, Daily Check-In / Check-Out selfie + GPS, Request Leave | Yes (`cleaner`+) | Yes | Yes |
| `/staff/profile` | `ProfilePage.jsx` | Staff Profile (D-18 zero salary), Pending Updates, Completed Work, Fuel Claims | Yes (`cleaner`+) | Yes | Yes |
| `/staff/*` (Fallback) | `StaffNotFound` (`App.jsx`) | Friendly Page Not Found screen with `Go to Today` action | Yes (`cleaner`+) | Yes | Yes |

## 2. Modals, Dialogs & Overlays Inspected

| Component | Trigger Screen | Purpose | Status |
|---|---|---|---|
| `Dialog` — DCC Proof / Car Not Present | `JobsPage.jsx` | Capture cleaning proof photo or mark car/customer unavailable | Verified in code + `test_b8_2` |
| `Dialog` — Start Service Job | `JobsPage.jsx` | Optional before-service photo & start job | Verified in code |
| `Dialog` — Complete Service Job | `JobsPage.jsx` | Required after-service photo + optional 2nd photo + notes | Verified in code |
| `Dialog` — Report Job Exception | `JobsPage.jsx` | Exception reason + reschedule details | Verified in code |
| `Dialog` — Photo Preview Lightbox | `JobsPage.jsx` | Full-size proof/vehicle image preview | Verified in code |
| `WhatsAppShareDialog.jsx` | `JobsPage.jsx` | Native share or copy/download proof photo + caption | Verified in code |
| `Dialog` — Complete Solar Visit | `StaffSolarVisitsPanel.jsx` | Solar completion proof photo, panels checked, notes | Verified in Chromium (`44×44` close button) |
| `Dialog` — Report Solar Visit Issue | `StaffSolarVisitsPanel.jsx` | Customer unavailable / unable to complete visit | Verified in code |
| `DatePicker` Modal | `DateTimeControls.jsx` | IST calendar picker (`AttendancePage`, `ProfilePage`) | Verified in Chromium |

## 3. Canonical API Endpoints Consumed (`staff-react/src/`, 15 unique prefixes)

- `/api/v1/auth/staff/login`, `/api/v1/auth/staff/logout`
- `/api/v1/workforce/me/roster`, `/api/v1/workforce/me/today`, `/api/v1/workforce/me/history`
- `/api/v1/workforce/me/attendance`, `/api/v1/workforce/me/attendance/checkin`, `/api/v1/workforce/me/attendance/checkout`
- `/api/v1/workforce/me/assignments` (+ `/accept`)
- `/api/v1/workforce/me/dcc-completions`, `/api/v1/workforce/me/sync-completions`
- `/api/v1/workforce/me/solar-visits` (+ `/complete`, `/outcome`)
- `/api/v1/workforce/leave-requests`
- `/api/v1/payroll/fuel-claims`
- `/api/v1/bookings/special-jobs/*` (`start`, `complete`, `fail`, `enroll`)
