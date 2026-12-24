-- ============================================================================
-- Migration 091: Lead Source Attribution & Quotation Tracking
-- Adds referral attribution, custom source name, and quotation tracking
-- fields to public.customers (which stores both leads and converted customers).
-- ============================================================================

ALTER TABLE public.customers
  ADD COLUMN IF NOT EXISTS referrer_customer_id UUID NULL REFERENCES public.customers(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS referrer_name_snapshot VARCHAR(255) NULL,
  ADD COLUMN IF NOT EXISTS other_source_name VARCHAR(255) NULL,
  ADD COLUMN IF NOT EXISTS quotation_discussed BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS quoted_amount NUMERIC(12, 2) NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_customers_quoted_amount_non_negative'
  ) THEN
    ALTER TABLE public.customers
      ADD CONSTRAINT chk_customers_quoted_amount_non_negative
      CHECK (quoted_amount IS NULL OR quoted_amount >= 0);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_customers_lead_source
  ON public.customers (lead_source)
  WHERE lead_source IS NOT NULL AND deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_customers_referrer_customer_id
  ON public.customers (referrer_customer_id)
  WHERE referrer_customer_id IS NOT NULL AND deleted_at IS NULL;
