-- Migration 058: Widen public.audit_logs.action from legacy VARCHAR(20) to VARCHAR(100)
-- Legacy pre-BRD tables created before 001_brd_schema.sql carried VARCHAR(20), causing
-- service booking creation with staff assignment ('BOOKING_CREATED_AND_ASSIGNED', 28 chars)
-- and manual completed bookings ('BOOKING_CREATED_AND_COMPLETED_MANUAL', 36 chars) to fail.
ALTER TABLE public.audit_logs
    ALTER COLUMN action TYPE VARCHAR(100);
