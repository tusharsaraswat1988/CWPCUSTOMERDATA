-- Immutable route-change warning snapshots; never counted as work or entitlement.
CREATE TABLE IF NOT EXISTS public.dcc_stop_notices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_type text NOT NULL CHECK (source_type IN ('contract','booking')),
  source_id uuid NOT NULL,
  business_unit_id uuid,
  city_id uuid,
  route_id uuid NOT NULL,
  route_stop_id uuid NOT NULL,
  staff_id uuid NOT NULL,
  customer_id uuid NOT NULL,
  vehicle_id uuid NOT NULL,
  sequence_order integer NOT NULL,
  customer_name text NOT NULL,
  registration_no text NOT NULL,
  reason_type text NOT NULL CHECK(reason_type IN ('cancelled','expired')),
  effective_date date NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(source_type,source_id,route_stop_id,staff_id)
);
CREATE INDEX IF NOT EXISTS idx_dcc_stop_notices_staff_date ON public.dcc_stop_notices(staff_id,effective_date);
CREATE INDEX IF NOT EXISTS idx_dcc_stop_notices_source ON public.dcc_stop_notices(source_type,source_id);
CREATE TABLE IF NOT EXISTS public.dcc_stop_notice_acknowledgements (
  notice_id uuid NOT NULL REFERENCES public.dcc_stop_notices(id) ON DELETE RESTRICT,
  acknowledged_on date NOT NULL,
  acknowledged_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(notice_id,acknowledged_on)
);
