-- =========================================================================
-- FINAL HARDENED MIGRATION PROPOSAL: P0 Payroll Financial Integrity
-- Scope: FIN-02 (Fuel Claims), FIN-03 (Work Attribution), FIN-05 (Financial Ledger)
-- STATUS: PROPOSED FOR OWNER REVIEW — DO NOT EXECUTE WITHOUT APPROVAL
-- Target Environment: DB-DEV ONLY (ep-weathered-frost-bi6gwflo).
-- Production: STRICTLY OUT OF SCOPE / NOT AUTHORIZED.
--
-- Canonical Lock Ordering (enforced by application & workflow functions):
--   1. public.payroll_runs (SELECT ... FOR UPDATE)
--   2. public.fuel_claims (SELECT ... FOR UPDATE) / public.staff_advances
--   3. public.payroll_items
--   4. public.payroll_work_attributions
--   5. public.salary_settlements -> public.financial_ledger_entries
-- =========================================================================

BEGIN;

-- -------------------------------------------------------------------------
-- 0. SCHEMA-AWARE PREFLIGHT & PRE-EXISTING OBJECT VERIFICATION
-- -------------------------------------------------------------------------
DO $$
DECLARE
    v_dup_fuel_count INTEGER;
    v_null_fuel_fk INTEGER;
    v_has_staff_id BOOLEAN;
    v_invalid_ledger INTEGER;
    v_orphan_items INTEGER;

    v_rec RECORD;
    v_cols TEXT[];
    v_con_def TEXT;
    v_con_norm TEXT;
    v_att_notnull BOOLEAN;
    v_has_alloc_pct BOOLEAN;
    v_proc_def TEXT;

    -- Exact canonical normalized CHECK definitions (casts stripped, lowercase, single-spaced)
    c_src_pre CONSTANT TEXT := 'check (source_document_type = any (array[''booking'', ''contract'', ''invoice'', ''payment'', ''refund'', ''credit_note'', ''debit_note'', ''write_off'', ''adjustment'', ''standard_service_bill'', ''commercial_adjustment_note'', ''bill_of_supply'', ''gst_receipt_voucher'', ''gst_refund_voucher'', ''customer_credit'']))';
    c_src_post CONSTANT TEXT := 'check (source_document_type = any (array[''booking'', ''contract'', ''invoice'', ''payment'', ''refund'', ''credit_note'', ''debit_note'', ''write_off'', ''adjustment'', ''standard_service_bill'', ''commercial_adjustment_note'', ''bill_of_supply'', ''gst_receipt_voucher'', ''gst_refund_voucher'', ''customer_credit'', ''salary_settlement'']))';
    c_entry_pre CONSTANT TEXT := 'check (entry_type = any (array[''customer_charge'', ''booking_charge'', ''contract_charge'', ''manual_payment'', ''payment_allocation'', ''allocation_reversal'', ''advance_receipt'', ''advance_adjustment'', ''refund'', ''credit_note'', ''debit_note'', ''adjustment'', ''write_off'', ''credit_reapplication'', ''credit_carry_forward'', ''credit_application_reversal'', ''refund_reversal'', ''document_cancellation'', ''tax_reversal'']))';
    c_entry_post CONSTANT TEXT := 'check (entry_type = any (array[''customer_charge'', ''booking_charge'', ''contract_charge'', ''manual_payment'', ''payment_allocation'', ''allocation_reversal'', ''advance_receipt'', ''advance_adjustment'', ''refund'', ''credit_note'', ''debit_note'', ''adjustment'', ''write_off'', ''credit_reapplication'', ''credit_carry_forward'', ''credit_application_reversal'', ''refund_reversal'', ''document_cancellation'', ''tax_reversal'', ''salary_settlement'']))';
    c_xor_norm CONSTANT TEXT := 'check (not entry_type is distinct from ''salary_settlement'' and staff_id is not null and customer_id is null and not source_document_type is distinct from ''salary_settlement'' or entry_type is not null and entry_type is distinct from ''salary_settlement'' and source_document_type is not null and source_document_type is distinct from ''salary_settlement'' and customer_id is not null and staff_id is null)';
    c_pwa_src CONSTANT TEXT := 'check (source_table = any (array[''service_jobs'', ''work_occurrences'', ''dcc_daily_jobs'']))';
    c_pwa_status CONSTANT TEXT := 'check (status = any (array[''active'', ''finalized'', ''voided'']))';
    c_pwa_lifecycle CONSTANT TEXT := 'check (status = ''active'' and finalized_at is null and voided_at is null or status = ''finalized'' and finalized_at is not null and voided_at is null or status = ''voided'' and finalized_at is null and voided_at is not null)';
BEGIN
    -- 0a. FIN-02: Detect duplicate active/pending fuel claims for (staff_id, claim_date)
    SELECT COUNT(*) INTO v_dup_fuel_count
    FROM (
        SELECT staff_id, claim_date
        FROM public.fuel_claims
        WHERE status IN ('pending', 'approved')
        GROUP BY staff_id, claim_date
        HAVING COUNT(*) > 1
    ) dup;
    IF v_dup_fuel_count > 0 THEN
        RAISE EXCEPTION 'PREFLIGHT ABORT (FIN-02): % duplicate (staff_id, claim_date) pending/approved fuel_claims groups detected. Resolve manually before migration; never auto-delete.', v_dup_fuel_count;
    END IF;

    -- 0b. FIN-02: Ensure no NULL required FKs in fuel_claims
    SELECT COUNT(*) INTO v_null_fuel_fk
    FROM public.fuel_claims
    WHERE business_unit_id IS NULL OR staff_id IS NULL;
    IF v_null_fuel_fk > 0 THEN
        RAISE EXCEPTION 'PREFLIGHT ABORT (FIN-02): % fuel_claims rows have NULL business_unit_id or staff_id.', v_null_fuel_fk;
    END IF;

    -- 0c. FIN-05: Schema-aware idempotent ledger counterparty & NULL-safety preflight
    SELECT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'financial_ledger_entries' AND column_name = 'staff_id'
    ) INTO v_has_staff_id;

    IF NOT v_has_staff_id THEN
        SELECT COUNT(*) INTO v_invalid_ledger
        FROM public.financial_ledger_entries
        WHERE customer_id IS NULL
           OR entry_type IS NULL
           OR source_document_type IS NULL;
        IF v_invalid_ledger > 0 THEN
            RAISE EXCEPTION 'PREFLIGHT ABORT (FIN-05 pre-migration): % financial_ledger_entries rows have NULL customer_id, entry_type, or source_document_type.', v_invalid_ledger;
        END IF;
    ELSE
        SELECT COUNT(*) INTO v_invalid_ledger
        FROM public.financial_ledger_entries
        WHERE entry_type IS NULL
           OR source_document_type IS NULL
           OR NOT (
               (
                   entry_type IS NOT DISTINCT FROM 'salary_settlement'
                   AND staff_id IS NOT NULL
                   AND customer_id IS NULL
                   AND source_document_type IS NOT DISTINCT FROM 'salary_settlement'
               )
               OR
               (
                   entry_type IS NOT NULL
                   AND entry_type IS DISTINCT FROM 'salary_settlement'
                   AND source_document_type IS NOT NULL
                   AND source_document_type IS DISTINCT FROM 'salary_settlement'
                   AND customer_id IS NOT NULL
                   AND staff_id IS NULL
               )
           );
        IF v_invalid_ledger > 0 THEN
            RAISE EXCEPTION 'PREFLIGHT ABORT (FIN-05 post-migration): % financial_ledger_entries rows violate NULL-safe XOR counterparty or salary_settlement rules.', v_invalid_ledger;
        END IF;
    END IF;

    -- 0d. FIN-03: Ensure no orphan payroll_items exist without parent payroll_runs
    SELECT COUNT(*) INTO v_orphan_items
    FROM public.payroll_items pi
    LEFT JOIN public.payroll_runs pr ON pr.id = pi.payroll_run_id
    WHERE pr.id IS NULL;
    IF v_orphan_items > 0 THEN
        RAISE EXCEPTION 'PREFLIGHT ABORT (FIN-03): % orphan payroll_items rows detected.', v_orphan_items;
    END IF;

    -- ---------------------------------------------------------------------
    -- 0e. Pre-existing fuel_claims Object Verification (P0-04 fixed aliases, P1-07 full index metadata)
    -- ---------------------------------------------------------------------
    SELECT a.atttypid::regtype::text, a.attnotnull INTO v_rec
    FROM pg_attribute a
    WHERE a.attrelid = 'public.fuel_claims'::regclass AND a.attname = 'finalized_payroll_run_id' AND NOT a.attisdropped;
    IF FOUND THEN
        IF v_rec.atttypid::regtype::text <> 'uuid' OR v_rec.attnotnull THEN
            RAISE EXCEPTION 'DEFINITION ABORT: fuel_claims.finalized_payroll_run_id must be nullable uuid (found %, notnull=%).', v_rec.atttypid::regtype::text, v_rec.attnotnull;
        END IF;
        SELECT c.contype, c.confrelid, c.confdeltype,
               ARRAY(SELECT a.attname::text FROM unnest(c.conkey) WITH ORDINALITY AS k(attnum, ord) JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum ORDER BY k.ord) AS local_cols,
               ARRAY(SELECT a.attname::text FROM unnest(c.confkey) WITH ORDINALITY AS k(attnum, ord) JOIN pg_attribute a ON a.attrelid = c.confrelid AND a.attnum = k.attnum ORDER BY k.ord) AS ref_cols
        INTO v_rec
        FROM pg_constraint c
        WHERE c.conrelid = 'public.fuel_claims'::regclass AND c.contype = 'f'
          AND ARRAY(SELECT a.attname::text FROM unnest(c.conkey) WITH ORDINALITY AS k(attnum, ord) JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum ORDER BY k.ord) = ARRAY['finalized_payroll_run_id'];
        IF NOT FOUND OR v_rec.contype <> 'f' OR v_rec.confrelid <> 'public.payroll_runs'::regclass
           OR v_rec.confdeltype <> 'r' OR v_rec.local_cols <> ARRAY['finalized_payroll_run_id'] OR v_rec.ref_cols <> ARRAY['id'] THEN
            RAISE EXCEPTION 'DEFINITION ABORT: fuel_claims.finalized_payroll_run_id FK invalid (confrelid=%, del=%, local=%, ref=%).', v_rec.confrelid, v_rec.confdeltype, v_rec.local_cols, v_rec.ref_cols;
        END IF;
    END IF;

    SELECT format_type(a.atttypid, a.atttypmod) AS ftype, a.attnotnull INTO v_rec
    FROM pg_attribute a
    WHERE a.attrelid = 'public.fuel_claims'::regclass AND a.attname = 'approved_kilometers' AND NOT a.attisdropped;
    IF FOUND THEN
        IF v_rec.ftype <> 'numeric(10,2)' OR v_rec.attnotnull THEN
            RAISE EXCEPTION 'DEFINITION ABORT: fuel_claims.approved_kilometers must be nullable numeric(10,2) (found %).', v_rec.ftype;
        END IF;
        IF NOT EXISTS (
            SELECT 1 FROM pg_constraint c
            WHERE c.conrelid = 'public.fuel_claims'::regclass AND c.contype = 'c'
              AND regexp_replace(lower(pg_get_constraintdef(c.oid, true)), '[\s()]+', '', 'g')
                  = 'checkapproved_kilometersisnullorapproved_kilometers>=0::numeric'
        ) THEN
            RAISE EXCEPTION 'DEFINITION ABORT: fuel_claims.approved_kilometers missing exact non-negative CHECK constraint.';
        END IF;
    END IF;

    SELECT format_type(a.atttypid, a.atttypmod) AS ftype, a.attnotnull INTO v_rec
    FROM pg_attribute a
    WHERE a.attrelid = 'public.fuel_claims'::regclass AND a.attname = 'idempotency_key' AND NOT a.attisdropped;
    IF FOUND AND (v_rec.ftype <> 'character varying(160)' OR v_rec.attnotnull) THEN
        RAISE EXCEPTION 'DEFINITION ABORT: fuel_claims.idempotency_key must be nullable varchar(160) (found %).', v_rec.ftype;
    END IF;

    -- fuel_claims indexes: am, unique, valid/ready/live, indnkeyatts=indnatts, no expressions, ordered cols, exact pred
    SELECT am.amname, i.indisunique, i.indisvalid, i.indisready, i.indislive,
           i.indnkeyatts, i.indnatts, (i.indexprs IS NULL) AS no_exprs,
           ARRAY(SELECT a.attname::text FROM unnest(i.indkey) WITH ORDINALITY AS k(attnum, ord) JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum ORDER BY k.ord) AS cols,
           pg_get_expr(i.indpred, i.indrelid) AS pred
    INTO v_rec
    FROM pg_class c JOIN pg_index i ON i.indexrelid = c.oid JOIN pg_am am ON am.oid = c.relam
    WHERE c.relnamespace = 'public'::regnamespace AND c.relname = 'uq_fuel_claims_idempotency' AND i.indrelid = 'public.fuel_claims'::regclass;
    IF FOUND AND (v_rec.amname <> 'btree' OR NOT v_rec.indisunique OR NOT v_rec.indisvalid OR NOT v_rec.indisready OR NOT v_rec.indislive
                  OR v_rec.indnkeyatts <> 1 OR v_rec.indnatts <> 1 OR NOT v_rec.no_exprs
                  OR v_rec.cols <> ARRAY['idempotency_key'] OR v_rec.pred IS DISTINCT FROM '(idempotency_key IS NOT NULL)') THEN
        RAISE EXCEPTION 'DEFINITION ABORT: uq_fuel_claims_idempotency has incompatible index metadata.';
    END IF;

    SELECT am.amname, i.indisunique, i.indisvalid, i.indisready, i.indislive,
           i.indnkeyatts, i.indnatts, (i.indexprs IS NULL) AS no_exprs,
           ARRAY(SELECT a.attname::text FROM unnest(i.indkey) WITH ORDINALITY AS k(attnum, ord) JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum ORDER BY k.ord) AS cols,
           regexp_replace(regexp_replace(lower(pg_get_expr(i.indpred, i.indrelid)), '::character varying|::text\[\]|::text', '', 'g'), '\s+', ' ', 'g') AS pred_norm
    INTO v_rec
    FROM pg_class c JOIN pg_index i ON i.indexrelid = c.oid JOIN pg_am am ON am.oid = c.relam
    WHERE c.relnamespace = 'public'::regnamespace AND c.relname = 'uq_fuel_claims_staff_date_active' AND i.indrelid = 'public.fuel_claims'::regclass;
    IF FOUND AND (
        v_rec.amname <> 'btree' OR NOT v_rec.indisunique OR NOT v_rec.indisvalid OR NOT v_rec.indisready OR NOT v_rec.indislive
        OR v_rec.indnkeyatts <> 2 OR v_rec.indnatts <> 2 OR NOT v_rec.no_exprs
        OR v_rec.cols <> ARRAY['staff_id', 'claim_date']
        OR v_rec.pred_norm NOT IN (
            '((status) = any ((array[''pending'', ''approved''])))',
            '((status) = any (array[(''pending''), (''approved'')]))',
            '((status) = any (array[''pending'', ''approved'']))'
        )
    ) THEN
        RAISE EXCEPTION 'DEFINITION ABORT: uq_fuel_claims_staff_date_active has incompatible index metadata (pred=%).', v_rec.pred_norm;
    END IF;

    SELECT am.amname, i.indisunique, i.indisvalid, i.indisready, i.indislive,
           i.indnkeyatts, i.indnatts, (i.indexprs IS NULL) AS no_exprs,
           ARRAY(SELECT a.attname::text FROM unnest(i.indkey) WITH ORDINALITY AS k(attnum, ord) JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum ORDER BY k.ord) AS cols,
           pg_get_expr(i.indpred, i.indrelid) AS pred
    INTO v_rec
    FROM pg_class c JOIN pg_index i ON i.indexrelid = c.oid JOIN pg_am am ON am.oid = c.relam
    WHERE c.relnamespace = 'public'::regnamespace AND c.relname = 'idx_fuel_claims_finalized_run' AND i.indrelid = 'public.fuel_claims'::regclass;
    IF FOUND AND (v_rec.amname <> 'btree' OR v_rec.indisunique OR NOT v_rec.indisvalid OR NOT v_rec.indisready OR NOT v_rec.indislive
                  OR v_rec.indnkeyatts <> 1 OR v_rec.indnatts <> 1 OR NOT v_rec.no_exprs
                  OR v_rec.cols <> ARRAY['finalized_payroll_run_id'] OR v_rec.pred IS DISTINCT FROM '(finalized_payroll_run_id IS NOT NULL)') THEN
        RAISE EXCEPTION 'DEFINITION ABORT: idx_fuel_claims_finalized_run has incompatible index metadata.';
    END IF;

    -- ---------------------------------------------------------------------
    -- 0f. Pre-existing payroll_items composite unique & backing index verification
    -- ---------------------------------------------------------------------
    SELECT c.contype, c.condeferrable, c.condeferred, c.convalidated, c.conindid,
           ARRAY(SELECT a.attname::text FROM unnest(c.conkey) WITH ORDINALITY AS k(attnum, ord) JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum ORDER BY k.ord) AS cols
    INTO v_rec
    FROM pg_constraint c
    WHERE c.conname = 'uq_payroll_items_id_run_staff' AND c.conrelid = 'public.payroll_items'::regclass;
    IF FOUND THEN
        IF v_rec.contype <> 'u' OR v_rec.condeferrable OR v_rec.condeferred OR NOT v_rec.convalidated
           OR v_rec.cols <> ARRAY['id', 'payroll_run_id', 'staff_id'] THEN
            RAISE EXCEPTION 'DEFINITION ABORT: uq_payroll_items_id_run_staff constraint metadata invalid.';
        END IF;
        SELECT am.amname, i.indisunique, i.indisvalid, i.indisready, i.indislive,
               i.indnkeyatts, i.indnatts, (i.indexprs IS NULL) AS no_exprs, (i.indpred IS NULL) AS no_pred,
               ARRAY(SELECT a.attname::text FROM unnest(i.indkey) WITH ORDINALITY AS k(attnum, ord) JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum ORDER BY k.ord) AS idx_cols
        INTO v_rec
        FROM pg_index i JOIN pg_class ic ON ic.oid = i.indexrelid JOIN pg_am am ON am.oid = ic.relam
        WHERE i.indexrelid = v_rec.conindid;
        IF NOT FOUND OR v_rec.amname <> 'btree' OR NOT v_rec.indisunique OR NOT v_rec.indisvalid OR NOT v_rec.indisready OR NOT v_rec.indislive
           OR v_rec.indnkeyatts <> 3 OR v_rec.indnatts <> 3 OR NOT v_rec.no_exprs OR NOT v_rec.no_pred
           OR v_rec.idx_cols <> ARRAY['id', 'payroll_run_id', 'staff_id'] THEN
            RAISE EXCEPTION 'DEFINITION ABORT: uq_payroll_items_id_run_staff backing index metadata invalid.';
        END IF;
    END IF;

    -- ---------------------------------------------------------------------
    -- 0g. Pre-existing payroll_work_attributions verification (on re-run)
    -- ---------------------------------------------------------------------
    IF to_regclass('public.payroll_work_attributions') IS NOT NULL THEN
        SELECT EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'payroll_work_attributions' AND column_name = 'allocation_pct'
        ) INTO v_has_alloc_pct;
        IF v_has_alloc_pct THEN
            RAISE EXCEPTION 'DEFINITION ABORT: payroll_work_attributions has forbidden allocation_pct column.';
        END IF;

        SELECT ARRAY(
            SELECT a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull::text || ':' || COALESCE(pg_get_expr(d.adbin, d.adrelid), 'NULL')
            FROM pg_attribute a
            LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
            WHERE a.attrelid = 'public.payroll_work_attributions'::regclass AND a.attnum > 0 AND NOT a.attisdropped
            ORDER BY a.attnum
        ) INTO v_cols;
        IF v_cols <> ARRAY[
            'id:uuid:true:gen_random_uuid()',
            'payroll_run_id:uuid:true:NULL',
            'payroll_item_id:uuid:true:NULL',
            'staff_id:uuid:true:NULL',
            'source_table:character varying(40):true:NULL',
            'source_record_id:uuid:true:NULL',
            'amount:numeric(12,2):true:NULL',
            'status:character varying(20):true:''active''::character varying',
            'created_at:timestamp with time zone:true:CURRENT_TIMESTAMP',
            'finalized_at:timestamp with time zone:false:NULL',
            'voided_at:timestamp with time zone:false:NULL'
        ] THEN
            RAISE EXCEPTION 'DEFINITION ABORT: payroll_work_attributions columns/defaults do not match expected schema: %', v_cols;
        END IF;

        -- Primary Key
        SELECT c.contype,
               ARRAY(SELECT a.attname::text FROM unnest(c.conkey) WITH ORDINALITY AS k(attnum, ord) JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum ORDER BY k.ord) AS cols
        INTO v_rec
        FROM pg_constraint c
        WHERE c.conrelid = 'public.payroll_work_attributions'::regclass AND c.contype = 'p';
        IF NOT FOUND OR v_rec.cols <> ARRAY['id'] THEN
            RAISE EXCEPTION 'DEFINITION ABORT: payroll_work_attributions missing Primary Key on (id).';
        END IF;

        -- All 3 Foreign Keys (contype, confrelid, confdeltype, ordered local_cols, ordered ref_cols)
        SELECT c.contype, c.confrelid, c.confdeltype,
               ARRAY(SELECT a.attname::text FROM unnest(c.conkey) WITH ORDINALITY AS k(attnum, ord) JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum ORDER BY k.ord) AS local_cols,
               ARRAY(SELECT a.attname::text FROM unnest(c.confkey) WITH ORDINALITY AS k(attnum, ord) JOIN pg_attribute a ON a.attrelid = c.confrelid AND a.attnum = k.attnum ORDER BY k.ord) AS ref_cols
        INTO v_rec
        FROM pg_constraint c
        WHERE c.conrelid = 'public.payroll_work_attributions'::regclass AND c.contype = 'f'
          AND ARRAY(SELECT a.attname::text FROM unnest(c.conkey) WITH ORDINALITY AS k(attnum, ord) JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum ORDER BY k.ord) = ARRAY['payroll_run_id'];
        IF NOT FOUND OR v_rec.confrelid <> 'public.payroll_runs'::regclass OR v_rec.confdeltype <> 'r' OR v_rec.local_cols <> ARRAY['payroll_run_id'] OR v_rec.ref_cols <> ARRAY['id'] THEN
            RAISE EXCEPTION 'DEFINITION ABORT: payroll_work_attributions.payroll_run_id FK invalid.';
        END IF;

        SELECT c.contype, c.confrelid, c.confdeltype,
               ARRAY(SELECT a.attname::text FROM unnest(c.conkey) WITH ORDINALITY AS k(attnum, ord) JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum ORDER BY k.ord) AS local_cols,
               ARRAY(SELECT a.attname::text FROM unnest(c.confkey) WITH ORDINALITY AS k(attnum, ord) JOIN pg_attribute a ON a.attrelid = c.confrelid AND a.attnum = k.attnum ORDER BY k.ord) AS ref_cols
        INTO v_rec
        FROM pg_constraint c
        WHERE c.conrelid = 'public.payroll_work_attributions'::regclass AND c.contype = 'f'
          AND ARRAY(SELECT a.attname::text FROM unnest(c.conkey) WITH ORDINALITY AS k(attnum, ord) JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum ORDER BY k.ord) = ARRAY['staff_id'];
        IF NOT FOUND OR v_rec.confrelid <> 'public.staff'::regclass OR v_rec.confdeltype <> 'r' OR v_rec.local_cols <> ARRAY['staff_id'] OR v_rec.ref_cols <> ARRAY['id'] THEN
            RAISE EXCEPTION 'DEFINITION ABORT: payroll_work_attributions.staff_id FK invalid.';
        END IF;

        SELECT c.contype, c.confrelid, c.confdeltype,
               ARRAY(SELECT a.attname::text FROM unnest(c.conkey) WITH ORDINALITY AS k(attnum, ord) JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum ORDER BY k.ord) AS local_cols,
               ARRAY(SELECT a.attname::text FROM unnest(c.confkey) WITH ORDINALITY AS k(attnum, ord) JOIN pg_attribute a ON a.attrelid = c.confrelid AND a.attnum = k.attnum ORDER BY k.ord) AS ref_cols
        INTO v_rec
        FROM pg_constraint c
        WHERE c.conname = 'fk_pwa_item_run_staff' AND c.conrelid = 'public.payroll_work_attributions'::regclass;
        IF NOT FOUND OR v_rec.contype <> 'f' OR v_rec.confrelid <> 'public.payroll_items'::regclass OR v_rec.confdeltype <> 'r'
           OR v_rec.local_cols <> ARRAY['payroll_item_id', 'payroll_run_id', 'staff_id']
           OR v_rec.ref_cols <> ARRAY['id', 'payroll_run_id', 'staff_id'] THEN
            RAISE EXCEPTION 'DEFINITION ABORT: fk_pwa_item_run_staff FK invalid.';
        END IF;

        -- All 4 CHECK constraints verified via exact normalized expression equality (P1-06)
        SELECT pg_get_constraintdef(c.oid, true) INTO v_con_def
        FROM pg_constraint c WHERE c.conname = 'chk_pwa_lifecycle_timestamps' AND c.conrelid = 'public.payroll_work_attributions'::regclass AND c.contype = 'c';
        IF v_con_def IS NULL OR regexp_replace(regexp_replace(lower(v_con_def), '::character varying|::text\[\]|::text', '', 'g'), '\s+', ' ', 'g') IS DISTINCT FROM c_pwa_lifecycle THEN
            RAISE EXCEPTION 'DEFINITION ABORT: chk_pwa_lifecycle_timestamps exact mismatch: %', v_con_def;
        END IF;

        IF NOT EXISTS (
            SELECT 1 FROM pg_constraint c WHERE c.conrelid = 'public.payroll_work_attributions'::regclass AND c.contype = 'c'
              AND regexp_replace(regexp_replace(lower(pg_get_constraintdef(c.oid, true)), '::character varying|::text\[\]|::text', '', 'g'), '\s+', ' ', 'g') = c_pwa_src
        ) THEN
            RAISE EXCEPTION 'DEFINITION ABORT: payroll_work_attributions missing exact source_table CHECK constraint.';
        END IF;

        IF NOT EXISTS (
            SELECT 1 FROM pg_constraint c WHERE c.conrelid = 'public.payroll_work_attributions'::regclass AND c.contype = 'c'
              AND regexp_replace(lower(pg_get_constraintdef(c.oid, true)), '[\s()]+', '', 'g') = 'checkamount>=0::numeric'
        ) THEN
            RAISE EXCEPTION 'DEFINITION ABORT: payroll_work_attributions missing exact amount >= 0 CHECK constraint.';
        END IF;

        IF NOT EXISTS (
            SELECT 1 FROM pg_constraint c WHERE c.conrelid = 'public.payroll_work_attributions'::regclass AND c.contype = 'c'
              AND regexp_replace(regexp_replace(lower(pg_get_constraintdef(c.oid, true)), '::character varying|::text\[\]|::text', '', 'g'), '\s+', ' ', 'g') = c_pwa_status
        ) THEN
            RAISE EXCEPTION 'DEFINITION ABORT: payroll_work_attributions missing exact status CHECK constraint.';
        END IF;

        -- Both indexes verified with full metadata (P1-07)
        SELECT am.amname, i.indisunique, i.indisvalid, i.indisready, i.indislive,
               i.indnkeyatts, i.indnatts, (i.indexprs IS NULL) AS no_exprs,
               ARRAY(SELECT a.attname::text FROM unnest(i.indkey) WITH ORDINALITY AS k(attnum, ord) JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum ORDER BY k.ord) AS cols,
               regexp_replace(regexp_replace(lower(pg_get_expr(i.indpred, i.indrelid)), '::character varying|::text\[\]|::text', '', 'g'), '\s+', ' ', 'g') AS pred_norm
        INTO v_rec
        FROM pg_class c JOIN pg_index i ON i.indexrelid = c.oid JOIN pg_am am ON am.oid = c.relam
        WHERE c.relnamespace = 'public'::regnamespace AND c.relname = 'uq_payroll_work_attr_locked' AND i.indrelid = 'public.payroll_work_attributions'::regclass;
        IF NOT FOUND OR v_rec.amname <> 'btree' OR NOT v_rec.indisunique OR NOT v_rec.indisvalid OR NOT v_rec.indisready OR NOT v_rec.indislive
           OR v_rec.indnkeyatts <> 2 OR v_rec.indnatts <> 2 OR NOT v_rec.no_exprs
           OR v_rec.cols <> ARRAY['source_table', 'source_record_id']
           OR v_rec.pred_norm NOT IN (
               '((status) = any ((array[''active'', ''finalized''])))',
               '((status) = any (array[(''active''), (''finalized'')]))',
               '((status) = any (array[''active'', ''finalized'']))'
           ) THEN
            RAISE EXCEPTION 'DEFINITION ABORT: uq_payroll_work_attr_locked metadata invalid (pred=%).', v_rec.pred_norm;
        END IF;

        SELECT am.amname, i.indisunique, i.indisvalid, i.indisready, i.indislive,
               i.indnkeyatts, i.indnatts, (i.indexprs IS NULL) AS no_exprs, (i.indpred IS NULL) AS no_pred,
               ARRAY(SELECT a.attname::text FROM unnest(i.indkey) WITH ORDINALITY AS k(attnum, ord) JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum ORDER BY k.ord) AS cols
        INTO v_rec
        FROM pg_class c JOIN pg_index i ON i.indexrelid = c.oid JOIN pg_am am ON am.oid = c.relam
        WHERE c.relnamespace = 'public'::regnamespace AND c.relname = 'idx_payroll_work_attr_run' AND i.indrelid = 'public.payroll_work_attributions'::regclass;
        IF NOT FOUND OR v_rec.amname <> 'btree' OR v_rec.indisunique OR NOT v_rec.indisvalid OR NOT v_rec.indisready OR NOT v_rec.indislive
           OR v_rec.indnkeyatts <> 2 OR v_rec.indnatts <> 2 OR NOT v_rec.no_exprs OR NOT v_rec.no_pred
           OR v_rec.cols <> ARRAY['payroll_run_id', 'status'] THEN
            RAISE EXCEPTION 'DEFINITION ABORT: idx_payroll_work_attr_run metadata invalid.';
        END IF;

        -- Trigger metadata verification
        SELECT t.tgtype, t.tgenabled, t.tgfoid::regprocedure::text AS proc_sig
        INTO v_rec
        FROM pg_trigger t
        WHERE t.tgrelid = 'public.payroll_work_attributions'::regclass
          AND t.tgname = 'tg_guard_payroll_work_attribution_immutability'
          AND NOT t.tgisinternal;
        IF NOT FOUND OR v_rec.tgtype <> 27 OR v_rec.tgenabled NOT IN ('O', 'A')
           OR v_rec.proc_sig <> 'fn_guard_payroll_work_attribution_immutability()' THEN
            RAISE EXCEPTION 'DEFINITION ABORT: tg_guard_payroll_work_attribution_immutability invalid (found=%).', v_rec;
        END IF;
    END IF;

    -- ---------------------------------------------------------------------
    -- 0h. Pre-existing financial_ledger_entries verification (P0-01, P1-06, P1-07)
    -- ---------------------------------------------------------------------
    SELECT a.attnotnull INTO v_att_notnull FROM pg_attribute a
    WHERE a.attrelid = 'public.financial_ledger_entries'::regclass AND a.attname = 'entry_type' AND NOT a.attisdropped;
    IF NOT v_att_notnull THEN
        RAISE EXCEPTION 'DEFINITION ABORT: financial_ledger_entries.entry_type must be NOT NULL.';
    END IF;

    SELECT a.attnotnull INTO v_att_notnull FROM pg_attribute a
    WHERE a.attrelid = 'public.financial_ledger_entries'::regclass AND a.attname = 'source_document_type' AND NOT a.attisdropped;
    IF NOT v_att_notnull THEN
        RAISE EXCEPTION 'DEFINITION ABORT: financial_ledger_entries.source_document_type must be NOT NULL.';
    END IF;

    SELECT a.atttypid::regtype::text, a.attnotnull INTO v_rec
    FROM pg_attribute a
    WHERE a.attrelid = 'public.financial_ledger_entries'::regclass AND a.attname = 'staff_id' AND NOT a.attisdropped;
    IF FOUND THEN
        IF v_rec.atttypid::regtype::text <> 'uuid' OR v_rec.attnotnull THEN
            RAISE EXCEPTION 'DEFINITION ABORT: financial_ledger_entries.staff_id must be nullable uuid.';
        END IF;
        SELECT c.contype, c.confrelid, c.confdeltype,
               ARRAY(SELECT a.attname::text FROM unnest(c.conkey) WITH ORDINALITY AS k(attnum, ord) JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum ORDER BY k.ord) AS local_cols,
               ARRAY(SELECT a.attname::text FROM unnest(c.confkey) WITH ORDINALITY AS k(attnum, ord) JOIN pg_attribute a ON a.attrelid = c.confrelid AND a.attnum = k.attnum ORDER BY k.ord) AS ref_cols
        INTO v_rec
        FROM pg_constraint c
        WHERE c.conrelid = 'public.financial_ledger_entries'::regclass AND c.contype = 'f'
          AND ARRAY(SELECT a.attname::text FROM unnest(c.conkey) WITH ORDINALITY AS k(attnum, ord) JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum ORDER BY k.ord) = ARRAY['staff_id'];
        IF NOT FOUND OR v_rec.confrelid <> 'public.staff'::regclass OR v_rec.confdeltype <> 'r'
           OR v_rec.local_cols <> ARRAY['staff_id'] OR v_rec.ref_cols <> ARRAY['id'] THEN
            RAISE EXCEPTION 'DEFINITION ABORT: financial_ledger_entries.staff_id missing FK to public.staff(id) ON DELETE RESTRICT.';
        END IF;
    END IF;

    -- Check source_document_type_check & entry_type_check independently (each must match pre-079 or post-migration exact canonical expression)
    SELECT pg_get_constraintdef(c.oid, true) INTO v_con_def
    FROM pg_constraint c
    WHERE c.conname = 'financial_ledger_entries_source_document_type_check' AND c.conrelid = 'public.financial_ledger_entries'::regclass AND c.contype = 'c';
    IF v_con_def IS NULL THEN
        RAISE EXCEPTION 'DEFINITION ABORT: missing financial_ledger_entries_source_document_type_check.';
    END IF;
    v_con_norm := regexp_replace(regexp_replace(lower(v_con_def), '::character varying|::text\[\]|::text', '', 'g'), '\s+', ' ', 'g');
    IF v_con_norm IS DISTINCT FROM c_src_pre AND v_con_norm IS DISTINCT FROM c_src_post THEN
        RAISE EXCEPTION 'DEFINITION ABORT: financial_ledger_entries_source_document_type_check has unexpected definition: %', v_con_def;
    END IF;

    SELECT pg_get_constraintdef(c.oid, true) INTO v_con_def
    FROM pg_constraint c
    WHERE c.conname = 'financial_ledger_entries_entry_type_check' AND c.conrelid = 'public.financial_ledger_entries'::regclass AND c.contype = 'c';
    IF v_con_def IS NULL THEN
        RAISE EXCEPTION 'DEFINITION ABORT: missing financial_ledger_entries_entry_type_check.';
    END IF;
    v_con_norm := regexp_replace(regexp_replace(lower(v_con_def), '::character varying|::text\[\]|::text', '', 'g'), '\s+', ' ', 'g');
    IF v_con_norm IS DISTINCT FROM c_entry_pre AND v_con_norm IS DISTINCT FROM c_entry_post THEN
        RAISE EXCEPTION 'DEFINITION ABORT: financial_ledger_entries_entry_type_check has unexpected definition: %', v_con_def;
    END IF;

    -- Check chk_fin_ledger_salary_counterparty if present (reject any incompatible pre-existing definition)
    SELECT pg_get_constraintdef(c.oid, true) INTO v_con_def
    FROM pg_constraint c
    WHERE c.conname = 'chk_fin_ledger_salary_counterparty' AND c.conrelid = 'public.financial_ledger_entries'::regclass AND c.contype = 'c';
    IF FOUND THEN
        v_con_norm := regexp_replace(regexp_replace(lower(v_con_def), '::character varying|::text\[\]|::text', '', 'g'), '\s+', ' ', 'g');
        IF v_con_norm IS DISTINCT FROM c_xor_norm THEN
            RAISE EXCEPTION 'DEFINITION ABORT: chk_fin_ledger_salary_counterparty has incompatible definition: %', v_con_def;
        END IF;
    END IF;

    -- Inspect legacy chk_fin_ledger_counterparty independently: allow only the known prior draft definition before dropping
    SELECT pg_get_constraintdef(c.oid, true) INTO v_con_def
    FROM pg_constraint c
    WHERE c.conname = 'chk_fin_ledger_counterparty' AND c.conrelid = 'public.financial_ledger_entries'::regclass AND c.contype = 'c';
    IF FOUND THEN
        v_con_norm := regexp_replace(lower(v_con_def), '\s+', ' ', 'g');
        IF v_con_norm IS DISTINCT FROM 'check ((customer_id is not null) or (staff_id is not null))' THEN
            RAISE EXCEPTION 'DEFINITION ABORT: unexpected chk_fin_ledger_counterparty definition found: %', v_con_def;
        END IF;
    END IF;

    -- Verify ALL 5 existing financial_ledger_entries indexes with full metadata (P1-07)
    SELECT am.amname, i.indisunique, i.indisvalid, i.indisready, i.indislive, i.indnkeyatts, i.indnatts, (i.indexprs IS NULL) AS no_exprs, (i.indpred IS NULL) AS no_pred,
           ARRAY(SELECT a.attname::text FROM unnest(i.indkey) WITH ORDINALITY AS k(attnum, ord) JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum ORDER BY k.ord) AS cols
    INTO v_rec FROM pg_class c JOIN pg_index i ON i.indexrelid = c.oid JOIN pg_am am ON am.oid = c.relam
    WHERE c.relnamespace = 'public'::regnamespace AND c.relname = 'financial_ledger_entries_pkey' AND i.indrelid = 'public.financial_ledger_entries'::regclass;
    IF NOT FOUND OR v_rec.amname <> 'btree' OR NOT v_rec.indisunique OR NOT v_rec.indisvalid OR NOT v_rec.indisready OR NOT v_rec.indislive OR v_rec.indnkeyatts <> 1 OR v_rec.indnatts <> 1 OR NOT v_rec.no_exprs OR NOT v_rec.no_pred OR v_rec.cols <> ARRAY['id'] THEN
        RAISE EXCEPTION 'DEFINITION ABORT: financial_ledger_entries_pkey metadata invalid.';
    END IF;

    SELECT am.amname, i.indisunique, i.indisvalid, i.indisready, i.indislive, i.indnkeyatts, i.indnatts, (i.indexprs IS NULL) AS no_exprs, (i.indpred IS NULL) AS no_pred,
           ARRAY(SELECT a.attname::text FROM unnest(i.indkey) WITH ORDINALITY AS k(attnum, ord) JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum ORDER BY k.ord) AS cols
    INTO v_rec FROM pg_class c JOIN pg_index i ON i.indexrelid = c.oid JOIN pg_am am ON am.oid = c.relam
    WHERE c.relnamespace = 'public'::regnamespace AND c.relname = 'financial_ledger_entries_idempotency_key_key' AND i.indrelid = 'public.financial_ledger_entries'::regclass;
    IF NOT FOUND OR v_rec.amname <> 'btree' OR NOT v_rec.indisunique OR NOT v_rec.indisvalid OR NOT v_rec.indisready OR NOT v_rec.indislive OR v_rec.indnkeyatts <> 1 OR v_rec.indnatts <> 1 OR NOT v_rec.no_exprs OR NOT v_rec.no_pred OR v_rec.cols <> ARRAY['idempotency_key'] THEN
        RAISE EXCEPTION 'DEFINITION ABORT: financial_ledger_entries_idempotency_key_key metadata invalid.';
    END IF;

    SELECT am.amname, i.indisunique, i.indisvalid, i.indisready, i.indislive, i.indnkeyatts, i.indnatts, (i.indexprs IS NULL) AS no_exprs, (i.indpred IS NULL) AS no_pred,
           ARRAY(SELECT a.attname::text FROM unnest(i.indkey) WITH ORDINALITY AS k(attnum, ord) JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum ORDER BY k.ord) AS cols
    INTO v_rec FROM pg_class c JOIN pg_index i ON i.indexrelid = c.oid JOIN pg_am am ON am.oid = c.relam
    WHERE c.relnamespace = 'public'::regnamespace AND c.relname = 'financial_ledger_entries_transaction_ref_key' AND i.indrelid = 'public.financial_ledger_entries'::regclass;
    IF NOT FOUND OR v_rec.amname <> 'btree' OR NOT v_rec.indisunique OR NOT v_rec.indisvalid OR NOT v_rec.indisready OR NOT v_rec.indislive OR v_rec.indnkeyatts <> 1 OR v_rec.indnatts <> 1 OR NOT v_rec.no_exprs OR NOT v_rec.no_pred OR v_rec.cols <> ARRAY['transaction_ref'] THEN
        RAISE EXCEPTION 'DEFINITION ABORT: financial_ledger_entries_transaction_ref_key metadata invalid.';
    END IF;

    SELECT am.amname, i.indisunique, i.indisvalid, i.indisready, i.indislive, i.indnkeyatts, i.indnatts, (i.indexprs IS NULL) AS no_exprs, (i.indpred IS NULL) AS no_pred,
           ARRAY(SELECT a.attname::text FROM unnest(i.indkey) WITH ORDINALITY AS k(attnum, ord) JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum ORDER BY k.ord) AS cols,
           ARRAY(SELECT (o & 1) FROM unnest(i.indoption) WITH ORDINALITY AS x(o, ord) ORDER BY x.ord) AS desc_flags
    INTO v_rec FROM pg_class c JOIN pg_index i ON i.indexrelid = c.oid JOIN pg_am am ON am.oid = c.relam
    WHERE c.relnamespace = 'public'::regnamespace AND c.relname = 'idx_fin_ledger_bu_cust_date' AND i.indrelid = 'public.financial_ledger_entries'::regclass;
    IF NOT FOUND OR v_rec.amname <> 'btree' OR v_rec.indisunique OR NOT v_rec.indisvalid OR NOT v_rec.indisready OR NOT v_rec.indislive OR v_rec.indnkeyatts <> 3 OR v_rec.indnatts <> 3 OR NOT v_rec.no_exprs OR NOT v_rec.no_pred
       OR v_rec.cols <> ARRAY['business_unit_id', 'customer_id', 'effective_date'] OR v_rec.desc_flags <> ARRAY[0, 0, 1] THEN
        RAISE EXCEPTION 'DEFINITION ABORT: idx_fin_ledger_bu_cust_date metadata invalid.';
    END IF;

    SELECT am.amname, i.indisunique, i.indisvalid, i.indisready, i.indislive, i.indnkeyatts, i.indnatts, (i.indexprs IS NULL) AS no_exprs, (i.indpred IS NULL) AS no_pred,
           ARRAY(SELECT a.attname::text FROM unnest(i.indkey) WITH ORDINALITY AS k(attnum, ord) JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum ORDER BY k.ord) AS cols
    INTO v_rec FROM pg_class c JOIN pg_index i ON i.indexrelid = c.oid JOIN pg_am am ON am.oid = c.relam
    WHERE c.relnamespace = 'public'::regnamespace AND c.relname = 'idx_fin_ledger_source' AND i.indrelid = 'public.financial_ledger_entries'::regclass;
    IF NOT FOUND OR v_rec.amname <> 'btree' OR v_rec.indisunique OR NOT v_rec.indisvalid OR NOT v_rec.indisready OR NOT v_rec.indislive OR v_rec.indnkeyatts <> 2 OR v_rec.indnatts <> 2 OR NOT v_rec.no_exprs OR NOT v_rec.no_pred
       OR v_rec.cols <> ARRAY['source_document_type', 'source_document_id'] THEN
        RAISE EXCEPTION 'DEFINITION ABORT: idx_fin_ledger_source metadata invalid.';
    END IF;

    SELECT am.amname, i.indisunique, i.indisvalid, i.indisready, i.indislive, i.indnkeyatts, i.indnatts, (i.indexprs IS NULL) AS no_exprs,
           ARRAY(SELECT a.attname::text FROM unnest(i.indkey) WITH ORDINALITY AS k(attnum, ord) JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum ORDER BY k.ord) AS cols,
           ARRAY(SELECT (o & 1) FROM unnest(i.indoption) WITH ORDINALITY AS x(o, ord) ORDER BY x.ord) AS desc_flags,
           pg_get_expr(i.indpred, i.indrelid) AS pred
    INTO v_rec FROM pg_class c JOIN pg_index i ON i.indexrelid = c.oid JOIN pg_am am ON am.oid = c.relam
    WHERE c.relnamespace = 'public'::regnamespace AND c.relname = 'idx_fin_ledger_staff_date' AND i.indrelid = 'public.financial_ledger_entries'::regclass;
    IF FOUND AND (v_rec.amname <> 'btree' OR v_rec.indisunique OR NOT v_rec.indisvalid OR NOT v_rec.indisready OR NOT v_rec.indislive
                  OR v_rec.indnkeyatts <> 3 OR v_rec.indnatts <> 3 OR NOT v_rec.no_exprs
                  OR v_rec.cols <> ARRAY['business_unit_id', 'staff_id', 'effective_date']
                  OR v_rec.desc_flags <> ARRAY[0, 0, 1] OR v_rec.pred IS DISTINCT FROM '(staff_id IS NOT NULL)') THEN
        RAISE EXCEPTION 'DEFINITION ABORT: idx_fin_ledger_staff_date has incompatible metadata.';
    END IF;
END $$;

-- -------------------------------------------------------------------------
-- 1. FIN-02: Fuel Claims Finalization Lock, Approved KM & Idempotency
-- -------------------------------------------------------------------------
ALTER TABLE public.fuel_claims
    ADD COLUMN IF NOT EXISTS finalized_payroll_run_id UUID NULL REFERENCES public.payroll_runs(id) ON DELETE RESTRICT,
    ADD COLUMN IF NOT EXISTS approved_kilometers NUMERIC(10, 2) NULL CHECK (approved_kilometers IS NULL OR approved_kilometers >= 0),
    ADD COLUMN IF NOT EXISTS idempotency_key VARCHAR(160) NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_fuel_claims_idempotency
    ON public.fuel_claims (idempotency_key)
    WHERE idempotency_key IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_fuel_claims_staff_date_active
    ON public.fuel_claims (staff_id, claim_date)
    WHERE status IN ('pending', 'approved');

CREATE INDEX IF NOT EXISTS idx_fuel_claims_finalized_run
    ON public.fuel_claims (finalized_payroll_run_id)
    WHERE finalized_payroll_run_id IS NOT NULL;

-- -------------------------------------------------------------------------
-- 2. FIN-03: Piece-Rate Single-Owner Work Attribution, Controlled Workflow
--    Functions (Lock Order: payroll_runs -> payroll_work_attributions) & Trigger
-- -------------------------------------------------------------------------
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'uq_payroll_items_id_run_staff'
          AND conrelid = 'public.payroll_items'::regclass
    ) THEN
        ALTER TABLE public.payroll_items
            ADD CONSTRAINT uq_payroll_items_id_run_staff
            UNIQUE (id, payroll_run_id, staff_id);
    END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.payroll_work_attributions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    payroll_run_id UUID NOT NULL REFERENCES public.payroll_runs(id) ON DELETE RESTRICT,
    payroll_item_id UUID NOT NULL,
    staff_id UUID NOT NULL REFERENCES public.staff(id) ON DELETE RESTRICT,
    source_table VARCHAR(40) NOT NULL CHECK (source_table IN ('service_jobs', 'work_occurrences', 'dcc_daily_jobs')),
    source_record_id UUID NOT NULL,
    amount NUMERIC(12, 2) NOT NULL CHECK (amount >= 0),
    status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'finalized', 'voided')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    finalized_at TIMESTAMPTZ NULL,
    voided_at TIMESTAMPTZ NULL,
    CONSTRAINT chk_pwa_lifecycle_timestamps CHECK (
        (status = 'active' AND finalized_at IS NULL AND voided_at IS NULL)
        OR (status = 'finalized' AND finalized_at IS NOT NULL AND voided_at IS NULL)
        OR (status = 'voided' AND finalized_at IS NULL AND voided_at IS NOT NULL)
    ),
    CONSTRAINT fk_pwa_item_run_staff
        FOREIGN KEY (payroll_item_id, payroll_run_id, staff_id)
        REFERENCES public.payroll_items (id, payroll_run_id, staff_id)
        ON DELETE RESTRICT
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_payroll_work_attr_locked
    ON public.payroll_work_attributions (source_table, source_record_id)
    WHERE status IN ('active', 'finalized');

CREATE INDEX IF NOT EXISTS idx_payroll_work_attr_run
    ON public.payroll_work_attributions (payroll_run_id, status);

-- Privilege hardening for least-privilege app roles (non-owner roles cannot UPDATE/DELETE directly)
REVOKE UPDATE, DELETE ON public.payroll_work_attributions FROM PUBLIC;

-- Trigger enforces strict transition matrix (P0-03) WITHOUT reversing lock order (P0-05)
CREATE OR REPLACE FUNCTION public.fn_guard_payroll_work_attribution_immutability()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
    v_run_status TEXT;
    v_total_settled NUMERIC(14, 2);
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'PAYROLL_ATTRIBUTION_IMMUTABLE: payroll_work_attributions rows cannot be deleted (status=%).', OLD.status;
    END IF;

    IF OLD.status = 'finalized' THEN
        RAISE EXCEPTION 'PAYROLL_ATTRIBUTION_IMMUTABLE: finalized work attribution % (%:%) cannot be modified or released.', OLD.id, OLD.source_table, OLD.source_record_id;
    END IF;

    IF OLD.status = 'voided' THEN
        RAISE EXCEPTION 'PAYROLL_ATTRIBUTION_IMMUTABLE: voided work attribution % cannot be modified or reactivated.', OLD.id;
    END IF;

    IF OLD.status IS DISTINCT FROM 'active' THEN
        RAISE EXCEPTION 'PAYROLL_ATTRIBUTION_INVALID_TRANSITION: unexpected source status %.', OLD.status;
    END IF;

    -- Explicitly disallow active -> active updates and any identity/amount/created_at mutation (P0-03)
    IF NEW.status IS NOT DISTINCT FROM OLD.status THEN
        RAISE EXCEPTION 'PAYROLL_ATTRIBUTION_INVALID_TRANSITION: active -> active updates are prohibited on attribution %.', OLD.id;
    END IF;

    IF NEW.payroll_run_id IS DISTINCT FROM OLD.payroll_run_id
       OR NEW.payroll_item_id IS DISTINCT FROM OLD.payroll_item_id
       OR NEW.staff_id IS DISTINCT FROM OLD.staff_id
       OR NEW.source_table IS DISTINCT FROM OLD.source_table
       OR NEW.source_record_id IS DISTINCT FROM OLD.source_record_id
       OR NEW.amount IS DISTINCT FROM OLD.amount
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
        RAISE EXCEPTION 'PAYROLL_ATTRIBUTION_IMMUTABLE: attribution % identity/amount/created_at fields cannot be mutated.', OLD.id;
    END IF;

    -- Non-locking read here: caller/workflow function MUST acquire payroll_runs FOR UPDATE BEFORE this UPDATE (P0-05)
    SELECT status, total_settled INTO v_run_status, v_total_settled
    FROM public.payroll_runs
    WHERE id = NEW.payroll_run_id;

    IF NEW.status = 'finalized' THEN
        IF NEW.finalized_at IS NULL OR NEW.voided_at IS NOT NULL THEN
            RAISE EXCEPTION 'PAYROLL_ATTRIBUTION_INVALID_TRANSITION: finalizing attribution % requires finalized_at IS NOT NULL and voided_at IS NULL.', OLD.id;
        END IF;
        IF v_run_status IS NULL OR v_run_status NOT IN ('approved', 'finalized') THEN
            RAISE EXCEPTION 'PAYROLL_ATTRIBUTION_INVALID_TRANSITION: cannot finalize attribution % while parent payroll_run status is %.', OLD.id, v_run_status;
        END IF;
    ELSIF NEW.status = 'voided' THEN
        IF NEW.voided_at IS NULL OR NEW.finalized_at IS NOT NULL THEN
            RAISE EXCEPTION 'PAYROLL_ATTRIBUTION_INVALID_TRANSITION: voiding attribution % requires voided_at IS NOT NULL and finalized_at IS NULL.', OLD.id;
        END IF;
        IF v_run_status IS NULL OR v_run_status NOT IN ('draft', 'calculated', 'reversed') OR COALESCE(v_total_settled, 0) > 0 THEN
            RAISE EXCEPTION 'PAYROLL_ATTRIBUTION_INVALID_TRANSITION: cannot void attribution % while parent payroll_run status is % (total_settled=%).', OLD.id, v_run_status, v_total_settled;
        END IF;
    ELSE
        RAISE EXCEPTION 'PAYROLL_ATTRIBUTION_INVALID_TRANSITION: unsupported status transition % -> %.', OLD.status, NEW.status;
    END IF;

    RETURN NEW;
END;
$$;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_trigger
        WHERE tgname = 'tg_guard_payroll_work_attribution_immutability'
          AND tgrelid = 'public.payroll_work_attributions'::regclass
          AND NOT tgisinternal
    ) THEN
        CREATE TRIGGER tg_guard_payroll_work_attribution_immutability
            BEFORE UPDATE OR DELETE ON public.payroll_work_attributions
            FOR EACH ROW
            EXECUTE FUNCTION public.fn_guard_payroll_work_attribution_immutability();
    END IF;
END $$;

-- Controlled SECURITY DEFINER workflow functions (P0-02 + P0-05):
-- Always lock parent payroll_runs FOR UPDATE BEFORE updating payroll_work_attributions.
CREATE OR REPLACE FUNCTION public.fn_payroll_finalize_work_attributions(p_payroll_run_id UUID)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
    v_run_status TEXT;
    v_updated INTEGER;
BEGIN
    SELECT status INTO v_run_status
    FROM public.payroll_runs
    WHERE id = p_payroll_run_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'PAYROLL_RUN_NOT_FOUND: payroll_run % does not exist.', p_payroll_run_id;
    END IF;

    IF v_run_status NOT IN ('approved', 'finalized') THEN
        RAISE EXCEPTION 'PAYROLL_ATTRIBUTION_INVALID_TRANSITION: cannot finalize attributions for payroll_run % in status %.', p_payroll_run_id, v_run_status;
    END IF;

    UPDATE public.payroll_work_attributions
    SET status = 'finalized',
        finalized_at = CURRENT_TIMESTAMP
    WHERE payroll_run_id = p_payroll_run_id
      AND status = 'active';

    GET DIAGNOSTICS v_updated = ROW_COUNT;
    RETURN v_updated;
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_payroll_void_work_attributions(p_payroll_run_id UUID, p_expected_mode TEXT)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
    v_run_status TEXT;
    v_total_settled NUMERIC(14, 2);
    v_updated INTEGER;
BEGIN
    SELECT status, total_settled INTO v_run_status, v_total_settled
    FROM public.payroll_runs
    WHERE id = p_payroll_run_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'PAYROLL_RUN_NOT_FOUND: payroll_run % does not exist.', p_payroll_run_id;
    END IF;

    IF COALESCE(v_total_settled, 0) > 0 THEN
        RAISE EXCEPTION 'PAYROLL_ATTRIBUTION_IMMUTABLE: cannot void attributions on settled payroll_run %.', p_payroll_run_id;
    END IF;

    IF p_expected_mode = 'recalculate' THEN
        IF v_run_status NOT IN ('draft', 'calculated') THEN
            RAISE EXCEPTION 'PAYROLL_ATTRIBUTION_INVALID_TRANSITION: recalculate mode requires draft/calculated run (found %).', v_run_status;
        END IF;
    ELSIF p_expected_mode = 'reverse' THEN
        IF v_run_status <> 'reversed' THEN
            RAISE EXCEPTION 'PAYROLL_ATTRIBUTION_INVALID_TRANSITION: reverse mode requires reversed run (found %).', v_run_status;
        END IF;
    ELSE
        RAISE EXCEPTION 'PAYROLL_ATTRIBUTION_INVALID_MODE: unsupported void mode %.', p_expected_mode;
    END IF;

    UPDATE public.payroll_work_attributions
    SET status = 'voided',
        voided_at = CURRENT_TIMESTAMP
    WHERE payroll_run_id = p_payroll_run_id
      AND status = 'active';

    GET DIAGNOSTICS v_updated = ROW_COUNT;
    RETURN v_updated;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_payroll_finalize_work_attributions(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.fn_payroll_void_work_attributions(UUID, TEXT) FROM PUBLIC;

-- -------------------------------------------------------------------------
-- 3. FIN-05: Independent Ledger Constraint Installation & Post-Install Verification
-- -------------------------------------------------------------------------
ALTER TABLE public.financial_ledger_entries
    ALTER COLUMN customer_id DROP NOT NULL;

ALTER TABLE public.financial_ledger_entries
    ADD COLUMN IF NOT EXISTS staff_id UUID NULL REFERENCES public.staff(id) ON DELETE RESTRICT;

DO $$
DECLARE
    v_con_def TEXT;
    v_con_norm TEXT;
    c_src_post CONSTANT TEXT := 'check (source_document_type = any (array[''booking'', ''contract'', ''invoice'', ''payment'', ''refund'', ''credit_note'', ''debit_note'', ''write_off'', ''adjustment'', ''standard_service_bill'', ''commercial_adjustment_note'', ''bill_of_supply'', ''gst_receipt_voucher'', ''gst_refund_voucher'', ''customer_credit'', ''salary_settlement'']))';
    c_entry_post CONSTANT TEXT := 'check (entry_type = any (array[''customer_charge'', ''booking_charge'', ''contract_charge'', ''manual_payment'', ''payment_allocation'', ''allocation_reversal'', ''advance_receipt'', ''advance_adjustment'', ''refund'', ''credit_note'', ''debit_note'', ''adjustment'', ''write_off'', ''credit_reapplication'', ''credit_carry_forward'', ''credit_application_reversal'', ''refund_reversal'', ''document_cancellation'', ''tax_reversal'', ''salary_settlement'']))';
    c_xor_norm CONSTANT TEXT := 'check (not entry_type is distinct from ''salary_settlement'' and staff_id is not null and customer_id is null and not source_document_type is distinct from ''salary_settlement'' or entry_type is not null and entry_type is distinct from ''salary_settlement'' and source_document_type is not null and source_document_type is distinct from ''salary_settlement'' and customer_id is not null and staff_id is null)';
BEGIN
    -- 3a. Independently remove legacy draft chk_fin_ledger_counterparty if present
    ALTER TABLE public.financial_ledger_entries
        DROP CONSTRAINT IF EXISTS chk_fin_ledger_counterparty;

    -- 3b. Independently install chk_fin_ledger_salary_counterparty if absent
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'chk_fin_ledger_salary_counterparty'
          AND conrelid = 'public.financial_ledger_entries'::regclass
    ) THEN
        ALTER TABLE public.financial_ledger_entries
            ADD CONSTRAINT chk_fin_ledger_salary_counterparty CHECK (
                (
                    entry_type IS NOT DISTINCT FROM 'salary_settlement'
                    AND staff_id IS NOT NULL
                    AND customer_id IS NULL
                    AND source_document_type IS NOT DISTINCT FROM 'salary_settlement'
                )
                OR
                (
                    entry_type IS NOT NULL
                    AND entry_type IS DISTINCT FROM 'salary_settlement'
                    AND source_document_type IS NOT NULL
                    AND source_document_type IS DISTINCT FROM 'salary_settlement'
                    AND customer_id IS NOT NULL
                    AND staff_id IS NULL
                )
            );
    END IF;

    -- 3c. Independently install/upgrade source_document_type_check
    SELECT pg_get_constraintdef(c.oid, true) INTO v_con_def
    FROM pg_constraint c
    WHERE c.conname = 'financial_ledger_entries_source_document_type_check'
      AND c.conrelid = 'public.financial_ledger_entries'::regclass AND c.contype = 'c';
    v_con_norm := CASE WHEN v_con_def IS NULL THEN NULL ELSE regexp_replace(regexp_replace(lower(v_con_def), '::character varying|::text\[\]|::text', '', 'g'), '\s+', ' ', 'g') END;
    IF v_con_norm IS DISTINCT FROM c_src_post THEN
        ALTER TABLE public.financial_ledger_entries
            DROP CONSTRAINT IF EXISTS financial_ledger_entries_source_document_type_check;
        ALTER TABLE public.financial_ledger_entries
            ADD CONSTRAINT financial_ledger_entries_source_document_type_check
            CHECK ((source_document_type)::text = ANY (ARRAY[
                'booking', 'contract', 'invoice', 'payment', 'refund',
                'credit_note', 'debit_note', 'write_off', 'adjustment',
                'standard_service_bill', 'commercial_adjustment_note',
                'bill_of_supply', 'gst_receipt_voucher', 'gst_refund_voucher',
                'customer_credit', 'salary_settlement'
            ]::text[]));
    END IF;

    -- 3d. Independently install/upgrade entry_type_check
    SELECT pg_get_constraintdef(c.oid, true) INTO v_con_def
    FROM pg_constraint c
    WHERE c.conname = 'financial_ledger_entries_entry_type_check'
      AND c.conrelid = 'public.financial_ledger_entries'::regclass AND c.contype = 'c';
    v_con_norm := CASE WHEN v_con_def IS NULL THEN NULL ELSE regexp_replace(regexp_replace(lower(v_con_def), '::character varying|::text\[\]|::text', '', 'g'), '\s+', ' ', 'g') END;
    IF v_con_norm IS DISTINCT FROM c_entry_post THEN
        ALTER TABLE public.financial_ledger_entries
            DROP CONSTRAINT IF EXISTS financial_ledger_entries_entry_type_check;
        ALTER TABLE public.financial_ledger_entries
            ADD CONSTRAINT financial_ledger_entries_entry_type_check
            CHECK ((entry_type)::text = ANY (ARRAY[
                'customer_charge', 'booking_charge', 'contract_charge',
                'manual_payment', 'payment_allocation', 'allocation_reversal',
                'advance_receipt', 'advance_adjustment',
                'refund', 'credit_note', 'debit_note', 'adjustment', 'write_off',
                'credit_reapplication', 'credit_carry_forward',
                'credit_application_reversal', 'refund_reversal',
                'document_cancellation', 'tax_reversal', 'salary_settlement'
            ]::text[]));
    END IF;

    -- 3e. Post-installation verification of all 3 ledger CHECK constraints
    SELECT pg_get_constraintdef(c.oid, true) INTO v_con_def
    FROM pg_constraint c
    WHERE c.conname = 'chk_fin_ledger_salary_counterparty' AND c.conrelid = 'public.financial_ledger_entries'::regclass AND c.contype = 'c';
    IF v_con_def IS NULL OR regexp_replace(regexp_replace(lower(v_con_def), '::character varying|::text\[\]|::text', '', 'g'), '\s+', ' ', 'g') IS DISTINCT FROM c_xor_norm THEN
        RAISE EXCEPTION 'POST-INSTALL VERIFICATION ABORT: chk_fin_ledger_salary_counterparty invalid: %', v_con_def;
    END IF;

    SELECT pg_get_constraintdef(c.oid, true) INTO v_con_def
    FROM pg_constraint c
    WHERE c.conname = 'financial_ledger_entries_source_document_type_check' AND c.conrelid = 'public.financial_ledger_entries'::regclass AND c.contype = 'c';
    IF v_con_def IS NULL OR regexp_replace(regexp_replace(lower(v_con_def), '::character varying|::text\[\]|::text', '', 'g'), '\s+', ' ', 'g') IS DISTINCT FROM c_src_post THEN
        RAISE EXCEPTION 'POST-INSTALL VERIFICATION ABORT: source_document_type_check invalid: %', v_con_def;
    END IF;

    SELECT pg_get_constraintdef(c.oid, true) INTO v_con_def
    FROM pg_constraint c
    WHERE c.conname = 'financial_ledger_entries_entry_type_check' AND c.conrelid = 'public.financial_ledger_entries'::regclass AND c.contype = 'c';
    IF v_con_def IS NULL OR regexp_replace(regexp_replace(lower(v_con_def), '::character varying|::text\[\]|::text', '', 'g'), '\s+', ' ', 'g') IS DISTINCT FROM c_entry_post THEN
        RAISE EXCEPTION 'POST-INSTALL VERIFICATION ABORT: entry_type_check invalid: %', v_con_def;
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_fin_ledger_staff_date
    ON public.financial_ledger_entries (business_unit_id, staff_id, effective_date DESC)
    WHERE staff_id IS NOT NULL;

COMMIT;
