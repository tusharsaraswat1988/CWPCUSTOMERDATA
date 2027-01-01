-- CWP MCP P0–P6 Independent Security Closure Remediation
-- Migration 122 (strictly additive, idempotent; migration 121 remains frozen).
-- Adds:
--   1. Durable single-use execution claims & recovery flag on ai_action_batches
--   2. Durable lease-based push dispatch claims, backoff scheduling, and attempt ledger
--   3. Enrollment challenge linkage on ai_owner_approval_devices (passkey-bound enrollment)

-- 1. Batch execution claim & interrupted-execution recovery columns
ALTER TABLE public.ai_action_batches
  ADD COLUMN IF NOT EXISTS claim_token UUID,
  ADD COLUMN IF NOT EXISTS claimed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS claimed_by VARCHAR(120),
  ADD COLUMN IF NOT EXISTS recovery_needed BOOLEAN NOT NULL DEFAULT FALSE;

CREATE INDEX IF NOT EXISTS idx_ai_action_batches_executing
  ON public.ai_action_batches(status, claimed_at)
  WHERE status = 'executing';

-- 2. Durable owner push dispatch worker leasing, backoff & rate limiting
ALTER TABLE public.ai_owner_push_dispatches
  ADD COLUMN IF NOT EXISTS claim_token UUID,
  ADD COLUMN IF NOT EXISTS claimed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS claimed_by VARCHAR(120),
  ADD COLUMN IF NOT EXISTS next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS agent_id UUID REFERENCES public.ai_agent_connections(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS last_http_status INTEGER;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'ai_owner_push_dispatches_status_check'
      AND conrelid = 'public.ai_owner_push_dispatches'::regclass
  ) THEN
    ALTER TABLE public.ai_owner_push_dispatches DROP CONSTRAINT ai_owner_push_dispatches_status_check;
  END IF;
  ALTER TABLE public.ai_owner_push_dispatches
    ADD CONSTRAINT ai_owner_push_dispatches_status_check
    CHECK (status IN ('pending', 'claimed', 'sent', 'failed', 'expired', 'cancelled'));
END $$;

CREATE INDEX IF NOT EXISTS idx_ai_owner_push_dispatches_claimable
  ON public.ai_owner_push_dispatches(status, next_attempt_at, expires_at)
  WHERE status IN ('pending', 'failed', 'claimed');

CREATE INDEX IF NOT EXISTS idx_ai_owner_push_dispatches_owner_rate
  ON public.ai_owner_push_dispatches(owner_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_ai_owner_push_dispatches_agent_rate
  ON public.ai_owner_push_dispatches(agent_id, created_at DESC)
  WHERE agent_id IS NOT NULL;

-- Append-only delivery-attempt history table
CREATE TABLE IF NOT EXISTS public.ai_owner_push_attempts (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  dispatch_id UUID NOT NULL REFERENCES public.ai_owner_push_dispatches(id) ON DELETE RESTRICT,
  attempt_number INTEGER NOT NULL CHECK (attempt_number >= 1 AND attempt_number <= 10),
  worker_id VARCHAR(120) NOT NULL,
  outcome VARCHAR(24) NOT NULL CHECK (outcome IN ('sent', 'failed', 'cancelled', 'expired')),
  http_status INTEGER,
  error_message VARCHAR(300),
  attempted_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ai_owner_push_attempts_dispatch
  ON public.ai_owner_push_attempts(dispatch_id, attempted_at DESC);

DROP TRIGGER IF EXISTS ai_owner_push_attempts_append_only ON public.ai_owner_push_attempts;
CREATE TRIGGER ai_owner_push_attempts_append_only
  BEFORE UPDATE OR DELETE ON public.ai_owner_push_attempts
  FOR EACH ROW EXECUTE FUNCTION public.cwp_ai_prevent_history_mutation();

-- 3. Passkey-bound device enrollment challenge reference
ALTER TABLE public.ai_owner_approval_devices
  ADD COLUMN IF NOT EXISTS enrollment_challenge_hash CHAR(64)
    REFERENCES public.ai_owner_setup_challenges(challenge_hash) ON DELETE RESTRICT;
