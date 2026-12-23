-- Migration 080: Widen billing doc_type columns for full v2.3 canonical document types
-- Ensures standard_service_bill (21 chars) and commercial_adjustment_note (26 chars) fit cleanly
-- while preserving the auto-updatable compatibility VIEW public.invoices.

BEGIN;

DROP VIEW IF EXISTS public.invoices;

ALTER TABLE public.billing_documents
  ALTER COLUMN doc_type TYPE VARCHAR(40);

ALTER TABLE public.billing_number_series
  ALTER COLUMN doc_type TYPE VARCHAR(40);

ALTER TABLE public.financial_ledger_entries
  ALTER COLUMN source_document_type TYPE VARCHAR(40);

CREATE OR REPLACE VIEW public.invoices AS
  SELECT * FROM public.billing_documents;

COMMIT;
