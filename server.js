/**
 * =========================================================================
 * CWP Staff Information Viewer - Node.js Production Server for Railway
 * CWP Detailers & Motors
 *
 * Hardened Security & Functional Architecture:
 * - Pure Neon PostgreSQL Architecture (cwp_customer_db)
 * - Secure Server-Issued Admin & Staff Sessions with 12-Hour TTL & Revocation
 * - Server-Side Authorization Enforcement on Every Admin Operation
 * - Strict Staff Data Isolation (No cross-staff data leakage)
 * - crypto.scrypt PIN Hashing with Backward Compatibility & Auto-Upgrade
 * - Failed Login Rate Limiting (5 Attempts -> 5-Minute Cooldown, No Permanent Lockout)
 * - Zero Default PINs (Explicit 6-Digit PIN Mandatory for New Staff)
 * - No Plaintext Admin Password Storage (Hashed with scrypt locally)
 * - Explicit Service Category Mapping (Daily Car Cleaning / Car Washing / Solar Panel Cleaning)
 * - Preserved Daily Clean Route Sequence Order & Dual Customer Locations
 *
 * Target Database: Neon PostgreSQL cwp_customer_db
 * Production Domain: cwpdata.up.railway.app
 * Image Storage: Cloudinary CDN (Direct HTTPS Links & Instant Thumbnails)
 * =========================================================================
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const cloudinary = require('cloudinary').v2;
const adminSecurityService = require('./services/adminSecurityService');
const requestContext = require('./lib/requestContext');
const logger = require('./lib/logger');
const jobRunnerService = require('./services/jobRunnerService');
const orgScopeService = require('./services/orgScopeService');
const { handleApiV1Request } = require('./routes/v1/router');

// Load local .env immediately if present (only when not running automated unit/fixture tests)
if (process.env.NODE_ENV !== 'test') {
  try {
    const envPath = path.resolve(__dirname, '.env');
    if (fs.existsSync(envPath)) {
      const envContent = fs.readFileSync(envPath, 'utf8');
      for (const line of envContent.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        const eqIdx = trimmed.indexOf('=');
        if (eqIdx > 0) {
          const key = trimmed.slice(0, eqIdx).trim();
          let val = trimmed.slice(eqIdx + 1).trim();
          if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
            val = val.slice(1, -1);
          }
          if (!process.env[key]) {
            process.env[key] = val;
          }
        }
      }
    }
  } catch (e) {}
}

const db = require('./db/index');
const startupSafety = require('./lib/startupSafety');
const repos = require('./db/repositories/index');
const authService = require('./services/authService');
const adminService = require('./services/adminService');
const staffPortalService = require('./services/staffPortalService');
const indicService = require('./services/indicTransliterateService');
const homepageConfigService = require('./services/homepageConfigService');
const careerService = require('./services/careerService');
const seoConfig = require('./services/seoConfig');
const mediaUploadService = require('./services/mediaUploadService');
const realtimeEventService = require('./services/realtimeEventService');
const dccSchedulerService = require('./services/dccSchedulerService');
const staffCapabilityService = require('./services/staffCapabilityService');
const adminPushService = require('./services/adminPushService');
const securityPolicyService = require('./services/securityPolicyService');
const mediaSecurityService = require('./services/mediaSecurityService');

function isNeonConfigured() {
  return db.isConfigured();
}

const PORT = process.env.PORT || 3000;
const HOST = (process.env.HOST || process.env.BIND_HOST || '0.0.0.0').trim() || '0.0.0.0';
const isProductionOrRailway = startupSafety.isRailwayHosted(process.env) ||
  String(process.env.NODE_ENV || '').trim().toLowerCase() === 'production';
const PUBLIC_BASE_URL = (process.env.PUBLIC_BASE_URL || '').trim().replace(/\/+$/, '');

function resolveLocalSafeDomain() {
  if (process.env.CUSTOM_DOMAIN && process.env.CUSTOM_DOMAIN.trim()) {
    return process.env.CUSTOM_DOMAIN.trim();
  }
  if (process.env.RAILWAY_PUBLIC_DOMAIN && process.env.RAILWAY_PUBLIC_DOMAIN.trim()) {
    return process.env.RAILWAY_PUBLIC_DOMAIN.trim();
  }
  if (PUBLIC_BASE_URL) {
    try {
      return new URL(PUBLIC_BASE_URL).host;
    } catch (_) {}
  }
  return isProductionOrRailway ? 'cwpdetailers.in' : `localhost:${PORT}`;
}

function resolvePublicOriginUrl() {
  if (process.env.CUSTOM_DOMAIN && process.env.CUSTOM_DOMAIN.trim()) {
    return `https://${process.env.CUSTOM_DOMAIN.trim()}`;
  }
  if (process.env.RAILWAY_PUBLIC_DOMAIN && process.env.RAILWAY_PUBLIC_DOMAIN.trim()) {
    return `https://${process.env.RAILWAY_PUBLIC_DOMAIN.trim()}`;
  }
  if (PUBLIC_BASE_URL) {
    return PUBLIC_BASE_URL;
  }
  return isProductionOrRailway ? 'https://cwpdetailers.in' : `http://localhost:${PORT}`;
}

const DOMAIN = resolveLocalSafeDomain();

const lifecycle = {
  state: 'starting',
  startedAt: new Date().toISOString(),
  startedAtNs: process.hrtime.bigint(),
  timings: {
    envValidationMs: 0,
    dbReadinessMs: 0,
    httpListenMs: 0,
    schedulerInitMs: 0,
    totalStartupMs: 0
  }
};

/**
 * =========================================================================
 * INDIAN MOBILE VALIDATION & NORMALIZATION UTILITIES (Task P2.4)
 * =========================================================================
 * Normalizes valid Indian mobile numbers to exactly 10 digits as a string.
 *
 * Valid representations:
 *  - 10 digits: "9876543210"
 *  - Spaced: "98765 43210", "  98765 43210  "
 *  - +91 prefixed: "+91 98765 43210", "+919876543210", "+91-98765-43210"
 *  - 91 prefixed without plus: "919876543210"
 *  - Leading zero: "09876543210"
 *  - Single quote format: "'9876543210"
 *
 * Strictly rejects:
 *  - Alphabetic input (e.g. "98765abc43210", "abcdefghij")
 *  - Non-+91 country prefixes (e.g. "+1", "+44")
 *  - Short / long numbers (<10 or >10 digits after country-code normalization)
 *  - Numbers with arbitrary malformed punctuation
 *
 * NOTE: String handling only. Never uses parseInt, parseFloat, or Number conversion.
 */
const {
  normalizeIndianMobile,
  isValidIndianMobile
} = require('./utils/phoneUtils');

const { UPLOADS_DIR, isCloudinaryConfigured, getMediaStorageStatus } = mediaUploadService;

/**
 * =========================================================================
 * SECURITY: PIN HASHING & PIN VERIFICATION (crypto.scrypt with legacy migration)
 * Primary Format: scrypt:16byte_hex_salt:64char_hex_hash
 * Backward Compatible: sha256:16byte_hex_salt:64char_hex_hash and legacy 6-digit PIN
 * =========================================================================
 */
function hashPinScrypt(pin, salt) {
  if (!salt) salt = crypto.randomBytes(16).toString('hex');
  const derivedKey = crypto.scryptSync(pin.toString().trim(), salt, 32, { N: 16384, r: 8, p: 1 });
  return `scrypt:${salt}:${derivedKey.toString('hex')}`;
}

function hashPinSha256(pin, salt) {
  if (!salt) salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.createHash('sha256').update(salt + ':' + pin.toString().trim()).digest('hex');
  return `sha256:${salt}:${hash}`;
}

// Default hash function uses scrypt
function hashPin(pin, salt) {
  return hashPinScrypt(pin, salt);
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

  // 2. Salted SHA-256 hash: sha256:salt:hash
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

  // 3. Migration path: legacy plaintext numeric PIN (e.g. "123456")
  if (/^\d{4,8}$/.test(str)) {
    const inBuf = Buffer.from(inputStr);
    const storedBuf = Buffer.from(str);
    if (inBuf.length !== storedBuf.length) return false;
    return crypto.timingSafeEqual(inBuf, storedBuf);
  }

  return false;
}

function needsRehash(storedValue) {
  if (!storedValue || typeof storedValue !== 'string') return false;
  return !storedValue.startsWith('scrypt:');
}

function isValidCredentialFormat(val) {
  if (val === null || val === undefined) return false;
  const s = String(val).trim();
  if (!s || s.toUpperCase() === '[PROTECTED]') return false;
  if (/^\d{6}$/.test(s)) return true;
  if (s.startsWith('scrypt:') && s.split(':').length === 3) return true;
  if (s.startsWith('sha256:') && s.split(':').length === 3) return true;
  return false;
}

/**
 * =========================================================================
 * SECURITY: ADMIN PASSWORD HASHING (scrypt - Never stored in plaintext)
 * =========================================================================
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

function reloadEnvFile() {
  if (process.env.NODE_ENV === 'test') return;
  try {
    const envPath = path.resolve(__dirname, '.env');
    if (fs.existsSync(envPath)) {
      const content = fs.readFileSync(envPath, 'utf8');
      const lines = content.split(/\r?\n/);
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        const eqIdx = trimmed.indexOf('=');
        if (eqIdx > 0) {
          const key = trimmed.slice(0, eqIdx).trim();
          let val = trimmed.slice(eqIdx + 1).trim();
          if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
            val = val.slice(1, -1);
          }
          process.env[key] = val;
        }
      }
    }
  } catch (e) { }
}

function verifyAdminPasswordNode(inputPass) {
  if (!inputPass) return false;
  let envPass = (process.env.ADMIN_PASSWORD || '').trim();
  if (envPass) {
    const inBuf = Buffer.from(inputPass.trim());
    const envBuf = Buffer.from(envPass);
    return inBuf.length === envBuf.length && crypto.timingSafeEqual(inBuf, envBuf);
  }
  // If not matched, reload .env in case user changed .env file live
  if (process.env.NODE_ENV !== 'test') {
    reloadEnvFile();
    envPass = (process.env.ADMIN_PASSWORD || '').trim();
    if (envPass) {
      const inBuf = Buffer.from(inputPass.trim());
      const envBuf = Buffer.from(envPass);
      return inBuf.length === envBuf.length && crypto.timingSafeEqual(inBuf, envBuf);
    }
  }
  return false;
}

function hasAdminPasswordConfigured() {
  if (process.env.ADMIN_PASSWORD && process.env.ADMIN_PASSWORD.trim()) return true;
  if (process.env.NODE_ENV !== 'test') {
    reloadEnvFile();
    if (process.env.ADMIN_PASSWORD && process.env.ADMIN_PASSWORD.trim()) return true;
  }
  return false;
}

/**
 * =========================================================================
 * SECURITY: LOGIN RATE LIMITING (Client IP + Staff Identifier)
 * 5 failed attempts within 5 minutes trigger a 5-minute cooldown.
 * Permanent lockouts are explicitly avoided for field staff accessibility.
 * =========================================================================
 */
const failedLogins = new Map();
const MAX_FAILED_ATTEMPTS = 5;
const COOLDOWN_PERIOD_MS = 5 * 60 * 1000; // 5 minutes

function getClientIp(req) {
  if (!req) return 'unknown';
  const xff = req.headers && req.headers['x-forwarded-for'];
  if (xff && typeof xff === 'string') {
    return xff.split(',')[0].trim();
  }
  return (req.socket && req.socket.remoteAddress) || 'unknown';
}

function checkRateLimit(clientIp, identifier) {
  const key = `${clientIp}:${(identifier || '').toLowerCase()}`;
  const now = Date.now();
  const record = failedLogins.get(key);
  if (!record) return { allowed: true };
  if (record.lockedUntil && now < record.lockedUntil) {
    const remainingSec = Math.ceil((record.lockedUntil - now) / 1000);
    return {
      allowed: false,
      remainingSec: remainingSec,
      error: `Too many failed attempts. Please try again after ${Math.ceil(remainingSec / 60)} minutes. (Account temporarily locked for security)`
    };
  }
  if (record.lockedUntil && now >= record.lockedUntil) {
    failedLogins.delete(key);
    return { allowed: true };
  }
  return { allowed: true };
}

function recordFailedLogin(clientIp, identifier) {
  const key = `${clientIp}:${(identifier || '').toLowerCase()}`;
  const now = Date.now();
  const record = failedLogins.get(key) || { count: 0, firstFailAt: now };
  if (now - record.firstFailAt > COOLDOWN_PERIOD_MS) {
    record.count = 1;
    record.firstFailAt = now;
    record.lockedUntil = 0;
  } else {
    record.count++;
  }
  if (record.count >= MAX_FAILED_ATTEMPTS) {
    record.lockedUntil = now + COOLDOWN_PERIOD_MS;
  }
  failedLogins.set(key, record);
}

function clearRateLimit(clientIp, identifier) {
  const key = `${clientIp}:${(identifier || '').toLowerCase()}`;
  failedLogins.delete(key);
}

/**
 * =========================================================================
 * SECURITY: SERVER-ISSUED SESSIONS (ADMIN & STAFF) - 12-Hour TTL
 * Tokens have 12-hour expiry, explicit revocation, and in-memory TTL store.
 * =========================================================================
 */
const adminSessions = new Map(); // token -> { createdAt, expiresAt, username, role }
const staffSessions = new Map(); // token -> { staffId, staffCode, staffName, staffPhone, createdAt, expiresAt }
const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours (Admin Consistent TTL)
const STAFF_SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days (Sliding Staff Session TTL)

function recordAdminSession(token, sessObj) {
  if (!token) return;
  const now = Date.now();
  const fullObj = {
    username: (sessObj && sessObj.username) || 'admin',
    role: (sessObj && sessObj.role) || 'superadmin',
    adminId: (sessObj && sessObj.adminId) || null,
    createdAt: (sessObj && sessObj.createdAt) || now,
    lastActivityAt: (sessObj && sessObj.lastActivityAt) || now,
    expiresAt: (sessObj && sessObj.expiresAt) || (now + SESSION_TTL_MS),
    deviceLabel: (sessObj && sessObj.deviceLabel) || null,
    browser: (sessObj && sessObj.browser) || null,
    os: (sessObj && sessObj.os) || null,
    trustedDeviceId: (sessObj && sessObj.trustedDeviceId) || null
  };
  adminSessions.set(token, fullObj);
}

function recordStaffSession(token, sessObj) {
  if (!token) return;
  const sCode = (sessObj && (sessObj.staffCode || sessObj.staffId)) || '';
  const fullObj = {
    staffId: (sessObj && sessObj.staffId) || sCode,
    staffCode: sCode,
    staffName: (sessObj && sessObj.staffName) || '',
    staffPhone: (sessObj && sessObj.staffPhone) || '',
    deviceId: (sessObj && sessObj.deviceId) || null,
    createdAt: (sessObj && sessObj.createdAt) || Date.now(),
    expiresAt: (sessObj && sessObj.expiresAt) || (Date.now() + STAFF_SESSION_TTL_MS)
  };
  staffSessions.set(token, fullObj);
}

function createAdminSession() {
  const token = 'adm_' + crypto.randomBytes(32).toString('hex');
  recordAdminSession(token, {
    createdAt: Date.now(),
    expiresAt: Date.now() + SESSION_TTL_MS
  });
  return token;
}

function isValidAdminSession(token) {
  if (!token) return false;
  const sess = adminSessions.get(token);
  if (!sess) return false;
  const now = Date.now();
  const lastAct = sess.lastActivityAt || sess.createdAt || now;
  const idleExpired = (now - lastAct) > adminSecurityService.ADMIN_IDLE_TIMEOUT_MS;
  if (now > sess.expiresAt || idleExpired) {
    adminSessions.delete(token);
    return false;
  }
  sess.lastActivityAt = now;
  return true;
}

function revokeAdminSession(token) {
  if (token) {
    adminSessions.delete(token);
  }
}

function createStaffSession(staffId, staffName, phone, deviceId = null) {
  const token = 'stf_' + crypto.randomBytes(32).toString('hex');
  let staffPhone = phone || '';
  const sessObj = {
    staffId: staffId,
    staffCode: staffId,
    staffName: staffName,
    staffPhone: staffPhone,
    deviceId: deviceId || null,
    createdAt: Date.now(),
    expiresAt: Date.now() + STAFF_SESSION_TTL_MS
  };
  recordStaffSession(token, sessObj);
  return token;
}

function getValidStaffSession(token) {
  if (!token) return null;
  const sess = staffSessions.get(token);
  if (!sess) return null;
  if (Date.now() > sess.expiresAt) {
    staffSessions.delete(token);
    return null;
  }
  return sess;
}

function revokeStaffSession(token) {
  if (token) {
    staffSessions.delete(token);
  }
}

function revokeAllStaffSessionsForId(staffId) {
  const sId = (staffId || '').toUpperCase();
  for (const [token, sess] of staffSessions.entries()) {
    if ((sess.staffCode || sess.staffId || '').toUpperCase() === sId) {
      staffSessions.delete(token);
    }
  }
}

async function getSessionInfo(token, { rethrowOnDbError = false, skipIdleTouch = false } = {}) {
  if (!token) return null;

  // Authoritative PostgreSQL check FIRST whenever Neon is configured so
  // session revocation, security_epoch bumps, idle timeout, and lockdown take
  // immediate effect across restarts and multiple replicas.
  if (isNeonConfigured()) {
    try {
      const sess = await authService.validateSession(token, { skipIdleTouch });
      if (sess && sess.valid) {
        if (sess.userType === 'admin') {
          if (!sess.adminRole || !String(sess.adminRole).trim()) {
            adminSessions.delete(token);
            return null;
          }
          recordAdminSession(token, {
            createdAt: sess.createdAt ? new Date(sess.createdAt).getTime() : Date.now(),
            lastActivityAt: sess.lastActivityAt ? new Date(sess.lastActivityAt).getTime() : Date.now(),
            expiresAt: sess.expiresAt ? new Date(sess.expiresAt).getTime() : (Date.now() + SESSION_TTL_MS),
            adminId: sess.adminId || null,
            username: sess.adminUsername || 'admin',
            role: sess.adminRole
          });
        } else if (sess.userType === 'staff') {
          const parsedExp = sess.expiresAt ? new Date(sess.expiresAt).getTime() : NaN;
          recordStaffSession(token, {
            staffId: sess.staffId,
            staffCode: sess.staffCode || sess.staffId,
            staffName: sess.staffName,
            staffPhone: sess.staffPhone,
            createdAt: Date.now(),
            expiresAt: Number.isFinite(parsedExp) ? parsedExp : (Date.now() + STAFF_SESSION_TTL_MS)
          });
        }
        return sess;
      }
      // Explicitly revoked/expired in DB -> evict any local cache entry immediately
      adminSessions.delete(token);
      staffSessions.delete(token);
      if (sess && sess.inactive) {
        return {
          valid: false,
          userType: 'staff',
          inactive: true,
          error: sess.error || 'Staff account has been deactivated'
        };
      }
      return null;
    } catch (e) {
      console.warn('[Session] Neon session validation warning:', e.message);
      if (rethrowOnDbError) {
        const transientErr = new Error('Session store temporarily unavailable');
        transientErr.isTransientSessionError = true;
        throw transientErr;
      }
      return null;
    }
  }

  if (isValidAdminSession(token)) {
    const s = adminSessions.get(token) || {};
    return { userType: 'admin', token, ...s };
  }

  const staffMem = getValidStaffSession(token);
  if (staffMem) {
    return {
      userType: 'staff',
      staffId: staffMem.staffId,
      staffCode: staffMem.staffCode || staffMem.staffId,
      staffName: staffMem.staffName,
      staffPhone: staffMem.staffPhone,
      token
    };
  }

  return null;
}

async function resolveAdminSession(token, opts = {}) {
  if (!token) return null;
  const sess = await getSessionInfo(token, { rethrowOnDbError: true, skipIdleTouch: Boolean(opts.skipIdleTouch) });
  if (sess && sess.userType === 'admin' && sess.valid !== false) return sess;
  if (!isNeonConfigured() && isValidAdminSession(token)) {
    return { userType: 'admin', token };
  }
  return null;
}

async function resolveStaffSession(token) {
  if (!token) return null;
  const sess = await getSessionInfo(token, { rethrowOnDbError: true });
  if (sess && sess.userType === 'staff') {
    return sess;
  }
  const staffMem = getValidStaffSession(token);
  if (staffMem) {
    return { userType: 'staff', ...staffMem, token };
  }
  return null;
}

function getCustomerStableId(c) {
  if (!c) return '';
  if (c.id && typeof c.id === 'string' && c.id.trim()) return c.id.trim();
  if (c.customerId && typeof c.customerId === 'string' && c.customerId.trim()) return c.customerId.trim();

  const cleanPhone = (c.customerNumber || c.phone || '').toString().replace(/\D/g, '').slice(-10);
  const cleanVeh = (c.vehicle || c.vehicleNumbers || c.vehicleOrSite || '').toString().trim().replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  const cleanName = (c.customerName || c.custName || '').toString().trim().toLowerCase().replace(/[^a-z0-9]/g, '');

  if (cleanPhone && cleanVeh) {
    return `CUST_${cleanPhone}_${cleanVeh}`;
  }
  if (cleanPhone && cleanName) {
    return `CUST_${cleanPhone}_${cleanName}`;
  }
  if (cleanPhone) {
    return `CUST_${cleanPhone}`;
  }
  if (cleanName && cleanVeh) {
    return `CUST_${cleanName}_${cleanVeh}`;
  }
  return `CUST_${cleanName || 'REC'}_${c.rowIndex || 'R0'}`;
}

function parseVehicleDetails(vehicleStr) {
  if (!vehicleStr) return { model: '', reg: '', display: '' };
  const raw = String(vehicleStr).trim();
  if (!raw) return { model: '', reg: '', display: '' };

  const regRegex = /\b([A-Z]{2}[ -]?[0-9]{1,2}[ -]?[A-Z]{0,3}[ -]?[0-9]{4})\b/i;
  const match = raw.match(regRegex);

  let reg = '';
  let model = '';

  if (match) {
    reg = match[1].toUpperCase().replace(/\s+/g, ' ');
    const remaining = raw.replace(match[0], '').replace(/^[-â€“â€”:,/|\s()]+|[-â€“â€”:,/|\s()]+$/g, '').trim();
    model = (remaining.toLowerCase() === 'vehicle' || remaining.toLowerCase() === 'car') ? '' : remaining;
  } else if (raw.includes('-')) {
    const parts = raw.split('-');
    if (/\d/.test(parts[0]) && !/\d/.test(parts[1])) {
      reg = parts[0].trim();
      model = parts[1].trim();
    } else {
      model = parts[0].trim();
      reg = parts.slice(1).join('-').trim();
    }
  } else {
    model = raw;
    reg = '';
  }

  if (model) {
    model = model.replace(/^[-â€“â€”:,/|\s()]+|[-â€“â€”:,/|\s()]+$/g, '').trim();
    if (/^(vehicle|car|à¤—à¤¾à¥œà¥€|à¤—à¤¾à¤¡à¤¼à¥€)$/i.test(model)) {
      model = '';
    }
  }
  if (reg) {
    reg = reg.replace(/\s*[-â€“â€”]\s*(vehicle|car|à¤—à¤¾à¥œà¥€|à¤—à¤¾à¤¡à¤¼à¥€)$/i, '').trim();
  }

  return {
    model: model,
    reg: reg,
    display: raw
  };
}

/**
 * Sanitizes staff list for public / staff use (Removes PIN and Phone completely)
 */
function sanitizeStaffForPublic(staff) {
  const staffUuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const canonicalDbId = staff.dbId || (staffUuidRegex.test(String(staff.id || '').trim()) ? staff.id : null);
  const canonicalCode = staff.staffCode || staff.staff_code || (!staffUuidRegex.test(String(staff.id || '').trim()) ? staff.id : '');
  return {
    id: staff.id,
    dbId: canonicalDbId,
    staffId: canonicalDbId,
    staffCode: canonicalCode,
    staff_code: canonicalCode,
    name: staff.name,
    photoUrl: staff.photoUrl || staff.photo_url || staff.photo || '',
    active: staff.active !== undefined ? staff.active : true
  };
}

/**
 * Sanitizes staff list for admin use (Zero plaintext PIN exposure; masked KYC only)
 */
function sanitizeStaffForAdmin(staff) {
  const staffUuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const canonicalDbId = staff.dbId || (staffUuidRegex.test(String(staff.id || '').trim()) ? staff.id : null);
  const canonicalCode = staff.staffCode || staff.staff_code || (!staffUuidRegex.test(String(staff.id || '').trim()) ? staff.id : '');
  const hasPinVal = (staff.hasPin !== undefined)
    ? Boolean(staff.hasPin)
    : !!(staff.pin && isValidCredentialFormat(staff.pin));
  const kycSummary = mediaSecurityService.buildMaskedKycSummary(staff);
  return {
    id: staff.id,
    dbId: canonicalDbId,
    staffId: canonicalDbId,
    staffCode: canonicalCode,
    staff_code: canonicalCode,
    name: staff.name,
    phone: staff.phone || '',
    photoUrl: staff.photoUrl || staff.photo_url || staff.photo || '',
    active: staff.active !== undefined ? staff.active : true,
    hasPin: hasPinVal,
    aadharMasked: staff.aadharMasked || kycSummary.aadharMasked,
    panMasked: staff.panMasked || kycSummary.panMasked,
    drivingLicenseMasked: staff.drivingLicenseMasked || kycSummary.drivingLicenseMasked,
    hasAadhar: staff.hasAadhar !== undefined ? Boolean(staff.hasAadhar) : kycSummary.hasAadhar,
    hasPan: staff.hasPan !== undefined ? Boolean(staff.hasPan) : kycSummary.hasPan,
    hasDrivingLicense: staff.hasDrivingLicense !== undefined ? Boolean(staff.hasDrivingLicense) : kycSummary.hasDrivingLicense,
    kycFiles: staff.kycFiles || kycSummary.kycFiles,
    can_dcc: staff.can_dcc !== undefined ? Boolean(staff.can_dcc) : false,
    can_car_wash: staff.can_car_wash !== undefined ? Boolean(staff.can_car_wash) : false,
    can_solar: staff.can_solar !== undefined ? Boolean(staff.can_solar) : false,
    can_detailing: staff.can_detailing !== undefined ? Boolean(staff.can_detailing) : false,
    email: staff.email || '',
    dateOfJoining: staff.date_of_joining ? (staff.date_of_joining.toISOString ? staff.date_of_joining.toISOString().split('T')[0] : String(staff.date_of_joining).split('T')[0]) : (staff.dateOfJoining || ''),
    salary: (staff.salary !== null && staff.salary !== undefined && staff.salary !== '') ? Number(staff.salary) : '',
    weeklyOff: staff.weekly_off || staff.weeklyOff || '',
    isLocked: staff.isLocked !== undefined ? Boolean(staff.isLocked) : (staff.lockedUntil ? new Date() < new Date(staff.lockedUntil) : false),
    failedAttempts: staff.failedAttempts || 0,
    lockedUntil: staff.lockedUntil || null,
    hasActiveSession: Boolean(staff.hasActiveSession),
    activeDeviceId: staff.activeDeviceId || null,
    workType: staffCapabilityService.getStaffEffectiveCapabilities(staff).workType,
    serviceCapabilities: staffCapabilityService.getStaffEffectiveCapabilities(staff).serviceCapabilities,
    designationId: staff.designation_id || staff.designationId || 'cleaner',
    designationName: staff.designationName || staff.designation_name || 'Cleaner',
    designationLevel: staff.designationLevel !== undefined ? staff.designationLevel : (staff.hierarchy_level || 1),
    isSupervisory: staff.isSupervisory !== undefined ? Boolean(staff.isSupervisory) : Boolean(staff.is_supervisory),
    authorities: staff.authorities || {},
    reportsToId: staff.reports_to_id || staff.reportsToId || null,
    reportsToName: staff.reportsToName || staff.reports_to_name || '',
    reportsToCode: staff.reportsToCode || staff.reports_to_code || '',
    teamName: staff.team_name || staff.teamName || '',
    operationalScope: staff.operational_scope || staff.operationalScope || '',
    address: staff.address || '',
    businessUnitId: staff.businessUnitId || staff.business_unit_id || null,
    businessUnitName: staff.businessUnitName || '',
    cityId: staff.cityId || staff.city_id || null,
    cityName: staff.cityName || '',
    zoneId: staff.zoneId || staff.zone_id || null,
    zoneName: staff.zoneName || '',
    routeName: staff.routeName || '',
    employmentType: staff.employmentType || staff.employment_type || 'full_time',
    employmentStatus: staff.employmentStatus || staff.employment_status || (staff.active === false || staff.status === 'Inactive' ? 'inactive' : 'active'),
    emergencyContactName: staff.emergencyContactName || staff.emergency_contact_name || '',
    emergencyContactPhone: staff.emergencyContactPhone || staff.emergency_contact_phone || '',
    emergencyContactRelation: staff.emergencyContactRelation || staff.emergency_contact_relation || ''
  };
}

/**
 * Merges remote staff list safely without credential corruption.
 * - [PROTECTED] string NEVER overwrites existing local PIN hash.
 * - Blank remote PIN NEVER overwrites existing PIN hash.
 * - Zero default PINs assigned: never falls back to 123456.
 */
function mergeStaffList() {}

/**
 * =========================================================================
 * CATEGORY CLASSIFICATION (EXPLICIT SERVICE TYPE MAPPING - EXACTLY 3)
 * Categories:
 * 1. Daily Car Cleaning
 * 2. Car Washing
 * 3. Solar Panel Cleaning
 *
 * Rules:
 * - Daily Clean sheet tab is strictly Daily Car Cleaning.
 * - Solar Panel Cleaning requires explicit solar keywords; NEVER solely 'site'.
 * - Ambiguous records NEVER default to Daily Car Cleaning.
 * =========================================================================
 */
function classifyServiceCategory(sheetName, serviceType, packageType, packageDetails, vehicleOrSite) {
  const sName = (sheetName || '').toString().toLowerCase().trim();
  const sType = (serviceType || '').toString().toLowerCase().trim();
  const pType = (packageType || '').toString().toLowerCase().trim();
  const pDetails = (packageDetails || '').toString().toLowerCase().trim();
  const vSite = (vehicleOrSite || '').toString().toLowerCase().trim();

  // 1. Direct explicit sheet tab checks
  if (sName === 'daily clean' || sName === 'daily car cleaning' || sName === 'daily') {
    return 'Daily Car Cleaning';
  }
  if (sName === 'solar panel cleaning' || sName === 'solar cleaning' || sName === 'solar') {
    return 'Solar Panel Cleaning';
  }
  if (sName === 'car washing' || sName === 'car wash') {
    return 'Car Washing';
  }
  if (sName === 'interior detailing' || sName === 'interior') {
    return 'Interior Detailing';
  }
  if (sName === 'exterior detailing' || sName === 'exterior') {
    return 'Exterior Detailing';
  }

  const serviceScope = (sType + ' ' + pType + ' ' + pDetails).trim();

  // 1b. Explicit Detailing indicators
  if (serviceScope.includes('interior detailing') || sType === 'interior detailing') {
    return 'Interior Detailing';
  }
  if (serviceScope.includes('exterior detailing') || sType === 'exterior detailing') {
    return 'Exterior Detailing';
  }

  // 2. Explicit Solar Panel Cleaning indicators
  // NEVER classify solar solely from generic words like "site"!
  const hasSolarKeyword =
    serviceScope.includes('solar') ||
    serviceScope.includes('pv panel') ||
    serviceScope.includes('rooftop solar') ||
    vSite.includes('solar');

  if (hasSolarKeyword) {
    return 'Solar Panel Cleaning';
  }

  // 3. Explicit Daily Car Cleaning indicators
  const hasDailyKeyword =
    serviceScope.includes('daily clean') ||
    serviceScope.includes('daily car cleaning') ||
    serviceScope.includes('daily') ||
    serviceScope.includes('dcc');

  if (hasDailyKeyword) {
    return 'Daily Car Cleaning';
  }

  // 4. Explicit Car Washing indicators
  const hasWashKeyword =
    serviceScope.includes('wash') ||
    serviceScope.includes('detailing') ||
    serviceScope.includes('foam') ||
    serviceScope.includes('rubbing') ||
    serviceScope.includes('polish') ||
    serviceScope.includes('ceramic') ||
    serviceScope.includes('teflon') ||
    serviceScope.includes('interior');

  if (hasWashKeyword) {
    return 'Car Washing';
  }

  // 5. Handling unknown / ambiguous values safely:
  // If the sheet is 'All Other Work' (which holds car washing and solar):
  // Since solar was already checked and false, unknown work in 'All Other Work'
  // maps safely to 'Car Washing' â€” NEVER into 'Daily Car Cleaning'!
  return 'Car Washing';
}

function isActiveStatus(val) {
  if (val === undefined || val === null || val === '') return true;
  const s = val.toString().trim().toLowerCase();
  return s === 'yes' || s === 'active' || s === 'true' || s === 'y' || s === '1';
}

/**
 * =========================================================================
 * NEON POSTGRESQL DATA RETRIEVAL (Exclusive Application Database)
 * =========================================================================
 */
let lastKnownGoodDataset = null;

function invalidateLiveCustomersCache() {
  broadcastAdminRealtimeEvent('CUSTOMERS_CHANGED', {});
}

// =========================================================================
// ADMIN REALTIME SERVER-SENT EVENTS (SSE) BROADCAST ENGINE
// =========================================================================
const { adminRealtimeClients, broadcastAdminRealtimeEvent, broadcastAuthoritativeDailyCleanEvent, broadcastAuthoritativeSpecialJobEvent } = realtimeEventService;

async function fetchAllLiveCustomers() {
  if (isNeonConfigured()) {
    try {
      const neonCustomers = await adminService.getAllCustomers();
      if (Array.isArray(neonCustomers)) {
        return {
          records: neonCustomers,
          dataSource: 'neon_postgresql',
          isLive: true,
          lastSync: new Date().toISOString()
        };
      }
    } catch (e) {
      console.warn('[LiveCustomers] Neon fetch failed:', e.message);
    }
  }

  return { records: [], dataSource: 'unavailable', isLive: false, lastSync: new Date().toISOString() };
}

/**
 */
function formatStaffDataResponse(staffId, fetchResult) {
  const allCustomers = fetchResult.records || [];
  const staffQuery = (staffId || '').trim().toLowerCase();
  const staffObj = null;
  const matchId = staffObj ? staffObj.id.toLowerCase() : staffQuery;
  const matchName = staffObj ? staffObj.name.toLowerCase() : staffQuery;

  // Filter assigned active customer records preserving sheet order
  const assignedActiveCustomers = allCustomers.filter(c => {
    const sName = (c.staffName || '').trim().toLowerCase();
    const sId = (c.staffId || '').trim().toLowerCase();
    const isAssigned = (sName === matchName || sName === matchId || sId === matchId);
    return isAssigned && isActiveStatus(c.active);
  });

  // Daily Car Cleaning: preserves staff sequence order with source row order fallback
  const rawDailyCarCleaning = assignedActiveCustomers.filter(c =>
    c.serviceCategory === 'Daily Car Cleaning'
  ).map((c, originalIdx) => {
    const custId = c.customerId || getCustomerStableId(c);
    const vehInfo = parseVehicleDetails(c.vehicle || c.vehicleNumbers);
    return {
      customerId: custId,
      id: custId,
      staffId: staffObj ? staffObj.id : staffId,
      staffName: c.staffName || (staffObj ? staffObj.name : staffId),
      customerName: c.customerName,
      nameHi: c.nameHi || c.name_hi || '',
      customerNumber: c.customerNumber,
      googleMapsUrl: c.googleMapsUrl,
      photoUrl: c.photoUrl,
      address: c.address,
      addressHi: c.addressHi || c.address_hi || '',
      secondaryAddress: c.secondaryAddress || '',
      secondaryAddressHi: c.secondaryAddressHi || c.secondary_address_hi || '',
      secondaryMapsUrl: c.secondaryMapsUrl || '',
      vehicleNumbers: c.vehicle || c.vehicleNumbers,
      vehicle: c.vehicle || c.vehicleNumbers,
      vehicleModel: vehInfo.model,
      vehicleReg: vehInfo.reg,
      packageType: c.packageType,
      packagesPurchased: c.packagesPurchased || '1',
      serviceCategory: 'Daily Car Cleaning',
      category: 'daily_car_cleaning',
      staffNotes: c.notes,
      active: c.active,
      rowIndex: c.rowIndex,
      _originalIndex: originalIdx
    };
  });

  const dailyCarCleaning = rawDailyCarCleaning;

  const carWashing = assignedActiveCustomers.filter(c =>
    c.serviceCategory === 'Car Washing'
  ).map(c => ({
    staffId: staffObj ? staffObj.id : staffId,
    staffName: c.staffName || (staffObj ? staffObj.name : staffId),
    customerName: c.customerName,
    nameHi: c.nameHi || c.name_hi || '',
    customerNumber: c.customerNumber,
    googleMapsUrl: c.googleMapsUrl,
    photoUrl: c.photoUrl,
    address: c.address,
    addressHi: c.addressHi || c.address_hi || '',
    secondaryAddress: c.secondaryAddress || '',
    secondaryAddressHi: c.secondaryAddressHi || c.secondary_address_hi || '',
    secondaryMapsUrl: c.secondaryMapsUrl || '',
    vehicleNumbers: c.vehicle,
    vehicleOrSite: c.vehicle,
    vehicle: c.vehicle,
    packageType: c.packageType,
    serviceType: c.serviceType || c.packageType || 'Car Washing',
    serviceCategory: 'Car Washing',
    category: 'car_washing',
    staffNotes: c.notes,
    active: c.active
  }));

  const solarCleaning = assignedActiveCustomers.filter(c =>
    c.serviceCategory === 'Solar Panel Cleaning'
  ).map(c => ({
    staffId: staffObj ? staffObj.id : staffId,
    staffName: c.staffName || (staffObj ? staffObj.name : staffId),
    customerName: c.customerName,
    nameHi: c.nameHi || c.name_hi || '',
    customerNumber: c.customerNumber,
    googleMapsUrl: c.googleMapsUrl,
    photoUrl: c.photoUrl,
    address: c.address,
    addressHi: c.addressHi || c.address_hi || '',
    secondaryAddress: c.secondaryAddress || '',
    secondaryAddressHi: c.secondaryAddressHi || c.secondary_address_hi || '',
    secondaryMapsUrl: c.secondaryMapsUrl || '',
    vehicleNumbers: c.vehicle,
    vehicleOrSite: c.vehicle,
    vehicle: c.vehicle,
    packageType: c.packageType,
    serviceType: c.serviceType || c.packageType || 'Solar Panel Cleaning',
    serviceCategory: 'Solar Panel Cleaning',
    category: 'solar_cleaning',
    staffNotes: c.notes,
    active: c.active
  }));

  const staffPhoto = staffObj ? (staffObj.photoUrl || staffObj.photo_url || staffObj.photo || '') : '';
  const formatted = {
    success: true,
    staffId: staffObj ? staffObj.id : staffId,
    staffName: staffObj ? staffObj.name : staffId,
    staffPhotoUrl: staffPhoto,
    photoUrl: staffPhoto,
    dailyCarCleaning: dailyCarCleaning,
    carWashing: carWashing,
    solarCleaning: solarCleaning,
    dailyClean: dailyCarCleaning,
    allOtherWork: carWashing.concat(solarCleaning),
    totalCount: dailyCarCleaning.length + carWashing.length + solarCleaning.length,
    dataSource: fetchResult.dataSource || 'neon_postgresql',
    isLive: fetchResult.isLive !== false,
    lastSync: fetchResult.lastSync || new Date().toISOString()
  };
  formatted.version = computeStaffDataVersion(formatted);
  return formatted;
}

/**
 * Deterministic version / content hash for a staff member's assigned records.
 * Incorporates all customer fields and sequence so any addition, update, 
 * deletion, photo, note, address, vehicle, or re-assignment triggers a new version.
 */
function computeStaffDataVersion(staffData) {
  if (!staffData) return 'v0_empty';
  const hash = crypto.createHash('sha256');

  // Staff identity
  hash.update(String(staffData.staffId || '').trim().toUpperCase() + '|' + String(staffData.staffName || '').trim() + ';;');

  // Combine categories preserving source order
  const allRecords = [
    ...(staffData.dailyCarCleaning || []),
    ...(staffData.carWashing || []),
    ...(staffData.solarCleaning || [])
  ];

  hash.update('count:' + allRecords.length + ';;');

  for (let i = 0; i < allRecords.length; i++) {
    const r = allRecords[i];
    const signature = [
      i,
      r.customerName || '',
      r.customerNumber || '',
      r.vehicle || r.vehicleNumbers || r.vehicleOrSite || '',
      r.serviceCategory || r.category || '',
      r.packageType || '',
      r.serviceType || '',
      r.address || '',
      r.secondaryAddress || '',
      r.googleMapsUrl || '',
      r.secondaryMapsUrl || '',
      r.photoUrl || '',
      r.staffNotes || r.notes || '',
      r.active !== undefined ? String(r.active) : 'Yes',
      r.staffName || '',
      r.staffId || ''
    ].join('::');
    hash.update(signature + ';;');
  }

  return hash.digest('hex').substring(0, 16);
}

/**
 * =========================================================================
 * HTTP SERVER & ROUTING ENGINE
 * =========================================================================
 */
const server = http.createServer((req, res) => {
  const requestId = requestContext.resolveRequestId(req);
  res.setHeader('X-Request-Id', requestId);
  return requestContext.runWithContext({ requestId }, () => handleHttpRequest(req, res));
});

async function handleHttpRequest(req, res) {
  try {
  // Production Security Headers
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('X-XSS-Protection', '1; mode=block');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(self), geolocation=(self), microphone=()');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self' 'unsafe-inline' https://maps.googleapis.com https://challenges.cloudflare.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://fonts.gstatic.com; img-src 'self' data: blob: https://res.cloudinary.com https://*.tile.openstreetmap.org https://tile.openstreetmap.org https://maps.gstatic.com https://maps.googleapis.com https://*.ggpht.com; connect-src 'self' https://res.cloudinary.com https://fonts.googleapis.com https://fonts.gstatic.com https://maps.googleapis.com https://maps.gstatic.com https://challenges.cloudflare.com https://tile.openstreetmap.org https://*.tile.openstreetmap.org; frame-src 'self' https://challenges.cloudflare.com; font-src 'self' data: https://fonts.gstatic.com; worker-src 'self' blob:; frame-ancestors 'self'; base-uri 'self'; form-action 'self'"
  );
  if (process.env.NODE_ENV === 'production' && adminSecurityService.isHttpsRequest(req)) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }

  const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = parsedUrl.pathname;

  // Route only the MCP endpoint through its bearer-only, exact-origin policy.
  // Generic portal preflight headers do not cover MCP protocol headers.
  if (pathname === '/api/v1/ai-gateway/mcp') {
    return require('./routes/v1/aiMcpGateway').handleMcp(req, res, require('./db'));
  }
  if (pathname === '/api/v1/ai-gateway/evidence') {
    return require('./services/biEvidenceAccessService').handleSignedEvidenceRequest(req, res, require('./db'), parsedUrl);
  }

  // Fail-Closed Exact-Origin CORS Enforcement (ALLOWED_ORIGINS)
  const corsCheck = securityPolicyService.applyCorsHeaders(req, res);

  if (req.method === 'OPTIONS') {
    if (corsCheck.originPresent && !corsCheck.allowed) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, error: 'CORS origin not allowed' }));
    }
    res.writeHead(204);
    return res.end();
  }

  // Public legal documents must remain accessible without authentication or database access.
  if (require('./routes/publicLegalPages').handlePublicLegalPage(req, res, pathname)) return;

  // Lightweight Liveness endpoints (Railway / Docker / K8s probes)
  if (pathname === '/health/live' || pathname === '/healthz' || pathname === '/ping') {
    const isAlive = lifecycle.state !== 'shutting_down' && lifecycle.state !== 'failed';
    res.writeHead(isAlive ? 200 : 503, {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store'
    });
    return res.end(JSON.stringify({
      status: isAlive ? 'ok' : lifecycle.state,
      liveness: isAlive ? 'alive' : 'unhealthy',
      state: lifecycle.state,
      service: 'cwp-data-app',
      uptimeSeconds: Math.floor(process.uptime()),
      time: new Date().toISOString()
    }));
  }

  // Comprehensive Health & Readiness endpoints (distinguish liveness from schema/DB readiness; never expose DB hostnames or secrets)
  if (pathname === '/health' || pathname === '/health/ready' || pathname === '/ready' || pathname === '/readyz') {
    const dbConfig = db.resolveDatabaseConfig();
    const configured = isNeonConfigured();
    let dbReadiness = {
      healthy: false,
      schemaReady: false,
      schemaState: 'db_unavailable',
      appliedMigrationCount: 0,
      expectedMigrationCount: 0,
      pendingMigrationCount: 0,
      checksumErrorCount: 0,
      missingTableCount: 0,
      missingColumnCount: 0
    };
    if (configured) {
      try {
        dbReadiness = await db.readinessCheck();
      } catch (_) {
        dbReadiness = {
          healthy: false,
          schemaReady: false,
          schemaState: 'db_unavailable',
          appliedMigrationCount: 0,
          expectedMigrationCount: 0,
          pendingMigrationCount: 0,
          checksumErrorCount: 0,
          missingTableCount: 0,
          missingColumnCount: 0
        };
      }
    }
    const configValidation = startupSafety.validateStartupConfig(process.env);
    const configReady = Boolean(configValidation.ok);
    const mediaStatus = getMediaStorageStatus(process.env);
    const databaseHealthy = Boolean(dbReadiness.healthy);
    const schemaReady = Boolean(dbReadiness.schemaReady);
    const isShuttingDown = lifecycle.state === 'shutting_down' || lifecycle.state === 'failed';
    const isReady = !isShuttingDown && configured && databaseHealthy && schemaReady && configReady;
    const isDegraded = isReady && (
      dbReadiness.schemaState === 'pending_optional_migrations' ||
      mediaStatus.state === 'optional_not_configured' ||
      mediaStatus.state === 'missing_required'
    );

    const checks = {
      process: isShuttingDown ? lifecycle.state : 'alive',
      database: configured ? (databaseHealthy ? 'connected' : 'unreachable') : 'not_configured',
      schema: schemaReady ? 'ready' : (databaseHealthy ? (dbReadiness.schemaState || 'incomplete_or_incompatible') : 'not_verified'),
      appliedMigrations: dbReadiness.appliedMigrationCount || 0,
      expectedMigrations: dbReadiness.expectedMigrationCount || 0,
      pendingMigrations: dbReadiness.pendingMigrationCount || 0,
      checksumErrors: dbReadiness.checksumErrorCount || 0,
      missingTables: dbReadiness.missingTableCount || 0,
      missingColumns: dbReadiness.missingColumnCount || 0,
      configuration: configReady ? 'ready' : 'invalid',
      mediaStorage: mediaStatus.state
    };

    if (pathname === '/health/ready' || pathname === '/ready' || pathname === '/readyz') {
      res.writeHead(isReady ? 200 : 503, {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store'
      });
      return res.end(JSON.stringify({
        status: isReady ? (isDegraded ? 'degraded' : 'ready') : 'not_ready',
        lifecycleState: lifecycle.state,
        schemaReady,
        schemaState: dbReadiness.schemaState || (configured ? 'unknown_status' : 'db_unavailable'),
        service: 'cwp-data-app',
        checks,
        time: new Date().toISOString()
      }));
    }

    res.writeHead(isShuttingDown ? 503 : 200, {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store'
    });
    return res.end(JSON.stringify({
      status: isShuttingDown ? 'not_ready' : 'ok',
      liveness: isShuttingDown ? 'unhealthy' : 'alive',
      readiness: isReady ? 'ready' : 'not_ready',
      lifecycleState: lifecycle.state,
      service: 'cwp-data-app',
      ...(isProductionOrRailway ? { domain: DOMAIN } : { endpoint: resolvePublicOriginUrl() }),
      database: configured ? 'configured' : 'none',
      provider: dbConfig.isNeon ? 'neon_postgresql' : 'postgresql',
      databaseHealthy,
      schemaReady,
      schemaState: dbReadiness.schemaState || (configured ? 'unknown_status' : 'db_unavailable'),
      configReady,
      checks,
      adminConfigured: hasAdminPasswordConfigured(),
      cloudinary: mediaStatus.configured,
      mediaStorage: {
        provider: mediaStatus.provider,
        state: mediaStatus.state,
        fallbackMode: mediaStatus.fallbackMode
      },
      dataSource: 'neon_postgresql',
      timings: lifecycle.timings,
      time: new Date().toISOString()
    }));
  }

  // =========================================================================
  // SEARCH ENGINE OPTIMIZATION (SEO) & CRAWLER DIRECTIVES
  // (robots.txt, sitemap.xml for Google Search Console & Search Crawlers)
  // =========================================================================

  // 1. Robots.txt for Search Crawler Guidance
  if (pathname === '/robots.txt') {
    const robotsContent = seoConfig.generateRobotsTxt();
    res.writeHead(200, {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'public, max-age=86400'
    });
    return res.end(robotsContent);
  }

  // 2. Sitemap.xml for Google Search Console & Automated Indexing
  if (pathname === '/sitemap.xml') {
    const sitemapContent = seoConfig.generateSitemapXml();
    res.writeHead(200, {
      'Content-Type': 'application/xml; charset=utf-8',
      'Cache-Control': 'public, max-age=3600'
    });
    return res.end(sitemapContent);
  }

  // 3. /sitemap canonical redirect to /sitemap.xml
  if (pathname === '/sitemap') {
    res.writeHead(301, {
      'Location': '/sitemap.xml',
      'Cache-Control': 'public, max-age=86400'
    });
    return res.end();
  }

  // =========================================================================
  // PWA STATIC ASSETS (Manifest, Service Worker, Offline Shell & Icons)
  // =========================================================================

  // Serve Admin V2 PWA Web App Manifest
  if (pathname === '/admin/manifest.json' || pathname === '/admin-manifest.json') {
    const adminManifestPath = path.join(__dirname, 'admin-manifest.json');
    if (fs.existsSync(adminManifestPath)) {
      res.writeHead(200, {
        'Content-Type': 'application/manifest+json; charset=utf-8',
        'Cache-Control': 'no-cache'
      });
      return res.end(JSON.stringify(await require('./services/appBrandingService').manifest(JSON.parse(fs.readFileSync(adminManifestPath,'utf8')))));
    }
  }

  // Serve Admin V2 Push Service Worker (never aggressively cached)
  if (pathname === '/admin/sw.js' || pathname === '/admin-sw.js') {
    const adminSwPath = path.join(__dirname, 'admin-sw.js');
    if (fs.existsSync(adminSwPath)) {
      res.writeHead(200, {
        'Content-Type': 'application/javascript; charset=utf-8',
        'Cache-Control': 'no-cache, no-store, must-revalidate, max-age=0',
        'Pragma': 'no-cache',
        'Expires': '0',
        'Service-Worker-Allowed': '/admin'
      });
      return fs.createReadStream(adminSwPath).pipe(res);
    }
  }

  // Serve React Staff PWA Web App Manifest (/staff/manifest.json & compat /staff/react/manifest.json)
  if (pathname === '/staff/manifest.json' || pathname === '/staff/react/manifest.json') {
    const reactStaffManifest = path.join(__dirname, 'public', 'staff-react', 'manifest.json');
    if (fs.existsSync(reactStaffManifest)) {
      res.writeHead(200, {
        'Content-Type': 'application/manifest+json; charset=utf-8',
        'Cache-Control': 'no-cache'
      });
      return res.end(JSON.stringify(await require('./services/appBrandingService').manifest(JSON.parse(fs.readFileSync(reactStaffManifest,'utf8')))));
    }
  }

  // Serve React Staff PWA Scoped Service Worker (/staff/sw.js)
  if (pathname === '/staff/sw.js') {
    const reactStaffSw = path.join(__dirname, 'public', 'staff-react', 'sw.js');
    if (fs.existsSync(reactStaffSw)) {
      res.writeHead(200, {
        'Content-Type': 'application/javascript; charset=utf-8',
        'Cache-Control': 'no-cache, no-store, must-revalidate, max-age=0',
        'Pragma': 'no-cache',
        'Expires': '0',
        'Service-Worker-Allowed': '/staff'
      });
      return fs.createReadStream(reactStaffSw).pipe(res);
    }
  }

  // Legacy compat Service Worker path for already-installed /staff/react clients
  if (pathname === '/staff/react/sw.js') {
    const reactStaffSw = path.join(__dirname, 'public', 'staff-react', 'sw.js');
    if (fs.existsSync(reactStaffSw)) {
      res.writeHead(200, {
        'Content-Type': 'application/javascript; charset=utf-8',
        'Cache-Control': 'no-cache, no-store, must-revalidate, max-age=0',
        'Pragma': 'no-cache',
        'Expires': '0',
        'Service-Worker-Allowed': '/staff/react'
      });
      return fs.createReadStream(reactStaffSw).pipe(res);
    }
  }

  // Serve Root PWA Web App Manifest (Customer / Legacy)
  if (pathname === '/manifest.json' || pathname === '/manifest.webmanifest') {
    const manifestPath = path.join(__dirname, 'manifest.json');
    if (fs.existsSync(manifestPath)) {
      res.writeHead(200, {
        'Content-Type': 'application/manifest+json; charset=utf-8',
        'Cache-Control': 'no-cache'
      });
      return res.end(JSON.stringify(await require('./services/appBrandingService').manifest(JSON.parse(fs.readFileSync(manifestPath,'utf8')))));
    }
  }

  // Serve Root Service Worker (must NEVER be aggressively cached by browser HTTP cache)
  if (pathname === '/sw.js' || pathname === '/service-worker.js') {
    const swPath = path.join(__dirname, 'sw.js');
    if (fs.existsSync(swPath)) {
      res.writeHead(200, {
        'Content-Type': 'application/javascript; charset=utf-8',
        'Cache-Control': 'no-cache, no-store, must-revalidate, max-age=0',
        'Pragma': 'no-cache',
        'Expires': '0',
        'Service-Worker-Allowed': '/'
      });
      return fs.createReadStream(swPath).pipe(res);
    }
  }

  // Signed Production Staff APK Download Endpoint (verified SHA-256 artifact)
  const STAFF_APK_VERSION = String(process.env.STAFF_APK_VERSION || '1.7').trim() || '1.7';
  const STAFF_APK_PATH = path.join(__dirname, 'downloads', `CWP-Staff-v${STAFF_APK_VERSION}.apk`);
  const STAFF_APK_SHA256 = String(process.env.STAFF_APK_SHA256 || '27FF6D562DFA7F73FAF97625DC1C6D5CE3F717C87BBAF41C0B4A21CE397AC7D2').trim();
  const staffApkGateOpen = String(process.env.STAFF_APK_DOWNLOAD_ENABLED || 'true').toLowerCase() !== 'false';

  if (req.method === 'GET' && pathname === '/staff/download/apk') {
    if (!staffApkGateOpen || !fs.existsSync(STAFF_APK_PATH)) {
      res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ success: false, error: 'Staff APK download is currently unavailable.' }));
    }
    const stat = fs.statSync(STAFF_APK_PATH);
    res.writeHead(200, {
      'Content-Type': 'application/vnd.android.package-archive',
      'Content-Disposition': `attachment; filename="CWP-Staff-v${STAFF_APK_VERSION}.apk"`,
      'Content-Length': stat.size,
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
      'X-Checksum-SHA256': STAFF_APK_SHA256,
    });
    return fs.createReadStream(STAFF_APK_PATH).pipe(res);
  }

  // Simplified Staff-Friendly APK Download Page (EN/HI, light/dark, zero technical jargon)
  if (req.method === 'GET' && pathname === '/staff/download') {
    const apkExists = staffApkGateOpen && fs.existsSync(STAFF_APK_PATH);
    const apkSizeMb = apkExists ? (fs.statSync(STAFF_APK_PATH).size / (1024 * 1024)).toFixed(2) : '5.06';
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
    return res.end(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <title>CWP Staff App</title>
  <style>
    :root{color-scheme:light dark;--bg:#0E141B;--card:#16202A;--border:#263545;--text:#f8fafc;--muted:#94a3b8;--panel:#0E141B;--accent:#00A8B5;--accent-text:#0E141B;--link:#38bdf8}
    @media (prefers-color-scheme:light){:root{--bg:#f1f5f9;--card:#ffffff;--border:#e2e8f0;--text:#0f172a;--muted:#475569;--panel:#f8fafc;--accent:#008C99;--accent-text:#ffffff;--link:#007A85}}
    *{box-sizing:border-box}
    body{margin:0;font-family:system-ui,-apple-system,sans-serif;background:var(--bg);color:var(--text);display:flex;min-height:100dvh;align-items:center;justify-content:center;padding:20px}
    .card{max-width:400px;width:100%;background:var(--card);border:1px solid var(--border);border-radius:20px;padding:26px 22px;text-align:center}
    .lang{display:flex;justify-content:flex-end;margin-bottom:8px}
    .lang button{background:var(--panel);color:var(--text);border:1px solid var(--border);border-radius:10px;padding:6px 12px;font-size:12px;font-weight:600;cursor:pointer;min-height:36px}
    img{width:72px;height:72px;border-radius:16px;margin-bottom:12px}
    h1{margin:0 0 6px;font-size:22px;font-weight:700}
    .sub{color:var(--muted);font-size:14px;line-height:1.5;margin:0 0 18px}
    .meta{background:var(--panel);border:1px solid var(--border);border-radius:14px;padding:12px 14px;margin:0 0 18px;text-align:left;font-size:13px}
    .meta div{display:flex;justify-content:space-between;padding:5px 0;gap:12px}
    .meta span{color:var(--muted)}
    .btn{display:flex;align-items:center;justify-content:center;width:100%;min-height:50px;padding:14px;border-radius:14px;font-size:15px;font-weight:700;text-decoration:none;border:0}
    .btn-on{background:var(--accent);color:var(--accent-text)}
    .btn-off{background:var(--panel);color:var(--muted);border:1px solid var(--border)}
    .steps{background:var(--panel);border:1px solid var(--border);border-radius:14px;padding:12px 14px 12px 30px;margin:16px 0;text-align:left;font-size:13px;line-height:1.6;color:var(--muted)}
    .steps strong{color:var(--text)}
    .web{display:inline-block;margin-top:4px;font-size:13px;font-weight:600;color:var(--link);text-decoration:none;padding:8px}
    .web:hover{text-decoration:underline}
  </style>
</head>
<body>
  <main class="card">
    <div class="lang"><button type="button" id="langBtn" onclick="toggleLang()">हिन्दी</button></div>
    <img src="/icons/icon-192x192.png" alt="CWP">
    <h1 id="title">CWP Staff App</h1>
    <p class="sub" id="sub">Official application for CWP staff.</p>
    <div class="meta">
      <div><span id="lVer">Version</span><strong>${STAFF_APK_VERSION}</strong></div>
      <div><span id="lAnd">Android</span><strong id="vAnd">Android 7.0 and above</strong></div>
      <div><span id="lSize">Download size</span><strong>${apkSizeMb} MB</strong></div>
    </div>
    ${apkExists
      ? `<a class="btn btn-on" id="dlBtn" href="/staff/download/apk">Download App</a>`
      : `<div class="btn btn-off" id="dlOff">Download currently unavailable</div>`
    }
    <ol class="steps" id="steps">
      <li>Tap <strong>Download App</strong> to save the file.</li>
      <li>Open the downloaded file and allow installation if asked.</li>
      <li>Sign in with your mobile number and staff PIN.</li>
    </ol>
    <a class="web" id="webLink" href="/staff">Continue using Staff Web App</a>
  </main>
  <script>
    var hi = false;
    try { hi = localStorage.getItem('cwp_staff_lang') === 'hi'; } catch (e) {}
    function apply() {
      document.getElementById('langBtn').textContent = hi ? 'English' : 'हिन्दी';
      document.getElementById('title').textContent = hi ? 'CWP स्टाफ ऐप' : 'CWP Staff App';
      document.getElementById('sub').textContent = hi ? 'CWP स्टाफ के लिए आधिकारिक ऐप।' : 'Official application for CWP staff.';
      document.getElementById('lVer').textContent = hi ? 'वर्ज़न' : 'Version';
      document.getElementById('lAnd').textContent = hi ? 'एंड्रॉइड' : 'Android';
      document.getElementById('vAnd').textContent = hi ? 'Android 7.0 और उससे ऊपर' : 'Android 7.0 and above';
      document.getElementById('lSize').textContent = hi ? 'डाउनलोड साइज़' : 'Download size';
      var b = document.getElementById('dlBtn'); if (b) b.textContent = hi ? 'ऐप डाउनलोड करें' : 'Download App';
      var o = document.getElementById('dlOff'); if (o) o.textContent = hi ? 'डाउनलोड अभी उपलब्ध नहीं है' : 'Download currently unavailable';
      document.getElementById('steps').innerHTML = hi
        ? '<li>फ़ाइल सेव करने के लिए <strong>ऐप डाउनलोड करें</strong> दबाएँ।</li><li>डाउनलोड की गई फ़ाइल खोलें और अनुमति दें।</li><li>अपने मोबाइल नंबर और पिन से लॉगिन करें।</li>'
        : '<li>Tap <strong>Download App</strong> to save the file.</li><li>Open the downloaded file and allow installation if asked.</li><li>Sign in with your mobile number and staff PIN.</li>';
      document.getElementById('webLink').textContent = hi ? 'स्टाफ वेब ऐप जारी रखें' : 'Continue using Staff Web App';
    }
    function toggleLang() { hi = !hi; try { localStorage.setItem('cwp_staff_lang', hi ? 'hi' : 'en'); } catch (e) {} apply(); }
    apply();
  </script>
</body>
</html>`);
  }

  // Serve Offline Fallback HTML
  if (pathname === '/offline.html' || pathname === '/staff/offline.html') {
    const offlinePath = path.join(__dirname, 'offline.html');
    if (fs.existsSync(offlinePath)) {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'public, max-age=3600'
      });
      return fs.createReadStream(offlinePath).pipe(res);
    }
  }

  // Serve static PWA icons
  if (pathname.startsWith('/icons/')) {
    const iconName = path.basename(pathname);
    const iconPath = path.join(__dirname, 'icons', iconName);
    if (fs.existsSync(iconPath)) {
      const ext = path.extname(iconPath).toLowerCase();
      const mimeTypes = {
        '.png': 'image/png',
        '.jpg': 'image/jpeg',
        '.jpeg': 'image/jpeg',
        '.svg': 'image/svg+xml',
        '.ico': 'image/x-icon'
      };
      res.writeHead(200, {
        'Content-Type': mimeTypes[ext] || 'application/octet-stream',
        'Cache-Control': 'public, max-age=86400'
      });
      return fs.createReadStream(iconPath).pipe(res);
    }
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    return res.end('Icon not found');
  }

  // Serve favicon (.ico)
  if (pathname === '/favicon.ico') {
    const favIcoPath = path.join(__dirname, 'favicon.ico');
    const favIcoInIcons = path.join(__dirname, 'icons', 'favicon.ico');
    const favPng = path.join(__dirname, 'icons', 'favicon-32x32.png');

    const targetIco = fs.existsSync(favIcoPath) ? favIcoPath : (fs.existsSync(favIcoInIcons) ? favIcoInIcons : null);
    if (targetIco) {
      res.writeHead(200, {
        'Content-Type': 'image/x-icon',
        'Cache-Control': 'public, max-age=86400'
      });
      return fs.createReadStream(targetIco).pipe(res);
    } else if (fs.existsSync(favPng)) {
      res.writeHead(200, {
        'Content-Type': 'image/png',
        'Cache-Control': 'public, max-age=86400'
      });
      return fs.createReadStream(favPng).pipe(res);
    }
  }

  // Serve root-level Apple Touch Icon requests (e.g. iOS Safari bookmarks and homescreen pins)
  if (pathname === '/apple-touch-icon.png' || 
      pathname === '/apple-touch-icon-precomposed.png' ||
      pathname.startsWith('/apple-touch-icon')) {
    const applePath = path.join(__dirname, 'icons', 'apple-touch-icon.png');
    if (fs.existsSync(applePath)) {
      res.writeHead(200, {
        'Content-Type': 'image/png',
        'Cache-Control': 'public, max-age=86400'
      });
      return fs.createReadStream(applePath).pipe(res);
    }
  }

  // Serve root-level PNG favicon requests
  if (pathname === '/favicon.png' || pathname === '/favicon-32x32.png') {
    const fav32 = path.join(__dirname, 'icons', 'favicon-32x32.png');
    if (fs.existsSync(fav32)) {
      res.writeHead(200, {
        'Content-Type': 'image/png',
        'Cache-Control': 'public, max-age=86400'
      });
      return fs.createReadStream(fav32).pipe(res);
    }
  }
  if (pathname === '/favicon-16x16.png') {
    const fav16 = path.join(__dirname, 'icons', 'favicon-16x16.png');
    if (fs.existsSync(fav16)) {
      res.writeHead(200, {
        'Content-Type': 'image/png',
        'Cache-Control': 'public, max-age=86400'
      });
      return fs.createReadStream(fav16).pipe(res);
    }
  }

  // =========================================================================
  // MODULAR STATIC ASSETS (CSS & JS & FONTS) - CACHED & OPTIMIZED FOR SCALE
  // =========================================================================
  const isBlockedLegacyStatic = pathname.startsWith('/admin-v2/') || pathname.startsWith('/admin/v2/');
  if (
    !isBlockedLegacyStatic && (
      pathname.startsWith('/css/') ||
      pathname.startsWith('/js/') ||
      pathname.startsWith('/fonts/') ||
      pathname.startsWith('/images/') ||
      pathname.startsWith('/public/') ||
      pathname.startsWith('/videos/') ||
      pathname.startsWith('/staff/css/') ||
      pathname.startsWith('/staff/js/') ||
      pathname.startsWith('/admin/css/') ||
      pathname.startsWith('/admin/js/') ||
      pathname.startsWith('/admin-react/') ||
      pathname.startsWith('/staff-react/') ||
      pathname.endsWith('.css') ||
      pathname.endsWith('.js') ||
      pathname.endsWith('.svg') ||
      pathname.endsWith('.png') ||
      pathname.endsWith('.jpg') ||
      pathname.endsWith('.webp') ||
      pathname.endsWith('.mp4') ||
      pathname.endsWith('.webm') ||
      pathname.endsWith('.woff2') ||
      pathname.endsWith('.woff') ||
      pathname.endsWith('.ttf')
    )
  ) {
    let cleanPath = pathname;
    if (cleanPath.startsWith('/staff/')) {
      cleanPath = cleanPath.substring(6);
    } else if (cleanPath.startsWith('/admin/')) {
      cleanPath = cleanPath.substring(6);
    }
    if (cleanPath.startsWith('/public/')) {
      cleanPath = cleanPath.substring(7);
    }
    const safeRelPath = path.normalize(cleanPath).replace(/^(\.\.[\/\\])+/, '');
    const assetPath = path.join(__dirname, 'public', safeRelPath);
    if (fs.existsSync(assetPath) && fs.statSync(assetPath).isFile()) {
      const ext = path.extname(assetPath).toLowerCase();
      const contentType = ext === '.css'
        ? 'text/css; charset=utf-8'
        : (ext === '.js' ? 'application/javascript; charset=utf-8'
        : (ext === '.svg' ? 'image/svg+xml'
        : (ext === '.png' ? 'image/png'
        : (ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg'
        : (ext === '.webp' ? 'image/webp'
        : (ext === '.mp4' ? 'video/mp4'
        : (ext === '.webm' ? 'video/webm'
        : (ext === '.woff2' ? 'font/woff2'
        : (ext === '.woff' ? 'font/woff'
        : (ext === '.ttf' ? 'font/ttf' : 'application/octet-stream'))))))))));

      const fileStat = fs.statSync(assetPath);

      // Support byte ranges for video streaming
      if ((ext === '.mp4' || ext === '.webm') && req.headers.range) {
        const range = req.headers.range;
        const parts = range.replace(/bytes=/, "").split("-");
        const start = parseInt(parts[0], 10);
        const end = parts[1] ? parseInt(parts[1], 10) : fileStat.size - 1;
        const chunksize = (end - start) + 1;
        res.writeHead(206, {
          'Content-Range': `bytes ${start}-${end}/${fileStat.size}`,
          'Accept-Ranges': 'bytes',
          'Content-Length': chunksize,
          'Content-Type': contentType,
          'Cache-Control': 'public, max-age=86400'
        });
        return fs.createReadStream(assetPath, { start, end }).pipe(res);
      }

      const baseEtag = `"${fileStat.size}-${fileStat.mtimeMs.toString(36)}"`;

      const isHashedReactAsset =
        (pathname.startsWith('/admin-react/assets/') || pathname.startsWith('/staff-react/assets/')) &&
        (ext === '.js' || ext === '.css' || ext === '.woff2' || ext === '.woff');
      const cacheControl = (ext === '.html')
        ? 'no-cache, no-store, must-revalidate, max-age=0'
        : isHashedReactAsset
          ? 'public, max-age=31536000, immutable'
          : 'public, max-age=86400, stale-while-revalidate=3600';

      const isCompressibleText = (ext === '.js' || ext === '.css' || ext === '.svg' || ext === '.html') && fileStat.size >= 1024;
      const acceptEnc = String(req.headers['accept-encoding'] || '');
      const encoding = isCompressibleText
        ? (/\bbr\b/i.test(acceptEnc) ? 'br' : (/\bgzip\b/i.test(acceptEnc) ? 'gzip' : null))
        : null;
      const etag = encoding ? `W/"${fileStat.size}-${fileStat.mtimeMs.toString(36)}-${encoding}"` : baseEtag;

      if (req.headers['if-none-match'] === etag || req.headers['if-none-match'] === baseEtag) {
        res.writeHead(304, {
          'ETag': etag,
          'Vary': 'Accept-Encoding',
          'Cache-Control': cacheControl
        });
        return res.end();
      }

      if (encoding === 'br') {
        res.writeHead(200, {
          'Content-Type': contentType,
          'Content-Encoding': 'br',
          'Vary': 'Accept-Encoding',
          'Cache-Control': cacheControl,
          'ETag': etag
        });
        return fs.createReadStream(assetPath)
          .pipe(zlib.createBrotliCompress({ params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4 } }))
          .pipe(res);
      }

      if (encoding === 'gzip') {
        res.writeHead(200, {
          'Content-Type': contentType,
          'Content-Encoding': 'gzip',
          'Vary': 'Accept-Encoding',
          'Cache-Control': cacheControl,
          'ETag': etag
        });
        return fs.createReadStream(assetPath).pipe(zlib.createGzip({ level: 6 })).pipe(res);
      }

      res.writeHead(200, {
        'Content-Type': contentType,
        'Vary': 'Accept-Encoding',
        'Cache-Control': cacheControl,
        'Accept-Ranges': (ext === '.mp4' || ext === '.webm') ? 'bytes' : 'none',
        'Content-Length': fileStat.size,
        'ETag': etag
      });
      return fs.createReadStream(assetPath).pipe(res);
    }
  }

  // Serve static logo
  if (pathname === '/cwp-logo.png' || pathname === '/cwp_logo.jpg' || pathname === '/logo.jpg') {
    const logoPath = pathname === '/cwp-logo.png'
      ? path.join(__dirname, 'cwp-logo.png')
      : path.join(__dirname, 'cwp_logo.jpg');
    if (fs.existsSync(logoPath)) {
      res.writeHead(200, { 'Content-Type': pathname === '/cwp-logo.png' ? 'image/png' : 'image/jpeg' });
      return fs.createReadStream(logoPath).pipe(res);
    }
  }

  // Serve static non-KYC uploads behind authentication + path traversal protection
  if (pathname.startsWith('/uploads/')) {
    const auth = await securityPolicyService.authenticateRequest(
      req,
      { actor: 'admin_or_staff', readOnly: true },
      null,
      { resolveAdminSession, resolveStaffSession }
    );
    if (!auth.ok) {
      res.writeHead(auth.status || 401, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, error: auth.error || 'Unauthorized' }));
    }

    const rawRel = decodeURIComponent(pathname.slice('/uploads/'.length));
    if (!rawRel || rawRel.includes('..') || rawRel.includes('/') || rawRel.includes('\\') || !/^[a-zA-Z0-9._-]+$/.test(rawRel)) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, error: 'Invalid upload path' }));
    }
    if (/(kyc|aadhar|aadhaar|pan|passbook|license)/i.test(rawRel)) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, error: 'Forbidden: KYC assets cannot be served from public uploads' }));
    }

    const uploadsRoot = path.resolve(UPLOADS_DIR);
    const filepath = path.resolve(uploadsRoot, rawRel);
    if (!filepath.startsWith(uploadsRoot + path.sep)) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, error: 'Forbidden path' }));
    }
    if (fs.existsSync(filepath)) {
      const ext = path.extname(filepath).toLowerCase();
      const mimeTypes = {
        '.jpg': 'image/jpeg',
        '.jpeg': 'image/jpeg',
        '.png': 'image/png',
        '.webp': 'image/webp'
      };
      res.writeHead(200, {
        'Content-Type': mimeTypes[ext] || 'application/octet-stream',
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'private, max-age=300'
      });
      return fs.createReadStream(filepath).pipe(res);
    } else {
      res.writeHead(404);
      return res.end('Not found');
    }
  }

  // GET /api/admin-realtime-stream - Server-Sent Events (SSE) for Admin Live Operations & Audit Hub (No URL ?token=)
  if (req.method === 'GET' && pathname === '/api/admin-realtime-stream') {
    const sseAuth = await securityPolicyService.authenticateRequest(
      req,
      { actor: 'admin', readOnly: true },
      null,
      { resolveAdminSession, resolveStaffSession },
      { allowQueryToken: false }
    );
    if (!sseAuth.ok) {
      res.writeHead(sseAuth.status || 401, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, error: sseAuth.error || 'Unauthorized: Admin session required for realtime stream' }));
    }

    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no'
    });
    res.write('retry: 3000\n\n');
    res.write(`data: ${JSON.stringify({ type: 'CONNECTED', message: 'Admin Realtime SSE connection established' })}\n\n`);

    adminRealtimeClients.add(res);

    const heartbeat = setInterval(() => {
      try {
        res.write(`data: ${JSON.stringify({ type: 'PING', time: Date.now() })}\n\n`);
      } catch (err) {
        clearInterval(heartbeat);
        adminRealtimeClients.delete(res);
      }
    }, 20000);

    req.on('close', () => {
      clearInterval(heartbeat);
      adminRealtimeClients.delete(res);
    });
    return;
  }

  // Admin Web Push (Background Phone Notifications & Announcements)
  if (pathname.startsWith('/api/admin-push/')) {
    const pushAuth = await securityPolicyService.authenticateRequest(
      req,
      { actor: 'admin', readOnly: req.method === 'GET' },
      null,
      { resolveAdminSession, resolveStaffSession }
    );
    if (!pushAuth.ok) {
      res.writeHead(pushAuth.status || 401, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, error: pushAuth.error || 'Unauthorized: Admin session required' }));
    }
    const adminSess = pushAuth.adminSess;

    if (req.method === 'GET' && pathname === '/api/admin-push/vapid-public-key') {
      try {
        const publicKey = await adminPushService.getPublicKey();
        const subs = await adminPushService.listActiveSubscriptions();
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: true, publicKey, activeDevices: subs.length }));
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: false, error: err.message }));
      }
    }

    if (req.method === 'POST') {
      if (!securityPolicyService.isStrictJsonContentType(req)) {
        res.writeHead(415, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: false, error: 'Unsupported Media Type: application/json required' }));
      }
      let rawBody = '';
      let pushReceived = 0;
      let pushAborted = false;
      req.on('data', chunk => {
        if (pushAborted) return;
        pushReceived += chunk.length;
        if (pushReceived > 64 * 1024) {
          pushAborted = true;
          req.destroy();
          res.writeHead(413, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, error: 'Payload too large' }));
        }
        rawBody += chunk;
      });
      req.on('end', async () => {
        if (pushAborted) return;
        try {
          const payload = JSON.parse(rawBody || '{}');
          if (pathname === '/api/admin-push/subscribe') {
            await adminPushService.subscribe(payload.subscription, {
              adminUser: adminSess.username || adminSess.role || 'admin',
              deviceLabel: payload.deviceLabel || '',
              userAgent: req.headers['user-agent'] || ''
            });
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true }));
          }
          if (pathname === '/api/admin-push/unsubscribe') {
            await adminPushService.unsubscribe(payload.endpoint);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true }));
          }
          if (pathname === '/api/admin-push/test') {
            const result = await adminPushService.sendPushToAllAdmins('TEST_PUSH', {});
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, result }));
          }
          if (pathname === '/api/admin-push/announce') {
            const title = String(payload.title || 'CWP Announcement').trim();
            const message = String(payload.message || '').trim();
            if (!message) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Announcement message is required' }));
            }
            broadcastAdminRealtimeEvent('ADMIN_ANNOUNCEMENT', {
              title,
              message,
              tab: payload.tab || 'dashboard',
              urgent: Boolean(payload.urgent)
            });
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true }));
          }
          res.writeHead(404, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, error: 'Unknown admin-push endpoint' }));
        } catch (err) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, error: err.message }));
        }
      });
      return;
    }
  }

  // GET /api/staff-ping-stream - SSE stream (Staff cookie, Bearer, Admin cookie/Bearer, or transitional Staff ?token=)
  if (req.method === 'GET' && pathname === '/api/staff-ping-stream') {
    const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const sseAuth = await securityPolicyService.authenticateRequest(
      req,
      { actor: 'admin_or_staff', readOnly: true },
      null,
      { resolveAdminSession, resolveStaffSession },
      { allowQueryToken: true, queryToken: parsedUrl.searchParams.get('token') }
    );
    if (!sseAuth.ok) {
      res.writeHead(sseAuth.status || 401, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, error: sseAuth.error || 'Unauthorized: Staff or Admin session required' }));
    }
    const staffSess = sseAuth.staffSess;
    const adminSess = sseAuth.adminSess;

    const reqStaffId = parsedUrl.searchParams.get('staffId');
    if (staffSess && !adminSess && reqStaffId && reqStaffId !== staffSess.staffId && reqStaffId !== staffSess.staffCode) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, error: 'Forbidden: Cannot listen to pings for another staff member' }));
    }

    const staffId = adminSess ? (reqStaffId || (staffSess && staffSess.staffId)) : (staffSess && staffSess.staffId);
    if (!staffId) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, error: 'staffId is required' }));
    }

    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      'Connection': 'keep-alive'
    });
    res.write('retry: 5000\n\n');
    if (!global.__staffPingSseClients) global.__staffPingSseClients = new Map();
    const sKey = String(staffId);
    if (!global.__staffPingSseClients.has(sKey)) global.__staffPingSseClients.set(sKey, new Set());
    global.__staffPingSseClients.get(sKey).add(res);
    const interval = setInterval(async () => {
      try {
        if (staffId && isNeonConfigured()) {
          const pings = await repos.staffTracking.getPendingPings(staffId);
          if (pings && pings.length > 0) {
            res.write(`data: ${JSON.stringify({ type: 'LOCATION_PING', pings })}\n\n`);
          }
        }
      } catch (err) {}
    }, 3000);
    req.on('close', () => {
      clearInterval(interval);
      const set = global.__staffPingSseClients && global.__staffPingSseClients.get(sKey);
      if (set) {
        set.delete(res);
        if (set.size === 0) global.__staffPingSseClients.delete(sKey);
      }
    });
    return;
  }

  // GET /api/staff - Sanitized (Public list has NO PIN and NO PHONE numbers; Admin gets masked DTO)
  if (req.method === 'GET' && pathname === '/api/staff') {
    const staffListAuth = await securityPolicyService.authenticateRequest(
      req,
      { actor: 'public', readOnly: true, allowOptionalAdmin: true },
      null,
      { resolveAdminSession, resolveStaffSession }
    );
    if (!staffListAuth.ok) {
      res.writeHead(staffListAuth.status || 401, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, error: staffListAuth.error || 'Unauthorized', unauthorized: true }));
    }
    const isAdmin = Boolean(staffListAuth.adminSess);
    if (isNeonConfigured()) {
      try {
        const staffList = await adminService.getStaffList({ isAdmin });
        const sanitized = staffList.map(s =>
          isAdmin ? sanitizeStaffForAdmin(s) : sanitizeStaffForPublic(s)
        );
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify(sanitized));
      } catch (e) {
        console.warn('Neon getStaffList error:', e.message);
      }
    }
    res.writeHead(503, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ success: false, error: 'Database not configured' }));
  }

  // Helper for D-17 RBAC & BU/city scope enforcement on legacy CRM list endpoints
  async function authorizeLegacyCrmRead(authResult) {
    const adminActor = authResult.adminSess || { role: 'superadmin' };
    const scope = (isNeonConfigured() && repos.orgAccess)
      ? await repos.orgAccess.resolveActorScopeFromDb(adminActor)
      : orgScopeService.buildActorScope(adminActor);
    const buFilter = parsedUrl.searchParams.get('businessUnitId') || null;
    const cityFilter = parsedUrl.searchParams.get('cityId') || null;
    orgScopeService.assertPermission(scope, 'crm.customers.read', { businessUnitId: buFilter, cityId: cityFilter });
    return { scope, buFilter, cityFilter };
  }

  function filterLegacyCrmByScope(scope, buFilter, cityFilter, rows) {
    if (!Array.isArray(rows)) return [];
    return rows.filter((rec) => {
      const buId = rec.businessUnitId || rec.business_unit_id || null;
      const cityId = rec.cityId || rec.city_id || null;
      if (buFilter && String(buId) !== String(buFilter)) return false;
      if (cityFilter && String(cityId) !== String(cityFilter)) return false;
      if (!scope || scope.isSuperadmin) return true;
      if (scope.businessUnitIds && scope.businessUnitIds.size > 0 && (!buId || !scope.businessUnitIds.has(String(buId)))) {
        return false;
      }
      if (scope.role === 'city_manager' && (!cityId || !scope.cityIds.has(String(cityId)))) {
        return false;
      }
      return true;
    });
  }

  // GET /api/customers - Return customer records (Strictly Admin-only + D-17 BU/city scoped; fail closed on DB errors)
  if (req.method === 'GET' && pathname === '/api/customers') {
    const custAuth = await securityPolicyService.authenticateRequest(
      req,
      { actor: 'admin', readOnly: true },
      null,
      { resolveAdminSession, resolveStaffSession }
    );
    if (!custAuth.ok) {
      res.writeHead(custAuth.status || 401, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, error: custAuth.error || 'Unauthorized: Admin session required' }));
    }

    let scopeCtx;
    try {
      scopeCtx = await authorizeLegacyCrmRead(custAuth);
    } catch (e) {
      res.writeHead(e.statusCode || 403, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, error: e.message || 'Forbidden', code: e.code || 'FORBIDDEN' }));
    }

    let records = [];
    if (isNeonConfigured()) {
      try {
        records = await adminService.getAllCustomers();
      } catch (e) {
        console.error('Neon getAllCustomers error:', e.message);
        res.writeHead(500, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: false, error: 'Database error loading customer records' }));
      }
    } else {
      res.writeHead(503, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, error: 'Database not configured' }));
    }
    const scopedRecords = filterLegacyCrmByScope(scopeCtx.scope, scopeCtx.buFilter, scopeCtx.cityFilter, records);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ success: true, records: scopedRecords }));
  }

  // GET /api/leads - Return leads records (Strictly Admin-only + D-17 BU/city scoped; fail closed on DB errors)
  if (req.method === 'GET' && pathname === '/api/leads') {
    const leadsAuth = await securityPolicyService.authenticateRequest(
      req,
      { actor: 'admin', readOnly: true },
      null,
      { resolveAdminSession, resolveStaffSession }
    );
    if (!leadsAuth.ok) {
      res.writeHead(leadsAuth.status || 401, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, error: leadsAuth.error || 'Unauthorized: Admin session required' }));
    }

    let scopeCtx;
    try {
      scopeCtx = await authorizeLegacyCrmRead(leadsAuth);
    } catch (e) {
      res.writeHead(e.statusCode || 403, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, error: e.message || 'Forbidden', code: e.code || 'FORBIDDEN' }));
    }

    let leads = [];
    if (isNeonConfigured()) {
      try {
        leads = await adminService.getLeads();
      } catch (e) {
        console.error('Neon getLeads error:', e.message);
        res.writeHead(500, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: false, error: 'Database error loading lead records' }));
      }
    }
    const scopedLeads = filterLegacyCrmByScope(scopeCtx.scope, scopeCtx.buFilter, scopeCtx.cityFilter, leads);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ success: true, leads: scopedLeads }));
  }

  // GET /api/public/homepage-config - Dynamic public rates, offers, coupons & contact info
  if (req.method === 'GET' && pathname === '/api/public/homepage-config') {
    const cfg = await homepageConfigService.getHomepageConfig();
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-cache, no-store, must-revalidate'
    });
    return res.end(JSON.stringify(cfg));
  }

  // PUT / POST /api/admin/homepage-config - Admin update for pricing, offers, coupons
  if ((req.method === 'PUT' || req.method === 'POST') && pathname === '/api/admin/homepage-config') {
    if (!securityPolicyService.isStrictJsonContentType(req)) {
      res.writeHead(415, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, error: 'Unsupported Media Type: application/json required' }));
    }
    const hpAuth = await securityPolicyService.authenticateRequest(
      req,
      { actor: 'admin', readOnly: false },
      null,
      { resolveAdminSession, resolveStaffSession }
    );
    if (!hpAuth.ok) {
      res.writeHead(hpAuth.status || 401, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, error: hpAuth.error || 'Unauthorized: Admin session required', ...(hpAuth.unauthorized ? { unauthorized: true } : {}) }));
    }
    let body = '';
    let received = 0;
    let aborted = false;
    req.on('data', chunk => {
      if (aborted) return;
      received += chunk.length;
      if (received > 1024 * 1024) {
        aborted = true;
        req.resume();
        if (!res.headersSent && !res.writableEnded && !res.destroyed) {
          res.writeHead(413, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: false, error: 'Payload too large' }));
        }
        return;
      }
      body += chunk;
    });
    req.on('end', async () => {
      if (aborted) return;
      try {
        const updates = JSON.parse(body || '{}');
        const updated = await homepageConfigService.updateHomepageConfig(updates);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: true, config: updated }));
      } catch (e) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: false, error: e.message }));
      }
    });
    return;
  }

  // POST /api/leads & /api/public/book - Hardened public service enquiry capture
  // Delegates to the canonical publicEnquiryRouter handler (rate limit, Turnstile,
  // honeypot, strict schema validation, idempotency, non-leaking response).
  if (req.method === 'POST' && (pathname === '/api/leads' || pathname === '/api/public/book')) {
    if (!isNeonConfigured()) {
      res.writeHead(503, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, error: 'Enquiry storage unavailable' }));
    }
    const { handlePublicSubmit } = require('./routes/v1/publicEnquiryRouter');
    await handlePublicSubmit({ req, res, deps: { db } });
    return;
  }

  // POST /api/careers/apply - Public job applicant submission
  if (req.method === 'POST' && pathname === '/api/careers/apply') {
    if (!securityPolicyService.isStrictJsonContentType(req)) {
      res.writeHead(415, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, error: 'Unsupported Media Type: application/json required' }));
    }
    let body = '';
    let received = 0;
    let aborted = false;
    req.on('data', chunk => {
      if (aborted) return;
      received += chunk.length;
      if (received > 15 * 1024 * 1024) {
        aborted = true;
        req.resume();
        if (!res.headersSent && !res.writableEnded && !res.destroyed) {
          res.writeHead(413, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: false, error: 'Payload exceeds 15MB limit' }));
        }
        return;
      }
      body += chunk;
    });
    req.on('end', async () => {
      if (aborted) return;
      try {
        const payload = JSON.parse(body || '{}');
        if (payload && payload.fileData) {
          const resumeCheck = mediaSecurityService.validateUploadPayload(payload.fileData, { allowPdf: true });
          if (!resumeCheck.valid) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: resumeCheck.error }));
          }
        }
        const application = await careerService.submitJobApplication(payload, payload.fileData);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: true, application }));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: false, error: err.message }));
      }
    });
    return;
  }

  // GET /api/admin/staff-kyc/:staffId/:docType - Strictly Admin-only backend KYC stream (Never returns Cloudinary URL)
  const kycRouteMatch = req.method === 'GET' ? pathname.match(/^\/api\/admin\/staff-kyc\/([^/]+)\/([^/]+)$/) : null;
  if (kycRouteMatch) {
    const kycAuth = await securityPolicyService.authenticateRequest(
      req,
      { actor: 'admin', readOnly: true },
      null,
      { resolveAdminSession, resolveStaffSession }
    );
    if (!kycAuth.ok) {
      res.writeHead(kycAuth.status || 401, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, error: kycAuth.error || 'Unauthorized: Admin session required' }));
    }

    const reqStaffRef = decodeURIComponent(kycRouteMatch[1] || '').trim();
    const rawDocType = decodeURIComponent(kycRouteMatch[2] || '').trim();
    const canonicalDocKey = mediaSecurityService.CANONICAL_KYC_DOC_KEY[rawDocType];
    if (!canonicalDocKey) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, error: 'Invalid KYC document type requested' }));
    }
    if (!isCloudinaryConfigured()) {
      res.writeHead(503, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, error: 'Private KYC storage is not configured on the server' }));
    }

    try {
      let staffRow = null;
      if (isNeonConfigured()) {
        staffRow = /^[0-9a-f]{8}-[0-9a-f]{4}/i.test(reqStaffRef)
          ? await repos.staff.findById(reqStaffRef)
          : await repos.staff.findByStaffCode(reqStaffRef);
      }

      if (!staffRow) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: false, error: 'Staff member not found' }));
      }

      const kycScope = orgScopeService.buildActorScope(kycAuth.adminSess || {});
      try {
        orgScopeService.assertPermission(kycScope, 'workforce.staff.kyc.read');
      } catch (permErr) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: false, error: 'Forbidden: workforce.staff.kyc.read permission required' }));
      }
      const role = String((kycAuth.adminSess && (kycAuth.adminSess.adminRole || kycAuth.adminSess.role)) || '').toLowerCase();
      if (isNeonConfigured() && role !== 'superadmin') {
        const buAllowed = await repos.payments.checkAdminBusinessUnitAccess(
          kycAuth.adminSess,
          staffRow.business_unit_id || null
        );
        if (!buAllowed) {
          res.writeHead(403, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, error: 'Forbidden: Business unit access denied for KYC asset' }));
        }
      }

      const docs = staffRow.documents && typeof staffRow.documents === 'object' ? staffRow.documents : {};
      const docMeta = docs.files && typeof docs.files === 'object' ? docs.files[canonicalDocKey] : null;
      if (!docMeta || !docMeta.publicId) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: false, error: 'KYC document not uploaded for this staff member' }));
      }

      const fileStream = await mediaSecurityService.fetchPrivateKycBytes(cloudinary, docMeta);
      const adminActor = (kycAuth.adminSess && (kycAuth.adminSess.adminUsername || kycAuth.adminSess.username || kycAuth.adminSess.adminId)) || 'admin';
      const isDownload = parsedUrl.searchParams.get('download') === '1';
      if (isNeonConfigured() && repos.auditLogs && typeof repos.auditLogs.logChange === 'function') {
        repos.auditLogs.logChange({
          entityType: 'staff_kyc',
          entityId: staffRow.id,
          action: isDownload ? 'kyc_document_downloaded' : 'kyc_document_viewed',
          changedBy: adminActor,
          afterState: { docType: canonicalDocKey }
        }).catch(() => null);
      }

      const ext = (fileStream.mimeType && fileStream.mimeType.split('/')[1]) || 'bin';
      const safeCode = String(staffRow.staff_code || 'staff').replace(/[^a-zA-Z0-9_-]/g, '');
      const disposition = isDownload ? `attachment; filename="${safeCode}-${canonicalDocKey}.${ext}"` : 'inline';
      res.writeHead(200, {
        'Content-Type': fileStream.mimeType,
        'Content-Disposition': disposition,
        'Cache-Control': 'no-store, private',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer'
      });
      return res.end(fileStream.buffer);
    } catch (kycErr) {
      const code = kycErr.statusCode || 500;
      res.writeHead(code, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, error: kycErr.message || 'Unable to load KYC document' }));
    }
  }

  // GET /api/admin/job-applications - Strictly Admin-only view of applicants (No NODE_ENV bypass)
  if (req.method === 'GET' && pathname === '/api/admin/job-applications') {
    const appsAuth = await securityPolicyService.authenticateRequest(
      req,
      { actor: 'admin', readOnly: true },
      null,
      { resolveAdminSession, resolveStaffSession }
    );
    if (!appsAuth.ok) {
      res.writeHead(appsAuth.status || 401, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, error: appsAuth.error || 'Unauthorized: Admin session required' }));
    }
    const apps = await careerService.getJobApplications();
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ success: true, applications: apps }));
  }

  // POST /api/indic/transliterate - Authenticated Admin or Staff transliteration endpoint (with CSRF + 64KB cap)
  if (req.method === 'POST' && pathname === '/api/indic/transliterate') {
    if (!securityPolicyService.isStrictJsonContentType(req)) {
      res.writeHead(415, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, error: 'Unsupported Media Type: application/json required' }));
    }
    const indicAuth = await securityPolicyService.authenticateRequest(
      req,
      { actor: 'admin_or_staff', readOnly: false },
      null,
      { resolveAdminSession, resolveStaffSession }
    );
    if (!indicAuth.ok) {
      res.writeHead(indicAuth.status || 401, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, error: indicAuth.error || 'Unauthorized' }));
    }
    let body = '';
    let received = 0;
    let aborted = false;
    req.on('data', chunk => {
      if (aborted) return;
      received += chunk.length;
      if (received > 64 * 1024) {
        aborted = true;
        req.destroy();
        res.writeHead(413, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: false, error: 'Payload too large (max 64KB)' }));
      }
      body += chunk;
    });
    req.on('end', async () => {
      if (aborted) return;
      try {
        const payload = JSON.parse(body || '{}');
        const text = (payload.text || '').trim();
        const type = payload.type || 'general';
        let result = '';
        if (type === 'name') {
          result = await indicService.transliterateName(text);
        } else if (type === 'address') {
          result = await indicService.transliterateAddress(text);
        } else {
          result = await indicService.fetchGoogleIndic(text);
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: true, text, transliterated: result }));
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: false, error: err.message }));
      }
    });
    return;
  }

  // POST /api/indic/transliterate-customer - Authenticated Admin or Staff batch transliteration endpoint
  if (req.method === 'POST' && pathname === '/api/indic/transliterate-customer') {
    if (!securityPolicyService.isStrictJsonContentType(req)) {
      res.writeHead(415, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, error: 'Unsupported Media Type: application/json required' }));
    }
    const indicAuth = await securityPolicyService.authenticateRequest(
      req,
      { actor: 'admin_or_staff', readOnly: false },
      null,
      { resolveAdminSession, resolveStaffSession }
    );
    if (!indicAuth.ok) {
      res.writeHead(indicAuth.status || 401, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, error: indicAuth.error || 'Unauthorized' }));
    }
    let body = '';
    let received = 0;
    let aborted = false;
    req.on('data', chunk => {
      if (aborted) return;
      received += chunk.length;
      if (received > 64 * 1024) {
        aborted = true;
        req.destroy();
        res.writeHead(413, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: false, error: 'Payload too large (max 64KB)' }));
      }
      body += chunk;
    });
    req.on('end', async () => {
      if (aborted) return;
      try {
        const payload = JSON.parse(body || '{}');
        const result = await indicService.transliterateCustomer(payload);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: true, ...result }));
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: false, error: err.message }));
      }
    });
    return;
  }

  // GET /api/staff-data - Requires valid Staff Session or Admin Session (Query token rejected!)
  if (req.method === 'GET' && pathname === '/api/staff-data') {
    const staffDataAuth = await securityPolicyService.authenticateRequest(
      req,
      { actor: 'admin_or_staff', readOnly: true },
      null,
      { resolveAdminSession, resolveStaffSession },
      { allowQueryToken: false }
    );
    if (!staffDataAuth.ok) {
      res.writeHead(staffDataAuth.status || 401, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({
        success: false,
        error: staffDataAuth.error || 'Unauthorized: Valid staff or admin session required to view staff customer data',
        ...(staffDataAuth.unauthorized ? { unauthorized: true } : {}),
        ...(staffDataAuth.inactive ? { inactive: true } : {})
      }));
    }
    const staffSess = staffDataAuth.staffSess;
    const adminSess = staffDataAuth.adminSess;

    const requestedStaffId = (parsedUrl.searchParams.get('staffId') || '').toUpperCase();
    let targetStaffId = '';

    if (staffSess && !adminSess) {
      // Discard browser-supplied staffId, use verified session identity to prevent cross-staff access
      const staffCode = (staffSess.staffCode || staffSess.staffId || '').toUpperCase();
      const staffUuid = (staffSess.staffId || '').toUpperCase();
      if (requestedStaffId && requestedStaffId !== staffCode && requestedStaffId !== staffUuid) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({
          success: false,
          error: 'Forbidden: Cross-staff data access denied',
          forbidden: true
        }));
      }
      targetStaffId = staffSess.staffCode || staffSess.staffId;
    } else if (adminSess) {
      // Admin previewing staff data
      targetStaffId = requestedStaffId || 'STF01';
    }

    try {
      if (isNeonConfigured()) {
        const staffData = await staffPortalService.getStaffData(targetStaffId);
        const currentVersion = staffData.version || computeStaffDataVersion(staffData);
        staffData.version = currentVersion;

        const clientVersion = (parsedUrl.searchParams.get('version') || (req.headers['if-none-match'] || '').replace(/^"|"$/g, '')).trim();

        if (clientVersion && clientVersion === currentVersion) {
          res.writeHead(200, {
            'Content-Type': 'application/json',
            'ETag': `"${currentVersion}"`
          });
          return res.end(JSON.stringify({
            unchanged: true,
            version: currentVersion,
            staffId: targetStaffId,
            staffName: staffData.staffName,
            totalCount: staffData.totalCount,
            dataSource: staffData.dataSource || 'neon_postgresql',
            isLive: staffData.isLive !== false,
            lastSync: staffData.lastSync
          }));
        }

        staffData.unchanged = false;
        res.writeHead(200, {
          'Content-Type': 'application/json',
          'ETag': `"${currentVersion}"`
        });
        return res.end(JSON.stringify(staffData));
      }

      const fetchResult = await fetchAllLiveCustomers();
      const staffData = formatStaffDataResponse(targetStaffId, fetchResult);
      const currentVersion = staffData.version || computeStaffDataVersion(staffData);
      staffData.version = currentVersion;

      const clientVersion = (parsedUrl.searchParams.get('version') || (req.headers['if-none-match'] || '').replace(/^"|"$/g, '')).trim();

      if (clientVersion && clientVersion === currentVersion) {
        res.writeHead(200, {
          'Content-Type': 'application/json',
          'ETag': `"${currentVersion}"`
        });
        return res.end(JSON.stringify({
          unchanged: true,
          version: currentVersion,
          staffId: targetStaffId,
          staffName: staffData.staffName,
          totalCount: staffData.totalCount,
          dataSource: staffData.dataSource || 'neon_postgresql',
          isLive: staffData.isLive !== false,
          lastSync: staffData.lastSync
        }));
      }

      staffData.unchanged = false;
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'ETag': `"${currentVersion}"`
      });
      return res.end(JSON.stringify(staffData));
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: err.message, staffId: targetStaffId }));
    }
  }

  // =========================================================================
  // SEE-01 REST API ROUTER (/api/see/*) - Removed in BRD v1.0
  // =========================================================================
  if (pathname.startsWith('/api/see/')) {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Endpoint Not Found', code: 'FEATURE_REMOVED' }));
  }

  // =========================================================================
  // MODULAR /api/v1/* ROUTER (Phase 2 — Package A)
  // =========================================================================
  if (pathname === '/.well-known/oauth-protected-resource' || pathname === '/.well-known/oauth-protected-resource/api/v1/ai-gateway/mcp') {
    return require('./services/aiOAuthDiscovery').handleDiscovery(req, res);
  }
  if (pathname === '/.well-known/oauth-authorization-server') {
    return require('./services/aiOAuthDiscovery').handleAuthorizationServerMetadata(req, res);
  }
  if (pathname.startsWith('/api/v1/ai-oauth/')) {
    return require('./routes/v1/aiOAuthRouter').handleOAuthRoute(req, res, parsedUrl, {
      db: require('./db'),
      resolveAdminSession,
      resolveStaffSession,
      repos
    });
  }
  if (pathname === '/api/v1/ai-gateway/read') {
    return require('./routes/v1/aiExternalRead').handleExternalRead(req,res,require('./db'));
  }
  if (pathname.startsWith('/api/v1/')) {
    const isPreAuthV1 = pathname === '/api/v1/auth/admin/captcha' ||
      pathname === '/api/v1/auth/admin/login' ||
      pathname === '/api/v1/auth/admin/mfa/verify' ||
      pathname === '/api/v1/auth/admin/passkeys/login/options' ||
      pathname === '/api/v1/auth/admin/passkeys/login/verify' ||
      pathname === '/api/v1/auth/admin/lockdown/recover' ||
      pathname === '/api/v1/auth/staff/login' ||
      pathname === '/api/v1/branding/public' ||
      pathname === '/api/v1/public-enquiry/config' ||
      pathname === '/api/v1/public-enquiry/cities' ||
      pathname === '/api/v1/public-enquiry/localities' ||
      pathname === '/api/v1/public-enquiry/geocode' ||
      pathname === '/api/v1/public-enquiry/reverse-geocode' ||
      pathname === '/api/v1/public-enquiry/submit' ||
      pathname === '/api/v1/public-enquiry/whatsapp-click' ||
      pathname.startsWith('/api/v1/communications/webhooks/') ||
      pathname === '/api/v1/communications/otp/request' ||
      pathname === '/api/v1/communications/otp/verify' ||
      pathname === '/api/v1/communications/otp/resend';
    const isLogoutV1 = pathname === '/api/v1/auth/admin/logout' ||
      pathname === '/api/v1/auth/staff/logout';
    // Enforce no-store on all /api/v1/* protected endpoints
    if (!pathname.startsWith('/api/v1/branding/public')) {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      res.setHeader('Pragma', 'no-cache');
    }
    const handledV1 = await handleApiV1Request(req, res, parsedUrl, {
      resolveAuthContext: async (request) => {
        if (isPreAuthV1) {
          return null;
        }
        const isBackgroundPoll =
          String(request.headers?.['x-cwp-background-poll'] || '').trim() === '1' ||
          String(request.headers?.['x-cwp-background-poll'] || '').trim().toLowerCase() === 'true' ||
          pathname === '/api/v1/auth/session' ||
          pathname.startsWith('/api/v1/notifications/');
        const scopedResolveAdmin = (tok) => resolveAdminSession(tok, { skipIdleTouch: isBackgroundPoll });
        const isReadOnly = request.method === 'GET' || request.method === 'HEAD' || request.method === 'OPTIONS';
        const requestedActorHint = pathname === '/api/v1/auth/session'
          ? String(parsedUrl?.searchParams?.get('actor') || '').trim().toLowerCase()
          : '';
        const isStaffSessionProbe = pathname === '/api/v1/auth/session' && requestedActorHint === 'staff';
        const isStaffSelfRoute = pathname.startsWith('/api/v1/workforce/me') || pathname === '/api/v1/auth/staff/logout';
        const hasBearerHeader = /^Bearer\s+/i.test(String(request.headers?.authorization || '').trim());
        let auth = (isStaffSelfRoute || isStaffSessionProbe)
          ? await securityPolicyService.authenticateRequest(
              request,
              { actor: 'staff', readOnly: isReadOnly },
              null,
              { resolveAdminSession: scopedResolveAdmin, resolveStaffSession }
            )
          : null;
        if (!isStaffSessionProbe && (!auth || (!auth.ok && auth.status === 401 && !auth.inactive && !hasBearerHeader))) {
          auth = await securityPolicyService.authenticateRequest(
            request,
            { actor: isStaffSelfRoute ? 'admin' : 'admin_or_staff', readOnly: isReadOnly },
            null,
            { resolveAdminSession: scopedResolveAdmin, resolveStaffSession }
          );
        }
        if (!auth.ok) {
          if (isLogoutV1) {
            return null;
          }
          const err = new Error(auth.error || 'Unauthorized');
          err.statusCode = auth.status || 401;
          err.code = auth.code || (auth.status === 403 ? 'FORBIDDEN' : auth.status === 503 ? 'SERVICE_UNAVAILABLE' : 'UNAUTHORIZED');
          if (auth.inactive) {
            err.details = { ...(err.details || {}), inactive: true };
          }
          throw err;
        }
        const actor = auth.adminSess || auth.staffSess;
        const scope = (isNeonConfigured() && auth.actor === 'admin' && repos.orgAccess)
          ? await repos.orgAccess.resolveActorScopeFromDb(actor)
          : null;
        return {
          actorType: auth.actor,
          actor,
          token: auth.token || '',
          scope,
          usedCookieAuth: auth.authMethod === 'cookie' || auth.transport === 'cookie'
        };
      },
      deps: {
        invalidateLiveCustomersCache
      }
    });
    if (handledV1) return;
  }

  // =========================================================================
  // MAIN HTTP ROUTES (Careers, Canonical Admin/Staff React Portals, Public Homepage)
  // =========================================================================
  if (pathname.startsWith('/api/')) {
    if (!res.headersSent && !res.writableEnded && !res.destroyed) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'Endpoint Not Found', pathname }));
    }
    return;
  }

  const normPath = parsedUrl.pathname.toLowerCase().replace(/\/+$/, '');
  const isLegacyAdminV2Route = normPath === '/admin-v2' || normPath.startsWith('/admin-v2/') || normPath === '/admin/v2' || normPath.startsWith('/admin/v2/');
  const isReactAdminRoute = normPath === '/admin/react' || normPath.startsWith('/admin/react/');
  const isReactStaffRoute = normPath === '/staff/react' || normPath.startsWith('/staff/react/');
  const isStaffRoute = (normPath === '/staff' || normPath.startsWith('/staff/')) && !isReactStaffRoute;
  const isAdminRoute = (normPath === '/admin' || normPath.startsWith('/admin/')) && !isLegacyAdminV2Route && !isReactAdminRoute;
  const rawStaffParam = parsedUrl.searchParams.get('staff') || parsedUrl.searchParams.get('id') || '';
  const staffParam = /^[a-zA-Z0-9_-]{1,64}$/.test(rawStaffParam) ? rawStaffParam : '';
  const adminParam = parsedUrl.searchParams.get('admin');

  // 1. Careers / Recruitment Page Route (/careers, /career, /jobs, /job)
  if (normPath === '/careers' || normPath === '/career' || normPath === '/jobs' || normPath === '/job') {
    const careersPath = path.join(__dirname, 'public', 'careers.html');
    if (fs.existsSync(careersPath)) {
      let content = fs.readFileSync(careersPath, 'utf8');
      const config = await homepageConfigService.getHomepageConfig();
      const seoHead = seoConfig.getCareersSeoHead(config);
      content = content.replace('<!-- CAREERS_SEO_HEAD_PLACEHOLDER -->', seoHead);
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'public, max-age=300'
      });
      return res.end(content);
    }
  }

  // 1b. Canonical Admin Redirects: Redirect legacy /admin-v2, /admin-v2/*, /admin/v2/*, and ?admin=... to /admin
  if (isLegacyAdminV2Route || adminParam !== null) {
    const redirectParams = new URLSearchParams(parsedUrl.searchParams || '');
    redirectParams.delete('admin');
    const qs = redirectParams.toString();
    const targetBase = '/admin';
    const targetUrl = qs ? `${targetBase}?${qs}` : targetBase;
    res.writeHead(302, {
      'Location': targetUrl,
      'Cache-Control': 'no-cache, no-store, must-revalidate, max-age=0'
    });
    return res.end();
  }

  // 1b-react-admin. Compatibility Redirect (/admin/react and /admin/react/* -> /admin and /admin/*)
  if (isReactAdminRoute) {
    const suffix = (parsedUrl.pathname || '').replace(/^\/admin\/react(?=\/|$)/i, '').replace(/\/+$/, '');
    const qs = (parsedUrl.searchParams || '').toString();
    const targetUrl = `/admin${suffix || ''}${qs ? `?${qs}` : ''}`;
    res.writeHead(302, {
      'Location': targetUrl,
      'Cache-Control': 'no-cache, no-store, must-revalidate, max-age=0'
    });
    return res.end();
  }

  // 1b-react-staff. Compatibility Redirect (/staff/react and /staff/react/* -> /staff and /staff/*; ?staff= -> /staff)
  if (isReactStaffRoute || (normPath === '' && staffParam)) {
    const suffix = isReactStaffRoute
      ? (parsedUrl.pathname || '').replace(/^\/staff\/react(?=\/|$)/i, '').replace(/\/+$/, '')
      : '';
    const qs = (parsedUrl.searchParams || '').toString();
    const targetUrl = `/staff${suffix || ''}${qs ? `?${qs}` : ''}`;
    res.writeHead(302, {
      'Location': targetUrl,
      'Cache-Control': 'no-cache, no-store, must-revalidate, max-age=0'
    });
    return res.end();
  }

  // 1c. Canonical Admin Portal Route (/admin and /admin/* -> React Admin V2)
  if (isAdminRoute) {
    const reactAdminPath = path.join(__dirname, 'public', 'admin-react', 'index.html');
    if (fs.existsSync(reactAdminPath)) {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-cache, no-store, must-revalidate, max-age=0',
        'Pragma': 'no-cache',
        'Expires': '0'
      });
      return fs.createReadStream(reactAdminPath).pipe(res);
    }
  }

  // 1d. Canonical Staff PWA Portal Route (/staff and /staff/* -> React Staff PWA)
  if (isStaffRoute) {
    const reactStaffPath = path.join(__dirname, 'public', 'staff-react', 'index.html');
    if (fs.existsSync(reactStaffPath)) {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-cache, no-store, must-revalidate, max-age=0',
        'Pragma': 'no-cache',
        'Expires': '0'
      });
      return fs.createReadStream(reactStaffPath).pipe(res);
    }
  }

  // 2a. Standalone Public Service Enquiry Page (/book, /lead)
  const isInternalPortal = isStaffRoute || isReactStaffRoute || staffParam || isAdminRoute || isReactAdminRoute;
  const isDirectLeadRoute = normPath === '/book' || normPath === '/lead';
  if (!isInternalPortal && isDirectLeadRoute) {
    const bookPath = path.join(__dirname, 'public', 'book.html');
    if (fs.existsSync(bookPath)) {
      let content = fs.readFileSync(bookPath, 'utf8');
      const config = await homepageConfigService.getHomepageConfig();
      const seoHead = typeof seoConfig.getBookSeoHead === 'function'
        ? seoConfig.getBookSeoHead(config)
        : seoConfig.getHomepageSeoHead(config);
      content = content.replace('<!-- SEO_HEAD_PLACEHOLDER -->', seoHead);
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-cache, must-revalidate',
        'X-Frame-Options': 'DENY',
        'Referrer-Policy': 'strict-origin-when-cross-origin'
      });
      return res.end(content);
    }
  }

  // 2b. Customer Homepage (/, /home)
  if (!isInternalPortal && (normPath === '' || normPath === '/home')) {
    const homePath = path.join(__dirname, 'public', 'home.html');
    if (fs.existsSync(homePath)) {
      let content = fs.readFileSync(homePath, 'utf8');
      const config = await homepageConfigService.getHomepageConfig();
      const seoHead = seoConfig.getHomepageSeoHead(config);
      content = content.replace('<!-- SEO_HEAD_PLACEHOLDER -->', seoHead);
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'public, max-age=300'
      });
      return res.end(content);
    }
  }

  // 3. Unknown routes return explicit 404 (Legacy Admin V2 & Index.html retired from public routing)
  res.writeHead(404, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-cache, no-store, must-revalidate, max-age=0'
  });
  return res.end('<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>404 — Page Not Found | CWP Detailers</title><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="font-family:system-ui,sans-serif;background:#F5F7FB;color:#0E141B;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:24px"><main style="max-width:460px;background:#fff;border:1px solid #e2e8f0;border-radius:16px;padding:28px;text-align:center"><h1 style="margin:0 0 8px;font-size:20px">404 — Page Not Found</h1><p style="margin:0 0 20px;color:#475569;font-size:14px">The requested page does not exist on CWP Detailers.</p><div style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap"><a href="/" style="padding:10px 16px;border-radius:10px;background:#0E141B;color:#fff;text-decoration:none;font-size:13px;font-weight:600">Home</a><a href="/admin" style="padding:10px 16px;border-radius:10px;border:1px solid #cbd5e1;color:#0E141B;text-decoration:none;font-size:13px;font-weight:600">Admin Portal</a><a href="/staff" style="padding:10px 16px;border-radius:10px;border:1px solid #cbd5e1;color:#0E141B;text-decoration:none;font-size:13px;font-weight:600">Staff PWA</a></div></main></body></html>');
  } catch (err) {
    const safePath = (req && req.url ? req.url.split('?')[0] : '/');
    console.error(`[Server] Unhandled request error (${req && req.method ? req.method : 'UNKNOWN'} ${safePath}):`, err && err.message ? err.message : err);
    if (!res.headersSent && !res.writableEnded && !res.destroyed) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: false, error: 'Internal Server Error' }));
    } else if (!res.writableEnded && !res.destroyed) {
      try { res.end(); } catch (_) {}
    }
  }
}

if (require.main === module) {
  const runtimeTimers = new Set();
  let shutdownInProgress = false;
  let attReminderSubsystem = null;

  function elapsedMsSince(startNs) {
    const diff = process.hrtime.bigint() - startNs;
    return diff > 0n ? Number(diff / 1000000n) : 0;
  }

  process.on('uncaughtException', (err) => {
    logger.error('server_uncaught_exception', { error: err && err.stack ? err.stack : String(err) });
  });

  process.on('unhandledRejection', (reason) => {
    logger.error('server_unhandled_rejection', { reason: reason && reason.message ? reason.message : String(reason) });
  });

  // Graceful Shutdown for Cloud Containers (Railway / Docker SIGTERM / SIGINT)
  const handleShutdown = async (signal) => {
    if (shutdownInProgress) return;
    shutdownInProgress = true;
    lifecycle.state = 'shutting_down';
    logger.info('server_shutdown_initiated', { signal });

    for (const timer of runtimeTimers) {
      clearInterval(timer);
    }
    runtimeTimers.clear();

    if (attReminderSubsystem && attReminderSubsystem.scheduler && typeof attReminderSubsystem.scheduler.stop === 'function') {
      try {
        attReminderSubsystem.scheduler.stop();
      } catch (_) {}
    }

    try {
      await dccSchedulerService.stopSchedulers({ timeoutMs: 5000 });
    } catch (e) {
      logger.warn('scheduler_stop_warning', { error: e && e.message });
    }

    try {
      const rtSvc = require('./services/realtimeEventService');
      if (rtSvc && typeof rtSvc.closeAllClients === 'function') {
        const closedSse = rtSvc.closeAllClients();
        if (closedSse > 0) logger.info('sse_clients_closed', { signal, count: closedSse });
      }
    } catch (_) {}

    const forceTimer = setTimeout(() => {
      logger.error('server_shutdown_timeout', { signal });
      process.exit(1);
    }, 10000);
    if (typeof forceTimer.unref === 'function') forceTimer.unref();

    server.close(async () => {
      clearTimeout(forceTimer);
      logger.info('server_http_closed', { signal });
      if (isNeonConfigured()) {
        try {
          await db.close();
          logger.info('database_pool_closed', { signal });
        } catch (e) {
          logger.error('database_pool_close_error', { error: e && e.message });
        }
      }
      process.exit(0);
    });
  };

  process.on('SIGTERM', () => handleShutdown('SIGTERM'));
  process.on('SIGINT', () => handleShutdown('SIGINT'));

  const startServer = async () => {
    const tEnvStart = process.hrtime.bigint();
    const dbConfig = db.resolveDatabaseConfig();
    const startupSummary = startupSafety.getStartupSummary({
      port: PORT,
      domain: DOMAIN,
      env: process.env,
      dbConfig
    });
    const configValidation = startupSafety.validateStartupConfig(process.env);
    const mediaStatus = getMediaStorageStatus(process.env);
    const schedulerCfg = dccSchedulerService.getSchedulerConfig(process.env);
    lifecycle.timings.envValidationMs = elapsedMsSince(tEnvStart);

    for (const w of configValidation.warnings) {
      console.warn(`[WARN] [Config] ${w}`);
    }
    if (!configValidation.ok) {
      for (const errMsg of configValidation.errors) {
        console.error(`[ERROR] [Config] ${errMsg}`);
      }
    }

    const tDbStart = process.hrtime.bigint();
    let dbReadiness = {
      healthy: false,
      schemaReady: false,
      schemaState: isNeonConfigured() ? 'unknown_status' : 'db_unavailable',
      appliedMigrationCount: 0,
      expectedMigrationCount: 0,
      pendingMigrationCount: 0,
      checksumErrorCount: 0,
      missingTableCount: 0,
      missingColumnCount: 0
    };
    let staleRecovery = { recoveredCount: 0 };

    if (isNeonConfigured()) {
      const policy = startupSummary.migrationPolicy;
      if (!policy.allowed) {
        if (policy.mode === 'BLOCKED_PRODUCTION_TARGET') {
          console.warn(`[WARN] [Bootstrap] SAFETY BLOCK: ${policy.reason}`);
        } else {
          console.log(`[SKIPPED] [Bootstrap] Auto-migration skipped (${policy.mode}).`);
        }
      } else {
        try {
          if (policy.warn) {
            console.warn(`[WARN] [Bootstrap] ${policy.warn}`);
          }
          const migrate = require('./migrations/migrate');
          console.log('[INFO] [Bootstrap] Verifying database schema & migrations...');
          await migrate.runMigration({ source: 'server_startup' });
        } catch (migErr) {
          console.warn('[WARN] [Bootstrap] Auto-migration check:', migErr.message);
        }
      }

      try {
        dbReadiness = await db.readinessCheck();
      } catch (readinessErr) {
        logger.warn('startup_db_readiness_failed', { error: readinessErr && readinessErr.message });
      }
      lifecycle.lastSchemaCheck = dbReadiness;

      if (dbReadiness.healthy && dbReadiness.schemaReady && schedulerCfg.schedulerEnabled) {
        try {
          staleRecovery = await repos.jobExecutionLogs.recoverStaleRunningJobs({ maxAgeMinutes: 30 });
          if (staleRecovery.recoveredCount > 0) {
            logger.warn('stale_running_jobs_recovered', { recoveredCount: staleRecovery.recoveredCount });
          }
        } catch (recErr) {
          logger.warn('stale_job_recovery_skipped', { error: recErr && recErr.message });
        }
      }
    }
    lifecycle.timings.dbReadinessMs = elapsedMsSince(tDbStart);

    server.on('error', (err) => {
      lifecycle.state = 'failed';
      if (err.code === 'EADDRINUSE') {
        console.error(`\nâŒ [PORT CONFLICT] Port ${PORT} is already in use by another process!`);
        console.error(`ðŸ‘‰ An existing instance of the CWP server or another application is occupying port ${PORT}.`);
        if (process.platform === 'win32') {
          console.error(`ðŸ‘‰ To free port ${PORT} in PowerShell, run:`);
          console.error(`   Stop-Process -Id (Get-NetTCPConnection -LocalPort ${PORT}).OwningProcess -Force\n`);
        } else {
          console.error(`ðŸ‘‰ To free port ${PORT} in terminal, run:`);
          console.error(`   fuser -k ${PORT}/tcp  # or: npx kill-port ${PORT}\n`);
        }
        process.exit(1);
      } else {
        console.error('[Server] Fatal server error:', err);
        process.exit(1);
      }
    });

    const tListenStart = process.hrtime.bigint();
    server.listen(PORT, HOST, () => {
      lifecycle.timings.httpListenMs = elapsedMsSince(tListenStart);
      lifecycle.state = 'listening';

      const tSchedStart = process.hrtime.bigint();
      const schedulerStart = dccSchedulerService.startSchedulers({
        env: process.env,
        jobRunnerService
      });

      // ── Communication Center Worker & Receipt Monitor (disabled unless COMM_ENGINE_ENABLED & COMM_WORKER_ENABLED) ──
      let commStatus = { enabled: false, reason: 'disabled_by_env' };
      try {
        const commEnvConfig = require('./lib/commEnvConfig');
        const commCfg = commEnvConfig.readCommEnvConfig(process.env);
        const commValidation = commEnvConfig.validateCommEnvironment(process.env);
        for (const w of commValidation.warnings) {
          console.warn(`[WARN] [CommEnv] ${w}`);
        }
        if (!commValidation.ok) {
          for (const e of commValidation.errors) {
            console.error(`[ERROR] [CommEnv] ${e}`);
          }
        }
        if (commCfg.core.engineEnabled && commCfg.core.workerEnabled && isNeonConfigured()) {
          const commWorker = require('./services/communications/communicationWorkerService');
          const runCommWorkerCycle = async () => {
            try {
              await commWorker.runWorkerCycle({
                concurrency: commCfg.core.workerConcurrency,
                leaseSeconds: commCfg.core.workerLeaseSeconds
              });
            } catch (err) {
              logger.error('comm_worker_cycle_error', { error: err && err.message });
            }
          };
          const runCommReceiptSweep = async () => {
            try {
              await commWorker.runReceiptWaitSweep();
            } catch (err) {
              logger.error('comm_receipt_sweep_error', { error: err && err.message });
            }
          };
          const workerTimer = setInterval(runCommWorkerCycle, commCfg.core.workerPollIntervalMs);
          const sweepTimer = setInterval(runCommReceiptSweep, commCfg.security.reconciliationIntervalMs);
          if (typeof workerTimer.unref === 'function') workerTimer.unref();
          if (typeof sweepTimer.unref === 'function') sweepTimer.unref();
          runtimeTimers.add(workerTimer);
          runtimeTimers.add(sweepTimer);
          commStatus = {
            enabled: true,
            pollIntervalMs: commCfg.core.workerPollIntervalMs,
            mockMode: commCfg.core.mockMode
          };
        } else if (!isNeonConfigured()) {
          commStatus = { enabled: false, reason: 'no_database' };
        }
      } catch (commErr) {
        commStatus = { enabled: false, reason: commErr.message };
      }

      // ── Smart Attendance Reminder Scheduler (opt-in only; durable DB schema pending owner authorization) ──
      if (process.env.ATTENDANCE_REMINDER_SCHEDULER_ENABLED === 'true' && isNeonConfigured()) {
        try {
          const { getDefaultAttendanceReminderSubsystem } = require('./services/attendanceReminder');
          attReminderSubsystem = getDefaultAttendanceReminderSubsystem();
          attReminderSubsystem.scheduler.start();
        } catch (remErr) {
          logger.warn('attendance_reminder_start_skipped', { error: remErr && remErr.message });
        }
      }

      // ── Durable AI Owner Approval Push Dispatch Worker (disabled by default) ──
      if (process.env.AI_OWNER_PUSH_APPROVAL_ENABLED === 'true' && isNeonConfigured() && process.env.NODE_ENV !== 'test') {
        try {
          const aiOwnerPushService = require('./services/aiOwnerPushService');
          const pushWorker = aiOwnerPushService.startPushWorker(db, {
            pollIntervalMs: Number(process.env.AI_OWNER_PUSH_POLL_MS) || 5000,
            env: process.env,
            logger
          });
          if (pushWorker.started && pushWorker.timer) {
            runtimeTimers.add(pushWorker.timer);
          }
        } catch (pushErr) {
          logger.warn('ai_owner_push_worker_start_skipped', { error: pushErr && pushErr.message });
        }
      }

      lifecycle.timings.schedulerInitMs = elapsedMsSince(tSchedStart);
      lifecycle.timings.totalStartupMs = elapsedMsSince(lifecycle.startedAtNs);

      const coreDbReady = isNeonConfigured() && dbReadiness.healthy && dbReadiness.schemaReady;
      const hasOptionalDegradation =
        dbReadiness.schemaState === 'pending_optional_migrations' ||
        mediaStatus.state === 'optional_not_configured' ||
        mediaStatus.state === 'missing_required';
      if (!configValidation.ok || !coreDbReady) {
        lifecycle.state = 'not_ready';
      } else if (hasOptionalDegradation) {
        lifecycle.state = 'degraded';
      } else {
        lifecycle.state = 'ready';
      }

      const logFormat = logger.resolveLogFormat(process.env);
      const publicOrigin = resolvePublicOriginUrl();
      const bindDisplay = `http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT} (${HOST}:${PORT})`;

      if (logFormat === 'json') {
        logger.info('server_started', {
          lifecycleState: lifecycle.state,
          runtimeEnv: startupSummary.runtimeEnv,
          hostingEnv: startupSummary.hostingEnv,
          bind: `${HOST}:${PORT}`,
          endpoint: publicOrigin,
          database: {
            configured: isNeonConfigured(),
            provider: startupSummary.dbTarget.provider,
            classification: startupSummary.dbTarget.classification,
            healthy: dbReadiness.healthy,
            schemaReady: dbReadiness.schemaReady,
            schemaState: dbReadiness.schemaState,
            appliedMigrations: dbReadiness.appliedMigrationCount,
            expectedMigrations: dbReadiness.expectedMigrationCount,
            pendingMigrations: dbReadiness.pendingMigrationCount
          },
          migrationPolicy: startupSummary.migrationStatusLabel,
          mediaStorage: {
            provider: mediaStatus.provider,
            state: mediaStatus.state,
            fallbackMode: mediaStatus.fallbackMode
          },
          adminConfigured: hasAdminPasswordConfigured(),
          schedulers: {
            enabled: schedulerStart.started,
            startupCatchup: schedulerCfg.startupCatchupEnabled,
            autoVerify: schedulerCfg.autoVerifyEnabled,
            staleRecovered: staleRecovery.recoveredCount
          },
          commWorker: commStatus,
          timings: lifecycle.timings
        });
      } else {
        const adminConfigured = hasAdminPasswordConfigured();
        const dbTag = !isNeonConfigured()
          ? '[WARN]'
          : (dbReadiness.healthy ? '[OK]' : '[ERROR]');
        const schemaTag = !isNeonConfigured()
          ? '[SKIPPED]'
          : dbReadiness.schemaState === 'compatible'
            ? '[OK]'
            : dbReadiness.schemaState === 'pending_optional_migrations'
              ? '[DEGRADED]'
              : '[ERROR]';
        const migTag = startupSummary.migrationPolicy.mode === 'BLOCKED_PRODUCTION_TARGET' || startupSummary.migrationPolicy.mode === 'BLOCKED_UNKNOWN_DATABASE_TARGET'
          ? '[WARN]'
          : (startupSummary.migrationPolicy.allowed ? '[OK]' : '[DISABLED]');
        const mediaTag = mediaStatus.state === 'configured'
          ? '[OK]'
          : mediaStatus.state === 'missing_required'
            ? '[ERROR]'
            : '[INFO]';
        const mediaDesc = mediaStatus.state === 'configured'
          ? 'Configured (Cloudinary CDN)'
          : mediaStatus.state === 'missing_required'
            ? 'Missing required credentials (fail-closed)'
            : 'Not configured (using local uploads/ fallback in dev)';
        const adminTag = adminConfigured ? '[OK]' : (isProductionOrRailway ? '[ERROR]' : '[WARN]');
        const schedTag = schedulerStart.started ? '[OK]' : '[DISABLED]';
        const commTag = commStatus.enabled ? '[OK]' : '[DISABLED]';
        const stateTag = lifecycle.state === 'ready' ? '[OK]' : lifecycle.state === 'degraded' ? '[DEGRADED]' : '[WARN]';

        console.log('===============================================================');
        console.log('CWP Detailers & Motors — Application Startup Report');
        console.log('===============================================================');
        console.log(`[INFO] Environment      : ${startupSummary.runtimeEnv} (${startupSummary.hostingEnv})`);
        console.log(`[OK]   HTTP Listener    : ${bindDisplay}`);
        if (isProductionOrRailway) {
          console.log(`[OK]   Public Domain    : ${publicOrigin}`);
        } else {
          console.log(`[INFO] Local Endpoint   : ${publicOrigin} (prod domain fallback isolated)`);
        }
        console.log(`${dbTag}   Database         : ${startupSummary.dbTarget.databaseName} (${startupSummary.dbTarget.provider} | ${startupSummary.dbTarget.classification} | ${startupSummary.dbTarget.sanitizedHost})`);
        console.log(`${schemaTag} Schema Readiness : ${dbReadiness.schemaState} (applied=${dbReadiness.appliedMigrationCount}/${dbReadiness.expectedMigrationCount}, pending=${dbReadiness.pendingMigrationCount}, missingTables=${dbReadiness.missingTableCount})`);
        console.log(`${migTag} Migration Policy : ${startupSummary.migrationStatusLabel}`);
        console.log(`${mediaTag} Media Storage    : ${mediaDesc}`);
        console.log(`${adminTag}   Admin Auth       : ${adminConfigured ? 'Configured' : 'NOT CONFIGURED (set ADMIN_PASSWORD)'}`);
        console.log(`${schedTag}   DCC Schedulers   : ${schedulerStart.started ? `Active (gen=${schedulerStart.nextGenerationMinutes}m, missed=${schedulerStart.nextMissedMinutes}m, catchup=${schedulerCfg.startupCatchupEnabled}, autoVerify=${schedulerCfg.autoVerifyEnabled})` : `Disabled (${schedulerCfg.isTest ? 'NODE_ENV=test' : 'DCC_SCHEDULER_ENABLED=false'})`}`);
        if (staleRecovery.recoveredCount > 0) {
          console.log(`[WARN] Stale Job Cleanup: Recovered ${staleRecovery.recoveredCount} abandoned running job(s)`);
        }
        console.log(`${commTag} Comm Worker      : ${commStatus.enabled ? `Started (poll=${commStatus.pollIntervalMs}ms, mockMode=${commStatus.mockMode})` : `Disabled (${commStatus.reason})`}`);
        console.log(`${stateTag}   Lifecycle State  : ${lifecycle.state.toUpperCase()} (env=${lifecycle.timings.envValidationMs}ms, db=${lifecycle.timings.dbReadinessMs}ms, listen=${lifecycle.timings.httpListenMs}ms, sched=${lifecycle.timings.schedulerInitMs}ms, total=${lifecycle.timings.totalStartupMs}ms)`);
        console.log('===============================================================');
      }
    });
  };

  startServer();
}

async function runDccMissedSweep(istDate = null) {
  return dccSchedulerService.runDccMissedSweep(istDate);
}

async function runAutoVerifyExpiredJobs() {
  return dccSchedulerService.runAutoVerifyExpiredJobs();
}

module.exports = {
  server,
  classifyServiceCategory,
  isActiveStatus,
  formatStaffDataResponse,
  hashPin,
  hashPinScrypt,
  hashPinSha256,
  verifyPin,
  needsRehash,
  hashPasswordScrypt,
  verifyPasswordScrypt,
  verifyAdminPasswordNode,
  hasAdminPasswordConfigured,
  createAdminSession,
  recordAdminSession,
  isValidAdminSession,
  resolveAdminSession,
  revokeAdminSession,
  createStaffSession,
  recordStaffSession,
  getValidStaffSession,
  resolveStaffSession,
  revokeStaffSession,
  revokeAllStaffSessionsForId,
  sanitizeStaffForPublic,
  sanitizeStaffForAdmin,
  mergeStaffList,
  isValidCredentialFormat,
  checkRateLimit,
  recordFailedLogin,
  clearRateLimit,
  SESSION_TTL_MS,
  computeStaffDataVersion,
  invalidateLiveCustomersCache,
  fetchAllLiveCustomers,
  normalizeIndianMobile,
  isValidIndianMobile,
  setLastKnownGoodDataset: (d) => { lastKnownGoodDataset = d; },
  getLastKnownGoodDataset: () => lastKnownGoodDataset,
  getCustomerStableId,
  parseVehicleDetails,
  adminSecurityService,
  broadcastAdminRealtimeEvent,
  broadcastAuthoritativeDailyCleanEvent,
  broadcastAuthoritativeSpecialJobEvent,
  runDccMissedSweep,
  runAutoVerifyExpiredJobs
};



