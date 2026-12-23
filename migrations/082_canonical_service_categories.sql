-- Migration 082: Canonical Service Categories & Package Status Alignment
-- Aligns legacy category 'daily_cleaning' -> 'dcc' and backfills
-- service_category_id, service_model, asset_type, and packages.status.
-- Idempotent and safe to run on blank or existing databases.

BEGIN;

-- 0. Ensure canonical service_categories reference rows exist before FK updates
INSERT INTO public.service_categories (id, display_name, description, is_active)
VALUES
  ('daily_cleaning', 'Daily Car Cleaning', 'Daily exterior/interior car cleaning', TRUE),
  ('car_wash', 'Car Wash & Detailing', 'On-demand & scheduled car wash', TRUE),
  ('solar', 'Solar Panel Cleaning', 'Solar array cleaning service', TRUE)
ON CONFLICT (id) DO NOTHING;

-- 1. Normalize legacy daily_cleaning / daily_car_cleaning / incomplete dcc -> canonical 'dcc'
UPDATE public.services
SET category = 'dcc',
    service_category_id = COALESCE(service_category_id, 'daily_cleaning'),
    service_model = 'recurring',
    asset_type = 'vehicle',
    updated_at = CURRENT_TIMESTAMP
WHERE lower(COALESCE(category, '')) IN ('daily_cleaning', 'daily_car_cleaning', 'dcc')
   OR (category IS NULL AND service_category_id = 'daily_cleaning');

-- 2. Normalize car_wash / car_washing -> canonical 'car_wash'
UPDATE public.services
SET category = 'car_wash',
    service_category_id = COALESCE(service_category_id, 'car_wash'),
    service_model = CASE WHEN service_model IN ('one_time', 'visit_credit', 'recurring') THEN service_model ELSE 'visit_credit' END,
    asset_type = 'vehicle',
    updated_at = CURRENT_TIMESTAMP
WHERE lower(COALESCE(category, '')) IN ('car_washing', 'car_wash')
   OR (category IS NULL AND service_category_id = 'car_wash');

-- 3. Normalize solar -> canonical 'solar'
UPDATE public.services
SET category = 'solar',
    service_category_id = COALESCE(service_category_id, 'solar'),
    service_model = 'site_quantity',
    asset_type = 'solar_installation',
    updated_at = CURRENT_TIMESTAMP
WHERE lower(COALESCE(category, '')) IN ('solar_cleaning', 'solar_panel_cleaning', 'solar')
   OR (category IS NULL AND service_category_id = 'solar');

-- 4. Keep services.status consistent with is_active
UPDATE public.services
SET status = CASE WHEN is_active THEN 'active' ELSE 'retired' END,
    updated_at = CURRENT_TIMESTAMP
WHERE (is_active = TRUE AND status = 'draft')
   OR (is_active = FALSE AND status = 'active');

-- 5. Keep packages.status consistent with is_active for retired packages
UPDATE public.packages
SET status = 'retired',
    updated_at = CURRENT_TIMESTAMP
WHERE is_active = FALSE AND status = 'active';

COMMIT;
