/**
 * Repository for table: auth_sessions
 */
const db = require('../index');

async function createSession({
  tokenHash,
  userType,
  staffId = null,
  adminId = null,
  expiresAt,
  ipAddress = null,
  userAgent = null,
  deviceId = null,
  deviceLabel = null,
  browser = null,
  os = null,
  trustedDeviceId = null,
  sessionEpoch = 1,
  authMethod = 'password',
  mfaVerified = false,
  mfaVerifiedAt = null,
  approximateLocation = null,
  rotatedFromHash = null
}, client = null) {
  const runner = client || db;
  const res = await runner.query(
    `INSERT INTO public.auth_sessions (
       token_hash, user_type, staff_id, admin_id, expires_at, ip_address, user_agent, device_id,
       last_activity_at, device_label, browser, os, trusted_device_id,
       session_epoch, auth_method, mfa_verified, mfa_verified_at, approximate_location, rotated_from_hash
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, CURRENT_TIMESTAMP, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)
     RETURNING *`,
    [
      tokenHash, userType, staffId, adminId, expiresAt, ipAddress, userAgent, deviceId,
      deviceLabel, browser, os, trustedDeviceId,
      sessionEpoch, authMethod, Boolean(mfaVerified), mfaVerifiedAt, approximateLocation, rotatedFromHash
    ]
  );
  return res.rows[0];
}

async function findActiveSession(tokenHash, client = null) {
  const runner = client || db;
  const res = await runner.query(
    `SELECT s.*, 
            st.staff_code, st.name AS staff_name, st.phone AS staff_phone,
            (st.status = 'Active' AND st.deleted_at IS NULL) AS staff_active,
            adm.username AS admin_username, adm.role AS admin_role, adm.is_active AS admin_active,
            adm.security_epoch AS admin_security_epoch, adm.mfa_enforced AS admin_mfa_enforced
     FROM public.auth_sessions s
     LEFT JOIN public.staff st ON s.staff_id = st.id
     LEFT JOIN public.admin_users adm ON s.admin_id = adm.id
     WHERE s.token_hash = $1 
       AND s.revoked_at IS NULL 
       AND s.expires_at > CURRENT_TIMESTAMP
     LIMIT 1`,
    [tokenHash]
  );
  return res.rows[0] || null;
}

async function findActiveForStaff(staffId, client = null) {
  const runner = client || db;
  const res = await runner.query(
    `SELECT * FROM public.auth_sessions
     WHERE staff_id = $1 
       AND revoked_at IS NULL 
       AND expires_at > CURRENT_TIMESTAMP
     ORDER BY created_at DESC
     LIMIT 1`,
    [staffId]
  );
  return res.rows[0] || null;
}

async function revokeSession(tokenHash, revokedBy = 'user', client = null) {
  const runner = client || db;
  const res = await runner.query(
    `UPDATE public.auth_sessions
     SET revoked_at = CURRENT_TIMESTAMP, revoked_by = $2
     WHERE token_hash = $1 AND revoked_at IS NULL
     RETURNING *`,
    [tokenHash, revokedBy]
  );
  return res.rows[0] || null;
}

async function revokeAllForStaff(staffId, revokedBy = 'system', client = null) {
  const runner = client || db;
  const res = await runner.query(
    `UPDATE public.auth_sessions
     SET revoked_at = CURRENT_TIMESTAMP, revoked_by = $2
     WHERE staff_id = $1 AND revoked_at IS NULL`,
    [staffId, revokedBy]
  );
  return res.rowCount || 0;
}

async function revokeAllForAdmin(adminId, revokedBy = 'system', client = null) {
  const runner = client || db;
  const res = await runner.query(
    `UPDATE public.auth_sessions
     SET revoked_at = CURRENT_TIMESTAMP, revoked_by = $2
     WHERE admin_id = $1 AND revoked_at IS NULL`,
    [adminId, revokedBy]
  );
  return res.rowCount || 0;
}

async function touchAdminSession(tokenHash, client = null) {
  const runner = client || db;
  await runner.query(
    `UPDATE public.auth_sessions
     SET last_activity_at = CURRENT_TIMESTAMP
     WHERE token_hash = $1 AND revoked_at IS NULL`,
    [tokenHash]
  );
}

async function extendStaffSession(tokenHash, expiresAt, client = null) {
  const runner = client || db;
  await runner.query(
    `UPDATE public.auth_sessions
     SET last_activity_at = CURRENT_TIMESTAMP,
         expires_at = $2
     WHERE token_hash = $1
       AND user_type = 'staff'
       AND revoked_at IS NULL`,
    [tokenHash, expiresAt]
  );
}

async function listActiveAdminSessions(adminId = null, client = null) {
  const runner = client || db;
  const res = await runner.query(
    `SELECT token_hash, admin_id, ip_address, user_agent, device_label, browser, os,
            trusted_device_id, created_at, last_activity_at, expires_at,
            auth_method, mfa_verified, mfa_verified_at, approximate_location, session_epoch
     FROM public.auth_sessions
     WHERE user_type = 'admin'
       AND revoked_at IS NULL
       AND expires_at > CURRENT_TIMESTAMP
       AND ($1::uuid IS NULL OR admin_id = $1)
     ORDER BY last_activity_at DESC`,
    [adminId]
  );
  return res.rows;
}

async function listActiveAdminSessionsForUpdate(adminId, idleTimeoutMs, client) {
  const res = await client.query(
    `SELECT token_hash, device_label, browser, os, created_at, last_activity_at, expires_at,
            auth_method, mfa_verified, approximate_location
     FROM public.auth_sessions
     WHERE user_type = 'admin'
       AND admin_id = $1
       AND revoked_at IS NULL
       AND expires_at > CURRENT_TIMESTAMP
       AND COALESCE(last_activity_at, created_at) > CURRENT_TIMESTAMP - ($2::bigint * INTERVAL '1 millisecond')
     ORDER BY created_at ASC
     FOR UPDATE`,
    [adminId, idleTimeoutMs]
  );
  return res.rows;
}

async function revokeSessionsForTrustedDevice(trustedDeviceId, revokedBy = 'device_revoked', client = null) {
  const runner = client || db;
  const res = await runner.query(
    `UPDATE public.auth_sessions
     SET revoked_at = CURRENT_TIMESTAMP, revoked_by = $2
     WHERE trusted_device_id = $1 AND revoked_at IS NULL`,
    [trustedDeviceId, revokedBy]
  );
  return res.rowCount || 0;
}

async function revokeOtherAdminSessions(currentTokenHash, revokedBy = 'admin_logout_others', adminId = null, client = null) {
  const runner = client || db;
  const res = await runner.query(
    `UPDATE public.auth_sessions
     SET revoked_at = CURRENT_TIMESTAMP, revoked_by = $2
     WHERE user_type = 'admin'
       AND revoked_at IS NULL
       AND token_hash <> $1
       AND ($3::uuid IS NULL OR admin_id = $3)`,
    [currentTokenHash, revokedBy, adminId || null]
  );
  return res.rowCount || 0;
}

async function revokeAllAdminSessionsAny(revokedBy = 'admin_logout_all', client = null) {
  const runner = client || db;
  const res = await runner.query(
    `UPDATE public.auth_sessions
     SET revoked_at = CURRENT_TIMESTAMP, revoked_by = $1
     WHERE user_type = 'admin'
       AND revoked_at IS NULL`,
    [revokedBy]
  );
  return res.rowCount || 0;
}

async function cleanupExpired(client = null) {
  const runner = client || db;
  const res = await runner.query(
    `DELETE FROM public.auth_sessions
     WHERE expires_at < CURRENT_TIMESTAMP - INTERVAL '7 days'`
  );
  return res.rowCount || 0;
}

module.exports = {
  createSession,
  findActiveSession,
  findActiveForStaff,
  revokeSession,
  revokeAllForStaff,
  revokeAllForAdmin,
  revokeSessionsForTrustedDevice,
  touchAdminSession,
  extendStaffSession,
  listActiveAdminSessions,
  listActiveAdminSessionsForUpdate,
  revokeOtherAdminSessions,
  revokeAllAdminSessionsAny,
  cleanupExpired
};
