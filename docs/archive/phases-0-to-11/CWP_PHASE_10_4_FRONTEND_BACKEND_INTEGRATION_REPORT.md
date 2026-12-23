# CWP Phase 10.4 Frontend-Backend Integration Report

**Document ID:** `CWP_PHASE_10_4_FRONTEND_BACKEND_INTEGRATION_REPORT`  
**Date (`Asia/Kolkata`):** `2026-12-16`  
**Scope:** All 12 React Admin V2 routes (`admin-react/`), React Staff PWA (`staff-react/`), and Node.js backend (`server.js`, `routes/v1/*`, `services/securityPolicyService.js`).

---

## 1. Integration Verification Summary

- **Action & Route Mapping:** Automated static + policy verification (`tests/test_phase10_4_integration_contracts.js`) confirmed all **71** Admin React `POST /api` actions and all **13** Staff React `POST /api` actions exist in `securityPolicyService.ACTION_POLICY` with matching `admin`, `staff`, `admin_or_staff`, or `public` actor policies.
- **Session, CSRF & Error Semantics:**
  - Admin React (`apiClient.js`, `authContext.jsx`) and Staff React (`staff-react/src/lib/apiClient.js`, `staffAuthContext.jsx`) use `credentials: 'same-origin'` with `HttpOnly` session cookies (`cwp_adm_sess`, `cwp_stf_sess`) and `X-CSRF-Token` double-submit headers (`cwp_csrf`, `cwp_stf_csrf`).
  - Zero `localStorage`/`sessionStorage` token storage in either React app.
- **Loading, Empty, Error, Offline & Duplicate Handling:**
  - TanStack Query loading skeletons, empty-state cards, `DatabaseUnavailableCard` (`503`), and `NotIntegratedNotice` (`050`–`056`) verified across Admin routes.
  - Staff PWA IndexedDB queue (`cwp_staff_react_offline_v1`), online auto-flush (`syncCompletions` with `clientMutationId`), `sync_failed` Retry/Discard, and duplicate-submission guards (`queueByVehicle`, `queueByJob`) verified.

---

## 2. Demonstrable Integration Defects Found & Fixed

| # | Location | Defect | Fix Applied | Verification |
|---|---|---|---|---|
| 1 | `admin-react/src/lib/apiClient.js:93-110` | `postAction` treated HTTP `403` identically to `401`, invoking `notifyUnauthorized()` and logging out an authenticated non-superadmin user on any `403` (`ROLE_PERMISSION_DENIED`, `CROSS_BU_DENIED`, `CROSS_CITY_DENIED`). | Separated `401`/`data?.unauthorized` (triggers `notifyUnauthorized`) from `403` (throws `ApiError` with `status: 403, unauthorized: false` without logout, matching `restRequest`). | `test_phase10_4_integration_contracts.js` #3 |
| 2 | `admin-react/src/lib/authContext.jsx:120` | `login()` read `data?.requiresCaptcha`, missing `server.js` / `adminSecurityService.js`'s `captchaRequired: true` field when adaptive CAPTCHA triggers. | Updated to `Boolean(data?.captchaRequired || data?.requiresCaptcha)`. | `test_phase10_4_integration_contracts.js` #3 |

---

## 3. Authorization Boundary Verification

- Frontend `routeRegistry.js` navigation visibility is strictly defense-in-depth; backend `enforcePostApiPolicy` (`server.js:3489`) and `routes/v1/*` (`orgScopeService.assertPermission`) enforce D-17 roles and BU/city/zone/route scope on every request.
- Verified that `cleaner` tokens calling `/api/v1/command-centre/overview` receive `403`, and Staff Bearer tokens calling `getAdminSecurityOverview` receive `403`.
