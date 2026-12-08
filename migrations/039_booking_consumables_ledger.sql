-- =========================================================================
-- Migration 039: Per-Item Service Consumables Ledger (Phase 3)
-- Tracks independent consumable balances, cadence, and next_due_date
-- per (booking_id, service_id) across DCC, Car Wash, Solar, and Detailing.
-- =========================================================================

CREATE TABLE IF NOT EXISTS public.booking_consumables (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    booking_id UUID NOT NULL REFERENCES public.bookings(id) ON DELETE CASCADE,
    customer_id UUID NOT NULL REFERENCES public.customers(id) ON DELETE RESTRICT,
    service_id UUID NOT NULL REFERENCES public.services(id) ON DELETE RESTRICT,
    service_category VARCHAR(20) NOT NULL CHECK (service_category IN ('dcc', 'car_wash', 'solar', 'detailing')),
    cadence_mode VARCHAR(25) NOT NULL CHECK (cadence_mode IN ('dcc_recurring', 'cadence_scheduled', 'credit_pack')),
    frequency VARCHAR(20) NULL CHECK (
        frequency IS NULL OR frequency IN ('daily', 'alternate', 'weekly', 'biweekly', 'monthly', 'one_time')
    ),
    interval_days INTEGER NULL CHECK (interval_days IS NULL OR interval_days > 0),
    total_qty INTEGER NOT NULL DEFAULT 1 CHECK (total_qty >= 0),
    reserved_qty INTEGER NOT NULL DEFAULT 0 CHECK (reserved_qty >= 0),
    consumed_qty INTEGER NOT NULL DEFAULT 0 CHECK (consumed_qty >= 0),
    valid_from DATE NOT NULL DEFAULT CURRENT_DATE,
    valid_until DATE NULL,
    last_completed_at TIMESTAMPTZ NULL,
    next_due_date DATE NULL,
    preferred_staff_id UUID NULL REFERENCES public.staff(id) ON DELETE SET NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'exhausted', 'expired', 'cancelled')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_booking_consumables_booking_svc UNIQUE (booking_id, service_id)
);

CREATE INDEX IF NOT EXISTS idx_booking_consumables_customer_status
    ON public.booking_consumables (customer_id, status);

CREATE INDEX IF NOT EXISTS idx_booking_consumables_due
    ON public.booking_consumables (next_due_date)
    WHERE status = 'active' AND next_due_date IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_booking_consumables_booking
    ON public.booking_consumables (booking_id);

-- Backfill from existing package-based bookings
INSERT INTO public.booking_consumables (
    booking_id, customer_id, service_id, service_category, cadence_mode,
    frequency, interval_days, total_qty, reserved_qty, consumed_qty,
    valid_from, valid_until, next_due_date, preferred_staff_id, status
)
SELECT
    b.id,
    b.customer_id,
    pi.service_id,
    svc.category,
    CASE
      WHEN svc.category = 'dcc' OR pi.frequency IN ('daily', 'alternate') THEN 'dcc_recurring'
      WHEN COALESCE(pi.frequency, b.frequency) IN ('weekly', 'biweekly', 'monthly') THEN 'cadence_scheduled'
      ELSE 'credit_pack'
    END AS cadence_mode,
    COALESCE(pi.frequency, b.frequency, 'one_time') AS frequency,
    CASE
      WHEN COALESCE(pi.frequency, b.frequency) = 'daily' THEN 1
      WHEN COALESCE(pi.frequency, b.frequency) = 'alternate' THEN 2
      WHEN COALESCE(pi.frequency, b.frequency) = 'weekly' THEN 7
      WHEN COALESCE(pi.frequency, b.frequency) = 'biweekly' THEN 14
      WHEN COALESCE(pi.frequency, b.frequency) = 'monthly' THEN 30
      WHEN pi.quantity > 1 AND b.end_date IS NOT NULL AND b.end_date > b.start_date
        THEN GREATEST(1, ((b.end_date - b.start_date) / pi.quantity))
      ELSE NULL
    END AS interval_days,
    CASE WHEN svc.category = 'dcc' THEN 0 ELSE pi.quantity END AS total_qty,
    0 AS reserved_qty,
    CASE
      WHEN svc.category = 'dcc' THEN 0
      ELSE GREATEST(0, LEAST(pi.quantity, COALESCE(b.total_count, pi.quantity) - COALESCE(b.remaining_count, pi.quantity)))
    END AS consumed_qty,
    b.start_date,
    b.end_date,
    CASE
      WHEN svc.category = 'dcc' THEN b.start_date
      WHEN COALESCE(b.remaining_count, pi.quantity) > 0 THEN b.start_date
      ELSE NULL
    END AS next_due_date,
    b.assigned_dcc_staff_id,
    CASE
      WHEN b.status = 'cancelled' THEN 'cancelled'
      WHEN b.status = 'expired' THEN 'expired'
      WHEN svc.category <> 'dcc' AND COALESCE(b.remaining_count, pi.quantity) <= 0 THEN 'exhausted'
      ELSE 'active'
    END AS status
FROM public.bookings b
JOIN public.package_items pi ON b.package_id = pi.package_id
JOIN public.services svc ON pi.service_id = svc.id
WHERE b.package_id IS NOT NULL
ON CONFLICT (booking_id, service_id) DO NOTHING;

-- Backfill from direct service-based bookings (no package_id)
INSERT INTO public.booking_consumables (
    booking_id, customer_id, service_id, service_category, cadence_mode,
    frequency, interval_days, total_qty, reserved_qty, consumed_qty,
    valid_from, valid_until, next_due_date, preferred_staff_id, status
)
SELECT
    b.id,
    b.customer_id,
    b.service_id,
    svc.category,
    CASE
      WHEN svc.category = 'dcc' OR b.frequency IN ('daily', 'alternate') THEN 'dcc_recurring'
      WHEN b.frequency IN ('weekly', 'biweekly', 'monthly') THEN 'cadence_scheduled'
      ELSE 'credit_pack'
    END AS cadence_mode,
    COALESCE(b.frequency, 'one_time'),
    CASE
      WHEN b.frequency = 'daily' THEN 1
      WHEN b.frequency = 'alternate' THEN 2
      WHEN b.frequency = 'weekly' THEN 7
      WHEN b.frequency = 'biweekly' THEN 14
      WHEN b.frequency = 'monthly' THEN 30
      ELSE NULL
    END AS interval_days,
    CASE WHEN svc.category = 'dcc' THEN 0 ELSE GREATEST(1, COALESCE(b.total_count, 1)) END,
    0,
    CASE
      WHEN svc.category = 'dcc' THEN 0
      ELSE GREATEST(0, COALESCE(b.total_count, 1) - COALESCE(b.remaining_count, 0))
    END,
    b.start_date,
    b.end_date,
    CASE
      WHEN svc.category = 'dcc' THEN b.start_date
      WHEN COALESCE(b.remaining_count, 0) > 0 THEN b.start_date
      ELSE NULL
    END,
    b.assigned_dcc_staff_id,
    CASE
      WHEN b.status = 'cancelled' THEN 'cancelled'
      WHEN b.status = 'expired' THEN 'expired'
      WHEN svc.category <> 'dcc' AND COALESCE(b.remaining_count, 0) <= 0 THEN 'exhausted'
      ELSE 'active'
    END
FROM public.bookings b
JOIN public.services svc ON b.service_id = svc.id
WHERE b.package_id IS NULL AND b.service_id IS NOT NULL
ON CONFLICT (booking_id, service_id) DO NOTHING;
