INSERT INTO public.ai_capabilities(capability_key,business_title,business_description,department,risk_level,lifecycle,execution_enabled,last_verified_at) VALUES
('crm.customers.active.count','Active customers','Scoped aggregate business count','CRM','low','available',TRUE,clock_timestamp()),
('ops.bookings.active.count','Active bookings','Scoped aggregate business count','Operations','low','available',TRUE,clock_timestamp()),
('ops.jobs.today.count','Jobs today','Scoped aggregate business count','Operations','low','available',TRUE,clock_timestamp())
ON CONFLICT(capability_key) DO NOTHING;
