# CWP API & INTEGRATION BLUEPRINT

**Document ID:** `CWP_API_AND_INTEGRATION_BLUEPRINT`  
**Version:** 1.2 (Phase 0 Final Sign-Off Baseline — Tasks 07–07C)  
**Baseline:** `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` v1.2 (§12.3, §12.9, §19) · Repo `main` @ `306728666dd46929739b6e2e4cd4b58aa3c7b0d5` · Tasks 01–07B Deliverables

---

## 1. API Decomposition Strategy (Decommissioning `server.js` Dispatcher)

Currently `server.js` (10,827 lines) dispatches ~130+ `POST /api` actions inside a flat `if (payload.action === ...)` chain alongside ad-hoc REST endpoints (`/api/customers`, `/api/leads`, `/api/staff-data`), mixing envelopes (`{ success, error }` vs `{ error }`) and skipping global controls (`S-03` CSRF, `S-04` wildcard CORS, `S-07` BU scoping, `S-13` volatile in-memory rate limits, hardcoded `'admin'` actors).

### Target Modular Router Architecture (Fail-Closed Pipeline)

```text
HTTP Request ──▶ CorrelationId (X-Request-Id, Ph2)
             ──▶ Strict Exact-Origin CORS Allowlist (fail-closed prod, S-04, Ph1A)
             ──▶ Rate Limiter (Ph1A single-node guard -> Ph2 DB-backed auth_rate_limits, S-13)
             ──▶ Body Parser & Declarative Input Schema Validator
             ──▶ Identity & Session Resolver (Admin cookie / Staff cookie [Ph1A] + transitional Bearer [until Ph9] / explicit public allowlist)
             ──▶ Global CSRF Middleware (ALL cookie-auth non-GET/HEAD/OPTIONS routes, S-03, Ph1A)
             ──▶ RBAC & 6-Tier Hierarchy Scope Middleware (BU -> City -> Zone -> Team -> Route -> Work, Ph1A/Ph2)
             ──▶ Domain Router (/api/v1/<domain> + /api legacy adapter during migration)
             ──▶ Uniform Error Serializer & Structured Logger (never 200 [] on error, OBS-01)
```

> **Authoritative Security Phase Cross-Reference:** Individual security control rollout phases (`Ph1A` immediate containment vs `Ph1B` ledger/tx guards vs `Ph1C` gated schema `049` vs `Ph2` `S-13` DB throttling & full RBAC/city scope vs `Ph9` Bearer removal) are governed strictly by [CWP_SECURITY_AND_GOVERNANCE_BLUEPRINT.md](file:///d:/cwp%20customer%20data%20app/docs/architecture/CWP_SECURITY_AND_GOVERNANCE_BLUEPRINT.md).

| Domain Router (`/api/v1/...`) | Migrated / New Capabilities | Backward-Compatible `/api` Action Bridge |
|---|---|---|
| **`/api/v1/auth` & `/security`** | Admin cookie login, DB CAPTCHA/lockout (`S-13` Ph2), device/session mgmt, Staff HttpOnly cookie login/refresh/logout (`UX-SEC-01`) | `verifyAdminPassword`, `verifyAdminSession`, `verifyStaffPin`, `logoutStaff`, `getAdminSecurityOverview` |
| **`/api/v1/org`** | `business_units`, `cities`, `zones`, `receiving_accounts`, `operating_hours`, `operational_closures` (Superadmin / City-scoped) | `getFinanceBootstrap`, `saveBusinessUnit`, `saveReceivingAccount` |
| **`/api/v1/crm`** | `leads` (stage machine, follow-ups, idempotent conversion), `customers`, `contacts`, `locations`, `vehicles`, `solar_sites` | `POST /api/leads`, `convertLead`, `saveCustomer`, `updateCustomer`, `saveVehicle`, `saveSolarInstallation` |
| **`/api/v1/catalogue`** | Versioned `services`, `packages`, `addons`, `solar_pricing_policies`/`slabs`, `coupons` (soft retire; zero hard deletes) | `getServices`, `saveService`, `savePackage`, `saveAddon`, `getSolarPricingTiers`, `saveSolarPricingTier` |
| **`/api/v1/orders` & `/scheduling`** | Server-authoritative commercial `orders`, 15-min slot availability check, atomic slot reservation, reschedule, cancel settlement | `createBooking`, `createServiceBooking`, `rescheduleServiceJob`, `cancelAndSettleBooking` |
| **`/api/v1/dcc`** | DCC anniversary cycles, daily generation, carry-forward resolution, route & stop planning, reconciliation | `getAllRoutes`, `moveStopBetweenRoutes`, `getDailyCleanReports`, `generateDccDailyJobs` |
| **`/api/v1/solar`** | Authoritative slab/AMC quote calculation, immutable `solar_quotes`, `solar_contracts`, visit schedule, panel verification | Net-new `/api/v1/solar/quotes`, `/api/v1/solar/contracts` |
| **`/api/v1/execution`** | Staff today/jobs endpoints, ownership-enforced `start`/`complete`/`fail`/`verify`, idempotent batch sync (`work.performed` -> `work.verified`) | `getStaffData`, `startSpecialJob`, `completeSpecialJob`, `verifySpecialJob`, `syncCompletions`, `recordDailyCleanWithPhoto` |
| **`/api/v1/workforce`** | Staff master, employment history, DB designations, training, attendance punches + audit trail, leave requests, fuel, payroll | `saveStaffMember`, `getStaffList`, `submitStaffCheckIn`/`Out`, `adminUpdateAttendanceStatus`, net-new leave/fuel/payroll routes |
| **`/api/v1/finance`** | Phase 1A payments + `invoices` (GST/HSN), `credit_notes`, `refunds`, allocations, AR ageing & unified KPI summaries | `recordPayment`, `verifyStaffPayment`, `allocatePayment`, `reversePaymentAllocation`, `correctOrReversePayment` |
| **`/api/v1/media`** | Authenticated multipart/base64 image upload (magic-byte verified), authenticated private URL proxy for KYC/proofs (`S-08`) | Private `/api/v1/media/:id` |

---

## 2. Canonical API Standards & Observability

1. **Standard Response Envelope:**
   - Success: `{ "success": true, "data": { ... }, "meta": { "requestId": "uuid", "pagination": { ... } } }` (compat fields retained on `/api` during bridge until Phase 8/9 React cutover).
   - Error: `{ "success": false, "error": { "code": "BU_FORBIDDEN", "message": "...", "details": [...] }, "requestId": "uuid" }` — never silently returning `200 []` on DB error (`OBS-01`, `server.js:8170` fix).
2. **Input Schema Validation:** Every endpoint validates payload types, bounds, enums, and allowlists before entering services—rejecting unknown fields and **ignoring/rejecting client-supplied prices (`unitPrice`, `servicePrice`), statuses (`paymentStatus`), and `staffId` overrides** (`S-06`, `DOM-B-04`).
3. **Pagination & Query Limits:** Unbounded `getAllCustomers`, `getSpecialJobs`, `getLeads`, and global search fan-outs (`v2-search.js:54`) are replaced by server-side paginated/filtered endpoints (`?q=&buId=&cityId=&status=&limit=50&cursor=...`).
4. **Idempotency Protocol:** All mutating endpoints (`orders`, `lead/convert`, `payments`, `allocations`, `corrections`, `work.performed`, `offline-sync`, `attendance`, `refunds`, `payroll`) accept an `Idempotency-Key` header (or `clientMutationId`) persisted inside the database transaction via `idempotency_keys (scope, key, request_hash, response_json)` to eliminate duplicate submissions and race windows.
5. **Observability & Audit Actor Fidelity:** Attach `requestId` (`AsyncLocalStorage`) to all structured logs, background job runs (`job_execution_logs`), and mandatory non-swallowed `audit_logs` inserts using verified `actorUserId`/`actorUsername` (never hardcoded `'admin'`).

---

## 3. Transactional Outbox & Future Workstream Extension Seams (Phases 12–15 — Design Reservation Only)

Per `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` §12.9 & §19, **business domain services must NEVER call external communication, AI, or payment gateway APIs directly** and **no Phase 12–15 external integrations or speculative provider tables are implemented during core Phases 1–11**. Instead, Phases 2–6 reserve clean internal architectural seams:

```mermaid
flowchart LR
    DOM["Core Domain TX<br/>(Order / Work / Invoice / Payment / DCC)"] -->|"Same PostgreSQL TX"| OUT["domain_outbox_events<br/>(event_type, entity_type, entity_id,<br/>bu_id, city_id, payload_json, idempotency_key)"]
    OUT -.->|"Phase 12+ Worker / Adapter<br/>(FUTURE PLANNED WORK)"| COMM["Workstream A: CommunicationService<br/>WhatsApp BSP / Resend / DLT SMS"]
    ASST["Workstream B: Owner Smart Assistant<br/>WhatsApp & Telegram Webhooks<br/>(Phase 14 FUTURE)"] -->|"Verified Owner + Confirmation Token"| API["Canonical /api/v1/* Services<br/>(ZERO direct SQL)"]
    PGW["Workstream C: PaymentGatewayAdapter<br/>Signed Webhooks & Links<br/>(Phase 15 FUTURE)"] -->|"Idempotent Webhook -> Ledger"| FIN["finance/payments & finance/invoices"]
```

### Reserved Core Hooks (Required Before Phase 12+)
1. **`domain_outbox_events` Table & Emitter Hook (Phase 2+):** Transactional outbox table recording domain events emitted inside `db.withTransaction(...)`:
   - `order.confirmed`, `order.rescheduled`, `order.cancelled`
   - `work.assigned`, `work.performed`, `work.proof_submitted`, `work.verified`, `work.verification_rejected`, `entitlement.consumed`, `dcc.company_missed`, `solar.amc_due`
   - `invoice.issued`, `payment.confirmed`, `refund.disbursed`
   - `staff.attendance_exception`, `lead.created`
   *(During Phases 1–11, events are safely persisted or consumed only by internal SSE/admin push alerts without external WhatsApp/Email/SMS dispatch.)*
2. **Customer & Staff Contact/Preference Hooks (Phase 2 / 7):** Normalized `customers` / `staff` contact records allowing clean future attachment of WhatsApp opt-in, preferred language (`en`/`hi`), and notification consent flags (`D-25`).
3. **Gateway-Ready Finance References (Phase 6):** `payments.payment_mode` and `payment_allocations.invoice_id` remain provider-agnostic so Workstream C (`Phase 15`) adds a `PaymentGatewayAdapter` creating `payments` (`payment_mode = 'gateway_upi'|'gateway_card'|...`) + `payment_allocations` + `gateway_settlement_batches` **without modifying core invoice/receivable math**.
4. **Assistant-Safe Canonical APIs (Phases 2–11):** Clean read-only summary endpoints (`pending_jobs`, `unassigned_bookings`, `outstanding_dues`, `attendance_status`, `dcc_reconciliation`, `solar_due_visits`) and idempotent, preview-capable mutation commands so Workstream B (`Phase 14`) can operate purely as a permissioned API client (zero raw SQL, zero bypass of business rules).

---

## Document Version & Change History

| Version | Task / Milestone | Summary of Preserved Changes | Baseline |
|---|---|---|---|
| **1.0** | Task 07 | Initial `/api/v1/*` domain decomposition, response envelope/idempotency standards, and transactional outbox / future Phases 12–15 seams. | `SOT v1.2` / `30672866` |
| **1.1** | Task 07A | Aligned fail-closed CORS/CSRF middleware pipeline, 6-tier city/zone scope, cross-reference to `CWP_SECURITY_AND_GOVERNANCE_BLUEPRINT.md`, and `work.*`/`entitlement.*` outbox events. | `SOT v1.2` / `30672866` |
| **1.1.1** | Task 07B | Verified `Staff cookie [Ph1A] + transitional Bearer [until Ph9]` consistency with Task 07B rollout corrections. | `SOT v1.2` / `30672866` |
| **1.2** | Task 07C | Added standard Document Version & Change History matching Phase 0 final sign-off baseline. | `SOT v1.2` / `30672866` |
