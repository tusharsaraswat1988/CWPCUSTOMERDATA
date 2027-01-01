-- Migration 130: Balanced AI Delegation Profile (30 min / 15 ops)
-- Owner-authorized Balanced AI delegation profile while preserving existing strict (10 min / 5 op) sessions.
-- Additive and backward-compatible: existing rows default to profile='strict' and are never extended.

BEGIN;

ALTER TABLE public.ai_trusted_sessions
  ADD COLUMN IF NOT EXISTS profile VARCHAR(32) NOT NULL DEFAULT 'strict';

ALTER TABLE public.ai_trusted_sessions
  DROP CONSTRAINT IF EXISTS ai_trusted_sessions_profile_check;
ALTER TABLE public.ai_trusted_sessions
  ADD CONSTRAINT ai_trusted_sessions_profile_check
  CHECK (profile IN ('strict', 'balanced'));

ALTER TABLE public.ai_trusted_sessions
  DROP CONSTRAINT IF EXISTS ai_trusted_sessions_max_operations_check;
ALTER TABLE public.ai_trusted_sessions
  ADD CONSTRAINT ai_trusted_sessions_max_operations_check
  CHECK (max_operations >= 1 AND max_operations <= 15);

ALTER TABLE public.ai_trusted_sessions
  DROP CONSTRAINT IF EXISTS ai_trusted_sessions_ttl_chk;
ALTER TABLE public.ai_trusted_sessions
  ADD CONSTRAINT ai_trusted_sessions_ttl_chk
  CHECK (expires_at > activated_at AND expires_at <= activated_at + INTERVAL '30 minutes');

ALTER TABLE public.ai_trusted_sessions
  DROP CONSTRAINT IF EXISTS ai_trusted_sessions_profile_limits_chk;
ALTER TABLE public.ai_trusted_sessions
  ADD CONSTRAINT ai_trusted_sessions_profile_limits_chk
  CHECK (
    (profile = 'strict' AND max_operations <= 5 AND expires_at <= activated_at + INTERVAL '10 minutes')
    OR
    (profile = 'balanced' AND max_operations <= 15 AND expires_at <= activated_at + INTERVAL '30 minutes')
  );

ALTER TABLE public.ai_trusted_session_usage
  DROP CONSTRAINT IF EXISTS ai_trusted_session_usage_sequence_number_check;
ALTER TABLE public.ai_trusted_session_usage
  ADD CONSTRAINT ai_trusted_session_usage_sequence_number_check
  CHECK (sequence_number >= 1 AND sequence_number <= 15);

COMMIT;
