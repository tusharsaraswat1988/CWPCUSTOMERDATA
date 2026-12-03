-- =========================================================================
-- MIGRATION 037: SYNC DCC ROUTE STAFF WITH ACTIVE DCC BOOKINGS
-- Backfills route_stops.booking_id (when missing) and aligns
-- public.bookings.assigned_dcc_staff_id with public.routes.staff_id
-- for active DCC vehicle bookings on active routes.
-- =========================================================================

-- 1. Link active route_stops missing booking_id to the latest active DCC booking for that vehicle
UPDATE public.route_stops rs
SET booking_id = match_b.id,
    updated_at = CURRENT_TIMESTAMP
FROM (
  SELECT DISTINCT ON (b.vehicle_id)
         b.vehicle_id,
         b.id
  FROM public.bookings b
  LEFT JOIN public.services svc ON b.service_id = svc.id
  LEFT JOIN public.packages p ON b.package_id = p.id
  WHERE b.status = 'active'
    AND b.asset_type = 'vehicle'
    AND b.vehicle_id IS NOT NULL
    AND (
      b.frequency IN ('daily', 'alternate')
      OR svc.category = 'dcc'
      OR svc.name ILIKE '%Daily Car Cleaning%'
      OR p.name ILIKE '%DCC%'
      OR p.name ILIKE '%Daily Car Cleaning%'
      OR EXISTS (
        SELECT 1
        FROM public.package_items pi
        JOIN public.services s2 ON pi.service_id = s2.id
        WHERE pi.package_id = b.package_id
          AND (s2.category = 'dcc' OR s2.name ILIKE '%Daily Car Cleaning%')
      )
    )
  ORDER BY b.vehicle_id, b.created_at DESC
) match_b
WHERE rs.is_active = TRUE
  AND rs.booking_id IS NULL
  AND rs.vehicle_id = match_b.vehicle_id;

-- 2. Sync active DCC bookings' assigned_dcc_staff_id to the active route's staff_id
UPDATE public.bookings b
SET assigned_dcc_staff_id = r.staff_id,
    updated_at = CURRENT_TIMESTAMP
FROM public.route_stops rs
JOIN public.routes r ON rs.route_id = r.id
WHERE rs.is_active = TRUE
  AND r.is_active = TRUE
  AND b.status = 'active'
  AND b.asset_type = 'vehicle'
  AND b.assigned_dcc_staff_id IS DISTINCT FROM r.staff_id
  AND (rs.booking_id = b.id OR b.vehicle_id = rs.vehicle_id)
  AND (
    b.frequency IN ('daily', 'alternate')
    OR EXISTS (
      SELECT 1 FROM public.services s
      WHERE s.id = b.service_id AND (s.category = 'dcc' OR s.name ILIKE '%Daily Car Cleaning%')
    )
    OR EXISTS (
      SELECT 1 FROM public.packages p
      WHERE p.id = b.package_id AND (p.name ILIKE '%DCC%' OR p.name ILIKE '%Daily Car Cleaning%')
    )
    OR EXISTS (
      SELECT 1
      FROM public.package_items pi
      JOIN public.services s2 ON pi.service_id = s2.id
      WHERE pi.package_id = b.package_id
        AND (s2.category = 'dcc' OR s2.name ILIKE '%Daily Car Cleaning%')
    )
  );
