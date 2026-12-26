-- Detailed record reads require separate explicit scope authorization; no existing token scopes expanded.
INSERT INTO public.ai_capabilities(capability_key,business_title,business_description,department,risk_level,lifecycle,execution_enabled,last_verified_at) VALUES
('crm.customers.search','customer_search','Search non-archived customers and leads by name or customer code; maximum 20 records.','CRM','low','available',TRUE,clock_timestamp()),
('crm.customers.detail','customer_detail','Retrieve a scoped CRM record and up to 20 recent bookings.','CRM','low','available',TRUE,clock_timestamp()),
('crm.leads.pipeline','lead_pipeline_summary','Summarize non-archived leads by stage.','CRM','low','available',TRUE,clock_timestamp()),
('ops.jobs.today.summary','today_job_status_summary','Summarize today''s service jobs by status (IST).','Operations','low','available',TRUE,clock_timestamp())
ON CONFLICT(capability_key) DO NOTHING;
