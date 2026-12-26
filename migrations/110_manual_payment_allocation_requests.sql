-- Preserve allocation instructions until a manually recorded payment is verified.
ALTER TABLE public.payments
  ADD COLUMN IF NOT EXISTS requested_allocations JSONB;

-- Distinguish office submissions awaiting verification from staff submissions.
ALTER TABLE public.payment_verification_events
  DROP CONSTRAINT IF EXISTS payment_verification_events_event_type_check;
ALTER TABLE public.payment_verification_events
  ADD CONSTRAINT payment_verification_events_event_type_check
  CHECK (event_type IN ('submitted_by_staff', 'submitted_by_admin', 'confirmed_by_admin', 'rejected_by_admin'));
