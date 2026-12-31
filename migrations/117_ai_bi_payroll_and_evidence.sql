-- CWP Unified BI — Owner-Only Confidential Payroll Scope & Signed Evidence Access
-- Forward-only, idempotent migration.
-- Registers bi.payroll.read and updates bi.evidence.read description.
-- Does NOT auto-grant any scope to existing connections or OAuth grants.

INSERT INTO public.ai_capabilities(
  capability_key,
  business_title,
  business_description,
  department,
  permission_key,
  risk_level,
  lifecycle,
  execution_enabled,
  registry_version,
  last_verified_at
) VALUES (
  'bi.payroll.read',
  'Owner-Only Payroll, Advances & Compensation Intelligence',
  'Confidential owner-only read access to payroll runs, payroll items, work attributions, staff advances, recoveries, compensation configs, and salary settlements (KYC numbers, bank account numbers, and passbooks strictly excluded).',
  'Payroll & Compensation',
  'bi.payroll.read',
  'medium',
  'available',
  TRUE,
  '2.1.0',
  clock_timestamp()
)
ON CONFLICT (capability_key) DO UPDATE SET
  business_title = EXCLUDED.business_title,
  business_description = EXCLUDED.business_description,
  department = EXCLUDED.department,
  permission_key = EXCLUDED.permission_key,
  risk_level = EXCLUDED.risk_level,
  lifecycle = 'available',
  execution_enabled = TRUE,
  registry_version = EXCLUDED.registry_version,
  last_verified_at = clock_timestamp(),
  updated_at = clock_timestamp();

UPDATE public.ai_capabilities
SET business_title = 'Authorized evidence metadata & signed retrieval',
    business_description = 'Read-only access to service evidence metadata, hashes, GPS captures, verification status, and short-lived expiring signed retrieval links for photos, attendance images, and billing documents (no permanent public URLs or storage secrets).',
    registry_version = '2.1.0',
    updated_at = clock_timestamp()
WHERE capability_key = 'bi.evidence.read';
