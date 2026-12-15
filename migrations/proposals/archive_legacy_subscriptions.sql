-- =========================================================================
-- PROPOSAL ONLY (NOT EXECUTED / PENDING OBS-Q1-LEG & LEGACY CALLER REMOVAL)
-- Archive legacy subscriptions & subscription_vehicles tables safely.
-- =========================================================================

BEGIN;

ALTER TABLE IF EXISTS public.subscriptions
    RENAME TO legacy_subscriptions;

ALTER TABLE IF EXISTS public.subscription_vehicles
    RENAME TO legacy_subscription_vehicles;

COMMIT;
