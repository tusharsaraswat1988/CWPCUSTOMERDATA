'use strict';

const {
  BUSINESS_TIMEZONE,
  BUSINESS_CURRENCY,
  SCHEMA_VERSION,
  istDate,
  istTimestampBounds,
  resolvePeriod,
  addDaysIst,
  buildReportEnvelope,
  toFiniteNumber,
  roundMoney
} = require('./biDateUtils');
const { getEvidencePolicy } = require('./evidenceSecurityService');
const { BI_SCOPES, BI_SCOPE_METADATA, BI_TOOL_SCOPES, checkRegistryDrift, biRegistryFingerprint } = require('./aiScopeRegistry');
const { discoverBusinessData, ENTITIES } = require('./biSemanticRegistry');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function reportError(message, code = 'INVALID_PARAMETER', statusCode = 400) {
  const err = new Error(message);
  err.code = code;
  err.statusCode = statusCode;
  return err;
}

function clampPaging(args = {}, { defaultLimit = 50, maxLimit = 200 } = {}) {
  const limit = args.limit === undefined ? defaultLimit : Number(args.limit);
  const offset = args.offset === undefined ? 0 : Number(args.offset);
  if (!Number.isInteger(limit) || limit < 1 || limit > maxLimit) {
    throw reportError(`limit must be an integer between 1 and ${maxLimit}`);
  }
  if (!Number.isInteger(offset) || offset < 0 || offset > 100000) {
    throw reportError('offset must be an integer between 0 and 100000');
  }
  return { limit, offset };
}

function optUuid(value, label) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || !UUID_RE.test(value.trim())) throw reportError(`Invalid ${label} UUID`);
  return value.trim();
}

function optText(value, label, max = 120) {
  if (value === undefined || value === null || String(value).trim() === '') return null;
  const s = String(value).trim();
  if (s.length > max) throw reportError(`${label} exceeds ${max} characters`);
  return s;
}

// Only an actual, validly measured outside-geofence evidence record is a confirmed DCC violation.
// The boolean on dcc_daily_jobs also becomes false when reference coordinates are missing.
const CONFIRMED_DCC_GPS_SQL = `EXISTS (
  SELECT 1 FROM public.service_evidence_records er
  WHERE er.job_id = dj.id AND er.business_unit_id = c.business_unit_id
    AND er.target_type = 'dcc_job' AND er.is_invalidated = FALSE
    AND er.geofence_result IN ('outside_geofence', 'outside', 'out_of_range')
    AND er.gps_distance_meters IS NOT NULL AND er.geofence_radius_meters IS NOT NULL
    AND er.gps_accuracy_meters IS NOT NULL AND er.gps_accuracy_meters >= 0
    AND er.gps_distance_meters > er.geofence_radius_meters + er.gps_accuracy_meters
    AND NOT (COALESCE(er.fraud_flags, '[]'::jsonb) ?| ARRAY['stale_gps','future_gps_timestamp','future_client_timestamp','poor_gps_accuracy','missing_gps_accuracy','missing_gps_timestamp','excessive_offline_delay'])
)`;
function classifyEvidenceGps(row, policy) {
  const missing = ['missing','missing_gps','no_reference_location','unknown','poor_accuracy','low_accuracy','stale','stale_gps'];
  const flags = Array.isArray(row.fraud_flags) ? row.fraud_flags : [];
  const uncertain = flags.some(f => ['stale_gps','future_gps_timestamp','future_client_timestamp','poor_gps_accuracy','missing_gps_accuracy','missing_gps_timestamp','excessive_offline_delay'].includes(f));
  const outside = ['outside','out_of_range','outside_geofence'].includes(row.geofence_result);
  const distance = row.gps_distance_meters == null ? NaN : Number(row.gps_distance_meters);
  const radius = row.geofence_radius_meters == null ? NaN : Number(row.geofence_radius_meters);
  const accuracy = row.gps_accuracy_meters == null ? NaN : Number(row.gps_accuracy_meters);
  if (missing.includes(row.geofence_result) || uncertain || (outside && (!Number.isFinite(distance) || !Number.isFinite(radius) || !Number.isFinite(accuracy) || accuracy < 0))) {
    return { classification:'insufficient_evidence', severity:'medium', reason: `GPS unverified: ${row.geofence_result || 'unknown'}${uncertain ? ' (accuracy or freshness requires review)' : ''}` };
  }
  if (outside) {
    if (distance > radius + accuracy) return {classification:'confirmed_policy_violation',severity:'high',reason:`GPS outside geofence (${distance}m > ${radius}m; accuracy ${accuracy}m)`};
    return {classification:'suspicious_activity',severity:'medium',reason:`GPS near/outside geofence; accuracy overlaps boundary (${distance}m, accuracy ${accuracy}m)`};
  }
  if (row.verification_status === 'location_unverified' || row.verification_status === 'pending_verification') return {classification:'insufficient_evidence',severity:'medium',reason:'GPS verification incomplete'};
  return null;
}

// ── 1. Daily Car Cleaning (DCC) Intelligence ──────────────────────────
async function dccReport(client, { businessUnitId, args = {}, now = new Date(), traceId = null }) {
  const period = resolvePeriod({ period: args.period, from: args.from, to: args.to }, now, 'today');
  const paging = clampPaging(args);
  const customerId = optUuid(args.customerId, 'customerId');
  const vehicleId = optUuid(args.vehicleId, 'vehicleId');
  const staffId = optUuid(args.staffId, 'staffId');
  const status = optText(args.status, 'status', 40);
  const registrationNo = optText(args.vehicleRegistration, 'vehicleRegistration', 40);

  const params = [businessUnitId, period.from, period.to];
  const where = ['c.business_unit_id = $1', 'dj.job_date BETWEEN $2::date AND $3::date'];
  const bind = (v) => { params.push(v); return `$${params.length}`; };
  if (customerId) where.push(`dj.customer_id = ${bind(customerId)}::uuid`);
  if (vehicleId) where.push(`dj.vehicle_id = ${bind(vehicleId)}::uuid`);
  if (staffId) where.push(`(dj.assigned_staff_id = ${bind(staffId)}::uuid OR dj.actual_staff_id = $${params.length}::uuid)`);
  if (status) where.push(`dj.status = ${bind(status)}`);
  if (registrationNo) where.push(`upper(trim(v.registration_no)) = upper(trim(${bind(registrationNo)}))`);

  const baseFrom = `
    FROM public.dcc_daily_jobs dj
    JOIN public.customers c ON c.id = dj.customer_id
    LEFT JOIN public.vehicles v ON v.id = dj.vehicle_id
    LEFT JOIN public.staff sa ON sa.id = dj.assigned_staff_id
    LEFT JOIN public.staff sx ON sx.id = dj.actual_staff_id
    LEFT JOIN public.routes r ON r.id = dj.route_id
    LEFT JOIN public.service_locations sl ON sl.id = dj.location_id
    LEFT JOIN public.contracts ct ON ct.id = dj.contract_id
  `;
  const whereSql = `WHERE ${where.join(' AND ')}`;

  const summaryRes = await client.query(`
    SELECT
      COUNT(*)::int AS total_cycles,
      COUNT(*) FILTER (WHERE dj.status = 'completed')::int AS completed_cycles,
      COUNT(DISTINCT dj.vehicle_id) FILTER (WHERE dj.status = 'completed')::int AS unique_vehicles_cleaned,
      COUNT(*) FILTER (WHERE dj.status IN ('auto_generated', 'pending', 'scheduled', 'assigned'))::int AS pending_cycles,
      COUNT(*) FILTER (WHERE dj.status = 'missed')::int AS missed_cycles,
      COUNT(*) FILTER (WHERE dj.status = 'car_not_available')::int AS car_not_available_cycles,
      COUNT(*) FILTER (WHERE dj.status = 'cancelled')::int AS cancelled_cycles,
      COUNT(DISTINCT dj.vehicle_id) FILTER (WHERE dj.status IN ('auto_generated', 'pending', 'scheduled', 'assigned', 'missed', 'car_not_available'))::int AS vehicles_not_cleaned,
      COUNT(*) FILTER (WHERE dj.photo_url IS NOT NULL)::int AS with_photo_count,
      COUNT(*) FILTER (WHERE dj.status = 'completed' AND dj.photo_url IS NULL)::int AS completed_without_photo,
      COUNT(*) FILTER (WHERE dj.gps_verified = TRUE)::int AS gps_verified_count,
      COUNT(*) FILTER (WHERE ${CONFIRMED_DCC_GPS_SQL})::int AS gps_out_of_range_count,
      COUNT(*) FILTER (WHERE dj.status = 'completed' AND dj.gps_verified IS DISTINCT FROM TRUE)::int AS gps_unverified_count,
      COUNT(*) FILTER (WHERE dj.status = 'completed' AND (dj.gps_lat IS NULL OR dj.gps_lng IS NULL))::int AS missing_gps_count,
      COUNT(DISTINCT COALESCE(dj.actual_staff_id, dj.assigned_staff_id))::int AS active_staff_count,
      COUNT(DISTINCT dj.customer_id)::int AS customer_count,
      COUNT(DISTINCT dj.vehicle_id)::int AS unique_vehicles_total
    ${baseFrom}
    ${whereSql}
  `, params);

  const byStaffRes = await client.query(`
    SELECT
      COALESCE(dj.actual_staff_id, dj.assigned_staff_id) AS staff_id,
      COALESCE(sx.name, sa.name, 'Unassigned') AS staff_name,
      COALESCE(sx.staff_code, sa.staff_code) AS staff_code,
      COUNT(*)::int AS total_cycles,
      COUNT(*) FILTER (WHERE dj.status = 'completed')::int AS completed_cycles,
      COUNT(DISTINCT dj.vehicle_id) FILTER (WHERE dj.status = 'completed')::int AS unique_vehicles_cleaned,
      COUNT(*) FILTER (WHERE dj.status IN ('auto_generated', 'pending', 'scheduled', 'assigned'))::int AS pending_cycles,
      COUNT(*) FILTER (WHERE dj.status = 'missed')::int AS missed_cycles,
      COUNT(*) FILTER (WHERE dj.status = 'car_not_available')::int AS car_not_available_cycles,
      COUNT(*) FILTER (WHERE ${CONFIRMED_DCC_GPS_SQL})::int AS gps_violations
    ${baseFrom}
    ${whereSql}
    GROUP BY 1, 2, 3
    ORDER BY completed_cycles DESC, missed_cycles DESC
    LIMIT 100
  `, params);

  const byRouteRes = await client.query(`
    SELECT
      dj.route_id,
      COALESCE(r.route_name, r.name, 'Unrouted') AS route_name,
      COUNT(*)::int AS total_cycles,
      COUNT(*) FILTER (WHERE dj.status = 'completed')::int AS completed_cycles,
      COUNT(*) FILTER (WHERE dj.status = 'missed')::int AS missed_cycles,
      COUNT(*) FILTER (WHERE dj.status = 'car_not_available')::int AS car_not_available_cycles,
      COUNT(*) FILTER (WHERE dj.status IN ('auto_generated', 'pending', 'scheduled', 'assigned'))::int AS pending_cycles
    ${baseFrom}
    ${whereSql}
    GROUP BY 1, 2
    ORDER BY total_cycles DESC
    LIMIT 100
  `, params);

  const byStatusRes = await client.query(`
    SELECT dj.status, COUNT(*)::int AS count
    ${baseFrom}
    ${whereSql}
    GROUP BY 1
    ORDER BY 2 DESC
  `, params);

  // Active scheduled DCC contracts & vehicles for context (even if daily rows weren't generated yet)
  const activeContractsRes = await client.query(`
    SELECT
      COUNT(*)::int AS active_dcc_contracts,
      COUNT(DISTINCT ct.asset_id)::int AS active_dcc_vehicles
    FROM public.contracts ct
    WHERE ct.business_unit_id = $1 AND ct.contract_type = 'dcc' AND ct.status = 'active'
  `, [businessUnitId]);

  const includeRecords = args.detailLevel !== 'summary';
  let records = [];
  let totalRecords = summaryRes.rows[0]?.total_cycles ?? 0;
  if (includeRecords) {
    const recParams = [...params, paging.limit, paging.offset];
    const recRes = await client.query(`
      SELECT
        dj.id,
        dj.job_date,
        dj.status,
        dj.frequency,
        dj.customer_id,
        c.customer_code,
        c.name AS customer_name,
        dj.vehicle_id,
        v.registration_no,
        v.car_make,
        v.car_model,
        dj.contract_id,
        ct.contract_number,
        dj.route_id,
        COALESCE(r.route_name, r.name) AS route_name,
        sl.label AS location_label,
        sl.locality,
        dj.assigned_staff_id,
        sa.name AS assigned_staff_name,
        dj.actual_staff_id,
        sx.name AS actual_staff_name,
        dj.completed_at,
        dj.gps_verified,
        dj.gps_distance_meters,
        dj.gps_accuracy,
        (dj.photo_url IS NOT NULL) AS has_photo,
        dj.notes,
        dj.admin_notes,
        dj.cancellation_reason
      ${baseFrom}
      ${whereSql}
      ORDER BY dj.job_date DESC, dj.completed_at DESC NULLS LAST, dj.id DESC
      LIMIT $${recParams.length - 1} OFFSET $${recParams.length}
    `, recParams);
    records = recRes.rows;
  }

  const s = summaryRes.rows[0] || {};
  const warnings = [];
  if (period.from === istDate(now) && (s.total_cycles ?? 0) === 0 && (activeContractsRes.rows[0]?.active_dcc_contracts ?? 0) > 0) {
    warnings.push('No dcc_daily_jobs rows recorded for today yet, although active DCC contracts exist.');
  }

  return buildReportEnvelope({
    reportType: 'dcc_report',
    reportingPeriod: period,
    summary: {
      totalScheduledCycles: s.total_cycles ?? 0,
      completedCycles: s.completed_cycles ?? 0,
      uniqueVehiclesCleaned: s.unique_vehicles_cleaned ?? 0,
      uniqueVehiclesTotal: s.unique_vehicles_total ?? 0,
      pendingCycles: s.pending_cycles ?? 0,
      missedCycles: s.missed_cycles ?? 0,
      carNotAvailableCycles: s.car_not_available_cycles ?? 0,
      cancelledCycles: s.cancelled_cycles ?? 0,
      vehiclesNotCleaned: s.vehicles_not_cleaned ?? 0,
      activeStaffCount: s.active_staff_count ?? 0,
      customerCount: s.customer_count ?? 0,
      activeDccContracts: activeContractsRes.rows[0]?.active_dcc_contracts ?? 0,
      activeDccVehicles: activeContractsRes.rows[0]?.active_dcc_vehicles ?? 0,
      withPhotoCount: s.with_photo_count ?? 0,
      completedWithoutPhoto: s.completed_without_photo ?? 0,
      gpsVerifiedCount: s.gps_verified_count ?? 0,
      gpsOutOfRangeCount: s.gps_out_of_range_count ?? 0,
      gpsUnverifiedCount: s.gps_unverified_count ?? 0,
      missingGpsCount: s.missing_gps_count ?? 0,
      note: 'DCC uses public.dcc_daily_jobs independently from non-DCC public.service_jobs. Completed events and unique vehicles cleaned are reported separately.'
    },
    breakdowns: {
      byStatus: byStatusRes.rows,
      byStaff: byStaffRes.rows,
      byRoute: byRouteRes.rows
    },
    records,
    pagination: includeRecords ? {
      limit: paging.limit,
      offset: paging.offset,
      total: totalRecords,
      returned: records.length,
      hasMore: paging.offset + records.length < totalRecords,
      nextOffset: paging.offset + records.length < totalRecords ? paging.offset + records.length : null
    } : null,
    dataQuality: { complete: true, warnings, unavailableDomains: [] },
    traceId
  });
}

// ── 2. Non-DCC Service Jobs & Solar Visits ────────────────────────────
async function serviceJobsReport(client, { businessUnitId, args = {}, now = new Date(), traceId = null }) {
  const period = resolvePeriod({ period: args.period, from: args.from, to: args.to }, now, 'today');
  const paging = clampPaging(args);
  const customerId = optUuid(args.customerId, 'customerId');
  const staffId = optUuid(args.staffId, 'staffId');
  const status = optText(args.status, 'status', 40);
  const category = optText(args.serviceCategory, 'serviceCategory', 40);

  const params = [businessUnitId, period.from, period.to];
  const where = ['c.business_unit_id = $1', 'sj.deleted_at IS NULL', 'sj.scheduled_date BETWEEN $2::date AND $3::date'];
  const bind = (v) => { params.push(v); return `$${params.length}`; };
  if (customerId) where.push(`sj.customer_id = ${bind(customerId)}::uuid`);
  if (staffId) where.push(`sj.assigned_staff_id = ${bind(staffId)}::uuid`);
  if (status) where.push(`sj.status = ${bind(status)}`);
  if (category) where.push(`COALESCE(sj.service_category, sj.service_category_id, sj.service_type) = ${bind(category)}`);

  const baseFrom = `
    FROM public.service_jobs sj
    JOIN public.customers c ON c.id = sj.customer_id
    LEFT JOIN public.vehicles v ON v.id = sj.vehicle_id
    LEFT JOIN public.staff st ON st.id = sj.assigned_staff_id
    LEFT JOIN public.bookings b ON b.id = sj.booking_id
  `;
  const whereSql = `WHERE ${where.join(' AND ')}`;

  const sjSummary = await client.query(`
    SELECT
      COUNT(*)::int AS total_jobs,
      COUNT(*) FILTER (WHERE sj.status IN ('completed', 'verified'))::int AS completed_jobs,
      COUNT(*) FILTER (WHERE sj.status IN ('scheduled', 'assigned', 'enrolled', 'in_progress', 'pending'))::int AS pending_jobs,
      COUNT(*) FILTER (WHERE sj.status = 'cancelled')::int AS cancelled_jobs,
      COUNT(*) FILTER (WHERE sj.status IN ('failed', 'missed'))::int AS missed_or_failed_jobs,
      COUNT(*) FILTER (WHERE sj.status = 'rescheduled')::int AS rescheduled_jobs,
      COUNT(*) FILTER (WHERE sj.status = 'in_progress')::int AS in_progress_jobs,
      COUNT(*) FILTER (WHERE sj.complete_gps_verified = FALSE OR sj.start_gps_verified = FALSE)::int AS gps_flagged_jobs,
      COALESCE(SUM(sj.service_price) FILTER (WHERE sj.status IN ('completed', 'verified')), 0)::numeric AS completed_value
    ${baseFrom}
    ${whereSql}
  `, params);

  const byCategory = await client.query(`
    SELECT
      COALESCE(sj.service_category, sj.service_category_id, sj.service_type, 'unspecified') AS service_category,
      sj.status,
      COUNT(*)::int AS count
    ${baseFrom}
    ${whereSql}
    GROUP BY 1, 2
    ORDER BY 1, 2
  `, params);

  // Also report Solar AMC scheduled visits from work_occurrences (strictly separate from DCC)
  const solarParams = [businessUnitId, period.from, period.to];
  const solarWhere = ['wo.business_unit_id = $1', 'wo.scheduled_date BETWEEN $2::date AND $3::date'];
  if (customerId) { solarParams.push(customerId); solarWhere.push(`wo.customer_id = $${solarParams.length}::uuid`); }
  if (staffId) { solarParams.push(staffId); solarWhere.push(`wo.assigned_staff_id = $${solarParams.length}::uuid`); }

  const solarSummary = await client.query(`
    SELECT
      COUNT(*)::int AS total_visits,
      COUNT(*) FILTER (WHERE wo.work_status = 'completed')::int AS completed_visits,
      COUNT(*) FILTER (WHERE wo.work_status IN ('unassigned', 'assigned', 'scheduled', 'in_progress'))::int AS pending_visits,
      COUNT(*) FILTER (WHERE wo.work_status IN ('company_missed', 'missed'))::int AS missed_visits,
      COUNT(*) FILTER (WHERE wo.work_status = 'rescheduled')::int AS rescheduled_visits,
      COUNT(*) FILTER (WHERE wo.work_status = 'cancelled')::int AS cancelled_visits
    FROM public.work_occurrences wo
    WHERE ${solarWhere.join(' AND ')}
  `, solarParams);

  const includeRecords = args.detailLevel !== 'summary';
  let records = [];
  if (includeRecords) {
    const recParams = [...params, paging.limit, paging.offset];
    const recRes = await client.query(`
      SELECT
        sj.id,
        sj.booking_id,
        sj.customer_id,
        c.customer_code,
        c.name AS customer_name,
        sj.vehicle_id,
        v.registration_no,
        sj.solar_id,
        COALESCE(sj.service_category, sj.service_category_id, sj.service_type) AS service_category,
        sj.service_name_snapshot,
        sj.assigned_staff_id,
        st.name AS assigned_staff_name,
        sj.status,
        sj.scheduled_date,
        sj.scheduled_time,
        sj.started_at,
        sj.completed_at,
        sj.duration_minutes,
        sj.service_price,
        sj.payment_status,
        sj.entitlement_consumed,
        sj.start_gps_verified,
        sj.complete_gps_verified,
        sj.complete_gps_distance_meters,
        sj.punch_location_status,
        sj.cancellation_reason,
        sj.failure_reason,
        sj.mismatch_exception_type
      ${baseFrom}
      ${whereSql}
      ORDER BY sj.scheduled_date DESC, sj.id DESC
      LIMIT $${recParams.length - 1} OFFSET $${recParams.length}
    `, recParams);
    records = recRes.rows;
  }

  const s = sjSummary.rows[0] || {};
  const sv = solarSummary.rows[0] || {};
  const total = s.total_jobs ?? 0;

  return buildReportEnvelope({
    reportType: 'service_jobs_report',
    reportingPeriod: period,
    summary: {
      serviceJobs: {
        total: s.total_jobs ?? 0,
        completed: s.completed_jobs ?? 0,
        pending: s.pending_jobs ?? 0,
        inProgress: s.in_progress_jobs ?? 0,
        cancelled: s.cancelled_jobs ?? 0,
        rescheduled: s.rescheduled_jobs ?? 0,
        missedOrFailed: s.missed_or_failed_jobs ?? 0,
        gpsFlagged: s.gps_flagged_jobs ?? 0,
        completedValue: roundMoney(s.completed_value)
      },
      solarWorkOccurrences: {
        total: sv.total_visits ?? 0,
        completed: sv.completed_visits ?? 0,
        pending: sv.pending_visits ?? 0,
        missed: sv.missed_visits ?? 0,
        rescheduled: sv.rescheduled_visits ?? 0,
        cancelled: sv.cancelled_visits ?? 0
      },
      note: 'Excludes Daily Car Cleaning (DCC) records in public.dcc_daily_jobs to prevent double counting.'
    },
    breakdowns: {
      byCategoryAndStatus: byCategory.rows
    },
    records,
    pagination: includeRecords ? {
      limit: paging.limit,
      offset: paging.offset,
      total,
      returned: records.length,
      hasMore: paging.offset + records.length < total,
      nextOffset: paging.offset + records.length < total ? paging.offset + records.length : null
    } : null,
    traceId
  });
}

// ── 3. Missed Services & DCC Gap Analysis ─────────────────────────────
async function missedServicesReport(client, { businessUnitId, args = {}, now = new Date(), traceId = null }) {
  const today = istDate(now);
  const gapDays = Math.max(1, Math.min(90, Number(args.gapDays || 3) || 3));
  const consecutiveCycles = Math.max(1, Math.min(30, Number(args.consecutiveCycles || 3) || 3));
  const period = resolvePeriod({ period: args.period, from: args.from, to: args.to }, now, 'today');

  // (a) Missed or not-cleaned DCC cycles in reporting window (respecting cancellations & closures)
  const windowMissedDcc = await client.query(`
    SELECT
      dj.id, dj.job_date, dj.status, dj.customer_id, c.customer_code, c.name AS customer_name,
      dj.vehicle_id, v.registration_no, dj.assigned_staff_id, st.name AS assigned_staff_name,
      dj.contract_id, ct.status AS contract_status, dj.notes
    FROM public.dcc_daily_jobs dj
    JOIN public.customers c ON c.id = dj.customer_id
    LEFT JOIN public.vehicles v ON v.id = dj.vehicle_id
    LEFT JOIN public.staff st ON st.id = dj.assigned_staff_id
    LEFT JOIN public.contracts ct ON ct.id = dj.contract_id
    WHERE c.business_unit_id = $1
      AND dj.job_date BETWEEN $2::date AND $3::date
      AND dj.status IN ('missed', 'car_not_available', 'auto_generated', 'pending', 'scheduled')
      AND COALESCE(ct.status, 'active') = 'active'
      AND NOT EXISTS (
        SELECT 1 FROM public.operational_closures oc
        WHERE oc.status = 'active'
          AND COALESCE(oc.is_special_working_day, FALSE) = FALSE
          AND (oc.business_unit_id IS NULL OR oc.business_unit_id = $1)
          AND dj.job_date BETWEEN oc.start_date AND oc.end_date
      )
    ORDER BY dj.job_date DESC, c.name ASC
    LIMIT 200
  `, [businessUnitId, period.from, period.to]);

  // (b) Active DCC vehicles with >= N calendar days since last completed clean
  const calendarGapVehicles = await client.query(`
    WITH active_dcc AS (
      SELECT DISTINCT
        ct.id AS contract_id,
        ct.contract_number,
        ct.customer_id,
        ct.asset_id AS vehicle_id,
        ct.service_frequency,
        ct.assigned_staff_id,
        ct.start_date
      FROM public.contracts ct
      WHERE ct.business_unit_id = $1
        AND ct.contract_type = 'dcc'
        AND ct.status = 'active'
        AND ct.asset_id IS NOT NULL
        AND ct.start_date <= $2::date
        AND (ct.end_date IS NULL OR ct.end_date >= $2::date)
    ),
    last_clean AS (
      SELECT
        dj.vehicle_id,
        MAX(dj.job_date) AS last_cleaned_date
      FROM public.dcc_daily_jobs dj
      JOIN public.customers c ON c.id = dj.customer_id
      WHERE c.business_unit_id = $1 AND dj.status = 'completed'
      GROUP BY dj.vehicle_id
    )
    SELECT
      ad.contract_id, ad.contract_number, ad.service_frequency,
      ad.customer_id, c.customer_code, c.name AS customer_name,
      ad.vehicle_id, v.registration_no,
      ad.assigned_staff_id, st.name AS assigned_staff_name,
      lc.last_cleaned_date,
      CASE
        WHEN lc.last_cleaned_date IS NULL THEN ($2::date - ad.start_date)
        ELSE ($2::date - lc.last_cleaned_date)
      END::int AS calendar_days_since_clean
    FROM active_dcc ad
    JOIN public.customers c ON c.id = ad.customer_id
    LEFT JOIN public.vehicles v ON v.id = ad.vehicle_id
    LEFT JOIN public.staff st ON st.id = ad.assigned_staff_id
    LEFT JOIN last_clean lc ON lc.vehicle_id = ad.vehicle_id
    WHERE (lc.last_cleaned_date IS NULL AND ($2::date - ad.start_date) >= $3::int)
       OR (lc.last_cleaned_date IS NOT NULL AND ($2::date - lc.last_cleaned_date) >= $3::int)
    ORDER BY calendar_days_since_clean DESC NULLS LAST
    LIMIT 200
  `, [businessUnitId, today, gapDays]);

  // (c) Active DCC vehicles with >= N consecutive missed scheduled cleaning cycles
  const consecutiveMissedRes = await client.query(`
    WITH ranked_cycles AS (
      SELECT
        dj.vehicle_id,
        dj.customer_id,
        dj.contract_id,
        dj.job_date,
        dj.status,
        dj.assigned_staff_id,
        ROW_NUMBER() OVER (PARTITION BY dj.vehicle_id ORDER BY dj.job_date DESC) AS rn
      FROM public.dcc_daily_jobs dj
      JOIN public.customers c ON c.id = dj.customer_id
      JOIN public.contracts ct ON ct.id = dj.contract_id
      WHERE c.business_unit_id = $1
        AND ct.status = 'active'
        AND dj.job_date <= $2::date
        AND dj.status NOT IN ('cancelled', 'skipped', 'holiday')
    ),
    recent_streak AS (
      SELECT
        vehicle_id,
        MAX(customer_id::text)::uuid AS customer_id,
        MAX(contract_id::text)::uuid AS contract_id,
        COUNT(*) FILTER (WHERE rn <= $3::int AND status IN ('missed', 'car_not_available'))::int AS missed_in_last_n,
        COUNT(*) FILTER (WHERE rn <= $3::int)::int AS evaluated_cycles,
        ARRAY_AGG(job_date ORDER BY job_date DESC) FILTER (WHERE rn <= $3::int) AS cycle_dates,
        ARRAY_AGG(status ORDER BY job_date DESC) FILTER (WHERE rn <= $3::int) AS cycle_statuses
      FROM ranked_cycles
      GROUP BY vehicle_id
    )
    SELECT
      rs.vehicle_id, v.registration_no,
      rs.customer_id, c.customer_code, c.name AS customer_name,
      rs.contract_id,
      rs.missed_in_last_n,
      rs.evaluated_cycles,
      rs.cycle_dates,
      rs.cycle_statuses
    FROM recent_streak rs
    JOIN public.customers c ON c.id = rs.customer_id
    LEFT JOIN public.vehicles v ON v.id = rs.vehicle_id
    WHERE rs.evaluated_cycles >= $3::int AND rs.missed_in_last_n >= $3::int
    ORDER BY rs.missed_in_last_n DESC, c.name ASC
    LIMIT 200
  `, [businessUnitId, today, consecutiveCycles]);

  // (d) Missed non-DCC jobs & solar visits
  const missedOtherJobs = await client.query(`
    SELECT
      sj.id, sj.scheduled_date, sj.status,
      COALESCE(sj.service_category, sj.service_category_id, sj.service_type) AS service_category,
      sj.customer_id, c.name AS customer_name, sj.assigned_staff_id, st.name AS assigned_staff_name,
      sj.failure_reason
    FROM public.service_jobs sj
    JOIN public.customers c ON c.id = sj.customer_id
    LEFT JOIN public.staff st ON st.id = sj.assigned_staff_id
    WHERE c.business_unit_id = $1
      AND sj.deleted_at IS NULL
      AND sj.scheduled_date BETWEEN $2::date AND $3::date
      AND sj.status IN ('missed', 'failed')
    ORDER BY sj.scheduled_date DESC
    LIMIT 100
  `, [businessUnitId, period.from, period.to]);

  const missedSolar = await client.query(`
    SELECT
      wo.id, wo.scheduled_date, wo.work_status, wo.contract_id,
      wo.customer_id, c.name AS customer_name, wo.assigned_staff_id, st.name AS assigned_staff_name
    FROM public.work_occurrences wo
    JOIN public.customers c ON c.id = wo.customer_id
    LEFT JOIN public.staff st ON st.id = wo.assigned_staff_id
    WHERE wo.business_unit_id = $1
      AND wo.scheduled_date BETWEEN $2::date AND $3::date
      AND wo.work_status IN ('company_missed', 'missed')
    ORDER BY wo.scheduled_date DESC
    LIMIT 100
  `, [businessUnitId, period.from, period.to]);

  return buildReportEnvelope({
    reportType: 'missed_services_report',
    reportingPeriod: period,
    summary: {
      gapDaysThreshold: gapDays,
      consecutiveCyclesThreshold: consecutiveCycles,
      windowUncompletedDccCycles: windowMissedDcc.rows.length,
      vehiclesWithCalendarDayGap: calendarGapVehicles.rows.length,
      vehiclesWithConsecutiveMissedCycles: consecutiveMissedRes.rows.length,
      missedOtherServiceJobs: missedOtherJobs.rows.length,
      missedSolarVisits: missedSolar.rows.length,
      definitions: {
        calendarDayGap: `Active DCC vehicles with >= ${gapDays} calendar days since last completed clean (or since contract start if never cleaned).`,
        consecutiveMissedCycles: `Active DCC vehicles whose last ${consecutiveCycles} scheduled non-cancelled/non-holiday cleaning cycles were all missed or car_not_available.`
      }
    },
    breakdowns: {
      dccCalendarDayGaps: calendarGapVehicles.rows,
      dccConsecutiveMissedCycles: consecutiveMissedRes.rows,
      missedOtherServiceJobs: missedOtherJobs.rows,
      missedSolarVisits: missedSolar.rows
    },
    records: windowMissedDcc.rows,
    traceId
  });
}

// ── 4. Staff Attendance Intelligence ──────────────────────────────────
async function staffAttendanceReport(client, { businessUnitId, args = {}, now = new Date(), traceId = null }) {
  const period = resolvePeriod({ period: args.period, from: args.from, to: args.to }, now, 'today');
  const staffId = optUuid(args.staffId, 'staffId');
  const isSingleDay = period.from === period.to;

  const staffParams = [businessUnitId];
  let staffWhere = `s.business_unit_id = $1 AND s.deleted_at IS NULL AND s.is_active = TRUE`;
  if (staffId) { staffParams.push(staffId); staffWhere += ` AND s.id = $${staffParams.length}::uuid`; }

  const activeStaffRes = await client.query(`
    SELECT
      s.id, s.staff_code, s.name, s.designation_id, s.weekly_off,
      s.shift_start_time, s.shift_end_time, s.can_dcc, s.can_car_wash, s.can_solar, s.can_detailing,
      s.employment_status, s.date_of_joining, s.exit_date
    FROM public.staff s
    WHERE ${staffWhere}
    ORDER BY s.name ASC
  `, staffParams);

  const logsParams = [businessUnitId, period.from, period.to];
  let logsWhere = `COALESCE(a.business_unit_id, s.business_unit_id) = $1 AND a.attendance_date BETWEEN $2::date AND $3::date`;
  if (staffId) { logsParams.push(staffId); logsWhere += ` AND a.staff_id = $${logsParams.length}::uuid`; }

  const logsRes = await client.query(`
    SELECT
      a.id, a.staff_id, s.staff_code, s.name AS staff_name, s.designation_id,
      a.attendance_date, a.status, a.verification_status,
      a.checkin_at, a.checkout_at,
      a.worked_hours, a.overtime_minutes,
      a.is_late, a.late_minutes,
      a.is_early_departure, a.early_departure_minutes,
      a.checkin_geofence_status, a.checkin_geofence_outcome, a.checkin_distance_m,
      a.checkout_geofence_status, a.checkout_geofence_outcome, a.checkout_distance_m,
      a.checkout_outside_confirmed,
      a.checkin_device_mismatch, a.checkout_device_mismatch,
      (a.checkin_photo_url IS NOT NULL) AS has_checkin_photo,
      (a.checkout_photo_url IS NOT NULL) AS has_checkout_photo,
      a.admin_note
    FROM public.staff_attendance_logs a
    JOIN public.staff s ON s.id = a.staff_id
    WHERE ${logsWhere}
    ORDER BY a.attendance_date DESC, s.name ASC
    LIMIT 500
  `, logsParams);

  const leavesRes = await client.query(`
    SELECT lr.staff_id, lr.leave_type_code, lr.start_date, lr.end_date, lr.status
    FROM public.leave_requests lr
    JOIN public.staff s ON s.id = lr.staff_id
    WHERE COALESCE(lr.business_unit_id, s.business_unit_id) = $1
      AND lr.status = 'approved'
      AND lr.start_date <= $3::date AND lr.end_date >= $2::date
  `, [businessUnitId, period.from, period.to]);

  const overridesRes = await client.query(`
    SELECT o.staff_id, o.attendance_date, o.day_status, o.reason
    FROM public.staff_attendance_day_overrides o
    JOIN public.staff s ON s.id = o.staff_id
    WHERE s.business_unit_id = $1 AND o.attendance_date BETWEEN $2::date AND $3::date
  `, [businessUnitId, period.from, period.to]);

  // Day-of-week name for weekly-off exclusion on single-day snapshots
  const dayNames = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
  const dowName = dayNames[new Date(`${period.from}T00:00:00.000Z`).getUTCDay()];

  const approvedLeaveSet = new Set();
  for (const lv of leavesRes.rows) {
    if (isSingleDay && lv.start_date <= period.from && lv.end_date >= period.from) {
      approvedLeaveSet.add(String(lv.staff_id));
    }
  }
  const overrideMap = new Map();
  for (const ov of overridesRes.rows) {
    overrideMap.set(`${ov.staff_id}:${String(ov.attendance_date).slice(0, 10)}`, ov.day_status);
  }

  let presentStaff = [];
  let absentStaff = [];
  let leaveStaff = [];
  let weeklyOffStaff = [];
  let lateStaff = [];
  let missingCheckoutStaff = [];
  let incompleteRecords = [];
  let geofenceViolations = [];

  const logsByStaffToday = new Map();
  for (const row of logsRes.rows) {
    const isIncomplete = row.checkin_at != null && row.checkout_at == null;
    const missingEvidence = (row.status === 'present' && (!row.has_checkin_photo || (row.checkout_at != null && !row.has_checkout_photo)));
    if (row.is_late) lateStaff.push({ staffId: row.staff_id, name: row.staff_name, date: row.attendance_date, lateMinutes: row.late_minutes, checkinAt: row.checkin_at });
    if (isIncomplete) {
      missingCheckoutStaff.push({
        staffId: row.staff_id, name: row.staff_name, date: row.attendance_date,
        checkinAt: row.checkin_at, workingDurationStatus: 'incomplete_missing_checkout'
      });
    }
    if (isIncomplete || missingEvidence || row.verification_status === 'pending') {
      incompleteRecords.push({
        staffId: row.staff_id, name: row.staff_name, date: row.attendance_date,
        missingCheckout: isIncomplete,
        missingCheckinPhoto: !row.has_checkin_photo,
        missingCheckoutPhoto: row.checkout_at != null && !row.has_checkout_photo,
        verificationStatus: row.verification_status
      });
    }
    if (
      String(row.checkin_geofence_outcome || row.checkin_geofence_status || '').includes('outside') ||
      String(row.checkout_geofence_outcome || row.checkout_geofence_status || '').includes('outside') ||
      row.checkin_device_mismatch || row.checkout_device_mismatch
    ) {
      geofenceViolations.push({
        staffId: row.staff_id, name: row.staff_name, date: row.attendance_date,
        checkinGeofence: row.checkin_geofence_outcome || row.checkin_geofence_status,
        checkinDistanceM: row.checkin_distance_m,
        checkoutGeofence: row.checkout_geofence_outcome || row.checkout_geofence_status,
        checkoutDistanceM: row.checkout_distance_m,
        checkinDeviceMismatch: row.checkin_device_mismatch,
        checkoutDeviceMismatch: row.checkout_device_mismatch
      });
    }
    if (isSingleDay) logsByStaffToday.set(String(row.staff_id), row);
  }

  if (isSingleDay) {
    for (const s of activeStaffRes.rows) {
      const sid = String(s.id);
      const ov = overrideMap.get(`${sid}:${period.from}`);
      const log = logsByStaffToday.get(sid);
      const isWeeklyOff = ov === 'weekly_off' || (!ov && String(s.weekly_off || '').trim().toLowerCase() === dowName);
      const isOnLeave = ov === 'leave' || ov === 'approved_leave' || approvedLeaveSet.has(sid);

      if (log && ['present', 'half_day'].includes(String(log.status || '').toLowerCase())) {
        presentStaff.push({ staffId: s.id, staffCode: s.staff_code, name: s.name, checkinAt: log.checkin_at, checkoutAt: log.checkout_at, isLate: log.is_late, workedHours: log.worked_hours });
      } else if (isOnLeave || (log && String(log.status || '').toLowerCase() === 'on_leave')) {
        leaveStaff.push({ staffId: s.id, staffCode: s.staff_code, name: s.name, reason: 'approved_leave' });
      } else if (isWeeklyOff || (log && String(log.status || '').toLowerCase() === 'weekly_off')) {
        weeklyOffStaff.push({ staffId: s.id, staffCode: s.staff_code, name: s.name, weeklyOff: s.weekly_off });
      } else {
        absentStaff.push({ staffId: s.id, staffCode: s.staff_code, name: s.name, status: log?.status || 'no_checkin_recorded' });
      }
    }
  }

  const expectedToWork = isSingleDay
    ? activeStaffRes.rows.length - leaveStaff.length - weeklyOffStaff.length
    : null;

  return buildReportEnvelope({
    reportType: 'staff_attendance_report',
    reportingPeriod: period,
    summary: {
      activeStaff: activeStaffRes.rows.length,
      expectedToWorkToday: expectedToWork,
      present: isSingleDay ? presentStaff.length : logsRes.rows.filter((r) => ['present', 'half_day'].includes(String(r.status || '').toLowerCase())).length,
      absent: isSingleDay ? absentStaff.length : logsRes.rows.filter((r) => String(r.status || '').toLowerCase() === 'absent').length,
      approvedLeave: isSingleDay ? leaveStaff.length : leavesRes.rows.length,
      weeklyOff: isSingleDay ? weeklyOffStaff.length : null,
      lateCheckins: lateStaff.length,
      missingCheckouts: missingCheckoutStaff.length,
      incompleteRecords: incompleteRecords.length,
      geofenceOrDeviceFlags: geofenceViolations.length,
      totalAttendanceLogs: logsRes.rows.length
    },
    breakdowns: {
      ...(isSingleDay ? { presentStaff, absentStaff, leaveStaff, weeklyOffStaff } : {}),
      lateCheckins: lateStaff,
      missingCheckouts: missingCheckoutStaff,
      incompleteRecords,
      geofenceOrDeviceFlags: geofenceViolations
    },
    records: logsRes.rows,
    dataQuality: {
      complete: true,
      warnings: missingCheckoutStaff.length > 0
        ? [`${missingCheckoutStaff.length} attendance record(s) have check-in without checkout; final working duration is incomplete.`]
        : [],
      unavailableDomains: []
    },
    traceId
  });
}

// ── 5. Staff Performance Intelligence ─────────────────────────────────
async function staffPerformanceReport(client, { businessUnitId, args = {}, now = new Date(), traceId = null }) {
  const period = resolvePeriod({ period: args.period, from: args.from, to: args.to }, now, 'last_7_days');
  const staffId = optUuid(args.staffId, 'staffId');

  const params = [businessUnitId, period.from, period.to];
  let staffFilter = 's.business_unit_id = $1 AND s.deleted_at IS NULL AND s.is_active = TRUE';
  if (staffId) { params.push(staffId); staffFilter += ` AND s.id = $${params.length}::uuid`; }

  const res = await client.query(`
    WITH dcc_stats AS (
      SELECT
        COALESCE(dj.actual_staff_id, dj.assigned_staff_id) AS staff_id,
        COUNT(*)::int AS dcc_assigned,
        COUNT(*) FILTER (WHERE dj.status = 'completed')::int AS dcc_completed,
        COUNT(DISTINCT dj.vehicle_id) FILTER (WHERE dj.status = 'completed')::int AS dcc_unique_vehicles,
        COUNT(*) FILTER (WHERE dj.status IN ('missed', 'car_not_available'))::int AS dcc_missed,
        COUNT(*) FILTER (WHERE ${CONFIRMED_DCC_GPS_SQL})::int AS dcc_gps_violations
      FROM public.dcc_daily_jobs dj
      JOIN public.customers c ON c.id = dj.customer_id
      WHERE c.business_unit_id = $1 AND dj.job_date BETWEEN $2::date AND $3::date
      GROUP BY 1
    ),
    job_stats AS (
      SELECT
        sj.assigned_staff_id AS staff_id,
        COUNT(*)::int AS jobs_assigned,
        COUNT(*) FILTER (WHERE sj.status IN ('completed', 'verified'))::int AS jobs_completed,
        COUNT(*) FILTER (WHERE sj.status IN ('scheduled', 'assigned', 'enrolled', 'in_progress'))::int AS jobs_pending,
        COUNT(*) FILTER (WHERE sj.status IN ('failed', 'missed'))::int AS jobs_missed,
        COUNT(*) FILTER (WHERE sj.complete_gps_verified = FALSE OR sj.start_gps_verified = FALSE)::int AS job_gps_violations
      FROM public.service_jobs sj
      JOIN public.customers c ON c.id = sj.customer_id
      WHERE c.business_unit_id = $1 AND sj.deleted_at IS NULL AND sj.scheduled_date BETWEEN $2::date AND $3::date
      GROUP BY 1
    ),
    solar_stats AS (
      SELECT
        wo.assigned_staff_id AS staff_id,
        COUNT(*)::int AS solar_assigned,
        COUNT(*) FILTER (WHERE wo.work_status = 'completed')::int AS solar_completed,
        COUNT(*) FILTER (WHERE wo.work_status IN ('company_missed', 'missed'))::int AS solar_missed
      FROM public.work_occurrences wo
      WHERE wo.business_unit_id = $1 AND wo.scheduled_date BETWEEN $2::date AND $3::date
      GROUP BY 1
    ),
    att_stats AS (
      SELECT
        a.staff_id,
        COUNT(*) FILTER (WHERE a.status IN ('present', 'half_day'))::int AS days_present,
        COUNT(*) FILTER (WHERE a.is_late = TRUE)::int AS late_days,
        COUNT(*) FILTER (WHERE a.checkin_at IS NOT NULL AND a.checkout_at IS NULL)::int AS missing_checkouts,
        COALESCE(SUM(a.worked_hours), 0)::numeric AS total_worked_hours
      FROM public.staff_attendance_logs a
      WHERE a.attendance_date BETWEEN $2::date AND $3::date
      GROUP BY 1
    )
    SELECT
      s.id AS staff_id,
      s.staff_code,
      s.name AS staff_name,
      s.designation_id,
      COALESCE(ds.dcc_assigned, 0) AS dcc_assigned,
      COALESCE(ds.dcc_completed, 0) AS dcc_completed,
      COALESCE(ds.dcc_unique_vehicles, 0) AS dcc_unique_vehicles,
      COALESCE(ds.dcc_missed, 0) AS dcc_missed,
      COALESCE(js.jobs_assigned, 0) AS service_jobs_assigned,
      COALESCE(js.jobs_completed, 0) AS service_jobs_completed,
      COALESCE(js.jobs_pending, 0) AS service_jobs_pending,
      COALESCE(js.jobs_missed, 0) AS service_jobs_missed,
      COALESCE(ss.solar_assigned, 0) AS solar_assigned,
      COALESCE(ss.solar_completed, 0) AS solar_completed,
      COALESCE(ss.solar_missed, 0) AS solar_missed,
      (COALESCE(ds.dcc_completed, 0) + COALESCE(js.jobs_completed, 0) + COALESCE(ss.solar_completed, 0))::int AS total_completed_work,
      (COALESCE(ds.dcc_missed, 0) + COALESCE(js.jobs_missed, 0) + COALESCE(ss.solar_missed, 0))::int AS total_missed_work,
      (COALESCE(ds.dcc_gps_violations, 0) + COALESCE(js.job_gps_violations, 0))::int AS total_gps_violations,
      COALESCE(ats.days_present, 0) AS days_present,
      COALESCE(ats.late_days, 0) AS late_days,
      COALESCE(ats.missing_checkouts, 0) AS missing_checkouts,
      COALESCE(ats.total_worked_hours, 0)::numeric AS total_worked_hours
    FROM public.staff s
    LEFT JOIN dcc_stats ds ON ds.staff_id = s.id
    LEFT JOIN job_stats js ON js.staff_id = s.id
    LEFT JOIN solar_stats ss ON ss.staff_id = s.id
    LEFT JOIN att_stats ats ON ats.staff_id = s.id
    WHERE ${staffFilter}
    ORDER BY total_completed_work DESC, total_missed_work ASC, s.name ASC
    LIMIT 200
  `, params);

  const totals = res.rows.reduce((acc, r) => {
    acc.dccCompleted += r.dcc_completed;
    acc.serviceJobsCompleted += r.service_jobs_completed;
    acc.solarCompleted += r.solar_completed;
    acc.totalCompletedWork += r.total_completed_work;
    acc.totalMissedWork += r.total_missed_work;
    acc.totalGpsViolations += r.total_gps_violations;
    return acc;
  }, { dccCompleted: 0, serviceJobsCompleted: 0, solarCompleted: 0, totalCompletedWork: 0, totalMissedWork: 0, totalGpsViolations: 0 });

  return buildReportEnvelope({
    reportType: 'staff_performance_report',
    reportingPeriod: period,
    summary: { staffEvaluated: res.rows.length, ...totals },
    breakdowns: {
      topPerformers: res.rows.filter((r) => r.total_completed_work > 0).slice(0, 10),
      highestMissedWork: [...res.rows].filter((r) => r.total_missed_work > 0).sort((a, b) => b.total_missed_work - a.total_missed_work).slice(0, 10)
    },
    records: res.rows,
    traceId
  });
}

// ── 6. GPS, Evidence & Operational Exceptions ─────────────────────────
async function operationalExceptionsReport(client, { businessUnitId, args = {}, now = new Date(), traceId = null }) {
  const period = resolvePeriod({ period: args.period, from: args.from, to: args.to }, now, 'today');
  const bounds = istTimestampBounds(period.from, period.to);
  const policy = getEvidencePolicy();
  const severityFilter = optText(args.severity, 'severity', 30);

  // (a) Evidence integrity, duplicate hash, dHash, GPS & offline sync exceptions
  const evRes = await client.query(`
    SELECT
      ser.id, ser.job_id, ser.target_type, ser.target_id, ser.evidence_type, ser.evidence_source,
      ser.staff_id, st.name AS staff_name, st.staff_code,
      ser.customer_id, c.name AS customer_name,
      ser.vehicle_id, v.registration_no,
      ser.verification_status, ser.geofence_result, ser.gps_distance_meters,
      ser.geofence_radius_meters, ser.gps_accuracy_meters, ser.gps_lat, ser.gps_lng,
      ser.gps_captured_at, ser.client_captured_at, ser.server_received_at,
      ser.duplicate_of_evidence_id, ser.duplicate_scope, ser.fraud_flags,
      ser.is_invalidated, ser.invalidation_reason
    FROM public.service_evidence_records ser
    LEFT JOIN public.staff st ON st.id = ser.staff_id
    LEFT JOIN public.customers c ON c.id = ser.customer_id
    LEFT JOIN public.vehicles v ON v.id = ser.vehicle_id
    WHERE ser.business_unit_id = $1
      AND ser.server_received_at >= $2::timestamptz AND ser.server_received_at < $3::timestamptz
      AND (
        ser.geofence_result IN ('outside', 'out_of_range', 'outside_geofence', 'missing', 'missing_gps', 'no_reference_location', 'unknown', 'poor_accuracy', 'low_accuracy', 'stale', 'stale_gps')
        OR ser.duplicate_of_evidence_id IS NOT NULL
        OR ser.verification_status IN ('flagged', 'rejected', 'suspicious', 'needs_review', 'location_unverified', 'pending_verification', 'suspicious_evidence', 'rejected_evidence')
        OR ser.evidence_source = 'offline_live_camera'
        OR ser.is_invalidated = TRUE
        OR (jsonb_typeof(ser.fraud_flags) = 'array' AND jsonb_array_length(ser.fraud_flags) > 0)
      )
    ORDER BY ser.server_received_at DESC
    LIMIT 200
  `, [businessUnitId, bounds.startAt, bounds.endExclusiveAt]);

  // (b) Tracking & stoppage events
  const trkRes = await client.query(`
    SELECT
      ste.id, ste.staff_id, st.name AS staff_name, ste.job_id,
      ste.event_type, ste.severity, ste.title, ste.details,
      ste.distance_meters, ste.accuracy_meters, ste.duration_minutes,
      ste.is_active, ste.acknowledged_at, ste.occurred_at
    FROM public.staff_tracking_events ste
    JOIN public.staff st ON st.id = ste.staff_id
    WHERE st.business_unit_id = $1
      AND ste.event_date BETWEEN $2::date AND $3::date
    ORDER BY ste.occurred_at DESC
    LIMIT 200
  `, [businessUnitId, period.from, period.to]);

  // (c) Direct DCC GPS/photo anomalies (even if no service_evidence_records row exists)
  const dccGpsRes = await client.query(`
    SELECT
      dj.id, dj.job_date, dj.status, dj.customer_id, c.name AS customer_name,
      dj.vehicle_id, v.registration_no,
      COALESCE(dj.actual_staff_id, dj.assigned_staff_id) AS staff_id,
      st.name AS staff_name,
      dj.gps_distance_meters, dj.gps_accuracy, dj.gps_verified, dj.gps_lat, dj.gps_lng,
      (dj.photo_url IS NOT NULL) AS has_photo,
      dj.completed_at
    FROM public.dcc_daily_jobs dj
    JOIN public.customers c ON c.id = dj.customer_id
    LEFT JOIN public.vehicles v ON v.id = dj.vehicle_id
    LEFT JOIN public.staff st ON st.id = COALESCE(dj.actual_staff_id, dj.assigned_staff_id)
    WHERE c.business_unit_id = $1
      AND dj.job_date BETWEEN $2::date AND $3::date
      AND (
        dj.gps_verified = FALSE
        OR (dj.status = 'completed' AND dj.photo_url IS NULL)
        OR (dj.status = 'completed' AND (dj.gps_lat IS NULL OR dj.gps_lng IS NULL))
      )
    ORDER BY dj.job_date DESC
    LIMIT 200
  `, [businessUnitId, period.from, period.to]);

  // (d) Attendance geofence / device anomalies
  const attGpsRes = await client.query(`
    SELECT
      a.id, a.attendance_date, a.staff_id, s.name AS staff_name,
      a.checkin_geofence_outcome, a.checkin_geofence_status, a.checkin_distance_m,
      a.checkout_geofence_outcome, a.checkout_geofence_status, a.checkout_distance_m,
      a.checkin_device_mismatch, a.checkout_device_mismatch,
      a.checkout_outside_confirmed
    FROM public.staff_attendance_logs a
    JOIN public.staff s ON s.id = a.staff_id
    WHERE COALESCE(a.business_unit_id, s.business_unit_id) = $1
      AND a.attendance_date BETWEEN $2::date AND $3::date
      AND (
        COALESCE(a.checkin_geofence_outcome, a.checkin_geofence_status, '') ILIKE '%outside%'
        OR COALESCE(a.checkout_geofence_outcome, a.checkout_geofence_status, '') ILIKE '%outside%'
        OR a.checkin_device_mismatch = TRUE
        OR a.checkout_device_mismatch = TRUE
      )
    ORDER BY a.attendance_date DESC
    LIMIT 100
  `, [businessUnitId, period.from, period.to]);

  const exceptions = [];

  for (const r of evRes.rows) {
    let classification = 'suspicious_activity';
    let severity = 'medium';
    const reasons = [];
    if (r.duplicate_of_evidence_id) { classification = 'confirmed_policy_violation'; severity = 'high'; reasons.push(`Duplicate/reused evidence (${r.duplicate_scope || 'matched'})`); }
    const gps = classifyEvidenceGps(r, policy);
    if (gps) { if (!r.duplicate_of_evidence_id) { classification = gps.classification; severity = gps.severity; } reasons.push(gps.reason); }
    if (r.evidence_source === 'offline_live_camera') { if (!r.duplicate_of_evidence_id && !gps) classification = 'legitimate_operational_exception'; reasons.push('Controlled offline live-camera submission (review required)'); }
    if (r.is_invalidated) { classification = 'verified_override'; reasons.push(`Admin invalidated: ${r.invalidation_reason || 'reviewed'}`); }
    exceptions.push({
      source: 'service_evidence_records',
      id: r.id,
      targetType: r.target_type,
      targetId: r.target_id,
      staffId: r.staff_id,
      staffName: r.staff_name,
      customerId: r.customer_id,
      customerName: r.customer_name,
      vehicleRegistration: r.registration_no,
      occurredAt: r.server_received_at,
      classification,
      severity,
      reason: reasons.join('; ') || r.verification_status,
      distanceMeters: r.gps_distance_meters,
      accuracyMeters: r.gps_accuracy_meters,
      policyThresholdMeters: r.geofence_radius_meters || policy.geofenceRadiusMeters,
      verificationStatus: r.verification_status,
      duplicateOfEvidenceId: r.duplicate_of_evidence_id,
      fraudFlags: r.fraud_flags
    });
  }

  const ledgerGpsJobs = new Set(evRes.rows.filter(r => r.target_type === 'dcc_job' && r.job_id && classifyEvidenceGps(r, policy)).map(r => String(r.job_id)));
  for (const r of dccGpsRes.rows) {
    const noPhoto = !r.has_photo && r.status === 'completed';
    if (ledgerGpsJobs.has(String(r.id)) && !noPhoto) continue;
    const hasCoordinates = r.gps_lat != null && r.gps_lng != null;
    const distance = r.gps_distance_meters == null ? NaN : Number(r.gps_distance_meters);
    const outsideCandidate = r.gps_verified === false && Number.isFinite(distance) && distance > policy.geofenceRadiusMeters;
    const reason = noPhoto ? 'Completed DCC job missing photo proof' : !hasCoordinates ? 'Completed DCC job missing GPS coordinates' : !Number.isFinite(distance) ? 'GPS captured; customer reference or distance unavailable' : outsideCandidate ? `Recorded distance ${distance}m exceeds current threshold; historical GPS evidence requires review` : 'GPS verification incomplete (accuracy/freshness requires review)';
    exceptions.push({
      source: 'dcc_daily_jobs',
      id: r.id,
      targetType: 'dcc_job',
      targetId: r.id,
      staffId: r.staff_id,
      staffName: r.staff_name,
      customerId: r.customer_id,
      customerName: r.customer_name,
      vehicleRegistration: r.registration_no,
      occurredAt: r.completed_at || r.job_date,
      classification: outsideCandidate && !noPhoto ? 'suspicious_activity' : 'insufficient_evidence',
      severity: 'medium',
      reason,
      distanceMeters: r.gps_distance_meters,
      accuracyMeters: r.gps_accuracy,
      policyThresholdMeters: policy.geofenceRadiusMeters
    });
  }

  for (const r of attGpsRes.rows) {
    const dev = r.checkin_device_mismatch || r.checkout_device_mismatch;
    exceptions.push({
      source: 'staff_attendance_logs',
      id: r.id,
      targetType: 'attendance',
      targetId: String(r.id),
      staffId: r.staff_id,
      staffName: r.staff_name,
      occurredAt: r.attendance_date,
      classification: r.checkout_outside_confirmed ? 'verified_override' : (dev ? 'suspicious_activity' : 'confirmed_policy_violation'),
      severity: dev ? 'high' : 'medium',
      reason: [
        String(r.checkin_geofence_outcome || r.checkin_geofence_status || '').includes('outside') ? `Check-in outside geofence (${r.checkin_distance_m ?? 'unknown'}m)` : null,
        String(r.checkout_geofence_outcome || r.checkout_geofence_status || '').includes('outside') ? `Check-out outside geofence (${r.checkout_distance_m ?? 'unknown'}m)` : null,
        dev ? 'Attendance device mismatch detected' : null
      ].filter(Boolean).join('; ')
    });
  }

  for (const r of trkRes.rows) {
    exceptions.push({
      source: 'staff_tracking_events',
      id: r.id,
      targetType: 'tracking_event',
      targetId: r.job_id || r.id,
      staffId: r.staff_id,
      staffName: r.staff_name,
      occurredAt: r.occurred_at,
      classification: 'suspicious_activity',
      severity: r.severity || 'medium',
      reason: `${r.event_type}: ${r.title || r.details || ''}`,
      distanceMeters: r.distance_meters,
      accuracyMeters: r.accuracy_meters
    });
  }

  const filtered = severityFilter
    ? exceptions.filter((e) => String(e.severity || '').toLowerCase() === severityFilter.toLowerCase())
    : exceptions;

  const byClassification = {};
  const bySeverity = {};
  for (const e of filtered) {
    byClassification[e.classification] = (byClassification[e.classification] || 0) + 1;
    bySeverity[e.severity] = (bySeverity[e.severity] || 0) + 1;
  }

  return buildReportEnvelope({
    reportType: 'operational_exceptions',
    reportingPeriod: period,
    summary: {
      totalExceptions: filtered.length,
      evidenceExceptions: evRes.rows.length,
      dccGpsOrPhotoExceptions: dccGpsRes.rows.length,
      attendanceGeofenceOrDeviceFlags: attGpsRes.rows.length,
      trackingEvents: trkRes.rows.length,
      policy: {
        geofenceRadiusMeters: policy.geofenceRadiusMeters,
        maxGpsAccuracyAcceptedMeters: policy.maxGpsAccuracyAcceptedMeters,
        maxLocationAgeSeconds: policy.maxLocationAgeSeconds,
        nearDuplicateHammingThreshold: policy.nearDuplicateHammingThreshold,
        maxOfflineSyncDelayHours: policy.maxOfflineSyncDelayHours
      },
      guidance: 'Anomalies represent policy signals for human review — never an automated accusation of fraud.'
    },
    breakdowns: { byClassification, bySeverity },
    exceptions: filtered,
    records: filtered,
    traceId
  });
}

// ── 7. Financial & Payment Intelligence ───────────────────────────────
async function financialSummaryReport(client, { businessUnitId, args = {}, now = new Date(), traceId = null }) {
  const period = resolvePeriod({ period: args.period, from: args.from, to: args.to }, now, 'today');
  const customerId = optUuid(args.customerId, 'customerId');

  const pParams = [businessUnitId, period.from, period.to];
  let pWhere = `vp.business_unit_id = $1 AND vp.effective_payment_date BETWEEN $2::date AND $3::date`;
  if (customerId) { pParams.push(customerId); pWhere += ` AND vp.customer_id = $${pParams.length}::uuid`; }

  const paymentsRes = await client.query(`
    SELECT
      COUNT(*)::int AS total_payment_records,
      COALESCE(SUM(vp.amount), 0)::numeric AS gross_recorded_amount,
      COALESCE(SUM(vp.amount) FILTER (WHERE vp.verification_status = 'confirmed'), 0)::numeric AS verified_collected_amount,
      COUNT(*) FILTER (WHERE vp.verification_status = 'confirmed')::int AS verified_count,
      COALESCE(SUM(vp.amount) FILTER (WHERE vp.verification_status = 'pending_verification'), 0)::numeric AS pending_verification_amount,
      COUNT(*) FILTER (WHERE vp.verification_status = 'pending_verification')::int AS pending_verification_count,
      COALESCE(SUM(vp.amount) FILTER (WHERE vp.verification_status = 'rejected'), 0)::numeric AS rejected_amount,
      COALESCE(SUM(vp.amount) FILTER (WHERE vp.verification_status = 'reversed'), 0)::numeric AS reversed_amount,
      COALESCE(SUM(vp.allocated_amount) FILTER (WHERE vp.verification_status = 'confirmed'), 0)::numeric AS allocated_amount,
      COALESCE(SUM(vp.unallocated_balance) FILTER (WHERE vp.verification_status = 'confirmed'), 0)::numeric AS unallocated_amount,
      COALESCE(SUM(vp.refunded_amount), 0)::numeric AS refunded_from_payments
    FROM public.v_payments_effective vp
    WHERE ${pWhere}
  `, pParams);

  const byModeRes = await client.query(`
    SELECT
      vp.payment_mode,
      vp.verification_status,
      COUNT(*)::int AS count,
      COALESCE(SUM(vp.amount), 0)::numeric AS total_amount
    FROM public.v_payments_effective vp
    WHERE ${pWhere}
    GROUP BY 1, 2
    ORDER BY total_amount DESC
  `, pParams);

  const invParams = [businessUnitId, period.from, period.to];
  let invWhere = `bd.business_unit_id = $1 AND bd.doc_type IN ('tax_invoice', 'standard_service_bill') AND bd.issue_date BETWEEN $2::date AND $3::date`;
  if (customerId) { invParams.push(customerId); invWhere += ` AND bd.customer_id = $${invParams.length}::uuid`; }

  const invoicedRes = await client.query(`
    SELECT
      COUNT(*) FILTER (WHERE bd.document_status = 'issued')::int AS issued_invoice_count,
      COALESCE(SUM(bd.total_amount) FILTER (WHERE bd.document_status = 'issued'), 0)::numeric AS invoiced_amount,
      COALESCE(SUM(bd.discount_amount) FILTER (WHERE bd.document_status = 'issued'), 0)::numeric AS discount_amount,
      COALESCE(SUM(bd.allocated_amount) FILTER (WHERE bd.document_status = 'issued'), 0)::numeric AS invoice_allocated_amount,
      COALESCE(SUM(bd.credited_amount) FILTER (WHERE bd.document_status = 'issued'), 0)::numeric AS invoice_credited_amount,
      COALESCE(SUM(bd.written_off_amount) FILTER (WHERE bd.document_status = 'issued'), 0)::numeric AS invoice_written_off_amount,
      COUNT(*) FILTER (WHERE bd.document_status = 'cancelled')::int AS cancelled_invoice_count
    FROM public.billing_documents bd
    WHERE ${invWhere}
  `, invParams);

  const creditsRes = await client.query(`
    SELECT
      COALESCE(SUM(bd.total_amount), 0)::numeric AS credit_notes_issued,
      COUNT(*)::int AS credit_note_count
    FROM public.billing_documents bd
    WHERE bd.business_unit_id = $1 AND bd.doc_type = 'credit_note' AND bd.document_status = 'issued'
      AND bd.issue_date BETWEEN $2::date AND $3::date
      ${customerId ? 'AND bd.customer_id = $4::uuid' : ''}
  `, invParams);

  const refundsRes = await client.query(`
    SELECT
      COALESCE(SUM(rf.amount) FILTER (WHERE rf.status = 'completed'), 0)::numeric AS refunds_completed,
      COALESCE(SUM(rf.amount) FILTER (WHERE rf.status IN ('requested', 'approved', 'processing')), 0)::numeric AS refunds_pending,
      COUNT(*)::int AS refund_count
    FROM public.refund_requests rf
    WHERE rf.business_unit_id = $1
      AND (rf.created_at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN $2::date AND $3::date
      ${customerId ? 'AND rf.customer_id = $4::uuid' : ''}
  `, invParams);

  const today = istDate(now);
  const openDuesRes = await client.query(`
    SELECT
      COUNT(*)::int AS open_invoice_count,
      COALESCE(SUM(bd.outstanding_balance), 0)::numeric AS total_outstanding_invoices,
      COALESCE(SUM(bd.outstanding_balance) FILTER (WHERE bd.due_date < $2::date), 0)::numeric AS overdue_amount,
      COUNT(*) FILTER (WHERE bd.due_date < $2::date)::int AS overdue_invoice_count,
      COALESCE(SUM(bd.outstanding_balance) FILTER (WHERE bd.due_date = $2::date), 0)::numeric AS due_today_amount
    FROM public.billing_documents bd
    WHERE bd.business_unit_id = $1
      AND bd.doc_type IN ('tax_invoice', 'standard_service_bill', 'bill_of_supply', 'debit_note')
      AND bd.document_status = 'issued'
      AND bd.outstanding_balance > 0
      ${customerId ? 'AND bd.customer_id = $3::uuid' : ''}
  `, customerId ? [businessUnitId, today, customerId] : [businessUnitId, today]);

  const advOpenRes = await client.query(`
    SELECT
      COUNT(*)::int AS advance_doc_count,
      COALESCE(SUM(bd.outstanding_balance), 0)::numeric AS advance_pending_total,
      COALESCE(SUM(bd.outstanding_balance) FILTER (WHERE bd.due_date > $2::date), 0)::numeric AS advance_upcoming_total,
      COALESCE(SUM(bd.outstanding_balance) FILTER (WHERE bd.due_date = $2::date), 0)::numeric AS advance_due_today_total,
      COALESCE(SUM(bd.outstanding_balance) FILTER (WHERE bd.due_date < $2::date), 0)::numeric AS advance_overdue_total
    FROM public.billing_documents bd
    WHERE bd.business_unit_id = $1
      AND bd.doc_type = 'advance_receipt'
      AND bd.document_status = 'issued'
      AND bd.outstanding_balance > 0
      ${customerId ? 'AND bd.customer_id = $3::uuid' : ''}
  `, customerId ? [businessUnitId, today, customerId] : [businessUnitId, today]);

  const p = paymentsRes.rows[0] || {};
  const inv = invoicedRes.rows[0] || {};
  const cr = creditsRes.rows[0] || {};
  const rf = refundsRes.rows[0] || {};
  const dues = openDuesRes.rows[0] || {};
  const advDues = advOpenRes.rows[0] || {};

  return buildReportEnvelope({
    reportType: 'financial_summary',
    reportingPeriod: period,
    summary: {
      invoicedAmount: roundMoney(inv.invoiced_amount),
      issuedInvoiceCount: inv.issued_invoice_count ?? 0,
      discountAmount: roundMoney(inv.discount_amount),
      cancelledInvoiceCount: inv.cancelled_invoice_count ?? 0,
      verifiedCollectedAmount: roundMoney(p.verified_collected_amount),
      verifiedPaymentCount: p.verified_count ?? 0,
      pendingVerificationAmount: roundMoney(p.pending_verification_amount),
      pendingVerificationCount: p.pending_verification_count ?? 0,
      rejectedPaymentAmount: roundMoney(p.rejected_amount),
      reversedPaymentAmount: roundMoney(p.reversed_amount),
      allocatedAmount: roundMoney(p.allocated_amount),
      unallocatedAdvanceAmount: roundMoney(p.unallocated_amount),
      creditNotesIssuedAmount: roundMoney(cr.credit_notes_issued),
      refundsCompletedAmount: roundMoney(rf.refunds_completed),
      refundsPendingAmount: roundMoney(rf.refunds_pending),
      currentOpenInvoiceBalance: roundMoney(dues.total_outstanding_invoices),
      currentOverdueInvoiceBalance: roundMoney(dues.overdue_amount),
      currentDueTodayBalance: roundMoney(dues.due_today_amount),
      openInvoiceCount: dues.open_invoice_count ?? 0,
      overdueInvoiceCount: dues.overdue_invoice_count ?? 0,
      advanceRenewalPendingTotal: roundMoney(advDues.advance_pending_total),
      advanceRenewalPendingCount: advDues.advance_doc_count ?? 0,
      advanceRenewalUpcomingTotal: roundMoney(advDues.advance_upcoming_total),
      advanceRenewalDueTodayTotal: roundMoney(advDues.advance_due_today_total),
      advanceRenewalOverdueTotal: roundMoney(advDues.advance_overdue_total),
      definitions: {
        verifiedCollectedAmount: 'Sum of payments in v_payments_effective with verification_status = confirmed in the IST effective_payment_date window.',
        pendingVerificationAmount: 'Manually recorded payments awaiting independent verification — excluded from verifiedCollectedAmount.',
        currentOpenInvoiceBalance: 'Point-in-time outstanding balance across issued receivable invoices/bills (tax_invoice, standard_service_bill, bill_of_supply, debit_note).',
        advanceRenewalPendingTotal: 'Issued non-GST advance renewal documents (advance_receipt) with open balance; reported separately from posted AR invoices.'
      }
    },
    breakdowns: {
      byPaymentModeAndStatus: byModeRes.rows.map((r) => ({ ...r, total_amount: roundMoney(r.total_amount) }))
    },
    traceId
  });
}

// ── 8. Outstanding Payments, Overdue & Unverified Queue ───────────────
async function outstandingPaymentsReport(client, { businessUnitId, args = {}, now = new Date(), traceId = null }) {
  const today = istDate(now);
  const paging = clampPaging(args);
  const filter = optText(args.filter, 'filter', 40) || 'all'; // all | overdue | due_today | upcoming | unverified

  const openInvoices = await client.query(`
    SELECT
      bd.id AS invoice_id,
      bd.document_number,
      bd.doc_type,
      bd.customer_id,
      c.customer_code,
      c.name AS customer_name,
      c.phone AS customer_phone,
      bd.booking_id,
      bd.contract_id,
      bd.issue_date,
      bd.due_date,
      bd.total_amount,
      bd.allocated_amount,
      bd.credited_amount,
      bd.outstanding_balance,
      bd.settlement_status,
      CASE
        WHEN bd.due_date < $2::date THEN 'overdue'
        WHEN bd.due_date = $2::date THEN 'due_today'
        ELSE 'upcoming'
      END AS aging_bucket,
      CASE
        WHEN bd.due_date < $2::date THEN ($2::date - bd.due_date)::int
        ELSE 0
      END AS days_overdue
    FROM public.billing_documents bd
    JOIN public.customers c ON c.id = bd.customer_id
    WHERE bd.business_unit_id = $1
      AND bd.doc_type IN ('tax_invoice', 'standard_service_bill', 'bill_of_supply', 'debit_note')
      AND bd.document_status = 'issued'
      AND bd.outstanding_balance > 0
      ${filter === 'overdue' ? 'AND bd.due_date < $2::date' : ''}
      ${filter === 'due_today' ? 'AND bd.due_date = $2::date' : ''}
      ${filter === 'upcoming' ? 'AND bd.due_date > $2::date' : ''}
    ORDER BY bd.due_date ASC NULLS LAST, bd.outstanding_balance DESC
    LIMIT $3 OFFSET $4
  `, [businessUnitId, today, paging.limit, paging.offset]);

  const unverifiedPayments = await client.query(`
    SELECT
      vp.id AS payment_id,
      vp.receipt_number,
      vp.customer_id,
      vp.customer_name,
      vp.amount,
      vp.payment_mode,
      vp.effective_payment_date,
      vp.reference_no,
      vp.effective_receiving_account_name,
      vp.verification_status,
      vp.recorded_at
    FROM public.v_payments_effective vp
    WHERE vp.business_unit_id = $1
      AND vp.verification_status = 'pending_verification'
    ORDER BY vp.recorded_at ASC
    LIMIT 100
  `, [businessUnitId]);

  const totalsRes = await client.query(`
    SELECT
      COUNT(*)::int AS open_invoices,
      COALESCE(SUM(bd.outstanding_balance), 0)::numeric AS total_outstanding,
      COALESCE(SUM(bd.outstanding_balance) FILTER (WHERE bd.due_date < $2::date), 0)::numeric AS overdue_total,
      COUNT(*) FILTER (WHERE bd.due_date < $2::date)::int AS overdue_count,
      COALESCE(SUM(bd.outstanding_balance) FILTER (WHERE bd.due_date = $2::date), 0)::numeric AS due_today_total,
      COALESCE(SUM(bd.outstanding_balance) FILTER (WHERE bd.due_date > $2::date), 0)::numeric AS upcoming_total
    FROM public.billing_documents bd
    WHERE bd.business_unit_id = $1
      AND bd.doc_type IN ('tax_invoice', 'standard_service_bill', 'bill_of_supply', 'debit_note')
      AND bd.document_status = 'issued'
      AND bd.outstanding_balance > 0
  `, [businessUnitId, today]);

  const advanceTotalsRes = await client.query(`
    SELECT
      COUNT(*)::int AS advance_doc_count,
      COALESCE(SUM(bd.outstanding_balance), 0)::numeric AS advance_pending_total,
      COALESCE(SUM(bd.outstanding_balance) FILTER (WHERE bd.due_date > $2::date), 0)::numeric AS advance_upcoming_total,
      COALESCE(SUM(bd.outstanding_balance) FILTER (WHERE bd.due_date = $2::date), 0)::numeric AS advance_due_today_total,
      COALESCE(SUM(bd.outstanding_balance) FILTER (WHERE bd.due_date < $2::date), 0)::numeric AS advance_overdue_total
    FROM public.billing_documents bd
    WHERE bd.business_unit_id = $1
      AND bd.doc_type = 'advance_receipt'
      AND bd.document_status = 'issued'
      AND bd.outstanding_balance > 0
  `, [businessUnitId, today]);

  const t = totalsRes.rows[0] || {};
  const at = advanceTotalsRes.rows[0] || {};
  return buildReportEnvelope({
    reportType: 'outstanding_payments',
    reportingPeriod: { period: 'as_of', from: today, to: today, timezone: BUSINESS_TIMEZONE },
    summary: {
      totalOutstanding: roundMoney(t.total_outstanding),
      openInvoicesCount: t.open_invoices ?? 0,
      overdueTotal: roundMoney(t.overdue_total),
      overdueInvoicesCount: t.overdue_count ?? 0,
      dueTodayTotal: roundMoney(t.due_today_total),
      upcomingTotal: roundMoney(t.upcoming_total),
      advanceRenewalPendingTotal: roundMoney(at.advance_pending_total),
      advanceRenewalPendingCount: at.advance_doc_count ?? 0,
      advanceRenewalUpcomingTotal: roundMoney(at.advance_upcoming_total),
      advanceRenewalDueTodayTotal: roundMoney(at.advance_due_today_total),
      advanceRenewalOverdueTotal: roundMoney(at.advance_overdue_total),
      awaitingVerificationCount: unverifiedPayments.rows.length,
      awaitingVerificationAmount: roundMoney(unverifiedPayments.rows.reduce((s, r) => s + toFiniteNumber(r.amount), 0))
    },
    breakdowns: {
      awaitingVerificationPayments: unverifiedPayments.rows
    },
    records: filter === 'unverified' ? unverifiedPayments.rows : openInvoices.rows,
    traceId
  });
}

// ── 9. Safe Customer Search ───────────────────────────────────────────
async function customerSearchReport(client, { businessUnitId, args = {}, traceId = null }) {
  const q = optText(args.query || args.search || args.name || args.phone || args.vehicleRegistration || args.customerCode, 'query', 120);
  const bookingId = optUuid(args.bookingId, 'bookingId');
  const customerId = optUuid(args.customerId, 'customerId');
  const includeLeads = args.includeLeads === true;
  if (!q && !bookingId && !customerId) {
    throw reportError('Provide at least one search criterion: query, name, phone, customerCode, vehicleRegistration, bookingId, or customerId');
  }

  const params = [businessUnitId];
  const where = ['c.business_unit_id = $1', 'c.deleted_at IS NULL'];
  if (!includeLeads) where.push('COALESCE(c.is_lead, FALSE) = FALSE');
  if (customerId) { params.push(customerId); where.push(`c.id = $${params.length}::uuid`); }
  if (bookingId) { params.push(bookingId); where.push(`EXISTS (SELECT 1 FROM public.bookings b WHERE b.id = $${params.length}::uuid AND b.customer_id = c.id)`); }
  if (q) {
    params.push(q);
    const p = `$${params.length}`;
    where.push(`(
      strpos(lower(COALESCE(c.name, '')), lower(${p})) > 0
      OR strpos(lower(COALESCE(c.customer_code, '')), lower(${p})) > 0
      OR strpos(regexp_replace(COALESCE(c.phone, ''), '[^0-9]', '', 'g'), regexp_replace(${p}, '[^0-9]', '', 'g')) > 0 AND length(regexp_replace(${p}, '[^0-9]', '', 'g')) >= 4
      OR EXISTS (SELECT 1 FROM public.vehicles v WHERE v.customer_id = c.id AND v.deleted_at IS NULL AND strpos(upper(COALESCE(v.registration_no, '')), upper(${p})) > 0)
    )`);
  }

  const res = await client.query(`
    SELECT
      c.id, c.customer_code, c.name, c.phone, c.is_lead, c.is_active, c.lead_stage,
      ct.name AS city_name,
      (SELECT COUNT(*)::int FROM public.vehicles v WHERE v.customer_id = c.id AND v.deleted_at IS NULL) AS vehicle_count,
      (SELECT array_agg(v.registration_no) FROM public.vehicles v WHERE v.customer_id = c.id AND v.deleted_at IS NULL) AS vehicle_registrations
    FROM public.customers c
    LEFT JOIN public.cities ct ON ct.id = c.city_id
    WHERE ${where.join(' AND ')}
    ORDER BY c.is_active DESC, c.name ASC
    LIMIT 25
  `, params);

  return buildReportEnvelope({
    reportType: 'customer_search',
    summary: {
      matchesFound: res.rows.length,
      ambiguous: res.rows.length > 1,
      guidance: res.rows.length > 1 ? 'Multiple matches found — confirm the exact customer_id or customer_code before retrieving Customer 360.' : null
    },
    records: res.rows,
    traceId
  });
}

// ── 10. Comprehensive Customer 360 ────────────────────────────────────
async function customer360Report(client, { businessUnitId, args = {}, now = new Date(), traceId = null }) {
  let customerId = optUuid(args.customerId, 'customerId');
  if (!customerId && (args.query || args.vehicleRegistration || args.phone || args.customerCode || args.bookingId)) {
    const found = await customerSearchReport(client, { businessUnitId, args, traceId });
    if (found.records.length === 0) {
      return buildReportEnvelope({
        reportType: 'customer_360',
        summary: { found: false, matches: 0 },
        dataQuality: { complete: true, warnings: ['No matching customer found in the authorized business unit.'], unavailableDomains: [] },
        traceId
      });
    }
    if (found.records.length > 1) {
      return buildReportEnvelope({
        reportType: 'customer_360',
        summary: { found: false, ambiguous: true, matches: found.records.length },
        records: found.records,
        dataQuality: { complete: false, warnings: ['Multiple customers matched. Specify the exact customerId to retrieve full Customer 360.'], unavailableDomains: [] },
        traceId
      });
    }
    customerId = found.records[0].id;
  }
  if (!customerId) throw reportError('customerId (or unique customerCode/phone/vehicleRegistration/bookingId) is required');

  const custRes = await client.query(`
    SELECT
      c.id, c.customer_code, c.name, c.name_hi, c.phone, c.alt_phone, c.email,
      c.is_active, c.is_lead, c.lead_stage, c.lead_source, c.interested_service,
      c.notes, c.created_at, c.converted_from_lead_at,
      ct.name AS city_name, zn.name AS zone_name
    FROM public.customers c
    LEFT JOIN public.cities ct ON ct.id = c.city_id
    LEFT JOIN public.zones zn ON zn.id = c.zone_id
    WHERE c.business_unit_id = $1 AND c.id = $2::uuid AND c.deleted_at IS NULL
  `, [businessUnitId, customerId]);
  if (custRes.rows.length === 0) {
    return buildReportEnvelope({
      reportType: 'customer_360',
      summary: { found: false },
      dataQuality: { complete: true, warnings: ['Customer not found in the authorized business unit.'], unavailableDomains: [] },
      traceId
    });
  }

  const addresses = await client.query(`SELECT id, label, location_name, address_type, address_text, locality, building_society, landmark, city_name, state_name, latitude, longitude, parking_details, is_primary, is_active FROM public.service_locations WHERE customer_id = $1::uuid AND deleted_at IS NULL ORDER BY is_primary DESC, created_at ASC LIMIT 20`, [customerId]);
  const vehicles = await client.query(`SELECT id, registration_no, car_make, car_model, brand_or_model, car_color, vehicle_type, seater_type, is_active FROM public.vehicles WHERE customer_id = $1::uuid AND deleted_at IS NULL ORDER BY is_active DESC, created_at DESC LIMIT 30`, [customerId]);
  const solarSites = await client.query(`SELECT id, site_label, panel_count, kw_load, is_active FROM public.solar_installations WHERE customer_id = $1::uuid AND deleted_at IS NULL LIMIT 20`, [customerId]);
  const contracts = await client.query(`SELECT ct.id, ct.contract_number, ct.contract_type, ct.status, ct.start_date, ct.end_date, ct.service_frequency, ct.panel_count_snapshot, st.name AS assigned_staff_name FROM public.contracts ct LEFT JOIN public.staff st ON st.id = ct.assigned_staff_id WHERE ct.customer_id = $1::uuid AND ct.business_unit_id = $2::uuid ORDER BY ct.start_date DESC LIMIT 30`, [customerId, businessUnitId]);
  const bookings = await client.query(`SELECT b.id, b.status, b.booking_status, b.payment_status, b.start_date, b.end_date, b.total_amount, b.paid_amount, b.due_amount, b.total_count, b.remaining_count, s.name AS service_name, pk.name AS package_name FROM public.bookings b LEFT JOIN public.services s ON s.id = b.service_id LEFT JOIN public.packages pk ON pk.id = b.package_id WHERE b.customer_id = $1::uuid AND b.business_unit_id = $2::uuid ORDER BY b.created_at DESC LIMIT 30`, [customerId, businessUnitId]);
  const entitlements = await client.query(`SELECT id, entitlement_kind, status, purchased_qty, reserved_qty, consumed_qty, expired_qty, remaining_qty, valid_from, valid_to FROM public.entitlement_accounts WHERE customer_id = $1::uuid AND business_unit_id = $2::uuid ORDER BY valid_to DESC NULLS LAST LIMIT 30`, [customerId, businessUnitId]);
  const dccHistory = await client.query(`SELECT dj.id, dj.job_date, dj.status, dj.completed_at, v.registration_no, COALESCE(sx.name, sa.name) AS staff_name, dj.gps_verified, dj.gps_distance_meters, (dj.photo_url IS NOT NULL) AS has_photo FROM public.dcc_daily_jobs dj LEFT JOIN public.vehicles v ON v.id = dj.vehicle_id LEFT JOIN public.staff sa ON sa.id = dj.assigned_staff_id LEFT JOIN public.staff sx ON sx.id = dj.actual_staff_id WHERE dj.customer_id = $1::uuid ORDER BY dj.job_date DESC LIMIT 60`, [customerId]);
  const serviceHistory = await client.query(`SELECT sj.id, sj.scheduled_date, sj.status, COALESCE(sj.service_category, sj.service_category_id, sj.service_type) AS service_category, sj.service_name_snapshot, sj.completed_at, st.name AS staff_name, sj.service_price, sj.payment_status FROM public.service_jobs sj LEFT JOIN public.staff st ON st.id = sj.assigned_staff_id WHERE sj.customer_id = $1::uuid AND sj.deleted_at IS NULL ORDER BY sj.scheduled_date DESC LIMIT 40`, [customerId]);
  const payments = await client.query(`SELECT id, receipt_number, effective_payment_date, amount, payment_mode, verification_status, allocated_amount, unallocated_balance, refunded_amount, reference_no FROM public.v_payments_effective WHERE customer_id = $1::uuid AND business_unit_id = $2::uuid ORDER BY effective_payment_date DESC, recorded_at DESC LIMIT 40`, [customerId, businessUnitId]);
  const invoices = await client.query(`SELECT id, document_number, doc_type, document_status, settlement_status, issue_date, due_date, total_amount, discount_amount, allocated_amount, credited_amount, outstanding_balance FROM public.billing_documents WHERE customer_id = $1::uuid AND business_unit_id = $2::uuid ORDER BY issue_date DESC LIMIT 40`, [customerId, businessUnitId]);
  const credits = await client.query(`SELECT id, excess_credit_generated, credit_applied_to_other_docs, credit_refunded_amount, remaining_unapplied_credit FROM public.customer_credit_balances WHERE customer_id = $1::uuid AND business_unit_id = $2::uuid`, [customerId, businessUnitId]);
  const refunds = await client.query(`SELECT id, refund_number, amount, status, refund_mode, reason, created_at FROM public.refund_requests WHERE customer_id = $1::uuid AND business_unit_id = $2::uuid ORDER BY created_at DESC LIMIT 20`, [customerId, businessUnitId]);
  const exceptions = await client.query(`SELECT id, target_type, evidence_type, verification_status, geofence_result, gps_distance_meters, duplicate_of_evidence_id, server_received_at FROM public.service_evidence_records WHERE customer_id = $1::uuid AND business_unit_id = $2::uuid AND (geofence_result IN ('outside','out_of_range') OR duplicate_of_evidence_id IS NOT NULL OR verification_status IN ('flagged','rejected')) ORDER BY server_received_at DESC LIMIT 20`, [customerId, businessUnitId]);

  const todayIst = istDate(now);
  const totalPaidVerified = roundMoney(payments.rows.filter((p) => p.verification_status === 'confirmed').reduce((s, p) => s + toFiniteNumber(p.amount), 0));
  const totalOutstandingInvoices = roundMoney(invoices.rows.filter((i) => ['tax_invoice', 'standard_service_bill', 'bill_of_supply', 'debit_note'].includes(i.doc_type) && i.document_status === 'issued').reduce((s, i) => s + toFiniteNumber(i.outstanding_balance), 0));
  const openAdvanceDocs = invoices.rows.filter((i) => i.doc_type === 'advance_receipt' && i.document_status === 'issued' && toFiniteNumber(i.outstanding_balance) > 0);
  const advanceRenewalPendingTotal = roundMoney(openAdvanceDocs.reduce((s, i) => s + toFiniteNumber(i.outstanding_balance), 0));
  const advanceRenewalUpcomingTotal = roundMoney(openAdvanceDocs.filter((i) => i.due_date && String(i.due_date).slice(0, 10) > todayIst).reduce((s, i) => s + toFiniteNumber(i.outstanding_balance), 0));
  const advanceRenewalOverdueTotal = roundMoney(openAdvanceDocs.filter((i) => i.due_date && String(i.due_date).slice(0, 10) < todayIst).reduce((s, i) => s + toFiniteNumber(i.outstanding_balance), 0));
  const availableCredit = roundMoney(credits.rows.reduce((s, c) => s + toFiniteNumber(c.remaining_unapplied_credit), 0));

  return buildReportEnvelope({
    reportType: 'customer_360',
    summary: {
      found: true,
      customer: custRes.rows[0],
      vehicleCount: vehicles.rows.length,
      solarSiteCount: solarSites.rows.length,
      activeContracts: contracts.rows.filter((c) => c.status === 'active').length,
      upcomingRenewalContracts: contracts.rows.filter((c) => c.status === 'renewal_pending').length,
      activeEntitlements: entitlements.rows.filter((e) => e.status === 'active').length,
      totalPaidVerified,
      totalOutstandingInvoices,
      advanceRenewalPendingTotal,
      advanceRenewalPendingCount: openAdvanceDocs.length,
      advanceRenewalUpcomingTotal,
      advanceRenewalOverdueTotal,
      availableCredit,
      recentDccCycles: dccHistory.rows.length,
      recentServiceJobs: serviceHistory.rows.length,
      recentExceptions: exceptions.rows.length,
      financialClassificationNote: openAdvanceDocs.length > 0
        ? 'Open advance_receipt renewal documents are tracked separately from posted AR invoices (totalOutstandingInvoices) because settlement_status is not_applicable on advance_receipt documents.'
        : null
    },
    breakdowns: {
      addresses: addresses.rows,
      vehicles: vehicles.rows,
      solarInstallations: solarSites.rows,
      contracts: contracts.rows,
      bookings: bookings.rows,
      entitlements: entitlements.rows,
      dccHistory: dccHistory.rows,
      serviceJobHistory: serviceHistory.rows,
      payments: payments.rows,
      invoices: invoices.rows,
      credits: credits.rows,
      refunds: refunds.rows
    },
    exceptions: exceptions.rows,
    records: [custRes.rows[0]],
    traceId
  });
}

// ── 11. CRM, Leads, Acquisition & Renewals ────────────────────────────
async function crmReport(client, { businessUnitId, args = {}, now = new Date(), traceId = null }) {
  const period = resolvePeriod({ period: args.period, from: args.from, to: args.to }, now, 'this_month');
  const bounds = istTimestampBounds(period.from, period.to);
  const today = istDate(now);
  const renewalDays = Math.max(1, Math.min(365, Number(args.renewalDays || 30) || 30));
  const renewalEnd = addDaysIst(today, renewalDays);

  const leadsInPeriod = await client.query(`
      SELECT
        COUNT(*)::int AS new_leads,
        COUNT(*) FILTER (WHERE quotation_discussed = TRUE)::int AS quoted_leads,
        COALESCE(SUM(quoted_amount) FILTER (WHERE quotation_discussed = TRUE), 0)::numeric AS total_quoted_value
      FROM public.customers
      WHERE business_unit_id = $1 AND deleted_at IS NULL AND is_lead = TRUE
        AND created_at >= $2::timestamptz AND created_at < $3::timestamptz
    `, [businessUnitId, bounds.startAt, bounds.endExclusiveAt]);
  const leadsPipelineAll = await client.query(`
      SELECT
        COALESCE(lead_stage, 'unspecified') AS lead_stage,
        COALESCE(lead_source, 'unspecified') AS lead_source,
        COUNT(*)::int AS count
      FROM public.customers
      WHERE business_unit_id = $1 AND deleted_at IS NULL AND is_lead = TRUE
      GROUP BY 1, 2
      ORDER BY 3 DESC
    `, [businessUnitId]);
  const newCustomers = await client.query(`
      SELECT
        COUNT(*)::int AS new_customers,
        COUNT(*) FILTER (WHERE converted_from_lead_at IS NOT NULL)::int AS converted_from_lead
      FROM public.customers
      WHERE business_unit_id = $1 AND deleted_at IS NULL AND COALESCE(is_lead, FALSE) = FALSE
        AND created_at >= $2::timestamptz AND created_at < $3::timestamptz
    `, [businessUnitId, bounds.startAt, bounds.endExclusiveAt]);
  const enquiries = await client.query(`
      SELECT COUNT(*)::int AS enquiry_count
      FROM public.public_enquiry_submissions pe
      LEFT JOIN public.customers c ON c.id = pe.customer_id
      WHERE (c.business_unit_id = $1 OR pe.customer_id IS NULL)
        AND pe.created_at >= $2::timestamptz AND pe.created_at < $3::timestamptz
    `, [businessUnitId, bounds.startAt, bounds.endExclusiveAt]);
  const expiringContracts = await client.query(`
      SELECT ct.id, ct.contract_number, ct.contract_type, ct.status, ct.end_date, c.customer_code, c.name AS customer_name
      FROM public.contracts ct
      JOIN public.customers c ON c.id = ct.customer_id
      WHERE ct.business_unit_id = $1 AND ct.status IN ('active', 'renewal_pending')
        AND ct.end_date BETWEEN $2::date AND $3::date
      ORDER BY ct.end_date ASC
      LIMIT 100
    `, [businessUnitId, today, renewalEnd]);

  const byStage = {};
  const bySource = {};
  for (const r of leadsPipelineAll.rows) {
    byStage[r.lead_stage] = (byStage[r.lead_stage] || 0) + r.count;
    bySource[r.lead_source] = (bySource[r.lead_source] || 0) + r.count;
  }

  return buildReportEnvelope({
    reportType: 'crm_report',
    reportingPeriod: period,
    summary: {
      newLeadsInPeriod: leadsInPeriod.rows[0]?.new_leads ?? 0,
      quotedLeadsInPeriod: leadsInPeriod.rows[0]?.quoted_leads ?? 0,
      totalQuotedValue: roundMoney(leadsInPeriod.rows[0]?.total_quoted_value),
      newCustomersInPeriod: newCustomers.rows[0]?.new_customers ?? 0,
      convertedFromLeadInPeriod: newCustomers.rows[0]?.converted_from_lead ?? 0,
      publicEnquiriesInPeriod: enquiries.rows[0]?.enquiry_count ?? 0,
      expiringOrRenewalContracts: expiringContracts.rows.length,
      renewalWindowDays: renewalDays
    },
    breakdowns: {
      pipelineByStage: byStage,
      pipelineBySource: bySource,
      expiringContracts: expiringContracts.rows
    },
    records: expiringContracts.rows,
    traceId
  });
}

// ── 12. Consolidated Daily Executive Business Summary ─────────────────
async function dailyBusinessSummary(client, { businessUnitId, args = {}, now = new Date(), scopes = [], traceId = null }) {
  const period = resolvePeriod({ period: args.period, from: args.from, to: args.to }, now, 'today');
  const scopeSet = new Set(Array.isArray(scopes) ? scopes : []);
  const unavailableDomains = [];
  const warnings = [];

  const runOptional = async (domain, requiredScope, fn) => {
    if (requiredScope && !scopeSet.has(requiredScope)) {
      unavailableDomains.push({ domain, reason: `Missing scope ${requiredScope}` });
      return null;
    }
    try { return await fn(); }
    catch (err) {
      unavailableDomains.push({ domain, reason: 'Query unavailable' });
      warnings.push(`${domain} section could not be computed cleanly.`);
      return null;
    }
  };

  // Run sequentially on the same READ-ONLY snapshot transaction (consistent totals!)
  const dcc = await runOptional('dcc', 'bi.dcc.read', () => dccReport(client, { businessUnitId, args: { from: period.from, to: period.to, detailLevel: 'summary' }, now, traceId }));
  const jobs = await runOptional('service_jobs', 'bi.ops.read', () => serviceJobsReport(client, { businessUnitId, args: { from: period.from, to: period.to, detailLevel: 'summary' }, now, traceId }));
  const att = await runOptional('staff_attendance', 'bi.workforce.read', () => staffAttendanceReport(client, { businessUnitId, args: { from: period.from, to: period.to }, now, traceId }));
  const exc = await runOptional('operational_exceptions', 'bi.exceptions.read', () => operationalExceptionsReport(client, { businessUnitId, args: { from: period.from, to: period.to }, now, traceId }));
  const fin = await runOptional('finance', 'bi.finance.read', () => financialSummaryReport(client, { businessUnitId, args: { from: period.from, to: period.to }, now, traceId }));
  const crm = await runOptional('crm', 'bi.crm.read', () => crmReport(client, { businessUnitId, args: { from: period.from, to: period.to }, now, traceId }));

  // Build prioritized Owner Attention items
  const ownerAttention = [];
  if (dcc && dcc.summary.missedCycles > 0) ownerAttention.push({ priority: 'high', domain: 'dcc', message: `${dcc.summary.missedCycles} DCC cleaning cycle(s) marked missed.` });
  if (dcc && dcc.summary.completedWithoutPhoto > 0) ownerAttention.push({ priority: 'high', domain: 'dcc', message: `${dcc.summary.completedWithoutPhoto} completed DCC job(s) missing photo evidence.` });
  if (att && att.summary.absent > 0) ownerAttention.push({ priority: 'medium', domain: 'workforce', message: `${att.summary.absent} staff member(s) absent (excluding approved leave & weekly off).` });
  if (att && att.summary.missingCheckouts > 0) ownerAttention.push({ priority: 'medium', domain: 'workforce', message: `${att.summary.missingCheckouts} staff attendance record(s) missing checkout.` });
  if (exc && exc.summary.totalExceptions > 0) ownerAttention.push({ priority: 'high', domain: 'exceptions', message: `${exc.summary.totalExceptions} GPS/evidence/tracking exception(s) require review.` });
  if (fin && fin.summary.pendingVerificationCount > 0) ownerAttention.push({ priority: 'medium', domain: 'finance', message: `${fin.summary.pendingVerificationCount} manually recorded payment(s) totaling INR ${fin.summary.pendingVerificationAmount} awaiting verification.` });
  if (fin && fin.summary.overdueInvoiceCount > 0) ownerAttention.push({ priority: 'high', domain: 'finance', message: `${fin.summary.overdueInvoiceCount} overdue invoice(s) totaling INR ${fin.summary.currentOverdueInvoiceBalance}.` });

  return buildReportEnvelope({
    reportType: 'daily_business_summary',
    reportingPeriod: period,
    summary: {
      dcc: dcc ? dcc.summary : null,
      serviceJobs: jobs ? jobs.summary.serviceJobs : null,
      solarWorkOccurrences: jobs ? jobs.summary.solarWorkOccurrences : null,
      attendance: att ? att.summary : null,
      exceptions: exc ? { totalExceptions: exc.summary.totalExceptions, bySeverity: exc.breakdowns.bySeverity } : null,
      finance: fin ? {
        verifiedCollectedAmount: fin.summary.verifiedCollectedAmount,
        pendingVerificationAmount: fin.summary.pendingVerificationAmount,
        pendingVerificationCount: fin.summary.pendingVerificationCount,
        invoicedAmount: fin.summary.invoicedAmount,
        currentOpenInvoiceBalance: fin.summary.currentOpenInvoiceBalance,
        currentOverdueInvoiceBalance: fin.summary.currentOverdueInvoiceBalance,
        currentDueTodayBalance: fin.summary.currentDueTodayBalance
      } : null,
      crm: crm ? crm.summary : null
    },
    breakdowns: {
      ownerAttention,
      dccByStaff: dcc?.breakdowns?.byStaff || [],
      financeByMode: fin?.breakdowns?.byPaymentModeAndStatus || [],
      crmPipelineByStage: crm?.breakdowns?.pipelineByStage || {}
    },
    exceptions: exc?.exceptions?.slice(0, 25) || [],
    dataQuality: {
      complete: unavailableDomains.length === 0,
      warnings,
      unavailableDomains
    },
    traceId
  });
}

// ── 13. Capabilities & Health ─────────────────────────────────────────
async function reportCapabilities(client, { scopes = [], env = process.env, traceId = null }) {
  let dbCaps = null;
  try {
    const r = await client.query('SELECT capability_key, lifecycle, execution_enabled FROM public.ai_capabilities');
    dbCaps = r.rows;
  } catch { dbCaps = null; }
  const drift = checkRegistryDrift({ dbCapabilities: dbCaps, env });
  const scopeSet = new Set(Array.isArray(scopes) ? scopes : []);
  const catalogue = discoverBusinessData({ scopes });

  return buildReportEnvelope({
    reportType: 'report_capabilities',
    summary: {
      registryVersion: drift.registryVersion,
      fingerprint: drift.fingerprint,
      consistent: drift.consistent,
      dbAligned: drift.dbAligned,
      totalSemanticEntities: catalogue.totalEntities,
      authorizedSemanticEntities: catalogue.authorizedEntities,
      grantedBiScopes: BI_SCOPES.filter((s) => scopeSet.has(s))
    },
    breakdowns: {
      scopes: BI_SCOPES.map((s) => ({ scope: s, ...BI_SCOPE_METADATA[s], authorized: scopeSet.has(s) })),
      tools: Object.entries(BI_TOOL_SCOPES).map(([tool, reqScopes]) => ({
        tool,
        requiredScopes: reqScopes,
        authorized: reqScopes.every((s) => scopeSet.has(s))
      })),
      driftIssues: drift.issues
    },
    traceId
  });
}

async function reportHealth(client, { env = process.env, traceId = null }) {
  const roRes = await client.query("SELECT current_setting('transaction_read_only') AS read_only, NOW() AS server_time");
  const ro = roRes.rows[0]?.read_only === 'on';
  return buildReportEnvelope({
    reportType: 'report_health',
    summary: {
      status: ro ? 'healthy_read_only' : 'warning_not_read_only',
      readOnlyTransactionEnforced: ro,
      databaseTimeUtc: roRes.rows[0]?.server_time || null,
      businessDateIst: istDate(nowSafe(roRes.rows[0]?.server_time)),
      timezone: BUSINESS_TIMEZONE,
      currency: BUSINESS_CURRENCY,
      schemaVersion: SCHEMA_VERSION,
      registryFingerprint: biRegistryFingerprint(),
      entityCount: Object.keys(ENTITIES).length,
      biGatewayEnabled: env.AI_BI_GATEWAY_ENABLED === 'true',
      arbitrarySqlAllowed: false
    },
    traceId
  });
}

function nowSafe(v) {
  const d = v ? new Date(v) : new Date();
  return Number.isFinite(d.getTime()) ? d : new Date();
}

// ── 13b. Owner-Only Payroll, Advances & Compensation (bi.payroll.read) ─
async function payrollReport(client, { businessUnitId, args = {}, now = new Date(), traceId = null }) {
  const period = resolvePeriod({ period: args.period, from: args.from, to: args.to }, now, 'this_month');
  const staffId = optUuid(args.staffId, 'staffId');

  const isAllTime = period.period === 'all_time' && args.from === undefined && args.to === undefined;
  const runsParams = isAllTime ? [businessUnitId] : [businessUnitId, period.from, period.to];
  const runsRes = await client.query(`
    SELECT
      id, period_code, period_type, start_date, end_date, status,
      total_gross, total_deductions, total_net_payable, total_settled,
      calculated_at, approved_at, finalized_at, reversed_at, reversal_reason
    FROM public.payroll_runs
    WHERE business_unit_id = $1
      ${isAllTime ? '' : 'AND start_date <= $3::date AND end_date >= $2::date'}
    ORDER BY start_date DESC
    LIMIT 100
  `, runsParams);

  const advParams = [businessUnitId];
  let advWhere = 'sa.business_unit_id = $1';
  if (staffId) { advParams.push(staffId); advWhere += ` AND sa.staff_id = $${advParams.length}::uuid`; }
  const advancesRes = await client.query(`
    SELECT
      sa.id, sa.staff_id, s.staff_code, s.name AS staff_name,
      sa.amount, sa.remaining_balance, sa.recovery_per_period,
      sa.issued_date, sa.status, sa.source_type, sa.source_note
    FROM public.staff_advances sa
    LEFT JOIN public.staff s ON s.id = sa.staff_id
    WHERE ${advWhere}
    ORDER BY sa.issued_date DESC
    LIMIT 100
  `, advParams);

  const compRes = await client.query(`
    SELECT
      scc.id, scc.staff_id, s.staff_code, s.name AS staff_name,
      scc.designation_code, scc.rule_name, scc.model_type,
      scc.base_amount, scc.per_unit_rate, scc.unit_type,
      scc.overtime_hourly_rate, scc.effective_from, scc.effective_to, scc.is_active
    FROM public.staff_compensation_configs scc
    LEFT JOIN public.staff s ON s.id = scc.staff_id
    WHERE scc.business_unit_id = $1 AND scc.is_active = TRUE
      ${staffId ? 'AND scc.staff_id = $2::uuid' : ''}
    ORDER BY s.name ASC NULLS LAST, scc.rule_name ASC
    LIMIT 100
  `, staffId ? [businessUnitId, staffId] : [businessUnitId]);

  const totals = runsRes.rows.reduce((acc, r) => {
    acc.totalGross += toFiniteNumber(r.total_gross);
    acc.totalDeductions += toFiniteNumber(r.total_deductions);
    acc.totalNetPayable += toFiniteNumber(r.total_net_payable);
    acc.totalSettled += toFiniteNumber(r.total_settled);
    return acc;
  }, { totalGross: 0, totalDeductions: 0, totalNetPayable: 0, totalSettled: 0 });

  return buildReportEnvelope({
    reportType: 'payroll_report',
    reportingPeriod: period,
    summary: {
      payrollRunCount: runsRes.rows.length,
      totalGross: roundMoney(totals.totalGross),
      totalDeductions: roundMoney(totals.totalDeductions),
      totalNetPayable: roundMoney(totals.totalNetPayable),
      totalSettled: roundMoney(totals.totalSettled),
      unsettledPayable: roundMoney(totals.totalNetPayable - totals.totalSettled),
      activeAdvanceCount: advancesRes.rows.filter((a) => a.status === 'active' || toFiniteNumber(a.remaining_balance) > 0).length,
      totalAdvanceRemaining: roundMoney(advancesRes.rows.reduce((s, a) => s + toFiniteNumber(a.remaining_balance), 0)),
      activeCompensationConfigs: compRes.rows.length,
      note: 'Owner-only confidential payroll data (bi.payroll.read). Bank account numbers, KYC numbers, and passbooks are strictly excluded.'
    },
    breakdowns: {
      advances: advancesRes.rows,
      compensationConfigs: compRes.rows
    },
    records: runsRes.rows,
    traceId
  });
}

// ── 13c. Secure Signed Evidence Retrieval (bi.evidence.read) ──────────
async function evidenceAccessReport(client, { businessUnitId, args = {}, env = process.env, traceId = null }) {
  return require('./biEvidenceAccessService').resolveEvidenceAccess(client, { businessUnitId, args, env, traceId });
}

// ── 14. Universal Structured Reporting Dispatcher ─────────────────────
const DOMAIN_DISPATCH = Object.freeze({
  daily_business_summary: { scope: 'bi.read', fn: dailyBusinessSummary },
  dcc: { scope: 'bi.dcc.read', fn: dccReport },
  dcc_report: { scope: 'bi.dcc.read', fn: dccReport },
  service_jobs: { scope: 'bi.ops.read', fn: serviceJobsReport },
  service_jobs_report: { scope: 'bi.ops.read', fn: serviceJobsReport },
  missed_services: { scope: 'bi.dcc.read', fn: missedServicesReport },
  missed_services_report: { scope: 'bi.dcc.read', fn: missedServicesReport },
  staff_attendance: { scope: 'bi.workforce.read', fn: staffAttendanceReport },
  staff_attendance_report: { scope: 'bi.workforce.read', fn: staffAttendanceReport },
  staff_performance: { scope: 'bi.workforce.read', fn: staffPerformanceReport },
  staff_performance_report: { scope: 'bi.workforce.read', fn: staffPerformanceReport },
  operational_exceptions: { scope: 'bi.exceptions.read', fn: operationalExceptionsReport },
  exceptions: { scope: 'bi.exceptions.read', fn: operationalExceptionsReport },
  finance: { scope: 'bi.finance.read', fn: financialSummaryReport },
  financial_summary: { scope: 'bi.finance.read', fn: financialSummaryReport },
  outstanding_payments: { scope: 'bi.finance.read', fn: outstandingPaymentsReport },
  customer_search: { scope: 'bi.crm.read', fn: customerSearchReport },
  customer_360: { scope: 'bi.crm.read', fn: customer360Report },
  crm: { scope: 'bi.crm.read', fn: crmReport },
  crm_report: { scope: 'bi.crm.read', fn: crmReport },
  payroll: { scope: 'bi.payroll.read', fn: payrollReport },
  payroll_report: { scope: 'bi.payroll.read', fn: payrollReport },
  evidence_access: { scope: 'bi.evidence.read', fn: evidenceAccessReport },
  capabilities: { scope: 'bi.read', fn: reportCapabilities },
  health: { scope: 'bi.read', fn: reportHealth }
});

async function dispatchBusinessIntelligence(client, { businessUnitId, domain, args = {}, scopes = [], env = process.env, now = new Date(), traceId = null }) {
  const key = String(domain || 'daily_business_summary').trim().toLowerCase().replace(/[\s-]+/g, '_');
  const entry = Object.hasOwn(DOMAIN_DISPATCH, key) ? DOMAIN_DISPATCH[key] : null;
  if (!entry) {
    return {
      success: false,
      reportType: key,
      status: 'unsupported_capability',
      message: `Reporting domain '${domain}' is not currently implemented.`,
      supportedDomains: Object.keys(DOMAIN_DISPATCH),
      traceId
    };
  }
  const scopeSet = new Set(Array.isArray(scopes) ? scopes : []);
  if (!scopeSet.has(entry.scope)) {
    const err = new Error(`Insufficient scope '${entry.scope}' for domain '${key}'`);
    err.code = 'INSUFFICIENT_SCOPE';
    err.statusCode = 403;
    throw err;
  }
  return entry.fn(client, { businessUnitId, args, scopes, env, now, traceId });
}

module.exports = {
  classifyEvidenceGps,
  dccReport,
  serviceJobsReport,
  missedServicesReport,
  staffAttendanceReport,
  staffPerformanceReport,
  operationalExceptionsReport,
  financialSummaryReport,
  outstandingPaymentsReport,
  customerSearchReport,
  customer360Report,
  crmReport,
  payrollReport,
  evidenceAccessReport,
  dailyBusinessSummary,
  reportCapabilities,
  reportHealth,
  dispatchBusinessIntelligence,
  DOMAIN_DISPATCH
};
