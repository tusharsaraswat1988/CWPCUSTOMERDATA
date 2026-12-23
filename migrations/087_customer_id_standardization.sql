-- ============================================================================
-- Migration 087: Global Customer & Lead ID Standardization
-- Adds concurrency-safe global sequences (customer_code_seq, lead_code_seq)
-- and lead-conversion traceability columns (original_lead_code,
-- converted_from_lead_at) on public.customers.
-- ============================================================================

ALTER TABLE public.customers
    ADD COLUMN IF NOT EXISTS original_lead_code VARCHAR(32) NULL,
    ADD COLUMN IF NOT EXISTS converted_from_lead_at TIMESTAMPTZ NULL;

CREATE SEQUENCE IF NOT EXISTS public.customer_code_seq
    AS BIGINT
    INCREMENT BY 1
    MINVALUE 1
    START WITH 1
    NO CYCLE;

CREATE SEQUENCE IF NOT EXISTS public.lead_code_seq
    AS BIGINT
    INCREMENT BY 1
    MINVALUE 1
    START WITH 1
    NO CYCLE;
