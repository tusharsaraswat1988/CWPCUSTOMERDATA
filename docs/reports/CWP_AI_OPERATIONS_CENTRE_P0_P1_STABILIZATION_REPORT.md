# CWP AI Operations Centre & AI Settings — P0/P1 Stabilization Report

**Date:** 2026-12-26
**Branch / Baseline:** `main` (HEAD `366b910` + consolidated local stabilization changes ready for independent code review)
**Target Database Environment:** Neon `DB-DEV` (`ep-weathered-frost-bi6gwflo.c-5.ap-southeast-1.aws.neon.tech`, database `neondb`)
**Safety Policy:** Production (`ep-still-block-bifdmum1`), backups, and legacy branches remained strictly **OFFLINE / NO-TOUCH**. Zero Railway, Google Sheets, or GitHub remote mutations occurred.

---

## 1. Executive Summary & Architectural Model

The CWP AI & Product Intelligence module has been audited, corrected, and stabilized into a two-workspace operator console—**AI Operations Centre** (`Overview`, `Approvals`, `Activity`, `Feature Requests`) and **AI Settings** (`Connections`, `Capabilities & Permissions`, `Owner Security`)—backed by PostgreSQL-verified governance, OAuth 2.1 + PKCE + MCP endpoints, hardware-verified WebAuthn passkeys, and canonical CRM service integration.

### Preserved Canonical Architecture

1. **Scoped Read & Proposal Path:**
   `External AI application -> Authorized CWP connector (Bearer / OAuth 2.1) -> Business capability adapter (aiReadGateway / aiCrmActions) -> Canonical business service / scoped PostgreSQL query -> Verified execution receipt / validated proposal`
2. **Protected CRM Mutation Path:**
   `AI proposal request -> Validated immutable proposal snapshot (ai_action_proposals) -> Owner review (Before/Proposed diff) -> Passkey approval (Step 1: WebAuthn UV + challenge) -> Transactional execution (Step 2: consumeApproval + canonical adminService / repos.customers / repos.outbox) -> Permanent execution receipt (crm_executed)`
3. **Domain & Boundary Discipline:**
   - All CRM creation, profile updates, and lead conversions reuse canonical CWP domain services (`adminService.saveCustomer`, `crmService.validateLeadStageTransition`, `repos.customers.*`, `repos.auditLogs`, `repos.outbox`).
   - Zero parallel customer/billing/booking/staff logic, zero financial or workforce mutations, and zero bypasses around `D-17` superadmin RBAC or `X-CSRF-Token` session protections were introduced.

---

## 2. Git Hygiene, Baseline Integrity & Preserved Changes

- **Git Baseline:** Verified on local branch `main` at commit `366b910` (`feat(ai): add connection readiness and passkey setup and restoration`).
- **Preserved Prior Local Work:** Existing uncommitted P1 changes in `admin-react/src/modules/AiProductIntelligencePage.jsx`, `routes/v1/aiGovernanceRouter.js`, `services/aiGovernanceService.js`, `services/aiCapabilityStatus.js`, `public/admin-react/`, and untracked utility scripts `.cwp-customer-audit.cjs` and `.cwp-customer-preview.cjs` were preserved intact.
- **Repository & Environment Constraints Observed:**
  - Never read, opened, or referenced `.env.prod*`.
  - Never touched production (`ep-still-block-bifdmum1`), Railway configuration, or Google Sheets.
  - Never executed `git commit`, `git push`, `git tag`, `git stash`, or `git reset`; all changes remain cleanly staged/unstaged locally on `main` for independent code review.
  - `git diff --check` completed with zero whitespace or conflict-marker errors.

---

## 3. Complete End-to-End Audit Findings (A1)

The audit cross-checked `migrations/096`–`108`, backend services (`services/ai*.js`), route handlers (`routes/v1/ai*.js`, `server.js`), frontend React modules (`admin-react/src/modules/AiProductIntelligencePage.jsx`), and all 25 pre-existing `tests/test_ai_*.js` suites against live `DB-DEV` PostgreSQL:

1. **Migration & Seed Defects:**
   - `DB-DEV` lagged at migration `103` (`104`–`108` were unapplied), and unapplied `migrations/105_ai_detailed_read_capabilities.sql` contained an unescaped single quote (`today's`), blocking `npm run migrate`.
   - `migrations/101_ai_read_gateway.sql` seeded `crm.records.count` without `lifecycle='available'`, `execution_enabled=TRUE`, or `last_verified_at`, causing `testConnection()` and MCP `customer_record_count` to fail against `DB-DEV`.
   - `ai_agent_connections` lacked columns to persist connection test results (`passed`/`failed`, mode, business unit, timestamp, message), and `last_used_at` was never updated on MCP/read/proposal execution.
   - `tests/test_ai_gateway_dev.js` failed against `DB-DEV` because `DEFINITIONS` in `services/aiReadGateway.js` placed `crm.customers.search` ahead of `crm.records.count`, violating `tools[0].name === 'customer_record_count'`.
2. **Backend Readiness, OAuth & Security Defects:**
   - `aiOperationalReadiness.js` collapsed 8 distinct connection/lock/passkey/OAuth/expiry/revocation states into two booleans, hardcoded `oauthSupported: false`, and required a raw plaintext bearer token on `POST /api/v1/ai/connections/chatgpt/test` (breaking post-refresh UI tests).
   - OAuth 2.1 endpoints (RFC 9728 root metadata, RFC 8414 authorization server metadata, RFC 7591 Dynamic Client Registration, `/authorize` owner consent, `/token` PKCE `S256` + rotating refresh tokens, and RFC 7009 `/revoke`) were missing.
   - `aiGovernanceService.js` and `aiOwnerSecurityService.js` returned contradictory static booleans (`gatewayMode: 'locked_read_only'`, `providerProvisioningEnabled: false`, `executionEnabled: false`), and `lockdown()` did not record an `emergency_lockdown` security event.
   - `aiApprovalEndpoint.reviewProposal()` returned `executionEnabled: true` even when an approval's `expires_at` or `security_epoch` had expired/changed; `aiCrmActions.js` lacked duplicate-phone pre-checks on `propose()` and failed to record `crm_execution_failed` outside rolled-back execution transactions; `aiCrmMutations.js` did not enqueue `crm.lead.converted` to `repos.outbox`.
3. **Frontend IA, Dark Mode & Stability Defects:**
   - `AiProductIntelligencePage.jsx` rendered a duplicate `<header>` below `AdminShell`, used ad-hoc styling instead of CWP UI primitives, lacked URL `?tab=` persistence, lacked dark-mode surface backgrounds (causing light-on-light text), hid raw JSON poorly, lost approval receipts on refresh, left "Missing Features" naming and an inline creation form, surfaced temporary 15-min bearer tokens as the primary ChatGPT workflow, and showed expired enrollment alerts even when active owner passkeys existed.

---

## 4. Database Schema & Migrations Audit (096–109) (D1)

- **Historical Migrations Preserved:** Zero applied production/dev migrations (`000`–`103`) or unapplied `104`, `106`–`108` were rewritten.
- **Scoped Syntax Unblock (`105`):** Fixed only the unescaped single quote in unapplied `migrations/105_ai_detailed_read_capabilities.sql` line 6 (`today's` -> `today''s`) so PostgreSQL parses `105` cleanly during sequential migration.
- **Forward Idempotent Migration (`migrations/109_ai_stabilization_and_oauth.sql`):**
  1. Activated `crm.records.count` in `public.ai_capabilities` (`lifecycle = 'available'`, `execution_enabled = TRUE`, `last_verified_at = COALESCE(last_verified_at, clock_timestamp())`).
  2. Normalized raw snake-case `business_title` entries seeded by `105` (`crm.customers.search`, `crm.customers.detail`, `crm.leads.pipeline`, `ops.jobs.today.summary`) into business-readable labels.
  3. Added persisted test metadata columns to `public.ai_agent_connections`: `last_tested_at`, `last_test_status` (`CHECK IN ('passed','failed')`), `last_test_mode`, `last_test_business_unit_id`, and `last_test_message`.
  4. Provisioned OAuth 2.1 + PKCE + DCR tables (`public.ai_oauth_clients`, `public.ai_oauth_authorization_codes`, `public.ai_oauth_grants`, `public.ai_oauth_refresh_tokens`) and linked `public.ai_agent_read_tokens` via `oauth_grant_id` and `auth_mode` (`'temporary_bearer' | 'oauth_access'`).
- **Live DB-DEV Verification:** Confirmed `meta.schema_migrations` contains `096` through `109` applied sequentially (`096_universal_ai_foundation.sql` through `109_ai_stabilization_and_oauth.sql`), all 17 implemented capabilities are `available` with `execution_enabled = true`, and all 4 unimplemented capabilities remain `unverified` / `execution_enabled = false`.

---

## 5. Connection Readiness Source of Truth (A2)

`services/aiOperationalReadiness.js` now provides one authoritative `readiness(db, ownerId, env)` state machine consumed by Overview, Connections, Capabilities, and Owner Security:

- **`readinessState` Enum:**
  - `gateway_not_configured` (`AI_READ_GATEWAY_ENABLED !== 'true'`)
  - `emergency_locked` (`ai_owner_security_policy.locked === true`)
  - `owner_passkey_unavailable` (zero active `ai_owner_credentials`)
  - `connection_revoked` (`ai_agent_connections.status === 'revoked'` with no active grant/token)
  - `oauth_authorization_active` (active, unexpired `ai_oauth_grants` matching `security_epoch`)
  - `temporary_authorization_active` (active, unexpired `ai_agent_read_tokens` matching `security_epoch`)
  - `authorization_expired` (prior token/grant or active row whose grants/tokens expired or were epoch-invalidated)
  - `authorization_required` (gateway configured, unlocked, passkey available, awaiting authorization)
- **`oauthState` Enum:** `persistent_oauth_unavailable`, `oauth_locked`, `oauth_revoked`, `oauth_connected`, `oauth_expired`, `oauth_ready`.
- **Zero False Positives:** `connectionAuthorized` is `true` **only** when `gatewayConfigured && !locked && status === 'active' && read_enabled && verified_owner_auth && (validToken || validOAuthGrant)`. A stale `ai_agent_connections` row, expired token, epoch-mismatched grant, or prior passing test never reports an active connection.
- **External vs Internal Separation:** Tracks `externalConnectionEstablished` (`validOAuthGrant && last_used_at >= oauth_grant_created_at`) separately from `lastTest` (`status`, `mode`, `businessUnitId`, `businessUnitName`, `testedAt`, `message`), without returning raw tokens, hashes, or credential material.

---

## 6. ChatGPT OAuth 2.1 + PKCE + MCP Implementation & Remaining External Setup (A3)

Implemented full local OAuth 2.1 + PKCE + MCP discovery and lifecycle across `server.js`, `services/aiOAuthDiscovery.js`, `services/aiOAuthService.js`, `routes/v1/aiOAuthRouter.js`, and `routes/v1/aiMcpGateway.js`:

- **Discovery & Metadata:**
  - **RFC 9728 Protected Resource Metadata:** `GET /.well-known/oauth-protected-resource` and `GET /.well-known/oauth-protected-resource/api/v1/ai-gateway/mcp`.
  - **RFC 8414 Authorization Server Metadata:** `GET /.well-known/oauth-authorization-server` advertising `authorization_endpoint`, `token_endpoint`, `registration_endpoint`, `revocation_endpoint`, `code_challenge_methods_supported: ["S256"]`, `grant_types_supported: ["authorization_code", "refresh_token"]`, and env-gated `scopes_supported`.
  - **MCP `401` Discovery Challenge:** Unauthenticated `POST /api/v1/ai-gateway/mcp` returns `WWW-Authenticate: Bearer resource_metadata="<origin>/.well-known/oauth-protected-resource/api/v1/ai-gateway/mcp"` when OAuth is configured.
- **Dynamic Client Registration (`POST /api/v1/ai-oauth/register`, RFC 7591):** Validates HTTPS redirect URIs against allowlisted OpenAI/ChatGPT hosts (`chatgpt.com`, `chat.openai.com`, `platform.openai.com`, plus optional `AI_OAUTH_ALLOWED_REDIRECT_ORIGINS`; never plaintext HTTP outside explicit automated test mode).
- **Owner Authorization & Explicit Consent (`GET/POST /api/v1/ai-oauth/authorize` + `/api/v1/ai/oauth/consent-context`):**
  - Enforces CWP superadmin authentication and `X-CSRF-Token` validation, rejects if `locked === true`, validates PKCE `S256` `code_challenge` and RFC 8707 `resource`, lets the owner choose Business Unit and Capability Scopes (requiring WebAuthn passkey verification when `AI_PASSKEY_CONNECTION_ENABLED=true` and active passkeys exist), and issues single-use 120-second authorization codes with RFC 9207 `iss` parameter on redirect.
- **Token Exchange, Rotation & Revocation (`/api/v1/ai-oauth/token`, `/api/v1/ai-oauth/revoke`):**
  - Issues 43-character `base64url` 15-minute access tokens (`auth_mode = 'oauth_access'`) and rotating 30-day refresh tokens.
  - Refresh token reuse detection (`rotated_at IS NOT NULL`) immediately revokes the entire grant family (`revoked_reason = 'refresh_reuse_detected'`), revokes all child access/refresh tokens, and appends `oauth_refresh_reuse_detected` to `ai_owner_security_events`.
  - RFC 7009 `/revoke` revokes grants, refresh tokens, and access tokens atomically.
- **Developer Token Fallback:** The 15-minute bearer token generator remains available exclusively under collapsed **Advanced Developer Access** in `Connections`, never presented as the default business-user flow.
- **Remaining External Setup Required for Live Hosted ChatGPT Pairing:**
  1. Expose CWP over a public HTTPS domain reachable by OpenAI cloud (`AI_OAUTH_ENABLED=true`, HTTPS `AI_OWNER_ORIGIN` and `AI_OAUTH_ISSUER`). Localhost HTTP cannot be reached by hosted ChatGPT without an HTTPS tunnel or production-grade deployment.
  2. Register the MCP Server URL (`https://<domain>/api/v1/ai-gateway/mcp`) in ChatGPT Apps/Connectors and complete the interactive OAuth sign-in and owner consent ceremony in the browser.

---

## 7. Connection Testing & Recovery Guidance (A4)

`POST /api/v1/ai/connections/chatgpt/test` (`services/aiOperationalReadiness.js` `testConnection`) supports both explicit developer-token testing and post-refresh/OAuth DB-backed testing without sending raw tokens back to the browser:

- **Scoped Read Adapter Probe:** Verifies `AI_READ_GATEWAY_ENABLED === 'true'`, `locked === false`, `security_epoch` alignment, active grant/token, `crm.records.count` scope grant, and `ai_capabilities` availability, then executes `crm.records.count` inside a single-capability audit transaction (`read_completed` event) without enabling or testing any other capability.
- **Persistent Pass/Fail Tracking:** Records `last_tested_at`, `last_test_status` (`passed`/`failed`), `last_test_mode` (`cwp_gateway_read`), `last_test_business_unit_id`, and `last_test_message` on `ai_agent_connections`—including outside rolled-back transactions when tests fail.
- **Clear Operational Distinction & Recovery:** UI and API responses explicitly distinguish a **CWP Scoped Gateway Self-Test** (`cwp_gateway_read`) from **External ChatGPT MCP Traffic** (`externalConnectionEstablished` / `last_used_at`), and failure responses return structured `recoveryGuidance`.

---

## 8. Owner Passkey Security & Emergency Protection (A5)

- **Reusable Owner Passkeys:** Registered credentials in `ai_owner_credentials` remain reusable across connection authorization, OAuth consent, approval verification, and emergency restoration, enforcing `userVerification: 'required'` via `@simplewebauthn/server` (`aiPasskeyVerifier.js`).
- **Challenge Hygiene:** All approval (`ai_owner_challenges`) and setup/OAuth (`ai_owner_setup_challenges`) challenges are 256-bit random, single-use (`consumed_at`), short-lived (2 minutes), bound to `owner_id`, SHA-256 `session_hash`, `action_digest`, and current `security_epoch`.
- **Consistent Lockdown & Restoration Epoch Invalidation:**
  - `POST /api/v1/ai/security/lockdown` sets `locked = TRUE`, increments `security_epoch`, and logs `emergency_lockdown` to `ai_owner_security_events`.
  - Lockdown blocks `executeRead`, `propose`, `execute`, `beginApproval`/`finishApproval`, `aiPasskeySetup.connect`, `aiConnectionSetup.activate`, and OAuth `/authorize` + `/token` across every gateway endpoint.
  - Passkey restoration (`aiPasskeySetup.finish(..., 'restore')`) requires an active owner passkey, increments `security_epoch` a second time (invalidating all pre-lockdown and pre-restoration tokens, OAuth grants, and pending approvals), logs `execution_restored`, and never auto-authorizes any AI connection or CRM mutation.
- **Zero Secret Leakage & Alert Hygiene:** Normal admin endpoints return only opaque SHA-256 credential references and timestamps—never raw tokens, `credential_id`, `public_key`, `challenge_hash`, `proof_hash`, or `security_epoch`. `AiOwnerSecurityPanel.jsx` suppresses expired `AI_ENROLLMENT_*` setup alerts when active passkeys already exist unless the owner expands **Add Passkey**.

---

## 9. AI Operations Centre Information Architecture (B1–B5)

- **Workspace Separation (`B1`):** `AiProductIntelligencePage.jsx` removes the duplicate `<header>` (leaving `AdminShell` as the single `<h1>` owner), provides an accessible workspace switcher (`AI Operations Centre` vs `AI Settings`), and persists `?tab=...&status=...` in the URL across reloads and deep links.
- **Overview (`B2` — `AiOverviewPanel.jsx`):** Renders 4 actionable `KpiCard` tiles (`Connection Status`, `Awaiting Approval`, `Approved Awaiting Execution`, `Open Feature Requests`) guarded against loading/error states (never fabricating `0`s), a 4-item Connection Readiness checklist, contextual next actions, last 5 recent activities, and a collapsed `<details>` owner-only Live Business-Data Preview.
- **Activity (`B3` — `AiActivityPanel.jsx`):** Uses a compact CWP `DataTable` (`hidePagination={true}` paired with server pagination controls) and server-side filter bar (`search`, `status`, `department`, `providerCode`, `businessUnitId`, IST `fromDate`/`toDate`). Row details open a `Drawer` with human-readable summary, verified outcome/receipt, Wouter `<Link href="/customers?customerId=...&tab=overview">` affected-record link, error/rejection reason, timeline, and raw JSON collapsed inside `<details>`.
- **Approvals (`B4` — `AiApprovalsPanel.jsx`):** Provides 7 status filter tabs (`All`, `Awaiting approval`, `Approved`, `Expired`, `Completed`, `Rejected`, `Failed / Closed`), a review `Drawer` showing explicit `Before -> Proposed` field comparison, strict separation between **Step 1: Verify & Approve** and **Step 2: Execute Approved Action**, expired-approval explanation + Close button (`/retry`), and persistent completion receipts with Wouter `<Link>` to the created/updated customer record that survive page refresh.
- **Feature Requests (`B5` — `AiFeatureRequestsPanel.jsx`):** Renamed from "Missing Features" to **Feature Requests** throughout; displays a compact tracking table, a **New Feature Request** button opening a CWP `Dialog` (business unit, capability, priority, business objective, scenario), and a detail `Drawer` supporting `PATCH /api/v1/ai/requirements/:id` status/priority triage and recorded `business_gap_incidents` history.

---

## 10. AI Settings Information Architecture (B6–B8)

- **Connections (`B6` — `AiConnectionsPanel.jsx`):** Presents **ChatGPT Integration (OAuth 2.1 + MCP)** as the primary connector with MCP Server URL copy control, readiness badge, connection mode, BU, authorized tools, CWP self-test vs external MCP traffic timestamps, `Test Business Access`, `Connect / OAuth Guide` / `Reconnect ChatGPT`, `Manage Permissions`, and `Disconnect / Revoke`. **Advanced Developer Access** (15-min bearer token) and **Planned Integrations** (`Google Gemini`, `Meta AI`, `WhatsApp Agent` with `"Planned — Not Implemented"` badges and zero fake controls) are collapsed by default inside `<details>`.
- **Capabilities & Permissions (`B7` — `AiCapabilitiesPanel.jsx` & `services/aiCapabilityStatus.js`):** Independently evaluates all 7 governance layers (`implemented`, `registered`, `registryEnabled`, `configured`, `authorized`, `locked`, `canExecute`) into 9 accurate states (`Read ready`, `Approval required`, `Proposal only`, `Authorization required`, `Configuration required`, `Migration required`, `Emergency locked`, `Registry disabled`, `Not implemented`), grouped/filtered by Business Department with last successful use, operation count, permission explanation drawer, and direct route to Connections/Owner Security.
- **Owner Security (`B8` — `AiOwnerSecurityPanel.jsx`):** Consolidates Protection Status & Emergency Lockdown / Passkey Restoration, Active Owner Passkeys & Add Passkey (with expired setup alerts hidden unless actively adding a passkey), collapsed `<details>` Advanced Passkey Recovery, and immutable Security Activity History.

---

## 11. UI/UX Consistency, Mobile Responsiveness, Dark Mode & Crash Prevention (C1–C4)

- **Design System Consistency (`C1`):** Replaced legacy inline CSS classes with CWP's `Card`, `KpiCard`, `Button`, `DataTable`, `Dialog`, `Drawer`, `StatusBadge`, `Input`, `Select`, `Textarea`, `LoadingState`, `EmptyState`, `ErrorState`, and `useToast`, maintaining `routeRegistry.js` subtitle alignment.
- **Mobile Responsiveness (`C2`):** Verified across `360px`, `390px`, `768px`, `1024px`, and `1440px` viewports plus expanded/collapsed `AdminShell` sidebar with zero page-level horizontal overflow (`scrollWidth <= innerWidth`), responsive button/tab wrapping, and `DataTable` mobile card reflow below `768px`.
- **Dark Mode (`C3` — `admin-react/src/modules/ai/aiWorkspace.css`):** Scoped `.cwp-ai-workspace` (supporting both `@media (prefers-color-scheme: dark)` and `:root[data-theme="dark"]`) establishes an opaque dark surface (`#0b1220` canvas / `#0f172a` surface) and overrides CWP tokens, shared surfaces, tables, dialogs/drawers, inputs, and semantic badges to maintain WCAG AA text contrast (`>= 4.5:1`).
- **Crash Prevention (`C4`):** Added defensive array/object normalizers (`asArray`, `asObject`), module-level `ErrorBoundary`, `AiQueryState` loading/error guards, and explicit HTTP `401`/`403`/`404`/`500`/`503` (`AI_SCHEMA_PENDING`) handling without fabricated defaults.

---

## 12. Backend API Contracts, Operational Status & CRM Actions Verification (D2–D4)

- **MCP & REST Contracts (`D2`):**
  - Reordered `DEFINITIONS` in `services/aiReadGateway.js` so `crm.records.count` (`customer_record_count`) is index `0` in `tools/list`, restoring strict MCP contract compliance (`tests/test_ai_gateway_dev.js`).
  - `aiMcpGateway.js` validates Bearer format *before* rate-limit bucket accounting and returns RFC 9728 `WWW-Authenticate` on `401`.
  - Added server-side pagination/filtering on `GET /api/v1/ai/activity`, status-group filtering on `GET /api/v1/ai/approvals`, and `PATCH /api/v1/ai/requirements/:id` + `GET /api/v1/ai/requirements/:id/incidents`.
- **CRM Actions & Canonical Transactions (`D3`):**
  - `aiCrmActions.propose()` pre-checks duplicate phone conflicts (`DUPLICATE_CUSTOMER_PHONE`) and updates `last_used_at`.
  - `aiCrmActions.execute()` records `crm_execution_failed` outside rolled-back transactions on domain errors (`CRM_SAVE_FAILED`, `DUPLICATE_CUSTOMER_PHONE`, `AI_CRM_MUTATION_DENIED`), and `aiGovernanceRouter.js` surfaces safe non-secret domain error messages instead of generic `403` masking.
  - `aiCrmMutations.apply()` preserves existing `vehicles` and `service_locations` during `crm.leads.convert` and enqueues `crm.lead.converted` via `repos.outbox` when ready.
  - `aiApprovalEndpoint.reviewProposal()` enforces `approval_valid` (`expires_at > clock_timestamp()` and `security_epoch` match) before setting `executionEnabled: true`.
- **Operational Status Alignment (`D4`):** Removed hardcoded contradictory booleans in `aiGovernanceService.js` (`gatewayMode`, `ownerExecutionEnabled`, `providerProvisioningEnabled`) and `aiOwnerSecurityService.js` (`executionEnabled`, `passkeyEnrollmentEnabled`), computing them truthfully from `(env, db)` while preserving owner-only internal preview semantics (`externalAccessEnabled: false` in `aiBusinessRead.js`).

---

## 13. Verification Results (DB-DEV, OAuth Lifecycle & Chromium Browser E2E)

All verification commands below were executed against local code and verified Neon `DB-DEV` (`ep-weathered-frost-bi6gwflo`, all test fixtures rolled back cleanly):

| Verification Command / Suite | Scope Covered | Result |
|---|---|---|
| `npm run migrate` (DB-DEV verified `096`–`109` in `meta.schema_migrations`) | Unblocked `105`, applied `104`–`109`, verified `crm.records.count` active + `last_test*` columns + 4 `ai_oauth_*` tables | **PASS** |
| `node --check server.js` + `routes/v1/ai*.js` + `services/ai*.js` | Syntax check across `server.js`, 4 AI route modules, and 29 AI service modules | **PASS** |
| `npm run test:ai` (19 suites) | Phase 1/2 governance, security, approval policy/consumption/endpoint, passkey enrollment/verifier/revocation, read/external/MCP/OAuth discovery, gap capture | **PASS (19/19)** |
| `test_ai_crm_actions.js`, `test_ai_crm_mcp_integration.js`, `test_ai_crm_mutations.js`, `test_ai_operational_p0.js`, `test_ai_enrollment_readiness.js` | CRM action/mutation validation, MCP proposal routing, P0 readiness/restoration, enrollment readiness | **PASS (5/5)** |
| `node --env-file=.env tests/test_ai_gateway_dev.js` | Real `DB-DEV` HTTP MCP `tools/list`, 5 aggregate tools, duplicate/invalid/revoked token checks | **PASS** |
| `node tests/test_ai_stabilization_p0_p1.js` | Real `DB-DEV` integration: 9 capability states, readiness state machine, post-refresh `testConnection`, BU isolation, WebAuthn challenge expiry/replay, lockdown/restore epoch bump, duplicate phone, `crm_execution_failed`, lead convert + outbox + vehicles/locations, Activity pagination & Feature Requests | **PASS (7/7 sections)** |
| `node tests/test_ai_oauth_lifecycle.js` | Real `DB-DEV` HTTP integration: RFC 9728/8414 discovery, RFC 7591 DCR, superadmin/CSRF/lockdown consent, PKCE `S256` token exchange, MCP `401` `WWW-Authenticate` + `tools/call`, refresh rotation & reuse family revocation, RFC 7009 revocation | **PASS (5/5 sections)** |
| `node tests/test_ai_oauth_security_regressions.js` | Real `DB-DEV` regression: authorization code permanently consumed after failed PKCE `code_verifier`, refresh token rejects mismatched RFC 8707 `resource` (`invalid_target`, HTTP 400) | **PASS** |
| `node tests/test_ai_browser_e2e.js` | Local `server.js` (`localhost:3005`) + Chromium Playwright: all 7 AI screens x 5 viewports (`360`–`1440`) x Light & Dark modes (WCAG AA contrast check), expanded/collapsed sidebar, URL tab reload, synthetic rich states, `401`/`403`/`500`/`503`/delay crash resilience, zero console/page/5xx errors | **PASS** |
| `npm run build:admin` / Vite production dry-build | Verified `2450` modules transformed and `public/admin-react/index.html` + hashed `AiProductIntelligencePage-dO40JfwD.js` bundle match final source (including backtick→`<code>` and `"None registered"` polish fixes) | **PASS** |
| `git diff --check` | Whitespace and merge-marker hygiene across working tree | **PASS** |

---

## 14. Honest Completion Classification Matrix

| Req ID | Requirement Summary | Classification | Evidence & Notes |
|---|---|---|---|
| **R1** | Architectural model, canonical service reuse, Git & DB-DEV safety | **Complete** | Canonical services reused; zero financial/workforce mutations; `DB-DEV` only; `.cwp-customer-*.cjs` and P1 work preserved; no GitHub push/prod touch. |
| **A1** | Full end-to-end audit (SQL, constraints, routes, frontend, tests) | **Complete** | Verified live `DB-DEV` schema, `server.js`, all `routes/v1/ai*.js`, `services/ai*.js`, frontend modules, and 29 total AI test scripts (including `test_ai_oauth_security_regressions.js`). |
| **A2** | Single reliable connection readiness state machine | **Complete** | `readinessState`, `oauthState`, `connectionMode`, `externalConnectionEstablished`, `lastTest`; zero false positives from stale rows/tokens. |
| **A3** | ChatGPT OAuth 2.1 + PKCE + MCP + external setup docs | **Partial — External HTTPS / ChatGPT Registration Required** | All local RFC 9728/8414/7591/PKCE/refresh-rotation/revocation/MCP endpoints and UI consent implemented and verified end-to-end on `DB-DEV`; live pairing with OpenAI cloud requires public HTTPS hosting (`AI_OWNER_ORIGIN` / `AI_OAUTH_ISSUER`) and registering the MCP URL in ChatGPT Connectors. |
| **A4** | Real scoped connection testing & recovery guidance | **Complete** | `testConnection()` validates post-refresh DB grants or explicit tokens via `crm.records.count`, persists pass/fail status/BU, and distinguishes CWP self-test from external MCP traffic. |
| **A5** | Owner passkey reuse, challenge binding, consistent lockdown/restoration | **Complete** | WebAuthn `userVerification: 'required'`, 2-min single-use session/action/epoch-bound challenges, lockdown/restore epoch bumps across all endpoints, zero secret/credential leakage, hidden expired alerts when passkeys exist. |
| **B1** | Separate AI Operations Centre & AI Settings, single header, URL tab state | **Complete** | Group switcher + `?tab=` persistence + `AdminShell` single `<h1>`. |
| **B2** | Overview actionable KPIs without fake zeros | **Complete** | 4 linked `KpiCard` tiles, `LoadingState`/`ErrorState` guards, readiness checklist, 5 recent activities, collapsed preview. |
| **B3** | Activity compact table, server filters/pagination, receipt drawer | **Complete** | Server-side search/status/dept/provider/BU/IST dates, pagination, timeline + receipt + Wouter customer `<Link>`, raw JSON collapsed. |
| **B4** | Approvals status views, diff, 2-step approve/execute, persistent receipts | **Complete** | 7 status tabs, Before/Proposed table, Step 1 vs Step 2 separation, expired close (`/retry`), persistent receipts surviving refresh. |
| **B5** | Feature Requests rename, dialog, status/priority workflow & incidents | **Complete** | Renamed throughout, modal `Dialog`, `PATCH /requirements/:id` status/priority triage, `business_gap_incidents` drawer. |
| **B6** | Connections with ChatGPT primary, collapsed Planned & Dev Access | **Complete** | ChatGPT primary OAuth/MCP card; Planned Integrations (3 providers) and 15-min developer token collapsed by default. |
| **B7** | Capabilities & Permissions 7-layer classification & 9 states | **Complete** | `aiCapabilityStatus.js` aligned with gateway enforcement; department filters, 9 state labels, 7-layer inspection drawer. |
| **B8** | Owner Security consolidation & enrollment alert hygiene | **Complete** | Protection status, passkeys, Add Passkey, collapsed recovery, security history; expired alerts hidden when passkeys exist. |
| **C1** | CWP admin design-system consistency | **Complete** | Uses `Card`, `KpiCard`, `DataTable`, `Dialog`, `Drawer`, `StatusBadge`, `Button`, `useToast`. |
| **C2** | Mobile responsiveness (`360px`–`1440px`) + sidebar states | **Complete** | Playwright verified zero horizontal overflow across all 7 screens x 5 viewports and expanded/collapsed sidebar. |
| **C3** | Light & Dark mode WCAG AA contrast | **Complete** | Scoped `.cwp-ai-workspace` dark styles verified in Chromium (`>= 4.5:1` contrast, opaque dark surfaces, dialogs/drawers). |
| **C4** | Runtime crash prevention across loading/error/empty shapes | **Complete** | `ErrorBoundary`, `asArray`/`asObject`, verified `401`/`403`/`500`/`503`/delay responses without crashes. |
| **D1** | AI migrations 096–109 integrity without historical rewrites | **Complete** | Unapplied `105` quote fix + idempotent forward `109` applied and verified on `DB-DEV`. |
| **D2** | REST, OAuth & MCP API contract verification | **Complete** | `tools/list` ordering fixed, auth-before-ratelimit, RFC 9728 `401` header, new Activity/OAuth/Requirement endpoints verified. |
| **D3** | CRM actions against canonical services & PostgreSQL schema | **Complete** | Duplicate phone pre-check, out-of-tx `crm_execution_failed`, `crm.lead.converted` outbox enqueue, vehicles/locations preserved. |
| **D4** | Removal of contradictory static operational booleans | **Complete** | Derived truthfully from `(env, db)` in `aiGovernanceService.js` and `aiOwnerSecurityService.js`. |
| **F** | 15-section P0/P1 stabilization report | **Complete** | This document (`docs/reports/CWP_AI_OPERATIONS_CENTRE_P0_P1_STABILIZATION_REPORT.md`), zero secrets/PII included. |

---

## 15. Independent Code Review Readiness & Remaining Operational Notes

- **Local Workspace State:** All backend changes, `migrations/105` & `109`, React source modules (`admin-react/src/modules/AiProductIntelligencePage.jsx`, `admin-react/src/modules/ai/*`, `admin-react/src/shell/routeRegistry.js`), built static assets (`public/admin-react/*`), test suites (`tests/test_ai_stabilization_p0_p1.js`, `tests/test_ai_oauth_lifecycle.js`, `tests/test_ai_oauth_security_regressions.js`, `tests/test_ai_browser_e2e.js`), preserved `.cwp-customer-*.cjs` files, and this report remain local on `main` (`366b910` + working tree) with **zero commits or pushes to GitHub** and **zero production writes**.
- **Steps Required to Pair Live Hosted ChatGPT:**
  1. Complete independent code review and merge/deploy through the owner-approved release workflow (including running `npm run migrate` against target environment only upon explicit owner authorization).
  2. Configure HTTPS runtime environment variables: `AI_READ_GATEWAY_ENABLED=true`, `AI_OAUTH_ENABLED=true`, `AI_OWNER_ORIGIN=https://<public-domain>`, `AI_OAUTH_ISSUER=https://<public-domain>`, plus optional capability opt-in flags (`AI_DETAILED_READ_ENABLED`, `AI_CRM_PROPOSALS_ENABLED`, `AI_CRM_MUTATIONS_ENABLED`, `AI_CRM_EXECUTION_ENABLED`, `AI_APPROVAL_UI_ENABLED`, `AI_PASSKEY_CONNECTION_ENABLED`, `AI_OWNER_RESTORE_ENABLED`) and `AI_CONNECTION_OWNER_ID` / `AI_CONNECTION_UNIT_ID`.
  3. Enroll the owner hardware passkey in **AI Settings -> Owner Security**, unlock protection if locked, then add `https://<public-domain>/api/v1/ai-gateway/mcp` as an OAuth 2.1 MCP Connector in ChatGPT and complete the browser consent flow.
