/**
 * =========================================================================
 * CWP Attendance Geofence PostgreSQL Repository (WS-05)
 * Target Migration: 064_attendance_geofence_configuration.sql
 * =========================================================================
 */
'use strict';

const defaultDb = require('../index');
const orgScopeService = require('../../services/orgScopeService');
const geofenceService = require('../../services/geofenceService');
const auditLogsRepo = require('./auditLogsRepo');
const { withTransaction, createPersistenceUnavailableError } = require('./catalogueEntitlementsPgRepo');

function createGeofencePgRepo({ db = defaultDb } = {}) {
  async function assertReady(client = null) {
    const runner = client || db;
    const res = await runner.query(
      `SELECT (
         to_regclass('public.attendance_geofences') IS NOT NULL AND
         to_regclass('public.attendance_geofence_audit_events') IS NOT NULL
       ) AS ready`
    );
    if (!res.rows[0] || !res.rows[0].ready) {
      throw createPersistenceUnavailableError(
        'Geofence Configuration PostgreSQL schema (migration 064) is not ready'
      );
    }
  }

  function assertScopeForGeofence(scope, { businessUnitId, cityId = null, zoneId = null }) {
    if (!scope) return;
    if (businessUnitId) orgScopeService.assertBusinessUnitAccess(scope, businessUnitId);
    if (cityId && !scope.isSuperadmin && scope.role !== 'business_unit_admin' && scope.role !== 'finance_admin') {
      orgScopeService.assertCityAccess(scope, cityId);
    }
    if (zoneId && !scope.isSuperadmin && scope.role !== 'business_unit_admin' && scope.role !== 'finance_admin' && scope.role !== 'city_manager') {
      orgScopeService.assertZoneAccess(scope, zoneId);
    }
  }

  async function validateOrgHierarchy({ businessUnitId, cityId = null, zoneId = null }, client) {
    const buRes = await client.query('SELECT id, name FROM public.business_units WHERE id = $1::uuid', [businessUnitId]);
    if (!buRes.rows[0]) {
      throw geofenceService.createGeofenceError('Business Unit not found', 404, 'BUSINESS_UNIT_NOT_FOUND');
    }

    if (cityId) {
      const cityRes = await client.query('SELECT id, name, business_unit_id FROM public.cities WHERE id = $1::uuid', [cityId]);
      if (!cityRes.rows[0]) {
        throw geofenceService.createGeofenceError('City not found', 404, 'CITY_NOT_FOUND');
      }
      if (cityRes.rows[0].business_unit_id && String(cityRes.rows[0].business_unit_id) !== String(businessUnitId)) {
        throw geofenceService.createGeofenceError('Selected City does not belong to the selected Business Unit', 400, 'ORG_HIERARCHY_MISMATCH');
      }
    }

    if (zoneId) {
      if (!cityId) {
        throw geofenceService.createGeofenceError('City is required when Zone is specified', 400, 'CITY_REQUIRED_FOR_ZONE');
      }
      const zoneRes = await client.query('SELECT id, name, city_id FROM public.zones WHERE id = $1::uuid', [zoneId]);
      if (!zoneRes.rows[0]) {
        throw geofenceService.createGeofenceError('Zone not found', 404, 'ZONE_NOT_FOUND');
      }
      if (String(zoneRes.rows[0].city_id) !== String(cityId)) {
        throw geofenceService.createGeofenceError('Selected Zone does not belong to the selected City', 400, 'ORG_HIERARCHY_MISMATCH');
      }
    }
  }

  async function assertNoOverlappingActiveConfig({
    excludeId = null,
    businessUnitId,
    cityId = null,
    zoneId = null,
    effectiveFrom,
    effectiveUntil = null,
    appliesToCheckin = true,
    appliesToCheckout = true
  }, client) {
    const res = await client.query(
      `SELECT id, name, effective_from, effective_until
       FROM public.attendance_geofences
       WHERE status = 'active'
         AND business_unit_id = $1::uuid
         AND (($2::uuid IS NULL AND city_id IS NULL) OR city_id = $2::uuid)
         AND (($3::uuid IS NULL AND zone_id IS NULL) OR zone_id = $3::uuid)
         AND ($4::uuid IS NULL OR id <> $4::uuid)
         AND (
           ($5::boolean = TRUE AND applies_to_checkin = TRUE) OR
           ($6::boolean = TRUE AND applies_to_checkout = TRUE)
         )
         AND (
           effective_from < COALESCE($8::timestamptz, 'infinity'::timestamptz)
           AND COALESCE(effective_until, 'infinity'::timestamptz) > $7::timestamptz
         )
       LIMIT 1`,
      [
        businessUnitId,
        cityId || null,
        zoneId || null,
        excludeId || null,
        Boolean(appliesToCheckin),
        Boolean(appliesToCheckout),
        effectiveFrom,
        effectiveUntil || null
      ]
    );
    if (res.rows[0]) {
      throw geofenceService.createGeofenceError(
        `An active geofence configuration ("${res.rows[0].name}") already overlaps this scope and effective period.`,
        409,
        'OVERLAPPING_GEOFENCE_CONFIG',
        { conflictingId: res.rows[0].id, conflictingName: res.rows[0].name }
      );
    }
  }

  async function recordAuditEvent({ geofenceId, action, version, beforeState = null, afterState, reason = null, actor }, client) {
    await client.query(
      `INSERT INTO public.attendance_geofence_audit_events (
         geofence_id, action, version, before_state, after_state, reason, actor
       ) VALUES ($1::uuid, $2, $3, $4::jsonb, $5::jsonb, $6, $7)`,
      [
        geofenceId,
        action,
        version,
        beforeState ? JSON.stringify(beforeState) : null,
        JSON.stringify(afterState),
        reason || null,
        actor
      ]
    );

    try {
      await auditLogsRepo.logChange({
        entityType: 'attendance_geofence',
        entityId: geofenceId,
        action: `geofence_${action}`,
        changedBy: actor,
        beforeState,
        afterState
      }, client);
    } catch (_) {
      // Non-blocking if audit_logs has custom constraints in test mocks
    }
  }

  async function listGeofences({
    businessUnitId = null,
    cityId = null,
    zoneId = null,
    status = null,
    search = null,
    scope = null
  } = {}, client = null) {
    const runner = client || db;
    await assertReady(runner);

    const params = [];
    const where = [];

    if (scope && !scope.isSuperadmin) {
      if (scope.businessUnitIds && scope.businessUnitIds.size > 0) {
        params.push(Array.from(scope.businessUnitIds));
        where.push(`g.business_unit_id = ANY($${params.length}::uuid[])`);
      } else {
        return [];
      }
      if (scope.role === 'city_manager' && scope.cityIds && scope.cityIds.size > 0) {
        params.push(Array.from(scope.cityIds));
        where.push(`(g.city_id IS NULL OR g.city_id = ANY($${params.length}::uuid[]))`);
      }
      if (scope.role === 'supervisor' && scope.zoneIds && scope.zoneIds.size > 0) {
        params.push(Array.from(scope.zoneIds));
        where.push(`(g.zone_id IS NULL OR g.zone_id = ANY($${params.length}::uuid[]))`);
      }
    }

    if (businessUnitId) {
      params.push(businessUnitId);
      where.push(`g.business_unit_id = $${params.length}::uuid`);
    }
    if (cityId) {
      params.push(cityId);
      where.push(`g.city_id = $${params.length}::uuid`);
    }
    if (zoneId) {
      params.push(zoneId);
      where.push(`g.zone_id = $${params.length}::uuid`);
    }
    if (status && status !== 'all') {
      params.push(status);
      where.push(`g.status = $${params.length}`);
    }
    if (search && String(search).trim()) {
      params.push(`%${String(search).trim()}%`);
      where.push(`(g.name ILIKE $${params.length} OR COALESCE(g.site_label, '') ILIKE $${params.length} OR bu.name ILIKE $${params.length} OR COALESCE(c.name, '') ILIKE $${params.length} OR COALESCE(z.name, '') ILIKE $${params.length})`);
    }

    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const res = await runner.query(
      `SELECT
         g.*,
         bu.name AS business_unit_name,
         bu.code AS business_unit_code,
         c.name AS city_name,
         z.name AS zone_name
       FROM public.attendance_geofences g
       JOIN public.business_units bu ON bu.id = g.business_unit_id
       LEFT JOIN public.cities c ON c.id = g.city_id
       LEFT JOIN public.zones z ON z.id = g.zone_id
       ${whereSql}
       ORDER BY (g.status = 'active') DESC, g.updated_at DESC, g.name ASC`,
      params
    );
    return res.rows;
  }

  async function getGeofenceById(id, { scope = null } = {}, client = null) {
    const runner = client || db;
    await assertReady(runner);
    const res = await runner.query(
      `SELECT
         g.*,
         bu.name AS business_unit_name,
         bu.code AS business_unit_code,
         c.name AS city_name,
         z.name AS zone_name
       FROM public.attendance_geofences g
       JOIN public.business_units bu ON bu.id = g.business_unit_id
       LEFT JOIN public.cities c ON c.id = g.city_id
       LEFT JOIN public.zones z ON z.id = g.zone_id
       WHERE g.id = $1::uuid
       LIMIT 1`,
      [id]
    );
    const row = res.rows[0];
    if (!row) {
      throw geofenceService.createGeofenceError('Geofence configuration not found', 404, 'GEOFENCE_NOT_FOUND');
    }
    assertScopeForGeofence(scope, {
      businessUnitId: row.business_unit_id,
      cityId: row.city_id,
      zoneId: row.zone_id
    });
    return row;
  }

  async function createGeofence(input, { actor = 'admin', scope = null } = {}) {
    const parsed = geofenceService.validateGeofenceConfigInput(input, { isUpdate: false });
    assertScopeForGeofence(scope, {
      businessUnitId: parsed.businessUnitId,
      cityId: parsed.cityId,
      zoneId: parsed.zoneId
    });

    return withTransaction(db, async (client) => {
      await assertReady(client);
      await validateOrgHierarchy({
        businessUnitId: parsed.businessUnitId,
        cityId: parsed.cityId,
        zoneId: parsed.zoneId
      }, client);

      await assertNoOverlappingActiveConfig({
        businessUnitId: parsed.businessUnitId,
        cityId: parsed.cityId,
        zoneId: parsed.zoneId,
        effectiveFrom: parsed.effectiveFrom,
        effectiveUntil: parsed.effectiveUntil,
        appliesToCheckin: parsed.appliesToCheckin,
        appliesToCheckout: parsed.appliesToCheckout
      }, client);

      const ins = await client.query(
        `INSERT INTO public.attendance_geofences (
           name, site_label, business_unit_id, city_id, zone_id,
           latitude, longitude, radius_meters, max_accuracy_meters,
           applies_to_checkin, applies_to_checkout, status,
           effective_from, effective_until, version, reason, created_by, updated_by
         ) VALUES (
           $1, $2, $3::uuid, $4::uuid, $5::uuid,
           $6, $7, $8, $9,
           $10, $11, 'active',
           $12::timestamptz, $13::timestamptz, 1, $14, $15, $15
         )
         RETURNING *`,
        [
          parsed.name,
          parsed.siteLabel ?? null,
          parsed.businessUnitId,
          parsed.cityId || null,
          parsed.zoneId || null,
          parsed.latitude,
          parsed.longitude,
          parsed.radiusMeters,
          parsed.maxAccuracyMeters,
          parsed.appliesToCheckin,
          parsed.appliesToCheckout,
          parsed.effectiveFrom,
          parsed.effectiveUntil || null,
          parsed.reason,
          actor
        ]
      );
      const created = ins.rows[0];
      await recordAuditEvent({
        geofenceId: created.id,
        action: 'create',
        version: created.version,
        beforeState: null,
        afterState: created,
        reason: parsed.reason,
        actor
      }, client);
      return getGeofenceById(created.id, { scope: null }, client);
    });
  }

  async function updateGeofence(id, input, { actor = 'admin', scope = null } = {}) {
    const parsed = geofenceService.validateGeofenceConfigInput(input, { isUpdate: true });

    return withTransaction(db, async (client) => {
      await assertReady(client);
      const curRes = await client.query(
        'SELECT * FROM public.attendance_geofences WHERE id = $1::uuid FOR UPDATE',
        [id]
      );
      const current = curRes.rows[0];
      if (!current) {
        throw geofenceService.createGeofenceError('Geofence configuration not found', 404, 'GEOFENCE_NOT_FOUND');
      }

      assertScopeForGeofence(scope, {
        businessUnitId: current.business_unit_id,
        cityId: current.city_id,
        zoneId: current.zone_id
      });

      const nextBuId = parsed.businessUnitId !== undefined ? parsed.businessUnitId : current.business_unit_id;
      const nextCityId = parsed.cityId !== undefined ? parsed.cityId : current.city_id;
      const nextZoneId = parsed.zoneId !== undefined ? parsed.zoneId : current.zone_id;

      assertScopeForGeofence(scope, {
        businessUnitId: nextBuId,
        cityId: nextCityId,
        zoneId: nextZoneId
      });

      await validateOrgHierarchy({ businessUnitId: nextBuId, cityId: nextCityId, zoneId: nextZoneId }, client);

      const nextFrom = parsed.effectiveFrom !== undefined ? parsed.effectiveFrom : current.effective_from;
      const nextUntil = parsed.effectiveUntil !== undefined ? parsed.effectiveUntil : current.effective_until;
      if (nextUntil && new Date(nextUntil).getTime() <= new Date(nextFrom).getTime()) {
        throw geofenceService.createGeofenceError('Effective Until must be strictly after Effective From.', 400, 'GEOFENCE_VALIDATION_ERROR');
      }

      const nextCheckin = parsed.appliesToCheckin !== undefined ? parsed.appliesToCheckin : current.applies_to_checkin;
      const nextCheckout = parsed.appliesToCheckout !== undefined ? parsed.appliesToCheckout : current.applies_to_checkout;

      if (current.status === 'active') {
        await assertNoOverlappingActiveConfig({
          excludeId: id,
          businessUnitId: nextBuId,
          cityId: nextCityId,
          zoneId: nextZoneId,
          effectiveFrom: nextFrom,
          effectiveUntil: nextUntil,
          appliesToCheckin: nextCheckin,
          appliesToCheckout: nextCheckout
        }, client);
      }

      const nextVersion = Number(current.version || 1) + 1;
      const nextReason = parsed.reason !== undefined ? parsed.reason : current.reason;

      const upd = await client.query(
        `UPDATE public.attendance_geofences
         SET name = $2,
             site_label = $3,
             business_unit_id = $4::uuid,
             city_id = $5::uuid,
             zone_id = $6::uuid,
             latitude = $7,
             longitude = $8,
             radius_meters = $9,
             max_accuracy_meters = $10,
             applies_to_checkin = $11,
             applies_to_checkout = $12,
             effective_from = $13::timestamptz,
             effective_until = $14::timestamptz,
             reason = $15,
             version = $16,
             updated_by = $17,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1::uuid
         RETURNING *`,
        [
          id,
          parsed.name !== undefined ? parsed.name : current.name,
          parsed.siteLabel !== undefined ? parsed.siteLabel : current.site_label,
          nextBuId,
          nextCityId || null,
          nextZoneId || null,
          parsed.latitude !== undefined ? parsed.latitude : current.latitude,
          parsed.longitude !== undefined ? parsed.longitude : current.longitude,
          parsed.radiusMeters !== undefined ? parsed.radiusMeters : current.radius_meters,
          parsed.maxAccuracyMeters !== undefined ? parsed.maxAccuracyMeters : current.max_accuracy_meters,
          nextCheckin,
          nextCheckout,
          nextFrom,
          nextUntil || null,
          nextReason,
          nextVersion,
          actor
        ]
      );
      const updated = upd.rows[0];
      await recordAuditEvent({
        geofenceId: id,
        action: 'update',
        version: updated.version,
        beforeState: current,
        afterState: updated,
        reason: nextReason,
        actor
      }, client);
      return getGeofenceById(id, { scope: null }, client);
    });
  }

  async function setGeofenceStatus(id, targetStatus, { reason = null, actor = 'admin', scope = null } = {}) {
    if (!['active', 'inactive'].includes(targetStatus)) {
      throw geofenceService.createGeofenceError('Invalid target status', 400, 'INVALID_STATUS');
    }

    return withTransaction(db, async (client) => {
      await assertReady(client);
      const curRes = await client.query(
        'SELECT * FROM public.attendance_geofences WHERE id = $1::uuid FOR UPDATE',
        [id]
      );
      const current = curRes.rows[0];
      if (!current) {
        throw geofenceService.createGeofenceError('Geofence configuration not found', 404, 'GEOFENCE_NOT_FOUND');
      }

      assertScopeForGeofence(scope, {
        businessUnitId: current.business_unit_id,
        cityId: current.city_id,
        zoneId: current.zone_id
      });

      if (targetStatus === 'active') {
        await assertNoOverlappingActiveConfig({
          excludeId: id,
          businessUnitId: current.business_unit_id,
          cityId: current.city_id,
          zoneId: current.zone_id,
          effectiveFrom: current.effective_from,
          effectiveUntil: current.effective_until,
          appliesToCheckin: current.applies_to_checkin,
          appliesToCheckout: current.applies_to_checkout
        }, client);
      }

      const nextVersion = Number(current.version || 1) + 1;
      const cleanReason = reason ? String(reason).trim() : (targetStatus === 'active' ? 'Reactivated configuration' : 'Deactivated configuration');
      const upd = await client.query(
        `UPDATE public.attendance_geofences
         SET status = $2,
             version = $3,
             reason = $4,
             updated_by = $5,
             updated_at = CURRENT_TIMESTAMP,
             deactivated_at = CASE WHEN $2 = 'inactive' THEN CURRENT_TIMESTAMP ELSE NULL END
         WHERE id = $1::uuid
         RETURNING *`,
        [id, targetStatus, nextVersion, cleanReason, actor]
      );
      const updated = upd.rows[0];
      await recordAuditEvent({
        geofenceId: id,
        action: targetStatus === 'active' ? 'activate' : 'deactivate',
        version: updated.version,
        beforeState: current,
        afterState: updated,
        reason: cleanReason,
        actor
      }, client);
      return getGeofenceById(id, { scope: null }, client);
    });
  }

  async function getGeofenceHistory(id, { scope = null } = {}, client = null) {
    const runner = client || db;
    await assertReady(runner);
    await getGeofenceById(id, { scope }, runner);
    const res = await runner.query(
      `SELECT * FROM public.attendance_geofence_audit_events
       WHERE geofence_id = $1::uuid
       ORDER BY created_at DESC, version DESC`,
      [id]
    );
    return res.rows;
  }

  async function resolveStaffEffectiveScope(staffIdOrCode, attendanceDate, client) {
    const staffRes = await client.query(
      `SELECT id, staff_code, name, business_unit_id, city_id, zone_id
       FROM public.staff
       WHERE id::text = $1 OR UPPER(staff_code) = UPPER($1)
       LIMIT 1`,
      [String(staffIdOrCode || '').trim()]
    );
    const staff = staffRes.rows[0];
    if (!staff) return null;

    let assign = null;
    if (attendanceDate) {
      const assignRes = await client.query(
        `SELECT business_unit_id, city_id, zone_id
         FROM public.staff_operational_assignments
         WHERE staff_id = $1::uuid
           AND assignment_date = $2::date
           AND is_active = TRUE
         ORDER BY created_at DESC
         LIMIT 1`,
        [staff.id, attendanceDate]
      );
      assign = assignRes.rows[0] || null;
    }

    return {
      staffId: staff.id,
      businessUnitId: (assign && assign.business_unit_id) || staff.business_unit_id || null,
      cityId: (assign && assign.city_id) || staff.city_id || null,
      zoneId: (assign && assign.zone_id) || staff.zone_id || null
    };
  }

  async function evaluateStaffAttendance({
    staffId,
    attendanceDate,
    latitude = null,
    longitude = null,
    accuracyMeters = null,
    mode = 'checkin',
    atTime = new Date()
  }, client = null) {
    // Field check-in does not require office proximity.
    if (mode === 'checkin') return geofenceService.evaluateGeofenceEvidence({ configs: [], latitude, longitude, accuracyMeters, mode, atTime });
    const runner = client || db;
    const regCheck = await runner.query(`SELECT to_regclass('public.attendance_geofences') AS tbl`);
    if (!regCheck.rows[0] || !regCheck.rows[0].tbl) {
      return geofenceService.evaluateGeofenceEvidence({ configs: [], staffScope: {}, latitude, longitude, accuracyMeters, mode, atTime });
    }

    const staffScope = await resolveStaffEffectiveScope(staffId, attendanceDate, runner);
    if (!staffScope || !staffScope.businessUnitId) {
      return geofenceService.evaluateGeofenceEvidence({ configs: [], staffScope: staffScope || {}, latitude, longitude, accuracyMeters, mode, atTime });
    }

    const cfgRes = await runner.query(
      `SELECT * FROM public.attendance_geofences
       WHERE status = 'active' AND business_unit_id = $1::uuid`,
      [staffScope.businessUnitId]
    );

    return geofenceService.evaluateGeofenceEvidence({
      configs: cfgRes.rows,
      staffScope,
      latitude,
      longitude,
      accuracyMeters,
      mode,
      atTime
    });
  }

  async function getStaffGeofenceReadiness(staffId, attendanceDate, client = null) {
    const runner = client || db;
    const regCheck = await runner.query(`SELECT to_regclass('public.attendance_geofences') AS tbl`);
    if (!regCheck.rows[0] || !regCheck.rows[0].tbl) {
      return {
        configured: false,
        status: 'not_configured',
        message: geofenceService.buildStaffStatusMessage(geofenceService.GEOFENCE_OUTCOMES.NOT_CONFIGURED, { configured: false }),
        checkinConfigured: false,
        checkoutConfigured: false
      };
    }

    const staffScope = await resolveStaffEffectiveScope(staffId, attendanceDate, runner);
    if (!staffScope || !staffScope.businessUnitId) {
      return {
        configured: false,
        status: 'not_configured',
        message: geofenceService.buildStaffStatusMessage(geofenceService.GEOFENCE_OUTCOMES.NOT_CONFIGURED, { configured: false }),
        checkinConfigured: false,
        checkoutConfigured: false
      };
    }

    const cfgRes = await runner.query(
      `SELECT id, name, site_label, business_unit_id, city_id, zone_id,
              radius_meters, max_accuracy_meters, applies_to_checkin, applies_to_checkout,
              status, effective_from, effective_until, version
       FROM public.attendance_geofences
       WHERE status = 'active' AND business_unit_id = $1::uuid`,
      [staffScope.businessUnitId]
    );

    const checkinRes = geofenceService.resolveApplicableGeofence(cfgRes.rows, staffScope, { mode: 'checkin' });
    const checkoutRes = geofenceService.resolveApplicableGeofence(cfgRes.rows, staffScope, { mode: 'checkout' });

    const hasConflict = checkoutRes.resolution === 'conflict';
    const checkinConfigured = false;
    const checkoutConfigured = checkoutRes.resolution === 'matched';
    const configured = checkinConfigured || checkoutConfigured;

    let message;
    let status;
    if (hasConflict) {
      status = 'config_conflict';
      message = geofenceService.buildStaffStatusMessage(geofenceService.GEOFENCE_OUTCOMES.CONFIG_CONFLICT);
    } else if (configured) {
      status = 'configured';
      message = geofenceService.buildStaffStatusMessage(geofenceService.GEOFENCE_OUTCOMES.NOT_CONFIGURED, { configured: true });
    } else {
      status = 'not_configured';
      message = geofenceService.buildStaffStatusMessage(geofenceService.GEOFENCE_OUTCOMES.NOT_CONFIGURED, { configured: false });
    }

    const activeCfg = checkoutRes.config;
    return {
      configured,
      status,
      message,
      checkinConfigured,
      checkoutConfigured,
      scopeLevel: checkoutRes.scopeLevel || null,
      locationLabel: activeCfg ? (activeCfg.site_label || activeCfg.name) : null,
      radiusMeters: activeCfg ? Number(activeCfg.radius_meters) : null,
      maxAccuracyMeters: activeCfg ? Number(activeCfg.max_accuracy_meters) : null
    };
  }

  return {
    assertReady,
    listGeofences,
    getGeofenceById,
    createGeofence,
    updateGeofence,
    activateGeofence: (id, opts) => setGeofenceStatus(id, 'active', opts),
    deactivateGeofence: (id, opts) => setGeofenceStatus(id, 'inactive', opts),
    getGeofenceHistory,
    resolveStaffEffectiveScope,
    evaluateStaffAttendance,
    getStaffGeofenceReadiness
  };
}

module.exports = {
  createGeofencePgRepo
};
