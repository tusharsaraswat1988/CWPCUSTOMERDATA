-- =========================================================================
-- Migration 076: Database Architecture 2.0 — Clean-Slate Reconciliation
-- Retires 28 legacy/unused tables (retaining staff_attendance_locations),
-- drops obsolete legacy FK columns, and restores missing canonical 001/050
-- unique indexes and constraints.
-- =========================================================================

BEGIN;

-- 1. Drop obsolete legacy FK columns from canonical tables
ALTER TABLE public.route_stops
    DROP COLUMN IF EXISTS subscription_id,
    DROP COLUMN IF EXISTS subscription_vehicle_id;

ALTER TABLE public.service_jobs
    DROP COLUMN IF EXISTS package_id;

ALTER TABLE public.staff
    DROP COLUMN IF EXISTS staff_type_id;

ALTER TABLE public.packages
    DROP COLUMN IF EXISTS vehicle_segment_id;

-- 2. Drop 16 retired LEGACY_ACTIVE_DEPENDENCY tables (after backend decoupling)
DROP TABLE IF EXISTS public.hybrid_membership_renewal_components CASCADE;
DROP TABLE IF EXISTS public.hybrid_membership_renewals CASCADE;
DROP TABLE IF EXISTS public.hybrid_membership_events CASCADE;
DROP TABLE IF EXISTS public.hybrid_membership_components CASCADE;
DROP TABLE IF EXISTS public.hybrid_memberships CASCADE;
DROP TABLE IF EXISTS public.hybrid_packages CASCADE;
DROP TABLE IF EXISTS public.staff_route_sequences CASCADE;
DROP TABLE IF EXISTS public.staff_assignments CASCADE;
DROP TABLE IF EXISTS public.service_logs CASCADE;
DROP TABLE IF EXISTS public.subscription_vehicles CASCADE;
DROP TABLE IF EXISTS public.subscriptions CASCADE;
DROP TABLE IF EXISTS public.customer_packages CASCADE;
DROP TABLE IF EXISTS public.staff_type_service_capabilities CASCADE;
DROP TABLE IF EXISTS public.staff_type_addon_capabilities CASCADE;
DROP TABLE IF EXISTS public.staff_types CASCADE;
DROP TABLE IF EXISTS public.vehicle_segments CASCADE;

-- 3. Drop 12 retired LEGACY_UNUSED_CANDIDATE tables
DROP TABLE IF EXISTS public.entity_marketing_tags CASCADE;
DROP TABLE IF EXISTS public.marketing_tags CASCADE;
DROP TABLE IF EXISTS public.package_redemption_logs CASCADE;
DROP TABLE IF EXISTS public.package_addons CASCADE;
DROP TABLE IF EXISTS public.package_benefits CASCADE;
DROP TABLE IF EXISTS public.package_pricing_rules CASCADE;
DROP TABLE IF EXISTS public.addon_service_applicability CASCADE;
DROP TABLE IF EXISTS public.holiday_blackouts CASCADE;
DROP TABLE IF EXISTS public.legacy_service_mapping CASCADE;
DROP TABLE IF EXISTS public.service_executions CASCADE;
DROP TABLE IF EXISTS public.solar_verifications CASCADE;
DROP TABLE IF EXISTS public.leads CASCADE;

-- 4. Restore missing canonical partial unique indexes & constraints from 001 / 050
-- Ensure at most one active primary location per customer before enforcing uq_locations_one_primary
WITH ranked_primary AS (
    SELECT id,
           ROW_NUMBER() OVER (PARTITION BY customer_id ORDER BY created_at ASC, id ASC) AS rn
    FROM public.service_locations
    WHERE is_primary = TRUE AND deleted_at IS NULL
)
UPDATE public.service_locations sl
SET is_primary = FALSE, updated_at = CURRENT_TIMESTAMP
FROM ranked_primary rp
WHERE sl.id = rp.id AND rp.rn > 1;

CREATE UNIQUE INDEX IF NOT EXISTS uq_locations_one_primary
    ON public.service_locations (customer_id)
    WHERE is_primary = TRUE AND deleted_at IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_vehicles_cust_reg
    ON public.vehicles (customer_id, UPPER(TRIM(registration_no)))
    WHERE deleted_at IS NULL AND registration_no IS NOT NULL AND TRIM(registration_no) <> '';

CREATE UNIQUE INDEX IF NOT EXISTS uq_route_stops_active_vehicle
    ON public.route_stops (vehicle_id)
    WHERE is_active = TRUE;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'uq_zones_city_code' AND connamespace = 'public'::regnamespace
    ) THEN
        ALTER TABLE public.zones
            ADD CONSTRAINT uq_zones_city_code UNIQUE (city_id, code);
    END IF;
END $$;

COMMIT;
