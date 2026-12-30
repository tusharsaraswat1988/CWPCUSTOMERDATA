# CWP Staff App 2.0 — Forensic Audit Report (Phase 0)

**Date:** 2026-12-30  
**Repository:** `tusharsaraswat1988/CWPCUSTOMERDATA` (`e:\CWP DATA APP`, HEAD `2f690c0`)  
**Environment Audited:** Local working tree + DB-DEV (`ep-weathered-frost-bi6gwflo`, `neondb`). Production (`ep-still-block-bifdmum1`) untouched / offline.  
**Authoritative Baseline:** `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` (v1.2), `CWP_CANONICAL_ARCHITECTURE_MAP.md`, `CWP_TARGET_UX_ARCHITECTURE.md`, `CWP_STAFF_LIVE_CAMERA_EVIDENCE_SECURITY_REPORT.md`, `AGENTS.md`.

---

## 1. Executive Summary

The existing CWP Staff PWA (`staff-react/`, React 19 + Vite 6 + Tailwind v4) and canonical Express `/api/v1/*` backend are structurally sound in core areas (RBAC/D-17 scoping, D-18 payroll isolation, `scrypt:` PIN hashing, `HttpOnly` cookie + CSRF double-submit, live-camera-only evidence capture with server-side `sharp` pixel dHash, single-use capture sessions, and idempotent completion sync).

However, forensic verification **confirmed 10 defects** — including **4 P0 critical** and **3 P1 high** findings affecting **duty-bounded tracking**, **GPS queue data integrity**, **offline authorization expiry**, **off-duty admin ping privacy**, and **regression gate coverage** — that must be remediated before introducing the Capacitor Android container.

---

## 2. Repository & Database Baseline

- **HEAD commit:** `2f690c0` — `feat(evidence): add sharp server-side pixel dHash and record Railway 0c9afbe verification`
- **Pre-existing uncommitted working-tree changes (preserved untouched):**
  - Modified: `CWP_IMPLEMENTATION_CHANGELOG.md`, `tests/test_b6_b_solar_contracts_visits.js`, `tests/test_booking_cancel_and_settle_qa.js`, `tests/test_phase1b_financial_integrity.js`
  - Untracked: `CWP_PHASE3_*.md`, `CWP_PHASE4_*.md`, `cwp customer data app/`
- **DB-DEV verified tables & row counts (read-only inspection):**
  - `staff` (51), `staff_auth`, `auth_sessions` (420), `staff_attendance_logs` (17), `staff_locations` (23), `staff_tracking_current`, `staff_stoppages`, `staff_location_pings` (7), `staff_tracking_events`, `evidence_capture_sessions` (0), `service_evidence_records` (0), `staff_push_subscriptions`, `leave_requests`, `fuel_claims`, `app_settings`.
  - **Not yet present:** `staff_devices`, `duty_sessions`, `sync_receipts` (planned for Android container phases — extend existing tables first where possible).
- **Schema notes:**
  - `auth_sessions` already stores `device_id`, `device_label`, `browser`, `os`, `trusted_device_id`, `last_activity_at`.
  - `staff_locations` already stores `client_event_id`, `device_id`, `app_version`, `network_type`, `connectivity_status`, `permission_status`, `is_valid_fix`, `accuracy_tier`.
  - `staff_location_pings` stores `staff_id`, `requested_by`, `status`, `latitude`, `longitude`, `accuracy`, `requested_at`, `responded_at`, `expires_at` (no `duty_session_id` / `source_platform`).

---

## 3. Baseline Test Execution Results

| Suite | Command | Result |
|---|---|---|
| Evidence capture security | `node --test tests/evidence-capture-security.test.js` | **12/12 PASS** |
| Staff auth & D-17/CSRF | `node tests/test_wp02_staff_me_today_auth.js` | **7/7 PASS** |
| `display_pin` security | `node tests/test_b10_7_display_pin_security.js` | **3/3 PASS** |
| Staff TypeScript check | `npm run typecheck:staff` | **PASS** (0 errors) |
| Staff i18n encoding | `node scripts/check-staff-i18n.cjs` | **PASS** |
| Staff workflow UI (390/768/1440 light/dark) | `node tests/test_staff_workflow_ui.cjs` | **PASS** |
| Voice assistant unit | `node tests/test_attendance_voice_assistant_unit.mjs` | **7/7 PASS** |
| Tracking intelligence | `node tests/test_staff_tracking_intelligence.js` | **23/23 PASS** |
| Tracking V1 API & spatial | `node tests/test_staff_tracking_api.js` | **23/23 PASS** |

---

## 4. End-to-End Workflow Trace Summary

| Workflow | Frontend Source | API Contract | Backend Service / Repo | DB Tables |
|---|---|---|---|---|
| Login / Logout / Lockout / Single-device | `StaffLoginGate.jsx`, `staffAuthContext.jsx` | `POST /api/v1/auth/staff/login`, `/logout`, `GET /session?actor=staff` | `authSessionService.js`, `authService.js`, `staffAuthRepo.js`, `authSessionsRepo.js` | `staff`, `staff_auth`, `auth_sessions` |
| Attendance Check-in / Check-out | `AttendancePage.jsx` | `GET /me/attendance`, `POST /me/attendance/checkin`, `/checkout` | `staffAttendanceService.js`, `geofenceService.js`, `staffAttendanceRepo.js` | `staff_attendance_logs` |
| Today & Assignments | `TodayPage.jsx`, `useStaffRoster.js` | `GET /me/today`, `GET /me/roster`, `POST /me/assignments/:id/accept` | `staffPortalService.js`, `workforcePgRepo.js` | `staff`, `dcc_daily_jobs`, `service_jobs`, `work_occurrences` |
| DCC / Car Wash / Detailing / Solar | `JobsPage.jsx`, `StaffSolarVisitsPanel.jsx` | `/me/dcc-completions`, `/bookings/special-jobs/:id/*`, `/me/solar-visits/*` | `dccExecutionService.js`, `specialJobsService.js`, `solarContractLifecycleService.js` | `dcc_daily_jobs`, `service_jobs`, `work_occurrences` |
| Live-Camera Evidence & Anti-Fraud | `LiveCameraCaptureDialog.jsx`, `ui.jsx` | `GET /me/evidence/policy`, `POST /me/evidence/sessions`, `POST /evidence/:id/invalidate` | `evidenceSecurityService.js`, `imageIntegrityService.js` | `evidence_capture_sessions`, `service_evidence_records` |
| Offline Storage & Sync | `offlineStore.js`, `syncEngine.jsx` | `POST /me/sync-completions` | `offlineSyncService.js` | `dcc_daily_jobs`, `service_jobs` |
| Foreground Tracking & Pings | `trackingEngine.jsx`, `geolocation.js` | `/api/v1/tracking/me/*`, `/api/v1/tracking/staff/:id/ping` | `trackingRouter.js`, `staffTrackingRepo.js` | `staff_locations`, `staff_tracking_current`, `staff_stoppages`, `staff_location_pings`, `staff_tracking_events` |
| Handovers, Leave & Fuel Claims | `TodayPage.jsx`, `AttendancePage.jsx`, `ProfilePage.jsx` | `/me/pending-handovers`, `/workforce/leave-requests`, `/payroll/me/fuel-claims` | `workforceRouter.js`, `payrollRouter.js` | `leave_requests`, `fuel_claims` |
| Notifications & Push | `staffNotifications.jsx`, `attendanceReminders.jsx` | `GET /me/events` (SSE), `/me/push/*` | `staffPushService.js` | `staff_push_subscriptions` |
| Admin Live Tracking | `StaffTrackingPage.jsx`, `TrackingMap.jsx` | `GET /api/v1/tracking/live`, `/stoppages`, `/staff/:id/history`, `/timeline` | `trackingRouter.js`, `staffTrackingRepo.js` | `staff_tracking_current`, `staff_locations`, `staff_stoppages`, `service_jobs` |

---

## 5. Confirmed Forensic Findings

| ID | Severity | Finding | Confirmed Root Cause & Source Reference | Remediation Phase |
|---|---|---|---|---|
| **F-01** | **P0** | Tracking not bound to active attendance / duty session | `staff-react/src/lib/trackingEngine.jsx` (lines 56–295) starts heartbeats and ping polling whenever `isAuthenticated` is true within `workHourStartIst`..`workHourEndIst`. It never checks whether the staff member has checked in and has not checked out today. | Phase 1 (Fix now) |
| **F-02** | **P0** | Concurrent GPS queue-clear data loss | `staff-react/src/lib/trackingEngine.jsx` (lines 74–89): `flushLocationQueue()` reads `queued`, awaits `POST /api/v1/tracking/me/locations/batch`, then calls `writeLocationQueue(staffId, [])`, erasing any points appended while the upload was in-flight. It also ignores per-item `results` from the batch API. | Phase 1 (Fix now) |
| **F-03** | **P1** | `localStorage` GPS queue capped at 100 points + read-modify-write race | `staff-react/src/lib/trackingEngine.jsx` (lines 17, 36–53): Synchronous `localStorage` queue drops oldest points beyond 100 with no warning or durability guarantee. Move to IndexedDB (`offlineStore.js`) with a larger durable cap (e.g., 1,000 points) and per-`clientEventId` removal. | Phase 1 (Fix now) |
| **F-04** | **P0** | Offline authorization restoration has no expiry TTL or re-verification state | `staff-react/src/lib/staffAuthContext.jsx` (lines 90–128): Restores `authState = 'authenticated'` offline whenever `cwp_react_staff_hint` and cached roster exist, with zero TTL check on `cached.cachedAt` and no re-verification when returning online or resuming tab visibility. | Phase 1 (Fix now) |
| **F-05** | **P0** | Admin on-demand location ping lacks duty-window / attendance enforcement | `routes/v1/trackingRouter.js` (lines 953–959) and `db/repositories/staffTrackingRepo.js` (lines 1285–1308): `createLocationPing()` creates a pending ping for any staff member 24/7 regardless of whether they are checked in (on duty) or checked out (off duty). | Phase 1 (Fix now) |
| **F-06** | **P1** | Browser foreground-only tracking (PWA platform limitation) | `staff-react/src/lib/trackingEngine.jsx` (line 149) skips heartbeats when `document.visibilityState === 'hidden'`. Browsers suspend JS timers in background/screen lock. Requires native Android `FOREGROUND_SERVICE_LOCATION` in Phase 4+. | Phase 4 (Android) |
| **F-07** | **P1** | No dedicated comprehensive staff regression gate in root `package.json` | `package.json` `test` script runs only `test_wp02_staff_me_today_auth.js`, omitting evidence security, `display_pin`, tracking intelligence/API, i18n, UI, and voice assistant tests. | Phase 1 (Fix now) |
| **F-08** | **P2** | Monolithic `JobsPage.jsx` (86 KB, single component) | `staff-react/src/modules/JobsPage.jsx` (86,002 bytes) contains DCC, One-Time Car Wash, Detailing, and Solar Visit workflows inside one component. | Phase 2 (Follow-up) |
| **F-09** | **P2** | Minor `syncEngine.jsx` hygiene defects | Duplicate `invalidateQueries` calls for `['staff-today-v1']` and `['staffSolarVisits']` (lines 210–215); missing `recordLastSynced` in `executeOrQueue` dependency array. | Phase 1 (Fix now) |
| **F-10** | **P2** | Hardcoded English `backgroundNote` in `trackingEngine.jsx` | `trackingEngine.jsx` line 298 exposes hardcoded English text instead of i18n-friendly copy. | Phase 1 (Fix now) |

---

## 6. Security & Privacy Assessment

- **Strengths verified:** `scrypt:` PIN hashing, `display_pin = NULL`, zero PIN leaks in frontend bundles, D-17 RBAC/org containment, D-18 payroll isolation, `HttpOnly` cookie + `X-CSRF-Token`, live-camera-only evidence capture with server-side `sharp` pixel dHash and single-use capture sessions.
- **Privacy defect to fix immediately (`F-01`, `F-05`):** Background/on-demand GPS tracking MUST be strictly bounded to authorized active duty sessions (checked in and not checked out) and immediately stop upon checkout, logout, revocation, or duty expiration.
- **Offline security defect to fix immediately (`F-04`):** Offline session continuity must enforce an explicit TTL (default 24 hours from `cachedAt`) and re-validate against `/api/v1/auth/session?actor=staff` when connectivity returns.

---

## 7. Next Step (Phase 1 Remediation Gate)

Fix **F-01, F-02, F-03, F-04, F-05, F-07, F-09, F-10**, add targeted regression tests for each, rebuild `staff-react`, verify across `320`–`768px` viewports (light/dark, EN/HI), and pass the new `npm run test:staff` gate before starting Phase 2/3 Android container work.
