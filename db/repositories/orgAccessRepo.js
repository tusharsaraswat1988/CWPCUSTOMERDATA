/**
 * Repository for Organizational Hierarchy & Explicit Access Assignments (Objective B)
 * Supports:
 * - business_units -> cities -> zones
 * - user_business_unit_access, user_city_access, user_zone_access
 * - team (staff.reports_to_id) and route access resolution
 */
const db = require('../index');
const orgScopeService = require('../../services/orgScopeService');

async function isTableReady(tableName, client = null) {
  const runner = client || db;
  const res = await runner.query(`SELECT to_regclass($1) IS NOT NULL AS exists`, [`public.${tableName}`]);
  return !!(res.rows[0] && res.rows[0].exists);
}

async function listBusinessUnits({ includeInactive = false } = {}, client = null) {
  const runner = client || db;
  const where = includeInactive ? '' : 'WHERE is_active = TRUE';
  const res = await runner.query(`SELECT * FROM public.business_units ${where} ORDER BY code ASC`);
  return res.rows;
}

async function listCities({ businessUnitId = null, includeInactive = false } = {}, client = null) {
  const runner = client || db;
  if (!(await isTableReady('cities', runner))) return [];
  const clauses = [];
  const params = [];
  if (!includeInactive) clauses.push('is_active = TRUE');
  if (businessUnitId) {
    params.push(businessUnitId);
    clauses.push(`business_unit_id = $${params.length}`);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const res = await runner.query(`SELECT * FROM public.cities ${where} ORDER BY name ASC`, params);
  return res.rows;
}

async function listZones({ cityId = null, includeInactive = false } = {}, client = null) {
  const runner = client || db;
  if (!(await isTableReady('zones', runner))) return [];
  const clauses = [];
  const params = [];
  if (!includeInactive) clauses.push('is_active = TRUE');
  if (cityId) {
    params.push(cityId);
    clauses.push(`city_id = $${params.length}`);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const res = await runner.query(`SELECT * FROM public.zones ${where} ORDER BY name ASC`, params);
  return res.rows;
}

async function grantBusinessUnitAccess({ adminUserId, businessUnitId, roleScope }, client = null) {
  const runner = client || db;
  const res = await runner.query(
    `INSERT INTO public.user_business_unit_access (admin_user_id, business_unit_id, role_scope, is_active)
     VALUES ($1, $2, $3, TRUE)
     ON CONFLICT (admin_user_id, business_unit_id) DO UPDATE SET
       role_scope = EXCLUDED.role_scope,
       is_active = TRUE
     RETURNING *`,
    [adminUserId, businessUnitId, roleScope]
  );
  return res.rows[0] || null;
}

async function revokeBusinessUnitAccess({ adminUserId, businessUnitId }, client = null) {
  const runner = client || db;
  const res = await runner.query(
    `UPDATE public.user_business_unit_access
     SET is_active = FALSE
     WHERE admin_user_id = $1 AND business_unit_id = $2
     RETURNING *`,
    [adminUserId, businessUnitId]
  );
  return res.rows[0] || null;
}

async function grantCityAccess({ adminUserId, cityId, grantedBy = null }, client = null) {
  const runner = client || db;
  const res = await runner.query(
    `INSERT INTO public.user_city_access (admin_user_id, city_id, is_active, granted_by)
     VALUES ($1, $2, TRUE, $3)
     ON CONFLICT (admin_user_id, city_id) DO UPDATE SET
       is_active = TRUE,
       revoked_at = NULL,
       granted_by = COALESCE(EXCLUDED.granted_by, public.user_city_access.granted_by)
     RETURNING *`,
    [adminUserId, cityId, grantedBy]
  );
  return res.rows[0] || null;
}

async function revokeCityAccess({ adminUserId, cityId }, client = null) {
  const runner = client || db;
  const res = await runner.query(
    `UPDATE public.user_city_access
     SET is_active = FALSE, revoked_at = CURRENT_TIMESTAMP
     WHERE admin_user_id = $1 AND city_id = $2
     RETURNING *`,
    [adminUserId, cityId]
  );
  return res.rows[0] || null;
}

async function grantZoneAccess({ adminUserId, zoneId, grantedBy = null }, client = null) {
  const runner = client || db;
  const res = await runner.query(
    `INSERT INTO public.user_zone_access (admin_user_id, zone_id, is_active, granted_by)
     VALUES ($1, $2, TRUE, $3)
     ON CONFLICT (admin_user_id, zone_id) DO UPDATE SET
       is_active = TRUE,
       revoked_at = NULL,
       granted_by = COALESCE(EXCLUDED.granted_by, public.user_zone_access.granted_by)
     RETURNING *`,
    [adminUserId, zoneId, grantedBy]
  );
  return res.rows[0] || null;
}

async function revokeZoneAccess({ adminUserId, zoneId }, client = null) {
  const runner = client || db;
  const res = await runner.query(
    `UPDATE public.user_zone_access
     SET is_active = FALSE, revoked_at = CURRENT_TIMESTAMP
     WHERE admin_user_id = $1 AND zone_id = $2
     RETURNING *`,
    [adminUserId, zoneId]
  );
  return res.rows[0] || null;
}

/**
 * Resolves an actor's authoritative D-17 scope from DB assignment tables.
 * Fails closed: returns empty assignment sets if tables or rows are absent.
 */
async function resolveActorScopeFromDb(actor = {}, client = null) {
  const runner = client || db;
  const role = orgScopeService.normalizeRole(actor.role || actor.adminRole);
  if (role === 'superadmin') {
    return orgScopeService.buildActorScope({ ...actor, role });
  }

  const adminUserId = actor.adminId || actor.adminUserId || actor.id || null;
  const isUuid = adminUserId && /^[0-9a-f]{8}-[0-9a-f]{4}/i.test(String(adminUserId));
  const businessUnitIds = [];
  const cityIds = [];
  const zoneIds = [];

  if (isUuid) {
    if (await isTableReady('user_business_unit_access', runner)) {
      const buRes = await runner.query(
        `SELECT business_unit_id FROM public.user_business_unit_access WHERE admin_user_id = $1 AND is_active = TRUE`,
        [adminUserId]
      );
      for (const r of buRes.rows) businessUnitIds.push(r.business_unit_id);
    }
    if (await isTableReady('user_city_access', runner)) {
      const cityRes = await runner.query(
        `SELECT city_id FROM public.user_city_access WHERE admin_user_id = $1 AND is_active = TRUE`,
        [adminUserId]
      );
      for (const r of cityRes.rows) cityIds.push(r.city_id);
    }
    if (await isTableReady('user_zone_access', runner)) {
      const zoneRes = await runner.query(
        `SELECT zone_id FROM public.user_zone_access WHERE admin_user_id = $1 AND is_active = TRUE`,
        [adminUserId]
      );
      for (const r of zoneRes.rows) zoneIds.push(r.zone_id);
    }
  }

  return orgScopeService.buildActorScope({
    ...actor,
    role,
    businessUnitIds,
    cityIds,
    zoneIds
  });
}

/**
 * Resolves staff/supervisor team, route, and active work assignment IDs from DB.
 */
async function resolveStaffTeamAndRouteScope(staffId, client = null) {
  const runner = client || db;
  const teamIds = [];
  const routeIds = [];
  const assignedWorkIds = [];

  if (!staffId) return { teamIds, routeIds, assignedWorkIds };

  const teamRes = await runner.query(
    `SELECT id FROM public.staff WHERE reports_to_id = $1 AND deleted_at IS NULL`,
    [staffId]
  ).catch(() => ({ rows: [] }));
  for (const r of teamRes.rows) teamIds.push(r.id);

  const routeRes = await runner.query(
    `SELECT DISTINCT route_id FROM public.route_stops WHERE assigned_staff_id = $1 AND is_active = TRUE`,
    [staffId]
  ).catch(() => ({ rows: [] }));
  for (const r of routeRes.rows) routeIds.push(r.route_id);

  const jobRes = await runner.query(
    `SELECT id FROM public.service_jobs WHERE assigned_staff_id = $1 AND deleted_at IS NULL AND status NOT IN ('cancelled')`,
    [staffId]
  ).catch(() => ({ rows: [] }));
  for (const r of jobRes.rows) assignedWorkIds.push(r.id);

  return { teamIds, routeIds, assignedWorkIds };
}

module.exports = {
  listBusinessUnits,
  listCities,
  listZones,
  grantBusinessUnitAccess,
  revokeBusinessUnitAccess,
  grantCityAccess,
  revokeCityAccess,
  grantZoneAccess,
  revokeZoneAccess,
  resolveActorScopeFromDb,
  resolveStaffTeamAndRouteScope
};
