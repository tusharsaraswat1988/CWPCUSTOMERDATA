# CWP Sensitive-Action Step-Up & MCP Security Closure Report (Phase II)

**Release Scope:** Unified Risk-Based Step-Up Authorization, Admin UI/UX, AI/MCP Compatibility & Security Closure  
**Date:** 2027-01-01  
**Baseline `origin/main`:** `ec095d1a10cd4bb4c66fb5a6c6625d8c56e7f96b` (Turnstile Hardening Release)  
**Target Environment Verified:** DB-DEV (`ep-weathered-frost-bi6gwflo`, database `neondb`)  
**Production Environment Status:** **OFFLINE / NO-TOUCH** (`ep-still-block`) — `ADMIN_STEP_UP_ENFORCEMENT=optional` remains unchanged until owner authorization.  
**Cross-Reference:** [CWP_ADVANCED_ADMIN_SECURITY_SHIELD_IMPLEMENTATION_REPORT.md](file:///d:/cwp%20customer%20data%20app/CWP_ADVANCED_ADMIN_SECURITY_SHIELD_IMPLEMENTATION_REPORT.md)

---

## 1. Executive Summary & Confirmed Forensic Findings

A comprehensive forensic audit of all execution surfaces (`routes/v1/*`, `services/sensitiveActionRegistry.js`, `services/adminStepUpService.js`, `services/adminLockdownService.js`, `services/aiRiskClassifier.js`, `services/aiExecutionAuthGuard.js`, `services/aiTrustedSessionService.js`, `services/aiBatchApprovalService.js`, `services/aiCrmActions.js`, `admin-react/src/components/StepUpDialog.jsx`, and `admin-react/src/modules/security/SecurityShieldPanels.jsx`) confirmed the following high-priority gaps:

| ID | Severity | Finding | Root Cause | Remediation | Status |
|---|---|---|---|---|---|
| **P2-01** | **P1** | `routes/v1/billingV23Router.js` had **zero** `checkStepUpForRequest` hooks on 7 live critical financial mutation endpoints (including `POST /payments/:id/reverse`, previously assumed dormant/retired in v1.0). | v1.0 wired `financeRouter.js` only and missed the newer v2.3 billing sub-router. | Wired `adminStepUpService.checkStepUpForRequest` into all 7 endpoints before transaction start. | **Fixed & Verified (DB-DEV)** |
| **P2-02** | **P1** | `routes/v1/communicationsRouter.js` lacked step-up guards on provider configuration (`PUT /providers/:code`) and DLT sender identity creation (`POST /dlt-identities`). | Credential routes were not wired into `api.credentials.modify`. | Wired `checkStepUpForRequest` with `actionKey: 'api.credentials.modify'`. | **Fixed & Verified (DB-DEV)** |
| **P2-03** | **P1** | `services/aiTrustedSessionService.js` did not check `public.platform_security_state.lockdown_active`, and `services/adminLockdownService.js` did not revoke active `ai_trusted_sessions` or cancel pending `ai_action_batches`. | Platform Security Shield lockdown and AI Gateway lock evolved separately. | Added `platform_security_state.lockdown_active` checks to `beginActivation`, `finishActivation`, and `tryConsumeInTransaction`, and updated `activateLockdown()` to revoke active `ai_trusted_sessions` and cancel `pending_approval`/`approved` `ai_action_batches`. | **Fixed & Verified (DB-DEV)** |
| **P2-04** | **P1** | `services/sensitiveActionRegistry.js` lacked explicit `riskTier` (`R3`/`R4`) and `allowedMethods`, and `adminStepUpService.issueStepUpToken` did not enforce method strength per tier. | Policy metadata lived partially in `aiRiskClassifier.js` and `authSessionService.js`. | Added canonical `riskTier` and `allowedMethods` (`['passkey', 'totp']` for `R4`; no `password_reauth`) to every policy and enforced `STEP_UP_METHOD_NOT_ALLOWED` in `issueStepUpToken`. | **Fixed & Verified (DB-DEV)** |
| **P2-05** | **P1** | **D-17 Permission Reconciliation:** Not only `finance.writeoff.approve`, but also `finance.customer_credit.apply` and `finance.refund.execute` are **not granted to `superadmin`** in `D17_ROLE_PERMISSIONS` (`services/orgScopeService.js`). | Pre-existing D-17 owner-reserved role matrix omission (double fail-closed). | Preserved fail-closed (`403 ROLE_PERMISSION_DENIED`); **no role permissions widened**. Documented below for owner policy decision. | **Documented (Owner Policy)** |
| **P2-06** | **P2** | `StepUpDialog.jsx` did not show risk tier (`R3`/`R4`) or TTL validity, and `SecurityShieldPanels.jsx` did not surface the live backend-derived Sensitive-Action Policy Registry. | Minimal v1.0 UI components. | Added compact risk-tier badge, TTL indicator, and live backend-derived policy grid (zero simulated scores). | **Fixed & Built** |

---

## 2. Canonical 19-Operation Sensitive-Action Coverage Matrix

| # | Action Key | Risk Tier | Allowed Methods | Single-Use | Active REST Endpoint(s) | Status |
|---|---|---|---|---|---|---|
| 1 | `reports.bulk_export` | R3 | passkey / totp / password* | No (300s) | `POST /api/v1/reports/export` | Enforced & Tested |
| 2 | `crm.bulk_customer_access` | R3 | passkey / totp / password* | No (300s) | Registry defined (no active >100 bulk export endpoint) | Dormant / Registry |
| 3 | `finance.payment.reverse` | R3 | passkey / totp / password* | Yes (300s) | `POST /api/v1/finance/payments/:id/reverse`, `POST /api/v1/finance/refunds/:id/{execute,reverse}` | **Newly Enforced & Tested** |
| 4 | `finance.allocation.reverse` | R3 | passkey / totp / password* | Yes (300s) | `POST /api/v1/finance/allocations/:id/reverse`, `POST /api/v1/finance/customer-credits/:id/reverse-application` | **Newly Enforced** (`customer_credit.apply` D-17 blocked) |
| 5 | `finance.invoice.cancel` | R3 | passkey / totp / password* | Yes (300s) | `POST /api/v1/finance/documents/:id/cancel`, `POST /api/v1/finance/{documents,invoices}/:id/write-off` | **Newly Enforced & Tested** (`writeoff` D-17 blocked) |
| 6 | `finance.credit_note.issue` | R3 | passkey / totp / password* | Yes (300s) | `POST /api/v1/finance/invoices/:id/credit-note`, `POST /api/v1/finance/documents/:id/credit-note` | **Newly Enforced & Tested** |
| 7 | `finance.receiving_account.modify` | R3 | passkey / totp / password* | Yes (300s) | `POST/PATCH /api/v1/finance/receiving-accounts` | Enforced & Tested |
| 8 | `payroll.run.finalize` | R3 | passkey / totp / password* | Yes (300s) | `POST /api/v1/payroll/runs/:id/{approve,finalize,reverse,settle}` | Enforced & Tested |
| 9 | `payroll.salary.modify` | R3 | passkey / totp / password* | Yes (300s) | `POST /api/v1/payroll/compensation-rules` | Enforced & Tested |
| 10 | `comm.bulk_campaign.send` | R3 | passkey / totp / password* | Yes (300s) | No bulk campaign endpoint in `communicationsRouter.js`; AI WhatsApp gated at R3 in `aiCommunicationActions.js` | AI Enforced / REST Dormant |
| 11 | `admin.user.create` | R3 | passkey / totp / password* | Yes (300s) | Registry defined (provisioned via controlled flow) | Dormant / Registry |
| 12 | `admin.user.privilege_modify` | R4 | passkey / totp | Yes (300s) | Registry defined | Dormant / Registry |
| 13 | `security.policy.modify` | R4 | passkey / totp | Yes (300s) | `PUT /api/v1/org/settings` | Enforced & Tested |
| 14 | `security.mfa.modify` | R4 | passkey / totp | Yes (300s) | `POST /api/v1/auth/admin/{passkeys/enroll/options,passkeys/:id/revoke,totp/enroll/start,totp/disable}` | E2E Enforced (always when protected) |
| 15 | `security.recovery.regenerate` | R4 | passkey / totp | Yes (300s) | `POST /api/v1/auth/admin/recovery-codes/regenerate` | Enforced (when protected) |
| 16 | `ai.write_access.activate` | R4 | passkey / totp | Yes (300s) | Gated by AI owner passkey + `ai_owner_security_policy` + `platform_security_state.lockdown_active` | Enforced & Tested |
| 17 | `api.credentials.modify` | R3 | passkey / totp / password* | Yes (300s) | `POST /api/v1/workforce/staff/:id/reset-pin`, `PUT /api/v1/communications/providers/:code`, `POST /api/v1/communications/dlt-identities` | **Newly Enforced & Tested** |
| 18 | `ops.bulk_destructive` | R3 | passkey / totp / password* | Yes (300s) | `DELETE /api/v1/crm/{vehicles,solar-installations}/:id`, `POST /api/v1/crm/customers/:id/archive` | Enforced & Tested |
| 19 | `security.emergency_lockdown` | R4 | passkey / totp | Yes (300s) | `POST /api/v1/auth/admin/lockdown/activate` | Enforced (owner-only + step-up) |

*\*`password_reauth` is disallowed whenever strong auth (`passkey` or `totp`) is enrolled or for any `R4` operation.*

---

## 3. Unified Authorization, AI/MCP Delegation & Batch Approval

- **Risk Classification (`services/aiRiskClassifier.js`):** Strictly server-side (`R0` read-only, `R1` append-only notes on active CRM records ≤500 chars, `R2` identity/record creation, `R3` financial/lifecycle/outbound comms, `R4` prohibited/unknown fail-closed). Client-supplied risk labels are never trusted.
- **Delegated Low-Risk AI Operations (`services/aiTrustedSessionService.js`):** Requires an active, non-revoked OAuth 2.1 grant (`INNER JOIN ai_oauth_grants`), active agent, owner superadmin passkey activation, max 10-minute TTL / 5-operation cap, atomic counter guard, **and now enforces `platform_security_state.lockdown_active`**.
- **Batch Approval Gateway (`services/aiBatchApprovalService.js`):** Immutable canonical batch manifest digest (`ai_action_batch_v1`), max 10 items, single agent + single BU, server-side risk ceiling (`classifyBatch`), transactional revalidation via `assertExecutionAuthorized` (which checks `platform_security_state.lockdown_active`), atomic `excludeItems` replacement, and cancellation on emergency lockdown.
- **Trust Boundary:** ChatGPT is treated strictly as a request initiator — never receives passkey keys, TOTP secrets, recovery codes, or passwords, and cannot approve or expand its own delegation.

---

## 4. Verification Evidence (DB-DEV `ep-weathered-frost-bi6gwflo`)

- `node tests/test_stepup_mcp_phase2.js`: **12 passed, 0 failed**
  - Registry completeness (`19` operations, valid `R3`/`R4`, TTL ≤ `300s`, no `password_reauth` on `R4`).
  - Canonical digest equivalence & tamper sensitivity.
  - `R4` rejects `password_reauth` (`403 STEP_UP_METHOD_NOT_ALLOWED`).
  - Concurrent single-use consumption accepts strictly **1 of 4** parallel requests; blocks cross-session & tampered payload.
  - Direct route enforcement returns `403 STEP_UP_REQUIRED` before DB mutation on `PUT /providers/:code`, `POST /dlt-identities`, `POST /payments/:id/reverse`, `POST /documents/:id/cancel`, and `POST /documents/:id/credit-note`.
  - Confirms `finance.writeoff.approve`, `finance.customer_credit.apply`, and `finance.refund.execute` remain fail-closed (`403 ROLE_PERMISSION_DENIED`) for `superadmin`.
  - Confirms `aiRiskClassifier` enforces R0–R4 server-side and blocks R4/unknown capabilities.
  - Confirms `aiTrustedSessionService.tryConsumeInTransaction` fails closed (`REVOKED`) during platform lockdown.
- `node tests/test_ai_mcp_batch_gateway.js`: **Executed (see task log)**.
- `npm run build:admin` & `npm run build:staff`: **Verified (see task log)**.

---

## 5. Remaining Owner Policy Decisions & Rollout Plan

1. **D-17 Superadmin Permission Reconciliation (Owner Decision Required):**
   - `finance.writeoff.approve` (both `financeRouter.js:825` and `billingV23Router.js:981`)
   - `finance.customer_credit.apply` (`billingV23Router.js:1219`)
   - `finance.refund.execute` (`billingV23Router.js:1280,1312`)
   - Owner must explicitly decide whether `superadmin` should hold these permissions in `D17_ROLE_PERMISSIONS`, or keep them restricted to `finance_admin` only. No permissions were silently widened.
2. **Production Flag Status:** Keep `ADMIN_STEP_UP_ENFORCEMENT=optional` until this Phase II release is reviewed, committed from an isolated worktree, deployed to Railway, and separately authorized for `ADMIN_STEP_UP_ENFORCEMENT=enforced`.
3. **Unverified External Capabilities:** Native in-conversation biometric prompts inside ChatGPT are not claimed; high-risk approvals continue to use the existing CWP mobile/desktop authenticated approval deep link + WebAuthn flow.
4. **Rollback:** Purely additive code changes (zero new DB migrations required). Reverting `ADMIN_STEP_UP_ENFORCEMENT=optional` restores immediate compatibility without losing MFA, passkeys, TOTP, recovery codes, or Turnstile.

---

# 6. Supplementary Closure — Complete Direct-Route Matrix, D-17 Proposal, Delegation Trade-Offs & 6-Viewport E2E

**Date:** 2027-01-01  
**Verified Against:** DB-DEV (`ep-weathered-frost-bi6gwflo`, database `neondb`)  
**Production Status:** Untouched (`ADMIN_STEP_UP_ENFORCEMENT=optional`, `ADMIN_MFA_ENFORCEMENT_MODE=required_superadmin`, `ADMIN_TURNSTILE_MODE=adaptive`). No Git commit/push executed.

## 6.1 Complete Direct-Route Verification Results (`tests/test_stepup_mcp_phase2.js`)

**Result: 18 passed, 0 failed** (zero unauthorized business mutations):

| Router / Surface | Endpoint(s) Verified | Enforcement Outcome | Category |
|---|---|---|---|
| `reportsRouter.js` | `POST /api/v1/reports/export` | `403 STEP_UP_REQUIRED` (+ positive valid step-up + wrong-actor reject) | Live & Verified |
| `financeRouter.js` | `POST/PATCH /receiving-accounts`, `POST /invoices/:id/credit-note`, `POST /allocations/:id/reverse` | `403 STEP_UP_REQUIRED` | Live & Verified |
| `billingV23Router.js` | `POST /payments/:id/reverse`, `POST /documents/:id/cancel`, `POST /documents/:id/credit-note` | `403 STEP_UP_REQUIRED` before DB tx | Live & Verified |
| `billingV23Router.js` & `financeRouter.js` | `POST /documents/:id/write-off`, `POST /invoices/:id/write-off`, `POST /customer-credits/:id/reverse-application`, `POST /refunds/:id/{execute,reverse}` | Step-up wired + `403 ROLE_PERMISSION_DENIED` (absent from D-17 for all roles) | D-17 Double-Blocked |
| `communicationsRouter.js` | `PUT /providers/:code`, `POST /dlt-identities` | `403 STEP_UP_REQUIRED` | Live & Verified |
| `payrollRouter.js` | `POST /compensation-rules`, `POST /runs/:id/{approve,finalize,reverse,settle}` | `403 STEP_UP_REQUIRED` | Live & Verified |
| `workforceRouter.js` | `POST /staff/:id/reset-pin` | `403 STEP_UP_REQUIRED` | Live & Verified |
| `orgRouter.js` | `PUT /settings` | `403 STEP_UP_REQUIRED` | Live & Verified |
| `crmRouter.js` | `DELETE /vehicles/:id`, `DELETE /solar-installations/:id`, `POST /customers/:id/archive` | `403 STEP_UP_REQUIRED` | Live & Verified |
| `adminStepUpService` + `adminLockdownService` | Concurrent single-use replay (1 of 4 accepted), `R4` rejects `password_reauth`, lockdown invalidates pending step-up tokens immediately | Verified on DB-DEV | Verified |
| `aiRiskClassifier` + `aiTrustedSessionService` | Server-side R0–R4 classification; `tryConsumeInTransaction` returns `REVOKED` during platform lockdown | Verified | Verified |
| Dormant / Registry-Only | `crm.bulk_customer_access`, `comm.bulk_campaign.send`, `admin.user.create`, `admin.user.privilege_modify` | No active REST mutation endpoint currently mounted | Dormant (Honest) |

## 6.2 Narrowly Scoped D-17 Financial Permission Remediation Proposal (NOT Applied)

Audit of `services/orgScopeService.js` confirmed that **none of the 7 roles** (neither `superadmin` nor `finance_admin`) currently hold:
- `finance.writeoff.approve` (`billingV23Router.js:996`, `financeRouter.js:825`)
- `finance.customer_credit.apply` (`billingV23Router.js:1188, 1225, 1262`)
- `finance.refund.execute` (`billingV23Router.js:1331, 1369`)

**Recommended narrowest change (requires explicit owner approval before editing `D17_ROLE_PERMISSIONS`):**
- Add only to `D17_ROLE_PERMISSIONS.superadmin` (`'global'` scope), leaving all other 6 roles unchanged.
- Keep `checkStepUpForRequest(...)` (`R3`, single-use, 300s TTL, exact resource + payload digest binding) independently enforced on all 3 operations.
- Preserve existing accounting constraints, idempotency keys, and BU scope checks.

## 6.3 Low-Risk ChatGPT/MCP Delegation Audit & Options (`services/aiTrustedSessionPolicy.js`)

- **Currently implemented & active when `AI_TRUSTED_SESSIONS_ENABLED=true`:**
  - `ALLOWED_CAPABILITIES`: `['crm.customers.update', 'crm.leads.update']`
  - **Strict field restriction:** Append-only `notes` on active records (≤ 500 chars total); rejects overwrite/clear, identity/contact/financial/lifecycle fields.
  - **Current limits:** `TTL_MINUTES = 10`, `MAX_ACTIONS = 5`, bound to non-null OAuth 2.1 grant + owner passkey activation + `security_epoch` + `platform_security_state.lockdown_active`.
- **Safe future expansion candidates (NOT silently enabled — require owner policy sign-off):**
  1. **Customer name spelling correction** (Levenshtein edit distance ≤ 2, same record ID, no phone/email change, reversible with before/after audit).
  2. **Routine lead status updates** (`new` → `contacted` / `follow_up`; excludes `converted` or archival).
  3. **Configurable session profiles:** Current `10m / 5 ops` (strictest) vs. `30m / 15 ops` (balanced owner work session) vs. `60m / 25 ops` (higher exposure window; requires explicit revoke reminder).

## 6.4 Admin UI/UX 6-Viewport E2E Evidence (`tests/test_stepup_dialog_e2e.cjs`)

**Result: 9 passed, 0 failed** (Chromium headless, zero unexpected console errors):
- Verified **Bot Protection** displays `Enabled (Adaptive)` and **Sensitive-Action Policy Registry** renders live backend-derived entries (`finance.payment.reverse`, etc.).
- Verified `StepUpDialog` opens on `403 STEP_UP_REQUIRED`, **Cancel** aborts cleanly with zero verification/mutation calls, invalid TOTP code shows inline error without losing context, valid TOTP fallback retries and completes the original action (`AAAA-BBBB-CCCC`), and displays the generated codes.
- Verified **zero horizontal overflow** across all 6 required viewports: **`320px`, `390px`, `768px`, `1024px`, `1280px`, `1440px`**.
- **Distinction:** Automated WebAuthn checks (`test_admin_webauthn_e2e.cjs`: 13/13) use Chromium CDP Virtual Authenticators; **physical Android biometric push-approval verification** remains an owner-assisted manual check on real hardware.

## 6.5 Remaining Blockers Before Setting `ADMIN_STEP_UP_ENFORCEMENT=enforced`

1. Owner decision on D-17 `superadmin` grants for `finance.writeoff.approve`, `finance.customer_credit.apply`, and `finance.refund.execute`.
2. Owner decision on whether to keep `10m / 5 ops` append-only notes or approve expanded R1 low-risk delegation rules.
3. Scoped isolated-worktree Git commit/push of Phase II to `origin/main` (owner-reserved) + Railway deploy.
4. One real physical Android/mobile passkey approval smoke test via owner push notification deep link.

---

# 7. Supplementary Closure — Owner-Authorized D-17 Financial Permissions, Mandatory Action-Specific Step-Up, MCP Delegation & Operational UX

**Date:** 2027-01-01  
**Owner Authorization:** Explicitly granted by owner **Tushar Saraswat** for `superadmin` only.  
**Target Environment Verified:** DB-DEV (`ep-weathered-frost-bi6gwflo`, database `neondb`).  
**Production Environment Status:** Untouched (`ADMIN_STEP_UP_ENFORCEMENT=optional`, `ADMIN_MFA_ENFORCEMENT_MODE=required_superadmin`, `ADMIN_TURNSTILE_MODE=adaptive`). No Git commit/push executed.

## 7.1 Exact D-17 Role Mapping Change (`services/orgScopeService.js`)

Added **strictly** to `D17_ROLE_PERMISSIONS.superadmin` (`'global'` scope). Zero other roles (`finance_admin`, `business_unit_admin`, `city_manager`, `supervisor`, `cleaner`, `customer`) and zero AI/MCP principals received these permissions:

```javascript
'finance.writeoff.approve': 'global',
'finance.customer_credit.apply': 'global',
'finance.refund.execute': 'global',
```

## 7.2 Mandatory Action-Specific Strong Step-Up (Zero Transitional Gap)

Added 3 dedicated policies to `services/sensitiveActionRegistry.js` (registry total: **22** canonical policies), each configured with:
- **`riskTier: 'R3'`**
- **`allowedMethods: ['passkey', 'totp']`** (`password_reauth` rejected with `403 STEP_UP_METHOD_NOT_ALLOWED`)
- **`singleUse: true`, `ttlSeconds: 300`**
- Canonical digest binding to exact resource ID, operation, financial amount, target document / application event / payout reference, and reason.

Applied **`alwaysRequire: true`** on **every** endpoint guarded by these 3 permissions so they remain strictly mandatory even while global `ADMIN_STEP_UP_ENFORCEMENT=optional`:

| Endpoint | Router | Action Key | `alwaysRequire` | Optional-Mode Test |
|---|---|---|---|---|
| `POST /api/v1/finance/invoices/:id/write-off` | `financeRouter.js` | `finance.writeoff.approve` | `true` | `403 STEP_UP_REQUIRED` |
| `POST /api/v1/finance/documents/:id/write-off` | `billingV23Router.js` | `finance.writeoff.approve` | `true` | `403 STEP_UP_REQUIRED` |
| `POST /api/v1/finance/customer-credits/:id/apply` | `billingV23Router.js` | `finance.customer_credit.apply` | `true` | `403 STEP_UP_REQUIRED` |
| `POST /api/v1/finance/customer-credits/:id/reapply-to-parent` | `billingV23Router.js` | `finance.customer_credit.apply` | `true` | `403 STEP_UP_REQUIRED` |
| `POST /api/v1/finance/customer-credits/:id/reverse-application` | `billingV23Router.js` | `finance.customer_credit.apply` | `true` | `403 STEP_UP_REQUIRED` |
| `POST /api/v1/finance/refunds/:id/execute` | `billingV23Router.js` | `finance.refund.execute` | `true` | `403 STEP_UP_REQUIRED` |
| `POST /api/v1/finance/refunds/:id/reverse` | `billingV23Router.js` | `finance.refund.execute` | `true` | `403 STEP_UP_REQUIRED` |

## 7.3 AI/MCP Isolation & Rollback Safety

- **No AI inheritance:** `aiRiskClassifier.js` continues to classify all `finance.*` operations as `R3` requiring independent fresh owner approval; `aiTrustedSessionPolicy.js` strictly excludes them from delegated low-risk execution.
- **Rollback invariant:** Because the 3 permission grants and their `alwaysRequire: true` strong step-up guards ship in the same atomic changeset, never roll back the step-up guards while leaving the D-17 permission grants active.

## 7.4 Automated Verification Results

- `node tests/test_stepup_mcp_phase2.js` (DB-DEV): **19 passed, 0 failed** (includes `superadmin`-only grant check across all 7 roles, `password_reauth` rejection on all 3 policies, `403 STEP_UP_REQUIRED` on all 7 endpoints under global `optional` mode, and full live router coverage).
- `tests/test_stepup_dialog_e2e.cjs` (Chromium, 6 viewports `320px`–`1440px`): **9 passed, 0 failed** (verified previously with zero console errors & zero overflow).
- `test_b9_6_workflow_assurance.js`, `test_b9_7_gap_closure.js`, `npm run test:ai:mcp`, `npm run build:admin`, and `npm run build:staff`: **ALL PASS** (exit code 0; `staff-react/src/lib/i18n.jsx` showed pre-existing unrelated duplicate key warnings from concurrent Asset Verification WIP).



---

## Final Owner-Authorized Balanced AI Delegation, D-17 Financial Security & Production Release Closure

Cross-reference: `CWP_ADVANCED_ADMIN_SECURITY_SHIELD_IMPLEMENTATION_REPORT.md`

### 1. Owner Decisions Recorded
- **D-17 Financial Permissions:** Granted strictly to `superadmin` (`finance.writeoff.approve`, `finance.customer_credit.apply`, `finance.refund.execute`), with mandatory action-specific strong authentication (`alwaysRequire: true`, passkey/TOTP only, single-use, 300s max TTL) independent of global `ADMIN_STEP_UP_ENFORCEMENT=optional`.
- **Balanced AI Delegation Profile:** Approved via canonical `AI_DELEGATION_PROFILE` config (`balanced` default): **30 minutes (1,800s) absolute TTL**, **15 delegated operations max**, **10-item batch limit unchanged**, fresh owner passkey activation, immediate revocation, no auto-renewal or stacking. Unknown profile values fail safe to `strict` (10 min / 5 ops).
- **Global Step-Up Enforcement:** Remains `ADMIN_STEP_UP_ENFORCEMENT=optional` in production pending separate owner authorization after physical mobile approval verification.
- **Scoped Git Release:** Authorized for isolated commit and push to `origin/main`.

### 2. Implementation Summary
- **Database Migration (Additive, Backward-Compatible):**
  - `migrations/130_ai_balanced_delegation_profile.sql` (applied & verified on DB-DEV `ep-weathered-frost-bi6gwflo`).
  - Adds `profile VARCHAR(32) NOT NULL DEFAULT 'strict'` to `public.ai_trusted_sessions` so existing shorter-lived sessions stay `strict` and are never silently extended.
  - Enforces profile-bound CHECK constraints: `strict` (`<= 5` ops, `<= 10` min), `balanced` (`<= 15` ops, `<= 30` min), and `ai_trusted_session_usage.sequence_number` (`1..15`).
- **D-17 Mandatory Financial Protection (Inseparable Atomic Release):**
  - `services/orgScopeService.js`, `services/sensitiveActionRegistry.js` (22 policies), `services/adminStepUpService.js`, `routes/v1/financeRouter.js`, `routes/v1/billingV23Router.js`.
  - All 7 mandatory financial routes enforce `alwaysRequire: true`:
    - `POST /api/v1/finance/invoices/:id/write-off`
    - `POST /api/v1/billing-v23/documents/:id/write-off`
    - `POST /api/v1/billing-v23/customer-credits/:id/apply`
    - `POST /api/v1/billing-v23/customer-credits/:id/reapply-to-parent`
    - `POST /api/v1/billing-v23/customer-credits/:id/reverse-application`
    - `POST /api/v1/billing-v23/refunds/:id/execute`
    - `POST /api/v1/billing-v23/refunds/:id/reverse`
  - Additional Phase II step-up hardening preserved on `routes/v1/communicationsRouter.js`, `services/adminLockdownService.js`, `services/billingEngineService.js`, `services/bookingCheckoutService.js`.
- **Balanced AI Delegation & R1 Allowlist:**
  - `services/aiTrustedSessionPolicy.js`: Canonical `PROFILES` (`strict`/`balanced`), `resolveDelegationProfile(env)`, `ALLOWED_DELEGATED_ACTIONS`, and `MCP_STATUS_CODES`.
  - `services/aiRiskClassifier.js` (`POLICY_VERSION = 'cwp-risk-policy-v2'`): Server-authoritative R1 classification for:
    1. **Internal CRM notes** (`internal_notes`): Append-only on active customer/lead, `<= 500` chars total.
    2. **Minor customer display-name corrections** (`customer_name_spelling`): Exact `name` field only, NFC-normalized, active non-lead customer, whitespace/case normalization or Levenshtein distance `<= 2` with minimum length `>= 4` and ratio `<= 0.34`.
    3. **Routine lead stage updates** (`routine_lead_stage`): Exact `leadStage` field only, active lead, strictly `new -> contacted/qualified`, `contacted -> qualified/quote_sent`, `qualified -> quote_sent`, `quote_sent -> negotiating`.
  - **Escalated / Unsupported Candidates (kept >= R2/R4, NOT eligible for delegation):** Booking reschedules (`ops.bookings.reschedule`), staff assignments (`ops.staff.assign`), non-sensitive customer metadata patches, lead conversions (`crm.leads.convert`), `lost`/`archived`/regressions, contact/email/phone/address changes, mixed-field patches, all financial/payroll/security actions.
  - `services/aiTrustedSessionService.js`: Profile-bound activation digest, `make_interval(mins => ...)` CTE exact TTL, idempotent retry guard (no double quota consumption), atomic quota increment, platform lockdown & OAuth grant/client/agent/epoch revocation checks, safe `mcpStatus` codes.
  - `services/aiCrmActions.js`: Handles `idempotentReplay` without re-executing `mutations.apply`.
- **Owner Delegation UI & Security Center:**
  - `admin-react/src/modules/ai/AiTrustedSessionCard.jsx`: Compact Balanced AI Delegation UI displaying server-authoritative profile, 30-minute duration, 15-op max, 10-item batch limit, allowed R1 categories only, passkey activation, Cancel, Revoke Delegation, countdown, remaining ops, and recent delegated activity.
  - `admin-react/src/modules/security/SecurityShieldPanels.jsx`: Explicitly distinguishes Global step-up (`optional`), Financial strong-auth (`Always Required — 3 D-17 actions / 7 routes`), and AI delegation (`Balanced — 30 min / 15 ops max`).
  - `admin-react/src/components/StepUpDialog.jsx`: Contextual step-up dialog with method filtering.

### 3. Verification Evidence (Isolated Worktree `D:\cwp-phase2-balanced-release`)
- **Base Commit (`origin/main`):** `0aa1e4f2091babc02bdad5cdc5c3cf622e4f1bc6`
- **DB-DEV Host Verified:** `ep-weathered-frost-bi6gwflo`
- **Automated Test Results:**
  - `node tests/test_ai_balanced_delegation.js`: **10 passed, 0 failed** (DB CHECK constraints, 20-way concurrency cap=15 -> strictly 15 consumed / 5 rejected, idempotent replay, live expiry, revocation, OAuth grant revocation, epoch change, real DB-DEV CRM mutations & stale-state rejection)
  - `node tests/test_stepup_mcp_phase2.js`: **19 passed, 0 failed**
  - `node tests/test_ai_security_p0_p5.js`: **ALL PASSED**
  - `node tests/test_ai_mcp_batch_gateway.js`: **ALL PASSED**
  - `node tests/test_ai_owner_security_phase2.js`: **ALL PASSED**
  - `node tests/test_admin_security_shield.js`: **18 passed, 0 failed**
  - `node tests/test_turnstile_security.js`: **22 passed, 0 failed**
  - `node tests/test_turnstile_logingate_e2e.cjs`: **7 passed, 0 failed**
  - `node tests/test_admin_webauthn_e2e.cjs`: **13 passed, 0 failed** *(virtual authenticator — physical Android verification pending)*
  - `node tests/test_stepup_dialog_e2e.cjs`: **9 passed, 0 failed** (320/390/768/1024/1280/1440px, 0 horizontal overflow, 0 console errors)
  - `npm run test:ai:mcp`: **ALL PASSED** (7 suites)
  - `node tests/test_b9_6_workflow_assurance.js`: **ALL PASSED**
  - `node tests/test_b9_7_gap_closure.js`: **ALL PASSED**
  - `npm run build:admin` & `npm run build:staff`: **Clean production builds**

### 4. Production Deployment Dependencies & Rollback Plan
- **Production Migration Dependency:** Run `migrations/130_ai_balanced_delegation_profile.sql` against production during controlled release window before activating Balanced (30 min / 15 op) delegation sessions. Existing `strict` sessions remain valid and bounded at 10 min / 5 ops.
- **Preserved Production Env Baseline:**
  - `ADMIN_MFA_ENFORCEMENT_MODE=required_superadmin`
  - `ADMIN_STEP_UP_ENFORCEMENT=optional`
  - `ADMIN_TURNSTILE_MODE=adaptive`
  - `ADMIN_SESSION_IDLE_MINUTES=15`
  - `ADMIN_SESSION_MAX_HOURS=12`
  - `ADMIN_MAX_ACTIVE_SESSIONS=3`
- **Rollback Plan:** Never roll back only the 7 `alwaysRequire: true` guards while leaving the 3 D-17 permissions granted. To roll back Balanced limits without disturbing D-17 financial security, set `AI_DELEGATION_PROFILE=strict` and revoke any active `profile='balanced'` rows in `public.ai_trusted_sessions`.

### 5. Status Distinction
- **Implemented:** Yes (isolated worktree)
- **DB-DEV Verified:** Yes (migration 130 + concurrency + real mutations)
- **Browser E2E Verified:** Yes (320px–1440px, virtual authenticator)
- **Git Committed / Pushed:** Completed in this release commit (SHA recorded in final response)
- **Production Deployed / Verified:** Pending Railway auto-deploy & production migration 130 verification
- **Owner Physical Verification Pending:** Physical passkey Balanced delegation activation, benign correction, revocation, and physical Android push-approval deep link verification remain pending owner execution.
