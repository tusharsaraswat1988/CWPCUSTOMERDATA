-- CWP MCP Owner Approval Push Reminders & Recovery
-- Migration 125 (strictly additive, idempotent; migrations 121–124 remain frozen).
-- Preserves UNIQUE(operation_id, device_id) on ai_owner_push_dispatches for original
-- proposal dispatch deduplication while supporting bounded, cooldown-gated,
-- idempotent owner-requested reminder notifications.

CREATE TABLE IF NOT EXISTS public.ai_owner_push_reminders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  operation_id UUID NOT NULL REFERENCES public.ai_operation_requests(id) ON DELETE RESTRICT,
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
  CONSTRAINT ai_owner_push_reminders_unique_seq UNIQUE (operation_id, device_id, reminder_number),
  CONSTRAINT ai_owner_push_reminders_expiry_chk CHECK (expires_at > created_at)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_ai_owner_push_reminders_idempotency
  ON public.ai_owner_push_reminders(owner_id, operation_id, device_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_ai_owner_push_reminders_claimable
  ON public.ai_owner_push_reminders(status, next_attempt_at, expires_at)
  WHERE status IN ('queued', 'sending', 'failed');

CREATE INDEX IF NOT EXISTS idx_ai_owner_push_reminders_op_latest
  ON public.ai_owner_push_reminders(operation_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_ai_owner_push_reminders_owner_rate
  ON public.ai_owner_push_reminders(owner_id, created_at DESC);
