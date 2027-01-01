-- CWP MCP Owner Security, Trusted Sessions, Owner Push Approvals & Batch Approvals
-- Migration 121 (strictly additive, idempotent; never modifies frozen migrations 000..120).
-- All new execution capabilities remain disabled by default behind server-controlled feature flags.

-- ---------------------------------------------------------------------------
-- 1. P0 Metadata on existing security policy & operation requests
-- ---------------------------------------------------------------------------
ALTER TABLE public.ai_owner_security_policy
  ADD COLUMN IF NOT EXISTS policy_version VARCHAR(64) NOT NULL DEFAULT 'cwp-risk-policy-v1',
  ADD COLUMN IF NOT EXISTS last_lockdown_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS last_lockdown_by UUID REFERENCES public.admin_users(id) ON DELETE RESTRICT;

ALTER TABLE public.ai_operation_requests
  ADD COLUMN IF NOT EXISTS risk_tier VARCHAR(4),
  ADD COLUMN IF NOT EXISTS policy_version VARCHAR(64),
  ADD COLUMN IF NOT EXISTS authorization_mode VARCHAR(32);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'ai_operation_requests_risk_tier_chk'
      AND conrelid = 'public.ai_operation_requests'::regclass
  ) THEN
    ALTER TABLE public.ai_operation_requests
      ADD CONSTRAINT ai_operation_requests_risk_tier_chk
      CHECK (risk_tier IS NULL OR risk_tier IN ('R0', 'R1', 'R2', 'R3', 'R4'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'ai_operation_requests_auth_mode_chk'
      AND conrelid = 'public.ai_operation_requests'::regclass
  ) THEN
    ALTER TABLE public.ai_operation_requests
      ADD CONSTRAINT ai_operation_requests_auth_mode_chk
      CHECK (authorization_mode IS NULL OR authorization_mode IN ('read_only', 'passkey_approval', 'trusted_session', 'batch_approval', 'denied'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_ai_owner_security_events_owner_kind
  ON public.ai_owner_security_events(owner_id, event_kind, recorded_at DESC);

-- ---------------------------------------------------------------------------
-- 2. P1 — Persistent Trusted Sessions & Operation Usage Ledger
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ai_trusted_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL REFERENCES public.admin_users(id) ON DELETE RESTRICT,
  agent_id UUID NOT NULL REFERENCES public.ai_agent_connections(id) ON DELETE RESTRICT,
  oauth_grant_id UUID REFERENCES public.ai_oauth_grants(id) ON DELETE RESTRICT,
  business_unit_id UUID NOT NULL REFERENCES public.business_units(id) ON DELETE RESTRICT,
  credential_id TEXT NOT NULL REFERENCES public.ai_owner_credentials(credential_id) ON DELETE RESTRICT,
  activation_challenge_hash CHAR(64) NOT NULL UNIQUE REFERENCES public.ai_owner_setup_challenges(challenge_hash) ON DELETE RESTRICT,
  activation_session_hash CHAR(64) NOT NULL CHECK (activation_session_hash ~ '^[a-f0-9]{64}$'),
  security_epoch BIGINT NOT NULL CHECK (security_epoch >= 0),
  policy_version VARCHAR(64) NOT NULL,
  allowed_scopes JSONB NOT NULL DEFAULT '["crm.customers.update","crm.leads.update"]'::jsonb CHECK (jsonb_typeof(allowed_scopes) = 'array'),
  activated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  max_operations INTEGER NOT NULL DEFAULT 5 CHECK (max_operations >= 1 AND max_operations <= 5),
  consumed_operations INTEGER NOT NULL DEFAULT 0 CHECK (consumed_operations >= 0 AND consumed_operations <= max_operations),
  revoked_at TIMESTAMPTZ,
  revoked_reason VARCHAR(160),
  CONSTRAINT ai_trusted_sessions_ttl_chk CHECK (
    expires_at > activated_at AND expires_at <= activated_at + INTERVAL '10 minutes'
  )
);

CREATE INDEX IF NOT EXISTS idx_ai_trusted_sessions_active
  ON public.ai_trusted_sessions(owner_id, agent_id, business_unit_id, security_epoch)
  WHERE revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS public.ai_trusted_session_usage (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  trusted_session_id UUID NOT NULL REFERENCES public.ai_trusted_sessions(id) ON DELETE RESTRICT,
  operation_id UUID NOT NULL UNIQUE REFERENCES public.ai_operation_requests(id) ON DELETE RESTRICT,
  capability_key VARCHAR(120) NOT NULL,
  action_digest CHAR(64) NOT NULL CHECK (action_digest ~ '^[a-f0-9]{64}$'),
  business_unit_id UUID NOT NULL REFERENCES public.business_units(id) ON DELETE RESTRICT,
  sequence_number INTEGER NOT NULL CHECK (sequence_number >= 1 AND sequence_number <= 5),
  consumed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT ai_trusted_session_usage_seq_unique UNIQUE (trusted_session_id, sequence_number)
);

CREATE INDEX IF NOT EXISTS idx_ai_trusted_session_usage_session
  ON public.ai_trusted_session_usage(trusted_session_id, consumed_at DESC);

DROP TRIGGER IF EXISTS ai_trusted_session_usage_append_only ON public.ai_trusted_session_usage;
CREATE TRIGGER ai_trusted_session_usage_append_only
  BEFORE UPDATE OR DELETE ON public.ai_trusted_session_usage
  FOR EACH ROW EXECUTE FUNCTION public.cwp_ai_prevent_history_mutation();

-- ---------------------------------------------------------------------------
-- 3. P2 — Owner-Specific Push Approval Devices & Transactional Dispatch Outbox
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ai_owner_approval_devices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL REFERENCES public.admin_users(id) ON DELETE RESTRICT,
  endpoint TEXT NOT NULL UNIQUE,
  endpoint_host VARCHAR(255) NOT NULL,
  p256dh TEXT NOT NULL,
  auth_secret TEXT NOT NULL,
  device_label VARCHAR(120) NOT NULL DEFAULT 'Owner Device',
  user_agent VARCHAR(500) NOT NULL DEFAULT '',
  credential_id TEXT REFERENCES public.ai_owner_credentials(credential_id) ON DELETE RESTRICT,
  registration_verified BOOLEAN NOT NULL DEFAULT FALSE,
  verification_method VARCHAR(32) NOT NULL DEFAULT 'session' CHECK (verification_method IN ('session', 'passkey')),
  registered_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_used_at TIMESTAMPTZ,
  last_success_at TIMESTAMPTZ,
  last_error VARCHAR(300),
  revoked_at TIMESTAMPTZ,
  revoked_reason VARCHAR(160)
);

CREATE INDEX IF NOT EXISTS idx_ai_owner_approval_devices_active
  ON public.ai_owner_approval_devices(owner_id)
  WHERE revoked_at IS NULL AND registration_verified = TRUE;

CREATE TABLE IF NOT EXISTS public.ai_owner_push_dispatches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  operation_id UUID NOT NULL REFERENCES public.ai_operation_requests(id) ON DELETE RESTRICT,
  owner_id UUID NOT NULL REFERENCES public.admin_users(id) ON DELETE RESTRICT,
  device_id UUID NOT NULL REFERENCES public.ai_owner_approval_devices(id) ON DELETE RESTRICT,
  status VARCHAR(24) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'failed', 'expired', 'cancelled')),
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0 AND attempt_count <= 5),
  last_error VARCHAR(300),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  sent_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT ai_owner_push_dispatch_dedupe UNIQUE (operation_id, device_id),
  CONSTRAINT ai_owner_push_dispatch_expiry_chk CHECK (expires_at > created_at)
);

CREATE INDEX IF NOT EXISTS idx_ai_owner_push_dispatches_pending
  ON public.ai_owner_push_dispatches(status, expires_at)
  WHERE status IN ('pending', 'failed');

-- ---------------------------------------------------------------------------
-- 4. P3 — Immutable Batch Approval Proposals & Manifest Items
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ai_action_batches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL REFERENCES public.admin_users(id) ON DELETE RESTRICT,
  agent_id UUID NOT NULL REFERENCES public.ai_agent_connections(id) ON DELETE RESTRICT,
  business_unit_id UUID NOT NULL REFERENCES public.business_units(id) ON DELETE RESTRICT,
  parent_batch_id UUID REFERENCES public.ai_action_batches(id) ON DELETE RESTRICT,
  execution_mode VARCHAR(16) NOT NULL DEFAULT 'atomic' CHECK (execution_mode IN ('atomic', 'per_item')),
  effective_risk_tier VARCHAR(4) NOT NULL CHECK (effective_risk_tier IN ('R1', 'R2', 'R3')),
  policy_version VARCHAR(64) NOT NULL,
  batch_digest CHAR(64) NOT NULL CHECK (batch_digest ~ '^[a-f0-9]{64}$'),
  item_count INTEGER NOT NULL CHECK (item_count >= 1 AND item_count <= 10),
  status VARCHAR(24) NOT NULL DEFAULT 'pending_approval' CHECK (
    status IN ('pending_approval', 'approved', 'executing', 'completed', 'partial', 'failed', 'cancelled', 'expired')
  ),
  security_epoch BIGINT NOT NULL CHECK (security_epoch >= 0),
  approval_challenge_hash CHAR(64) REFERENCES public.ai_owner_setup_challenges(challenge_hash) ON DELETE RESTRICT,
  approval_credential_id TEXT REFERENCES public.ai_owner_credentials(credential_id) ON DELETE RESTRICT,
  approved_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ NOT NULL,
  finished_at TIMESTAMPTZ,
  receipt JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT ai_action_batches_expiry_chk CHECK (expires_at > created_at)
);

CREATE INDEX IF NOT EXISTS idx_ai_action_batches_owner_status
  ON public.ai_action_batches(owner_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS public.ai_action_batch_items (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  batch_id UUID NOT NULL REFERENCES public.ai_action_batches(id) ON DELETE RESTRICT,
  sequence_number INTEGER NOT NULL CHECK (sequence_number >= 1 AND sequence_number <= 10),
  operation_id UUID NOT NULL REFERENCES public.ai_operation_requests(id) ON DELETE RESTRICT,
  capability_key VARCHAR(120) NOT NULL,
  action_digest CHAR(64) NOT NULL CHECK (action_digest ~ '^[a-f0-9]{64}$'),
  risk_tier VARCHAR(4) NOT NULL CHECK (risk_tier IN ('R1', 'R2', 'R3')),
  item_status VARCHAR(24) NOT NULL DEFAULT 'pending' CHECK (item_status IN ('pending', 'completed', 'failed', 'skipped')),
  receipt JSONB,
  error_message VARCHAR(300),
  executed_at TIMESTAMPTZ,
  CONSTRAINT ai_action_batch_items_seq_unique UNIQUE (batch_id, sequence_number),
  CONSTRAINT ai_action_batch_items_op_unique UNIQUE (batch_id, operation_id)
);

CREATE INDEX IF NOT EXISTS idx_ai_action_batch_items_batch
  ON public.ai_action_batch_items(batch_id, sequence_number);
