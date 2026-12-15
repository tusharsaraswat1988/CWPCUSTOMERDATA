-- =========================================================================
-- 041: Fix legacy unfiltered uq_route_stop_sequence on public.route_stops
-- =========================================================================
-- Legacy schemas upgraded by 033_upgrade_legacy_to_brd_v1.sql retained the
-- unfiltered unique constraint/index `uq_route_stop_sequence` on
-- (route_id, sequence_order), which blocks moving/reordering stops when
-- inactive (is_active = FALSE) rows or temporary sequence_order values exist.
-- Replace any unfiltered unique constraint/index on (route_id, sequence_order)
-- with the BRD partial unique index `uq_route_stops_active_seq`
-- (WHERE is_active = TRUE).
-- =========================================================================

DO $$
DECLARE
    con_rec RECORD;
    idx_rec RECORD;
    max_seq INTEGER;
BEGIN
    -- 1. Drop legacy named constraint/index if present
    ALTER TABLE public.route_stops DROP CONSTRAINT IF EXISTS uq_route_stop_sequence;
    DROP INDEX IF EXISTS public.uq_route_stop_sequence;

    -- 2. Drop any other unfiltered unique constraint on (route_id, sequence_order)
    FOR con_rec IN
        SELECT c.conname
        FROM pg_constraint c
        JOIN pg_class t ON c.conrelid = t.oid
        JOIN pg_namespace n ON t.relnamespace = n.oid
        WHERE n.nspname = 'public'
          AND t.relname = 'route_stops'
          AND c.contype = 'u'
          AND pg_get_constraintdef(c.oid) ILIKE '%route_id%'
          AND pg_get_constraintdef(c.oid) ILIKE '%sequence_order%'
    LOOP
        EXECUTE format('ALTER TABLE public.route_stops DROP CONSTRAINT IF EXISTS %I', con_rec.conname);
    END LOOP;

    -- 3. Drop any other unfiltered unique index on (route_id, sequence_order)
    --    (keep partial unique indexes that already have WHERE is_active = true)
    FOR idx_rec IN
        SELECT i.indexname
        FROM pg_indexes i
        WHERE i.schemaname = 'public'
          AND i.tablename = 'route_stops'
          AND i.indexdef ILIKE 'CREATE UNIQUE INDEX%'
          AND i.indexdef ILIKE '%(route_id, sequence_order)%'
          AND i.indexdef NOT ILIKE '%WHERE%is_active%'
    LOOP
        EXECUTE format('DROP INDEX IF EXISTS public.%I', idx_rec.indexname);
    END LOOP;

    -- 4. Recompact active route_stops per route_id so (route_id, sequence_order)
    --    is strictly 1..N with zero duplicates before creating the partial unique index.
    SELECT COALESCE(MAX(sequence_order), 0) INTO max_seq FROM public.route_stops;

    WITH ranked AS (
        SELECT id,
               ROW_NUMBER() OVER (PARTITION BY route_id ORDER BY sequence_order ASC, created_at ASC, id ASC) AS rn
        FROM public.route_stops
        WHERE is_active = TRUE
    )
    UPDATE public.route_stops rs
    SET sequence_order = max_seq + 1000000 + r.rn
    FROM ranked r
    WHERE rs.id = r.id;

    WITH ranked AS (
        SELECT id,
               ROW_NUMBER() OVER (PARTITION BY route_id ORDER BY sequence_order ASC, created_at ASC, id ASC) AS rn
        FROM public.route_stops
        WHERE is_active = TRUE
    )
    UPDATE public.route_stops rs
    SET sequence_order = r.rn,
        updated_at = CURRENT_TIMESTAMP
    FROM ranked r
    WHERE rs.id = r.id;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_route_stops_active_seq
    ON public.route_stops (route_id, sequence_order)
    WHERE is_active = TRUE;
