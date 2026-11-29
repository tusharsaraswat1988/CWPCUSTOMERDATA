-- =========================================================================
-- MIGRATION 035: ADD photo_url TO public.vehicles
-- Allows storing customer vehicle photo for staff field identification
-- =========================================================================

ALTER TABLE public.vehicles
ADD COLUMN IF NOT EXISTS photo_url TEXT NULL;
