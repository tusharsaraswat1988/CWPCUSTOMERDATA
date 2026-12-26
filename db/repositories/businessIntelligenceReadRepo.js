'use strict';

// Read-only projections for filters not exposed by the canonical repositories.
// The caller supplies the business unit selected for the report.
function createBusinessIntelligenceReadRepo(db) {
  async function searchCustomers({ businessUnitId, name, reference, registration, active, limit, offset }) {
    const params = [businessUnitId];
    const where = ['c.business_unit_id = $1', 'c.deleted_at IS NULL', 'COALESCE(c.is_lead, false) = false'];
    const bind = value => { params.push(value); return '$' + params.length; };
    if (name) where.push(`c.name ILIKE ${bind('%' + name + '%')}`);
    if (reference) where.push(`upper(c.customer_code) = upper(${bind(reference)})`);
    if (active !== undefined) where.push(`c.is_active = ${bind(active)}`);
    if (registration) where.push(`EXISTS (SELECT 1 FROM public.vehicles v WHERE v.customer_id=c.id AND v.deleted_at IS NULL AND upper(trim(v.registration_no))=upper(trim(${bind(registration)})))`);
    const sql = `SELECT c.id,c.customer_code,c.name,c.is_active,c.created_at FROM public.customers c
      WHERE ${where.join(' AND ')} ORDER BY c.created_at DESC,c.id DESC LIMIT ${bind(limit)} OFFSET ${bind(offset)}`;
    return (await db.query(sql, params)).rows;
  }

  async function leadGroups({ businessUnitId, from, to, source, today, olderThanDays = null }) {
    const params = [businessUnitId, today, olderThanDays];
    const where = ['business_unit_id=$1', 'deleted_at IS NULL', 'is_lead = true', "lead_stage IS DISTINCT FROM 'archived'"];
    const bind = value => { params.push(value); return '$' + params.length; };
    if (from) where.push(`(created_at AT TIME ZONE 'Asia/Kolkata')::date >= ${bind(from)}::date`);
    if (to) where.push(`(created_at AT TIME ZONE 'Asia/Kolkata')::date <= ${bind(to)}::date`);
    if (source) where.push(`lead_source = ${bind(source)}`);
    const res = await db.query(`SELECT lead_stage,lead_source,
      CASE WHEN created_at IS NULL OR (created_at AT TIME ZONE 'Asia/Kolkata')::date > $2::date THEN 'unavailable'
        WHEN $2::date - (created_at AT TIME ZONE 'Asia/Kolkata')::date < 7 THEN 'under7Days'
        WHEN $2::date - (created_at AT TIME ZONE 'Asia/Kolkata')::date < 30 THEN 'days7To29'
        ELSE 'days30Plus' END AS age_bucket, count(*)::int AS count,
      count(*) FILTER (WHERE $3::int IS NOT NULL AND
        $2::date - (created_at AT TIME ZONE 'Asia/Kolkata')::date > $3::int)::int AS older_count
      FROM public.customers WHERE ${where.join(' AND ')} GROUP BY 1,2,3 ORDER BY 1,2,3`, params);
    return res.rows;
  }
  async function operationsCounts({ businessUnitId, today, expiresTo, from, to }) {
    const res = await db.query(`SELECT
      (SELECT count(*)::int FROM public.customers WHERE business_unit_id=$1 AND deleted_at IS NULL AND is_active AND NOT COALESCE(is_lead,false)) AS active_customers,
      (SELECT count(*)::int FROM public.bookings WHERE business_unit_id=$1 AND start_date=$2::date) AS todays_bookings,
      (SELECT count(*)::int FROM public.service_jobs j JOIN public.customers c ON c.id=j.customer_id
        WHERE c.business_unit_id=$1 AND j.deleted_at IS NULL AND j.scheduled_date BETWEEN $4::date AND $5::date AND j.status IN ('scheduled','assigned','enrolled')) AS pending_jobs,
      (SELECT count(*)::int FROM public.service_jobs j JOIN public.customers c ON c.id=j.customer_id
        WHERE c.business_unit_id=$1 AND j.deleted_at IS NULL AND j.scheduled_date BETWEEN $4::date AND $5::date AND j.status IN ('completed','verified')) AS completed_jobs,
      (SELECT count(DISTINCT a.purchase_snapshot_id)::int FROM public.entitlement_accounts a JOIN public.purchase_snapshots p ON p.id=a.purchase_snapshot_id
        WHERE p.business_unit_id=$1 AND p.package_id IS NOT NULL AND a.status='active' AND a.valid_from <= ($2::date + time '23:59:59') AT TIME ZONE 'Asia/Kolkata'
        AND a.valid_to >= $2::date AT TIME ZONE 'Asia/Kolkata') AS active_packages,
      (SELECT count(*)::int FROM public.contracts WHERE business_unit_id=$1 AND status='active' AND end_date BETWEEN $2::date AND $3::date) AS expiring_contracts`,
    [businessUnitId, today, expiresTo, from, to]);
    const workload = await db.query(`SELECT j.assigned_staff_id AS staff_id,count(*)::int AS count
      FROM public.service_jobs j JOIN public.customers c ON c.id=j.customer_id
      WHERE c.business_unit_id=$1 AND j.deleted_at IS NULL AND j.scheduled_date BETWEEN $2::date AND $3::date
        AND j.assigned_staff_id IS NOT NULL AND j.status <> 'cancelled'
      GROUP BY j.assigned_staff_id ORDER BY count(*) DESC,j.assigned_staff_id LIMIT 101`, [businessUnitId, from, to]);
    return { ...res.rows[0], workload: workload.rows.slice(0, 100), workloadHasMore: workload.rows.length > 100 };
  }
  async function reviewCandidates({ businessUnitId, from, to }) {
    const res = await db.query(`SELECT j.id,j.status,j.started_at,j.completed_at,j.proof_requirements,
      j.before_photos,j.after_photos,j.start_gps_verified,j.complete_gps_verified
      FROM public.service_jobs j JOIN public.customers c ON c.id=j.customer_id
      WHERE c.business_unit_id=$1 AND j.deleted_at IS NULL AND j.scheduled_date BETWEEN $2::date AND $3::date
        AND j.status IN ('completed','verified') ORDER BY j.scheduled_date DESC,j.id DESC LIMIT 101`, [businessUnitId, from, to]);
    return res.rows;
  }
  return { searchCustomers, leadGroups, operationsCounts, reviewCandidates };
}
module.exports = { createBusinessIntelligenceReadRepo };
