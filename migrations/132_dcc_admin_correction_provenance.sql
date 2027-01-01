-- Migration 132: DCC Admin Correction Provenance & Optimistic Concurrency
-- Additive, forward-compatible, idempotent.
-- Preserves all canonical DCC statuses and existing service_evidence_records / audit_logs architecture.
-- Zero shadow tables, zero destructive changes.

BEGIN;

-- 1. Provenance, optimistic concurrency & active evidence linkage on dcc_daily_jobs
ALTER TABLE public.dcc_daily_jobs
  ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS correction_source VARCHAR(40),
  ADD COLUMN IF NOT EXISTS photo_source VARCHAR(40),
  ADD COLUMN IF NOT EXISTS corrected_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS corrected_by VARCHAR(160),
  ADD COLUMN IF NOT EXISTS active_evidence_id UUID REFERENCES public.service_evidence_records(id) ON DELETE SET NULL;

-- 2. Check constraints for provenance values (idempotent)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_dcc_correction_source'
      AND conrelid = 'public.dcc_daily_jobs'::regclass
  ) THEN
    ALTER TABLE public.dcc_daily_jobs
      ADD CONSTRAINT chk_dcc_correction_source
      CHECK (correction_source IS NULL OR correction_source IN ('admin_corrected', 'admin_recorded'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_dcc_photo_source'
      AND conrelid = 'public.dcc_daily_jobs'::regclass
  ) THEN
    ALTER TABLE public.dcc_daily_jobs
      ADD CONSTRAINT chk_dcc_photo_source
      CHECK (photo_source IS NULL OR photo_source IN ('staff_camera', 'offline_camera', 'admin_uploaded', 'legacy_migrated'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_dcc_version_positive'
      AND conrelid = 'public.dcc_daily_jobs'::regclass
  ) THEN
    ALTER TABLE public.dcc_daily_jobs
      ADD CONSTRAINT chk_dcc_version_positive
      CHECK (version >= 1);
  END IF;
END $$;

-- 3. Supporting index for fast active/invalidated DCC evidence lookups during reconciliation
CREATE INDEX IF NOT EXISTS idx_ser_dcc_active_by_target
  ON public.service_evidence_records (target_type, target_id, is_invalidated, created_at DESC)
  WHERE target_type = 'dcc_job';

-- 4. Supporting index for fast correction history lookups in audit_logs
CREATE INDEX IF NOT EXISTS idx_audit_entity_created_desc
  ON public.audit_logs (entity_type, entity_id, created_at DESC);

COMMIT;
