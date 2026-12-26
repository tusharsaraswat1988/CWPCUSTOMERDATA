-- Register CRM creation adapters without granting agent scopes or unlocking execution.
INSERT INTO public.ai_capabilities(capability_key,business_title,business_description,department,permission_key,risk_level,lifecycle,execution_enabled,last_verified_at)
VALUES ('crm.customers.create','Create customer profile','Prepare a validated customer profile for owner approval','CRM','crm.customers.write','medium','available',TRUE,clock_timestamp()),
('crm.leads.create','Create lead','Prepare a validated lead for owner approval','CRM','crm.leads.write','medium','available',TRUE,clock_timestamp())
ON CONFLICT(capability_key) DO UPDATE SET lifecycle='available',execution_enabled=TRUE,last_verified_at=clock_timestamp()
WHERE public.ai_capabilities.lifecycle IN ('unverified','available');
