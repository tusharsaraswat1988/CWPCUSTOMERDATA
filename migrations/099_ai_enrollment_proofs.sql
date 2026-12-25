-- One-use independent enrollment authorization receipts; no proof secrets stored.
ALTER TABLE public.ai_owner_enrollment_grants ADD COLUMN IF NOT EXISTS session_hash CHAR(64);
CREATE TABLE IF NOT EXISTS public.ai_owner_enrollment_proofs (
 proof_hash CHAR(64) PRIMARY KEY,
 owner_id UUID NOT NULL REFERENCES public.admin_users(id) ON DELETE RESTRICT,
 consumed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
DROP TRIGGER IF EXISTS ai_owner_enrollment_proofs_append_only ON public.ai_owner_enrollment_proofs;
CREATE TRIGGER ai_owner_enrollment_proofs_append_only BEFORE UPDATE OR DELETE ON public.ai_owner_enrollment_proofs FOR EACH ROW EXECUTE FUNCTION public.cwp_ai_prevent_history_mutation();
