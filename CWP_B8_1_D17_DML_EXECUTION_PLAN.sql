-- ============================================================================
-- CWP B8.1 — DB-DEV D-17 RBAC Reconciliation Execution Plan (PREPARED ONLY)
-- ============================================================================
-- Target Endpoint : ep-weathered-frost-bi6gwflo (DB-DEV ONLY)
-- Target Database : neondb
-- Target Branch   : br-fancy-darkness-bifuledy
-- Status          : PREPARED ARTIFACT — DO NOT EXECUTE WITHOUT OWNER APPROVAL
-- ============================================================================

BEGIN;

DO $$
DECLARE
  v_db          TEXT;
  v_branch      TEXT;
  v_bu_north_id UUID;
  v_bu_cnt      INTEGER;
  v_city_id     UUID;
  v_city_cnt    INTEGER;
  v_cnt         INTEGER;
  v_rows        INTEGER;

  c_id_admin    CONSTANT UUID := 'c6958c9d-3804-4622-abf4-5ea3c2b1dd53';
  c_id_ops      CONSTANT UUID := 'ca045fb6-dec5-4a97-a854-312246bfd6d0';
  c_id_fin      CONSTANT UUID := '925a25bc-1e39-45c5-a0c6-cc66ea242c49';
  c_id_super    CONSTANT UUID := '70ef10f4-a480-477b-a51e-3c7eb1d20203';

  -- Deterministic UUIDs matching scripts/seed_dev_db.js detUuid()
  c_bua_admin   CONSTANT UUID := '675528c6-0892-47a1-a444-de5a814efd3d';
  c_bua_fin     CONSTANT UUID := 'c59a1551-65ce-49f3-a141-e40a78ec7adb';
  c_ca_ops      CONSTANT UUID := 'dc8f1a40-3e0a-47ef-ab44-bee20c98b72f';

  v_has_bua_admin BOOLEAN := FALSE;
  v_has_bua_fin   BOOLEAN := FALSE;
  v_has_ca_ops    BOOLEAN := FALSE;
BEGIN
  -- 1. Environment & Branch Identity Guard
  SELECT current_database(), current_setting('neon.branch_id', true)
    INTO v_db, v_branch;

  IF v_db IS DISTINCT FROM 'neondb' THEN
    RAISE EXCEPTION 'ABORT: Unexpected database %, expected neondb', v_db;
  END IF;
  IF v_branch IS DISTINCT FROM 'br-fancy-darkness-bifuledy' THEN
    RAISE EXCEPTION 'ABORT: Unexpected Neon branch %, expected br-fancy-darkness-bifuledy', v_branch;
  END IF;

  -- 2. Precondition Assertions: Target Accounts
  SELECT COUNT(*) INTO v_cnt FROM public.admin_users
   WHERE id = c_id_admin AND username = 'test_admin' AND role = 'admin' AND is_active = TRUE;
  IF v_cnt <> 1 THEN
    RAISE EXCEPTION 'ABORT: Precondition failed for test_admin (expected 1 active row with role=admin, got %)', v_cnt;
  END IF;

  SELECT COUNT(*) INTO v_cnt FROM public.admin_users
   WHERE id = c_id_ops AND username = 'test_ops_mgr' AND role = 'ops_manager' AND is_active = TRUE;
  IF v_cnt <> 1 THEN
    RAISE EXCEPTION 'ABORT: Precondition failed for test_ops_mgr (expected 1 active row with role=ops_manager, got %)', v_cnt;
  END IF;

  SELECT COUNT(*) INTO v_cnt FROM public.admin_users
   WHERE id = c_id_fin AND username = 'test_finance' AND role = 'finance' AND is_active = TRUE;
  IF v_cnt <> 1 THEN
    RAISE EXCEPTION 'ABORT: Precondition failed for test_finance (expected 1 active row with role=finance, got %)', v_cnt;
  END IF;

  SELECT COUNT(*) INTO v_cnt FROM public.admin_users
   WHERE id = c_id_super AND username = 'test_superadmin' AND role = 'superadmin' AND is_active = TRUE;
  IF v_cnt <> 1 THEN
    RAISE EXCEPTION 'ABORT: Precondition failed for test_superadmin (expected 1 active row with role=superadmin, got %)', v_cnt;
  END IF;

  -- 3. Precondition Assertions: Target Business Unit & City
  SELECT COUNT(*), MIN(id::text)::uuid INTO v_bu_cnt, v_bu_north_id
    FROM public.business_units
   WHERE code = 'TEST-BU-NORTH' AND is_active = TRUE;
  IF v_bu_cnt <> 1 OR v_bu_north_id IS NULL THEN
    RAISE EXCEPTION 'ABORT: Expected exactly 1 active TEST-BU-NORTH row, got %', v_bu_cnt;
  END IF;

  SELECT COUNT(*), MIN(id::text)::uuid INTO v_city_cnt, v_city_id
    FROM public.cities
   WHERE code = 'TEST-NOIDA' AND business_unit_id = v_bu_north_id AND is_active = TRUE;
  IF v_city_cnt <> 1 OR v_city_id IS NULL THEN
    RAISE EXCEPTION 'ABORT: Expected exactly 1 active TEST-NOIDA row under TEST-BU-NORTH, got %', v_city_cnt;
  END IF;

  -- 4. Existing Access Row Conflict & Idempotency Check (Fail on inactive or mismatched rows)
  SELECT COUNT(*) INTO v_cnt FROM public.user_business_unit_access
   WHERE admin_user_id = c_id_admin
     AND (business_unit_id <> v_bu_north_id OR role_scope <> 'operations_admin' OR is_active = FALSE);
  IF v_cnt > 0 THEN
    RAISE EXCEPTION 'ABORT: Conflicting or inactive BU access row(s) exist for test_admin (%)', v_cnt;
  END IF;

  SELECT EXISTS(
    SELECT 1 FROM public.user_business_unit_access
     WHERE admin_user_id = c_id_admin AND business_unit_id = v_bu_north_id
       AND role_scope = 'operations_admin' AND is_active = TRUE
  ) INTO v_has_bua_admin;

  SELECT COUNT(*) INTO v_cnt FROM public.user_business_unit_access
   WHERE admin_user_id = c_id_fin
     AND (business_unit_id <> v_bu_north_id OR role_scope <> 'finance_admin' OR is_active = FALSE);
  IF v_cnt > 0 THEN
    RAISE EXCEPTION 'ABORT: Conflicting or inactive BU access row(s) exist for test_finance (%)', v_cnt;
  END IF;

  SELECT EXISTS(
    SELECT 1 FROM public.user_business_unit_access
     WHERE admin_user_id = c_id_fin AND business_unit_id = v_bu_north_id
       AND role_scope = 'finance_admin' AND is_active = TRUE
  ) INTO v_has_bua_fin;

  SELECT COUNT(*) INTO v_cnt FROM public.user_city_access
   WHERE admin_user_id = c_id_ops
     AND (city_id <> v_city_id OR is_active = FALSE);
  IF v_cnt > 0 THEN
    RAISE EXCEPTION 'ABORT: Conflicting or inactive city access row(s) exist for test_ops_mgr (%)', v_cnt;
  END IF;

  SELECT EXISTS(
    SELECT 1 FROM public.user_city_access
     WHERE admin_user_id = c_id_ops AND city_id = v_city_id AND is_active = TRUE
  ) INTO v_has_ca_ops;

  -- 5. Account Role Updates (Strict ID + Username + Old Role + Active Guard)
  UPDATE public.admin_users
     SET role = 'business_unit_admin', updated_at = CURRENT_TIMESTAMP
   WHERE id = c_id_admin AND username = 'test_admin' AND role = 'admin' AND is_active = TRUE;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 1 THEN
    RAISE EXCEPTION 'ABORT: Expected 1 updated row for test_admin, got %', v_rows;
  END IF;

  UPDATE public.admin_users
     SET role = 'city_manager', updated_at = CURRENT_TIMESTAMP
   WHERE id = c_id_ops AND username = 'test_ops_mgr' AND role = 'ops_manager' AND is_active = TRUE;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 1 THEN
    RAISE EXCEPTION 'ABORT: Expected 1 updated row for test_ops_mgr, got %', v_rows;
  END IF;

  UPDATE public.admin_users
     SET role = 'finance_admin', updated_at = CURRENT_TIMESTAMP
   WHERE id = c_id_fin AND username = 'test_finance' AND role = 'finance' AND is_active = TRUE;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 1 THEN
    RAISE EXCEPTION 'ABORT: Expected 1 updated row for test_finance, got %', v_rows;
  END IF;

  -- 6. Business Unit Access Inserts (Deterministic UUIDs, Collision-Checked)
  IF NOT v_has_bua_admin THEN
    IF EXISTS (SELECT 1 FROM public.user_business_unit_access WHERE id = c_bua_admin) THEN
      RAISE EXCEPTION 'ABORT: Deterministic UUID collision for bua:admin (%)', c_bua_admin;
    END IF;
    INSERT INTO public.user_business_unit_access (id, admin_user_id, business_unit_id, role_scope, is_active)
    VALUES (c_bua_admin, c_id_admin, v_bu_north_id, 'operations_admin', TRUE);
  END IF;

  IF NOT v_has_bua_fin THEN
    IF EXISTS (SELECT 1 FROM public.user_business_unit_access WHERE id = c_bua_fin) THEN
      RAISE EXCEPTION 'ABORT: Deterministic UUID collision for bua:fin (%)', c_bua_fin;
    END IF;
    INSERT INTO public.user_business_unit_access (id, admin_user_id, business_unit_id, role_scope, is_active)
    VALUES (c_bua_fin, c_id_fin, v_bu_north_id, 'finance_admin', TRUE);
  END IF;

  -- 7. City Access Insert (Deterministic UUID, Collision-Checked)
  IF NOT v_has_ca_ops THEN
    IF EXISTS (SELECT 1 FROM public.user_city_access WHERE id = c_ca_ops) THEN
      RAISE EXCEPTION 'ABORT: Deterministic UUID collision for ca:ops (%)', c_ca_ops;
    END IF;
    INSERT INTO public.user_city_access (id, admin_user_id, city_id, is_active, granted_by)
    VALUES (c_ca_ops, c_id_ops, v_city_id, TRUE, 'b8_1_reconciliation');
  END IF;

  -- 8. Postcondition Assertions (Target Roles & Unintended Row Guard)
  SELECT COUNT(*) INTO v_cnt FROM public.admin_users
   WHERE id = c_id_admin AND username = 'test_admin' AND role = 'business_unit_admin' AND is_active = TRUE;
  IF v_cnt <> 1 THEN RAISE EXCEPTION 'ABORT: Postcondition failed for test_admin'; END IF;

  SELECT COUNT(*) INTO v_cnt FROM public.admin_users
   WHERE id = c_id_ops AND username = 'test_ops_mgr' AND role = 'city_manager' AND is_active = TRUE;
  IF v_cnt <> 1 THEN RAISE EXCEPTION 'ABORT: Postcondition failed for test_ops_mgr'; END IF;

  SELECT COUNT(*) INTO v_cnt FROM public.admin_users
   WHERE id = c_id_fin AND username = 'test_finance' AND role = 'finance_admin' AND is_active = TRUE;
  IF v_cnt <> 1 THEN RAISE EXCEPTION 'ABORT: Postcondition failed for test_finance'; END IF;

  SELECT COUNT(*) INTO v_cnt FROM public.admin_users
   WHERE id = c_id_super AND username = 'test_superadmin' AND role = 'superadmin' AND is_active = TRUE;
  IF v_cnt <> 1 THEN RAISE EXCEPTION 'ABORT: Postcondition failed for test_superadmin'; END IF;

  SELECT COUNT(*) INTO v_cnt FROM public.user_business_unit_access;
  IF v_cnt <> 2 THEN
    RAISE EXCEPTION 'ABORT: Expected exactly 2 rows in user_business_unit_access, got %', v_cnt;
  END IF;

  SELECT COUNT(*) INTO v_cnt FROM public.user_city_access;
  IF v_cnt <> 1 THEN
    RAISE EXCEPTION 'ABORT: Expected exactly 1 row in user_city_access, got %', v_cnt;
  END IF;
END $$;

COMMIT;
