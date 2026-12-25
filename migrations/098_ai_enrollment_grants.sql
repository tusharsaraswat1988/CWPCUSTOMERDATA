-- Enrollment grants are provisioned only by a future independently verified owner ceremony.
CREATE TABLE IF NOT EXISTS public.ai_owner_enrollment_grants (
 grant_hash CHAR(64) PRIMARY KEY,
 owner_id UUID NOT NULL REFERENCES public.admin_users(id) ON DELETE RESTRICT,
 challenge_hash CHAR(64) NOT NULL UNIQUE,
 security_epoch BIGINT NOT NULL,
 origin TEXT NOT NULL,
 issued_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 expires_at TIMESTAMPTZ NOT NULL,
 consumed_at TIMESTAMPTZ,
 CHECK (expires_at > issued_at AND expires_at <= issued_at + INTERVAL '10 minutes')
);
CREATE TABLE IF NOT EXISTS public.ai_owner_security_events (
 id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 owner_id UUID NOT NULL REFERENCES public.admin_users(id) ON DELETE RESTRICT,
 event_kind VARCHAR(50) NOT NULL,
 business_description VARCHAR(500) NOT NULL,
 recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS ai_owner_security_events_owner ON public.ai_owner_security_events(owner_id, recorded_at DESC);
CREATE TRIGGER ai_owner_security_events_append_only BEFORE UPDATE OR DELETE ON public.ai_owner_security_events FOR EACH ROW EXECUTE FUNCTION public.cwp_ai_prevent_history_mutation();
