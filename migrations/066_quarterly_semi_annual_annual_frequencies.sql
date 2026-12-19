-- Migration 066: Allow quarterly, semi_annual, and annual frequencies on packages, bookings, and booking_consumables
-- Aligns package_items, bookings, and booking_consumables with Phase 5 contracts frequency model
-- so Solar AMC (e.g., quarterly cleaning with annual upfront payment) works end-to-end.

DO $$
DECLARE
  tbl TEXT;
  con_rec RECORD;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['package_items', 'bookings', 'booking_consumables']
  LOOP
    IF to_regclass('public.' || tbl) IS NOT NULL THEN
      FOR con_rec IN
        SELECT c.conname
        FROM pg_constraint c
        JOIN pg_class t ON t.oid = c.conrelid
        JOIN pg_namespace n ON n.oid = t.relnamespace
        WHERE n.nspname = 'public'
          AND t.relname = tbl
          AND c.contype = 'c'
          AND pg_get_constraintdef(c.oid) ILIKE '%frequency%'
      LOOP
        EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT IF EXISTS %I', tbl, con_rec.conname);
      END LOOP;

      EXECUTE format(
        'ALTER TABLE public.%I ADD CONSTRAINT %I CHECK (frequency IS NULL OR frequency IN (''daily'', ''alternate'', ''weekly'', ''biweekly'', ''monthly'', ''quarterly'', ''semi_annual'', ''annual'', ''one_time''))',
        tbl,
        tbl || '_frequency_check'
      );
    END IF;
  END LOOP;
END $$;
