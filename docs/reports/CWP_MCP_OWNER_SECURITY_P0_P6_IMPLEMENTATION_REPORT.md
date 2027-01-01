# CWP MCP — Comprehensive Owner Security, Trusted Sessions, Mobile Approval & Production Readiness Report (P0–P6)

**Date:** 2027-01-01  
**Repository:** `D:/cwp customer data app`  
**Environment Used:** DB-DEV only (`ep-weathered-frost-bi6gwflo.c-5.ap-southeast-1.aws.neon.tech`)  
**Production Status:** **OFFLINE / UNTOUCHED** (`ep-still-block-bifdmum1` was never read, connected, migrated, or tested)

---

## 1. Executive Summary

Implemented end-to-end P0 through P6 controls for CWP MCP owner authorization, risk classification, fail-closed session binding, trusted low-risk execution windows, owner-specific mobile push approvals, immutable batch approvals, and cascading emergency lockdown. All new execution capabilities are **disabled by default** via server-controlled feature flags and backed by additive migration `121_ai_owner_security_trusted_push_batch.sql`.

## 2. Initial Security Findings (P0.1 Forensic Audit)

1. **Fail-open session binding (`services/aiApprovalConsumption.js`):** Optional `sessionHash` allowed SQL predicate `($6::text IS NULL OR c.session_hash=$6)` to bypass session binding if omitted.
2. **Caller missing `sessionHash` (`services/aiReadTokenIssuer.js`):** `issueReadToken` invoked `consumeApproval(...)` without passing `sessionHash`.
3. **No central server-side risk classifier:** Risk levels were assigned inline in individual services rather than derived from validated capability + field-level diff + side effects.
4. **Incomplete lockdown cascade (`services/aiOwnerSecurityService.js`):** `lockdown()` updated `ai_owner_security_policy` (`locked=TRUE`, `security_epoch + 1`) without cascading revocation/cancellation across active read tokens, OAuth grants, refresh tokens, trusted sessions, unconsumed challenges, unconsumed approvals, queued push dispatches, or pending batches.
5. **No owner-specific push enrollment or SSRF protection:** General `adminPushService.js` broadcasts to all admins keyed by free-text username (`admin_user`), unsuitable for sensitive owner approval alerts.

## 3. Final Architecture & Authorization Flow

```
ChatGPT / MCP Client
  → OAuth 2.1 Bearer Auth (aiMcpAuth)
  → R4 Prohibited Boundary Check (aiRiskClassifier)
  → Scope, Agent, Owner, BU & Policy Epoch Validation
  → Validated Action Envelope + Canonical SHA-256 Digest (aiApprovalPolicy)
  → Server-Side Risk Tier (R0 / R1 / R2 / R3 / R4)
     ├─ R0: Scoped Read-Only Query (no mutation)
     ├─ R1 + AI_TRUSTED_SESSIONS_ENABLED=true + Active Trusted Session:
     │      Atomic tx: lock session → increment counter (<5) → ledger insert → mutate → audit → receipt
     ├─ R1 (no session) / R2 / R3:
     │      Persist pending_approval → queue generic owner-only push outbox →
     │      Owner opens /admin/approve/:operationId → fresh passkey assertion →
     │      Verify & Execute (mandatory sessionHash, digest, epoch) → atomic tx → receipt
     └─ R4: Rejected unconditionally at MCP & proposal boundaries
```

## 4. Risk Classification Matrix (`services/aiRiskClassifier.js`)

| Tier | DB `risk_level` | Examples | Auth Requirement | Trusted Session | Batch Eligible |
|---|---|---|---|---|---|
| **R0** | `low` | Counts, lookups, BI analytics, profile | Valid OAuth bearer + scope | N/A | N/A |
| **R1** | `low` | Append-only notes on active customer/lead (≤500 chars) | Trusted session OR owner passkey | Yes (when enabled) | Yes |
| **R2** | `medium` | Name/phone/email/notes overwrite, create customer/lead, lead conversion | Fresh action-specific passkey | No | Create/notes only; conversion excluded |
| **R3** | `high` | WhatsApp dispatch, payments/refunds/credits/billing, deactivation/archival | Fresh independent passkey | No | No |
| **R4** | `critical` | Hard delete customer, raw SQL, credential extraction/replace, disable security, audit deletion, shell/infra | **Prohibited** | No | No |

Client-supplied `risk`, `riskLevel`, `trusted`, or `approved` fields are ignored.

## 5. Trusted-Session Security Contract (P1)

- **Service:** `services/aiTrustedSessionService.js`, `services/aiTrustedSessionPolicy.js`
- **Tables:** `public.ai_trusted_sessions`, `public.ai_trusted_session_usage` (append-only trigger enforced)
- **Fixed Limits:** 10 minutes max (DB CHECK `<= activated_at + 10 min`), 5 operations max (DB CHECK `<= 5`), no auto-renewal, no rollover, no escalation.
- **Scope Binding:** Immutable `owner_id`, `agent_id`, `oauth_grant_id`, `business_unit_id`, `credential_id`, `security_epoch`, `policy_version`.
- **Structured Statuses:** `trusted_execution_completed`, `approval_required`, `trusted_session_expired`, `trusted_session_limit_reached`, `trusted_session_revoked`, `action_not_permitted_in_trusted_session`, `trusted_sessions_disabled`.
- **Activation:** Requires authenticated owner session + fresh WebAuthn passkey assertion + explicit confirmation.
- **Default Flag:** `AI_TRUSTED_SESSIONS_ENABLED` defaults to `false`.

## 6. Owner Mobile Push Approval Architecture (P2)

- **Service:** `services/aiOwnerPushService.js`
- **Tables:** `public.ai_owner_approval_devices`, `public.ai_owner_push_dispatches` (deduplicated via `UNIQUE(operation_id, device_id)`)
- **Targeting:** Strictly immutable `owner_id` UUID; generic admin broadcasts are never reused for approvals.
- **SSRF Protection:** HTTPS-only, rejects IP literals/localhost/private hosts/credentials/fragments, allowlists official browser Web Push hosts (`fcm.googleapis.com`, `updates.push.services.mozilla.com`, `*.push.apple.com`, `*.notify.windows.com`, plus optional `AI_PUSH_ALLOWED_HOSTS`).
- **Lock-Screen Hygiene:** Generic payload only — `"CWP — Owner approval required"` / `"A business action is awaiting your review."`, same-origin URL `/admin/approve/<operationId>`. Zero customer names, phones, amounts, or tokens.
- **Mobile Route:** `/admin/approve/:operationId` (`admin-react/src/modules/ai/AiMobileApprovalPage.jsx`, 9.07 kB lazy chunk) with one-action **Verify & Execute** (`POST /api/v1/ai/approvals/:id/verify-and-execute`) and secondary **Reject**.
- **Service Worker:** `admin-sw.js` enforces same-origin `/admin` URL safety and opens dedicated `/admin/approve/:id` windows directly.
- **Default Flag:** `AI_OWNER_PUSH_APPROVAL_ENABLED` defaults to `false`.

## 7. Batch Approval Architecture (P3)

- **Service:** `services/aiBatchApprovalService.js`
- **Tables:** `public.ai_action_batches`, `public.ai_action_batch_items`
- **Manifest Integrity:** Canonical JSON + SHA-256 `batch_digest` binding owner, agent, BU, execution mode, policy version, sequence order, operation IDs, capabilities, action digests, and risk tiers.
- **Conservative Cap:** `MAX_BATCH_SIZE = 10` (DB CHECK `1..10`).
- **Exclusion Semantics:** Excluding an item cancels the old pending batch and creates a **new immutable batch manifest** (`parent_batch_id`) requiring fresh passkey authorization.
- **Execution Modes:** `atomic` (all-or-nothing transaction) and `per_item` (isolated per-item receipts with explicit `partial` status).
- **Default Flag:** `AI_BATCH_APPROVAL_ENABLED` defaults to `false`.

## 8. Emergency Lockdown & Granular Revocation (P4)

`aiOwnerSecurityService.lockdown(ownerId)` executes inside a DB transaction to:
1. Set `locked = TRUE`, increment `security_epoch`.
2. Revoke all active `ai_agent_read_tokens`, `ai_oauth_grants`, `ai_oauth_refresh_tokens`, and `ai_trusted_sessions`.
3. Expire/consume all open `ai_owner_challenges`, `ai_owner_setup_challenges`, and `ai_owner_approvals`.
4. Cancel all queued `ai_owner_push_dispatches` and pending `ai_action_batches`.
5. Record structured `emergency_lockdown` event in `ai_owner_security_events`.

Unified Command Centre summary endpoint: `GET /api/v1/ai/security/command-centre` powering compact UI cards inside `AiOwnerSecurityPanel.jsx`.

## 9. Database Schema & Migrations

- **New Migration:** `migrations/121_ai_owner_security_trusted_push_batch.sql` (strictly additive, idempotent; checksum `0c5813b11300...` recorded in `meta.schema_migrations` on DB-DEV).
- **Frozen Migrations Untouched:** `000`–`120` unmodified.

## 10. New Server-Controlled Feature Flags (Safe Defaults)

| Variable | Default | Purpose |
|---|---|---|
| `AI_TRUSTED_SESSIONS_ENABLED` | `false` | Enables P1 trusted-session execution for R1 append-only notes |
| `AI_OWNER_PUSH_APPROVAL_ENABLED` | `false` | Enables P2 owner-specific push dispatch outbox |
| `AI_BATCH_APPROVAL_ENABLED` | `false` | Enables P3 batch approval proposals & execution |

Existing flags preserved: `AI_READ_GATEWAY_ENABLED`, `AI_CRM_PROPOSALS_ENABLED`, `AI_CRM_MUTATIONS_ENABLED`, `AI_CRM_EXECUTION_ENABLED`, `AI_APPROVAL_UI_ENABLED`, `AI_OWNER_ORIGIN`.

## 11. Verification Evidence

- **Adversarial P0–P5 Suite (`tests/test_ai_security_p0_p5.js`):** PASS (all 6 domains: risk classifier, trusted-session enforcement, push SSRF & payload hygiene, batch manifest integrity, cascading lockdown, MCP R4 boundary rejection).
- **Fail-Closed Consumption (`tests/test_ai_approval_consumption.js`, `tests/test_ai_read_token_issuer.js`, `tests/test_ai_crm_actions.js`):** PASS (missing/null/invalid `sessionHash` rejected before DB execution).
- **AI Regression Suite (`npm run test:ai` + `test_ai_crm_mutations.js` + `test_ai_trusted_session_policy.js`):** PASS (all suites including MCP, OAuth discovery, BI gateway, WhatsApp dispatch mock, passkey verifier, enrollment, and revocation).
- **DB-DEV Migration & Constraint Verification (`ep-weathered-frost-bi6gwflo`):**
  - Migration `121` applied cleanly and re-executed idempotently.
  - All 6 new tables verified.
  - DB CHECK rejected TTL > 10 min and max_operations > 5.
  - 6th trusted-session operation rejected.
  - Duplicate push dispatch suppressed by UNIQUE constraint.
  - Append-only trigger blocked DELETE on `ai_trusted_session_usage`.
  - **10-way live concurrency race test:** 10 simultaneous updates against 5-op session produced **exact 5 winners / 5 rejected** (zero over-consumption).
  - All synthetic rows rolled back / cleaned up.
- **Admin React Build (`npm run build:admin`):** PASS (2467 modules, built in 3.07s; `AiMobileApprovalPage` 9.07 kB chunk).

## 12. Remaining External Acceptance Requirements & Limitations

1. **Real-device testing pending owner participation:** Physical Android Chrome / installed PWA and iOS Safari push notification delivery and biometric/device-PIN passkey prompts cannot be fabricated in headless CI and require owner verification before enabling production flags.
2. **External privileged connectors:** CWP MCP authorization does not replace independent revocation/scoping of GitHub, Neon, or Railway connector credentials by the owner.
3. **Production rollout:** No production migration, Railway env change, commit, push, or deployment has been executed.

## 13. Recommended Production Activation Sequence

1. Owner reviews diff and authorizes git commit/push + Railway deployment.
2. Run migration `121_ai_owner_security_trusted_push_batch.sql` against production via unpooled DB URL under owner authorization.
3. Verify existing read-only BI & CRM approval flows remain healthy with all 3 new flags `false`.
4. Enable `AI_OWNER_PUSH_APPROVAL_ENABLED=true`, enroll owner phone, test lock-screen alert + real-device **Verify & Execute**.
5. Enable `AI_TRUSTED_SESSIONS_ENABLED=true`, test 10-min / 5-op append-only note session and immediate revocation.
6. Enable `AI_BATCH_APPROVAL_ENABLED=true` only after verifying batch review & exclusion UX on real device.
7. **Rollback / Emergency Disablement:** Flip any flag back to `false` or press **Activate Emergency Lockdown** in Owner Security to immediately halt mutations and invalidate all tokens/grants/sessions/batches.


---

## 14. Independent Security Closure Addendum (Tasks 1–9 — 2027-01-01)

Following an independent source-code review, the following additional P0/P1 defects were confirmed, remediated, and verified against DB-DEV (`ep-weathered-frost-bi6gwflo`). **Migration `121` remained strictly frozen** (checksum `0c5813b11300...` unchanged); additive schema updates were placed in **`migrations/122_ai_security_closure_claims_and_push_worker.sql`** (checksum `8419ff27a9f0...`).

### Closure Matrix

| Finding | Severity | Status | Root Cause | Resolution | Verification Evidence | Final Status |
|---|---|---|---|---|---|---|
| Batch authorization revalidation | High | **Confirmed** | `executeSingleItem()` checked digest & pending status only | Created shared `services/aiExecutionAuthGuard.js` (`assertExecutionAuthorized`) reused by batch execution + canonical `buildAction()` / `mutations.verify()` | `test_ai_security_closure.js` (16/16 negative cases blocked) | **CLOSED** |
| Batch authorization revocation race | High | **Confirmed** | Separate verify commit & execute txs with no durable claim | Atomic mode now runs verify + claim + all items + receipts + terminal status in **one** DB transaction; per-item mode uses `claim_token` + halts immediately on fatal auth error | `test_ai_security_closure.js` + DB-DEV migration 122 | **CLOSED** |
| Batch receipt transaction integrity | High | **Confirmed** | Per-item receipt update ran outside item tx; `excludeItems` ran cancel outside create tx | Item receipt update moved inside item tx; `excludeItems` wrapped in single `withTransaction`; added `recoverInterruptedBatches()` | `test_ai_security_closure.js` + DB-DEV constraint check | **CLOSED** |
| Trusted-session OAuth grant binding | High | **Confirmed** | `LEFT JOIN ai_oauth_grants` allowed null-grant fallback; conditional grant check in runtime consumption | Changed to strict `INNER JOIN` on active grant + active OAuth client; mandatory non-null exact `oauth_grant_id` match; full runtime revalidation; UI status checks live grant/client/agent/owner | `test_ai_security_closure.js` (8/8 negative cases) + `AiTrustedSessionCard.jsx` | **CLOSED** |
| Trusted-session TTL & concurrency | High | **Confirmed** | Two separate `clock_timestamp()` calls risked CHECK drift | Single `WITH ts AS (SELECT clock_timestamp() AS now_ts)` CTE in `INSERT` | DB-DEV live CTE test + 10-way race test (5 winners / 5 rejected) | **CLOSED** |
| Durable push worker | High | **Confirmed** | Proposal only fired unawaited `.catch(() => {})` promise | Added `FOR UPDATE SKIP LOCKED` claim lease, backoff, abandoned-claim recovery, rate limits (20/hr owner, 30/hr agent), append-only `ai_owner_push_attempts`, wired `startPushWorker` into `server.js` `runtimeTimers` | DB-DEV 2-worker disjoint `SKIP LOCKED` (`1+1=2`) + `test_ai_security_closure.js` | **CLOSED** |
| Owner-specific device enrollment | High | **Confirmed** | Session-only `POST /devices/enroll`; `ON CONFLICT` allowed reassigning `owner_id` | Deprecated session-only route (`403 PASSKEY_REQUIRED`); added `/devices/enroll/start` & `/finish` bound to fresh WebAuthn assertion; blocked cross-owner endpoint takeover | `test_ai_security_closure.js` + `AiOwnerDevicesCard.jsx` | **CLOSED** |
| Push endpoint SSRF | High | **Confirmed** | Broad `.googleapis.com` wildcard; hostname-only check without DNS check | Removed `.googleapis.com` wildcard (exact `fcm.googleapis.com` / `android.googleapis.com`); port 443 only; added `assertSafeDnsResolution()` blocking private/loopback/link-local IPs | `test_ai_security_closure.js` (9 IP ranges + DNS rebinding blocked) | **CLOSED** |
| Mobile approval execution | High | **Confirmed** | Duplicate-click race risk | Added `inFlightRef` single-flight guard in `AiMobileApprovalPage.jsx`; verified standalone layout (no `AdminShell` sidebar) | Chromium interactive + CDP virtual WebAuthn (`startCalls === 1`, Reject verified, 6 viewports 0 overflow) | **CLOSED (automated)** |
| Emergency lockdown coverage | High | **Confirmed** | Lockdown skipped `executing` batches & `claimed` push dispatches | Updated `lockdown()` to cancel `executing` batches (`recovery_needed=TRUE`) and `claimed` push dispatches; `dispatchPending` rechecks lock | `test_ai_security_closure.js` + `test_ai_security_p0_p5.js` | **CLOSED** |
| Feature-flag enforcement | High | **Confirmed** | All flags required explicit fail-closed checks | Verified all 3 flags default `false` and disable execution/worker startup when unset/false | `test_ai_security_closure.js` | **CLOSED** |
| Physical mobile acceptance | Pending | **Pending owner** | Headless CI cannot verify physical biometrics or APNs/FCM push | Documented step-by-step real-device acceptance procedure below | Requires owner Android Chrome / installed PWA & iOS Safari test | **PENDING OWNER** |

### Logout Semantics (Documented Policy)

Because trusted-session activation requires a fresh independent WebAuthn passkey assertion bound to a specific OAuth MCP grant (not merely the Admin Portal cookie session), ordinary Admin Portal logout does **not** revoke an already-authorized 10-minute / 5-operation trusted session. The owner can terminate it immediately via **End Trusted Session**, revoking the OAuth grant/client/agent/credential, or pressing **Activate Emergency Lockdown**.

### Production Activation Runbook (Incremental — Never Enable All 3 Simultaneously)

1. Confirm all automated tests, DB-DEV checks, and release manifest review are signed off.
2. Owner authorizes git commit, push, and Railway deployment.
3. Apply migrations `121` and `122` via canonical production unpooled URL under owner authorization.
4. Deploy with **all 3 new flags disabled** (`AI_TRUSTED_SESSIONS_ENABLED=false`, `AI_OWNER_PUSH_APPROVAL_ENABLED=false`, `AI_BATCH_APPROVAL_ENABLED=false`).
5. Verify production `/health`, BI read-only queries, and existing CRM approval flow.
6. Enable `AI_OWNER_PUSH_APPROVAL_ENABLED=true`, enroll owner phone via passkey, verify physical lock-screen generic alert + **Verify & Execute**.
7. Verify iOS Safari / installed PWA behavior where applicable.
8. Enable `AI_TRUSTED_SESSIONS_ENABLED=true`, verify activation, 5-op cap, 10-min expiry, and immediate revocation.
9. Enable `AI_BATCH_APPROVAL_ENABLED=true` only after reviewing batch manifest & exclusion UX on real device.
10. **Rollback:** Flip any flag back to `false` or activate **Emergency Lockdown** in Owner Security.

### Final Release Decision

**`DEV-VERIFIED` (HOLD for production flag enablement pending owner authorization & physical Android/iOS device acceptance).**
Zero unresolved critical or high-severity software security defects remain in the codebase; production (`ep-still-block-bifdmum1`) remains untouched.

---

## 15. Owner Push Notification Incident & Remediation (2027-01-01)

### 15.1 Original Production Incident

On **2027-01-01**, after deploying security release `a7800c4` (migrations `121` & `122`) to live production (`CWP DETAILERS PROD` / `Cwpdetailers`, `https://cwpdetailers.in`, Neon `ep-still-block-bifdmum1`):

- Owner opened CWP Admin → **AI Intelligence → Owner Security → Owner Approval Devices** on physical Android phone.
- Completed **Register This Device** with successful fingerprint/passkey verification.
- No notification permission prompt appeared (permission was already granted).
- ChatGPT MCP created pending approval proposal `53cd4042-583c-4d45-b1bc-959eacc7dc90` (test-only; must **not** be executed).
- No notification arrived on the phone.

### 15.2 Confirmed Production Evidence

- Operation ID: `53cd4042-583c-4d45-b1bc-959eacc7dc90` (`pending_approval`)
- Device registration: `registration_verified = true` at `2027-01-01T07:20:38.534Z`
- Push attempt: `2027-01-01T07:23:29.585Z` to host `fcm.googleapis.com`
- Provider response: **HTTP `410 Gone`** (`Received unexpected response code`)
- Dispatch status: `cancelled`, attempt count: `1`
- Device revoked: `2027-01-01T07:23:29.731Z`, reason: `push_subscription_gone`

### 15.3 Root Cause Analysis (Confirmed Defects vs Hypotheses)

**Confirmed Codebase Root Cause (Primary):**
- **`admin-react/src/main.jsx` (introduced in commit `c08bf12`):** On **every** Admin Portal load/navigation, the startup cleanup script called `navigator.serviceWorker.getRegistrations()` and executed `reg.unregister()` for every service worker whose scope did **not** start with `/staff`. That actively unregistered `/admin` (`admin-sw.js`) — invalidating the browser's push subscription bound to that service worker registration! On Android Chrome/FCM, unregistering the owning service worker causes FCM to reject the endpoint with **HTTP `410 Gone`** shortly afterward.

**Confirmed Secondary Structural Defects:**
1. **`admin-react/index.html`:** Missing `<link rel="manifest" href="/admin/manifest.json">`.
2. **`services/adminPushService.js`:** Swallowed transient DB read errors and fell back to `webpush.generateVAPIDKeys()`, and persisted keys with `ON CONFLICT DO UPDATE` (multi-replica key overwrite hazard).
3. **`admin-react/src/modules/ai/AiOwnerDevicesCard.jsx`:** Called `pushManager.subscribe()` directly without resolving existing registration, validating `getSubscription()`, comparing `applicationServerKey`, checking `expirationTime`, or distinguishing `Notification.permission === 'default'` vs `'denied'`. Also displayed a green **Active** badge based solely on passkey verification with zero delivery test or repair action.
4. **`services/aiOwnerPushService.js`:** No dedicated owner-only test notification (zero business mutation), no provider acceptance vs device acknowledgment split, no HTTP `401/403` vs `429 Retry-After` vs `404/410` classification (`401/403` previously retried as transient failure), and no explicit recovery workflow.

**Disproved / Unconfirmed Hypotheses:**
- **Passkey verification failure:** Disproved (`registration_verified = true`).
- **SSRF block on FCM:** Disproved (`fcm.googleapis.com` is in exact allowlist and received the outbound HTTPS request).
- **Live production VAPID env configuration:** Cannot be directly read without owner authorization (production remains read-only/untouched); must be verified on Railway (`Cwpdetailers`) during deployment via the new non-secret `publicKeyFingerprint` readout.

### 15.4 Changes Implemented

1. **Service Worker Preservation & Test Handling:**
   - `admin-react/src/main.jsx`: Unregisters only legacy root-scoped workers; preserves both `/admin` and `/staff` registrations.
   - `admin-react/index.html`: Added `<link rel="manifest" href="/admin/manifest.json">`.
   - `admin-sw.js`: Added `sanitizeAdminUrl()`, `OWNER_APPROVAL_TEST` push handling, `ADMIN_PUSH_TEST_RECEIVED` / `ADMIN_PUSH_TEST_CLICKED` postMessage pings, and safe navigation back to Owner Security.
2. **VAPID Hardening (Safe Fingerprints Only):**
   - `services/adminPushService.js`: Fails fast on incomplete env pair or transient DB errors (never silently regenerates keys), switched DB persistence to `ON CONFLICT (config_key) DO NOTHING` + re-read, and added `getVapidStatus()` returning safe 16-char SHA-256 `publicKeyFingerprint`, `source`, and subject validity (never exposes private key).
3. **Migration `123` (Additive, Migrations `121` & `122` Frozen):**
   - `migrations/123_ai_owner_push_lifecycle_and_tests.sql` (checksum `14a5bb93f16a...`, applied & idempotency-verified on DB-DEV `ep-weathered-frost-bi6gwflo`).
   - Adds `vapid_key_fingerprint`, `subscription_expires_at`, `browser_platform`, `last_http_status`, `last_error_code`, `last_test_id`, `last_test_at`, `last_test_status`, `last_acknowledged_at`, `replaces_device_id`, `replaced_by_device_id` on `ai_owner_approval_devices`.
   - Adds `error_code` on `ai_owner_push_dispatches`.
   - Creates `ai_owner_push_tests` for durable, owner-only test notifications & acknowledgments (zero business mutation).
4. **Push Error Classification, Recovery & Test Notification Backend:**
   - `services/aiOwnerPushService.js`: `classifyPushError()` (`2xx`, `404/410` expired/revoke device, `401/403` VAPID auth error without blaming/revoking device, `429` with `Retry-After` bounded backoff, `5xx`/network exponential backoff), `computeDeviceStatus()`, `queueTestNotification()` (10/hr rate limit), `getTestStatus()`, `acknowledgeTestNotification()`, `dispatchPendingTests()` (durable `SKIP LOCKED` claims), safe device replacement without duplicates (preserves sibling active devices, never reactivates expired/rejected/completed approvals, re-queues still-valid `pending_approval` ops).
   - `services/aiOwnerSecurityService.js`: Emergency lockdown also cancels queued/sending/failed `ai_owner_push_tests`.
   - `routes/v1/aiGovernanceRouter.js`: Added `GET /devices/vapid-config`, `POST /devices/:id/test`, `GET /devices/tests/:id`, `POST /devices/tests/:id/ack`, and post-enroll pending approval dispatch.
5. **15-Step Browser Registration & Mobile-First Recovery UX:**
   - `admin-react/src/modules/ai/pushRegistration.js`: Secure context → API check → permission check (`default`-only prompt, clear `denied` error) → resolve/wait active `/admin-sw.js` → fetch canonical VAPID config → validate `applicationServerKey` byte equality & `expirationTime` → unsubscribe stale/mismatched/forced-fresh → subscribe with `userVisibleOnly: true` → bind exact subscription to passkey challenge → verify → persist → send initial test → return separated passkey vs delivery state.
   - `admin-react/src/modules/ai/AiOwnerDevicesCard.jsx`: Compact mobile-first card showing platform, endpoint host, browser permission, server VAPID fingerprint, device state (`Not Registered`, `Verification Required`, `Registered — Delivery Not Tested`, `Notification Test Pending`, `Ready`, `Notifications Blocked`, `Subscription Expired`, `Delivery Failed`, `Revoked`), **Repair Device**, **Send Test Notification**, **Confirm Received**, **Re-register**, **Revoke Device**, and blocked-permission Chrome guidance.

### 15.5 Security Controls Preserved

All P0–P6 controls remain intact: fresh WebAuthn passkey enrollment bound to exact subscription digest, cross-owner endpoint rejection, immutable `owner_id` UUID binding, SSRF exact allowlist + DNS private-IP check, OAuth grant binding, mandatory `sessionHash`, emergency lockdown cascading across `ai_owner_push_tests`, rate limiting, generic lock-screen payloads, and feature flags. Notification clicks never directly approve or execute any action.

### 15.6 Changed Files & Release Manifest

- `migrations/123_ai_owner_push_lifecycle_and_tests.sql` (new)
- `admin-react/src/main.jsx`
- `admin-react/index.html`
- `admin-sw.js`
- `services/adminPushService.js`
- `services/aiOwnerPushService.js`
- `services/aiOwnerSecurityService.js`
- `routes/v1/aiGovernanceRouter.js`
- `admin-react/src/modules/ai/pushRegistration.js` (new)
- `admin-react/src/modules/ai/AiOwnerDevicesCard.jsx`
- `tests/test_ai_owner_push_lifecycle.js` (new, wired into `npm run test:ai`)
- `tests/test_ai_owner_devices_ui.cjs` (new)
- `package.json`
- `public/admin-react/*` (rebuilt via `npm run build:admin`)
- `docs/reports/CWP_MCP_OWNER_SECURITY_P0_P6_IMPLEMENTATION_REPORT.md`
- `CWP_IMPLEMENTATION_CHANGELOG.md`

### 15.7 Verification Results

- `node tests/test_ai_owner_push_lifecycle.js --db-dev`: **PASS** (Cases 1–24 including live DB-DEV `ep-weathered-frost-bi6gwflo` concurrency race, HTTP 410/403 isolation, cross-owner denial, replacement, test/ack lifecycle, lockdown).
- `node tests/test_ai_security_closure.js`: **PASS**.
- `node tests/test_ai_security_p0_p5.js`: **PASS**.
- `npm run test:ai`: **PASS**.
- `npm run build:admin`: **PASS** (`AiProductIntelligencePage` + `AiMobileApprovalPage` built cleanly).
- `node tests/test_ai_owner_devices_ui.cjs` (Playwright Chromium): **PASS** (`320px`, `360px`, `390px`, `768px`, `1280px` — 0px overflow, 0 page errors, interactive Test/Ack/Repair/Blocked states verified).
- `git diff --check`: **PASS**.
- **Physical Android Delivery Acceptance:** **PENDING OWNER** (must be performed on the owner's physical phone after deploying to `CWP DETAILERS PROD` / `Cwpdetailers` and applying migration `123`).

### 15.8 Production Deployment & Physical Android Checklist

1. Authorize git commit/push and deploy to **`CWP DETAILERS PROD` / `Cwpdetailers` (`https://cwpdetailers.in`)** — do **not** touch `outstanding-mindfulness` (`cwpdata.up.railway.app`).
2. Apply `migrations/123_ai_owner_push_lifecycle_and_tests.sql` against production unpooled DB URL (owner-authorized).
3. Verify `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` consistency across replicas using the safe 16-char fingerprint shown in Owner Approval Devices.
4. On the owner's physical Android phone: open CWP Admin → **AI Intelligence → Owner Security → Owner Approval Devices** → **Repair Device** (or **Register This Device**) → complete fingerprint/passkey → **Send Test Notification** → verify background notification arrives → open it / tap **Confirm Received** → verify status becomes **Ready** → run a fresh safe MCP approval test (**do not execute** `53cd4042-583c-4d45-b1bc-959eacc7dc90`).

---

## 16. Owner Approval UX, Notification Branding, Business Presentation and Persistent Approval Inbox

### 16.1 Original Owner Feedback & Confirmed Root Causes

Following successful physical Android Web Push delivery, the owner reported three UX issues:

1. **Unrecognizable white-square notification icon:** Decoded PNG pixel inspection confirmed `icons/icon-96x96.png` had **0.0% transparent pixels** (`97.9%` opaque, `2.1%` semi-transparent corners). Android Chrome renders Web Push `badge` assets strictly as monochrome alpha masks — painting every non-zero alpha pixel white and producing a solid white square in the status bar. `icons/icon-192x192.png` was also opaque RGB with white outer corners.
2. **Technical instead of business-language approval details:** Approval screens displayed raw `businessUnitId` UUIDs, internal capability strings, and raw key names from proposal snapshots instead of resolved customer/lead/business names and clear before/after business changes.
3. **Notification dismissal recovery:** Swiping away a notification hid the entry point without a prominent global pending-approval indicator, compact Approval Inbox cards, or a secure **Remind Me** recovery flow.

### 16.2 Notification Asset Changes (U1)

Created dedicated versioned assets derived directly from the authentic `cwp-logo.png` (no invented logo):

- `icons/cwp-notification-badge-v1.png` — **96×96 RGBA PNG**, monochrome white silhouette of the authentic CWP wordmark and swooshes, **74.0% transparent background**, all 4 corners `alpha=0`.
- `icons/cwp-notification-icon-v1.png` — **192×192 RGBA PNG**, full-color authentic CWP logo with transparent outer corners.
- Updated `services/aiOwnerPushService.js` (approval, reminder, batch, and test payloads), `services/adminPushService.js`, and `admin-sw.js` to reference both versioned URLs.
- Added safe non-mutating `review` action (`Review Request` / `Open Verification`) and non-authorizing `notificationclose` UX diagnostic listener in `admin-sw.js` (dismissing a notification never cancels, rejects, approves, executes, or auto-resends).
- **Platform note:** Android/Chrome ultimately controls status-bar badge tinting and sizing; physical Android verification remains required to confirm on-device appearance.

### 16.3 Business-Language Presentation Architecture (U2 & U7)

Added server-controlled read-only presenter `services/aiBusinessReviewPresenter.js`:

- Strictly separates canonical `action_payload` / `action_digest` (never mutated), owner-facing `businessReview` (zero raw UUIDs, zero JSON, zero digests, zero capability keys), collapsed `technicalDetails`, and `businessReceipt`.
- Resolves business unit names, customer/lead names, customer codes, and WhatsApp recipient names strictly scoped to the proposal's own `business_unit_id`.
- Provides dedicated templates for Customer Create (no fabricated code), Customer Update (only changed fields with before/after), Lead Create, Lead Update (humanized stage/source), Lead Conversion, Notes Update (honestly distinguishes **Appends**, **Replaces**, and **Clears**), WhatsApp Dispatch (expandable recipient list, INR formatting, readable exclusion reasons, Meta delivery disclaimer), and Batch Approvals (`atomic` → *"All changes must succeed together."*, `per_item` → *"Each change is processed separately; some may succeed while others fail."*).
- Blocks approval/execution when live record lookup detects `staleSnapshot` or `targetMissing`.
- Translates technical error codes (`STALE_SNAPSHOT`, `APPROVAL_EXPIRED`, `DIGEST_MISMATCH`, `AI_GATEWAY_LOCKED`, `DUPLICATE_CUSTOMER_PHONE`, etc.) into actionable business messages.
- Preserves existing flat `reviewProposal()` fields for full backwards compatibility.

### 16.4 Mobile Approval UX, Persistent Inbox & Global Indicator (U3, U4, U5)

- Shared component `admin-react/src/modules/ai/ApprovalBusinessReview.jsx` used by both `/admin/approve/:operationId` (`AiMobileApprovalPage.jsx`) and the Approval Inbox drawer (`AiApprovalsPanel.jsx`).
- Mobile-first `/admin/approve/:operationId` redesign with compact brand header, clear status/age/expiry, before/after rows, collapsed **Technical Details**, safe-area sticky bottom bar (**Verify & Execute**, **Reject Request**, **Remind Me**), and distinct states for verifying, executing, completed, rejected, expired, and lockdown.
- Enhanced **Approval Inbox** with compact **Pending / History** views, status filters (Completed, Rejected, Expired, Failed / Blocked), business-readable cards (**Open Review | Remind Me**), and upgraded `AiBatchApprovalsPanel.jsx` (readable mode labels, completed/failed/skipped counts, collapsed Technical Details).
- Added authoritative `GET /api/v1/ai/approvals/pending-count` using a non-double-counting rule: **one pending batch counts as 1** (excludes standalone ops inside that batch, expired, rejected, completed, and locked-out states).
- Integrated owner-only pending-approval indicator pill beside the existing header bell in `AdminShell.jsx` (no duplicate bell icons) plus an **Owner Approval Inbox** banner inside the Notifications Drawer.

### 16.5 Notification Recovery & Remind Me (U6)

- Added additive, idempotent migration `migrations/125_ai_owner_push_reminders.sql` (`ai_owner_push_reminders` table; migrations `121`–`124` remain frozen; `UNIQUE(operation_id, device_id)` on `ai_owner_push_dispatches` preserved untouched).
- Added `queueReminderNotification()` and `dispatchPendingReminders()` in `services/aiOwnerPushService.js` (wired into `startPushWorker`), exposed via `POST /api/v1/ai/approvals/:operationId/remind`.
- Guardrails: per-operation cooldown (`120s`), max reminders per operation (`3`), per-owner hourly limit (`10/hr`), idempotency key support, expiry capped at original proposal validity (never extends validity!), emergency lockdown check, revoked-device exclusion, and honest delivery feedback (`provider_accepted` never claims physical delivery).

### 16.6 Security Preserved (U8)

- Passkey requirement for approval/execution unchanged; `AI_TRUSTED_SESSIONS_ENABLED` and `AI_BATCH_APPROVAL_ENABLED` flags untouched.
- Zero digest mutation by presenter; stale/missing targets block approval.
- Cross-owner and cross-business-unit restrictions preserved.
- Notification click/dismissal/reminder never authorize or cancel operations.

### 16.7 Changed Files & Migration

- `icons/cwp-notification-badge-v1.png` (new)
- `icons/cwp-notification-icon-v1.png` (new)
- `migrations/125_ai_owner_push_reminders.sql` (new, verified idempotent on DB-DEV)
- `admin-sw.js`
- `services/adminPushService.js`
- `services/aiOwnerPushService.js`
- `services/aiBusinessReviewPresenter.js` (new)
- `services/aiApprovalEndpoint.js`
- `services/aiGovernanceService.js`
- `services/aiBatchApprovalService.js`
- `routes/v1/aiGovernanceRouter.js`
- `admin-react/src/modules/ai/ApprovalBusinessReview.jsx` (new)
- `admin-react/src/modules/ai/AiMobileApprovalPage.jsx`
- `admin-react/src/modules/ai/AiApprovalsPanel.jsx`
- `admin-react/src/modules/ai/AiBatchApprovalsPanel.jsx`
- `admin-react/src/modules/ai/AiOwnerSecurityPanel.jsx`
- `admin-react/src/modules/AiProductIntelligencePage.jsx`
- `admin-react/src/shell/AdminShell.jsx`
- `tests/test_ai_approval_ux_and_inbox.js` (new, wired into `npm run test:ai`)
- `tests/test_ai_approval_ux_browser.cjs` (new)
- `package.json`
- `public/admin-react/*` (rebuilt via `npm run build:admin`)
- `docs/reports/CWP_MCP_OWNER_SECURITY_P0_P6_IMPLEMENTATION_REPORT.md`
- `CWP_IMPLEMENTATION_CHANGELOG.md`

### 16.8 Verification Results

- **Migration 125 on DB-DEV (`ep-weathered-frost-bi6gwflo`):** **PASS** (applied twice idempotently; constraints, indexes, and `ai_owner_push_dispatch_dedupe` verified; live `pendingApprovalCount` & `pendingApprovals` queries passed).
- `node tests/test_ai_approval_ux_and_inbox.js`: **PASS** (U1 branding/alpha, U2 UUID/BU/create/lead/notes/WA/batch/stale/cross-BU/digest immutability, U5 count, U6 reminder guardrails, U7 receipts & error translations).
- `npm run test:ai`: **PASS** (includes `test_ai_owner_push_lifecycle.js`, `test_ai_security_closure.js`, `test_ai_security_p0_p5.js`, `test_ai_approval_ux_and_inbox.js`).
- `npm test`: **PASS** (full repository suite exited 0).
- `node tests/test_ai_approval_ux_browser.cjs`: **PASS** (HTTP 200 PNG checks, mobile approval UX, Technical Details, Remind Me, Inbox Pending/History, global header pill, reject flow, zero page errors, zero horizontal overflow across `320px`, `360px`, `390px`, `768px`, `1024px`, `1440px`).
- `npm run build:admin`: **PASS**.
- **Physical Android Delivery Acceptance:** **PENDING OWNER** (cannot be claimed from Chromium emulation).

### 16.9 Physical Android Acceptance Checklist

1. Confirm the CWP notification status-bar icon is recognizable (no solid white square).
2. Trigger a safe MCP approval request and verify the notification arrives with generic lock-screen text and full-color CWP icon in the shade.
3. Tap the notification (or **Review Request**) and confirm `/admin/approve/:operationId` opens showing clear business-language details with no raw UUIDs in the default view.
4. Swipe away the notification and verify the request stays pending in the **Approval Inbox** with the global header indicator visible.
5. Tap **Remind Me** in the inbox and confirm a new notification arrives (without creating a duplicate business proposal or extending expiry).
6. Confirm **Verify & Execute** and **Reject Request** continue to require fresh passkey verification / update authoritative status accurately.
