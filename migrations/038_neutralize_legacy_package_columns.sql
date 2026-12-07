-- =========================================================================
-- MIGRATION 038: NEUTRALIZE LEGACY PACKAGE COLUMNS ON UPGRADED DATABASES
-- Legacy pre-BRD schemas left behind validity_value (DEFAULT 30),
-- validity_unit (DEFAULT 'days'), and base_price (DEFAULT 0.00) on
-- public.packages. Because BRD savePackage writes only validity_days,
-- price_5_seater, and price_5_plus_seater, those legacy defaults stayed at
-- 30 / 0.00 on newly created packages (e.g. Solar AMC 365-day packages).
-- =========================================================================

DO $$
DECLARE
    col_name TEXT;
BEGIN
    FOREACH col_name IN ARRAY ARRAY['validity_value', 'validity_unit', 'base_price'] LOOP
        IF EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'packages' AND column_name = col_name
        ) THEN
            EXECUTE format('ALTER TABLE public.packages ALTER COLUMN %I DROP NOT NULL', col_name);
            EXECUTE format('ALTER TABLE public.packages ALTER COLUMN %I DROP DEFAULT', col_name);
        END IF;
    END LOOP;

    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'packages' AND column_name = 'validity_value'
    ) THEN
        EXECUTE 'UPDATE public.packages SET validity_days = COALESCE(validity_days, validity_value, 30) WHERE validity_days IS NULL';
        EXECUTE 'UPDATE public.packages SET validity_value = NULL WHERE validity_value IS NOT NULL';
    END IF;

    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'packages' AND column_name = 'validity_unit'
    ) THEN
        EXECUTE 'UPDATE public.packages SET validity_unit = NULL WHERE validity_unit IS NOT NULL';
    END IF;

    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'packages' AND column_name = 'base_price'
    ) THEN
        EXECUTE 'UPDATE public.packages SET base_price = NULL WHERE base_price IS NOT NULL';
    END IF;
END $$;
