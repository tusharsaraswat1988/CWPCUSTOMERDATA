# CWP Phase 9 — Staff PWA Screen, API & Offline-Capability Inventory

**Inspection Date:** 2026-12-16 (IST +05:30)  
**Existing Vanilla Entry Point:** `/staff` (`server.js` -> `Index.html` + `public/js/staff-portal.js` + `public/js/staff-attendance.js` + `public/js/staff-redesign.js`)  
**Existing PWA Manifest & SW:** `/manifest.json` (`start_url: "/staff"`), `/sw.js` (`cwp-staff-pwa-v1.0.38`)  
**Target React Staff PWA Entry Point:** `/staff/react` (`server.js` -> `public/staff-react/index.html`, manifest `/staff/react/manifest.json`, scoped SW `/staff/react/sw.js`)

---

## 1. Existing Vanilla Staff PWA Screen & Capability Inventory

| # | Vanilla Screen / Component | Source (`Index.html` / `public/js/`) | APIs Used | Existing Offline Support | Phase 9 React Target |
|---|---|---|---|---|---|
| 1 | Staff PIN Login Gate (`#staffAuthGate`) | `staff-portal.js` (`handleStaffAuthSubmit`) | `POST /api` (`verifyStaffPin`, `logoutStaff`) | None (online login required) | `StaffLoginGate.jsx` (cookie + CSRF, **no token/PIN in localStorage**) |
| 2 | Attendance Check-In / Check-Out Gate (`#staffAttendanceGate`) | `staff-attendance.js` (`submitStaffCheckIn`, `submitStaffCheckOut`, `getStaffAttendanceStatus`) | `POST /api` (`getStaffAttendanceStatus`, `submitStaffCheckIn`, `submitStaffCheckOut`), `/api/v1/workforce/me/attendance/*` | `localStorage` queue `cwp_pending_attendance_v1` + status cache | `AttendancePage.jsx` + IndexedDB durable queue |
| 3 | Today / Home & Route Progress (`#staffJobsPanel`, `#routeProgressBarFill`) | `staff-portal.js` (`loadStaffJobs`, `updateRouteProgressBar`) | `POST /api` (`getStaffData`), `GET /api/v1/workforce/me/today` | None in `staff-portal.js` (HTTP only) | `TodayPage.jsx` (offline-cached authorized roster) |
| 4 | My Jobs & Route Sequence (DCC + Other Jobs) | `staff-portal.js` (`dailyCarCleaning`, `otherJobs`, `enrollSpecialJob`, `startSpecialJob`, `completeSpecialJob`) | `POST /api` (`getStaffData`, `enrollSpecialJob`, `startSpecialJob`, `completeSpecialJob`), `GET /api/v1/workforce/me/assignments`, `/api/v1/workforce/me/assignments/:id/accept` | Backend `syncCompletions` existed in `offlineSyncService.js` (`server.js:5993`) but **not wired in `staff-portal.js`** | `JobsPage.jsx` + `JobDetailModal.jsx` + IndexedDB completion queue (`syncCompletions`) |
| 5 | Daily Cleaning Proof Camera & Car Not Present (`#cleaningCameraModal`) | `staff-portal.js` (`openCleaningCamera`, `confirmAndSaveCleaningPhoto`) | `POST /api` (`recordDailyCleanWithPhoto`) or `syncCompletions` | Not queued offline in vanilla | `ProofCaptureDialog.jsx` (queues to IndexedDB when offline, distinguishes Saved Locally / Waiting / Failed / Confirmed) |
| 6 | Exception Reporting (`#cancelSpecialJobModal`) | `staff-portal.js` (`openCancelJobModal`, `submitCancelSpecialJob`) | `POST /api` (`failServiceJob`) | Online only in vanilla | `JobExceptionDialog.jsx` (online + offline queueable where supported) |
| 7 | History & Profile (`#staffPortalProfileDetailsCard`, `getStaffServiceHistory`) | `staff-portal.js` (`populateStaffProfile`, `getStaffServiceHistory`) | `POST /api` (`getStaffData`, `getStaffServiceHistory`) | None | `ProfilePage.jsx` (strictly omits salary/payroll & other staff data) |
| 8 | Live GPS Ping & Heartbeat Telemetry | `staff-portal.js` (`startTelemetryLoop`, `/api/staff-ping-stream`) | `GET /api/staff-ping-stream`, `POST /api` (`recordStaffHeartbeat`, `respondToLocationPing`, `getPendingStaffPings`) | Online only | Preserved in `useStaffTelemetry` hook when online |

---

## 2. Security & Architectural Gaps Found in Vanilla `staff-portal.js`
1. **Token Storage Anti-Pattern:** Vanilla `staff-portal.js` writes `cwp_staff_token` to both `localStorage` and `sessionStorage` (lines 198–201). Phase 9 React Staff PWA removes all client storage of tokens/PINs and relies on server-issued HttpOnly `cwp_stf_sess` + `cwp_stf_csrf` cookies (and in-memory Bearer option only if explicitly passed, never persisted).
2. **Unwired Offline Completion Queue:** `offlineSyncService.processCompletionBatch` (`POST /api` `action: 'syncCompletions'`) exists on the backend with `clientMutationId` idempotency, but vanilla `staff-portal.js` never queued completions offline. React Staff PWA implements a durable IndexedDB queue wired to `syncCompletions`.
3. **Payroll/Salary Display Leakage Risk:** Vanilla `staff-portal.js` lines 400–407 render `data.salary` if present. React Staff PWA explicitly omits `salary` and payroll fields.
