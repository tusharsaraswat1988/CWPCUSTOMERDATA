# CWP Communication Center — Implementation Report

**Authorization Scope:** Local Development + DB-DEV (`ep-weathered-frost-bi6gwflo`) only  
**Live Provider Status:** Disabled (`COMM_MOCK_MODE=true`, `COMM_*_LIVE_ENABLED=false`)  
**Production Status:** Offline / No-Touch

---

## 1. Architecture Summary

The CWP Communication Center is implemented inside the existing Node.js modular monolith (`server.js` + `routes/v1/*`) and Admin React 19 + Vite 6 + Tailwind v4 frontend (`admin-react/`), reusing existing CWP foundations:
- **Transactional Outbox:** Reuses `public.domain_outbox_events` (`services/outboxService.js`, `db/repositories/outboxRepo.js`), extended with lease columns (`claimed_by`, `claimed_at`, `lease_expires_at`) and unique idempotency index.
- **Auth, RBAC & D-17 Scope:** Reuses `services/securityPolicyService.js`, `services/orgScopeService.js`, and `db/repositories/orgAccessRepo.js`.
- **Immutable Audit & Admin Alerts:** Reuses `db/repositories/auditLogsRepo.js` and `services/realtimeEventService.js` (`emitAdminNotification` backed by `admin_notifications`).
- **Admin UI Design System:** Built using existing M3 + CWP Navy/Cyan UI components (`Card`, `KpiCard`, `DataTable`, `Dialog`, `Drawer`, `Tabs`, `StatusBadge`, `Toast`).

---

## 2. Files Created & Modified

### Database & Environment
- `migrations/086_communication_center.sql` — 9+ core tables, 3 mandatory corrections, triggers, indexes, seeds.
- `lib/commEnvConfig.js` — Environment parsing, validation, and secret-free sanitized config summary.
- `.env.example` — Updated with full Communication Center variable contract (live providers disabled by default).
- `.env.development.example` — Local mock-mode development template targeting DB-DEV only.

### Backend Services & Repositories
- `db/index.js` — Hardened `withTransaction` client error listener & socket disposal on transient disconnects.
- `db/repositories/communicationRepo.js` — Routing Matrix, templates, preferences/complaints, messages, lifecycle events, 3-phase worker DB primitives, lease recovery, atomic manual retry (`executeAtomicManualRetry`), and Unified Inbox.
- `db/repositories/otpChallengesRepo.js` — OTP challenge persistence, rate-limit counts, attempt locking, single-use consumption.
- `db/repositories/index.js` — Exports `communication` and `otpChallenges`.
- `services/orgScopeService.js` — Added `comm.*` D-17 RBAC permissions (`superadmin`, `business_unit_admin`, `city_manager`; zero `comm.*` or payroll access for `cleaner`).
- `services/communications/commCrypto.js` — AES-256-GCM payload encryption, HMAC-SHA256 OTP hashing, masking, and deep PII/secret redaction.
- `services/communications/templateRenderService.js` — Safe bilingual (`en`/`hi`) template interpolation and preview.
- `services/communications/communicationEngineService.js` — Universal Parallel Delivery (`COMM-D21`), consent gate (`COMM-D26`), outbox enqueueing.
- `services/communications/communicationWorkerService.js` — 3-phase worker (`FOR UPDATE SKIP LOCKED` + 60s lease), lease recovery, live matrix recheck, `COMM-D25` receipt wait monitor, webhook verification & `COMM-D24`/`COMM-D26` processing.
- `services/communications/otpService.js` — Phase 5 OTP engine & `OTP-RETRY-01` Option A (zero auto-retry, explicit resend new dispatch group, 60s cooldown, mobile/IP rate limits, 5 attempts, single-use, emergency shutdown).
- `services/communications/adapters/baseAdapter.js` — Error classification & HMAC signature verification.
- `services/communications/adapters/mockAdapter.js` — Full local/test simulation adapter per channel.
- `services/communications/adapters/emailResendAdapter.js` — Resend-ready adapter (`open_tracking` permanently OFF; live disabled by default).
- `services/communications/adapters/whatsappBspAdapter.js` — Vendor-neutral BSP scaffold (awaits Owner BSP selection).
- `services/communications/adapters/smsDltAdapter.js` — Vendor-neutral Indian DLT scaffold (awaits Owner vendor selection).
- `services/communications/adapters/adapterRegistry.js` — Per-channel mock/live adapter selection.

### APIs & Server
- `routes/v1/communicationsRouter.js` — All `/api/v1/communications/*` endpoints.
- `routes/v1/router.js` — Mounts `/api/v1/communications/*`.
- `server.js` — Exempts signed webhooks & public OTP endpoints from admin cookie pre-auth while keeping admin routes fully authenticated + CSRF-protected; optionally starts `CommWorker` & `CommReceiptMonitor` when `COMM_ENGINE_ENABLED=true` and `COMM_WORKER_ENABLED=true`.

### Admin Frontend (`admin-react/`)
- `admin-react/src/modules/CommunicationsPage.jsx` — Scope selector bar (BU/City), Dashboard KPIs & channel stats, Tab navigation.
- `admin-react/src/modules/communications/CommRoutingTab.jsx` — Global/BU/City Routing Matrix, Global Mandatory Deny, effective preview, audit history (Superadmin-only writes).
- `admin-react/src/modules/communications/CommLogsTab.jsx` — Filtered logs, sibling group drawer, lifecycle timeline, and atomic Manual Retry modal.
- `admin-react/src/modules/communications/CommTemplatesTab.jsx` — Bilingual EN/HI templates, versioning, approval workflow, and live preview.
- `admin-react/src/modules/communications/CommConsentTab.jsx` — Consent, marketing opt-in/out, complaint evidence, and audit logs.
- `admin-react/src/modules/communications/CommInboxTab.jsx` — BU/City-isolated Unified Inbox with thread history, status, and replies.
- `admin-react/src/modules/communications/CommOtpSecurityTab.jsx` — OTP emergency shutdown controls, limits, and audit log.
- `admin-react/src/shell/routeRegistry.js` — Registers `/communications` route under Command Centre.

### Automated Tests & Documentation
- `tests/test_communication_center.js` — 30-scenario unit + DB-DEV integration test suite.
- `tests/test_communication_center_e2e.js` — Real Chromium Playwright E2E test suite across all Communication Center screens.
- `package.json` — Added `test:comm` script.
- `docs/communication/*` — Full implementation, schema, API, environment, test, and handover documentation.
