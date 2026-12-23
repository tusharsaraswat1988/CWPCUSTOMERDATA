-- Migration 085: Allow 'discount_from_onetime' in solar_quotes.pricing_model (and contracts.pricing_model if constrained)
BEGIN;

ALTER TABLE public.solar_quotes
  DROP CONSTRAINT IF EXISTS solar_quotes_pricing_model_check;

ALTER TABLE public.solar_quotes
  ADD CONSTRAINT solar_quotes_pricing_model_check
  CHECK (pricing_model IN ('discount_from_onetime', 'annual_panel', 'per_visit_panel', 'negotiated_fixed'));

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.contracts'::regclass
      AND conname = 'contracts_pricing_model_check'
  ) THEN
    ALTER TABLE public.contracts DROP CONSTRAINT contracts_pricing_model_check;
    ALTER TABLE public.contracts
      ADD CONSTRAINT contracts_pricing_model_check
      CHECK (pricing_model IS NULL OR pricing_model IN ('discount_from_onetime', 'annual_panel', 'per_visit_panel', 'negotiated_fixed'));
  END IF;
END $$;

COMMIT;
