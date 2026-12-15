-- =========================================================================
-- PROPOSAL ONLY (NOT EXECUTED / PENDING OPS-P1C-PIN & CODE CLEANUP)
-- Drop plaintext staff_auth.display_pin after removing display_pin from staffAuthRepo.js.
-- =========================================================================

BEGIN;

ALTER TABLE public.staff_auth
    DROP COLUMN IF EXISTS display_pin;

COMMIT;
