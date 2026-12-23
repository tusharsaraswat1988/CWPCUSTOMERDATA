# CWP Phase 11.1 Security & Session Boundary Report

**Document ID:** `CWP_PHASE_11_1_SECURITY_AND_SESSION_BOUNDARY_REPORT`  
**Date (`Asia/Kolkata`):** `2026-12-16`  
**Verified By:** `tests/test_admin_security_basic_01_qa.js` (47/47 PASS), `tests/test_phase10_4_integration_contracts.js` (4/4 PASS), `tests/test_phase9_staff_pwa.js` (5/5 PASS)

---

## 1. Verified Security Boundaries

- **Admin & Staff Session Isolation:** Distinct `HttpOnly` cookies (`cwp_adm_sess` vs `cwp_stf_sess`) and distinct CSRF cookies (`cwp_csrf` vs `cwp_stf_csrf`). Staff tokens sent to admin-only endpoints (`getAdminSecurityOverview`, `/api/v1/command-centre/overview`) are rejected with `403 Forbidden`; unauthenticated requests return `401 Unauthorized`.
- **Default-Deny Policy Gate:** `securityPolicyService.enforcePostApiPolicy` blocks unclassified/removed actions (`updateAdminPassword`) with `403 Forbidden`.
- **D-17 RBAC & BU/Org Scope:** Enforced server-side on `POST /api` and `/api/v1/*`; non-global roles fail closed as `unavailable` when `050` scope columns are absent.
- **Rate Limiting, Adaptive CAPTCHA & Device Management:** Verified in `test_admin_security_basic_01_qa.js` (5-attempt lockout `429`, CAPTCHA single-use/replay/bypass checks, device rename XSS strip, device revocation, session rotation, `logoutAllAdminSessions`, 30-min idle timeout, zero raw secrets in responses).
- **Transitional Staff Bearer Retention:** Legacy Bearer auth remains active **intentionally** until `OPS-P1C-PIN` (`display_pin` drop check) and `UX-SEC-01` (Vanilla `/staff` cookie staging validation) are resolved.
