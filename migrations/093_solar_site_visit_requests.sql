-- 093_solar_site_visit_requests.sql
-- Pre-sale Site Visit / Survey requests for 101+ panel (negotiated quote) Solar jobs.
-- D-18: Staff PWA /me/* routes only read/write operational survey fields (never pricing/quote amounts).

CREATE TABLE IF NOT EXISTS public.solar_site_visit_requests (
  id TEXT PRIMARY KEY,
  request_number TEXT UNIQUE,
  customer_id TEXT NOT NULL,
  solar_installation_id TEXT,
  target_kind TEXT NOT NULL CHECK (target_kind IN ('packages', 'services')),
  target_version_id TEXT NOT NULL,
  target_plan_name TEXT,
  requested_panel_count INTEGER NOT NULL CHECK (requested_panel_count >= 1),
  status TEXT NOT NULL DEFAULT 'requested'
    CHECK (status IN ('requested', 'assigned', 'visited', 'quoted', 'converted', 'cancelled')),
  assigned_staff_id TEXT,
  scheduled_date DATE,
  scheduled_time TEXT,
  request_notes TEXT,

  -- Operational survey fields (Staff PWA / Admin)
  verified_panel_count INTEGER CHECK (verified_panel_count IS NULL OR verified_panel_count >= 1),
  roof_access_type TEXT,
  water_available BOOLEAN,
  inverter_condition TEXT,
  cleaning_difficulty TEXT CHECK (cleaning_difficulty IS NULL OR cleaning_difficulty IN ('easy', 'moderate', 'difficult')),
  survey_notes TEXT,
  survey_photo_url TEXT,
  survey_submitted_at TIMESTAMPTZ,
  survey_submitted_by TEXT,

  -- Admin commercial approval / quote link (NEVER exposed to Staff PWA)
  quote_id TEXT,
  approved_amount NUMERIC(12,2),
  approval_reason TEXT,
  approved_by TEXT,
  approved_at TIMESTAMPTZ,

  requested_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_solar_svr_status ON public.solar_site_visit_requests(status, scheduled_date);
CREATE INDEX IF NOT EXISTS idx_solar_svr_staff ON public.solar_site_visit_requests(assigned_staff_id, status);
CREATE INDEX IF NOT EXISTS idx_solar_svr_customer ON public.solar_site_visit_requests(customer_id);
