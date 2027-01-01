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
