# CWP Phase 9 — Offline-First & Synchronization Specification

## 1. Service Worker Scope & Cache Policy
- **Dedicated Scoped Service Worker:** `/staff/react/sw.js` with `Service-Worker-Allowed: /staff/react` (completely isolated from Vanilla `/sw.js` and Admin `/admin/*`).
- **Explicit Cache Versioning:** `cwp-staff-react-v1.0.0`. Old `cwp-staff-react-*` caches are purged on `activate`; IndexedDB offline queue (`cwp_staff_react_offline_v1`) is **never** cleared during SW install/activate/update.
- **App Shell Precaching:** Precaches `/staff/react`, `/staff/react/manifest.json`, built `/staff-react/assets/*` (resolved dynamically or via stale-while-revalidate asset caching), `/fonts/material-symbols-outlined.woff2`, `/cwp-logo.png`, `/icons/icon-192x192.png`.
- **Strict Non-Caching Policy:** Never cache `/api`, `/api/v1/*`, authentication responses, PINs, tokens, KYC files, unassigned customers, or financial/payroll records in Cache Storage.

## 2. Durable IndexedDB Storage (`cwp_staff_react_offline_v1`)
Two object stores:
1. `authorizedRoster` (key: `staffKey`): Stores ONLY the currently authenticated staff member's previously authorized daily assignments (`dailyCarCleaning`, `otherJobs`, `todayMeta`, `cachedAt`) — scrubbed of any financial/salary fields. Cleared on explicit logout (unless needed only for active session; queue remains durable).
2. `syncQueue` (key: `clientMutationId`, indexes: `staffId`, `status`):
   Each queued item contains:
   - `clientMutationId` (UUID v4 idempotency key)
   - `staffId` (owning staff code/UUID — prevents cross-staff replay!)
   - `kind`: `'daily_clean'` | `'special_complete'` | `'special_fail'` | `'attendance_checkin'` | `'attendance_checkout'`
   - `payload`: action-specific payload (`vehicleId`, `customerId`, `jobId`, `status`, `carNotPresent`, `notes`, `photoBase64`, `mimeType`, `completedAtDevice`, etc.)
   - `syncStatus`: `'saved_locally'` | `'waiting_sync'` | `'sync_failed'` | `'server_confirmed'`
   - `attempts`: integer retry counter
   - `lastError`: string | null
   - `createdAt`, `updatedAt`

## 3. Synchronization & Conflict Semantics
- **Online Immediate + Offline Queue Fallback:** When `navigator.onLine` is true, actions attempt immediate server submission; on network failure/offline (`!navigator.onLine` or fetch network error), the item is persisted in `syncQueue` as `saved_locally` / `waiting_sync`.
- **Reconnection Flush:** Triggered on `window` `'online'` event and manual "Sync Now" button.
- **Batch Completion Sync:** `daily_clean` and `special_complete` items batch to `POST /api` (`action: 'syncCompletions'`, `{ completions }`) processed transactionally by `services/offlineSyncService.js`.
- **Idempotency & Conflict Detection:** Backend returns per-item `{ status: 'synced' | 'error', mutationId, idempotent, error }`.
  - If `status === 'synced'`, item transitions to `server_confirmed` (removed from pending count, shown in sync log).
  - If `status === 'error'` (e.g., job already reassigned or invalid state), item transitions to `sync_failed` with exact server `error` surfaced to the staff user for retry or dismissal — never silently dropped.
- **Duplicate Submission Prevention:** Each action generates a single `clientMutationId` before submission and disables the action button while in-flight.
