-- =========================================================================
-- PROPOSAL ONLY (NOT EXECUTED / NOT AUTHORIZED FOR EXECUTION)
-- Owner-Approved Mapping: Assign 49 historical bookings with NULL
-- business_unit_id to VNS-HQ.
-- =========================================================================

BEGIN;

UPDATE public.bookings
SET business_unit_id = (
    SELECT id FROM public.business_units WHERE code = 'VNS-HQ' LIMIT 1
),
updated_at = CURRENT_TIMESTAMP
WHERE business_unit_id IS NULL;

COMMIT;
