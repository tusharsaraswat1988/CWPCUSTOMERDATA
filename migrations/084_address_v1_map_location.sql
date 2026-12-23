-- ============================================================================
-- Migration 084: Customer Address V1 — Interactive Map & Exact Location Picker
-- Adds location_verified_at and location_source to public.service_locations,
-- plus paired coordinate & range integrity constraints.
-- ============================================================================

ALTER TABLE public.service_locations
    ADD COLUMN IF NOT EXISTS location_verified_at TIMESTAMPTZ NULL,
    ADD COLUMN IF NOT EXISTS location_source VARCHAR(30) NULL;

-- Backfill location_source for any existing rows that already have coordinates
UPDATE public.service_locations
SET location_source = 'imported'
WHERE latitude IS NOT NULL
  AND longitude IS NOT NULL
  AND location_source IS NULL;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'chk_service_locations_coords_pair' AND connamespace = 'public'::regnamespace
    ) THEN
        ALTER TABLE public.service_locations
            ADD CONSTRAINT chk_service_locations_coords_pair
            CHECK ((latitude IS NULL AND longitude IS NULL) OR (latitude IS NOT NULL AND longitude IS NOT NULL));
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'chk_service_locations_lat_range' AND connamespace = 'public'::regnamespace
    ) THEN
        ALTER TABLE public.service_locations
            ADD CONSTRAINT chk_service_locations_lat_range
            CHECK (latitude IS NULL OR (latitude >= -90 AND latitude <= 90));
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'chk_service_locations_lng_range' AND connamespace = 'public'::regnamespace
    ) THEN
        ALTER TABLE public.service_locations
            ADD CONSTRAINT chk_service_locations_lng_range
            CHECK (longitude IS NULL OR (longitude >= -180 AND longitude <= 180));
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'chk_service_locations_source' AND connamespace = 'public'::regnamespace
    ) THEN
        ALTER TABLE public.service_locations
            ADD CONSTRAINT chk_service_locations_source
            CHECK (location_source IS NULL OR location_source IN ('manual_pin', 'maps_url', 'current_location', 'imported'));
    END IF;
END $$;
