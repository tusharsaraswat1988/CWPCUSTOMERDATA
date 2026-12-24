/**
 * Unified Calendar Read Projection Service
 *
 * Read-only normalization across:
 *   1) public.service_jobs (Car Wash, Detailing, non-AMC Solar appointments)
 *   2) public.work_occurrences (Solar AMC contract visits)
 *   3) public.routes + public.dcc_daily_jobs (Recurring DCC route summary — NOT hourly blocks)
 *
 * Preserves underlying source records and lifecycle rules with zero row duplication.
 */
'use strict';

const operationalCalendarService = require('./operationalCalendarService');
const { toIstYmd, toMinutesFromTime, formatMinutes, normalizeServiceCategory } = require('./schedulingPolicyService');

function computeEndTime(scheduledTime, durationMinutes) {
  const startMin = toMinutesFromTime(scheduledTime);
  if (startMin === null) return null;
  const dur = Math.max(15, Number(durationMinutes) || 60);
  return formatMinutes(startMin + dur);
}

function buildOrgScopeWhere(scope, { aliasBu, aliasCity, aliasZone, params }) {
  const conds = [];
  if (!scope || scope.isSuperadmin) return conds;
  if (scope.businessUnitIds && scope.businessUnitIds.size > 0) {
    params.push(Array.from(scope.businessUnitIds).map(String));
    conds.push(`(${aliasBu} IS NULL OR ${aliasBu}::text = ANY($${params.length}::text[]))`);
  }
  if (scope.cityIds && scope.cityIds.size > 0 && ['city_manager', 'supervisor', 'cleaner'].includes(scope.role)) {
    params.push(Array.from(scope.cityIds).map(String));
    conds.push(`(${aliasCity} IS NULL OR ${aliasCity}::text = ANY($${params.length}::text[]))`);
  }
  if (scope.zoneIds && scope.zoneIds.size > 0 && scope.role === 'supervisor') {
    params.push(Array.from(scope.zoneIds).map(String));
    conds.push(`(${aliasZone} IS NULL OR ${aliasZone}::text = ANY($${params.length}::text[]))`);
  }
  return conds;
}

async function getUnifiedCalendarEvents(db, {
  fromDate,
  toDate,
  serviceCategory = null,
  staffId = null,
  status = null,
  businessUnitId = null,
  cityId = null,
  zoneId = null,
  includeDccSummary = true,
  scope = null,
} = {}) {
  const from = toIstYmd(fromDate) || operationalCalendarService.formatIstDate();
  const to = toIstYmd(toDate) || from;
  const normCat = serviceCategory && serviceCategory !== 'all' ? normalizeServiceCategory(serviceCategory) : null;
  const normStatus = status && status !== 'all' ? String(status).trim().toLowerCase() : null;

  const events = [];

  // -------------------------------------------------------------------------
  // 1) Non-DCC Service Jobs (public.service_jobs)
  // -------------------------------------------------------------------------
  if (!normCat || normCat !== 'dcc') {
    const sjParams = [from, to];
    const sjWhere = [
      'j.deleted_at IS NULL',
      'j.scheduled_date >= $1::date',
      'j.scheduled_date <= $2::date',
    ];
    if (normCat) {
      sjParams.push(normCat);
      sjWhere.push(`LOWER(COALESCE(j.service_category, '')) = $${sjParams.length}`);
    }
    if (staffId && staffId !== 'all') {
      sjParams.push(staffId);
      sjWhere.push(`j.assigned_staff_id::text = $${sjParams.length}`);
    }
    if (normStatus) {
      sjParams.push(normStatus);
      sjWhere.push(`LOWER(COALESCE(j.status, '')) = $${sjParams.length}`);
    }
    if (businessUnitId) {
      sjParams.push(businessUnitId);
      sjWhere.push(`c.business_unit_id = $${sjParams.length}::uuid`);
    }
    if (cityId) {
      sjParams.push(cityId);
      sjWhere.push(`c.city_id = $${sjParams.length}::uuid`);
    }
    if (zoneId) {
      sjParams.push(zoneId);
      sjWhere.push(`c.zone_id = $${sjParams.length}::uuid`);
    }
    sjWhere.push(...buildOrgScopeWhere(scope, {
      aliasBu: 'c.business_unit_id',
      aliasCity: 'c.city_id',
      aliasZone: 'c.zone_id',
      params: sjParams,
    }));

    const sjRes = await db.query(
      `SELECT j.id, j.booking_id, j.customer_id, j.service_id, j.service_category,
              COALESCE(j.service_name_snapshot, s.name, j.service_category) AS service_name,
              j.asset_type, j.vehicle_id, j.solar_id, j.location_id,
              j.assigned_staff_id, j.status, j.scheduled_date, j.scheduled_time,
              COALESCE(j.duration_minutes, s.duration_minutes, 60) AS duration_minutes,
              j.slot_reservation_id, j.consumable_id, j.notes,
              c.name AS customer_name, c.phone AS customer_phone,
              v.registration_no, si.panel_count, si.site_label,
              loc.label AS location_label,
              st.name AS assigned_staff_name, st.staff_code AS assigned_staff_code
       FROM public.service_jobs j
       JOIN public.customers c ON c.id = j.customer_id
       LEFT JOIN public.services s ON s.id = j.service_id
       LEFT JOIN public.vehicles v ON v.id = j.vehicle_id
       LEFT JOIN public.solar_installations si ON si.id = j.solar_id
       LEFT JOIN public.service_locations loc ON loc.id = j.location_id
       LEFT JOIN public.staff st ON st.id = j.assigned_staff_id
       WHERE ${sjWhere.join(' AND ')}
       ORDER BY j.scheduled_date ASC, j.scheduled_time ASC NULLS LAST, j.created_at ASC
       LIMIT 1000`,
      sjParams
    );

    for (const r of sjRes.rows || []) {
      const cat = normalizeServiceCategory(r.service_category) || 'car_wash';
      const timeStr = r.scheduled_time ? String(r.scheduled_time).slice(0, 5) : null;
      const dur = Number(r.duration_minutes || 60);
      const isTerminal = ['cancelled', 'completed', 'verified'].includes(String(r.status || '').toLowerCase());
      events.push({
        id: `service_job:${r.id}`,
        sourceType: 'service_job',
        sourceId: r.id,
        eventKind: 'appointment',
        customer: { id: r.customer_id, name: r.customer_name, phone: r.customer_phone },
        asset: {
          type: r.asset_type || (r.solar_id ? 'solar' : 'vehicle'),
          id: r.solar_id || r.vehicle_id || null,
          label: r.asset_type === 'solar'
            ? (r.site_label || `Solar (${r.panel_count || '?'} panels)`)
            : (r.registration_no || r.location_label || 'Vehicle'),
        },
        serviceCategory: cat,
        serviceName: r.service_name || cat,
        scheduledDate: toIstYmd(r.scheduled_date),
        scheduledTime: timeStr,
        durationMinutes: dur,
        endTime: computeEndTime(timeStr, dur),
        assignedStaff: r.assigned_staff_id
          ? { id: r.assigned_staff_id, name: r.assigned_staff_name, code: r.assigned_staff_code }
          : null,
        status: r.status,
        parentRef: r.booking_id
          ? { type: 'booking', id: r.booking_id, code: null }
          : null,
        slotReservationId: r.slot_reservation_id || null,
        notes: r.notes || null,
        allowedActions: isTerminal ? ['open_source'] : ['reschedule', 'assign', 'open_source'],
      });
    }
  }

  // -------------------------------------------------------------------------
  // 2) Solar AMC Visits (public.work_occurrences where contract_id IS NOT NULL)
  // -------------------------------------------------------------------------
  if (!normCat || normCat === 'solar') {
    const woParams = [from, to];
    const woWhere = [
      'wo.contract_id IS NOT NULL',
      'wo.scheduled_date >= $1::date',
      'wo.scheduled_date <= $2::date',
    ];
    if (staffId && staffId !== 'all') {
      woParams.push(staffId);
      woWhere.push(`wo.assigned_staff_id::text = $${woParams.length}`);
    }
    if (normStatus) {
      woParams.push(normStatus);
      woWhere.push(`LOWER(COALESCE(wo.work_status, '')) = $${woParams.length}`);
    }
    if (businessUnitId) {
      woParams.push(businessUnitId);
      woWhere.push(`COALESCE(wo.business_unit_id, c.business_unit_id) = $${woParams.length}::uuid`);
    }
    if (cityId) {
      woParams.push(cityId);
      woWhere.push(`COALESCE(wo.city_id, c.city_id) = $${woParams.length}::uuid`);
    }
    if (zoneId) {
      woParams.push(zoneId);
      woWhere.push(`COALESCE(wo.zone_id, c.zone_id) = $${woParams.length}::uuid`);
    }
    woWhere.push(...buildOrgScopeWhere(scope, {
      aliasBu: 'COALESCE(wo.business_unit_id, c.business_unit_id)',
      aliasCity: 'COALESCE(wo.city_id, c.city_id)',
      aliasZone: 'COALESCE(wo.zone_id, c.zone_id)',
      params: woParams,
    }));

    const woRes = await db.query(
      `SELECT wo.id, wo.contract_id, wo.contract_visit_number, wo.customer_id,
              wo.solar_installation_id, wo.entitlement_account_id,
              wo.scheduled_date, wo.scheduled_time, wo.assigned_staff_id,
              wo.work_status, wo.outcome_notes,
              cnt.contract_number, cnt.planned_visits, cnt.panel_count_snapshot,
              COALESCE(s.name, p.name, 'Solar AMC Visit') AS service_name,
              COALESCE(s.duration_minutes, 60) AS duration_minutes,
              c.name AS customer_name, c.phone AS customer_phone,
              si.site_label, si.panel_count,
              st.name AS assigned_staff_name, st.staff_code AS assigned_staff_code
       FROM public.work_occurrences wo
       JOIN public.contracts cnt ON cnt.id = wo.contract_id
       JOIN public.customers c ON c.id = wo.customer_id
       LEFT JOIN public.services s ON s.id = cnt.service_id
       LEFT JOIN public.packages p ON p.id = cnt.package_id
       LEFT JOIN public.solar_installations si ON si.id = wo.solar_installation_id
       LEFT JOIN public.staff st ON st.id = wo.assigned_staff_id
       WHERE ${woWhere.join(' AND ')}
       ORDER BY wo.scheduled_date ASC, wo.scheduled_time ASC NULLS LAST, wo.contract_visit_number ASC
       LIMIT 1000`,
      woParams
    );

    for (const r of woRes.rows || []) {
      const timeStr = r.scheduled_time ? String(r.scheduled_time).slice(0, 5) : null;
      const dur = Number(r.duration_minutes || 60);
      const isTerminal = ['cancelled', 'completed'].includes(String(r.work_status || '').toLowerCase());
      events.push({
        id: `work_occurrence:${r.id}`,
        sourceType: 'work_occurrence',
        sourceId: r.id,
        eventKind: 'amc_visit',
        customer: { id: r.customer_id, name: r.customer_name, phone: r.customer_phone },
        asset: {
          type: 'solar',
          id: r.solar_installation_id || null,
          label: r.site_label || `Solar (${r.panel_count || r.panel_count_snapshot || '?'} panels)`,
        },
        serviceCategory: 'solar',
        serviceName: `${r.service_name}${r.contract_visit_number ? ` (#${r.contract_visit_number}${r.planned_visits ? `/${r.planned_visits}` : ''})` : ''}`,
        scheduledDate: toIstYmd(r.scheduled_date),
        scheduledTime: timeStr,
        durationMinutes: dur,
        endTime: computeEndTime(timeStr, dur),
        assignedStaff: r.assigned_staff_id
          ? { id: r.assigned_staff_id, name: r.assigned_staff_name, code: r.assigned_staff_code }
          : null,
        status: r.work_status,
        parentRef: {
          type: 'contract',
          id: r.contract_id,
          code: r.contract_number || null,
        },
        notes: r.outcome_notes || null,
        allowedActions: isTerminal ? ['open_source'] : ['open_source'],
      });
    }
  }

  // -------------------------------------------------------------------------
  // 3) Recurring DCC Route Context (Summary ONLY — NEVER hourly blocks)
  // -------------------------------------------------------------------------
  const dccRouteSummaries = [];
  if (includeDccSummary && (!normCat || normCat === 'dcc')) {
    const rtParams = [from, to];
    const rtWhere = ['r.is_active = TRUE'];
    if (staffId && staffId !== 'all') {
      rtParams.push(staffId);
      rtWhere.push(`r.staff_id::text = $${rtParams.length}`);
    }
    if (businessUnitId) {
      rtParams.push(businessUnitId);
      rtWhere.push(`st.business_unit_id = $${rtParams.length}::uuid`);
    }
    if (cityId) {
      rtParams.push(cityId);
      rtWhere.push(`st.city_id = $${rtParams.length}::uuid`);
    }
    if (zoneId) {
      rtParams.push(zoneId);
      rtWhere.push(`st.zone_id = $${rtParams.length}::uuid`);
    }
    rtWhere.push(...buildOrgScopeWhere(scope, {
      aliasBu: 'st.business_unit_id',
      aliasCity: 'st.city_id',
      aliasZone: 'st.zone_id',
      params: rtParams,
    }));
    const rtRes = await db.query(
      `SELECT r.id AS route_id, r.name AS route_name, r.area,
              r.staff_id, st.name AS staff_name, st.staff_code,
              (SELECT COUNT(*)::int FROM public.route_stops rs WHERE rs.route_id = r.id AND rs.is_active = TRUE) AS active_stop_count,
              COALESCE(dj.total_jobs, 0)::int AS daily_job_count,
              COALESCE(dj.completed_jobs, 0)::int AS completed_job_count
       FROM public.routes r
       LEFT JOIN public.staff st ON st.id = r.staff_id
       LEFT JOIN (
         SELECT route_id,
                COUNT(*)::int AS total_jobs,
                COUNT(*) FILTER (WHERE status = 'completed')::int AS completed_jobs
         FROM public.dcc_daily_jobs
         WHERE job_date >= $1::date AND job_date <= $2::date
         GROUP BY route_id
       ) dj ON dj.route_id = r.id
       WHERE ${rtWhere.join(' AND ')}
       ORDER BY r.name ASC`,
      rtParams
    );

    for (const r of rtRes.rows || []) {
      dccRouteSummaries.push({
        id: `dcc_route:${r.route_id}`,
        sourceType: 'dcc_route_context',
        sourceId: r.route_id,
        eventKind: 'dcc_recurring_summary',
        routeName: r.route_name,
        area: r.area || null,
        assignedStaff: r.staff_id ? { id: r.staff_id, name: r.staff_name, code: r.staff_code } : null,
        stopCount: r.active_stop_count,
        dailyJobCount: r.daily_job_count,
        completedJobCount: r.completed_job_count,
      });
    }
  }

  return {
    fromDate: from,
    toDate: to,
    events,
    dccRouteSummaries,
    counts: {
      totalEvents: events.length,
      appointments: events.filter((e) => e.eventKind === 'appointment').length,
      solarAmcVisits: events.filter((e) => e.eventKind === 'amc_visit').length,
      dccRoutes: dccRouteSummaries.length,
    },
  };
}

module.exports = {
  getUnifiedCalendarEvents,
};
