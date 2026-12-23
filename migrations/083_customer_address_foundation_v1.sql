-- ============================================================================
-- Migration 083: Customer Address Foundation V1
-- Extends canonical public.service_locations with structured V1 address fields,
-- preserves legacy one-line address data without fabrication, and adds immutable
-- address_snapshot JSONB columns to bookings, service_jobs, and dcc_daily_jobs.
-- ============================================================================

-- 1. Extend public.service_locations with structured V1 fields
ALTER TABLE public.service_locations
    ALTER COLUMN address_type TYPE VARCHAR(30);

ALTER TABLE public.service_locations
    ADD COLUMN IF NOT EXISTS house_unit_details VARCHAR(255) NULL,
    ADD COLUMN IF NOT EXISTS locality VARCHAR(160) NULL,
    ADD COLUMN IF NOT EXISTS building_society VARCHAR(160) NULL,
    ADD COLUMN IF NOT EXISTS street_road VARCHAR(160) NULL,
    ADD COLUMN IF NOT EXISTS landmark VARCHAR(160) NULL,
    ADD COLUMN IF NOT EXISTS gate_entry_instructions TEXT NULL,
    ADD COLUMN IF NOT EXISTS address_notes TEXT NULL,
    ADD COLUMN IF NOT EXISTS onsite_contact_name VARCHAR(120) NULL,
    ADD COLUMN IF NOT EXISTS onsite_contact_mobile VARCHAR(20) NULL,
    ADD COLUMN IF NOT EXISTS legacy_address_text TEXT NULL,
    ADD COLUMN IF NOT EXISTS needs_address_review BOOLEAN NOT NULL DEFAULT FALSE;

-- 2. Preserve existing legacy one-line addresses without fabricating components
UPDATE public.service_locations
SET
    legacy_address_text = COALESCE(legacy_address_text, address_text),
    needs_address_review = TRUE
WHERE house_unit_details IS NULL
  AND locality IS NULL
  AND address_text IS NOT NULL
  AND TRIM(address_text) <> '';

-- 3. Index for fast locality autocomplete suggestions (non-authoritative, no City/Zone creation)
CREATE INDEX IF NOT EXISTS idx_service_locations_locality
    ON public.service_locations (LOWER(TRIM(locality)))
    WHERE deleted_at IS NULL AND locality IS NOT NULL AND TRIM(locality) <> '';

-- 4. Operational address snapshots on bookings, service_jobs, and dcc_daily_jobs
ALTER TABLE public.bookings
    ADD COLUMN IF NOT EXISTS address_snapshot JSONB NULL;

ALTER TABLE public.service_jobs
    ADD COLUMN IF NOT EXISTS address_snapshot JSONB NULL;

ALTER TABLE public.dcc_daily_jobs
    ADD COLUMN IF NOT EXISTS address_snapshot JSONB NULL;

-- 5. Backfill address_snapshot for any existing operational rows
UPDATE public.bookings b
SET address_snapshot = jsonb_strip_nulls(jsonb_build_object(
    'locationId', sl.id,
    'label', sl.label,
    'addressType', sl.address_type,
    'houseUnitDetails', sl.house_unit_details,
    'buildingSociety', sl.building_society,
    'streetRoad', sl.street_road,
    'locality', sl.locality,
    'landmark', sl.landmark,
    'gateEntryInstructions', sl.gate_entry_instructions,
    'parkingDetails', sl.parking_details,
    'addressNotes', sl.address_notes,
    'onsiteContactName', sl.onsite_contact_name,
    'onsiteContactMobile', sl.onsite_contact_mobile,
    'addressText', sl.address_text,
    'addressTextHi', sl.address_text_hi,
    'googleMapsUrl', sl.google_maps_url,
    'latitude', sl.latitude,
    'longitude', sl.longitude,
    'legacyAddressText', sl.legacy_address_text,
    'needsAddressReview', sl.needs_address_review
))
FROM public.service_locations sl
WHERE b.location_id = sl.id
  AND b.address_snapshot IS NULL;

UPDATE public.service_jobs j
SET address_snapshot = jsonb_strip_nulls(jsonb_build_object(
    'locationId', sl.id,
    'label', sl.label,
    'addressType', sl.address_type,
    'houseUnitDetails', sl.house_unit_details,
    'buildingSociety', sl.building_society,
    'streetRoad', sl.street_road,
    'locality', sl.locality,
    'landmark', sl.landmark,
    'gateEntryInstructions', sl.gate_entry_instructions,
    'parkingDetails', sl.parking_details,
    'addressNotes', sl.address_notes,
    'onsiteContactName', sl.onsite_contact_name,
    'onsiteContactMobile', sl.onsite_contact_mobile,
    'addressText', sl.address_text,
    'addressTextHi', sl.address_text_hi,
    'googleMapsUrl', sl.google_maps_url,
    'latitude', sl.latitude,
    'longitude', sl.longitude,
    'legacyAddressText', sl.legacy_address_text,
    'needsAddressReview', sl.needs_address_review
))
FROM public.service_locations sl
WHERE j.location_id = sl.id
  AND j.address_snapshot IS NULL;

UPDATE public.dcc_daily_jobs dj
SET address_snapshot = jsonb_strip_nulls(jsonb_build_object(
    'locationId', sl.id,
    'label', sl.label,
    'addressType', sl.address_type,
    'houseUnitDetails', sl.house_unit_details,
    'buildingSociety', sl.building_society,
    'streetRoad', sl.street_road,
    'locality', sl.locality,
    'landmark', sl.landmark,
    'gateEntryInstructions', sl.gate_entry_instructions,
    'parkingDetails', sl.parking_details,
    'addressNotes', sl.address_notes,
    'onsiteContactName', sl.onsite_contact_name,
    'onsiteContactMobile', sl.onsite_contact_mobile,
    'addressText', sl.address_text,
    'addressTextHi', sl.address_text_hi,
    'googleMapsUrl', sl.google_maps_url,
    'latitude', sl.latitude,
    'longitude', sl.longitude,
    'legacyAddressText', sl.legacy_address_text,
    'needsAddressReview', sl.needs_address_review
))
FROM public.service_locations sl
WHERE dj.location_id = sl.id
  AND dj.address_snapshot IS NULL;
