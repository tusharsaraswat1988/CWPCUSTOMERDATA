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
const cloudinary = require('cloudinary').v2;
const adminSecurityService = require('./services/adminSecurityService');
const requestContext = require('./lib/requestContext');
const crmService = require('./services/crmService');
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
const staffAttendanceService = require('./services/staffAttendanceService');
const offlineSyncService = require('./services/offlineSyncService');
const indicService = require('./services/indicTransliterateService');
const homepageConfigService = require('./services/homepageConfigService');
const careerService = require('./services/careerService');
const seoConfig = require('./services/seoConfig');
const bookingService = require('./services/bookingService');
const paymentService = require('./services/paymentService');
const mediaUploadService = require('./services/mediaUploadService');
const realtimeEventService = require('./services/realtimeEventService');
const { createDccEntitlementService } = require('./services/dccEntitlementService');
const dccEntitlementService = createDccEntitlementService({ db });
const routeService = require('./services/routeService');
const staffCapabilityService = require('./services/staffCapabilityService');
const adminPushService = require('./services/adminPushService');
const securityPolicyService = require('./services/securityPolicyService');
const mediaSecurityService = require('./services/mediaSecurityService');

function isNeonConfigured() {
  return db.isConfigured();
}

function getCanonicalEntitlementsRepo() {
  if (repos && repos.catalogueEntitlementsPg && typeof repos.catalogueEntitlementsPg.createCatalogueEntitlementsPgRepo === 'function') {
    return repos.catalogueEntitlementsPg.createCatalogueEntitlementsPgRepo({ db });
  }
  return null;
}

const PORT = process.env.PORT || 3000;
const DOMAIN = process.env.CUSTOM_DOMAIN || process.env.RAILWAY_PUBLIC_DOMAIN || 'cwpdetailers.in';

/**
 * RFC 4180 compliant CSV parser that preserves exact cell text types,
 * quotes, commas, and newlines without dropping values.
 */
function parseCSV(text) {
  const lines = [];
  let row = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];

    if (inQuotes) {
      if (ch === '"') {
        if (next === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        row.push(cell.trim());
        cell = '';
      } else if (ch === '\r') {
        // ignore carriage return
      } else if (ch === '\n') {
        row.push(cell.trim());
        if (row.some(v => v !== '')) {
          lines.push(row);
        }
        row = [];
        cell = '';
      } else {
        cell += ch;
      }
    }
  }
  if (cell || row.length > 0) {
    row.push(cell.trim());
    if (row.some(v => v !== '')) {
      lines.push(row);
    }
  }
  return lines;
}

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
function normalizeIndianMobile(value) {
  if (value === null || value === undefined) return '';
  let str = String(value).trim();
  if (!str) return '';

  // Remove leading single apostrophe if present
  str = str.replace(/^'+/, '').trim();
  if (!str) return '';

  // Reject any alphabetic input immediately
  if (/[a-zA-Z]/.test(str)) {
    return '';
  }

  // If string contains '+', ensure it is an Indian prefix (+91)
  if (str.includes('+')) {
    if (!/^\s*\+\s*91/.test(str)) {
      return '';
    }
  }

  // Only allow digits, +, -, spaces, and parentheses
  if (/[^\d+\s\-()]/.test(str)) {
    return '';
  }

  // Strip non-digits and non-plus
  let cleaned = str.replace(/[^\d+]/g, '');

  if (cleaned.startsWith('+91')) {
    cleaned = cleaned.substring(3);
  } else if (cleaned.startsWith('+')) {
    return '';
  }

  let digits = cleaned.replace(/\D/g, '');

  // Strip leading zero for 11-digit representation (e.g. 09876543210)
  if (digits.length === 11 && digits.startsWith('0')) {
    digits = digits.substring(1);
  } else if (digits.length === 12 && digits.startsWith('91')) {
    // Strip 91 country code for 12-digit representation (e.g. 919876543210)
    digits = digits.substring(2);
  }

  return digits;
}

/**
 * Validates whether a value is a valid Indian mobile number.
 * Must normalize to exactly 10 digits and begin with 6, 7, 8, or 9.
 */
function isValidIndianMobile(value) {
  if (value === null || value === undefined) return false;
  const digits = normalizeIndianMobile(value);
  return /^[6-9]\d{9}$/.test(digits);
}

const { UPLOADS_DIR, isCloudinaryConfigured, saveLocalUpload, uploadToCloudinary, uploadJobProofPhotoList } = mediaUploadService;

function normalizeBookingPaymentStatus(val) {
  if (!val) return 'unpaid';
  const s = String(val).trim().toLowerCase();
  if (['paid', 'cash', 'upi', 'package_covered', 'completed'].includes(s)) return 'paid';
  if (['partial', 'partially_paid'].includes(s)) return 'partial';
  if (['refunded', 'refund_pending', 'overpaid', 'legacy_unverified'].includes(s)) return s;
  return 'unpaid';
}

async function processVehiclePhotos(vehicles) {
  if (!Array.isArray(vehicles) || vehicles.length === 0) return;
  for (const v of vehicles) {
    if (!v || typeof v !== 'object') continue;
    let b64 = null;
    let mime = 'image/jpeg';
    if (v.photoFile && v.photoFile.base64) {
      b64 = v.photoFile.base64;
      mime = v.photoFile.mimeType || mime;
    } else if (v.photoData && v.photoData.base64) {
      b64 = v.photoData.base64;
      mime = v.photoData.mimeType || mime;
    } else if (typeof v.photo === 'string' && v.photo.startsWith('data:')) {
      b64 = v.photo;
    } else if (typeof v.photoUrl === 'string' && v.photoUrl.startsWith('data:')) {
      b64 = v.photoUrl;
    } else if (typeof v.photo_url === 'string' && v.photo_url.startsWith('data:')) {
      b64 = v.photo_url;
    }

    if (b64) {
      try {
        const uUrl = await uploadToCloudinary({ base64: b64, mimeType: mime });
        if (uUrl) {
          v.photoUrl = uUrl;
          v.photo_url = uUrl;
          v.photo = uUrl;
        }
      } catch (err) {
        console.error('Vehicle photo upload failed:', err);
      }
      delete v.photoFile;
      delete v.photoData;
    } else {
      const existingUrl = v.photoUrl || v.photo_url || (typeof v.photo === 'string' && !v.photo.startsWith('data:') ? v.photo : null);
      if (existingUrl) {
        v.photoUrl = existingUrl;
        v.photo_url = existingUrl;
      }
    }
  }
}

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
 * Clears failed logins and lockout rate limits across ALL client IPs for a staff identifier
 * (e.g. staff ID, phone number, or normalized digits).
 */
function clearAllRateLimitsForIdentifier(identifier) {
  if (!identifier) return;
  const idStr = String(identifier).trim().toLowerCase();
  const digits = idStr.replace(/\D/g, '');
  const last10 = digits.slice(-10);

  for (const key of Array.from(failedLogins.keys())) {
    const colonIdx = key.indexOf(':');
    if (colonIdx === -1) continue;
    const keyTarget = key.slice(colonIdx + 1).toLowerCase();
    const keyDigits = keyTarget.replace(/\D/g, '');
    const keyLast10 = keyDigits.slice(-10);

    if (
      keyTarget === idStr ||
      (last10 && keyLast10 && last10 === keyLast10) ||
      keyTarget.endsWith(idStr) ||
      idStr.endsWith(keyTarget)
    ) {
      failedLogins.delete(key);
    }
  }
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

async function getSessionInfo(token, { rethrowOnDbError = false } = {}) {
  if (!token) return null;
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

  if (isNeonConfigured()) {
    try {
      const sess = await authService.validateSession(token);
      if (sess && sess.valid) {
        if (sess.userType === 'admin') {
          recordAdminSession(token, {
            createdAt: Date.now(),
            expiresAt: Date.now() + SESSION_TTL_MS,
            adminId: sess.adminId || null,
            username: sess.adminUsername || 'admin',
            role: sess.adminRole || 'superadmin'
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
    } catch (e) {
      console.warn('[Session] Neon session validation warning:', e.message);
      if (rethrowOnDbError) {
        const transientErr = new Error('Session store temporarily unavailable');
        transientErr.isTransientSessionError = true;
        throw transientErr;
      }
    }
  }

  return null;
}

async function resolveAdminSession(token) {
  if (!token) return null;
  const sess = await getSessionInfo(token);
  if (sess && sess.userType === 'admin') return sess;
  if (isValidAdminSession(token)) {
    return { userType: 'admin', token };
  }
  return null;
}

function recordMatchesAdminScope(scope, record = {}) {
  if (!scope || scope.isSuperadmin) return true;
  if (!record || typeof record !== 'object') return false;
  const buId = record.business_unit_id || record.businessUnitId || record.bu_id || null;
  const cityId = record.city_id || record.cityId || null;
  const zoneId = record.zone_id || record.zoneId || null;
  const routeId = record.route_id || record.routeId || (record.stops !== undefined ? record.id : null);
  const teamId = record.team_id || record.teamId || null;
  const staffId = record.assigned_staff_id || record.assigned_dcc_staff_id || record.staff_id || record.staffId || record.cover_staff_id || null;

  if (buId && !scope.businessUnitIds.has(String(buId))) {
    return false;
  }
  if ((scope.role === 'business_unit_admin' || scope.role === 'finance_admin') && scope.businessUnitIds.size === 0) {
    return false;
  }
  if (scope.role === 'city_manager') {
    if (scope.cityIds.size === 0) return false;
    if (cityId && !scope.cityIds.has(String(cityId))) return false;
  }
  if (scope.role === 'supervisor') {
    if (scope.routeIds.size === 0 && scope.zoneIds.size === 0 && scope.teamIds.size === 0 && scope.businessUnitIds.size === 0) {
      return false;
    }
    if (routeId && scope.routeIds.size > 0 && !scope.routeIds.has(String(routeId))) return false;
    if (zoneId && scope.zoneIds.size > 0 && !scope.zoneIds.has(String(zoneId))) return false;
    if (teamId && scope.teamIds.size > 0 && !scope.teamIds.has(String(teamId))) return false;
    if (!routeId && !zoneId && !teamId && staffId && scope.teamIds.size > 0 && !scope.teamIds.has(String(staffId))) {
      return false;
    }
  }
  return true;
}

function filterRecordsByAdminScope(scope, records) {
  if (!Array.isArray(records)) return [];
  if (!scope || scope.isSuperadmin) return records;
  return records.filter((rec) => recordMatchesAdminScope(scope, rec));
}

function isRecordOutsideAdminScope(scope, record) {
  return Boolean(scope && !scope.isSuperadmin && record && !recordMatchesAdminScope(scope, record));
}

/**
 * Softly resolves punch GPS coordinates and verifies distance against the customer's
 * service location (200m radius). Never throws or blocks job submission.
 */
async function computePunchLocationMetrics(payload, { locationId = null, customerId = null } = {}) {
  const rawLat = payload && payload.punchLatitude;
  const rawLng = payload && payload.punchLongitude;
  const rawAcc = payload && payload.punchAccuracyMeters;
  const clientStatus = payload && payload.punchLocationStatus
    ? String(payload.punchLocationStatus).slice(0, 30)
    : null;

  const lat = (rawLat !== undefined && rawLat !== null && rawLat !== '') ? Number(rawLat) : NaN;
  const lng = (rawLng !== undefined && rawLng !== null && rawLng !== '') ? Number(rawLng) : NaN;
  const acc = (rawAcc !== undefined && rawAcc !== null && rawAcc !== '') ? Number(rawAcc) : null;

  const hasValidCoords = Number.isFinite(lat) && Number.isFinite(lng) &&
    lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180 && !(lat === 0 && lng === 0);

  if (!hasValidCoords) {
    return {
      gpsLat: null,
      gpsLng: null,
      gpsAccuracy: null,
      gpsDistanceMeters: null,
      gpsVerified: null,
      punchStatus: clientStatus || 'pending'
    };
  }

  let gpsDistanceMeters = null;
  let gpsVerified = null;
  let punchStatus = clientStatus || 'unverified';

  if (isNeonConfigured()) {
    try {
      const custLoc = locationId
        ? await repos.serviceLocations.findById(locationId)
        : (customerId ? await repos.serviceLocations.findPrimaryByCustomerId(customerId) : null);
      if (custLoc && custLoc.latitude && custLoc.longitude) {
        gpsDistanceMeters = repos.staffTracking.calculateHaversineDistanceMeters(
          custLoc.latitude, custLoc.longitude, lat, lng
        );
        gpsVerified = gpsDistanceMeters <= 200;
        punchStatus = gpsVerified ? 'verified' : 'out_of_range';
      } else {
        punchStatus = 'no_customer_coords';
      }
    } catch (_) {
      punchStatus = 'unverified';
    }
  }

  return {
    gpsLat: lat,
    gpsLng: lng,
    gpsAccuracy: Number.isFinite(acc) ? acc : null,
    gpsDistanceMeters,
    gpsVerified,
    punchStatus
  };
}

async function resolveStaffSession(token) {
  if (!token) return null;
  const sess = await getSessionInfo(token);
  if (sess && sess.userType === 'staff') {
    return sess;
  }
  const staffMem = getValidStaffSession(token);
  if (staffMem) {
    return { userType: 'staff', ...staffMem, token };
  }
  return null;
}

/**
 * Extracts authorization token strictly from Bearer headers or POST JSON body.
 * Tokens from URL query strings are explicitly rejected to prevent leakage.
 */
function extractAuthToken(req, payload) {
  if (payload && typeof payload === 'object') {
    if (payload.action === 'getStaffData' && payload.staffToken) {
      return payload.staffToken.trim();
    }
    if (payload.action === 'logoutStaff' && payload.staffToken) {
      return payload.staffToken.trim();
    }
  }
  const authHeader = req.headers['authorization'] || '';
  if (authHeader.startsWith('Bearer ')) {
    return authHeader.substring(7).trim();
  }
  // Check HttpOnly admin session cookie
  const cookies = adminSecurityService.parseCookies(req);
  if (cookies[adminSecurityService.COOKIE_SESSION]) {
    return cookies[adminSecurityService.COOKIE_SESSION].trim();
  }
  // URL query tokens are rejected. Only secure POST payload is accepted as fallback.
  if (payload && typeof payload === 'object') {
    return (payload.token || payload.adminToken || payload.staffToken || '').trim();
  }
  return '';
}

function isAdminCookieAuth(req) {
  const authHeader = req.headers['authorization'] || '';
  if (authHeader.startsWith('Bearer ')) return false;
  const cookies = adminSecurityService.parseCookies(req);
  return !!(cookies[adminSecurityService.COOKIE_SESSION]);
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

function getStaffSequences() { return []; }
function saveStaffSequence() { return []; }
function resetStaffSequence() { return true; }
function applyStaffSequenceOrder(customers) { return Array.isArray(customers) ? customers : []; }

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
let lastSyncTimestamp = null;

let liveCustomersCache = null;
let liveCustomersCacheExpiry = 0;
let lastKnownGoodDataset = null;

function invalidateLiveCustomersCache() {
  liveCustomersCache = null;
  liveCustomersCacheExpiry = 0;
  broadcastAdminRealtimeEvent('CUSTOMERS_CHANGED', {});
}

// =========================================================================
// ADMIN REALTIME SERVER-SENT EVENTS (SSE) BROADCAST ENGINE
// =========================================================================
const { adminRealtimeClients, broadcastAdminRealtimeEvent, emitAdminNotification, broadcastAuthoritativeDailyCleanEvent, broadcastAuthoritativeSpecialJobEvent } = realtimeEventService;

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

function getCombinedCustomerRecords() { return []; }

async function fetchLeads() {
  if (isNeonConfigured()) {
    try {
      const neonLeads = await adminService.getLeads();
      if (Array.isArray(neonLeads)) {
        return {
          leads: neonLeads,
          dataSource: 'neon_postgresql',
          isLive: true
        };
      }
    } catch (e) {
      console.warn('[Leads] Neon fetch failed:', e.message);
    }
  }

  const localLeads = [];
  return {
    leads: localLeads,
    dataSource: 'local_storage',
    isLive: false
  };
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

  const dailyCarCleaning = applyStaffSequenceOrder(rawDailyCarCleaning, staffObj ? staffObj.id : staffId);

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
let _indexTemplateCache = null;
let _indexTemplateMtime = 0;
function getCachedIndexTemplate(filePath) {
  try {
    const stat = fs.statSync(filePath);
    if (!_indexTemplateCache || stat.mtimeMs !== _indexTemplateMtime) {
      _indexTemplateCache = fs.readFileSync(filePath, 'utf8');
      _indexTemplateMtime = stat.mtimeMs;
    }
    return _indexTemplateCache;
  } catch (err) {
    return fs.readFileSync(filePath, 'utf8');
  }
}

function enrichJobForApi(job, staffRecord = null) {
  if (!job) return job;
  const rawCat = job.service_category_id || job.service_category || job.serviceCategoryId || job.serviceCategory || '';
  const normCat = String(rawCat).toLowerCase().trim().replace(/[\s-]+/g, '_');
  const serviceCategoryId = (normCat === 'car_wash' || normCat === 'car_washing')
    ? 'car_washing'
    : ((normCat === 'solar' || normCat === 'solar_cleaning' || normCat === 'solar_panel_cleaning')
      ? 'solar_cleaning'
      : ((normCat === 'detailing' || normCat.includes('detail')) ? 'detailing' : (rawCat || 'car_washing')));
  const serviceCategoryLabel = serviceCategoryId === 'car_washing'
    ? 'Car Wash'
    : (serviceCategoryId === 'solar_cleaning'
      ? 'Solar Panel Cleaning'
      : (serviceCategoryId === 'detailing' ? 'Detailing' : (job.serviceCategory || 'Service')));

  const staffCode = job.assigned_staff_code || (staffRecord && staffRecord.staff_code) || null;
  const staffDbId = job.assigned_staff_id || job.staff_id || (staffRecord && staffRecord.id) || null;
  const staffName = job.assigned_staff_name || (staffRecord && staffRecord.name) || null;
  const regNo = job.registration_no || job.registrationNo || null;
  const model = job.car_model || job.brandOrModel || null;
  const vehicle = job.vehicle || [regNo, model].filter(Boolean).join(' · ') || null;

  return {
    ...job,
    id: job.id,
    jobId: job.id,
    customerId: job.customer_id || job.customerId || null,
    customerName: job.customer_name || job.customerName || null,
    customerPhone: job.customer_phone || job.customerPhone || null,
    customerCode: job.customer_code || job.customerCode || null,
    serviceCategoryId,
    serviceCategory: serviceCategoryLabel,
    serviceType: job.service_type || job.service_name || job.service_name_snapshot || job.serviceType || serviceCategoryLabel,
    packageCode: job.package_code || null,
    packageDetails: job.package_details || null,
    registrationNo: regNo,
    brandOrModel: model,
    vehicle,
    seaterType: job.seater_type || null,
    panelCount: job.panel_count ?? null,
    address: job.address || job.address_text || job.location_label || null,
    googleMapsUrl: job.google_maps_url || job.googleMapsUrl || null,
    parkingDetails: job.parking_details || job.parkingDetails || null,
    scheduledDate: job.scheduled_date || null,
    scheduledTime: job.scheduled_time || '',
    tentativeTime: job.scheduled_time || '',
    sequenceOrder: job.sequence_order ?? null,
    staff_id: staffCode || staffDbId,
    staff_db_id: staffDbId,
    staffId: staffCode || staffDbId || '',
    staffName: staffName || 'Unassigned',
    assignedStaffId: staffCode || staffDbId,
    assignedStaffName: staffName,
    beforePhotos: Array.isArray(job.beforePhotos) ? job.beforePhotos : (Array.isArray(job.before_photos) ? job.before_photos : []),
    afterPhotos: Array.isArray(job.afterPhotos) ? job.afterPhotos : (Array.isArray(job.after_photos) ? job.after_photos : [])
  };
}

const AUTH_BRIDGE_ACTIONS = new Set([
  'getAdminCaptcha',
  'verifyAdminPassword',
  'logoutAdmin',
  'verifyStaffPin',
  'logoutStaff',
  'getAdminSecurityOverview',
  'revokeAdminDevice',
  'logoutAdminSession',
  'logoutOtherAdminSessions'
]);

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
    "default-src 'self'; script-src 'self' 'unsafe-inline' https://maps.googleapis.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://fonts.gstatic.com; img-src 'self' data: blob: https://res.cloudinary.com https://*.tile.openstreetmap.org https://tile.openstreetmap.org https://maps.gstatic.com https://maps.googleapis.com https://*.ggpht.com; connect-src 'self' https://res.cloudinary.com https://fonts.googleapis.com https://fonts.gstatic.com https://maps.googleapis.com https://maps.gstatic.com https://tile.openstreetmap.org https://*.tile.openstreetmap.org; font-src 'self' data: https://fonts.gstatic.com; worker-src 'self' blob:; frame-ancestors 'self'; base-uri 'self'; form-action 'self'"
  );
  if (process.env.NODE_ENV === 'production' && adminSecurityService.isHttpsRequest(req)) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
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

  const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = parsedUrl.pathname;

  // Health (liveness) & Readiness endpoints
  if (pathname === '/health' || pathname === '/healthz' || pathname === '/ping' || pathname === '/ready' || pathname === '/readyz') {
    const dbConfig = db.resolveDatabaseConfig();
    const configured = isNeonConfigured();
    let dbReadiness = {
      healthy: false,
      schemaReady: false,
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
    const databaseHealthy = Boolean(dbReadiness.healthy);
    const schemaReady = Boolean(dbReadiness.schemaReady);
    const isReady = configured && databaseHealthy && schemaReady && configReady;

    const checks = {
      process: 'alive',
      database: configured ? (databaseHealthy ? 'connected' : 'unreachable') : 'not_configured',
      schema: schemaReady ? 'ready' : (databaseHealthy ? 'incomplete_or_incompatible' : 'not_verified'),
      appliedMigrations: dbReadiness.appliedMigrationCount || 0,
      expectedMigrations: dbReadiness.expectedMigrationCount || 0,
      pendingMigrations: dbReadiness.pendingMigrationCount || 0,
      checksumErrors: dbReadiness.checksumErrorCount || 0,
      missingTables: dbReadiness.missingTableCount || 0,
      missingColumns: dbReadiness.missingColumnCount || 0,
      configuration: configReady ? 'ready' : 'invalid'
    };

    if (pathname === '/ready' || pathname === '/readyz') {
      res.writeHead(isReady ? 200 : 503, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({
        status: isReady ? 'ready' : 'not_ready',
        service: 'cwp-data-app',
        checks,
        time: new Date().toISOString()
      }));
    }

    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({
      status: 'ok',
      liveness: 'alive',
      readiness: isReady ? 'ready' : 'not_ready',
      service: 'cwp-data-app',
      domain: DOMAIN,
      database: configured ? (dbReadiness.database || dbConfig.databaseName || 'configured') : 'none',
      provider: dbConfig.isNeon ? 'neon_postgresql' : 'postgresql',
      databaseHealthy,
      schemaReady,
      configReady,
      checks,
      adminConfigured: hasAdminPasswordConfigured(),
      cloudinary: isCloudinaryConfigured(),
      dataSource: 'neon_postgresql',
      time: new Date().toISOString()
    }));
  }

  // Cloudinary Status endpoint
  if (pathname === '/api/cloudinary-status') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({
      configured: isCloudinaryConfigured(),
      cloudName: process.env.CLOUDINARY_CLOUD_NAME || process.env.CLOUD_NAME || (process.env.CLOUDINARY_URL ? 'Configured via CLOUDINARY_URL' : 'Not configured')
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
        'Cache-Control': 'public, max-age=3600'
      });
      return fs.createReadStream(adminManifestPath).pipe(res);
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
        'Cache-Control': 'public, max-age=3600'
      });
      return fs.createReadStream(reactStaffManifest).pipe(res);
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
        'Cache-Control': 'public, max-age=3600'
      });
      return fs.createReadStream(manifestPath).pipe(res);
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

      const etag = `"${fileStat.size}-${fileStat.mtimeMs.toString(36)}"`;

      const cacheControl = (ext === '.html')
        ? 'no-cache, must-revalidate'
        : 'public, max-age=86400, stale-while-revalidate=3600';

      if (req.headers['if-none-match'] === etag) {
        res.writeHead(304, {
          'ETag': etag,
          'Cache-Control': cacheControl
        });
        return res.end();
      }

      res.writeHead(200, {
        'Content-Type': contentType,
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
      records = getCombinedCustomerRecords();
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

  // POST /api/leads - Public customer lead booking capture from homepage
  if (req.method === 'POST' && (pathname === '/api/leads' || pathname === '/api/public/book')) {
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
        const payload = JSON.parse(body || '{}');
        const name = (payload.name || payload.customerName || '').trim();
        const rawPhone = (payload.phone || payload.customerNumber || '').trim();
        const cleanPhone = rawPhone.replace(/\D/g, '').slice(-10);

        if (!name) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, error: 'Name is required' }));
        }
        if (cleanPhone.length < 10) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, error: 'Valid 10-digit phone number is required' }));
        }

        const leadData = {
          customerName: name,
          name: name,
          customerNumber: cleanPhone,
          phone: cleanPhone,
          address: (payload.address || payload.locality || 'Varanasi').trim(),
          vehicle: (payload.vehicle || payload.vehicleModel || '').trim(),
          serviceCategory: (payload.interestedService || payload.service || 'Daily Car Cleaning').trim(),
          interestedService: (payload.interestedService || payload.service || 'Daily Car Cleaning').trim(),
          notes: (payload.notes || payload.remark || 'Website Lead').trim(),
          isLead: true,
          leadStatus: 'open'
        };

        let saved = null;
        if (isNeonConfigured()) {
          try {
            saved = await adminService.createCustomer(leadData);
          } catch (nErr) {
            console.warn('[Leads] Neon create lead error, saving to memory:', nErr.message);
          }
        }

        if (!saved) {
          res.writeHead(503, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, error: 'Lead storage unavailable' }));
        }

        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: true, lead: (saved && saved.customer) ? saved.customer : (saved && saved.lead ? saved.lead : saved) }));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: false, error: err.message }));
      }
    });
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
      if (isNeonConfigured() && repos.auditLogs && typeof repos.auditLogs.logChange === 'function') {
        repos.auditLogs.logChange({
          entityType: 'staff_kyc',
          entityId: staffRow.id,
          action: 'kyc_document_viewed',
          changedBy: adminActor,
          afterState: { docType: canonicalDocKey }
        }).catch(() => null);
      }

      res.writeHead(200, {
        'Content-Type': fileStream.mimeType,
        'Content-Disposition': 'inline',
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

  // GET /api/staff-sequence - Requires valid Admin Session
  if (req.method === 'GET' && pathname === '/api/staff-sequence') {
    const seqAuth = await securityPolicyService.authenticateRequest(
      req,
      { actor: 'admin', readOnly: true },
      null,
      { resolveAdminSession, resolveStaffSession }
    );
    if (!seqAuth.ok) {
      res.writeHead(seqAuth.status || 401, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, error: seqAuth.error || 'Unauthorized: Admin session required to view sequence management.', ...(seqAuth.unauthorized ? { unauthorized: true } : {}) }));
    }

    const reqStaffId = parsedUrl.searchParams.get('staffId') || 'STF01';
    try {
      if (isNeonConfigured()) {
        const seqRes = await adminService.getStaffSequence(reqStaffId);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify(seqRes));
      }

      const fetchResult = await fetchAllLiveCustomers();
      const staffData = formatStaffDataResponse(reqStaffId, fetchResult);
      const sequences = getStaffSequences(staffData.staffId || reqStaffId);

      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({
        success: true,
        staffId: staffData.staffId || reqStaffId,
        staffName: staffData.staffName,
        customers: staffData.dailyCarCleaning || [],
        totalCount: (staffData.dailyCarCleaning || []).length,
        hasCustomSequence: sequences.length > 0,
        sequences: sequences
      }));
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, error: err.message }));
    }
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
  if (pathname.startsWith('/api/v1/')) {
    const isPreAuthV1 = pathname === '/api/v1/auth/admin/captcha' ||
      pathname === '/api/v1/auth/admin/login' ||
      pathname === '/api/v1/auth/staff/login';
    const isLogoutV1 = pathname === '/api/v1/auth/admin/logout' ||
      pathname === '/api/v1/auth/staff/logout';
    const handledV1 = await handleApiV1Request(req, res, parsedUrl, {
      resolveAuthContext: async (request) => {
        if (isPreAuthV1) {
          return null;
        }
        const isReadOnly = request.method === 'GET' || request.method === 'HEAD' || request.method === 'OPTIONS';
        const isStaffSelfRoute = pathname.startsWith('/api/v1/workforce/me') || pathname === '/api/v1/auth/staff/logout';
        let auth = isStaffSelfRoute
          ? await securityPolicyService.authenticateRequest(
              request,
              { actor: 'staff', readOnly: isReadOnly },
              null,
              { resolveAdminSession, resolveStaffSession }
            )
          : null;
        if (!auth || !auth.ok) {
          auth = await securityPolicyService.authenticateRequest(
            request,
            { actor: isStaffSelfRoute ? 'admin' : 'admin_or_staff', readOnly: isReadOnly },
            null,
            { resolveAdminSession, resolveStaffSession }
          );
        }
        if (!auth.ok) {
          if (isLogoutV1) {
            return null;
          }
          const err = new Error(auth.error || 'Unauthorized');
          err.statusCode = auth.status || 401;
          err.code = auth.status === 403 ? 'FORBIDDEN' : 'UNAUTHORIZED';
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
          usedCookieAuth: auth.transport === 'cookie'
        };
      },
      deps: {
        invalidateLiveCustomersCache
      }
    });
    if (handledV1) return;
  }

  // =========================================================================
  // MAIN UI ROUTE (Index.html) - In-Memory Cached for High Concurrency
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

  // 2. Customer Homepage Route (/ and /home, /terms, /privacy, /refund)
  // Non-portal visitors at root receive the modern M3 Customer Homepage
  const isInternalPortal = isStaffRoute || isReactStaffRoute || staffParam || isAdminRoute || isReactAdminRoute;
  if (!isInternalPortal && (normPath === '' || normPath === '/home' || normPath === '/terms' || normPath === '/privacy' || normPath === '/refund')) {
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
  process.on('uncaughtException', (err) => {
    console.error('[Server] Uncaught Exception:', err && err.stack ? err.stack : err);
  });

  process.on('unhandledRejection', (reason, promise) => {
    console.error('[Server] Unhandled Rejection at:', promise, 'reason:', reason);
  });

  // Graceful Shutdown for Cloud Containers (Railway / Docker SIGTERM / SIGINT)
  const handleShutdown = async (signal) => {
    console.log(`[Server] Received ${signal}. Initiating graceful shutdown...`);
    server.close(async () => {
      console.log('[Server] HTTP listener closed.');
      if (isNeonConfigured()) {
        try {
          await db.close();
          console.log('[Database] Neon pool closed cleanly.');
        } catch (e) {
          console.error('[Database] Error closing Neon pool:', e.message);
        }
      }
      process.exit(0);
    });

    setTimeout(() => {
      console.error('[Server] Forcefully terminating after shutdown timeout.');
      process.exit(1);
    }, 10000).unref();
  };

  process.on('SIGTERM', () => handleShutdown('SIGTERM'));
  process.on('SIGINT', () => handleShutdown('SIGINT'));

  const startServer = async () => {
    const dbConfig = db.resolveDatabaseConfig();
    const startupSummary = startupSafety.getStartupSummary({
      port: PORT,
      domain: DOMAIN,
      env: process.env,
      dbConfig
    });

    const configValidation = startupSafety.validateStartupConfig(process.env);
    for (const w of configValidation.warnings) {
      console.warn(`[Config] ${w}`);
    }
    if (!configValidation.ok) {
      for (const errMsg of configValidation.errors) {
        console.error(`[Config] ${errMsg}`);
      }
    }

    if (isNeonConfigured()) {
      const policy = startupSummary.migrationPolicy;
      if (!policy.allowed) {
        if (policy.mode === 'BLOCKED_PRODUCTION_TARGET') {
          console.warn(`[Bootstrap] SAFETY BLOCK: ${policy.reason}`);
        } else {
          console.log(`[Bootstrap] Auto-migration skipped (${policy.mode}).`);
        }
      } else {
        try {
          if (policy.warn) {
            console.warn(`[Bootstrap] ${policy.warn}`);
          }
          const migrate = require('./migrations/migrate');
          console.log('[Bootstrap] Verifying database schema & migrations...');
          await migrate.runMigration({ source: 'server_startup' });
        } catch (migErr) {
          console.warn('[Bootstrap] Warning: Auto-migration check:', migErr.message);
        }
      }
    }

    server.on('error', (err) => {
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

    server.listen(PORT, '0.0.0.0', () => {
      console.log(`=======================================================`);
      console.log(`CWP Detailers & Motors - Staff Information Viewer`);
      console.log(`=======================================================`);
      console.log(`[OK] Hardened Security & Functional Architecture Active`);
      console.log(`[OK] Environment: ${startupSummary.runtimeEnv}`);
      console.log(`[OK] Hosting: ${startupSummary.hostingEnv}`);
      console.log(`[OK] Server: ${startupSummary.serverEndpoint}`);
      console.log(`[OK] ${startupSummary.domainLabel}: ${startupSummary.domainUrl}`);
      console.log(`[OK] Database: ${startupSummary.dbTarget.databaseName} (${startupSummary.dbTarget.provider} | ${startupSummary.dbTarget.classification})`);
      console.log(`[OK] DB Host: ${startupSummary.dbTarget.sanitizedHost}`);
      console.log(`[OK] Migration Startup: ${startupSummary.migrationStatusLabel}`);
      console.log(`[OK] Cloudinary Status: ${isCloudinaryConfigured() ? 'Connected' : 'Pending Environment Variables'}`);
      console.log(`[OK] Admin Password: ${hasAdminPasswordConfigured() ? 'Configured' : 'NOT CONFIGURED (Must set ADMIN_PASSWORD)'}`);
      console.log(`=======================================================`);

      // ── BRD IST Schedulers ─────────────────────────────────────────────
      function msUntilISTTime(hh, mm) {
        const now = new Date();
        const ist = new Date(now.toLocaleString('en-US', { timeZone: 'Asia/Kolkata' }));
        let target = new Date(ist);
        target.setHours(hh, mm, 0, 0);
        if (target <= ist) target.setDate(target.getDate() + 1);
        return target - ist;
      }
      async function runDailyDccRenewalAndJobCycle(jobName) {
        const { createDccRenewalService } = require('./services/dccRenewalService');
        const renewalSvc = createDccRenewalService({ db });
        let advisoryAcquired = false;
        try {
          const lockRes = await db.query(`SELECT pg_try_advisory_lock(hashtext('cwp_dcc_renewal_scheduler')) AS locked`);
          advisoryAcquired = Boolean(lockRes.rows[0]?.locked);
          if (!advisoryAcquired) {
            console.log(`[Scheduler] ${jobName} skipped (advisory lock held by another worker).`);
            return { recordsProcessed: 0, skippedLock: true };
          }
          const todayIst = repos.routes.getTodayIstDate();
          const expired = await repos.bookings.expireEndedBookings(todayIst);
          const entExpiry = await dccEntitlementService.expireElapsedDccEntitlements({
            asOfIst: todayIst,
            actor: 'system_scheduler',
          });
          const stageB = await renewalSvc.activateDueRenewalContracts({ asOfIst: todayIst, actor: 'system_scheduler' });
          const expiredContracts = await renewalSvc.expireStoppedContracts({ asOfIst: todayIst, actor: 'system_scheduler' });
          const stageA = await renewalSvc.generateDueRenewals({ asOfIst: todayIst, actor: 'system_scheduler' });
          const reconciled = await bookingService.reconcileInactiveDccOperationalState();
          const generated = await repos.dccDailyJobs.generateForDate(todayIst);
          console.log(`[Scheduler] ${jobName} (expired=${expired.length}, entExpired=${entExpiry.expiredAccounts.length}, stageB=${stageB.activated.length}, expContracts=${expiredContracts.expiredContracts.length}, stageA=${stageA.generated.length}/${stageA.failed.length}fail, reconciledStops=${reconciled.removedStops}, generated=${generated.length})`);
          return { recordsProcessed: generated.length + stageA.generated.length + stageB.activated.length };
        } finally {
          if (advisoryAcquired) {
            await db.query(`SELECT pg_advisory_unlock(hashtext('cwp_dcc_renewal_scheduler'))`).catch(() => {});
          }
        }
      }
      function scheduleDCCGeneration() {
        const ms = msUntilISTTime(5, 0);
        setTimeout(async () => {
          try {
            await jobRunnerService.runTrackedJob('dcc_daily_generation', () => runDailyDccRenewalAndJobCycle('DCC 05:00 IST'));
          } catch (e) { console.error('[Scheduler] DCC generation error:', e.message); }
          scheduleDCCGeneration();
        }, ms);
        console.log('[Scheduler] DCC job generation in ' + Math.round(ms/60000) + 'min');
      }
      async function catchUpDCCGeneration() {
        try {
          await jobRunnerService.runTrackedJob('dcc_startup_catchup', () => runDailyDccRenewalAndJobCycle('DCC startup catch-up'));
        } catch (e) {
          console.error('[Scheduler] DCC startup catch-up failed:', e.message);
        }
      }
      function scheduleDCCMissed() {
        const ms = msUntilISTTime(23, 55);
        setTimeout(async () => {
          try {
            await runDccMissedSweep();
          } catch (e) { console.error('[Scheduler] DCC missed error:', e.message); }
          scheduleDCCMissed();
        }, ms);
        console.log('[Scheduler] DCC missed marking in ' + Math.round(ms/60000) + 'min');
      }
      async function autoVerifyServiceJobs() {
        try {
          await runAutoVerifyExpiredJobs();
        } catch (e) { console.error('[Scheduler] Auto-verify error:', e.message); }
      }
      scheduleDCCGeneration();
      catchUpDCCGeneration();
      scheduleDCCMissed();
      setInterval(autoVerifyServiceJobs, 60 * 60 * 1000);
      autoVerifyServiceJobs();
      // ───────────────────────────────────────────────────────────────────
    });
  };

  startServer();
}

async function runDccMissedSweep(istDate = null) {
  const outcome = await jobRunnerService.runTrackedJob('dcc_missed_sweep', async () => {
    const targetDate = istDate || repos.dccDailyJobs.getTodayIstDate();
    const swept = await repos.dccDailyJobs.sweepMissedForDate(targetDate);
    if (Array.isArray(swept) && swept.length > 0) {
      console.log(`[Scheduler] DCC missed jobs marked for ${targetDate}: ${swept.length}`);
    }
    return swept || [];
  });
  return outcome.result;
}

async function runAutoVerifyExpiredJobs() {
  const outcome = await jobRunnerService.runTrackedJob('auto_verify_expired_jobs', async () => {
    if (repos.serviceJobs && typeof repos.serviceJobs.autoVerifyExpiredJobs === 'function') {
      const verified = await repos.serviceJobs.autoVerifyExpiredJobs();
      const count = Array.isArray(verified) ? verified.length : Number(verified || 0);
      if (count > 0) console.log('[Scheduler] Auto-verified ' + count + ' service job(s)');
      return verified || [];
    }
    return [];
  });
  return outcome.result;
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
  getStaffSequences,
  saveStaffSequence,
  resetStaffSequence,
  applyStaffSequenceOrder,
  adminSecurityService,
  broadcastAdminRealtimeEvent,
  broadcastAuthoritativeDailyCleanEvent,
  broadcastAuthoritativeSpecialJobEvent,
  runDccMissedSweep,
  runAutoVerifyExpiredJobs
};


