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
if (process.env.NODE_ENV !== 'test' && !process.env.DATA_FILE) {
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
const dccService = require('./services/dccService');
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

function isNeonPrimaryActive() {
  if (process.env.NODE_ENV === 'test' && !process.env.FORCE_NEON_IN_TEST) {
    return false;
  }
  return isNeonConfigured();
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

let DATA_FILE = process.env.DATA_FILE || path.join(__dirname, 'local_data.json');
const UPLOADS_DIR = path.join(__dirname, 'uploads');

if (!fs.existsSync(UPLOADS_DIR)) {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

// Cloudinary Configuration
function isCloudinaryConfigured() {
  if (process.env.CLOUDINARY_URL) return true;
  const cName = process.env.CLOUDINARY_CLOUD_NAME || process.env.CLOUD_NAME;
  const apiKey = process.env.CLOUDINARY_API_KEY || process.env.API_KEY;
  const apiSecret = process.env.CLOUDINARY_API_SECRET || process.env.API_SECRET;
  return !!(cName && apiKey && apiSecret);
}

if (process.env.CLOUDINARY_URL) {
  cloudinary.config();
} else if (isCloudinaryConfigured()) {
  cloudinary.config({
    cloud_name: String(process.env.CLOUDINARY_CLOUD_NAME || process.env.CLOUD_NAME || '').trim(),
    api_key: String(process.env.CLOUDINARY_API_KEY || process.env.API_KEY || '').trim(),
    api_secret: String(process.env.CLOUDINARY_API_SECRET || process.env.API_SECRET || '').trim(),
    secure: true
  });
}

function normalizeBookingPaymentStatus(val) {
  if (!val) return 'unpaid';
  const s = String(val).trim().toLowerCase();
  if (['paid', 'cash', 'upi', 'package_covered', 'completed'].includes(s)) {
    return 'paid';
  }
  if (['partial', 'partially_paid'].includes(s)) {
    return 'partial';
  }
  if (s === 'refunded' || s === 'refund_pending' || s === 'overpaid' || s === 'legacy_unverified') {
    return s;
  }
  return 'unpaid';
}

/**
 * Uploads image to Cloudinary CDN and returns viewable HTTPS link
 * If Cloudinary keys are not set yet, falls back to hosted uploads
 */
async function uploadToCloudinary(photoObj) {
  if (!photoObj || !photoObj.base64) return '';

  const check = mediaSecurityService.validateUploadPayload(photoObj, { allowPdf: false });
  if (!check.valid) {
    throw Object.assign(new Error(check.error), { statusCode: 400 });
  }
  const dataUri = check.dataUri;

  if (isCloudinaryConfigured()) {
    try {
      console.log('Uploading photo to Cloudinary CDN...');
      const uploadResult = await cloudinary.uploader.upload(dataUri, {
        folder: 'cwp_customer_photos',
        resource_type: 'image',
        timeout: 30000,
        transformation: [
          { quality: 'auto', fetch_format: 'auto' }
        ]
      });
      if (uploadResult && uploadResult.secure_url) {
        console.log('Cloudinary upload successful:', uploadResult.secure_url);
        return uploadResult.secure_url;
      }
      throw new Error('Cloudinary upload returned empty URL');
    } catch (err) {
      console.error('Cloudinary primary upload error:', err.message);
      try {
        const retryResult = await cloudinary.uploader.upload(dataUri, {
          folder: 'cwp_customer_photos',
          resource_type: 'image',
          timeout: 30000
        });
        if (retryResult && retryResult.secure_url) {
          console.log('Cloudinary retry upload successful:', retryResult.secure_url);
          return retryResult.secure_url;
        }
        throw new Error('Cloudinary retry upload returned empty URL');
      } catch (retryErr) {
        console.error('Cloudinary retry upload error:', retryErr.message);
        return saveLocalUpload(photoObj, check);
      }
    }
  }

  return saveLocalUpload(photoObj, check);
}

function saveLocalUpload(photoObj, validatedCheck = null) {
  if (!fs.existsSync(UPLOADS_DIR)) {
    fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  }
  const mimeType = (validatedCheck && validatedCheck.mimeType) || photoObj.mimeType || 'image/jpeg';
  const ext = validatedCheck && validatedCheck.format
    ? `.${validatedCheck.format}`
    : (mimeType === 'image/png' ? '.png' : (mimeType === 'image/webp' ? '.webp' : '.jpg'));
  const filename = 'cwp_' + Date.now() + '_' + Math.random().toString(36).substring(2, 8) + ext;
  const filepath = path.join(UPLOADS_DIR, filename);
  const buffer = validatedCheck && validatedCheck.buffer
    ? validatedCheck.buffer
    : Buffer.from(photoObj.base64.replace(/^data:[^;]+;base64,/, ''), 'base64');
  fs.writeFileSync(filepath, buffer);
  return `/uploads/${filename}`;
}

/**
 * Validates and uploads up to maxPhotos proof images, failing closed if any supplied upload fails.
 */
async function uploadJobProofPhotoList(payload, existingUrls = [], maxPhotos = 2) {
  const urls = Array.isArray(existingUrls)
    ? existingUrls.filter((u) => typeof u === 'string' && (u.startsWith('http') || u.startsWith('/uploads/'))).slice(0, maxPhotos)
    : [];
  const rawPhotos = Array.isArray(payload.photos)
    ? payload.photos
    : (payload.photoBase64
        ? [{ base64: payload.photoBase64, mimeType: payload.mimeType || 'image/jpeg' }]
        : (payload.photoFile ? [payload.photoFile] : []));

  for (let i = 0; i < Math.min(rawPhotos.length, maxPhotos); i++) {
    const pObj = rawPhotos[i];
    if (pObj && typeof pObj === 'object' && pObj.base64) {
      const uUrl = await uploadToCloudinary(pObj);
      if (!uUrl) {
        throw Object.assign(new Error('Photo upload failed: empty storage response.'), { statusCode: 502 });
      }
      urls.push(uUrl);
    } else if (typeof pObj === 'string' && pObj.trim()) {
      if (pObj.startsWith('http') || pObj.startsWith('/uploads/')) {
        urls.push(pObj);
      } else {
        const uUrl = await uploadToCloudinary({ base64: pObj });
        if (!uUrl) {
          throw Object.assign(new Error('Photo upload failed: empty storage response.'), { statusCode: 502 });
        }
        urls.push(uUrl);
      }
    }
  }
  return urls.slice(0, maxPhotos);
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
  if (appState && appState.adminPasswordHash) {
    return verifyPasswordScrypt(inputPass, appState.adminPasswordHash);
  }
  return false;
}

function hasAdminPasswordConfigured() {
  if (process.env.ADMIN_PASSWORD && process.env.ADMIN_PASSWORD.trim()) return true;
  if (process.env.NODE_ENV !== 'test') {
    reloadEnvFile();
    if (process.env.ADMIN_PASSWORD && process.env.ADMIN_PASSWORD.trim()) return true;
  }
  if (appState && appState.adminPasswordHash && appState.adminPasswordHash.trim()) return true;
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
  if (!appState.adminSessions) appState.adminSessions = {};
  appState.adminSessions[token] = fullObj;
  saveLocalData(appState);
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
  if (!appState.staffSessions) appState.staffSessions = {};
  appState.staffSessions[token] = fullObj;
  saveLocalData(appState);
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
  let sess = adminSessions.get(token);
  // Restore from persisted local state if server recently restarted
  if (!sess && appState && appState.adminSessions && appState.adminSessions[token]) {
    sess = appState.adminSessions[token];
    if (Date.now() <= sess.expiresAt) {
      adminSessions.set(token, sess);
    } else {
      delete appState.adminSessions[token];
      saveLocalData(appState);
      return false;
    }
  }
  if (!sess) return false;
  const now = Date.now();
  const lastAct = sess.lastActivityAt || sess.createdAt || now;
  const idleExpired = (now - lastAct) > adminSecurityService.ADMIN_IDLE_TIMEOUT_MS;
  if (now > sess.expiresAt || idleExpired) {
    adminSessions.delete(token);
    if (appState && appState.adminSessions) {
      delete appState.adminSessions[token];
      saveLocalData(appState);
    }
    return false;
  }
  sess.lastActivityAt = now;
  return true;
}

function revokeAdminSession(token) {
  if (token) {
    adminSessions.delete(token);
    if (appState && appState.adminSessions && appState.adminSessions[token]) {
      delete appState.adminSessions[token];
      saveLocalData(appState);
    }
  }
}

function createStaffSession(staffId, staffName, phone, deviceId = null) {
  const token = 'stf_' + crypto.randomBytes(32).toString('hex');
  let staffPhone = phone || '';
  if (!staffPhone && appState && appState.staffList) {
    const found = appState.staffList.find(s => (s.id || '').toUpperCase() === (staffId || '').toUpperCase());
    if (found && found.phone) staffPhone = found.phone;
  }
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
  let sess = staffSessions.get(token);
  // Restore from persisted local state if server recently restarted
  if (!sess && appState && appState.staffSessions && appState.staffSessions[token]) {
    sess = appState.staffSessions[token];
    if (Date.now() <= sess.expiresAt) {
      staffSessions.set(token, sess);
    } else {
      delete appState.staffSessions[token];
      saveLocalData(appState);
      return null;
    }
  }
  if (!sess) return null;
  if (Date.now() > sess.expiresAt) {
    staffSessions.delete(token);
    if (appState && appState.staffSessions) {
      delete appState.staffSessions[token];
      saveLocalData(appState);
    }
    return null;
  }
  if (appState && appState.staffList && sess.staffId) {
    const sIdentifier = (sess.staffCode || sess.staffId || '').toUpperCase();
    const currentStaff = appState.staffList.find(s => (s.id || '').toUpperCase() === sIdentifier);
    if (currentStaff) {
      const isActive = currentStaff.active !== undefined ? (currentStaff.active === true || currentStaff.active === 'Yes' || currentStaff.active === 'yes' || currentStaff.active === 'Active') : true;
      if (!isActive) {
        staffSessions.delete(token);
        if (appState.staffSessions) {
          delete appState.staffSessions[token];
          saveLocalData(appState);
        }
        return null;
      }
      const sessP = (sess.staffPhone || '').replace(/\D/g, '').slice(-10);
      const currP = (currentStaff.phone || '').replace(/\D/g, '').slice(-10);
      if (sessP && currP && sessP !== currP && !isNeonPrimaryActive()) {
        staffSessions.delete(token);
        if (appState.staffSessions) {
          delete appState.staffSessions[token];
          saveLocalData(appState);
        }
        return null;
      }
    }
  }
  return sess;
}

function revokeStaffSession(token) {
  if (token) {
    staffSessions.delete(token);
    if (appState && appState.staffSessions && appState.staffSessions[token]) {
      delete appState.staffSessions[token];
      saveLocalData(appState);
    }
  }
}

function revokeAllStaffSessionsForId(staffId) {
  const sId = (staffId || '').toUpperCase();
  for (const [token, sess] of staffSessions.entries()) {
    if ((sess.staffCode || sess.staffId || '').toUpperCase() === sId) {
      staffSessions.delete(token);
    }
  }
  if (appState && appState.staffSessions) {
    for (const token of Object.keys(appState.staffSessions)) {
      if ((appState.staffSessions[token].staffCode || appState.staffSessions[token].staffId || '').toUpperCase() === sId) {
        delete appState.staffSessions[token];
      }
    }
    saveLocalData(appState);
  }
}

async function getSessionInfo(token, { rethrowOnDbError = false } = {}) {
  if (!token) return null;
  // 1. Check in-memory session (enforces both absolute TTL & 30-min idle timeout)
  if (isValidAdminSession(token)) {
    const s = adminSessions.get(token) || (appState.adminSessions && appState.adminSessions[token]) || {};
    return { userType: 'admin', token, ...s };
  }

  let staffMem = getValidStaffSession(token);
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

  // 2. Check Neon database auth_sessions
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

async function resolvePostApiAdminScope(adminSess) {
  if (!adminSess) return null;
  const rawRole = (adminSess.adminRole || adminSess.role) || 'superadmin';
  const role = orgScopeService.normalizeRole(rawRole);
  if (role === 'superadmin') {
    return orgScopeService.buildActorScope({ ...adminSess, role: 'superadmin' });
  }
  const hasExplicitArrays =
    Array.isArray(adminSess.businessUnitIds) ||
    Array.isArray(adminSess.cityIds) ||
    Array.isArray(adminSess.zoneIds) ||
    Array.isArray(adminSess.routeIds) ||
    Array.isArray(adminSess.teamIds);
  if (hasExplicitArrays || !isNeonConfigured() || !repos.orgAccess) {
    return orgScopeService.buildActorScope({ ...adminSess, role });
  }
  const dbScope = await repos.orgAccess.resolveActorScopeFromDb(adminSess);
  if (adminSess.staffId && repos.orgAccess.resolveStaffTeamAndRouteScope) {
    const tr = await repos.orgAccess.resolveStaffTeamAndRouteScope(adminSess.staffId);
    for (const id of tr.teamIds || []) dbScope.teamIds.add(String(id));
    for (const id of tr.routeIds || []) dbScope.routeIds.add(String(id));
    for (const id of tr.assignedWorkIds || []) dbScope.assignedWorkIds.add(String(id));
  }
  return dbScope;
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
    if (!isNeonPrimaryActive() && appState && Array.isArray(appState.staffList)) {
      const localStaff = appState.staffList.find(s =>
        String(s.id || '').toUpperCase() === String(sess.staffId || sess.staffCode || '').toUpperCase() ||
        String(s.staff_code || '').toUpperCase() === String(sess.staffCode || sess.staffId || '').toUpperCase()
      );
      if (localStaff && !staffCapabilityService.isStaffActiveRecord(localStaff)) {
        revokeStaffSession(token);
        return { userType: 'staff', inactive: true, valid: false };
      }
    }
    return sess;
  }
  const staffMem = getValidStaffSession(token);
  if (staffMem) {
    if (!isNeonPrimaryActive() && appState && Array.isArray(appState.staffList)) {
      const localStaff = appState.staffList.find(s =>
        String(s.id || '').toUpperCase() === String(staffMem.staffId || staffMem.staffCode || '').toUpperCase() ||
        String(s.staff_code || '').toUpperCase() === String(staffMem.staffCode || staffMem.staffId || '').toUpperCase()
      );
      if (localStaff && !staffCapabilityService.isStaffActiveRecord(localStaff)) {
        revokeStaffSession(token);
        return { userType: 'staff', inactive: true, valid: false };
      }
    }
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

/**
 * =========================================================================
 * LOCAL STATE & SECURE INITIALIZATION
 * Plaintext passwords and PINs are strictly eliminated.
 * =========================================================================
 */
let appState = {
  staffList: [],
  customers: [],
  staffSequences: []
};

async function saveLocalData(data) {
  if (isNeonConfigured() && process.env.NODE_ENV === 'production') {
    return;
  }
  try {
    const toSave = { ...data };
    delete toSave.adminSessions;
    delete toSave.staffSessions;
    fs.writeFileSync(DATA_FILE, JSON.stringify(toSave, null, 2), 'utf8');
  } catch (err) {
    console.error('Error writing local data file:', err.message);
  }
}

function loadLocalData() {
  if (fs.existsSync(DATA_FILE)) {
    try {
      const loaded = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
      if (loaded && Array.isArray(loaded.staffList)) {
        const filtered = loaded.staffList.filter(s => {
          if (!s || !s.name) return false;
          if (/^\d+$/.test(s.name.toString().trim()) || s.name.toString().trim().length < 2) return false;
          if (!/^STF\d+/i.test((s.id || '').toString().trim())) return false;
          return true;
        });
        appState.staffList = filtered;
      }
      if (loaded && Array.isArray(loaded.customers)) {
        appState.customers = loaded.customers;
      }
      if (loaded && Array.isArray(loaded.staffSequences)) {
        appState.staffSequences = loaded.staffSequences;
      } else {
        appState.staffSequences = appState.staffSequences || [];
      }
      if (loaded && Array.isArray(loaded.serviceLogs)) {
        appState.serviceLogs = loaded.serviceLogs;
      } else {
        appState.serviceLogs = appState.serviceLogs || [];
      }
      if (loaded && Array.isArray(loaded.bookings)) {
        appState.bookings = loaded.bookings;
      } else {
        appState.bookings = appState.bookings || [];
      }
      if (loaded && loaded.staffSessions && typeof loaded.staffSessions === 'object') {
        appState.staffSessions = loaded.staffSessions;
        for (const [token, sess] of Object.entries(loaded.staffSessions)) {
          if (sess && sess.expiresAt && Date.now() <= sess.expiresAt) {
            staffSessions.set(token, sess);
          }
        }
      } else {
        appState.staffSessions = appState.staffSessions || {};
      }
      if (loaded && loaded.adminSessions && typeof loaded.adminSessions === 'object') {
        appState.adminSessions = loaded.adminSessions;
        for (const [token, sess] of Object.entries(loaded.adminSessions)) {
          if (sess && sess.expiresAt && Date.now() <= sess.expiresAt) {
            adminSessions.set(token, sess);
          }
        }
      } else {
        appState.adminSessions = appState.adminSessions || {};
      }
      // Upgrade any legacy plaintext adminPassword to scrypt hash immediately
      if (loaded && loaded.adminPassword) {
        if (!loaded.adminPasswordHash) {
          appState.adminPasswordHash = hashPasswordScrypt(loaded.adminPassword);
        }
        delete loaded.adminPassword;
        saveLocalData(loaded);
        console.log('[Security] Legacy plaintext adminPassword removed from storage and migrated to scrypt hash.');
      } else if (loaded && loaded.adminPasswordHash) {
        appState.adminPasswordHash = loaded.adminPasswordHash;
      }
    } catch (e) {
      console.error('Error reading local data file:', e);
    }
  }
}

loadLocalData();

/**
 * =========================================================================
 * STABLE CUSTOMER IDENTIFICATION & SEQUENCE MANAGEMENT (Task P2.5)
 * =========================================================================
 */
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

function getStaffSequences(staffId) {
  if (!appState.staffSequences) appState.staffSequences = [];
  const sId = (staffId || '').toString().trim().toUpperCase();
  return appState.staffSequences
    .filter(s => (s.staff_id || '').toUpperCase() === sId)
    .sort((a, b) => (a.sequence_order || 0) - (b.sequence_order || 0));
}

function saveStaffSequence(staffId, orderedCustomerIds, updatedBy) {
  if (!staffId) throw new Error('Staff ID is required to save sequence.');
  if (!Array.isArray(orderedCustomerIds)) throw new Error('Ordered customer IDs must be an array.');

  if (!appState.staffSequences) appState.staffSequences = [];
  const sId = staffId.toString().trim().toUpperCase();

  const uniqueOrderedIds = [];
  const seenIds = new Set();
  orderedCustomerIds.forEach(id => {
    const cleanId = (typeof id === 'object' && id !== null ? (id.customerId || id.customer_id || id.id) : id || '').toString().trim();
    if (cleanId && !seenIds.has(cleanId)) {
      seenIds.add(cleanId);
      uniqueOrderedIds.push(cleanId);
    }
  });

  const now = new Date().toISOString();
  const by = updatedBy || 'admin';

  const existingForStaff = appState.staffSequences.filter(s => (s.staff_id || '').toUpperCase() === sId);
  const absentSequences = existingForStaff.filter(s => !seenIds.has(s.customer_id));

  const newStaffRecords = uniqueOrderedIds.map((custId, idx) => ({
    staff_id: sId,
    customer_id: custId,
    sequence_order: idx + 1,
    updated_at: now,
    updated_by: by
  }));

  absentSequences.forEach((s, idx) => {
    newStaffRecords.push({
      staff_id: sId,
      customer_id: s.customer_id,
      sequence_order: uniqueOrderedIds.length + idx + 1,
      updated_at: s.updated_at || now,
      updated_by: s.updated_by || by
    });
  });

  appState.staffSequences = appState.staffSequences
    .filter(s => (s.staff_id || '').toUpperCase() !== sId)
    .concat(newStaffRecords);

  saveLocalData(appState);
  invalidateLiveCustomersCache();
  return newStaffRecords;
}

function resetStaffSequence(staffId) {
  if (!staffId) throw new Error('Staff ID is required to reset sequence.');
  if (!appState.staffSequences) appState.staffSequences = [];
  const sId = staffId.toString().trim().toUpperCase();

  appState.staffSequences = appState.staffSequences.filter(s => (s.staff_id || '').toUpperCase() !== sId);
  saveLocalData(appState);
  invalidateLiveCustomersCache();
  return true;
}

function applyStaffSequenceOrder(customers, staffId) {
  if (!customers || customers.length === 0) return [];
  const sId = (staffId || '').toString().trim().toUpperCase();

  const staffObj = (appState.staffList || []).find(s =>
    (s.id || '').toUpperCase() === sId ||
    (s.name || '').toLowerCase() === (staffId || '').toLowerCase()
  );
  const matchId = staffObj ? staffObj.id.toUpperCase() : sId;

  if (!appState.staffSequences) appState.staffSequences = [];
  const sequences = appState.staffSequences.filter(s =>
    (s.staff_id || '').toUpperCase() === matchId
  );

  const seqMap = new Map();
  sequences.forEach(s => {
    if (s.customer_id && !seqMap.has(s.customer_id)) {
      seqMap.set(s.customer_id, s.sequence_order);
    }
  });

  const prepared = customers.map((c, originalIdx) => {
    const custId = c.customerId || getCustomerStableId(c);
    const vehInfo = parseVehicleDetails(c.vehicle || c.vehicleNumbers);
    return {
      ...c,
      customerId: custId,
      id: custId,
      vehicleModel: c.vehicleModel || vehInfo.model,
      vehicleReg: c.vehicleReg || vehInfo.reg,
      _originalIndex: originalIdx
    };
  });

  if (seqMap.size === 0) {
    return prepared.map((c, idx) => {
      const seqNum = idx + 1;
      const seqDisplay = String(seqNum).padStart(2, '0');
      return {
        ...c,
        sequenceOrder: seqNum,
        _seq: seqDisplay,
        hasCustomSequence: false
      };
    });
  }

  const sequenced = [];
  const unsequenced = [];

  prepared.forEach(c => {
    if (seqMap.has(c.customerId)) {
      sequenced.push({
        customer: c,
        savedOrder: seqMap.get(c.customerId)
      });
    } else {
      unsequenced.push(c);
    }
  });

  sequenced.sort((a, b) => a.savedOrder - b.savedOrder);

  const orderedList = sequenced.map(item => ({ ...item.customer, hasCustomSequence: true }))
    .concat(unsequenced.map(item => ({ ...item, hasCustomSequence: false })));

  return orderedList.map((c, idx) => {
    const seqNum = idx + 1;
    const seqDisplay = String(seqNum).padStart(2, '0');
    return {
      ...c,
      sequenceOrder: seqNum,
      _seq: seqDisplay
    };
  });
}

// Automatic Startup Migration: upgrade legacy plaintext PINs to scrypt
(function migratePlaintextPins() {
  let migrated = false;
  if (appState && Array.isArray(appState.staffList)) {
    appState.staffList.forEach(s => {
      if (s && s.pin && /^\d{4,8}$/.test(s.pin.toString().trim())) {
        s.pin = hashPinScrypt(s.pin.toString().trim());
        migrated = true;
      }
    });
  }
  if (migrated) {
    saveLocalData(appState);
    console.log('[Security] Legacy plaintext staff PINs migrated to scrypt hashes.');
  }
})();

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
function mergeStaffList(remoteList) {
  if (!Array.isArray(remoteList) || remoteList.length === 0) return;
  if (!appState.staffList) appState.staffList = [];

  const validRemote = remoteList.filter(rem => {
    if (!rem || !rem.name) return false;
    const nameStr = rem.name.toString().trim();
    const idStr = (rem.id || '').toString().trim();
    if (/^\d+$/.test(nameStr) || nameStr.length < 2) return false;
    if (nameStr.startsWith('http://') || nameStr.startsWith('https://')) return false;
    if (idStr.startsWith('http://') || idStr.startsWith('https://')) return false;
    if (!/^STF\d+/i.test(idStr) && !/^[a-zA-Z0-9_-]+$/.test(idStr)) return false;
    return true;
  });

  validRemote.forEach(rem => {
    const rId = (rem.id || '').toUpperCase();
    const rName = rem.name.trim().toLowerCase();
    const idx = appState.staffList.findIndex(loc =>
      (loc.id && loc.id.toUpperCase() === rId) ||
      (loc.name && loc.name.trim().toLowerCase() === rName)
    );

    const loc = idx >= 0 ? appState.staffList[idx] : null;
    const existingPin = loc ? (loc.pin || '') : '';
    let incomingPin = (rem.pin || '').toString().trim();

    let finalPin = '';

    if (incomingPin && incomingPin.toUpperCase() !== '[PROTECTED]' && isValidCredentialFormat(incomingPin)) {
      finalPin = /^\d{4,6}$/.test(incomingPin) ? hashPinScrypt(incomingPin) : incomingPin;
    } else if (existingPin && isValidCredentialFormat(existingPin)) {
      finalPin = existingPin;
    }

    const rawStaffPhone = rem.phone || (idx >= 0 ? appState.staffList[idx].phone : '') || '';
    const cleanStaffPhone = isValidIndianMobile(rawStaffPhone) ? normalizeIndianMobile(rawStaffPhone) : rawStaffPhone;

    if (idx >= 0) {
      const oldPhone = loc.phone || '';
      const oldActive = loc.active !== false;
      const newActive = rem.active !== undefined ? (rem.active === true || rem.active === 'Yes' || rem.active === 'Active') : (loc.active !== undefined ? loc.active : true);
      const oldPhoneNorm = (oldPhone || '').replace(/\D/g, '').slice(-10);
      const cleanPhoneNorm = (cleanStaffPhone || '').replace(/\D/g, '').slice(-10);
      if ((oldPhoneNorm && cleanPhoneNorm && oldPhoneNorm !== cleanPhoneNorm) || (oldActive && !newActive)) {
        revokeAllStaffSessionsForId(loc.id);
      }
      const staffPhotoUrl = rem.photoUrl || rem.photo_url || (idx >= 0 ? (appState.staffList[idx].photoUrl || appState.staffList[idx].photo_url || '') : '') || '';
      appState.staffList[idx] = {
        id: loc.id || rem.id || ('STF0' + (idx + 1)),
        name: rem.name || loc.name,
        phone: cleanStaffPhone,
        photoUrl: staffPhotoUrl,
        pin: finalPin,
        active: newActive
      };
    } else {
      const staffPhotoUrl = rem.photoUrl || rem.photo_url || '';
      appState.staffList.push({
        id: rem.id || ('STF' + String(appState.staffList.length + 1).padStart(2, '0')),
        name: rem.name,
        phone: cleanStaffPhone,
        photoUrl: staffPhotoUrl,
        pin: finalPin,
        active: rem.active !== undefined ? (rem.active === true || rem.active === 'Yes' || rem.active === 'Active') : true
      });
    }
  });

  saveLocalData(appState);
}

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
const adminRealtimeClients = new Set();

function broadcastAdminRealtimeEvent(eventType, eventData = {}) {
  const enrichedData = {
    eventId: eventData.eventId || `evt_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    type: eventType,
    category: eventData.category || (eventType === 'DAILY_CLEAN_CHANGED' ? 'daily_cleaning' : (eventType === 'SPECIAL_JOB_CHANGED' ? 'other_cleaning' : 'general')),
    tab: eventData.tab || (eventType === 'DAILY_CLEAN_CHANGED' ? 'cleanReports' : (eventType === 'SPECIAL_JOB_CHANGED' ? 'specialJobs' : '')),
    timestamp: eventData.timestamp || new Date().toISOString(),
    ...eventData
  };

  // Dispatch background Web Push to subscribed admin devices even when 0 browser tabs are open
  adminPushService.sendPushToAllAdmins(eventType, enrichedData).catch(() => {});

  if (adminRealtimeClients.size === 0) return;
  const payload = JSON.stringify({
    type: eventType,
    data: enrichedData,
    timestamp: enrichedData.timestamp
  });
  const sseMessage = `event: message\ndata: ${payload}\n\n`;
  for (const clientRes of adminRealtimeClients) {
    try {
      clientRes.write(sseMessage);
    } catch (err) {
      adminRealtimeClients.delete(clientRes);
    }
  }
}

async function emitAdminNotification(opts = {}) {
  if (!isNeonConfigured() || !repos.notifications || typeof repos.notifications.createNotification !== 'function') {
    return null;
  }
  try {
    const ready = await repos.notifications.checkReadiness();
    if (!ready) return null;
    const created = await repos.notifications.createNotification(opts);
    if (created && created.notification && !created.deduped) {
      broadcastAdminRealtimeEvent('ADMIN_NOTIFICATION', {
        notificationId: created.notification.id,
        category: created.notification.category,
        severity: created.notification.severity,
        title: created.notification.title
      });
    }
    return created;
  } catch (err) {
    console.warn('[Notification] Non-blocking emit skipped:', err.message);
    return null;
  }
}

async function broadcastAuthoritativeDailyCleanEvent(action, details = {}) {
  try {
    if (details.idempotent) return;
    let staffName = details.staffName || null;
    let staffCode = details.staffCode || null;
    let customerName = details.customerName || null;
    let vehicleNumber = details.vehicleNumber || null;
    let serviceName = details.serviceName || 'Daily Car Cleaning';
    let status = details.status || (action === 'car_not_present' ? 'car_not_present' : 'completed');
    const logId = details.logId || details.reportId || (details.log && details.log.id);

    if (isNeonConfigured() && logId) {
      try {
        const enriched = await repos.dccDailyJobs.findById(logId);
        if (enriched) {
          staffName = enriched.staff_name || staffName;
          staffCode = enriched.staff_code || staffCode;
          customerName = enriched.customer_name || customerName;
          vehicleNumber = enriched.registration_no || vehicleNumber;
          status = enriched.status || status;
          if (enriched.package_name) serviceName = enriched.package_name;
        }
      } catch (dbErr) {
        // Fall back gracefully
      }
    } else if (appState && logId) {
      const l = (appState.serviceLogs || []).find(x => x.id === logId) || details.log;
      if (l) {
        const s = (appState.staffList || []).find(st => st.id === l.staff_id || st.phone === l.staff_id);
        if (s) {
          staffName = s.name;
          staffCode = s.id;
        }
        if (l.customerName) customerName = l.customerName;
        if (l.registrationNo || l.vehicleNumber) vehicleNumber = l.registrationNo || l.vehicleNumber;
        if (l.status) status = l.status;
      }
    }

    const isException = action === 'car_not_present' || action === 'customer_absent' || status === 'car_not_present' || details.isCarNotPresent;
    const effectiveAction = isException ? 'car_not_present' : (action || 'recorded');

    const eventData = {
      eventId: details.clientMutationId ? `evt_dcc_${details.clientMutationId}` : `evt_dcc_${logId || Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      category: 'daily_cleaning',
      action: effectiveAction,
      staffName: staffName || details.staffName || 'Staff Member',
      staffCode: staffCode || details.staffCode || '',
      customerName: customerName || details.customerName || 'Customer',
      vehicleNumber: vehicleNumber || details.vehicleNumber || '',
      serviceName: serviceName,
      recordId: logId || '',
      reportId: logId || '',
      logId: logId || '',
      log: details.log || null,
      clientMutationId: details.clientMutationId || null,
      status: status,
      serviceDate: details.serviceDate || repos.dccDailyJobs?.computeIstServiceDate?.(new Date().toISOString()) || new Date().toISOString().split('T')[0],
      tab: 'cleanReports',
      timestamp: new Date().toISOString(),
      isStaffAction: Boolean(details.isStaffAction !== false)
    };
    broadcastAdminRealtimeEvent('DAILY_CLEAN_CHANGED', eventData);
  } catch (err) {
    console.error('broadcastAuthoritativeDailyCleanEvent error:', err.message);
  }
}

async function broadcastAuthoritativeSpecialJobEvent(action, details = {}) {
  try {
    if (details.idempotent) return;
    const jobId = details.jobId || (details.job && details.job.id);
    let staffName = details.staffName || null;
    let staffCode = details.staffCode || null;
    let customerName = details.customerName || null;
    let vehicleNumber = details.vehicleNumber || null;
    let serviceName = details.serviceName || null;
    let status = details.status || (action === 'started' ? 'in_progress' : (action === 'completed' ? 'completed' : action));

    if (isNeonConfigured() && jobId) {
      try {
        const enriched = await repos.serviceJobs.findById(jobId);
        if (enriched) {
          staffName = enriched.assigned_staff_name || staffName;
          staffCode = enriched.assigned_staff_code || staffCode;
          customerName = enriched.customer_name || customerName;
          vehicleNumber = enriched.registration_no || vehicleNumber;
          serviceName = enriched.service_type || serviceName;
          if (!details.status && action !== 'started' && action !== 'completed') {
            status = enriched.status || status;
          }
        }
      } catch (dbErr) {
        // Fall back gracefully
      }
    } else if (appState && jobId) {
      const j = (appState.serviceJobs || []).find(x => x.id === jobId) || details.job;
      if (j) {
        staffName = j.assigned_staff_name || j.staffName || staffName;
        staffCode = j.assigned_staff_code || j.staffId || staffCode;
        customerName = j.customer_name || j.customerName || customerName;
        vehicleNumber = j.registration_no || j.vehicleNumber || vehicleNumber;
        serviceName = j.service_type || j.serviceType || serviceName;
        if (!details.status && action !== 'started' && action !== 'completed') {
          status = j.status || status;
        }
      }
    }

    const eventData = {
      eventId: details.clientMutationId ? `evt_job_${details.clientMutationId}` : `evt_job_${jobId}_${action}_${Date.now()}`,
      category: 'other_cleaning',
      action: action,
      staffName: staffName || details.staffName || 'Staff Member',
      staffCode: staffCode || details.staffCode || '',
      customerName: customerName || details.customerName || 'Customer',
      vehicleNumber: vehicleNumber || details.vehicleNumber || '',
      serviceName: serviceName || 'Special Cleaning Job',
      recordId: jobId || '',
      jobId: jobId || '',
      clientMutationId: details.clientMutationId || null,
      status: status,
      reason: details.reason || '',
      tab: 'specialJobs',
      timestamp: new Date().toISOString(),
      isStaffAction: Boolean(details.isStaffAction !== false)
    };
    broadcastAdminRealtimeEvent('SPECIAL_JOB_CHANGED', eventData);
  } catch (err) {
    console.error('broadcastAuthoritativeSpecialJobEvent error:', err.message);
  }
}

/**
 * Fetches all customer records from Neon PostgreSQL
 */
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

  const localCusts = ((appState && appState.customers) || []).filter(c => !c.isLead && c.tag !== 'lead');
  return {
    records: localCusts,
    dataSource: 'neon_postgresql',
    isLive: true,
    lastSync: new Date().toISOString()
  };
}

function getCombinedCustomerRecords() {
  return ((appState && appState.customers) || []).filter(c => !c.isLead && c.tag !== 'lead');
}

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

  const localLeads = ((appState && appState.customers) || []).filter(c => Boolean(c.isLead || c.tag === 'lead'));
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
  const staffObj = (appState.staffList || []).find(s =>
    (s.id || '').toLowerCase() === staffQuery ||
    (s.name || '').toLowerCase() === staffQuery
  );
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

  // Health check endpoint (Reporting PostgreSQL connectivity)
  if (pathname === '/health' || pathname === '/healthz' || pathname === '/ping') {
    let dbHealth = { healthy: false };
    const dbConfig = db.resolveDatabaseConfig();
    if (isNeonConfigured()) {
      try {
        dbHealth = await db.healthCheck();
      } catch (e) {
        dbHealth = { healthy: false, error: e.message };
      }
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({
      status: 'ok',
      service: 'cwp-data-app',
      domain: DOMAIN,
      database: isNeonConfigured() ? (dbHealth.database || dbConfig.databaseName || 'configured') : 'none',
      provider: dbConfig.isNeon ? 'neon_postgresql' : 'postgresql',
      databaseHealthy: dbHealth.healthy || false,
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
    const sanitized = (appState.staffList || []).map(s =>
      isAdmin ? sanitizeStaffForAdmin(s) : sanitizeStaffForPublic(s)
    );
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify(sanitized));
  }

  // GET /api/customers - Return customer records (Strictly Admin-only; fail closed on DB errors)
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
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ success: true, records }));
  }

  // GET /api/leads - Return leads records (Strictly Admin-only; fail closed on DB errors)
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

    let leads = [];
    if (isNeonConfigured()) {
      try {
        leads = await adminService.getLeads();
      } catch (e) {
        console.error('Neon getLeads error:', e.message);
        res.writeHead(500, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: false, error: 'Database error loading lead records' }));
      }
    } else {
      leads = ((appState && appState.customers) || []).filter(c => Boolean(c.isLead || c.tag === 'lead'));
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ success: true, leads }));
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
          const newId = 'LEAD-' + Date.now();
          saved = { id: newId, ...leadData, createdAt: new Date().toISOString() };
          if (appState && appState.customers) {
            appState.customers.unshift(saved);
          }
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
      } else {
        staffRow = (appState.staffList || []).find(s =>
          String(s.id || '').toUpperCase() === reqStaffRef.toUpperCase() ||
          String(s.staff_code || '').toUpperCase() === reqStaffRef.toUpperCase()
        ) || null;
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
  // MAIN API POST ROUTE (/api or /)
  // =========================================================================
  if (req.method === 'POST' && (pathname === '/api' || pathname === '/')) {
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
        req.destroy();
        res.writeHead(413, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: false, error: 'Payload too large (max 15MB)' }));
      }
      body += chunk;
    });
    req.on('end', async () => {
      if (aborted) return;
      try {
        let payload = {};
        if (body) {
          payload = JSON.parse(body);
        }

        // Centralized Pre-Dispatch Security Gate (Default-Deny, Strict Bearer Precedence, CSRF & Role Enforcement)
        const gate = await securityPolicyService.enforcePostApiPolicy(req, payload, {
          resolveAdminSession,
          resolveStaffSession
        });
        if (!gate.allowed) {
          res.writeHead(gate.status || 403, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify(gate.body));
        }

        const centralAuth = gate.auth;
        const token = centralAuth.token || '';
        const getAdminActor = () => (centralAuth.adminSess && (centralAuth.adminSess.adminUsername || centralAuth.adminSess.username || centralAuth.adminSess.adminId)) || 'admin';
        const enforceStaffAdminAction = async (permission, { businessUnitId = null, cityId = null, targetStaffRef = null } = {}) => {
          const adminScope = await resolvePostApiAdminScope(centralAuth.adminSess);
          if (!adminScope) return { ok: false, status: 401, error: 'Admin session required.' };
          const baseEval = orgScopeService.evaluatePermission(adminScope, permission, {
            businessUnitId: businessUnitId || null,
            cityId: cityId || null
          });
          if (!baseEval.allowed) {
            return { ok: false, status: 403, error: baseEval.reason || `Forbidden: missing permission '${permission}'.` };
          }
          if (targetStaffRef && !adminScope.isSuperadmin && isNeonConfigured()) {
            const ref = String(targetStaffRef).trim();
            const existing = /^[0-9a-f]{8}-[0-9a-f]{4}/i.test(ref)
              ? await repos.staff.findById(ref)
              : await repos.staff.findByStaffCode(ref);
            if (existing) {
              const targetEval = orgScopeService.evaluatePermission(adminScope, permission, {
                businessUnitId: existing.business_unit_id || null,
                cityId: existing.city_id || null
              });
              if (!targetEval.allowed) {
                return { ok: false, status: 403, error: targetEval.reason || 'Forbidden: staff member is outside your authorized BU/City scope.' };
              }
            }
          }
          return { ok: true, scope: adminScope };
        };
        const enforceCustomerAdminAction = async (permission, { businessUnitId = null, cityId = null, targetCustomerRef = null } = {}) => {
          const adminScope = await resolvePostApiAdminScope(centralAuth.adminSess);
          if (!adminScope) return { ok: false, status: 401, error: 'Admin session required.' };
          const baseEval = orgScopeService.evaluatePermission(adminScope, permission, {
            businessUnitId: businessUnitId || null,
            cityId: cityId || null
          });
          if (!baseEval.allowed) {
            return { ok: false, status: 403, code: baseEval.code || 'ROLE_PERMISSION_DENIED', error: baseEval.reason || `Forbidden: missing permission '${permission}'.` };
          }
          if (targetCustomerRef && !adminScope.isSuperadmin && isNeonConfigured()) {
            const ref = String(targetCustomerRef).trim();
            const existing = await repos.customers.findById(ref);
            if (existing) {
              const missingBu = adminScope.businessUnitIds && adminScope.businessUnitIds.size > 0 && !existing.business_unit_id;
              const missingCity = adminScope.role === 'city_manager' && !existing.city_id;
              if (missingBu || missingCity || isRecordOutsideAdminScope(adminScope, existing)) {
                return { ok: false, status: 403, code: 'ORG_SCOPE_DENIED', error: 'Forbidden: Customer is outside your assigned organizational scope' };
              }
            }
          }
          return { ok: true, scope: adminScope };
        };

        // 0. Built-in First-Party CAPTCHA Challenge Endpoint
        if (payload.action === 'getAdminCaptcha') {
          const clientIp = getClientIp(req);
          const username = (payload.username || 'admin').toString().trim();
          const challenge = adminSecurityService.generateCaptchaChallenge({ clientIp, username });
          if (!challenge.success) {
            res.writeHead(429, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify(challenge));
          }
          await adminSecurityService.logSecurityEvent({
            eventType: 'captcha_triggered',
            actor: username,
            ipAddress: clientIp,
            userAgent: req.headers['user-agent'],
            summary: 'Security verification challenge issued for admin login.',
            isNeon: isNeonConfigured()
          });
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify(challenge));
        }

        // 1. Admin Authentication Handler (Hardened: Multi-dim Rate Limit, CAPTCHA, Trusted Device, HttpOnly Cookies)
        if (payload.action === 'verifyAdminPassword') {
          const clientIp = getClientIp(req);
          const username = (payload.username || 'admin').toString().trim();
          const userAgent = req.headers['user-agent'] || '';
          const isAuto = !!payload.isAuto;
          const neonActive = isNeonConfigured();

          const deviceRecognition = await adminSecurityService.recognizeTrustedDevice({ req, isNeon: neonActive });
          const rateCheck = adminSecurityService.checkAdminLoginRateLimit({
            clientIp,
            username,
            hasTrustedDevice: deviceRecognition.recognized
          });

          if (!rateCheck.allowed) {
            await adminSecurityService.logSecurityEvent({
              eventType: 'rate_limit_triggered',
              actor: username,
              ipAddress: clientIp,
              userAgent,
              summary: `Admin login throttled (${rateCheck.reason || 'rate_limit'}).`,
              isNeon: neonActive
            });
            res.writeHead(429, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({
              success: false,
              rateLimited: true,
              remainingSec: rateCheck.remainingSec,
              captchaRequired: true,
              error: rateCheck.error
            }));
          }

          if (rateCheck.progressiveDelayMs > 0) {
            await new Promise(r => setTimeout(r, rateCheck.progressiveDelayMs));
          }

          adminSecurityService.beginAdminLoginAttempt(clientIp, username);
          try {
            // Adaptive CAPTCHA validation when required
            if (rateCheck.captchaRequired) {
              const hasAnswer = payload.captchaId && payload.captchaAnswer !== undefined && String(payload.captchaAnswer).trim() !== '';
              if (!hasAnswer) {
                const freshCap = adminSecurityService.generateCaptchaChallenge({ clientIp, username });
                await adminSecurityService.logSecurityEvent({
                  eventType: 'captcha_triggered',
                  actor: username,
                  ipAddress: clientIp,
                  userAgent,
                  summary: 'Adaptive security challenge required before login.',
                  isNeon: neonActive
                });
                res.writeHead(403, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify({
                  success: false,
                  captchaRequired: true,
                  captcha: freshCap.success ? freshCap : null,
                  error: 'Security verification challenge is required to continue.'
                }));
              }

              const capCheck = adminSecurityService.verifyCaptchaChallenge({
                challengeId: payload.captchaId,
                answer: payload.captchaAnswer,
                clientIp,
                username
              });
              if (!capCheck.valid) {
                adminSecurityService.recordAdminLoginFailure({ clientIp, username });
                const freshCap = adminSecurityService.generateCaptchaChallenge({ clientIp, username });
                await adminSecurityService.logSecurityEvent({
                  eventType: 'captcha_failed',
                  actor: username,
                  ipAddress: clientIp,
                  userAgent,
                  summary: `Security challenge failed (${capCheck.reason}).`,
                  isNeon: neonActive
                });
                res.writeHead(403, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify({
                  success: false,
                  captchaRequired: true,
                  captcha: freshCap.success ? freshCap : null,
                  error: capCheck.error
                }));
              }
            }

            const inputPass = (payload.password || '').trim();
            if (!inputPass) {
              if (!isAuto) adminSecurityService.recordAdminLoginFailure({ clientIp, username });
              res.writeHead(401, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({
                success: false,
                error: 'Invalid administrator credentials.'
              }));
            }

            const uaMeta = adminSecurityService.parseUserAgent(userAgent);
            const isHttps = adminSecurityService.isHttpsRequest(req);
            const existingCookies = adminSecurityService.parseCookies(req);
            const oldSessToken = existingCookies[adminSecurityService.COOKIE_SESSION] || '';

            const finalizeAdminLogin = async ({ sessionToken, adminId, adminUsername, adminRole }) => {
              adminSecurityService.resetAdminLoginRateLimit({ clientIp, username });

              // Session rotation: revoke any prior admin session token on this browser
              if (oldSessToken && oldSessToken !== sessionToken) {
                revokeAdminSession(oldSessToken);
                if (neonActive) {
                  try { await authService.logout(oldSessToken, 'session_rotation'); } catch (e) {}
                }
              }

              // Register or touch trusted device
              const devRes = await adminSecurityService.registerOrTouchTrustedDevice({
                req,
                adminId: adminId || null,
                ipAddress: clientIp,
                userAgent,
                isNeon: neonActive
              });

              const csrfToken = crypto.randomBytes(24).toString('hex');
              const sessMaxAge = Math.floor(adminSecurityService.ADMIN_ABSOLUTE_TTL_MS / 1000);
              const devMaxAge = Math.floor(adminSecurityService.TRUSTED_DEVICE_TTL_MS / 1000);

              adminSecurityService.appendSetCookie(res, adminSecurityService.buildCookieHeader(
                adminSecurityService.COOKIE_SESSION,
                sessionToken,
                { httpOnly: true, sameSite: 'Lax', maxAge: sessMaxAge, secure: isHttps }
              ));
              adminSecurityService.appendSetCookie(res, adminSecurityService.buildCookieHeader(
                adminSecurityService.COOKIE_CSRF,
                csrfToken,
                { httpOnly: false, sameSite: 'Lax', maxAge: sessMaxAge, secure: isHttps }
              ));
              if (devRes && devRes.rawToken) {
                adminSecurityService.appendSetCookie(res, adminSecurityService.buildCookieHeader(
                  adminSecurityService.COOKIE_DEVICE,
                  devRes.rawToken,
                  { httpOnly: true, sameSite: 'Lax', maxAge: devMaxAge, secure: isHttps }
                ));
                await adminSecurityService.logSecurityEvent({
                  eventType: 'device_registered',
                  actor: adminUsername,
                  ipAddress: clientIp,
                  userAgent,
                  summary: `Trusted device registered (${uaMeta.deviceLabel}).`,
                  isNeon: neonActive
                });
              }

              await adminSecurityService.logSecurityEvent({
                eventType: 'login_success',
                actor: adminUsername,
                ipAddress: clientIp,
                userAgent,
                summary: `Admin signed in (${uaMeta.deviceLabel}${deviceRecognition.recognized ? ', recognized device' : ', new device'}).`,
                isNeon: neonActive
              });

              res.writeHead(200, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({
                success: true,
                token: sessionToken,
                csrfToken,
                expiresIn: SESSION_TTL_MS / 1000,
                deviceRecognized: !!deviceRecognition.recognized,
                user: {
                  username: adminUsername,
                  role: adminRole,
                  userType: 'admin'
                }
              }));
            };

            if (neonActive) {
              try {
                const authRes = await authService.loginAdmin({
                  username,
                  password: inputPass,
                  ipAddress: clientIp,
                  userAgent,
                  deviceLabel: uaMeta.deviceLabel,
                  browser: uaMeta.browser,
                  os: uaMeta.os,
                  trustedDeviceId: deviceRecognition.device ? deviceRecognition.device.id : null
                });
                if (authRes && authRes.success) {
                  const adminUsername = (authRes.admin && authRes.admin.username) || authRes.username || 'admin';
                  const adminRole = (authRes.admin && authRes.admin.role) || authRes.role || 'superadmin';
                  recordAdminSession(authRes.token, {
                    username: adminUsername,
                    role: adminRole,
                    adminId: authRes.adminId || null,
                    createdAt: Date.now(),
                    lastActivityAt: Date.now(),
                    expiresAt: Date.now() + SESSION_TTL_MS,
                    deviceLabel: uaMeta.deviceLabel,
                    browser: uaMeta.browser,
                    os: uaMeta.os,
                    trustedDeviceId: deviceRecognition.device ? deviceRecognition.device.id : null
                  });
                  return await finalizeAdminLogin({
                    sessionToken: authRes.token,
                    adminId: authRes.adminId || null,
                    adminUsername,
                    adminRole
                  });
                }
              } catch (authErr) {
                console.error('[AdminAuth] Neon loginAdmin error (fail closed):', authErr.message);
              }
            }

            // Fallback local mode verification ONLY when Neon is not configured
            if (!neonActive) {
              const isMatch = verifyAdminPasswordNode(inputPass);
              if (isMatch) {
                const sessionToken = 'adm_' + crypto.randomBytes(32).toString('hex');
                recordAdminSession(sessionToken, {
                  username: 'admin',
                  role: 'superadmin',
                  createdAt: Date.now(),
                  lastActivityAt: Date.now(),
                  expiresAt: Date.now() + SESSION_TTL_MS,
                  deviceLabel: uaMeta.deviceLabel,
                  browser: uaMeta.browser,
                  os: uaMeta.os,
                  trustedDeviceId: deviceRecognition.device ? deviceRecognition.device.id : null
                });
                return await finalizeAdminLogin({
                  sessionToken,
                  adminId: null,
                  adminUsername: 'admin',
                  adminRole: 'superadmin'
                });
              }
            }

            if (!isAuto) {
              const failInfo = adminSecurityService.recordAdminLoginFailure({ clientIp, username });
              await adminSecurityService.logSecurityEvent({
                eventType: 'login_failed',
                actor: username,
                ipAddress: clientIp,
                userAgent,
                summary: `Failed admin login attempt (${uaMeta.deviceLabel}).`,
                isNeon: neonActive
              });

              if (!hasAdminPasswordConfigured()) {
                res.writeHead(401, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify({
                  success: false,
                  error: 'Admin authentication is not configured on the server.'
                }));
              }

              let nextCaptcha = null;
              if (failInfo.captchaRequired && !failInfo.locked) {
                const cap = adminSecurityService.generateCaptchaChallenge({ clientIp, username });
                if (cap.success) nextCaptcha = cap;
              }

              res.writeHead(failInfo.locked ? 429 : 401, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({
                success: false,
                rateLimited: failInfo.locked,
                captchaRequired: failInfo.captchaRequired,
                captcha: nextCaptcha,
                error: failInfo.locked
                  ? 'Too many failed login attempts. Please try again in 5 minute(s).'
                  : 'Invalid administrator credentials.'
              }));
            }

            res.writeHead(401, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({
              success: false,
              error: 'Invalid administrator credentials.'
            }));
          } finally {
            adminSecurityService.endAdminLoginAttempt(clientIp, username);
          }
        }

        // 2. Admin Logout / Explicit Token & Cookie Revocation
        if (payload.action === 'logoutAdmin') {
          const clientIp = getClientIp(req);
          const isHttps = adminSecurityService.isHttpsRequest(req);
          revokeAdminSession(token);
          if (isNeonConfigured()) {
            try {
              await authService.logout(token, 'user_logout');
            } catch (logoutErr) {
              console.warn('[Neon] Admin logout revocation warning:', logoutErr.message);
            }
          }
          await adminSecurityService.logSecurityEvent({
            eventType: 'logout',
            actor: 'admin',
            ipAddress: clientIp,
            userAgent: req.headers['user-agent'],
            summary: 'Admin signed out and session revoked.',
            isNeon: isNeonConfigured()
          });
          adminSecurityService.appendSetCookie(res, adminSecurityService.buildCookieHeader(
            adminSecurityService.COOKIE_SESSION, '', { httpOnly: true, sameSite: 'Lax', maxAge: 0, secure: isHttps }
          ));
          adminSecurityService.appendSetCookie(res, adminSecurityService.buildCookieHeader(
            adminSecurityService.COOKIE_CSRF, '', { httpOnly: false, sameSite: 'Lax', maxAge: 0, secure: isHttps }
          ));
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: true, message: 'Admin session revoked successfully.' }));
        }

        // 3. Staff Verification & Session Issuance (Supports Registered Phone + 6-Digit PIN)
        if (payload.action === 'verifyStaffPin') {
          const clientIp = getClientIp(req);
          const rawInputPhone = (payload.phone || payload.mobile || payload.staffPhone || '').toString().trim();
          const cleanPhone = isValidIndianMobile(rawInputPhone)
            ? normalizeIndianMobile(rawInputPhone)
            : rawInputPhone.replace(/[^0-9]/g, '').slice(-10);
          const staffId = (payload.staffId || '').toString().trim();
          const pin = (payload.pin || '').toString().trim();
          const deviceId = (payload.deviceId || payload.device_id || '').toString().trim();

          const rateKey = cleanPhone || staffId;

          // Check Rate Limiting
          const rateCheck = checkRateLimit(clientIp, rateKey);
          if (!rateCheck.allowed) {
            res.writeHead(429, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({
              success: false,
              rateLimited: true,
              error: rateCheck.error
            }));
          }

          if ((!cleanPhone && !staffId) || !pin) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'पंजीकृत मोबाइल नंबर और 6-अंकों का पिन दोनों आवश्यक हैं।' }));
          }

          if (isNeonPrimaryActive()) {
            try {
              const authRes = await authService.loginStaff({
                identifier: cleanPhone || staffId,
                pin,
                ipAddress: clientIp,
                userAgent: req.headers['user-agent'],
                deviceId
              });

              if (authRes.sessionConflict) {
                res.writeHead(409, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify(authRes));
              }

              if (authRes.success) {
                clearRateLimit(clientIp, rateKey);
                const sCode = authRes.staffCode || (authRes.staff && authRes.staff.staff_code) || staffId;
                const sName = authRes.staffName || (authRes.staff && authRes.staff.name) || '';
                const sPhone = authRes.phone || (authRes.staff && authRes.staff.phone) || '';
                const sDbId = (authRes.staff && authRes.staff.id) || authRes.staffId || sCode;

                recordStaffSession(authRes.token, {
                  staffId: sDbId,
                  staffCode: sCode,
                  staffName: sName,
                  staffPhone: sPhone,
                  deviceId: deviceId || null,
                  createdAt: Date.now(),
                  expiresAt: Date.now() + STAFF_SESSION_TTL_MS
                });
                const staffCsrf = crypto.randomBytes(24).toString('hex');
                securityPolicyService.setStaffAuthCookies(req, res, authRes.token, staffCsrf);
                res.writeHead(200, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify({
                  success: true,
                  token: authRes.token,
                  csrfToken: staffCsrf,
                  staffId: sDbId,
                  staffCode: sCode,
                  staffName: sName,
                  staffPhone: sPhone,
                  expiresAt: authRes.expiresAt
                }));
              } else if (authRes.inactive || authRes.rateLimited || (authRes.error && authRes.error.includes('PIN'))) {
                recordFailedLogin(clientIp, rateKey);
                const statusCode = authRes.inactive ? 403 : (authRes.rateLimited ? 429 : 401);
                res.writeHead(statusCode, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify(authRes));
              }
            } catch (authErr) {
              console.error('[StaffAuth] Neon verifyStaffPin error (fail closed):', authErr.message);
              res.writeHead(503, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Authentication service temporarily unavailable.' }));
            }
          }

          let staff = null;
          if (cleanPhone) {
            staff = (appState.staffList || []).find(s => {
              const p = (s.phone || '').toString().replace(/[^0-9]/g, '').slice(-10);
              return p === cleanPhone;
            });
          } else if (staffId) {
            staff = (appState.staffList || []).find(s =>
              (s.id || '').toUpperCase() === staffId.toUpperCase() ||
              (s.name || '').toLowerCase() === staffId.toLowerCase()
            );
          }

          if (!staff) {
            recordFailedLogin(clientIp, rateKey);
            res.writeHead(404, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'यह मोबाइल नंबर या स्टाफ आईडी पंजीकृत नहीं मिला।' }));
          }

          if (!staffCapabilityService.isStaffActiveRecord(staff)) {
            res.writeHead(403, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, inactive: true, error: 'आपका स्टाफ अकाउंट निष्क्रिय कर दिया गया है। कृपया अपने एडमिन से संपर्क करें।' }));
          }

          if (!staff.pin || !isValidCredentialFormat(staff.pin)) {
            res.writeHead(401, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'इस स्टाफ अकाउंट के लिए पिन सेट नहीं है। कृपया एडमिन से संपर्क करें।' }));
          }

          const isPinValid = verifyPin(pin, staff.pin);

          if (isPinValid) {
            clearRateLimit(clientIp, rateKey);

            // Active Session Shield: Protect existing active device from unauthorized takeover
            let existingLocalSess = null;
            for (const [sTok, sObj] of staffSessions.entries()) {
              if (((sObj.staffId || '').toUpperCase() === staff.id.toUpperCase() || (sObj.staffCode || '').toUpperCase() === staff.id.toUpperCase()) && Date.now() < sObj.expiresAt) {
                existingLocalSess = sObj;
                break;
              }
            }
            if (existingLocalSess) {
              const isSameDev = (deviceId && existingLocalSess.deviceId && existingLocalSess.deviceId === deviceId);
              if (!isSameDev) {
                res.writeHead(409, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify({
                  success: false,
                  sessionConflict: true,
                  error: 'यह स्टाफ अकाउंट पहले से किसी दूसरे फोन या डिवाइस पर सक्रिय है। सुरक्षा के लिए नया लॉगिन रोका गया है। कृपया पुराने फोन से लॉगआउट करें या एडमिन से रीसेट करवाएं।'
                }));
              }
            }
            revokeAllStaffSessionsForId(staff.id);

            // Migration: Upgrade legacy plaintext or SHA-256 PIN to scrypt immediately (zero displayPin write)
            if (needsRehash(staff.pin)) {
              staff.pin = hashPinScrypt(pin);
              delete staff.displayPin;
              saveLocalData(appState);
              console.log(`[Security] Plaintext/SHA-256 PIN for staff ${staff.id} upgraded to scrypt hash.`);
            }

            const staffToken = createStaffSession(staff.id, staff.name, staff.phone, deviceId || null);
            const staffCsrf = crypto.randomBytes(24).toString('hex');
            securityPolicyService.setStaffAuthCookies(req, res, staffToken, staffCsrf);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({
              success: true,
              token: staffToken,
              csrfToken: staffCsrf,
              staffId: staff.id,
              staffName: staff.name,
              phone: staff.phone || '',
              active: true
            }));
          } else {
            recordFailedLogin(clientIp, rateKey);
            res.writeHead(401, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'गलत 6-अंकों का पिन। कृपया सही पिन दर्ज करें।' }));
          }
        }

        // 4. Staff Logout / Explicit Token & Cookie Revocation
        if (payload.action === 'logoutStaff') {
          revokeStaffSession(token);
          if (isNeonPrimaryActive && isNeonPrimaryActive()) {
            try {
              await authService.logout(token);
            } catch (logoutErr) {
              console.warn('[Neon] Staff logout revocation warning:', logoutErr.message);
            }
          }
          securityPolicyService.clearStaffAuthCookies(req, res);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: true, message: 'Staff session revoked.' }));
        }

        // 5. Staff Customer Data Retrieval (Requires valid Staff Session or Admin Session)
        if (payload.action === 'getStaffData') {
          let sessFromStore = null;
          try {
            sessFromStore = await getSessionInfo(token, { rethrowOnDbError: true });
          } catch (sessErr) {
            if (sessErr && sessErr.isTransientSessionError) {
              res.writeHead(503, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({
                success: false,
                transientError: true,
                error: 'Server is reconnecting to database, please retry shortly.'
              }));
            }
            throw sessErr;
          }
          const staffSess = (sessFromStore && sessFromStore.userType === 'staff')
            ? sessFromStore
            : await resolveStaffSession(token);
          const adminSess = (sessFromStore && sessFromStore.userType === 'admin')
            ? sessFromStore
            : await resolveAdminSession(token);

          if (!staffSess && !adminSess) {
            res.writeHead(401, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({
              success: false,
              error: 'Unauthorized: Valid staff or admin session required to view staff customer data',
              unauthorized: true
            }));
          }

          let targetStaffId = '';
          if (staffSess && !adminSess) {
            const staffCode = (staffSess.staffCode || staffSess.staffId || '').toUpperCase();
            const staffUuid = (staffSess.staffId || '').toUpperCase();
            const reqStaff = (payload.staffId || '').toUpperCase();
            if (reqStaff && reqStaff !== staffCode && reqStaff !== staffUuid) {
              res.writeHead(403, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({
                success: false,
                error: 'Forbidden: Cross-staff data access denied',
                forbidden: true
              }));
            }
            targetStaffId = staffSess.staffCode || staffSess.staffId;
          } else if (adminSess) {
            targetStaffId = payload.staffId || 'STF01';
          }

          const clientVersion = String(payload.version || (req.headers['if-none-match'] || '').replace(/^"|"$/g, '')).trim();

          try {
            if (isNeonPrimaryActive()) {
              const staffData = await staffPortalService.getStaffData(targetStaffId);
              const currentVersion = staffData.version || computeStaffDataVersion(staffData);
              staffData.version = currentVersion;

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
                  dataSource: staffData.dataSource,
                  isLive: staffData.isLive,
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
                dataSource: staffData.dataSource,
                isLive: staffData.isLive,
                lastSync: staffData.lastSync
              }));
            }

            staffData.unchanged = false;
            res.writeHead(200, {
              'Content-Type': 'application/json',
              'ETag': `"${currentVersion}"`
            });
            return res.end(JSON.stringify(staffData));
          } catch (liveErr) {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ error: 'Failed to retrieve staff customer data: ' + liveErr.message }));
          }
        }

        if (payload.action === 'getStaffServiceHistory') {
          const staffSess = await resolveStaffSession(token);
          const adminSess = await resolveAdminSession(token);
          if (!staffSess && !adminSess) {
            res.writeHead(401, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Unauthorized: Valid staff or admin session required' }));
          }
          let targetStaffId = payload.staffId || '';
          if (staffSess && !adminSess) {
            const staffCode = (staffSess.staffCode || staffSess.staffId || '').toUpperCase();
            const staffUuid = (staffSess.staffId || '').toUpperCase();
            const reqStaff = String(targetStaffId || '').toUpperCase();
            if (reqStaff && reqStaff !== staffCode && reqStaff !== staffUuid) {
              res.writeHead(403, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Forbidden: Cross-staff history access denied' }));
            }
            targetStaffId = staffSess.staffCode || staffSess.staffId;
          }
          if (!targetStaffId) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'staffId is required' }));
          }
          try {
            const result = await staffPortalService.getStaffServiceHistory(targetStaffId, {
              dateFrom: payload.dateFrom || null,
              dateTo: payload.dateTo || null,
              serviceCategory: payload.serviceCategory || payload.category || null,
              limit: payload.limit ? parseInt(payload.limit, 10) : 100,
              offset: payload.offset ? parseInt(payload.offset, 10) : 0
            });
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, ...result }));
          } catch (err) {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        // 5B. Staff Attendance (Check-In / Check-Out & Admin Attendance / Locations)
        if (payload.action === 'getStaffAttendanceStatus') {
          const staffSess = await resolveStaffSession(token);
          if (!staffSess) {
            res.writeHead(401, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Unauthorized: Valid staff session required' }));
          }
          try {
            const staffId = staffSess.staffCode || staffSess.staffId;
            const result = await staffAttendanceService.getStaffAttendanceStatus(staffId);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify(result));
          } catch (err) {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        if (payload.action === 'submitStaffCheckIn') {
          const staffSess = await resolveStaffSession(token);
          if (!staffSess) {
            res.writeHead(401, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Unauthorized: Valid staff session required' }));
          }
          try {
            const staffId = staffSess.staffCode || staffSess.staffId;
            const result = await staffAttendanceService.submitStaffCheckIn({
              staffId,
              photoBase64: payload.photoBase64,
              mimeType: payload.mimeType || 'image/jpeg',
              latitude: payload.latitude,
              longitude: payload.longitude,
              accuracyMeters: payload.accuracyMeters,
              deviceId: payload.deviceId || staffSess.deviceId || null,
              uploadPhotoFn: uploadToCloudinary
            });
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify(result));
          } catch (err) {
            res.writeHead(err.statusCode || 400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({
              success: false,
              error: err.message,
              code: err.code || undefined,
              geofence: err.details?.geofence || undefined
            }));
          }
        }

        if (payload.action === 'submitStaffCheckOut') {
          const staffSess = await resolveStaffSession(token);
          if (!staffSess) {
            res.writeHead(401, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Unauthorized: Valid staff session required' }));
          }
          try {
            const staffId = staffSess.staffCode || staffSess.staffId;
            const result = await staffAttendanceService.submitStaffCheckOut({
              staffId,
              photoBase64: payload.photoBase64,
              mimeType: payload.mimeType || 'image/jpeg',
              latitude: payload.latitude,
              longitude: payload.longitude,
              accuracyMeters: payload.accuracyMeters,
              deviceId: payload.deviceId || staffSess.deviceId || null,
              outsideConfirmed: Boolean(payload.outsideConfirmed),
              uploadPhotoFn: uploadToCloudinary
            });
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify(result));
          } catch (err) {
            res.writeHead(err.statusCode || 400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({
              success: false,
              error: err.message,
              code: err.code || undefined,
              geofence: err.details?.geofence || undefined
            }));
          }
        }

        if (payload.action === 'adminResolveMapsUrl') {
          const adminSess = await resolveAdminSession(token);
          if (!adminSess) {
            res.writeHead(401, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Unauthorized: Admin session required' }));
          }
          try {
            const result = await staffAttendanceService.resolveMapsUrl(payload.url);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify(result));
          } catch (err) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        if (payload.action === 'adminGetAttendanceLocations') {
          const adminSess = await resolveAdminSession(token);
          if (!adminSess) {
            res.writeHead(401, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Unauthorized: Admin session required' }));
          }
          try {
            const result = await staffAttendanceService.adminGetAttendanceLocations();
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify(result));
          } catch (err) {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        if (payload.action === 'adminSaveAttendanceLocation') {
          const adminSess = await resolveAdminSession(token);
          if (!adminSess) {
            res.writeHead(401, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Unauthorized: Admin session required' }));
          }
          try {
            const adminUser = adminSess.username || adminSess.adminName || 'admin';
            const result = await staffAttendanceService.adminSaveAttendanceLocation(payload, adminUser);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify(result));
          } catch (err) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        if (payload.action === 'adminDeleteAttendanceLocation') {
          const adminSess = await resolveAdminSession(token);
          if (!adminSess) {
            res.writeHead(401, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Unauthorized: Admin session required' }));
          }
          try {
            const result = await staffAttendanceService.adminDeleteAttendanceLocation(payload.id);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify(result));
          } catch (err) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        if (payload.action === 'adminGetStaffAttendance') {
          const adminSess = await resolveAdminSession(token);
          if (!adminSess) {
            res.writeHead(401, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Unauthorized: Admin session required' }));
          }
          try {
            const result = await staffAttendanceService.adminGetStaffAttendance({
              startDate: payload.startDate || null,
              endDate: payload.endDate || null,
              staffId: payload.staffId || 'all',
              geofenceFilter: payload.geofenceFilter || 'all'
            });
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({
              ...result,
              records: Array.isArray(result.records) ? result.records : (result.logs || [])
            }));
          } catch (err) {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        if (payload.action === 'adminUpdateAttendanceStatus') {
          const adminSess = await resolveAdminSession(token);
          if (!adminSess) {
            res.writeHead(401, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Unauthorized: Admin session required' }));
          }
          try {
            const adminUser = adminSess.username || adminSess.adminName || 'admin';
            const result = await staffAttendanceService.adminUpdateAttendanceStatus({
              staffId: payload.staffId,
              attendanceDate: payload.attendanceDate,
              status: payload.status,
              adminNote: payload.adminNote || null,
              updatedBy: adminUser
            });
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify(result));
          } catch (err) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        // 6. Staff List Handler (Public list has no PIN or Phone; Admin gets sanitized list with hasPin)
        if (payload.action === 'getStaffList') {
          const adminSess = centralAuth.adminSess || await resolveAdminSession(token);
          const isAdmin = !!adminSess;
          if (isNeonConfigured()) {
            try {
              let staffList = await adminService.getStaffList({ isAdmin });
              if (payload.activeOnly || payload.active === true || payload.active === 'true') {
                staffList = staffList.filter(s => s.active === true || s.isActive === true || s.active === 'Yes');
              }
              if (payload.capability || payload.serviceType) {
                const cap = String(payload.capability || payload.serviceType).toLowerCase().trim();
                staffList = staffList.filter(s => staffCapabilityService.hasServiceCapability(s, cap));
              }
              const sanitized = staffList.map(s =>
                isAdmin ? sanitizeStaffForAdmin(s) : sanitizeStaffForPublic(s)
              );
              res.writeHead(200, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify(isAdmin ? { success: true, staff: sanitized, staffList: sanitized } : sanitized));
            } catch (e) {
              console.warn('Neon getStaffList failed, falling back to local state:', e.message);
            }
          }
          let staffList = appState.staffList || [];
          if (payload.activeOnly || payload.active === true || payload.active === 'true') {
            staffList = staffList.filter(s => s.active === true || s.active === 'Yes');
          }
          if (payload.capability || payload.serviceType) {
            const cap = String(payload.capability || payload.serviceType).toLowerCase().trim();
            staffList = staffList.filter(s => staffCapabilityService.hasServiceCapability(s, cap));
          }
          const sanitized = staffList.map(s =>
            isAdmin ? sanitizeStaffForAdmin(s) : sanitizeStaffForPublic(s)
          );
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify(isAdmin ? { success: true, staff: sanitized, staffList: sanitized } : sanitized));
        }

        // Admin: Verify Session (Protected via central security gate)
        if (payload.action === 'verifyAdminSession') {
          const adminSess = centralAuth.adminSess || await resolveAdminSession(token);
          if (!adminSess) {
            res.writeHead(401, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Unauthorized: Valid Admin session required', unauthorized: true }));
          }
          const memSess = adminSessions.get(token) || (appState.adminSessions && appState.adminSessions[token]) || {};
          const neonActive = isNeonPrimaryActive();
          const reqCookies = adminSecurityService.parseCookies(req);
          let csrfToken = (reqCookies[adminSecurityService.COOKIE_CSRF] || '').trim();
          if (!csrfToken && isAdminCookieAuth(req)) {
            csrfToken = crypto.randomBytes(24).toString('hex');
            adminSecurityService.appendSetCookie(res, adminSecurityService.buildCookieHeader(
              adminSecurityService.COOKIE_CSRF,
              csrfToken,
              {
                httpOnly: false,
                sameSite: 'Lax',
                maxAge: Math.floor(adminSecurityService.ADMIN_ABSOLUTE_TTL_MS / 1000),
                secure: adminSecurityService.isHttpsRequest(req)
              }
            ));
          }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({
            success: true,
            valid: true,
            csrfToken: csrfToken || null,
            capabilities: {
              auditLogs: neonActive
            },
            user: {
              username: adminSess.adminUsername || adminSess.username || memSess.username || 'admin',
              role: adminSess.adminRole || adminSess.role || memSess.role || 'superadmin',
              userType: 'admin',
              expiresAt: adminSess.expiresAt || memSess.expiresAt || null,
              lastActivityAt: adminSess.lastActivityAt || memSess.lastActivityAt || null,
              storageMode: neonActive ? 'neon' : 'local'
            }
          }));
        }

        // Admin: Get Staff Sequence
        if (payload.action === 'getStaffSequence') {
          const reqStaffId = (payload.staffId || '').toString().trim();
          if (!reqStaffId) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Staff ID is required.' }));
          }

          if (isNeonPrimaryActive()) {
            try {
              const seqRes = await adminService.getStaffSequence(reqStaffId);
              res.writeHead(200, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify(seqRes));
            } catch (err) {
              res.writeHead(500, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: err.message }));
            }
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
            hasCustomSequence: sequences.length > 0
          }));
        }

        // Admin: Save Staff Sequence
        if (payload.action === 'saveStaffSequence') {
          const reqStaffId = (payload.staffId || '').toString().trim();
          const sequenceList = payload.orderedCustomerIds || payload.sequence || payload.customerIds || [];
          if (!reqStaffId) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Staff ID is required.' }));
          }
          if (!Array.isArray(sequenceList)) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Sequence list must be an array.' }));
          }

          if (isNeonPrimaryActive()) {
            try {
              const saveRes = await adminService.saveStaffSequence(reqStaffId, sequenceList, 'admin');
              res.writeHead(200, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify(saveRes));
            } catch (err) {
              res.writeHead(500, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: err.message }));
            }
          }

          const updatedRecords = saveStaffSequence(reqStaffId, sequenceList, 'admin');

          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({
            success: true,
            message: 'Staff customer route sequence saved successfully.',
            sequenceCount: updatedRecords.length,
            data: updatedRecords,
            sequences: updatedRecords
          }));
        }

        // Admin: Reset Staff Sequence to Default
        if (payload.action === 'resetStaffSequence') {
          const reqStaffId = (payload.staffId || '').toString().trim();
          if (!reqStaffId) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Staff ID is required.' }));
          }

          if (isNeonConfigured()) {
            try {
              const resetRes = await adminService.resetStaffSequence(reqStaffId, 'admin');
              res.writeHead(200, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify(resetRes));
            } catch (err) {
              res.writeHead(500, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: err.message }));
            }
          }

          resetStaffSequence(reqStaffId);

          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({
            success: true,
            message: 'Customer route sequence reset to default order.'
          }));
        }

        // Admin: Get All Customers
        if (payload.action === 'getAllCustomers') {
          const authz = await enforceCustomerAdminAction('crm.customers.read', {
            businessUnitId: payload.businessUnitId || null,
            cityId: payload.cityId || null
          });
          if (!authz.ok) {
            res.writeHead(authz.status, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, code: authz.code || 'FORBIDDEN', error: authz.error }));
          }
          const forceRefresh = !!payload.forceRefresh;
          const fetchResult = await fetchAllLiveCustomers(forceRefresh);
          const allRecords = fetchResult.records || [];
          const scopedRecords = filterRecordsByAdminScope(authz.scope, allRecords).filter((rec) => {
            if (authz.scope.isSuperadmin) return true;
            if (isNeonConfigured()) {
              if (authz.scope.businessUnitIds && authz.scope.businessUnitIds.size > 0 && !(rec.businessUnitId || rec.business_unit_id)) {
                return false;
              }
              if (authz.scope.role === 'city_manager' && !(rec.cityId || rec.city_id)) {
                return false;
              }
            }
            return true;
          });
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify(scopedRecords));
        }

        // Admin: Get Leads
        if (payload.action === 'getLeads') {
          const fetchResult = await fetchLeads();
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify(fetchResult.leads || []));
        }

        // Admin: Cross-check mobile number against active Customers and Leads
        if (payload.action === 'lookupPhoneMatch') {
          const authz = await enforceCustomerAdminAction('crm.customers.read');
          if (!authz.ok) {
            res.writeHead(authz.status, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, code: authz.code || 'FORBIDDEN', error: authz.error }));
          }
          const rawPhone = (payload.phone || '').toString().trim();
          const excludeId = payload.excludeId || null;
          if (!rawPhone || !isValidIndianMobile(rawPhone)) {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, valid: false, phone: '', customer: null, lead: null }));
          }
          if (isNeonConfigured()) {
            try {
              const matchRes = await adminService.lookupPhoneMatch(rawPhone, { excludeId });
              res.writeHead(200, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify(matchRes));
            } catch (err) {
              res.writeHead(500, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: err.message }));
            }
          }
          const normPhone = normalizeIndianMobile(rawPhone);
          const allLocal = (appState && appState.customers) || [];
          const activeLocal = allLocal.filter(c => {
            if (excludeId && (c.id === excludeId || c.customerCode === excludeId)) return false;
            const cPhone = normalizeIndianMobile(c.customerNumber || c.phone || '');
            return cPhone === normPhone;
          });
          const custMatch = activeLocal.find(c => !(c.isLead || c.tag === 'lead')) || null;
          const leadMatch = activeLocal.find(c => Boolean(c.isLead || c.tag === 'lead')) || null;
          const fmt = (r) => r ? {
            id: r.id,
            customerCode: r.customerCode || null,
            name: r.customerName || r.name || '',
            phone: normPhone,
            isLead: Boolean(r.isLead || r.tag === 'lead'),
            leadStatus: r.leadStatus || r.stage || ((r.isLead || r.tag === 'lead') ? 'open' : null),
            interestedService: r.interestedService || r.serviceCategory || null
          } : null;
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({
            success: true,
            valid: true,
            phone: normPhone,
            customer: fmt(custMatch),
            lead: fmt(leadMatch)
          }));
        }

        // Admin: Convert Lead to Customer
        if (payload.action === 'convertLead') {
          const leadId = payload.leadId || (payload.customerData && payload.customerData.id);
          if (!leadId) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Lead ID is required.' }));
          }

          if (isNeonConfigured()) {
            try {
              const convertRes = await adminService.convertLeadToCustomer(leadId, payload.convertData || payload.customerData || {}, 'admin');
              invalidateLiveCustomersCache();
              res.writeHead(200, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify(convertRes));
            } catch (err) {
              res.writeHead(err.statusCode || 500, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: err.message }));
            }
          }

          // Local mode fallback
          if (!appState.customers) appState.customers = [];
          const cust = appState.customers.find(c => c.id === leadId || c.customerCode === leadId || c.customerNumber === leadId);
          if (!cust) {
            res.writeHead(404, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Lead not found in local data.' }));
          }

          const conv = payload.convertData || payload.customerData || {};
          cust.isLead = false;
          cust.leadStatus = 'converted';
          cust.tag = 'customer';
          cust.serviceCategory = conv.serviceCategory || cust.serviceCategory || 'Daily Car Cleaning';
          cust.packageType = conv.packageType || cust.packageType || 'DCC ONLY';
          cust.packageName = cust.packageType;
          cust.sheetName = (cust.serviceCategory === 'Daily Car Cleaning') ? 'Daily Clean' : 'All Other Work';
          // Carry over vehicle details from lead
          if (conv.carMake) cust.carMake = conv.carMake;
          if (conv.car_make) cust.car_make = conv.car_make;
          if (conv.carModel) cust.carModel = conv.carModel;
          if (conv.car_model) cust.car_model = conv.car_model;
          if (conv.carColor) cust.carColor = conv.carColor;
          if (conv.car_color) cust.car_color = conv.car_color;
          if (conv.vehicle) cust.vehicle = conv.vehicle;
          if (conv.vehicleDetails) cust.vehicleDetails = conv.vehicleDetails;
          if (conv.staffId) cust.staffId = conv.staffId;
          if (conv.staffName) cust.staffName = conv.staffName;
          if (conv.notes) {
            const ts = new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
            cust.notes = cust.notes ? `${cust.notes}\n[Converted ${ts}] ${conv.notes}` : `[Converted ${ts}] ${conv.notes}`;
          }
          saveLocalData(appState);
          invalidateLiveCustomersCache();
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: true, customerId: cust.id, message: 'Lead converted successfully.' }));
        }

        // Admin: Add Note to Lead
        if (payload.action === 'addLeadNote') {
          const leadId = payload.leadId;
          const noteText = payload.note || payload.notes || payload.leadNotes;
          if (!leadId || !noteText) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Lead ID and note text are required.' }));
          }

          if (isNeonConfigured()) {
            try {
              const noteRes = await adminService.addLeadNote(leadId, noteText, 'admin');
              invalidateLiveCustomersCache();
              res.writeHead(200, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify(noteRes));
            } catch (err) {
              res.writeHead(500, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: err.message }));
            }
          }

          // Local mode fallback
          if (!appState.customers) appState.customers = [];
          const cust = appState.customers.find(c => c.id === leadId || c.customerCode === leadId || c.customerNumber === leadId);
          if (!cust) {
            res.writeHead(404, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Customer not found.' }));
          }
          const ts = new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
          const formatted = `[${ts}] ${noteText.trim()}`;
          cust.leadNotes = cust.leadNotes ? `${cust.leadNotes}\n${formatted}` : formatted;
          cust.notes = cust.notes ? `${cust.notes}\n${formatted}` : formatted;
          saveLocalData(appState);
          invalidateLiveCustomersCache();
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: true, customerId: cust.id, leadNotes: cust.leadNotes, notes: cust.notes }));
        }

        // Admin: Update Lead Stage / Lifecycle Status
        if (payload.action === 'updateLeadStage') {
          const leadId = (payload.leadId || payload.id || '').toString().trim();
          const stage = (payload.stage || payload.leadStatus || 'open').toString().trim().toLowerCase();
          if (!leadId) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Lead ID is required.' }));
          }

          if (isNeonConfigured()) {
            try {
              let targetId = leadId;
              if (!/^[0-9a-f]{8}-[0-9a-f]{4}/i.test(leadId)) {
                const found = await repos.customers.findByCode(leadId);
                if (found) targetId = found.id;
              }
              const updated = await repos.customers.updateCustomer(targetId, { leadStatus: stage });
              invalidateLiveCustomersCache();
              res.writeHead(200, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: true, customerId: targetId, leadStatus: stage }));
            } catch (err) {
              res.writeHead(500, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: err.message }));
            }
          }

          // Local mode fallback
          if (!appState.customers) appState.customers = [];
          const cust = appState.customers.find(c => c.id === leadId || c.customerCode === leadId || c.customerNumber === leadId);
          if (!cust) {
            res.writeHead(404, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Lead not found in local data.' }));
          }
          cust.leadStatus = stage;
          saveLocalData(appState);
          invalidateLiveCustomersCache();
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: true, customerId: cust.id, leadStatus: stage }));
        }

        // Admin: Update Lead Details
        if (payload.action === 'updateLead') {
          const leadData = payload.leadData || payload.customerData || {};
          const leadId = (payload.leadId || payload.id || leadData.id || leadData.customerId || '').toString().trim();
          if (!leadId) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Lead ID is required for update.' }));
          }

          const rawName = (leadData.customerName || leadData.name || '').toString().trim();
          if (!rawName) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Lead name is required.' }));
          }

          const rawPhone = (leadData.customerNumber || leadData.phone || '').toString().trim();
          let normPhone = '';
          if (rawPhone) {
            if (!isValidIndianMobile(rawPhone)) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({
                success: false,
                error: 'Please enter a valid 10-digit Indian mobile number (starting with 6, 7, 8, or 9).'
              }));
            }
            normPhone = normalizeIndianMobile(rawPhone);
          }

          const photoObj = leadData.photoFile || leadData.photoData;
          if (photoObj && photoObj.base64) {
            try {
              const uploadedUrl = await uploadToCloudinary(photoObj);
              if (uploadedUrl) leadData.photoUrl = uploadedUrl;
            } catch (uErr) {
              console.error('Lead photo upload process failed:', uErr);
            }
            delete leadData.photoFile;
            delete leadData.photoData;
          }

          leadData.id = leadId;
          leadData.customerNumber = normPhone;
          leadData.phone = normPhone;

          if (isNeonConfigured()) {
            try {
              const adminUser = 'admin';
              const neonUpdateRes = await adminService.updateLead(leadData, adminUser);
              if (!neonUpdateRes || neonUpdateRes.success === false) {
                res.writeHead((neonUpdateRes && neonUpdateRes.statusCode) || 400, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify(neonUpdateRes || { success: false, error: 'Failed to update lead.' }));
              }
              invalidateLiveCustomersCache();
              res.writeHead(200, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify(neonUpdateRes));
            } catch (err) {
              const statusCode = 500;
              res.writeHead(statusCode, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({
                success: false,
                error: err.message,
                ...(err.code ? { code: err.code } : {})
              }));
            }
          }

          // Local mode fallback
          if (!appState.customers) appState.customers = [];
          const cust = appState.customers.find(c => c.id === leadId || c.customerCode === leadId || (c.customerNumber && c.customerNumber === leadId));
          if (!cust) {
            res.writeHead(404, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Lead not found in local records.' }));
          }

          let nameHi = leadData.nameHi || leadData.name_hi;
          if (!nameHi && rawName) {
            try { nameHi = await indicService.transliterateName(rawName); } catch (e) { nameHi = rawName; }
          }

          let addressHi = leadData.addressHi || leadData.address_hi;
          const rawAddr = (leadData.address || '').toString().trim();
          if (!addressHi && rawAddr) {
            try { addressHi = await indicService.transliterateAddress(rawAddr); } catch (e) { addressHi = rawAddr; }
          }

          const carMakeVal = (leadData.carMake || leadData.car_make || '').toString().trim();
          const carColorVal = (leadData.carColor || leadData.car_color || '').toString().trim();
          const interestedService = (leadData.serviceCategory || leadData.interestedService || leadData.serviceType || cust.serviceCategory || 'Daily Car Cleaning').toString().trim();
          const leadStage = (leadData.leadStatus || leadData.stage || cust.leadStatus || 'open').toString().trim().toLowerCase();
          const rawVehicle = (leadData.vehicle || leadData.vehicleDetails || '').toString().trim();
          const rawNotes = (leadData.notes !== undefined ? leadData.notes : (leadData.leadNotes !== undefined ? leadData.leadNotes : cust.leadNotes || cust.notes || '')).toString().trim();
          const rawMapsUrl = (leadData.googleMapsUrl || leadData.mapsUrl || '').toString().trim();

          cust.customerName = rawName;
          cust.name = rawName;
          cust.nameHi = nameHi || rawName;
          cust.customerNumber = normPhone;
          cust.phone = normPhone;
          cust.address = rawAddr;
          cust.addressHi = addressHi || rawAddr;
          cust.googleMapsUrl = rawMapsUrl;
          cust.vehicle = rawVehicle;
          cust.vehicleDetails = rawVehicle;
          cust.carMake = carMakeVal;
          cust.car_make = carMakeVal;
          cust.carColor = carColorVal;
          cust.car_color = carColorVal;
          cust.serviceCategory = interestedService;
          cust.interestedService = interestedService;
          cust.leadStatus = leadStage;
          cust.notes = rawNotes;
          cust.leadNotes = rawNotes;
          if (leadData.photoUrl) cust.photoUrl = leadData.photoUrl;

          saveLocalData(appState);
          invalidateLiveCustomersCache();

          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: true, customerId: cust.id, message: 'Lead updated successfully', photoUrl: cust.photoUrl }));
        }

        // Admin: Reset Staff PIN (Requires valid 4-6 digit numeric PIN, revokes existing sessions)
        if (payload.action === 'resetStaffPin') {
          const staffId = (payload.staffId || '').trim();
          const newPin = (payload.newPin || '').trim();
          const pinAuth = await enforceStaffAdminAction('staff.pin.reset', { targetStaffRef: staffId });
          if (!pinAuth.ok) {
            res.writeHead(pinAuth.status || 403, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: pinAuth.error }));
          }

          if (!staffId) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Staff ID is required.' }));
          }

          if (!/^\d{4,6}$/.test(newPin)) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Staff PIN must be 4–6 numeric digits.' }));
          }

          if (isNeonConfigured()) {
            try {
              const resetRes = await authService.resetStaffPin({
                staffCodeOrId: staffId,
                newPin,
                adminUser: getAdminActor()
              });
              clearAllRateLimitsForIdentifier(staffId);
              if (resetRes && resetRes.phone) clearAllRateLimitsForIdentifier(resetRes.phone);
              revokeAllStaffSessionsForId(staffId);
              res.writeHead(200, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify(resetRes));
            } catch (err) {
              res.writeHead(500, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: err.message }));
            }
          }

          const staff = (appState.staffList || []).find(s => s.id.toUpperCase() === staffId.toUpperCase());
          if (!staff) {
            res.writeHead(404, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Staff member not found.' }));
          }

          staff.pin = hashPinScrypt(newPin);
          delete staff.displayPin;
          delete staff.lockedUntil;
          delete staff.failedAttempts;
          saveLocalData(appState);
          revokeAllStaffSessionsForId(staff.id);
          clearAllRateLimitsForIdentifier(staff.id);
          if (staff.phone) clearAllRateLimitsForIdentifier(staff.phone);

          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({
            success: true,
            staffId: staff.id,
            message: `6-digit PIN for staff member (${staff.name}) reset successfully.`
          }));
        }

        // Admin: Unlock Staff Account (Clears lockout & failed attempts in DB and rate limits)
        if (payload.action === 'unlockStaff') {
          const staffId = (payload.staffId || payload.staffCode || '').trim();
          const unlockAuth = await enforceStaffAdminAction('staff.manage', { targetStaffRef: staffId });
          if (!unlockAuth.ok) {
            res.writeHead(unlockAuth.status || 403, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: unlockAuth.error }));
          }
          if (!staffId) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Staff ID is required.' }));
          }

          if (isNeonConfigured()) {
            try {
              const unlockRes = await authService.unlockStaff({
                staffCodeOrId: staffId,
                adminUser: getAdminActor(),
                clearSessions: true
              });
              if (unlockRes.success) {
                clearAllRateLimitsForIdentifier(staffId);
                if (unlockRes.phone) clearAllRateLimitsForIdentifier(unlockRes.phone);
                revokeAllStaffSessionsForId(staffId);
                if (unlockRes.staffId) revokeAllStaffSessionsForId(unlockRes.staffId);
                // Also clear in appState if present
                const localStaff = (appState.staffList || []).find(s =>
                  (s.id || '').toUpperCase() === staffId.toUpperCase() ||
                  (s.phone && s.phone === unlockRes.phone)
                );
                if (localStaff) {
                  delete localStaff.lockedUntil;
                  delete localStaff.failedAttempts;
                  saveLocalData(appState);
                }
                res.writeHead(200, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify(unlockRes));
              } else {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify(unlockRes));
              }
            } catch (err) {
              console.warn('[StaffAuth] Neon unlockStaff error, trying fallback:', err.message);
            }
          }

          const staff = (appState.staffList || []).find(s =>
            (s.id || '').toUpperCase() === staffId.toUpperCase() ||
            (s.name || '').toLowerCase() === staffId.toLowerCase()
          );
          if (!staff) {
            res.writeHead(404, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Staff member not found.' }));
          }

          delete staff.lockedUntil;
          delete staff.failedAttempts;
          saveLocalData(appState);

          clearAllRateLimitsForIdentifier(staff.id);
          if (staff.phone) clearAllRateLimitsForIdentifier(staff.phone);
          revokeAllStaffSessionsForId(staff.id);

          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({
            success: true,
            staffId: staff.id,
            name: staff.name,
            message: `Staff member (${staff.name}) unlocked successfully.`
          }));
        }

        // Plaintext Staff PIN reveal permanently disabled (Phase 1A security containment)
        if (payload.action === 'revealStaffPin') {
          res.writeHead(410, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({
            success: false,
            error: 'Gone: Plaintext PIN retrieval has been permanently disabled.'
          }));
        }

        // Admin: Save New Staff Member (P1 Fix: No default PIN 123456)
        if (payload.action === 'saveStaffMember') {
          const sData = payload.staffData || {};
          const reqBuId = sData.businessUnitId ?? sData.business_unit_id ?? payload.businessUnitId ?? payload.business_unit_id ?? null;
          const reqCityId = sData.cityId ?? sData.city_id ?? payload.cityId ?? payload.city_id ?? null;
          const reqTargetRef = (sData.id || sData.staffId || sData.staffCode || payload.id || payload.staffId || payload.staffCode || '').toString().trim();
          const staffSaveAuth = await enforceStaffAdminAction('staff.manage', {
            businessUnitId: reqBuId,
            cityId: reqCityId,
            targetStaffRef: reqTargetRef || null
          });
          if (!staffSaveAuth.ok) {
            res.writeHead(staffSaveAuth.status || 403, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: staffSaveAuth.error }));
          }
          const name = (sData.name || payload.name || '').trim();
          let id = (sData.id || sData.staffId || sData.staffCode || payload.id || payload.staffId || payload.staffCode || '').trim().toUpperCase();
          const phone = (sData.phone || payload.phone || '').trim();
          const rawPin = (sData.pin || payload.pin || '').toString().trim();
          const hadExplicitStaffId = Boolean(id);
          const active = sData.active !== undefined ? (sData.active === true || sData.active === 'true' || sData.active === 'Yes' || sData.active === 'yes') : true;

          if (!name) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Staff name is required.' }));
          }

          if (!appState.staffList) appState.staffList = [];
          const idx = appState.staffList.findIndex(s =>
            (s.id || '').toUpperCase() === id ||
            (s.name || '').toLowerCase() === name.toLowerCase()
          );

          if (!id) {
            if (isNeonPrimaryActive()) {
              try {
                const staffCount = await repos.staff.countStaff();
                id = 'STF' + String(staffCount + 1).padStart(2, '0');
              } catch (e) {
                id = 'STF' + String(appState.staffList.length + 1).padStart(2, '0');
              }
            } else {
              id = 'STF' + String(appState.staffList.length + 1).padStart(2, '0');
            }
          }

          // Strict Indian Mobile Validation & Normalization for Staff (Task P2.4)
          let normalizedPhone = '';
          if (phone) {
            if (!isValidIndianMobile(phone)) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({
                success: false,
                error: 'Please enter a valid 10-digit Indian mobile number for staff (starting with 6, 7, 8, or 9). (Invalid Indian mobile number for staff)'
              }));
            }
            normalizedPhone = normalizeIndianMobile(phone);
          } else {
            if (isNeonPrimaryActive() && id) {
              try {
                const existingNeonStaff = await repos.staff.findByStaffCode(id) || await repos.staff.findById(id);
                if (existingNeonStaff && existingNeonStaff.phone) {
                  normalizedPhone = existingNeonStaff.phone;
                }
              } catch (e) {}
            }
            if (!normalizedPhone && idx >= 0 && appState.staffList[idx].phone) {
              normalizedPhone = appState.staffList[idx].phone;
            }
          }

          // Mobile uniqueness check: staff mobile is proof of identity and must not be same for other staff
          if (normalizedPhone) {
            if (isNeonPrimaryActive()) {
              try {
                const duplicateStaff = await repos.staff.findByPhone(normalizedPhone);
                const reqStaffIdLower = String(sData.id || payload.id || id || '').trim().toLowerCase();
                const reqStaffCodeUpper = String(id || '').trim().toUpperCase();
                if (
                  duplicateStaff &&
                  String(duplicateStaff.id || '').toLowerCase() !== reqStaffIdLower &&
                  String(duplicateStaff.staff_code || '').toUpperCase() !== reqStaffCodeUpper
                ) {
                  res.writeHead(409, { 'Content-Type': 'application/json' });
                  return res.end(JSON.stringify({
                    success: false,
                    error: `Mobile number ${normalizedPhone} is already registered to another staff member (${duplicateStaff.name}). Staff mobile number must be unique.`
                  }));
                }
              } catch (e) {}
            } else {
              const duplicateStaff = (appState.staffList || []).find(s =>
                (s.id || '').toUpperCase() !== id &&
                s.phone && normalizeIndianMobile(s.phone) === normalizedPhone
              );
              if (duplicateStaff) {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify({
                  success: false,
                  error: `Mobile number ${normalizedPhone} is already registered to another staff member (${duplicateStaff.name}). Staff mobile number must be unique.`
                }));
              }
            }
          }

          // Extended non-mandatory staff profile fields
          const email = (sData.email || payload.email || '').trim();
          const dateOfJoining = (sData.dateOfJoining || sData.date_of_joining || payload.dateOfJoining || payload.date_of_joining || '').trim();
          const aadharNumber = (sData.aadharNumber || sData.aadhar_number || payload.aadharNumber || payload.aadhar_number || '').trim();
          const panNumber = (sData.panNumber || sData.pan_number || payload.panNumber || payload.pan_number || '').trim().toUpperCase();
          const drivingLicenseNumber = (sData.drivingLicenseNumber || sData.driving_license_number || payload.drivingLicenseNumber || payload.driving_license_number || '').trim();
          const rawSalary = (sData.salary !== undefined && sData.salary !== null && sData.salary !== '') ? sData.salary : (payload.salary !== undefined && payload.salary !== null && payload.salary !== '' ? payload.salary : null);
          const salary = (rawSalary !== null && rawSalary !== undefined && rawSalary !== '') ? Number(rawSalary) : null;
          const weeklyOff = (sData.weeklyOff || sData.weekly_off || payload.weeklyOff || payload.weekly_off || '').trim();

          let existingHasPin = false;
          let existingNeonDocs = null;
          if (isNeonPrimaryActive() && id) {
            try {
              const existingNeonStaff = await repos.staff.findByStaffCode(id) || await repos.staff.findById(id);
              if (existingNeonStaff) {
                existingNeonDocs = existingNeonStaff.documents || null;
                const auth = await repos.staffAuth.findByStaffId(existingNeonStaff.id);
                if (auth && auth.pin_hash) existingHasPin = true;
              }
            } catch (e) {}
          }

          let pinToStore = '';
          if (rawPin) {
            if (rawPin.toUpperCase() === '[PROTECTED]') {
              if (idx >= 0) {
                pinToStore = appState.staffList[idx].pin || '';
              }
            } else if (rawPin.startsWith('scrypt:') || rawPin.startsWith('sha256:')) {
              pinToStore = rawPin;
            } else if (/^\d{4,6}$/.test(rawPin)) {
              pinToStore = hashPinScrypt(rawPin);
            } else {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Staff PIN must be 4–6 numeric digits.' }));
            }
          } else if (existingHasPin || (idx >= 0 && appState.staffList[idx].pin)) {
            if (idx >= 0) {
              pinToStore = appState.staffList[idx].pin || '';
            }
          } else {
            // New staff member with no PIN: Require explicit 4-6 digit PIN. Never default to 123456!
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'A 4–6 digit PIN is required to create a new staff member. (PIN is required for new staff)' }));
          }

          const existingStaff = idx >= 0 ? appState.staffList[idx] : null;
          const oldStaffName = (existingStaff && existingStaff.name ? existingStaff.name : (payload.oldName || '')).trim();
          const nameChanged = !!(oldStaffName && oldStaffName.toLowerCase() !== name.toLowerCase());
          const phoneChanged = existingStaff && (existingStaff.phone || '') !== (normalizedPhone || '');
          const pinChanged = existingStaff && pinToStore && existingStaff.pin && existingStaff.pin !== pinToStore;
          const deactivated = existingStaff && existingStaff.active && !active;

          let photoUrl = (sData.photoUrl || sData.photo || payload.photoUrl || payload.photo || '').trim();
          const photoObj = sData.photoData || sData.photoObj || payload.photoData || payload.photoObj;
          if (photoObj && photoObj.base64) {
            try {
              const uploaded = await uploadToCloudinary(photoObj);
              if (uploaded) photoUrl = uploaded;
            } catch (uErr) {
              if (uErr && uErr.statusCode === 400) {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify({ success: false, error: uErr.message }));
              }
              console.error('Staff photo upload error:', uErr.message);
            }
          } else if (!photoUrl && !sData.removePhoto && !payload.removePhoto && idx >= 0 && (appState.staffList[idx].photoUrl || appState.staffList[idx].photo_url)) {
            photoUrl = appState.staffList[idx].photoUrl || appState.staffList[idx].photo_url || '';
          }

          // Strict Private Cloudinary KYC Document Uploads (Zero public /uploads fallback)
          const kycInputSpecs = [
            { docKey: 'aadhaarFront', obj: sData.aadharFrontObj || sData.aadhaarFrontObj || payload.aadharFrontObj || payload.aadhaarFrontObj },
            { docKey: 'aadhaarBack', obj: sData.aadharBackObj || sData.aadhaarBackObj || payload.aadharBackObj || payload.aadhaarBackObj },
            { docKey: 'bankPassbook', obj: sData.bankPassbookObj || payload.bankPassbookObj },
            { docKey: 'panCard', obj: sData.panCardObj || payload.panCardObj },
            { docKey: 'drivingLicense', obj: sData.drivingLicenseObj || payload.drivingLicenseObj }
          ];
          const kycUploadsProvided = kycInputSpecs.filter(item => item.obj && item.obj.base64);
          if (kycUploadsProvided.length > 0 && !isCloudinaryConfigured()) {
            res.writeHead(503, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Private KYC storage (Cloudinary) is not configured on the server.' }));
          }

          const uploadedKycMap = {};
          const newlyUploadedKycAssets = [];
          try {
            for (const spec of kycUploadsProvided) {
              const up = await mediaSecurityService.uploadPrivateKycAsset(cloudinary, spec.obj, {
                staffId: sData.id || payload.id || id,
                docType: spec.docKey,
                adminUser: centralAuth.adminSess || { username: getAdminActor() }
              });
              uploadedKycMap[up.docKey] = up.meta;
              newlyUploadedKycAssets.push(up.meta);
            }
          } catch (kycUpErr) {
            for (const orphan of newlyUploadedKycAssets) {
              await mediaSecurityService.deletePrivateKycAsset(cloudinary, orphan);
            }
            const errCode = kycUpErr.statusCode || 502;
            res.writeHead(errCode, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: kycUpErr.message || 'KYC upload failed' }));
          }

          const baseDocs = existingNeonDocs || (existingStaff && existingStaff.documents) || {};
          const { documents: mergedKycDocuments, replacedAssets: replacedKycAssets } =
            Object.keys(uploadedKycMap).length > 0
              ? mediaSecurityService.mergeStaffDocumentsJson(baseDocs, uploadedKycMap)
              : { documents: baseDocs && Object.keys(baseDocs).length > 0 ? baseDocs : undefined, replacedAssets: [] };

          const rawWorkType = sData.workType ?? payload.workType ?? sData.work_type ?? (idx >= 0 ? (appState.staffList[idx].workType || appState.staffList[idx].work_type) : undefined);
          const rawCapsInput = sData.serviceCapabilities ?? payload.serviceCapabilities ?? sData.service_capabilities;
          const rawCaps = rawCapsInput !== undefined ? rawCapsInput : (idx >= 0 ? (appState.staffList[idx].serviceCapabilities || appState.staffList[idx].service_capabilities || []) : []);
          const rawDesigId = sData.designationId || payload.designationId || sData.designation_id || (idx >= 0 ? (appState.staffList[idx].designationId || appState.staffList[idx].designation_id) : 'cleaner') || 'cleaner';
          const rawReportsTo = sData.reportsToId !== undefined ? (sData.reportsToId || null) : (payload.reportsToId !== undefined ? (payload.reportsToId || null) : (sData.reports_to_id !== undefined ? (sData.reports_to_id || null) : (idx >= 0 ? (appState.staffList[idx].reportsToId || appState.staffList[idx].reports_to_id || null) : null)));
          const rawTeamName = sData.teamName !== undefined ? sData.teamName : (payload.teamName !== undefined ? payload.teamName : (sData.team_name !== undefined ? sData.team_name : (idx >= 0 ? (appState.staffList[idx].teamName || appState.staffList[idx].team_name || '') : '')));
          const rawOpScope = sData.operationalScope !== undefined ? sData.operationalScope : (payload.operationalScope !== undefined ? payload.operationalScope : (sData.operational_scope !== undefined ? sData.operational_scope : (idx >= 0 ? (appState.staffList[idx].operationalScope || appState.staffList[idx].operational_scope || '') : '')));

          // BRD v1.0: Preserve tri-state for 4 boolean capabilities (no permissive DCC default)
          const rawCanDcc = sData.can_dcc !== undefined ? sData.can_dcc : payload.can_dcc;
          const rawCanCarWash = sData.can_car_wash !== undefined ? sData.can_car_wash : payload.can_car_wash;
          const rawCanSolar = sData.can_solar !== undefined ? sData.can_solar : payload.can_solar;
          const rawCanDetailing = sData.can_detailing !== undefined ? sData.can_detailing : payload.can_detailing;

          const capsArr = Array.isArray(rawCaps) ? rawCaps.map(c => String(c).toLowerCase().trim()) : [];
          const canDcc = rawCanDcc !== undefined ? Boolean(rawCanDcc) : (rawCapsInput !== undefined ? (capsArr.includes('daily_car_cleaning') || capsArr.includes('dcc')) : (rawWorkType === 'dcc_only' || rawWorkType === 'dcc_and_services'));
          const canCarWash = rawCanCarWash !== undefined ? Boolean(rawCanCarWash) : (capsArr.includes('car_washing') || capsArr.includes('car_wash'));
          const canSolar = rawCanSolar !== undefined ? Boolean(rawCanSolar) : (capsArr.includes('solar_cleaning') || capsArr.includes('solar'));
          const canDetailing = rawCanDetailing !== undefined ? Boolean(rawCanDetailing) : (capsArr.includes('detailing') || capsArr.includes('car_detailing'));
          const validatedCap = staffCapabilityService.validateCapabilityCombination(rawWorkType, rawCaps, { can_dcc: canDcc, can_car_wash: canCarWash, can_solar: canSolar, can_detailing: canDetailing });

          if (isNeonPrimaryActive()) {
            try {
              const adminUser = getAdminActor();
              const explicitCaps = {};
              if (rawCanDcc !== undefined) explicitCaps.can_dcc = Boolean(rawCanDcc);
              if (rawCanCarWash !== undefined) explicitCaps.can_car_wash = Boolean(rawCanCarWash);
              if (rawCanSolar !== undefined) explicitCaps.can_solar = Boolean(rawCanSolar);
              if (rawCanDetailing !== undefined) explicitCaps.can_detailing = Boolean(rawCanDetailing);
              if (rawCapsInput !== undefined) explicitCaps.serviceCapabilities = rawCapsInput;

              const explicitHierarchy = {};
              if (sData.designationId !== undefined || payload.designationId !== undefined || sData.designation_id !== undefined || payload.designation_id !== undefined) {
                explicitHierarchy.designationId = rawDesigId;
              }
              if (sData.reportsToId !== undefined || payload.reportsToId !== undefined || sData.reports_to_id !== undefined || payload.reports_to_id !== undefined) {
                explicitHierarchy.reportsToId = rawReportsTo;
              }
              if (sData.teamName !== undefined || payload.teamName !== undefined || sData.team_name !== undefined || payload.team_name !== undefined) {
                explicitHierarchy.teamName = rawTeamName;
              }

              const neonStaffRes = await adminService.saveStaffMember({
                id: sData.id || payload.id || null,
                staffId: hadExplicitStaffId ? id : null,
                name: name,
                phone: normalizedPhone,
                pin: rawPin,
                photoUrl: photoUrl,
                active: active,
                status: sData.status ?? payload.status,
                address: sData.address ?? payload.address,
                dateOfJoining: sData.joining_date || dateOfJoining || null,
                salary: sData.salary_amount !== undefined ? sData.salary_amount : salary,
                weeklyOff: sData.weekly_off || weeklyOff,
                documents: mergedKycDocuments,
                businessUnitId: sData.businessUnitId ?? sData.business_unit_id ?? payload.businessUnitId ?? payload.business_unit_id,
                cityId: sData.cityId ?? sData.city_id ?? payload.cityId ?? payload.city_id,
                zoneId: sData.zoneId ?? sData.zone_id ?? payload.zoneId ?? payload.zone_id,
                employmentType: sData.employmentType ?? sData.employment_type ?? payload.employmentType ?? payload.employment_type,
                employmentStatus: sData.employmentStatus ?? sData.employment_status ?? payload.employmentStatus ?? payload.employment_status,
                emergencyContactName: sData.emergencyContactName ?? sData.emergency_contact_name ?? payload.emergencyContactName ?? payload.emergency_contact_name,
                emergencyContactPhone: sData.emergencyContactPhone ?? sData.emergency_contact_phone ?? payload.emergencyContactPhone ?? payload.emergency_contact_phone,
                emergencyContactRelation: sData.emergencyContactRelation ?? sData.emergency_contact_relation ?? payload.emergencyContactRelation ?? payload.emergency_contact_relation,
                ...explicitCaps,
                ...explicitHierarchy
              }, adminUser);

              if (!neonStaffRes || !neonStaffRes.success) {
                for (const orphan of newlyUploadedKycAssets) {
                  await mediaSecurityService.deletePrivateKycAsset(cloudinary, orphan);
                }
                res.writeHead((neonStaffRes && neonStaffRes.statusCode) || 400, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify({ success: false, error: neonStaffRes ? neonStaffRes.error : 'Failed to save staff member.' }));
              }

              for (const oldAsset of replacedKycAssets) {
                await mediaSecurityService.deletePrivateKycAsset(cloudinary, oldAsset);
              }
              if (!active || deactivated || pinChanged || phoneChanged || neonStaffRes.sessionsRevoked) {
                revokeAllStaffSessionsForId(neonStaffRes.staffId || id);
                if (neonStaffRes.staffCode) revokeAllStaffSessionsForId(neonStaffRes.staffCode);
              }

              invalidateLiveCustomersCache();
              const allStaff = await adminService.getStaffList({ isAdmin: true });
              const sanitizedList = allStaff.map(s => sanitizeStaffForAdmin(s));

              res.writeHead(200, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({
                success: true,
                staffId: neonStaffRes.staffId,
                staffCode: neonStaffRes.staffCode,
                staffList: sanitizedList,
                staff: neonStaffRes.staff ? sanitizeStaffForAdmin(neonStaffRes.staff) : null,
                cascaded: nameChanged,
                message: neonStaffRes.message || 'Staff member saved successfully.'
              }));
            } catch (err) {
              for (const orphan of newlyUploadedKycAssets) {
                await mediaSecurityService.deletePrivateKycAsset(cloudinary, orphan);
              }
              res.writeHead(400, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: err.message }));
            }
          }

          const newObj = {
            id,
            name,
            phone: normalizedPhone,
            photoUrl: photoUrl,
            pin: pinToStore,
            active,
            email,
            dateOfJoining,
            aadharNumber,
            panNumber,
            drivingLicenseNumber,
            documents: mergedKycDocuments || {},
            salary,
            weeklyOff,
            workType: validatedCap.workType,
            work_type: validatedCap.workType,
            serviceCapabilities: validatedCap.serviceCapabilities,
            service_capabilities: validatedCap.serviceCapabilities,
            designationId: rawDesigId,
            designation_id: rawDesigId,
            reportsToId: rawReportsTo,
            reports_to_id: rawReportsTo,
            teamName: rawTeamName,
            team_name: rawTeamName,
            operationalScope: rawOpScope,
            operational_scope: rawOpScope
          };

          if (idx >= 0) {
            appState.staffList[idx] = Object.assign({}, appState.staffList[idx], newObj);
          } else {
            appState.staffList.push(newObj);
          }

          // Cascade staff rename in local customers cache if present
          let localReassignedCount = 0;
          if (nameChanged && appState.customers && Array.isArray(appState.customers)) {
            appState.customers.forEach(c => {
              if ((c.staffName || '').trim().toLowerCase() === oldStaffName.toLowerCase() ||
                  (c.staffId || '').trim().toUpperCase() === id) {
                c.staffName = name;
                c.staffId = id;
                localReassignedCount++;
              }
            });
          }

          saveLocalData(appState);
          invalidateLiveCustomersCache();

          for (const oldAsset of replacedKycAssets) {
            await mediaSecurityService.deletePrivateKycAsset(cloudinary, oldAsset);
          }

          // Invalidate active sessions immediately if phone, PIN, or active status changed
          if (existingStaff && (phoneChanged || pinChanged || deactivated)) {
            revokeAllStaffSessionsForId(newObj.id);
            console.log(`[Security] Revoked all active sessions for staff ${newObj.id} (phoneChanged: ${phoneChanged}, pinChanged: ${pinChanged}, deactivated: ${deactivated})`);
          }

          const sanitizedList = appState.staffList.map(s => sanitizeStaffForAdmin(s));
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({
            success: true,
            staffList: sanitizedList,
            staff: sanitizeStaffForAdmin(newObj),
            cascaded: nameChanged,
            oldName: oldStaffName,
            newName: newObj.name,
            reallocatedCount: localReassignedCount
          }));
        }

        // Admin: Toggle Staff Active
        if (payload.action === 'toggleStaffActive') {
          const toggleAuth = await enforceStaffAdminAction('staff.manage', { targetStaffRef: payload.staffId || payload.staffCode });
          if (!toggleAuth.ok) {
            res.writeHead(toggleAuth.status || 403, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: toggleAuth.error }));
          }
          const adminActor = getAdminActor();
          if (isNeonConfigured()) {
            try {
              const toggleRes = await adminService.toggleStaffActive(payload.staffId, payload.active, adminActor);
              if (!payload.active) {
                revokeAllStaffSessionsForId(payload.staffId);
                if (toggleRes && toggleRes.staffId) revokeAllStaffSessionsForId(toggleRes.staffId);
                if (toggleRes && toggleRes.staffCode) revokeAllStaffSessionsForId(toggleRes.staffCode);
              }
              const localStaff = (appState.staffList || []).find(x => (x.id || '').toLowerCase() === (payload.staffId || '').toLowerCase());
              if (localStaff) {
                localStaff.active = !!payload.active;
                saveLocalData(appState);
              }
              invalidateLiveCustomersCache();
              const allStaff = await adminService.getStaffList({ isAdmin: true });
              const sanitizedList = allStaff.map(item => sanitizeStaffForAdmin(item));
              res.writeHead(200, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: true, staffList: sanitizedList }));
            } catch (err) {
              res.writeHead(500, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: err.message }));
            }
          }

          const s = (appState.staffList || []).find(x => (x.id || '').toLowerCase() === (payload.staffId || '').toLowerCase());
          if (s) {
            s.active = !!payload.active;
            saveLocalData(appState);
            invalidateLiveCustomersCache();
            if (!s.active) {
              revokeAllStaffSessionsForId(s.id);
            }
            const sanitizedList = appState.staffList.map(item => sanitizeStaffForAdmin(item));
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, staffList: sanitizedList }));
          } else {
            res.writeHead(404, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Staff member not found.' }));
          }
        }

        // Admin: Delete Staff Member
        if (payload.action === 'deleteStaffMember') {
          const staffId = (payload.id || payload.staffId || payload.staffCode || '').toString().trim();
          const staffDelAuth = await enforceStaffAdminAction('staff.manage', {
            targetStaffRef: staffId || null
          });
          if (!staffDelAuth.ok) {
            res.writeHead(staffDelAuth.status || 403, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, code: 'ROLE_PERMISSION_DENIED', error: staffDelAuth.error }));
          }
          const adminActor = getAdminActor();
          if (isNeonConfigured()) {
            try {
              const delRes = await adminService.deleteStaffMember(staffId, adminActor);
              if (!delRes.success) {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify({ success: false, error: delRes.error }));
              }
              revokeAllStaffSessionsForId(staffId);
              if (delRes.staffId) revokeAllStaffSessionsForId(delRes.staffId);
              if (delRes.staffCode) revokeAllStaffSessionsForId(delRes.staffCode);
              invalidateLiveCustomersCache();
              const allStaff = await adminService.getStaffList({ isAdmin: true });
              const sanitizedList = allStaff.map(item => sanitizeStaffForAdmin(item));
              res.writeHead(200, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: true, staffList: sanitizedList, message: delRes.message }));
            } catch (err) {
              res.writeHead(500, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: err.message }));
            }
          }

          const targetStaff = (appState.staffList || []).find(s => (s.id || '').toLowerCase() === staffId.toLowerCase());
          const deletedName = targetStaff ? (targetStaff.name || '').trim() : '';
          revokeAllStaffSessionsForId(staffId);
          appState.staffList = (appState.staffList || []).filter(s => (s.id || '').toLowerCase() !== staffId.toLowerCase());

          if (deletedName && appState.customers && Array.isArray(appState.customers)) {
            appState.customers.forEach(c => {
              if ((c.staffName || '').trim().toLowerCase() === deletedName.toLowerCase() ||
                  (c.staffId || '').trim().toLowerCase() === staffId.toLowerCase()) {
                c.staffName = '';
                c.staffId = '';
              }
            });
          }

          saveLocalData(appState);
          invalidateLiveCustomersCache();
          const sanitizedList = appState.staffList.map(item => sanitizeStaffForAdmin(item));
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: true, staffList: sanitizedList }));
        }

        // Admin Security Center: Overview (Account Security, Trusted Devices, Active Sessions, Security Activity)
        if (payload.action === 'getAdminSecurityOverview') {
          const neonActive = isNeonConfigured();
          const adminSess = await resolveAdminSession(token);
          const currentTokenHash = adminSecurityService.hashToken(token);
          const devRecog = await adminSecurityService.recognizeTrustedDevice({ req, isNeon: neonActive });

          const devices = await adminSecurityService.listTrustedDevicesForUI({
            adminId: adminSess.adminId || null,
            currentDeviceHash: devRecog.tokenHash,
            isNeon: neonActive
          });

          let activeSessions = [];
          if (neonActive) {
            try {
              const dbSessions = await repos.authSessions.listActiveAdminSessions(adminSess.adminId || null);
              const now = Date.now();
              activeSessions = dbSessions
                .filter(s => {
                  const lastAct = s.last_activity_at ? new Date(s.last_activity_at).getTime() : new Date(s.created_at).getTime();
                  return (now - lastAct) <= adminSecurityService.ADMIN_IDLE_TIMEOUT_MS;
                })
                .map(s => {
                  const ua = adminSecurityService.parseUserAgent(s.user_agent);
                  return {
                    sessionRef: adminSecurityService.makeOpaqueRef('sess', s.token_hash),
                    deviceLabel: s.device_label || ua.deviceLabel,
                    browser: s.browser || ua.browser,
                    os: s.os || ua.os,
                    createdAt: s.created_at,
                    lastActivityAt: s.last_activity_at || s.created_at,
                    expiresAt: s.expires_at,
                    isCurrent: s.token_hash === currentTokenHash
                  };
                });
            } catch (e) {}
          }
          if (activeSessions.length === 0) {
            const now = Date.now();
            for (const [tok, s] of adminSessions.entries()) {
              if (now <= s.expiresAt && (now - (s.lastActivityAt || s.createdAt)) <= adminSecurityService.ADMIN_IDLE_TIMEOUT_MS) {
                activeSessions.push({
                  sessionRef: adminSecurityService.makeOpaqueRef('sess', adminSecurityService.hashToken(tok)),
                  deviceLabel: s.deviceLabel || 'Admin Browser',
                  browser: s.browser || 'Browser',
                  os: s.os || 'OS',
                  createdAt: new Date(s.createdAt).toISOString(),
                  lastActivityAt: new Date(s.lastActivityAt || s.createdAt).toISOString(),
                  expiresAt: new Date(s.expiresAt).toISOString(),
                  isCurrent: tok === token
                });
              }
            }
          }

          const events = await adminSecurityService.listSecurityEventsForUI({ limit: 40, isNeon: neonActive });

          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({
            success: true,
            accountSecurity: {
              passwordAuthEnabled: hasAdminPasswordConfigured(),
              credentialSource: 'Server environment (.env)',
              passwordManagement: 'Restricted to server configuration',
              idleTimeoutMinutes: Math.round(adminSecurityService.ADMIN_IDLE_TIMEOUT_MS / 60000),
              maxSessionHours: Math.round(adminSecurityService.ADMIN_ABSOLUTE_TTL_MS / 3600000),
              currentDeviceRecognized: !!devRecog.recognized,
              currentSessionStatus: 'Active'
            },
            trustedDevices: devices,
            activeSessions,
            securityEvents: events
          }));
        }

        if (payload.action === 'renameAdminDevice') {
          const neonActive = isNeonConfigured();
          const adminSess = await resolveAdminSession(token);
          const result = await adminSecurityService.renameTrustedDeviceByRef({
            adminId: adminSess.adminId || null,
            deviceRef: payload.deviceRef,
            newLabel: payload.deviceLabel,
            isNeon: neonActive
          });
          res.writeHead(result.success ? 200 : 400, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify(result));
        }

        if (payload.action === 'revokeAdminDevice') {
          const neonActive = isNeonConfigured();
          const adminSess = await resolveAdminSession(token);
          const devRecog = await adminSecurityService.recognizeTrustedDevice({ req, isNeon: neonActive });
          const result = await adminSecurityService.revokeTrustedDeviceByRef({
            adminId: adminSess.adminId || null,
            deviceRef: payload.deviceRef,
            revokedBy: adminSess.adminUsername || 'admin',
            isNeon: neonActive
          });
          if (!result.success) {
            res.writeHead(404, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify(result));
          }
          if (devRecog.tokenHash && result.tokenHash === devRecog.tokenHash) {
            adminSecurityService.appendSetCookie(res, adminSecurityService.buildCookieHeader(
              adminSecurityService.COOKIE_DEVICE, '', { httpOnly: true, sameSite: 'Lax', maxAge: 0, secure: adminSecurityService.isHttpsRequest(req) }
            ));
          }
          await adminSecurityService.logSecurityEvent({
            eventType: 'device_revoked',
            actor: adminSess.adminUsername || 'admin',
            ipAddress: getClientIp(req),
            userAgent: req.headers['user-agent'],
            summary: `Trusted device revoked (${result.deviceLabel}).`,
            isNeon: neonActive
          });
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: true }));
        }

        if (payload.action === 'revokeOtherAdminDevices') {
          const neonActive = isNeonConfigured();
          const adminSess = await resolveAdminSession(token);
          const devRecog = await adminSecurityService.recognizeTrustedDevice({ req, isNeon: neonActive });
          const result = await adminSecurityService.revokeOtherTrustedDevices({
            adminId: adminSess.adminId || null,
            currentDeviceHash: devRecog.tokenHash,
            revokedBy: adminSess.adminUsername || 'admin',
            isNeon: neonActive
          });
          await adminSecurityService.logSecurityEvent({
            eventType: 'device_revoked',
            actor: adminSess.adminUsername || 'admin',
            ipAddress: getClientIp(req),
            userAgent: req.headers['user-agent'],
            summary: `Revoked ${result.revokedCount} other trusted device(s).`,
            isNeon: neonActive
          });
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify(result));
        }

        if (payload.action === 'logoutAdminSession') {
          const neonActive = isNeonConfigured();
          const adminSess = await resolveAdminSession(token);
          const targetRef = String(payload.sessionRef || '').trim();
          const currentTokenHash = adminSecurityService.hashToken(token);
          let revokedCurrent = false;

          for (const [tok] of adminSessions.entries()) {
            const h = adminSecurityService.hashToken(tok);
            if (adminSecurityService.makeOpaqueRef('sess', h) === targetRef) {
              revokeAdminSession(tok);
              if (tok === token) revokedCurrent = true;
            }
          }
          if (neonActive) {
            const dbSessions = await repos.authSessions.listActiveAdminSessions(adminSess.adminId || null);
            for (const s of dbSessions) {
              if (adminSecurityService.makeOpaqueRef('sess', s.token_hash) === targetRef) {
                await repos.authSessions.revokeSession(s.token_hash, 'admin_session_revoked');
                if (s.token_hash === currentTokenHash) revokedCurrent = true;
              }
            }
          }
          await adminSecurityService.logSecurityEvent({
            eventType: 'session_revoked',
            actor: adminSess.adminUsername || 'admin',
            ipAddress: getClientIp(req),
            userAgent: req.headers['user-agent'],
            summary: revokedCurrent ? 'Current admin session logged out.' : 'An active admin session was revoked.',
            isNeon: neonActive
          });
          if (revokedCurrent) {
            const isHttps = adminSecurityService.isHttpsRequest(req);
            adminSecurityService.appendSetCookie(res, adminSecurityService.buildCookieHeader(
              adminSecurityService.COOKIE_SESSION, '', { httpOnly: true, sameSite: 'Lax', maxAge: 0, secure: isHttps }
            ));
            adminSecurityService.appendSetCookie(res, adminSecurityService.buildCookieHeader(
              adminSecurityService.COOKIE_CSRF, '', { httpOnly: false, sameSite: 'Lax', maxAge: 0, secure: isHttps }
            ));
          }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: true, revokedCurrent }));
        }

        if (payload.action === 'logoutOtherAdminSessions') {
          const neonActive = isNeonConfigured();
          const adminSess = await resolveAdminSession(token);
          const currentTokenHash = adminSecurityService.hashToken(token);
          let count = 0;
          for (const [tok] of adminSessions.entries()) {
            if (tok !== token) {
              revokeAdminSession(tok);
              count++;
            }
          }
          if (neonActive) {
            const dbCount = await repos.authSessions.revokeOtherAdminSessions(currentTokenHash, 'admin_logout_others');
            count = Math.max(count, dbCount);
          }
          await adminSecurityService.logSecurityEvent({
            eventType: 'session_revoked',
            actor: adminSess.adminUsername || 'admin',
            ipAddress: getClientIp(req),
            userAgent: req.headers['user-agent'],
            summary: `Logged out ${count} other active admin session(s).`,
            isNeon: neonActive
          });
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: true, revokedCount: count }));
        }

        if (payload.action === 'logoutAllAdminSessions') {
          const neonActive = isNeonConfigured();
          const adminSess = await resolveAdminSession(token);
          for (const [tok] of Array.from(adminSessions.entries())) {
            revokeAdminSession(tok);
          }
          if (neonActive) {
            await repos.authSessions.revokeAllAdminSessionsAny('admin_logout_all');
          }
          await adminSecurityService.logSecurityEvent({
            eventType: 'session_revoked',
            actor: adminSess.adminUsername || 'admin',
            ipAddress: getClientIp(req),
            userAgent: req.headers['user-agent'],
            summary: 'Logged out all active admin sessions.',
            isNeon: neonActive
          });
          const isHttps = adminSecurityService.isHttpsRequest(req);
          adminSecurityService.appendSetCookie(res, adminSecurityService.buildCookieHeader(
            adminSecurityService.COOKIE_SESSION, '', { httpOnly: true, sameSite: 'Lax', maxAge: 0, secure: isHttps }
          ));
          adminSecurityService.appendSetCookie(res, adminSecurityService.buildCookieHeader(
            adminSecurityService.COOKIE_CSRF, '', { httpOnly: false, sameSite: 'Lax', maxAge: 0, secure: isHttps }
          ));
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: true }));
        }

        // Admin: Save Customer / Save Lead (Task P2.4: Strict Server-Side Indian Mobile Validation & Normalization)
        if ((payload.action === 'saveCustomer' || payload.action === 'saveLead') && payload.customerData) {
          const cust = payload.customerData;
          const isLeadSave = Boolean(payload.action === 'saveLead' || cust.isLead || cust.tag === 'lead');
          const authz = await enforceCustomerAdminAction(isLeadSave ? 'crm.leads.write' : 'crm.customers.write', {
            businessUnitId: cust.businessUnitId || cust.business_unit_id || null,
            cityId: cust.cityId || cust.city_id || null
          });
          if (!authz.ok) {
            res.writeHead(authz.status, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, code: authz.code || 'FORBIDDEN', error: authz.error }));
          }
          if (!authz.scope.isSuperadmin) {
            if (!cust.businessUnitId && !cust.business_unit_id && authz.scope.businessUnitIds && authz.scope.businessUnitIds.size > 0) {
              cust.businessUnitId = Array.from(authz.scope.businessUnitIds)[0];
            }
            if (authz.scope.role === 'city_manager' && !cust.cityId && !cust.city_id && authz.scope.cityIds && authz.scope.cityIds.size > 0) {
              cust.cityId = Array.from(authz.scope.cityIds)[0];
            }
          }
          if (cust) {
            if (cust.carMake === undefined && cust.car_make !== undefined) cust.carMake = cust.car_make;
            if (cust.carColor === undefined && cust.car_color !== undefined) cust.carColor = cust.car_color;
            if (cust.car_make === undefined && cust.carMake !== undefined) cust.car_make = cust.carMake;
            if (cust.car_color === undefined && cust.carColor !== undefined) cust.car_color = cust.carColor;
          }
          if (isLeadSave) {
            cust.isLead = true;
            cust.tag = 'lead';
          }

          const rawCustName = (cust.customerName || cust.name || '').toString().trim();
          if (!rawCustName) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({
              success: false,
              error: 'Customer name is required.'
            }));
          }

          const rawCustPhone = (cust.customerNumber || cust.phone || cust.custPhone || cust.mobile || '').toString().trim();
          let normCustPhone = '';
          if (rawCustPhone) {
            if (!isValidIndianMobile(rawCustPhone)) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({
                success: false,
                error: 'Please enter a valid 10-digit Indian mobile number (starting with 6, 7, 8, or 9). (Invalid Indian mobile number)'
              }));
            }
            normCustPhone = normalizeIndianMobile(rawCustPhone);
          } else if (!isLeadSave) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({
              success: false,
              error: 'Please enter a valid 10-digit Indian mobile number (starting with 6, 7, 8, or 9). (Invalid Indian mobile number)'
            }));
          }

          cust.customerNumber = normCustPhone;
          if (cust.phone !== undefined) cust.phone = normCustPhone;
          if (cust.custPhone !== undefined) cust.custPhone = normCustPhone;
          if (cust.mobile !== undefined) cust.mobile = normCustPhone;
          const photoObj = cust.photoFile || cust.photoData;
          if (photoObj && photoObj.base64) {
            try {
              const uploadedUrl = await uploadToCloudinary(photoObj);
              if (uploadedUrl) cust.photoUrl = uploadedUrl;
            } catch (uErr) {
              console.error('Photo upload process failed:', uErr);
            }
            delete cust.photoFile;
            delete cust.photoData;
          }
          await processVehiclePhotos(cust.vehicles);

          const cat = (cust.serviceCategory || cust.category || cust.sheetName || '').toString().trim();
          if (cat === 'Daily Car Cleaning' || cat === 'Daily Clean' || cat === 'daily_car_cleaning' || cat === 'dcc') {
            cust.sheetName = 'Daily Clean';
            cust.serviceCategory = 'Daily Car Cleaning';
          } else if (cat === 'Car Washing' || cat === 'car_washing' || cat === 'Car Wash' || cat === 'car_wash') {
            cust.sheetName = 'All Other Work';
            cust.serviceCategory = 'Car Washing';
            cust.serviceType = cust.serviceType || cust.packageType || 'Car Washing';
          } else if (cat === 'Solar Panel Cleaning' || cat === 'solar_cleaning' || cat === 'Solar Cleaning' || cat === 'solar') {
            cust.sheetName = 'All Other Work';
            cust.serviceCategory = 'Solar Panel Cleaning';
            cust.serviceType = cust.serviceType || cust.packageType || 'Solar Panel Cleaning';
          } else if (cat === 'Detailing' || cat === 'detailing') {
            cust.sheetName = 'All Other Work';
            cust.serviceCategory = 'Detailing';
            cust.serviceType = cust.serviceType || cust.packageType || 'Detailing';
          }

          if (!cust.profileOnly && !cust.packagesPurchased) cust.packagesPurchased = '1';

          if (cust.staffName !== undefined || cust.staffId !== undefined) {
            const sNameRaw = (cust.staffName || '').toString().trim();
            const sIdRaw = (cust.staffId || '').toString().trim();
            if ((!sNameRaw && !sIdRaw) || sNameRaw.toLowerCase() === 'unassigned' || sNameRaw.toLowerCase() === 'none' || sIdRaw.toLowerCase() === 'unassigned' || sIdRaw.toLowerCase() === 'none') {
              cust.staffName = '';
              cust.staffId = '';
            } else {
              cust.staffName = sNameRaw;
              cust.staffId = sIdRaw;
              if (!cust.staffId && appState.staffList) {
                const sObj = appState.staffList.find(s => (s.name || '').trim().toLowerCase() === sNameRaw.toLowerCase());
                if (sObj && sObj.id) cust.staffId = sObj.id;
              }
              if (!cust.staffName && appState.staffList && cust.staffId) {
                const sObj = appState.staffList.find(s => (s.id || '').trim().toUpperCase() === cust.staffId.toUpperCase());
                if (sObj && sObj.name) cust.staffName = sObj.name;
              }
            }
          }

          if (isNeonConfigured()) {
            try {
              const adminUser = getAdminActor();
              const neonSaveRes = await adminService.saveCustomer(cust, adminUser);
              if (!neonSaveRes || neonSaveRes.success === false) {
                res.writeHead((neonSaveRes && neonSaveRes.statusCode) || 400, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify(neonSaveRes || { success: false, error: 'Failed to save customer.' }));
              }
              invalidateLiveCustomersCache();
              broadcastAdminRealtimeEvent('CUSTOMERS_CHANGED', { customerId: neonSaveRes.customerId });
              res.writeHead(200, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify(neonSaveRes));
            } catch (err) {
              res.writeHead(err.statusCode || 500, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: err.message }));
            }
          }

          if (!appState.customers) appState.customers = [];
          if (!cust.nameHi && cust.customerName) {
            try { cust.nameHi = await indicService.transliterateName(cust.customerName); } catch (e) { cust.nameHi = cust.customerName; }
          }
          if (!cust.addressHi && cust.address) {
            try { cust.addressHi = await indicService.transliterateAddress(cust.address); } catch (e) { cust.addressHi = cust.address; }
          }
          if (!cust.secondaryAddressHi && cust.secondaryAddress) {
            try { cust.secondaryAddressHi = await indicService.transliterateAddress(cust.secondaryAddress); } catch (e) { cust.secondaryAddressHi = cust.secondaryAddress; }
          }

          if (!cust.id) {
            cust.id = (isLeadSave ? 'lead_' : 'cust_') + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
          }
          if (!cust.customerCode) {
            const codePrefix = isLeadSave ? 'LEAD_' : (cust.sheetName === 'All Other Work' ? 'CUST_AOW_' : 'CUST_DC_');
            const phonePart = normCustPhone || `NOP_${Date.now().toString().slice(-4)}`;
            cust.customerCode = `${codePrefix}${phonePart}_${Date.now().toString().slice(-3)}`.slice(0, 32);
          }

          const existingIdx = appState.customers.findIndex(c => {
            if (cust.id && c.id === cust.id) return true;
            if (cust.customerCode && c.customerCode === cust.customerCode) return true;
            if (normCustPhone && c.customerNumber === normCustPhone && c.customerName === cust.customerName) return true;
            return false;
          });
          if (existingIdx >= 0) {
            appState.customers[existingIdx] = Object.assign({}, appState.customers[existingIdx], cust);
          } else {
            cust.rowIndex = appState.customers.length + 2;
            appState.customers.unshift(cust);
          }
          saveLocalData(appState);
          invalidateLiveCustomersCache();

          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({
            success: true,
            isLead: Boolean(cust.isLead),
            message: cust.isLead ? 'Lead saved successfully' : 'Customer saved successfully'
          }));
        }

        // Admin: Update Customer (Guards against duplicate/orphaned rows and cross-sheet corruption)
        if (payload.action === 'updateCustomer') {
          const cust = payload.customerData;
          if (!cust || (!cust.id && (!cust.sheetName || !cust.rowIndex))) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Missing customer reference for update' }));
          }
          const authz = await enforceCustomerAdminAction('crm.customers.write', {
            businessUnitId: cust.businessUnitId || cust.business_unit_id || null,
            cityId: cust.cityId || cust.city_id || null,
            targetCustomerRef: cust.id || null
          });
          if (!authz.ok) {
            res.writeHead(authz.status, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, code: authz.code || 'FORBIDDEN', error: authz.error }));
          }
          if (cust) {
            if (cust.carMake === undefined && cust.car_make !== undefined) cust.carMake = cust.car_make;
            if (cust.carColor === undefined && cust.car_color !== undefined) cust.carColor = cust.car_color;
            if (cust.car_make === undefined && cust.carMake !== undefined) cust.car_make = cust.carMake;
            if (cust.car_color === undefined && cust.carColor !== undefined) cust.car_color = cust.carColor;
          }

          const rowIdx = cust.rowIndex ? parseInt(cust.rowIndex, 10) : 0;
          if (!cust.id && (isNaN(rowIdx) || rowIdx < 2)) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Invalid row index for update' }));
          }

          // Service category & sheet mapping: dynamic support for all categories
          const cat = (cust.serviceCategory || cust.category || '').toString().trim();
          if (cat === 'Daily Car Cleaning' || cat === 'Daily Clean' || cat === 'daily_car_cleaning' || /daily/i.test(cat) || /dcc/i.test(cat)) {
            cust.serviceCategory = 'Daily Car Cleaning';
            cust.sheetName = 'Daily Clean';
          } else if (cat) {
            cust.sheetName = 'All Other Work';
            if (cat === 'solar_cleaning' || cat === 'Solar Panel Cleaning' || /solar/i.test(cat)) {
              cust.serviceCategory = 'Solar Panel Cleaning';
            } else if (cat === 'interior_detailing' || cat === 'Interior Detailing' || /interior/i.test(cat)) {
              cust.serviceCategory = 'Interior Detailing';
            } else if (cat === 'exterior_detailing' || cat === 'Exterior Detailing' || /exterior/i.test(cat)) {
              cust.serviceCategory = 'Exterior Detailing';
            } else if (cat === 'car_washing' || cat === 'Car Washing' || cat === 'Car Wash' || /wash/i.test(cat)) {
              cust.serviceCategory = 'Car Washing';
            } else {
              cust.serviceCategory = cat;
            }
          }

          // Mobile Validation & Normalization for Customer (Task P2.4)
          const rawCustPhone = (cust.customerNumber || cust.phone || cust.custPhone || cust.mobile || '').toString().trim();
          let localCust = null;
          if (appState.customers && appState.customers.length > 0) {
            localCust = appState.customers.find(c =>
              (cust.id && (c.id === cust.id || c._id === cust.id)) ||
              (c.sheetName === cust.sheetName && parseInt(c.rowIndex, 10) === rowIdx)
            );
          }

          if (rawCustPhone) {
            if (!isValidIndianMobile(rawCustPhone)) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({
                success: false,
                error: 'Please enter a valid 10-digit Indian mobile number (starting with 6, 7, 8, or 9). (Invalid Indian mobile number)'
              }));
            }
            const normCustPhone = normalizeIndianMobile(rawCustPhone);
            cust.customerNumber = normCustPhone;
            if (cust.phone) cust.phone = normCustPhone;
            if (cust.custPhone) cust.custPhone = normCustPhone;
            if (cust.mobile) cust.mobile = normCustPhone;
          } else if (localCust && (localCust.customerNumber || localCust.phone)) {
            const preservedPhone = localCust.customerNumber || localCust.phone;
            cust.customerNumber = preservedPhone;
            if (cust.phone) cust.phone = preservedPhone;
          } else if (cust.id && (isNeonConfigured() || localCust)) {
            // Partial update for existing customer (e.g. register vehicle, toggle status)
            // Existing customer phone is preserved in customer master.
          } else {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({
              success: false,
              error: 'Please enter a valid 10-digit Indian mobile number (starting with 6, 7, 8, or 9). (Invalid Indian mobile number)'
            }));
          }

          const photoObj = cust.photoFile || cust.photoData;
          if (photoObj && photoObj.base64) {
            try {
              const uploadedUrl = await uploadToCloudinary(photoObj);
              if (uploadedUrl) cust.photoUrl = uploadedUrl;
            } catch (uErr) {
              console.error('Photo upload process failed:', uErr);
            }
            delete cust.photoFile;
            delete cust.photoData;
          }
          await processVehiclePhotos(cust.vehicles);

          if (cust.staffName !== undefined || cust.staffId !== undefined) {
            const sNameRaw = (cust.staffName || '').toString().trim();
            const sIdRaw = (cust.staffId || '').toString().trim();
            if ((!sNameRaw && !sIdRaw) || sNameRaw.toLowerCase() === 'unassigned' || sNameRaw.toLowerCase() === 'none' || sIdRaw.toLowerCase() === 'unassigned' || sIdRaw.toLowerCase() === 'none') {
              cust.staffName = '';
              cust.staffId = '';
            } else {
              cust.staffName = sNameRaw;
              cust.staffId = sIdRaw;
              if (!cust.staffId && appState.staffList) {
                const sObj = appState.staffList.find(s => (s.name || '').trim().toLowerCase() === sNameRaw.toLowerCase());
                if (sObj && sObj.id) cust.staffId = sObj.id;
              }
              if (!cust.staffName && appState.staffList && cust.staffId) {
                const sObj = appState.staffList.find(s => (s.id || '').trim().toUpperCase() === cust.staffId.toUpperCase());
                if (sObj && sObj.name) cust.staffName = sObj.name;
              }
            }
          }

          if (isNeonConfigured()) {
            try {
              const adminUser = getAdminActor();
              const neonUpdateRes = await adminService.updateCustomer(cust, adminUser);
              if (!neonUpdateRes || !neonUpdateRes.success) {
                res.writeHead((neonUpdateRes && neonUpdateRes.statusCode) || 400, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify({
                  success: false,
                  error: neonUpdateRes ? neonUpdateRes.error : 'Failed to update customer.',
                  ...(neonUpdateRes && neonUpdateRes.code ? { code: neonUpdateRes.code } : {})
                }));
              }
              invalidateLiveCustomersCache();
              broadcastAdminRealtimeEvent('CUSTOMERS_CHANGED', { customerId: cust.id });
              res.writeHead(200, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify(neonUpdateRes));
            } catch (err) {
              const statusCode = err.statusCode || 500;
              res.writeHead(statusCode, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({
                success: false,
                error: err.message,
                ...(err.code ? { code: err.code } : {})
              }));
            }
          }

          if (appState.customers && appState.customers.length > 0) {
            const localIdx = appState.customers.findIndex(c => (cust.id && c.id === cust.id) || (c.sheetName === cust.sheetName && parseInt(c.rowIndex, 10) === rowIdx) || (parseInt(c.rowIndex, 10) === rowIdx));
            if (localIdx >= 0) {
              if (!cust.nameHi && cust.customerName) {
                try { cust.nameHi = await indicService.transliterateName(cust.customerName); } catch (e) { cust.nameHi = cust.customerName; }
              }
              if (!cust.addressHi && cust.address) {
                try { cust.addressHi = await indicService.transliterateAddress(cust.address); } catch (e) { cust.addressHi = cust.address; }
              }
              if (!cust.secondaryAddressHi && cust.secondaryAddress) {
                try { cust.secondaryAddressHi = await indicService.transliterateAddress(cust.secondaryAddress); } catch (e) { cust.secondaryAddressHi = cust.secondaryAddress; }
              }
              appState.customers[localIdx] = Object.assign({}, appState.customers[localIdx], cust);
              saveLocalData(appState);
            }
          }
          invalidateLiveCustomersCache();

          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: true, message: 'Customer details updated successfully' }));
        }

        // Admin: Backfill Hindi (Google Indic Transliteration for existing records)
        if (payload.action === 'backfillHindi') {
          if (isNeonConfigured()) {
            try {
              const backfillRes = await adminService.backfillHindiCustomerData('admin');
              invalidateLiveCustomersCache();
              res.writeHead(200, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify(backfillRes));
            } catch (err) {
              res.writeHead(500, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: err.message }));
            }
          }

          let updated = 0;
          if (appState.customers && appState.customers.length > 0) {
            for (const c of appState.customers) {
              let changed = false;
              if (!c.nameHi && c.customerName) {
                c.nameHi = await indicService.transliterateName(c.customerName);
                changed = true;
              }
              if (!c.addressHi && c.address) {
                c.addressHi = await indicService.transliterateAddress(c.address);
                changed = true;
              }
              if (!c.secondaryAddressHi && c.secondaryAddress) {
                c.secondaryAddressHi = await indicService.transliterateAddress(c.secondaryAddress);
                changed = true;
              }
              if (changed) updated++;
            }
            saveLocalData(appState);
            invalidateLiveCustomersCache();
          }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: true, total: (appState.customers || []).length, updated }));
        }

        // Admin: Delete Customer or Lead
        if (payload.action === 'deleteCustomer' || payload.action === 'deleteLead') {
          const custId = (payload.id || payload.customerId || payload.customerCode || payload.leadId || '').toString().trim();
          if (!custId) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Customer ID is required.' }));
          }
          const isLeadDelete = payload.action === 'deleteLead';
          const authz = await enforceCustomerAdminAction(isLeadDelete ? 'crm.leads.write' : 'crm.asset.delete', {
            targetCustomerRef: isLeadDelete ? null : custId
          });
          if (!authz.ok) {
            res.writeHead(authz.status, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, code: authz.code || 'FORBIDDEN', error: authz.error }));
          }
          if (isNeonConfigured()) {
            try {
              const delRes = await adminService.deleteCustomer(custId, {
                reason: payload.reason || 'Administrative deletion',
                adminUser: getAdminActor()
              });
              invalidateLiveCustomersCache();
              broadcastAdminRealtimeEvent('CUSTOMERS_CHANGED', { customerId: custId });
              const statusCode = (delRes && delRes.success) ? 200 : ((delRes && delRes.statusCode) || 400);
              res.writeHead(statusCode, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify(delRes));
            } catch (err) {
              res.writeHead(err.statusCode || 500, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: err.message, ...(err.code ? { code: err.code } : {}) }));
            }
          }

          if (appState && Array.isArray(appState.customers)) {
            appState.customers = appState.customers.filter(c => {
              const cid = (c.id || c.customerId || c.customerCode || '').toString().trim().toLowerCase();
              const row = (c.rowIndex !== undefined ? String(c.rowIndex) : '');
              const target = custId.toLowerCase();
              return cid !== target && row !== target;
            });
            saveLocalData(appState);
          }
          invalidateLiveCustomersCache();
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: true, message: 'Customer deleted successfully.' }));
        }

        // Admin: Set Customer Active Status (Soft Deactivate / Reactivate)
        if (payload.action === 'setCustomerActiveStatus') {
          const custId = (payload.id || payload.customerId || '').toString().trim();
          if (!custId) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Customer ID is required.' }));
          }
          const authz = await enforceCustomerAdminAction('crm.customers.write', {
            targetCustomerRef: custId
          });
          if (!authz.ok) {
            res.writeHead(authz.status, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, code: authz.code || 'FORBIDDEN', error: authz.error }));
          }
          if (isNeonConfigured()) {
            try {
              const resObj = await adminService.toggleCustomerActive(custId, {
                isActive: payload.isActive,
                reason: payload.reason || null,
                adminUser: getAdminActor()
              });
              invalidateLiveCustomersCache();
              broadcastAdminRealtimeEvent('CUSTOMERS_CHANGED', { customerId: custId });
              res.writeHead(resObj.success ? 200 : (resObj.statusCode || 400), { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify(resObj));
            } catch (err) {
              res.writeHead(err.statusCode || 500, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: err.message, ...(err.code ? { code: err.code } : {}) }));
            }
          }
          if (appState && Array.isArray(appState.customers)) {
            const idx = appState.customers.findIndex((c) => String(c.id || c.customerCode) === custId);
            if (idx >= 0) {
              const nextActive = payload.isActive !== undefined ? Boolean(payload.isActive) : !Boolean(appState.customers[idx].isActive !== false);
              appState.customers[idx].isActive = nextActive;
              appState.customers[idx].status = nextActive ? 'active' : 'inactive';
              saveLocalData(appState);
            }
          }
          invalidateLiveCustomersCache();
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: true, customerId: custId, isActive: Boolean(payload.isActive) }));
        }

        // Admin: Guarded Customer Archive (Refuses hard delete; checks active bookings/jobs/contracts/entitlements)
        if (payload.action === 'archiveCustomer') {
          const custId = (payload.id || payload.customerId || '').toString().trim();
          if (!custId) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Customer ID is required.' }));
          }
          const authz = await enforceCustomerAdminAction('crm.asset.delete', {
            targetCustomerRef: custId
          });
          if (!authz.ok) {
            res.writeHead(authz.status, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, code: authz.code || 'FORBIDDEN', error: authz.error }));
          }
          if (isNeonConfigured()) {
            try {
              const resObj = await adminService.archiveCustomer(custId, {
                reason: payload.reason || 'Archived by administrator',
                adminUser: getAdminActor()
              });
              invalidateLiveCustomersCache();
              if (resObj && resObj.success) {
                broadcastAdminRealtimeEvent('CUSTOMERS_CHANGED', { customerId: custId });
              }
              res.writeHead(resObj.success ? 200 : (resObj.statusCode || 400), { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify(resObj));
            } catch (err) {
              res.writeHead(err.statusCode || 500, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: err.message, ...(err.code ? { code: err.code } : {}) }));
            }
          }
          if (appState && Array.isArray(appState.customers)) {
            const idx = appState.customers.findIndex((c) => String(c.id || c.customerCode) === custId);
            if (idx >= 0) {
              appState.customers[idx].isActive = false;
              appState.customers[idx].status = 'inactive';
              saveLocalData(appState);
            }
          }
          invalidateLiveCustomersCache();
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: true, customerId: custId, archived: true }));
        }

        // Staff / Offline: Sync Completions Batch
        if (payload.action === 'syncCompletions') {
          const sess = await getSessionInfo(token);
          const staffSess = (sess && sess.userType === 'staff') ? sess : getValidStaffSession(token);
          if (!staffSess) {
            res.writeHead(401, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Unauthorized: Staff session required' }));
          }
          const staffCode = staffSess.staffCode || staffSess.staffId;
          const batchRes = await offlineSyncService.processCompletionBatch({
            staffCodeOrId: staffCode,
            completions: payload.completions || [],
            clientIp: getClientIp(req),
            uploadPhotoFn: uploadToCloudinary
          });

          // Broadcast authoritative realtime events for every newly committed offline completion
          if (batchRes && Array.isArray(batchRes.results)) {
            for (const r of batchRes.results) {
              if (r && r.status === 'synced' && !r.idempotent) {
                if (r.jobId) {
                  await broadcastAuthoritativeSpecialJobEvent('completed', {
                    jobId: r.jobId,
                    logId: r.logId,
                    clientMutationId: r.mutationId,
                    staffCode: staffCode,
                    isStaffAction: true
                  });
                } else if (r.logId) {
                  await broadcastAuthoritativeDailyCleanEvent(r.status === 'car_not_present' ? 'car_not_present' : 'completed', {
                    logId: r.logId,
                    clientMutationId: r.mutationId,
                    staffCode: staffCode,
                    serviceDate: r.serviceDate,
                    isStaffAction: true
                  });
                }
              }
            }
          }

          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify(batchRes));
        }

        // Admin: Query Audit Logs
        if (payload.action === 'getAuditLogs') {
          const adminSess = await resolveAdminSession(token);
          if (!adminSess) {
            res.writeHead(401, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({
              success: false,
              error: 'Unauthorized: Admin privileges required to view audit logs',
              unauthorized: true
            }));
          }
          if (payload.entityType === 'customer' && payload.entityId) {
            const authz = await enforceCustomerAdminAction('crm.customers.read', {
              targetCustomerRef: payload.entityId
            });
            if (!authz.ok) {
              res.writeHead(authz.status, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, code: authz.code || 'FORBIDDEN', error: authz.error }));
            }
          }
          const logs = await repos.auditLogs.queryLogs({
            entityType: payload.entityType || null,
            entityId: payload.entityId || null,
            limit: payload.limit || 100
          });
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: true, logs }));
        }

        // Staff: Record Single Daily Clean with Photo Proof
        if (payload.action === 'recordDailyCleanWithPhoto') {
          const staffSess = await resolveStaffSession(token);
          const adminSess = await resolveAdminSession(token);

          if (!staffSess && !adminSess) {
            res.writeHead(401, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Unauthorized: Staff or Admin session required' }));
          }

          if (payload.jobId) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({
              success: false,
              error: 'Daily clean endpoint does not accept service jobId; use the canonical job completion flow.'
            }));
          }

          // Security: Prevent client-supplied staff ID spoofing
          if (staffSess && !adminSess && payload.staffId) {
            const myCode = (staffSess.staffCode || '').toUpperCase();
            const myId = (staffSess.staffId || '').toUpperCase();
            const reqUpper = String(payload.staffId).toUpperCase();
            if (reqUpper !== myCode && reqUpper !== myId) {
              res.writeHead(403, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Forbidden: Staff attribution spoofing attempt blocked' }));
            }
          }

          const staffCode = (staffSess && (staffSess.staffCode || staffSess.staffId)) || payload.staffId || 'STF01';
          let uploadedPhotoUrl = payload.photoUrl || null;

          // Upload photo if base64 provided (validated strictly via magic bytes & 5MB cap inside uploadToCloudinary)
          const photoObj = payload.photoData || payload.photoFile || (payload.photoBase64 ? { base64: payload.photoBase64, mimeType: payload.mimeType || 'image/jpeg' } : null);
          if (photoObj && photoObj.base64) {
            try {
              uploadedPhotoUrl = await uploadToCloudinary(photoObj);
            } catch (uErr) {
              console.error('Photo upload failed:', uErr.message);
              const errStatus = uErr && uErr.statusCode === 400 ? 400 : 502;
              res.writeHead(errStatus, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Photo upload failed: ' + uErr.message }));
            }
          }

          const isCarNotPresent = Boolean(payload.carNotPresent || payload.tag === 'car_not_present');
          const effectiveTag = payload.tag || (isCarNotPresent ? 'car_not_present' : null);
          const effectiveStatus = payload.status || (isCarNotPresent ? 'car_not_present' : 'completed');
          const effectiveNotes = payload.notes || (isCarNotPresent ? 'Car not present (à¤—à¤¾à¤¡à¤¼à¥€ à¤ªà¤¾à¤°à¥à¤•à¤¿à¤‚à¤— à¤®à¥‡à¤‚ à¤®à¥Œà¤œà¥‚à¤¦ à¤¨à¤¹à¥€à¤‚ à¤¥à¥€ - à¤–à¤¾à¤²à¥€ à¤¸à¥à¤ªà¥‰à¤Ÿ à¤«à¥‹à¤Ÿà¥‹)' : 'Daily clean verified with photo proof');

          // Evidence Validation: Mandatory photo proof for completed daily cleaning (field staff)
          if (staffSess && !adminSess && effectiveStatus === 'completed' && !uploadedPhotoUrl) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Photo proof is strictly required for daily clean completion.' }));
          }

          const completedAt = payload.completedAtDevice || new Date().toISOString();
          const mutationId = payload.clientMutationId || crypto.randomUUID();

          const mappedDccStatus = effectiveStatus === 'car_not_present' ? 'car_not_available' : effectiveStatus;
          if (isNeonConfigured()) {
            try {
              if (!payload.vehicleId) {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify({ success: false, error: 'vehicleId is required for Daily Clean recording.' }));
              }

              let staff = null;
              if (/^[0-9a-f]{8}-[0-9a-f]{4}/i.test(staffCode)) {
                staff = await repos.staff.findById(staffCode);
              } else {
                staff = await repos.staff.findByStaffCode(staffCode);
              }

              if (!staff) {
                res.writeHead(404, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify({ success: false, error: `Staff '${staffCode}' not found` }));
              }

              if (staffSess && !adminSess && !staffCapabilityService.isDccEligible(staff)) {
                res.writeHead(403, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify({ success: false, error: 'Forbidden: Staff member is not authorized for Daily Car Cleaning (DCC).' }));
              }

              const vehicle = await repos.vehicles.findById(payload.vehicleId);
              if (!vehicle) {
                res.writeHead(404, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify({ success: false, error: `Vehicle '${payload.vehicleId}' not found` }));
              }
              if (payload.customerId && String(vehicle.customer_id) !== String(payload.customerId)) {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify({ success: false, error: 'Vehicle does not belong to specified customer.' }));
              }

              const istDate = repos.dccDailyJobs.computeIstServiceDate(completedAt);
              const existingDaily = await repos.dccDailyJobs.findByDateAndVehicle(istDate, vehicle.id);
              // Treat a completed stop with a new completed proof as a photo replacement even
              // when an older client omitted or miscomputed the retakePhoto hint.
              const isPhotoRetake = Boolean(existingDaily && existingDaily.status === 'completed' && mappedDccStatus === 'completed');
              const activeStop = repos.routes.findActiveStopByVehicleId
                ? await repos.routes.findActiveStopByVehicleId(vehicle.id)
                : null;

              if (staffSess && !adminSess) {
                let authorized = false;
                if (existingDaily && String(existingDaily.assigned_staff_id) === String(staff.id)) {
                  authorized = true;
                } else if (activeStop) {
                  const stopOwnerId = activeStop.assigned_staff_id || activeStop.staff_id || '';
                  if (String(stopOwnerId) === String(staff.id)) {
                    authorized = true;
                  } else if (repos.routes.findActiveTempAssignments) {
                    const covers = await repos.routes.findActiveTempAssignments({ routeId: activeStop.route_id, istDate });
                    if (covers.some(c => String(c.cover_staff_id) === String(staff.id))) {
                      authorized = true;
                    }
                  }
                }
                if (!authorized) {
                  res.writeHead(403, { 'Content-Type': 'application/json' });
                  return res.end(JSON.stringify({ success: false, error: 'Forbidden: You are not assigned to this vehicle route or daily job.' }));
                }
              }

              // Calculate in-house Haversine distance against customer location (non-blocking)
              const punchLoc = await computePunchLocationMetrics(payload, {
                locationId: vehicle.location_id,
                customerId: vehicle.customer_id
              });
              const punchDistMeters = punchLoc.gpsDistanceMeters;
              const punchVerified = punchLoc.gpsVerified;

              const outcome = await db.withTransaction(async (client) => {
                return dccEntitlementService.punchDccJobWithEntitlement(client, {
                  jobDateIst: istDate,
                  completedAt,
                  mutationId,
                  bookingId: payload.bookingId || existingDaily?.booking_id || null,
                  routeId: activeStop?.route_id || existingDaily?.route_id || null,
                  routeStopId: activeStop?.id || existingDaily?.route_stop_id || null,
                  vehicleId: vehicle.id,
                  customerId: vehicle.customer_id,
                  locationId: vehicle.location_id || activeStop?.location_id,
                  assignedStaffId: existingDaily?.assigned_staff_id || staff.id,
                  actualStaffId: staff.id,
                  frequency: existingDaily?.frequency || 'daily',
                  status: mappedDccStatus,
                  photoUrl: uploadedPhotoUrl,
                  gpsLat: punchLoc.gpsLat,
                  gpsLng: punchLoc.gpsLng,
                  gpsAccuracy: punchLoc.gpsAccuracy,
                  gpsDistanceMeters: punchDistMeters,
                  gpsVerified: punchVerified,
                  notes: effectiveNotes,
                  isAdmin: Boolean(adminSess),
                  actor: staff.staff_code || staff.id || 'staff',
                });
              });

              if (!outcome.idempotent) {
                await broadcastAuthoritativeDailyCleanEvent(isCarNotPresent ? 'car_not_present' : outcome.log.status, {
                  logId: outcome.log?.id,
                  log: outcome.log,
                  serviceDate: istDate,
                  isCarNotPresent,
                  clientMutationId: mutationId,
                  staffName: staff.name,
                  staffCode: staff.staff_code || staff.id,
                  isStaffAction: true,
                  isPhotoRetake
                });
              } else {
                broadcastAdminRealtimeEvent('DAILY_CLEAN_CHANGED', { action: 'recorded', log: outcome.log, serviceDate: istDate, idempotent: true });
              }
              res.writeHead(200, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({
                success: true,
                log: outcome.log,
                job: outcome.job,
                photoUrl: uploadedPhotoUrl,
                photoReplaced: isPhotoRetake,
                serviceDate: istDate,
                idempotent: outcome.idempotent || false
              }));
            } catch (neonErr) {
              console.error('Neon punchDccJob error:', neonErr.message);
              const statusCode = neonErr.statusCode || (/not found/i.test(neonErr.message) ? 404 : (/ineligible|cannot overwrite|required|already been used/i.test(neonErr.message) ? 400 : 500));
              res.writeHead(statusCode, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({
                success: false,
                ...(neonErr.code ? { code: neonErr.code } : {}),
                error: neonErr.message
              }));
            }
          }

          // Local fallback mode
          if (!appState.serviceLogs) appState.serviceLogs = [];

          // Authorization: Ensure staff is assigned to the active route for this stop
          if (staffSess && !adminSess && payload.subscriptionId && repos.routes && repos.routes.findActiveStopBySubscriptionAndVehicle) {
            const activeStop = await repos.routes.findActiveStopBySubscriptionAndVehicle(payload.subscriptionId, payload.vehicleId);
            if (activeStop && activeStop.assigned_staff_id && staffCode) {
              if (activeStop.assigned_staff_id !== staffCode) {
                res.writeHead(403, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify({ success: false, error: 'Forbidden: You are not assigned to the active route for this stop.' }));
              }
            }
          }

          const istServiceDate = completedAt.split('T')[0];

          // Local Duplicate Guard
          if (payload.subscriptionId && payload.vehicleId) {
            const existingLocal = appState.serviceLogs.find(
              l => l.subscription_id === payload.subscriptionId && l.vehicle_id === payload.vehicleId && l.service_date === istServiceDate
            );
            if (existingLocal) {
              if (existingLocal.status === effectiveStatus) {
                res.writeHead(200, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify({
                  success: true,
                  log: existingLocal,
                  photoUrl: uploadedPhotoUrl,
                  serviceDate: istServiceDate,
                  idempotent: true
                }));
              }
              if (existingLocal.status === 'completed' && effectiveStatus !== 'completed' && !adminSess) {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify({ success: false, error: 'Cannot overwrite already completed daily clean without admin authorization' }));
              }
              existingLocal.status = effectiveStatus;
              existingLocal.car_not_present = isCarNotPresent;
              existingLocal.tag = effectiveTag;
              saveLocalData(appState);
              res.writeHead(200, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: true, log: existingLocal, serviceDate: istServiceDate, conflictResolved: true }));
            }
          }

          const localLog = {
            id: mutationId,
            client_mutation_id: mutationId,
            staff_code: staffCode,
            subscription_id: payload.subscriptionId,
            vehicle_id: payload.vehicleId,
            customer_id: payload.customerId,
            customer_name: payload.customerName,
            registration_no: payload.registrationNo,
            photo_url: uploadedPhotoUrl,
            service_date: completedAt.split('T')[0],
            completed_at_device: completedAt,
            synced_at_server: new Date().toISOString(),
            status: effectiveStatus,
            notes: effectiveNotes,
            car_not_present: isCarNotPresent,
            tag: effectiveTag
          };
          appState.serviceLogs.unshift(localLog);
          saveLocalData(appState);

          const localStaff = (appState.staffList || []).find(s => s.id === staffCode || s.phone === staffCode) || staffSess;
          await broadcastAuthoritativeDailyCleanEvent(isCarNotPresent ? 'car_not_present' : (localLog.status === 'completed' ? 'completed' : localLog.status), {
            logId: localLog.id,
            log: localLog,
            serviceDate: localLog.service_date,
            isCarNotPresent,
            clientMutationId: mutationId,
            staffName: (localStaff && localStaff.name) || (staffSess && staffSess.name) || staffCode,
            staffCode: (localStaff && (localStaff.staff_code || localStaff.id)) || staffCode,
            isStaffAction: true
          });
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({
            success: true,
            log: localLog,
            photoUrl: uploadedPhotoUrl,
            serviceDate: localLog.service_date
          }));
        }

        // Admin: Query Daily Clean Reports with Rich Filtering
        if (payload.action === 'getDailyCleanReports') {
          const adminSess = await resolveAdminSession(token);
          if (!adminSess) {
            res.writeHead(401, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({
              success: false,
              error: 'Unauthorized: Admin privileges required to view daily clean reports',
              unauthorized: true
            }));
          }

          if (isNeonConfigured()) {
            try {
              const adminScope = await resolvePostApiAdminScope(centralAuth && centralAuth.adminSess);
              const reports = await repos.dccDailyJobs.queryDailyJobs({
                startDate: payload.startDate || payload.date || null,
                endDate: payload.endDate || payload.date || null,
                staffId: payload.staffId || null,
                routeId: payload.routeId || null,
                status: payload.status || null,
                search: payload.search || null,
                limit: payload.limit ? parseInt(payload.limit, 10) : 200,
                offset: payload.offset ? parseInt(payload.offset, 10) : 0
              });
              const scopedRecords = filterRecordsByAdminScope(adminScope, reports.records || []);
              const scopedPending = filterRecordsByAdminScope(adminScope, reports.pendingRecords || []);
              res.writeHead(200, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({
                ...reports,
                records: scopedRecords,
                pendingRecords: scopedPending,
                persistenceMode: 'postgresql'
              }));
            } catch (reportErr) {
              console.error('getDailyCleanReports error:', reportErr.message);
              res.writeHead(500, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: reportErr.message }));
            }
          }

          // Local fallback mode
          const logs = appState.serviceLogs || [];
          const filtered = logs.filter(l => {
            if (payload.startDate && l.service_date < payload.startDate) return false;
            if (payload.endDate && l.service_date > payload.endDate) return false;
            if (payload.staffId && payload.staffId !== 'all' && l.staff_code !== payload.staffId) return false;
            if (payload.hasPhoto === 'yes' && (!l.photo_url || !l.photo_url.trim())) return false;
            if (payload.hasPhoto === 'no' && l.photo_url && l.photo_url.trim()) return false;
            if (payload.carNotPresent === 'yes' && (!l.car_not_present && l.tag !== 'car_not_present')) return false;
            if (payload.carNotPresent === 'no' && (l.car_not_present || l.tag === 'car_not_present')) return false;
            if (payload.tag && l.tag !== payload.tag) return false;
            if (payload.search && payload.search.trim()) {
              const s = payload.search.trim().toLowerCase();
              const match = (l.customer_name && l.customer_name.toLowerCase().includes(s)) ||
                            (l.registration_no && l.registration_no.toLowerCase().includes(s));
              if (!match) return false;
            }
            return true;
          });

          // Calculate consecutive times on filtered logs
          const staffLogMap = {};
          filtered.forEach(l => {
            const sc = l.staff_code || l.staff_id || 'unknown';
            if (!staffLogMap[sc]) staffLogMap[sc] = [];
            staffLogMap[sc].push(l);
          });
          Object.values(staffLogMap).forEach(list => {
            list.sort((a, b) => new Date(a.completed_at_device || 0) - new Date(b.completed_at_device || 0));
            list.forEach((curr, idx) => {
              const cleanDuration = (curr.device_metadata && curr.device_metadata.durationMinutes) ? curr.device_metadata.durationMinutes : 10;
              curr.cleaningDurationMinutes = cleanDuration;
              if (idx === 0) {
                curr.transitDurationMinutes = null;
                curr.prevLocation = null;
              } else {
                const prev = list[idx - 1];
                const diffMs = new Date(curr.completed_at_device || 0).getTime() - new Date(prev.completed_at_device || 0).getTime();
                const totalCycle = Math.max(1, Math.round(diffMs / 60000));
                curr.transitDurationMinutes = Math.max(1, totalCycle - cleanDuration);
                curr.prevLocation = prev.address_text || prev.parking_details || null;
              }
            });
          });

          const withPhotoCount = filtered.filter(l => l.photo_url && l.photo_url.trim()).length;
          const staffMatrix = (appState.staffList || []).map(s => {
            const staffCleaned = filtered.filter(l => l.staff_code === s.id || l.staff_id === s.id);
            return {
              staffId: s.id,
              staffCode: s.id,
              staffName: s.name,
              cleanedCount: staffCleaned.length,
              pendingCount: 0,
              totalAssigned: staffCleaned.length,
              lastPunchTime: staffCleaned.length > 0 ? staffCleaned[0].completed_at_device : null,
              lastLocation: staffCleaned.length > 0 ? (staffCleaned[0].address_text || 'Field') : null,
              status: staffCleaned.length > 0 ? 'Active on Route ðŸŸ¢' : 'Shift Starting â³'
            };
          });

          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({
            success: true,
            records: filtered,
            pendingRecords: [],
            summary: {
              totalCleaned: filtered.length,
              totalPending: 0,
              totalScheduled: filtered.length,
              withPhotoCount,
              withoutPhotoCount: filtered.length - withPhotoCount,
              carNotPresentCount: filtered.filter(l => l.car_not_present || l.tag === 'car_not_present').length,
              activeStaffCount: new Set(filtered.map(l => l.staff_code)).size,
              photoRate: filtered.length > 0 ? Math.round((withPhotoCount / filtered.length) * 100) : 0,
              latestPunchTime: filtered.length > 0 ? filtered[0].completed_at_device : null,
              staffMatrix
            }
          }));
        }

        // Admin: Update Status and Reason of a Daily Clean Report
        if (payload.action === 'updateDailyCleanReportStatus') {
          const adminSess = await resolveAdminSession(token);
          if (!adminSess) {
            res.writeHead(401, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({
              success: false,
              error: 'Unauthorized: Admin privileges required to update clean report status',
              unauthorized: true
            }));
          }

          const targetReportId = payload.reportId || payload.dccJobId;
          if (!targetReportId) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'reportId is required' }));
          }

          if (isNeonConfigured()) {
            try {
              const allowed = ['auto_generated', 'completed', 'car_not_available', 'customer_skipped', 'missed', 'cancelled'];
              if (!allowed.includes(payload.status)) {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify({ success: false, error: `Invalid DCC status '${payload.status}'.` }));
              }
              const overrideReason = String(payload.reason || payload.adminNotes || '').trim();
              if (!overrideReason) {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify({ success: false, code: 'OVERRIDE_REASON_REQUIRED', error: 'A mandatory reason is required for Admin DCC status overrides.' }));
              }
              const adminScope = await resolvePostApiAdminScope(centralAuth && centralAuth.adminSess);
              const existingRes = await db.query(
                `SELECT d.*
                 FROM public.dcc_daily_jobs d
                 WHERE d.id = $1 LIMIT 1`,
                [targetReportId]
              );
              const existingRow = existingRes.rows[0];
              if (!existingRow) {
                res.writeHead(404, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify({ success: false, error: 'DCC job not found' }));
              }
              if (adminScope && !adminScope.isSuperadmin && isRecordOutsideAdminScope(adminScope, existingRow)) {
                res.writeHead(403, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify({ success: false, code: 'ORG_SCOPE_DENIED', error: 'Forbidden: DCC job is outside your assigned organizational or route scope' }));
              }
              const overrideActor = getAdminActor();
              const overrideOutcome = await db.withTransaction(async (client) => {
                const resObj = await dccEntitlementService.overrideDccJobStatusWithEntitlement(client, {
                  jobId: targetReportId,
                  targetStatus: payload.status,
                  reason: overrideReason,
                  actor: overrideActor,
                  completedAt: payload.completedAt || null,
                });
                const row = resObj ? resObj.job : null;
                if (row && repos.auditLogs && typeof repos.auditLogs.logChange === 'function') {
                  await repos.auditLogs.logChange({
                    entityType: 'dcc_daily_job',
                    entityId: targetReportId,
                    action: 'DCC_STATUS_OVERRIDE',
                    changedBy: overrideActor,
                    beforeState: {
                      status: existingRow.status,
                      completedAt: existingRow.completed_at,
                      entitlementAccountId: existingRow.entitlement_account_id || null,
                      entitlementLedgerId: existingRow.entitlement_ledger_id || null,
                      adminNotes: existingRow.admin_notes || null
                    },
                    afterState: {
                      status: row.status,
                      completedAt: row.completed_at,
                      entitlementAccountId: row.entitlement_account_id || null,
                      entitlementLedgerId: row.entitlement_ledger_id || null,
                      ledgerEventId: resObj.ledgerEntry ? resObj.ledgerEntry.id : null,
                      reason: overrideReason,
                      overrideActor,
                      isManualOverride: true
                    }
                  }, client);
                }
                return resObj;
              });
              const updated = overrideOutcome ? overrideOutcome.job : null;
              if (!updated) {
                res.writeHead(404, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify({ success: false, error: 'DCC job not found' }));
              }
              await broadcastAuthoritativeDailyCleanEvent('updated', {
                reportId: targetReportId,
                status: payload.status,
                serviceDate: updated.job_date
              });
              res.writeHead(200, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: true, job: updated, report: updated }));
            } catch (err) {
              console.error('updateDailyCleanReportStatus error:', err.message);
              res.writeHead(err.statusCode || 400, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({
                success: false,
                ...(err.code ? { code: err.code } : {}),
                error: err.message
              }));
            }
          }

          // Local fallback mode
          if (!appState.serviceLogs) appState.serviceLogs = [];
          const logIdx = appState.serviceLogs.findIndex(l => l.id === payload.reportId);
          if (logIdx === -1) {
            res.writeHead(404, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: `Report '${payload.reportId}' not found` }));
          }
          if (appState.serviceLogs[logIdx].job_id || !appState.serviceLogs[logIdx].subscription_id) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Cannot modify special, SEE, or non-DCC service log history through Daily Clean report status endpoint.' }));
          }

          const isCnp = (payload.status === 'car_not_present');
          appState.serviceLogs[logIdx].status = payload.status || (isCnp ? 'car_not_present' : 'completed');
          appState.serviceLogs[logIdx].car_not_present = isCnp;
          appState.serviceLogs[logIdx].tag = isCnp ? 'car_not_present' : null;
          appState.serviceLogs[logIdx].admin_notes = payload.reason ? payload.reason.trim() : null;
          appState.serviceLogs[logIdx].admin_updated_at = new Date().toISOString();
          appState.serviceLogs[logIdx].admin_updated_by = adminSess.username || 'admin';
          if (isCnp) {
            appState.serviceLogs[logIdx].notes = 'Car not present (à¤—à¤¾à¤¡à¤¼à¥€ à¤ªà¤¾à¤°à¥à¤•à¤¿à¤‚à¤— à¤®à¥‡à¤‚ à¤®à¥Œà¤œà¥‚à¤¦ à¤¨à¤¹à¥€à¤‚ à¤¥à¥€ - à¤–à¤¾à¤²à¥€ à¤¸à¥à¤ªà¥‰à¤Ÿ à¤«à¥‹à¤Ÿà¥‹)';
          } else {
            appState.serviceLogs[logIdx].notes = 'Daily clean verified with photo proof';
          }
          saveLocalData(appState);

          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({
            success: true,
            report: appState.serviceLogs[logIdx],
            message: 'Report status updated successfully'
          }));
        }

        // Admin: Delete a Daily Clean Report
        if (payload.action === 'deleteDailyCleanReport') {
          const adminSess = await resolveAdminSession(token);
          if (!adminSess) {
            res.writeHead(401, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({
              success: false,
              error: 'Unauthorized: Admin privileges required to delete clean report',
              unauthorized: true
            }));
          }

          if (!payload.reportId) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'reportId is required' }));
          }

          if (isNeonConfigured()) {
            try {
              const resObj = await adminService.deleteDailyCleanReport({
                reportId: payload.reportId,
                reason: payload.reason || '',
                adminUser: adminSess.username || 'admin'
              });
              broadcastAdminRealtimeEvent('DAILY_CLEAN_CHANGED', { action: 'deleted', reportId: payload.reportId });
              res.writeHead(200, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify(resObj));
            } catch (err) {
              console.error('deleteDailyCleanReport error:', err.message);
              const statusCode = err.statusCode || (/not found/i.test(err.message) ? 404 : (/required|cannot delete|non-dcc/i.test(err.message) ? 400 : 500));
              res.writeHead(statusCode, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: err.message }));
            }
          }

          // Local fallback mode
          if (!appState.serviceLogs) appState.serviceLogs = [];
          const logIdx = appState.serviceLogs.findIndex(l => l.id === payload.reportId);
          if (logIdx === -1) {
            res.writeHead(404, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: `Report '${payload.reportId}' not found` }));
          }
          if (appState.serviceLogs[logIdx].job_id || !appState.serviceLogs[logIdx].subscription_id) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Cannot delete special, SEE, or non-DCC service log history through Daily Clean report endpoint.' }));
          }

          appState.serviceLogs.splice(logIdx, 1);
          saveLocalData(appState);

          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({
            success: true,
            deleted: true,
            message: 'Report deleted successfully'
          }));
        }

        // Legacy staff sync
        if (payload.action === 'cleanAndSyncStaff') {
          if (isNeonConfigured()) {
            const staffList = await adminService.getStaffList({ isAdmin: true });
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, staffList: staffList.map(s => sanitizeStaffForAdmin(s)) }));
          }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: true, staffList: (appState.staffList || []).map(s => sanitizeStaffForAdmin(s)) }));
        }

        // =====================================================================
        // REALTIME STAFF LOCATION TRACKING, MOVEMENTS, STOPPAGES & PINGS
        // =====================================================================

        // 1. Staff: Record 15-Minute or Event Location Heartbeat
        if (payload.action === 'recordStaffHeartbeat' || payload.action === 'recordStaffLocationHeartbeat') {
          const staffSess = await resolveStaffSession(token);
          const adminSess = await resolveAdminSession(token);
          if (!staffSess && !adminSess) {
            res.writeHead(401, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Unauthorized: Staff or Admin session required' }));
          }

          let staffIdentifier;
          if (adminSess) {
            staffIdentifier = payload.staffId || payload.staffCode;
          } else {
            staffIdentifier = staffSess.staffId || staffSess.staffCode;
            if (payload.staffId && payload.staffId !== staffSess.staffId && payload.staffId !== staffSess.staffCode) {
              res.writeHead(403, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Forbidden: Cannot submit tracking for another staff member' }));
            }
          }

          if (!staffIdentifier) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'staffId is required' }));
          }
          if (payload.latitude === undefined || payload.latitude === null || payload.longitude === undefined || payload.longitude === null || !Number.isFinite(Number(payload.latitude)) || !Number.isFinite(Number(payload.longitude))) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Valid latitude and longitude coordinates are required' }));
          }

          if (isNeonConfigured()) {
            try {
              const trackingResult = await repos.staffTracking.recordLocation(staffIdentifier, {
                latitude: payload.latitude,
                longitude: payload.longitude,
                accuracy: payload.accuracy,
                altitude: payload.altitude,
                speed: payload.speed,
                heading: payload.heading,
                batteryLevel: payload.batteryLevel,
                isCharging: payload.isCharging,
                triggerType: payload.triggerType || payload.trigger || 'heartbeat',
                capturedAt: payload.capturedAt || new Date().toISOString(),
                clientEventId: payload.clientEventId || null,
                deviceId: payload.deviceId || null,
                appVersion: payload.appVersion || null,
                networkType: payload.networkType || null,
                connectivityStatus: payload.connectivityStatus || null,
                permissionStatus: payload.permissionStatus || null
              });

              res.writeHead(200, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({
                success: true,
                todayDistanceKm: trackingResult.todayDistanceKm,
                status: trackingResult.status,
                hasPendingPing: trackingResult.hasPendingPing,
                pendingPingId: trackingResult.pendingPingId
              }));
            } catch (trackErr) {
              console.error('recordStaffHeartbeat error:', trackErr.message);
              res.writeHead(500, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: trackErr.message }));
            }
          }

          // Fallback mock response for non-neon mode
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({
            success: true,
            todayDistanceKm: 0.0,
            status: 'moving',
            hasPendingPing: false,
            pendingPingId: null
          }));
        }

        // 2. Admin: Get Live Tracking Summary & KPIs
        if (payload.action === 'getStaffTrackingSummary' || payload.action === 'getStaffTrackingData') {
          const adminSess = await resolveAdminSession(token);
          if (!adminSess) {
            res.writeHead(401, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Unauthorized: Admin privileges required' }));
          }

          if (isNeonConfigured()) {
            try {
              const summary = await repos.staffTracking.getCurrentTrackingSummary(payload.date || null);
              res.writeHead(200, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify(summary));
            } catch (sumErr) {
              console.error('getStaffTrackingSummary error:', sumErr.message);
              res.writeHead(500, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: sumErr.message }));
            }
          }

          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({
            success: true,
            kpis: { activeStaffCount: 0, totalStaffCount: 0, fleetDistanceKm: 0, totalStoppages: 0, avgDwellMinutes: 0 },
            staff: [],
            stoppages: []
          }));
        }

        // 3. Admin: Get Movement History & Stoppages for a Staff
        if (payload.action === 'getStaffMovementHistory') {
          const adminSess = await resolveAdminSession(token);
          const staffSess = await resolveStaffSession(token);
          if (!adminSess && !staffSess) {
            res.writeHead(401, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Unauthorized' }));
          }

          let staffIdentifier;
          if (adminSess) {
            staffIdentifier = payload.staffId || (staffSess && (staffSess.staffId || staffSess.staffCode));
          } else {
            staffIdentifier = staffSess.staffId || staffSess.staffCode;
            if (payload.staffId && payload.staffId !== staffSess.staffId && payload.staffId !== staffSess.staffCode) {
              res.writeHead(403, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Forbidden: Cannot view movement history of another staff member' }));
            }
          }

          if (!staffIdentifier) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'staffId is required' }));
          }

          if (isNeonConfigured()) {
            try {
              const history = await repos.staffTracking.getMovementHistory(staffIdentifier, payload.date || null);
              res.writeHead(200, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify(history));
            } catch (histErr) {
              console.error('getStaffMovementHistory error:', histErr.message);
              res.writeHead(500, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: histErr.message }));
            }
          }

          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: true, staffId: staffIdentifier, breadcrumbs: [], stoppages: [] }));
        }

        // 4. Admin: On-Demand Location Ping Trigger
        if (payload.action === 'pingStaffLocation' || payload.action === 'requestStaffLocationPing') {
          const adminSess = await resolveAdminSession(token);
          if (!adminSess) {
            res.writeHead(401, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Unauthorized: Admin session required' }));
          }

          if (!payload.staffId) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'staffId is required' }));
          }

          if (isNeonConfigured()) {
            try {
              const pingResult = await repos.staffTracking.createLocationPing(
                payload.staffId,
                adminSess.username || 'admin'
              );
              const sKey = String(pingResult?.staffId || pingResult?.staff_id || payload.staffId);
              const clients = global.__staffPingSseClients && global.__staffPingSseClients.get(sKey);
              if (clients && clients.size > 0) {
                const msg = `data: ${JSON.stringify({ type: 'LOCATION_PING', pings: [pingResult] })}\n\n`;
                for (const c of clients) {
                  try { c.write(msg); } catch (_) {}
                }
              }
              res.writeHead(200, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify(pingResult));
            } catch (pingErr) {
              console.error('pingStaffLocation error:', pingErr.message);
              res.writeHead(500, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: pingErr.message }));
            }
          }

          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: true, pingId: crypto.randomUUID(), status: 'pending' }));
        }

        // 5. Staff: Respond to Location Ping
        if (payload.action === 'respondToLocationPing' || payload.action === 'respondStaffLocationPing') {
          const staffSess = await resolveStaffSession(token);
          const adminSess = await resolveAdminSession(token);
          if (!staffSess && !adminSess) {
            res.writeHead(401, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Unauthorized: Staff or Admin session required' }));
          }

          if (!payload.pingId) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'pingId is required' }));
          }

          if (staffSess && !adminSess && payload.staffId && payload.staffId !== staffSess.staffId && payload.staffId !== staffSess.staffCode) {
            res.writeHead(403, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Forbidden: Cannot respond to ping for another staff member' }));
          }

          if (isNeonConfigured()) {
            try {
              const fulfillResult = await repos.staffTracking.fulfillLocationPing(payload.pingId, {
                expectedStaffId: (staffSess && !adminSess) ? staffSess.staffId : null,
                latitude: payload.latitude,
                longitude: payload.longitude,
                accuracy: payload.accuracy,
                speed: payload.speed,
                heading: payload.heading,
                batteryLevel: payload.batteryLevel,
                isCharging: payload.isCharging
              });

              if (fulfillResult && fulfillResult.forbidden) {
                res.writeHead(403, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify({ success: false, error: fulfillResult.message }));
              }
              res.writeHead(200, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify(fulfillResult));
            } catch (fulErr) {
              console.error('respondToLocationPing error:', fulErr.message);
              res.writeHead(500, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: fulErr.message }));
            }
          }

          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: true, message: 'Location ping fulfilled' }));
        }

        // 6. Staff: Get Pending Location Pings
        if (payload.action === 'getPendingStaffPings' || payload.action === 'checkStaffLocationPing') {
          const staffSess = await resolveStaffSession(token);
          const adminSess = await resolveAdminSession(token);
          if (!staffSess && !adminSess) {
            res.writeHead(401, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Unauthorized: Staff or Admin session required' }));
          }

          let staffIdentifier;
          if (adminSess) {
            staffIdentifier = payload.staffId || (staffSess && (staffSess.staffId || staffSess.staffCode));
          } else {
            staffIdentifier = staffSess.staffId || staffSess.staffCode;
            if (payload.staffId && payload.staffId !== staffSess.staffId && payload.staffId !== staffSess.staffCode) {
              res.writeHead(403, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Forbidden: Cannot query pings for another staff member' }));
            }
          }

          if (!staffIdentifier) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'staffId is required' }));
          }

          if (isNeonConfigured()) {
            try {
              const pendingPings = await repos.staffTracking.getPendingPings(staffIdentifier);
              res.writeHead(200, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: true, pings: pendingPings }));
            } catch (pErr) {
              console.error('getPendingStaffPings error:', pErr.message);
              res.writeHead(500, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: pErr.message }));
            }
          }

          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: true, pings: [] }));
        }

        // 7. Get Map Configuration (Strictly Admin-only; never exposed to unauthenticated or staff callers)
        if (payload.action === 'getMapsConfig') {
          const adminSess = centralAuth.adminSess || await resolveAdminSession(token);
          if (!adminSess) {
            res.writeHead(401, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Unauthorized: Admin session required' }));
          }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({
            success: true,
            googleMapsApiKey: process.env.GOOGLE_MAPS_API_KEY || ''
          }));
        }

        // 8. Admin: Acknowledge Operational Tracking Alert
        if (payload.action === 'acknowledgeTrackingAlert') {
          const adminSess = await resolveAdminSession(token);
          if (!adminSess) {
            res.writeHead(401, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Unauthorized: Admin privileges required' }));
          }
          if (!payload.eventId) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'eventId is required' }));
          }
          if (isNeonConfigured()) {
            try {
              const ackRes = await repos.staffTracking.acknowledgeTrackingAlert(payload.eventId, adminSess.username || 'admin');
              res.writeHead(200, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify(ackRes));
            } catch (ackErr) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: ackErr.message }));
            }
          }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: true, alert: { id: payload.eventId, acknowledgedAt: new Date().toISOString() } }));
        }

        // 9. Admin: Get Tracking Events / Alerts History
        if (payload.action === 'getStaffTrackingEvents') {
          const adminSess = await resolveAdminSession(token);
          if (!adminSess) {
            res.writeHead(401, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Unauthorized: Admin privileges required' }));
          }
          if (isNeonConfigured()) {
            try {
              const evRes = await repos.staffTracking.getStaffTrackingEvents(payload.staffId || null, payload.date || null);
              res.writeHead(200, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify(evRes));
            } catch (evErr) {
              res.writeHead(500, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: evErr.message }));
            }
          }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: true, events: [] }));
        }

        // =====================================================================
        // ON-DEMAND / SPECIAL JOBS (Solar Cleaning, Car Washing) WORKFLOWS
        // =====================================================================

        // Admin: Assign Special Job to Staff
        if (payload.action === 'assignSpecialJob') {
          const adminSess = await resolveAdminSession(token);
          if (!adminSess) {
            res.writeHead(401, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({
              success: false,
              error: 'Unauthorized: Admin privileges required to assign special jobs',
              unauthorized: true
            }));
          }

          try {
            const adminUser = 'admin';
            const adminScope = await resolvePostApiAdminScope(adminSess);
            if (isNeonConfigured()) {
              const jd = payload.jobData || payload;
              if (adminScope && !adminScope.isSuperadmin && (jd.customerId || jd.customer_id)) {
                const scCust = await repos.customers.findById(jd.customerId || jd.customer_id);
                if (isRecordOutsideAdminScope(adminScope, scCust)) {
                  res.writeHead(403, { 'Content-Type': 'application/json' });
                  return res.end(JSON.stringify({ success: false, code: 'ORG_SCOPE_DENIED', error: 'Forbidden: Target customer is outside your assigned organizational scope' }));
                }
              }
              const result = await adminService.assignSpecialJob(jd, adminUser);
                if (!result || result.success === false) {
                  res.writeHead((result && result.statusCode) || 400, { 'Content-Type': 'application/json' });
                  return res.end(JSON.stringify(result || { success: false, error: 'Failed to assign special job.' }));
                }
              invalidateLiveCustomersCache();
              broadcastAdminRealtimeEvent('SPECIAL_JOB_CHANGED', { action: 'assigned', jobId: result.job?.id });
              res.writeHead(200, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify(result));
            }

            // Local fallback
            if (!appState.serviceJobs) appState.serviceJobs = [];
            const jId = 'job_' + Date.now();
            const localJob = Object.assign({
              id: jId,
              status: 'assigned',
              created_at: new Date().toISOString()
            }, payload.jobData || payload);
            appState.serviceJobs.push(localJob);
            saveLocalData(appState);
            broadcastAdminRealtimeEvent('SPECIAL_JOB_CHANGED', { action: 'assigned', jobId: jId });
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, job: localJob }));
          } catch (err) {
            console.error('assignSpecialJob error:', err.message);
            res.writeHead(500, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        // Admin: Executive Dashboard Business & SLA Summary
        if (payload.action === 'getDashboardSummary') {
          const adminSess = await resolveAdminSession(token);
          if (!adminSess) {
            res.writeHead(401, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({
              success: false,
              error: 'Unauthorized: Admin privileges required',
              unauthorized: true
            }));
          }

          try {
            if (isNeonConfigured()) {
              const summary = await adminService.getDashboardSummary({
                date: payload.date || null
              });
              res.writeHead(200, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify(summary));
            }
            const todayIst = payload.date || new Intl.DateTimeFormat('en-CA', {
              timeZone: 'Asia/Kolkata',
              year: 'numeric',
              month: '2-digit',
              day: '2-digit'
            }).format(new Date());
            const bookings = Array.isArray(appState.bookings) ? appState.bookings : [];
            const activeBookings = bookings.filter(b => (b.status || 'active') === 'active');
            const unpaidBookings = activeBookings.filter(b => ['unpaid', 'partial'].includes(String(b.payment_status || b.paymentStatus || 'unpaid').toLowerCase()));
            const business = {
              activeSubscriptionsCount: activeBookings.length,
              activePortfolioValue: activeBookings.reduce((sum, b) => sum + Number(b.total_amount || b.totalAmount || 0), 0),
              unpaidBookingsCount: unpaidBookings.length,
              unpaidBookingsAmount: unpaidBookings.reduce((sum, b) => sum + Number(b.total_amount || b.totalAmount || 0), 0),
              expiringRenewals7d: 0,
              expiredStillActive: 0,
              todayBookingsRevenue: 0,
              completedSpecialRevenueToday: 0,
              repeatCarNotAvailableCount: 0
            };
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({
              success: true,
              operationalDate: todayIst,
              fetchedAt: new Date().toISOString(),
              business
            }));
          } catch (err) {
            console.error('getDashboardSummary error:', err.message);
            res.writeHead(500, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        // Admin: Query Special Jobs with Filters
        if (payload.action === 'getSpecialJobs') {
          const adminSess = await resolveAdminSession(token);
          if (!adminSess) {
            res.writeHead(401, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({
              success: false,
              error: 'Unauthorized: Admin privileges required',
              unauthorized: true
            }));
          }

          try {
            const adminScope = await resolvePostApiAdminScope(adminSess);
            if (isNeonConfigured()) {
              const result = await adminService.getSpecialJobsAdmin(payload);
              const normalizedJobs = Array.isArray(result && result.jobs)
                ? filterRecordsByAdminScope(adminScope, result.jobs).map(j => enrichJobForApi(j))
                : [];
              res.writeHead(200, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ ...(result || { success: true }), jobs: normalizedJobs, persistenceMode: 'postgresql' }));
            }
            const localJobs = filterRecordsByAdminScope(adminScope, appState.serviceJobs || []).map(j => {
              const assignedAt = j.assigned_at || j.assignedAt || j.createdAt || j.created_at || null;
              let elapsedMinutes = null;
              if (j.started_at && j.completed_at) {
                elapsedMinutes = Math.max(1, Math.round((new Date(j.completed_at) - new Date(j.started_at)) / 60000));
              } else if (j.started_at) {
                elapsedMinutes = Math.max(1, Math.round((Date.now() - new Date(j.started_at).getTime()) / 60000));
              } else if (assignedAt) {
                elapsedMinutes = Math.max(0, Math.round((Date.now() - new Date(assignedAt).getTime()) / 60000));
              }
              return { ...j, assignedAt, elapsedMinutes };
            });
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, jobs: localJobs }));
          } catch (err) {
            console.error('getSpecialJobs error:', err.message);
            res.writeHead(500, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        // Admin: Reassign Special Job to another Staff Member
        if (payload.action === 'reassignSpecialJob') {
          const adminSess = await resolveAdminSession(token);
          if (!adminSess) {
            res.writeHead(401, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({
              success: false,
              error: 'Unauthorized: Admin privileges required to reassign jobs',
              unauthorized: true
            }));
          }

          try {
            const adminUser = 'admin';
            const adminScope = await resolvePostApiAdminScope(adminSess);
            if (isNeonConfigured()) {
              const jd = payload.jobData || payload;
              if (adminScope && !adminScope.isSuperadmin && jd.jobId) {
                const existingJob = await repos.serviceJobs.findById(jd.jobId);
                if (isRecordOutsideAdminScope(adminScope, existingJob)) {
                  res.writeHead(403, { 'Content-Type': 'application/json' });
                  return res.end(JSON.stringify({ success: false, code: 'ORG_SCOPE_DENIED', error: 'Forbidden: Job is outside your assigned organizational scope' }));
                }
              }
              const isUnassign = (jd.unassign === true || jd.toStaffId === 'unassigned' || jd.newStaffId === 'unassigned' || jd.targetStaffId === 'unassigned');
              const result = await adminService.reassignSpecialJob(jd, adminUser);
              if (!result || result.success === false) {
                res.writeHead((result && result.statusCode) || 400, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify(result || { success: false, error: 'Failed to reassign job.' }));
              }
              invalidateLiveCustomersCache();
              broadcastAdminRealtimeEvent('SPECIAL_JOB_CHANGED', { action: isUnassign ? 'unassigned' : 'reassigned', jobId: result.job?.id || result.jobId });
              res.writeHead(200, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify(result));
            }
            // Local fallback
            const cachedJobs = (typeof localSpecialJobsStore !== 'undefined' && Array.isArray(localSpecialJobsStore)) ? localSpecialJobsStore : [];
            const cachedJob = cachedJobs.find(j => j.id === payload.jobId);
            if (cachedJob) {
              if (payload.newStaffId === 'unassigned' || payload.unassign) {
                cachedJob.staffId = null;
                cachedJob.staffName = 'Unassigned';
                cachedJob.status = 'pending';
              } else {
                cachedJob.staffId = payload.newStaffId;
                const staffObj = ((typeof localStaffStore !== 'undefined' && Array.isArray(localStaffStore)) ? localStaffStore : []).find(s => s.id === payload.newStaffId);
                cachedJob.staffName = staffObj ? staffObj.name : payload.newStaffId;
              }
            }
            broadcastAdminRealtimeEvent('SPECIAL_JOB_CHANGED', { action: (payload.newStaffId === 'unassigned' || payload.unassign) ? 'unassigned' : 'reassigned' });
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, message: (payload.newStaffId === 'unassigned' || payload.unassign) ? 'Job unassigned successfully (local mode)' : 'Reassigned successfully (local mode)' }));
          } catch (err) {
            console.error('reassignSpecialJob error:', err.message);
            res.writeHead(500, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        // Admin: Assign Daily Car Cleaning Customer to Staff (Route Allocation)
        if (payload.action === 'assignDailyCleanCustomer') {
          const adminSess = await resolveAdminSession(token);
          if (!adminSess) {
            res.writeHead(401, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({
              success: false,
              error: 'Unauthorized: Admin privileges required to allocate daily clean routes',
              unauthorized: true
            }));
          }

          try {
            const adminUser = 'admin';
            if (isNeonConfigured()) {
              const result = await adminService.assignDailyCleanCustomer(payload.data || payload, adminUser);
              if (!result || result.success === false) {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify(result || { success: false, error: 'Failed to assign daily clean customer.' }));
              }
              invalidateLiveCustomersCache();
              broadcastAdminRealtimeEvent('CUSTOMER_ASSIGNMENT_CHANGED', { action: 'assigned' });
              res.writeHead(200, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify(result));
            }

            // Local fallback
            broadcastAdminRealtimeEvent('CUSTOMER_ASSIGNMENT_CHANGED', { action: 'assigned' });
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, message: 'Daily clean assigned successfully (local mode)' }));
          } catch (err) {
            console.error('assignDailyCleanCustomer error:', err.message);
            res.writeHead(500, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        // Admin: Unassign Daily Car Cleaning Customer from Staff
        if (payload.action === 'unassignDailyCleanCustomer') {
          const adminSess = await resolveAdminSession(token);
          if (!adminSess) {
            res.writeHead(401, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({
              success: false,
              error: 'Unauthorized: Admin privileges required to unassign daily clean routes',
              unauthorized: true
            }));
          }

          try {
            const adminUser = 'admin';
            if (isNeonConfigured()) {
              const result = await adminService.unassignDailyCleanCustomer(payload.data || payload, adminUser);
              invalidateLiveCustomersCache();
              broadcastAdminRealtimeEvent('CUSTOMER_ASSIGNMENT_CHANGED', { action: 'unassigned' });
              res.writeHead(200, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify(result));
            }

            // Local fallback
            broadcastAdminRealtimeEvent('CUSTOMER_ASSIGNMENT_CHANGED', { action: 'unassigned' });
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, message: 'Daily clean unassigned successfully (local mode)' }));
          } catch (err) {
            console.error('unassignDailyCleanCustomer error:', err.message);
            res.writeHead(500, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        // Admin: Get Daily Clean Route Assignments Roster
        if (payload.action === 'getDailyCleanAssignments') {
          const adminSess = await resolveAdminSession(token);
          if (!adminSess) {
            res.writeHead(401, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({
              success: false,
              error: 'Unauthorized: Admin privileges required to view daily clean assignments',
              unauthorized: true
            }));
          }

          try {
            if (isNeonConfigured()) {
              const result = await adminService.getDailyCleanAssignments(payload.data || payload);
              res.writeHead(200, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify(result));
            }

            // Local fallback
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, assignments: [] }));
          } catch (err) {
            console.error('getDailyCleanAssignments error:', err.message);
            res.writeHead(500, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        // Admin: Assign Customer Service (Separated Service Assignment)
        if (payload.action === 'assignCustomerService') {
          const adminSess = await resolveAdminSession(token);
          if (!adminSess) {
            res.writeHead(401, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({
              success: false,
              error: 'Unauthorized: Admin privileges required to assign service',
              unauthorized: true
            }));
          }

          try {
            const adminUser = 'admin';
            if (isNeonConfigured()) {
              const result = await adminService.assignCustomerService(payload.serviceData || payload.data || payload, adminUser);
              invalidateLiveCustomersCache();
              res.writeHead(200, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify(result));
            }

            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, message: 'Service assigned successfully (local mode)' }));
          } catch (err) {
            console.error('assignCustomerService error:', err.message);
            res.writeHead(500, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        // Admin: Stop Customer Service (Clean Deactivation of Service, Keeps Customer Active)
        if (payload.action === 'stopCustomerService') {
          const adminSess = await resolveAdminSession(token);
          if (!adminSess) {
            res.writeHead(401, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({
              success: false,
              error: 'Unauthorized: Admin privileges required to stop service',
              unauthorized: true
            }));
          }

          try {
            const adminScope = await resolvePostApiAdminScope(adminSess);
            const adminUser = adminSess.username || 'admin';
            if (isNeonConfigured()) {
              const reqData = payload.data || payload || {};
              const targetCust = reqData.customerId
                ? (await repos.customers.findById(reqData.customerId).catch(() => null))
                : (reqData.customerCode ? (await repos.customers.findByCode(reqData.customerCode).catch(() => null)) : null);
              if (targetCust && isRecordOutsideAdminScope(adminScope, targetCust)) {
                res.writeHead(403, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify({
                  success: false,
                  error: 'Forbidden: Customer is outside assigned business unit/city scope',
                  code: 'ORG_SCOPE_DENIED'
                }));
              }
              const result = await adminService.stopCustomerService(reqData, adminUser);
              invalidateLiveCustomersCache();
              res.writeHead(200, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify(result));
            }

            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, message: 'Service stopped successfully (local mode)' }));
          } catch (err) {
            console.error('stopCustomerService error:', err.message);
            res.writeHead(err.statusCode || 500, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message, code: err.code || undefined }));
          }
        }

        // Public / Authenticated: Get Canonical Service Catalog
        if (payload.action === 'getServiceCatalog') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({
            success: true,
            categories: [
              { id: 'dcc', name: 'Daily Car Cleaning' },
              { id: 'car_wash', name: 'Car Wash' },
              { id: 'solar', name: 'Solar Panel Cleaning' },
              { id: 'detailing', name: 'Detailing' }
            ],
            seaterTypes: ['5_seater', '5_plus_seater'],
            solarConfig: { minPanels: 10, defaultPanels: 20 }
          }));
        }

        // BRD Catalog CRUD: getServices, saveService, getAddons, saveAddon, getSolarPricingTiers, saveSolarPricingTier, savePackage, getAdminSettings, saveAdminSettings
        if (payload.action === 'getServices') {
          try {
            const svcs = isNeonConfigured() ? await repos.catalog.findAllServices() : [];
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, services: svcs }));
          } catch (err) {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        if (payload.action === 'saveService') {
          try {
            const d = payload.service || payload;
            if (!['dcc', 'car_wash', 'solar', 'detailing'].includes(d.category)) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Invalid service category; must be dcc, car_wash, solar, or detailing' }));
            }
            if (!d.name || !String(d.name).trim()) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Service name is required' }));
            }
            const svcIsActive = d.is_active !== undefined
              ? d.is_active !== false
              : !['inactive', 'retired'].includes(String(d.status || '').toLowerCase());
            const svc = await repos.catalog.saveService({
              id: d.id || null,
              category: d.category,
              name: String(d.name).trim(),
              description: d.description || null,
              price5Seater: d.price_5_seater ?? d.price5Seater ?? null,
              price5PlusSeater: d.price_5_plus_seater ?? d.price5PlusSeater ?? null,
              isActive: svcIsActive,
              sortOrder: d.sort_order ?? 0,
              durationMinutes: d.duration_minutes ?? d.durationMinutes ?? null,
              bufferBeforeMinutes: d.buffer_before_minutes ?? d.bufferBeforeMinutes ?? 0,
              bufferAfterMinutes: d.buffer_after_minutes ?? d.bufferAfterMinutes ?? 0,
              requiredTeamSize: d.required_team_size ?? d.requiredTeamSize ?? null,
              requiredSkills: d.required_skills ?? d.requiredSkills ?? []
            });
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, service: svc }));
          } catch (err) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        if (payload.action === 'savePackage') {
          try {
            const d = payload.packageData || payload;
            const name = String(d.name || '').trim();
            const items = Array.isArray(d.items) ? d.items : [];
            const validityDays = Number(d.validity_days ?? d.validityDays);
            if (!name || items.length === 0 || !Number.isFinite(validityDays) || validityDays <= 0) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Package name, items, and positive validity_days are required' }));
            }
            const pkg = await repos.catalog.savePackage({ id: d.id || null, name, description: d.description || null, price5Seater: d.price_5_seater ?? d.price5Seater ?? null, price5PlusSeater: d.price_5_plus_seater ?? d.price5PlusSeater ?? null, validityDays, items, isActive: d.is_active !== false });
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, package: pkg }));
          } catch (err) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        if (payload.action === 'getSolarPricingTiers') {
          try {
            const tiers = isNeonConfigured() ? await repos.catalog.findAllSolarTiers() : [];
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, tiers }));
          } catch (err) {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        if (payload.action === 'saveSolarPricingTier') {
          try {
            const d = payload.tier || payload;
            const minP = Number(d.min_panels ?? d.minPanels);
            const maxP = (d.max_panels !== undefined && d.max_panels !== null) ? Number(d.max_panels) : null;
            const rate = Number(d.per_panel_rate ?? d.perPanelRate ?? 0);
            const minOne = Number(d.min_billing_onetime ?? d.minBillingOnetime ?? 0);
            const minAmc = Number(d.min_billing_amc ?? d.minBillingAmc ?? 0);
            const tierName = String(d.tier_name || d.tierName || '').trim();
            if (!tierName) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'tier_name is required' }));
            }
            if (!Number.isFinite(minP) || minP < 1 || rate < 0 || minOne < 0 || minAmc < 0 || (maxP !== null && maxP < minP)) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Invalid solar pricing tier bounds or rates' }));
            }
            const tier = await repos.catalog.saveSolarTier({ id: d.id || null, tierName, minPanels: minP, maxPanels: maxP, perPanelRate: rate, minBillingOnetime: minOne, minBillingAmc: minAmc, isActive: d.is_active !== false });
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, tier }));
          } catch (err) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        if (payload.action === 'getAddons') {
          try {
            const addons = isNeonConfigured() ? await repos.catalog.findAllAddons() : [];
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, addons }));
          } catch (err) {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        if (payload.action === 'saveAddon') {
          try {
            const d = payload.addon || payload;
            const name = String(d.name || '').trim();
            const price = Number(d.price);
            const qty = Number(d.default_quantity ?? d.defaultQuantity ?? 1);
            if (!name || !Number.isFinite(price) || price < 0 || !Number.isInteger(qty) || qty < 1) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Addon name, price >= 0, and default_quantity >= 1 required' }));
            }
            const addonIsActive = d.is_active !== undefined
              ? d.is_active !== false
              : !['inactive', 'retired'].includes(String(d.status || '').toLowerCase());
            const addon = await repos.catalog.saveAddon({ id: d.id || null, name, price, defaultQuantity: qty, isActive: addonIsActive });
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, addon }));
          } catch (err) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        if (payload.action === 'getAdminSettings') {
          try {
            const allSettings = isNeonConfigured() ? await repos.settings.getAllAppSettings() : {};
            const rawH = allSettings.auto_verify_hours;
            const parsedH = (rawH && typeof rawH === 'object') ? Number(rawH.hours ?? rawH.value ?? 24) : Number(rawH ?? 24);
            const effectiveHours = (Number.isFinite(parsedH) && parsedH > 0) ? parsedH : 24;
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, settings: { ...allSettings, auto_verify_hours: effectiveHours } }));
          } catch (err) {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, settings: { auto_verify_hours: 24 } }));
          }
        }

        if (payload.action === 'saveAdminSettings') {
          try {
            const hours = Number(payload.auto_verify_hours);
            if (!Number.isFinite(hours) || hours <= 0 || hours > 720) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'auto_verify_hours must be between 1 and 720' }));
            }
            if (isNeonConfigured()) {
              await repos.settings.setAppSetting('auto_verify_hours', hours, 'admin');
            }
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, settings: { auto_verify_hours: hours } }));
          } catch (err) {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        if (payload.action === 'deleteService') {
          try {
            const id = payload.serviceId || payload.id;
            const deleted = isNeonConfigured() ? await repos.catalog.deleteService(id) : null;
            if (!deleted) {
              res.writeHead(404, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Service not found' }));
            }
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, service: deleted }));
          } catch (err) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        if (payload.action === 'deletePackage') {
          try {
            const id = payload.packageId || payload.id;
            const deleted = isNeonConfigured() ? await repos.catalog.deletePackage(id) : null;
            if (!deleted) {
              res.writeHead(404, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Package not found' }));
            }
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, package: deleted }));
          } catch (err) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        if (payload.action === 'deleteSolarPricingTier') {
          try {
            const id = payload.tierId || payload.id;
            const deleted = isNeonConfigured() ? await repos.catalog.deleteSolarTier(id) : null;
            if (!deleted) {
              res.writeHead(404, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Solar pricing tier not found' }));
            }
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, tier: deleted }));
          } catch (err) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        if (payload.action === 'deleteAddon') {
          try {
            const id = payload.addonId || payload.id;
            const deleted = isNeonConfigured() ? await repos.catalog.deleteAddon(id) : null;
            if (!deleted) {
              res.writeHead(404, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Addon not found' }));
            }
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, addon: deleted }));
          } catch (err) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        if (payload.action === 'getCustomerProfile') {
          try {
            if (!isNeonConfigured()) {
              res.writeHead(503, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Database not configured' }));
            }
            const customerId = payload.customerId || payload.id;
            const permAuth = await enforceCustomerAdminAction('crm.customers.read');
            if (!permAuth.ok) {
              res.writeHead(permAuth.status, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, code: permAuth.code || 'FORBIDDEN', error: permAuth.error }));
            }
            const customer = customerId ? await repos.customers.findById(customerId) : null;
            if (!customer) {
              res.writeHead(404, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Customer not found' }));
            }
            const scopeAuth = await enforceCustomerAdminAction('crm.customers.read', { targetCustomerRef: customer.id });
            if (!scopeAuth.ok) {
              res.writeHead(scopeAuth.status, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, code: scopeAuth.code || 'ORG_SCOPE_DENIED', error: scopeAuth.error }));
            }
            const tblFlagsRes = await db.query(
              `SELECT (to_regclass('public.entitlement_accounts') IS NOT NULL) AS ent_ready,
                      (to_regclass('public.contracts') IS NOT NULL) AS contracts_ready`
            ).catch(() => ({ rows: [{}] }));
            const tblFlags = tblFlagsRes.rows[0] || {};
            const [addresses, vehicles, solarInstallations, bookings, serviceJobs, consumables, contracts, entitlements] = await Promise.all([
              repos.serviceLocations.findByCustomerId(customer.id),
              repos.vehicles.findByCustomerId(customer.id),
              repos.solarInstallations.findByCustomerId(customer.id),
              repos.bookings.findAll({ customerId: customer.id }),
              repos.serviceJobs.findByCustomerId(customer.id),
              repos.bookingConsumables ? repos.bookingConsumables.findByCustomerId(customer.id).catch(() => []) : Promise.resolve([]),
              tblFlags.contracts_ready
                ? db.query('SELECT * FROM public.contracts WHERE customer_id = $1 ORDER BY created_at DESC', [customer.id]).then((r) => r.rows).catch(() => [])
                : Promise.resolve([]),
              tblFlags.ent_ready
                ? db.query(
                    `SELECT ea.*, ps.sale_reference, ps.pricing_snapshot, p.name AS package_name, s.name AS service_name
                     FROM public.entitlement_accounts ea
                     LEFT JOIN public.purchase_snapshots ps ON ps.id = ea.purchase_snapshot_id
                     LEFT JOIN public.packages p ON p.id = ps.package_id
                     LEFT JOIN public.services s ON s.id = ea.service_id
                     WHERE ea.customer_id = $1
                     ORDER BY ea.created_at DESC`,
                    [customer.id]
                  ).then((r) => r.rows).catch(() => [])
                : Promise.resolve([])
            ]);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({
              success: true,
              persistenceMode: 'postgresql',
              profile: {
                viewOnly: true,
                customer,
                addresses,
                vehicles,
                solarInstallations,
                bookings,
                serviceJobs,
                consumables,
                contracts,
                entitlements
              }
            }));
          } catch (err) {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        if (payload.action === 'saveCustomerLocation') {
          try {
            const baseAuth = await enforceCustomerAdminAction('crm.customers.write');
            if (!baseAuth.ok) {
              res.writeHead(baseAuth.status, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, code: baseAuth.code || 'FORBIDDEN', error: baseAuth.error }));
            }
            if (!isNeonConfigured()) {
              res.writeHead(503, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Database not configured' }));
            }
            const d = payload.location || payload;
            const customerId = d.customerId || d.customer_id || payload.customerId;
            const cust = customerId ? await repos.customers.findById(customerId) : null;
            if (!cust) {
              res.writeHead(404, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Customer not found' }));
            }
            const scopeAuth = await enforceCustomerAdminAction('crm.customers.write', { targetCustomerRef: cust.id });
            if (!scopeAuth.ok) {
              res.writeHead(scopeAuth.status, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, code: scopeAuth.code || 'ORG_SCOPE_DENIED', error: scopeAuth.error }));
            }
            const addressText = String(d.addressText || d.address_text || '').trim();
            if (!addressText && !(d.locationId || d.id)) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'addressText is required' }));
            }
            const locId = d.locationId || d.id || null;
            let location = null;
            if (locId) {
              location = await repos.serviceLocations.updateLocation(locId, {
                label: d.label,
                addressText: addressText || undefined,
                addressTextHi: d.addressTextHi !== undefined ? d.addressTextHi : d.address_text_hi,
                parkingDetails: d.parkingDetails !== undefined ? d.parkingDetails : d.parking_details,
                googleMapsUrl: d.googleMapsUrl !== undefined ? d.googleMapsUrl : d.google_maps_url,
                latitude: d.latitude,
                longitude: d.longitude,
                cityId: d.cityId !== undefined ? d.cityId : d.city_id,
                zoneId: d.zoneId !== undefined ? d.zoneId : d.zone_id,
                isPrimary: d.isPrimary ?? d.is_primary
              });
              if (!location) {
                res.writeHead(404, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify({ success: false, error: 'Location not found' }));
              }
            } else {
              location = await repos.serviceLocations.createLocation({
                customerId: cust.id,
                label: d.label || 'Primary',
                addressText,
                addressTextHi: d.addressTextHi || d.address_text_hi || null,
                parkingDetails: d.parkingDetails || d.parking_details || null,
                googleMapsUrl: d.googleMapsUrl || d.google_maps_url || null,
                latitude: d.latitude ?? null,
                longitude: d.longitude ?? null,
                cityId: d.cityId || d.city_id || cust.city_id || null,
                zoneId: d.zoneId || d.zone_id || cust.zone_id || null,
                isPrimary: Boolean(d.isPrimary ?? d.is_primary)
              });
            }
            await repos.auditLogs.logChange({
              entityType: 'customer',
              entityId: cust.id,
              action: locId ? 'LOCATION_UPDATED' : 'LOCATION_ADDED',
              changedBy: getAdminActor(),
              oldValues: null,
              newValues: { locationId: location.id, label: location.label, addressText: location.address_text }
            }).catch(() => null);
            // Sync vehicles, bookings, and upcoming daily jobs that still point to
            // a deleted or placeholder ('Location via Google Maps Link') location
            if (location && location.id) {
              const syncSqlParams = [location.id, cust.id];
              const staleLocCond = `(location_id IS NULL OR location_id IN (
                SELECT id FROM public.service_locations
                WHERE customer_id = $2
                  AND (deleted_at IS NOT NULL OR LOWER(TRIM(COALESCE(address_text, ''))) = 'location via google maps link')
              ))`;
              await db.query(
                `UPDATE public.vehicles SET location_id = $1 WHERE customer_id = $2 AND deleted_at IS NULL AND ${staleLocCond}`,
                syncSqlParams
              );
              await db.query(
                `UPDATE public.bookings SET location_id = $1 WHERE customer_id = $2 AND ${staleLocCond}`,
                syncSqlParams
              );
              await db.query(
                `UPDATE public.dcc_daily_jobs SET location_id = $1 WHERE customer_id = $2 AND job_date >= CURRENT_DATE AND ${staleLocCond}`,
                syncSqlParams
              );
            }
            invalidateLiveCustomersCache();
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, location }));
          } catch (err) {
            res.writeHead(err.statusCode || 400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        if (payload.action === 'deleteCustomerLocation') {
          try {
            const baseAuth = await enforceCustomerAdminAction('crm.asset.delete');
            if (!baseAuth.ok) {
              res.writeHead(baseAuth.status, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, code: baseAuth.code || 'FORBIDDEN', error: baseAuth.error }));
            }
            if (!isNeonConfigured()) {
              res.writeHead(503, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Database not configured' }));
            }
            const locId = payload.locationId || payload.id;
            const loc = locId ? await repos.serviceLocations.findById(locId) : null;
            if (!loc) {
              res.writeHead(404, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Location not found' }));
            }
            const scopeAuth = await enforceCustomerAdminAction('crm.asset.delete', { targetCustomerRef: loc.customer_id });
            if (!scopeAuth.ok) {
              res.writeHead(scopeAuth.status, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, code: scopeAuth.code || 'ORG_SCOPE_DENIED', error: scopeAuth.error }));
            }
            const [vehicles, solars] = await Promise.all([
              repos.vehicles.findByCustomerId(loc.customer_id),
              repos.solarInstallations.findByCustomerId(loc.customer_id)
            ]);
            if (vehicles.some((v) => String(v.location_id) === String(loc.id)) || solars.some((s) => String(s.location_id) === String(loc.id))) {
              res.writeHead(409, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Cannot delete location referenced by active vehicles or solar installations' }));
            }
            await repos.serviceLocations.softDelete(loc.id);
            await repos.auditLogs.logChange({
              entityType: 'customer',
              entityId: loc.customer_id,
              action: 'LOCATION_DELETED',
              changedBy: getAdminActor(),
              oldValues: { locationId: loc.id, label: loc.label, addressText: loc.address_text },
              newValues: null
            }).catch(() => null);
            invalidateLiveCustomersCache();
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true }));
          } catch (err) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        if (payload.action === 'saveVehicle') {
          try {
            const baseAuth = await enforceCustomerAdminAction('crm.customers.write');
            if (!baseAuth.ok) {
              res.writeHead(baseAuth.status, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, code: baseAuth.code || 'FORBIDDEN', error: baseAuth.error }));
            }
            if (!isNeonConfigured()) {
              res.writeHead(503, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Database not configured' }));
            }
            const d = payload.vehicle || payload;
            const customerId = d.customerId || d.customer_id || payload.customerId;
            const cust = customerId ? await repos.customers.findById(customerId) : null;
            if (!cust) {
              res.writeHead(404, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Customer not found' }));
            }
            const scopeAuth = await enforceCustomerAdminAction('crm.customers.write', { targetCustomerRef: cust.id });
            if (!scopeAuth.ok) {
              res.writeHead(scopeAuth.status, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, code: scopeAuth.code || 'ORG_SCOPE_DENIED', error: scopeAuth.error }));
            }
            const locationId = d.locationId || d.location_id || null;
            const loc = locationId ? await repos.serviceLocations.findById(locationId) : null;
            if (!loc || String(loc.customer_id) !== String(cust.id)) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Valid locationId belonging to customer is required' }));
            }
            const seaterType = d.seaterType || d.seater_type || d.carType || d.car_type;
            if (!['5_seater', '5_plus_seater'].includes(seaterType)) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'seaterType must be 5_seater or 5_plus_seater' }));
            }
            const regNo = String(d.registrationNo || d.registration_no || d.carReg || '').trim();
            if (!regNo) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'registrationNo is required' }));
            }
            const vehicleId = d.vehicleId || d.id || null;
            const existingDup = await repos.vehicles.findByCustomerAndReg(cust.id, regNo);
            if (existingDup && String(existingDup.id) !== String(vehicleId || '')) {
              res.writeHead(409, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: `Vehicle with registration '${regNo}' already exists for this customer` }));
            }
            let vehicle = null;
            if (vehicleId) {
              vehicle = await repos.vehicles.updateVehicle(vehicleId, {
                locationId: loc.id,
                registrationNo: regNo,
                seaterType,
                carModel: d.carModel ?? d.car_model ?? d.model,
                carColor: d.carColor ?? d.car_color ?? d.color
              });
              if (!vehicle) {
                res.writeHead(404, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify({ success: false, error: 'Vehicle not found' }));
              }
            } else {
              vehicle = await repos.vehicles.createVehicle({
                customerId: cust.id,
                locationId: loc.id,
                registrationNo: regNo,
                seaterType,
                carModel: d.carModel || d.car_model || d.model || null,
                carColor: d.carColor || d.car_color || d.color || null
              });
            }
            await repos.auditLogs.logChange({
              entityType: 'customer',
              entityId: cust.id,
              action: vehicleId ? 'VEHICLE_UPDATED' : 'VEHICLE_ADDED',
              changedBy: getAdminActor(),
              oldValues: null,
              newValues: { vehicleId: vehicle.id, registrationNo: vehicle.registration_no, seaterType: vehicle.seater_type }
            }).catch(() => null);
            invalidateLiveCustomersCache();
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, vehicle }));
          } catch (err) {
            res.writeHead(err.statusCode || 400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        if (payload.action === 'deleteVehicle') {
          try {
            const baseAuth = await enforceCustomerAdminAction('crm.asset.delete');
            if (!baseAuth.ok) {
              res.writeHead(baseAuth.status, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, code: baseAuth.code || 'FORBIDDEN', error: baseAuth.error }));
            }
            if (!isNeonConfigured()) {
              res.writeHead(503, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Database not configured' }));
            }
            const vehicleId = payload.vehicleId || payload.id;
            const existingVeh = vehicleId ? await repos.vehicles.findById(vehicleId) : null;
            if (existingVeh) {
              const scopeAuth = await enforceCustomerAdminAction('crm.asset.delete', { targetCustomerRef: existingVeh.customer_id });
              if (!scopeAuth.ok) {
                res.writeHead(scopeAuth.status, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify({ success: false, code: scopeAuth.code || 'ORG_SCOPE_DENIED', error: scopeAuth.error }));
              }
            }
            await crmService.deleteVehicleGuarded(vehicleId, {
              actor: getAdminActor()
            });
            invalidateLiveCustomersCache();
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true }));
          } catch (err) {
            res.writeHead(err.statusCode || 400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message, code: err.code || undefined }));
          }
        }

        if (payload.action === 'saveSolarInstallation') {
          try {
            const baseAuth = await enforceCustomerAdminAction('crm.customers.write');
            if (!baseAuth.ok) {
              res.writeHead(baseAuth.status, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, code: baseAuth.code || 'FORBIDDEN', error: baseAuth.error }));
            }
            if (!isNeonConfigured()) {
              res.writeHead(503, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Database not configured' }));
            }
            const d = payload.solarInstallation || payload.solar || payload;
            const customerId = d.customerId || d.customer_id || payload.customerId;
            const cust = customerId ? await repos.customers.findById(customerId) : null;
            if (!cust) {
              res.writeHead(404, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Customer not found' }));
            }
            const scopeAuth = await enforceCustomerAdminAction('crm.customers.write', { targetCustomerRef: cust.id });
            if (!scopeAuth.ok) {
              res.writeHead(scopeAuth.status, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, code: scopeAuth.code || 'ORG_SCOPE_DENIED', error: scopeAuth.error }));
            }
            const locationId = d.locationId || d.location_id || null;
            const loc = locationId ? await repos.serviceLocations.findById(locationId) : null;
            if (!loc || String(loc.customer_id) !== String(cust.id)) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Valid locationId belonging to customer is required' }));
            }
            const panelCount = Number(d.panelCount ?? d.panel_count);
            if (!Number.isInteger(panelCount) || panelCount <= 0) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'panelCount must be an integer greater than 0' }));
            }
            const solarId = d.solarId || d.id || null;
            let solarInstallation = null;
            if (solarId) {
              solarInstallation = await repos.solarInstallations.updateSolarInstallation(solarId, {
                locationId: loc.id,
                panelCount,
                kwLoad: d.kwLoad ?? d.kw_load ?? d.capacityKw ?? d.capacity_kw,
                notes: d.notes
              });
              if (!solarInstallation) {
                res.writeHead(404, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify({ success: false, error: 'Solar installation not found' }));
              }
            } else {
              solarInstallation = await repos.solarInstallations.createSolarInstallation({
                customerId: cust.id,
                locationId: loc.id,
                panelCount,
                kwLoad: d.kwLoad ?? d.kw_load ?? d.capacityKw ?? d.capacity_kw ?? null,
                notes: d.notes || null
              });
            }
            await repos.auditLogs.logChange({
              entityType: 'customer',
              entityId: cust.id,
              action: solarId ? 'SOLAR_UPDATED' : 'SOLAR_ADDED',
              changedBy: getAdminActor(),
              oldValues: null,
              newValues: { solarId: solarInstallation.id, panelCount: solarInstallation.panel_count, kwLoad: solarInstallation.kw_load }
            }).catch(() => null);
            invalidateLiveCustomersCache();
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, solarInstallation }));
          } catch (err) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        if (payload.action === 'deleteSolarInstallation') {
          try {
            const baseAuth = await enforceCustomerAdminAction('crm.asset.delete');
            if (!baseAuth.ok) {
              res.writeHead(baseAuth.status, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, code: baseAuth.code || 'FORBIDDEN', error: baseAuth.error }));
            }
            if (!isNeonConfigured()) {
              res.writeHead(503, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Database not configured' }));
            }
            const solarId = payload.solarId || payload.id;
            const existingSolar = solarId ? await repos.solarInstallations.findById(solarId) : null;
            if (existingSolar) {
              const scopeAuth = await enforceCustomerAdminAction('crm.asset.delete', { targetCustomerRef: existingSolar.customer_id });
              if (!scopeAuth.ok) {
                res.writeHead(scopeAuth.status, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify({ success: false, code: scopeAuth.code || 'ORG_SCOPE_DENIED', error: scopeAuth.error }));
              }
            }
            await crmService.deleteSolarInstallationGuarded(solarId, {
              actor: getAdminActor()
            });
            invalidateLiveCustomersCache();
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true }));
          } catch (err) {
            res.writeHead(err.statusCode || 400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message, code: err.code || undefined }));
          }
        }

        if (payload.action === 'createTempRouteAssignment') {
          try {
            if (!isNeonConfigured()) {
              res.writeHead(503, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Database not configured' }));
            }
            const routeId = payload.routeId || payload.route_id;
            const coverInput = payload.coverStaffId || payload.cover_staff_id || payload.staffId;
            const startDate = payload.startDate || payload.start_date;
            const endDate = payload.endDate || payload.end_date || startDate;
            const route = routeId ? await repos.routes.findById(routeId) : null;
            if (!route) {
              res.writeHead(404, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Route not found' }));
            }
            const adminScope = await resolvePostApiAdminScope(centralAuth && centralAuth.adminSess);
            if (isRecordOutsideAdminScope(adminScope, { ...route, route_id: route.id })) {
              res.writeHead(403, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, code: 'ORG_SCOPE_DENIED', error: 'Forbidden: Route is outside your assigned organizational scope' }));
            }
            let coverStaff = null;
            if (coverInput) {
              coverStaff = await repos.staff.findById(coverInput);
              if (!coverStaff) coverStaff = await repos.staff.findByStaffCode(coverInput);
            }
            if (!coverStaff || !coverStaff.is_active || !coverStaff.can_dcc) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'coverStaffId must reference an active staff member with can_dcc=true' }));
            }
            if (!startDate || !endDate || String(startDate) > String(endDate)) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Valid startDate <= endDate is required' }));
            }
            const overlapRes = await db.query(
              `SELECT id FROM public.route_temp_assignments
               WHERE route_id = $1 AND is_active = TRUE
                 AND NOT (end_date < $2::date OR start_date > $3::date)
               LIMIT 1`,
              [route.id, startDate, endDate]
            );
            if (overlapRes.rows.length > 0) {
              res.writeHead(409, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Route already has an active temporary cover assignment overlapping these dates' }));
            }
            const assignment = await repos.routes.createTempAssignment({
              routeId: route.id,
              originalStaffId: route.staff_id || null,
              coverStaffId: coverStaff.id,
              startDate,
              endDate,
              reason: payload.reason || null
            });
            const todayIst = repos.routes.getTodayIstDate();
            if (String(startDate) <= todayIst && todayIst <= String(endDate)) {
              await db.query(
                `UPDATE public.dcc_daily_jobs
                 SET assigned_staff_id = $1, updated_at = CURRENT_TIMESTAMP
                 WHERE route_id = $2 AND job_date = $3::date AND status = 'auto_generated'`,
                [coverStaff.id, route.id, todayIst]
              );
            }
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, assignment }));
          } catch (err) {
            res.writeHead(err.statusCode || 400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        if (payload.action === 'endTempRouteAssignment') {
          try {
            if (!isNeonConfigured()) {
              res.writeHead(503, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Database not configured' }));
            }
            const adminScope = await resolvePostApiAdminScope(centralAuth && centralAuth.adminSess);
            if (adminScope && !adminScope.isSuperadmin && payload.routeId && isRecordOutsideAdminScope(adminScope, { route_id: payload.routeId })) {
              res.writeHead(403, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, code: 'ORG_SCOPE_DENIED', error: 'Forbidden: Route is outside your assigned organizational scope' }));
            }
            let targetId = payload.assignmentId || payload.id || null;
            if (!targetId && payload.routeId) {
              const actives = await repos.routes.findActiveTempAssignments({ routeId: payload.routeId });
              if (actives[0]) targetId = actives[0].id;
            }
            const ended = targetId ? await repos.routes.endTempAssignment(targetId) : null;
            if (!ended) {
              res.writeHead(404, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Temporary route assignment not found' }));
            }
            const route = await repos.routes.findById(ended.route_id);
            if (route && route.staff_id) {
              const todayIst = repos.routes.getTodayIstDate();
              await db.query(
                `UPDATE public.dcc_daily_jobs
                 SET assigned_staff_id = $1, updated_at = CURRENT_TIMESTAMP
                 WHERE route_id = $2 AND job_date = $3::date AND status = 'auto_generated'`,
                [route.staff_id, route.id, todayIst]
              );
            }
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, assignment: ended }));
          } catch (err) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        if (payload.action === 'getTempRouteAssignments') {
          try {
            if (!isNeonConfigured()) {
              res.writeHead(200, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: true, assignments: [], persistenceMode: 'unavailable' }));
            }
            const adminScope = await resolvePostApiAdminScope(centralAuth && centralAuth.adminSess);
            const conds = [];
            const params = [];
            if (payload.routeId) {
              params.push(payload.routeId);
              conds.push(`rta.route_id = $${params.length}`);
            }
            if (payload.activeOnly) {
              conds.push('rta.is_active = TRUE');
            }
            const whereClause = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
            const resRows = await db.query(
              `SELECT rta.*, cs.name AS cover_staff_name, cs.staff_code AS cover_staff_code,
                      os.name AS original_staff_name, os.staff_code AS original_staff_code
               FROM public.route_temp_assignments rta
               JOIN public.staff cs ON rta.cover_staff_id = cs.id
               LEFT JOIN public.staff os ON rta.original_staff_id = os.id
               ${whereClause}
               ORDER BY rta.start_date DESC, rta.created_at DESC`,
              params
            );
            const scopedAssignments = filterRecordsByAdminScope(adminScope, resRows.rows);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, assignments: scopedAssignments, persistenceMode: 'postgresql' }));
          } catch (err) {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        if (payload.action === 'generateDccDailyJobs') {
          const adminSess = await resolveAdminSession(token);
          if (!adminSess) {
            res.writeHead(401, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Unauthorized: Admin privileges required', unauthorized: true }));
          }
          try {
            const adminScope = await resolvePostApiAdminScope(adminSess);
            if (isNeonConfigured() && adminScope && !adminScope.isSuperadmin && (!adminScope.businessUnitIds || adminScope.businessUnitIds.size === 0)) {
              res.writeHead(403, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Forbidden: Business unit scope required', code: 'ORG_SCOPE_DENIED' }));
            }
            const targetDate = payload.date || repos.routes.getTodayIstDate();
            const inserted = isNeonConfigured()
              ? await repos.dccDailyJobs.generateForDate(targetDate, {
                  staffId: payload.staffId || null,
                  vehicleId: payload.vehicleId || null
                })
              : [];
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, date: targetDate, generatedCount: inserted.length, jobs: inserted }));
          } catch (err) {
            res.writeHead(err.statusCode || 500, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message, code: err.code || undefined }));
          }
        }

        if (payload.action === 'getDccDailyJobs') {
          try {
            const adminScope = await resolvePostApiAdminScope(centralAuth && centralAuth.adminSess);
            const neonOk = isNeonConfigured();
            const queryRes = neonOk
              ? await repos.dccDailyJobs.queryDailyJobs({
                  startDate: payload.startDate || payload.date || null,
                  endDate: payload.endDate || payload.date || null,
                  staffId: payload.staffId || null,
                  routeId: payload.routeId || null,
                  status: payload.status || null,
                  search: payload.search || null
                })
              : { records: [], pendingRecords: [], summary: {} };
            const scopedRecords = filterRecordsByAdminScope(adminScope, queryRes.records || []);
            const scopedPending = filterRecordsByAdminScope(adminScope, queryRes.pendingRecords || []);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({
              success: true,
              ...queryRes,
              records: scopedRecords,
              pendingRecords: scopedPending,
              persistenceMode: neonOk ? 'postgresql' : 'unavailable'
            }));
          } catch (err) {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        if (payload.action === 'enrollSpecialJob') {
          try {
            const staffSess = await resolveStaffSession(token);
            const adminSess = await resolveAdminSession(token);
            if (!staffSess && !adminSess) {
              res.writeHead(401, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Unauthorized: Session required' }));
            }
            const jobId = payload.jobId || payload.id;
            if (!jobId) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Job ID is required' }));
            }
            const existing = await repos.serviceJobs.findById(jobId);
            if (!existing) {
              res.writeHead(404, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Job not found' }));
            }
            if (staffSess && !adminSess && String(existing.assigned_staff_id || '') !== String(staffSess.staffId || '')) {
              res.writeHead(403, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Forbidden: You are not assigned to this job' }));
            }
            if (existing.status !== 'assigned') {
              res.writeHead(409, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: `Cannot enroll job in status '${existing.status}'` }));
            }
            const job = await repos.serviceJobs.enrollJob(jobId, staffSess ? staffSess.staffId : null);
            if (!job) {
              res.writeHead(409, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Job could not be enrolled (ownership mismatch or status changed)' }));
            }
            const enrollActor = (staffSess && (staffSess.staffCode || staffSess.name)) || (adminSess && adminSess.username) || 'staff';
            if (repos.auditLogs && typeof repos.auditLogs.logChange === 'function') {
              await repos.auditLogs.logChange({
                entityType: 'service_job',
                entityId: job.id,
                action: 'JOB_ENROLLED',
                changedBy: enrollActor,
                afterState: { customerId: existing.customer_id, status: 'enrolled' }
              }).catch(() => null);
            }
            invalidateLiveCustomersCache();
            broadcastAdminRealtimeEvent('SPECIAL_JOB_CHANGED', { action: 'enrolled', jobId: job.id, status: job.status });
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, job }));
          } catch (err) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        if (payload.action === 'verifySpecialJob') {
          try {
            const adminSess = await resolveAdminSession(token);
            if (!adminSess) {
              res.writeHead(401, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Unauthorized: Admin session required' }));
            }
            const jobId = payload.jobId || payload.id;
            const existing = jobId ? await repos.serviceJobs.findById(jobId) : null;
            if (!existing) {
              res.writeHead(404, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Job not found' }));
            }
            const adminScope = await resolvePostApiAdminScope(adminSess);
            if (isRecordOutsideAdminScope(adminScope, existing)) {
              res.writeHead(403, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, code: 'ORG_SCOPE_DENIED', error: 'Forbidden: Job is outside your assigned organizational scope' }));
            }
            if (existing.status !== 'completed') {
              res.writeHead(409, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: `Cannot verify job in status '${existing.status}'` }));
            }
            const job = await repos.serviceJobs.verifyJob(jobId, { verifiedBy: adminSess.username || 'admin', notes: payload.notes });
            if (repos.auditLogs && typeof repos.auditLogs.logChange === 'function') {
              await repos.auditLogs.logChange({
                entityType: 'service_job',
                entityId: job.id,
                action: 'JOB_VERIFIED',
                changedBy: adminSess.username || 'admin',
                afterState: { customerId: existing.customer_id, status: 'verified', notes: payload.notes || null }
              }).catch(() => null);
            }
            invalidateLiveCustomersCache();
            broadcastAdminRealtimeEvent('SPECIAL_JOB_CHANGED', { action: 'verified', jobId: job.id, status: job.status });
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, job }));
          } catch (err) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        // Public / Admin: Get Packages & Entitlements Catalog (DB-driven when Neon is configured)
        if (payload.action === 'getPackageCatalog' || payload.action === 'getPackages') {
          try {
            const pkgs = isNeonConfigured() ? await repos.catalog.findAllPackages() : [];
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, catalog: pkgs, packages: pkgs }));
          } catch (err) {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, catalog: [], packages: [] }));
          }
        }

        // Admin: Get Packages for a Specific Customer (Legacy Entitlement feature removed in BRD)
        if (payload.action === 'getCustomerPackages') {
          res.writeHead(410, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, error: 'Feature removed in BRD v1.0 rebuild', code: 'FEATURE_REMOVED' }));
        }

        // Admin: Sell / Assign Package to Customer (Legacy Entitlement feature removed in BRD)
        if (payload.action === 'sellCustomerPackage') {
          res.writeHead(410, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, error: 'Feature removed in BRD v1.0 rebuild', code: 'FEATURE_REMOVED' }));
        }

        // Admin: Redeem Package Entitlement (Legacy Entitlement feature removed in BRD)
        if (payload.action === 'redeemPackageEntitlement') {
          res.writeHead(410, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, error: 'Feature removed in BRD v1.0 rebuild', code: 'FEATURE_REMOVED' }));
        }

        // Admin: Cancel Customer Package (Legacy Entitlement feature removed in BRD)
        if (payload.action === 'cancelCustomerPackage') {
          res.writeHead(410, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, error: 'Feature removed in BRD v1.0 rebuild', code: 'FEATURE_REMOVED' }));
        }

        // Admin: Get Package Redemption History (Legacy Entitlement feature removed in BRD)
        if (payload.action === 'getPackageRedemptionHistory') {
          res.writeHead(410, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, error: 'Feature removed in BRD v1.0 rebuild', code: 'FEATURE_REMOVED' }));
        }

        // M2-E: Central Bookings Endpoints
        // GET bookings
        if (payload.action === 'getBookings' || payload.action === 'getAllBookings') {
          try {
            const adminScope = await resolvePostApiAdminScope(centralAuth && centralAuth.adminSess);
            const neonOk = isNeonConfigured();
            const rawBookings = neonOk ? await repos.bookings.findAll(payload) : [];
            const bookings = filterRecordsByAdminScope(adminScope, rawBookings);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({
              success: true,
              bookings,
              persistenceMode: neonOk ? 'postgresql' : 'unavailable'
            }));
          } catch (err) {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        // PATCH/update booking
        if (payload.action === 'updateBooking') {
          try {
            const adminSess = await resolveAdminSession(token);
            if (!adminSess) {
              res.writeHead(401, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Unauthorized: Admin authentication required' }));
            }
            if (!isNeonConfigured()) {
              res.writeHead(503, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Database not configured' }));
            }
            const bookingId = String(payload.id || payload.bookingId || '').trim();
            const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(bookingId);
            if (!bookingId || !isUuid) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Valid booking ID (UUID) is required.' }));
            }

            const existingBooking = await repos.bookings.findById(bookingId);
            if (!existingBooking) {
              res.writeHead(404, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Booking not found.' }));
            }
            const adminScope = await resolvePostApiAdminScope(adminSess);
            if (isRecordOutsideAdminScope(adminScope, existingBooking)) {
              res.writeHead(403, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, code: 'ORG_SCOPE_DENIED', error: 'Forbidden: Booking is outside your assigned organizational scope' }));
            }

            const updates = {};
            const hasField = (k1, k2) => payload[k1] !== undefined || (k2 && payload[k2] !== undefined);
            const pickField = (k1, k2) => (payload[k1] !== undefined ? payload[k1] : payload[k2]);

            const rawStaffId = pickField('assignedDccStaffId', 'assigned_dcc_staff_id');
            if (rawStaffId !== undefined) {
              if (rawStaffId === null || rawStaffId === '') {
                updates.assignedDccStaffId = null;
              } else {
                const stf = await repos.staff.findById(rawStaffId) || await repos.staff.findByStaffCode(rawStaffId);
                const elig = staffCapabilityService.evaluateStaffEligibility({ staff: stf, serviceCategoryId: 'daily_car_cleaning' });
                if (!elig.eligible) {
                  res.writeHead(400, { 'Content-Type': 'application/json' });
                  return res.end(JSON.stringify({ success: false, error: elig.message || 'Staff member is not eligible for DCC.' }));
                }
                updates.assignedDccStaffId = stf.id;
              }

              if (existingBooking.status === 'active' && existingBooking.route_id) {
                const routeStaffId = existingBooking.assigned_dcc_staff_id || null;
                if ((updates.assignedDccStaffId || null) !== routeStaffId) {
                  res.writeHead(409, { 'Content-Type': 'application/json' });
                  return res.end(JSON.stringify({
                    success: false,
                    code: 'ROUTE_MANAGED_BOOKING',
                    routeId: existingBooking.route_id,
                    routeName: existingBooking.route_name || null,
                    error: `Vehicle is assigned to active DCC Route '${existingBooking.route_name || existingBooking.route_id}'. Change route staff or transfer the stop in DCC Route Plan.`
                  }));
                }
              }
            }

            if (hasField('packageId', 'package_id') || hasField('serviceId', 'service_id')) {
              const rawPkgId = hasField('packageId', 'package_id') ? pickField('packageId', 'package_id') : existingBooking.package_id;
              const rawSvcId = hasField('serviceId', 'service_id') ? pickField('serviceId', 'service_id') : existingBooking.service_id;
              const nextPkgId = rawPkgId ? String(rawPkgId).trim() : null;
              const nextSvcId = rawSvcId ? String(rawSvcId).trim() : null;

              if (!nextPkgId && !nextSvcId) {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify({ success: false, error: 'Either packageId or serviceId is required.' }));
              }
              if (nextPkgId) {
                const pkg = await repos.catalog.findPackageById(nextPkgId);
                if (!pkg) {
                  res.writeHead(400, { 'Content-Type': 'application/json' });
                  return res.end(JSON.stringify({ success: false, error: `Package '${nextPkgId}' not found.` }));
                }
                if (existingBooking.asset_type === 'solar' && !pkg.includes_solar) {
                  res.writeHead(400, { 'Content-Type': 'application/json' });
                  return res.end(JSON.stringify({ success: false, error: 'Solar bookings can only be switched to a Solar package or Solar service.' }));
                }
                if (existingBooking.asset_type === 'vehicle' && pkg.includes_solar && !pkg.includes_car) {
                  res.writeHead(400, { 'Content-Type': 'application/json' });
                  return res.end(JSON.stringify({ success: false, error: 'Vehicle bookings cannot use a Solar-only package.' }));
                }
              }
              if (nextSvcId) {
                const svc = await repos.catalog.findServiceById(nextSvcId);
                if (!svc) {
                  res.writeHead(400, { 'Content-Type': 'application/json' });
                  return res.end(JSON.stringify({ success: false, error: `Service '${nextSvcId}' not found.` }));
                }
                if (existingBooking.asset_type === 'solar' && svc.category !== 'solar') {
                  res.writeHead(400, { 'Content-Type': 'application/json' });
                  return res.end(JSON.stringify({ success: false, error: 'Solar bookings can only be switched to a Solar service.' }));
                }
                if (existingBooking.asset_type === 'vehicle' && svc.category === 'solar') {
                  res.writeHead(400, { 'Content-Type': 'application/json' });
                  return res.end(JSON.stringify({ success: false, error: 'Vehicle bookings cannot use a Solar service.' }));
                }
              }
              if (hasField('packageId', 'package_id')) updates.packageId = nextPkgId;
              if (hasField('serviceId', 'service_id')) updates.serviceId = nextSvcId;
            }

            if (payload.frequency !== undefined) {
              const allowedFreqs = ['daily', 'alternate', 'weekly', 'biweekly', 'monthly', 'quarterly', 'semi_annual', 'annual', 'one_time'];
              const rawFreq = payload.frequency === null || payload.frequency === '' ? null : String(payload.frequency).trim().toLowerCase();
              if (rawFreq !== null && !allowedFreqs.includes(rawFreq)) {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify({ success: false, error: `Invalid frequency '${payload.frequency}'.` }));
              }
              updates.frequency = rawFreq;
            }

            if (hasField('locationId', 'location_id')) {
              const locId = String(pickField('locationId', 'location_id') || '').trim();
              const locObj = locId ? await repos.serviceLocations.findById(locId) : null;
              if (!locObj || String(locObj.customer_id) !== String(existingBooking.customer_id)) {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify({ success: false, error: 'Valid locationId belonging to customer is required.' }));
              }
              updates.locationId = locObj.id;
            }

            if (hasField('solarId', 'solar_id')) {
              if (existingBooking.asset_type !== 'solar') {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify({ success: false, error: 'Cannot set solarId on a vehicle booking.' }));
              }
              const sId = String(pickField('solarId', 'solar_id') || '').trim();
              const sObj = sId ? await repos.solarInstallations.findById(sId) : null;
              if (!sObj || String(sObj.customer_id) !== String(existingBooking.customer_id)) {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify({ success: false, error: 'Valid solarId belonging to customer is required.' }));
              }
              updates.solarId = sObj.id;
            }

            if (hasField('vehicleId', 'vehicle_id')) {
              if (existingBooking.asset_type !== 'vehicle') {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify({ success: false, error: 'Cannot set vehicleId on a solar booking.' }));
              }
              const vId = String(pickField('vehicleId', 'vehicle_id') || '').trim();
              const vObj = vId ? await repos.vehicles.findById(vId) : null;
              if (!vObj || String(vObj.customer_id) !== String(existingBooking.customer_id)) {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify({ success: false, error: 'Valid vehicleId belonging to customer is required.' }));
              }
              updates.vehicleId = vObj.id;
            }

            const usedCount = Math.max(0, Number(existingBooking.total_count ?? 0) - Number(existingBooking.remaining_count ?? 0));
            const rawTotalCount = pickField('totalCount', 'total_count');
            const rawRemainingCount = pickField('remainingCount', 'remaining_count');
            let effectiveTotalCount = Number(existingBooking.total_count ?? 1);

            if (rawTotalCount !== undefined) {
              const numCnt = Number(rawTotalCount);
              if (!Number.isInteger(numCnt) || numCnt < 0) {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify({ success: false, error: 'totalCount must be a non-negative integer.' }));
              }
              if (rawRemainingCount === undefined && numCnt < usedCount) {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify({
                  success: false,
                  error: `Total visits (${numCnt}) cannot be less than already used/scheduled visits (${usedCount}).`
                }));
              }
              effectiveTotalCount = numCnt;
              updates.totalCount = numCnt;
              if (rawRemainingCount === undefined) {
                updates.remainingCount = Math.max(0, numCnt - usedCount);
              }
            }

            if (rawRemainingCount !== undefined) {
              const numRem = Number(rawRemainingCount);
              if (!Number.isInteger(numRem) || numRem < 0 || numRem > effectiveTotalCount) {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify({
                  success: false,
                  error: `remainingCount must be an integer between 0 and totalCount (${effectiveTotalCount}).`
                }));
              }
              updates.remainingCount = numRem;
            }

            const rawPayStatus = pickField('paymentStatus', 'payment_status');
            if (rawPayStatus !== undefined) {
              const requestedPayStatus = normalizeBookingPaymentStatus(rawPayStatus);
              const currentPayStatus = String(existingBooking.payment_status || 'unpaid').toLowerCase();
              const confirmedPaid = Number(existingBooking.paid_amount || 0);
              if (['paid', 'partial', 'overpaid'].includes(requestedPayStatus) && requestedPayStatus !== currentPayStatus) {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify({
                  success: false,
                  error: `Cannot mark booking as '${requestedPayStatus}' directly; record and allocate a confirmed payment instead.`
                }));
              }
              if (requestedPayStatus === 'unpaid' && confirmedPaid > 0) {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify({
                  success: false,
                  error: 'Cannot mark booking as unpaid while confirmed payment allocations exist.'
                }));
              }
            }

            const rawTotal = pickField('totalAmount', 'total_amount');
            if (rawTotal !== undefined) {
              const numTotal = Number(rawTotal);
              if (!Number.isFinite(numTotal) || numTotal < 0) {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify({ success: false, error: 'totalAmount must be a non-negative number.' }));
              }
              const confirmedPaid = Number(existingBooking.paid_amount || 0);
              if (numTotal < confirmedPaid - 0.001) {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify({
                  success: false,
                  error: `totalAmount (₹${numTotal}) cannot be less than confirmed paid amount (₹${confirmedPaid}).`
                }));
              }
              const prevTotal = Number(existingBooking.total_amount || 0);
              if (Math.abs(numTotal - prevTotal) > 0.001) {
                const overrideReason = String(payload.reason || payload.priceOverrideReason || '').trim();
                if (!overrideReason) {
                  res.writeHead(400, { 'Content-Type': 'application/json' });
                  return res.end(JSON.stringify({
                    success: false,
                    code: 'PRICE_OVERRIDE_REASON_REQUIRED',
                    error: 'Changing totalAmount requires a reason (price override audit).'
                  }));
                }
                const roleSetting = await repos.settings.get('negotiated_quote_approver_roles').catch(() => null);
                const allowedRoles = Array.isArray(roleSetting?.roles) && roleSetting.roles.length > 0
                  ? roleSetting.roles
                  : ['superadmin'];
                const actorRole = (adminScope && adminScope.role) || (adminSess && adminSess.role) || 'superadmin';
                if (!(adminScope && adminScope.isSuperadmin) && !allowedRoles.includes(actorRole)) {
                  res.writeHead(403, { 'Content-Type': 'application/json' });
                  return res.end(JSON.stringify({
                    success: false,
                    code: 'PRICE_OVERRIDE_FORBIDDEN',
                    error: `Role '${actorRole}' is not authorized to override booking price.`
                  }));
                }
                updates._priceOverrideAudit = {
                  beforeAmount: prevTotal,
                  afterAmount: numTotal,
                  reason: overrideReason,
                  approver: (adminSess && (adminSess.username || adminSess.user)) || 'admin',
                  approverRole: actorRole
                };
              }
              updates.totalAmount = numTotal;
            }

            if (payload.status !== undefined) {
              const allowedStatuses = ['active', 'paused', 'completed', 'cancelled', 'expired'];
              const nextStatus = String(payload.status).trim().toLowerCase();
              if (!allowedStatuses.includes(nextStatus)) {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify({ success: false, error: `Invalid booking status '${payload.status}'.` }));
              }
              const terminalBookingStatuses = ['completed', 'cancelled', 'expired'];
              const curStatus = String(existingBooking.status || '').toLowerCase();
              if (terminalBookingStatuses.includes(curStatus) && curStatus !== nextStatus) {
                res.writeHead(409, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify({ success: false, error: `Cannot transition booking from terminal status '${curStatus}' to '${nextStatus}'.` }));
              }
              updates.status = nextStatus;
            }

            const rawStartDate = pickField('startDate', 'start_date');
            if (rawStartDate !== undefined) {
              const cleanStart = rawStartDate ? String(rawStartDate).trim().slice(0, 10) : '';
              if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanStart)) {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify({ success: false, error: 'startDate must be YYYY-MM-DD.' }));
              }
              updates.startDate = cleanStart;
            }

            const rawEndDate = pickField('endDate', 'end_date');
            if (rawEndDate !== undefined) {
              const cleanEnd = rawEndDate !== null && rawEndDate !== '' ? String(rawEndDate).trim().slice(0, 10) : null;
              if (cleanEnd !== null && !/^\d{4}-\d{2}-\d{2}$/.test(cleanEnd)) {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify({ success: false, error: 'endDate must be YYYY-MM-DD.' }));
              }
              updates.endDate = cleanEnd;
            }

            const effStart = updates.startDate || bookingService.toYmdDate(existingBooking.start_date);
            const effEnd = updates.endDate !== undefined ? updates.endDate : bookingService.toYmdDate(existingBooking.end_date);
            if (effStart && effEnd && effEnd < effStart) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'endDate cannot be earlier than startDate.' }));
            }

            if (payload.notes !== undefined) {
              updates.notes = payload.notes !== null ? String(payload.notes).trim() : null;
            }

            if (Object.keys(updates).length === 0) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'No valid updatable fields provided.' }));
            }

            const prevStatus = String(existingBooking.status || '').toLowerCase();
            const nextStatus = updates.status ? String(updates.status).toLowerCase() : prevStatus;
            const leavingActive = prevStatus === 'active' && ['cancelled', 'expired', 'completed', 'paused'].includes(nextStatus);
            const actorName = adminSess.username || adminSess.user || 'admin';
            if (leavingActive && ['cancelled', 'expired'].includes(nextStatus) && updates.assignedDccStaffId === undefined) {
              updates.assignedDccStaffId = null;
            }

            const updated = await db.withTransaction(async (client) => {
              const row = await repos.bookings.updateBooking(bookingId, updates, client);
              if (!row) return null;
              if (leavingActive) {
                await bookingService.deallocateBookingOperationalState({
                  bookingId,
                  vehicleId: existingBooking.vehicle_id,
                  customerId: existingBooking.customer_id,
                  reason: payload.reason ? String(payload.reason).trim() : `Booking marked ${nextStatus}`,
                  actor: actorName,
                  effectiveEndDate: updates.endDate !== undefined ? updates.endDate : bookingService.toYmdDate(existingBooking.end_date),
                  targetStatus: nextStatus
                }, client);
              }
              if (repos.auditLogs && typeof repos.auditLogs.logChange === 'function' && existingBooking.customer_id) {
                await repos.auditLogs.logChange({
                  entityType: 'booking',
                  entityId: bookingId,
                  action: 'UPDATE',
                  changedBy: adminSess.username || adminSess.user || 'admin',
                  beforeState: {
                    customerId: existingBooking.customer_id,
                    packageId: existingBooking.package_id || null,
                    serviceId: existingBooking.service_id || null,
                    frequency: existingBooking.frequency || null,
                    totalCount: existingBooking.total_count,
                    remainingCount: existingBooking.remaining_count,
                    totalAmount: existingBooking.total_amount,
                    paymentStatus: existingBooking.payment_status,
                    startDate: bookingService.toYmdDate(existingBooking.start_date),
                    endDate: bookingService.toYmdDate(existingBooking.end_date),
                    status: existingBooking.status
                  },
                  afterState: {
                    customerId: existingBooking.customer_id,
                    packageId: row.package_id ?? updates.packageId ?? existingBooking.package_id ?? null,
                    serviceId: row.service_id ?? updates.serviceId ?? existingBooking.service_id ?? null,
                    frequency: row.frequency ?? updates.frequency ?? existingBooking.frequency ?? null,
                    totalCount: row.total_count ?? updates.totalCount ?? existingBooking.total_count,
                    remainingCount: row.remaining_count ?? updates.remainingCount ?? existingBooking.remaining_count,
                    totalAmount: row.total_amount ?? updates.totalAmount ?? existingBooking.total_amount,
                    paymentStatus: row.payment_status ?? existingBooking.payment_status,
                    startDate: bookingService.toYmdDate(row.start_date) || updates.startDate || null,
                    endDate: bookingService.toYmdDate(row.end_date) || updates.endDate || null,
                    status: row.status ?? updates.status ?? existingBooking.status,
                    reason: payload.reason ? String(payload.reason).trim() : undefined,
                    priceOverride: updates._priceOverrideAudit || undefined
                  }
                }, client);
              }
              return row;
            });
            if (!updated) {
              res.writeHead(404, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Booking not found or could not be updated.' }));
            }
            invalidateLiveCustomersCache();
            broadcastAdminRealtimeEvent('CUSTOMER_ASSIGNMENT_CHANGED', { action: 'updated', bookingId, customerId: existingBooking.customer_id });
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, booking: updated }));
          } catch (err) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        // Central Bookings: createBooking (BRD Engine)
        if (payload.action === 'createBooking') {
          try {
            const adminSess = await resolveAdminSession(token);
            if (!adminSess) {
              res.writeHead(401, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Unauthorized: Admin authentication required' }));
            }
            if (!isNeonConfigured()) {
              res.writeHead(503, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Database not configured' }));
            }

            const customerId = payload.customerId || payload.customer_id;
            const cust = await repos.customers.findById(customerId);
            if (!cust) {
              res.writeHead(404, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Customer not found' }));
            }
            const adminScope = await resolvePostApiAdminScope(adminSess);
            if (isRecordOutsideAdminScope(adminScope, cust)) {
              res.writeHead(403, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, code: 'ORG_SCOPE_DENIED', error: 'Forbidden: Customer is outside your assigned organizational scope' }));
            }

            const packageId = payload.packageId || payload.package_id || null;
            const serviceId = payload.serviceId || payload.service_id || null;
            let pkg = packageId ? await repos.catalog.findPackageById(packageId) : null;
            let svc = serviceId ? await repos.catalog.findServiceById(serviceId) : null;
            if (!pkg && !svc) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Either packageId or serviceId is required' }));
            }

            const isSolarPkg = Boolean(pkg && pkg.includes_solar && !pkg.includes_car);
            const isSolarSvc = Boolean(svc && svc.category === 'solar');
            const assetType = payload.assetType || ((payload.solarId || payload.solar_id || isSolarPkg || isSolarSvc) ? 'solar' : 'vehicle');
            let asset = null;
            let locationId = payload.locationId || payload.location_id || null;
            if (assetType === 'vehicle') {
              const vehicleId = payload.vehicleId || payload.vehicle_id;
              asset = vehicleId ? await repos.vehicles.findById(vehicleId) : null;
              if (!asset || String(asset.customer_id) !== String(cust.id)) {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify({ success: false, error: 'Valid vehicleId belonging to customer is required' }));
              }
              if (!['5_seater', '5_plus_seater'].includes(asset.seater_type)) {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify({ success: false, error: 'Vehicle must have confirmed 5_seater or 5_plus_seater' }));
              }
              locationId = locationId || asset.location_id;
            } else {
              let solarId = payload.solarId || payload.solar_id || null;
              asset = solarId ? await repos.solarInstallations.findById(solarId) : null;
              if (!asset && !solarId && typeof repos.solarInstallations.findByCustomerId === 'function') {
                const custSolars = await repos.solarInstallations.findByCustomerId(cust.id).catch(() => []);
                asset = (custSolars || []).find(s => s.is_active !== false && Number(s.panel_count) > 0) || null;
              }
              if (!asset || String(asset.customer_id) !== String(cust.id) || asset.panel_count <= 0) {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify({ success: false, error: 'Valid solarId with panel_count > 0 belonging to customer is required' }));
              }
              locationId = locationId || asset.location_id;
            }

            if (!locationId) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Valid locationId belonging to customer is required' }));
            }
            const locObj = await repos.serviceLocations.findById(locationId);
            if (!locObj || String(locObj.customer_id) !== String(cust.id)) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'locationId does not belong to customer' }));
            }

            const items = pkg ? (pkg.items || []) : [{ service_id: svc.id, service_category: svc.category, quantity: 1, frequency: payload.frequency || null }];
            const itemCat = (it) => it && (it.service_category || it.category);
            const hasDcc = items.some((it) => itemCat(it) === 'dcc');
            const dccItem = items.find((it) => itemCat(it) === 'dcc');
            const rawFreq = payload.frequency || (dccItem && dccItem.frequency) || (items[0] && items[0].frequency) || null;
            const frequency = (!hasDcc && (rawFreq === 'daily' || rawFreq === 'alternate')) ? 'one_time' : rawFreq;

            let assignedDccStaffId = null;
            if (hasDcc) {
              const rawDccStaffId = payload.assignedDccStaffId || payload.assigned_dcc_staff_id || null;
              if (rawDccStaffId) {
                let dccStaff = await repos.staff.findById(rawDccStaffId);
                if (!dccStaff) dccStaff = await repos.staff.findByStaffCode(rawDccStaffId);
                if (!dccStaff || !dccStaff.is_active || !dccStaff.can_dcc) {
                  res.writeHead(400, { 'Content-Type': 'application/json' });
                  return res.end(JSON.stringify({ success: false, error: 'Selected DCC staff must be active with can_dcc=true' }));
                }
                assignedDccStaffId = dccStaff.id;
              }
            }

            const validityDays = pkg ? (pkg.validity_days || 30) : Number(payload.validityDays || 30);
            let baseAmount = 0;
            let resolvedSolarVisitCount = null;
            if (pkg) {
              if (assetType === 'vehicle' && pkg.price_5_seater !== null) {
                baseAmount = asset.seater_type === '5_plus_seater' ? Number(pkg.price_5_plus_seater) : Number(pkg.price_5_seater);
              } else {
                const solarItem = items.find((it) => itemCat(it) === 'solar');
                const solarFreq = (solarItem && solarItem.frequency) || frequency;
                const isAmc = Boolean(solarFreq && solarFreq !== 'one_time');
                const visitCount = repos.catalog.resolveSolarVisitCount({
                  frequency: solarFreq,
                  quantity: solarItem && solarItem.quantity,
                  validityDays
                });
                resolvedSolarVisitCount = visitCount;
                const quote = await repos.catalog.calculateSolarQuote({
                  panelCount: asset.panel_count,
                  isAmc,
                  visitCount
                });
                baseAmount = quote ? Number(quote.totalAmount || 0) : 0;
              }
            } else if (svc.category === 'solar') {
              const isAmc = Boolean(frequency && frequency !== 'one_time');
              const visitCount = repos.catalog.resolveSolarVisitCount({
                frequency,
                quantity: payload.visitCount || payload.quantity,
                validityDays
              });
              resolvedSolarVisitCount = visitCount;
              const quote = await repos.catalog.calculateSolarQuote({
                panelCount: asset.panel_count,
                isAmc,
                visitCount
              });
              baseAmount = quote ? Number(quote.totalAmount || 0) : 0;
            } else {
              baseAmount = asset.seater_type === '5_plus_seater'
                ? Number(svc.price_5_plus_seater ?? svc.price_5_seater ?? 800)
                : Number(svc.price_5_seater ?? 500);
            }

            const rawAddons = Array.isArray(payload.addons) ? payload.addons : [];
            let addonsTotal = 0;
            const resolvedAddons = [];
            for (const a of rawAddons) {
              const addonId = a.addonId || a.addon_id || a.id;
              const catalogAddon = addonId ? await repos.catalog.findAddonById(addonId) : null;
              if (!catalogAddon) {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify({ success: false, error: `Invalid addonId '${addonId}'` }));
              }
              const qty = Math.max(1, Number(a.quantity || catalogAddon.default_quantity || 1));
              // Never trust client-supplied unitPrice; always use authoritative catalog price
              const unitPrice = Math.max(0, Number(catalogAddon.price ?? 0));
              addonsTotal += unitPrice * qty;
              resolvedAddons.push({ addonId: catalogAddon.id, quantity: qty, unitPrice });
            }

            // B2a Add-on Cap: total add-on units <= actual washes (DCC daily cleans excluded)
            if (resolvedAddons.length > 0) {
              const catalogueService = require('./services/catalogueService');
              const actualWashCount = catalogueService.resolveActualWashCount({
                items,
                serviceCategory: svc ? svc.category : null
              });
              const totalAddonUnits = resolvedAddons.reduce((acc, a) => acc + Number(a.quantity || 0), 0);
              if (actualWashCount !== null && totalAddonUnits > actualWashCount) {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify({
                  success: false,
                  code: 'ADDON_CAP_EXCEEDED',
                  error: `Total add-on units (${totalAddonUnits}) cannot exceed actual wash count (${actualWashCount}). DCC daily cleans do not count as washes.`
                }));
              }
            }

            const nonDccCount = !pkg && svc && svc.category === 'solar' && resolvedSolarVisitCount
              ? resolvedSolarVisitCount
              : items
                .filter((it) => itemCat(it) !== 'dcc')
                .reduce((acc, it) => {
                  if (itemCat(it) === 'solar') {
                    return acc + repos.catalog.resolveSolarVisitCount({
                      frequency: it.frequency || frequency,
                      quantity: it.quantity,
                      validityDays
                    });
                  }
                  return acc + Number(it.quantity || 1);
                }, 0);
            const startDate = payload.startDate || repos.routes.getTodayIstDate();
            const startMs = Date.parse(`${startDate}T00:00:00Z`);
            const endDate = new Date(startMs + validityDays * 86400000).toISOString().slice(0, 10);

            const bookingIdempotencyKey = payload.idempotencyKey || (req.headers && req.headers['idempotency-key']) || null;
            const booking = await repos.bookings.createBooking({
              customerId: cust.id,
              packageId: pkg ? pkg.id : null,
              serviceId: svc ? svc.id : null,
              assetType,
              vehicleId: assetType === 'vehicle' ? asset.id : null,
              solarId: assetType === 'solar' ? asset.id : null,
              locationId,
              assignedDccStaffId,
              frequency,
              startDate,
              endDate,
              totalAmount: baseAmount + addonsTotal,
              // New bookings always start unpaid until a confirmed payment allocation exists
              paymentStatus: 'unpaid',
              totalCount: nonDccCount > 0 ? nonDccCount : 30,
              remainingCount: nonDccCount > 0 ? nonDccCount : 30,
              status: 'active',
              notes: payload.notes || null,
              actor: getAdminActor(),
              idempotencyKey: bookingIdempotencyKey,
              pricingSnapshot: {
                source: 'booking_creation',
                baseAmount,
                addonsTotal,
                totalAmount: baseAmount + addonsTotal,
                packageId: pkg ? pkg.id : null,
                serviceId: svc ? svc.id : null,
                addons: resolvedAddons
              }
            }, resolvedAddons);

            if (!booking.idempotentReplay) {
              emitAdminNotification({
                category: 'new_booking',
                severity: 'info',
                title: 'New booking created',
                message: `New ${hasDcc ? 'DCC' : 'service'} booking created for customer ${cust.name || cust.customer_code || ''}.`,
                businessUnitId: booking.business_unit_id || null,
                targetRoles: ['superadmin', 'business_unit_admin', 'city_manager', 'supervisor'],
                dedupeKey: `new_booking:${booking.id}`,
                entityType: 'booking',
                entityId: booking.id
              });
            }
            if (!booking.idempotentReplay && assetType === 'vehicle' && hasDcc && assignedDccStaffId && asset && asset.id) {
              try {
                const existingStop = await repos.routes.findActiveStopByVehicleId(asset.id);
                if (!existingStop) {
                  const staffRoutesRes = await db.query(
                    'SELECT id FROM public.routes WHERE staff_id = $1 AND is_active = TRUE ORDER BY created_at ASC LIMIT 1',
                    [assignedDccStaffId]
                  );
                  if (staffRoutesRes.rows[0]) {
                    await routeService.addStopToRoute({
                      routeId: staffRoutesRes.rows[0].id,
                      vehicleId: asset.id,
                      bookingId: booking.id
                    });
                  }
                }
              } catch (routeSyncErr) {
                console.warn('createBooking route auto-sync warning:', routeSyncErr.message);
              }
            }

            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, booking, idempotentReplay: Boolean(booking && booking.idempotentReplay) }));
          } catch (err) {
            console.error('createBooking error:', err.message);
            res.writeHead(err.statusCode || 400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, code: err.code || undefined, error: err.message }));
          }
        }

        // Central Bookings: getBookingCancellationPreview
        if (payload.action === 'getBookingCancellationPreview') {
          try {
            const adminSess = await resolveAdminSession(token);
            if (!adminSess) {
              res.writeHead(401, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Unauthorized' }));
            }
            const bId = payload.bookingId || payload.id;
            const adminScope = await resolvePostApiAdminScope(adminSess);
            if (adminScope && !adminScope.isSuperadmin && bId && isNeonConfigured()) {
              const targetBooking = await repos.bookings.findById(bId);
              if (isRecordOutsideAdminScope(adminScope, targetBooking)) {
                res.writeHead(403, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify({ success: false, code: 'ORG_SCOPE_DENIED', error: 'Forbidden: Booking is outside your assigned organizational scope' }));
              }
            }
            const preview = await bookingService.getBookingCancellationPreview({ bookingId: bId });
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify(preview));
          } catch (err) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        // Central Bookings: cancelAndSettleBooking / cancelBooking
        if (payload.action === 'cancelAndSettleBooking' || payload.action === 'cancelBooking') {
          const explicitBookingId = payload.bookingId || (payload.isDccBooking ? payload.id : null);
          const candidateId = explicitBookingId || (!payload.jobId ? payload.id : null);
          let isCentralBooking = Boolean(explicitBookingId);
          if (!isCentralBooking && candidateId && isNeonConfigured()) {
            const foundCentral = await repos.bookings.findById(candidateId).catch(() => null);
            if (foundCentral) isCentralBooking = true;
          }

          if (payload.action === 'cancelAndSettleBooking' || isCentralBooking) {
            try {
              const adminSess = await resolveAdminSession(token);
              if (!adminSess && payload.action === 'cancelAndSettleBooking') {
                res.writeHead(401, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify({ success: false, error: 'Unauthorized' }));
              }
              const actor = adminSess?.username || adminSess?.id || 'admin';
              const adminScope = await resolvePostApiAdminScope(adminSess || (centralAuth && centralAuth.adminSess));
              const bId = candidateId || payload.jobId;
              if (adminScope && !adminScope.isSuperadmin && bId && isNeonConfigured()) {
                const targetBooking = await repos.bookings.findById(bId);
                if (isRecordOutsideAdminScope(adminScope, targetBooking)) {
                  res.writeHead(403, { 'Content-Type': 'application/json' });
                  return res.end(JSON.stringify({ success: false, code: 'ORG_SCOPE_DENIED', error: 'Forbidden: Booking is outside your assigned organizational scope' }));
                }
              }
              const result = await bookingService.cancelAndSettleCentralBooking({
                bookingId: bId,
                reason: payload.reason || payload.cancellationReason || payload.notes,
                remarks: payload.remarks || payload.cancellationRemarks,
                settlementMode: payload.settlementMode || 'keep',
                settledAmount: payload.settledAmount,
                effectiveEndDate: payload.effectiveEndDate
              }, actor);
              invalidateLiveCustomersCache();
              broadcastAdminRealtimeEvent('CUSTOMER_ASSIGNMENT_CHANGED', { action: 'cancelled', bookingId: bId });
              res.writeHead(200, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify(result));
            } catch (err) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: err.message }));
            }
          }
          // Otherwise fall through to cancelSpecialJob handler for service_jobs
        }

        // =========================================================================
        // PHASE 1A: OPERATIONAL FINANCIAL SUBLEDGER (PAYMENTS, ACCOUNTS, ALLOCATIONS)
        // =========================================================================
        if (payload.action === 'getFinanceBootstrap') {
          try {
            const adminSess = await resolveAdminSession(token);
            if (!adminSess) {
              res.writeHead(401, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Unauthorized' }));
            }
            const buId = payload.businessUnitId && payload.businessUnitId !== 'all' ? payload.businessUnitId : null;
            if (!(await repos.payments.checkAdminBusinessUnitAccess(adminSess, buId || 'all'))) {
              res.writeHead(403, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Forbidden: Business unit access denied' }));
            }
            const [businessUnits, receivingAccounts, kpis] = await Promise.all([
              repos.payments.listBusinessUnits({ includeInactive: true }),
              repos.payments.listReceivingAccounts({ businessUnitId: buId, includeInactive: true }),
              repos.payments.getFinanceKpis({ businessUnitId: buId })
            ]);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, businessUnits, receivingAccounts, kpis }));
          } catch (err) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        if (payload.action === 'saveBusinessUnit') {
          try {
            const adminSess = centralAuth.adminSess || await resolveAdminSession(token);
            if (!adminSess) {
              res.writeHead(401, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Unauthorized' }));
            }
            const adminRole = String(adminSess.adminRole || adminSess.role || '').toLowerCase();
            if (adminRole !== 'superadmin') {
              res.writeHead(403, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Forbidden: Superadmin role required' }));
            }
            const bu = await repos.payments.saveBusinessUnit({
              id: payload.id || null,
              code: payload.code,
              name: payload.name,
              city: payload.city,
              stateName: payload.stateName,
              stateCode: payload.stateCode,
              legalEntityName: payload.legalEntityName,
              gstin: payload.gstin || null,
              receiptPrefix: payload.receiptPrefix || 'RCPT',
              isActive: payload.isActive !== false
            });
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, businessUnit: bu }));
          } catch (err) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        if (payload.action === 'saveReceivingAccount') {
          try {
            const adminSess = centralAuth.adminSess || await resolveAdminSession(token);
            if (!adminSess) {
              res.writeHead(401, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Unauthorized' }));
            }
            if (!(await repos.payments.checkAdminBusinessUnitAccess(adminSess, payload.businessUnitId))) {
              res.writeHead(403, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Forbidden: Business unit access denied' }));
            }
            const acct = await repos.payments.saveReceivingAccount({
              id: payload.id || null,
              businessUnitId: payload.businessUnitId,
              name: payload.name,
              accountType: payload.accountType,
              accountIdentifier: payload.accountIdentifier,
              ifscCode: payload.ifscCode || null,
              upiId: payload.upiId || null,
              isDefault: Boolean(payload.isDefault),
              isActive: payload.isActive !== false
            });
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, receivingAccount: acct }));
          } catch (err) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        if (payload.action === 'getPayments') {
          try {
            const adminSess = await resolveAdminSession(token);
            if (!adminSess) {
              res.writeHead(401, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Unauthorized' }));
            }
            if (!(await repos.payments.checkAdminBusinessUnitAccess(adminSess, payload.businessUnitId || 'all'))) {
              res.writeHead(403, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Forbidden: Business unit access denied' }));
            }
            const payments = await repos.payments.listEffectivePayments({
              businessUnitId: payload.businessUnitId || null,
              customerId: payload.customerId || null,
              verificationStatus: payload.verificationStatus || null,
              onlyUnallocated: Boolean(payload.onlyUnallocated),
              search: payload.search || null,
              limit: Number(payload.limit || 200),
              offset: Number(payload.offset || 0)
            });
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, payments }));
          } catch (err) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        if (payload.action === 'getPaymentDetails') {
          try {
            const adminSess = await resolveAdminSession(token);
            if (!adminSess) {
              res.writeHead(401, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Unauthorized' }));
            }
            const payment = await repos.payments.findEffectivePaymentById(payload.paymentId);
            if (!payment) {
              res.writeHead(404, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Payment not found' }));
            }
            if (!(await repos.payments.checkAdminBusinessUnitAccess(adminSess, payment.business_unit_id))) {
              res.writeHead(403, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Forbidden: Business unit access denied' }));
            }
            const [allocations, events, customerBookings] = await Promise.all([
              repos.payments.listAllocations({ paymentId: payment.id, includeReversed: true }),
              repos.payments.listPaymentEvents(payment.id),
              repos.bookings.findByCustomerId(payment.customer_id)
            ]);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, payment, allocations, events, customerBookings }));
          } catch (err) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        if (payload.action === 'recordPayment') {
          try {
            const adminSess = centralAuth.adminSess || await resolveAdminSession(token);
            const staffSess = adminSess ? null : (centralAuth.staffSess || await resolveStaffSession(token));
            if (!adminSess && !staffSess) {
              res.writeHead(401, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Unauthorized' }));
            }
            if (adminSess) {
              const adminScope = await resolvePostApiAdminScope(adminSess);
              const permEval = orgScopeService.evaluatePermission(adminScope, 'finance.payment.record', { businessUnitId: payload.businessUnitId || null });
              if (!permEval.allowed) {
                res.writeHead(403, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify({ success: false, code: 'ROLE_PERMISSION_DENIED', error: permEval.reason || 'Forbidden' }));
              }
            }
            if (adminSess && !(await repos.payments.checkAdminBusinessUnitAccess(adminSess, payload.businessUnitId))) {
              res.writeHead(403, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Forbidden: Business unit access denied' }));
            }
            const actor = adminSess
              ? (adminSess.username || adminSess.id || 'admin')
              : (staffSess.staffCode || staffSess.name || staffSess.staffId || 'staff');
            const result = await paymentService.recordPayment(payload, actor, {
              isStaffCollection: Boolean(!adminSess && staffSess),
              staffId: staffSess ? staffSess.staffId : null
            });
            if (result && result.success && !adminSess && staffSess) {
              emitAdminNotification({
                category: 'payment_verification',
                severity: 'warning',
                title: 'Payment verification required',
                message: 'Staff collected a manual payment awaiting finance verification.',
                businessUnitId: payload.businessUnitId || null,
                targetRoles: ['superadmin', 'finance_admin', 'business_unit_admin'],
                dedupeKey: result.payment?.id ? `pay_verify:${result.payment.id}` : null,
                entityType: 'payment',
                entityId: result.payment?.id || null
              });
            }
            invalidateLiveCustomersCache();
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify(result));
          } catch (err) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        if (payload.action === 'verifyStaffPayment') {
          try {
            const adminSess = centralAuth.adminSess || await resolveAdminSession(token);
            if (!adminSess) {
              res.writeHead(401, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Unauthorized' }));
            }
            const existingPay = await repos.payments.findEffectivePaymentById(payload.paymentId);
            const adminScope = await resolvePostApiAdminScope(adminSess);
            const permEval = orgScopeService.evaluatePermission(adminScope, 'finance.payment.record', { businessUnitId: existingPay?.business_unit_id || null });
            if (!permEval.allowed) {
              res.writeHead(403, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, code: 'ROLE_PERMISSION_DENIED', error: permEval.reason || 'Forbidden' }));
            }
            if (existingPay && !(await repos.payments.checkAdminBusinessUnitAccess(adminSess, existingPay.business_unit_id))) {
              res.writeHead(403, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Forbidden: Business unit access denied' }));
            }
            const actor = getAdminActor();
            const result = await paymentService.verifyStaffPayment(payload, actor);
            invalidateLiveCustomersCache();
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify(result));
          } catch (err) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        if (payload.action === 'allocatePayment') {
          try {
            const adminSess = centralAuth.adminSess || await resolveAdminSession(token);
            if (!adminSess) {
              res.writeHead(401, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Unauthorized' }));
            }
            const existingPay = await repos.payments.findEffectivePaymentById(payload.paymentId);
            const adminScope = await resolvePostApiAdminScope(adminSess);
            const permEval = orgScopeService.evaluatePermission(adminScope, 'finance.payment.record', { businessUnitId: existingPay?.business_unit_id || null });
            if (!permEval.allowed) {
              res.writeHead(403, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, code: 'ROLE_PERMISSION_DENIED', error: permEval.reason || 'Forbidden' }));
            }
            if (existingPay && !(await repos.payments.checkAdminBusinessUnitAccess(adminSess, existingPay.business_unit_id))) {
              res.writeHead(403, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Forbidden: Business unit access denied' }));
            }
            const actor = getAdminActor();
            const result = await paymentService.allocatePayment(payload, actor);
            invalidateLiveCustomersCache();
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify(result));
          } catch (err) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        if (payload.action === 'reversePaymentAllocation') {
          try {
            const adminSess = centralAuth.adminSess || await resolveAdminSession(token);
            if (!adminSess) {
              res.writeHead(401, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Unauthorized' }));
            }
            const adminScope = await resolvePostApiAdminScope(adminSess);
            const permEval = orgScopeService.evaluatePermission(adminScope, 'finance.allocation.reverse');
            if (!permEval.allowed) {
              res.writeHead(403, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, code: 'ROLE_PERMISSION_DENIED', error: permEval.reason || 'Forbidden' }));
            }
            if (isNeonConfigured() && payload.allocationId) {
              const allocRes = await db.query(
                `SELECT p.business_unit_id
                 FROM public.payment_allocations pa
                 JOIN public.payments p ON pa.payment_id = p.id
                 WHERE pa.id = $1 LIMIT 1`,
                [payload.allocationId]
              );
              const allocBu = allocRes.rows[0]?.business_unit_id || null;
              if (allocRes.rows.length > 0 && !(await repos.payments.checkAdminBusinessUnitAccess(adminSess, allocBu))) {
                res.writeHead(403, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify({ success: false, error: 'Forbidden: Business unit access denied' }));
              }
            }
            const actor = getAdminActor();
            const result = await paymentService.reverseAllocation(payload, actor);
            invalidateLiveCustomersCache();
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify(result));
          } catch (err) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        if (payload.action === 'correctOrReversePayment') {
          try {
            const adminSess = centralAuth.adminSess || await resolveAdminSession(token);
            if (!adminSess) {
              res.writeHead(401, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Unauthorized' }));
            }
            const existingPay = await repos.payments.findEffectivePaymentById(payload.paymentId);
            const adminScope = await resolvePostApiAdminScope(adminSess);
            const permEval = orgScopeService.evaluatePermission(adminScope, 'finance.allocation.reverse', { businessUnitId: existingPay?.business_unit_id || null });
            if (!permEval.allowed) {
              res.writeHead(403, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, code: 'ROLE_PERMISSION_DENIED', error: permEval.reason || 'Forbidden' }));
            }
            if (existingPay && !(await repos.payments.checkAdminBusinessUnitAccess(adminSess, existingPay.business_unit_id))) {
              res.writeHead(403, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Forbidden: Business unit access denied' }));
            }
            const actor = getAdminActor();
            const result = await paymentService.correctOrReversePayment(payload, actor);
            invalidateLiveCustomersCache();
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify(result));
          } catch (err) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        // Service Jobs: createServiceJob
        if (payload.action === 'createServiceJob') {
          try {
            const adminSess = await resolveAdminSession(token);
            if (!adminSess) {
              res.writeHead(401, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Unauthorized' }));
            }
            const cust = await repos.customers.findById(payload.customerId);
            if (!cust) {
              res.writeHead(404, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Customer not found' }));
            }
            const adminScope = await resolvePostApiAdminScope(adminSess);
            if (isRecordOutsideAdminScope(adminScope, cust)) {
              res.writeHead(403, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, code: 'ORG_SCOPE_DENIED', error: 'Forbidden: Customer is outside your assigned organizational scope' }));
            }
            let booking = null;
            if (payload.bookingId) {
              booking = await repos.bookings.findById(payload.bookingId);
              if (!booking || String(booking.customer_id) !== String(cust.id) || booking.status !== 'active') {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify({ success: false, error: 'Active booking not found for customer' }));
              }
              if (booking.remaining_count <= 0) {
                res.writeHead(409, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify({ success: false, error: 'No remaining services left on this booking' }));
              }
            }

            const bookingCat = booking && (booking.asset_type === 'solar' || booking.resolved_category === 'solar')
              ? 'solar'
              : (booking && ['car_wash', 'solar', 'detailing'].includes(booking.resolved_category) ? booking.resolved_category : null);
            const cat = (bookingCat === 'solar')
              ? 'solar'
              : (payload.serviceCategory || payload.service_category || bookingCat);
            if (!['car_wash', 'solar', 'detailing'].includes(cat)) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Non-DCC serviceCategory must be car_wash, solar, or detailing' }));
            }

            const locId = payload.locationId || (booking && booking.location_id);
            if (!locId) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Valid locationId is required' }));
            }

            let initialStatus = 'scheduled';
            let assignedStaffId = null;
            if (payload.staffId) {
              let stf = await repos.staff.findById(payload.staffId);
              if (!stf) stf = await repos.staff.findByStaffCode(payload.staffId);
              const capField = { car_wash: 'can_car_wash', solar: 'can_solar', detailing: 'can_detailing' }[cat];
              if (!stf || !stf.is_active || !stf[capField]) {
                res.writeHead(403, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify({ success: false, error: `Staff lacks required ${cat} capability` }));
              }
              initialStatus = 'assigned';
              assignedStaffId = stf.id;
            }

            const locObj = await repos.serviceLocations.findById(locId);
            if (!locObj || String(locObj.customer_id) !== String(cust.id)) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'locationId does not belong to customer' }));
            }
            const effVehicleId = cat === 'solar' ? null : (payload.vehicleId || (booking && booking.vehicle_id) || null);
            const effSolarId = cat === 'solar' ? (payload.solarId || (booking && booking.solar_id) || null) : null;
            if (effVehicleId) {
              const vObj = await repos.vehicles.findById(effVehicleId);
              if (!vObj || String(vObj.customer_id) !== String(cust.id)) {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify({ success: false, error: 'vehicleId does not belong to customer' }));
              }
            }
            if (effSolarId) {
              const sObj = await repos.solarInstallations.findById(effSolarId);
              if (!sObj || String(sObj.customer_id) !== String(cust.id)) {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify({ success: false, error: 'solarId does not belong to customer' }));
              }
            }

            const job = await db.withTransaction(async (client) => {
              if (payload.bookingId) {
                const locked = await repos.bookings.findByIdForUpdate(payload.bookingId, client);
                if (!locked || String(locked.customer_id) !== String(cust.id) || locked.status !== 'active') {
                  throw Object.assign(new Error('Active booking not found for customer'), { statusCode: 400 });
                }
                if (locked.remaining_count <= 0) {
                  throw Object.assign(new Error('No remaining services left on this booking'), { statusCode: 409 });
                }
                const decremented = await repos.bookings.decrementRemainingCount(locked.id, 1, client);
                if (!decremented) {
                  throw Object.assign(new Error('No remaining services left on this booking'), { statusCode: 409 });
                }
              }
              return repos.serviceJobs.createJob({
                bookingId: booking ? booking.id : null,
                customerId: cust.id,
                serviceCategory: cat,
                serviceId: payload.serviceId || null,
                assetType: cat === 'solar' ? 'solar' : 'vehicle',
                vehicleId: effVehicleId,
                solarId: effSolarId,
                locationId: locId,
                assignedStaffId,
                status: initialStatus,
                scheduledDate: payload.scheduledDate || repos.routes.getTodayIstDate(),
                notes: payload.notes || null
              }, client);
            });

            broadcastAdminRealtimeEvent('SPECIAL_JOB_CHANGED', { jobId: job.id, status: job.status });
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, job }));
          } catch (err) {
            console.error('createServiceJob error:', err.message);
            res.writeHead(err.statusCode || 400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        // Admin: Create Service Booking (Legacy compatibility)
        if (payload.action === 'createServiceBooking') {
          try {
            const adminSess = await resolveAdminSession(token);
            if (!adminSess) {
              res.writeHead(401, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Unauthorized: Admin authentication required' }));
            }
            const adminUser = adminSess.username || adminSess.user || 'admin';
            const rawBookingData = payload.bookingData || payload.data || payload;
            const bookingData = { ...rawBookingData };
            if (bookingData.markCompleted) {
              let uploadedAfter = Array.isArray(bookingData.afterPhotoUrls) ? bookingData.afterPhotoUrls.slice(0, 2) : [];
              const rawPhotos = Array.isArray(bookingData.photos)
                ? bookingData.photos
                : (bookingData.photoBase64 ? [{ base64: bookingData.photoBase64 }] : []);
              for (let i = 0; i < Math.min(rawPhotos.length, 2); i++) {
                const pObj = rawPhotos[i];
                if (pObj && pObj.base64) {
                  try {
                    const uUrl = await uploadToCloudinary(pObj);
                    if (uUrl) uploadedAfter.push(uUrl);
                  } catch (uErr) {
                    if (uErr && uErr.statusCode === 400) {
                      res.writeHead(400, { 'Content-Type': 'application/json' });
                      return res.end(JSON.stringify({ success: false, error: uErr.message }));
                    }
                    console.error('Manual booking after photo upload error:', uErr.message);
                  }
                } else if (typeof pObj === 'string' && pObj.startsWith('http')) {
                  uploadedAfter.push(pObj);
                }
              }
              bookingData.afterPhotos = uploadedAfter.slice(0, 2);
            }
            const result = await bookingService.createBooking(bookingData, adminUser);
            const rawBooking = result.job || result;
            const fullBooking = (isNeonConfigured() && rawBooking && rawBooking.id) ? (await repos.serviceJobs.findById(rawBooking.id)) : null;
            const enrichedBooking = enrichJobForApi(fullBooking || rawBooking);
            invalidateLiveCustomersCache();
            broadcastAdminRealtimeEvent('SPECIAL_JOB_CHANGED', { action: 'created', jobId: enrichedBooking?.id });
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, booking: enrichedBooking, message: 'Booking created successfully' }));
          } catch (err) {
            console.error('createServiceBooking error:', err.message);
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        // Admin / Staff: Get Eligible Packages for a Customer Booking
        if (payload.action === 'getEligiblePackagesForBooking') {
          try {
            const customerId = payload.customerId || payload.id;
            const serviceCategoryId = payload.serviceCategoryId || payload.category;
            const vehicleId = payload.vehicleId || payload.assetId || null;
            if (!customerId) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Customer ID is required' }));
            }
            const eligiblePackages = await bookingService.getEligiblePackagesForBooking(customerId, serviceCategoryId, vehicleId);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, eligiblePackages }));
          } catch (err) {
            console.error('getEligiblePackagesForBooking error:', err.message);
            res.writeHead(500, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        // Admin / Staff: Get Customer Bookings & Complete Service History
        if (payload.action === 'getCustomerServiceJobs') {
          try {
            const customerId = payload.customerId || payload.id;
            if (!customerId) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Customer ID is required' }));
            }
            const authz = await enforceCustomerAdminAction('crm.customers.read', {
              targetCustomerRef: customerId
            });
            if (!authz.ok) {
              res.writeHead(authz.status, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, code: authz.code || 'FORBIDDEN', error: authz.error }));
            }
            const jobData = await bookingService.getCustomerBookingsAndHistory(customerId);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, ...jobData }));
          } catch (err) {
            console.error('getCustomerServiceJobs error:', err.message);
            res.writeHead(500, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        // Admin: Reschedule Service Job (Date, Time Slot, Staff & Reason)
        if (payload.action === 'rescheduleServiceJob') {
          try {
            const adminSess = await resolveAdminSession(token);
            if (!adminSess) {
              res.writeHead(401, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Unauthorized: Admin authentication required' }));
            }
            const actor = adminSess.username || adminSess.user || 'admin';
            const adminScope = await resolvePostApiAdminScope(adminSess);
            if (adminScope && !adminScope.isSuperadmin && (payload.jobId || payload.id) && isNeonConfigured()) {
              const existingJob = await repos.serviceJobs.findById(payload.jobId || payload.id);
              if (isRecordOutsideAdminScope(adminScope, existingJob)) {
                res.writeHead(403, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify({ success: false, code: 'ORG_SCOPE_DENIED', error: 'Forbidden: Job is outside your assigned organizational scope' }));
              }
            }
            const result = await bookingService.rescheduleJob({
              jobId: payload.jobId || payload.id,
              scheduledDate: payload.scheduledDate || payload.date,
              scheduledTime: payload.scheduledTime !== undefined ? payload.scheduledTime : null,
              staffId: payload.staffId !== undefined ? payload.staffId : undefined,
              reason: payload.reason || payload.notes || null,
              actor
            });
            const enrichedJob = enrichJobForApi(result.job);
            invalidateLiveCustomersCache();
            broadcastAdminRealtimeEvent('SPECIAL_JOB_CHANGED', { action: 'rescheduled', jobId: enrichedJob?.id });
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, job: enrichedJob, message: result.message }));
          } catch (err) {
            console.error('rescheduleServiceJob error:', err.message);
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        // Admin: Get Due Consumables & Bulk Schedule
        if (payload.action === 'getDueConsumables') {
          try {
            const adminScope = await resolvePostApiAdminScope(centralAuth && centralAuth.adminSess);
            const neonOk = isNeonConfigured();
            const result = await bookingService.getDueConsumables({
              daysAhead: payload.daysAhead,
              limit: payload.limit
            });
            const scopedItems = filterRecordsByAdminScope(adminScope, result?.items || result?.consumables || []);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({
              ...result,
              ...(Array.isArray(result?.items) ? { items: scopedItems } : {}),
              ...(Array.isArray(result?.consumables) ? { consumables: scopedItems } : {}),
              persistenceMode: neonOk ? 'postgresql' : 'unavailable'
            }));
          } catch (err) {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        if (payload.action === 'bulkScheduleConsumables') {
          try {
            const adminSess = await resolveAdminSession(token);
            if (!adminSess) {
              res.writeHead(401, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Unauthorized: Admin authentication required' }));
            }
            const result = await bookingService.bulkScheduleConsumables({
              items: payload.items || [],
              actor: adminSess.username || 'admin'
            });
            invalidateLiveCustomersCache();
            broadcastAdminRealtimeEvent('SPECIAL_JOB_CHANGED', { action: 'bulk_scheduled', count: result.createdCount });
            res.writeHead(result.success ? 200 : 400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify(result));
          } catch (err) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        // Admin: Get Consumables & Expiry Watchlist
        if (payload.action === 'getConsumablesWatchlist') {
          try {
            const adminScope = await resolvePostApiAdminScope(centralAuth && centralAuth.adminSess);
            const neonOk = isNeonConfigured();
            const result = await bookingService.getConsumablesWatchlist({
              daysWindow: payload.daysWindow,
              limit: payload.limit
            });
            const scopedItems = filterRecordsByAdminScope(adminScope, result?.items || []);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({
              ...result,
              ...(Array.isArray(result?.items) ? { items: scopedItems } : {}),
              persistenceMode: neonOk ? 'postgresql' : 'unavailable'
            }));
          } catch (err) {
            console.error('getConsumablesWatchlist error:', err.message);
            res.writeHead(500, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }
        if (payload.action === 'getCustomerTimeline') {
          try {
            const customerId = payload.customerId || payload.id;
            if (!customerId) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Customer ID is required' }));
            }
            const adminScope = await resolvePostApiAdminScope(centralAuth && centralAuth.adminSess);
            if (adminScope && !adminScope.isSuperadmin && isNeonConfigured()) {
              const cust = await repos.customers.findById(customerId);
              if (isRecordOutsideAdminScope(adminScope, cust)) {
                res.writeHead(403, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify({ success: false, code: 'ORG_SCOPE_DENIED', error: 'Forbidden: Customer is outside your assigned organizational scope' }));
              }
            }
            const result = await bookingService.getCustomerTimeline(customerId, { limit: payload.limit });
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ ...result, persistenceMode: isNeonConfigured() ? 'postgresql' : 'unavailable' }));
          } catch (err) {
            console.error('getCustomerTimeline error:', err.message);
            res.writeHead(500, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        // Staff / Admin: Mark Service Job as Unable to Complete / Failed
        if (payload.action === 'failServiceJob' || payload.action === 'failServiceBooking' || payload.action === 'failSpecialJob') {
          try {
            const staffSess = await resolveStaffSession(token);
            const adminSess = await resolveAdminSession(token);
            if (!staffSess && !adminSess) {
              res.writeHead(401, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Unauthorized' }));
            }
            const actor = (staffSess && (staffSess.staffCode || staffSess.name)) || (adminSess && adminSess.username) || 'staff';
            const jobId = payload.jobId || payload.id;
            if (!jobId) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Job ID is required' }));
            }
            if (isNeonConfigured()) {
              const failNote = payload.failureReason || payload.reason || payload.failureRemarks || payload.remarks || 'Unable to complete';
              const { existing, updatedJob } = await db.withTransaction(async (client) => {
                const locked = await repos.serviceJobs.findByIdForUpdate(jobId, client);
                if (!locked) {
                  throw Object.assign(new Error('Job not found'), { statusCode: 404 });
                }
                if (staffSess && !adminSess && String(locked.assigned_staff_id || '') !== String(staffSess.staffId || '')) {
                  throw Object.assign(new Error('Forbidden: You are not assigned to this job'), { statusCode: 403 });
                }
                const failPunchLoc = await computePunchLocationMetrics(payload, {
                  locationId: locked.location_id,
                  customerId: locked.customer_id
                });
                const cancelledRow = await repos.serviceJobs.cancelJob(jobId, {
                  notes: failNote,
                  punchLocationStatus: failPunchLoc.punchStatus
                }, client);
                if (!cancelledRow) {
                  throw Object.assign(new Error(`Cannot fail job in status '${locked.status}'`), { statusCode: 409 });
                }
                if (locked.booking_id) {
                  await repos.bookings.restoreRemainingCount(locked.booking_id, 1, client);
                  if (repos.bookingConsumables && typeof repos.bookingConsumables.releaseReservedCredit === 'function') {
                    await repos.bookingConsumables.releaseReservedCredit(locked.booking_id, locked.service_id, client);
                  }
                  const entRepo = getCanonicalEntitlementsRepo();
                  if (entRepo) {
                    await entRepo.syncBookingEntitlementEvent({
                      bookingId: locked.booking_id,
                      serviceId: locked.service_id || null,
                      eventType: 'release',
                      quantity: 1,
                      workOccurrenceId: jobId,
                      idempotencyKey: `release:fail:job:${jobId}`,
                      actor,
                      reason: failNote,
                      client
                    });
                  }
                }
                if (repos.auditLogs && typeof repos.auditLogs.logChange === 'function') {
                  await repos.auditLogs.logChange({
                    entityType: 'service_job',
                    entityId: jobId,
                    action: 'JOB_EXCEPTION_FAILED',
                    changedBy: actor,
                    beforeState: { customerId: locked.customer_id, status: locked.status, assignedStaffId: locked.assigned_staff_id, scheduledDate: locked.scheduled_date },
                    afterState: {
                      customerId: locked.customer_id,
                      status: 'unable_to_complete',
                      reason: payload.failureReason || payload.reason || failNote,
                      remarks: payload.failureRemarks || payload.remarks || null
                    }
                  }, client);
                }
                const hydrated = (await repos.serviceJobs.findById(jobId, client)) || cancelledRow;
                return { existing: locked, updatedJob: hydrated };
              });
              invalidateLiveCustomersCache();
              emitAdminNotification({
                category: 'work_exception',
                severity: 'high',
                title: 'Service job unable to complete',
                message: `Job marked unable to complete: ${failNote}`,
                targetRoles: ['superadmin', 'business_unit_admin', 'city_manager', 'supervisor'],
                dedupeKey: `job_failed:${jobId}`,
                entityType: 'service_job',
                entityId: jobId
              });
              await broadcastAuthoritativeSpecialJobEvent('failed', {
                jobId,
                status: updatedJob.status,
                reason: failNote,
                actor,
                isStaffAction: Boolean(staffSess)
              });
              res.writeHead(200, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: true, job: updatedJob, message: 'Service marked unable to complete' }));
            }
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Database not configured' }));
          } catch (err) {
            console.error('failServiceJob error:', err.message);
            res.writeHead(err.statusCode || 400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        // Admin: Get Customer DCC Subscriptions & Enrolled Vehicles
        if (payload.action === 'getCustomerDccDetails' || payload.action === 'getCustomerDccSubscriptions') {
          try {
            const customerId = payload.customerId || payload.id;
            if (!customerId) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Customer ID is required' }));
            }
            const details = await dccService.getCustomerDccDetails(customerId);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, ...details }));
          } catch (err) {
            console.error('getCustomerDccDetails error:', err.message);
            res.writeHead(500, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        // Admin: Renew Customer DCC Subscription (Legacy Containment)
        if (payload.action === 'renewCustomerDccSubscription') {
          const adminSess = await resolveAdminSession(token);
          if (!adminSess) {
            res.writeHead(401, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Unauthorized: Admin privileges required', unauthorized: true }));
          }
          try {
            const adminUser = adminSess.username || 'admin';
            const subId = payload.subscriptionId || payload.id;
            const result = await dccService.renewSubscription({
              subscriptionId: subId,
              newEndDate: payload.newEndDate || payload.endDate,
              durationMonths: payload.durationMonths,
              newPackageName: payload.packageName,
              notes: payload.notes,
              actor: adminUser
            });
            invalidateLiveCustomersCache();
            broadcastAdminRealtimeEvent('CUSTOMER_ASSIGNMENT_CHANGED', { action: 'renewed', subscriptionId: subId });
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify(result));
          } catch (err) {
            console.error('renewCustomerDccSubscription error:', err.message);
            res.writeHead(err.statusCode || 400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message, code: err.code || undefined }));
          }
        }

        // Admin: Stop Customer DCC Subscription (Legacy Containment)
        if (payload.action === 'stopCustomerDccSubscription') {
          const adminSess = await resolveAdminSession(token);
          if (!adminSess) {
            res.writeHead(401, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Unauthorized: Admin privileges required', unauthorized: true }));
          }
          try {
            const adminUser = adminSess.username || 'admin';
            const subId = payload.subscriptionId || payload.id;
            const result = await dccService.stopSubscription({
              subscriptionId: subId,
              reason: payload.reason || 'Customer requested service stop',
              actor: adminUser
            });
            invalidateLiveCustomersCache();
            broadcastAdminRealtimeEvent('CUSTOMER_ASSIGNMENT_CHANGED', { action: 'stopped', subscriptionId: subId });
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify(result));
          } catch (err) {
            console.error('stopCustomerDccSubscription error:', err.message);
            res.writeHead(err.statusCode || 400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message, code: err.code || undefined }));
          }
        }

        // Admin: Cancel Customer DCC Subscription (Legacy Containment)
        if (payload.action === 'cancelCustomerDccSubscription') {
          const adminSess = await resolveAdminSession(token);
          if (!adminSess) {
            res.writeHead(401, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Unauthorized: Admin privileges required', unauthorized: true }));
          }
          try {
            const adminUser = adminSess.username || 'admin';
            const subId = payload.subscriptionId || payload.id;
            const result = await dccService.cancelSubscription({
              subscriptionId: subId,
              reason: payload.reason || 'Subscription cancelled',
              actor: adminUser
            });
            invalidateLiveCustomersCache();
            broadcastAdminRealtimeEvent('CUSTOMER_ASSIGNMENT_CHANGED', { action: 'cancelled', subscriptionId: subId });
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify(result));
          } catch (err) {
            console.error('cancelCustomerDccSubscription error:', err.message);
            res.writeHead(err.statusCode || 400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message, code: err.code || undefined }));
          }
        }

        // =====================================================================
        // ROUTE MANAGEMENT & STAFF ROUTE SEQUENCE (Task 01.5)
        // =====================================================================

        // Admin: List all Routes
        if (payload.action === 'getAllRoutes' || payload.action === 'getRoutes') {
          try {
            const adminScope = await resolvePostApiAdminScope(centralAuth && centralAuth.adminSess);
            const rawRoutes = await routeService.getAllRoutes(payload);
            const routes = filterRecordsByAdminScope(adminScope, (rawRoutes || []).map(r => ({ ...r, route_id: r.id })));
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, count: routes.length, routes, persistenceMode: isNeonConfigured() ? 'postgresql' : 'unavailable' }));
          } catch (err) {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        // Admin: Get Route Details with Stops
        if (payload.action === 'getRouteDetails') {
          try {
            const routeId = payload.routeId || payload.id;
            const adminScope = await resolvePostApiAdminScope(centralAuth && centralAuth.adminSess);
            const details = await routeService.getRouteDetails(routeId);
            if (isRecordOutsideAdminScope(adminScope, { ...(details?.route || details), route_id: routeId })) {
              res.writeHead(403, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, code: 'ORG_SCOPE_DENIED', error: 'Forbidden: Route is outside your assigned organizational scope' }));
            }
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, ...details, persistenceMode: isNeonConfigured() ? 'postgresql' : 'unavailable' }));
          } catch (err) {
            res.writeHead(err.statusCode || 404, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        // Admin: Create Route
        if (payload.action === 'createRoute') {
          try {
            const adminSess = await resolveAdminSession(token);
            const adminUser = adminSess?.username || 'admin';
            const result = await routeService.createRoute({
              ...payload,
              adminUser
            });
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify(result));
          } catch (err) {
            res.writeHead(err.statusCode || 400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        // Admin: Update Route
        if (payload.action === 'updateRoute') {
          try {
            const adminSess = await resolveAdminSession(token);
            const adminUser = adminSess?.username || 'admin';
            const routeId = payload.routeId || payload.id;
            const result = await routeService.updateRoute(routeId, payload, adminUser);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify(result));
          } catch (err) {
            res.writeHead(err.statusCode || 400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        // Admin: Set Route Status (active / inactive / archived)
        if (payload.action === 'setRouteStatus') {
          try {
            const adminSess = await resolveAdminSession(token);
            const adminUser = adminSess?.username || 'admin';
            const routeId = payload.routeId || payload.id;
            const result = await routeService.setRouteStatus(routeId, payload.status, adminUser);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify(result));
          } catch (err) {
            res.writeHead(err.statusCode || 400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        // Admin: Delete Route
        if (payload.action === 'deleteRoute') {
          try {
            const adminSess = await resolveAdminSession(token);
            const adminUser = adminSess?.username || 'admin';
            const routeId = payload.routeId || payload.id;
            const result = await routeService.deleteRoute(routeId, adminUser);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify(result));
          } catch (err) {
            res.writeHead(err.statusCode || 400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        // Admin: Assign Staff to Route
        if (payload.action === 'assignStaffToRoute') {
          try {
            const adminSess = await resolveAdminSession(token);
            const adminUser = adminSess?.username || 'admin';
            const result = await routeService.assignStaffToRoute({
              routeId: payload.routeId,
              staffId: payload.staffId,
              adminUser
            });
            invalidateLiveCustomersCache();
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify(result));
          } catch (err) {
            res.writeHead(err.statusCode || 400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        // Admin: Unassign Staff from Route
        if (payload.action === 'unassignStaffFromRoute') {
          try {
            const adminSess = await resolveAdminSession(token);
            const adminUser = adminSess?.username || 'admin';
            const result = await routeService.unassignStaffFromRoute({
              routeId: payload.routeId,
              reason: payload.reason,
              adminUser
            });
            invalidateLiveCustomersCache();
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify(result));
          } catch (err) {
            res.writeHead(err.statusCode || 400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        // Admin: Add Stop to Route
        if (payload.action === 'addStopToRoute') {
          try {
            const adminSess = await resolveAdminSession(token);
            const adminUser = adminSess?.username || 'admin';
            const result = await routeService.addStopToRoute({
              ...payload,
              adminUser
            });
            invalidateLiveCustomersCache();
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify(result));
          } catch (err) {
            res.writeHead(err.statusCode || 400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        // Admin: Remove Stop from Route
        if (payload.action === 'removeStopFromRoute') {
          try {
            const adminSess = await resolveAdminSession(token);
            const adminUser = adminSess?.username || 'admin';
            const result = await routeService.removeStopFromRoute({
              routeId: payload.routeId,
              stopId: payload.stopId,
              reason: payload.reason,
              adminUser
            });
            invalidateLiveCustomersCache();
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify(result));
          } catch (err) {
            res.writeHead(err.statusCode || 400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        // Admin: Move Stop Between Routes
        if (payload.action === 'moveStopBetweenRoutes') {
          try {
            const adminSess = await resolveAdminSession(token);
            const adminUser = adminSess?.username || 'admin';
            const result = await routeService.moveStopBetweenRoutes({
              sourceRouteId: payload.sourceRouteId,
              targetRouteId: payload.targetRouteId,
              stopId: payload.stopId,
              targetSequenceOrder: payload.targetSequenceOrder,
              adminUser
            });
            invalidateLiveCustomersCache();
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify(result));
          } catch (err) {
            res.writeHead(err.statusCode || 400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        // Admin: Reorder Route Stops
        if (payload.action === 'reorderRouteStops') {
          try {
            const adminSess = await resolveAdminSession(token);
            const adminUser = adminSess?.username || 'admin';
            const result = await routeService.reorderRouteStops({
              routeId: payload.routeId,
              orderedStopIds: payload.orderedStopIds || payload.stopIds || payload.stops,
              adminUser
            });
            invalidateLiveCustomersCache();
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify(result));
          } catch (err) {
            res.writeHead(err.statusCode || 400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        // Admin: Move Single Stop in Route (up, down, top, bottom)
        if (payload.action === 'moveStopInRoute') {
          try {
            const adminSess = await resolveAdminSession(token);
            const adminUser = adminSess?.username || 'admin';
            const result = await routeService.moveStopInRoute({
              routeId: payload.routeId,
              stopId: payload.stopId,
              direction: payload.direction,
              adminUser
            });
            invalidateLiveCustomersCache();
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify(result));
          } catch (err) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        // Admin: Get Unassigned DCC Vehicles
        if (payload.action === 'getUnassignedDccVehicles') {
          try {
            const adminScope = await resolvePostApiAdminScope(centralAuth && centralAuth.adminSess);
            const result = await routeService.getUnassignedDccVehicles();
            const scopedVehicles = filterRecordsByAdminScope(adminScope, result?.vehicles || []);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({
              ...result,
              ...(Array.isArray(result?.vehicles) ? { vehicles: scopedVehicles, count: scopedVehicles.length } : {}),
              persistenceMode: isNeonConfigured() ? 'postgresql' : 'unavailable'
            }));
          } catch (err) {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        // Staff / Admin: Get Staff Route View
        if (payload.action === 'getStaffRouteView') {
          try {
            const staffSess = await resolveStaffSession(token);
            const adminSess = await resolveAdminSession(token);

            if (!staffSess && !adminSess) {
              res.writeHead(401, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Unauthorized: Session required' }));
            }

            const requestedStaff = payload.staffId || payload.staffCode || (staffSess ? (staffSess.staffCode || staffSess.staffId) : null);
            if (!requestedStaff) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Staff identifier is required' }));
            }

            // Security: Staff can only access their own route view
            if (staffSess && !adminSess) {
              const myCode = (staffSess.staffCode || '').toUpperCase();
              const myId = (staffSess.staffId || '').toUpperCase();
              const reqUpper = String(requestedStaff).toUpperCase();
              if (reqUpper !== myCode && reqUpper !== myId) {
                res.writeHead(403, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify({ success: false, error: 'Forbidden: You can only view your own assigned route.' }));
              }
            }

            const result = await routeService.getStaffRouteView(requestedStaff, payload.operationalDate);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify(result));
          } catch (err) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        // Staff / Admin: Get Staff Daily Route Worklist
        if (payload.action === 'getStaffRouteWorklist') {
          try {
            const staffSess = await resolveStaffSession(token);
            const adminSess = await resolveAdminSession(token);

            if (!staffSess && !adminSess) {
              res.writeHead(401, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Unauthorized: Session required' }));
            }

            const requestedStaff = payload.staffId || payload.staffCode || (staffSess ? (staffSess.staffCode || staffSess.staffId) : null);
            if (!requestedStaff) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Staff identifier is required' }));
            }

            // Security: Staff can only access their own route worklist
            if (staffSess && !adminSess) {
              const myCode = (staffSess.staffCode || '').toUpperCase();
              const myId = (staffSess.staffId || '').toUpperCase();
              const reqUpper = String(requestedStaff).toUpperCase();
              if (reqUpper !== myCode && reqUpper !== myId) {
                res.writeHead(403, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify({ success: false, error: 'Forbidden: You can only view your own assigned route worklist.' }));
              }
            }

            const result = await routeService.getStaffRouteWorklist(requestedStaff, payload.operationalDate);
            if (result && result.unauthorized) {
              res.writeHead(403, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify(result));
            }
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify(result));
          } catch (err) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        // Admin: Get Daily Route Reconciliation
        if (payload.action === 'getDailyRouteReconciliation') {
          try {
            const result = await routeService.getDailyRouteReconciliation(payload);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify(result));
          } catch (err) {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        // Admin: Get Designations List
        if (payload.action === 'getDesignationsList') {
          try {
            const designations = await adminService.getDesignationsList();
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, designations }));
          } catch (err) {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        // Admin: Save / Update Custom Designation
        if (payload.action === 'saveDesignation') {
          try {
            const desigData = payload.designationData || payload;
            const result = await adminService.saveDesignation(desigData, 'admin');
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify(result));
          } catch (err) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        // Admin: Delete Custom Designation
        if (payload.action === 'deleteDesignation') {
          try {
            const desigId = payload.id || payload.designationId;
            const result = await adminService.deleteDesignation(desigId, 'admin');
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify(result));
          } catch (err) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        // Admin: Get Staff Hierarchy Tree & Roster
        if (payload.action === 'getStaffHierarchy') {
          try {
            const result = await adminService.getStaffHierarchy();
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify(result));
          } catch (err) {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        // Staff: Start Special Job with 1 or max 2 Before Photos
        if (payload.action === 'startSpecialJob') {
          const staffSess = await resolveStaffSession(token);
          const adminSess = await resolveAdminSession(token);

          if (!staffSess && !adminSess) {
            res.writeHead(401, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Unauthorized: Staff session required' }));
          }

          const jobId = payload.jobId || payload.id;
          if (!jobId) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Job ID is required' }));
          }

          const existingJob = isNeonConfigured()
            ? await repos.serviceJobs.findById(jobId)
            : ((appState.serviceJobs || []).find((item) => String(item.id || item.job_id) === String(jobId)) || null);
          if (!existingJob) {
            res.writeHead(404, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Job not found' }));
          }
          if (staffSess && !adminSess && String(existingJob.assigned_staff_id || existingJob.staffId || '') !== String(staffSess.staffId || '')) {
            res.writeHead(403, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Forbidden: You are not assigned to this job' }));
          }
          if (adminSess) {
            const adminScope = await resolvePostApiAdminScope(adminSess);
            const permEval = orgScopeService.evaluatePermission(adminScope, 'ops.bookings.manage');
            if (!permEval.allowed) {
              res.writeHead(403, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, code: 'ROLE_PERMISSION_DENIED', error: permEval.reason || 'Forbidden' }));
            }
            if (isRecordOutsideAdminScope(adminScope, existingJob)) {
              res.writeHead(403, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, code: 'ORG_SCOPE_DENIED', error: 'Forbidden: Job is outside your assigned organizational scope' }));
            }
          }
          if (existingJob.status === 'in_progress' && payload.clientMutationId) {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({
              success: true,
              idempotent: true,
              job: existingJob,
              beforePhotos: existingJob.before_photos || [],
              startedAt: existingJob.started_at || payload.startedAtDevice || null,
              message: 'Job already started (idempotent replay)'
            }));
          }
          if (existingJob.status !== 'enrolled') {
            res.writeHead(409, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: `Job must be enrolled before starting (current status: '${existingJob.status}')` }));
          }

          // Upload before photos (up to 2) — fail closed on any supplied photo upload error
          let beforePhotoUrls = [];
          try {
            beforePhotoUrls = await uploadJobProofPhotoList(payload, payload.beforePhotoUrls, 2);
          } catch (uErr) {
            console.error('Before photo upload error:', uErr.message);
            const errStatus = uErr && uErr.statusCode === 400 ? 400 : 502;
            res.writeHead(errStatus, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Photo upload failed: ' + uErr.message }));
          }
          const startedAt = payload.startedAtDevice || new Date().toISOString();

          try {
            const startActor = (staffSess && (staffSess.staffCode || staffSess.name)) || (adminSess && adminSess.username) || 'staff';
            const startPunchLoc = await computePunchLocationMetrics(payload, {
              locationId: existingJob.location_id,
              customerId: existingJob.customer_id
            });
            const startedJob = isNeonConfigured()
              ? await repos.serviceJobs.startJob(jobId, {
                  beforePhotos: beforePhotoUrls,
                  startedAt,
                  gpsLat: startPunchLoc.gpsLat,
                  gpsLng: startPunchLoc.gpsLng,
                  gpsAccuracy: startPunchLoc.gpsAccuracy,
                  gpsDistanceMeters: startPunchLoc.gpsDistanceMeters,
                  gpsVerified: startPunchLoc.gpsVerified,
                  punchLocationStatus: startPunchLoc.punchStatus
                })
              : existingJob;

            if (!startedJob) {
              res.writeHead(409, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, error: 'Job could not be started (invalid state)' }));
            }

            if (appState.serviceJobs) {
              const j = appState.serviceJobs.find(x => x.id === jobId);
              if (j) {
                j.status = 'in_progress';
                j.started_at = startedAt;
                j.before_photos = beforePhotoUrls;
                saveLocalData(appState);
              }
            }

            if (isNeonConfigured() && repos.auditLogs && typeof repos.auditLogs.logChange === 'function') {
              await repos.auditLogs.logChange({
                entityType: 'service_job',
                entityId: jobId,
                action: 'JOB_STARTED',
                changedBy: startActor,
                afterState: { customerId: existingJob.customer_id, status: 'in_progress', beforePhotosCount: beforePhotoUrls.length }
              }).catch(() => null);
            }
            invalidateLiveCustomersCache();
            await broadcastAuthoritativeSpecialJobEvent('started', {
              jobId: jobId,
              status: 'in_progress',
              actor: startActor,
              isStaffAction: Boolean(staffSess)
            });
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({
              success: true,
              job: startedJob,
              beforePhotos: beforePhotoUrls,
              startedAt: startedAt,
              message: 'Job started successfully'
            }));
          } catch (err) {
            console.error('startSpecialJob error:', err.message);
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        // Staff: Upload completion proof before the explicit completion confirmation.
        if (payload.action === 'uploadSpecialJobProofPhotos') {
          const staffSess = await resolveStaffSession(token);
          const adminSess = await resolveAdminSession(token);
          if (!staffSess && !adminSess) {
            res.writeHead(401, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Unauthorized: Staff session required' }));
          }

          const jobId = payload.jobId || payload.id;
          if (!jobId) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Job ID is required' }));
          }

          const job = isNeonConfigured()
            ? await repos.serviceJobs.findById(jobId)
            : ((appState.serviceJobs || []).find((item) => String(item.id || item.job_id) === String(jobId)) || null);
          if (!job) {
            res.writeHead(404, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Job not found' }));
          }
          if (staffSess && !adminSess && String(job.assigned_staff_id || job.staffId || '') !== String(staffSess.staffId || '')) {
            res.writeHead(403, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Forbidden: You are not assigned to this job' }));
          }
          const jobStatus = String(job.status || job.job_status || '').toLowerCase();
          if (jobStatus !== 'in_progress') {
            res.writeHead(409, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Only an in-progress job can upload completion photos.' }));
          }

          const rawPhotos = Array.isArray(payload.photos) ? payload.photos : [];
          if (rawPhotos.length < 1 || rawPhotos.length > 2 || rawPhotos.some((photo) => !photo || (typeof photo !== 'string' && !photo.base64))) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Upload one or two completion photos.' }));
          }
          try {
            const afterPhotoUrls = [];
            for (const photo of rawPhotos) {
              if (typeof photo === 'string' && (photo.startsWith('http') || photo.startsWith('/uploads/'))) {
                afterPhotoUrls.push(photo);
              } else {
                const norm = typeof photo === 'string' ? { base64: photo } : photo;
                const url = await uploadToCloudinary(norm);
                if (!url) throw new Error('Photo storage did not return a URL.');
                afterPhotoUrls.push(url);
              }
            }
            const updatedJob = isNeonConfigured()
              ? await repos.serviceJobs.appendProofPhotos(jobId, { afterPhotos: afterPhotoUrls })
              : job;
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, job: updatedJob, afterPhotos: afterPhotoUrls, message: 'Completion photos uploaded; job is still in progress.' }));
          } catch (err) {
            console.error('Special job proof upload error:', err.message);
            const errStatus = err && err.statusCode === 400 ? 400 : 502;
            res.writeHead(errStatus, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message || 'Completion photo upload failed.' }));
          }
        }

        // Staff: Complete Special Job after proof upload and explicit staff confirmation
        if (payload.action === 'completeSpecialJob' || payload.action === 'completeServiceBooking') {
          const staffSess = await resolveStaffSession(token);
          const adminSess = await resolveAdminSession(token);

          if (!staffSess && !adminSess) {
            res.writeHead(401, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Unauthorized: Staff session required' }));
          }

          const jobId = payload.jobId || payload.id;
          if (!jobId) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Job ID is required' }));
          }

          const existingJob = isNeonConfigured()
            ? await repos.serviceJobs.findById(jobId)
            : ((appState.serviceJobs || []).find((item) => String(item.id || item.job_id) === String(jobId)) || null);
          if (!existingJob) {
            res.writeHead(404, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Job not found' }));
          }
          if (staffSess && !adminSess && String(existingJob.assigned_staff_id || existingJob.staffId || '') !== String(staffSess.staffId || '')) {
            res.writeHead(403, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Forbidden: You are not assigned to this job' }));
          }
          if (adminSess) {
            const adminScope = await resolvePostApiAdminScope(adminSess);
            const permEval = orgScopeService.evaluatePermission(adminScope, 'ops.bookings.manage');
            if (!permEval.allowed) {
              res.writeHead(403, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, code: 'ROLE_PERMISSION_DENIED', error: permEval.reason || 'Forbidden' }));
            }
            if (isRecordOutsideAdminScope(adminScope, existingJob)) {
              res.writeHead(403, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, code: 'ORG_SCOPE_DENIED', error: 'Forbidden: Job is outside your assigned organizational scope' }));
            }
          }
          const isAdminManual = Boolean(adminSess && (payload.adminManualOverride || payload.manualAdminEntry));
          const overrideReason = String(payload.overrideReason || payload.reason || '').trim();
          if (isAdminManual) {
            if (!overrideReason) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, code: 'OVERRIDE_REASON_REQUIRED', error: 'A mandatory reason is required for Admin manual job completion.' }));
            }
            if (['completed', 'verified', 'cancelled'].includes(existingJob.status)) {
              res.writeHead(409, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, code: 'JOB_ALREADY_COMPLETED', error: `Job is already in terminal status '${existingJob.status}'.` }));
            }
          } else if (existingJob.status !== 'in_progress') {
            res.writeHead(409, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: `Only an in-progress job can be completed (current status: '${existingJob.status}')` }));
          }

          // Upload after photos (up to 2) — fail closed on any photo upload error so job never completes without proof
          let afterPhotoUrls = [];
          try {
            afterPhotoUrls = await uploadJobProofPhotoList(payload, payload.afterPhotoUrls, 2);
          } catch (uErr) {
            console.error('After photo upload error:', uErr.message);
            const errStatus = uErr && uErr.statusCode === 400 ? 400 : 502;
            res.writeHead(errStatus, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Photo upload failed: ' + uErr.message }));
          }
          if (afterPhotoUrls.length === 0 && Array.isArray(existingJob.after_photos) && existingJob.after_photos.length > 0) {
            afterPhotoUrls = existingJob.after_photos.slice(0, 2);
          }
          if (afterPhotoUrls.length === 0 && !isAdminManual) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'At least one after-photo is required to complete the job.' }));
          }

          const completedAt = payload.completedAt || payload.completedAtDevice || new Date().toISOString();
          const rawNotes = (payload.notes || payload.completionNotes || '').trim();
          const notes = isAdminManual
            ? `[ADMIN OVERRIDE: ${overrideReason}]${payload.customerConfirmed ? ' [Customer Confirmed]' : ''}${rawNotes ? ' ' + rawNotes : ''}`
            : rawNotes;
          const manualStaffId = isAdminManual ? (payload.staffId || payload.assignedStaffId || null) : null;

          try {
            const actor = (staffSess && (staffSess.staffCode || staffSess.name)) || (adminSess && adminSess.username) || 'staff';
            let resolvedManualStaffUuid = null;
            if (isAdminManual && manualStaffId && isNeonConfigured()) {
              const sRec = /^[0-9a-f]{8}-[0-9a-f]{4}/i.test(String(manualStaffId))
                ? await repos.staff.findById(manualStaffId)
                : await repos.staff.findByStaffCode(manualStaffId);
              if (!sRec) {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify({ success: false, error: 'Selected staff member was not found.' }));
              }
              const stfActive = sRec.is_active !== undefined ? Boolean(sRec.is_active) : String(sRec.status || '').toLowerCase() === 'active';
              if (!stfActive) {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify({ success: false, error: `Cannot assign inactive staff member '${sRec.name || manualStaffId}'.` }));
              }
              const elig = staffCapabilityService.evaluateStaffEligibility({
                staff: sRec,
                serviceCategoryId: existingJob.service_category || existingJob.service_category_id || 'car_wash'
              });
              if (!elig.eligible) {
                res.writeHead(403, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify({ success: false, error: elig.message || elig.reasons?.join('; ') || 'Selected staff lacks capability for this service.' }));
              }
              resolvedManualStaffUuid = sRec.id;
            }
            const rawSetting = isNeonConfigured() ? await repos.settings.get('auto_verify_hours') : 24;
            const autoVerifyHours = Number((rawSetting && typeof rawSetting === 'object') ? (rawSetting.value ?? rawSetting.hours ?? 24) : (rawSetting ?? 24)) || 24;
            const completePunchLoc = await computePunchLocationMetrics(payload, {
              locationId: existingJob.location_id,
              customerId: existingJob.customer_id
            });
            let hydratedJob = null;
            if (isNeonConfigured()) {
              hydratedJob = await db.withTransaction(async (client) => {
                const lockedJob = await repos.serviceJobs.findByIdForUpdate(jobId, client);
                if (!lockedJob) {
                  const notFoundErr = new Error('Job not found');
                  notFoundErr.statusCode = 404;
                  throw notFoundErr;
                }
                if (isAdminManual) {
                  if (['completed', 'verified', 'cancelled'].includes(lockedJob.status)) {
                    const stateErr = new Error(`Job is already in terminal status '${lockedJob.status}'.`);
                    stateErr.statusCode = 409;
                    throw stateErr;
                  }
                } else if (lockedJob.status !== 'in_progress') {
                  const stateErr = new Error(`Only an in-progress job can be completed (current status: '${lockedJob.status}')`);
                  stateErr.statusCode = 409;
                  throw stateErr;
                }

                const completedRow = await repos.serviceJobs.completeJob(jobId, {
                  afterPhotos: afterPhotoUrls,
                  completedAt,
                  notes: notes || null,
                  autoVerifyHours,
                  allowAdminOverride: isAdminManual,
                  assignedStaffId: resolvedManualStaffUuid,
                  gpsLat: completePunchLoc.gpsLat,
                  gpsLng: completePunchLoc.gpsLng,
                  gpsAccuracy: completePunchLoc.gpsAccuracy,
                  gpsDistanceMeters: completePunchLoc.gpsDistanceMeters,
                  gpsVerified: completePunchLoc.gpsVerified,
                  punchLocationStatus: completePunchLoc.punchStatus
                }, client);
                if (!completedRow) {
                  const stateErr = new Error('Job could not be completed (invalid state)');
                  stateErr.statusCode = 409;
                  throw stateErr;
                }

                if (lockedJob.booking_id && repos.bookingConsumables && typeof repos.bookingConsumables.consumeReservedCredit === 'function') {
                  await repos.bookingConsumables.consumeReservedCredit(lockedJob.booking_id, lockedJob.service_id, completedAt, client);
                }
                if (lockedJob.booking_id) {
                  const entRepo = getCanonicalEntitlementsRepo();
                  if (entRepo) {
                    await entRepo.syncBookingEntitlementEvent({
                      bookingId: lockedJob.booking_id,
                      serviceId: lockedJob.service_id || null,
                      eventType: 'consume',
                      quantity: 1,
                      workOccurrenceId: jobId,
                      idempotencyKey: `consume:job:${jobId}`,
                      actor,
                      reason: isAdminManual ? `Manual completion override (${overrideReason})` : 'Special job completed',
                      client
                    });
                  }
                }

                const freshJob = (await repos.serviceJobs.findById(jobId, client)) || completedRow;
                if (repos.auditLogs && typeof repos.auditLogs.logChange === 'function') {
                  await repos.auditLogs.logChange({
                    entityType: 'service_job',
                    entityId: jobId,
                    action: isAdminManual ? 'JOB_MANUAL_OVERRIDE_COMPLETED' : 'JOB_COMPLETED',
                    changedBy: actor,
                    beforeState: { status: lockedJob.status, assignedStaffId: lockedJob.assigned_staff_id || null },
                    afterState: {
                      customerId: lockedJob.customer_id,
                      status: 'completed',
                      staffId: resolvedManualStaffUuid || lockedJob.assigned_staff_id || null,
                      actualPerformerStaffId: resolvedManualStaffUuid || lockedJob.assigned_staff_id || null,
                      overrideActor: isAdminManual ? actor : null,
                      overrideReason: isAdminManual ? overrideReason : null,
                      isManualOverride: isAdminManual,
                      customerConfirmed: Boolean(payload.customerConfirmed),
                      afterPhotosCount: afterPhotoUrls.length,
                      notes: notes || null
                    }
                  }, client);
                }
                return freshJob;
              });
            } else {
              const localJob = (appState.serviceJobs || []).find((item) => String(item.id || item.job_id) === String(jobId));
              if (!localJob) {
                res.writeHead(409, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify({ success: false, error: 'Job could not be completed (invalid state)' }));
              }
              localJob.status = 'completed';
              localJob.completed_at = completedAt;
              localJob.after_photos = afterPhotoUrls;
              localJob.completion_notes = notes || null;
              if (resolvedManualStaffUuid || manualStaffId) {
                localJob.assigned_staff_id = resolvedManualStaffUuid || manualStaffId;
              }
              localJob.auto_verify_at = new Date(new Date(completedAt).getTime() + autoVerifyHours * 60 * 60 * 1000).toISOString();
              saveLocalData(appState);
              hydratedJob = localJob;
            }

            const enrichedUpdatedJob = enrichJobForApi(hydratedJob);
            invalidateLiveCustomersCache();
            await broadcastAuthoritativeSpecialJobEvent('completed', {
              jobId: jobId,
              status: 'completed',
              clientMutationId: payload.clientMutationId,
              actor,
              isStaffAction: Boolean(staffSess)
            });
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({
              success: true,
              job: enrichedUpdatedJob,
              afterPhotos: afterPhotoUrls,
              completedAt: completedAt,
              message: isAdminManual ? 'Service job manually completed with override audit.' : 'Job completed successfully'
            }));
          } catch (err) {
            console.error('completeSpecialJob error:', err.message);
            const status = err && err.statusCode ? err.statusCode : 400;
            res.writeHead(status, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        // Admin: Reopen completed/verified special job with mandatory audit reason & credit restoration
        if (payload.action === 'reopenSpecialJob') {
          const adminSess = centralAuth.adminSess || await resolveAdminSession(token);
          if (!adminSess) {
            res.writeHead(401, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Unauthorized: Admin session required' }));
          }
          const jobId = payload.jobId || payload.id;
          const reopenReason = String(payload.reason || '').trim();
          if (!jobId || !reopenReason) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, code: 'OVERRIDE_REASON_REQUIRED', error: 'jobId and mandatory reopen reason are required.' }));
          }
          try {
            const adminScope = await resolvePostApiAdminScope(adminSess);
            const actor = getAdminActor();
            const updated = await db.withTransaction(async (client) => {
              const lockedJob = await repos.serviceJobs.findByIdForUpdate(jobId, client);
              if (!lockedJob) {
                const err = new Error('Job not found');
                err.statusCode = 404;
                throw err;
              }
              if (isRecordOutsideAdminScope(adminScope, lockedJob)) {
                const err = new Error('Forbidden: Job is outside your assigned organizational scope');
                err.statusCode = 403;
                throw err;
              }
              if (!['completed', 'verified'].includes(lockedJob.status)) {
                const err = new Error(`Only completed or verified jobs can be reopened (current: '${lockedJob.status}').`);
                err.statusCode = 409;
                throw err;
              }
              const updRes = await client.query(
                `UPDATE public.service_jobs
                 SET status = 'scheduled',
                     completed_at = NULL,
                     verified_at = NULL,
                     verified_by = NULL,
                     auto_verify_at = NULL,
                     notes = COALESCE(NULLIF($2, ''), notes),
                     updated_at = CURRENT_TIMESTAMP
                 WHERE id = $1
                 RETURNING *`,
                [jobId, `[REOPENED by ${actor}: ${reopenReason}]`]
              );
              if (lockedJob.booking_id && repos.bookingConsumables && typeof repos.bookingConsumables.restoreConsumedToReservedCredit === 'function') {
                await repos.bookingConsumables.restoreConsumedToReservedCredit(lockedJob.booking_id, lockedJob.service_id, client);
              }
              if (lockedJob.booking_id) {
                const entRepo = getCanonicalEntitlementsRepo();
                if (entRepo) {
                  const revEpoch = lockedJob.updated_at ? new Date(lockedJob.updated_at).getTime() : Date.now();
                  await entRepo.syncBookingEntitlementEvent({
                    bookingId: lockedJob.booking_id,
                    serviceId: lockedJob.service_id || null,
                    eventType: 'reverse',
                    quantity: 1,
                    workOccurrenceId: jobId,
                    idempotencyKey: `reopen:job:${jobId}:${revEpoch}`,
                    actor,
                    reason: reopenReason,
                    reverseToReserved: true,
                    client
                  });
                }
              }
              if (repos.auditLogs && typeof repos.auditLogs.logChange === 'function') {
                await repos.auditLogs.logChange({
                  entityType: 'service_job',
                  entityId: jobId,
                  action: 'JOB_REOPENED',
                  changedBy: actor,
                  beforeState: { status: lockedJob.status, completedAt: lockedJob.completed_at, verifiedAt: lockedJob.verified_at },
                  afterState: { status: 'scheduled', reason: reopenReason, overrideActor: actor }
                }, client);
              }
              return (await repos.serviceJobs.findById(jobId, client)) || updRes.rows[0];
            });
            const enrichedReopened = enrichJobForApi(updated);
            invalidateLiveCustomersCache();
            await broadcastAuthoritativeSpecialJobEvent('reopened', { jobId, status: 'scheduled', actor });
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, job: enrichedReopened, message: 'Service job reopened and audited.' }));
          } catch (err) {
            res.writeHead(err?.statusCode || 500, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        // Admin: Cancel / Soft-Delete Special Job
        if (payload.action === 'deleteSpecialJob') {
          const adminSess = await resolveAdminSession(token);
          if (!adminSess) {
            res.writeHead(401, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({
              success: false,
              error: 'Unauthorized: Admin privileges required',
              unauthorized: true
            }));
          }

          const jobId = payload.jobId || payload.id;
          try {
            if (isNeonConfigured()) {
              await db.withTransaction(async (client) => {
                const existingJob = await repos.serviceJobs.findByIdForUpdate(jobId, client);
                if (!existingJob) {
                  throw Object.assign(new Error(`Job '${jobId}' not found.`), { statusCode: 404 });
                }
                if (existingJob.status === 'completed' || existingJob.status === 'in_progress' || existingJob.status === 'verified') {
                  throw Object.assign(new Error(`Cannot delete job in status '${existingJob.status}'.`), { statusCode: 400 });
                }
                await repos.serviceJobs.cancelJob(jobId, { notes: payload.reason || 'Deleted by admin' }, client);
                if (existingJob.booking_id) {
                  await repos.bookings.restoreRemainingCount(existingJob.booking_id, 1, client);
                }
              });
              invalidateLiveCustomersCache();
              broadcastAdminRealtimeEvent('SPECIAL_JOB_CHANGED', { action: 'deleted', jobId: jobId });
              res.writeHead(200, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: true, message: 'Job cancelled successfully' }));
            }
            if (appState.serviceJobs) {
              const j = appState.serviceJobs.find(x => x.id === jobId);
              if (j && (j.status === 'completed' || j.status === 'in_progress')) {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify({ success: false, error: `Cannot delete job in status '${j.status}'.` }));
              }
              appState.serviceJobs = appState.serviceJobs.filter(x => x.id !== jobId);
              saveLocalData(appState);
            }
            broadcastAdminRealtimeEvent('SPECIAL_JOB_CHANGED', { action: 'deleted', jobId: jobId });
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, message: 'Job cancelled' }));
          } catch (err) {
            console.error('deleteSpecialJob error:', err.message);
            res.writeHead(err.statusCode || 500, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        // Staff or Admin: Cancel Special Job with Reason and Remarks
        if (payload.action === 'cancelSpecialJob' || payload.action === 'cancelBooking') {
          const staffSess = await resolveStaffSession(token);
          const adminSess = await resolveAdminSession(token);

          if (!staffSess && !adminSess) {
            res.writeHead(401, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Unauthorized: Staff or Admin session required' }));
          }

          const jobId = payload.jobId || payload.id;
          if (!jobId) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Job ID is required' }));
          }

          const existingJob = isNeonConfigured()
            ? await repos.serviceJobs.findById(jobId)
            : ((appState.serviceJobs || []).find((item) => String(item.id || item.job_id) === String(jobId)) || null);
          if (!existingJob) {
            res.writeHead(404, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Job not found' }));
          }
          if (staffSess && !adminSess && String(existingJob.assigned_staff_id || existingJob.staffId || '') !== String(staffSess.staffId || '')) {
            res.writeHead(403, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Forbidden: You are not assigned to this job' }));
          }
          if (adminSess) {
            const adminScope = await resolvePostApiAdminScope(adminSess);
            const permEval = orgScopeService.evaluatePermission(adminScope, 'ops.bookings.manage');
            if (!permEval.allowed) {
              res.writeHead(403, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, code: 'ROLE_PERMISSION_DENIED', error: permEval.reason || 'Forbidden' }));
            }
            if (isRecordOutsideAdminScope(adminScope, existingJob)) {
              res.writeHead(403, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: false, code: 'ORG_SCOPE_DENIED', error: 'Forbidden: Job is outside your assigned organizational scope' }));
            }
          }

          const reason = (payload.reason || payload.cancellationReason || '').trim();
          if (!reason) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Cancellation reason is required' }));
          }

          if (['verified', 'cancelled'].includes(existingJob.status)) {
            res.writeHead(409, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: `Cannot cancel job in status '${existingJob.status}'` }));
          }

            const remarks = (payload.remarks || payload.cancellationRemarks || '').trim();
            const settlementMode = String(payload.settlementMode || '').trim().toLowerCase();
            const settledAmount = payload.settledAmount !== undefined && payload.settledAmount !== null && payload.settledAmount !== ''
              ? Number(payload.settledAmount)
              : null;
            const cancelledAt = payload.cancelledAt || new Date().toISOString();
            const cancelledBy = (staffSess && (staffSess.staffCode || staffSess.name || staffSess.staffId)) || (adminSess && (adminSess.username || adminSess.id || 'admin')) || 'staff';

            try {
              const settlementSuffix = settlementMode === 'payment_denied'
                ? ` [PAYMENT DENIED${Number.isFinite(settledAmount) ? `: ₹${settledAmount}` : ''}]`
                : '';
              const combinedNote = (remarks ? `${reason} (${remarks})` : reason) + settlementSuffix;
              let cancelledJob = existingJob;
              if (isNeonConfigured()) {
                cancelledJob = await db.withTransaction(async (client) => {
                  const jobRow = await repos.serviceJobs.cancelJob(jobId, { notes: combinedNote }, client);
                  if (!jobRow) {
                    throw Object.assign(new Error(`Cannot cancel job in status '${existingJob.status}'`), { statusCode: 409 });
                  }
                  if (existingJob.booking_id) {
                    await repos.bookings.restoreRemainingCount(existingJob.booking_id, 1, client);
                    if (repos.bookingConsumables && typeof repos.bookingConsumables.releaseReservedCredit === 'function') {
                      await repos.bookingConsumables.releaseReservedCredit(existingJob.booking_id, existingJob.service_id, client);
                    }
                    const entRepo = getCanonicalEntitlementsRepo();
                    if (entRepo) {
                      await entRepo.syncBookingEntitlementEvent({
                        bookingId: existingJob.booking_id,
                        serviceId: existingJob.service_id || null,
                        eventType: 'release',
                        quantity: 1,
                        workOccurrenceId: jobId,
                        idempotencyKey: `release:cancel:job:${jobId}`,
                        actor: cancelledBy,
                        reason,
                        client
                      });
                    }
                  }
                  if (settlementMode === 'payment_denied' && existingJob.customer_id) {
                    const istToday = new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
                    const amtTxt = Number.isFinite(settledAmount) ? `₹${settledAmount}` : 'unpaid';
                    const denyTag = `[PAYMENT DENIED: ${amtTxt} on ${istToday} - ${reason}]`;
                    await client.query(
                      `UPDATE public.customers
                       SET notes = CASE
                         WHEN notes IS NULL OR BTRIM(notes) = '' THEN $2
                         WHEN POSITION($2 IN notes) > 0 THEN notes
                         ELSE notes || E'\n' || $2
                       END,
                       updated_at = CURRENT_TIMESTAMP
                       WHERE id = $1`,
                      [existingJob.customer_id, denyTag]
                    );
                  }
                  return jobRow;
                });
              }

            // Audit logging
            if (repos.auditLogs && repos.auditLogs.logChange) {
              try {
                await repos.auditLogs.logChange({
                  user: cancelledBy,
                  entityType: 'service_jobs',
                  entityId: jobId,
                  action: 'CANCEL',
                  oldValues: { status: 'prior' },
                  newValues: { status: 'cancelled', cancellation_reason: reason, cancellation_remarks: remarks }
                });
              } catch (aErr) {
                console.warn('Audit log write error:', aErr.message);
              }
            }

            // Sync appState if local
            if (appState.serviceJobs) {
              const j = appState.serviceJobs.find(x => x.id === jobId);
              if (j) {
                j.status = 'cancelled';
                j.cancellation_reason = reason;
                j.cancellation_remarks = remarks;
                j.cancelled_at = cancelledAt;
                j.cancelled_by = cancelledBy;
                saveLocalData(appState);
              }
            }

            invalidateLiveCustomersCache();
            await broadcastAuthoritativeSpecialJobEvent('cancelled', {
              jobId: jobId,
              status: 'cancelled',
              reason,
              actor: cancelledBy,
              isStaffAction: Boolean(staffSess)
            });
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({
              success: true,
              jobId: jobId,
              status: 'cancelled',
              cancellationReason: reason,
              cancellationRemarks: remarks,
              cancelledAt: cancelledAt,
              job: cancelledJob,
              message: 'Job cancelled successfully'
            }));
          } catch (err) {
            console.error('cancelSpecialJob error:', err.message);
            res.writeHead(err.statusCode || 400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: err.message }));
          }
        }

        res.writeHead(400, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: false, error: 'Unknown or unsupported action: ' + (payload.action || '') }));
      } catch (parseErr) {
        if (!res.headersSent && !res.writableEnded && !res.destroyed) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Invalid JSON payload: ' + parseErr.message }));
        }
      }
    });
    return;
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
    const handledV1 = await handleApiV1Request(req, res, parsedUrl, {
      resolveAuthContext: async (request) => {
        const isReadOnly = request.method === 'GET' || request.method === 'HEAD' || request.method === 'OPTIONS';
        const isStaffSelfRoute = pathname.startsWith('/api/v1/workforce/me');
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
          scope,
          usedCookieAuth: auth.transport === 'cookie'
        };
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
      function scheduleDCCGeneration() {
        const ms = msUntilISTTime(5, 0);
        setTimeout(async () => {
          try {
            await jobRunnerService.runTrackedJob('dcc_daily_generation', async () => {
              const todayIst = repos.routes.getTodayIstDate();
              const expired = await repos.bookings.expireEndedBookings(todayIst);
              const entExpiry = await dccEntitlementService.expireElapsedDccEntitlements({
                asOfIst: todayIst,
                actor: 'system_scheduler',
              });
              const reconciled = await bookingService.reconcileInactiveDccOperationalState();
              const generated = await repos.dccDailyJobs.generateForDate(todayIst);
              console.log(`[Scheduler] DCC 05:00 IST cycle (expired=${expired.length}, entExpired=${entExpiry.expiredAccounts.length}, entExhausted=${entExpiry.exhaustedAccounts.length}, reconciledStops=${reconciled.removedStops}, purgedJobs=${reconciled.purgedDailyJobs}, generated=${generated.length})`);
              return { recordsProcessed: generated.length };
            });
          } catch (e) { console.error('[Scheduler] DCC generation error:', e.message); }
          scheduleDCCGeneration();
        }, ms);
        console.log('[Scheduler] DCC job generation in ' + Math.round(ms/60000) + 'min');
      }
      async function catchUpDCCGeneration() {
        try {
          await jobRunnerService.runTrackedJob('dcc_startup_catchup', async () => {
            const todayIst = repos.routes.getTodayIstDate();
            const expired = await repos.bookings.expireEndedBookings(todayIst);
            const entExpiry = await dccEntitlementService.expireElapsedDccEntitlements({
              asOfIst: todayIst,
              actor: 'system_scheduler',
            });
            const reconciled = await bookingService.reconcileInactiveDccOperationalState();
            const generated = await repos.dccDailyJobs.generateForDate(todayIst);
            console.log(`[Scheduler] DCC startup catch-up complete (expired=${expired.length}, entExpired=${entExpiry.expiredAccounts.length}, entExhausted=${entExpiry.exhaustedAccounts.length}, reconciledStops=${reconciled.removedStops}, purgedJobs=${reconciled.purgedDailyJobs}, generated=${generated.length})`);
            return { recordsProcessed: generated.length };
          });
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
  getAppState: () => appState,
  setAppState: (st) => { appState = st; },
  setDataFile: (df) => { DATA_FILE = df; },
  saveLocalData,
  loadLocalData,
  adminSecurityService,
  broadcastAdminRealtimeEvent,
  broadcastAuthoritativeDailyCleanEvent,
  broadcastAuthoritativeSpecialJobEvent,
  runDccMissedSweep,
  runAutoVerifyExpiredJobs
};


