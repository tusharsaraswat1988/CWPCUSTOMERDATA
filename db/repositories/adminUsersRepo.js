/**
 * Repository for table: admin_users
 */
const db = require('../index');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const SAFE_ADMIN_COLUMNS = `
  id, username, phone, email, display_name, role, is_active,
  password_algo, password_changed_at, mfa_enforced, totp_enrolled,
  recovery_codes_generated_at, security_epoch, failed_attempts, locked_until,
  last_login_at, created_by, updated_by, created_at, updated_at
`;

function sanitizeAdminRow(row) {
  if (!row || typeof row !== 'object') return null;
  const copy = { ...row };
  delete copy.password_hash;
  return copy;
}

function isPgRunner(candidate) {
  return Boolean(candidate && typeof candidate.query === 'function');
}

async function findByUsername(username, client = null) {
  const clean = String(username || '').trim();
  if (!clean) return null;
  const runner = client || db;
  const res = await runner.query(
    'SELECT * FROM public.admin_users WHERE LOWER(username) = LOWER($1) LIMIT 1',
    [clean]
  );
  return res.rows[0] || null;
}

async function findById(id, client = null) {
  if (!id || !UUID_RE.test(String(id).trim())) return null;
  const runner = client || db;
  const res = await runner.query(
    'SELECT * FROM public.admin_users WHERE id = $1 LIMIT 1',
    [String(id).trim()]
  );
  return res.rows[0] || null;
}

async function findSafeById(id, client = null) {
  if (!id || !UUID_RE.test(String(id).trim())) return null;
  const runner = client || db;
  const res = await runner.query(
    `SELECT ${SAFE_ADMIN_COLUMNS} FROM public.admin_users WHERE id = $1 LIMIT 1`,
    [String(id).trim()]
  );
  return res.rows[0] || null;
}

async function listAdmins({ includeInactive = true, role = null, search = null, limit = 100, offset = 0 } = {}, client = null) {
  const runner = client || db;
  const clauses = [];
  const params = [];

  if (!includeInactive) {
    clauses.push('u.is_active = TRUE');
  }
  if (role) {
    params.push(String(role).trim().toLowerCase());
    clauses.push(`LOWER(u.role) = $${params.length}`);
  }
  if (search && String(search).trim()) {
    params.push(`%${String(search).trim()}%`);
    clauses.push(`(u.username ILIKE $${params.length} OR COALESCE(u.display_name, '') ILIKE $${params.length} OR COALESCE(u.email, '') ILIKE $${params.length})`);
  }

  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const safeLimit = Math.min(Math.max(Number(limit) || 100, 1), 500);
  const safeOffset = Math.max(Number(offset) || 0, 0);
  params.push(safeLimit, safeOffset);

  const res = await runner.query(
    `SELECT u.id, u.username, u.phone, u.email, u.display_name, u.role, u.is_active,
            u.password_algo, u.password_changed_at, u.mfa_enforced, u.totp_enrolled,
            u.recovery_codes_generated_at, u.security_epoch, u.failed_attempts, u.locked_until,
            u.last_login_at, u.created_by, u.updated_by, u.created_at, u.updated_at,
            COALESCE((
              SELECT COUNT(*)::int FROM public.admin_webauthn_credentials c
              WHERE c.admin_id = u.id AND c.revoked_at IS NULL
            ), 0) AS passkey_count,
            COALESCE((
              SELECT COUNT(*)::int FROM public.admin_recovery_codes rc
              WHERE rc.admin_id = u.id AND rc.used_at IS NULL AND rc.revoked_at IS NULL
            ), 0) AS recovery_codes_remaining
     FROM public.admin_users u
     ${where}
     ORDER BY u.created_at ASC
     LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params
  );
  return res.rows;
}

async function createAdmin({
  username,
  phone = null,
  email = null,
  displayName = null,
  passwordHash,
  passwordAlgo = 'scrypt',
  passwordChangedAt = null,
  role,
  isActive = true,
  mfaEnforced = false,
  totpEnrolled = false,
  createdBy = null,
  updatedBy = null
}, client = null) {
  const runner = client || db;
  if (!role || typeof role !== 'string' || !role.trim()) {
    throw new Error('Admin role is required when creating an admin user.');
  }
  const cleanUsername = String(username || '').trim();
  if (!cleanUsername) {
    throw new Error('Admin username is required.');
  }
  const cleanPhone = phone ? String(phone).trim().slice(0, 10) : null;
  const cleanEmail = email ? String(email).trim().toLowerCase().slice(0, 255) : null;
  const cleanDisplayName = displayName ? String(displayName).trim().slice(0, 120) : null;

  const res = await runner.query(
    `INSERT INTO public.admin_users (
       username, phone, email, display_name, password_hash, password_algo,
       password_changed_at, role, is_active, mfa_enforced, totp_enrolled,
       created_by, updated_by
     )
     VALUES ($1, $2, $3, $4, $5, $6, COALESCE($7, CURRENT_TIMESTAMP), $8, $9, $10, $11, $12, $13)
     RETURNING *`,
    [
      cleanUsername,
      cleanPhone,
      cleanEmail,
      cleanDisplayName,
      passwordHash,
      passwordAlgo || 'scrypt',
      passwordChangedAt,
      role.trim(),
      Boolean(isActive),
      Boolean(mfaEnforced),
      Boolean(totpEnrolled),
      createdBy || null,
      updatedBy || createdBy || null
    ]
  );
  return res.rows[0];
}

async function updatePassword(id, passwordHash, optionsOrClient = null, maybeClient = null) {
  const opts = isPgRunner(optionsOrClient) ? {} : (optionsOrClient || {});
  const runner = (isPgRunner(optionsOrClient) ? optionsOrClient : maybeClient) || db;

  const setClauses = [
    'password_hash = $2',
    'password_changed_at = CURRENT_TIMESTAMP',
    'updated_at = CURRENT_TIMESTAMP'
  ];
  const params = [id, passwordHash];

  if (opts.passwordAlgo) {
    params.push(String(opts.passwordAlgo).trim());
    setClauses.push(`password_algo = $${params.length}`);
  }
  if (opts.updatedBy !== undefined) {
    params.push(opts.updatedBy ? String(opts.updatedBy).trim().slice(0, 100) : null);
    setClauses.push(`updated_by = $${params.length}`);
  }
  if (opts.incrementEpoch) {
    setClauses.push('security_epoch = security_epoch + 1');
  }

  const res = await runner.query(
    `UPDATE public.admin_users
     SET ${setClauses.join(', ')}
     WHERE id = $1
     RETURNING *`,
    params
  );
  return res.rows[0] || null;
}

async function updateAdmin(id, patch = {}, client = null) {
  if (!id || !UUID_RE.test(String(id).trim())) return null;
  const runner = client || db;
  const fields = [];
  const params = [String(id).trim()];

  const columnMap = {
    phone: patch.phone !== undefined ? (patch.phone ? String(patch.phone).trim().slice(0, 10) : null) : undefined,
    email: patch.email !== undefined ? (patch.email ? String(patch.email).trim().toLowerCase().slice(0, 255) : null) : undefined,
    display_name: patch.displayName !== undefined
      ? (patch.displayName ? String(patch.displayName).trim().slice(0, 120) : null)
      : patch.display_name,
    role: patch.role !== undefined ? String(patch.role).trim() : undefined,
    is_active: patch.isActive !== undefined ? Boolean(patch.isActive) : (patch.is_active !== undefined ? Boolean(patch.is_active) : undefined),
    password_hash: patch.passwordHash !== undefined ? patch.passwordHash : patch.password_hash,
    password_algo: patch.passwordAlgo !== undefined ? patch.passwordAlgo : patch.password_algo,
    password_changed_at: patch.passwordChangedAt !== undefined ? patch.passwordChangedAt : patch.password_changed_at,
    mfa_enforced: patch.mfaEnforced !== undefined ? Boolean(patch.mfaEnforced) : (patch.mfa_enforced !== undefined ? Boolean(patch.mfa_enforced) : undefined),
    totp_enrolled: patch.totpEnrolled !== undefined ? Boolean(patch.totpEnrolled) : (patch.totp_enrolled !== undefined ? Boolean(patch.totp_enrolled) : undefined),
    recovery_codes_generated_at: patch.recoveryCodesGeneratedAt !== undefined
      ? patch.recoveryCodesGeneratedAt
      : patch.recovery_codes_generated_at,
    failed_attempts: patch.failedAttempts !== undefined ? patch.failedAttempts : patch.failed_attempts,
    locked_until: patch.lockedUntil !== undefined ? patch.lockedUntil : patch.locked_until,
    updated_by: patch.updatedBy !== undefined
      ? (patch.updatedBy ? String(patch.updatedBy).trim().slice(0, 100) : null)
      : patch.updated_by
  };

  for (const [col, val] of Object.entries(columnMap)) {
    if (val !== undefined) {
      params.push(val);
      fields.push(`${col} = $${params.length}`);
    }
  }

  if (patch.incrementEpoch) {
    fields.push('security_epoch = security_epoch + 1');
  }

  if (fields.length === 0) {
    return findSafeById(id, runner);
  }

  fields.push('updated_at = CURRENT_TIMESTAMP');
  const res = await runner.query(
    `UPDATE public.admin_users
     SET ${fields.join(', ')}
     WHERE id = $1
     RETURNING ${SAFE_ADMIN_COLUMNS}`,
    params
  );
  return res.rows[0] || null;
}

async function incrementSecurityEpoch(id, updatedBy = null, client = null) {
  if (!id || !UUID_RE.test(String(id).trim())) return null;
  const runner = client || db;
  const res = await runner.query(
    `UPDATE public.admin_users
     SET security_epoch = security_epoch + 1,
         updated_by = COALESCE($2, updated_by),
         updated_at = CURRENT_TIMESTAMP
     WHERE id = $1
     RETURNING ${SAFE_ADMIN_COLUMNS}`,
    [String(id).trim(), updatedBy ? String(updatedBy).trim().slice(0, 100) : null]
  );
  return res.rows[0] || null;
}

async function updateLastLogin(id, client = null) {
  const runner = client || db;
  await runner.query(
    `UPDATE public.admin_users
     SET last_login_at = CURRENT_TIMESTAMP,
         failed_attempts = 0,
         locked_until = NULL
     WHERE id = $1`,
    [id]
  );
}

async function countAdmins(client = null) {
  const runner = client || db;
  const res = await runner.query('SELECT count(*)::int AS count FROM public.admin_users');
  return res.rows[0].count;
}

async function countActiveSuperadmins(client = null) {
  const runner = client || db;
  const res = await runner.query(
    `SELECT count(*)::int AS count
     FROM public.admin_users
     WHERE is_active = TRUE AND LOWER(role) = 'superadmin'`
  );
  return res.rows[0].count;
}

module.exports = {
  SAFE_ADMIN_COLUMNS,
  sanitizeAdminRow,
  findByUsername,
  findById,
  findSafeById,
  listAdmins,
  createAdmin,
  updatePassword,
  updateAdmin,
  incrementSecurityEpoch,
  updateLastLogin,
  countAdmins,
  countActiveSuperadmins
};
