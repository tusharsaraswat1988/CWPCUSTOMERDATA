# CWP Data App — Unified Date & Time System Audit

**Branch:** `feature/unified-date-time-system`  
**Audit Date (IST):** 2026-12-19  
**Scope:** Active React Admin V2 (`admin-react/`) and Active React Staff PWA (`staff-react/`). Legacy `public/admin-v2/` is excluded and untouched.

---

## 1. Existing Architecture & Active Source Verification

Inspection of `package.json`, `vite.config.js`, `vite.staff.config.js`, and `server.js` confirms the following active frontend architecture:

| Portal | Route(s) in `server.js` | Build Config | Active Source Directory | Build Output Directory |
| :--- | :--- | :--- | :--- | :--- |
| **Admin V2 (React)** | `/admin`, `/admin/*` (compat redirect from `/admin/react`, `/admin-v2`, `/admin/v2`) | `vite.config.js` (`npm run build:admin`) | `admin-react/src/` | `public/admin-react/` |
| **Staff PWA (React)** | `/staff`, `/staff/*` (compat redirect from `/staff/react`) | `vite.staff.config.js` (`npm run build:staff`) | `staff-react/src/` | `public/staff-react/` |
| **Legacy Admin V2** | Blocked (`isBlockedLegacyStatic` + 302 redirect to `/admin`) | N/A | `public/admin-v2/` | N/A (do not modify) |

- **UI Stack:** React 19.3.1, Tailwind CSS v4 (`@tailwindcss/vite`), Material Symbols Outlined (`@font-face` in `tokens.css`), `@tanstack/react-query` v5, `wouter` v3.
- **Design System:** Material Design 3 + CWP Brand Identity (`--cwp-navy: #0E141B`, `--cwp-cyan: #05EAF5`, `--cwp-ground: #F5F7FB`, `--md-sys-color-primary: #2563EB`).
- **Date/Time Dependencies:** None (zero external libraries such as `date-fns`, `dayjs`, or `luxon`; all formatting uses native `Intl.DateTimeFormat` / `Date`).
- **Typechecking & Testing:** `staff-react` has `npm run typecheck:staff` (`staff-react/jsconfig.json`); root has Node QA scripts (`npm test`) and Playwright E2E (`playwright.config.js`, `npm run test:e2e`).

---

## 2. All Date/Time-Related Files

### Admin React (`admin-react/src/`)
1. `admin-react/src/lib/apiClient.js` — Defines `formatIstDate`, `extractIstDate`, `shiftIstDate`, `formatIstDateTime`.
2. `admin-react/src/components/ui/Input.jsx` & `index.js` — Defines `Input` and `DateTimeInput` (thin wrapper around `<input type="date">`).
3. `admin-react/src/components/EntitlementHistoryModal.jsx` — Date range filters (`type="date"`), `formatIstDate`, `formatIstDateTime`.
4. `admin-react/src/modules/BookingsPage.jsx` — Calendar date navigation, slot capacity date, booking start/end dates, reschedule date/time, operating hours `type="time"`, `type="date"` filters.
5. `admin-react/src/modules/OperationsPage.jsx` — Date range filters (`type="date"`), today/yesterday presets, scheduled date & completion timestamps.
6. `admin-react/src/modules/StaffPage.jsx` — Attendance date range (`type="date"`), check-in/check-out timestamps, leave dates, audit timestamps.
7. `admin-react/src/modules/StaffFormDialog.jsx` — Joining date (`type="date"`).
8. `admin-react/src/modules/FinancePage.jsx` — Payment date (`type="date"`), due dates, ledger timestamps.
9. `admin-react/src/modules/PayrollPage.jsx` — Payroll period/start/end dates (`type="date"`), training pay effective dates, audit timestamps.
10. `admin-react/src/modules/ContractsPage.jsx` — Contract start/end dates, inspection date (`type="date"`), next due date, validity, audit timestamps.
11. `admin-react/src/modules/CustomersPage.jsx` — Local `fmtShortDate` for `lastServiceDate`.
12. `admin-react/src/modules/CustomerProfileDrawer.jsx` — Local `fmtDate` for joined date, validity, contract dates, booking dates, scheduled dates, payment dates, audit logs.
13. `admin-react/src/modules/DashboardPage.jsx` — Dashboard operational date selector (`type="date"`) with Today reset.
14. `admin-react/src/modules/CataloguePage.jsx` — `effective_from` / `effective_to` display and `type="date"` inputs.
15. `admin-react/src/modules/PricingPackagesPage.jsx` — `effective_from` / `effective_to` display and `type="date"` inputs.
16. `admin-react/src/modules/GeofenceConfigTab.jsx` — `effective_from` / `effective_until` using `toLocalInputValue` + `type="datetime-local"`.
17. `admin-react/src/modules/SecuritySettingsPage.jsx` — Last activity, last seen, audit log timestamps (`formatIstDateTime`).
18. `admin-react/src/shell/AdminShell.jsx` — Notification timestamps (`formatIstDateTime`).

### Staff React (`staff-react/src/`)
1. `staff-react/src/lib/apiClient.js` — Defines `getTodayIst`, `formatIstTime`.
2. `staff-react/src/lib/whatsappShare.js` — `buildDccShareCaption` formats `Asia/Kolkata` time (`hour: '2-digit', minute: '2-digit', hour12: true`).
3. `staff-react/src/hooks/useStaffRoster.js` — Uses `getTodayIst()`.
4. `staff-react/src/lib/staffAuthContext.jsx` — Uses `getTodayIst()`.
5. `staff-react/src/modules/TodayPage.jsx` — Check-in timestamp (`formatIstTime`).
6. `staff-react/src/modules/JobsPage.jsx` — Job scheduled date (`String(job.scheduledDate).slice(0, 10)`), completion timestamps.
7. `staff-react/src/modules/AttendancePage.jsx` — Today IST date subtitle (`IST Date: ${todayDate}`), check-in/check-out (`formatIstTime`), leave start/end (`type="date"`).
8. `staff-react/src/modules/ProfilePage.jsx` — Sync queue timestamps (`formatIstTime`), recent completed history (`h.serviceDate`, `h.completedAt`).

---

## 3. Current Formatting Inconsistencies

1. **Misleading Function Naming (`formatIstDate`):** In `admin-react/src/lib/apiClient.js`, `formatIstDate()` returns `YYYY-MM-DD` (an ISO calendar key), not a human-readable date display.
2. **Inconsistent Date Display Formats:**
   - Most Admin modules render raw `YYYY-MM-DD` strings via `extractIstDate(...)` (e.g., `2026-12-19`).
   - `CustomerProfileDrawer.jsx` and `CustomersPage.jsx` define separate local helpers (`fmtDate`, `fmtShortDate`) rendering `19 Dec 2026` without `Asia/Kolkata`.
   - `CataloguePage.jsx` and `PricingPackagesPage.jsx` slice raw strings (`String(...).slice(0, 10)`).
   - `Staff` `JobsPage.jsx` slices `String(job.scheduledDate).slice(0, 10)`.
   - `Staff` `AttendancePage.jsx` displays `IST Date: 2026-12-19`.
3. **Inconsistent Time & Date-Time Display Formats:**
   - `admin-react/src/lib/apiClient.js` `formatIstDateTime` outputs `19 Dec 2026, 08:30 am` (missing weekday, missing seconds, lowercase `am/pm`).
   - `staff-react/src/lib/apiClient.js` `formatIstTime` outputs `08:30 am` (missing seconds, lowercase `am/pm`).
   - Standard required:
     - Date: `DD/MM/YYYY · Weekday` (e.g. `19/12/2026 · Saturday`)
     - Time: `HH:MM:SS AM/PM` (e.g. `08:30:45 AM`)
     - Date-Time: `DD/MM/YYYY · Weekday · HH:MM:SS AM/PM`
     - Compact: `19 Dec 2026`, `08:30 AM`, `19 Dec · 08:30 AM`

---

## 4. Timezone Risks Identified

1. **UTC Date Drift in `PayrollPage.jsx`:**
   - Lines 51–53 and 65 use `new Date().toISOString().slice(0, 7)` and `new Date().toISOString().slice(0, 10)`. Between `00:00` and `05:30` IST, UTC is the previous calendar day (and on the 1st of a month, the previous month).
2. **Timezone-Unaware `new Date(val)` in `CustomerProfileDrawer.jsx` & `CustomersPage.jsx`:**
   - `fmtDate` and `fmtShortDate` call `new Date(val)` and `d.toLocaleDateString('en-IN', ...)` without `timeZone: 'Asia/Kolkata'`. Date-only strings (`"2026-12-19"`) parse as UTC midnight, which shifts to the previous day in negative-UTC-offset browsers.
3. **Browser-Local Timezone in `GeofenceConfigTab.jsx`:**
   - `toLocalInputValue` uses `d.getFullYear()`, `d.getMonth()`, `d.getDate()`, `d.getHours()`, `d.getMinutes()` (browser local timezone) and submits `new Date(formState.effectiveFrom).toISOString()`. If an admin's browser is not in IST, entered times are interpreted in the browser's local timezone rather than IST.
4. **Raw String Slicing on Timestamps:**
   - `CataloguePage.jsx` L502 and `PricingPackagesPage.jsx` L462 use `String(r.effective_from).slice(0, 10)`. If the backend returns an ISO UTC timestamp (e.g. `2026-12-18T19:00:00.000Z` = `2026-12-19 00:30 IST`), `.slice(0, 10)` extracts the wrong UTC day.

---

## 5. Native Input Limitations

- `<input type="date">` is used in 11 Admin files and 1 Staff file (`AttendancePage.jsx`). It renders in the OS/browser locale (e.g., `MM/DD/YYYY` on US-English systems), lacks a unified `DD/MM/YYYY · Weekday` display, has no Today shortcut, no clear button, and no dual-calendar or preset range support.
- `<input type="time">` is used in `BookingsPage.jsx` (operating hours and reschedule time). Browser implementations vary in 12h/24h UI and lack consistent AM/PM and keyboard UX.
- `<input type="datetime-local">` is used in `GeofenceConfigTab.jsx`. It has no timezone awareness (always browser-local) and inconsistent cross-browser UI.

---

## 6. Component Reuse & Regression Risks

- **Reuse Opportunity:** Both `admin-react` and `staff-react` can share a single zero-dependency pure JS date/time core (`admin-react/src/lib/dateTime.js`, re-exported by `staff-react/src/lib/dateTime.js`), eliminating duplication while preserving separate Vite builds.
- **API Compatibility:** All API endpoints expect `YYYY-MM-DD` for date-only fields, `HH:MM` (24h) for `scheduled_time` / operating hours, and ISO-8601 UTC strings for timestamps. All new components MUST emit and accept those exact wire formats while displaying the unified IST standard in the UI.
- **Popover Clipping Risk:** `Dialog.jsx` uses `overflow-hidden` on `<dialog>` and `overflow-y-auto` on its body. Calendar/time popovers inside dialogs or table toolbars must use fixed/portal-like positioning or smart placement (e.g., `position: fixed` anchored via `getBoundingClientRect()` or native popover) so they never clip inside `<dialog>` or `overflow-x-auto` tables.
- **Staff Mobile UX Risk:** Staff PWA is mobile-first (min 44px touch targets). Pickers on Staff must fit cleanly within `360px`–`430px` viewports without horizontal overflow.

---

## 7. Proposed Implementation Plan

1. **Phase 2 (Foundation):** Create `admin-react/src/lib/dateTime.js` with strict separation between date-only calendar keys (`YYYY-MM-DD`) and instant timestamps, and re-export in `staff-react/src/lib/dateTime.js`. Keep existing `apiClient.js` exports backward-compatible.
2. **Phase 3 (Components):** Build reusable, accessible, M3-aligned components in `admin-react/src/components/ui/DateTimeControls.jsx` (exported via `components/ui/index.js`):
   - `DatePicker`, `TimePicker`, `DateTimePicker`, `DateRangePicker`, `FormattedDate`, `FormattedTime`, `FormattedDateTime`.
   - Build mobile-friendly `DatePicker` & display components in `staff-react/src/components/DateTimeControls.jsx`.
3. **Phase 4 (Admin V2):** Systematically update all Admin modules (`BookingsPage`, `OperationsPage`, `StaffPage`, `StaffFormDialog`, `FinancePage`, `PayrollPage`, `ContractsPage`, `CustomersPage`, `CustomerProfileDrawer`, `DashboardPage`, `CataloguePage`, `PricingPackagesPage`, `GeofenceConfigTab`, `SecuritySettingsPage`, `EntitlementHistoryModal`, `AdminShell`).
4. **Phase 5 (Staff PWA):** Update `TodayPage`, `JobsPage`, `AttendancePage`, `ProfilePage`, and `whatsappShare.js` (preserving offline queue & sync semantics).
5. **Phase 6 & 7 (Testing & Visual Verification):** Add comprehensive unit tests for `dateTime.js`, component/UI Playwright tests across desktop and mobile viewports, run existing test suite, build both apps, and capture visual verification evidence.
