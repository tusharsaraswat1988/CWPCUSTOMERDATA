-- CWP Unified Read-Only Business Intelligence & Comprehensive Data Query Gateway
-- Forward-only, idempotent migration.
-- Registers canonical BI reporting & discovery capabilities in public.ai_capabilities.
-- Does NOT auto-grant any scope to existing agent connections or OAuth grants;
-- owner consent remains strictly required.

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
) VALUES
  (
    'bi.read',
    'Executive BI Summaries & Discovery',
    'Consolidated daily business summaries, universal reporting gateway, semantic catalogue discovery, capability status, and read-only health diagnostics.',
    'Business Intelligence',
    'bi.read',
    'low',
    'available',
    TRUE,
    '2.0.0',
    clock_timestamp()
  ),
  (
    'bi.data.query',
    'Universal Read-Only Business Data Query',
    'Flexible parameterized read-only queries across authorized business entities (also enforces target entity domain scopes server-side).',
    'Business Intelligence',
    'bi.data.query',
    'low',
    'available',
    TRUE,
    '2.0.0',
    clock_timestamp()
  ),
  (
    'bi.dcc.read',
    'Daily Car Cleaning (DCC) Intelligence',
    'Read-only reporting for DCC daily cleaning cycles, unique vehicles cleaned, missed cycles, routes, stops, covers, staff/location/subscription performance, and cleaning gaps.',
    'DCC Operations',
    'bi.dcc.read',
    'low',
    'available',
    TRUE,
    '2.0.0',
    clock_timestamp()
  ),
  (
    'bi.ops.read',
    'Service Jobs & Solar Intelligence',
    'Read-only reporting for non-DCC car wash, detailing, solar AMC visits, bookings, packages, and entitlement balances.',
    'Operations',
    'bi.ops.read',
    'low',
    'available',
    TRUE,
    '2.0.0',
    clock_timestamp()
  ),
  (
    'bi.workforce.read',
    'Staff Attendance & Productivity Intelligence',
    'Read-only reporting for staff rosters (KYC/credentials excluded), shifts, weekly offs, approved leaves, attendance, late/missing checkouts, and productivity.',
    'Workforce',
    'bi.workforce.read',
    'low',
    'available',
    TRUE,
    '2.0.0',
    clock_timestamp()
  ),
  (
    'bi.exceptions.read',
    'GPS, Evidence & Operational Exceptions',
    'Read-only reporting for geofence violations, stale/missing GPS, duplicate/near-duplicate photo fingerprints, short durations, overlaps, and offline sync delays.',
    'Operations & Security',
    'bi.exceptions.read',
    'low',
    'available',
    TRUE,
    '2.0.0',
    clock_timestamp()
  ),
  (
    'bi.finance.read',
    'Financial & Payment Intelligence',
    'Read-only reporting for effective payments, verification status, invoices, allocations, outstanding balances, overdue dues, credits, refunds, write-offs, and cash custody.',
    'Finance',
    'bi.finance.read',
    'low',
    'available',
    TRUE,
    '2.0.0',
    clock_timestamp()
  ),
  (
    'bi.crm.read',
    'Customer 360 & CRM Intelligence',
    'Read-only reporting for safe customer search, Customer 360, vehicles, addresses, solar sites, leads, sources, aging, renewals, and public enquiries.',
    'CRM',
    'bi.crm.read',
    'low',
    'available',
    TRUE,
    '2.0.0',
    clock_timestamp()
  ),
  (
    'bi.evidence.read',
    'Authorized Evidence Metadata & References',
    'Read-only access to service evidence metadata, hashes, GPS captures, and verification status (no permanent public bucket URLs or raw secrets).',
    'Operations & Security',
    'bi.evidence.read',
    'low',
    'available',
    TRUE,
    '2.0.0',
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
