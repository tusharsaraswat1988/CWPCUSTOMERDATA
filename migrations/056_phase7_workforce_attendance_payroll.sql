-- =========================================================================
-- Migration 056: Phase 7 — Workforce, Attendance, Staff Operations & Payroll
-- SCHEMA-ONLY LOCAL DRAFT — NOT EXECUTED.
-- Requires migrations 049–055 and explicit owner DDL authorization.
-- Preserves legacy staff, staff_auth (including display_pin pending OPS-P1C-PIN),
-- staff_attendance_logs, and staff_attendance_locations.
-- =========================================================================

BEGIN;

-- -------------------------------------------------------------------------
-- 1. Objective A: Workforce Master & Private KYC Metadata
-- -------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.designations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code VARCHAR(40) NOT NULL UNIQUE,
    name VARCHAR(120) NOT NULL,
    role_key VARCHAR(40) NOT NULL DEFAULT 'cleaner'
        CHECK (role_key IN ('superadmin', 'business_unit_admin', 'city_manager', 'finance_admin', 'supervisor', 'cleaner')),
    description TEXT NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE public.staff
    ADD COLUMN IF NOT EXISTS business_unit_id UUID NULL REFERENCES public.business_units(id) ON DELETE RESTRICT,
    ADD COLUMN IF NOT EXISTS city_id UUID NULL REFERENCES public.cities(id) ON DELETE RESTRICT,
    ADD COLUMN IF NOT EXISTS zone_id UUID NULL REFERENCES public.zones(id) ON DELETE RESTRICT,
    ADD COLUMN IF NOT EXISTS employment_type VARCHAR(30) NOT NULL DEFAULT 'full_time'
        CHECK (employment_type IN ('full_time', 'part_time', 'contract', 'trainee', 'daily_wage')),
    ADD COLUMN IF NOT EXISTS employment_status VARCHAR(30) NOT NULL DEFAULT 'active'
        CHECK (employment_status IN ('active', 'inactive', 'suspended', 'terminated', 'training')),
    ADD COLUMN IF NOT EXISTS exit_date DATE NULL,
    ADD COLUMN IF NOT EXISTS emergency_contact_name VARCHAR(120) NULL,
    ADD COLUMN IF NOT EXISTS emergency_contact_phone VARCHAR(32) NULL,
    ADD COLUMN IF NOT EXISTS emergency_contact_relation VARCHAR(60) NULL;

-- Prevent duplicate active staff_code within a business unit
CREATE UNIQUE INDEX IF NOT EXISTS uq_staff_bu_code_active
    ON public.staff (business_unit_id, UPPER(staff_code))
    WHERE deleted_at IS NULL AND business_unit_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.staff_employment_periods (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    staff_id UUID NOT NULL REFERENCES public.staff(id) ON DELETE RESTRICT,
    business_unit_id UUID NOT NULL REFERENCES public.business_units(id) ON DELETE RESTRICT,
    city_id UUID NULL REFERENCES public.cities(id) ON DELETE RESTRICT,
    zone_id UUID NULL REFERENCES public.zones(id) ON DELETE RESTRICT,
    designation_id UUID NULL REFERENCES public.designations(id) ON DELETE RESTRICT,
    designation_code VARCHAR(40) NOT NULL DEFAULT 'cleaner',
    employment_type VARCHAR(30) NOT NULL DEFAULT 'full_time'
        CHECK (employment_type IN ('full_time', 'part_time', 'contract', 'trainee', 'daily_wage')),
    supervisor_id UUID NULL REFERENCES public.staff(id) ON DELETE SET NULL,
    joining_date DATE NOT NULL,
    exit_date DATE NULL,
    status VARCHAR(30) NOT NULL DEFAULT 'active'
        CHECK (status IN ('active', 'inactive', 'suspended', 'terminated', 'training')),
    change_reason TEXT NULL,
    is_current BOOLEAN NOT NULL DEFAULT TRUE,
    created_by VARCHAR(100) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_staff_emp_dates CHECK (exit_date IS NULL OR exit_date >= joining_date)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_staff_employment_current
    ON public.staff_employment_periods (staff_id)
    WHERE is_current = TRUE;

CREATE INDEX IF NOT EXISTS idx_staff_emp_bu_city
    ON public.staff_employment_periods (business_unit_id, city_id, status);

CREATE TABLE IF NOT EXISTS public.staff_kyc_documents (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    staff_id UUID NOT NULL REFERENCES public.staff(id) ON DELETE RESTRICT,
    doc_type VARCHAR(40) NOT NULL
        CHECK (doc_type IN ('aadhaar', 'pan', 'driving_license', 'police_verification', 'bank_passbook', 'other')),
    doc_number_masked VARCHAR(64) NOT NULL,
    storage_key VARCHAR(255) NOT NULL, -- Private object storage key only; never public URL
    verification_status VARCHAR(20) NOT NULL DEFAULT 'pending'
        CHECK (verification_status IN ('pending', 'verified', 'rejected', 'expired')),
    verified_by VARCHAR(100) NULL,
    verified_at TIMESTAMPTZ NULL,
    expires_at DATE NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_staff_kyc_staff
    ON public.staff_kyc_documents (staff_id, verification_status);

CREATE TABLE IF NOT EXISTS public.staff_employment_audit_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    staff_id UUID NOT NULL REFERENCES public.staff(id) ON DELETE RESTRICT,
    event_type VARCHAR(50) NOT NULL,
    before_state JSONB NULL,
    after_state JSONB NULL,
    actor VARCHAR(100) NOT NULL,
    reason TEXT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_staff_emp_audit_staff
    ON public.staff_employment_audit_events (staff_id, created_at DESC);

-- -------------------------------------------------------------------------
-- 2. Objective B: Attendance, Shifts, Leave & Audit History
-- -------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.shift_definitions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    business_unit_id UUID NOT NULL REFERENCES public.business_units(id) ON DELETE RESTRICT,
    city_id UUID NULL REFERENCES public.cities(id) ON DELETE RESTRICT,
    code VARCHAR(40) NOT NULL,
    name VARCHAR(120) NOT NULL,
    start_time TIME NOT NULL,
    end_time TIME NOT NULL,
    grace_late_minutes INTEGER NOT NULL DEFAULT 15 CHECK (grace_late_minutes >= 0),
    early_departure_minutes INTEGER NOT NULL DEFAULT 15 CHECK (early_departure_minutes >= 0),
    half_day_hours NUMERIC(4, 2) NOT NULL DEFAULT 4.00 CHECK (half_day_hours > 0),
    full_day_hours NUMERIC(4, 2) NOT NULL DEFAULT 8.00 CHECK (full_day_hours >= half_day_hours),
    timezone VARCHAR(64) NOT NULL DEFAULT 'Asia/Kolkata',
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (business_unit_id, code)
);

CREATE TABLE IF NOT EXISTS public.staff_weekly_off_schedules (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    staff_id UUID NOT NULL REFERENCES public.staff(id) ON DELETE RESTRICT,
    shift_id UUID NULL REFERENCES public.shift_definitions(id) ON DELETE RESTRICT,
    weekly_off_days INTEGER[] NOT NULL DEFAULT '{0}', -- 0=Sun..6=Sat
    effective_from DATE NOT NULL,
    effective_to DATE NULL,
    created_by VARCHAR(100) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_weekly_off_dates CHECK (effective_to IS NULL OR effective_to >= effective_from)
);

CREATE INDEX IF NOT EXISTS idx_staff_weekly_off_lookup
    ON public.staff_weekly_off_schedules (staff_id, effective_from DESC);

ALTER TABLE public.staff_attendance_logs
    ADD COLUMN IF NOT EXISTS business_unit_id UUID NULL REFERENCES public.business_units(id) ON DELETE RESTRICT,
    ADD COLUMN IF NOT EXISTS city_id UUID NULL REFERENCES public.cities(id) ON DELETE RESTRICT,
    ADD COLUMN IF NOT EXISTS shift_id UUID NULL REFERENCES public.shift_definitions(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS worked_hours NUMERIC(5, 2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS overtime_minutes INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS late_minutes INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS early_departure_minutes INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS is_late BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS is_early_departure BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS verification_status VARCHAR(20) NOT NULL DEFAULT 'pending'
        CHECK (verification_status IN ('pending', 'verified', 'overridden')),
    ADD COLUMN IF NOT EXISTS verified_by VARCHAR(100) NULL,
    ADD COLUMN IF NOT EXISTS verified_at TIMESTAMPTZ NULL;

CREATE TABLE IF NOT EXISTS public.leave_types (
    code VARCHAR(40) PRIMARY KEY,
    name VARCHAR(80) NOT NULL,
    is_paid BOOLEAN NOT NULL DEFAULT TRUE,
    annual_quota NUMERIC(5, 2) NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE IF NOT EXISTS public.leave_requests (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    staff_id UUID NOT NULL REFERENCES public.staff(id) ON DELETE RESTRICT,
    business_unit_id UUID NOT NULL REFERENCES public.business_units(id) ON DELETE RESTRICT,
    city_id UUID NULL REFERENCES public.cities(id) ON DELETE RESTRICT,
    leave_type_code VARCHAR(40) NOT NULL REFERENCES public.leave_types(code) ON DELETE RESTRICT,
    start_date DATE NOT NULL,
    end_date DATE NOT NULL,
    days_count NUMERIC(5, 2) NOT NULL CHECK (days_count > 0),
    reason TEXT NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
    reviewed_by VARCHAR(100) NULL,
    reviewed_at TIMESTAMPTZ NULL,
    review_note TEXT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_leave_dates CHECK (end_date >= start_date)
);

CREATE TABLE IF NOT EXISTS public.attendance_correction_requests (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    staff_id UUID NOT NULL REFERENCES public.staff(id) ON DELETE RESTRICT,
    attendance_date DATE NOT NULL,
    requested_status VARCHAR(30) NULL,
    requested_checkin_at TIMESTAMPTZ NULL,
    requested_checkout_at TIMESTAMPTZ NULL,
    reason TEXT NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'approved', 'rejected')),
    reviewed_by VARCHAR(100) NULL,
    reviewed_at TIMESTAMPTZ NULL,
    review_note TEXT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS public.attendance_audit_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    attendance_id INTEGER NULL REFERENCES public.staff_attendance_logs(id) ON DELETE SET NULL,
    staff_id UUID NOT NULL REFERENCES public.staff(id) ON DELETE RESTRICT,
    attendance_date DATE NOT NULL,
    action VARCHAR(40) NOT NULL,
    before_state JSONB NULL,
    after_state JSONB NULL,
    actor VARCHAR(100) NOT NULL,
    reason TEXT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_attendance_audit_staff_date
    ON public.attendance_audit_events (staff_id, attendance_date DESC);

-- -------------------------------------------------------------------------
-- 3. Objective C: Staff Assignment & Workforce Operations
-- -------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.staff_operational_assignments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    staff_id UUID NOT NULL REFERENCES public.staff(id) ON DELETE RESTRICT,
    business_unit_id UUID NOT NULL REFERENCES public.business_units(id) ON DELETE RESTRICT,
    city_id UUID NOT NULL REFERENCES public.cities(id) ON DELETE RESTRICT,
    zone_id UUID NULL REFERENCES public.zones(id) ON DELETE RESTRICT,
    team_name VARCHAR(80) NULL,
    route_id UUID NULL,
    assignment_date DATE NOT NULL,
    shift_id UUID NULL REFERENCES public.shift_definitions(id) ON DELETE SET NULL,
    supervisor_id UUID NULL REFERENCES public.staff(id) ON DELETE SET NULL,
    assignment_type VARCHAR(20) NOT NULL DEFAULT 'daily'
        CHECK (assignment_type IN ('primary', 'daily', 'substitution')),
    substituting_for_staff_id UUID NULL REFERENCES public.staff(id) ON DELETE RESTRICT,
    acceptance_status VARCHAR(20) NOT NULL DEFAULT 'assigned'
        CHECK (acceptance_status IN ('assigned', 'accepted', 'declined', 'reassigned')),
    accepted_at TIMESTAMPTZ NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_by VARCHAR(100) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_staff_op_assign_date_zone
    ON public.staff_operational_assignments (assignment_date, business_unit_id, city_id, zone_id);

CREATE TABLE IF NOT EXISTS public.work_substitution_history (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    work_occurrence_id UUID NOT NULL,
    original_staff_id UUID NOT NULL REFERENCES public.staff(id) ON DELETE RESTRICT,
    substitute_staff_id UUID NOT NULL REFERENCES public.staff(id) ON DELETE RESTRICT,
    reason TEXT NOT NULL,
    authorized_by VARCHAR(100) NOT NULL,
    effective_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    preserves_original_ownership BOOLEAN NOT NULL DEFAULT TRUE
);

-- -------------------------------------------------------------------------
-- 4. Objective D: Effective-Dated & Versioned Compensation Rules
-- -------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.staff_compensation_configs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    business_unit_id UUID NOT NULL REFERENCES public.business_units(id) ON DELETE RESTRICT,
    city_id UUID NULL REFERENCES public.cities(id) ON DELETE RESTRICT,
    staff_id UUID NULL REFERENCES public.staff(id) ON DELETE RESTRICT,
    designation_code VARCHAR(40) NULL,
    rule_name VARCHAR(120) NOT NULL,
    model_type VARCHAR(30) NOT NULL
        CHECK (model_type IN ('fixed_monthly', 'per_day', 'per_cleaning', 'per_job', 'per_service', 'hybrid_fixed_variable')),
    base_amount NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (base_amount >= 0),
    per_unit_rate NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (per_unit_rate >= 0),
    unit_type VARCHAR(30) NULL,
    overtime_hourly_rate NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (overtime_hourly_rate >= 0),
    incentive_rules JSONB NOT NULL DEFAULT '[]'::jsonb,
    deduction_rules JSONB NOT NULL DEFAULT '[]'::jsonb,
    attendance_adjustment_rules JSONB NOT NULL DEFAULT '{}'::jsonb,
    effective_from DATE NOT NULL,
    effective_to DATE NULL,
    version_number INTEGER NOT NULL DEFAULT 1 CHECK (version_number >= 1),
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_by VARCHAR(100) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_comp_dates CHECK (effective_to IS NULL OR effective_to >= effective_from)
);

CREATE INDEX IF NOT EXISTS idx_staff_comp_lookup
    ON public.staff_compensation_configs (business_unit_id, staff_id, effective_from DESC, is_active);

-- -------------------------------------------------------------------------
-- 5. Objectives E & F: Payroll Engine, Advances & Salary Settlement
-- -------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.payroll_runs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    business_unit_id UUID NOT NULL REFERENCES public.business_units(id) ON DELETE RESTRICT,
    city_id UUID NULL REFERENCES public.cities(id) ON DELETE RESTRICT,
    period_code VARCHAR(40) NOT NULL,
    period_type VARCHAR(20) NOT NULL DEFAULT 'monthly' CHECK (period_type IN ('monthly', 'custom')),
    start_date DATE NOT NULL,
    end_date DATE NOT NULL,
    status VARCHAR(30) NOT NULL DEFAULT 'draft'
        CHECK (status IN ('draft', 'calculated', 'pending_approval', 'approved', 'finalized', 'partially_settled', 'settled', 'reversed')),
    total_gross NUMERIC(14, 2) NOT NULL DEFAULT 0,
    total_deductions NUMERIC(14, 2) NOT NULL DEFAULT 0,
    total_net_payable NUMERIC(14, 2) NOT NULL DEFAULT 0,
    total_settled NUMERIC(14, 2) NOT NULL DEFAULT 0,
    source_hash VARCHAR(64) NULL,
    calculated_at TIMESTAMPTZ NULL,
    approved_by VARCHAR(100) NULL,
    approved_at TIMESTAMPTZ NULL,
    finalized_by VARCHAR(100) NULL,
    finalized_at TIMESTAMPTZ NULL,
    reversed_by VARCHAR(100) NULL,
    reversed_at TIMESTAMPTZ NULL,
    reversal_reason TEXT NULL,
    created_by VARCHAR(100) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (business_unit_id, period_code),
    CONSTRAINT chk_payroll_dates CHECK (end_date >= start_date)
);

CREATE TABLE IF NOT EXISTS public.payroll_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    payroll_run_id UUID NOT NULL REFERENCES public.payroll_runs(id) ON DELETE RESTRICT,
    staff_id UUID NOT NULL REFERENCES public.staff(id) ON DELETE RESTRICT,
    work_occurrence_id UUID NULL,
    compensation_config_id UUID NULL REFERENCES public.staff_compensation_configs(id) ON DELETE RESTRICT,
    compensation_version INTEGER NULL,
    earning_component_code VARCHAR(60) NOT NULL,
    earning_component_type VARCHAR(40) NOT NULL
        CHECK (earning_component_type IN (
            'base_salary', 'daily_wage', 'per_job_fee', 'per_car_fee', 'per_service_fee',
            'overtime', 'incentive_bonus', 'reimbursement', 'deduction', 'advance_recovery', 'adjustment'
        )),
    description TEXT NOT NULL,
    quantity NUMERIC(10, 2) NOT NULL DEFAULT 1,
    rate NUMERIC(12, 2) NOT NULL DEFAULT 0,
    amount NUMERIC(12, 2) NOT NULL,
    is_deduction BOOLEAN NOT NULL DEFAULT FALSE,
    status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'voided')),
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Two mandatory PostgreSQL partial unique indexes per Roadmap & ADR-13
CREATE UNIQUE INDEX IF NOT EXISTS uq_payroll_item_occ_component
    ON public.payroll_items (work_occurrence_id, staff_id, earning_component_code)
    WHERE work_occurrence_id IS NOT NULL AND status <> 'voided';

CREATE UNIQUE INDEX IF NOT EXISTS uq_payroll_item_occ_base_piece_rate
    ON public.payroll_items (work_occurrence_id, staff_id)
    WHERE work_occurrence_id IS NOT NULL
      AND earning_component_type IN ('per_job_fee', 'per_car_fee')
      AND status <> 'voided';

CREATE TABLE IF NOT EXISTS public.staff_advances (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    staff_id UUID NOT NULL REFERENCES public.staff(id) ON DELETE RESTRICT,
    business_unit_id UUID NOT NULL REFERENCES public.business_units(id) ON DELETE RESTRICT,
    amount NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
    remaining_balance NUMERIC(12, 2) NOT NULL CHECK (remaining_balance >= 0),
    recovery_per_period NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (recovery_per_period >= 0),
    issued_date DATE NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'recovered', 'cancelled')),
    approved_by VARCHAR(100) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS public.salary_settlements (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    payroll_run_id UUID NOT NULL REFERENCES public.payroll_runs(id) ON DELETE RESTRICT,
    staff_id UUID NOT NULL REFERENCES public.staff(id) ON DELETE RESTRICT,
    business_unit_id UUID NOT NULL REFERENCES public.business_units(id) ON DELETE RESTRICT,
    payout_account_id UUID NULL REFERENCES public.receiving_accounts(id) ON DELETE RESTRICT,
    payment_method VARCHAR(30) NOT NULL CHECK (payment_method IN ('bank_transfer', 'upi', 'cash', 'other')),
    amount NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
    payment_date DATE NOT NULL,
    reference_utr VARCHAR(120) NULL,
    recorded_by VARCHAR(100) NOT NULL,
    verification_status VARCHAR(20) NOT NULL DEFAULT 'pending'
        CHECK (verification_status IN ('pending', 'verified', 'rejected')),
    verified_by VARCHAR(100) NULL,
    verified_at TIMESTAMPTZ NULL,
    evidence_ref TEXT NULL,
    notes TEXT NULL,
    ledger_entry_id UUID NULL REFERENCES public.financial_ledger_entries(id) ON DELETE RESTRICT,
    idempotency_key VARCHAR(160) NULL UNIQUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_salary_settlements_run_staff
    ON public.salary_settlements (payroll_run_id, staff_id);

CREATE TABLE IF NOT EXISTS public.payroll_audit_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    payroll_run_id UUID NOT NULL REFERENCES public.payroll_runs(id) ON DELETE RESTRICT,
    staff_id UUID NULL REFERENCES public.staff(id) ON DELETE RESTRICT,
    action VARCHAR(50) NOT NULL,
    before_state JSONB NULL,
    after_state JSONB NULL,
    actor VARCHAR(100) NOT NULL,
    reason TEXT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

COMMIT;
