# CWP Phase 2 — API Modularization Report (Package A)

**Baseline:** `server.js` (10,913 lines post-mount) + `services/securityPolicyService.js`  
**Strategy:** Incremental Strangler-Fig modularization (`ADR-01`) — mount `/api/v1/*` cleanly alongside the existing `/api` compatibility bridge without mechanically splitting `server.js` in one operation.

---

## 1. Modular Router Architecture Implemented

| Module | Path | Responsibility |
|---|---|---|
| **Response & Error Envelope** | [`routes/v1/apiResponse.js`](file:///d:/cwp%20customer%20data%20app/routes/v1/apiResponse.js) | Canonical `{ success, data, error, meta: { requestId, timestamp } }` JSON envelope, `readJsonBody` (256 KB cap), central `sendError`. |
| **Central v1 Dispatcher** | [`routes/v1/router.js`](file:///d:/cwp%20customer%20data%20app/routes/v1/router.js) | Dispatches `/api/v1/auth/*`, `/api/v1/org/*`, `/api/v1/crm/*`; binds `requestContext` actor/org fields; enforces CSRF on cookie-auth mutations; centralized structured error logging. |
| **Auth Domain Router** | [`routes/v1/authRouter.js`](file:///d:/cwp%20customer%20data%20app/routes/v1/authRouter.js) | `GET /api/v1/auth/session` — returns verified actor, role, `d17PolicyStatus`, and explicit scope IDs (zero secrets/tokens). |
| **Org Domain Router** | [`routes/v1/orgRouter.js`](file:///d:/cwp%20customer%20data%20app/routes/v1/orgRouter.js) | `GET /api/v1/org/business-units`, `GET /api/v1/org/cities`, `GET /api/v1/org/zones` — enforces `orgScopeService` BU/city/zone isolation. |
| **CRM Domain Router** | [`routes/v1/crmRouter.js`](file:///d:/cwp%20customer%20data%20app/routes/v1/crmRouter.js) | `POST /api/v1/crm/leads/:id/transition`, `POST /api/v1/crm/leads/:id/convert` (idempotent), `POST /api/v1/crm/customers/merge`, `DELETE /api/v1/crm/vehicles/:id`, `DELETE /api/v1/crm/solar-installations/:id`. |

---

## 2. `/api` Compatibility Bridge & `server.js` Integration

- **Request Correlation:** `server.js` wraps `handleHttpRequest` in `requestContext.runWithContext({ requestId })` and sets `X-Request-Id` on every HTTP response.
- **Mount Order:** `/api/v1/*` is dispatched in [`server.js`](file:///d:/cwp%20customer%20data%20app/server.js#L10519-L10545) after `/api/see/` and before the `/api/` 404 catch-all, using `securityPolicyService.authenticateRequest` (`admin_or_staff`, strict Bearer-over-Cookie precedence, CSRF enforcement on mutations).
- **Backward Compatibility:** All existing Admin V2 (`POST /api` action dispatcher) and Staff PWA (`/api/staff-data`, `/api/staff-ping-stream`, `POST /api`) routes remain 100% operational.
- **Shared Guard Upgrades:** Legacy `deleteVehicle` and `deleteSolarInstallation` actions in [`server.js`](file:///d:/cwp%20customer%20data%20app/server.js#L7755-L7850) now delegate to `crmService.deleteVehicleGuarded` and `crmService.deleteSolarInstallationGuarded` (`DOM-A-03`).
