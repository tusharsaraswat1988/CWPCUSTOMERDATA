/**
 * Repository for Persistent Admin Notifications (GAP-023 / WS-2C)
 * Target Migration: 059_admin_notifications.sql
 *
 * Enforces:
 * - 503 fail-closed readiness check when migration 059 is not yet applied
 * - Dedupe suppression via dedupe_key unique index
 * - Role + Business Unit + City isolation
 * - Zero sensitive financial/salary/PIN/KYC data in notification payloads
 */
'use strict';

const defaultDb = require('../index');

const ALLOWED_SEVERITIES = new Set(['info', 'warning', 'high', 'critical', 'error']);
const SENSITIVE_KEY_PATTERN = /(salary|pin_hash|display_pin|password|kyc|aadhaar|pan_number|bank_account|secret|token)/i;

function createHttpError(message, statusCode, code, details = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  if (details) err.details = details;
  return err;
}

function sanitizeMetadata(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
  const cleaned = {};
  for (const [k, v] of Object.entries(input)) {
    if (SENSITIVE_KEY_PATTERN.test(k)) continue;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      cleaned[k] = sanitizeMetadata(v);
    } else {
      cleaned[k] = v;
    }
  }
  return cleaned;
}

function buildScopeWhereClauses({
  role = null,
  isSuperadmin = false,
  businessUnitIds = [],
  cityIds = [],
  businessUnitId = null,
  cityId = null
}, params) {
  const clauses = [];
  const buList = (Array.isArray(businessUnitIds) ? businessUnitIds : [...(businessUnitIds || [])]).filter(Boolean).map(String);
  const cityList = (Array.isArray(cityIds) ? cityIds : [...(cityIds || [])]).filter(Boolean).map(String);

  if (!isSuperadmin) {
    if (!role || role === 'unknown') {
      clauses.push('FALSE');
      return clauses;
    }

    params.push(String(role));
    clauses.push(`(cardinality(target_roles) = 0 OR $${params.length} = ANY(target_roles))`);

    if (role === 'business_unit_admin' || role === 'finance_admin') {
      if (buList.length === 0) {
        clauses.push('FALSE');
        return clauses;
      }
      params.push(buList);
      clauses.push(`(business_unit_id IS NULL OR business_unit_id = ANY($${params.length}::uuid[]))`);
    } else if (role === 'city_manager' || role === 'supervisor') {
      if (cityList.length === 0) {
        clauses.push('FALSE');
        return clauses;
      }
      params.push(cityList);
      clauses.push(`(city_id IS NULL OR city_id = ANY($${params.length}::uuid[]))`);
      if (buList.length > 0) {
        params.push(buList);
        clauses.push(`(business_unit_id IS NULL OR business_unit_id = ANY($${params.length}::uuid[]))`);
      }
    } else {
      clauses.push('FALSE');
      return clauses;
    }
  }

  if (businessUnitId) {
    params.push(String(businessUnitId));
    clauses.push(`business_unit_id = $${params.length}`);
  }
  if (cityId) {
    params.push(String(cityId));
    clauses.push(`city_id = $${params.length}`);
  }

  return clauses;
}

function createNotificationsRepo({ db = defaultDb } = {}) {
  async function checkReadiness(client = null) {
    const runner = client || db;
    const res = await runner.query(
      `SELECT (to_regclass('public.admin_notifications') IS NOT NULL) AS ready`
    );
    const ready = Boolean(res.rows[0] && res.rows[0].ready);
    return {
      ready,
      persistenceMode: ready ? 'postgresql' : 'unavailable',
      requiredMigration: '059_admin_notifications.sql'
    };
  }

  async function assertReady(client = null) {
    const status = await checkReadiness(client);
    if (!status.ready) {
      throw createHttpError(
        'Notifications persistence schema (migration 059) is not ready',
        503,
        'PERSISTENCE_UNAVAILABLE',
        { requiredMigration: '059_admin_notifications.sql' }
      );
    }
    return status;
  }

  async function createNotification(payload = {}, client = null) {
    const runner = client || db;
    await assertReady(runner);

    const title = String(payload.title || '').trim();
    const message = String(payload.message || '').trim();
    if (!title || !message) {
      throw createHttpError('Notification title and message are required', 400, 'VALIDATION_ERROR');
    }

    const severity = String(payload.severity || 'info').toLowerCase().trim();
    if (!ALLOWED_SEVERITIES.has(severity)) {
      throw createHttpError(`Invalid notification severity: ${severity}`, 400, 'VALIDATION_ERROR');
    }

    const category = String(payload.category || 'system').trim() || 'system';
    const dedupeKey = payload.dedupeKey ? String(payload.dedupeKey).trim() : null;
    const targetRoles = Array.isArray(payload.targetRoles)
      ? payload.targetRoles.map((r) => String(r).trim()).filter(Boolean)
      : [];
    const metadata = sanitizeMetadata(payload.metadata);

    const res = await runner.query(
      `INSERT INTO public.admin_notifications (
         dedupe_key, severity, category, title, message,
         entity_type, entity_id, business_unit_id, city_id, zone_id,
         target_roles, metadata, created_by, expires_at
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::text[], $12::jsonb, $13, $14)
       ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING
       RETURNING *`,
      [
        dedupeKey,
        severity,
        category,
        title,
        message,
        payload.entityType || null,
        payload.entityId ? String(payload.entityId) : null,
        payload.businessUnitId || null,
        payload.cityId || null,
        payload.zoneId || null,
        targetRoles,
        JSON.stringify(metadata),
        payload.createdBy || null,
        payload.expiresAt || null
      ]
    );

    if (res.rows.length === 0) {
      return { created: false, suppressed: true, dedupeKey, notification: null };
    }
    return { created: true, suppressed: false, dedupeKey, notification: res.rows[0] };
  }

  async function listNotifications(filters = {}, client = null) {
    const runner = client || db;
    await assertReady(runner);

    const params = [];
    const clauses = ['(expires_at IS NULL OR expires_at > CURRENT_TIMESTAMP)'];
    clauses.push(...buildScopeWhereClauses(filters, params));

    if (filters.unreadOnly) {
      clauses.push('is_read = FALSE');
    }
    if (filters.category) {
      params.push(String(filters.category));
      clauses.push(`category = $${params.length}`);
    }
    if (filters.severity) {
      params.push(String(filters.severity));
      clauses.push(`severity = $${params.length}`);
    }

    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const limit = Math.min(Math.max(Number(filters.limit || 50), 1), 200);
    const offset = Math.max(Number(filters.offset || 0), 0);

    const listParams = [...params, limit, offset];
    const listRes = await runner.query(
      `SELECT id, dedupe_key, severity, category, title, message,
              entity_type, entity_id, business_unit_id, city_id, zone_id,
              target_roles, is_read, read_by, read_by_actor, read_at,
              metadata, created_by, expires_at, created_at, updated_at
       FROM public.admin_notifications
       ${where}
       ORDER BY created_at DESC
       LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
      listParams
    );

    const countRes = await runner.query(
      `SELECT COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE is_read = FALSE)::int AS unread_count
       FROM public.admin_notifications
       ${where}`,
      params
    );

    const stats = countRes.rows[0] || { total: listRes.rows.length, unread_count: 0 };
    return {
      notifications: listRes.rows,
      total: Number(stats.total || 0),
      unreadCount: Number(stats.unread_count || 0),
      limit,
      offset
    };
  }

  async function markNotificationRead({
    id,
    actorId = null,
    username = null,
    role = null,
    isSuperadmin = false,
    businessUnitIds = [],
    cityIds = []
  } = {}, client = null) {
    const runner = client || db;
    await assertReady(runner);

    if (!id) {
      throw createHttpError('Notification id is required', 400, 'VALIDATION_ERROR');
    }

    const existingRes = await runner.query(
      `SELECT * FROM public.admin_notifications WHERE id = $1`,
      [id]
    );
    const existing = existingRes.rows[0];
    if (!existing) {
      throw createHttpError('Notification not found', 404, 'NOT_FOUND');
    }

    if (!isSuperadmin) {
      const roles = Array.isArray(existing.target_roles) ? existing.target_roles : [];
      if (roles.length > 0 && (!role || !roles.includes(role))) {
        throw createHttpError('Notification is restricted to other roles', 403, 'ROLE_PERMISSION_DENIED');
      }
      const buSet = new Set((businessUnitIds || []).filter(Boolean).map(String));
      const citySet = new Set((cityIds || []).filter(Boolean).map(String));

      if (existing.business_unit_id && !buSet.has(String(existing.business_unit_id))) {
        if (role === 'business_unit_admin' || role === 'finance_admin' || buSet.size > 0) {
          throw createHttpError('Notification belongs to another Business Unit', 403, 'CROSS_BU_DENIED');
        }
      }
      if ((role === 'city_manager' || role === 'supervisor') && existing.city_id && !citySet.has(String(existing.city_id))) {
        throw createHttpError('Notification belongs to another City', 403, 'CROSS_CITY_DENIED');
      }
    }

    const actorLabel = username || actorId || 'admin';
    const readEntry = JSON.stringify([{
      actorId: actorId ? String(actorId) : null,
      username: username || null,
      readAt: new Date().toISOString()
    }]);

    const updateRes = await runner.query(
      `UPDATE public.admin_notifications
       SET is_read = TRUE,
           read_by_actor = COALESCE(read_by_actor, $2),
           read_at = COALESCE(read_at, CURRENT_TIMESTAMP),
           read_by = COALESCE(read_by, '[]'::jsonb) || $3::jsonb,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $1
       RETURNING *`,
      [id, String(actorLabel), readEntry]
    );
    return updateRes.rows[0] || existing;
  }

  async function markAllNotificationsRead({
    role = null,
    isSuperadmin = false,
    businessUnitIds = [],
    cityIds = [],
    businessUnitId = null,
    cityId = null,
    actorId = null,
    username = null
  } = {}, client = null) {
    const runner = client || db;
    await assertReady(runner);

    const actorLabel = String(username || actorId || 'admin');
    const readEntry = JSON.stringify([{
      actorId: actorId ? String(actorId) : null,
      username: username || null,
      readAt: new Date().toISOString()
    }]);

    const params = [actorLabel, readEntry];
    const clauses = ['is_read = FALSE'];
    clauses.push(...buildScopeWhereClauses({
      role,
      isSuperadmin,
      businessUnitIds,
      cityIds,
      businessUnitId,
      cityId
    }, params));

    const where = `WHERE ${clauses.join(' AND ')}`;
    const res = await runner.query(
      `UPDATE public.admin_notifications
       SET is_read = TRUE,
           read_by_actor = COALESCE(read_by_actor, $1),
           read_at = COALESCE(read_at, CURRENT_TIMESTAMP),
           read_by = COALESCE(read_by, '[]'::jsonb) || $2::jsonb,
           updated_at = CURRENT_TIMESTAMP
       ${where}
       RETURNING id`,
      params
    );

    return {
      updatedCount: res.rows.length,
      updatedIds: res.rows.map((r) => r.id)
    };
  }

  return {
    checkReadiness,
    assertReady,
    createNotification,
    listNotifications,
    markNotificationRead,
    markAllNotificationsRead
  };
}

const defaultRepo = createNotificationsRepo();

module.exports = {
  createNotificationsRepo,
  ...defaultRepo
};
