-- =========================================================================
-- CWP DETAILERS & MOTORS — NON-DESTRUCTIVE UPGRADE: CUSTOMER SOURCE PROVENANCE
-- Migration: 034_make_source_provenance_nullable.sql
--
-- Purpose:
--   Legacy databases had NOT NULL constraints on public.customers:
--     - source_sheet_name VARCHAR(50) NOT NULL
--     - source_row_index INTEGER NOT NULL
--   The BRD v1.0 customer model removes spreadsheet provenance requirements.
--   This migration ensures these legacy columns (if present) are nullable
--   and have safe default values ('App' and 0) so new customers and leads
--   can be inserted cleanly without NOT NULL constraint violations.
-- =========================================================================

BEGIN;

DO $$
BEGIN
    -- 1. source_sheet_name: drop NOT NULL, set default 'App'
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'customers' AND column_name = 'source_sheet_name'
    ) THEN
        ALTER TABLE public.customers ALTER COLUMN source_sheet_name DROP NOT NULL;
        ALTER TABLE public.customers ALTER COLUMN source_sheet_name SET DEFAULT 'App';
        EXECUTE 'UPDATE public.customers SET source_sheet_name = ''App'' WHERE source_sheet_name IS NULL';
    END IF;

    -- 2. source_row_index: drop NOT NULL, set default 0
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'customers' AND column_name = 'source_row_index'
    ) THEN
        ALTER TABLE public.customers ALTER COLUMN source_row_index DROP NOT NULL;
        ALTER TABLE public.customers ALTER COLUMN source_row_index SET DEFAULT 0;
        EXECUTE 'UPDATE public.customers SET source_row_index = 0 WHERE source_row_index IS NULL';
    END IF;

    -- 3. Synchronize lead_stage and legacy lead_status if both exist
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'customers' AND column_name = 'lead_status'
    ) AND EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'customers' AND column_name = 'lead_stage'
    ) THEN
        EXECUTE 'UPDATE public.customers SET lead_stage = COALESCE(lead_stage, lead_status) WHERE lead_stage IS NULL AND is_lead = TRUE';
        EXECUTE 'UPDATE public.customers SET lead_status = COALESCE(lead_status, lead_stage) WHERE lead_status IS NULL AND is_lead = TRUE';
    END IF;
END $$;

COMMIT;
