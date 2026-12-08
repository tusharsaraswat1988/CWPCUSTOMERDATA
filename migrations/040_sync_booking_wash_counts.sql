-- Migration 040: Sync active booking total_count, remaining_count, and booking_consumables.total_qty
-- Fixes cases where a package (e.g. "Daily Car Cleaning + 2 Wash") had bookings created with DEFAULT 1
-- or package_items.quantity was increased after booking creation.

-- 1. Sync booking_consumables.total_qty up to match package_items.quantity for active bookings
UPDATE public.booking_consumables bc
SET total_qty = pi.quantity,
    status = CASE
      WHEN (pi.quantity - bc.consumed_qty - bc.reserved_qty) > 0 THEN 'active'
      ELSE bc.status
    END,
    updated_at = CURRENT_TIMESTAMP
FROM public.bookings b
JOIN public.package_items pi ON pi.package_id = b.package_id
JOIN public.services s ON s.id = pi.service_id
WHERE bc.booking_id = b.id
  AND bc.service_id = pi.service_id
  AND b.status = 'active'
  AND s.category IN ('car_wash', 'detailing', 'solar')
  AND pi.quantity > bc.total_qty;

-- 2. Sync public.bookings total_count and remaining_count up to match non-DCC package_items sum
WITH pkg_totals AS (
  SELECT pi.package_id,
         COALESCE(SUM(pi.quantity), 0)::integer AS pkg_qty
  FROM public.package_items pi
  JOIN public.services s ON s.id = pi.service_id
  WHERE s.category IN ('car_wash', 'detailing', 'solar')
  GROUP BY pi.package_id
)
UPDATE public.bookings b
SET total_count = pt.pkg_qty,
    remaining_count = LEAST(pt.pkg_qty, b.remaining_count + (pt.pkg_qty - b.total_count)),
    updated_at = CURRENT_TIMESTAMP
FROM pkg_totals pt
WHERE b.package_id = pt.package_id
  AND b.status = 'active'
  AND pt.pkg_qty > 0
  AND b.total_count < pt.pkg_qty;

-- 3. Also ensure bookings.total_count / remaining_count reflect non-DCC booking_consumables if higher
WITH bc_totals AS (
  SELECT bc.booking_id,
         COALESCE(SUM(bc.total_qty), 0)::integer AS total_qty,
         COALESCE(SUM(GREATEST(0, bc.total_qty - bc.consumed_qty - bc.reserved_qty)), 0)::integer AS rem_qty
  FROM public.booking_consumables bc
  WHERE bc.service_category IN ('car_wash', 'detailing', 'solar')
  GROUP BY bc.booking_id
)
UPDATE public.bookings b
SET total_count = bt.total_qty,
    remaining_count = LEAST(bt.total_qty, GREATEST(b.remaining_count, bt.rem_qty)),
    updated_at = CURRENT_TIMESTAMP
FROM bc_totals bt
WHERE b.id = bt.booking_id
  AND b.status = 'active'
  AND bt.total_qty > 0
  AND b.total_count < bt.total_qty;
