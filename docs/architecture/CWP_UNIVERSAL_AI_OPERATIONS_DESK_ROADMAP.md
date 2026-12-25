# CWP Universal AI Operations Desk — Business Plan and Phase 1 Implementation

**Decision date:** 25 December 2026 (India Standard Time)
**Business:** CWP Detailers and Motors / CWP New App
**Status:** Phase 1 foundation implemented locally; NOT yet verified or enabled in production.

## Why we are building this

The owner should be able to instruct an authorized AI over text or voice to answer business questions, register leads, maintain customers, plan cleaning, allocate staff, and record properly verified collections. The application must work from the cloud while the owner's laptop is switched off. A remote-desktop connection may be used to develop code, but never to operate the finished service.

The system must be usable by different authorized AI providers over time: ChatGPT today, and possibly Gemini, Meta AI or a WhatsApp-based agent tomorrow. No provider receives business access simply because its name exists in the configuration.

## Critical incident: protecting the business when someone has the owner's phone

**Request received:** 25 December 2026, in the owner's planning conversation.
**Business concern:** Another person could hold an unlocked owner phone and ask an AI to cancel jobs, change customers, record collections or carry out unusually large operations.

**Required business outcome:** A logged-in AI conversation alone must never count as authorization for business-changing actions. CWP must independently verify the owner and the specific instruction. Financial, mass and irreversible actions must carry stronger verification.

**Example (hypothetical):** Someone asks an AI to cancel all cleaning jobs. CWP must not execute merely because ChatGPT is open; it must block or request a fresh secure CWP approval identifying the exact affected jobs.

**Priority:** P0, prerequisite for AI write operations.

## Critical incident: understand and reverse AI changes

**Request received:** 25 December 2026.
**Business concern:** An AI might do more than the owner intended; all changes need a single business-readable history and safe recovery where possible.

**Required business outcome:** Admin should show original intention, AI provider, authorized owner, execution time (IST), affected records, what changed, result, approval evidence, dependencies and recovery options. Undo must never mean deleting financial history or erasing audit evidence.

**Example (hypothetical):** AI assigns a cleaning to the wrong staff member. Admin should offer a review of the previous and current assignment and, when conditions allow, a new authorized corrective action.

**Priority:** P0 for audit and authorization. Automated recovery comes after guarded business writes.

## Separate intelligent business capability-gap register

**Request received:** 25 December 2026.
**Business concern:** When a requested capability is not yet in CWP, the reason and concrete business example must not be lost in chat history.

**Required outcome:** Capture the incident date and local time, a simple business title, the owner's business goal, what happened, what does not work yet, expected behaviour, business impact, workaround and priority. Link similar later incidents without overwriting original context.

**Example (hypothetical, not an actual missing capability):** On a staff absence day, the owner asks for all pending jobs to be redistributed; if the full automatic workflow is not supported, record what was requested, what limitation is verified, and how to keep work running until development.

**Avoid false gaps:** 'User not authorized', 'temporary outage', 'ambiguous request' and 'missing feature' are different classifications. No fake success and no fake incident records.

## Architecture — one cloud gateway, multiple agents

- Universal AI Gateway: authenticated provider connections, fine-grained capability policy and bounded access.
- Owner authorization: verified CWP identity, short-lived independent sessions, passkeys and action-bound approval for risk.
- Business execution: reuse canonical CRM, booking, finance, scheduling, workforce and permission services; never arbitrary model-generated SQL.
- Business records: same authoritative Neon database and CWP APIs as existing applications.
- Activity and recovery: append-only audit events, operation correlation, safe forward compensating actions.
- Capability-gap intelligence: dedicated incident and requirement records in Neon; Notion may mirror readable plans, never substitute as operational source of truth.
- Frontend: Admin Activity & Product Intelligence; appropriate live staff and admin updates through existing outbox/SSE.
- Remote access: allowed for development by instruction; zero runtime dependency.

## Phase-by-phase delivery plan

### Phase 1 — Security-first foundation (local code complete; production release pending)

- Add isolated database tables for provider registry, capability registry, AI operation requests, immutable operation events, business gap requirements and immutable incidents.
- Seed clearly disabled ChatGPT, Gemini, Meta AI and WhatsApp placeholders. Do not store tokens or infer integrations are working.
- Seed an unverified capability catalog: lead creation, customer viewing, staff assignment, dues viewing and payment recording. No capability is executable.
- Implement authenticated, superadmin-only, read-only governance API and central Admin screen.
- Error clearly when the migration is not applied. Do not substitute sample records in production.
- Keep all AI-initiated writes blocked.
- Run backend isolation and migration safety tests; build admin locally.

**Not done:** Production migration, cloud provider connection, public MCP endpoint, WebAuthn, owner approvals, actual AI business operations, reversible execution, signed activity receipts, or independent production visual verification.

### Phase 2 — Identity and device safety (P0)

- Inventory current admin sessions and trusted-device framework; independently verify compatibility with WebAuthn/passkeys.
- Implement CWP owner session separate from AI app session, with server-issued non-reusable challenges.
- Require fresh action-specific approval for payment, bulk cancellation, privilege changes and reversals.
- Record approval subject, intended business action and short validity window. Verify amount, customer and affected records at execution time.
- Build trusted-device management, session revocation, recovery keys and emergency AI write lockdown.
- Test stolen/unlocked phone scenarios, session reuse, replay, cross-user and cross-provider abuse.

### Phase 3 — Agent authorization and activity governance (P0)

- Provider-neutral adapter contract and scoped credentials, disabled unless owner authorizes.
- Agent-wise read/write and per-business-unit permissions, quotas and anomaly limits.
- Trusted origin, rate limits, replay protection, idempotency and transaction receipts.
- Consistent append-only AI activity events and approval/denial logs (no plaintext secrets or unnecessary PII).
- Admin action details, before/after business summaries and filtered timeline.
- Safe recovery proposals, eligibility checks and approval-backed compensating operations.

### Phase 4 — Intelligent capability-gap workflow (high)

- Real missing-feature classification after checking current backend and policy.
- Create incident and requirement records with business wording, IST, example and verified limitation.
- Dedupe with reviewable matches; preserve incident history, occurrence count and impact.
- Owner status and prioritization controls, business roadmap and implementation evidence.
- Define explicit accepted resolution scenarios and verify them before closing.

### Phase 5 — Controlled read and CRM operations (high)

- Start with safe authorized read-only questions, then bounded lead/customer actions.
- Reuse existing CRM services. Ask only essential clarifications. Return verifiable receipts.
- Ensure normal admin changes and AI actions resolve to the same data.

### Phase 6 — Operations and staff scheduling (high)

- Cleaning jobs, changes, assignments and substitutions subject to calendar, entitlement, service feasibility, staff availability and workload.
- Transactional changes, outbox/SSE and scoped staff app refresh.
- Controlled cancellation and recoverable changes with ownership checks.

### Phase 7 — Finance and more providers (high, gated)

- Financial read-only queries first; receipt, verification, allocation and reversal only after strong independent approval and reconciliation tests.
- Add provider adapters one at a time; pass identical security tests across ChatGPT, Gemini, Meta and WhatsApp.
- Do not assume a specific provider supports direct external agent integration until verified.

## Release gates — non-negotiable

1. An unlocked phone alone cannot authorize AI write actions.
2. Staff and non-owner admins cannot view or alter owner AI access configuration.
3. Every agent remains disabled until independently provisioned and approved.
4. Production data cannot be accessed through unscoped query tools or model-generated SQL.
5. Every action has an idempotent identifier and durable, human-readable result.
6. Approved changes and their recovery operations are separately recorded; original history survives.
7. Distinguish unavailable capability from insufficient permissions and temporary errors.
8. Data changes reflect in Admin and relevant Staff App; retries never duplicate them.
9. Phase 1 can deploy with AI writes locked safely if migration is applied.
10. The system operates when the owner's laptop and remote tools are offline.

## Implementation references (developer appendix)

- Database migration: `migrations/096_universal_ai_foundation.sql`
- Owner-only governance service: `services/aiGovernanceService.js`
- API route: `routes/v1/aiGovernanceRouter.js`, mounted by `routes/v1/router.js`
- Admin page: `admin-react/src/modules/AiProductIntelligencePage.jsx`, at `/admin/ai-intelligence`
- Tests: `tests/test_ai_governance_phase1.js`

These are Phase 1 foundations, not evidence of working external AI execution. Production deployment requires a reviewed migration and end-to-end checks.

## Phase 2 progress — 25 December 2026

The owner identified a major risk: another person could take an unlocked phone and use an already-open AI conversation to change CWP business records. Existing administrative login and trusted-device recognition are not a substitute for independent confirmation of individual AI business actions.

**Implemented in development code:**

- Database migration `097_ai_owner_security.sql` introduces a default-locked cloud security policy, security epoch, owner credential references, action-bound challenge records and single-use approval records. The migration is additive; it does not enroll an owner passkey, create approvals or unlock agents.
- Security service exposes the locked state and one-way emergency lockdown that increments a security epoch. In later phases, any previously issued AI challenge or authorization must be checked against this epoch and become invalid after lockdown.
- Owner-only API routes `GET /api/v1/ai/security` and `POST /api/v1/ai/security/lockdown` reuse the existing authenticated admin router and CSRF enforcement. There is no unlock endpoint.
- Admin AI & Product Intelligence page shows cloud security state and a clearly labeled emergency lockdown action. The UI does not imply that passkeys or write approvals are already enabled.
- Tests validate unauthorized staff/non-owner denial, owner lockdown, epoch increment, blocked unlock, default-locked schema and fail-closed behaviour.

**Still unavailable:** Actual WebAuthn registration and signature verification, challenge-to-action verification, approval consumption, second-factor protection for owner lockdown, trusted-device revocation for AI sessions, agent scopes, production migrations and end-to-end production validation. All AI-initiated business writes remain blocked. Do not enable AI write operations before those safeguards exist.

**Business acceptance scenario:** If the owner loses a phone, an existing AI conversation alone must not let someone record payments, cancel cleaning jobs or edit customers. Sensitive operations need fresh CWP owner verification tied to the precise action; even an authenticated owner session does not automatically authorize business writes.
