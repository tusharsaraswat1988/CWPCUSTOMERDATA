/**
 * =========================================================================
 * CWP DATA APP - AUTHENTICATION & SECURITY SERVICE
 * Phase 2: Complete Neon PostgreSQL Authentication & Session Management
 * =========================================================================
 */

const crypto = require('crypto');
const db = require('../db/index');
const repos = require('../db/repositories/index');
const staffCapabilityService = require('./staffCapabilityService');
const passwordPolicyService = require('./passwordPolicyService');

const SESSION_TTL_MS = Math.min(Math.max(parseInt(process.env.ADMIN_SESSION_MAX_HOURS, 10) || 12, 1), 24) * 60 * 60 * 1000;
const STAFF_SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 Days (Sliding Staff Session Lifetime)
const ADMIN_IDLE_TIMEOUT_MS = Math.min(Math.max(parseInt(process.env.ADMIN_SESSION_IDLE_MINUTES, 10) || 15, 5), 240) * 60 * 1000;
const MAX_ACTIVE_ADMIN_SESSIONS = Math.min(Math.max(parseInt(process.env.ADMIN_MAX_ACTIVE_SESSIONS, 10) || 3, 1), 10);
const MAX_FAILED_ATTEMPTS = 5;
const COOLDOWN_PERIOD_MS = 5 * 60 * 1000; // 5 Minutes

/**
 * SHA-256 Hash of session token for secure database storage
 */
function hashToken(token) {
  if (!token) return '';
  return crypto.createHash('sha256').update(token.trim()).digest('hex');
}

/**
 * Scrypt Password Hashing for Admin
 */
function hashPasswordScrypt(password, salt) {
  if (!salt) salt = crypto.randomBytes(16).toString('hex');
  const derivedKey = crypto.scryptSync(password.toString().trim(), salt, 32, { N: 16384, r: 8, p: 1 });
  return `scrypt:${salt}:${derivedKey.toString('hex')}`;
}

function verifyPasswordScrypt(inputPassword, storedHash) {
  if (!inputPassword || !storedHash) return false;
  const parts = storedHash.toString().trim().split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const salt = parts[1];
  const expectedHash = parts[2];
  try {
    const derived = crypto.scryptSync(inputPassword.toString().trim(), salt, 32, { N: 16384, r: 8, p: 1 });
    const expectedBuf = Buffer.from(expectedHash, 'hex');
    if (derived.length !== expectedBuf.length) return false;
    return crypto.timingSafeEqual(derived, expectedBuf);
  } catch (e) {
    return false;
  }
}

/**
 * PIN Hashing & Verification for Staff (Supports scrypt with sha256/legacy fallback & auto-upgrade)
 */
function hashPinScrypt(pin, salt) {
  if (!salt) salt = crypto.randomBytes(16).toString('hex');
  const derivedKey = crypto.scryptSync(pin.toString().trim(), salt, 32, { N: 16384, r: 8, p: 1 });
  return `scrypt:${salt}:${derivedKey.toString('hex')}`;
}

function verifyPin(inputPin, storedValue) {
  if (!storedValue || !inputPin) return false;
  const str = storedValue.toString().trim();
  const inputStr = inputPin.toString().trim();

  // 1. Scrypt format: scrypt:salt:hash
  if (str.startsWith('scrypt:')) {
    const parts = str.split(':');
    if (parts.length === 3) {
      const salt = parts[1];
      const expectedHash = parts[2];
      try {
        const derived = crypto.scryptSync(inputStr, salt, 32, { N: 16384, r: 8, p: 1 });
        const expectedBuf = Buffer.from(expectedHash, 'hex');
        if (derived.length !== expectedBuf.length) return false;
        return crypto.timingSafeEqual(derived, expectedBuf);
      } catch (e) {
        return false;
      }
    }
  }

  // 2. Salted SHA-256 format: sha256:salt:hash
  if (str.startsWith('sha256:')) {
    const parts = str.split(':');
    if (parts.length === 3) {
      const salt = parts[1];
      const expectedHash = parts[2];
      const actualHash = crypto.createHash('sha256').update(salt + ':' + inputStr).digest('hex');
      const actualBuf = Buffer.from(actualHash, 'hex');
      const expectedBuf = Buffer.from(expectedHash, 'hex');
      if (actualBuf.length !== expectedBuf.length) return false;
      return crypto.timingSafeEqual(actualBuf, expectedBuf);
    }
  }

  // 3. Plaintext legacy numeric PIN
  if (/^\d{4,8}$/.test(str)) {
    const inBuf = Buffer.from(inputStr);
    const storedBuf = Buffer.from(str);
    if (inBuf.length !== storedBuf.length) return false;
    return crypto.timingSafeEqual(inBuf, storedBuf);
  }

  return false;
}

function needsPinRehash(storedValue) {
  if (!storedValue || typeof storedValue !== 'string') return false;
  return !storedValue.startsWith('scrypt:');
}

/**
 * Bootstrap default admin user if admin_users is empty
 */
async function ensureAdminUser(envPassword = null) {
  const count = await repos.adminUsers.countAdmins();
  if (count === 0) {
    const password = (envPassword || process.env.ADMIN_PASSWORD || '').trim();
    if (!password) {
      throw new Error('[Auth] ADMIN_PASSWORD environment variable is required. Set a strong admin password before starting the server.');
    }
    const hash = hashPasswordScrypt(password);
    return repos.adminUsers.createAdmin({
      username: 'admin',
      phone: null,
      passwordHash: hash,
      role: 'superadmin'
    });
  }
  return null;
}

/**
 * Admin Login Handler (password verification only — MFA/passkey orchestration lives in authSessionService).
 * Verifies passwords verbatim (NO silent trim or truncation) using Argon2id/scrypt with auto-rehash.
 */
async function verifyAdminCredentials({ username = 'admin', password }) {
  if (typeof password !== 'string' || password.length === 0) {
    return { valid: false, error: 'Invalid administrator credentials.' };
  }

  // Auto-seed admin if database is newly initialized
  await ensureAdminUser();

  const cleanUser = String(username || '').trim();
  if (!cleanUser) {
    return { valid: false, error: 'Invalid administrator credentials.' };
  }
  const envPass = process.env.ADMIN_PASSWORD || '';

  // Environment password fallback for primary 'admin' account when configured
  if (cleanUser.toLowerCase() === 'admin' && envPass) {
    const inBuf = Buffer.from(password, 'utf8');
    const envBuf = Buffer.from(envPass, 'utf8');
    const isEnvMatch = inBuf.length === envBuf.length && crypto.timingSafeEqual(inBuf, envBuf);
    let user = await repos.adminUsers.findByUsername('admin');
    if (isEnvMatch) {
      if (!user) {
        const hashed = passwordPolicyService.hashPassword(envPass);
        user = await repos.adminUsers.createAdmin({
          username: 'admin',
          passwordHash: hashed.hash,
          passwordAlgo: hashed.algo,
          passwordChangedAt: new Date().toISOString(),
          role: 'superadmin'
        });
      }
      if (!user.is_active) {
        return { valid: false, inactive: true, error: 'Admin account is deactivated.' };
      }
      return { valid: true, user, source: 'env' };
    }
    // If DB hash was changed explicitly via password rotation, allow DB hash verification below
    if (!user || !user.password_hash || user.password_algo === 'scrypt') {
      // Only fall through if user explicitly has a newer password_changed_at set
      if (!user || !user.password_changed_at) {
        return { valid: false, error: 'Invalid administrator credentials.' };
      }
    }
  }

  const user = await repos.adminUsers.findByUsername(cleanUser);
  if (!user) {
    return { valid: false, error: 'Invalid administrator credentials.' };
  }
  if (!user.is_active) {
    return { valid: false, inactive: true, error: 'Admin account is deactivated.' };
  }

  const isValid = passwordPolicyService.verifyPassword(password, user.password_hash);
  if (!isValid) {
    return { valid: false, error: 'Invalid administrator credentials.' };
  }

  // Opportunistic upgrade from legacy scrypt to Argon2id on successful login
  if (passwordPolicyService.needsPasswordRehash(user.password_hash)) {
    try {
      const upgraded = passwordPolicyService.hashPassword(password);
      await repos.adminUsers.updatePassword(user.id, upgraded.hash, { passwordAlgo: upgraded.algo });
      user.password_hash = upgraded.hash;
      user.password_algo = upgraded.algo;
    } catch (_) {}
  }

  return { valid: true, user, source: 'db' };
}

async function loginAdmin({
  username = 'admin',
  password,
  ipAddress = null,
  userAgent = null,
  deviceLabel = null,
  browser = null,
  os = null,
  trustedDeviceId = null,
  approximateLocation = null,
  authMethod = 'password',
  mfaVerified = false,
  rotatedFromHash = null
}) {
  const check = await verifyAdminCredentials({ username, password });
  if (!check.valid) {
    return { success: false, inactive: Boolean(check.inactive), error: check.error };
  }

  await repos.adminUsers.updateLastLogin(check.user.id);
  return issueAdminSession(check.user, ipAddress, userAgent, {
    deviceLabel,
    browser,
    os,
    trustedDeviceId,
    approximateLocation,
    authMethod,
    mfaVerified,
    rotatedFromHash
  });
}

async function issueAdminSession(user, ipAddress, userAgent, deviceMeta = {}) {
  const enforceLimit = deviceMeta.enforceSessionLimit !== false;
  const maxSessions = Number(deviceMeta.maxActiveSessions) || MAX_ACTIVE_ADMIN_SESSIONS;

  return db.withTransaction(async (client) => {
    // Check concurrent active session limit atomically
    if (enforceLimit && typeof repos.authSessions.listActiveAdminSessionsForUpdate === 'function') {
      const active = await repos.authSessions.listActiveAdminSessionsForUpdate(user.id, ADMIN_IDLE_TIMEOUT_MS, client);
      const excludingRotated = deviceMeta.rotatedFromHash
        ? active.filter((s) => s.token_hash !== deviceMeta.rotatedFromHash)
        : active;
      if (excludingRotated.length >= maxSessions) {
        return {
          success: false,
          sessionLimitReached: true,
          maxSessions,
          activeCount: excludingRotated.length,
          activeSessions: excludingRotated.map((s) => ({
            tokenHash: s.token_hash,
            deviceLabel: s.device_label || 'Unknown Device',
            browser: s.browser || 'Unknown Browser',
            os: s.os || 'Unknown OS',
            createdAt: s.created_at,
            lastActivityAt: s.last_activity_at || s.created_at,
            approximateLocation: s.approximate_location || null,
          })),
          error: `Maximum active session limit (${maxSessions}) reached. Revoke an existing session to sign in.`
        };
      }
    }

    const token = 'adm_' + crypto.randomBytes(32).toString('hex');
    const tokenHash = hashToken(token);
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS);

    await repos.authSessions.createSession({
      tokenHash,
      userType: 'admin',
      adminId: user.id,
      expiresAt,
      ipAddress,
      userAgent,
      deviceLabel: deviceMeta.deviceLabel || null,
      browser: deviceMeta.browser || null,
      os: deviceMeta.os || null,
      trustedDeviceId: deviceMeta.trustedDeviceId || null,
      sessionEpoch: Number(user.security_epoch || 1),
      authMethod: deviceMeta.authMethod || 'password',
      mfaVerified: Boolean(deviceMeta.mfaVerified),
      mfaVerifiedAt: deviceMeta.mfaVerified ? new Date() : null,
      approximateLocation: deviceMeta.approximateLocation || null,
      rotatedFromHash: deviceMeta.rotatedFromHash || null
    }, client);

    return {
      success: true,
      token,
      tokenHash,
      role: user.role,
      username: user.username,
      adminId: user.id,
      authMethod: deviceMeta.authMethod || 'password',
      mfaVerified: Boolean(deviceMeta.mfaVerified),
      sessionEpoch: Number(user.security_epoch || 1),
      expiresIn: SESSION_TTL_MS / 1000
    };
  });
}

async function rotateAdminSession(oldToken, {
  ipAddress = null,
  userAgent = null,
  deviceLabel = null,
  browser = null,
  os = null,
  trustedDeviceId = null,
  approximateLocation = null,
  authMethod = 'password',
  mfaVerified = false
} = {}) {
  const oldHash = oldToken ? hashToken(oldToken) : null;
  const oldSess = oldHash ? await repos.authSessions.findActiveSession(oldHash) : null;
  if (!oldSess || oldSess.user_type !== 'admin' || !oldSess.admin_id) {
    return { success: false, error: 'Session not found or expired.' };
  }
  const user = await repos.adminUsers.findById(oldSess.admin_id);
  if (!user || !user.is_active) {
    return { success: false, error: 'Admin account is deactivated.' };
  }
  const issued = await issueAdminSession(user, ipAddress || oldSess.ip_address, userAgent || oldSess.user_agent, {
    deviceLabel: deviceLabel || oldSess.device_label,
    browser: browser || oldSess.browser,
    os: os || oldSess.os,
    trustedDeviceId: trustedDeviceId || oldSess.trusted_device_id,
    approximateLocation: approximateLocation || oldSess.approximate_location,
    authMethod: authMethod || oldSess.auth_method,
    mfaVerified: Boolean(mfaVerified || oldSess.mfa_verified),
    rotatedFromHash: oldHash,
    enforceSessionLimit: false
  });
  if (issued.success && oldHash) {
    await repos.authSessions.revokeSession(oldHash, 'session_rotation');
  }
  return issued;
}

/**
 * Staff PIN Login Handler
 */
async function loginStaff({ identifier, pin, ipAddress = null, userAgent = null, deviceId = null }) {
  if (!identifier || !pin) {
    return { success: false, error: 'Please enter staff ID or mobile number and PIN (4–6 digits).' };
  }

  const cleanIdent = identifier.trim();
  const cleanPin = pin.trim();

  // Staff lookup by phone, UUID, or staff_code
  let staff = null;
  if (/^[6-9]\d{9}$/.test(cleanIdent)) {
    staff = await repos.staff.findByPhone(cleanIdent);
  } else if (/^[0-9a-f]{8}-[0-9a-f]{4}/i.test(cleanIdent)) {
    staff = await repos.staff.findById(cleanIdent);
  } else {
    staff = await repos.staff.findByStaffCode(cleanIdent);
  }

  if (!staff) {
    return { success: false, code: 'STAFF_NOT_FOUND', error: 'स्टाफ सदस्य नहीं मिला। कृपया सही मोबाइल नंबर या आईडी दर्ज करें।' };
  }

  if (!staffCapabilityService.isStaffActiveRecord(staff)) {
    return {
      success: false,
      code: 'STAFF_INACTIVE',
      error: 'आपका स्टाफ अकाउंट निष्क्रिय (Inactive) कर दिया गया है। कृपया अपने एडमिन से संपर्क करें।',
      inactive: true
    };
  }

  // Check auth credentials and rate limiting
  const auth = await repos.staffAuth.findByStaffId(staff.id);
  if (!auth) {
    return { success: false, code: 'PIN_NOT_SET', error: 'इस स्टाफ के लिए पिन सेट नहीं है। कृपया एडमिन से संपर्क करें।' };
  }

  // Rate Limiting & Cooldown Check
  if (auth.locked_until && new Date() < new Date(auth.locked_until)) {
    const remainingSec = Math.ceil((new Date(auth.locked_until).getTime() - Date.now()) / 1000);
    return {
      success: false,
      code: 'RATE_LIMITED',
      rateLimited: true,
      remainingSec,
      error: `Too many failed attempts. Please try again after ${Math.ceil(remainingSec / 60)} minutes. (Account temporarily locked for security)`
    };
  }

  // Verify PIN
  const isMatch = verifyPin(cleanPin, auth.pin_hash);
  if (!isMatch) {
    const updatedAuth = await repos.staffAuth.recordFailedAttempt(staff.id, MAX_FAILED_ATTEMPTS, 5);
    const attempts = updatedAuth ? updatedAuth.failed_attempts : 1;
    if (attempts >= MAX_FAILED_ATTEMPTS) {
      return {
        success: false,
        code: 'RATE_LIMITED',
        rateLimited: true,
        remainingSec: 300,
        error: 'Too many failed attempts. Please try again after 5 minutes. (Account temporarily locked for security)'
      };
    }
    return {
      success: false,
      code: 'WRONG_PIN',
      attempts,
      maxAttempts: MAX_FAILED_ATTEMPTS,
      error: `गलत पिन (Wrong PIN). प्रयास: ${attempts}/${MAX_FAILED_ATTEMPTS}`
    };
  }

  // Successful Login
  await repos.staffAuth.recordSuccessfulLogin(staff.id);

  // Auto-upgrade legacy hash to scrypt if necessary
  if (needsPinRehash(auth.pin_hash)) {
    const newHash = hashPinScrypt(cleanPin);
    const salt = newHash.split(':')[1];
    await repos.staffAuth.setPin(staff.id, newHash, salt);
    console.log(`[Security] Upgraded PIN hash for staff ${staff.staff_code} to scrypt.`);
  }

  // Option 1: Active Session Protection (Shield existing active device)
  // If staff already has an active, non-expired, non-revoked session on a DIFFERENT device,
  // BLOCK the new login to protect the active field worker from unauthorized takeover/interruption.
  const existingActive = await repos.authSessions.findActiveForStaff(staff.id);
  if (existingActive) {
    // Check if this is the SAME device (re-login or token refresh on the same device)
    const isSameDevice = (deviceId && existingActive.device_id && existingActive.device_id === deviceId) ||
                         (!deviceId && existingActive.ip_address === ipAddress && existingActive.user_agent === userAgent);
    
    if (!isSameDevice) {
      return {
        success: false,
        code: 'SESSION_CONFLICT',
        sessionConflict: true,
        error: 'यह स्टाफ अकाउंट पहले से किसी अन्य मोबाइल/डिवाइस पर एक्टिव है। सुरक्षा और गोपनीयता के लिए नया लॉगिन ब्लॉक किया गया है। कृपया पहले पुराने फोन से लॉगआउट करें या एडमिन से रीसेट करवाएं।'
      };
    }

    // If it is the SAME device, revoke old token for this device cleanly and issue refreshed session
    await repos.authSessions.revokeSession(existingActive.token_hash, 'device_refresh');
  }

  // Issue 30-day sliding session with deviceId binding
  const token = 'stf_' + crypto.randomBytes(32).toString('hex');
  const tokenHash = hashToken(token);
  const expiresAt = new Date(Date.now() + STAFF_SESSION_TTL_MS);

  await repos.authSessions.createSession({
    tokenHash,
    userType: 'staff',
    staffId: staff.id,
    expiresAt,
    ipAddress,
    userAgent,
    deviceId: deviceId || null
  });

  return {
    success: true,
    token,
    staff: {
      id: staff.id,
      staff_code: staff.staff_code,
      name: staff.name,
      phone: staff.phone
    },
    staffId: staff.id,
    staffCode: staff.staff_code,
    staffName: staff.name,
    phone: staff.phone,
    expiresAt: expiresAt.toISOString(),
    expiresIn: STAFF_SESSION_TTL_MS / 1000
  };
}

/**
 * Validate Token & Session Recovery Middleware
 */
async function validateSession(token, { skipIdleTouch = false } = {}) {
  if (!token) return { valid: false, error: 'Missing token' };
  const tokenHash = hashToken(token);
  const sess = await repos.authSessions.findActiveSession(tokenHash);

  if (!sess) {
    return { valid: false, error: 'Session expired or invalid' };
  }

  // If staff session, verify staff member is still active
  if (sess.user_type === 'staff') {
    if (!sess.staff_active) {
      // Inactive staff -> revoke session immediately
      await repos.authSessions.revokeSession(tokenHash, 'system_staff_deactivated');
      return { valid: false, error: 'Staff account has been deactivated', inactive: true };
    }
    const lastAct = sess.last_activity_at ? new Date(sess.last_activity_at).getTime() : new Date(sess.created_at).getTime();
    const nextExpiresAt = new Date(Date.now() + STAFF_SESSION_TTL_MS);
    if (!skipIdleTouch && Date.now() - lastAct > 60 * 60 * 1000) {
      repos.authSessions.extendStaffSession(tokenHash, nextExpiresAt).catch(() => {});
    }
    return {
      valid: true,
      userType: 'staff',
      staffId: sess.staff_id,
      staffCode: sess.staff_code,
      staffName: sess.staff_name,
      staffPhone: sess.staff_phone,
      expiresAt: sess.expires_at,
      tokenHash
    };
  }

  if (sess.user_type === 'admin') {
    if (!sess.admin_active) {
      await repos.authSessions.revokeSession(tokenHash, 'system_admin_deactivated');
      return { valid: false, error: 'Admin account is deactivated' };
    }
    // Fail-closed: missing role MUST NOT hydrate privileged identity
    if (!sess.admin_role || !String(sess.admin_role).trim()) {
      await repos.authSessions.revokeSession(tokenHash, 'system_missing_role');
      return { valid: false, error: 'Admin role configuration is missing' };
    }
    // Security epoch check: invalidated when password/privilege/lockdown bumps epoch
    const userEpoch = Number(sess.admin_security_epoch || 1);
    const sessEpoch = Number(sess.session_epoch || 1);
    if (sessEpoch < userEpoch) {
      await repos.authSessions.revokeSession(tokenHash, 'security_epoch_revoked');
      return { valid: false, expiredReason: 'security_epoch', error: 'Session invalidated by security update. Please sign in again.' };
    }
    const lastAct = sess.last_activity_at ? new Date(sess.last_activity_at).getTime() : new Date(sess.created_at).getTime();
    if (Date.now() - lastAct > ADMIN_IDLE_TIMEOUT_MS) {
      await repos.authSessions.revokeSession(tokenHash, 'session_expired_idle');
      return { valid: false, expiredReason: 'idle', error: 'Session expired due to inactivity' };
    }
    // Only genuine user activity extends idle timeout — background polling MUST NOT keep session alive
    if (!skipIdleTouch && Date.now() - lastAct > 60000) {
      repos.authSessions.touchAdminSession(tokenHash).catch(() => {});
    }
    return {
      valid: true,
      userType: 'admin',
      adminId: sess.admin_id,
      adminUsername: sess.admin_username,
      adminRole: sess.admin_role,
      authMethod: sess.auth_method || 'password',
      mfaVerified: Boolean(sess.mfa_verified),
      mfaVerifiedAt: sess.mfa_verified_at || null,
      sessionEpoch: sessEpoch,
      createdAt: sess.created_at,
      lastActivityAt: sess.last_activity_at || sess.created_at,
      expiresAt: sess.expires_at,
      deviceLabel: sess.device_label,
      browser: sess.browser,
      os: sess.os,
      approximateLocation: sess.approximate_location || null,
      tokenHash
    };
  }

  return { valid: false, error: 'Unknown session type' };
}

/**
 * Explicit Logout & Revocation
 */
async function logout(token, revokedBy = 'user') {
  if (!token) return { success: true };
  const tokenHash = hashToken(token);
  await repos.authSessions.revokeSession(tokenHash, revokedBy);
  return { success: true, message: 'Session logged out and revoked successfully' };
}

/**
 * Revoke all sessions for a staff member (called upon deactivation or PIN change)
 */
async function revokeAllStaffSessions(staffId, reason = 'admin_action', client = null) {
  return repos.authSessions.revokeAllForStaff(staffId, reason, client);
}

/**
 * Change Admin Password (NIST SP 800-63B policy + Argon2id + revoke other sessions + epoch bump)
 */
async function changeAdminPassword({ adminId, currentPassword, newPassword, currentTokenHash = null, username = '' }) {
  const user = await repos.adminUsers.findById(adminId);
  if (!user || !user.is_active) {
    return { success: false, statusCode: 404, error: 'Administrator account not found or inactive.' };
  }
  const verifyCurrent = await verifyAdminCredentials({ username: user.username, password: currentPassword });
  if (!verifyCurrent.valid) {
    return { success: false, statusCode: 401, error: 'Current password is incorrect.' };
  }
  const policyRes = await passwordPolicyService.validatePasswordPolicy(newPassword, {
    username: username || user.username,
    email: user.email || '',
  });
  if (!policyRes.valid) {
    return { success: false, statusCode: 400, code: policyRes.code, error: policyRes.error };
  }

  const hashed = passwordPolicyService.hashPassword(newPassword);
  await db.withTransaction(async (client) => {
    await repos.adminUsers.updatePassword(user.id, hashed.hash, {
      passwordAlgo: hashed.algo,
      passwordChangedAt: new Date().toISOString(),
      updatedBy: user.username,
    }, client);
    await repos.adminUsers.incrementSecurityEpoch(user.id, user.username, client);
    if (currentTokenHash) {
      await repos.authSessions.revokeOtherAdminSessions(currentTokenHash, 'password_changed', user.id, client);
    } else {
      await repos.authSessions.revokeAllForAdmin(user.id, 'password_changed', client);
    }
  });
  return { success: true, message: 'Password updated and other active sessions revoked.' };
}

/**
 * Update Admin Password (legacy stub kept safe)
 */
async function updateAdminPassword() {
  return {
    success: false,
    error: 'Use the authenticated password change endpoint (/api/v1/auth/admin/password/change).'
  };
}

/**
 * Reset Staff PIN
 */
async function resetStaffPin({ staffId, staffCodeOrId, newPin, adminUser = 'admin' }) {
  const targetId = (staffId || staffCodeOrId || '').toString().trim();
  if (!newPin || !/^\d{4,6}$/.test(newPin.trim())) {
    return { success: false, error: 'PIN must be 4–6 numeric digits.' };
  }

  let staff = null;
  if (/^[0-9a-f]{8}-[0-9a-f]{4}/i.test(targetId)) {
    staff = await repos.staff.findById(targetId);
  } else {
    staff = await repos.staff.findByStaffCode(targetId);
  }
  if (!staff) {
    return { success: false, error: 'Staff member not found.' };
  }

  const cleanPin = newPin.trim();
  const pinHash = hashPinScrypt(cleanPin);
  const salt = pinHash.split(':')[1];

  await repos.staffAuth.setPin(staff.id, pinHash, salt, null, cleanPin.length);
  await repos.staffAuth.resetLockout(staff.id);
  // Immediately revoke all active sessions for this staff member
  await revokeAllStaffSessions(staff.id, `pin_reset_by_${adminUser}`);

  // Log to audit_logs
  await repos.auditLogs.logChange({
    entityType: 'staff_auth',
    entityId: staff.id,
    action: 'pin_reset',
    changedBy: adminUser,
    afterState: { staffCode: staff.staff_code, pinReset: true }
  });

  return { success: true, message: `PIN for staff ${staff.name} (${staff.staff_code}) reset successfully.` };
}

/**
 * Unlock Staff Member Account (Reset failed attempts & clear lockout)
 */
async function unlockStaff({ staffCodeOrId, adminUser = 'admin', clearSessions = true }) {
  const targetId = (staffCodeOrId || '').toString().trim();
  if (!targetId) return { success: false, error: 'Staff ID is required.' };
  let staff = null;
  if (/^[0-9a-f]{8}-[0-9a-f]{4}/i.test(targetId)) {
    staff = await repos.staff.findById(targetId);
  } else {
    staff = await repos.staff.findByStaffCode(targetId);
  }
  if (!staff) return { success: false, error: 'Staff member not found.' };

  await repos.staffAuth.resetLockout(staff.id);
  if (clearSessions) {
    await repos.authSessions.revokeAllForStaff(staff.id, `admin_unlock_by_${adminUser}`);
  }
  await repos.auditLogs.logChange({
    entityType: 'staff_auth',
    entityId: staff.id,
    action: 'unlock_account',
    changedBy: adminUser,
    afterState: { staffCode: staff.staff_code, lockedUntil: null, failedAttempts: 0, sessionsCleared: clearSessions }
  });

  return {
    success: true,
    staffId: staff.staff_code,
    phone: staff.phone,
    name: staff.name,
    message: `Staff member (${staff.name}) unlocked & device sessions reset successfully!`
  };
}

module.exports = {
  SESSION_TTL_MS,
  ADMIN_IDLE_TIMEOUT_MS,
  MAX_ACTIVE_ADMIN_SESSIONS,
  STAFF_SESSION_TTL_MS,
  MAX_FAILED_ATTEMPTS,
  COOLDOWN_PERIOD_MS,
  hashToken,
  hashPasswordScrypt,
  verifyPasswordScrypt,
  hashPinScrypt,
  verifyPin,
  needsPinRehash,
  ensureAdminUser,
  verifyAdminCredentials,
  issueAdminSession,
  rotateAdminSession,
  changeAdminPassword,
  loginAdmin,
  loginStaff,
  validateSession,
  logout,
  revokeAllStaffSessions,
  updateAdminPassword,
  resetStaffPin,
  unlockStaff
};
