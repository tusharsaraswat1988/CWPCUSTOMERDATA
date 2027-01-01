-- =========================================================================
-- Migration 129: CWP Advanced Admin Security Shield v1.0 — Step-Up, Lockdown & Audit
-- Additive & idempotent schema evolution (reproducible from blank DB).
-- Preserves all migrations 000..128 and existing operational data.
-- =========================================================================

-- 1. Transaction-bound step-up authorizations
CREATE TABLE IF NOT EXISTS public.admin_step_up_authorizations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash CHAR(64) NOT NULL UNIQUE,
  admin_id UUID NOT NULL REFERENCES public.admin_users(id) ON DELETE CASCADE,
  session_hash CHAR(64) NOT NULL,
  action_key VARCHAR(80) NOT NULL,
  target_resource_id VARCHAR(128),
  payload_digest CHAR(64) NOT NULL,
  single_use BOOLEAN NOT NULL DEFAULT TRUE,
  verification_method VARCHAR(32) NOT NULL CHECK (verification_method IN ('passkey', 'totp', 'password_reauth')),
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_admin_step_up_active
  ON public.admin_step_up_authorizations (admin_id, session_hash, action_key, expires_at)
  WHERE consumed_at IS NULL;

-- 2. Restart-persistent singleton platform emergency lockdown state
CREATE TABLE IF NOT EXISTS public.platform_security_state (
  singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
  lockdown_active BOOLEAN NOT NULL DEFAULT FALSE,
  lockdown_reason TEXT,
  locked_by_admin_id UUID REFERENCES public.admin_users(id) ON DELETE SET NULL,
  locked_at TIMESTAMPTZ,
  security_epoch BIGINT NOT NULL DEFAULT 1,
  recovery_nonce_hash CHAR(64),
  recovered_at TIMESTAMPTZ,
  recovered_by_admin_id UUID REFERENCES public.admin_users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.platform_security_state (singleton)
VALUES (TRUE)
ON CONFLICT (singleton) DO NOTHING;

-- 3. Extend public.admin_security_events for 365-day structured audit logging
ALTER TABLE public.admin_security_events
  ADD COLUMN IF NOT EXISTS actor_admin_id UUID,
  ADD COLUMN IF NOT EXISTS severity VARCHAR(16) NOT NULL DEFAULT 'info',
  ADD COLUMN IF NOT EXISTS correlation_id VARCHAR(64),
  ADD COLUMN IF NOT EXISTS ip_masked VARCHAR(64),
  ADD COLUMN IF NOT EXISTS approximate_location VARCHAR(120),
  ADD COLUMN IF NOT EXISTS metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS retention_until TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '365 days');

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.admin_security_events'::regclass
      AND conname = 'chk_admin_security_events_severity'
  ) THEN
    ALTER TABLE public.admin_security_events
      ADD CONSTRAINT chk_admin_security_events_severity
      CHECK (severity IN ('info', 'warning', 'high', 'critical'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_admin_sec_events_type_created
  ON public.admin_security_events (event_type, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_admin_sec_events_severity_created
  ON public.admin_security_events (severity, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_admin_sec_events_retention
  ON public.admin_security_events (retention_until);

-- 4. Security notification deduplication & delivery audit log
CREATE TABLE IF NOT EXISTS public.admin_security_notifications_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  dedupe_key VARCHAR(160) NOT NULL,
  event_type VARCHAR(64) NOT NULL,
  severity VARCHAR(16) NOT NULL CHECK (severity IN ('info', 'warning', 'high', 'critical')),
  admin_id UUID,
  status VARCHAR(24) NOT NULL CHECK (status IN ('queued', 'sent', 'deduped', 'failed')),
  payload_summary JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_admin_sec_notif_dedupe
  ON public.admin_security_notifications_log (dedupe_key, created_at DESC);
