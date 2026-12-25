-- CWP Universal AI Gateway - Phase 1 foundation (additive, no production agents enabled).
-- Tables are intentionally separate from legacy customer/finance/staff domain records.
CREATE TABLE IF NOT EXISTS public.ai_agent_connections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_code VARCHAR(48) NOT NULL UNIQUE,
  display_name VARCHAR(120) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'disabled' CHECK (status IN ('disabled','pending','active','suspended','revoked')),
  read_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  write_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  verified_owner_auth BOOLEAN NOT NULL DEFAULT FALSE,
  permission_scopes JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(permission_scopes) = 'array'),
  last_used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT ai_agent_write_requires_verified_owner CHECK (NOT write_enabled OR (status = 'active' AND verified_owner_auth))
);
CREATE TABLE IF NOT EXISTS public.ai_capabilities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  capability_key VARCHAR(120) NOT NULL UNIQUE,
  business_title VARCHAR(200) NOT NULL,
  business_description TEXT NOT NULL DEFAULT '',
  department VARCHAR(80) NOT NULL,
  permission_key VARCHAR(120),
  lifecycle VARCHAR(24) NOT NULL DEFAULT 'unverified' CHECK (lifecycle IN ('unverified','available','partial','missing','disabled')),
  risk_level VARCHAR(16) NOT NULL DEFAULT 'high' CHECK (risk_level IN ('low','medium','high','critical')),
  execution_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  registry_version VARCHAR(64),
  last_verified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT ai_capability_verified_execution CHECK (NOT execution_enabled OR (lifecycle = 'available' AND last_verified_at IS NOT NULL))
);
CREATE TABLE IF NOT EXISTS public.ai_operation_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  external_request_id VARCHAR(160),
  agent_id UUID REFERENCES public.ai_agent_connections(id) ON DELETE RESTRICT,
  business_unit_id UUID REFERENCES public.business_units(id) ON DELETE RESTRICT,
  actor_admin_id UUID REFERENCES public.admin_users(id) ON DELETE RESTRICT,
  capability_key VARCHAR(120),
  business_summary VARCHAR(300) NOT NULL,
  risk_level VARCHAR(16) NOT NULL CHECK (risk_level IN ('low','medium','high','critical')),
  status VARCHAR(24) NOT NULL DEFAULT 'received' CHECK (status IN ('received','blocked','pending_approval','approved','running','completed','failed','reversed','partially_reversed')),
  approval_reference VARCHAR(160),
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at TIMESTAMPTZ,
  reversal_of UUID REFERENCES public.ai_operation_requests(id) ON DELETE RESTRICT,
  CONSTRAINT ai_operation_agent_request_unique UNIQUE (agent_id, external_request_id)
);
CREATE INDEX IF NOT EXISTS idx_ai_operation_requests_timeline ON public.ai_operation_requests(occurred_at DESC, id);
CREATE INDEX IF NOT EXISTS idx_ai_operation_requests_status ON public.ai_operation_requests(status, occurred_at DESC);
CREATE TABLE IF NOT EXISTS public.ai_operation_events (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  operation_id UUID NOT NULL REFERENCES public.ai_operation_requests(id) ON DELETE RESTRICT,
  event_kind VARCHAR(50) NOT NULL,
  business_description VARCHAR(500) NOT NULL,
  affected_entity_type VARCHAR(80),
  affected_entity_id VARCHAR(120),
  change_summary JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(change_summary) = 'object'),
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_ai_operation_events_operation ON public.ai_operation_events(operation_id, recorded_at);
CREATE TABLE IF NOT EXISTS public.business_capability_gaps (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_title VARCHAR(220) NOT NULL,
  department VARCHAR(80) NOT NULL,
  business_objective TEXT NOT NULL,
  current_limitation TEXT NOT NULL,
  expected_outcome TEXT NOT NULL,
  example_scenario TEXT,
  business_impact TEXT,
  temporary_workaround TEXT,
  priority VARCHAR(16) NOT NULL DEFAULT 'medium' CHECK (priority IN ('critical','high','medium','low')),
  status VARCHAR(28) NOT NULL DEFAULT 'identified' CHECK (status IN ('identified','under_review','approved','planned','in_development','testing','deployed','verified_resolved','rejected')),
  occurrence_count INTEGER NOT NULL DEFAULT 0 CHECK (occurrence_count >= 0),
  business_unit_id UUID REFERENCES public.business_units(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_business_capability_gaps_review ON public.business_capability_gaps(status, priority, updated_at DESC);
CREATE TABLE IF NOT EXISTS public.business_gap_incidents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  gap_id UUID NOT NULL REFERENCES public.business_capability_gaps(id) ON DELETE RESTRICT,
  operation_id UUID REFERENCES public.ai_operation_requests(id) ON DELETE RESTRICT,
  business_unit_id UUID REFERENCES public.business_units(id) ON DELETE RESTRICT,
  incident_summary VARCHAR(500) NOT NULL,
  original_intent_summary TEXT NOT NULL,
  failure_classification VARCHAR(32) NOT NULL CHECK (failure_classification IN ('capability_missing','capability_partial','permission_denied','temporary_failure','unclear_request','other')),
  source_provider VARCHAR(48),
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_business_gap_incidents_gap ON public.business_gap_incidents(gap_id, occurred_at DESC);
-- Keep event/incident history append-only; any recovery is a new operation.
CREATE OR REPLACE FUNCTION public.cwp_ai_prevent_history_mutation() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'AI history is append-only';
END;
$$;
DROP TRIGGER IF EXISTS ai_operation_events_append_only ON public.ai_operation_events;
CREATE TRIGGER ai_operation_events_append_only BEFORE UPDATE OR DELETE ON public.ai_operation_events FOR EACH ROW EXECUTE FUNCTION public.cwp_ai_prevent_history_mutation();
DROP TRIGGER IF EXISTS business_gap_incidents_append_only ON public.business_gap_incidents;
CREATE TRIGGER business_gap_incidents_append_only BEFORE UPDATE OR DELETE ON public.business_gap_incidents FOR EACH ROW EXECUTE FUNCTION public.cwp_ai_prevent_history_mutation();

-- Catalog entries are placeholders ONLY; no credentials, approvals or live integrations.
INSERT INTO public.ai_agent_connections (provider_code, display_name)
VALUES ('openai_chatgpt','ChatGPT'),('google_gemini','Google Gemini'),
       ('meta_ai','Meta AI'),('whatsapp_agent','WhatsApp Agent')
ON CONFLICT (provider_code) DO NOTHING;
-- Capability inventory starts unverified and unexecutable. No unsupported claims of readiness.
INSERT INTO public.ai_capabilities (capability_key,business_title,business_description,department,permission_key,risk_level)
VALUES
 ('crm.leads.create','Create a new business lead','Add a prospective customer after validating identity.','CRM','crm.leads.write','medium'),
 ('crm.customers.read','View customer details','Find permitted customer information and history.','CRM','crm.customers.read','medium'),
 ('ops.staff.assign','Assign cleaning to staff','Check workload, availability and location before assigning a job.','Operations','workforce.operations.assign','high'),
 ('finance.dues.view','Check outstanding dues','Report customer dues from the authoritative finance ledger.','Finance','finance.ar.view','medium'),
 ('finance.payment.record','Record customer payment','Verify evidence and approve financial changes before recording.','Finance','finance.payment.record','critical')
ON CONFLICT (capability_key) DO NOTHING;
