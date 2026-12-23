# CWP WS-B10.3 — Staff Copy and Language Audit

**Date (`Asia/Kolkata`):** 2026-12-23  
**Goal:** Eliminate developer, database, sync-engine, and policy-code jargon from the Staff PWA so field cleaners see plain, actionable operational language.

---

## 1. Terminology Translations Implemented

| Location | Before (Technical / Jargon) | After (Field-Friendly Plain English) |
|---|---|---|
| `StaffShell.jsx` (Header pill) | `Syncing...` / `N Failed` / `N Queued` / `Online` | `Sending...` / `N Need attention` / `N Pending` / `Connected` |
| `StaffShell.jsx` (Offline banner) | `Completed stops and attendance are saved locally in IndexedDB.` | `Completed stops and attendance are saved on this phone and will send when connected.` |
| `StaffShell.jsx` (Queue banner) | `N queued action(s) failed server validation.` / `N action(s) waiting for server sync.` | `N update(s) could not be saved. Review and try again.` / `N pending update(s) waiting to send.` |
| `TodayPage.jsx` | `Route Progress`, `Pending DCC`, `Done Today`, `Special Jobs` | `Today's Progress`, `Remaining`, `Completed`, `Service Jobs` |
| `TodayPage.jsx` | `Next Actionable Stop`, `Sync & Queue Status`, `Connected to CWP Server`, `Offline Mode — IndexedDB Active`, `Latest server confirmed:` | `Next Job`, `Updates & Connection`, `Connected`, `Offline — updates saved on this phone`, `Last saved:` |
| `TodayPage.jsx` | `Check-In Required`, `Checked In (Queued)`, `Punched in at ...` | `Check In`, `Checked In (Pending)`, `Checked in at ...` |
| `JobsPage.jsx` | `Sync failed`, `Waiting for sync`, `Server confirmed`, `Queued for Sync`, `Capture Proof`, `Upload & Complete`, `Queue Offline`, `Retry Sync` | `Needs attention`, `Pending send`, `Saved`, `Pending Send`, `Complete Stop`, `Complete Job`, `Save on Phone`, `Try Again` |
| `JobsPage.jsx` | Raw lowercase `assigned` / `in_progress` / `enrolled` | Title-cased `Assigned` / `In Progress` / `Accepted` |
| `StaffSolarVisitsPanel.jsx` | `Offline mode — showing cached assigned solar visits. Completions will queue safely for sync.`, `Sync Failed`, `Waiting for Sync`, `Saved Locally`, `Discard` | `You are offline — showing saved solar visits. Completed work will send when connected.`, `Needs attention`, `Pending send`, `Saved on phone`, `Remove` |
| `AttendancePage.jsx` | `IST Date:`, `Check-In Gate`, `Shift Check-Out`, `Start Date (IST)`, `End Date (IST)`, `Check-in confirmed by server!` | `Date:`, `Daily Check-In`, `Daily Check-Out`, `Start Date`, `End Date`, `Check-in saved!` |
| `ProfilePage.jsx` | `Offline Sync Queue`, `Durable IndexedDB log — preserved across reloads & logout`, `Sync All`, `Discard`, `Retry` | `Pending Updates`, `Saved safely on this phone until sent`, `Sync Now`, `Remove`, `Try Again` |
| `ProfilePage.jsx` | Raw `daily_car_cleaning`, `car_washing` pills | `Daily Car Cleaning`, `Car Washing` |
| `ProfilePage.jsx` | `Recent Completed History`, `Server-recorded jobs from 1st of month onward`, `(D-10)`, `server-side` | `Completed Work`, `Completed jobs this month`, plain branch fuel policy note (no `D-10` or `server-side`) |
| `syncEngine.jsx` | `Server temporarily unavailable (HTTP 503). Will retry.`, `Session expired. Sign in again to sync.`, `Server rejected completion during sync.` | `Service temporarily busy. Will try again automatically.`, `Please sign in again to send pending updates.`, `Update could not be saved.` |
| `App.jsx` | `404 — Screen Not Found` | `Page Not Found` |

## 2. Post-Edit Copy Scan Verification

`Select-String` across `staff-react/src/**/*.jsx` for `IndexedDB`, `D-10`, `D-17`, `D-18`, `server-side`, `Sync Queue`, `Server confirmed`, `Check-In Gate`, and `404 —` returned **0 user-facing matches** (only 1 internal code comment in `AttendancePage.jsx:27`).

## 3. Remaining Backend-Originating Copy Observations (Documented)

- Pre-login `401` on `GET /api/v1/workforce/me/attendance` returns `"Unauthorized: Valid Admin session required"` from shared backend middleware (not surfaced to the user in UI, visible only in DevTools network tab).
- Single-device `409 Conflict` login lock message from `authSessionService.js` renders in Hindi on an otherwise English login screen.
