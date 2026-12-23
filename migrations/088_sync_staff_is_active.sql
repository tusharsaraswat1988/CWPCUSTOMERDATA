-- Migration 088: Sync public.staff.is_active with status, employment_status, and deleted_at
-- Fixes staff rows whose is_active remained FALSE after reactivation via updateEmploymentState.

UPDATE public.staff
SET is_active = CASE
  WHEN deleted_at IS NOT NULL THEN FALSE
  WHEN LOWER(COALESCE(employment_status, '')) IN ('inactive', 'suspended', 'terminated') THEN FALSE
  WHEN LOWER(COALESCE(status, '')) = 'inactive' THEN FALSE
  ELSE TRUE
END
WHERE is_active IS DISTINCT FROM (
  CASE
    WHEN deleted_at IS NOT NULL THEN FALSE
    WHEN LOWER(COALESCE(employment_status, '')) IN ('inactive', 'suspended', 'terminated') THEN FALSE
    WHEN LOWER(COALESCE(status, '')) = 'inactive' THEN FALSE
    ELSE TRUE
  END
);
