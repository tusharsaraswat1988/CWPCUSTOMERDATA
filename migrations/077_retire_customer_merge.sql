-- =========================================================================
-- Migration 077: Retire Customer Merge Architecture
-- Drops obsolete customers_merged_into_customer_id_fkey and
-- merged_into_customer_id column from public.customers.
-- Historical audit_logs and outbox_events are preserved unmodified.
-- =========================================================================

BEGIN;

ALTER TABLE public.customers
  DROP CONSTRAINT IF EXISTS customers_merged_into_customer_id_fkey,
  DROP COLUMN IF EXISTS merged_into_customer_id;

COMMIT;
