-- Immutable, server-validated action snapshots; no execution enabled.
CREATE TABLE IF NOT EXISTS public.ai_action_proposals (
 operation_id UUID PRIMARY KEY REFERENCES public.ai_operation_requests(id) ON DELETE RESTRICT,
 owner_id UUID NOT NULL REFERENCES public.admin_users(id) ON DELETE RESTRICT,
 action_payload JSONB NOT NULL CHECK(jsonb_typeof(action_payload)='object'),
 action_digest CHAR(64) NOT NULL CHECK(action_digest ~ '^[a-f0-9]{64}$'),
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
DROP TRIGGER IF EXISTS ai_action_proposals_append_only ON public.ai_action_proposals;
CREATE TRIGGER ai_action_proposals_append_only BEFORE UPDATE OR DELETE ON public.ai_action_proposals FOR EACH ROW EXECUTE FUNCTION public.cwp_ai_prevent_history_mutation();
ALTER TABLE public.ai_owner_challenges ADD COLUMN IF NOT EXISTS session_hash CHAR(64);
