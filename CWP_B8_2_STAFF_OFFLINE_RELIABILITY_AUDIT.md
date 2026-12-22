# CWP Phase B8 — WS-B8.2: Staff Offline Reliability Audit

**Timestamp (IST):** 2026-12-22 11:35 IST  
**Scope:** Staff PWA (`staff-react/src/lib/offlineStore.js`, `syncEngine.jsx`, `apiClient.js`, `TodayPage.jsx`, `JobsPage.jsx`) & Backend (`services/offlineSyncService.js`)

---

## 1. End-to-End Offline Flow Trace

1. **Auth & Roster Caching:** `staffAuthContext.jsx` authenticates via HttpOnly cookie + CSRF (never stores tokens/PINs in `localStorage` or IndexedDB). `offlineStore.scrubRosterForOffline()` strips salary/KYC/secrets before caching `authorizedRoster` in IndexedDB (`cwp_staff_react_offline_v1`).
2. **Local Persistence & Queueing:** `syncEngine.executeOrQueue()` generates a UUID `clientMutationId`, attempts online execution when `navigator.onLine !== false`, and falls back to `syncQueue` (`saved_locally` or `waiting_sync`) on network failure.
3. **Server Idempotency & Conflict Safety (`services/offlineSyncService.js`):**
   - DCC completions check `repos.dccDailyJobs.findByClientMutationId(mutationId)` before `punchDccJob()`.
   - Special job completions check `curStatus === 'completed' || curStatus === 'verified'` and return `{ idempotent: true }` without downgrading or overwriting newer server state.

---

## 2. Findings & Remediations

### Finding B1 (P1 — FIXED): Transient 5xx / Timeout / 401 Sync Handling
- **Evidence & File Refs:** `staff-react/src/lib/apiClient.js:67-76`, `staff-react/src/lib/syncEngine.jsx`.
- **Root Cause:** `isNetworkOfflineError()` did not treat `AbortError` timeouts as offline-retryable, and `flushQueue()` marked transient HTTP `>= 500` responses or `401` session expiry as `sync_failed` instead of keeping items `waiting_sync` for automatic retry on recovery or re-authentication.
- **Remediation:**
  - Updated `isNetworkOfflineError()` to include `err.name === 'AbortError'`, and added `isTransientServerError()` (`err.status >= 500`).
  - Updated `executeOrQueue()` and `flushQueue()` to keep `5xx`/network/timeout and `401` items in `waiting_sync` (with clear error messaging), while still marking `4xx` validation/business rejections as `sync_failed`.

### Finding B2 (P2 — FIXED): Missing `Last synced` Timestamp in Staff UI
- **Evidence & File Refs:** `staff-react/src/lib/syncEngine.jsx`, `staff-react/src/modules/TodayPage.jsx`.
- **Root Cause:** `TodayPage.jsx` displayed pending/failed counts and in-memory `recentConfirmed` labels, but did not persist or display a `Last synced` timestamp.
- **Remediation:** Added `lastSyncedAt` state (persisted under non-sensitive `cwp_staff_last_sync_${staffId}`) and rendered `Last synced: <HH:MM> IST` in `TodayPage.jsx`.

---

## 3. Verified Offline & Recovery Test Results (`tests/test_b8_2_isolation_and_offline.js`)

| Scenario | Verification Method | Result |
|---|---|---|
| Duplicate `clientMutationId` replay | `offlineSyncService.processCompletionBatch` unit test | **PASS** (`punchCalls === 1`, 2nd call `idempotent: true`) |
| Conflicting server state (`verified` job) | `offlineSyncService.processCompletionBatch` unit test | **PASS** (`completeCalls === 0`, no overwrite) |
| Offline queue persistence across browser reload | Playwright (`setOffline(true)` + IndexedDB + `reload()`) | **PASS** (`Offline` badge + `1` queued item preserved) |
| Transient HTTP `503` then `200` recovery | Playwright route interception + `online` recovery | **PASS** (stays `waiting_sync` on 503, syncs on retry, shows `Last synced:`) |
