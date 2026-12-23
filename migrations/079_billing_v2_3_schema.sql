-- =========================================================================
-- Migration 079: CWP Billing Architecture v2.3 & GSTIN Lookup Foundation
--
-- Scope (Verified DB-DEV Only):
--   1. supplier_gst_registrations & business_unit_supplier_gst_mappings
--   2. customer_gst_registrations & append-only gstin_verification_logs
--   3. billing_number_series & immutability trigger
--   4. billing_branding_settings & billing_policy_configs (fail-closed)
--   5. gst_tax_policies v2.3 columns (zero-tax & statutory trigger metadata)
--   6. billing_documents (evolving public.invoices) + invoices compat view
--   7. invoice_lines v2.3 two-level discount & item columns
--   8. customer_credit_balances (1:1 excess pool) & customer_credit_events
--   9. refund_requests source isolation & v_payments_effective conservation
--  10. financial_ledger_entries & fn_validate_payment_allocation updates
-- =========================================================================

BEGIN;

-- 1. Supplier Legal Entities & GST Registrations
CREATE TABLE IF NOT EXISTS public.supplier_gst_registrations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    legal_entity_name VARCHAR(200) NOT NULL,
    trade_name VARCHAR(200) NULL,
    gstin VARCHAR(15) NOT NULL UNIQUE,
    state_code CHAR(2) NOT NULL,
    state_name VARCHAR(80) NOT NULL,
    registration_type VARCHAR(25) NOT NULL DEFAULT 'regular'
        CHECK (registration_type IN ('regular', 'composition')),
    registered_address TEXT NOT NULL DEFAULT '',
    contact_phone VARCHAR(30) NULL,
    contact_email VARCHAR(160) NULL,
    effective_from DATE NOT NULL,
    effective_to DATE NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    version INTEGER NOT NULL DEFAULT 1,
    created_by VARCHAR(100) NOT NULL,
    updated_by VARCHAR(100) NULL,
    deactivation_reason TEXT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS public.business_unit_supplier_gst_mappings (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    business_unit_id UUID NOT NULL REFERENCES public.business_units(id) ON DELETE RESTRICT,
    supplier_gst_registration_id UUID NOT NULL REFERENCES public.supplier_gst_registrations(id) ON DELETE RESTRICT,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    effective_from DATE NOT NULL DEFAULT CURRENT_DATE,
    effective_to DATE NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_bu_supplier_gst_map UNIQUE (business_unit_id, supplier_gst_registration_id)
);

-- 2. Customer GST Registrations (Multi-GSTIN per customer) & Verification Logs
CREATE TABLE IF NOT EXISTS public.customer_gst_registrations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    customer_id UUID NOT NULL REFERENCES public.customers(id) ON DELETE RESTRICT,
    gstin VARCHAR(15) NOT NULL,
    legal_name VARCHAR(200) NOT NULL,
    trade_name VARCHAR(200) NULL,
    state_code CHAR(2) NOT NULL,
    state_name VARCHAR(80) NOT NULL DEFAULT '',
    constitution_of_business VARCHAR(100) NULL,
    registration_date DATE NULL,
    principal_place_of_business TEXT NULL,
    jurisdiction_info JSONB NOT NULL DEFAULT '{}'::jsonb,
    verification_status VARCHAR(30) NOT NULL DEFAULT 'unverified'
        CHECK (verification_status IN (
            'verified',
            'manual_portal_checked',
            'unverified',
            'verification_failed',
            'inactive_cancelled',
            'suspended',
            'lookup_unavailable'
        )),
    registration_status_raw VARCHAR(80) NULL,
    verification_method VARCHAR(40) NULL,
    manual_portal_reference TEXT NULL,
    checked_by VARCHAR(100) NULL,
    checked_at TIMESTAMPTZ NULL,
    last_verified_at TIMESTAMPTZ NULL,
    last_verified_provider VARCHAR(60) NULL,
    last_provider_ref VARCHAR(120) NULL,
    is_default BOOLEAN NOT NULL DEFAULT FALSE,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    deactivated_at TIMESTAMPTZ NULL,
    deactivated_by VARCHAR(100) NULL,
    deactivation_reason TEXT NULL,
    created_by VARCHAR(100) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_cust_gst_default
    ON public.customer_gst_registrations (customer_id)
    WHERE is_default = TRUE AND is_active = TRUE;

CREATE UNIQUE INDEX IF NOT EXISTS uq_cust_gst_active
    ON public.customer_gst_registrations (customer_id, gstin)
    WHERE is_active = TRUE;

CREATE INDEX IF NOT EXISTS idx_cust_gst_customer
    ON public.customer_gst_registrations (customer_id, is_active);

CREATE TABLE IF NOT EXISTS public.gstin_verification_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    customer_id UUID NULL REFERENCES public.customers(id) ON DELETE RESTRICT,
    customer_gst_registration_id UUID NULL REFERENCES public.customer_gst_registrations(id) ON DELETE RESTRICT,
    gstin VARCHAR(15) NOT NULL,
    provider_name VARCHAR(60) NOT NULL,
    provider_ref_id VARCHAR(120) NULL,
    raw_status VARCHAR(80) NULL,
    verification_status VARCHAR(30) NOT NULL
        CHECK (verification_status IN (
            'verified',
            'manual_portal_checked',
            'unverified',
            'verification_failed',
            'inactive_cancelled',
            'suspended',
            'lookup_unavailable'
        )),
    response_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
    requested_by VARCHAR(100) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_gstin_logs_gstin_created
    ON public.gstin_verification_logs (gstin, created_at DESC);

DROP TRIGGER IF EXISTS prevent_gstin_logs_mutation ON public.gstin_verification_logs;
CREATE TRIGGER prevent_gstin_logs_mutation
    BEFORE UPDATE OR DELETE ON public.gstin_verification_logs
    FOR EACH ROW EXECUTE FUNCTION public.fn_prevent_append_only_mutation();

-- 3. Billing Number Series (One-Time Setup, FY Rollover, Concurrency-Safe)
CREATE TABLE IF NOT EXISTS public.billing_number_series (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    doc_type VARCHAR(35) NOT NULL
        CHECK (doc_type IN (
            'standard_service_bill',
            'commercial_adjustment_note',
            'tax_invoice',
            'bill_of_supply',
            'credit_note',
            'debit_note',
            'gst_receipt_voucher',
            'gst_refund_voucher'
        )),
    scope_type VARCHAR(30) NOT NULL
        CHECK (scope_type IN ('business_unit', 'supplier_gst_registration')),
    scope_id UUID NOT NULL,
    financial_year VARCHAR(9) NOT NULL,
    prefix VARCHAR(30) NOT NULL,
    starting_serial INTEGER NOT NULL CHECK (starting_serial >= 1),
    last_issued_seq INTEGER NULL CHECK (last_issued_seq IS NULL OR last_issued_seq >= starting_serial),
    padding_width INTEGER NOT NULL DEFAULT 0 CHECK (padding_width >= 0 AND padding_width <= 10),
    max_serial INTEGER NULL CHECK (max_serial IS NULL OR max_serial >= starting_serial),
    status VARCHAR(20) NOT NULL DEFAULT 'draft'
        CHECK (status IN ('draft', 'active', 'exhausted', 'closed_fy', 'superseded')),
    activated_by VARCHAR(100) NULL,
    activated_at TIMESTAMPTZ NULL,
    first_issued_at TIMESTAMPTZ NULL,
    superseded_by_series_id UUID NULL REFERENCES public.billing_number_series(id) ON DELETE RESTRICT,
    superseded_reason TEXT NULL,
    closed_by VARCHAR(100) NULL,
    closed_at TIMESTAMPTZ NULL,
    created_by VARCHAR(100) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_billing_series_scope_match CHECK (
        (doc_type IN ('standard_service_bill', 'commercial_adjustment_note') AND scope_type = 'business_unit')
        OR
        (doc_type IN ('tax_invoice', 'bill_of_supply', 'credit_note', 'debit_note', 'gst_receipt_voucher', 'gst_refund_voucher') AND scope_type = 'supplier_gst_registration')
    )
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_billing_series_one_active
    ON public.billing_number_series (doc_type, scope_type, scope_id, financial_year)
    WHERE status = 'active';

CREATE OR REPLACE FUNCTION public.fn_prevent_active_series_mutation()
RETURNS TRIGGER AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'billing_number_series rows cannot be deleted (audit accountability)';
    END IF;
    IF OLD.status IN ('exhausted', 'closed_fy', 'superseded') AND NEW.status IS DISTINCT FROM OLD.status THEN
        RAISE EXCEPTION 'Terminal billing_number_series status % cannot transition to %', OLD.status, NEW.status;
    END IF;
    IF OLD.first_issued_at IS NOT NULL THEN
        IF NEW.doc_type IS DISTINCT FROM OLD.doc_type
           OR NEW.scope_type IS DISTINCT FROM OLD.scope_type
           OR NEW.scope_id IS DISTINCT FROM OLD.scope_id
           OR NEW.financial_year IS DISTINCT FROM OLD.financial_year
           OR NEW.prefix IS DISTINCT FROM OLD.prefix
           OR NEW.starting_serial IS DISTINCT FROM OLD.starting_serial
           OR NEW.padding_width IS DISTINCT FROM OLD.padding_width THEN
            RAISE EXCEPTION 'Issued billing_number_series metadata is strictly immutable once first_issued_at is set';
        END IF;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS prevent_active_series_mutation ON public.billing_number_series;
CREATE TRIGGER prevent_active_series_mutation
    BEFORE UPDATE OR DELETE ON public.billing_number_series
    FOR EACH ROW EXECUTE FUNCTION public.fn_prevent_active_series_mutation();

-- 4. Canonical Billing Branding Settings & Fail-Closed Owner/CA Policies
CREATE TABLE IF NOT EXISTS public.billing_branding_settings (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    scope_type VARCHAR(30) NOT NULL CHECK (scope_type IN ('supplier_gst_registration', 'business_unit')),
    scope_id UUID NOT NULL,
    supplier_gst_registration_id UUID NULL REFERENCES public.supplier_gst_registrations(id) ON DELETE RESTRICT,
    business_unit_id UUID NULL REFERENCES public.business_units(id) ON DELETE RESTRICT,
    logo_asset_url TEXT NULL,
    brand_name VARCHAR(200) NOT NULL,
    brand_tagline VARCHAR(250) NULL,
    contact_info TEXT NULL,
    footer_notes TEXT NULL,
    terms_text TEXT NULL,
    default_paper_size VARCHAR(4) NOT NULL DEFAULT 'A4' CHECK (default_paper_size IN ('A4', 'A5')),
    supplier_payment_instructions JSONB NOT NULL DEFAULT '{}'::jsonb,
    branding_version INTEGER NOT NULL DEFAULT 1,
    updated_by VARCHAR(100) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_branding_scope UNIQUE (scope_type, scope_id)
);

CREATE TABLE IF NOT EXISTS public.billing_policy_configs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    business_unit_id UUID NULL REFERENCES public.business_units(id) ON DELETE RESTRICT,
    policy_key VARCHAR(60) NOT NULL,
    is_configured BOOLEAN NOT NULL DEFAULT FALSE,
    policy_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    approved_by VARCHAR(100) NULL,
    approved_at TIMESTAMPTZ NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_billing_policy_key_bu
    ON public.billing_policy_configs (policy_key, COALESCE(business_unit_id, '00000000-0000-0000-0000-000000000000'::uuid));

-- 5. Extend gst_tax_policies for v2.3 zero-tax & statutory triggers
ALTER TABLE public.gst_tax_policies
    ADD COLUMN IF NOT EXISTS supplier_gst_registration_id UUID NULL REFERENCES public.supplier_gst_registrations(id) ON DELETE RESTRICT,
    ADD COLUMN IF NOT EXISTS tax_treatment VARCHAR(30) NOT NULL DEFAULT 'non_gst',
    ADD COLUMN IF NOT EXISTS statutory_invoice_required BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS advance_voucher_required BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS effective_from DATE NULL,
    ADD COLUMN IF NOT EXISTS effective_to DATE NULL,
    ADD COLUMN IF NOT EXISTS exemption_notification VARCHAR(160) NULL;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'public.gst_tax_policies'::regclass
          AND conname = 'chk_gst_tax_policies_treatment'
    ) THEN
        ALTER TABLE public.gst_tax_policies
            ADD CONSTRAINT chk_gst_tax_policies_treatment
            CHECK (tax_treatment IN ('taxable', 'exempt', 'nil_rated', 'non_gst', 'composition_supply', 'other_statutory', 'not_applicable'));
    END IF;
END $$;

UPDATE public.gst_tax_policies
SET tax_treatment = 'taxable'
WHERE tax_enabled = TRUE AND tax_treatment = 'non_gst';

-- 6. Evolve public.invoices -> public.billing_documents (preserving all existing IDs & FKs)
ALTER TABLE public.invoices RENAME TO billing_documents;

ALTER TABLE public.billing_documents RENAME COLUMN invoice_number TO document_number;
ALTER TABLE public.billing_documents RENAME COLUMN status TO document_status;
ALTER TABLE public.billing_documents RENAME COLUMN parent_invoice_id TO parent_document_id;

ALTER TABLE public.billing_documents DROP CONSTRAINT IF EXISTS invoices_invoice_number_key;
ALTER TABLE public.billing_documents DROP CONSTRAINT IF EXISTS chk_invoice_receivable_invariant;
ALTER TABLE public.billing_documents DROP CONSTRAINT IF EXISTS invoices_doc_type_check;
ALTER TABLE public.billing_documents DROP CONSTRAINT IF EXISTS invoices_status_check;

ALTER TABLE public.billing_documents
    ALTER COLUMN document_number DROP NOT NULL;

ALTER TABLE public.billing_documents
    ADD COLUMN IF NOT EXISTS numbering_scope_id UUID NULL,
    ADD COLUMN IF NOT EXISTS series_id UUID NULL REFERENCES public.billing_number_series(id) ON DELETE RESTRICT,
    ADD COLUMN IF NOT EXISTS supplier_gst_registration_id UUID NULL REFERENCES public.supplier_gst_registrations(id) ON DELETE RESTRICT,
    ADD COLUMN IF NOT EXISTS customer_gst_registration_id UUID NULL REFERENCES public.customer_gst_registrations(id) ON DELETE RESTRICT,
    ADD COLUMN IF NOT EXISTS buyer_legal_name VARCHAR(200) NULL,
    ADD COLUMN IF NOT EXISTS payment_id UUID NULL REFERENCES public.payments(id) ON DELETE RESTRICT,
    ADD COLUMN IF NOT EXISTS refund_request_id UUID NULL REFERENCES public.refund_requests(id) ON DELETE RESTRICT,
    ADD COLUMN IF NOT EXISTS supersedes_document_id UUID NULL REFERENCES public.billing_documents(id) ON DELETE RESTRICT,
    ADD COLUMN IF NOT EXISTS origin_transaction_id UUID NULL,
    ADD COLUMN IF NOT EXISTS adjustment_direction VARCHAR(10) NULL,
    ADD COLUMN IF NOT EXISTS currency_code CHAR(3) NOT NULL DEFAULT 'INR',
    ADD COLUMN IF NOT EXISTS item_discount_total NUMERIC(12, 2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS overall_discount_type VARCHAR(10) NOT NULL DEFAULT 'none',
    ADD COLUMN IF NOT EXISTS overall_discount_value NUMERIC(12, 2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS overall_discount_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS discount_approval_status VARCHAR(25) NOT NULL DEFAULT 'not_required',
    ADD COLUMN IF NOT EXISTS discount_requested_by VARCHAR(100) NULL,
    ADD COLUMN IF NOT EXISTS discount_approved_by VARCHAR(100) NULL,
    ADD COLUMN IF NOT EXISTS discount_approval_reason TEXT NULL,
    ADD COLUMN IF NOT EXISTS credit_applied_at_issuance NUMERIC(12, 2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS credit_reapplied_to_parent NUMERIC(12, 2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS external_credit_applied_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS total_credited_issued NUMERIC(12, 2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS excess_credit_generated NUMERIC(12, 2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS cancelled_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS settlement_status VARCHAR(25) NOT NULL DEFAULT 'unpaid',
    ADD COLUMN IF NOT EXISTS customer_notes TEXT NULL,
    ADD COLUMN IF NOT EXISTS internal_notes TEXT NULL,
    ADD COLUMN IF NOT EXISTS seller_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
    ADD COLUMN IF NOT EXISTS tax_treatment VARCHAR(30) NOT NULL DEFAULT 'not_applicable',
    ADD COLUMN IF NOT EXISTS tax_policy_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
    ADD COLUMN IF NOT EXISTS template_key VARCHAR(40) NOT NULL DEFAULT 'standard_service_bill',
    ADD COLUMN IF NOT EXISTS paper_size_default VARCHAR(4) NOT NULL DEFAULT 'A4',
    ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1,
    ADD COLUMN IF NOT EXISTS created_by VARCHAR(100) NULL,
    ADD COLUMN IF NOT EXISTS approved_by VARCHAR(100) NULL,
    ADD COLUMN IF NOT EXISTS voided_by VARCHAR(100) NULL,
    ADD COLUMN IF NOT EXISTS voided_at TIMESTAMPTZ NULL,
    ADD COLUMN IF NOT EXISTS void_reason TEXT NULL;

-- Backfill existing rows cleanly so v2.3 invariants hold on pre-079 test records
UPDATE public.billing_documents
SET numbering_scope_id = COALESCE(numbering_scope_id, supplier_gst_registration_id, business_unit_id),
    template_key = doc_type,
    credit_applied_at_issuance = credited_amount,
    total_credited_issued = credited_amount,
    cancelled_amount = CASE
        WHEN document_status = 'cancelled' THEN GREATEST(0, total_amount - allocated_amount - credited_amount - written_off_amount)
        ELSE 0
    END,
    outstanding_balance = CASE
        WHEN document_status = 'cancelled' THEN 0
        ELSE outstanding_balance
    END,
    settlement_status = CASE
        WHEN document_status = 'cancelled' THEN 'not_applicable'
        WHEN doc_type IN ('credit_note', 'advance_receipt', 'payment_receipt', 'gst_receipt_voucher', 'gst_refund_voucher') THEN 'not_applicable'
        WHEN written_off_amount > 0 AND outstanding_balance = 0 THEN 'written_off'
        WHEN outstanding_balance = 0 THEN 'paid'
        WHEN allocated_amount > 0 THEN 'partially_paid'
        ELSE 'unpaid'
    END,
    tax_treatment = CASE
        WHEN doc_type = 'tax_invoice' AND (cgst_amount + sgst_amount + igst_amount) > 0 THEN 'taxable'
        ELSE 'not_applicable'
    END;

ALTER TABLE public.billing_documents
    ALTER COLUMN numbering_scope_id SET NOT NULL;

ALTER TABLE public.billing_documents
    ADD CONSTRAINT chk_billing_docs_doc_type CHECK (doc_type IN (
        'standard_service_bill',
        'commercial_adjustment_note',
        'tax_invoice',
        'bill_of_supply',
        'advance_receipt',
        'credit_note',
        'debit_note',
        'payment_receipt',
        'gst_receipt_voucher',
        'gst_refund_voucher'
    )),
    ADD CONSTRAINT chk_billing_docs_status CHECK (document_status IN ('draft', 'void_draft', 'issued', 'cancelled')),
    ADD CONSTRAINT chk_billing_docs_settlement_status CHECK (settlement_status IN ('unpaid', 'partially_paid', 'paid', 'written_off', 'not_applicable')),
    ADD CONSTRAINT chk_billing_docs_adj_dir CHECK (adjustment_direction IS NULL OR adjustment_direction IN ('credit', 'debit')),
    ADD CONSTRAINT chk_billing_docs_overall_disc_type CHECK (overall_discount_type IN ('none', 'percent', 'fixed')),
    ADD CONSTRAINT chk_billing_docs_disc_approval CHECK (discount_approval_status IN ('not_required', 'pending_approval', 'approved', 'rejected')),
    ADD CONSTRAINT chk_billing_docs_tax_treatment CHECK (tax_treatment IN ('taxable', 'exempt', 'nil_rated', 'non_gst', 'composition_supply', 'other_statutory', 'not_applicable')),
    ADD CONSTRAINT chk_billing_docs_paper_size CHECK (paper_size_default IN ('A4', 'A5')),
    ADD CONSTRAINT chk_billing_docs_status_number CHECK (
        (document_status IN ('draft', 'void_draft') AND document_number IS NULL)
        OR
        (document_status IN ('issued', 'cancelled') AND document_number IS NOT NULL)
    ),
    ADD CONSTRAINT chk_billing_docs_non_negative CHECK (
        subtotal >= 0 AND item_discount_total >= 0 AND overall_discount_value >= 0 AND overall_discount_amount >= 0
        AND discount_amount >= 0 AND taxable_value >= 0 AND cgst_amount >= 0 AND sgst_amount >= 0 AND igst_amount >= 0
        AND total_amount >= 0 AND allocated_amount >= 0 AND credited_amount >= 0 AND external_credit_applied_amount >= 0
        AND credit_applied_at_issuance >= 0 AND credit_reapplied_to_parent >= 0
        AND total_credited_issued >= 0 AND excess_credit_generated >= 0
        AND written_off_amount >= 0 AND cancelled_amount >= 0 AND outstanding_balance >= 0
    ),
    ADD CONSTRAINT chk_billing_docs_credited_identity CHECK (
        credited_amount = credit_applied_at_issuance + credit_reapplied_to_parent
    ),
    ADD CONSTRAINT chk_billing_docs_total_credited_identity CHECK (
        total_credited_issued = credit_applied_at_issuance + excess_credit_generated
    ),
    ADD CONSTRAINT chk_billing_docs_receivable_invariant CHECK (
        doc_type IN ('credit_note', 'advance_receipt', 'payment_receipt', 'gst_receipt_voucher', 'gst_refund_voucher')
        OR (doc_type = 'commercial_adjustment_note' AND adjustment_direction = 'credit')
        OR total_amount = allocated_amount + credited_amount + external_credit_applied_amount + written_off_amount + cancelled_amount + outstanding_balance
    );

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'public.billing_documents'::regclass
          AND conname = 'uq_billing_docs_id_cust_bu'
    ) THEN
        ALTER TABLE public.billing_documents
            ADD CONSTRAINT uq_billing_docs_id_cust_bu UNIQUE (id, customer_id, business_unit_id);
    END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_billing_docs_scoped_number
    ON public.billing_documents (doc_type, numbering_scope_id, financial_year, document_number)
    WHERE document_number IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_billing_docs_payment_receipt
    ON public.billing_documents (payment_id)
    WHERE doc_type = 'payment_receipt' AND payment_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_billing_docs_one_active_booking
    ON public.billing_documents (booking_id)
    WHERE booking_id IS NOT NULL
      AND doc_type IN ('standard_service_bill', 'tax_invoice', 'bill_of_supply')
      AND document_status IN ('draft', 'issued');

CREATE INDEX IF NOT EXISTS idx_billing_docs_cust_status
    ON public.billing_documents (customer_id, document_status, settlement_status);

-- Default-fill helper for any legacy insert path through public.invoices view
CREATE OR REPLACE FUNCTION public.fn_billing_documents_defaults()
RETURNS TRIGGER AS $$
BEGIN
    IF NEW.numbering_scope_id IS NULL THEN
        NEW.numbering_scope_id := COALESCE(NEW.supplier_gst_registration_id, NEW.business_unit_id);
    END IF;
    IF NEW.template_key IS NULL OR NEW.template_key = '' THEN
        NEW.template_key := NEW.doc_type;
    END IF;
    IF NEW.document_status = 'issued' AND NEW.settlement_status = 'unpaid'
       AND NEW.doc_type IN ('credit_note', 'advance_receipt', 'payment_receipt', 'gst_receipt_voucher', 'gst_refund_voucher') THEN
        NEW.settlement_status := 'not_applicable';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_billing_documents_defaults ON public.billing_documents;
CREATE TRIGGER trg_billing_documents_defaults
    BEFORE INSERT ON public.billing_documents
    FOR EACH ROW EXECUTE FUNCTION public.fn_billing_documents_defaults();

-- Immutability & Lifecycle Trigger for billing_documents
CREATE OR REPLACE FUNCTION public.fn_prevent_issued_billing_doc_mutation()
RETURNS TRIGGER AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        IF OLD.document_status IN ('issued', 'cancelled') THEN
            RAISE EXCEPTION 'Issued or cancelled billing_documents cannot be deleted';
        END IF;
        RETURN OLD;
    END IF;

    IF OLD.document_status IN ('void_draft', 'cancelled') THEN
        RAISE EXCEPTION 'Terminal billing_documents status % is immutable', OLD.document_status;
    END IF;

    IF OLD.document_status = 'issued' THEN
        IF NEW.document_status NOT IN ('issued', 'cancelled') THEN
            RAISE EXCEPTION 'Invalid document_status transition from issued to %', NEW.document_status;
        END IF;
        IF NEW.document_status = 'cancelled' THEN
            IF OLD.allocated_amount <> 0
               OR OLD.credited_amount <> 0
               OR OLD.total_credited_issued <> 0
               OR OLD.external_credit_applied_amount <> 0
               OR OLD.written_off_amount <> 0 THEN
                RAISE EXCEPTION 'Cannot cancel billing document with active allocations, credits, or write-offs';
            END IF;
        END IF;

        IF NEW.id IS DISTINCT FROM OLD.id
           OR NEW.doc_type IS DISTINCT FROM OLD.doc_type
           OR NEW.document_number IS DISTINCT FROM OLD.document_number
           OR NEW.numbering_scope_id IS DISTINCT FROM OLD.numbering_scope_id
           OR NEW.series_id IS DISTINCT FROM OLD.series_id
           OR NEW.financial_year IS DISTINCT FROM OLD.financial_year
           OR NEW.business_unit_id IS DISTINCT FROM OLD.business_unit_id
           OR NEW.city_id IS DISTINCT FROM OLD.city_id
           OR NEW.supplier_gst_registration_id IS DISTINCT FROM OLD.supplier_gst_registration_id
           OR NEW.customer_id IS DISTINCT FROM OLD.customer_id
           OR NEW.customer_gst_registration_id IS DISTINCT FROM OLD.customer_gst_registration_id
           OR NEW.buyer_gstin IS DISTINCT FROM OLD.buyer_gstin
           OR NEW.buyer_legal_name IS DISTINCT FROM OLD.buyer_legal_name
           OR NEW.place_of_supply_state_code IS DISTINCT FROM OLD.place_of_supply_state_code
           OR NEW.subtotal IS DISTINCT FROM OLD.subtotal
           OR NEW.item_discount_total IS DISTINCT FROM OLD.item_discount_total
           OR NEW.overall_discount_type IS DISTINCT FROM OLD.overall_discount_type
           OR NEW.overall_discount_value IS DISTINCT FROM OLD.overall_discount_value
           OR NEW.overall_discount_amount IS DISTINCT FROM OLD.overall_discount_amount
           OR NEW.discount_amount IS DISTINCT FROM OLD.discount_amount
           OR NEW.taxable_value IS DISTINCT FROM OLD.taxable_value
           OR NEW.cgst_amount IS DISTINCT FROM OLD.cgst_amount
           OR NEW.sgst_amount IS DISTINCT FROM OLD.sgst_amount
           OR NEW.igst_amount IS DISTINCT FROM OLD.igst_amount
           OR NEW.round_off_amount IS DISTINCT FROM OLD.round_off_amount
           OR NEW.total_amount IS DISTINCT FROM OLD.total_amount
           OR NEW.seller_snapshot IS DISTINCT FROM OLD.seller_snapshot
           OR NEW.tax_treatment IS DISTINCT FROM OLD.tax_treatment
           OR NEW.tax_policy_snapshot IS DISTINCT FROM OLD.tax_policy_snapshot
           OR NEW.immutable_snapshot IS DISTINCT FROM OLD.immutable_snapshot
           OR NEW.customer_notes IS DISTINCT FROM OLD.customer_notes
           OR NEW.issue_date IS DISTINCT FROM OLD.issue_date
           OR NEW.issued_by IS DISTINCT FROM OLD.issued_by
           OR NEW.issued_at IS DISTINCT FROM OLD.issued_at THEN
            RAISE EXCEPTION 'Issued billing_documents commercial, tax, party, and number fields are strictly immutable';
        END IF;
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS prevent_issued_billing_doc_mutation ON public.billing_documents;
CREATE TRIGGER prevent_issued_billing_doc_mutation
    BEFORE UPDATE OR DELETE ON public.billing_documents
    FOR EACH ROW EXECUTE FUNCTION public.fn_prevent_issued_billing_doc_mutation();

-- 7. Extend invoice_lines for v2.3 two-level discounts & reusable item lines
ALTER TABLE public.invoice_lines
    ADD COLUMN IF NOT EXISTS line_order INTEGER NOT NULL DEFAULT 1,
    ADD COLUMN IF NOT EXISTS item_code VARCHAR(60) NULL,
    ADD COLUMN IF NOT EXISTS item_name VARCHAR(200) NULL,
    ADD COLUMN IF NOT EXISTS uom VARCHAR(30) NOT NULL DEFAULT 'unit',
    ADD COLUMN IF NOT EXISTS discount_type VARCHAR(10) NOT NULL DEFAULT 'none',
    ADD COLUMN IF NOT EXISTS discount_value NUMERIC(12, 2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS overall_discount_share NUMERIC(12, 2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS tax_treatment VARCHAR(30) NOT NULL DEFAULT 'not_applicable';

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'public.invoice_lines'::regclass
          AND conname = 'chk_invoice_lines_discount_type'
    ) THEN
        ALTER TABLE public.invoice_lines
            ADD CONSTRAINT chk_invoice_lines_discount_type
            CHECK (discount_type IN ('none', 'percent', 'fixed'));
    END IF;
END $$;

-- 8. Customer Credit Balances (1:1 per excess-generating Credit Note / adjustment; zero-excess creates ZERO pools)
CREATE TABLE IF NOT EXISTS public.customer_credit_balances (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    business_unit_id UUID NOT NULL REFERENCES public.business_units(id) ON DELETE RESTRICT,
    customer_id UUID NOT NULL REFERENCES public.customers(id) ON DELETE RESTRICT,
    source_credit_document_id UUID NOT NULL REFERENCES public.billing_documents(id) ON DELETE RESTRICT,
    parent_document_id UUID NOT NULL REFERENCES public.billing_documents(id) ON DELETE RESTRICT,
    excess_credit_generated NUMERIC(12, 2) NOT NULL CHECK (excess_credit_generated > 0),
    credit_reapplied_to_parent NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (credit_reapplied_to_parent >= 0),
    credit_applied_to_other_docs NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (credit_applied_to_other_docs >= 0),
    credit_reserved_for_refund NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (credit_reserved_for_refund >= 0),
    credit_refunded_amount NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (credit_refunded_amount >= 0),
    remaining_unapplied_credit NUMERIC(12, 2) NOT NULL CHECK (remaining_unapplied_credit >= 0),
    created_by VARCHAR(100) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_ccb_source_credit_doc UNIQUE (source_credit_document_id),
    CONSTRAINT uq_ccb_composite_attribution UNIQUE (id, source_credit_document_id, parent_document_id, customer_id, business_unit_id),
    CONSTRAINT fk_ccb_source_doc_cust_bu FOREIGN KEY (source_credit_document_id, customer_id, business_unit_id)
        REFERENCES public.billing_documents (id, customer_id, business_unit_id) ON DELETE RESTRICT,
    CONSTRAINT fk_ccb_parent_doc_cust_bu FOREIGN KEY (parent_document_id, customer_id, business_unit_id)
        REFERENCES public.billing_documents (id, customer_id, business_unit_id) ON DELETE RESTRICT,
    CONSTRAINT chk_ccb_pool_conservation CHECK (
        excess_credit_generated =
            credit_reapplied_to_parent +
            credit_applied_to_other_docs +
            credit_reserved_for_refund +
            credit_refunded_amount +
            remaining_unapplied_credit
    )
);

CREATE INDEX IF NOT EXISTS idx_ccb_customer_bu
    ON public.customer_credit_balances (customer_id, business_unit_id);

-- 9. Normalized Event-Level Customer Credit Lifecycle (Append-Only, Two-Class Model)
CREATE TABLE IF NOT EXISTS public.customer_credit_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    business_unit_id UUID NOT NULL REFERENCES public.business_units(id) ON DELETE RESTRICT,
    customer_id UUID NOT NULL REFERENCES public.customers(id) ON DELETE RESTRICT,
    credit_document_id UUID NOT NULL REFERENCES public.billing_documents(id) ON DELETE RESTRICT,
    parent_document_id UUID NOT NULL REFERENCES public.billing_documents(id) ON DELETE RESTRICT,
    credit_balance_id UUID NULL REFERENCES public.customer_credit_balances(id) ON DELETE RESTRICT,
    event_type VARCHAR(45) NOT NULL,
    amount NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
    target_document_id UUID NULL REFERENCES public.billing_documents(id) ON DELETE RESTRICT,
    refund_request_id UUID NULL REFERENCES public.refund_requests(id) ON DELETE RESTRICT,
    related_event_id UUID NULL REFERENCES public.customer_credit_events(id) ON DELETE RESTRICT,
    actor VARCHAR(100) NOT NULL,
    reason TEXT NULL,
    idempotency_key VARCHAR(160) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_cce_credit_doc_cust_bu FOREIGN KEY (credit_document_id, customer_id, business_unit_id)
        REFERENCES public.billing_documents (id, customer_id, business_unit_id) ON DELETE RESTRICT,
    CONSTRAINT fk_cce_parent_doc_cust_bu FOREIGN KEY (parent_document_id, customer_id, business_unit_id)
        REFERENCES public.billing_documents (id, customer_id, business_unit_id) ON DELETE RESTRICT,
    CONSTRAINT fk_cce_pool_attribution FOREIGN KEY (credit_balance_id, credit_document_id, parent_document_id, customer_id, business_unit_id)
        REFERENCES public.customer_credit_balances (id, source_credit_document_id, parent_document_id, customer_id, business_unit_id) ON DELETE RESTRICT,
    CONSTRAINT chk_cce_two_class_model CHECK (
        (event_type IN ('credit_issued', 'credit_applied_to_parent') AND credit_balance_id IS NULL)
        OR
        (event_type IN (
            'excess_credit_generated',
            'excess_credit_reapplied_to_parent',
            'excess_credit_reapplication_reversed',
            'credit_applied_to_other_doc',
            'credit_application_reversed',
            'credit_reserved_for_refund',
            'refund_approved',
            'refund_rejected',
            'refund_executed',
            'refund_execution_reversed'
        ) AND credit_balance_id IS NOT NULL)
    ),
    CONSTRAINT chk_cce_other_doc_target CHECK (
        event_type <> 'credit_applied_to_other_doc'
        OR (target_document_id IS NOT NULL AND target_document_id <> parent_document_id)
    ),
    CONSTRAINT chk_cce_app_reversal_links CHECK (
        event_type <> 'credit_application_reversed'
        OR (target_document_id IS NOT NULL AND related_event_id IS NOT NULL)
    ),
    CONSTRAINT chk_cce_refund_link CHECK (
        event_type NOT IN ('credit_reserved_for_refund', 'refund_approved', 'refund_rejected', 'refund_executed', 'refund_execution_reversed')
        OR refund_request_id IS NOT NULL
    )
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_cce_credit_issued
    ON public.customer_credit_events (credit_document_id)
    WHERE event_type = 'credit_issued';

CREATE UNIQUE INDEX IF NOT EXISTS uq_cce_credit_applied_parent
    ON public.customer_credit_events (credit_document_id)
    WHERE event_type = 'credit_applied_to_parent';

CREATE UNIQUE INDEX IF NOT EXISTS uq_cce_excess_generated
    ON public.customer_credit_events (credit_balance_id)
    WHERE event_type = 'excess_credit_generated';

CREATE UNIQUE INDEX IF NOT EXISTS uq_cce_app_reversed_once
    ON public.customer_credit_events (related_event_id)
    WHERE event_type = 'credit_application_reversed';

CREATE UNIQUE INDEX IF NOT EXISTS uq_cce_idempotency
    ON public.customer_credit_events (credit_document_id, event_type, idempotency_key);

CREATE INDEX IF NOT EXISTS idx_cce_parent_doc
    ON public.customer_credit_events (parent_document_id, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_cce_pool
    ON public.customer_credit_events (credit_balance_id, created_at ASC)
    WHERE credit_balance_id IS NOT NULL;

DROP TRIGGER IF EXISTS prevent_customer_credit_events_mutation ON public.customer_credit_events;
CREATE TRIGGER prevent_customer_credit_events_mutation
    BEFORE UPDATE OR DELETE ON public.customer_credit_events
    FOR EACH ROW EXECUTE FUNCTION public.fn_prevent_append_only_mutation();

-- 10. Refund Requests Source Isolation & Reversal Fields
ALTER TABLE public.refund_requests DROP CONSTRAINT IF EXISTS refund_requests_status_check;
ALTER TABLE public.refund_requests ALTER COLUMN payment_id DROP NOT NULL;

ALTER TABLE public.refund_requests
    ADD COLUMN IF NOT EXISTS source_type VARCHAR(30) NOT NULL DEFAULT 'unallocated_payment',
    ADD COLUMN IF NOT EXISTS credit_balance_id UUID NULL REFERENCES public.customer_credit_balances(id) ON DELETE RESTRICT,
    ADD COLUMN IF NOT EXISTS refund_mode VARCHAR(30) NULL,
    ADD COLUMN IF NOT EXISTS execution_date DATE NULL,
    ADD COLUMN IF NOT EXISTS reversed_by VARCHAR(100) NULL,
    ADD COLUMN IF NOT EXISTS reversed_at TIMESTAMPTZ NULL,
    ADD COLUMN IF NOT EXISTS reversal_reason TEXT NULL;

ALTER TABLE public.refund_requests
    ADD CONSTRAINT refund_requests_status_check
        CHECK (status IN ('requested', 'approved', 'rejected', 'processing', 'completed', 'failed', 'reversed')),
    ADD CONSTRAINT chk_refund_source_type
        CHECK (source_type IN ('customer_credit', 'unallocated_payment')),
    ADD CONSTRAINT chk_refund_source_isolation CHECK (
        (source_type = 'customer_credit' AND credit_balance_id IS NOT NULL AND payment_id IS NULL)
        OR
        (source_type = 'unallocated_payment' AND payment_id IS NOT NULL AND credit_balance_id IS NULL)
    );

-- 11. Financial Ledger Entry Types Expansion
ALTER TABLE public.financial_ledger_entries DROP CONSTRAINT IF EXISTS financial_ledger_entries_source_document_type_check;
ALTER TABLE public.financial_ledger_entries DROP CONSTRAINT IF EXISTS financial_ledger_entries_entry_type_check;

ALTER TABLE public.financial_ledger_entries
    ADD CONSTRAINT financial_ledger_entries_source_document_type_check CHECK (
        source_document_type IN (
            'booking', 'contract', 'invoice', 'payment', 'refund', 'credit_note', 'debit_note', 'write_off', 'adjustment',
            'standard_service_bill', 'commercial_adjustment_note', 'bill_of_supply', 'gst_receipt_voucher', 'gst_refund_voucher', 'customer_credit'
        )
    ),
    ADD CONSTRAINT financial_ledger_entries_entry_type_check CHECK (
        entry_type IN (
            'customer_charge', 'booking_charge', 'contract_charge',
            'manual_payment', 'payment_allocation', 'allocation_reversal',
            'advance_receipt', 'advance_adjustment',
            'refund', 'credit_note', 'debit_note', 'adjustment', 'write_off',
            'credit_reapplication', 'credit_carry_forward', 'credit_application_reversal',
            'refund_reversal', 'document_cancellation', 'tax_reversal'
        )
    );

-- 12. Update v_payments_effective to include refund_reserved_amount, refunded_amount, and unallocated_balance
DROP VIEW IF EXISTS public.v_payments_effective;
CREATE OR REPLACE VIEW public.v_payments_effective AS
SELECT
    p.id,
    p.business_unit_id,
    bu.code AS business_unit_code,
    bu.name AS business_unit_name,
    p.receipt_number,
    p.customer_id,
    c.name AS customer_name,
    c.phone AS customer_phone,
    p.booking_id,
    p.currency_code,
    p.amount,
    p.payment_mode,
    p.receiving_account_id AS original_receiving_account_id,
    COALESCE(acct_corr.effective_receiving_account_id, p.receiving_account_id) AS effective_receiving_account_id,
    ra_eff.name AS effective_receiving_account_name,
    ra_eff.account_type AS effective_account_type,
    p.payment_date AS original_payment_date,
    COALESCE(date_corr.effective_payment_date, p.payment_date) AS effective_payment_date,
    p.reference_no,
    p.verification_status,
    p.collected_by_staff_id,
    p.recorded_by,
    p.recorded_at,
    p.notes,
    COALESCE(alloc.allocated_total, 0)::NUMERIC(12, 2) AS allocated_amount,
    COALESCE(ref_agg.refund_reserved_total, 0)::NUMERIC(12, 2) AS refund_reserved_amount,
    COALESCE(ref_agg.refunded_total, 0)::NUMERIC(12, 2) AS refunded_amount,
    CASE
        WHEN p.verification_status = 'confirmed' THEN
            GREATEST(0, p.amount - COALESCE(alloc.allocated_total, 0) - COALESCE(ref_agg.refund_reserved_total, 0) - COALESCE(ref_agg.refunded_total, 0))::NUMERIC(12, 2)
        ELSE 0::NUMERIC(12, 2)
    END AS unallocated_balance,
    CASE
        WHEN p.verification_status = 'confirmed' THEN
            GREATEST(0, p.amount - COALESCE(alloc.allocated_total, 0) - COALESCE(ref_agg.refund_reserved_total, 0) - COALESCE(ref_agg.refunded_total, 0))::NUMERIC(12, 2)
        ELSE 0::NUMERIC(12, 2)
    END AS unallocated_credit_amount
FROM public.payments p
JOIN public.business_units bu ON p.business_unit_id = bu.id
JOIN public.customers c ON p.customer_id = c.id
LEFT JOIN LATERAL (
    SELECT effective_receiving_account_id
    FROM public.payment_correction_events
    WHERE payment_id = p.id
      AND event_type = 'account_reclassification'
      AND effective_receiving_account_id IS NOT NULL
    ORDER BY created_at DESC
    LIMIT 1
) acct_corr ON TRUE
LEFT JOIN LATERAL (
    SELECT effective_payment_date
    FROM public.payment_correction_events
    WHERE payment_id = p.id
      AND event_type = 'date_correction'
      AND effective_payment_date IS NOT NULL
    ORDER BY created_at DESC
    LIMIT 1
) date_corr ON TRUE
JOIN public.receiving_accounts ra_eff
    ON ra_eff.id = COALESCE(acct_corr.effective_receiving_account_id, p.receiving_account_id)
LEFT JOIN LATERAL (
    SELECT SUM(pa.allocated_amount) AS allocated_total
    FROM public.payment_allocations pa
    WHERE pa.payment_id = p.id AND pa.status = 'active'
) alloc ON TRUE
LEFT JOIN LATERAL (
    SELECT
        SUM(CASE WHEN rr.status IN ('requested', 'approved', 'processing') THEN rr.amount ELSE 0 END) AS refund_reserved_total,
        SUM(CASE WHEN rr.status = 'completed' THEN rr.amount ELSE 0 END) AS refunded_total
    FROM public.refund_requests rr
    WHERE rr.source_type = 'unallocated_payment'
      AND rr.payment_id = p.id
) ref_agg ON TRUE;

-- 13. Update fn_validate_payment_allocation to query billing_documents & enforce refund reservation conservation
CREATE OR REPLACE FUNCTION public.fn_validate_payment_allocation()
RETURNS TRIGGER AS $$
DECLARE
    p_rec RECORD;
    b_rec RECORD;
    inv_rec RECORD;
    cnt_rec RECORD;
    total_alloc NUMERIC(12, 2);
    total_refund_locked NUMERIC(12, 2);
BEGIN
    IF TG_OP = 'UPDATE' AND OLD.status = 'active' AND NEW.status = 'reversed' THEN
        RETURN NEW;
    END IF;

    SELECT customer_id, business_unit_id, amount, verification_status INTO p_rec
    FROM public.payments WHERE id = NEW.payment_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Payment % not found', NEW.payment_id;
    END IF;

    IF p_rec.verification_status <> 'confirmed' THEN
        RAISE EXCEPTION 'Only confirmed payments can be allocated (status=%)', p_rec.verification_status;
    END IF;

    IF NEW.booking_id IS NULL AND NEW.invoice_id IS NULL AND NEW.contract_id IS NULL THEN
        RAISE EXCEPTION 'Allocation requires at least one target (booking_id, invoice_id, or contract_id)';
    END IF;

    IF NEW.booking_id IS NOT NULL THEN
        SELECT id, customer_id, business_unit_id, contract_id INTO b_rec
        FROM public.bookings WHERE id = NEW.booking_id;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Booking % not found for payment allocation', NEW.booking_id;
        END IF;
        IF b_rec.customer_id <> p_rec.customer_id THEN
            RAISE EXCEPTION 'Customer mismatch between payment and booking';
        END IF;
        IF b_rec.business_unit_id IS NOT NULL AND b_rec.business_unit_id IS DISTINCT FROM p_rec.business_unit_id THEN
            RAISE EXCEPTION 'Business unit mismatch between payment (%) and booking (%)', p_rec.business_unit_id, b_rec.business_unit_id;
        END IF;
    END IF;

    IF NEW.invoice_id IS NOT NULL THEN
        SELECT id, customer_id, business_unit_id, booking_id, contract_id, document_status INTO inv_rec
        FROM public.billing_documents WHERE id = NEW.invoice_id;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Billing document % not found for payment allocation', NEW.invoice_id;
        END IF;
        IF inv_rec.document_status <> 'issued' THEN
            RAISE EXCEPTION 'Only issued billing documents can receive allocations (status=%)', inv_rec.document_status;
        END IF;
        IF inv_rec.customer_id <> p_rec.customer_id THEN
            RAISE EXCEPTION 'Customer mismatch between payment and billing document';
        END IF;
        IF inv_rec.business_unit_id IS NOT NULL AND inv_rec.business_unit_id IS DISTINCT FROM p_rec.business_unit_id THEN
            RAISE EXCEPTION 'Business unit mismatch between payment (%) and billing document (%)', p_rec.business_unit_id, inv_rec.business_unit_id;
        END IF;
    END IF;

    IF NEW.contract_id IS NOT NULL THEN
        SELECT id, customer_id, business_unit_id INTO cnt_rec
        FROM public.contracts WHERE id = NEW.contract_id;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Contract % not found for payment allocation', NEW.contract_id;
        END IF;
        IF cnt_rec.customer_id <> p_rec.customer_id THEN
            RAISE EXCEPTION 'Customer mismatch between payment and contract';
        END IF;
        IF cnt_rec.business_unit_id IS NOT NULL AND cnt_rec.business_unit_id IS DISTINCT FROM p_rec.business_unit_id THEN
            RAISE EXCEPTION 'Business unit mismatch between payment (%) and contract (%)', p_rec.business_unit_id, cnt_rec.business_unit_id;
        END IF;
    END IF;

    IF NEW.contract_id IS NOT NULL AND NEW.booking_id IS NOT NULL THEN
        IF b_rec.contract_id IS NULL OR b_rec.contract_id <> NEW.contract_id THEN
            RAISE EXCEPTION 'Booking % does not belong to contract %', NEW.booking_id, NEW.contract_id;
        END IF;
    END IF;

    IF NEW.contract_id IS NOT NULL AND NEW.invoice_id IS NOT NULL THEN
        IF inv_rec.contract_id IS NULL OR inv_rec.contract_id <> NEW.contract_id THEN
            RAISE EXCEPTION 'Billing document % does not belong to contract %', NEW.invoice_id, NEW.contract_id;
        END IF;
    END IF;

    IF NEW.booking_id IS NOT NULL AND NEW.invoice_id IS NOT NULL THEN
        IF inv_rec.booking_id IS NOT NULL THEN
            IF inv_rec.booking_id <> NEW.booking_id THEN
                RAISE EXCEPTION 'Billing document % belongs to a different booking (%)', NEW.invoice_id, inv_rec.booking_id;
            END IF;
        ELSIF inv_rec.contract_id IS NULL OR b_rec.contract_id IS NULL OR inv_rec.contract_id <> b_rec.contract_id THEN
            RAISE EXCEPTION 'Billing document % is not linked to booking % or its contract', NEW.invoice_id, NEW.booking_id;
        END IF;
    END IF;

    SELECT COALESCE(SUM(allocated_amount), 0) INTO total_alloc
    FROM public.payment_allocations
    WHERE payment_id = NEW.payment_id AND status = 'active' AND id <> NEW.id;

    SELECT COALESCE(SUM(amount), 0) INTO total_refund_locked
    FROM public.refund_requests
    WHERE source_type = 'unallocated_payment'
      AND payment_id = NEW.payment_id
      AND status IN ('requested', 'approved', 'processing', 'completed');

    IF (total_alloc + total_refund_locked + NEW.allocated_amount) > p_rec.amount THEN
        RAISE EXCEPTION 'Allocation exceeds available unallocated payment balance (% + % + % > %)', total_alloc, total_refund_locked, NEW.allocated_amount, p_rec.amount;
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- 14. Auto-updatable Compatibility View public.invoices (preserves existing readers/tests)
CREATE OR REPLACE VIEW public.invoices AS
SELECT
    id,
    document_number AS invoice_number,
    financial_year,
    doc_type,
    billing_trigger,
    document_status AS status,
    business_unit_id,
    city_id,
    customer_id,
    booking_id,
    contract_id,
    parent_document_id AS parent_invoice_id,
    seller_gstin,
    seller_state_code,
    buyer_gstin,
    place_of_supply_state_code,
    subtotal,
    discount_amount,
    taxable_value,
    cgst_amount,
    sgst_amount,
    igst_amount,
    round_off_amount,
    total_amount,
    allocated_amount,
    credited_amount,
    written_off_amount,
    outstanding_balance,
    issue_date,
    due_date,
    immutable_snapshot,
    idempotency_key,
    issued_by,
    issued_at,
    cancelled_by,
    cancelled_at,
    cancellation_reason,
    created_at,
    cycle_number,
    billing_cycle_start,
    billing_cycle_end
FROM public.billing_documents
WHERE doc_type IN (
    'standard_service_bill',
    'commercial_adjustment_note',
    'tax_invoice',
    'bill_of_supply',
    'advance_receipt',
    'credit_note',
    'debit_note'
);

COMMIT;
