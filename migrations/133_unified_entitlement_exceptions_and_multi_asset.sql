-- ============================================================================
-- Migration 133: Unified Entitlement Exceptions & Shared Multi-Asset Packages
--
-- Additive, idempotent, backward-compatible migration:
--   1. Adds explicit multi-asset sharing policy columns on public.packages
--      (default FALSE / single-asset / 1 slot — existing packages unaffected).
--   2. Adds asset sharing metadata on public.contracts and effective-dated
--      membership table public.contract_assets (no duplicate package system).
--   3. Adds provenance/exception metadata on public.service_jobs and
--      public.entitlement_ledger (no parallel ledger).
--   4. Adds slot-level uniqueness and substitution tracking on
--      public.dcc_daily_jobs to prevent duplicate daily jobs on shared plans.
-- ============================================================================

-- 1. Package-level opt-in multi-asset policy (backward-compatible default: single asset)
ALTER TABLE public.packages
  ADD COLUMN IF NOT EXISTS multi_asset_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS max_eligible_assets INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS daily_slot_count INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS rotation_policy VARCHAR(40) NOT NULL DEFAULT 'none',
  ADD COLUMN IF NOT EXISTS share_wash_credits BOOLEAN NOT NULL DEFAULT FALSE;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_packages_max_eligible_assets') THEN
    ALTER TABLE public.packages
      ADD CONSTRAINT chk_packages_max_eligible_assets
      CHECK (max_eligible_assets >= 1 AND max_eligible_assets <= 20);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_packages_daily_slot_count') THEN
    ALTER TABLE public.packages
      ADD CONSTRAINT chk_packages_daily_slot_count
      CHECK (daily_slot_count >= 1 AND daily_slot_count <= 20);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_packages_rotation_policy') THEN
    ALTER TABLE public.packages
      ADD CONSTRAINT chk_packages_rotation_policy
      CHECK (rotation_policy IN ('none', 'alternate_days', 'round_robin', 'manual'));
  END IF;
END $$;

-- 2. Contract-level sharing metadata (mirrors immutable snapshot of package policy)
ALTER TABLE public.contracts
  ADD COLUMN IF NOT EXISTS asset_sharing_mode VARCHAR(30) NOT NULL DEFAULT 'single',
  ADD COLUMN IF NOT EXISTS max_eligible_assets INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS daily_slot_count INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS rotation_policy VARCHAR(40) NOT NULL DEFAULT 'none';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_contracts_asset_sharing_mode') THEN
    ALTER TABLE public.contracts
      ADD CONSTRAINT chk_contracts_asset_sharing_mode
      CHECK (asset_sharing_mode IN ('single', 'shared_multi_asset'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_contracts_max_eligible_assets') THEN
    ALTER TABLE public.contracts
      ADD CONSTRAINT chk_contracts_max_eligible_assets
      CHECK (max_eligible_assets >= 1 AND max_eligible_assets <= 20);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_contracts_daily_slot_count') THEN
    ALTER TABLE public.contracts
      ADD CONSTRAINT chk_contracts_daily_slot_count
      CHECK (daily_slot_count >= 1 AND daily_slot_count <= 20);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_contracts_rotation_policy') THEN
    ALTER TABLE public.contracts
      ADD CONSTRAINT chk_contracts_rotation_policy
      CHECK (rotation_policy IN ('none', 'alternate_days', 'round_robin', 'manual'));
  END IF;
END $$;

-- Effective-dated multi-asset membership linked to canonical public.contracts
CREATE TABLE IF NOT EXISTS public.contract_assets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  contract_id UUID NOT NULL REFERENCES public.contracts(id) ON DELETE CASCADE,
  customer_id UUID NOT NULL REFERENCES public.customers(id),
  asset_type VARCHAR(20) NOT NULL CHECK (asset_type IN ('vehicle', 'solar')),
  asset_id UUID NOT NULL,
  rotation_order INTEGER NOT NULL DEFAULT 1 CHECK (rotation_order >= 1),
  effective_from DATE NOT NULL,
  effective_to DATE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  added_by VARCHAR(160),
  removed_by VARCHAR(160),
  removal_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT chk_contract_assets_window CHECK (effective_to IS NULL OR effective_to >= effective_from)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_contract_assets_active_member
  ON public.contract_assets (contract_id, asset_type, asset_id)
  WHERE is_active = TRUE;

CREATE INDEX IF NOT EXISTS idx_contract_assets_contract_order
  ON public.contract_assets (contract_id, is_active, rotation_order);

CREATE INDEX IF NOT EXISTS idx_contract_assets_customer_asset
  ON public.contract_assets (customer_id, asset_type, asset_id)
  WHERE is_active = TRUE;

-- 3. Service job provenance for entitlement exceptions & authorized asset substitution
ALTER TABLE public.service_jobs
  ADD COLUMN IF NOT EXISTS entry_source VARCHAR(40),
  ADD COLUMN IF NOT EXISTS exception_reason TEXT,
  ADD COLUMN IF NOT EXISTS exception_approved_by VARCHAR(160),
  ADD COLUMN IF NOT EXISTS actual_service_date DATE,
  ADD COLUMN IF NOT EXISTS actual_staff_id UUID REFERENCES public.staff(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS substituted_from_asset_id UUID,
  ADD COLUMN IF NOT EXISTS substitution_reason TEXT;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_service_jobs_entry_source') THEN
    ALTER TABLE public.service_jobs
      ADD CONSTRAINT chk_service_jobs_entry_source
      CHECK (entry_source IS NULL OR entry_source IN (
        'live_staff',
        'offline_sync',
        'admin_scheduled',
        'admin_exception_scheduled',
        'admin_exception_completed',
        'legacy_migrated'
      ));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_service_jobs_entitlement_account
  ON public.service_jobs (entitlement_account_id, status)
  WHERE entitlement_account_id IS NOT NULL AND deleted_at IS NULL;

-- 4. Entitlement ledger exception metadata (reuses canonical append-only ledger)
ALTER TABLE public.entitlement_ledger
  ADD COLUMN IF NOT EXISTS exception_reason TEXT,
  ADD COLUMN IF NOT EXISTS actual_service_date DATE,
  ADD COLUMN IF NOT EXISTS entry_source VARCHAR(40),
  ADD COLUMN IF NOT EXISTS metadata JSONB NOT NULL DEFAULT '{}'::jsonb;

-- 5. Daily DCC slot uniqueness & substitution tracking (prevents duplicate daily jobs)
ALTER TABLE public.dcc_daily_jobs
  ADD COLUMN IF NOT EXISTS contract_slot_number INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS substituted_from_vehicle_id UUID REFERENCES public.vehicles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS substitution_reason TEXT;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_dcc_daily_jobs_slot_positive') THEN
    ALTER TABLE public.dcc_daily_jobs
      ADD CONSTRAINT chk_dcc_daily_jobs_slot_positive
      CHECK (contract_slot_number >= 1 AND contract_slot_number <= 20);
  END IF;
END $$;

-- Enforce at most ONE non-cancelled daily job per (contract_id, job_date, contract_slot_number)
CREATE UNIQUE INDEX IF NOT EXISTS uq_dcc_daily_jobs_contract_date_slot
  ON public.dcc_daily_jobs (contract_id, job_date, contract_slot_number)
  WHERE contract_id IS NOT NULL AND status <> 'cancelled';
