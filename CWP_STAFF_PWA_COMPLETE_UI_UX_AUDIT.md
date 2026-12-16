# CWP Staff PWA Complete UI/UX Browser Audit

**Document ID:** `CWP_STAFF_PWA_COMPLETE_UI_UX_AUDIT`  
**Audit Date (`Asia/Kolkata`):** `2026-12-16 19:00 +05:30`  
**Targets Audited:**
1. **Live Production (`https://cwpdetailers.in/staff/react`):** Read-only unauthenticated browser audit across 6 viewports (`360x780`, `375x812`, `390x844`, `430x932`, `768x1024`, `1280x800`), manifest/SW check, and login form/touch-target audit (zero failed PIN submissions; `STF01`–`STF04` device locks untouched).
2. **Isolated Local Browser Environment (`public/staff-react` + Chromium Playwright):** Full authenticated Staff PWA audit across `/today`, `/jobs`, `/attendance`, `/profile` + offline IndexedDB queue, `syncCompletions` reconnection, conflict retry, and `D-18` zero-salary isolation across all 6 viewports (`24` route×viewport combinations).

*(Note: Physical Android Chrome & iOS Safari field hardware testing remains queued for the owner's 72-hour stability phase; this report documents real Chromium live and isolated browser verification only.)*

---

## 1. Live Production Inspection (`https://cwpdetailers.in/staff/react`)

- **Routing & Assets:** `/staff` still serves Legacy `Index.html` (`staff-portal.js?v=3.7.5`); React Staff PWA is only served at `/staff/react` (`<Router base="/staff/react">`). All JS/CSS/font/logo assets loaded HTTP `200` with `0` console errors.
- **PWA Manifest (`/staff/react/manifest.json`):** HTTP `200`, valid JSON with `id`, `start_url`, `scope` set to `/staff/react` (requires migration to `/staff` when root-replacing `/staff`).
- **CRITICAL Auth Cross-Contamination Bug Observed Live:** When an Admin browser session (`cwp_adm_sess`) already exists in the same browser and visits `/staff/react`, `StaffAuthContext.checkSession()` calls `getStaffData` (`actor: 'admin_or_staff'`), which accepts `cwp_adm_sess` and returns `STF01`, immediately followed by `getStaffAttendanceStatus` (`401`) and `GET /api/v1/workforce/me/today` (`403`) — bouncing the user back to `StaffLoginGate` with an error alert `"Unauthorized: Valid Staff session required"` on initial load.
- **Login Form & Touch Targets:**
  - Inputs (`Registered Mobile Number *`, `Staff PIN *`) are `44px` tall; `Sign In` button is `48px` tall; PIN toggle works cleanly.
  - `Show PIN` / `Hide PIN` toggle button measures `32x38px` (`< 44px`).
  - `Classic Staff App` link measures `90x16px` and links back to `/staff`.
  - `cwp-logo.png` inside `bg-[#0E141B]` blends the dark navy logo border into the dark container.

---

## 2. Isolated Authenticated Staff PWA Audit (`Today`, `Jobs`, `Attendance`, `Profile`)

Verified via `tests/test_phase9_browser_e2e.js` (`5/5 PASS`) and `audit_staff_viewports.js` (`24/24` viewport×route checks):

| Screen | Verified Flows & Capabilities | Observed UI/UX & Functional Defects |
|---|---|---|
| **Auth Gate (`StaffLoginGate.jsx`)** | Mobile + 4–6 digit PIN validation, `HttpOnly` `cwp_stf_sess` + `X-CSRF-Token`, zero tokens/PINs in `localStorage`/`sessionStorage`, invalid credential error handling. | 1. Post-login `StaffAuthContext.login()` does not hydrate `designationName`, `weeklyOff`, or `serviceCapabilities` until reload (`Field Crew` fallback shown instead of `Cleaner`).<br>2. `Show PIN` button `< 44px` (`32x38px`); coexistence link to `/staff`. |
| **Today (`/today`)** | Attendance check-in status card, DCC route progress bar + counts (`Pending DCC`, `Done Today`, `Special Jobs`), `Next Actionable Stop` CTA, `Sync & Queue Status` card. | `Check In` / `All Jobs` `sm` buttons render at `40px` height (`< 44px`); `<Link>` wrapper around primary CTA measures `21px` inline box without `block w-full`. |
| **Jobs (`/jobs`)** | Daily Route vs Service Jobs segments, live search, `Capture Proof` DCC modal (`Car Not Present` checkbox + reason dropdown), Special Job `Accept`/`Start Job`/`Complete`/`Exception`, IndexedDB offline queue + `clientMutationId` idempotent sync. | 1. **Missing Photo Preview:** Neither DCC proof dialog nor Special Complete dialog displays an `<img>` thumbnail preview of the selected/captured photo before submission (unlike `AttendancePage`).<br>2. Segment toggle buttons (`Daily Route` / `Service Jobs`) measure `32px` height (`< 44px`).<br>3. `Refresh` `sm` button measures `40px` height. |
| **Attendance (`/attendance`)** | IST date & Check-In/Check-Out times, GPS capture with graceful denial fallback, live selfie capture + preview, duplicate punch prevention, offline queue support. | All core flows pass; button sizes `>= 44px`. |
| **Profile (`/profile`)** | **D-18 Enforced:** `0` salary, stipend, or payroll figures rendered even when injected by server; IndexedDB Offline Sync Queue inspector with `Sync failed` error + `Retry` + `Discard`; Recent Completed History; Sign Out. | Coexistence button `"Switch to Classic Staff App"` links to `/staff`. |
| **Shell (`StaffShell.jsx`)** | Sticky `#0E141B` header, Online/Offline/Queued sync badge, 4-tab bottom nav (`64px` height, `>= 80x64px` targets, safe-area inset). | Topbar `logout` icon button measures `36x42px` (`< 44px`); `Online` status pill button measures `58x24px`. |

---

## 3. Multi-Viewport Responsive Matrix (`360px` to `1280px`)

| Viewport | `/today` Overflow | `/jobs` Overflow | `/attendance` Overflow | `/profile` Overflow | `D-18` Salary Leak |
|---|---:|---:|---:|---:|---:|
| `360x780` (Small Android) | `false` (`360/360`) | `false` (`360/360`) | `false` (`360/360`) | `false` (`360/360`) | `false` |
| `375x812` (iPhone SE/mini) | `false` (`375/375`) | `false` (`375/375`) | `false` (`375/375`) | `false` (`375/375`) | `false` |
| `390x844` (iPhone 14) | `false` (`390/390`) | `false` (`390/390`) | `false` (`390/390`) | `false` (`390/390`) | `false` |
| `430x932` (Large Mobile) | `false` (`430/430`) | `false` (`430/430`) | `false` (`430/430`) | `false` (`430/430`) | `false` |
| `768x1024` (Tablet) | `false` (`768/768`) | `false` (`768/768`) | `false` (`768/768`) | `false` (`768/768`) | `false` |
| `1280x800` (Desktop) | `false` (`1280/1280`) | `false` (`1280/1280`) | `false` (`1280/1280`) | `false` (`1280/1280`) | `false` |
