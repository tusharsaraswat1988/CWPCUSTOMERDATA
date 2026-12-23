# CWP Phase 9 — Staff Authentication & Session Security Specification

## 1. Session Transport & Precedence (Backend-Authoritative)
Per `services/securityPolicyService.js` (`authenticateRequest`):
- **HttpOnly Staff Session Cookie:** `cwp_stf_sess` (30-day sliding TTL, `HttpOnly`, `SameSite=Lax`/`Strict`, `Secure` in HTTPS).
- **Double-Submit CSRF Cookie:** `cwp_stf_csrf`, echoed in `X-CSRF-Token` header on all cookie-authenticated mutations.
- **Strict Bearer Precedence:** If `Authorization: Bearer <token>` is present, backend validates it strictly with zero fallback to cookies.
- **Strict Actor Isolation:** Staff cookies (`cwp_stf_sess` / `cwp_stf_csrf`) are never cross-paired with Admin cookies (`cwp_adm_sess` / `cwp_csrf`).

## 2. React Staff PWA Client Rules
1. **Zero Secret Persistence:** Never store access tokens, session tokens, or staff PINs in `localStorage`, `sessionStorage`, IndexedDB, or Service Worker caches.
2. **Startup Verification:** On mount, call `POST /api` (`action: 'getStaffAttendanceStatus'`) and `POST /api` (`action: 'getStaffData'`) with `credentials: 'same-origin'`. If `cwp_stf_sess` is valid and staff is active, hydrate the session in React memory only.
3. **Login Flow:** `POST /api` (`action: 'verifyStaffPin'`, `{ phone, pin, deviceId }`) sets `cwp_stf_sess` and `cwp_stf_csrf` cookies and returns `csrfToken` + staff metadata.
4. **Inactive / Revoked / 401 Recovery:** Any `401` or `403` (`inactive: true` or `unauthorized: true`) immediately clears in-memory auth state, purges cached PII/assignment view caches in memory, returns the user to `StaffLoginGate`, and **preserves the durable IndexedDB offline operation queue** so unsynced field work is never silently discarded.
5. **Logout Flow:** Calls `POST /api` (`action: 'logoutStaff'`) with `X-CSRF-Token`, clears in-memory state and cached view data, while retaining any unsynced offline queue items with a visible pending-sync indicator on re-login.
