-- =========================================================================
-- 049: Reconcile Baseline Schema Parity (Idempotent, Non-Destructive)
-- Purpose: Ensure fresh-install baseline includes active operational columns
--          present in production from pre-BRD migrations (002-032).
-- Safety:  No-op on production (columns already exist). Do NOT execute
--          without explicit authorization.
-- =========================================================================

ALTER TABLE public.service_jobs
    ADD COLUMN IF NOT EXISTS scheduled_time VARCHAR(50) NULL;

ALTER TABLE public.customers
    ADD COLUMN IF NOT EXISTS source_row_index INTEGER NULL DEFAULT 0;
