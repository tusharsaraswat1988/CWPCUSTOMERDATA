CREATE TABLE IF NOT EXISTS public.ai_agent_read_tokens (
 token_hash CHAR(64) PRIMARY KEY CHECK(token_hash ~ '^[a-f0-9]{64}$'),
 agent_id UUID NOT NULL REFERENCES public.ai_agent_connections(id) ON DELETE RESTRICT,
 owner_id UUID NOT NULL REFERENCES public.admin_users(id) ON DELETE RESTRICT,
 business_unit_id UUID NOT NULL REFERENCES public.business_units(id) ON DELETE RESTRICT,
 security_epoch BIGINT NOT NULL,
 expires_at TIMESTAMPTZ NOT NULL,
 revoked_at TIMESTAMPTZ,
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 CHECK(expires_at > created_at AND expires_at <= created_at + interval '24 hours')
);
CREATE INDEX IF NOT EXISTS ai_agent_read_tokens_agent ON public.ai_agent_read_tokens(agent_id);
INSERT INTO public.ai_capabilities(capability_key,business_title,business_description,department,risk_level)
VALUES('crm.records.count','Customer and lead record count','Aggregate CRM records for one authorized business unit','CRM','low')
ON CONFLICT(capability_key) DO NOTHING;
