# CWP Phase 2 — Implementation Plan

**Phase:** Phase 2 — Canonical Platform Foundation, Multi-City RBAC & CRM  
**Branch:** `feat/phase-1b-financial-integrity` (`2fc70e3436100ebd8aa1b8e156500d586635a23c`)  
**Status:** DDL-Independent Foundation Scope Authorized Locally; Production DDL/DML & `D-17` Activation **GATED**

---

## 1. Baseline & Working-Tree Preservation Strategy

- **Git State:** `feat/phase-1b-financial-integrity` @ `2fc70e3436100ebd8aa1b8e156500d586635a23c` with layered, uncommitted Phase 1C and Phase 1D files (16 modified tracked files + untracked migrations/tests/docs).
- **Decision:** Do **not** create a separate git worktree or branch because uncommitted Phase 1C/1D changes would be excluded or require stash/commit operations. All Phase 2 DDL-independent work is developed cleanly on the current working tree, preserving 100% of accepted Phase 1A–1D changes.
- **Safety Boundaries:** Zero production DB connections, zero DDL/DML execution (`049`, `050a/b`, `051a/b` not executed), zero `git commit`/`push`/`merge`/`reset`.

---

## 2. Work Packages & Execution Scope

| Package | Scope | DDL-Independent Implementation | Gated / Deferred Until DDL or `D-17` |
|---|---|---|---|
| **A — Modular API Foundation** | `/api/v1/*` router + `/api` compatibility bridge (`auth`, `org`, `crm`) | `routes/v1/apiResponse.js`, `routes/v1/router.js`, `authRouter.js`, `orgRouter.js`, `crmRouter.js`, `server.js` `/api/v1/` mount | Full extraction of all 10,871 lines of `server.js` (incremental per ADR-01) |
| **B — Org & Geography Model** | 6-tier hierarchy (`BU -> City -> Zone -> Team -> Route -> Work`), Noida vs Varanasi | `services/orgScopeService.js` containment & isolation helpers, `D-17` safety gate | `cities`, `zones`, `user_city_access`, `user_zone_access` DDL (`050a`); `D-17` role activation |
| **C — CRM Separation** | Lead vs Customer vs Asset, `convertLead` idempotency, lead state machine, customer merge | `services/crmService.js` (`transitionLeadStage`, `convertLead`, `detectDuplicateCustomers`, `mergeCustomers`) | Dedicated `leads` table split DDL (`050b`) & production merge execution |
| **D — Multi-Asset Integrity** | Multi-vehicle/solar ownership, anti-spoofing, dependency deletion guards | `deleteVehicleGuarded`, `deleteSolarInstallationGuarded` in `crmService.js` & wired into `server.js` | FK/constraint tightening in `050b` |
| **E — Persistent Rate Limiting (`S-13`)** | PostgreSQL-backed `auth_rate_limits` & CAPTCHA | `db/repositories/authRateLimitsRepo.js` + fail-closed persistent adapter in `adminSecurityService.js` | `auth_rate_limits` DDL (`050a`) & switching prod from memory to DB store |
| **F — Observability (`OBS-01..04`)** | `X-Request-Id`, JSON logs with PII redaction, `job_execution_logs` | `lib/requestContext.js`, `lib/logger.js`, `db/repositories/jobExecutionLogsRepo.js`, `services/jobRunnerService.js`, `server.js` correlation | `job_execution_logs` DDL (`050a`) |
| **G — Outbox & Idempotency** | `idempotency_keys` & `domain_outbox_events` foundations | `services/idempotencyService.js`, `services/outboxService.js` | `idempotency_keys` / `domain_outbox_events` DDL (`050a`); external integrations (Phases 12–15) |

---

## 3. `local_data.json` / `appState` Removal Plan (`R-10`)

- **Current State:** `server.js` still retains `appState` / `local_data.json` fallback branches for admin/staff sessions (`lines 524, 657-805`) and legacy in-memory state.
- **Phase 2 Plan:**
  1. New `/api/v1/*` and Phase 2 services (`crmService`, `orgScopeService`, `authRateLimitsRepo`, `jobRunnerService`) **never** read or write `local_data.json` or `appState`.
  2. Production `NODE_ENV === 'production'` must fail closed if PostgreSQL is unavailable (no silent JSON fallback).
  3. Final removal of legacy `appState` session fallbacks in `server.js` is scheduled alongside `050a` DB cutover after verifying zero active `local_data.json` KYC/session dependencies.

---

## 4. Acceptance Criteria & Verification

- **Noida vs Varanasi Isolation:** Verified via `orgScopeService` and `/api/v1/org/*` + `crmService` tests using isolated fixtures (`VNS-HQ` / Varanasi vs `NOI-HQ` / Noida).
- **Regression Safety:** Phase 1A, 1B, 1C, and startup safety test suites must continue to pass `100%`.
- **Admin V2 & Staff PWA:** Existing `/api` endpoints remain untouched and operational; no React rewrite in Phase 2.
