# CWP Communication Center — Database Schema Report

**Migration File:** `migrations/086_communication_center.sql`  
**Target Environment Executed:** DB-DEV (`ep-weathered-frost-bi6gwflo`, database `neondb`)  
**Production Status:** NOT EXECUTED (No-touch policy enforced)

---

## 1. Tables Implemented

| # | Table Name | Purpose |
|---|---|---|
| 1 | `public.communication_message_types` | Registry of canonical message types, categories (`security_otp`, `transactional`, `operational_alert`, `reminder`, `marketing`), consent flags, and retry budgets |
| 2 | `public.communication_routing_rules` | Versioned Global, Business Unit, and City channel toggles (`sms_enabled`, `whatsapp_enabled`, `email_enabled`, `global_mandatory_deny`) |
| 3 | `public.communication_security_state` | Global OTP emergency shutdown state, shutdown reason/audit fields, rate limits, cooldown, expiry, and attempt limits |
| 4 | `public.communication_templates` | Bilingual (`en`, `hi`) versioned templates with approval workflow (`draft`, `pending_approval`, `approved`, `rejected`, `archived`) and immutability trigger on approved versions |
| 5 | `public.communication_preferences` | Party (`customer`, `staff`, `lead`) language preference, channel opt-ins, marketing opt-out, separate email bounce & complaint evidence, and `transactional_eligible` |
| 6 | `public.communication_messages` | Independent per-channel dispatch rows, `dispatch_group_id`, `parent_message_id`, `idempotency_key`, AES-256-GCM `rendered_content_enc`, redacted payload, lease tracking, receipt deadline, and retry counters |
| 7 | `public.communication_manual_retries` | Atomic reservation ledger enforcing max 3 retries/group, 1 retry per failed source message, 60s group cooldown, 10/min actor limit, and mandatory >=10 non-whitespace char reason |
| 8 | `public.communication_status_events` | Immutable lifecycle event log and webhook deduplication (`uq_comm_status_provider_event`) |
| 9 | `public.communication_conversations` & `public.communication_conversation_messages` | BU/City-isolated Unified Inbox threads, assignments, statuses, and inbound/outbound/note message history |
| 10 | `public.otp_challenges` | Salted HMAC-SHA256 OTP challenges with expiry, 60s resend cooldown, max 5 verification attempts, single-use `consumed_at`, and `dispatch_group_id` linkage |

Also extended existing tables:
- `public.cities`: added `uq_cities_id_business_unit UNIQUE (id, business_unit_id)` prerequisite for composite FKs.
- `public.domain_outbox_events`: added `claimed_by`, `claimed_at`, `lease_expires_at`, `uq_domain_outbox_idempotency_key`, and `idx_domain_outbox_lease`.

---

## 2. Mandatory Technical Corrections

### Mandatory Correction A — OTP Zero-Retry Constraint
- `communication_message_types`:
  - `chk_comm_msg_type_otp_critical`: `CHECK (message_category <> 'security_otp' OR is_security_critical = TRUE)`
  - `chk_comm_msg_type_security_zero_retry`: `CHECK ((message_category <> 'security_otp' AND is_security_critical = FALSE) OR retry_budget = 0)`
- `communication_messages`:
  - `chk_comm_msg_security_zero_retry`: `CHECK ((message_category <> 'security_otp' AND is_security_critical = FALSE) OR retry_budget = 0)`
  - `chk_comm_msg_retry_within_budget`: `CHECK (retry_count <= retry_budget)`
- Worker (`communicationRepo.recoverExpiredLeases`, `persistWorkerSendOutcome`) and Manual Retry (`executeAtomicManualRetry`) also enforce zero automatic retries and forbid out-of-band admin manual retry on `security_otp` (requiring explicit Customer Resend OTP per OTP-RETRY-01).

### Mandatory Correction B — D-17 Composite Foreign Key Referential Integrity
- `public.cities` enforces `uq_cities_id_business_unit UNIQUE (id, business_unit_id)`.
- `communication_routing_rules`, `communication_preferences`, `communication_messages`, `communication_conversations`, and `otp_challenges` all enforce:
  - `CHECK (city_id IS NULL OR business_unit_id IS NOT NULL)`
  - `FOREIGN KEY (city_id, business_unit_id) REFERENCES public.cities(id, business_unit_id) ON DELETE RESTRICT`
- Result: Any attempt to insert or update a non-null `city_id` with a `NULL` or mismatched `business_unit_id` fails at the PostgreSQL engine level (`23503` / `23514`).

### Mandatory Correction C — Atomic Manual Retry Limits & Transaction Boundaries
- Executed inside a single PostgreSQL `BEGIN ... COMMIT` transaction in `communicationRepo.executeAtomicManualRetry`:
  1. Acquires deterministic transaction-scoped advisory locks: `pg_advisory_xact_lock(hashtext('comm_retry_actor:' || actorKey))` and `pg_advisory_xact_lock(hashtext('comm_retry_group:' || dispatchGroupId))`.
  2. Locks source message row `FOR UPDATE`, asserts `status = 'failed'`, and ensures no child row exists for `parent_message_id = source.id`.
  3. Checks `communication_manual_retries` actor rate (`< 10` in last 60s), group count (`< 3`), and group cooldown (`>= 60s` since `MAX(created_at)`).
  4. Rechecks live Routing Matrix (`resolveEffectiveRouting`) inside the transaction before inserting child message.
  5. Inserts child row in `communication_messages`, inserts reservation row in `communication_manual_retries` (guarded by `UNIQUE (dispatch_group_id, retry_sequence)` where `retry_sequence BETWEEN 1 AND 3`, `UNIQUE (source_message_id)`, and `CHECK (LENGTH(REGEXP_REPLACE(reason, '\s+', '', 'g')) >= 10)`), appends status event, and writes immutable `audit_logs` entry.
  6. **Rollback behavior:** Any validation failure, limit breach, concurrent lock conflict, or DB constraint error triggers `ROLLBACK`, leaving zero child messages, zero reservations, and the original failed message completely unmodified.

---

## 3. Rollback Strategy

Migration `086` is additive and isolated to Communication Center tables plus two additive constraints/indexes on `cities` and `domain_outbox_events`. If rollback is ever required in DB-DEV prior to cutover:
1. Drop Communication Center tables in reverse dependency order (`otp_challenges`, `communication_conversation_messages`, `communication_conversations`, `communication_status_events`, `communication_manual_retries`, `communication_messages`, `communication_preferences`, `communication_templates`, `communication_security_state`, `communication_routing_rules`, `communication_message_types`).
2. Drop trigger function `public.prevent_approved_comm_template_mutation()`.
3. Optionally drop `uq_cities_id_business_unit` and `domain_outbox_events` lease columns/indexes if reverting to pre-086 state.
4. Remove the `086` row from `meta.schema_migrations` in DB-DEV only if re-running from scratch.
