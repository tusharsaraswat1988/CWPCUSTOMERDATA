# CWP Communication Center — Implementation Report

**Audit Status:** Final Acceptance Audit Completed (Local Development + DB-DEV)  
**Target Environment:** Local Development + DB-DEV (`ep-weathered-frost-bi6gwflo`, database `neondb`)  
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

## 2. Canonical Behavior Across the Four Audited Areas

### A. OTP Failure & Worker Lease Recovery (`OTP-RETRY-01`)
- `security_otp` / `is_security_critical` messages enforce `retry_budget = 0` at DB (`chk_comm_msg_security_zero_retry`), worker, and API layers.
- Any OTP dispatch failure — whether **provider explicit rejection** (`permanent_failure` / `transient_failure`), **uncertain timeout** (`uncertain_acceptance`), **lease expiry before dispatch**, or **worker crash after provider acceptance before Phase 3** — transitions deterministically to terminal `status = 'failed'` with `retry_count = 0`, scrubs `rendered_content_enc = NULL`, and never enters `queued` or `dead_letter` (`dead_letter` is reserved for non-OTP messages that exhausted `retry_budget > 0`).
- Neither automatic retries (`claimDueMessages` queries `status = 'queued'`) nor Admin Manual Retries (`409 OTP_MANUAL_RETRY_FORBIDDEN`) can resend an OTP. Only an explicit customer-initiated `POST /api/v1/communications/otp/resend` can issue a new challenge.

### B. Resend OTP — Challenge Lifecycle
- `otpService.resendOtp` **always creates a new `otp_challenges` row** with a fresh 6-digit HMAC-SHA256-hashed OTP, a fresh `dispatch_group_id`, `parent_challenge_id` pointing to the prior challenge, and `resend_count = latest.resend_count + 1`.
- Executed under `pg_advisory_xact_lock(hashtext('otp_mobile:' || mobileHash || ':' || purpose))`, it atomically enforces hourly mobile/IP rate limits and the 60s resend cooldown (`429 OTP_COOLDOWN_ACTIVE`) — serializing concurrent resend requests — and calls `otpChallengesRepo.supersedeActiveChallenges` to mark all prior active challenges `status = 'superseded'`.
- `verifyOtp` rejects `status = 'superseded'` (`409 OTP_SUPERSEDED`), locks after 5 failed attempts (`429 OTP_MAX_ATTEMPTS_EXCEEDED`), rejects expired challenges (`410 OTP_EXPIRED`), and consumes verified challenges atomically (`consumed_at`, `409 OTP_ALREADY_USED`).

### C. Canonical Message Categories & Unified Consent Mapping
Implemented in `services/communications/consentPolicy.js` and shared across dispatch (`communicationEngineService.js`), worker pre-send recheck (`communicationWorkerService.js`), and manual retry compliance recheck (`communicationRepo.js`):

| Implemented `message_category` | Canonical Category | Consent Rule | Suppression Rule |
|---|---|---|---|
| `security_otp` | `security_otp` | Never blocked by marketing opt-in/opt-out, email complaint, or promotional channel opt-outs | Suppressed only by `Global Mandatory Deny` (`routing`), `otp_emergency_shutdown`, or missing destination address |
| `transactional` | `transactional` | Never suppressed by `marketing_opt_out` or `email_complaint_recorded` (`COMM-D26`) | Suppressed by `Global Mandatory Deny`, channel disabled in matrix, `transactional_eligible = FALSE`, channel opt-out (`*_opt_in = FALSE`), or `email_bounced = TRUE` |
| `operational_alert` | `operational` | Never suppressed by `marketing_opt_out` or `email_complaint_recorded` | Suppressed by `Global Mandatory Deny`, channel disabled in matrix, channel opt-out (`*_opt_in = FALSE`), or `email_bounced = TRUE` |
| `reminder` | `transactional` | Service reminders (`respects_marketing_opt_out = FALSE`) remain eligible after marketing opt-out | Suppressed by `Global Mandatory Deny`, channel disabled in matrix, channel opt-out (`*_opt_in = FALSE`), or `email_bounced = TRUE` |
| `marketing` | `marketing` | Requires `marketing_opt_in = TRUE` and `marketing_opt_out = FALSE` | Suppressed by `Global Mandatory Deny`, channel disabled, missing marketing opt-in, `marketing_opt_out = TRUE`, `email_complaint_recorded = TRUE` (email), `email_bounced = TRUE` (email), or channel opt-out (`*_opt_in = FALSE`) |

### D. Phase 1C Regression Isolation
- `migrations/086_communication_center.sql` and `services/communications/*` / `db/repositories/communicationRepo.js` / `otpChallengesRepo.js` contain **zero** references to `customer_code_seq` or `lead_code_seq`.
- The `test_phase1c_migration_safety.js` `schemaPreflight` failure (`customer_code_seq`, `lead_code_seq`) is caused solely by pre-existing uncommitted customer standardization changes (`db/repositories/customersRepo.js` + `migrations/087_customer_id_standardization.sql`). Excluding those two unrelated files yields `schemaPreflight` status `COMPATIBLE` with `missing: []`.

---

## 3. Files Created & Modified

### Database & Environment
- `migrations/086_communication_center.sql` — 10 tables/extensions, Corrections A, B, C, triggers, indexes, seeds.
- `lib/commEnvConfig.js` — Environment parsing, validation, and secret-free sanitized config summary.
- `.env.example` & `.env.development.example` — Communication Center variable contract (live providers disabled by default).

### Backend Services & Repositories
- `db/index.js` — Hardened `withTransaction` client error listener & socket disposal on transient disconnects.
- `db/repositories/communicationRepo.js` — Routing Matrix, templates, preferences/complaints, messages, lifecycle events, 3-phase worker DB primitives, lease recovery (with OTP `rendered_content_enc` scrub), atomic manual retry (`executeAtomicManualRetry` with live routing + consent/compliance recheck), and Unified Inbox.
- `db/repositories/otpChallengesRepo.js` — OTP challenge persistence, rate-limit counts, attempt locking, single-use consumption, deterministic `ORDER BY created_at DESC, id DESC`.
- `db/repositories/index.js` — Exports `communication` and `otpChallenges`.
- `services/orgScopeService.js` — Added `comm.*` D-17 RBAC permissions (`superadmin`, `business_unit_admin`, `city_manager`; zero `comm.*` or payroll access for `cleaner`).
- `services/communications/commCrypto.js` — AES-256-GCM payload encryption, HMAC-SHA256 OTP hashing, masking, and deep PII/secret redaction.
- `services/communications/consentPolicy.js` — Shared canonical category mapping and consent/compliance evaluator.
- `services/communications/templateRenderService.js` — Safe bilingual (`en`/`hi`) template interpolation and preview.
- `services/communications/communicationEngineService.js` — Universal Parallel Delivery (`COMM-D21`), shared consent gate, outbox enqueueing.
- `services/communications/communicationWorkerService.js` — 3-phase worker (`FOR UPDATE SKIP LOCKED` + 60s lease), lease recovery, live matrix & consent recheck, `COMM-D25` receipt wait monitor, webhook verification & `COMM-D24`/`COMM-D26` processing.
- `services/communications/otpService.js` — Phase 5 OTP engine & `OTP-RETRY-01` Option A.
- `services/communications/adapters/*` — `baseAdapter.js`, `mockAdapter.js`, `emailResendAdapter.js`, `whatsappBspAdapter.js`, `smsDltAdapter.js`, `adapterRegistry.js`.

### APIs, Admin Frontend, Tests & Docs
- `routes/v1/communicationsRouter.js`, `routes/v1/router.js`, `server.js`
- `admin-react/src/modules/CommunicationsPage.jsx`, `admin-react/src/modules/communications/*`, `admin-react/src/shell/routeRegistry.js`, `public/admin-react/*`
- `tests/test_communication_center.js`, `tests/test_communication_center_e2e.js`, `tests/test_phase10_stage10_1_command_centre.js`, `package.json`
- `docs/communication/*`
