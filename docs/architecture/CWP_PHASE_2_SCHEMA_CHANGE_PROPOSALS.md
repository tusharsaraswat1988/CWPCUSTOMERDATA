# CWP Phase 2 — Schema Change Proposals (Local Files Drafted — Not Executed)

**Constraint:** Zero DDL or DML has been executed. Local schema-only migrations have been drafted in [`migrations/050_phase2_platform_foundation.sql`](file:///d:/cwp%20customer%20data%20app/migrations/050_phase2_platform_foundation.sql) and [`migrations/051_phase2_crm_and_constraints.sql`](file:///d:/cwp%20customer%20data%20app/migrations/051_phase2_crm_and_constraints.sql), and separate unapproved data/archival scripts are staged in `migrations/proposals/` (never auto-run by `migrate.js`). All execution remains blocked until Phase 1C (`049`) + explicit owner DDL authorization.

---

## 1. Production Compatibility Baseline

- Production (`neondb`, PG 18.7) already has dormant `cities` and `zones` tables (untracked in Git `001–048`) and `business_units` + `user_business_unit_access` from `042`.
- Therefore, all Phase 2 DDL proposals MUST use `CREATE TABLE IF NOT EXISTS`, `ADD COLUMN IF NOT EXISTS`, and inspect existing dormant `cities`/`zones` columns before altering them.

---

## 2. Schema-Only Proposal A — Platform, Org, Security & Observability (`050a_phase2_platform_foundation.sql`)

1. **Organization & Geography (`Package B`):**
   - `public.cities`: `id UUID PK`, `business_unit_id UUID NOT NULL REFERENCES business_units(id)`, `code VARCHAR(20) UNIQUE`, `name VARCHAR(80) NOT NULL`, `state_name VARCHAR(80)`, `state_code CHAR(2)`, `is_active BOOLEAN DEFAULT TRUE`, `created_at`, `updated_at`.
   - `public.zones`: `id UUID PK`, `city_id UUID NOT NULL REFERENCES cities(id)`, `code VARCHAR(30)`, `name VARCHAR(100) NOT NULL`, `is_active BOOLEAN DEFAULT TRUE`, `UNIQUE (city_id, code)`.
   - `public.user_city_access`: `id UUID PK`, `admin_user_id UUID NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE`, `city_id UUID NOT NULL REFERENCES cities(id) ON DELETE CASCADE`, `is_active BOOLEAN DEFAULT TRUE`, `UNIQUE (admin_user_id, city_id)`.
   - `public.user_zone_access`: `id UUID PK`, `admin_user_id UUID NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE`, `zone_id UUID NOT NULL REFERENCES zones(id) ON DELETE CASCADE`, `is_active BOOLEAN DEFAULT TRUE`, `UNIQUE (admin_user_id, zone_id)`.
   - Nullable additive `city_id` / `zone_id` / `business_unit_id` columns on `customers`, `service_locations`, `staff`, `routes`, `service_jobs`, `dcc_daily_jobs` (nullable first; `NOT NULL` only after backfill).
2. **Persistent Rate Limiting (`S-13`, `Package E`):**
   - `public.auth_rate_limits`:
     - `bucket_key VARCHAR(200) PRIMARY KEY` (e.g., `ip_acct:1.2.3.4:admin`, `ip:1.2.3.4`, `acct:admin`, `vol:1.2.3.4`, `captcha:<uuid>`, `captcha_gen:1.2.3.4`)
     - `bucket_type VARCHAR(30) NOT NULL`
     - `attempt_count INTEGER NOT NULL DEFAULT 0`
     - `first_fail_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP`
     - `window_start TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP`
     - `locked_until TIMESTAMPTZ NULL`
     - `recently_locked BOOLEAN NOT NULL DEFAULT FALSE`
     - `expires_at TIMESTAMPTZ NOT NULL`
     - `metadata JSONB NULL`
     - `updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP`
     - Index: `idx_auth_rate_limits_expires ON public.auth_rate_limits (expires_at)`.
3. **Observability (`OBS-01..04`, `Package F`):**
   - `public.job_execution_logs`:
     - `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`
     - `job_name VARCHAR(80) NOT NULL`
     - `correlation_id VARCHAR(64) NULL`
     - `status VARCHAR(20) NOT NULL CHECK (status IN ('running', 'succeeded', 'failed', 'skipped'))`
     - `started_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP`
     - `finished_at TIMESTAMPTZ NULL`
     - `duration_ms INTEGER NULL`
     - `records_processed INTEGER NOT NULL DEFAULT 0`
     - `error_summary TEXT NULL`
     - `metadata JSONB NULL`
     - Index: `idx_job_exec_logs_name_started ON public.job_execution_logs (job_name, started_at DESC)`.
4. **Outbox & Idempotency (`Package G`):**
   - `public.idempotency_keys`: `id UUID PK`, `scope VARCHAR(80) NOT NULL`, `idempotency_key VARCHAR(160) NOT NULL`, `request_hash CHAR(64) NOT NULL`, `status VARCHAR(20) NOT NULL CHECK (status IN ('in_progress', 'completed', 'failed'))`, `response_status INTEGER NULL`, `response_body JSONB NULL`, `expires_at TIMESTAMPTZ NOT NULL`, `created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP`, `UNIQUE (scope, idempotency_key)`.
   - `public.domain_outbox_events`: `id UUID PK`, `aggregate_type VARCHAR(60) NOT NULL`, `aggregate_id UUID NOT NULL`, `event_type VARCHAR(100) NOT NULL`, `business_unit_id UUID NULL`, `city_id UUID NULL`, `correlation_id VARCHAR(64) NULL`, `idempotency_key VARCHAR(160) NULL`, `payload JSONB NOT NULL`, `status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'dispatched', 'failed', 'dead_letter'))`, `retry_count INTEGER NOT NULL DEFAULT 0`, `next_retry_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP`, `last_error TEXT NULL`, `created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP`, `dispatched_at TIMESTAMPTZ NULL`.

---

## 3. Schema-Only Proposal B — CRM Separation & Constraint Parity (`050b_phase2_crm_and_constraints.sql`)

1. **Separated `public.leads` Table (`DOM-A-01`, `DOM-A-02`):**
   - `id UUID PK`, `lead_code VARCHAR(32) UNIQUE`, `business_unit_id UUID NULL`, `city_id UUID NULL`, `zone_id UUID NULL`, `name VARCHAR(150) NOT NULL`, `phone VARCHAR(15) NULL`, `email VARCHAR(150) NULL`, `lead_stage VARCHAR(40) NOT NULL DEFAULT 'new'`, `lead_source VARCHAR(60) NULL`, `interested_service VARCHAR(100) NULL`, `notes TEXT NULL`, `lead_notes JSONB NULL`, `converted_customer_id UUID NULL REFERENCES customers(id)`, `converted_at TIMESTAMPTZ NULL`, `converted_by VARCHAR(100) NULL`, `conversion_idempotency_key VARCHAR(160) NULL UNIQUE`, `created_at`, `updated_at`, `deleted_at`.
2. **Customer Merge Provenance (`DOM-A-02`):**
   - `customers.merged_into_customer_id UUID NULL REFERENCES customers(id)`, `customers.merged_at TIMESTAMPTZ NULL`, `customers.merged_by VARCHAR(100) NULL`.
3. **Missing `001` Constraint Parity (`R-09`):**
   - Reconcile any missing FK/CHECK constraints on upgraded `033` production tables only after `NOT VALID` validation + `VALIDATE CONSTRAINT` pass on production data.

---

## 4. Separate Data-Changing / Archival Proposals (NOT Bundled with Schema DDL)

1. **Approved `VNS-HQ` Backfill (Pending Execution Authorization):**
   - `UPDATE public.bookings SET business_unit_id = (SELECT id FROM public.business_units WHERE code = 'VNS-HQ') WHERE business_unit_id IS NULL;` (`49` rows).
2. **Two Financial Discrepancies (Pending Owner Decision 2):**
   - `0f1fa1c3-5ce5-42bc-be42-ca6397527580` (`due_amount` `1900.00 -> 0.00`) and `1b38c473-e517-4db9-a7a0-460a1f315234` (`due_amount` `0.00 -> 1600.00`) with `audit_logs` before-images.
3. **`051a_drop_display_pin.sql` (Pending `OPS-P1C-PIN` & `staffAuthRepo.js` cleanup):**
   - `ALTER TABLE public.staff_auth DROP COLUMN IF EXISTS display_pin;`
4. **`051b_archive_legacy_subscriptions.sql` (Pending `OBS-Q1-LEG` & JS caller removal):**
   - Rename `subscriptions` -> `legacy_subscriptions` and `subscription_vehicles` -> `legacy_subscription_vehicles` (never `DROP` without owner sign-off).
