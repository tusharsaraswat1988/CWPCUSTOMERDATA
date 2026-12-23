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

async function listZones({ cityId = null, businessUnitId = null, includeInactive = false } = {}, client = null) {
  const runner = client || db;
  if (!(await isTableReady('zones', runner))) return [];
  const clauses = [];
  const params = [];
  if (!includeInactive) clauses.push('z.is_active = TRUE');
  if (cityId) {
    params.push(cityId);
    clauses.push(`z.city_id = $${params.length}`);
  }
  if (businessUnitId) {
    params.push(businessUnitId);
    clauses.push(`c.business_unit_id = $${params.length}`);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const res = await runner.query(
    `SELECT z.*, c.business_unit_id
     FROM public.zones z
     LEFT JOIN public.cities c ON c.id = z.city_id
     ${where}
     ORDER BY z.name ASC`,
    params
  );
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

function createRepoError(message, statusCode = 400, code = 'VALIDATION_ERROR', details = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  if (details) err.details = details;
  return err;
}

async function countActiveDependents(checks, runner) {
  const blockers = {};
  for (const { table, label, sql, params } of checks) {
    if (!(await isTableReady(table, runner))) continue;
    const res = await runner.query(sql, params);
    const cnt = Number(res.rows[0] && res.rows[0].cnt ? res.rows[0].cnt : 0);
    if (cnt > 0) blockers[label] = cnt;
  }
  return blockers;
}

async function getBusinessUnitById(id, client = null) {
  const runner = client || db;
  const res = await runner.query(`SELECT * FROM public.business_units WHERE id = $1`, [id]);
  return res.rows[0] || null;
}

async function createBusinessUnit(payload = {}, client = null) {
  const code = String(payload.code || '').trim().toUpperCase();
  const name = String(payload.name || '').trim();
  const city = String(payload.city || '').trim();
  const stateName = String(payload.stateName || payload.state_name || '').trim();
  const stateCode = String(payload.stateCode || payload.state_code || '').trim();
  const legalEntityName = String(payload.legalEntityName || payload.legal_entity_name || '').trim();
  const gstin = payload.gstin ? String(payload.gstin).trim().toUpperCase() : null;
  const receiptPrefix = String(payload.receiptPrefix || payload.receipt_prefix || 'RCPT').trim().toUpperCase();

  if (!code || !name || !city || !stateName || !stateCode || !legalEntityName) {
    throw createRepoError(
      'code, name, city, stateName, stateCode, and legalEntityName are required',
      400,
      'VALIDATION_ERROR'
    );
  }
  if (stateCode.length !== 2) {
    throw createRepoError('stateCode must be a 2-character GST state code', 400, 'VALIDATION_ERROR');
  }

  const shouldCreateCity = Boolean(payload.createOperationalCity);
  const opCityInput = (payload.operationalCity && typeof payload.operationalCity === 'object')
    ? payload.operationalCity
    : {};
  const opCityCode = String(opCityInput.code || payload.operationalCityCode || code).trim().toUpperCase();
  const opCityName = String(opCityInput.name || payload.operationalCityName || city).trim();
  const opCityStateName = String(opCityInput.stateName || opCityInput.state_name || stateName).trim();
  const opCityStateCode = String(opCityInput.stateCode || opCityInput.state_code || stateCode).trim();

  if (shouldCreateCity) {
    if (!opCityCode || !opCityName || !opCityStateName || !opCityStateCode) {
      throw createRepoError(
        'operationalCity code, name, stateName, and stateCode are required when creating operational city',
        400,
        'VALIDATION_ERROR'
      );
    }
    if (opCityStateCode.length !== 2) {
      throw createRepoError('operationalCity stateCode must be a 2-character GST state code', 400, 'VALIDATION_ERROR');
    }
  }

  const execute = async (runner) => {
    try {
      const res = await runner.query(
        `INSERT INTO public.business_units (
           code, name, city, state_name, state_code, legal_entity_name, gstin, receipt_prefix, is_active
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, TRUE)
         RETURNING *`,
        [code, name, city, stateName, stateCode, legalEntityName, gstin, receiptPrefix]
      );
      const businessUnit = res.rows[0];

      if (shouldCreateCity) {
        const cityRes = await runner.query(
          `INSERT INTO public.cities (business_unit_id, code, name, state_name, state_code, is_active)
           VALUES ($1, $2, $3, $4, $5, TRUE)
           RETURNING *`,
          [businessUnit.id, opCityCode, opCityName, opCityStateName, opCityStateCode]
        );
        businessUnit.operational_city = cityRes.rows[0];
      }

      return businessUnit;
    } catch (err) {
      if (err && err.code === '23505') {
        const detail = String(err.constraint || err.detail || '');
        if (detail.includes('cities')) {
          throw createRepoError(`Operational City with code '${opCityCode}' already exists`, 409, 'DUPLICATE_CITY_CODE');
        }
        throw createRepoError(`Business Unit with code '${code}' already exists`, 409, 'DUPLICATE_BU_CODE');
      }
      throw err;
    }
  };

  if (client) {
    return execute(client);
  }
  if (shouldCreateCity && typeof db.withTransaction === 'function') {
    return db.withTransaction(execute);
  }
  return execute(db);
}

async function updateBusinessUnit(id, patch = {}, client = null) {
  const runner = client || db;
  const existing = await getBusinessUnitById(id, runner);
  if (!existing) {
    throw createRepoError('Business Unit not found', 404, 'NOT_FOUND');
  }

  const nextIsActive = patch.isActive !== undefined ? Boolean(patch.isActive)
    : (patch.is_active !== undefined ? Boolean(patch.is_active) : undefined);

  if (nextIsActive === false && existing.is_active !== false) {
    const blockers = await countActiveDependents([
      { table: 'cities', label: 'activeCities', sql: `SELECT COUNT(*)::int AS cnt FROM public.cities WHERE business_unit_id = $1 AND is_active = TRUE`, params: [id] },
      { table: 'customers', label: 'activeCustomers', sql: `SELECT COUNT(*)::int AS cnt FROM public.customers WHERE business_unit_id = $1 AND deleted_at IS NULL`, params: [id] },
      { table: 'staff', label: 'activeStaff', sql: `SELECT COUNT(*)::int AS cnt FROM public.staff WHERE business_unit_id = $1 AND deleted_at IS NULL AND status = 'Active'`, params: [id] },
      { table: 'routes', label: 'activeRoutes', sql: `SELECT COUNT(*)::int AS cnt FROM public.routes WHERE business_unit_id = $1 AND is_active = TRUE`, params: [id] }
    ], runner);
    if (Object.keys(blockers).length > 0) {
      throw createRepoError(
        'Cannot deactivate Business Unit while active cities, customers, staff, or routes exist',
        409,
        'REFERENTIAL_INTEGRITY_CONFLICT',
        { blockers }
      );
    }
  }

  const fields = [];
  const params = [id];
  const map = {
    name: patch.name,
    city: patch.city,
    state_name: patch.stateName !== undefined ? patch.stateName : patch.state_name,
    state_code: patch.stateCode !== undefined ? patch.stateCode : patch.state_code,
    legal_entity_name: patch.legalEntityName !== undefined ? patch.legalEntityName : patch.legal_entity_name,
    gstin: patch.gstin,
    receipt_prefix: patch.receiptPrefix !== undefined ? patch.receiptPrefix : patch.receipt_prefix,
    is_active: nextIsActive
  };

  for (const [col, val] of Object.entries(map)) {
    if (val !== undefined) {
      params.push(val);
      fields.push(`${col} = $${params.length}`);
    }
  }
  if (fields.length === 0) return existing;

  fields.push('updated_at = CURRENT_TIMESTAMP');
  const res = await runner.query(
    `UPDATE public.business_units SET ${fields.join(', ')} WHERE id = $1 RETURNING *`,
    params
  );
  return res.rows[0] || existing;
}

async function deactivateBusinessUnit(id, client = null) {
  return updateBusinessUnit(id, { isActive: false }, client);
}

async function getCityById(id, client = null) {
  const runner = client || db;
  if (!(await isTableReady('cities', runner))) return null;
  const res = await runner.query(`SELECT * FROM public.cities WHERE id = $1`, [id]);
  return res.rows[0] || null;
}

async function createCity(payload = {}, client = null) {
  const runner = client || db;
  const businessUnitId = payload.businessUnitId || payload.business_unit_id;
  const code = String(payload.code || '').trim().toUpperCase();
  const name = String(payload.name || '').trim();
  const stateName = String(payload.stateName || payload.state_name || 'Uttar Pradesh').trim();
  const stateCode = String(payload.stateCode || payload.state_code || '09').trim();

  if (!businessUnitId || !code || !name) {
    throw createRepoError('businessUnitId, code, and name are required', 400, 'VALIDATION_ERROR');
  }

  const bu = await getBusinessUnitById(businessUnitId, runner);
  if (!bu || !bu.is_active) {
    throw createRepoError('Target Business Unit not found or inactive', 404, 'BUSINESS_UNIT_NOT_FOUND');
  }

  const res = await runner.query(
    `INSERT INTO public.cities (business_unit_id, code, name, state_name, state_code, is_active)
     VALUES ($1, $2, $3, $4, $5, TRUE)
     RETURNING *`,
    [businessUnitId, code, name, stateName, stateCode]
  );
  return res.rows[0];
}

async function updateCity(id, patch = {}, client = null) {
  const runner = client || db;
  const existing = await getCityById(id, runner);
  if (!existing) {
    throw createRepoError('City not found', 404, 'NOT_FOUND');
  }

  const nextIsActive = patch.isActive !== undefined ? Boolean(patch.isActive)
    : (patch.is_active !== undefined ? Boolean(patch.is_active) : undefined);

  if (nextIsActive === false && existing.is_active !== false) {
    const blockers = await countActiveDependents([
      { table: 'zones', label: 'activeZones', sql: `SELECT COUNT(*)::int AS cnt FROM public.zones WHERE city_id = $1 AND is_active = TRUE`, params: [id] },
      { table: 'customers', label: 'activeCustomers', sql: `SELECT COUNT(*)::int AS cnt FROM public.customers WHERE city_id = $1 AND deleted_at IS NULL`, params: [id] },
      { table: 'staff', label: 'activeStaff', sql: `SELECT COUNT(*)::int AS cnt FROM public.staff WHERE city_id = $1 AND deleted_at IS NULL AND status = 'Active'`, params: [id] },
      { table: 'routes', label: 'activeRoutes', sql: `SELECT COUNT(*)::int AS cnt FROM public.routes WHERE city_id = $1 AND is_active = TRUE`, params: [id] }
    ], runner);
    if (Object.keys(blockers).length > 0) {
      throw createRepoError(
        'Cannot deactivate City while active zones, customers, staff, or routes exist',
        409,
        'REFERENTIAL_INTEGRITY_CONFLICT',
        { blockers }
      );
    }
  }

  const fields = [];
  const params = [id];
  const map = {
    name: patch.name,
    state_name: patch.stateName !== undefined ? patch.stateName : patch.state_name,
    state_code: patch.stateCode !== undefined ? patch.stateCode : patch.state_code,
    is_active: nextIsActive
  };

  for (const [col, val] of Object.entries(map)) {
    if (val !== undefined) {
      params.push(val);
      fields.push(`${col} = $${params.length}`);
    }
  }
  if (fields.length === 0) return existing;

  fields.push('updated_at = CURRENT_TIMESTAMP');
  const res = await runner.query(
    `UPDATE public.cities SET ${fields.join(', ')} WHERE id = $1 RETURNING *`,
    params
  );
  return res.rows[0] || existing;
}

async function deactivateCity(id, client = null) {
  return updateCity(id, { isActive: false }, client);
}

async function getZoneById(id, client = null) {
  const runner = client || db;
  if (!(await isTableReady('zones', runner))) return null;
  const res = await runner.query(
    `SELECT z.*, c.business_unit_id
     FROM public.zones z
     JOIN public.cities c ON c.id = z.city_id
     WHERE z.id = $1`,
    [id]
  );
  return res.rows[0] || null;
}

async function createZone(payload = {}, client = null) {
  const runner = client || db;
  const cityId = payload.cityId || payload.city_id;
  const code = String(payload.code || '').trim().toUpperCase();
  const name = String(payload.name || '').trim();

  if (!cityId || !code || !name) {
    throw createRepoError('cityId, code, and name are required', 400, 'VALIDATION_ERROR');
  }

  const city = await getCityById(cityId, runner);
  if (!city || !city.is_active) {
    throw createRepoError('Target City not found or inactive', 404, 'CITY_NOT_FOUND');
  }

  const res = await runner.query(
    `INSERT INTO public.zones (city_id, code, name, is_active)
     VALUES ($1, $2, $3, TRUE)
     RETURNING *`,
    [cityId, code, name]
  );
  return { ...res.rows[0], business_unit_id: city.business_unit_id };
}

async function updateZone(id, patch = {}, client = null) {
  const runner = client || db;
  const existing = await getZoneById(id, runner);
  if (!existing) {
    throw createRepoError('Zone not found', 404, 'NOT_FOUND');
  }

  const nextIsActive = patch.isActive !== undefined ? Boolean(patch.isActive)
    : (patch.is_active !== undefined ? Boolean(patch.is_active) : undefined);

  if (nextIsActive === false && existing.is_active !== false) {
    const blockers = await countActiveDependents([
      { table: 'routes', label: 'activeRoutes', sql: `SELECT COUNT(*)::int AS cnt FROM public.routes WHERE zone_id = $1 AND is_active = TRUE`, params: [id] },
      { table: 'customers', label: 'activeCustomers', sql: `SELECT COUNT(*)::int AS cnt FROM public.customers WHERE zone_id = $1 AND deleted_at IS NULL`, params: [id] },
      { table: 'staff', label: 'activeStaff', sql: `SELECT COUNT(*)::int AS cnt FROM public.staff WHERE zone_id = $1 AND deleted_at IS NULL AND status = 'Active'`, params: [id] }
    ], runner);
    if (Object.keys(blockers).length > 0) {
      throw createRepoError(
        'Cannot deactivate Zone while active routes, customers, or staff exist',
        409,
        'REFERENTIAL_INTEGRITY_CONFLICT',
        { blockers }
      );
    }
  }

  const fields = [];
  const params = [id];
  const map = {
    name: patch.name,
    is_active: nextIsActive
  };

  for (const [col, val] of Object.entries(map)) {
    if (val !== undefined) {
      params.push(val);
      fields.push(`${col} = $${params.length}`);
    }
  }
  if (fields.length === 0) return existing;

  fields.push('updated_at = CURRENT_TIMESTAMP');
  const res = await runner.query(
    `UPDATE public.zones SET ${fields.join(', ')} WHERE id = $1 RETURNING *`,
    params
  );
  return { ...(res.rows[0] || existing), business_unit_id: existing.business_unit_id };
}

async function deactivateZone(id, client = null) {
  return updateZone(id, { isActive: false }, client);
}

async function getSupervisorById(supervisorId, client = null) {
  const runner = client || db;
  const res = await runner.query(
    `SELECT id, staff_code, name, phone, designation_id, reports_to_id, team_name,
            business_unit_id, city_id, zone_id, status
     FROM public.staff
     WHERE id = $1 AND deleted_at IS NULL`,
    [supervisorId]
  );
  return res.rows[0] || null;
}

async function listTeams({ businessUnitId = null, cityId = null, zoneId = null, includeInactive = false } = {}, client = null) {
  const runner = client || db;
  const clauses = [`s.deleted_at IS NULL`, `s.designation_id = 'supervisor'`];
  const params = [];
  if (!includeInactive) {
    clauses.push(`s.status = 'Active'`);
  }
  if (businessUnitId) {
    params.push(businessUnitId);
    clauses.push(`s.business_unit_id = $${params.length}`);
  }
  if (cityId) {
    params.push(cityId);
    clauses.push(`s.city_id = $${params.length}`);
  }
  if (zoneId) {
    params.push(zoneId);
    clauses.push(`s.zone_id = $${params.length}`);
  }

  const res = await runner.query(
    `SELECT s.id AS supervisor_id, s.staff_code, s.name AS supervisor_name, s.team_name,
            s.business_unit_id, s.city_id, s.zone_id, s.status,
            COUNT(m.id) FILTER (WHERE m.deleted_at IS NULL AND m.status = 'Active')::int AS active_member_count
     FROM public.staff s
     LEFT JOIN public.staff m ON m.reports_to_id = s.id
     WHERE ${clauses.join(' AND ')}
     GROUP BY s.id, s.staff_code, s.name, s.team_name, s.business_unit_id, s.city_id, s.zone_id, s.status
     ORDER BY COALESCE(s.team_name, s.name) ASC`,
    params
  );
  return res.rows;
}

async function assignTeamSupervisor({
  supervisorId,
  teamName = null,
  memberStaffIds = [],
  businessUnitId = null,
  cityId = null,
  zoneId = null
} = {}, client = null) {
  const runner = client || db;
  if (!supervisorId) {
    throw createRepoError('supervisorId is required', 400, 'VALIDATION_ERROR');
  }
  const supervisor = await getSupervisorById(supervisorId, runner);
  if (!supervisor) {
    throw createRepoError('Supervisor staff record not found', 404, 'NOT_FOUND');
  }

  const effectiveTeamName = teamName ? String(teamName).trim() : supervisor.team_name;
  const supRes = await runner.query(
    `UPDATE public.staff
     SET designation_id = 'supervisor',
         team_name = COALESCE($2, team_name),
         business_unit_id = COALESCE($3, business_unit_id),
         city_id = COALESCE($4, city_id),
         zone_id = COALESCE($5, zone_id),
         updated_at = CURRENT_TIMESTAMP
     WHERE id = $1 AND deleted_at IS NULL
     RETURNING id, staff_code, name, designation_id, team_name, business_unit_id, city_id, zone_id, status`,
    [supervisorId, effectiveTeamName, businessUnitId || null, cityId || null, zoneId || null]
  );

  const validMembers = (Array.isArray(memberStaffIds) ? memberStaffIds : [])
    .map(String)
    .filter((mId) => mId && mId !== String(supervisorId));

  let assignedMemberCount = 0;
  if (validMembers.length > 0) {
    const memRes = await runner.query(
      `UPDATE public.staff
       SET reports_to_id = $1,
           team_name = COALESCE($2, team_name),
           updated_at = CURRENT_TIMESTAMP
       WHERE id = ANY($3::uuid[]) AND deleted_at IS NULL
       RETURNING id`,
      [supervisorId, effectiveTeamName, validMembers]
    );
    assignedMemberCount = memRes.rows.length;
  }

  return {
    supervisor: supRes.rows[0] || supervisor,
    assignedMemberCount
  };
}

async function updateTeamSupervisor(supervisorId, patch = {}, client = null) {
  const runner = client || db;
  const supervisor = await getSupervisorById(supervisorId, runner);
  if (!supervisor) {
    throw createRepoError('Supervisor staff record not found', 404, 'NOT_FOUND');
  }

  const nextIsActive = patch.isActive !== undefined ? Boolean(patch.isActive)
    : (patch.is_active !== undefined ? Boolean(patch.is_active) : undefined);

  if (nextIsActive === false && supervisor.status !== 'Inactive') {
    const blockers = await countActiveDependents([
      { table: 'staff', label: 'activeSubordinates', sql: `SELECT COUNT(*)::int AS cnt FROM public.staff WHERE reports_to_id = $1 AND deleted_at IS NULL AND status = 'Active'`, params: [supervisorId] },
      { table: 'routes', label: 'activeRoutes', sql: `SELECT COUNT(*)::int AS cnt FROM public.routes WHERE staff_id = $1 AND is_active = TRUE`, params: [supervisorId] }
    ], runner);
    if (Object.keys(blockers).length > 0) {
      throw createRepoError(
        'Cannot deactivate Supervisor/Team while active subordinates or active routes are assigned',
        409,
        'REFERENTIAL_INTEGRITY_CONFLICT',
        { blockers }
      );
    }
  }

  const fields = [];
  const params = [supervisorId];
  const map = {
    team_name: patch.teamName !== undefined ? patch.teamName : patch.team_name,
    zone_id: patch.zoneId !== undefined ? patch.zoneId : patch.zone_id,
    status: nextIsActive === false ? 'Inactive' : (nextIsActive === true ? 'Active' : undefined)
  };
  for (const [col, val] of Object.entries(map)) {
    if (val !== undefined) {
      params.push(val);
      fields.push(`${col} = $${params.length}`);
    }
  }

  let updated = supervisor;
  if (fields.length > 0) {
    fields.push('updated_at = CURRENT_TIMESTAMP');
    const res = await runner.query(
      `UPDATE public.staff
       SET ${fields.join(', ')}
       WHERE id = $1 AND deleted_at IS NULL
       RETURNING id, staff_code, name, designation_id, team_name, business_unit_id, city_id, zone_id, status`,
      params
    );
    if (res.rows[0]) updated = res.rows[0];
  }

  const addMembers = (Array.isArray(patch.addMemberIds) ? patch.addMemberIds : [])
    .map(String)
    .filter((mId) => mId && mId !== String(supervisorId));
  if (addMembers.length > 0) {
    await runner.query(
      `UPDATE public.staff
       SET reports_to_id = $1,
           team_name = COALESCE($2, team_name),
           updated_at = CURRENT_TIMESTAMP
       WHERE id = ANY($3::uuid[]) AND deleted_at IS NULL`,
      [supervisorId, updated.team_name || null, addMembers]
    );
  }

  const removeMembers = (Array.isArray(patch.removeMemberIds) ? patch.removeMemberIds : []).map(String).filter(Boolean);
  if (removeMembers.length > 0) {
    await runner.query(
      `UPDATE public.staff
       SET reports_to_id = NULL,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = ANY($2::uuid[]) AND reports_to_id = $1 AND deleted_at IS NULL`,
      [supervisorId, removeMembers]
    );
  }

  return updated;
}

module.exports = {
  listBusinessUnits,
  getBusinessUnitById,
  createBusinessUnit,
  updateBusinessUnit,
  deactivateBusinessUnit,
  listCities,
  getCityById,
  createCity,
  updateCity,
  deactivateCity,
  listZones,
  getZoneById,
  createZone,
  updateZone,
  deactivateZone,
  listTeams,
  getSupervisorById,
  assignTeamSupervisor,
  updateTeamSupervisor,
  grantBusinessUnitAccess,
  revokeBusinessUnitAccess,
  grantCityAccess,
  revokeCityAccess,
  grantZoneAccess,
  revokeZoneAccess,
  resolveActorScopeFromDb,
  resolveStaffTeamAndRouteScope
};
