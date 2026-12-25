ALTER TABLE public.ai_agent_read_tokens ADD COLUMN IF NOT EXISTS independently_authorized BOOLEAN NOT NULL DEFAULT FALSE;
