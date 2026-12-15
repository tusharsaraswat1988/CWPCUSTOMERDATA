-- =========================================================================
-- Migration 043: Phase 1A Closure Fixes
-- Enforces business_unit_id consistency in fn_validate_payment_allocation
-- =========================================================================

CREATE OR REPLACE FUNCTION public.fn_validate_payment_allocation()
RETURNS TRIGGER AS $$
DECLARE
    p_rec RECORD;
    b_rec RECORD;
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
    SELECT customer_id, business_unit_id INTO b_rec FROM public.bookings WHERE id = NEW.booking_id;
    IF NOT FOUND OR b_rec.customer_id <> p_rec.customer_id THEN
        RAISE EXCEPTION 'Customer mismatch between payment and booking';
    END IF;
    IF b_rec.business_unit_id IS NOT NULL AND b_rec.business_unit_id <> p_rec.business_unit_id THEN
        RAISE EXCEPTION 'Business unit mismatch between payment (%) and booking (%)', p_rec.business_unit_id, b_rec.business_unit_id;
    END IF;
    SELECT COALESCE(SUM(allocated_amount), 0) INTO total_alloc
    FROM public.payment_allocations
    WHERE payment_id = NEW.payment_id AND status = 'active' AND id <> NEW.id;
    IF (total_alloc + NEW.allocated_amount) > p_rec.amount THEN
        RAISE EXCEPTION 'Allocation exceeds payment amount (% + % > %)', total_alloc, NEW.allocated_amount, p_rec.amount;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;
