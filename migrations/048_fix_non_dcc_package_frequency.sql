-- Migration 048: Normalize mistakenly assigned 'daily'/'alternate' frequencies on non-DCC packages, bookings, and consumables.
-- Root cause:
--   1. Package editor defaulted newly created package items to frequency='daily' even for car_wash/detailing/solar services.
--   2. Booking creation inherited items[0].frequency without checking hasDcc.
--   3. Non-DCC bookings with frequency='daily' were then misclassified as DCC in Customer-Wise Bookings and Customers list.

-- 1. Fix non-DCC package_items that were erroneously saved with daily/alternate frequency
UPDATE public.package_items pi
SET frequency = 'one_time'
FROM public.services s
WHERE s.id = pi.service_id
  AND s.category <> 'dcc'
  AND s.name NOT ILIKE '%Daily Car Cleaning%'
  AND pi.frequency IN ('daily', 'alternate');

-- 2. Fix non-DCC bookings (no DCC service, no DCC package item, no active route stop) erroneously saved with daily/alternate frequency
UPDATE public.bookings b
SET frequency = 'one_time',
    updated_at = CURRENT_TIMESTAMP
WHERE b.frequency IN ('daily', 'alternate')
  AND NOT EXISTS (
    SELECT 1 FROM public.services s
    WHERE s.id = b.service_id
      AND (s.category = 'dcc' OR s.name ILIKE '%Daily Car Cleaning%')
  )
  AND NOT EXISTS (
    SELECT 1 FROM public.packages p
    WHERE p.id = b.package_id
      AND (p.name ILIKE '%DCC%' OR p.name ILIKE '%Daily Car Cleaning%')
  )
  AND NOT EXISTS (
    SELECT 1 FROM public.package_items pi
    JOIN public.services s2 ON s2.id = pi.service_id
    WHERE pi.package_id = b.package_id
      AND (s2.category = 'dcc' OR s2.name ILIKE '%Daily Car Cleaning%')
  )
  AND NOT EXISTS (
    SELECT 1 FROM public.route_stops rs
    WHERE rs.booking_id = b.id
      AND rs.is_active = TRUE
  );

-- 3. Fix non-DCC booking_consumables erroneously marked as dcc_recurring / daily / alternate
UPDATE public.booking_consumables bc
SET cadence_mode = 'credit_pack',
    frequency = 'one_time',
    interval_days = CASE
      WHEN bc.total_qty > 1 AND bc.valid_from IS NOT NULL AND bc.valid_until IS NOT NULL AND bc.valid_until > bc.valid_from
        THEN GREATEST(1, FLOOR((bc.valid_until - bc.valid_from)::numeric / bc.total_qty)::integer)
      ELSE NULL
    END,
    updated_at = CURRENT_TIMESTAMP
WHERE bc.service_category IN ('car_wash', 'detailing', 'solar')
  AND (bc.cadence_mode = 'dcc_recurring' OR bc.frequency IN ('daily', 'alternate'));
