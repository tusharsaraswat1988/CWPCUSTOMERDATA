-- =========================================================================
-- MIGRATION 036: ADD DESIGNATION, TEAM NAME & SUPERVISOR HIERARCHY TO staff
-- Enables creating Supervisors and assigning Cleaners under a Supervisor
-- =========================================================================

ALTER TABLE public.staff
  ADD COLUMN IF NOT EXISTS designation_id VARCHAR(40) NOT NULL DEFAULT 'cleaner',
  ADD COLUMN IF NOT EXISTS reports_to_id UUID NULL REFERENCES public.staff(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS team_name VARCHAR(100) NULL;

CREATE INDEX IF NOT EXISTS idx_staff_designation
  ON public.staff (designation_id)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_staff_reports_to
  ON public.staff (reports_to_id)
  WHERE deleted_at IS NULL;
