-- =========================================================================
-- Migration 078: Permanent Customer Mobile Identity Uniqueness
-- Replaces partial index uq_customers_phone (which excluded deleted_at)
-- with permanent uniqueness across all Customers and Leads (active + deleted).
-- =========================================================================

BEGIN;

DROP INDEX IF EXISTS public.uq_customers_phone;

CREATE UNIQUE INDEX uq_customers_phone
  ON public.customers USING btree (phone)
  WHERE (phone IS NOT NULL);

COMMIT;
