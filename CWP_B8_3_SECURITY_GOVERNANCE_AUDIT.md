# CWP Phase B8 — WS-B8.3: Security & Governance Audit (`D-17`)

**Date (`Asia/Kolkata`):** 2026-12-22  
**Authority:** `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` (v1.2), `services/orgScopeService.js`  
**Scope:** Workstream D — Verification of D-17 RBAC, CSRF, IDOR, session security, audit logging, and backend authorization boundaries.

---

## 1. D-17 Role & Permission Matrix Verification

| Role / Boundary | Canonical Scope & Enforcement | Verified Evidence | Status |
|---|---|---|---|
| **Superadmin** (`superadmin`) | `global` access across all BUs, cities, org management (`org.bu.manage`, `admin.users.manage`), finance, payroll, and refunds. | `services/orgScopeService.js:47-93`, verified in WS-B8.1 live HTTP RBAC tests. | **PASS** |
| **Business Unit Admin** (`business_unit_admin`) | `bu` scope via `user_business_unit_access`; denied cross-BU access (`CROSS_BU_DENIED`) and global org mutations. | `services/orgScopeService.js:94-120`, `routes/v1/orgRouter.js`, `routes/v1/crmRouter.js`. | **PASS** |
| **City Manager** (`city_manager`) | `city` scope via `user_city_access`; denied cross-city access (`CROSS_CITY_DENIED`). | `services/orgScopeService.js`, `db/repositories/workforcePgRepo.js` (fixed in WS-B8.2). | **PASS** |
| **Finance Admin** (`finance_admin`) | `bu` scope for `finance.*` and `workforce.payroll.*`; denied CRM/Ops mutations. | `routes/v1/financeRouter.js`, `routes/v1/payrollRouter.js`, verified in WS-B8.1. | **PASS** |
| **Staff Self-Scope** (`cleaner` / `supervisor`) | Staff PWA endpoints (`/api/v1/workforce/me/*`, `/api/v1/payroll/fuel-claims`) derive `staffId` from authenticated session (`scope.staffId || scope.actorId`) and return `403` on Admin `/api/v1/*` routes; zero payroll/salary visibility (`D-18`). | `routes/v1/payrollRouter.js:117, 147`, `staff-react/src/modules/ProfilePage.jsx`, `test_b6_browser_e2e.js`. | **PASS** |

---

## 2. Application Security Controls

| Control | Implementation Details | Evidence | Status |
|---|---|---|---|
| **CSRF Protection** | Cookie-authenticated mutations (`POST/PUT/PATCH/DELETE`) on `/api/v1/*` require `verifyCsrf(req, authContext)` matching `cwp_csrf` cookie; returns `403 CSRF_INVALID` on mismatch/missing. | `routes/v1/router.js:70-78`, `services/adminSecurityService.js:47` | **PASS** |
| **Session Expiry & Cookies** | Admin session TTL = 12 hours (`ADMIN_ABSOLUTE_TTL_MS`), Trusted Device = 30 days, CAPTCHA TTL = 3 min; cookies set `HttpOnly`, `SameSite=Lax` (and `Secure` in HTTPS/prod). | `services/adminSecurityService.js:30-32, 99-107` | **PASS** |
| **Password / PIN Reset** | Staff PIN reset (`POST /api/v1/workforce/staff/:id/reset-pin`) requires `staff.pin.reset`; unlock requires `staff.manage`; Staff PINs stored as `scrypt:` hashes. `staff_auth.display_pin` still exists (`4` rows on DB-DEV) for transition (`OPS-P1C-PIN`). | `routes/v1/workforceRouter.js:424-452`, DB-DEV `staff_auth` check | **PASS** (`display_pin` drop pending `OPS-P1C-PIN`) |
| **API Authorization (Backend)** | All `/api/v1/*` routers enforce `orgScopeService.assertPermission(...)` server-side; frontend role checks are UI-only convenience. | `routes/v1/*.js` | **PASS** |
| **Audit Logging** | Critical mutations (customer merge, financial ledger, GST policy, PIN reset, approvals) write to `public.audit_logs` with actor, timestamp, and correlation `X-Request-Id`. | `routes/v1/router.js:62-68`, `db/repositories/auditLogsRepo.js` | **PASS** |
| **Sensitive Data Exposure** | `GET /api/staff` masks phone/omits PIN; Staff PWA omits salary/payroll (`D-18`); `server.js` fails closed on DB errors. | `server.js:2143-2170`, `staff-react/src/modules/ProfilePage.jsx` | **PASS** |

---

## 3. Security Findings Requiring Remediation

1. **P1 — Legacy `GET /api/customers` and `GET /api/leads` Bypass D-17 BU/City Scoping:**
   - **Location:** `server.js:2173-2225`
   - **Root Cause:** Both endpoints call `securityPolicyService.authenticateRequest(req, { actor: 'admin', readOnly: true }, ...)` and then return `adminService.getAllCustomers()` / `adminService.getLeads()` without checking `orgScopeService` permissions (`crm.customers.read`) or filtering by the caller's `businessUnitId` / `cityId`.
   - **Impact:** An authenticated `city_manager`, `business_unit_admin`, or `finance_admin` session calling these legacy endpoints directly could view cross-city/cross-BU customer or lead records.
   - **Recommended Fix (for B8.4 / Pre-Cutover):** Either remove/deprecate `GET /api/customers` and `GET /api/leads` in favor of `/api/v1/crm/customers` and `/api/v1/crm/leads` (if no active caller requires them), or apply `orgScopeService.assertPermission(scope, 'crm.customers.read')` + BU/city filtering.
2. **P2 — `LoginGate.jsx` Hardcodes `username: 'admin'`:**
   - **Location:** `admin-react/src/shell/LoginGate.jsx:30`
   - **Impact:** Named D-17 multi-city admin accounts (`business_unit_admin`, `city_manager`, `finance_admin`) cannot sign in via the browser login form without a username field. Carried forward to B8.4.
