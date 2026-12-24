-- Migration 089: Add explicit 'rejected' verification_status to staff_attendance_logs (OD-ATT-01)
-- Additive, idempotent, DB-DEV / canonical schema safe.

BEGIN;

DO $$
DECLARE
    v_con_def TEXT;
    v_con_norm TEXT;
    c_expected_norm CONSTANT TEXT := 'check (verification_status = any (array[''pending'', ''verified'', ''rejected'', ''overridden'']))';
BEGIN
    SELECT pg_get_constraintdef(c.oid, true)
      INTO v_con_def
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'public'
      AND t.relname = 'staff_attendance_logs'
      AND c.conname = 'staff_attendance_logs_verification_status_check'
      AND c.contype = 'c';

    IF v_con_def IS NOT NULL THEN
        v_con_norm := regexp_replace(
            regexp_replace(lower(v_con_def), '::character varying|::text\[\]|::text', '', 'g'),
            '\s+', ' ', 'g'
        );
    END IF;

    IF v_con_def IS NULL OR v_con_norm IS DISTINCT FROM c_expected_norm THEN
        ALTER TABLE public.staff_attendance_logs
            DROP CONSTRAINT IF EXISTS staff_attendance_logs_verification_status_check;

        ALTER TABLE public.staff_attendance_logs
            ADD CONSTRAINT staff_attendance_logs_verification_status_check
            CHECK (verification_status::text = ANY (ARRAY[
                'pending'::character varying::text,
                'verified'::character varying::text,
                'rejected'::character varying::text,
                'overridden'::character varying::text
            ]));
    END IF;

    -- Post-install verification
    SELECT pg_get_constraintdef(c.oid, true)
      INTO v_con_def
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'public'
      AND t.relname = 'staff_attendance_logs'
      AND c.conname = 'staff_attendance_logs_verification_status_check'
      AND c.contype = 'c'
      AND c.convalidated = TRUE;

    IF v_con_def IS NULL THEN
        RAISE EXCEPTION 'POST-INSTALL VERIFICATION ABORT: staff_attendance_logs_verification_status_check missing or not validated';
    END IF;

    v_con_norm := regexp_replace(
        regexp_replace(lower(v_con_def), '::character varying|::text\[\]|::text', '', 'g'),
        '\s+', ' ', 'g'
    );
    IF v_con_norm IS DISTINCT FROM c_expected_norm THEN
        RAISE EXCEPTION 'POST-INSTALL VERIFICATION ABORT: unexpected constraint def: %', v_con_def;
    END IF;
END $$;

COMMIT;
