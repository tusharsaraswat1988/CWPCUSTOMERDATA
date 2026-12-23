# CWP Security Contract Review Report

**Document ID:** `CWP_SECURITY_CONTRACT_REVIEW_REPORT`  
**Date (`Asia/Kolkata`):** `2026-12-16`  
**Target Suite:** `tests/test_admin_security_basic_01_qa.js`  
**Result:** **47 PASSED, 0 FAILED**

---

## 1. Purpose

Review the three previously failing assertions in `tests/test_admin_security_basic_01_qa.js` by inspecting actual server routes, centralized security middleware (`services/securityPolicyService.js`), and intended security contracts—without weakening authorization or admin/staff session isolation.

---

## 2. Assertion-by-Assertion Contract Analysis

### Assertion 1: `GET /admin-v2` (Expected `200`, Actual `302` Redirect)
- **Route & Middleware Inspected:** `server.js:10862, 10887-10900` and `server.js:10930-10942`.
- **Actual Behaviour:** `GET /admin-v2` (and `/admin-v2/*`, `/admin/v2/*`, `?admin=...`) intentionally responds with `302` `Location: /admin` (`Cache-Control: no-cache, no-store, must-revalidate, max-age=0`). `GET /admin` serves `public/admin-v2/index.html` with `200 OK` and all security headers (`X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy`, `Permissions-Policy`, `Content-Security-Policy`).
- **Verdict:** **Application behaviour is correct.** Test expectation was outdated (pre-canonical `/admin` consolidation).
- **Change Made:** Updated `tests/test_admin_security_basic_01_qa.js` to assert `GET /admin-v2` returns `302` -> `/admin`, and `GET /admin` returns `200` with all security headers and without `v2ChangePasswordModal`.

### Assertion 2: `updateAdminPassword` (Expected `400`, Actual `403`)
- **Route & Middleware Inspected:** `services/securityPolicyService.js:618-627` (`enforcePostApiPolicy`), `services/authService.js:440-445`.
- **Actual Behaviour:** `updateAdminPassword` was removed from `ACTION_POLICY` and `server.js` dispatch. Under Phase 1A's centralized default-deny gate (`enforcePostApiPolicy`), any unknown or unclassified action is rejected before dispatch with `403 Forbidden` (`{ success: false, error: 'Forbidden: Unknown or unclassified API action: updateAdminPassword' }`).
- **Verdict:** **Application behaviour is correct and stricter than `400`.** Test expectation predated Phase 1A's default-deny `ACTION_POLICY` gate.
- **Change Made:** Updated `tests/test_admin_security_basic_01_qa.js` to assert `403` (`success === false`) from the default-deny policy gate.

### Assertion 3: Staff Token on `getAdminSecurityOverview` (Expected `401`, Actual `403`)
- **Route & Middleware Inspected:** `services/securityPolicyService.js:158, 400-450, 513` (`authenticateRequest`).
- **Actual Behaviour:** When a valid Staff Bearer token (`createStaffSession`) is sent to an admin-only action (`policy.actor === 'admin'`), `authenticateRequest` recognizes the credential as a Staff session and rejects cross-actor access with `403 Forbidden` (`Forbidden: Admin authorization required`). Unauthenticated or invalid tokens return `401 Unauthorized`.
- **Verdict:** **Application behaviour is correct.** Distinguishing unauthenticated (`401`) from authenticated cross-actor privilege escalation (`403`) preserves strict admin/staff isolation.
- **Change Made:** Updated `tests/test_admin_security_basic_01_qa.js` to assert `403 Forbidden` for the Staff token AND added a regression check verifying unauthenticated `getAdminSecurityOverview` returns `401`.
