-- =========================================================================
-- Migration 070: B4 Payroll Advances Recovery Ledger & Hours-Worked Policy
-- Additive only. No hardcoded shift times or rates.
-- =========================================================================

BEGIN;

-- 1. Optional per-staff shift start/end (IST) supplied via staff settings
ALTER TABLE public.staff
    ADD COLUMN IF NOT EXISTS shift_start_time TIME NULL,
    ADD COLUMN IF NOT EXISTS shift_end_time TIME NULL;

-- 2. Snapshot of org attendance/deduction policy used on a payroll run
ALTER TABLE public.payroll_runs
    ADD COLUMN IF NOT EXISTS attendance_policy_json JSONB NOT NULL DEFAULT '{}'::jsonb;

-- 3. Advance recovery ledger (links staff_advances <-> payroll_runs)
CREATE TABLE IF NOT EXISTS public.staff_advance_recoveries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    advance_id UUID NOT NULL REFERENCES public.staff_advances(id) ON DELETE RESTRICT,
    payroll_run_id UUID NOT NULL REFERENCES public.payroll_runs(id) ON DELETE RESTRICT,
    payroll_item_id UUID NULL REFERENCES public.payroll_items(id) ON DELETE SET NULL,
    staff_id UUID NOT NULL REFERENCES public.staff(id) ON DELETE RESTRICT,
    amount NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
    status VARCHAR(20) NOT NULL DEFAULT 'applied' CHECK (status IN ('applied', 'reversed')),
    actor VARCHAR(100) NOT NULL,
    reason TEXT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    reversed_at TIMESTAMPTZ NULL,
    UNIQUE (advance_id, payroll_run_id, status)
);

CREATE INDEX IF NOT EXISTS idx_staff_advance_recoveries_run
    ON public.staff_advance_recoveries (payroll_run_id, staff_id);

-- 4. Admin audited day-status overrides (e.g., resolving 'incomplete' single-punch days)
CREATE TABLE IF NOT EXISTS public.staff_attendance_day_overrides (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    staff_id UUID NOT NULL REFERENCES public.staff(id) ON DELETE RESTRICT,
    attendance_date DATE NOT NULL,
    day_status VARCHAR(20) NOT NULL CHECK (day_status IN ('full', 'half', 'absent')),
    reason TEXT NOT NULL,
    overridden_by VARCHAR(100) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (staff_id, attendance_date)
);

COMMIT;
