/**
 * Repository for Admin Security:
 * - admin_trusted_devices
 * - admin_security_events
 */
const db = require('../index');

async function createTrustedDevice({
  adminId = null,
  tokenHash,
  deviceLabel,
  browser,
  os,
  trustExpiresAt,
  ipAddress = null,
  ipMasked = null,
  approximateLocation = null,
  enrolledVia = 'login'
}, client = null) {
  const runner = client || db;
  const res = await runner.query(
    `INSERT INTO public.admin_trusted_devices (
       admin_id, token_hash, device_label, browser, os, trust_expires_at, ip_address,
       ip_masked, last_ip_masked, approximate_location, enrolled_via
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8, $9, $10)
     RETURNING *`,
    [adminId, tokenHash, deviceLabel, browser, os, trustExpiresAt, ipAddress, ipMasked, approximateLocation, enrolledVia]
  );
  return res.rows[0];
}

async function findActiveTrustedDeviceByHash(tokenHash, client = null) {
  const runner = client || db;
  const res = await runner.query(
    `SELECT * FROM public.admin_trusted_devices
     WHERE token_hash = $1
       AND revoked_at IS NULL
       AND trust_expires_at > CURRENT_TIMESTAMP
     LIMIT 1`,
    [tokenHash]
  );
  return res.rows[0] || null;
}

async function findTrustedDeviceByHashAny(tokenHash, client = null) {
  const runner = client || db;
  const res = await runner.query(
    `SELECT * FROM public.admin_trusted_devices
     WHERE token_hash = $1
     LIMIT 1`,
    [tokenHash]
  );
  return res.rows[0] || null;
}

async function touchTrustedDevice(id, ipAddress = null, { ipMasked = null, approximateLocation = null } = {}, client = null) {
  const runner = client || db;
  await runner.query(
    `UPDATE public.admin_trusted_devices
     SET last_used_at = CURRENT_TIMESTAMP,
         ip_address = COALESCE($2, ip_address),
         last_ip_masked = COALESCE($3, last_ip_masked),
         approximate_location = COALESCE($4, approximate_location)
     WHERE id = $1`,
    [id, ipAddress, ipMasked, approximateLocation]
  );
}

async function listActiveTrustedDevices(adminId = null, client = null) {
  const runner = client || db;
  const res = await runner.query(
    `SELECT id, admin_id, token_hash, device_label, browser, os,
            first_registered_at, last_used_at, trust_expires_at,
            ip_masked, last_ip_masked, approximate_location, enrolled_via
     FROM public.admin_trusted_devices
     WHERE revoked_at IS NULL
       AND trust_expires_at > CURRENT_TIMESTAMP
       AND ($1::uuid IS NULL OR admin_id = $1)
     ORDER BY last_used_at DESC`,
    [adminId]
  );
  return res.rows;
}

async function renameTrustedDevice(id, deviceLabel, client = null) {
  const runner = client || db;
  const res = await runner.query(
    `UPDATE public.admin_trusted_devices
     SET device_label = $2
     WHERE id = $1 AND revoked_at IS NULL
     RETURNING *`,
    [id, deviceLabel]
  );
  return res.rows[0] || null;
}

async function revokeTrustedDevice(id, revokedBy = 'admin', client = null) {
  const runner = client || db;
  const res = await runner.query(
    `UPDATE public.admin_trusted_devices
     SET revoked_at = CURRENT_TIMESTAMP, revoked_by = $2
     WHERE id = $1 AND revoked_at IS NULL
     RETURNING *`,
    [id, revokedBy]
  );
  return res.rows[0] || null;
}

async function revokeOtherTrustedDevices(currentDeviceId, revokedBy = 'admin', client = null) {
  const runner = client || db;
  const res = await runner.query(
    `UPDATE public.admin_trusted_devices
     SET revoked_at = CURRENT_TIMESTAMP, revoked_by = $2
     WHERE revoked_at IS NULL
       AND ($1::uuid IS NULL OR id <> $1)`,
    [currentDeviceId || null, revokedBy]
  );
  return res.rowCount || 0;
}

async function revokeAllTrustedDevicesForAdmin(adminId, revokedBy = 'admin', client = null) {
  const runner = client || db;
  const res = await runner.query(
    `UPDATE public.admin_trusted_devices
     SET revoked_at = CURRENT_TIMESTAMP, revoked_by = $2
     WHERE revoked_at IS NULL AND ($1::uuid IS NULL OR admin_id = $1)`,
    [adminId || null, revokedBy]
  );
  return res.rowCount || 0;
}

async function logSecurityEvent({
  eventType,
  actor = 'admin',
  actorAdminId = null,
  ipAddress = null,
  ipMasked = null,
  approximateLocation = null,
  browser = null,
  os = null,
  summary,
  severity = 'info',
  correlationId = null,
  metadata = {},
  retentionDays = 365
}, client = null) {
  const runner = client || db;
  const safeSeverity = ['info', 'warning', 'high', 'critical'].includes(severity) ? severity : 'info';
  const safeRetention = Math.min(Math.max(Number(retentionDays) || 365, 30), 1825);
  const res = await runner.query(
    `INSERT INTO public.admin_security_events (
       event_type, actor, actor_admin_id, ip_address, ip_masked, approximate_location,
       browser, os, summary, severity, correlation_id, metadata, retention_until
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb, NOW() + ($13::int * INTERVAL '1 day'))
     RETURNING *`,
    [
      eventType,
      actor,
      actorAdminId,
      ipAddress,
      ipMasked,
      approximateLocation,
      browser,
      os,
      summary,
      safeSeverity,
      correlationId,
      JSON.stringify(metadata && typeof metadata === 'object' ? metadata : {}),
      safeRetention
    ]
  );
  return res.rows[0];
}

async function listSecurityEvents(optionsOrLimit = 50, client = null) {
  const runner = client || db;
  const opts = typeof optionsOrLimit === 'object' && optionsOrLimit !== null
    ? optionsOrLimit
    : { limit: optionsOrLimit };
  const safeLimit = Math.min(Math.max(Number(opts.limit) || 50, 1), 200);
  const safeOffset = Math.max(Number(opts.offset) || 0, 0);
  const clauses = [];
  const params = [];

  if (opts.eventType && String(opts.eventType).trim()) {
    params.push(String(opts.eventType).trim());
    clauses.push(`event_type = $${params.length}`);
  }
  if (opts.severity && ['info', 'warning', 'high', 'critical'].includes(opts.severity)) {
    params.push(opts.severity);
    clauses.push(`severity = $${params.length}`);
  }
  if (opts.actor && String(opts.actor).trim()) {
    params.push(`%${String(opts.actor).trim()}%`);
    clauses.push(`actor ILIKE $${params.length}`);
  }
  if (opts.search && String(opts.search).trim()) {
    params.push(`%${String(opts.search).trim()}%`);
    clauses.push(`(summary ILIKE $${params.length} OR event_type ILIKE $${params.length} OR actor ILIKE $${params.length})`);
  }

  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  params.push(safeLimit, safeOffset);
  const res = await runner.query(
    `SELECT id, event_type, actor, actor_admin_id, ip_address, ip_masked, approximate_location,
            browser, os, summary, severity, correlation_id, metadata, created_at
     FROM public.admin_security_events
     ${where}
     ORDER BY created_at DESC
     LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params
  );
  return res.rows;
}

async function countSecurityEvents(opts = {}, client = null) {
  const runner = client || db;
  const clauses = [];
  const params = [];
  if (opts.eventType && String(opts.eventType).trim()) {
    params.push(String(opts.eventType).trim());
    clauses.push(`event_type = $${params.length}`);
  }
  if (opts.severity && ['info', 'warning', 'high', 'critical'].includes(opts.severity)) {
    params.push(opts.severity);
    clauses.push(`severity = $${params.length}`);
  }
  if (opts.actor && String(opts.actor).trim()) {
    params.push(`%${String(opts.actor).trim()}%`);
    clauses.push(`actor ILIKE $${params.length}`);
  }
  if (opts.search && String(opts.search).trim()) {
    params.push(`%${String(opts.search).trim()}%`);
    clauses.push(`(summary ILIKE $${params.length} OR event_type ILIKE $${params.length} OR actor ILIKE $${params.length})`);
  }
  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const res = await runner.query(`SELECT COUNT(*)::int AS cnt FROM public.admin_security_events ${where}`, params);
  return res.rows[0]?.cnt || 0;
}

async function purgeExpiredSecurityEvents(client = null) {
  const runner = client || db;
  const res = await runner.query(
    `DELETE FROM public.admin_security_events WHERE retention_until < NOW()`
  );
  return res.rowCount || 0;
}

module.exports = {
  createTrustedDevice,
  findActiveTrustedDeviceByHash,
  findTrustedDeviceByHashAny,
  touchTrustedDevice,
  listActiveTrustedDevices,
  renameTrustedDevice,
  revokeTrustedDevice,
  revokeOtherTrustedDevices,
  revokeAllTrustedDevicesForAdmin,
  logSecurityEvent,
  listSecurityEvents,
  countSecurityEvents,
  purgeExpiredSecurityEvents
};
