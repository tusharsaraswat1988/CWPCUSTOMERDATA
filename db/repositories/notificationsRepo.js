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

function buildRecipientKey({ actorId = null, username = null, role = null } = {}) {
  const raw = username || actorId || role || 'admin';
  return String(raw).trim().toLowerCase();
}

function buildScopeWhereClauses({
  role = null,
  isSuperadmin = false,
  businessUnitIds = [],
  cityIds = [],
  businessUnitId = null,
  cityId = null,
  tableAlias = ''
}, params) {
  const col = (name) => (tableAlias ? `${tableAlias}.${name}` : name);
  const clauses = [];
  const buList = (Array.isArray(businessUnitIds) ? businessUnitIds : [...(businessUnitIds || [])]).filter(Boolean).map(String);
  const cityList = (Array.isArray(cityIds) ? cityIds : [...(cityIds || [])]).filter(Boolean).map(String);

  if (!isSuperadmin) {
    if (!role || role === 'unknown') {
      clauses.push('FALSE');
      return clauses;
    }

    params.push(String(role));
    clauses.push(`(cardinality(${col('target_roles')}) = 0 OR $${params.length} = ANY(${col('target_roles')}))`);

    if (role === 'business_unit_admin' || role === 'finance_admin') {
      if (buList.length === 0) {
        clauses.push('FALSE');
        return clauses;
      }
      params.push(buList);
      clauses.push(`(${col('business_unit_id')} IS NULL OR ${col('business_unit_id')} = ANY($${params.length}::uuid[]))`);
    } else if (role === 'city_manager' || role === 'supervisor') {
      if (cityList.length === 0) {
        clauses.push('FALSE');
        return clauses;
      }
      params.push(cityList);
      clauses.push(`(${col('city_id')} IS NULL OR ${col('city_id')} = ANY($${params.length}::uuid[]))`);
      if (buList.length > 0) {
        params.push(buList);
        clauses.push(`(${col('business_unit_id')} IS NULL OR ${col('business_unit_id')} = ANY($${params.length}::uuid[]))`);
      }
    } else {
      clauses.push('FALSE');
      return clauses;
    }
  }

  if (businessUnitId) {
    params.push(String(businessUnitId));
    clauses.push(`${col('business_unit_id')} = $${params.length}`);
  }
  if (cityId) {
    params.push(String(cityId));
    clauses.push(`${col('city_id')} = $${params.length}`);
  }

  return clauses;
}

function createNotificationsRepo({ db = defaultDb } = {}) {
  let readyConfirmedAt = 0;
  const READY_CACHE_TTL_MS = 5 * 60 * 1000;

  async function checkReadiness(client = null) {
    const runner = client || db;
    const res = await runner.query(
      `SELECT (
         to_regclass('public.admin_notifications') IS NOT NULL AND
         to_regclass('public.admin_notification_reads') IS NOT NULL
       ) AS ready`
    );
    const ready = Boolean(res.rows[0] && res.rows[0].ready);
    if (ready && (!client || client === db)) {
      readyConfirmedAt = Date.now();
    }
    return {
      ready,
      persistenceMode: ready ? 'postgresql' : 'unavailable',
      requiredMigration: '059_admin_notifications.sql'
    };
  }

  async function assertReady(client = null) {
    if ((!client || client === db) && readyConfirmedAt && (Date.now() - readyConfirmedAt) < READY_CACHE_TTL_MS) {
      return { ready: true, persistenceMode: 'postgresql', requiredMigration: '059_admin_notifications.sql' };
    }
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

    const recipientKey = buildRecipientKey(filters);
    const params = [recipientKey];
    const clauses = ['(n.expires_at IS NULL OR n.expires_at > CURRENT_TIMESTAMP)'];
    clauses.push(...buildScopeWhereClauses({ ...filters, tableAlias: 'n' }, params));

    if (filters.unreadOnly) {
      clauses.push('r.notification_id IS NULL');
    }
    if (filters.category) {
      params.push(String(filters.category));
      clauses.push(`n.category = $${params.length}`);
    }
    if (filters.severity) {
      params.push(String(filters.severity));
      clauses.push(`n.severity = $${params.length}`);
    }

    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const limit = Math.min(Math.max(Number(filters.limit || 50), 1), 200);
    const offset = Math.max(Number(filters.offset || 0), 0);

    const listParams = [...params, limit, offset];
    const [listRes, countRes] = await Promise.all([
      runner.query(
        `SELECT n.id, n.dedupe_key, n.severity, n.category, n.title, n.message,
                n.entity_type, n.entity_id, n.business_unit_id, n.city_id, n.zone_id,
                n.target_roles,
                (r.notification_id IS NOT NULL) AS is_read,
                r.read_at AS read_at,
                n.metadata, n.created_by, n.expires_at, n.created_at, n.updated_at
         FROM public.admin_notifications n
         LEFT JOIN public.admin_notification_reads r
           ON r.notification_id = n.id AND r.recipient_key = $1
         ${where}
         ORDER BY n.created_at DESC
         LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
        listParams
      ),
      runner.query(
        `SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE r.notification_id IS NULL)::int AS unread_count
         FROM public.admin_notifications n
         LEFT JOIN public.admin_notification_reads r
           ON r.notification_id = n.id AND r.recipient_key = $1
         ${where}`,
        params
      ),
    ]);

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

    const recipientKey = buildRecipientKey({ actorId, username, role });
    const insRes = await runner.query(
      `INSERT INTO public.admin_notification_reads (notification_id, recipient_key, actor_id, username)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (notification_id, recipient_key) DO NOTHING
       RETURNING read_at`,
      [id, recipientKey, actorId ? String(actorId) : null, username ? String(username) : null]
    );
    return {
      ...existing,
      is_read: true,
      read_at: insRes.rows[0]?.read_at || new Date().toISOString()
    };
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

    const recipientKey = buildRecipientKey({ actorId, username, role });
    const params = [
      recipientKey,
      actorId ? String(actorId) : null,
      username ? String(username) : null
    ];
    const clauses = [
      'r.notification_id IS NULL',
      '(n.expires_at IS NULL OR n.expires_at > CURRENT_TIMESTAMP)'
    ];
    clauses.push(...buildScopeWhereClauses({
      role,
      isSuperadmin,
      businessUnitIds,
      cityIds,
      businessUnitId,
      cityId,
      tableAlias: 'n'
    }, params));

    const where = `WHERE ${clauses.join(' AND ')}`;
    const res = await runner.query(
      `INSERT INTO public.admin_notification_reads (notification_id, recipient_key, actor_id, username)
       SELECT n.id, $1, $2, $3
       FROM public.admin_notifications n
       LEFT JOIN public.admin_notification_reads r
         ON r.notification_id = n.id AND r.recipient_key = $1
       ${where}
       ON CONFLICT (notification_id, recipient_key) DO NOTHING
       RETURNING notification_id`,
      params
    );

    return {
      updatedCount: res.rows.length,
      updatedIds: res.rows.map((r) => r.notification_id || r.id)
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
