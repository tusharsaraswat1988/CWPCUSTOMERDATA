-- CWP MCP Owner Push Notification Lifecycle, Diagnostics & Dedicated Test Deliveries
-- Migration 123 (strictly additive, idempotent; migrations 121 and 122 remain frozen).
-- Adds:
--   1. Subscription lifecycle & delivery diagnostics metadata on ai_owner_approval_devices
--   2. Structured error_code on ai_owner_push_dispatches
--   3. Owner-only test notification ledger ai_owner_push_tests (zero business mutation)

-- 1. Device subscription lifecycle & test status metadata
ALTER TABLE public.ai_owner_approval_devices
  ADD COLUMN IF NOT EXISTS vapid_key_fingerprint VARCHAR(32),
  ADD COLUMN IF NOT EXISTS subscription_expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS browser_platform VARCHAR(120),
  ADD COLUMN IF NOT EXISTS last_http_status INTEGER,
  ADD COLUMN IF NOT EXISTS last_error_code VARCHAR(64),
  ADD COLUMN IF NOT EXISTS last_test_id UUID,
  ADD COLUMN IF NOT EXISTS last_test_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS last_test_status VARCHAR(32),
  ADD COLUMN IF NOT EXISTS last_acknowledged_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS replaces_device_id UUID REFERENCES public.ai_owner_approval_devices(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS replaced_by_device_id UUID REFERENCES public.ai_owner_approval_devices(id) ON DELETE SET NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'ai_owner_approval_devices_last_test_status_chk'
      AND conrelid = 'public.ai_owner_approval_devices'::regclass
  ) THEN
    ALTER TABLE public.ai_owner_approval_devices
      ADD CONSTRAINT ai_owner_approval_devices_last_test_status_chk
      CHECK (last_test_status IS NULL OR last_test_status IN ('queued', 'sending', 'provider_accepted', 'acknowledged', 'failed', 'expired', 'cancelled'));
  END IF;
END $$;

-- 2. Classified error code on durable approval push dispatches
ALTER TABLE public.ai_owner_push_dispatches
  ADD COLUMN IF NOT EXISTS error_code VARCHAR(64);

-- 3. Dedicated owner-only test notification delivery & acknowledgment table
CREATE TABLE IF NOT EXISTS public.ai_owner_push_tests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL REFERENCES public.admin_users(id) ON DELETE RESTRICT,
  device_id UUID NOT NULL REFERENCES public.ai_owner_approval_devices(id) ON DELETE RESTRICT,
  status VARCHAR(32) NOT NULL DEFAULT 'queued' CHECK (
    status IN ('queued', 'sending', 'provider_accepted', 'acknowledged', 'failed', 'expired', 'cancelled')
  ),
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0 AND attempt_count <= 5),
  http_status INTEGER,
  error_code VARCHAR(64),
  error_message VARCHAR(300),
  provider_accepted_at TIMESTAMPTZ,
  acknowledged_at TIMESTAMPTZ,
  acknowledgment_method VARCHAR(32) CHECK (
    acknowledgment_method IS NULL OR acknowledgment_method IN ('notification_open', 'owner_confirmed')
  ),
  claim_token UUID,
  claimed_at TIMESTAMPTZ,
  claimed_by VARCHAR(120),
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT ai_owner_push_tests_expiry_chk CHECK (expires_at > created_at)
);

CREATE INDEX IF NOT EXISTS idx_ai_owner_push_tests_claimable
  ON public.ai_owner_push_tests(status, next_attempt_at, expires_at)
  WHERE status IN ('queued', 'sending', 'failed');

CREATE INDEX IF NOT EXISTS idx_ai_owner_push_tests_owner_rate
  ON public.ai_owner_push_tests(owner_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_ai_owner_push_tests_device_latest
  ON public.ai_owner_push_tests(device_id, created_at DESC);
