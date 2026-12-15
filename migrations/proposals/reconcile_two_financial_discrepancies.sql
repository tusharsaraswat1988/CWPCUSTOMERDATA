-- =========================================================================
-- PROPOSAL ONLY (NOT EXECUTED / PENDING OWNER DECISION 2)
-- Reconcile 2 historical booking due_amount discrepancies (-300.00 INR net).
-- =========================================================================

BEGIN;

-- Record audit before-images prior to update
INSERT INTO public.audit_logs (entity_type, entity_id, action, changed_by, before_state, after_state)
SELECT 'booking', id, 'financial_reconciliation', 'owner_authorized_script',
       jsonb_build_object('total_amount', total_amount, 'paid_amount', paid_amount, 'due_amount', due_amount),
       jsonb_build_object('due_amount', GREATEST(0, total_amount - paid_amount))
FROM public.bookings
WHERE id IN ('0f1fa1c3-5ce5-42bc-be42-ca6397527580', '1b38c473-e517-4db9-a7a0-460a1f315234')
  AND total_amount <> paid_amount + due_amount;

UPDATE public.bookings
SET due_amount = GREATEST(0, total_amount - paid_amount),
    updated_at = CURRENT_TIMESTAMP
WHERE id IN ('0f1fa1c3-5ce5-42bc-be42-ca6397527580', '1b38c473-e517-4db9-a7a0-460a1f315234')
  AND total_amount <> paid_amount + due_amount;

COMMIT;
