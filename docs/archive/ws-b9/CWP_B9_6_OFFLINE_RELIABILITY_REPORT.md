# CWP WS-B9.6 — Offline Reliability Report (Staff PWA)

**Timestamp (`Asia/Kolkata`):** 2026-12-22 17:52 IST  
**Scope:** `staff-react/src/lib/offlineStore.js`, `staff-react/src/lib/syncEngine.jsx`, `staff-react/src/hooks/useStaffRoster.js`, `services/offlineSyncService.js`.

---

## 1. Durable Persistence & Sync Architecture
- **IndexedDB Store:** `cwp_staff_react_offline_v1` with `authorizedRoster` (keyed by `staffKey`) and `syncQueue` (keyed by `clientMutationId`, indexed by `staffKey` and `syncStatus`).
- **Scrubbing (`scrubRosterForOffline`):** Strips sensitive payroll/KYC fields before persisting authorized work locally.
- **Logout/Reload Safety:** `clearRosterCacheOnLogout` clears `authorizedRoster` only; `syncQueue` is never discarded on logout, session expiry, or SW activation.
- **Ordered Flush (`flushQueue`):**
  1. Non-batch items (`attendance_checkin`, `attendance_checkout`, `special_start`, `special_fail`) execute first so starts precede completions.
  2. Batch items (`daily_clean`, `special_complete`) sync via `POST /api/v1/workforce/me/sync-completions`.
- **Failure & Auth Handling:**
  - Network/5xx errors keep items in `waiting_sync` with retryable status.
  - `401 Unauthorized` pauses flushing and marks items with `"Session expired. Sign in again to sync."` without discarding queued work.
  - `4xx` domain rejections mark `sync_failed` with surfaced server error message and manual Retry/Discard actions in `ProfilePage.jsx`.
- **Idempotency:** `clientMutationId` prevents duplicate business records on replay (`test_b8_2_isolation_and_offline.js` PASS).

## 2. Documented Offline Limitations
1. **Solar AMC Visits (`StaffSolarVisitsPanel.jsx`):** Uses direct `restStaffRequest` without `executeOrQueue`; offline Solar visit execution is not queued locally.
2. **Online Attendance Punch (`AttendancePage.jsx`):** `onlineExecutor` does not pass `clientMutationId` in the immediate online request (only queued offline replay attaches `clientMutationId`).
