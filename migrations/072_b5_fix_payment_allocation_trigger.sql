-- =========================================================================
-- Migration 072: CWP B5-C — Fix fn_validate_payment_allocation() Trigger
--   for Nullable booking_id & Multi-Target Allocation Consistency
--
-- Scope (DB-DEV Authorized):
--   - Preserve payment existence & confirmed verification checks
--   - Preserve active->reversed UPDATE pass-through
--   - Validate booking only when NEW.booking_id IS NOT NULL
--   - Validate invoice customer & business_unit_id when NEW.invoice_id IS NOT NULL
--   - Validate contract customer & business_unit_id when NEW.contract_id IS NOT NULL
--   - Enforce cross-target link consistency across supplied (booking, invoice, contract)
--   - Fail closed if no target or missing/mismatched target record
-- =========================================================================

CREATE OR REPLACE FUNCTION public.fn_validate_payment_allocation()
RETURNS TRIGGER AS $$
DECLARE
    p_rec RECORD;
    b_rec RECORD;
    inv_rec RECORD;
    cnt_rec RECORD;
    total_alloc NUMERIC(12, 2);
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
        SELECT id, customer_id, business_unit_id, booking_id, contract_id INTO inv_rec
        FROM public.invoices WHERE id = NEW.invoice_id;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Invoice % not found for payment allocation', NEW.invoice_id;
        END IF;
        IF inv_rec.customer_id <> p_rec.customer_id THEN
            RAISE EXCEPTION 'Customer mismatch between payment and invoice';
        END IF;
        IF inv_rec.business_unit_id IS NOT NULL AND inv_rec.business_unit_id IS DISTINCT FROM p_rec.business_unit_id THEN
            RAISE EXCEPTION 'Business unit mismatch between payment (%) and invoice (%)', p_rec.business_unit_id, inv_rec.business_unit_id;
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

    -- Cross-target consistency checks across all supplied targets
    IF NEW.contract_id IS NOT NULL AND NEW.booking_id IS NOT NULL THEN
        IF b_rec.contract_id IS NULL OR b_rec.contract_id <> NEW.contract_id THEN
            RAISE EXCEPTION 'Booking % does not belong to contract %', NEW.booking_id, NEW.contract_id;
        END IF;
    END IF;

    IF NEW.contract_id IS NOT NULL AND NEW.invoice_id IS NOT NULL THEN
        IF inv_rec.contract_id IS NULL OR inv_rec.contract_id <> NEW.contract_id THEN
            RAISE EXCEPTION 'Invoice % does not belong to contract %', NEW.invoice_id, NEW.contract_id;
        END IF;
    END IF;

    IF NEW.booking_id IS NOT NULL AND NEW.invoice_id IS NOT NULL THEN
        IF inv_rec.booking_id IS NOT NULL THEN
            IF inv_rec.booking_id <> NEW.booking_id THEN
                RAISE EXCEPTION 'Invoice % belongs to a different booking (%)', NEW.invoice_id, inv_rec.booking_id;
            END IF;
        ELSIF inv_rec.contract_id IS NULL OR b_rec.contract_id IS NULL OR inv_rec.contract_id <> b_rec.contract_id THEN
            RAISE EXCEPTION 'Invoice % is not linked to booking % or its contract', NEW.invoice_id, NEW.booking_id;
        END IF;
    END IF;

    SELECT COALESCE(SUM(allocated_amount), 0) INTO total_alloc
    FROM public.payment_allocations
    WHERE payment_id = NEW.payment_id AND status = 'active' AND (NEW.id IS NULL OR id <> NEW.id);
    IF (total_alloc + NEW.allocated_amount) > p_rec.amount THEN
        RAISE EXCEPTION 'Allocation exceeds payment amount (% + % > %)', total_alloc, NEW.allocated_amount, p_rec.amount;
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;
