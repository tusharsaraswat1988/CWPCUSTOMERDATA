-- =========================================================================
-- Migration 069: B3 Catalogue Versioning, Archive & GST-Exclusive Normalization
-- Additive & idempotent. Preserves existing 2 draft service_versions.
-- Does NOT retire or mutate solar_pricing_tiers.
-- =========================================================================

BEGIN;

-- 1. Soft-archive columns (replace hard-delete with archive/retire)
ALTER TABLE public.services ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ NULL;
ALTER TABLE public.packages ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ NULL;
ALTER TABLE public.addons   ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ NULL;

-- 2. Ensure addon_versions has tax_display_mode = 'exclusive' and normalize all defaults to 'exclusive'
ALTER TABLE public.addon_versions
    ADD COLUMN IF NOT EXISTS tax_display_mode VARCHAR(20) NOT NULL DEFAULT 'exclusive';
ALTER TABLE public.addon_versions
    DROP CONSTRAINT IF EXISTS chk_addon_versions_tax_display_mode;
ALTER TABLE public.addon_versions
    ADD CONSTRAINT chk_addon_versions_tax_display_mode CHECK (tax_display_mode IN ('inclusive', 'exclusive'));

ALTER TABLE public.packages ALTER COLUMN tax_display_mode SET DEFAULT 'exclusive';
ALTER TABLE public.package_versions ALTER COLUMN tax_display_mode SET DEFAULT 'exclusive';

UPDATE public.services         SET tax_display_mode = 'exclusive' WHERE tax_display_mode IS DISTINCT FROM 'exclusive';
UPDATE public.packages         SET tax_display_mode = 'exclusive' WHERE tax_display_mode IS DISTINCT FROM 'exclusive';
UPDATE public.addons           SET tax_display_mode = 'exclusive' WHERE tax_display_mode IS DISTINCT FROM 'exclusive';
UPDATE public.service_versions SET tax_display_mode = 'exclusive' WHERE tax_display_mode IS DISTINCT FROM 'exclusive';
UPDATE public.package_versions SET tax_display_mode = 'exclusive' WHERE tax_display_mode IS DISTINCT FROM 'exclusive';
UPDATE public.addon_versions   SET tax_display_mode = 'exclusive' WHERE tax_display_mode IS DISTINCT FROM 'exclusive';

-- 3. Backfill v1 package_versions verbatim for packages that have no versions yet
INSERT INTO public.package_versions (
    package_id,
    version_number,
    status,
    all_cities,
    city_ids,
    zone_ids,
    validity_days,
    pricing_json,
    included_services_json,
    tax_display_mode,
    published_at,
    published_by
)
SELECT
    p.id,
    1,
    CASE WHEN p.is_active THEN 'published' ELSE 'retired' END,
    TRUE,
    '{}'::uuid[],
    '{}'::uuid[],
    COALESCE(p.validity_days, 30),
    jsonb_strip_nulls(jsonb_build_object(
        'assetType', CASE
            WHEN EXISTS (
                SELECT 1 FROM public.package_items pi JOIN public.services s ON s.id = pi.service_id
                WHERE pi.package_id = p.id AND s.category = 'solar'
            ) AND NOT EXISTS (
                SELECT 1 FROM public.package_items pi JOIN public.services s ON s.id = pi.service_id
                WHERE pi.package_id = p.id AND s.category IN ('dcc', 'car_wash', 'detailing')
            ) THEN 'solar'
            ELSE 'vehicle'
        END,
        'price5Seater', p.price_5_seater,
        'price5PlusSeater', p.price_5_plus_seater,
        'ratePolicy', 'renewal_uses_current_published_with_manual_discount'
    )),
    COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
            'serviceId', pi.service_id,
            'category', s.category,
            'quantity', pi.quantity,
            'frequency', pi.frequency,
            'durationMonths', pi.duration_months
        ))
        FROM public.package_items pi
        JOIN public.services s ON s.id = pi.service_id
        WHERE pi.package_id = p.id
    ), '[]'::jsonb),
    'exclusive',
    CASE WHEN p.is_active THEN CURRENT_TIMESTAMP ELSE NULL END,
    CASE WHEN p.is_active THEN 'migration_069_backfill' ELSE NULL END
FROM public.packages p
WHERE NOT EXISTS (
    SELECT 1 FROM public.package_versions pv WHERE pv.package_id = p.id
);

-- 4. Backfill v1 service_versions for services with 0 versions (preserves existing 2 draft service_versions)
INSERT INTO public.service_versions (
    service_id,
    version_number,
    status,
    all_cities,
    city_ids,
    zone_ids,
    pricing_json,
    config_json,
    tax_display_mode,
    published_at,
    published_by
)
SELECT
    s.id,
    1,
    CASE WHEN s.is_active THEN 'published' ELSE 'retired' END,
    TRUE,
    '{}'::uuid[],
    '{}'::uuid[],
    jsonb_strip_nulls(jsonb_build_object(
        'assetType', CASE WHEN s.category = 'solar' THEN 'solar' ELSE 'vehicle' END,
        'price5Seater', s.price_5_seater,
        'price5PlusSeater', s.price_5_plus_seater
    )),
    jsonb_build_object('category', s.category),
    'exclusive',
    CASE WHEN s.is_active THEN CURRENT_TIMESTAMP ELSE NULL END,
    CASE WHEN s.is_active THEN 'migration_069_backfill' ELSE NULL END
FROM public.services s
WHERE NOT EXISTS (
    SELECT 1 FROM public.service_versions sv WHERE sv.service_id = s.id
);

-- 5. Backfill v1 addon_versions for addons with 0 versions
INSERT INTO public.addon_versions (
    addon_id,
    version_number,
    status,
    all_cities,
    city_ids,
    pricing_json,
    tax_display_mode,
    published_at,
    published_by
)
SELECT
    a.id,
    1,
    CASE WHEN a.is_active THEN 'published' ELSE 'retired' END,
    TRUE,
    '{}'::uuid[],
    jsonb_strip_nulls(jsonb_build_object('basePrice', a.price)),
    'exclusive',
    CASE WHEN a.is_active THEN CURRENT_TIMESTAMP ELSE NULL END,
    CASE WHEN a.is_active THEN 'migration_069_backfill' ELSE NULL END
FROM public.addons a
WHERE NOT EXISTS (
    SELECT 1 FROM public.addon_versions av WHERE av.addon_id = a.id
);

-- 6. Enforce at most ONE published version at a time per catalogue entity
CREATE UNIQUE INDEX IF NOT EXISTS uq_pkg_ver_one_published
    ON public.package_versions (package_id) WHERE status = 'published';

CREATE UNIQUE INDEX IF NOT EXISTS uq_svc_ver_one_published
    ON public.service_versions (service_id) WHERE status = 'published';

CREATE UNIQUE INDEX IF NOT EXISTS uq_addon_ver_one_published
    ON public.addon_versions (addon_id) WHERE status = 'published';

COMMIT;
