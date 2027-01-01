-- CWP MCP Batch Approval Gateway, Consolidated Push Outbox & Reminders
-- Migration 126 (strictly additive, idempotent; migrations 000–125 remain frozen).
-- Adds:
--   1. MCP idempotency & lifecycle metadata on public.ai_action_batches
--   2. Source batch linkage on public.ai_operation_requests (prevents orphaned/double-counted items)
--   3. Dedicated consolidated batch push dispatch outbox (ai_owner_batch_push_dispatches)
--   4. Dedicated rate-limited batch push reminders table (ai_owner_batch_push_reminders)

-- 1. Extend ai_action_batches with MCP idempotency, source, purpose & rejection tracking
ALTER TABLE public.ai_action_batches
  ADD COLUMN IF NOT EXISTS external_request_id UUID,
  ADD COLUMN IF NOT EXISTS request_digest CHAR(64),
  ADD COLUMN IF NOT EXISTS source VARCHAR(16) NOT NULL DEFAULT 'admin',
  ADD COLUMN IF NOT EXISTS purpose VARCHAR(240),
  ADD COLUMN IF NOT EXISTS rejection_reason VARCHAR(300),
  ADD COLUMN IF NOT EXISTS rejected_at TIMESTAMPTZ;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'ai_action_batches_source_chk'
      AND conrelid = 'public.ai_action_batches'::regclass
  ) THEN
    ALTER TABLE public.ai_action_batches
      ADD CONSTRAINT ai_action_batches_source_chk
      CHECK (source IN ('admin', 'mcp'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'ai_action_batches_request_digest_chk'
      AND conrelid = 'public.ai_action_batches'::regclass
  ) THEN
    ALTER TABLE public.ai_action_batches
      ADD CONSTRAINT ai_action_batches_request_digest_chk
      CHECK (request_digest IS NULL OR request_digest ~ '^[a-f0-9]{64}$');
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'ai_action_batches_status_check'
      AND conrelid = 'public.ai_action_batches'::regclass
  ) THEN
    ALTER TABLE public.ai_action_batches DROP CONSTRAINT ai_action_batches_status_check;
  END IF;

  ALTER TABLE public.ai_action_batches
    ADD CONSTRAINT ai_action_batches_status_check
    CHECK (status IN ('pending_approval', 'approved', 'executing', 'completed', 'partial', 'failed', 'cancelled', 'expired', 'rejected', 'blocked'));
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_ai_action_batches_agent_ext_req
  ON public.ai_action_batches(agent_id, external_request_id)
  WHERE external_request_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_ai_action_batches_agent_unit_status
  ON public.ai_action_batches(owner_id, agent_id, business_unit_id, status, expires_at);

-- 2. Link MCP-prepared batch operations back to their originating batch
ALTER TABLE public.ai_operation_requests
  ADD COLUMN IF NOT EXISTS batch_source_id UUID REFERENCES public.ai_action_batches(id) ON DELETE RESTRICT;

CREATE INDEX IF NOT EXISTS idx_ai_operation_requests_batch_source
  ON public.ai_operation_requests(batch_source_id)
  WHERE batch_source_id IS NOT NULL;

-- 3. Consolidated batch approval push notification outbox (one logical push per batch per device)
CREATE TABLE IF NOT EXISTS public.ai_owner_batch_push_dispatches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id UUID NOT NULL REFERENCES public.ai_action_batches(id) ON DELETE RESTRICT,
  owner_id UUID NOT NULL REFERENCES public.admin_users(id) ON DELETE RESTRICT,
  agent_id UUID REFERENCES public.ai_agent_connections(id) ON DELETE RESTRICT,
  device_id UUID NOT NULL REFERENCES public.ai_owner_approval_devices(id) ON DELETE RESTRICT,
  status VARCHAR(24) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'claimed', 'sent', 'failed', 'expired', 'cancelled')),
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0 AND attempt_count <= 5),
  error_code VARCHAR(64),
  last_error VARCHAR(300),
  last_http_status INTEGER,
  claim_token UUID,
  claimed_at TIMESTAMPTZ,
  claimed_by VARCHAR(120),
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  sent_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT ai_owner_batch_push_dispatch_dedupe UNIQUE (batch_id, device_id),
  CONSTRAINT ai_owner_batch_push_dispatch_expiry_chk CHECK (expires_at > created_at)
);

CREATE INDEX IF NOT EXISTS idx_ai_owner_batch_push_dispatches_claimable
  ON public.ai_owner_batch_push_dispatches(status, next_attempt_at, expires_at)
  WHERE status IN ('pending', 'failed', 'claimed');

CREATE INDEX IF NOT EXISTS idx_ai_owner_batch_push_dispatches_owner_rate
  ON public.ai_owner_batch_push_dispatches(owner_id, created_at DESC);

-- 4. Bounded, cooldown-gated batch approval push reminders
CREATE TABLE IF NOT EXISTS public.ai_owner_batch_push_reminders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id UUID NOT NULL REFERENCES public.ai_action_batches(id) ON DELETE RESTRICT,
  owner_id UUID NOT NULL REFERENCES public.admin_users(id) ON DELETE RESTRICT,
  device_id UUID NOT NULL REFERENCES public.ai_owner_approval_devices(id) ON DELETE RESTRICT,
  reminder_number INTEGER NOT NULL CHECK (reminder_number >= 1 AND reminder_number <= 10),
  idempotency_key VARCHAR(120),
  status VARCHAR(32) NOT NULL DEFAULT 'queued' CHECK (
    status IN ('queued', 'sending', 'provider_accepted', 'failed', 'expired', 'cancelled')
  ),
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0 AND attempt_count <= 5),
  http_status INTEGER,
  error_code VARCHAR(64),
  error_message VARCHAR(300),
  provider_accepted_at TIMESTAMPTZ,
  claim_token UUID,
  claimed_at TIMESTAMPTZ,
  claimed_by VARCHAR(120),
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT ai_owner_batch_push_reminders_unique_seq UNIQUE (batch_id, device_id, reminder_number),
  CONSTRAINT ai_owner_batch_push_reminders_expiry_chk CHECK (expires_at > created_at)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_ai_owner_batch_push_reminders_idempotency
  ON public.ai_owner_batch_push_reminders(owner_id, batch_id, device_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_ai_owner_batch_push_reminders_claimable
  ON public.ai_owner_batch_push_reminders(status, next_attempt_at, expires_at)
  WHERE status IN ('queued', 'sending', 'failed');

CREATE INDEX IF NOT EXISTS idx_ai_owner_batch_push_reminders_batch_latest
  ON public.ai_owner_batch_push_reminders(batch_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_ai_owner_batch_push_reminders_owner_rate
  ON public.ai_owner_batch_push_reminders(owner_id, created_at DESC);
