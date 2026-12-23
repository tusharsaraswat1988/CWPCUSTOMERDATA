# CWP Phase 11.2 Offline & Sync Acceptance Report

**Document ID:** `CWP_PHASE_11_2_OFFLINE_AND_SYNC_ACCEPTANCE_REPORT`  
**Date (`Asia/Kolkata`):** `2026-12-16`  
**Verification Basis:** `tests/test_phase9_staff_pwa.js` (5/5 PASS), `tests/test_phase9_browser_e2e.js` (5/5 PASS — real IndexedDB + Chromium + mocked `/api`)

---

## 1. Verified Offline & Synchronization Lifecycle

1. **Offline Roster Caching (`offlineStore.js`):** `saveAuthorizedRoster` scrubs sensitive fields (`salary`, `kyc`, `pinHash`) and caches authorized stops in `cwp_staff_react_offline_v1`. Preserved across offline reload (`cwp_react_staff_hint` in `sessionStorage` — non-secret staff code only).
2. **Offline Queue Creation:** DCC completions (`daily_clean`), Special Job completions (`special_complete`), Exceptions (`special_fail`), and Attendance punches (`attendance_checkin`, `attendance_checkout`) enqueue into IndexedDB with a unique `clientMutationId` when offline or on network failure.
3. **App Restart / Logout Durability:** `clearRosterCacheOnLogout` clears the roster cache on explicit logout while preserving pending `syncQueue` items so offline work is never lost.
4. **Reconnection & Batch Sync (`syncEngine.jsx`):** `window.addEventListener('online', ...)` and auth-hydration trigger `flushQueue()`, batching `daily_clean` & `special_complete` to `POST /api` (`action: 'syncCompletions'`) with `clientMutationId` idempotency, and flushing attendance/exceptions sequentially.
5. **Failed Sync Recovery & Duplicate Prevention:** Server-rejected items transition to `sync_failed` with `lastError` and Retry / Discard controls in `ProfilePage.jsx`. `JobsPage.jsx` enforces `queueByVehicle.has(...)` and `queueByJob.has(...)` guards to prevent duplicate queued submissions.
6. **Live Persistence Caveat:** Live PostgreSQL `clientMutationId` idempotency replay and real Cloudinary image upload remain pending Neon staging access.
