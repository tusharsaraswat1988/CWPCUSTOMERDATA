# CWP WS-B10.3 — Staff Product & UX Audit

**Date (`Asia/Kolkata`):** 2026-12-23  
**Scope:** Field cleaner daily workflow clarity, visual hierarchy, redundant UI removal, and accessibility across all Staff PWA screens.

---

## 1. Operational Priority Alignment

| Priority Need | Screen(s) | Pre-Redesign State | Post-Redesign State |
|---|---|---|---|
| **1. Attendance status & Check-In** | `TodayPage`, `AttendancePage` | `Check-In Required`, `Check-In Gate`, `Punched in at ...`, `IST Date:` | Clear `Check In` / `Checked In` badge, `Daily Check-In`, `Take a quick selfie to record your attendance.` |
| **2. Today's progress & Next job** | `TodayPage` | `Route Progress`, `Pending DCC`, `Done Today`, `Special Jobs`, `Next Actionable Stop` | `Today's Progress`, `Remaining`, `Completed`, `Service Jobs`, `Next Job`, `Open & Complete Stop` |
| **3. Job tabs & Search** | `JobsPage` | 3 tabs + `Refresh` on one row wrapped onto 2–3 lines on mobile (`Daily / Route (0)`); truncated search placeholder | Single-line full-width 3-tab bar (`Daily (0)`, `Service (0)`, `Solar Visits`) + clean Search & `44×44` Refresh icon row |
| **4. Solar Visits clarity** | `StaffSolarVisitsPanel` | Lowercase raw status (`assigned`), `Confirm Complete` inline buttons without `Dialog` footer | Title-cased `Assigned` / `In Progress` / `Customer Unavailable` badges, standardized `Dialog` footer |
| **5. Updates & Offline status** | `StaffShell`, `TodayPage`, `ProfilePage` | Exposed `IndexedDB`, `Offline Sync Queue`, `Server confirmed`, `Sync failed` | Plain-English `Connected` / `Offline` / `Pending` / `Need attention`, `Updates & Connection`, `Pending Updates` |
| **6. Completed work & Fuel claims** | `ProfilePage` | Empty grey box when no completed jobs; raw `daily_car_cleaning` pills; truncated `Claim Date`; `(D-10)` & `server-side`; duplicate `App Controls` / `Sign Out` card | Explicit empty-state message; human-readable `Daily Car Cleaning` / `Car Washing` pills; compact non-truncated `Claim Date`; plain branch policy note; redundant `App Controls` card removed (single `Sign out` in header) |

## 2. Accessibility & Semantic Fixes

1. **Removed nested interactive elements (`<button>` inside `<a>`):** Replaced `<Link><Button>` wrappers in `TodayPage.jsx` and `App.jsx` (`StaffNotFound`) with `wouter` `useLocation()` navigation handlers on `<Button>`.
2. **Dialog close button touch target:** Upgraded `Dialog` close (`×`) button in `ui.jsx` from `28×33.6px` to `44×44px` (`min-w-11 min-h-11`).
3. **Profile filter pill touch target:** Added `min-w-11` to `Completed Work` filter pills so `All` measures `44×44px` instead of `39.9×44px`.
4. **Reduced motion support:** Added `@media (prefers-reduced-motion: reduce)` in `staff-react/src/styles/tokens.css`.
5. **Single-row tab semantics:** Added `role="tablist"` and `role="tab"` + `aria-selected` to the `JobsPage.jsx` segment switcher.
