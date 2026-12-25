-- Phase 2: persistent security state; no enrollment or execution enabled by migration.
CREATE TABLE IF NOT EXISTS public.ai_owner_security_policy (
  singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
  locked BOOLEAN NOT NULL DEFAULT TRUE,
  security_epoch BIGINT NOT NULL DEFAULT 0 CHECK (security_epoch >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
INSERT INTO public.ai_owner_security_policy(singleton) VALUES(TRUE) ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS public.ai_owner_credentials (
  credential_id TEXT PRIMARY KEY,
  owner_id UUID NOT NULL REFERENCES public.admin_users(id) ON DELETE RESTRICT,
  public_key BYTEA NOT NULL,
  signature_counter BIGINT NOT NULL DEFAULT 0 CHECK(signature_counter >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at TIMESTAMPTZ
);
CREATE TABLE IF NOT EXISTS public.ai_owner_challenges (
  challenge_hash CHAR(64) PRIMARY KEY,
  owner_id UUID NOT NULL REFERENCES public.admin_users(id) ON DELETE RESTRICT,
  operation_id UUID NOT NULL REFERENCES public.ai_operation_requests(id) ON DELETE RESTRICT,
  action_digest CHAR(64) NOT NULL,
  security_epoch BIGINT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ
);
CREATE TABLE IF NOT EXISTS public.ai_owner_approvals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  challenge_hash CHAR(64) NOT NULL UNIQUE REFERENCES public.ai_owner_challenges(challenge_hash) ON DELETE RESTRICT,
  credential_id TEXT NOT NULL REFERENCES public.ai_owner_credentials(credential_id) ON DELETE RESTRICT,
  approved_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  CHECK(expires_at > approved_at)
);
CREATE INDEX IF NOT EXISTS ai_owner_challenges_expiry ON public.ai_owner_challenges(expires_at);
CREATE INDEX IF NOT EXISTS ai_owner_credentials_owner ON public.ai_owner_credentials(owner_id);
