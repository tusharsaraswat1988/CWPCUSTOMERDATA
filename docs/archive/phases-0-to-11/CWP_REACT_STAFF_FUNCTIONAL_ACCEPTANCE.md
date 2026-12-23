# CWP React Staff PWA Functional Acceptance Report

**Document ID:** `CWP_REACT_STAFF_FUNCTIONAL_ACCEPTANCE`  
**Date (`Asia/Kolkata`):** `2026-12-16 15:40 +05:30`  
**URL Tested:** `http://127.0.0.1:3199/staff/react` (`staff-react/` -> `public/staff-react/`)  
**Viewport:** Mobile `390x844` (Chromium)

---

## 1. Screen & Workflow Verification

| Screen / Capability | Status | Evidence & Observations | Screenshot |
|---|---|---|---|
| **Login (`StaffLoginGate.jsx`)** | **PASS** | Mobile + 4–6 digit PIN (`STF01`: `9876543210` / `1234`) authenticates via `HttpOnly` cookie + CSRF; zero `localStorage`/`sessionStorage` token storage | `staff_01_login.png` |
| **Today (`TodayPage.jsx`)** | **PASS** | Renders staff identity (`Demo Cleaner`, `STF01`), `Check-In Required` badge, Route Progress (`0 / 0`), Next Actionable Stop, and Sync & Queue Status (`Waiting for sync: 0`) | `staff_02_today.png` |
| **Jobs (`JobsPage.jsx`)** | **PASS** | Renders DCC & Special Jobs empty state (`No DCC stops assigned`) cleanly with 0 uncaught JS errors | `staff_03_jobs.png` |
| **Attendance (`AttendancePage.jsx`)** | **PASS** | Renders `Today's Attendance` punch-in/out gate; underlying `getStaffAttendance` returns `500` when `DATABASE_URL` is unset | `staff_04_attendance.png` |
| **Profile (`ProfilePage.jsx`)** | **PASS** | Renders `Demo Cleaner`, `STF01`, `Active` badge, Offline Sync Queue status, `Switch to Classic Staff App`, `Sign Out`, and zero salary/payroll data (`D-18` compliant) | `staff_05_profile.png` |
| **Offline Queue & Sync** | **PASS (Mocked E2E)** | `test_phase9_browser_e2e.js` (5/5 PASS) verifies IndexedDB queueing (`cwp_staff_react_offline_v1`) and reconnection batch sync with `clientMutationId` | — |
| **PWA Manifest & SW Isolation** | **PASS** | `test_phase9_staff_pwa.js` (5/5 PASS) verifies `/staff/react/manifest.json` and `/staff/react/sw.js` (`Service-Worker-Allowed: /staff/react`) | — |

---

## 2. Observed Local Gaps & Pending Items
1. `GET /api/v1/workforce/me/today` returns `403 Forbidden` for staff cookie sessions in local DB-less mode; Today/Jobs still function via `POST /api` (`getStaffData`).
2. `local_data.json` ships with `staffList: []`; local Staff login requires creating a staff member first via Admin (`saveStaffMember`).
3. **Physical Device Acceptance:** Real Android Chrome & iOS Safari camera/HEIC, GPS ping telemetry (`D-15`), and HTTPS `Secure` cookie verification remain pending staging + physical device testing.

---

## 3. Sprint Update (`WP-02`, `WP-03`, `WP-04` — `2026-12-16 16:15 +05:30`)
- **`/api/v1/workforce/me/today` Fixed (`WP-02`):** Verified returning `200 OK` during live Playwright Staff PWA journey (`sprint_staff_today.png` .. `sprint_staff_profile.png`) + Sign Out verified.
- **Admin & Staff Action Matrix:** Extracted and verified all 68 Admin React queries/mutations across 12 routes and 12 Staff React queries/mutations across 4 pages.

---

## 4. Business Workflow Acceptance Update (`2026-12-16 16:00 +05:30`)
- **Isolated Server (`http://127.0.0.1:3299`, `390x844`):** Verified `401` wrong-PIN alert, `409 Conflict` single-device lock enforcement (`TEST-STF01`), and full `Today`, `Jobs` (empty state), `Attendance`, `Profile` (`D-18` zero salary), and `Sign Out` journey using `TEST-STF03` (`test-artifacts/acceptance-2026-12-16/`).
- **Defect Logged (`DEF-WF04-01`):** When both Admin (`cwp_sess`) and Staff (`cwp_staff_sess`) cookies share the same origin (`127.0.0.1:3299`), `/api/v1/workforce/me/today` resolves `actor: "admin"` first and returns `403 ROLE_PERMISSION_DENIED`. Full details in `CWP_BUSINESS_WORKFLOW_ACCEPTANCE_REPORT.md`.
