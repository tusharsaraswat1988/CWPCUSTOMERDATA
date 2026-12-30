-- ============================================================================
-- Migration 115: Public Service Enquiry, City Coverage & Idempotent Submissions
-- Strictly additive migration extending public.customers, public.service_locations,
-- and adding public.public_enquiry_submissions for idempotency, repeat enquiries,
-- expansion-interest intelligence, and WhatsApp action metadata.
-- ============================================================================

-- 1. Extend public.customers with additive public enquiry & coverage metadata
ALTER TABLE public.customers
  ADD COLUMN IF NOT EXISTS enquiry_city_id VARCHAR(80) NULL,
  ADD COLUMN IF NOT EXISTS enquiry_city_name VARCHAR(120) NULL,
  ADD COLUMN IF NOT EXISTS enquiry_state_name VARCHAR(120) NULL,
  ADD COLUMN IF NOT EXISTS city_confirmed_by_user BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS service_coverage_status VARCHAR(30) NULL,
  ADD COLUMN IF NOT EXISTS enquiry_source_channel VARCHAR(60) NULL,
  ADD COLUMN IF NOT EXISTS campaign_attribution JSONB NULL,
  ADD COLUMN IF NOT EXISTS solar_kw_load NUMERIC(10, 2) NULL,
  ADD COLUMN IF NOT EXISTS last_enquiry_ref VARCHAR(40) NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_customers_service_coverage_status' AND connamespace = 'public'::regnamespace
  ) THEN
    ALTER TABLE public.customers
      ADD CONSTRAINT chk_customers_service_coverage_status
      CHECK (
        service_coverage_status IS NULL OR
        service_coverage_status IN ('operational', 'partial', 'expansion_interest', 'unknown')
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_customers_solar_kw_load_positive' AND connamespace = 'public'::regnamespace
  ) THEN
    ALTER TABLE public.customers
      ADD CONSTRAINT chk_customers_solar_kw_load_positive
      CHECK (solar_kw_load IS NULL OR solar_kw_load > 0);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_customers_lead_coverage_status
  ON public.customers (service_coverage_status)
  WHERE is_lead = TRUE AND deleted_at IS NULL AND service_coverage_status IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_customers_lead_enquiry_city_id
  ON public.customers (enquiry_city_id)
  WHERE is_lead = TRUE AND deleted_at IS NULL AND enquiry_city_id IS NOT NULL;

-- 2. Extend public.service_locations with additive city directory & accuracy fields
ALTER TABLE public.service_locations
  ADD COLUMN IF NOT EXISTS city_canonical_id VARCHAR(80) NULL,
  ADD COLUMN IF NOT EXISTS city_name VARCHAR(120) NULL,
  ADD COLUMN IF NOT EXISTS state_name VARCHAR(120) NULL,
  ADD COLUMN IF NOT EXISTS location_accuracy_m NUMERIC(8, 2) NULL;

CREATE INDEX IF NOT EXISTS idx_service_locations_city_canonical_id
  ON public.service_locations (city_canonical_id)
  WHERE deleted_at IS NULL AND city_canonical_id IS NOT NULL;

-- 3. Create public.public_enquiry_submissions for idempotency & repeat-enquiry audit
--    Preserves verified customer records from anonymous overwrites.
CREATE TABLE IF NOT EXISTS public.public_enquiry_submissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  enquiry_ref VARCHAR(32) NOT NULL UNIQUE,
  idempotency_key VARCHAR(128) NULL UNIQUE,
  customer_id UUID NULL REFERENCES public.customers(id) ON DELETE SET NULL,
  matched_existing_type VARCHAR(30) NOT NULL DEFAULT 'new_lead',
  service_choice VARCHAR(20) NOT NULL,
  service_coverage_status VARCHAR(30) NOT NULL DEFAULT 'unknown',
  coverage_detail JSONB NULL,
  city_canonical_id VARCHAR(80) NULL,
  city_name VARCHAR(120) NULL,
  state_name VARCHAR(120) NULL,
  city_confirmed_by_user BOOLEAN NOT NULL DEFAULT FALSE,
  locality_id VARCHAR(120) NULL,
  locality_name VARCHAR(160) NULL,
  address_text TEXT NULL,
  latitude NUMERIC(10, 7) NULL,
  longitude NUMERIC(10, 7) NULL,
  location_accuracy_m NUMERIC(8, 2) NULL,
  location_source VARCHAR(30) NULL,
  submitted_name VARCHAR(160) NOT NULL,
  submitted_phone VARCHAR(20) NOT NULL,
  submitted_email VARCHAR(255) NULL,
  seater_type VARCHAR(30) NULL,
  registration_no VARCHAR(40) NULL,
  panel_count INTEGER NULL,
  kw_load NUMERIC(10, 2) NULL,
  notes TEXT NULL,
  campaign_attribution JSONB NULL,
  whatsapp_clicked_at TIMESTAMPTZ NULL,
  client_ip_hash VARCHAR(64) NULL,
  user_agent_hash VARCHAR(64) NULL,
  request_id VARCHAR(64) NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT chk_pub_enq_matched_type
    CHECK (matched_existing_type IN ('new_lead', 'existing_open_lead', 'existing_closed_lead', 'existing_customer')),
  CONSTRAINT chk_pub_enq_service_choice
    CHECK (service_choice IN ('car', 'solar', 'both')),
  CONSTRAINT chk_pub_enq_coverage_status
    CHECK (service_coverage_status IN ('operational', 'partial', 'expansion_interest', 'unknown')),
  CONSTRAINT chk_pub_enq_coords_pair
    CHECK ((latitude IS NULL AND longitude IS NULL) OR (latitude IS NOT NULL AND longitude IS NOT NULL)),
  CONSTRAINT chk_pub_enq_lat_range
    CHECK (latitude IS NULL OR (latitude >= -90 AND latitude <= 90)),
  CONSTRAINT chk_pub_enq_lng_range
    CHECK (longitude IS NULL OR (longitude >= -180 AND longitude <= 180)),
  CONSTRAINT chk_pub_enq_panel_count
    CHECK (panel_count IS NULL OR panel_count >= 1),
  CONSTRAINT chk_pub_enq_kw_load
    CHECK (kw_load IS NULL OR kw_load > 0)
);

CREATE INDEX IF NOT EXISTS idx_pub_enq_created_at
  ON public.public_enquiry_submissions (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_pub_enq_phone_created_at
  ON public.public_enquiry_submissions (submitted_phone, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_pub_enq_city_created_at
  ON public.public_enquiry_submissions (city_canonical_id, created_at DESC)
  WHERE city_canonical_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_pub_enq_customer_id
  ON public.public_enquiry_submissions (customer_id)
  WHERE customer_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_pub_enq_coverage_created_at
  ON public.public_enquiry_submissions (service_coverage_status, created_at DESC);

-- 4. Seed default configurable public service coverage (Varanasi: Car + Solar enabled)
INSERT INTO public.app_settings (key, value, updated_by)
VALUES (
  'public_service_coverage_v1',
  jsonb_build_object(
    'version', 1,
    'defaultCityId', 'in-up-varanasi',
    'cities', jsonb_build_object(
      'in-up-varanasi', jsonb_build_object(
        'cityId', 'in-up-varanasi',
        'cityName', 'Varanasi',
        'stateName', 'Uttar Pradesh',
        'car', true,
        'solar', true
      )
    )
  ),
  'migration_115'
)
ON CONFLICT (key) DO NOTHING;
