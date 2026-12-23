# CWP Phase B8 — WS-B8.4: Staff Offline Persistence Regression Report (`B83-TEST-01`)

**Date (`Asia/Kolkata`):** 2026-12-22  
**Finding:** `B83-TEST-01` (P2) — `tests/test_b8_2_isolation_and_offline.js:209` failed on offline reload (`Offline badge and 1 queued item must persist across reload while offline`).

---

## 1. Root Cause Reproduced

1. When reproducing `test_b8_2_isolation_and_offline.js`, inspecting the DOM after `staffPage.reload()` while offline revealed the app rendered the **CWP Staff Login** screen instead of the authenticated offline shell.
2. **Root Cause in `staff-react/src/lib/staffAuthContext.jsx`:**
   - On `login()`, `staffAuthContext.jsx` stored `cwp_react_staff_hint = res.staffCode || res.staffId` (`'TST-CLN-01'`), set `status = 'authenticated'` immediately, and fired `restStaffRequest('/api/v1/workforce/me/roster')` **without awaiting** `saveAuthorizedRoster(...)`.
   - When the browser went offline and reloaded, `checkSession()` caught `isNetworkOfflineError`, read `cwp_react_staff_hint`, and called `loadAuthorizedRoster(lastStaffHint)` from IndexedDB (`cwp_staff_react_offline_v1`). Because `saveAuthorizedRoster` had not yet completed (or was not seeded from the login response), `loadAuthorizedRoster` returned `null` and `StaffAuthContext` fell back to `unauthenticated`.

---

## 2. Remediation Implemented

1. **`staff-react/src/lib/staffAuthContext.jsx`:**
   - Immediately `await saveAuthorizedRoster(sId, { ... })` with the baseline authorized staff profile returned by `/api/v1/auth/staff/login` before setting `status = 'authenticated'`.
   - Awaits the subsequent `/api/v1/workforce/me/roster` hydration and saves it under `sId || profileData.staffId` so the IndexedDB `authorizedRoster` key always matches `cwp_react_staff_hint`.
   - Preserves `businessUnitId` in both `scrubRosterForOffline` (`staff-react/src/lib/offlineStore.js`) and `offlineRestored` session state.

---

## 3. Verification Evidence

- Rebuilt `staff-react` (`npm run build:staff`, `npm run typecheck:staff` — 0 errors).
- Executed `tests/test_b8_2_isolation_and_offline.js`:
  - `PASS: 1. OfflineSyncService idempotency & server-conflict protection`
  - `PASS: 2. Playwright Multi-City Admin Browser Isolation (Noida vs Gurugram)`
  - `PASS: 3. Staff PWA offline IndexedDB persistence across reload`
  - `PASS: 4. Staff PWA transient 503 resilience & automatic recovery sync`
