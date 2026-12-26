CREATE TABLE IF NOT EXISTS public.ai_owner_setup_challenges (
 challenge_hash CHAR(64) PRIMARY KEY,
 owner_id UUID NOT NULL REFERENCES public.admin_users(id) ON DELETE RESTRICT,
 session_hash CHAR(64) NOT NULL,
 action_payload JSONB NOT NULL,
 action_digest CHAR(64) NOT NULL,
 security_epoch BIGINT NOT NULL,
 expires_at TIMESTAMPTZ NOT NULL,
 consumed_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS ai_owner_setup_challenges_expiry ON public.ai_owner_setup_challenges(expires_at);
