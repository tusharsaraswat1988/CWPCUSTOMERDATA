-- 094_staff_cash_custody.sql
-- Two-stage customer payment custody tracking when field staff collects cash or UPI on CWP's behalf.
-- Preserves strict domain separation between customer finance (public.payments) and staff payroll (public.staff_advances).

BEGIN;

ALTER TABLE public.payments
  ADD COLUMN IF NOT EXISTS custody_status character varying(30) NOT NULL DEFAULT 'direct',
  ADD COLUMN IF NOT EXISTS staff_collection_channel character varying(20),
  ADD COLUMN IF NOT EXISTS handed_over_at timestamp with time zone,
  ADD COLUMN IF NOT EXISTS handed_over_by character varying(100),
  ADD COLUMN IF NOT EXISTS linked_advance_id uuid REFERENCES public.staff_advances(id) ON DELETE SET NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_payments_custody_status') THEN
    ALTER TABLE public.payments
      ADD CONSTRAINT chk_payments_custody_status
      CHECK (custody_status IN ('direct', 'held_by_staff', 'handed_over', 'converted_to_advance'));
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_payments_staff_collection_channel') THEN
    ALTER TABLE public.payments
      ADD CONSTRAINT chk_payments_staff_collection_channel
      CHECK (staff_collection_channel IS NULL OR staff_collection_channel IN ('cash', 'staff_account'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_payments_staff_custody
  ON public.payments (collected_by_staff_id, custody_status)
  WHERE collected_by_staff_id IS NOT NULL;

ALTER TABLE public.staff_advances
  ADD COLUMN IF NOT EXISTS source_type character varying(30) NOT NULL DEFAULT 'manual',
  ADD COLUMN IF NOT EXISTS source_payment_id uuid REFERENCES public.payments(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS source_note text;

CREATE UNIQUE INDEX IF NOT EXISTS uq_staff_advances_source_payment
  ON public.staff_advances (source_payment_id)
  WHERE source_payment_id IS NOT NULL;

COMMIT;
