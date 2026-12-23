# CWP WS-B10.3 — Staff Offline Experience Audit

**Date (`Asia/Kolkata`):** 2026-12-23  
**Scope:** `staff-react/src/lib/offlineStore.js`, `syncEngine.jsx`, `apiClient.js`, `staffAuthContext.jsx`, `hooks/useStaffRoster.js`, `public/sw.js`, and backend `services/offlineSyncService.js`, `staffAttendanceService.js`, `solarContractLifecycleService.js`.

---

## 1. End-to-End Offline Reliability Verification

| Capability | Implementation & Verification | Result |
|---|---|---|
| **Authorized Roster Persistence** | `offlineStore.scrubRosterForOffline()` strips salary/KYC/secrets before caching `authorizedRoster` in IndexedDB (`cwp_staff_react_offline_v1`). `useStaffRoster.js` falls back to cache on `isNetworkOfflineError`. | **PASS** |
| **Solar Visit Cache** | `saveAuthorizedSolarVisits()` / `loadAuthorizedSolarVisits()` persist assigned Solar AMC visits for offline viewing (`StaffSolarVisitsPanel.jsx`). | **PASS** (`test_b9_7_gap_closure.js`) |
| **Logout / Reload Safety** | `clearRosterCacheOnLogout()` clears `authorizedRoster` and `authorizedSolarVisits` on logout while preserving `syncQueue` so unsent field work is never silently discarded. | **PASS** (`test_b8_2_isolation_and_offline.js`, `test_b9_7_gap_closure.js`) |
| **Attendance Idempotency** | `AttendancePage.jsx` holds `activeAttemptRef` per logical punch; `staffAttendanceService.js` uses `createPgIdempotencyStore` (`public.idempotency_keys`) to prevent duplicate check-in/out or photo re-upload on replay. | **PASS** (`test_b9_7_gap_closure.js`) |
| **Job & Solar Completion Idempotency** | `syncEngine.executeOrQueue()` attaches UUID `clientMutationId`. `offlineSyncService.js` checks `findByClientMutationId` and refuses to overwrite `verified`/`completed` jobs. `solarContractLifecycleService.completeVisit` verifies `work_status` and `clientMutationId` inside `FOR UPDATE` TX. | **PASS** (`test_b8_2_isolation_and_offline.js`, `test_b9_7_gap_closure.js`) |
| **Transient 5xx & 401 Recovery** | `syncEngine.jsx` keeps `5xx`/network/`AbortError` and `401` items in `waiting_sync` (with `"Service temporarily busy. Will try again automatically."` / `"Please sign in again to send pending updates."`), never marking transient errors as `sync_failed`. | **PASS** (`test_b8_2_isolation_and_offline.js` Playwright 503 → 200 recovery) |
| **Failed Action Handling (`4xx`)** | Domain rejections mark `sync_failed` (`Needs attention`) with surfaced reason and explicit `Try Again` / `Remove` actions in `JobsPage`, `AttendancePage`, `StaffSolarVisitsPanel`, and `ProfilePage`. | **PASS** |
| **Offline Status Clarity** | Updated all offline/queue indicators to plain English (`Connected`, `Offline (N)`, `N Pending`, `N Need attention`, `Saved on phone`, `Pending send`, `Saved`, `Last synced:`). Removed all visible `IndexedDB` references. | **PASS** |

## 2. Browser Offline Emulation Note

- In the interactive `webview_browser` subagent, `context.setOffline()` and `page.route()` are not exposed by the host runtime (`page.context()` provides `pages`, `newPage`, `waitForEvent` only).
- Full Chromium offline emulation (`setOffline(true)` → IndexedDB write → `page.reload()` → HTTP `503` interception → `online` recovery → `Sync Now` → `Last synced:`) was verified end-to-end via Playwright in `node tests/test_b8_2_isolation_and_offline.js` (**4/4 PASS**, exit `0`) after the final build.
