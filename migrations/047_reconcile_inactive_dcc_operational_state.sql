-- =========================================================================
-- MIGRATION 047: RECONCILE INACTIVE DCC OPERATIONAL STATE
-- Cleans up orphaned route_stops, pending auto_generated dcc_daily_jobs,
-- and stale assigned_dcc_staff_id left behind by cancelled/expired/deleted
-- bookings, vehicles, or customers prior to lifecycle cascade enforcement.
-- =========================================================================

-- 1. Re-link active route_stops pointing to an inactive booking if the
--    same vehicle has a newer active DCC booking.
WITH active_dcc AS (
    SELECT DISTINCT ON (b2.vehicle_id)
           b2.vehicle_id,
           b2.id AS active_booking_id
    FROM public.bookings b2
    LEFT JOIN public.services svc2 ON b2.service_id = svc2.id
    LEFT JOIN public.packages pkg2 ON b2.package_id = pkg2.id
    WHERE b2.status = 'active'
      AND b2.vehicle_id IS NOT NULL
      AND (
          b2.frequency IN ('daily', 'alternate')
          OR svc2.category = 'dcc'
          OR svc2.name ILIKE '%Daily Car Cleaning%'
          OR pkg2.name ILIKE '%DCC%'
          OR pkg2.name ILIKE '%Daily Car Cleaning%'
          OR EXISTS (
              SELECT 1
              FROM public.package_items pi2
              JOIN public.services s3 ON pi2.service_id = s3.id
              WHERE pi2.package_id = b2.package_id
                AND (s3.category = 'dcc' OR s3.name ILIKE '%Daily Car Cleaning%')
          )
      )
    ORDER BY b2.vehicle_id, b2.created_at DESC
)
UPDATE public.route_stops rs
SET booking_id = ad.active_booking_id,
    updated_at = CURRENT_TIMESTAMP
FROM active_dcc ad, public.bookings old_b
WHERE rs.is_active = TRUE
  AND rs.vehicle_id = ad.vehicle_id
  AND rs.booking_id = old_b.id
  AND old_b.status <> 'active';

-- 2. Remove active route_stops for deleted/inactive vehicles/customers,
--    inactive bookings, or stops with no active DCC booking/subscription.
DELETE FROM public.route_stops rs
WHERE rs.is_active = TRUE
  AND (
      NOT EXISTS (
          SELECT 1
          FROM public.vehicles v
          JOIN public.customers c ON v.customer_id = c.id
          WHERE v.id = rs.vehicle_id
            AND v.deleted_at IS NULL
            AND v.is_active = TRUE
            AND c.deleted_at IS NULL
      )
      OR EXISTS (
          SELECT 1
          FROM public.bookings b
          WHERE b.id = rs.booking_id
            AND b.status <> 'active'
      )
      OR (
          rs.booking_id IS NULL
          AND NOT EXISTS (
              SELECT 1
              FROM public.bookings b2
              LEFT JOIN public.services svc2 ON b2.service_id = svc2.id
              LEFT JOIN public.packages pkg2 ON b2.package_id = pkg2.id
              WHERE b2.vehicle_id = rs.vehicle_id
                AND b2.status = 'active'
                AND (
                    b2.frequency IN ('daily', 'alternate')
                    OR svc2.category = 'dcc'
                    OR svc2.name ILIKE '%Daily Car Cleaning%'
                    OR pkg2.name ILIKE '%DCC%'
                    OR pkg2.name ILIKE '%Daily Car Cleaning%'
                    OR EXISTS (
                        SELECT 1
                        FROM public.package_items pi2
                        JOIN public.services s3 ON pi2.service_id = s3.id
                        WHERE pi2.package_id = b2.package_id
                          AND (s3.category = 'dcc' OR s3.name ILIKE '%Daily Car Cleaning%')
                    )
                )
          )
          AND NOT EXISTS (
              SELECT 1
              FROM public.subscription_vehicles sv
              JOIN public.subscriptions s ON s.id = sv.subscription_id
              WHERE sv.vehicle_id = rs.vehicle_id
                AND s.deleted_at IS NULL
                AND s.status = 'active'
                AND s.service_category_id = 'daily_car_cleaning'
          )
      )
  );

-- 3. Two-phase recompact active route_stops sequence_order (1..N) per route
DO $$
DECLARE
    max_seq INTEGER := 0;
BEGIN
    SELECT COALESCE(MAX(sequence_order), 0) INTO max_seq FROM public.route_stops;

    WITH ranked AS (
        SELECT id,
               ROW_NUMBER() OVER (PARTITION BY route_id ORDER BY sequence_order ASC, created_at ASC, id ASC) AS rn
        FROM public.route_stops
        WHERE is_active = TRUE
    )
    UPDATE public.route_stops rs
    SET sequence_order = max_seq + 1000000 + r.rn
    FROM ranked r
    WHERE rs.id = r.id;

    WITH ranked AS (
        SELECT id,
               ROW_NUMBER() OVER (PARTITION BY route_id ORDER BY sequence_order ASC, created_at ASC, id ASC) AS rn
        FROM public.route_stops
        WHERE is_active = TRUE
    )
    UPDATE public.route_stops rs
    SET sequence_order = r.rn,
        updated_at = CURRENT_TIMESTAMP
    FROM ranked r
    WHERE rs.id = r.id;
END $$;

-- 4. Purge orphaned uncompleted auto_generated dcc_daily_jobs (today IST onward)
--    without touching completed / car_not_available / missed historical logs.
DELETE FROM public.dcc_daily_jobs dj
WHERE dj.status = 'auto_generated'
  AND dj.actual_staff_id IS NULL
  AND dj.photo_url IS NULL
  AND dj.job_date >= (NOW() AT TIME ZONE 'Asia/Kolkata')::date
  AND (
      EXISTS (
          SELECT 1
          FROM public.vehicles v
          JOIN public.customers c ON v.customer_id = c.id
          WHERE v.id = dj.vehicle_id
            AND (v.deleted_at IS NOT NULL OR v.is_active = FALSE OR c.deleted_at IS NOT NULL)
      )
      OR EXISTS (
          SELECT 1
          FROM public.bookings b
          WHERE b.id = dj.booking_id
            AND b.status <> 'active'
      )
      OR (
          dj.booking_id IS NULL
          AND NOT EXISTS (
              SELECT 1
              FROM public.bookings b2
              LEFT JOIN public.services svc2 ON b2.service_id = svc2.id
              LEFT JOIN public.packages pkg2 ON b2.package_id = pkg2.id
              WHERE b2.vehicle_id = dj.vehicle_id
                AND b2.status = 'active'
                AND (
                    b2.frequency IN ('daily', 'alternate')
                    OR svc2.category = 'dcc'
                    OR svc2.name ILIKE '%Daily Car Cleaning%'
                    OR pkg2.name ILIKE '%DCC%'
                    OR pkg2.name ILIKE '%Daily Car Cleaning%'
                    OR EXISTS (
                        SELECT 1
                        FROM public.package_items pi2
                        JOIN public.services s3 ON pi2.service_id = s3.id
                        WHERE pi2.package_id = b2.package_id
                          AND (s3.category = 'dcc' OR s3.name ILIKE '%Daily Car Cleaning%')
                    )
                )
          )
          AND NOT EXISTS (
              SELECT 1
              FROM public.subscription_vehicles sv
              JOIN public.subscriptions s ON s.id = sv.subscription_id
              WHERE sv.vehicle_id = dj.vehicle_id
                AND s.deleted_at IS NULL
                AND s.status = 'active'
                AND s.service_category_id = 'daily_car_cleaning'
          )
      )
  );

-- 5. Clear stale assigned_dcc_staff_id on cancelled/expired bookings
UPDATE public.bookings
SET assigned_dcc_staff_id = NULL,
    updated_at = CURRENT_TIMESTAMP
WHERE status IN ('cancelled', 'expired')
  AND assigned_dcc_staff_id IS NOT NULL;
