# CWP Staff PWA Acceptance Checklist

**Document ID:** `CWP_STAFF_PWA_ACCEPTANCE_CHECKLIST`  
**Date:** 2026-12-16 (Asia/Kolkata `+05:30`)  
**Scope:** Implementation Phase 9 (`staff-react/` -> `/staff/react`) & coexistence with Vanilla `/staff` (`Index.html`, `public/js/staff-portal.js`, `sw.js`).  
**Policy Rule:** Salary settlement and payroll details remain **strictly excluded** from the Staff App (`D-18`, SOT §8.3).

---

## 1. Verified Current Implementation Status (Code + Mocked Browser E2E)

| Capability | Current Code Evidence | Automated Verification Status | Remaining Real-Environment Gap |
|---|---|---|---|
| **PIN Login & Cookie+CSRF Session** | `staff-react/src/shell/StaffLoginGate.jsx`, `staffAuthContext.jsx`, `apiClient.js` (`credentials: 'same-origin'`, `X-CSRF-Token` from `cwp_stf_csrf`, purges legacy `cwp_staff_token` keys) | **Verified** (`test_phase9_staff_pwa.js` #2, `test_phase9_browser_e2e.js` #1) | Live staging HTTPS `Secure` cookie behavior on iOS Safari & Android Chrome PWA standalone mode |
| **Today Screen** | `staff-react/src/modules/TodayPage.jsx`, `useStaffRoster.js` (shows identity, zone, attendance check-in/out status, route progress, next actionable stop, sync summary; optional `/api/v1/workforce/me/today` call) | **Verified in mocked Chrome** | Live DB roster + `/api/v1/workforce/me/today` integration once `056` is wired (currently in-memory) |
| **Assigned Jobs (DCC & Special)** | `staff-react/src/modules/JobsPage.jsx` (DCC stop sequence + Special Jobs `enrollSpecialJob`, `startSpecialJob`, `completeSpecialJob`) | **Verified in mocked Chrome** | Live multi-stop route with real photos & Cloudinary upload/CDN roundtrip |
| **Work Completion & Proof / Exceptions** | `JobsPage.jsx` (photo capture `<input capture>`, `carNotPresent` toggle, `failServiceJob` reasons `customer_unavailable`, `reschedule_requested`, duplicate guard) | **Verified in mocked Chrome** | Real mobile camera capture (`image/jpeg`/`webp`/`heic` conversion check — note `mediaSecurityService` only permits JPEG/PNG/WebP!) & poor-network upload behavior |
| **Attendance Check-In / Check-Out** | `staff-react/src/modules/AttendancePage.jsx` (selfie photo + browser geolocation + `getOrCreateDeviceId` + duplicate guard) | **Verified in mocked Chrome** (`test_phase9_browser_e2e.js` #2) | Real GPS permission prompts, geofence accuracy, and iOS Safari camera/GPS quirks |
| **Offline IndexedDB Queue** | `staff-react/src/lib/offlineStore.js` (`cwp_staff_react_offline_v1`, stores `authorizedRoster` + `syncQueue`, scrubbed fields, preserved across logout/reload) | **Verified with real IndexedDB** (`test_phase9_browser_e2e.js` #3) | Quota/eviction resilience on iOS Safari (7-day ITP eviction if not installed to Home Screen) & large base64 photo memory footprint |
| **Sync, Retry & Conflict Handling** | `staff-react/src/lib/syncEngine.jsx` (online listener, batches `daily_clean` & `special_complete` to `syncCompletions` with `clientMutationId`; sequential `attendance_*` & `failServiceJob`; `sync_failed` + Retry/Discard in `ProfilePage.jsx`) | **Verified in mocked Chrome** (`test_phase9_browser_e2e.js` #4, #5) | Live PostgreSQL `clientMutationId` idempotency replay & server conflict scenarios under real intermittent 3G/4G drops |
| **PWA Manifest & SW Isolation** | `staff-react/public/manifest.json` (`start_url: /staff/react`, `scope: /staff/react`), `staff-react/public/sw.js` (`cwp-staff-react-v1.0.0`, `Service-Worker-Allowed: /staff/react`, never caches `/api`, `/admin`, `/staff`) | **Verified** (`test_phase9_staff_pwa.js` #1, #4, #5) | Real installability & offline cold-boot test on Android Chrome & iOS Home-Screen WebApp |
| **Staff Authorization & Privacy** | `scrubRosterForOffline` strips salary/KYC; `ProfilePage.jsx` shows zero payroll/bank data; `orgScopeService` denies `workforce.payroll.*` | **Verified** (`test_phase9_staff_pwa.js` #3, `test_phase9_browser_e2e.js` #1, `test_phase7` #9) | Live cross-staff IDOR test against staging Neon DB |
| **Live GPS Ping Telemetry & Leave UI** | Remains in Vanilla `public/js/staff-portal.js` (`/api/staff-ping-stream`); leave requests exist only in in-memory `workforceRouter.js` | **Not in React Staff PWA** | Decide parity timeline (`Stage 6` of `CWP_PHASE_9_MIGRATION_PLAN.md`) before retiring Vanilla `/staff` |
| **Vanilla `/staff` Transitional Cookie Switch (`UX-SEC-01`)** | `public/js/staff-portal.js` still stores `cwp_staff_token` in `localStorage`/`sessionStorage` (`lines 30, 198-201`) | **Pending staging verification** | Complete `UX-SEC-01` 6-point staging check or retire Vanilla `/staff` via React cutover |

---

## 2. Remaining Acceptance Checklist (Do Not Repeat Mocked Chrome Tests)

All items below are **required before declaring React Staff PWA production-ready or retiring Vanilla `/staff`**:

### A. Physical Android Chrome Verification (Standalone Installed PWA)
- [ ] **A1. Installability & Scope Isolation:** Open `https://<staging-host>/staff/react`, install to Android Home Screen, verify `manifest.json` (`CWP Staff`), confirm SW registration scope is `/staff/react` and does **not** interfere with `/staff` (`sw.js`) or `/admin` (`admin-sw.js`).
- [ ] **A2. Auth & Cookie Persistence:** Sign in with 4/5/6-digit PIN; verify `cwp_stf_sess` (`HttpOnly`) and `cwp_stf_csrf` work over HTTPS; close & reopen installed PWA to confirm session persists; verify `localStorage` and `sessionStorage` contain zero tokens or PINs.
- [ ] **A3. Camera & Image Format Compatibility:** Capture live rear-camera photo on DCC completion and front-camera selfie on Attendance check-in (`<input type="file" accept="image/*" capture>`). Confirm Android camera output passes `mediaSecurityService` JPEG/PNG/WebP magic-byte validation and uploads cleanly under `5 MB`.
- [ ] **A4. Real Airplane-Mode Offline Cycle:** Load Today/Jobs online, enable Airplane Mode, kill and cold-launch the PWA from Home Screen (verify offline shell loads from `sw.js`), mark 1 DCC clean + 1 `carNotPresent` + 1 attendance punch, verify `Waiting for sync` in `ProfilePage`, disable Airplane Mode, and verify automatic batch sync via `syncCompletions` with zero duplicate completions.
- [ ] **A5. Live GPS Check-In/Out:** Confirm Android geolocation permission prompt works, coordinates record in `staff_attendance_logs`, and duplicate check-in is blocked gracefully.

### B. Physical iOS Safari Verification (Browser & Add-to-Home-Screen PWA)
- [ ] **B1. Cookie & SameSite Behaviour:** Sign in on iOS Safari and Home-Screen WebApp; verify `cwp_stf_sess` and `cwp_stf_csrf` are sent on `POST /api` mutations and survive app switching.
- [ ] **B2. iOS Camera / HEIC Handling:** Capture a live photo on iOS Safari; verify whether iOS emits JPEG or HEIC/HEIF (`mediaSecurityService.js` rejects non-JPEG/PNG/WebP — if iOS emits HEIC, client-side canvas JPEG conversion is required before upload).
- [ ] **B3. iOS Offline Shell & IndexedDB Durability:** Test Home-Screen WebApp offline cold launch and IndexedDB persistence across reload/logout (`cwp_staff_react_offline_v1`).
- [ ] **B4. Safe-Area & Touch Ergonomics:** Verify bottom 3-tab bar respects `env(safe-area-inset-bottom)` (`viewport-fit=cover`), no horizontal scroll, and `>= 48px` tap targets.

### C. Security, Privacy & Staging Backend Checks
- [ ] **C1. Live Cross-Staff IDOR & Deactivation:** Against staging Neon DB, attempt Staff A completing Staff B's job/route or fetching `/uploads/<staffB_photo>` -> verify `403`; deactivate Staff A in Admin -> verify immediate session revocation (`401`/`403`) while queued offline mutations remain preserved locally without leaking to another staff login.
- [ ] **C2. Zero Salary / KYC Leakage:** Inspect network responses for `verifyStaffPin`, `getStaffData`, `getStaffServiceHistory`, and IndexedDB `authorizedRoster` on staging -> confirm zero salary, payroll, bank, Aadhaar, PAN, DL, or plaintext PIN fields.
- [ ] **C3. Cloudinary & `/uploads/*` Roundtrip:** Verify job photos uploaded via `/staff/react` render properly in Admin V2 (`Clean Reports` / `Special Jobs`) using authenticated cookie fetch (no `?token=` in URLs).

### D. Feature Parity & Governance Gates Before Retiring Vanilla `/staff`
- [ ] **D1. Decide Live GPS Telemetry (`Stage 6`):** Either port `/api/staff-ping-stream` + `recordStaffHeartbeat` into `staff-react/` or explicitly document retention/deprecation scope (`D-15`).
- [ ] **D2. Decide Leave Request & Fuel Claim Scope:** Clarify `D-10` (fuel claims) and `D-15` (offline scope & mandatory photo rules by service) before enabling staff leave/fuel tabs (`workforceRouter` currently in-memory).
- [ ] **D3. Keep Payroll Hidden:** Confirm `ProfilePage` / `TodayPage` continue to show **zero** salary/settlement data unless owner explicitly reverses `D-18`.
