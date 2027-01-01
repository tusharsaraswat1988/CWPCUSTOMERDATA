# CWP MCP — Batch Approval Gateway Closure Report

**Date:** 2027-01-01  
**Repository:** `tusharsaraswat1988/CWPCUSTOMERDATA` (`D:/cwp customer data app`)  
**Target Branch:** `main`  
**Live Domain:** `https://cwpdetailers.in`  
**Commit SHA (Code Release):** `36d62bc42fda2c1f6df824059788a509dd719b30` (`6ef6b39a..36d62bc4`)  
**Development DB Used for All Testing:** `ep-weathered-frost-bi6gwflo` (DB-DEV)  
**Production DB Status:** `ep-still-block-bifdmum1` was never directly connected, queried, or modified by automated tests. Customer `Indu Saraswati` (`CUST-053`) was untouched. Migration `126` was applied automatically by the server startup migration runner (`server.js` → `migrations/migrate.js`) upon Railway deployment.

---

## 1. Root Cause of Missing MCP Batch Tools

The underlying Batch Approval backend (`migrations/121`, `migrations/122`, `services/aiBatchApprovalService.js`, `routes/v1/aiGovernanceRouter.js`, `admin-react/src/modules/ai/AiBatchApprovalsPanel.jsx`, and `aiOwnerPushService.buildBatchApprovalPayload`) was already built as an **admin-only grouping layer** (`POST /api/v1/ai/batches` grouping pre-existing `pending_approval` operations), **not** an MCP-callable workflow.

Specifically missing:
1. **`routes/v1/aiMcpGateway.js`:** `allTools(env)` and `handleMcp()` had no definitions, schemas, or dispatch handlers for `prepare_batch_approval`, `batch_approval_status`, or `list_pending_batch_approvals`.
2. **`services/aiBatchApprovalService.js`:** No MCP-facing preparation/status/list functions, no idempotent `external_request_id` / `request_digest` columns, no strict discriminated-union validator, no conflict detection for duplicate target customers/phones, no `rejectBatch` lifecycle transition, no structured atomic rollback receipt, and no `GET /batches/:id/review` presenter endpoint.
3. **Consolidated batch push & reminders:** `ai_owner_push_dispatches.operation_id` was `NOT NULL`, preventing one consolidated push notification per batch. `buildBatchApprovalPayload()` pointed to `/admin/ai-intelligence?tab=approvals` instead of a dedicated mobile batch approval route. `admin-sw.js` did not treat `OWNER_BATCH_APPROVAL_REQUIRED` as a direct deep-link review screen.
4. **Mobile batch approval screen & Inbox integration:** There was no standalone `/admin/approve-batch/:batchId` screen, and `AiApprovalsPanel.jsx` rendered `AiBatchApprovalsPanel` beneath the Inbox without integrating batch counts into the Pending tab badge.
5. **Emergency lockdown & device revocation gap:** `aiOwnerSecurityService.lockdown()` did not yet cancel `ai_owner_push_reminders` or the new batch push/reminder queues.

**OAuth scope finding:** Adding a new broad OAuth batch scope was **unnecessary**. Instead, `prepare_batch_approval` enforces the **exact existing per-operation scopes** (`crm.customers.create`, `crm.leads.create`, `crm.customers.update`, `crm.leads.update`) transactionally against `agent.permission_scopes`, `oauth_grant.scopes`, and `ai_capabilities.execution_enabled`, while `batch_approval_status` and `list_pending_batch_approvals` enforce strict record-level `(owner_id, agent_id, business_unit_id)` isolation — requiring **zero broader OAuth permissions**.

---

## 2. Existing Functionality vs Newly Implemented Functionality

| Layer | Existing (Reused) | Newly Implemented |
|---|---|---|
| Risk engine | `aiRiskClassifier.js` (`R0`–`R4`, `classifyBatch`) | Reused directly; identity field updates (`name`, `phone`, `email`), lead conversion, WhatsApp dispatch, R3, and R4 remain blocked from batching |
| Auth & execution guard | `aiExecutionAuthGuard.js` (`assertExecutionAuthorized`), `aiApprovalPolicy.js` (`actionDigest`), `aiPasskeyVerifier.js` | Transactional `authenticateMcpTokenInTx()` enforcing owner, agent, BU, OAuth grant, client, epoch, lock & exact per-op scopes |
| Batch storage | `ai_action_batches`, `ai_action_batch_items` (`121`, `122`) | Additive migration `126_ai_mcp_batch_gateway.sql` (`external_request_id`, `request_digest`, `source`, `purpose`, `rejection_reason`, `rejected_at`, `batch_source_id`, `ai_owner_batch_push_dispatches`, `ai_owner_batch_push_reminders`) |
| Batch service | `createBatch`, `excludeItems`, `cancelBatch`, `listBatches`, `beginBatchApproval`, `verifyAndExecuteBatch`, `recoverInterruptedBatches` | `validateMcpBatchInput`, `prepareBatchFromMcp`, `getBatchStatusForMcp`, `listPendingBatchesForMcp`, `getBatchReview`, `rejectBatch`; atomic rollback receipt persistence; `per_item` child op status sync; batch push/reminder cancellation on finalize/reject/cancel |
| MCP gateway | `handleMcp`, `allTools`, existing CRM/BI/WhatsApp tools | `prepare_batch_approval`, `batch_approval_status`, `list_pending_batch_approvals` gated by `AI_BATCH_APPROVAL_ENABLED=true`; request body limit raised from 16 KB to 64 KB for 10-item batches |
| Admin API | `GET/POST /api/v1/ai/batches`, `exclude`, `cancel`, `approve/start`, `verify-and-execute` | `GET /batches/:id/review`, `POST /batches/:id/reject`, `POST /batches/:id/remind`, `rollbackReceipt` error detail |
| Push & SW | `aiOwnerPushService.js`, `adminPushService.js`, `admin-sw.js`, versioned icons | `queueBatchApprovalNotifications`, `dispatchPendingBatches`, `queueBatchReminderNotification`, `dispatchPendingBatchReminders`, `buildBatchApprovalPayload(batchId, itemCount)`, `buildBatchReminderPayload`, wired into `startPushWorker` & `lockdown()` |
| UI / UX | `AiBatchApprovalsPanel.jsx`, `AiApprovalsPanel.jsx`, `ApprovalBusinessReview.jsx`, `AiMobileApprovalPage.jsx` | Standalone `AiMobileBatchApprovalPage.jsx` (`/admin/approve-batch/:batchId`), Pending/History batch integration, 1 batch = 1 badge count, Remind Me & Reject Batch actions, collapsed Technical Details |

---

## 3. Files Changed (Commit `36d62bc42fda2c1f6df824059788a509dd719b30`)

**Source & Migrations:**
- `migrations/126_ai_mcp_batch_gateway.sql`
- `services/aiBatchApprovalService.js`
- `services/aiOwnerPushService.js`
- `services/aiOwnerSecurityService.js`
- `services/aiBusinessReviewPresenter.js`
- `services/aiGovernanceService.js`
- `routes/v1/aiMcpGateway.js`
- `routes/v1/aiGovernanceRouter.js`
- `admin-sw.js`
- `admin-react/src/App.jsx`
- `admin-react/src/modules/ai/AiMobileBatchApprovalPage.jsx`
- `admin-react/src/modules/ai/AiBatchApprovalsPanel.jsx`
- `admin-react/src/modules/ai/AiApprovalsPanel.jsx`
- `public/admin-react/*` (rebuilt cleanly in an isolated worktree from `HEAD` + scoped changes only)

**Tests:**
- `tests/test_ai_mcp_batch_gateway.js`
- `tests/test_ai_batch_approval_browser.cjs`

**Concurrent unrelated working-tree changes preserved & excluded from commit:**
- `admin-react/src/components/JobBookingAssignmentDialog.jsx`
- `services/bookingValidationService.js`

---

## 4. New MCP Tool Schemas & Exposure

All three tools are exposed in `tools/list` and `tools/call` when `AI_READ_GATEWAY_ENABLED=true` and `AI_BATCH_APPROVAL_ENABLED=true` (`prepare_batch_approval` also requires `AI_CRM_PROPOSALS_ENABLED=true`; `update_customer` / `update_lead` union branches appear only when `AI_CRM_MUTATIONS_ENABLED=true`).

### `prepare_batch_approval`
- **Annotations:** `readOnlyHint: false`, `destructiveHint: false`, `idempotentHint: true`, `openWorldHint: false`
- **Input:** `{ requestId: UUID, executionMode?: 'atomic' | 'per_item', purpose?: string(<=200), operations: Array(1..10, anyOf: [create_customer, create_lead, update_customer, update_lead], additionalProperties: false) }`
- **Guarantees:** Never approves or executes; never uses Trusted Sessions; enforces per-operation scopes; rejects R4, R3, lead conversion, WhatsApp dispatch, unknown keys, duplicate `customerId` targets, and duplicate create mobile numbers.
- **Returns:** `{ batchId, status, approvalRequired: true, itemCount, effectiveRiskTier, executionMode, purpose, expiresAt, businessUnitName, operations: [{ seq, operationId, type, capabilityKey, riskTier, targetName, targetCode, summary, changes }] }`

### `batch_approval_status`
- **Annotations:** `readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true`, `openWorldHint: false`
- **Input:** `{ batchId: UUID }`
- **Returns:** `{ batchId, status, executionMode, effectiveRiskTier, itemCount, completedCount, failedCount, skippedCount, purpose, rejectionReason, expiresAt, approvedAt, finishedAt, createdAt, recoveryNeeded, rollbackReceipt, operations[] }`

### `list_pending_batch_approvals`
- **Annotations:** `readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true`, `openWorldHint: false`
- **Input:** `{ limit?: 1..25, offset?: >=0 }`
- **Returns:** `{ totalCount, limit, offset, batches: [{ batchId, status, executionMode, effectiveRiskTier, itemCount, purpose, createdAt, expiresAt }] }`

**No** MCP tool exists that can approve, forge, bypass, or execute a batch without independent owner WebAuthn verification.

---

## 5. Security Policy Matrix

| Control | Enforcement |
|---|---|
| Feature flags | `AI_BATCH_APPROVAL_ENABLED=true` required; defaults fail closed (`false`) |
| Risk classification | Independent per-item `classifyAction()`, escalated to highest item tier via `classifyBatch()` |
| R4 operations | Rejected unconditionally (`PROHIBITED_ACTION`, HTTP 200 JSON-RPC `isError: true`) |
| R3 / non-batchable (`comm.whatsapp.dispatch`, `crm.leads.convert`, identity field changes `name`/`phone`/`email`) | Rejected with `BATCH_POLICY_DENIED` |
| Trusted Sessions | Never invoked during `prepareBatchFromMcp`; 0 Trusted Session ops consumed; 5-op cap preserved |
| Digest binding | SHA-256 `batch_digest` over owner, agent, BU, execution mode, policy version, order, op IDs, capabilities, action digests, and risk tiers; re-verified before execution |
| Tamper / replay protection | Single-use WebAuthn challenge + `BATCH_DIGEST_MISMATCH` + `claim_token` leasing + `FOR UPDATE` |
| Execution revalidation | Shared `assertExecutionAuthorized()` re-checks lock, epoch, active credential, owner superadmin, BU, agent status/scopes, capability flag, and live record snapshot |
| Emergency lockdown | Cancels `pending_approval`/`approved`/`executing` batches, `ai_owner_batch_push_dispatches`, `ai_owner_batch_push_reminders`, `ai_owner_push_reminders`, `ai_owner_push_tests`, `ai_owner_push_dispatches`, read tokens, OAuth grants, and Trusted Sessions |
| Logout semantics | Audited: ordinary Admin Portal logout intentionally does **not** revoke an already passkey-activated 10-min/5-op Trusted Session (documented in `services/aiTrustedSessionService.js` and `CWP_MCP_OWNER_SECURITY_P0_P6_IMPLEMENTATION_REPORT.md` §14). Owners revoke immediately via **End Trusted Session**, revoking the OAuth grant/client/agent/credential, or **Emergency Lockdown**. |
| Push payload hygiene | Generic lock-screen alert only: `"CWP Approval Required"` / `"Review <N> requested business updates."` with `/admin/approve-batch/<batchId>`. Zero customer names, phones, amounts, or tokens. |

---

## 6. Database Migration Details

- **New migration:** `migrations/126_ai_mcp_batch_gateway.sql` (strictly additive & idempotent; migrations `000`–`125` untouched).
- **Checksum (SHA-256 prefix):** `0c54161a94d6`
- **DB-DEV verification (`ep-weathered-frost-bi6gwflo`):** Applied twice cleanly (idempotent), recorded in `meta.schema_migrations`. Migrations `124` (`a64838757220`) and `125` (`1cf6dc2e7904`) also verified & recorded.
- **Production verification (`https://cwpdetailers.in/health`):** `appliedMigrations: 96`, `expectedMigrations: 96`, `pendingMigrations: 0`, `checksumErrors: 0`, `missingTables: 0`, `missingColumns: 0`.

---

## 7. Automated Verification Results

| Suite | Target | Result |
|---|---|---|
| `tests/test_ai_mcp_batch_gateway.js --db-dev` | Unit + live DB-DEV (`ep-weathered-frost-bi6gwflo`) | **PASS** (flag gating, strict union schema, R4/conflict/identity-field rejection, push hygiene, mixed R1+R2 escalation, Trusted Session non-bypass, idempotency replay/conflict, scope denial, cross-BU/owner isolation, badge count = 1, business review, reminder cooldown/replay, passkey execute, challenge replay block, atomic rollback receipt, `per_item` partial completion, reject + child block, tampered digest block, revoked OAuth grant block) |
| `npm run test:ai` | Full AI governance, security, push lifecycle, UX/inbox, MCP, OAuth, BI & gap-capture suites | **PASS** (exit 0) |
| `node tests/test_ai_trusted_session_policy.js && test_ai_crm_mutations.js && test_ai_crm_actions.js` | Trusted session policy, mutations & single-action regression | **PASS** (exit 0) |
| `npm test` | Core legal, Phase 1, connection resolver, DB guard, startup safety, Phase 1C migration safety (11/11), command centre, contracts, WP02, B9.6, B9.7, AI Phase 1–2, `test:ai:mcp` | **PASS** (exit 0) |
| `node tests/test_ai_batch_approval_browser.cjs` | Playwright on real built `public/admin-react` bundle at `320, 360, 390, 412, 768, 1440 px` | **PASS** (0 horizontal overflow, 0 console errors, 0 page errors, Remind Me, Reject Batch, header badge = 1, collapsed Technical Details) |
| `node tests/test_ai_approval_ux_browser.cjs` | Single approval mobile & Inbox regression at `320, 360, 390, 768, 1024, 1440 px` | **PASS** (0 overflow, notification icons HTTP 200) |
| `npm run build:admin` (clean worktree) | Vite 6 production build | **PASS** (`2472 modules transformed`, `AiMobileBatchApprovalPage` 4.33 kB gzipped) |

**Defects caught and fixed during testing:**
1. `prepareBatchFromMcp` passed `createdOps` (`it.digest`) instead of mapping `actionDigest: it.digest` into `computeBatchManifest()` — caught by DB-DEV integration test and fixed before release.
2. `rejectBatch` used `$3` as both `VARCHAR(300)` and `$3::text` (`42P08`) — caught by DB-DEV integration test and fixed with `$3::varchar(300)`.
3. `AiMobileBatchApprovalPage.jsx` showed duplicate customer name/code subtitle under the item title — removed after inspecting `batch_mobile_approval_390.png`.
4. `aiOwnerSecurityService.lockdown()` did not yet cancel `ai_owner_push_reminders` — added alongside batch push & reminder queue cancellations.

---

## 8. Production Release & Read-Only Verification Evidence

- **Git Commit:** `36d62bc42fda2c1f6df824059788a509dd719b30`
- **Git Push:** `origin/main` updated (`6ef6b39a..36d62bc4`)
- **Railway Deployment Note:** The `railway` CLI was not installed in this local environment, so deployment verification was performed directly against live `https://cwpdetailers.in` (deployment ID not queried via CLI).
- **Live Production Checks (read-only):**
  - `GET https://cwpdetailers.in/health` → `200 OK`, `databaseHealthy: true`, `schemaReady: true`, `appliedMigrations: 96`, `expectedMigrations: 96`, `pendingMigrations: 0`, `checksumErrors: 0`, `missingTables: 0`, `missingColumns: 0` (up from `95/95` pre-push).
  - `GET https://cwpdetailers.in/.well-known/oauth-protected-resource/api/v1/ai-gateway/mcp` → `200 OK` (all existing scopes intact, zero scope bloat).
  - `GET https://cwpdetailers.in/.well-known/oauth-authorization-server` → `200 OK` (`S256` PKCE, `authorization_code` + `refresh_token`).
  - `POST https://cwpdetailers.in/api/v1/ai-gateway/mcp` (`tools/list`, unauthenticated) → `401` with `WWW-Authenticate: Bearer resource_metadata="https://cwpdetailers.in/.well-known/oauth-protected-resource/api/v1/ai-gateway/mcp"`.
  - `GET https://cwpdetailers.in/admin-sw.js` → `200 OK`, contains `/admin/approve-batch/` handler.
  - `GET https://cwpdetailers.in/admin/approve-batch/00000000-0000-4000-8000-000000000000` → `200 OK` (`index-C4gy1V9I.js`, references `AiMobileBatchApprovalPage-CJCXAY7K.js` which returns `200 application/javascript; charset=utf-8`).
  - `GET https://cwpdetailers.in/icons/cwp-notification-icon-v1.png` & `cwp-notification-badge-v1.png` → `200 image/png`.

---

## 9. ChatGPT Connector Refresh Requirements & Physical Acceptance Test

> **Important:** Automated verification did **not** invoke authenticated production MCP `tools/list` (no owner bearer token used) and did **not** perform physical Android/iOS passkey approval or ChatGPT-side discovery. Both remain **pending owner acceptance**.

### Required ChatGPT Connector Refresh Steps (Owner)
1. Open **ChatGPT → Settings → Connectors / Connected Apps → CWP Business Intelligence**.
2. Click **Refresh / Sync Tools** (or disconnect & reconnect the connector using the existing OAuth flow if ChatGPT caches the old tool manifest).
   - **No broader OAuth permissions** are required — keep the existing authorized scopes.
3. Ask ChatGPT: *"List your available CWP batch approval tools."*
   - Confirm it discovers: `prepare_batch_approval`, `batch_approval_status`, `list_pending_batch_approvals`.

### Physical Device Acceptance Checklist (Owner)
1. Confirm effective Railway env flags on `CWP DETAILERS PROD` / `Cwpdetailers`: `AI_TRUSTED_SESSIONS_ENABLED=true`, `AI_OWNER_PUSH_APPROVAL_ENABLED=true`, `AI_BATCH_APPROVAL_ENABLED=true`.
2. In ChatGPT, ask it to prepare a **2-operation batch** (e.g., two harmless append-only notes on a **test customer**, NOT `CUST-053` unless explicitly desired) using `prepare_batch_approval` (`executionMode: "atomic"`).
3. Verify ChatGPT reports `status: "pending_approval"`, `approvalRequired: true`, and **does not** auto-execute even if a Trusted Session is active.
4. Verify your phone receives **one** branded push notification:
   - Title: **CWP Approval Required**
   - Body: **Review 2 requested business updates.**
5. Tap the notification → verify `/admin/approve-batch/<batchId>` opens cleanly with both customer names, current vs proposed values, individual risk badges, execution mode, expiry, and collapsed **Technical Details**.
6. Test **Reject Batch** on one test batch → confirm `batch_approval_status` returns `rejected` and zero database changes.
7. Prepare a second 2-operation batch → tap **Verify & Execute** with fingerprint/passkey → confirm **one** verification executes both updates and `batch_approval_status` returns `completed` with accurate per-operation receipts.
8. Verify Approval Inbox shows the batch in **History** and header badge returns to `0`.

---

## 10. Unresolved Issues & Owner-Pending Items

- **ChatGPT-side tool discovery refresh:** Pending owner action in ChatGPT connector settings.
- **Physical mobile push & passkey batch execution:** Pending owner real-device test (not marked passed).
- **Railway deployment ID:** Not retrieved locally because `railway` CLI is unavailable in this environment; live rollout confirmed by `/health` advancing from `95/95` to `96/96` migrations and live serving of `AiMobileBatchApprovalPage-CJCXAY7K.js` and updated `admin-sw.js`.
- **Authenticated production `tools/list` probe:** Requires owner OAuth bearer token (not extracted or used by automation).
- **Concurrent local working-tree edits:** `admin-react/src/components/JobBookingAssignmentDialog.jsx` and `services/bookingValidationService.js` remain safely untouched in the local workspace and excluded from commit `36d62bc4`.
