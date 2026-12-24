-- =========================================================================
-- Migration 095: Authoritative Workforce Shift & Weekly-Off Architecture
-- Additive DDL ONLY (Zero drops, zero destructive ALTERs, zero legacy DML)
-- =========================================================================

-- 1. Complete shift_definitions authoritative fields
ALTER TABLE public.shift_definitions
  ADD COLUMN IF NOT EXISTS break_duration_minutes INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS is_overnight BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ADD COLUMN IF NOT EXISTS updated_by VARCHAR(100);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'shift_definitions_break_duration_check'
      AND connamespace = 'public'::regnamespace
  ) THEN
    ALTER TABLE public.shift_definitions
      ADD CONSTRAINT shift_definitions_break_duration_check CHECK (break_duration_minutes >= 0);
  END IF;
END $$;

-- 2. Authoritative effective-dated staff_shift_assignments (permanent & temporary)
CREATE TABLE IF NOT EXISTS public.staff_shift_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  staff_id UUID NOT NULL REFERENCES public.staff(id) ON DELETE RESTRICT,
  shift_id UUID NOT NULL REFERENCES public.shift_definitions(id) ON DELETE RESTRICT,
  assignment_type VARCHAR(20) NOT NULL DEFAULT 'permanent'
    CHECK (assignment_type IN ('permanent', 'temporary')),
  effective_from DATE NOT NULL,
  effective_to DATE,
  reason TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by VARCHAR(100) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ,
  CONSTRAINT chk_staff_shift_dates CHECK (effective_to IS NULL OR effective_to >= effective_from)
);

CREATE INDEX IF NOT EXISTS idx_staff_shift_assign_lookup
  ON public.staff_shift_assignments (staff_id, is_active, assignment_type, effective_from DESC);

CREATE INDEX IF NOT EXISTS idx_staff_shift_assign_shift
  ON public.staff_shift_assignments (shift_id, is_active);

-- 3. Immutable audit trail for staff_shift_assignments
CREATE TABLE IF NOT EXISTS public.staff_shift_assignment_audit (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  assignment_id UUID NOT NULL REFERENCES public.staff_shift_assignments(id) ON DELETE RESTRICT,
  staff_id UUID NOT NULL REFERENCES public.staff(id) ON DELETE RESTRICT,
  shift_id UUID NOT NULL REFERENCES public.shift_definitions(id) ON DELETE RESTRICT,
  action VARCHAR(30) NOT NULL CHECK (action IN ('created', 'updated', 'deactivated', 'superseded', 'backfilled')),
  assignment_type VARCHAR(20) NOT NULL,
  effective_from DATE NOT NULL,
  effective_to DATE,
  reason TEXT,
  actor VARCHAR(100) NOT NULL,
  before_state JSONB,
  after_state JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_staff_shift_audit_staff
  ON public.staff_shift_assignment_audit (staff_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_staff_shift_audit_assignment
  ON public.staff_shift_assignment_audit (assignment_id, created_at DESC);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'trg_prevent_staff_shift_audit_mutation'
      AND tgrelid = 'public.staff_shift_assignment_audit'::regclass
  ) THEN
    CREATE TRIGGER trg_prevent_staff_shift_audit_mutation
      BEFORE UPDATE OR DELETE ON public.staff_shift_assignment_audit
      FOR EACH ROW EXECUTE FUNCTION public.fn_prevent_append_only_mutation();
  END IF;
END $$;

-- 4. Additive weekly-off schedule metadata (decoupled from shift_id at runtime)
ALTER TABLE public.staff_weekly_off_schedules
  ADD COLUMN IF NOT EXISTS reason TEXT,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS updated_by VARCHAR(100);
