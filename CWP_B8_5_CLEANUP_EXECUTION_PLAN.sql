-- =========================================================================
-- CWP Phase B8 — WS-B8.5: Proposed Legacy Table Cleanup Plan
-- STATUS: PROPOSAL ONLY — DO NOT EXECUTE WITHOUT EXPLICIT OWNER APPROVAL
--
-- Preconditions:
--   1. Target host verified (never run unapproved against Production).
--   2. Pre-execution Neon snapshot / pg_dump taken.
--   3. Verify COUNT(*) = 0 on every table below before dropping.
--   4. Note: service_logs and staff_route_sequences are EXCLUDED until
--      legacy SQL references in adminService.js / dccDailyJobsRepo.js are removed.
-- =========================================================================

BEGIN;

-- 1. Marketing tags (drop child table before parent)
DROP TABLE IF EXISTS public.entity_marketing_tags;
DROP TABLE IF EXISTS public.marketing_tags;

-- 2. Legacy package auxiliary tables (0 rows, 0 incoming FKs)
DROP TABLE IF EXISTS public.package_redemption_logs;
DROP TABLE IF EXISTS public.addon_service_applicability;
DROP TABLE IF EXISTS public.package_pricing_rules;
DROP TABLE IF EXISTS public.package_addons;
DROP TABLE IF EXISTS public.package_benefits;

-- 3. Legacy execution / mapping / blackout / standalone leads tables
DROP TABLE IF EXISTS public.solar_verifications;
DROP TABLE IF EXISTS public.service_executions;
DROP TABLE IF EXISTS public.legacy_service_mapping;
DROP TABLE IF EXISTS public.holiday_blackouts;
DROP TABLE IF EXISTS public.leads;

COMMIT;
