# CWP WS-B10.3 — Implementation Changelog

**Date (`Asia/Kolkata`):** 2026-12-23  
**Files Modified:**

1. `staff-react/src/styles/tokens.css`
   - Added `@media (prefers-reduced-motion: reduce)` rule.
2. `staff-react/src/components/ui.jsx`
   - Updated `Dialog` close (`×`) button to `min-w-11 min-h-11` (`44×44px` touch target) with centered icon styling.
3. `staff-react/src/App.jsx`
   - Replaced `404 — Screen Not Found` with `Page Not Found` / `This screen is not available.`.
   - Replaced `<Link><Button>` nested interactive element with `useLocation()` `setLocation('/today')`.
4. `staff-react/src/shell/StaffShell.jsx`
   - Translated header status pills (`Sending...`, `N Need attention`, `N Pending`, `Connected`) and removed `IndexedDB` / `server validation` jargon from the offline/queue alert banner.
5. `staff-react/src/lib/syncEngine.jsx`
   - Translated `5xx`, `401`, and `4xx` sync error messages to plain operational English (`Service temporarily busy. Will try again automatically.`, `Please sign in again to send pending updates.`, `Update could not be saved.`).
6. `staff-react/src/modules/TodayPage.jsx`
   - Replaced all nested `<Link><Button>` instances with `useLocation()` `setLocation(...)`.
   - Simplified card titles and labels (`Today's Progress`, `Remaining`, `Completed`, `Service Jobs`, `Next Job`, `Open & Complete Stop`, `Updates & Connection`, `Last saved:`), removing `IndexedDB`, `DCC`, and `Server confirmed`.
7. `staff-react/src/modules/JobsPage.jsx`
   - Refactored mobile segment bar to a full-width single-line `grid-cols-3` tab bar (`Daily (N)`, `Service (N)`, `Solar Visits`) with `role="tablist"`/`role="tab"`, and moved `Refresh` to a `44×44px` icon button beside the Search input.
   - Shortened search placeholder (`Search customer, vehicle, or address...`) to prevent truncation on `390px` viewports.
   - Replaced technical sync badges/buttons (`Needs attention`, `Pending send`, `Saved`, `Complete Stop`, `Complete Job`, `Save on Phone`, `Try Again`) and title-cased special job statuses.
8. `staff-react/src/modules/StaffSolarVisitsPanel.jsx`
   - Added `visitStatusLabel()` to title-case status badges (`Assigned`, `In Progress`, `Customer Unavailable`, `Missed`).
   - Replaced technical offline/sync copy and standardized both modals to use `Dialog`'s `footer` prop and `Select` component.
9. `staff-react/src/modules/AttendancePage.jsx`
   - Replaced `Check-In Gate`, `Shift Check-Out`, `IST Date:`, `Start Date (IST)`, `End Date (IST)`, and server/queue jargon with plain field copy (`Daily Check-In`, `Daily Check-Out`, `Date:`, `Start Date`, `End Date`, `Saved on phone. Will send when connected.`).
10. `staff-react/src/modules/ProfilePage.jsx`
    - Added `formatCapabilityLabel()` and `formatStatusLabel()` to render human-readable capability pills (`Daily Car Cleaning`, `Car Washing`) and title-cased statuses.
    - Renamed `Offline Sync Queue` → `Pending Updates` (removed `IndexedDB`), `Recent Completed History` → `Completed Work` (added explicit empty-state text and `min-w-11` on `All` filter pill), `Fuel & Travel Claims` → `Fuel Claims` (enabled `compact` on `Claim Date` `DatePicker`, removed `(D-10)` and `server-side`).
    - Removed redundant `App Controls` / duplicate `Sign Out` card.
11. `package.json`
    - Reconciled `"test"` script to run the 10 active current-architecture test suites (replacing retired pre-PostgreSQL `cwp.setDataFile` / `local_data.json` scripts).
12. `public/staff-react/`
    - Rebuilt production Staff PWA bundle via `npm run build:staff` (`106 modules transformed`, `index-OgIC-c3g.js`).
