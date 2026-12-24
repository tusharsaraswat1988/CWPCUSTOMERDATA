/**
 * Operational Command Centre Aggregator Service (Original Phase 10 — Stage 10.1)
 *
 * Implements the 12-widget Command Centre contract (SOT §10):
 * - Enforces D-17 role permissions and Business Unit / City / Zone / Route boundaries.
 * - Queries ONLY genuine PostgreSQL-backed tables; never fabricates counts/amounts
 *   and never falls back to in-memory Phase 3–7 stores.
 * - Explicitly marks widgets or sub-metrics as 'unavailable' (not_integrated) when
 *   canonical Phase 2–7 tables (050–056) are not yet migrated/wired in PostgreSQL.
 */
'use strict';

const defaultDb = require('../db');
const defaultPaymentsRepo = require('../db/repositories/paymentsRepo');
const orgScopeService = require('./orgScopeService');
const operationalCalendarService = require('./operationalCalendarService');

const BASELINE_TABLES = [
  'dcc_daily_jobs',
  'service_jobs',
  'bookings',
  'routes',
  'route_stops',
  'staff',
  'staff_attendance_logs',
  'payments',
  'v_payments_effective'
];

const CANONICAL_V1_TABLES = [
  'cities',
  'zones',
  'operational_closures',
  'operating_hours',
  'slot_reservations',
  'work_occurrences',
  'contracts',
  'solar_inspection_records',
  'carry_forward_obligations',
  'entitlement_accounts',
  'invoices',
  'billing_documents',
  'leave_requests',
  'shift_definitions'
];

// Matches dccDailyJobsRepo date-window guard: pending auto_generated jobs must be
// covered by an active DCC contract or active booking whose [start_date, end_date]
// includes dj.job_date. Completed/punched/exception rows are always preserved.
const ACTIVE_DCC_JOB_VALIDITY_SQL = `(
  dj.status <> 'auto_generated'
  OR (
    (
      dj.contract_id IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM public.contracts cnt
        WHERE cnt.id = dj.contract_id
          AND cnt.contract_type = 'dcc'
          AND cnt.status = 'active'
          AND cnt.start_date <= dj.job_date
          AND cnt.end_date >= dj.job_date
      )
    )
    OR EXISTS (
      SELECT 1 FROM public.contracts cnt
      WHERE cnt.asset_id = dj.vehicle_id
        AND cnt.contract_type = 'dcc'
        AND cnt.status = 'active'
        AND cnt.start_date <= dj.job_date
        AND cnt.end_date >= dj.job_date
    )
    OR EXISTS (
      SELECT 1 FROM public.bookings b_dj
      WHERE b_dj.id = dj.booking_id
        AND LOWER(COALESCE(b_dj.status, '')) = 'active'
        AND b_dj.start_date <= dj.job_date
        AND (b_dj.end_date IS NULL OR b_dj.end_date >= dj.job_date)
    )
    OR (
      dj.booking_id IS NULL
      AND EXISTS (
        SELECT 1 FROM public.bookings b2
        LEFT JOIN public.services svc2 ON b2.service_id = svc2.id
        LEFT JOIN public.packages pkg2 ON b2.package_id = pkg2.id
        WHERE b2.vehicle_id = dj.vehicle_id
          AND b2.status = 'active'
          AND b2.start_date <= dj.job_date
          AND (b2.end_date IS NULL OR b2.end_date >= dj.job_date)
          AND (
            b2.frequency IN ('daily', 'alternate')
            OR svc2.category = 'dcc'
            OR svc2.name ILIKE '%Daily Car Cleaning%'
            OR pkg2.name ILIKE '%DCC%'
            OR pkg2.name ILIKE '%Daily Car Cleaning%'
            OR EXISTS (
              SELECT 1 FROM public.package_items pi2
              JOIN public.services s3 ON pi2.service_id = s3.id
              WHERE pi2.package_id = b2.package_id
                AND (s3.category = 'dcc' OR s3.name ILIKE '%Daily Car Cleaning%')
            )
          )
      )
    )
  )
)`;

function createCommandCentreError(message, statusCode = 400, code = 'COMMAND_CENTRE_ERROR') {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  return err;
}

function validateOperationalDate(dateInput) {
  if (!dateInput) return operationalCalendarService.formatIstDate();
  const clean = String(dateInput).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) {
    throw createCommandCentreError('date must be YYYY-MM-DD (Asia/Kolkata)', 400, 'INVALID_DATE');
  }
  return clean;
}

function hasAnyPerm(scope, perms = []) {
  if (!scope || !scope.role || scope.role === 'unknown') return false;
  if (scope.isSuperadmin) return true;
  const roleMap = orgScopeService.D17_ROLE_PERMISSIONS[scope.role] || {};
  return perms.some((p) => Boolean(roleMap[p]));
}

function buildScopeErrorWidget({ number, key, title, description, canonicalSource, drillDown, reason, missingDependencies = [] }) {
  return {
    number,
    key,
    title,
    description,
    canonicalSource,
    actualSource: null,
    visibility: 'visible',
    status: 'unavailable',
    unavailableReason: reason,
    missingDependencies,
    drillDown,
    metrics: null
  };
}

function buildRestrictedWidget({ number, key, title, description, canonicalSource, drillDown }) {
  return {
    number,
    key,
    title,
    description,
    canonicalSource,
    actualSource: null,
    visibility: 'restricted',
    status: 'restricted',
    unavailableReason: 'Restricted by D-17 role permission policy',
    missingDependencies: [],
    drillDown,
    metrics: null
  };
}

let cachedDefaultCapabilities = null;
let cachedDefaultCapabilitiesAt = 0;

async function probeSchemaCapabilities(dbClient) {
  if (dbClient === defaultDb && cachedDefaultCapabilities && (Date.now() - cachedDefaultCapabilitiesAt) < 300000) {
    return cachedDefaultCapabilities;
  }
  if (!dbClient || typeof dbClient.isConfigured !== 'function' || !dbClient.isConfigured()) {
    return {
      pgConfigured: false,
      tables: {},
      columns: {}
    };
  }

  const allTables = [...BASELINE_TABLES, ...CANONICAL_V1_TABLES];
  const [tblRes, colRes] = await Promise.all([
    dbClient.query(
      `SELECT table_name
       FROM information_schema.tables
       WHERE table_schema = 'public'
         AND table_name = ANY($1::text[])`,
      [allTables]
    ),
    dbClient.query(
      `SELECT table_name, column_name
       FROM information_schema.columns
       WHERE table_schema = 'public'
         AND table_name = ANY($1::text[])
         AND column_name IN ('business_unit_id', 'city_id', 'zone_id')`,
      [['bookings', 'routes', 'staff', 'payments', 'service_jobs']]
    )
  ]);

  const tables = {};
  for (const name of allTables) tables[name] = false;
  for (const r of (tblRes.rows || [])) {
    tables[r.table_name] = true;
  }

  const columns = {
    bookings: new Set(),
    routes: new Set(),
    staff: new Set(),
    payments: new Set(),
    service_jobs: new Set()
  };
  for (const r of (colRes.rows || [])) {
    if (!columns[r.table_name]) columns[r.table_name] = new Set();
    columns[r.table_name].add(r.column_name);
  }

  const result = {
    pgConfigured: true,
    tables,
    columns
  };
  if (dbClient === defaultDb) {
    cachedDefaultCapabilities = result;
    cachedDefaultCapabilitiesAt = Date.now();
  }
  return result;
}

function hasCol(capabilities, table, col) {
  const entry = capabilities && capabilities.columns && capabilities.columns[table];
  if (!entry) return false;
  if (entry instanceof Set) return entry.has(col);
  if (Array.isArray(entry)) return entry.includes(col);
  return Boolean(entry[col]);
}

function resolveEffectiveScopeFilters(scope, { businessUnitId = null, cityId = null, zoneId = null } = {}) {
  const buIds = businessUnitId
    ? [String(businessUnitId)]
    : (scope.isSuperadmin ? [] : Array.from(scope.businessUnitIds || []));
  const cityIds = cityId
    ? [String(cityId)]
    : (scope.role === 'city_manager' ? Array.from(scope.cityIds || []) : []);
  const zoneIds = zoneId
    ? [String(zoneId)]
    : (scope.role === 'supervisor' ? Array.from(scope.zoneIds || []) : []);
  const routeIds = scope.role === 'supervisor' ? Array.from(scope.routeIds || []) : [];

  return {
    isGlobal: Boolean(scope.isSuperadmin && !businessUnitId && !cityId && !zoneId),
    buIds,
    cityIds,
    zoneIds,
    routeIds
  };
}

function canScopeBookingsTable(filters, capabilities, { paramOffset = 0 } = {}) {
  if (filters.isGlobal) return { ok: true, whereSql: '', params: [] };
  const clauses = [];
  const params = [];
  if (filters.buIds.length > 0) {
    if (!hasCol(capabilities, 'bookings', 'business_unit_id')) {
      return { ok: false, reason: 'bookings.business_unit_id column not available in PostgreSQL' };
    }
    params.push(filters.buIds);
    clauses.push(`b.business_unit_id = ANY($${params.length + paramOffset}::uuid[])`);
  }
  if (filters.cityIds.length > 0) {
    if (!hasCol(capabilities, 'bookings', 'city_id')) {
      return { ok: false, reason: 'Org-scope migration 050_phase2_platform_foundation.sql (city_id) is required in PostgreSQL for city isolation' };
    }
    params.push(filters.cityIds);
    clauses.push(`b.city_id = ANY($${params.length + paramOffset}::uuid[])`);
  }
  if (filters.zoneIds.length > 0) {
    if (!hasCol(capabilities, 'bookings', 'zone_id')) {
      return { ok: false, reason: 'Org-scope migration 050_phase2_platform_foundation.sql (zone_id) is required in PostgreSQL for zone isolation' };
    }
    params.push(filters.zoneIds);
    clauses.push(`b.zone_id = ANY($${params.length + paramOffset}::uuid[])`);
  }
  return { ok: true, whereSql: clauses.length ? clauses.join(' AND ') : '', params };
}

function canScopeDccJobs(filters, capabilities) {
  if (filters.isGlobal) return { ok: true, joinBookings: false, clauses: [], params: [] };
  if (filters.routeIds.length > 0 && filters.zoneIds.length === 0 && filters.cityIds.length === 0) {
    return {
      ok: true,
      joinBookings: false,
      clauses: ['dj.route_id = ANY($2::uuid[])'],
      params: [filters.routeIds]
    };
  }
  if (filters.zoneIds.length > 0 || filters.cityIds.length > 0) {
    if (!hasCol(capabilities, 'routes', 'zone_id') || !hasCol(capabilities, 'routes', 'city_id')) {
      if (filters.routeIds.length > 0 && filters.cityIds.length === 0) {
        return {
          ok: true,
          joinBookings: false,
          clauses: ['dj.route_id = ANY($2::uuid[])'],
          params: [filters.routeIds]
        };
      }
      return {
        ok: false,
        reason: 'Org-scope migration 050_phase2_platform_foundation.sql (routes.city_id / routes.zone_id) is required in PostgreSQL for city/zone isolation'
      };
    }
  }
  if (filters.buIds.length > 0 && !hasCol(capabilities, 'routes', 'business_unit_id')) {
    return {
      ok: false,
      reason: 'Org-scope migration 050_phase2_platform_foundation.sql (routes.business_unit_id) is required in PostgreSQL for BU isolation on DCC routes'
    };
  }

  const clauses = [];
  const params = [];
  if (filters.buIds.length > 0) {
    params.push(filters.buIds);
    clauses.push(`r.business_unit_id = ANY($${params.length + 1}::uuid[])`);
  }
  if (filters.cityIds.length > 0) {
    params.push(filters.cityIds);
    clauses.push(`r.city_id = ANY($${params.length + 1}::uuid[])`);
  }
  if (filters.zoneIds.length > 0) {
    params.push(filters.zoneIds);
    clauses.push(`r.zone_id = ANY($${params.length + 1}::uuid[])`);
  }
  return { ok: true, joinRoutes: true, clauses, params };
}

function canScopeServiceJobs(filters, capabilities, { paramOffset = 1 } = {}) {
  if (filters.isGlobal) return { ok: true, clauses: [], params: [] };
  if (filters.cityIds.length > 0 && !hasCol(capabilities, 'bookings', 'city_id')) {
    return {
      ok: false,
      reason: 'Org-scope migration 050_phase2_platform_foundation.sql (city_id) is required in PostgreSQL for city isolation'
    };
  }
  if (filters.zoneIds.length > 0 && !hasCol(capabilities, 'bookings', 'zone_id')) {
    return {
      ok: false,
      reason: 'Org-scope migration 050_phase2_platform_foundation.sql (zone_id) is required in PostgreSQL for zone isolation'
    };
  }
  if (filters.buIds.length > 0 && !hasCol(capabilities, 'bookings', 'business_unit_id')) {
    return {
      ok: false,
      reason: 'bookings.business_unit_id is required in PostgreSQL for BU isolation'
    };
  }
  const clauses = [];
  const params = [];
  if (filters.buIds.length > 0) {
    params.push(filters.buIds);
    clauses.push(`b.business_unit_id = ANY($${params.length + paramOffset}::uuid[])`);
  }
  if (filters.cityIds.length > 0) {
    params.push(filters.cityIds);
    clauses.push(`b.city_id = ANY($${params.length + paramOffset}::uuid[])`);
  }
  if (filters.zoneIds.length > 0) {
    params.push(filters.zoneIds);
    clauses.push(`b.zone_id = ANY($${params.length + paramOffset}::uuid[])`);
  }
  return { ok: true, joinBookings: true, clauses, params };
}

function canScopeStaff(filters, capabilities) {
  if (filters.isGlobal) return { ok: true, clauses: [], params: [] };
  if (filters.buIds.length > 0 && !hasCol(capabilities, 'staff', 'business_unit_id')) {
    return { ok: false, reason: 'Org-scope migration 050_phase2_platform_foundation.sql (staff.business_unit_id) is required in PostgreSQL for BU isolation' };
  }
  if (filters.cityIds.length > 0 && !hasCol(capabilities, 'staff', 'city_id')) {
    return { ok: false, reason: 'Org-scope migration 050_phase2_platform_foundation.sql (staff.city_id) is required in PostgreSQL for city isolation' };
  }
  if (filters.zoneIds.length > 0 && !hasCol(capabilities, 'staff', 'zone_id')) {
    return { ok: false, reason: 'Org-scope migration 050_phase2_platform_foundation.sql (staff.zone_id) is required in PostgreSQL for zone isolation' };
  }
  const clauses = [];
  const params = [];
  if (filters.buIds.length > 0) {
    params.push(filters.buIds);
    clauses.push(`s.business_unit_id = ANY($${params.length + 1}::uuid[])`);
  }
  if (filters.cityIds.length > 0) {
    params.push(filters.cityIds);
    clauses.push(`s.city_id = ANY($${params.length + 1}::uuid[])`);
  }
  if (filters.zoneIds.length > 0) {
    params.push(filters.zoneIds);
    clauses.push(`s.zone_id = ANY($${params.length + 1}::uuid[])`);
  }
  return { ok: true, clauses, params };
}

function checkWidgetVisibility(widgetNum, scope) {
  const role = scope.role;
  if (scope.isSuperadmin) return true;
  if (role === 'cleaner' || role === 'customer' || role === 'unknown') return false;

  if (widgetNum >= 1 && widgetNum <= 7) {
    // Operational widgets #1-#7: visible to BU Admin, City Manager, Supervisor (hidden for finance_admin)
    if (role === 'finance_admin') return false;
    if (widgetNum === 7) return hasAnyPerm(scope, ['ops.attendance.manage', 'workforce.attendance.verify', 'workforce.staff.read']);
    if (widgetNum === 3) return hasAnyPerm(scope, ['ops.bookings.manage', 'workforce.operations.assign', 'ops.work.verify']);
    return hasAnyPerm(scope, ['ops.bookings.manage', 'ops.work.verify', 'ops.staff.progress.view', 'ops.exceptions.review']);
  }

  if (widgetNum === 8) {
    return role !== 'finance_admin' && role !== 'supervisor' && hasAnyPerm(scope, ['org.zone.manage', 'ops.bookings.manage']);
  }
  if (widgetNum === 9) {
    return role !== 'finance_admin' && role !== 'supervisor' && hasAnyPerm(scope, ['ops.contracts.read']) && hasAnyPerm(scope, ['ops.bookings.manage', 'ops.contracts.manage']);
  }
  if (widgetNum === 10) {
    return role !== 'supervisor' && hasAnyPerm(scope, ['ops.contracts.read']);
  }
  if (widgetNum === 11) {
    return hasAnyPerm(scope, ['finance.ar.view']);
  }
  if (widgetNum === 12) {
    return hasAnyPerm(scope, ['org.read']);
  }
  return false;
}

async function getOverview({
  date = null,
  businessUnitId = null,
  cityId = null,
  zoneId = null,
  scope = null,
  deps = {}
} = {}) {
  const operationalDate = validateOperationalDate(date);
  orgScopeService.assertPermission(scope, 'org.read', {
    businessUnitId: businessUnitId || null,
    cityId: cityId || null,
    zoneId: zoneId || null
  });
  if (businessUnitId) orgScopeService.assertBusinessUnitAccess(scope, businessUnitId);
  if (cityId) orgScopeService.assertCityAccess(scope, cityId, businessUnitId || null);
  if (zoneId) {
    orgScopeService.assertZoneAccess(scope, zoneId, {
      targetCityId: cityId || null,
      targetBusinessUnitId: businessUnitId || null
    });
  }

  const dbClient = deps.db || defaultDb;
  const paymentsRepo = deps.paymentsRepo || defaultPaymentsRepo;
  const capabilities = deps.schemaCapabilities || await probeSchemaCapabilities(dbClient);
  const filters = resolveEffectiveScopeFilters(scope, { businessUnitId, cityId, zoneId });

  const noDbReason = 'PostgreSQL connection is not configured (DATABASE_URL unset); no synthetic numbers returned.';

  const useConsolidated = dbClient === defaultDb && capabilities.pgConfigured;
  const sharedSjScope = useConsolidated && capabilities.tables.service_jobs
    ? canScopeServiceJobs(filters, capabilities)
    : null;
  const sharedDjScope = useConsolidated && capabilities.tables.dcc_daily_jobs
    ? canScopeDccJobs(filters, capabilities)
    : null;

  const needSj = Boolean(
    useConsolidated &&
    sharedSjScope &&
    sharedSjScope.ok &&
    (checkWidgetVisibility(2, scope) || checkWidgetVisibility(3, scope) || checkWidgetVisibility(4, scope) || checkWidgetVisibility(5, scope))
  );
  const needDj = Boolean(
    useConsolidated &&
    sharedDjScope &&
    sharedDjScope.ok &&
    (checkWidgetVisibility(1, scope) || checkWidgetVisibility(5, scope) || checkWidgetVisibility(6, scope))
  );

  const serviceJobsAggPromise = needSj
    ? (() => {
        const sjJoin = sharedSjScope.joinBookings ? 'LEFT JOIN public.bookings b ON j.booking_id = b.id' : '';
        const sjWhere = sharedSjScope.clauses.length ? `AND ${sharedSjScope.clauses.join(' AND ')}` : '';
        return dbClient.query(
          `SELECT
             COUNT(*) FILTER (WHERE j.status <> 'cancelled' AND COALESCE(j.scheduled_date, (j.created_at AT TIME ZONE 'Asia/Kolkata')::date) = $1::date)::int AS w2_total_jobs,
             COUNT(*) FILTER (WHERE j.status <> 'cancelled' AND COALESCE(j.scheduled_date, (j.created_at AT TIME ZONE 'Asia/Kolkata')::date) = $1::date AND j.service_category = 'car_wash')::int AS w2_car_wash,
             COUNT(*) FILTER (WHERE j.status <> 'cancelled' AND COALESCE(j.scheduled_date, (j.created_at AT TIME ZONE 'Asia/Kolkata')::date) = $1::date AND j.service_category = 'solar')::int AS w2_solar,
             COUNT(*) FILTER (WHERE j.status <> 'cancelled' AND COALESCE(j.scheduled_date, (j.created_at AT TIME ZONE 'Asia/Kolkata')::date) = $1::date AND j.service_category = 'detailing')::int AS w2_detailing,
             COUNT(*) FILTER (WHERE j.status <> 'cancelled' AND COALESCE(j.scheduled_date, (j.created_at AT TIME ZONE 'Asia/Kolkata')::date) = $1::date AND j.status IN ('scheduled', 'assigned', 'enrolled'))::int AS w2_pending,
             COUNT(*) FILTER (WHERE j.status <> 'cancelled' AND COALESCE(j.scheduled_date, (j.created_at AT TIME ZONE 'Asia/Kolkata')::date) = $1::date AND j.status = 'in_progress')::int AS w2_in_progress,
             COUNT(*) FILTER (WHERE j.status <> 'cancelled' AND COALESCE(j.scheduled_date, (j.created_at AT TIME ZONE 'Asia/Kolkata')::date) = $1::date AND j.status IN ('completed', 'verified'))::int AS w2_done,
             COUNT(*) FILTER (WHERE j.assigned_staff_id IS NULL AND j.status IN ('scheduled', 'assigned'))::int AS w3_unassigned_special_jobs,
             COUNT(*) FILTER (WHERE j.scheduled_date IS NOT NULL AND j.scheduled_date < $1::date AND j.status NOT IN ('completed', 'verified', 'cancelled'))::int AS w4_overdue_special_jobs,
             COUNT(*) FILTER (WHERE COALESCE(j.scheduled_date, (j.created_at AT TIME ZONE 'Asia/Kolkata')::date) = $1::date AND j.status = 'in_progress')::int AS w5_in_progress,
             COUNT(*) FILTER (WHERE COALESCE(j.scheduled_date, (j.created_at AT TIME ZONE 'Asia/Kolkata')::date) = $1::date AND j.status = 'completed')::int AS w5_awaiting_verification,
             COUNT(*) FILTER (WHERE COALESCE(j.scheduled_date, (j.created_at AT TIME ZONE 'Asia/Kolkata')::date) = $1::date AND j.status = 'verified')::int AS w5_verified
           FROM public.service_jobs j
           ${sjJoin}
           WHERE j.deleted_at IS NULL ${sjWhere}`,
          [operationalDate, ...sharedSjScope.params]
        );
      })()
    : null;

  const dccJobsAggPromise = needDj
    ? (() => {
        const djJoin = sharedDjScope.joinRoutes ? 'LEFT JOIN public.routes r ON dj.route_id = r.id' : '';
        const djWhere = sharedDjScope.clauses.length ? `AND ${sharedDjScope.clauses.join(' AND ')}` : '';
        return dbClient.query(
          `SELECT
             COUNT(*) FILTER (WHERE dj.job_date = $1::date)::int AS total_jobs,
             COUNT(*) FILTER (WHERE dj.job_date = $1::date AND dj.status = 'auto_generated')::int AS pending_count,
             COUNT(*) FILTER (WHERE dj.job_date = $1::date AND dj.status = 'completed')::int AS completed_count,
             COUNT(*) FILTER (WHERE dj.job_date = $1::date AND dj.status = 'car_not_available')::int AS car_not_available_count,
             COUNT(*) FILTER (WHERE dj.job_date = $1::date AND dj.status = 'missed')::int AS missed_count,
             COUNT(*) FILTER (WHERE dj.job_date = $1::date AND dj.status = 'customer_skipped')::int AS customer_skipped_count,
             COUNT(*) FILTER (WHERE dj.job_date >= ($1::date - INTERVAL '6 days') AND dj.job_date <= $1::date AND dj.status = 'car_not_available')::int AS cna_7d
           FROM public.dcc_daily_jobs dj
           ${djJoin}
           WHERE dj.job_date >= ($1::date - INTERVAL '6 days')
             AND dj.job_date <= $1::date
             AND ${ACTIVE_DCC_JOB_VALIDITY_SQL}
             ${djWhere}`,
          [operationalDate, ...sharedDjScope.params]
        );
      })()
    : null;

  const widgets = await Promise.all([
    (async () => {
  // -------------------------------------------------------------------------
  // WIDGET 1: Today's DCC Expected Work
  // -------------------------------------------------------------------------
  const w1Meta = {
    number: 1,
    key: 'todays_dcc_expected_work',
    title: "Today's DCC Expected Work",
    description: 'Expected daily car cleaning occurrences for today (Asia/Kolkata)',
    canonicalSource: 'dccRecurrenceService / work_occurrences (053/054)',
    drillDown: { label: 'Open Daily Cleaning Status', route: '/operations', vanillaTab: 'cleanReports' }
  };
  if (!checkWidgetVisibility(1, scope)) {
    return (buildRestrictedWidget(w1Meta));
  } else if (!capabilities.pgConfigured || !capabilities.tables.dcc_daily_jobs) {
    return (buildScopeErrorWidget({
      ...w1Meta,
      reason: capabilities.pgConfigured ? 'public.dcc_daily_jobs table not available' : noDbReason,
      missingDependencies: ['053_phase4_booking_calendar_slots.sql', '054_phase5_contract_management.sql']
    }));
  } else {
    const sc = canScopeDccJobs(filters, capabilities);
    if (!sc.ok) {
      return (buildScopeErrorWidget({ ...w1Meta, reason: sc.reason, missingDependencies: ['050_phase2_platform_foundation.sql'] }));
    } else {
      const joinSql = sc.joinRoutes ? 'LEFT JOIN public.routes r ON dj.route_id = r.id' : '';
      const whereExtra = sc.clauses.length ? `AND ${sc.clauses.join(' AND ')}` : '';
      const res = dccJobsAggPromise
        ? await dccJobsAggPromise
        : await dbClient.query(
            `SELECT
               COUNT(*)::int AS total_jobs,
               COUNT(*) FILTER (WHERE dj.status = 'auto_generated')::int AS pending_count,
               COUNT(*) FILTER (WHERE dj.status = 'completed')::int AS completed_count,
               COUNT(*) FILTER (WHERE dj.status = 'car_not_available')::int AS car_not_available_count,
               COUNT(*) FILTER (WHERE dj.status = 'missed')::int AS missed_count
             FROM public.dcc_daily_jobs dj
             ${joinSql}
             WHERE dj.job_date = $1::date
               AND ${ACTIVE_DCC_JOB_VALIDITY_SQL}
               ${whereExtra}`,
            [operationalDate, ...sc.params]
          );
      const row = (res.rows && res.rows[0]) || {};
      const hasCanonical054 = Boolean(capabilities.tables.contracts && capabilities.tables.work_occurrences);
      return ({
        ...w1Meta,
        actualSource: 'postgresql:public.dcc_daily_jobs',
        visibility: 'visible',
        status: hasCanonical054 ? 'available' : 'partial',
        unavailableReason: hasCanonical054
          ? null
          : 'Counts reflect live dcc_daily_jobs in PostgreSQL; canonical anniversary-cycle & closure-adjusted work_occurrences (053/054) are not yet migrated.',
        missingDependencies: hasCanonical054 ? [] : ['053_phase4_booking_calendar_slots.sql', '054_phase5_contract_management.sql'],
        metrics: {
          totalJobs: Number(row.total_jobs || 0),
          pending: Number(row.pending_count || 0),
          completed: Number(row.completed_count || 0),
          carNotAvailable: Number(row.car_not_available_count || 0),
          missed: Number(row.missed_count || 0)
        }
      });
    }
  }

    })(),
    (async () => {
  // -------------------------------------------------------------------------
  // WIDGET 2: Today's Other Service Bookings
  // -------------------------------------------------------------------------
  const w2Meta = {
    number: 2,
    key: 'todays_other_bookings',
    title: "Today's Other Service Bookings",
    description: 'Scheduled Car Wash, Detailing, and Solar jobs due today (non-DCC)',
    canonicalSource: 'unifiedBookingService / work_occurrences (053)',
    drillDown: { label: 'Open Other Cleaning Status', route: '/operations', vanillaTab: 'specialJobs' }
  };
  if (!checkWidgetVisibility(2, scope)) {
    return (buildRestrictedWidget(w2Meta));
  } else if (!capabilities.pgConfigured || !capabilities.tables.service_jobs) {
    return (buildScopeErrorWidget({
      ...w2Meta,
      reason: capabilities.pgConfigured ? 'public.service_jobs table not available' : noDbReason,
      missingDependencies: ['053_phase4_booking_calendar_slots.sql']
    }));
  } else {
    const sc = canScopeServiceJobs(filters, capabilities);
    if (!sc.ok) {
      return (buildScopeErrorWidget({ ...w2Meta, reason: sc.reason, missingDependencies: ['050_phase2_platform_foundation.sql'] }));
    } else {
      const joinSql = sc.joinBookings ? 'LEFT JOIN public.bookings b ON j.booking_id = b.id' : '';
      const whereExtra = sc.clauses.length ? `AND ${sc.clauses.join(' AND ')}` : '';
      const res = serviceJobsAggPromise
        ? await serviceJobsAggPromise
        : await dbClient.query(
            `SELECT
               COUNT(*)::int AS total_jobs,
               COUNT(*) FILTER (WHERE j.service_category = 'car_wash')::int AS car_wash_count,
               COUNT(*) FILTER (WHERE j.service_category = 'solar')::int AS solar_count,
               COUNT(*) FILTER (WHERE j.service_category = 'detailing')::int AS detailing_count,
               COUNT(*) FILTER (WHERE j.status IN ('scheduled', 'assigned', 'enrolled'))::int AS pending_count,
               COUNT(*) FILTER (WHERE j.status = 'in_progress')::int AS in_progress_count,
               COUNT(*) FILTER (WHERE j.status IN ('completed', 'verified'))::int AS done_count
             FROM public.service_jobs j
             ${joinSql}
             WHERE j.deleted_at IS NULL
               AND j.status <> 'cancelled'
               AND COALESCE(j.scheduled_date, (j.created_at AT TIME ZONE 'Asia/Kolkata')::date) = $1::date
               ${whereExtra}`,
            [operationalDate, ...sc.params]
          );
      const row = (res.rows && res.rows[0]) || {};
      const has053 = Boolean(capabilities.tables.work_occurrences);
      return ({
        ...w2Meta,
        actualSource: 'postgresql:public.service_jobs',
        visibility: 'visible',
        status: has053 ? 'available' : 'partial',
        unavailableReason: has053
          ? null
          : 'Counts reflect live service_jobs in PostgreSQL; canonical slot-backed work_occurrences (053) are not yet migrated.',
        missingDependencies: has053 ? [] : ['053_phase4_booking_calendar_slots.sql'],
        metrics: {
          totalJobs: Number(serviceJobsAggPromise ? row.w2_total_jobs : row.total_jobs || 0),
          carWash: Number(serviceJobsAggPromise ? row.w2_car_wash : row.car_wash_count || 0),
          solar: Number(serviceJobsAggPromise ? row.w2_solar : row.solar_count || 0),
          detailing: Number(serviceJobsAggPromise ? row.w2_detailing : row.detailing_count || 0),
          pending: Number(serviceJobsAggPromise ? row.w2_pending : row.pending_count || 0),
          inProgress: Number(serviceJobsAggPromise ? row.w2_in_progress : row.in_progress_count || 0),
          done: Number(serviceJobsAggPromise ? row.w2_done : row.done_count || 0)
        }
      });
    }
  }

    })(),
    (async () => {
  // -------------------------------------------------------------------------
  // WIDGET 3: Unassigned Work Queue
  // -------------------------------------------------------------------------
  const w3Meta = {
    number: 3,
    key: 'unassigned_work_queue',
    title: 'Unassigned Work Queue',
    description: 'Unassigned special jobs and un-routed active DCC vehicles',
    canonicalSource: 'staffOperationsService (053/056) + routesRepo.getUnassignedDccVehicles',
    drillDown: { label: 'Assign Bookings & Routes', route: '/bookings', vanillaTab: 'serviceAssign' }
  };
  if (!checkWidgetVisibility(3, scope)) {
    return (buildRestrictedWidget(w3Meta));
  } else if (!capabilities.pgConfigured || !capabilities.tables.service_jobs || !capabilities.tables.bookings) {
    return (buildScopeErrorWidget({
      ...w3Meta,
      reason: capabilities.pgConfigured ? 'Required service_jobs/bookings tables not available' : noDbReason,
      missingDependencies: ['053_phase4_booking_calendar_slots.sql', '056_phase7_workforce_attendance_payroll.sql']
    }));
  } else {
    const sjScope = canScopeServiceJobs(filters, capabilities, { paramOffset: 0 });
    const bkScope = canScopeBookingsTable(filters, capabilities, { paramOffset: 1 });
    if (!sjScope.ok || !bkScope.ok) {
      return (buildScopeErrorWidget({
        ...w3Meta,
        reason: (!sjScope.ok ? sjScope.reason : bkScope.reason),
        missingDependencies: ['050_phase2_platform_foundation.sql']
      }));
    } else {
      const sjJoin = sjScope.joinBookings ? 'LEFT JOIN public.bookings b ON j.booking_id = b.id' : '';
      const sjWhere = sjScope.clauses.length ? `AND ${sjScope.clauses.join(' AND ')}` : '';
      const bkWhere = bkScope.whereSql ? `AND ${bkScope.whereSql}` : '';

      const [unassignedJobsRes, unassignedDccRes] = await Promise.all([
        serviceJobsAggPromise
          ? serviceJobsAggPromise
          : dbClient.query(
              `SELECT COUNT(*)::int AS unassigned_special_jobs
               FROM public.service_jobs j
               ${sjJoin}
               WHERE j.deleted_at IS NULL
                 AND j.assigned_staff_id IS NULL
                 AND j.status IN ('scheduled', 'assigned')
                 ${sjWhere}`,
              sjScope.params
            ),
        dbClient.query(
          `SELECT COUNT(DISTINCT b.vehicle_id)::int AS unrouted_dcc_vehicles
           FROM public.bookings b
           JOIN public.vehicles v ON b.vehicle_id = v.id AND v.deleted_at IS NULL AND v.is_active = TRUE
           JOIN public.customers c ON v.customer_id = c.id AND c.deleted_at IS NULL
           LEFT JOIN public.services svc ON b.service_id = svc.id
           LEFT JOIN public.packages pkg ON b.package_id = pkg.id
           WHERE b.status = 'active'
             AND b.asset_type = 'vehicle'
             AND b.vehicle_id IS NOT NULL
             AND b.start_date <= $1::date
             AND (b.end_date IS NULL OR b.end_date >= $1::date)
             AND (
               b.frequency IN ('daily', 'alternate')
               OR svc.category = 'dcc'
               OR pkg.name ILIKE '%DCC%'
               OR pkg.name ILIKE '%Daily Car Cleaning%'
             )
             AND NOT EXISTS (
               SELECT 1 FROM public.route_stops rs
               JOIN public.routes r ON rs.route_id = r.id
               WHERE rs.is_active = TRUE
                 AND r.is_active = TRUE
                 AND r.staff_id IS NOT NULL
                 AND (rs.booking_id = b.id OR rs.vehicle_id = b.vehicle_id)
             )
             ${bkWhere}`,
          [operationalDate, ...bkScope.params]
        )
      ]);
      const unassignedSpecialJobs = Number((unassignedJobsRes.rows && unassignedJobsRes.rows[0] && (serviceJobsAggPromise ? unassignedJobsRes.rows[0].w3_unassigned_special_jobs : unassignedJobsRes.rows[0].unassigned_special_jobs)) || 0);
      const unroutedDccVehicles = Number((unassignedDccRes.rows && unassignedDccRes.rows[0] && unassignedDccRes.rows[0].unrouted_dcc_vehicles) || 0);
      const hasV1 = Boolean(capabilities.tables.work_occurrences);
      return ({
        ...w3Meta,
        actualSource: 'postgresql:public.service_jobs + public.bookings + public.route_stops',
        visibility: 'visible',
        status: hasV1 ? 'available' : 'partial',
        unavailableReason: hasV1
          ? null
          : 'Counts reflect service_jobs and un-routed DCC bookings in PostgreSQL; canonical work_assignments (053/056) are not yet migrated.',
        missingDependencies: hasV1 ? [] : ['053_phase4_booking_calendar_slots.sql', '056_phase7_workforce_attendance_payroll.sql'],
        metrics: {
          totalUnassigned: unassignedSpecialJobs + unroutedDccVehicles,
          unassignedSpecialJobs,
          unroutedDccVehicles
        }
      });
    }
  }

    })(),
    (async () => {
  // -------------------------------------------------------------------------
  // WIDGET 4: Overdue & Carry-Forward Work
  // -------------------------------------------------------------------------
  const w4Meta = {
    number: 4,
    key: 'overdue_and_carry_forward',
    title: 'Overdue & Carry-Forward Work',
    description: 'Overdue non-DCC service jobs and DCC company-missed carry-forward obligations',
    canonicalSource: 'dccRecurrenceService / dcc_carry_forwards (054) + service_jobs',
    drillDown: { label: 'Review Operations Exceptions', route: '/operations', vanillaTab: 'cleanReports' }
  };
  if (!checkWidgetVisibility(4, scope)) {
    return (buildRestrictedWidget(w4Meta));
  } else if (!capabilities.pgConfigured || !capabilities.tables.service_jobs) {
    return (buildScopeErrorWidget({
      ...w4Meta,
      reason: capabilities.pgConfigured ? 'public.service_jobs table not available' : noDbReason,
      missingDependencies: ['054_phase5_contract_management.sql']
    }));
  } else {
    const sjScope = canScopeServiceJobs(filters, capabilities);
    if (!sjScope.ok) {
      return (buildScopeErrorWidget({ ...w4Meta, reason: sjScope.reason, missingDependencies: ['050_phase2_platform_foundation.sql'] }));
    } else {
      const sjJoin = sjScope.joinBookings ? 'LEFT JOIN public.bookings b ON j.booking_id = b.id' : '';
      const sjWhere = sjScope.clauses.length ? `AND ${sjScope.clauses.join(' AND ')}` : '';
      const hasCarryForward = Boolean(capabilities.tables.carry_forward_obligations);
      const [res, cfRes] = await Promise.all([
        serviceJobsAggPromise
          ? serviceJobsAggPromise
          : dbClient.query(
              `SELECT COUNT(*)::int AS overdue_special_jobs
               FROM public.service_jobs j
               ${sjJoin}
               WHERE j.deleted_at IS NULL
                 AND j.scheduled_date IS NOT NULL
                 AND j.scheduled_date < $1::date
                 AND j.status NOT IN ('completed', 'verified', 'cancelled')
                 ${sjWhere}`,
              [operationalDate, ...sjScope.params]
            ),
        hasCarryForward
          ? dbClient.query(`SELECT COUNT(*)::int AS pending_cf FROM public.carry_forward_obligations WHERE status = 'pending'`)
          : Promise.resolve(null)
      ]);
      const overdueSpecialJobs = Number((res.rows && res.rows[0] && (serviceJobsAggPromise ? res.rows[0].w4_overdue_special_jobs : res.rows[0].overdue_special_jobs)) || 0);
      const carryForwardPending = cfRes ? Number((cfRes.rows && cfRes.rows[0] && cfRes.rows[0].pending_cf) || 0) : null;
      return ({
        ...w4Meta,
        actualSource: hasCarryForward
          ? 'postgresql:public.service_jobs + public.carry_forward_obligations'
          : 'postgresql:public.service_jobs (carry_forward_obligations not yet integrated)',
        visibility: 'visible',
        status: hasCarryForward ? 'available' : 'partial',
        unavailableReason: hasCarryForward
          ? null
          : 'Overdue special jobs come from PostgreSQL service_jobs; carry-forward ledger (053 carry_forward_obligations) is not yet migrated to PostgreSQL.',
        missingDependencies: hasCarryForward ? [] : ['053_phase4_booking_calendar_slots.sql'],
        metrics: {
          overdueSpecialJobs,
          carryForwardPending,
          carryForwardStatus: hasCarryForward ? 'available' : 'unavailable'
        }
      });
    }
  }

    })(),
    (async () => {
  // -------------------------------------------------------------------------
  // WIDGET 5: Work in Progress & Completed Work
  // -------------------------------------------------------------------------
  const w5Meta = {
    number: 5,
    key: 'wip_and_completed_work',
    title: 'Work in Progress & Completed Work',
    description: 'Live execution progress separating performed vs admin-verified completions',
    canonicalSource: 'work_occurrences (053) + dcc_daily_jobs + service_jobs',
    drillDown: { label: 'Verify Completed Work', route: '/operations', vanillaTab: 'specialJobs' }
  };
  if (!checkWidgetVisibility(5, scope)) {
    return (buildRestrictedWidget(w5Meta));
  } else if (!capabilities.pgConfigured || !capabilities.tables.service_jobs || !capabilities.tables.dcc_daily_jobs) {
    return (buildScopeErrorWidget({
      ...w5Meta,
      reason: capabilities.pgConfigured ? 'service_jobs/dcc_daily_jobs tables not available' : noDbReason,
      missingDependencies: ['053_phase4_booking_calendar_slots.sql']
    }));
  } else {
    const sjScope = canScopeServiceJobs(filters, capabilities);
    const djScope = canScopeDccJobs(filters, capabilities);
    if (!sjScope.ok || !djScope.ok) {
      return (buildScopeErrorWidget({
        ...w5Meta,
        reason: (!sjScope.ok ? sjScope.reason : djScope.reason),
        missingDependencies: ['050_phase2_platform_foundation.sql']
      }));
    } else {
      const sjJoin = sjScope.joinBookings ? 'LEFT JOIN public.bookings b ON j.booking_id = b.id' : '';
      const sjWhere = sjScope.clauses.length ? `AND ${sjScope.clauses.join(' AND ')}` : '';
      const djJoin = djScope.joinRoutes ? 'LEFT JOIN public.routes r ON dj.route_id = r.id' : '';
      const djWhere = djScope.clauses.length ? `AND ${djScope.clauses.join(' AND ')}` : '';
      const [sjRes, djRes] = await Promise.all([
        serviceJobsAggPromise
          ? serviceJobsAggPromise
          : dbClient.query(
              `SELECT
                 COUNT(*) FILTER (WHERE j.status = 'in_progress')::int AS in_progress,
                 COUNT(*) FILTER (WHERE j.status = 'completed')::int AS awaiting_verification,
                 COUNT(*) FILTER (WHERE j.status = 'verified')::int AS verified
               FROM public.service_jobs j
               ${sjJoin}
               WHERE j.deleted_at IS NULL
                 AND COALESCE(j.scheduled_date, (j.created_at AT TIME ZONE 'Asia/Kolkata')::date) = $1::date
                 ${sjWhere}`,
              [operationalDate, ...sjScope.params]
            ),
        dccJobsAggPromise
          ? dccJobsAggPromise
          : dbClient.query(
              `SELECT COUNT(*) FILTER (WHERE dj.status = 'completed')::int AS dcc_completed
               FROM public.dcc_daily_jobs dj
               ${djJoin}
               WHERE dj.job_date = $1::date ${djWhere}`,
              [operationalDate, ...djScope.params]
            )
      ]);
      const sjRow = (sjRes.rows && sjRes.rows[0]) || {};
      const djRow = (djRes.rows && djRes.rows[0]) || {};
      const has053 = Boolean(capabilities.tables.work_occurrences);
      return ({
        ...w5Meta,
        actualSource: 'postgresql:public.service_jobs + public.dcc_daily_jobs',
        visibility: 'visible',
        status: has053 ? 'available' : 'partial',
        unavailableReason: has053
          ? null
          : 'Live counts read from service_jobs & dcc_daily_jobs; unified work_occurrences (053) is not yet migrated.',
        missingDependencies: has053 ? [] : ['053_phase4_booking_calendar_slots.sql'],
        metrics: {
          inProgressSpecialJobs: Number((serviceJobsAggPromise ? sjRow.w5_in_progress : sjRow.in_progress) || 0),
          awaitingVerificationSpecialJobs: Number((serviceJobsAggPromise ? sjRow.w5_awaiting_verification : sjRow.awaiting_verification) || 0),
          verifiedSpecialJobs: Number((serviceJobsAggPromise ? sjRow.w5_verified : sjRow.verified) || 0),
          completedDccJobsToday: Number((dccJobsAggPromise ? djRow.completed_count : djRow.dcc_completed) || 0)
        }
      });
    }
  }

    })(),
    (async () => {
  // -------------------------------------------------------------------------
  // WIDGET 6: Customer Unavailable / Skipped Exceptions
  // -------------------------------------------------------------------------
  const w6Meta = {
    number: 6,
    key: 'customer_unavailable_and_skipped',
    title: 'Customer Unavailable / Skipped Exceptions',
    description: 'Distinct customer_unavailable vs customer_skipped outcomes & repeat-streak vehicles',
    canonicalSource: 'dccRecurrenceService (054) + dcc_daily_jobs',
    drillDown: { label: 'Inspect DCC Exceptions', route: '/operations', vanillaTab: 'cleanReports' }
  };
  if (!checkWidgetVisibility(6, scope)) {
    return (buildRestrictedWidget(w6Meta));
  } else if (!capabilities.pgConfigured || !capabilities.tables.dcc_daily_jobs) {
    return (buildScopeErrorWidget({
      ...w6Meta,
      reason: capabilities.pgConfigured ? 'public.dcc_daily_jobs table not available' : noDbReason,
      missingDependencies: ['054_phase5_contract_management.sql']
    }));
  } else {
    const djScope = canScopeDccJobs(filters, capabilities);
    if (!djScope.ok) {
      return (buildScopeErrorWidget({ ...w6Meta, reason: djScope.reason, missingDependencies: ['050_phase2_platform_foundation.sql'] }));
    } else {
      const djJoin = djScope.joinRoutes ? 'LEFT JOIN public.routes r ON dj.route_id = r.id' : '';
      const djWhere = djScope.clauses.length ? `AND ${djScope.clauses.join(' AND ')}` : '';
      const has054 = Boolean(capabilities.tables.contracts && capabilities.tables.work_occurrences);
      const [todayRes, streakRes, skRes] = await Promise.all([
        dccJobsAggPromise
          ? dccJobsAggPromise
          : dbClient.query(
              `SELECT
                 COUNT(*) FILTER (WHERE dj.job_date = $1::date AND dj.status = 'car_not_available')::int AS cna_today,
                 COUNT(*) FILTER (WHERE dj.job_date = $1::date AND dj.status = 'customer_skipped')::int AS csk_today,
                 COUNT(*) FILTER (WHERE dj.job_date >= ($1::date - INTERVAL '6 days') AND dj.job_date <= $1::date AND dj.status = 'car_not_available')::int AS cna_7d
               FROM public.dcc_daily_jobs dj
               ${djJoin}
               WHERE dj.job_date >= ($1::date - INTERVAL '6 days')
                 AND dj.job_date <= $1::date
                 AND ${ACTIVE_DCC_JOB_VALIDITY_SQL}
                 ${djWhere}`,
              [operationalDate, ...djScope.params]
            ),
        dbClient.query(
          `SELECT COUNT(*)::int AS repeat_cna_vehicles
           FROM (
             SELECT dj.vehicle_id
             FROM public.dcc_daily_jobs dj
             ${djJoin}
             WHERE dj.job_date >= ($1::date - INTERVAL '2 days')
               AND dj.job_date <= $1::date
               AND dj.status = 'car_not_available'
               ${djWhere}
             GROUP BY dj.vehicle_id
             HAVING COUNT(*) >= 2
           ) sub`,
          [operationalDate, ...djScope.params]
        ),
        has054
          ? dbClient.query(
              `SELECT COUNT(*)::int AS skipped_today
               FROM public.work_occurrences
               WHERE scheduled_date = $1::date
                 AND work_status IN ('customer_skipped', 'customer_unavailable')`,
              [operationalDate]
            )
          : Promise.resolve(null)
      ]);
      const tRow = (todayRes.rows && todayRes.rows[0]) || {};
      const sRow = (streakRes.rows && streakRes.rows[0]) || {};
      const djSkippedToday = Number((dccJobsAggPromise ? tRow.customer_skipped_count : tRow.csk_today) || 0);
      const woSkippedToday = skRes ? Number((skRes.rows && skRes.rows[0] && skRes.rows[0].skipped_today) || 0) : 0;
      const customerSkippedToday = Math.max(djSkippedToday, woSkippedToday);
      return ({
        ...w6Meta,
        actualSource: has054 ? 'postgresql:public.dcc_daily_jobs + public.work_occurrences' : 'postgresql:public.dcc_daily_jobs',
        visibility: 'visible',
        status: has054 ? 'available' : 'partial',
        unavailableReason: has054
          ? null
          : 'car_not_available & customer_skipped metrics come from PostgreSQL dcc_daily_jobs; work_occurrences (054) is not yet migrated.',
        missingDependencies: has054 ? [] : ['054_phase5_contract_management.sql'],
        metrics: {
          customerUnavailableToday: Number((dccJobsAggPromise ? tRow.car_not_available_count : tRow.cna_today) || 0),
          customerUnavailable7d: Number(tRow.cna_7d || 0),
          repeatUnavailableVehicles: Number(sRow.repeat_cna_vehicles || 0),
          customerSkippedToday,
          customerSkippedStatus: 'available'
        }
      });
    }
  }

    })(),
    (async () => {
  // -------------------------------------------------------------------------
  // WIDGET 7: Staff Attendance & Availability
  // -------------------------------------------------------------------------
  const w7Meta = {
    number: 7,
    key: 'staff_attendance_and_availability',
    title: 'Staff Attendance & Availability',
    description: 'Active field crew vs checked-in, checked-out, leave, weekly-off & missing punches',
    canonicalSource: 'attendanceShiftService (056) + staff_attendance_logs (045)',
    drillDown: { label: 'Open Staff & Attendance', route: '/staff', vanillaTab: 'workforcePayroll' }
  };
  if (!checkWidgetVisibility(7, scope)) {
    return (buildRestrictedWidget(w7Meta));
  } else if (!capabilities.pgConfigured || !capabilities.tables.staff || !capabilities.tables.staff_attendance_logs) {
    return (buildScopeErrorWidget({
      ...w7Meta,
      reason: capabilities.pgConfigured ? 'staff / staff_attendance_logs tables not available' : noDbReason,
      missingDependencies: ['056_phase7_workforce_attendance_payroll.sql']
    }));
  } else {
    const stScope = canScopeStaff(filters, capabilities);
    if (!stScope.ok) {
      return (buildScopeErrorWidget({ ...w7Meta, reason: stScope.reason, missingDependencies: ['050_phase2_platform_foundation.sql'] }));
    } else {
      const stWhere = stScope.clauses.length ? `AND ${stScope.clauses.join(' AND ')}` : '';
      const has056 = Boolean(capabilities.tables.leave_requests && capabilities.tables.shift_definitions);
      const [res, extraRes] = await Promise.all([
        dbClient.query(
          `SELECT
             COUNT(DISTINCT s.id)::int AS active_staff_total,
             COUNT(DISTINCT s.id) FILTER (WHERE al.checkin_at IS NOT NULL)::int AS checked_in_count,
             COUNT(DISTINCT s.id) FILTER (WHERE al.checkout_at IS NOT NULL)::int AS checked_out_count,
             COUNT(DISTINCT s.id) FILTER (WHERE al.status = 'on_leave')::int AS on_leave_count,
             COUNT(DISTINCT s.id) FILTER (WHERE al.status = 'weekly_off')::int AS weekly_off_count,
             COUNT(DISTINCT s.id) FILTER (WHERE al.status = 'absent')::int AS absent_count,
             COUNT(DISTINCT s.id) FILTER (WHERE al.checkin_at IS NOT NULL AND al.checkout_at IS NULL)::int AS open_punch_count,
             COUNT(DISTINCT s.id) FILTER (WHERE al.checkin_geofence_status = 'outside' OR al.checkout_geofence_status = 'outside')::int AS outside_geofence_count,
             COUNT(DISTINCT s.id) FILTER (WHERE al.id IS NULL)::int AS unlogged_count
           FROM public.staff s
           LEFT JOIN public.staff_attendance_logs al
             ON al.staff_id = s.id AND al.attendance_date = $1::date
           WHERE s.deleted_at IS NULL AND s.is_active = TRUE ${stWhere}`,
          [operationalDate, ...stScope.params]
        ),
        has056
          ? dbClient.query(
              `SELECT
                 COUNT(DISTINCT s.id) FILTER (WHERE s.employment_status = 'training')::int AS training_cnt,
                 COUNT(DISTINCT s.id) FILTER (WHERE al.is_late = TRUE)::int AS late_cnt
               FROM public.staff s
               LEFT JOIN public.staff_attendance_logs al
                 ON al.staff_id = s.id AND al.attendance_date = $1::date
               WHERE s.deleted_at IS NULL ${stWhere}`,
              [operationalDate, ...stScope.params]
            )
          : Promise.resolve(null)
      ]);
      const row = (res.rows && res.rows[0]) || {};
      const trainingCount = extraRes ? Number(extraRes.rows[0]?.training_cnt || 0) : null;
      const lateCount = extraRes ? Number(extraRes.rows[0]?.late_cnt || 0) : null;
      return ({
        ...w7Meta,
        actualSource: has056 ? 'postgresql:public.staff + public.staff_attendance_logs + public.leave_requests' : 'postgresql:public.staff + public.staff_attendance_logs',
        visibility: 'visible',
        status: has056 ? 'available' : 'partial',
        unavailableReason: has056
          ? null
          : 'Live punch/attendance metrics read from PostgreSQL staff_attendance_logs; shift late-arrival & training-day rules (056) are not yet migrated.',
        missingDependencies: has056 ? [] : ['056_phase7_workforce_attendance_payroll.sql'],
        metrics: {
          activeStaffTotal: Number(row.active_staff_total || 0),
          checkedIn: Number(row.checked_in_count || 0),
          checkedOut: Number(row.checked_out_count || 0),
          onLeave: Number(row.on_leave_count || 0),
          weeklyOff: Number(row.weekly_off_count || 0),
          absent: Number(row.absent_count || 0),
          openPunches: Number(row.open_punch_count || 0),
          outsideGeofence: Number(row.outside_geofence_count || 0),
          unloggedStaff: Number(row.unlogged_count || 0),
          trainingCount,
          lateCount
        }
      });
    }
  }

    })(),
    (async () => {
  // -------------------------------------------------------------------------
  // WIDGET 8: Closures & Schedule Conflicts (053 not yet PG-backed)
  // -------------------------------------------------------------------------
  const w8Meta = {
    number: 8,
    key: 'closures_and_schedule_conflicts',
    title: 'Closures & Schedule Conflicts',
    description: 'Operational closures (exclude vs reschedule) and 15-min slot capacity contention',
    canonicalSource: 'operationalCalendarService + slotCapacityService (053)',
    drillDown: { label: 'Open Bookings & Calendar', route: '/bookings', vanillaTab: 'serviceAssign' }
  };
  if (!checkWidgetVisibility(8, scope)) {
    return (buildRestrictedWidget(w8Meta));
  } else if (!capabilities.pgConfigured || !capabilities.tables.operational_closures || !capabilities.tables.operating_hours) {
    return (buildScopeErrorWidget({
      ...w8Meta,
      reason: 'Operational closures and slot capacity tables (053_phase4_booking_calendar_slots.sql) are not yet migrated/wired to PostgreSQL; in-memory store excluded.',
      missingDependencies: ['053_phase4_booking_calendar_slots.sql']
    }));
  } else {
    const [clRes, slotRes] = await Promise.all([
      dbClient.query(
        `SELECT COUNT(*)::int AS active_closures,
                COUNT(*) FILTER (WHERE is_special_working_day = TRUE)::int AS special_working_days
         FROM public.operational_closures
         WHERE start_date <= $1::date AND end_date >= $1::date`,
        [operationalDate]
      ),
      dbClient.query(
        `SELECT COUNT(*)::int AS reserved_slots
         FROM public.slot_reservations
         WHERE slot_date = $1::date AND status IN ('reserved', 'confirmed')`,
        [operationalDate]
      )
    ]);
    return ({
      ...w8Meta,
      actualSource: 'postgresql:public.operational_closures + public.operating_hours + public.slot_reservations',
      visibility: 'visible',
      status: 'available',
      unavailableReason: null,
      missingDependencies: [],
      metrics: {
        activeClosuresToday: Number(clRes.rows[0]?.active_closures || 0),
        specialWorkingDaysToday: Number(clRes.rows[0]?.special_working_days || 0),
        reservedSlotsToday: Number(slotRes.rows[0]?.reserved_slots || 0)
      }
    });
  }

    })(),
    (async () => {
  // -------------------------------------------------------------------------
  // WIDGET 9: Upcoming Solar AMC Visits
  // -------------------------------------------------------------------------
  const w9Meta = {
    number: 9,
    key: 'upcoming_solar_amc_visits',
    title: 'Upcoming Solar AMC Visits',
    description: 'Planned & due Solar Half-Yearly / Annual AMC contract visits (7/14/30d)',
    canonicalSource: 'solarAmcService / contracts + work_occurrences (054)',
    drillDown: { label: 'Open Contracts Suite', route: '/contracts', vanillaTab: 'contracts' }
  };
  if (!checkWidgetVisibility(9, scope)) {
    return (buildRestrictedWidget(w9Meta));
  } else if (!capabilities.pgConfigured || !capabilities.tables.contracts || !capabilities.tables.solar_inspection_records) {
    return (buildScopeErrorWidget({
      ...w9Meta,
      reason: 'Solar AMC contracts and solar_inspection_records tables (054_phase5_contract_management.sql) are not yet migrated/wired to PostgreSQL; in-memory store excluded.',
      missingDependencies: ['054_phase5_contract_management.sql']
    }));
  } else {
    const solRes = await dbClient.query(
      `SELECT
         (SELECT COUNT(*)::int FROM public.contracts WHERE contract_type = 'solar_amc' AND status = 'active') AS active_solar_contracts,
         (SELECT COUNT(*)::int FROM public.work_occurrences wo JOIN public.contracts c ON c.id = wo.contract_id WHERE c.contract_type = 'solar_amc' AND wo.scheduled_date >= $1::date AND wo.scheduled_date <= ($1::date + INTERVAL '30 days') AND wo.work_status NOT IN ('completed', 'cancelled')) AS upcoming_30d_visits,
         (SELECT COUNT(*)::int FROM public.solar_inspection_records WHERE inspected_at >= ($1::date - INTERVAL '30 days')) AS recent_inspections_30d`,
      [operationalDate]
    );
    const sr = solRes.rows[0] || {};
    return ({
      ...w9Meta,
      actualSource: 'postgresql:public.contracts + public.work_occurrences + public.solar_inspection_records',
      visibility: 'visible',
      status: 'available',
      unavailableReason: null,
      missingDependencies: [],
      metrics: {
        activeSolarContracts: Number(sr.active_solar_contracts || 0),
        upcoming30dVisits: Number(sr.upcoming_30d_visits || 0),
        recentInspections30d: Number(sr.recent_inspections_30d || 0)
      }
    });
  }

    })(),
    (async () => {
  // -------------------------------------------------------------------------
  // WIDGET 10: Expiring Packages, Contracts & Entitlements
  // -------------------------------------------------------------------------
  const w10Meta = {
    number: 10,
    key: 'expiring_packages_and_entitlements',
    title: 'Expiring Packages, Contracts & Entitlements',
    description: 'Active bookings expiring within 7 days, expired-still-active anomalies & contract entitlements',
    canonicalSource: 'contractService (054) + entitlementService (052) + bookings',
    drillDown: { label: 'Review Renewals & Contracts', route: '/contracts', vanillaTab: 'contracts' }
  };
  if (!checkWidgetVisibility(10, scope)) {
    return (buildRestrictedWidget(w10Meta));
  } else if (!capabilities.pgConfigured || !capabilities.tables.bookings) {
    return (buildScopeErrorWidget({
      ...w10Meta,
      reason: capabilities.pgConfigured ? 'public.bookings table not available' : noDbReason,
      missingDependencies: ['052_phase3_catalogue_pricing_entitlements.sql', '054_phase5_contract_management.sql']
    }));
  } else {
    const bkScope = canScopeBookingsTable(filters, capabilities, { paramOffset: 1 });
    if (!bkScope.ok) {
      return (buildScopeErrorWidget({ ...w10Meta, reason: bkScope.reason, missingDependencies: ['050_phase2_platform_foundation.sql'] }));
    } else {
      const whereSql = bkScope.whereSql ? `AND ${bkScope.whereSql}` : '';
      const has052054 = Boolean(capabilities.tables.entitlement_accounts && capabilities.tables.contracts);
      const [res, entRes] = await Promise.all([
        dbClient.query(
          `SELECT
             COUNT(*) FILTER (WHERE b.status = 'active')::int AS active_bookings,
             COUNT(*) FILTER (
               WHERE b.status = 'active'
                 AND b.end_date IS NOT NULL
                 AND b.end_date >= $1::date
                 AND b.end_date <= ($1::date + INTERVAL '7 days')
             )::int AS expiring_7d,
             COUNT(*) FILTER (
               WHERE b.status = 'active'
                 AND b.end_date IS NOT NULL
                 AND b.end_date < $1::date
             )::int AS expired_still_active
           FROM public.bookings b
           WHERE 1=1 ${whereSql}`,
          [operationalDate, ...bkScope.params]
        ),
        capabilities.tables.entitlement_accounts
          ? dbClient.query(
              `SELECT COUNT(*)::int AS low_cnt
               FROM public.entitlement_accounts
               WHERE status = 'active' AND remaining_qty <= 1`
            )
          : Promise.resolve(null)
      ]);
      const row = (res.rows && res.rows[0]) || {};
      const lowCreditEntitlements = entRes ? Number((entRes.rows && entRes.rows[0] && entRes.rows[0].low_cnt) || 0) : null;
      return ({
        ...w10Meta,
        actualSource: has052054
          ? 'postgresql:public.bookings + public.entitlement_accounts + public.contracts'
          : 'postgresql:public.bookings',
        visibility: 'visible',
        status: has052054 ? 'available' : 'partial',
        unavailableReason: has052054
          ? null
          : 'Expiring booking counts read from PostgreSQL bookings; canonical entitlement_accounts (052) and contracts (054) are not yet migrated.',
        missingDependencies: has052054 ? [] : ['052_phase3_catalogue_pricing_entitlements.sql', '054_phase5_contract_management.sql'],
        metrics: {
          activeBookings: Number(row.active_bookings || 0),
          expiringRenewals7d: Number(row.expiring_7d || 0),
          expiredStillActive: Number(row.expired_still_active || 0),
          lowCreditEntitlements,
          entitlementsStatus: capabilities.tables.entitlement_accounts ? 'available' : 'unavailable',
          contractsStatus: capabilities.tables.contracts ? 'available' : 'unavailable'
        }
      });
    }
  }

    })(),
    (async () => {
  // -------------------------------------------------------------------------
  // WIDGET 11: Unpaid & Overdue Invoices / Payment Verification
  // -------------------------------------------------------------------------
  const w11Meta = {
    number: 11,
    key: 'unpaid_and_overdue_invoices',
    title: 'Unpaid Dues & Payment Verification',
    description: 'Pending manual payment verifications, active booking dues, confirmed collections & GST invoices',
    canonicalSource: 'receivablesService / gstInvoiceService (055) + paymentsRepo (042/044)',
    drillDown: { label: 'Open Finance & Payments', route: '/finance', vanillaTab: 'payments' }
  };
  if (!checkWidgetVisibility(11, scope)) {
    return (buildRestrictedWidget(w11Meta));
  } else if (!capabilities.pgConfigured || !capabilities.tables.v_payments_effective || !capabilities.tables.bookings) {
    return (buildScopeErrorWidget({
      ...w11Meta,
      reason: capabilities.pgConfigured ? 'Phase 1A payments/bookings views not available' : noDbReason,
      missingDependencies: ['055_phase6_financial_gst_receivables.sql']
    }));
  } else {
    const buScopeOk = filters.isGlobal || (filters.buIds.length === 1 && !cityId && !zoneId);
    const hasBillingDocsTable = Boolean(capabilities.tables.billing_documents || capabilities.tables.invoices);
    if (!buScopeOk && !filters.isGlobal) {
      // Multi-BU aggregation if finance_admin has >1 BU
      if (filters.buIds.length > 0 && !cityId && !zoneId) {
        const kpiList = await Promise.all(
          filters.buIds.map((bu) => paymentsRepo.getFinanceKpis({ businessUnitId: bu, asOfDate: operationalDate }))
        );
        const agg = kpiList.reduce((acc, k) => ({
          confirmedCollections: acc.confirmedCollections + Number(k.confirmed_collections || 0),
          confirmedCount: acc.confirmedCount + Number(k.confirmed_count || 0),
          pendingVerificationAmount: acc.pendingVerificationAmount + Number(k.pending_verification_amount || 0),
          pendingVerificationCount: acc.pendingVerificationCount + Number(k.pending_verification_count || 0),
          unallocatedCreditAmount: acc.unallocatedCreditAmount + Number(k.unallocated_credit_amount || 0),
          activeDuesAmount: acc.activeDuesAmount + Number(k.active_dues_amount || 0),
          activeDuesCount: acc.activeDuesCount + Number(k.active_dues_count || 0),
          openBookingDuesAmount: acc.openBookingDuesAmount + Number(k.open_booking_dues_amount ?? k.active_dues_amount ?? 0),
          openBookingDuesCount: acc.openBookingDuesCount + Number(k.open_booking_dues_count ?? k.active_dues_count ?? 0),
          invoiceOpenAmount: acc.invoiceOpenAmount + Number(k.invoice_open_amount || 0),
          invoiceOpenCount: acc.invoiceOpenCount + Number(k.invoice_open_count || 0),
          overdueInvoicesAmount: acc.overdueInvoicesAmount + Number(k.overdue_invoices_amount || 0),
          overdueInvoicesCount: acc.overdueInvoicesCount + Number(k.overdue_invoices_count || 0),
          totalReceivablesAmount: acc.totalReceivablesAmount + Number(k.total_receivables_amount ?? k.active_dues_amount ?? 0),
          totalReceivablesCount: acc.totalReceivablesCount + Number(k.total_receivables_count ?? k.active_dues_count ?? 0),
          legacyUnverifiedAmount: acc.legacyUnverifiedAmount + Number(k.legacy_unverified_amount || 0),
          legacyUnverifiedCount: acc.legacyUnverifiedCount + Number(k.legacy_unverified_count || 0)
        }), {
          confirmedCollections: 0,
          confirmedCount: 0,
          pendingVerificationAmount: 0,
          pendingVerificationCount: 0,
          unallocatedCreditAmount: 0,
          activeDuesAmount: 0,
          activeDuesCount: 0,
          openBookingDuesAmount: 0,
          openBookingDuesCount: 0,
          invoiceOpenAmount: 0,
          invoiceOpenCount: 0,
          overdueInvoicesAmount: 0,
          overdueInvoicesCount: 0,
          totalReceivablesAmount: 0,
          totalReceivablesCount: 0,
          legacyUnverifiedAmount: 0,
          legacyUnverifiedCount: 0
        });
        return ({
          ...w11Meta,
          actualSource: hasBillingDocsTable
            ? 'postgresql:public.v_payments_effective + public.bookings + public.billing_documents'
            : 'postgresql:public.v_payments_effective + public.bookings',
          visibility: 'visible',
          status: hasBillingDocsTable ? 'available' : 'partial',
          unavailableReason: hasBillingDocsTable
            ? null
            : 'Collections, pending verifications & booking dues read from PostgreSQL Phase 1A/1B subledger; GST invoices & ageing buckets (055) are not yet migrated.',
          missingDependencies: hasBillingDocsTable ? [] : ['055_phase6_financial_gst_receivables.sql'],
          metrics: {
            ...agg,
            overdueInvoicesCount: hasBillingDocsTable ? agg.overdueInvoicesCount : null,
            overdueInvoicesAmount: hasBillingDocsTable ? agg.overdueInvoicesAmount : null,
            gstInvoicesStatus: hasBillingDocsTable ? 'available' : 'unavailable'
          }
        });
      } else {
        return (buildScopeErrorWidget({
          ...w11Meta,
          reason: 'Finance AR requires Business Unit scope; city/zone filtering is not applicable without 055.',
          missingDependencies: ['055_phase6_financial_gst_receivables.sql']
        }));
      }
    } else {
      const buArg = filters.buIds.length === 1 ? filters.buIds[0] : null;
      const k = await paymentsRepo.getFinanceKpis({ businessUnitId: buArg, asOfDate: operationalDate });
      const overdueInvoicesCount = hasBillingDocsTable ? Number(k.overdue_invoices_count || 0) : null;
      const overdueInvoicesAmount = hasBillingDocsTable ? Number(k.overdue_invoices_amount || 0) : null;
      const openBookingDuesAmount = Number(k.open_booking_dues_amount ?? k.active_dues_amount ?? 0);
      const openBookingDuesCount = Number(k.open_booking_dues_count ?? k.active_dues_count ?? 0);
      const invoiceOpenAmount = Number(k.invoice_open_amount || 0);
      const invoiceOpenCount = Number(k.invoice_open_count || 0);
      const totalReceivablesAmount = Number(k.total_receivables_amount ?? (openBookingDuesAmount + invoiceOpenAmount));
      const totalReceivablesCount = Number(k.total_receivables_count ?? (openBookingDuesCount + invoiceOpenCount));
      return ({
        ...w11Meta,
        actualSource: hasBillingDocsTable
          ? 'postgresql:public.v_payments_effective + public.bookings + public.billing_documents'
          : 'postgresql:public.v_payments_effective + public.bookings',
        visibility: 'visible',
        status: hasBillingDocsTable ? 'available' : 'partial',
        unavailableReason: hasBillingDocsTable
          ? null
          : 'Collections, pending verifications & booking dues read from PostgreSQL Phase 1A/1B subledger; GST invoices & ageing buckets (055) are not yet migrated.',
        missingDependencies: hasBillingDocsTable ? [] : ['055_phase6_financial_gst_receivables.sql'],
        metrics: {
          confirmedCollections: Number(k.confirmed_collections || 0),
          confirmedCount: Number(k.confirmed_count || 0),
          pendingVerificationAmount: Number(k.pending_verification_amount || 0),
          pendingVerificationCount: Number(k.pending_verification_count || 0),
          unallocatedCreditAmount: Number(k.unallocated_credit_amount || 0),
          activeDuesAmount: Number(k.active_dues_amount || 0),
          activeDuesCount: Number(k.active_dues_count || 0),
          openBookingDuesAmount,
          openBookingDuesCount,
          invoiceOpenAmount,
          invoiceOpenCount,
          totalReceivablesAmount,
          totalReceivablesCount,
          legacyUnverifiedAmount: Number(k.legacy_unverified_amount || 0),
          legacyUnverifiedCount: Number(k.legacy_unverified_count || 0),
          overdueInvoicesCount,
          overdueInvoicesAmount,
          gstInvoicesStatus: hasBillingDocsTable ? 'available' : 'unavailable'
        }
      });
    }
  }

    })()
  ]);

  // -------------------------------------------------------------------------
  // WIDGET 12: Alerts Requiring Manager Action (Derived from visible PG signals)
  // -------------------------------------------------------------------------
  const alertsPayload = deriveAlertsFromWidgets(widgets, operationalDate);
  const w12Meta = {
    number: 12,
    key: 'alerts_requiring_manager_action',
    title: 'Alerts Requiring Manager Action',
    description: 'Priority action inbox aggregated strictly from verified PostgreSQL signals for your role',
    canonicalSource: 'commandCentreService alerts aggregator',
    drillDown: { label: 'Review Action Alerts', route: '/dashboard', vanillaTab: 'dashboard' }
  };
  if (!checkWidgetVisibility(12, scope)) {
    widgets.push(buildRestrictedWidget(w12Meta));
  } else {
    const anySourceReady = widgets.some((w) => w.status === 'available' || w.status === 'partial');
    const allReady = widgets.every((w) => w.status === 'available' || w.status === 'restricted');
    widgets.push({
      ...w12Meta,
      actualSource: anySourceReady ? 'postgresql:derived_from_widgets_1_to_11' : null,
      visibility: 'visible',
      status: allReady ? 'available' : (anySourceReady ? 'partial' : 'unavailable'),
      unavailableReason: allReady
        ? null
        : (anySourceReady
            ? 'Alerts reflect only PostgreSQL-backed domains; unintegrated domains (052–056) do not emit alerts yet.'
            : noDbReason),
      missingDependencies: allReady ? [] : ['052_phase3_catalogue_pricing_entitlements.sql', '053_phase4_booking_calendar_slots.sql', '054_phase5_contract_management.sql', '055_phase6_financial_gst_receivables.sql', '056_phase7_workforce_attendance_payroll.sql'],
      metrics: anySourceReady
        ? {
            totalAlerts: alertsPayload.alerts.length,
            alerts: alertsPayload.alerts,
            unavailableSourcesCount: alertsPayload.unavailableAlertSources.length
          }
        : null
    });
  }

  const availableWidgets = widgets.filter((w) => w.status === 'available').length;
  const partialWidgets = widgets.filter((w) => w.status === 'partial').length;
  const unavailableWidgets = widgets.filter((w) => w.status === 'unavailable').length;
  const restrictedWidgets = widgets.filter((w) => w.status === 'restricted').length;
  const pendingMigrations = ['050', '051', '052', '053', '054', '055', '056'].filter((m) => {
    if (m === '050') return !capabilities.tables.cities;
    if (m === '051') return !capabilities.tables.cities;
    if (m === '052') return !capabilities.tables.entitlement_accounts;
    if (m === '053') return !capabilities.tables.operational_closures;
    if (m === '054') return !capabilities.tables.contracts;
    if (m === '055') return !capabilities.tables.invoices;
    if (m === '056') return !capabilities.tables.leave_requests;
    return true;
  });

  return {
    operationalDate,
    timezone: 'Asia/Kolkata',
    generatedAt: new Date().toISOString(),
    actor: {
      role: scope.role,
      isSuperadmin: scope.isSuperadmin
    },
    scopeApplied: {
      businessUnitIds: filters.buIds,
      cityIds: filters.cityIds,
      zoneIds: filters.zoneIds,
      routeIds: filters.routeIds
    },
    readiness: {
      overallStatus: !capabilities.pgConfigured
        ? 'database_unavailable'
        : (unavailableWidgets === 0 && partialWidgets === 0 && pendingMigrations.length === 0 ? 'live' : 'foundation_partial'),
      productionReady: capabilities.pgConfigured && unavailableWidgets === 0 && partialWidgets === 0 && pendingMigrations.length === 0,
      pgConfigured: capabilities.pgConfigured,
      totalWidgets: widgets.length,
      availableWidgets,
      partialWidgets,
      unavailableWidgets,
      restrictedWidgets,
      pendingMigrations
    },
    widgets
  };
}

function deriveAlertsFromWidgets(widgets, operationalDate) {
  const alerts = [];
  const unavailableAlertSources = [];
  const byKey = new Map(widgets.map((w) => [w.key, w]));

  for (const w of widgets) {
    if (w.status === 'unavailable') {
      unavailableAlertSources.push({
        widgetKey: w.key,
        title: w.title,
        reason: w.unavailableReason,
        missingDependencies: w.missingDependencies || []
      });
    }
  }

  const w3 = byKey.get('unassigned_work_queue');
  if (w3 && w3.metrics && w3.metrics.totalUnassigned > 0) {
    alerts.push({
      id: 'alert-unassigned-work',
      widgetKey: w3.key,
      severity: 'high',
      title: `${w3.metrics.totalUnassigned} unassigned job(s) / un-routed DCC vehicle(s)`,
      count: w3.metrics.totalUnassigned,
      amount: null,
      actionLabel: 'Assign Staff',
      targetRoute: '/bookings',
      vanillaTab: 'serviceAssign',
      source: w3.actualSource
    });
  }

  const w4 = byKey.get('overdue_and_carry_forward');
  if (w4 && w4.metrics && w4.metrics.overdueSpecialJobs > 0) {
    alerts.push({
      id: 'alert-overdue-special-jobs',
      widgetKey: w4.key,
      severity: 'high',
      title: `${w4.metrics.overdueSpecialJobs} overdue non-DCC service job(s) before ${operationalDate}`,
      count: w4.metrics.overdueSpecialJobs,
      amount: null,
      actionLabel: 'Review Overdue Jobs',
      targetRoute: '/operations',
      vanillaTab: 'specialJobs',
      source: w4.actualSource
    });
  }

  const w5 = byKey.get('wip_and_completed_work');
  if (w5 && w5.metrics && w5.metrics.awaitingVerificationSpecialJobs > 0) {
    alerts.push({
      id: 'alert-awaiting-verify',
      widgetKey: w5.key,
      severity: 'medium',
      title: `${w5.metrics.awaitingVerificationSpecialJobs} completed job(s) awaiting admin verification`,
      count: w5.metrics.awaitingVerificationSpecialJobs,
      amount: null,
      actionLabel: 'Verify Completions',
      targetRoute: '/operations',
      vanillaTab: 'specialJobs',
      source: w5.actualSource
    });
  }

  const w6 = byKey.get('customer_unavailable_and_skipped');
  if (w6 && w6.metrics && w6.metrics.repeatUnavailableVehicles > 0) {
    alerts.push({
      id: 'alert-repeat-cna',
      widgetKey: w6.key,
      severity: 'medium',
      title: `${w6.metrics.repeatUnavailableVehicles} vehicle(s) marked Car Not Available >= 2 days`,
      count: w6.metrics.repeatUnavailableVehicles,
      amount: null,
      actionLabel: 'Review DCC Exceptions',
      targetRoute: '/operations',
      vanillaTab: 'cleanReports',
      source: w6.actualSource
    });
  }

  const w7 = byKey.get('staff_attendance_and_availability');
  if (w7 && w7.metrics && w7.metrics.outsideGeofence > 0) {
    alerts.push({
      id: 'alert-outside-geofence',
      widgetKey: w7.key,
      severity: 'medium',
      title: `${w7.metrics.outsideGeofence} staff punch(es) outside geofence today`,
      count: w7.metrics.outsideGeofence,
      amount: null,
      actionLabel: 'Check Attendance',
      targetRoute: '/staff',
      vanillaTab: 'workforcePayroll',
      source: w7.actualSource
    });
  }

  const w10 = byKey.get('expiring_packages_and_entitlements');
  if (w10 && w10.metrics && w10.metrics.expiredStillActive > 0) {
    alerts.push({
      id: 'alert-expired-still-active',
      widgetKey: w10.key,
      severity: 'high',
      title: `${w10.metrics.expiredStillActive} active booking(s) past end date`,
      count: w10.metrics.expiredStillActive,
      amount: null,
      actionLabel: 'Review Renewals',
      targetRoute: '/contracts',
      vanillaTab: 'contracts',
      source: w10.actualSource
    });
  }

  const w11 = byKey.get('unpaid_and_overdue_invoices');
  if (w11 && w11.metrics && w11.metrics.pendingVerificationCount > 0) {
    alerts.push({
      id: 'alert-pending-payments',
      widgetKey: w11.key,
      severity: 'critical',
      title: `${w11.metrics.pendingVerificationCount} manual/staff payment(s) pending verification`,
      count: w11.metrics.pendingVerificationCount,
      amount: w11.metrics.pendingVerificationAmount,
      actionLabel: 'Verify Payments',
      targetRoute: '/finance',
      vanillaTab: 'payments',
      source: w11.actualSource
    });
  }

  return { alerts, unavailableAlertSources };
}

async function getAlerts(params = {}) {
  const overview = await getOverview(params);
  const w12 = overview.widgets.find((w) => w.key === 'alerts_requiring_manager_action');
  const { alerts, unavailableAlertSources } = deriveAlertsFromWidgets(
    overview.widgets.filter((w) => w.key !== 'alerts_requiring_manager_action'),
    overview.operationalDate
  );
  return {
    operationalDate: overview.operationalDate,
    timezone: overview.timezone,
    generatedAt: overview.generatedAt,
    actor: overview.actor,
    scopeApplied: overview.scopeApplied,
    readiness: overview.readiness,
    status: w12 ? w12.status : 'unavailable',
    alerts,
    unavailableAlertSources
  };
}

module.exports = {
  BASELINE_TABLES,
  CANONICAL_V1_TABLES,
  probeSchemaCapabilities,
  getOverview,
  getAlerts
};
