-- ============================================================================
-- CWP DCC Renewal Lifecycle — READ-ONLY Production Reconciliation Query Pack
-- SAFETY: STRICTLY SELECT-ONLY (ZERO INSERT/UPDATE/DELETE/DDL).
-- Target: Run only after explicit owner authorization in read-only session.
-- Business Timezone: Asia/Kolkata
-- ============================================================================

-- 1. Stranded / overdue pending renewals & expired parents with unactivated children
SELECT
  ch.id AS child_contract_id,
  ch.contract_number AS child_contract_number,
  ch.status AS child_status,
  ch.start_date AS child_start_date,
  ch.end_date AS child_end_date,
  ch.cycle_number AS child_cycle,
  p.id AS parent_contract_id,
  p.contract_number AS parent_contract_number,
  p.status AS parent_status,
  p.end_date AS parent_end_date,
  p.auto_renew AS parent_auto_renew,
  p.renewed_to_contract_id,
  (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata')::date AS today_ist,
  CASE
    WHEN p.id IS NULL THEN 'ORPHANED_NO_PARENT'
    WHEN p.status = 'expired' AND p.auto_renew = TRUE THEN 'STRANDED_EXPIRED_PARENT_AUTO_RENEW'
    WHEN p.status IN ('cancelled', 'terminated') THEN 'STALE_PENDING_UNDER_CLOSED_PARENT'
    WHEN ch.start_date <= (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata')::date THEN 'OVERDUE_ACTIVATION_DUE'
    ELSE 'SCHEDULED_FUTURE_OK'
  END AS classification
FROM public.contracts ch
LEFT JOIN public.contracts p ON p.id = ch.parent_contract_id
WHERE ch.contract_type = 'dcc'
  AND ch.status = 'renewal_pending'
ORDER BY ch.start_date ASC, ch.contract_number ASC;

-- 2. Active DCC contracts missing required active dcc_daily entitlement account
SELECT
  c.id AS contract_id,
  c.contract_number,
  c.customer_id,
  c.asset_id AS vehicle_id,
  c.start_date,
  c.end_date,
  c.auto_renew,
  c.assigned_staff_id
FROM public.contracts c
WHERE c.contract_type = 'dcc'
  AND c.status = 'active'
  AND NOT EXISTS (
    SELECT 1 FROM public.entitlement_accounts ea
    WHERE ea.contract_id = c.id
      AND ea.entitlement_kind = 'dcc_daily'
      AND ea.status = 'active'
  )
ORDER BY c.start_date ASC;

-- 3. Active DCC contracts past end_date (expired without child or overdue rollover)
SELECT
  c.id, c.contract_number, c.customer_id, c.asset_id,
  c.end_date, c.auto_renew, c.renewed_to_contract_id,
  EXISTS (
    SELECT 1 FROM public.contracts ch
    WHERE ch.parent_contract_id = c.id AND ch.status = 'renewal_pending'
  ) AS has_pending_child
FROM public.contracts c
WHERE c.contract_type = 'dcc'
  AND c.status = 'active'
  AND c.end_date < (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata')::date
ORDER BY c.end_date ASC;

-- 4. Duplicate active DCC contracts on same vehicle OR duplicate pending children on same parent
SELECT 'duplicate_active_dcc_vehicle' AS issue, asset_id::text AS entity_key, COUNT(*)::int AS cnt
FROM public.contracts
WHERE contract_type = 'dcc' AND status = 'active' AND asset_id IS NOT NULL
GROUP BY asset_id HAVING COUNT(*) > 1
UNION ALL
SELECT 'duplicate_non_cancelled_child_per_parent', parent_contract_id::text, COUNT(*)::int
FROM public.contracts
WHERE contract_type = 'dcc' AND parent_contract_id IS NOT NULL AND status <> 'cancelled'
GROUP BY parent_contract_id HAVING COUNT(*) > 1;

-- 5. Duplicate active entitlement accounts or non-cancelled billing docs per contract+cycle
SELECT 'duplicate_active_entitlement_account' AS issue,
       contract_id::text || ':' || entitlement_kind AS entity_key, COUNT(*)::int AS cnt
FROM public.entitlement_accounts
WHERE contract_id IS NOT NULL AND status = 'active'
GROUP BY contract_id, entitlement_kind HAVING COUNT(*) > 1
UNION ALL
SELECT 'duplicate_billing_doc_per_cycle',
       contract_id::text || ':' || cycle_number::text || ':' || doc_type, COUNT(*)::int
FROM public.billing_documents
WHERE contract_id IS NOT NULL AND cycle_number IS NOT NULL AND document_status <> 'cancelled'
GROUP BY contract_id, cycle_number, doc_type HAVING COUNT(*) > 1;

-- 6. Staff assignment continuity & inactive staff audit on active / pending DCC contracts
SELECT
  c.id, c.contract_number, c.status, c.cycle_number,
  c.assigned_staff_id, s.name AS staff_name, s.is_active AS staff_is_active, s.deleted_at AS staff_deleted_at
FROM public.contracts c
LEFT JOIN public.staff s ON s.id = c.assigned_staff_id
WHERE c.contract_type = 'dcc'
  AND c.status IN ('active', 'renewal_pending')
  AND (
    c.assigned_staff_id IS NULL
    OR s.id IS NULL
    OR s.is_active = FALSE
    OR s.deleted_at IS NOT NULL
  )
ORDER BY c.status, c.start_date;

-- 7. Daily job continuity & expired-contract job leakage check
SELECT 'jobs_for_expired_contracts_after_end' AS issue, COUNT(*)::int AS cnt
FROM public.dcc_daily_jobs dj
JOIN public.contracts c ON c.id = dj.contract_id
WHERE c.status = 'expired' AND dj.status = 'auto_generated' AND dj.job_date > c.end_date
UNION ALL
SELECT 'jobs_linked_to_renewal_pending', COUNT(*)::int
FROM public.dcc_daily_jobs dj
JOIN public.contracts c ON c.id = dj.contract_id
WHERE c.status = 'renewal_pending';

-- 8. Open advance_receipt renewal billing documents vs IST due bucket
SELECT
  CASE
    WHEN bd.due_date < (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata')::date THEN 'overdue'
    WHEN bd.due_date = (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata')::date THEN 'due_today'
    ELSE 'upcoming'
  END AS ist_due_bucket,
  bd.settlement_status,
  COUNT(*)::int AS doc_count,
  COALESCE(SUM(bd.outstanding_balance), 0)::numeric(12,2) AS total_open_balance
FROM public.billing_documents bd
JOIN public.contracts c ON c.id = bd.contract_id
WHERE c.contract_type = 'dcc'
  AND bd.doc_type = 'advance_receipt'
  AND bd.document_status = 'issued'
  AND bd.outstanding_balance > 0
GROUP BY 1, 2
ORDER BY 1, 2;

-- 9. Failed renewal runs requiring admin recovery or D-14 notification follow-up
SELECT
  r.id, r.parent_contract_id, r.child_contract_id, r.cycle_number,
  r.status, r.failure_code, r.retry_count, r.notification_status, r.last_attempt_at
FROM public.contract_renewal_runs r
WHERE r.status = 'failed' OR r.notification_status = 'failed_provider_unconfigured'
ORDER BY r.last_attempt_at DESC NULLS LAST;
