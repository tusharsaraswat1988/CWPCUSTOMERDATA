-- =========================================================================
-- Migration 075: B6-C Fuel Claims (Per-KM & Allowance) PostgreSQL Table
-- Additive, idempotent, reproducible from blank DB via migrate.js.
-- =========================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.fuel_claims (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    business_unit_id UUID NOT NULL REFERENCES public.business_units(id) ON DELETE RESTRICT,
    staff_id UUID NOT NULL REFERENCES public.staff(id) ON DELETE CASCADE,
    claim_date DATE NOT NULL,
    distance_km NUMERIC(10,2) NOT NULL DEFAULT 0 CHECK (distance_km >= 0),
    rate_per_km NUMERIC(10,2) NOT NULL DEFAULT 0 CHECK (rate_per_km >= 0),
    amount NUMERIC(12,2) NOT NULL CHECK (amount >= 0),
    notes TEXT NULL,
    status VARCHAR(30) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
    approved_by VARCHAR(100) NULL,
    approved_at TIMESTAMPTZ NULL,
    rejection_reason TEXT NULL,
    created_by VARCHAR(100) NOT NULL DEFAULT 'staff',
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_fuel_claims_staff_date
    ON public.fuel_claims (staff_id, claim_date DESC);

COMMIT;
