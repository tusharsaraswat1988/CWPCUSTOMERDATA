-- Explicit opt-in only; no agent scope grants or security unlock.
INSERT INTO public.ai_capabilities(capability_key,business_title,business_description,department,permission_key,risk_level,lifecycle,execution_enabled,last_verified_at) VALUES
('crm.customers.update','Update customer profile','Prepare a bounded profile update','CRM','crm.customers.write','medium','available',TRUE,clock_timestamp()),
('crm.leads.update','Update lead profile','Prepare a bounded lead profile update','CRM','crm.leads.write','medium','available',TRUE,clock_timestamp()),
('crm.leads.convert','Convert lead','Prepare conversion of an existing lead','CRM','crm.leads.write','medium','available',TRUE,clock_timestamp())
ON CONFLICT(capability_key) DO NOTHING;
