-- =========================================================================
-- MIGRATION 081: SEED CANONICAL STAFF DESIGNATIONS
-- Ensures public.staff_designations contains canonical designation rows
-- referenced by public.staff.designation_id (fk_staff_designation) on
-- fresh or migration-only databases where dev seed scripts were not run.
-- =========================================================================

INSERT INTO public.staff_designations (
  id,
  name,
  hierarchy_level,
  is_supervisory,
  is_system_protected,
  is_active
)
VALUES
  ('cleaner', 'Cleaner', 1, false, true, true),
  ('detailer', 'Detailer', 2, false, true, true),
  ('solar_tech', 'Solar Technician', 2, false, true, true),
  ('supervisor', 'Supervisor', 4, true, true, true)
ON CONFLICT (id) DO NOTHING;
