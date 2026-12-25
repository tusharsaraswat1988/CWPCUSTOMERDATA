-- Seed verified read-only aggregate capabilities; no external agent enabled by migration.
INSERT INTO public.ai_capabilities(capability_key,business_title,business_description,department,risk_level,lifecycle,execution_enabled,last_verified_at)
VALUES
 ( 'crm.leads.count','Lead record count','Count CRM lead records in the authorized business unit','CRM','low','available',TRUE,clock_timestamp()),
 ( 'ops.jobs.count','Cleaning job count','Count service jobs in the authorized business unit','Operations','low','available',TRUE,clock_timestamp()),
 ( 'ops.staff.count','Staff member count','Count staff members in the authorized business unit','Operations','low','available',TRUE,clock_timestamp()),
 ( 'ops.bookings.count','Booking record count','Count bookings in the authorized business unit','Operations','low','available',TRUE,clock_timestamp())
ON CONFLICT(capability_key) DO UPDATE SET
 business_title=EXCLUDED.business_title,
 business_description=EXCLUDED.business_description,
 lifecycle='available',execution_enabled=TRUE,last_verified_at=clock_timestamp()
WHERE public.ai_capabilities.lifecycle IN ('unverified','available');
