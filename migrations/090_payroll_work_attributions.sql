-- Migration 090: Canonical Payroll Work Attributions & Atomic Finalization/Void Functions
-- Additive, idempotent, forward-only migration for DB-DEV / canonical schema.
-- Supports workforcePayrollPgRepo.js (FIN-03): prevents duplicate attribution of
-- service_jobs / dcc_daily_jobs across active or finalized payroll runs.

BEGIN;

CREATE TABLE IF NOT EXISTS public.payroll_work_attributions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  payroll_run_id UUID NOT NULL REFERENCES public.payroll_runs(id) ON DELETE RESTRICT,
  payroll_item_id UUID NOT NULL REFERENCES public.payroll_items(id) ON DELETE RESTRICT,
  staff_id UUID NOT NULL REFERENCES public.staff(id) ON DELETE RESTRICT,
  source_table VARCHAR(64) NOT NULL,
  source_record_id UUID NOT NULL,
  amount NUMERIC(12, 2) NOT NULL CHECK (amount >= 0),
  status VARCHAR(24) NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'finalized', 'voided')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  finalized_at TIMESTAMPTZ NULL,
  voided_at TIMESTAMPTZ NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS ux_payroll_work_attributions_active_source
  ON public.payroll_work_attributions (source_table, source_record_id)
  WHERE status IN ('active', 'finalized');

CREATE INDEX IF NOT EXISTS ix_payroll_work_attributions_run_status
  ON public.payroll_work_attributions (payroll_run_id, status);

CREATE OR REPLACE FUNCTION public.fn_payroll_finalize_work_attributions(p_payroll_run_id UUID)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $$
DECLARE
    v_run_status TEXT;
    v_updated INTEGER;
BEGIN
    SELECT status INTO v_run_status
    FROM public.payroll_runs
    WHERE id = p_payroll_run_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'PAYROLL_RUN_NOT_FOUND: payroll_run % does not exist.', p_payroll_run_id;
    END IF;

    IF v_run_status NOT IN ('approved', 'finalized') THEN
        RAISE EXCEPTION 'PAYROLL_ATTRIBUTION_INVALID_TRANSITION: cannot finalize attributions for payroll_run % in status %.', p_payroll_run_id, v_run_status;
    END IF;

    UPDATE public.payroll_work_attributions
    SET status = 'finalized',
        finalized_at = CURRENT_TIMESTAMP
    WHERE payroll_run_id = p_payroll_run_id
      AND status = 'active';

    GET DIAGNOSTICS v_updated = ROW_COUNT;
    RETURN v_updated;
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_payroll_void_work_attributions(p_payroll_run_id UUID, p_expected_mode TEXT)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $$
DECLARE
    v_run_status TEXT;
    v_total_settled NUMERIC(14, 2);
    v_updated INTEGER;
BEGIN
    SELECT status, total_settled INTO v_run_status, v_total_settled
    FROM public.payroll_runs
    WHERE id = p_payroll_run_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'PAYROLL_RUN_NOT_FOUND: payroll_run % does not exist.', p_payroll_run_id;
    END IF;

    IF COALESCE(v_total_settled, 0) > 0 THEN
        RAISE EXCEPTION 'PAYROLL_ATTRIBUTION_IMMUTABLE: cannot void attributions on settled payroll_run %.', p_payroll_run_id;
    END IF;

    IF p_expected_mode = 'recalculate' THEN
        IF v_run_status NOT IN ('draft', 'calculated') THEN
            RAISE EXCEPTION 'PAYROLL_ATTRIBUTION_INVALID_TRANSITION: recalculate mode requires draft/calculated run (found %).', v_run_status;
        END IF;
    ELSIF p_expected_mode = 'reverse' THEN
        IF v_run_status <> 'reversed' THEN
            RAISE EXCEPTION 'PAYROLL_ATTRIBUTION_INVALID_TRANSITION: reverse mode requires reversed run (found %).', v_run_status;
        END IF;
    ELSE
        RAISE EXCEPTION 'PAYROLL_ATTRIBUTION_INVALID_MODE: unsupported void mode %.', p_expected_mode;
    END IF;

    UPDATE public.payroll_work_attributions
    SET status = 'voided',
        voided_at = CURRENT_TIMESTAMP
    WHERE payroll_run_id = p_payroll_run_id
      AND status = 'active';

    GET DIAGNOSTICS v_updated = ROW_COUNT;
    RETURN v_updated;
END;
$$;

COMMIT;
