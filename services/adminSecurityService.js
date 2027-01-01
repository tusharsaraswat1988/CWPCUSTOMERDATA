/**
 * =========================================================================
 * CWP ADMIN V2 - BASIC SECURITY SERVICE (CWP-SECURITY-BASIC-01)
 * =========================================================================
 * Provides:
 * - Multi-dimensional server-side login rate limiting & concurrency guard
 * - First-party adaptive arithmetic CAPTCHA (single-use, bound, rate-limited)
 * - Cookie-based Trusted Device recognition (HttpOnly, hashed in DB)
 * - Idle & absolute session timeout enforcement
 * - Sanitized security event logging (no secrets, no tokens, no DB IDs in UI)
 * =========================================================================
 */

const crypto = require('crypto');
const repos = require('../db/repositories/index');
const proxyTrustService = require('./proxyTrustService');

// -------------------------------------------------------------------------
// Validated Policy Configuration
// -------------------------------------------------------------------------
function parseClampedInt(val, def, min, max) {
  const n = parseInt(val, 10);
  if (Number.isNaN(n)) return def;
  return Math.min(Math.max(n, min), max);
}

const IDLE_MINUTES = parseClampedInt(process.env.ADMIN_SESSION_IDLE_MINUTES, 15, 5, 240);
const IDLE_WARNING_MINUTES = parseClampedInt(process.env.ADMIN_SESSION_IDLE_WARNING_MINUTES, 2, 1, 15);
const MAX_HOURS = parseClampedInt(process.env.ADMIN_SESSION_MAX_HOURS, 12, 1, 24);
const MAX_ACTIVE_SESSIONS = parseClampedInt(process.env.ADMIN_MAX_ACTIVE_SESSIONS, 3, 1, 10);
const AUDIT_RETENTION_DAYS = parseClampedInt(process.env.ADMIN_AUDIT_RETENTION_DAYS, 365, 30, 1825);

const ADMIN_IDLE_TIMEOUT_MS = IDLE_MINUTES * 60 * 1000; // Default 15 minutes
const ADMIN_IDLE_WARNING_MS = IDLE_WARNING_MINUTES * 60 * 1000; // Default 2 minutes before expiry
const ADMIN_ABSOLUTE_TTL_MS = MAX_HOURS * 60 * 60 * 1000; // Default 12 hours
const TRUSTED_DEVICE_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const CAPTCHA_TTL_MS = 3 * 60 * 1000; // 3 minutes

const IP_ACCT_MAX_FAILS = 5;
const IP_ACCT_COOLDOWN_MS = 5 * 60 * 1000; // 5 minutes
const IP_MAX_FAILS = 10;
const IP_COOLDOWN_MS = 5 * 60 * 1000;
const ACCT_SOFT_CAPTCHA_THRESHOLD = 4;
const CAPTCHA_TRIGGER_THRESHOLD = 2;
const ENDPOINT_VOL_WINDOW_MS = 60 * 1000;
const ENDPOINT_VOL_MAX = 30;
const CAPTCHA_GEN_WINDOW_MS = 5 * 60 * 1000;
const CAPTCHA_GEN_MAX = 15;

const COOKIE_SESSION = 'cwp_adm_sess';
const COOKIE_DEVICE = 'cwp_adm_dev';
const COOKIE_CSRF = 'cwp_csrf';

// Stable multi-instance HMAC key derived from configured secret material.
// Falls back to ephemeral CSPRNG only when zero env secrets exist (isolated unit tests).
function resolveRefHmacKey() {
  const seed = String(
    process.env.ADMIN_SECURITY_HMAC_SECRET ||
    process.env.AUTH_SECRET ||
    process.env.SESSION_SECRET ||
    process.env.ADMIN_MFA_ENCRYPTION_KEY ||
    process.env.DATABASE_URL_UNPOOLED ||
    process.env.ADMIN_PASSWORD ||
    ''
  ).trim();
  if (!seed) return crypto.randomBytes(32);
  return Buffer.from(
    crypto.hkdfSync(
      'sha256',
      Buffer.from(seed, 'utf8'),
      Buffer.from('cwp-admin-security-shield-v1', 'utf8'),
      Buffer.from('opaque-ui-ref-v1', 'utf8'),
      32
    )
  );
}
const REF_HMAC_KEY = resolveRefHmacKey();

function makeOpaqueRef(prefix, rawId) {
  const sig = crypto.createHmac('sha256', REF_HMAC_KEY).update(String(rawId)).digest('hex').slice(0, 16);
  return `${prefix}_${sig}`;
}

function hashToken(token) {
  if (!token) return '';
  return crypto.createHash('sha256').update(String(token).trim()).digest('hex');
}

// -------------------------------------------------------------------------
// Cookie & Request Helpers
// -------------------------------------------------------------------------
function parseCookies(req) {
  const out = {};
  const header = req && req.headers && req.headers.cookie;
  if (!header || typeof header !== 'string') return out;
  const parts = header.split(';');
  for (const part of parts) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(val);
    } catch (e) {
      out[key] = val;
    }
  }
  return out;
}

function isHttpsRequest(req) {
  return proxyTrustService.isHttpsRequest(req);
}

function buildCookieHeader(name, value, opts = {}) {
  const parts = [`${name}=${encodeURIComponent(value || '')}`];
  parts.push(`Path=${opts.path || '/'}`);
  if (opts.maxAge !== undefined) {
    parts.push(`Max-Age=${Math.max(0, Math.floor(opts.maxAge))}`);
  }
  if (opts.expires) {
    parts.push(`Expires=${new Date(opts.expires).toUTCString()}`);
  }
  if (opts.httpOnly !== false) {
    parts.push('HttpOnly');
  }
  parts.push(`SameSite=${opts.sameSite || 'Lax'}`);
  if (opts.secure) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

function appendSetCookie(res, cookieStr) {
  if (!res || !cookieStr) return;
  const existing = res.getHeader('Set-Cookie');
  if (!existing) {
    res.setHeader('Set-Cookie', [cookieStr]);
  } else if (Array.isArray(existing)) {
    res.setHeader('Set-Cookie', [...existing, cookieStr]);
  } else {
    res.setHeader('Set-Cookie', [existing, cookieStr]);
  }
}

function parseUserAgent(ua) {
  const s = String(ua || '').trim();
  let browser = 'Unknown Browser';
  if (/Edg\//i.test(s)) browser = 'Edge';
  else if (/OPR\/|Opera/i.test(s)) browser = 'Opera';
  else if (/Chrome\//i.test(s) && !/Chromium/i.test(s)) browser = 'Chrome';
  else if (/Firefox\//i.test(s)) browser = 'Firefox';
  else if (/Safari\//i.test(s) && !/Chrome/i.test(s)) browser = 'Safari';
  else if (/Node|curl|Postman/i.test(s)) browser = 'API Client';

  let os = 'Unknown OS';
  if (/Windows NT/i.test(s)) os = 'Windows';
  else if (/Android/i.test(s)) os = 'Android';
  else if (/iPhone|iPad|iPod/i.test(s)) os = 'iOS';
  else if (/Mac OS X|Macintosh/i.test(s)) os = 'macOS';
  else if (/Linux/i.test(s)) os = 'Linux';

  const deviceLabel = `${browser} on ${os}`;
  return { browser, os, deviceLabel };
}

function maskIp(ip) {
  return proxyTrustService.maskIp(ip);
}

// -------------------------------------------------------------------------
// Multi-Dimensional Rate Limiter & Concurrency Guard
// -------------------------------------------------------------------------
const ipAcctFailures = new Map(); // `${ip}:${user}` -> { count, firstFailAt, lockedUntil, recentlyLocked }
const ipFailures = new Map();     // `${ip}` -> { count, firstFailAt, lockedUntil }
const acctFailures = new Map();   // `${user}` -> { count, firstFailAt }
const endpointVolume = new Map(); // `${ip}` -> { count, windowStart }
const inFlightLogins = new Map(); // `${ip}:${user}` -> number

function pruneMapIfNeeded(map, maxEntries = 5000) {
  if (map.size <= maxEntries) return;
  const now = Date.now();
  for (const [k, v] of map.entries()) {
    if ((v.expiresAt && v.expiresAt < now) || (v.lockedUntil && v.lockedUntil < now - 600000)) {
      map.delete(k);
    }
  }
}

function checkRateLimitBucket(map, key, maxFails, cooldownMs) {
  const now = Date.now();
  const rec = map.get(key);
  if (!rec) return { locked: false, count: 0, recentlyLocked: false };
  if (rec.lockedUntil && now < rec.lockedUntil) {
    return {
      locked: true,
      remainingSec: Math.ceil((rec.lockedUntil - now) / 1000),
      count: rec.count,
      recentlyLocked: true
    };
  }
  if (rec.lockedUntil && now >= rec.lockedUntil) {
    // Cooldown expired: allow retry, but flag recentlyLocked so CAPTCHA is required
    rec.lockedUntil = 0;
    rec.count = Math.max(CAPTCHA_TRIGGER_THRESHOLD, Math.floor(maxFails / 2));
    rec.recentlyLocked = true;
    map.set(key, rec);
  }
  if (now - rec.firstFailAt > cooldownMs * 2) {
    map.delete(key);
    return { locked: false, count: 0, recentlyLocked: false };
  }
  return { locked: false, count: rec.count, recentlyLocked: !!rec.recentlyLocked };
}

function checkAdminLoginRateLimit({ clientIp = 'unknown', username = 'admin', hasTrustedDevice = false } = {}) {
  const ip = String(clientIp || 'unknown').trim();
  const user = String(username || 'admin').trim().toLowerCase();
  const ipAcctKey = `${ip}:${user}`;
  const now = Date.now();

  // 1. Endpoint request volume per IP
  const vol = endpointVolume.get(ip) || { count: 0, windowStart: now };
  if (now - vol.windowStart > ENDPOINT_VOL_WINDOW_MS) {
    vol.count = 1;
    vol.windowStart = now;
  } else {
    vol.count++;
  }
  endpointVolume.set(ip, vol);
  if (vol.count > ENDPOINT_VOL_MAX) {
    const retrySec = Math.max(10, Math.ceil((vol.windowStart + ENDPOINT_VOL_WINDOW_MS - now) / 1000));
    return {
      allowed: false,
      remainingSec: retrySec,
      captchaRequired: true,
      reason: 'volume_limit',
      error: `Too many requests. Please wait ${retrySec} seconds before trying again.`
    };
  }

  // 2. IP + Account combination check
  const ipAcctStatus = checkRateLimitBucket(ipAcctFailures, ipAcctKey, IP_ACCT_MAX_FAILS, IP_ACCT_COOLDOWN_MS);
  if (ipAcctStatus.locked) {
    return {
      allowed: false,
      remainingSec: ipAcctStatus.remainingSec,
      captchaRequired: true,
      reason: 'ip_account_lockout',
      error: `Too many failed login attempts. Please try again in ${Math.ceil(ipAcctStatus.remainingSec / 60)} minute(s).`
    };
  }

  // 3. IP-level check
  const ipStatus = checkRateLimitBucket(ipFailures, ip, IP_MAX_FAILS, IP_COOLDOWN_MS);
  if (ipStatus.locked) {
    return {
      allowed: false,
      remainingSec: ipStatus.remainingSec,
      captchaRequired: true,
      reason: 'ip_lockout',
      error: `Too many failed login attempts from this network. Please try again in ${Math.ceil(ipStatus.remainingSec / 60)} minute(s).`
    };
  }

  // 4. Concurrency guard (prevents parallel burst from bypassing 5-attempt limit)
  const activeCount = inFlightLogins.get(ipAcctKey) || 0;
  if (activeCount >= 2 || (ipAcctStatus.count + activeCount >= IP_ACCT_MAX_FAILS && activeCount > 0)) {
    return {
      allowed: false,
      remainingSec: 5,
      captchaRequired: ipAcctStatus.count >= CAPTCHA_TRIGGER_THRESHOLD,
      reason: 'concurrent_limit',
      error: 'Another login attempt is currently in progress. Please wait a moment.'
    };
  }

  // 5. Account-level soft risk (never locks out other IPs indefinitely; escalates to CAPTCHA)
  const acctRec = acctFailures.get(user);
  const acctCount = (acctRec && (now - acctRec.firstFailAt <= IP_ACCT_COOLDOWN_MS * 2)) ? acctRec.count : 0;

  // Determine adaptive CAPTCHA requirement
  const captchaRequired =
    ipAcctStatus.count >= CAPTCHA_TRIGGER_THRESHOLD ||
    ipAcctStatus.recentlyLocked ||
    ipStatus.count >= 4 ||
    vol.count >= 12 ||
    (!hasTrustedDevice && acctCount >= ACCT_SOFT_CAPTCHA_THRESHOLD) ||
    acctCount >= ACCT_SOFT_CAPTCHA_THRESHOLD;

  // Progressive delay (capped so legitimate users / tests aren't hung)
  let progressiveDelayMs = 0;
  if (ipAcctStatus.count === 2) progressiveDelayMs = 250;
  else if (ipAcctStatus.count === 3) progressiveDelayMs = 500;
  else if (ipAcctStatus.count >= 4) progressiveDelayMs = 900;

  return {
    allowed: true,
    captchaRequired,
    progressiveDelayMs,
    failCount: ipAcctStatus.count
  };
}

function beginAdminLoginAttempt(clientIp = 'unknown', username = 'admin') {
  const key = `${String(clientIp || 'unknown').trim()}:${String(username || 'admin').trim().toLowerCase()}`;
  inFlightLogins.set(key, (inFlightLogins.get(key) || 0) + 1);
}

function endAdminLoginAttempt(clientIp = 'unknown', username = 'admin') {
  const key = `${String(clientIp || 'unknown').trim()}:${String(username || 'admin').trim().toLowerCase()}`;
  const cur = inFlightLogins.get(key) || 0;
  if (cur <= 1) inFlightLogins.delete(key);
  else inFlightLogins.set(key, cur - 1);
}

function recordBucketFailure(map, key, maxFails, cooldownMs) {
  const now = Date.now();
  const rec = map.get(key) || { count: 0, firstFailAt: now, lockedUntil: 0, recentlyLocked: false };
  if (now - rec.firstFailAt > cooldownMs * 2) {
    rec.count = 1;
    rec.firstFailAt = now;
    rec.lockedUntil = 0;
    rec.recentlyLocked = false;
  } else {
    rec.count++;
  }
  if (rec.count >= maxFails) {
    rec.lockedUntil = now + cooldownMs;
    rec.recentlyLocked = true;
  }
  map.set(key, rec);
  return rec;
}

function recordAdminLoginFailure({ clientIp = 'unknown', username = 'admin' } = {}) {
  const ip = String(clientIp || 'unknown').trim();
  const user = String(username || 'admin').trim().toLowerCase();
  const ipAcctKey = `${ip}:${user}`;

  pruneMapIfNeeded(ipAcctFailures);
  pruneMapIfNeeded(ipFailures);

  const ipAcctRec = recordBucketFailure(ipAcctFailures, ipAcctKey, IP_ACCT_MAX_FAILS, IP_ACCT_COOLDOWN_MS);
  recordBucketFailure(ipFailures, ip, IP_MAX_FAILS, IP_COOLDOWN_MS);

  const now = Date.now();
  const acctRec = acctFailures.get(user) || { count: 0, firstFailAt: now };
  if (now - acctRec.firstFailAt > IP_ACCT_COOLDOWN_MS * 2) {
    acctRec.count = 1;
    acctRec.firstFailAt = now;
  } else {
    acctRec.count++;
  }
  acctFailures.set(user, acctRec);

  return {
    ipAcctCount: ipAcctRec.count,
    locked: !!(ipAcctRec.lockedUntil && Date.now() < ipAcctRec.lockedUntil),
    captchaRequired: ipAcctRec.count >= CAPTCHA_TRIGGER_THRESHOLD
  };
}

function resetAdminLoginRateLimit({ clientIp = 'unknown', username = 'admin' } = {}) {
  const ip = String(clientIp || 'unknown').trim();
  const user = String(username || 'admin').trim().toLowerCase();
  ipAcctFailures.delete(`${ip}:${user}`);
  ipFailures.delete(ip);
  const acctRec = acctFailures.get(user);
  if (acctRec) {
    acctRec.count = Math.max(0, Math.floor(acctRec.count / 2) - 1);
    if (acctRec.count === 0) acctFailures.delete(user);
    else acctFailures.set(user, acctRec);
  }
}

function clearAllAdminRateLimitsForTest() {
  ipAcctFailures.clear();
  ipFailures.clear();
  acctFailures.clear();
  endpointVolume.clear();
  inFlightLogins.clear();
  captchaStore.clear();
  captchaGenRate.clear();
}

// -------------------------------------------------------------------------
// First-Party Adaptive Arithmetic CAPTCHA
// -------------------------------------------------------------------------
const captchaStore = new Map(); // challengeId -> { answerHash, clientIp, username, expiresAt, used }
const captchaGenRate = new Map(); // clientIp -> { count, windowStart }

function hashCaptchaAnswer(challengeId, answer) {
  return crypto.createHash('sha256').update(`${challengeId}:${String(answer).trim()}`).digest('hex');
}

function generateCaptchaChallenge({ clientIp = 'unknown', username = 'admin' } = {}) {
  const ip = String(clientIp || 'unknown').trim();
  const user = String(username || 'admin').trim().toLowerCase();
  const now = Date.now();

  const genRec = captchaGenRate.get(ip) || { count: 0, windowStart: now };
  if (now - genRec.windowStart > CAPTCHA_GEN_WINDOW_MS) {
    genRec.count = 1;
    genRec.windowStart = now;
  } else {
    genRec.count++;
  }
  captchaGenRate.set(ip, genRec);
  if (genRec.count > CAPTCHA_GEN_MAX) {
    return {
      success: false,
      rateLimited: true,
      error: 'Too many security challenges requested. Please wait a few minutes.'
    };
  }

  pruneMapIfNeeded(captchaStore, 2000);

  const opIdx = crypto.randomInt(0, 3);
  let a, b, answer, prompt;
  if (opIdx === 0) {
    a = crypto.randomInt(6, 29);
    b = crypto.randomInt(3, 19);
    answer = a + b;
    prompt = `What is ${a} + ${b}?`;
  } else if (opIdx === 1) {
    a = crypto.randomInt(15, 39);
    b = crypto.randomInt(2, a - 1);
    answer = a - b;
    prompt = `What is ${a} - ${b}?`;
  } else {
    a = crypto.randomInt(2, 9);
    b = crypto.randomInt(3, 9);
    answer = a * b;
    prompt = `What is ${a} × ${b}?`;
  }

  const challengeId = 'cap_' + crypto.randomBytes(16).toString('hex');
  const expiresAt = now + CAPTCHA_TTL_MS;
  captchaStore.set(challengeId, {
    answerHash: hashCaptchaAnswer(challengeId, answer),
    clientIp: ip,
    username: user,
    expiresAt,
    used: false
  });

  return {
    success: true,
    challengeId,
    prompt,
    expiresInSec: Math.floor(CAPTCHA_TTL_MS / 1000)
  };
}

function verifyCaptchaChallenge({ challengeId, answer, clientIp = 'unknown', username = 'admin' } = {}) {
  const id = String(challengeId || '').trim();
  const ans = String(answer === undefined || answer === null ? '' : answer).trim();
  const ip = String(clientIp || 'unknown').trim();
  const user = String(username || 'admin').trim().toLowerCase();

  if (!id || !ans) {
    return { valid: false, reason: 'missing', error: 'Please solve the security verification challenge.' };
  }

  const record = captchaStore.get(id);
  if (!record) {
    return { valid: false, reason: 'invalid_or_replayed', error: 'Security challenge expired or already used. Please solve the new challenge.' };
  }

  // Single-use: invalidate immediately on first verification attempt to prevent replay & guessing
  captchaStore.delete(id);

  if (record.used || Date.now() > record.expiresAt) {
    return { valid: false, reason: 'expired', error: 'Security challenge has expired. Please solve the new challenge.' };
  }

  if (record.clientIp !== ip || record.username !== user) {
    return { valid: false, reason: 'context_mismatch', error: 'Security challenge context mismatch. Please try again.' };
  }

  const actualHash = hashCaptchaAnswer(id, ans);
  const actualBuf = Buffer.from(actualHash, 'hex');
  const expectedBuf = Buffer.from(record.answerHash, 'hex');
  if (actualBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(actualBuf, expectedBuf)) {
    return { valid: false, reason: 'wrong_answer', error: 'Incorrect security challenge answer. Please try again.' };
  }

  return { valid: true };
}

// -------------------------------------------------------------------------
// In-Memory Fallbacks (when Neon DB is not configured in standalone tests)
// -------------------------------------------------------------------------
const memoryTrustedDevices = new Map(); // tokenHash -> deviceObj
const memorySecurityEvents = []; // ring buffer max 200

function pushMemoryEvent(evt) {
  memorySecurityEvents.unshift(evt);
  if (memorySecurityEvents.length > 200) {
    memorySecurityEvents.length = 200;
  }
}

function sanitizeAuditMetadata(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const blocked = /(password|token|secret|cookie|authorization|recovery|pin|otp|ciphertext|key)/i;
  const out = {};
  for (const [k, v] of Object.entries(raw)) {
    if (blocked.test(k)) continue;
    if (typeof v === 'string') {
      out[k] = v.replace(/\b(adm|stf|dev|su|rec|cap)_[A-Za-z0-9_-]{8,}\b/g, '[REDACTED]').slice(0, 200);
    } else if (typeof v === 'number' || typeof v === 'boolean' || v === null) {
      out[k] = v;
    }
  }
  return out;
}

async function logSecurityEvent({
  eventType,
  actor = 'admin',
  actorAdminId = null,
  ipAddress = null,
  approximateLocation = null,
  userAgent = null,
  summary,
  severity = 'info',
  correlationId = null,
  metadata = {},
  isNeon = false
}) {
  const { browser, os } = parseUserAgent(userAgent);
  const safeSummary = String(summary || eventType)
    .replace(/\b(adm|stf|dev|su|rec|cap)_[A-Za-z0-9_-]{8,}\b/g, '[REDACTED]')
    .slice(0, 300);
  const maskedIp = maskIp(ipAddress);
  const safeSeverity = ['info', 'warning', 'high', 'critical'].includes(severity) ? severity : 'info';
  const safeMeta = sanitizeAuditMetadata(metadata);
  const corrId = correlationId || ('corr_' + crypto.randomBytes(6).toString('hex'));
  const evt = {
    event_type: eventType,
    actor: String(actor || 'admin').slice(0, 80),
    actor_admin_id: actorAdminId || null,
    ip_address: ipAddress ? String(ipAddress).slice(0, 45) : null,
    ip_masked: maskedIp,
    approximate_location: approximateLocation || null,
    browser,
    os,
    summary: safeSummary,
    severity: safeSeverity,
    correlation_id: corrId,
    metadata: safeMeta,
    created_at: new Date().toISOString()
  };

  pushMemoryEvent(evt);

  if (isNeon) {
    try {
      await repos.adminSecurity.logSecurityEvent({
        eventType: evt.event_type,
        actor: evt.actor,
        actorAdminId: evt.actor_admin_id,
        ipAddress: evt.ip_address,
        ipMasked: evt.ip_masked,
        approximateLocation: evt.approximate_location,
        browser: evt.browser,
        os: evt.os,
        summary: evt.summary,
        severity: evt.severity,
        correlationId: evt.correlation_id,
        metadata: evt.metadata,
        retentionDays: AUDIT_RETENTION_DAYS
      });
    } catch (e) {
      // Never fail auth flow if audit log write has transient issue
    }
  }
  return evt;
}

async function listSecurityEventsForUI({
  limit = 50,
  offset = 0,
  eventType = null,
  severity = null,
  actor = null,
  search = null,
  isNeon = false
} = {}) {
  let rows = [];
  let total = 0;
  if (isNeon) {
    try {
      const filters = { limit, offset, eventType, severity, actor, search };
      rows = await repos.adminSecurity.listSecurityEvents(filters);
      total = typeof repos.adminSecurity.countSecurityEvents === 'function'
        ? await repos.adminSecurity.countSecurityEvents(filters)
        : rows.length;
    } catch (e) {
      rows = memorySecurityEvents.slice(offset, offset + limit);
      total = memorySecurityEvents.length;
    }
  } else {
    rows = memorySecurityEvents.slice(offset, offset + limit);
    total = memorySecurityEvents.length;
  }

  const events = rows.map(r => ({
    id: r.id ? makeOpaqueRef('evt', r.id) : null,
    eventType: r.event_type,
    severity: r.severity || 'info',
    actor: r.actor,
    browser: r.browser || 'Unknown',
    os: r.os || 'Unknown',
    ipMasked: r.ip_masked || maskIp(r.ip_address),
    approximateLocation: r.approximate_location || null,
    correlationId: r.correlation_id || null,
    summary: r.summary,
    metadata: r.metadata || {},
    createdAt: r.created_at
  }));
  // Preserve array compatibility when called directly as a list
  events.total = total;
  return events;
}

// -------------------------------------------------------------------------
// Trusted Device Management
// -------------------------------------------------------------------------
async function recognizeTrustedDevice({ req, isNeon = false } = {}) {
  const cookies = parseCookies(req);
  const rawToken = (cookies[COOKIE_DEVICE] || '').trim();
  if (!rawToken) {
    return { recognized: false, hasCookie: false, tokenHash: null, device: null };
  }
  const tokenHash = hashToken(rawToken);

  if (isNeon) {
    try {
      const dev = await repos.adminSecurity.findActiveTrustedDeviceByHash(tokenHash);
      if (dev) {
        return { recognized: true, hasCookie: true, tokenHash, device: dev };
      }
      return { recognized: false, hasCookie: true, tokenHash, device: null };
    } catch (e) {
      return { recognized: false, hasCookie: true, tokenHash, device: null };
    }
  }

  const memDev = memoryTrustedDevices.get(tokenHash);
  if (memDev && !memDev.revoked_at && new Date(memDev.trust_expires_at).getTime() > Date.now()) {
    return { recognized: true, hasCookie: true, tokenHash, device: memDev };
  }
  return { recognized: false, hasCookie: true, tokenHash, device: null };
}

async function registerOrTouchTrustedDevice({
  req,
  adminId = null,
  ipAddress = null,
  approximateLocation = null,
  userAgent = null,
  enrolledVia = 'login',
  isNeon = false
} = {}) {
  const recognition = await recognizeTrustedDevice({ req, isNeon });
  const { browser, os, deviceLabel } = parseUserAgent(userAgent);
  const ipMasked = maskIp(ipAddress);
  const approxLoc = approximateLocation || proxyTrustService.getApproximateLocation(req, ipAddress);

  if (recognition.recognized && recognition.device && (!adminId || !recognition.device.admin_id || String(recognition.device.admin_id) === String(adminId))) {
    if (isNeon) {
      try {
        await repos.adminSecurity.touchTrustedDevice(recognition.device.id, ipAddress, { ipMasked, approximateLocation: approxLoc });
      } catch (e) {}
    } else {
      recognition.device.last_used_at = new Date().toISOString();
      recognition.device.ip_address = ipAddress || recognition.device.ip_address;
      recognition.device.last_ip_masked = ipMasked;
      recognition.device.approximate_location = approxLoc;
    }
    return {
      isNew: false,
      rawToken: null, // Existing cookie remains valid
      tokenHash: recognition.tokenHash,
      device: recognition.device
    };
  }

  // Issue new cryptographically random device token bound to adminId
  const rawToken = 'dev_' + crypto.randomBytes(32).toString('hex');
  const tokenHash = hashToken(rawToken);
  const trustExpiresAt = new Date(Date.now() + TRUSTED_DEVICE_TTL_MS);

  if (isNeon) {
    const dev = await repos.adminSecurity.createTrustedDevice({
      adminId,
      tokenHash,
      deviceLabel,
      browser,
      os,
      trustExpiresAt,
      ipAddress,
      ipMasked,
      approximateLocation: approxLoc,
      enrolledVia
    });
    return { isNew: true, rawToken, tokenHash, device: dev };
  }

  const memDev = {
    id: crypto.randomUUID(),
    admin_id: adminId,
    token_hash: tokenHash,
    device_label: deviceLabel,
    browser,
    os,
    first_registered_at: new Date().toISOString(),
    last_used_at: new Date().toISOString(),
    trust_expires_at: trustExpiresAt.toISOString(),
    revoked_at: null,
    ip_address: ipAddress,
    ip_masked: ipMasked,
    last_ip_masked: ipMasked,
    approximate_location: approxLoc,
    enrolled_via: enrolledVia
  };
  memoryTrustedDevices.set(tokenHash, memDev);
  return { isNew: true, rawToken, tokenHash, device: memDev };
}

async function listTrustedDevicesForUI({ adminId = null, currentDeviceHash = null, isNeon = false } = {}) {
  let rows = [];
  if (isNeon) {
    rows = await repos.adminSecurity.listActiveTrustedDevices(adminId);
  } else {
    const now = Date.now();
    rows = Array.from(memoryTrustedDevices.values()).filter(
      d => !d.revoked_at && new Date(d.trust_expires_at).getTime() > now
    );
  }

  return rows.map(d => ({
    deviceRef: makeOpaqueRef('dev', d.id),
    deviceLabel: d.device_label,
    browser: d.browser,
    os: d.os,
    ipMasked: d.last_ip_masked || d.ip_masked || null,
    approximateLocation: d.approximate_location || null,
    enrolledVia: d.enrolled_via || null,
    firstRegisteredAt: d.first_registered_at,
    lastUsedAt: d.last_used_at,
    trustExpiresAt: d.trust_expires_at,
    isCurrent: !!(currentDeviceHash && d.token_hash === currentDeviceHash)
  }));
}

async function findDeviceByOpaqueRef({ adminId = null, deviceRef, isNeon = false } = {}) {
  let rows = [];
  if (isNeon) {
    rows = await repos.adminSecurity.listActiveTrustedDevices(adminId);
  } else {
    const now = Date.now();
    rows = Array.from(memoryTrustedDevices.values()).filter(
      d => !d.revoked_at && new Date(d.trust_expires_at).getTime() > now
    );
  }
  return rows.find(d => makeOpaqueRef('dev', d.id) === deviceRef) || null;
}

async function renameTrustedDeviceByRef({ adminId = null, deviceRef, newLabel, isNeon = false } = {}) {
  const cleanLabel = String(newLabel || '').replace(/[\r\n\t<>]/g, '').trim().slice(0, 80);
  if (!cleanLabel) return { success: false, error: 'Device name cannot be empty.' };

  const target = await findDeviceByOpaqueRef({ adminId, deviceRef, isNeon });
  if (!target) return { success: false, error: 'Trusted device not found.' };

  if (isNeon) {
    await repos.adminSecurity.renameTrustedDevice(target.id, cleanLabel);
  } else {
    target.device_label = cleanLabel;
  }
  return { success: true, deviceLabel: cleanLabel };
}

async function revokeTrustedDeviceByRef({ adminId = null, deviceRef, revokedBy = 'admin', isNeon = false } = {}) {
  const target = await findDeviceByOpaqueRef({ adminId, deviceRef, isNeon });
  if (!target) return { success: false, error: 'Trusted device not found.' };

  if (isNeon) {
    await repos.adminSecurity.revokeTrustedDevice(target.id, revokedBy);
  } else {
    target.revoked_at = new Date().toISOString();
    target.revoked_by = revokedBy;
  }
  return { success: true, tokenHash: target.token_hash, deviceLabel: target.device_label };
}

async function revokeOtherTrustedDevices({ adminId = null, currentDeviceHash = null, revokedBy = 'admin', isNeon = false } = {}) {
  let currentId = null;
  if (currentDeviceHash) {
    if (isNeon) {
      const cur = await repos.adminSecurity.findActiveTrustedDeviceByHash(currentDeviceHash);
      if (cur) currentId = cur.id;
    } else {
      const cur = memoryTrustedDevices.get(currentDeviceHash);
      if (cur) currentId = cur.id;
    }
  }

  if (isNeon) {
    const count = await repos.adminSecurity.revokeOtherTrustedDevices(currentId, revokedBy);
    return { success: true, revokedCount: count };
  }

  let count = 0;
  for (const d of memoryTrustedDevices.values()) {
    if (!d.revoked_at && (!currentId || d.id !== currentId)) {
      d.revoked_at = new Date().toISOString();
      d.revoked_by = revokedBy;
      count++;
    }
  }
  return { success: true, revokedCount: count };
}

/**
 * Persistent Rate Limit & CAPTCHA Store (Package E — S-13).
 * Survives process restarts and multi-replica deployments via public.auth_rate_limits.
 * Fails closed when the backing repository/database is unavailable.
 */
function createPersistentRateLimitStore(rateLimitsRepo = require('../db/repositories/authRateLimitsRepo')) {
  function assertRepo() {
    if (!rateLimitsRepo || typeof rateLimitsRepo.getBucket !== 'function' || typeof rateLimitsRepo.upsertBucket !== 'function') {
      const err = new Error('Persistent rate-limit repository unavailable');
      err.statusCode = 503;
      err.code = 'RATE_LIMIT_STORE_UNAVAILABLE';
      throw err;
    }
  }

  function evaluateBucketState(rec, maxFails, nowMs) {
    if (!rec) return { locked: false, count: 0, recentlyLocked: false };
    const lockedUntilMs = rec.locked_until ? new Date(rec.locked_until).getTime() : 0;
    if (lockedUntilMs && nowMs < lockedUntilMs) {
      return {
        locked: true,
        remainingSec: Math.ceil((lockedUntilMs - nowMs) / 1000),
        count: Number(rec.attempt_count || 0),
        recentlyLocked: true
      };
    }
    if (lockedUntilMs && nowMs >= lockedUntilMs) {
      return {
        locked: false,
        count: Math.max(CAPTCHA_TRIGGER_THRESHOLD, Math.floor(maxFails / 2)),
        recentlyLocked: true
      };
    }
    return {
      locked: false,
      count: Number(rec.attempt_count || 0),
      recentlyLocked: !!rec.recently_locked
    };
  }

  async function checkAdminLoginRateLimitPersistent({ clientIp = 'unknown', username = 'admin', hasTrustedDevice = false } = {}) {
    assertRepo();
    const ip = String(clientIp || 'unknown').trim();
    const user = String(username || 'admin').trim().toLowerCase();
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();

    try {
      const volKey = `vol:${ip}`;
      const existingVol = await rateLimitsRepo.getBucket(volKey);
      const volWindowStart = existingVol ? new Date(existingVol.window_start).getTime() : nowMs;
      const inVolWindow = existingVol && (nowMs - volWindowStart <= ENDPOINT_VOL_WINDOW_MS);
      const volCount = inVolWindow ? Number(existingVol.attempt_count || 0) + 1 : 1;
      const nextWindowStart = inVolWindow ? new Date(volWindowStart).toISOString() : nowIso;

      await rateLimitsRepo.upsertBucket({
        bucketKey: volKey,
        bucketType: 'endpoint_volume',
        attemptCount: volCount,
        firstFailAt: nextWindowStart,
        windowStart: nextWindowStart,
        expiresAt: new Date(nowMs + ENDPOINT_VOL_WINDOW_MS * 2).toISOString()
      });

      if (volCount > ENDPOINT_VOL_MAX) {
        const retrySec = Math.max(10, Math.ceil((new Date(nextWindowStart).getTime() + ENDPOINT_VOL_WINDOW_MS - nowMs) / 1000));
        return {
          allowed: false,
          remainingSec: retrySec,
          captchaRequired: true,
          reason: 'volume_limit',
          error: `Too many requests. Please wait ${retrySec} seconds before trying again.`
        };
      }

      const ipAcctRec = await rateLimitsRepo.getBucket(`ip_acct:${ip}:${user}`);
      const ipAcctStatus = evaluateBucketState(ipAcctRec, IP_ACCT_MAX_FAILS, nowMs);
      if (ipAcctStatus.locked) {
        return {
          allowed: false,
          remainingSec: ipAcctStatus.remainingSec,
          captchaRequired: true,
          reason: 'ip_account_lockout',
          error: `Too many failed login attempts. Please try again in ${Math.ceil(ipAcctStatus.remainingSec / 60)} minute(s).`
        };
      }

      const ipRec = await rateLimitsRepo.getBucket(`ip:${ip}`);
      const ipStatus = evaluateBucketState(ipRec, IP_MAX_FAILS, nowMs);
      if (ipStatus.locked) {
        return {
          allowed: false,
          remainingSec: ipStatus.remainingSec,
          captchaRequired: true,
          reason: 'ip_lockout',
          error: `Too many failed login attempts from this network. Please try again in ${Math.ceil(ipStatus.remainingSec / 60)} minute(s).`
        };
      }

      const acctRec = await rateLimitsRepo.getBucket(`acct:${user}`);
      const acctCount = acctRec ? Number(acctRec.attempt_count || 0) : 0;

      const captchaRequired =
        ipAcctStatus.count >= CAPTCHA_TRIGGER_THRESHOLD ||
        ipAcctStatus.recentlyLocked ||
        ipStatus.count >= 4 ||
        volCount >= 12 ||
        (!hasTrustedDevice && acctCount >= ACCT_SOFT_CAPTCHA_THRESHOLD) ||
        acctCount >= ACCT_SOFT_CAPTCHA_THRESHOLD;

      return {
        allowed: true,
        captchaRequired,
        failCount: ipAcctStatus.count,
        persistent: true
      };
    } catch (err) {
      // Fail closed on DB unavailability — never silently allow unlimited login attempts
      return {
        allowed: false,
        remainingSec: 30,
        captchaRequired: true,
        reason: 'rate_limit_store_unavailable',
        error: 'Authentication rate-limit verification unavailable. Please retry shortly.'
      };
    }
  }

  async function recordAdminLoginFailurePersistent({ clientIp = 'unknown', username = 'admin' } = {}) {
    assertRepo();
    const ip = String(clientIp || 'unknown').trim();
    const user = String(username || 'admin').trim().toLowerCase();
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();

    const bump = async (bucketKey, bucketType, maxFails, cooldownMs) => {
      if (typeof rateLimitsRepo.incrementBucketAttempt === 'function') {
        const row = await rateLimitsRepo.incrementBucketAttempt({
          bucketKey,
          bucketType,
          maxFails,
          cooldownMs
        });
        const count = Number((row && row.attempt_count) || 1);
        const locked = !!(row && row.locked_until && new Date(row.locked_until).getTime() > Date.now());
        return { count, locked };
      }
      const existing = await rateLimitsRepo.getBucket(bucketKey);
      const firstFailMs = existing ? new Date(existing.first_fail_at).getTime() : nowMs;
      const expiredWindow = !existing || (nowMs - firstFailMs > cooldownMs * 2);
      const count = expiredWindow ? 1 : Number(existing.attempt_count || 0) + 1;
      const lockedUntil = count >= maxFails ? new Date(nowMs + cooldownMs).toISOString() : null;
      const recentlyLocked = count >= maxFails ? true : !!(existing && existing.recently_locked);

      await rateLimitsRepo.upsertBucket({
        bucketKey,
        bucketType,
        attemptCount: count,
        firstFailAt: expiredWindow ? nowIso : new Date(firstFailMs).toISOString(),
        windowStart: nowIso,
        lockedUntil,
        recentlyLocked,
        expiresAt: new Date(nowMs + cooldownMs * 3).toISOString()
      });
      return { count, locked: !!lockedUntil };
    };

    const ipAcct = await bump(`ip_acct:${ip}:${user}`, 'ip_account', IP_ACCT_MAX_FAILS, IP_ACCT_COOLDOWN_MS);
    await bump(`ip:${ip}`, 'ip', IP_MAX_FAILS, IP_COOLDOWN_MS);
    await bump(`acct:${user}`, 'account', 9999, IP_ACCT_COOLDOWN_MS * 2);

    return {
      ipAcctCount: ipAcct.count,
      locked: ipAcct.locked,
      captchaRequired: ipAcct.count >= CAPTCHA_TRIGGER_THRESHOLD
    };
  }

  async function resetAdminLoginRateLimitPersistent({ clientIp = 'unknown', username = 'admin' } = {}) {
    assertRepo();
    const ip = String(clientIp || 'unknown').trim();
    const user = String(username || 'admin').trim().toLowerCase();
    await rateLimitsRepo.deleteBucket(`ip_acct:${ip}:${user}`);
    await rateLimitsRepo.deleteBucket(`ip:${ip}`);
    await rateLimitsRepo.deleteBucket(`acct:${user}`);
  }

  async function generateCaptchaChallengePersistent({ clientIp = 'unknown', username = 'admin' } = {}) {
    assertRepo();
    const ip = String(clientIp || 'unknown').trim();
    const user = String(username || 'admin').trim().toLowerCase();
    const nowMs = Date.now();
    const challengeId = crypto.randomUUID();

    const a = crypto.randomInt(6, 29);
    const b = crypto.randomInt(3, 19);
    const answer = a + b;
    const prompt = `What is ${a} + ${b}?`;
    const answerHash = hashCaptchaAnswer(challengeId, answer);

    await rateLimitsRepo.upsertBucket({
      bucketKey: `captcha:${challengeId}`,
      bucketType: 'captcha_challenge',
      attemptCount: 0,
      firstFailAt: new Date(nowMs).toISOString(),
      windowStart: new Date(nowMs).toISOString(),
      expiresAt: new Date(nowMs + CAPTCHA_TTL_MS).toISOString(),
      metadata: { answerHash, clientIp: ip, username: user, used: false }
    });

    return { success: true, challengeId, prompt, expiresInSec: Math.floor(CAPTCHA_TTL_MS / 1000) };
  }

  async function verifyCaptchaChallengePersistent({ challengeId, answer, clientIp = 'unknown', username = 'admin' } = {}) {
    assertRepo();
    if (!challengeId || answer === undefined || answer === null || String(answer).trim() === '') {
      return { valid: false, error: 'Security verification answer is required.' };
    }
    const bucketKey = `captcha:${String(challengeId).trim()}`;
    const rec = await rateLimitsRepo.getBucket(bucketKey);
    if (!rec || !rec.metadata) {
      return { valid: false, error: 'Security challenge expired or invalid. Please refresh.' };
    }
    const meta = rec.metadata;
    if (meta.used) {
      return { valid: false, error: 'Security challenge has already been used.' };
    }
    if (meta.clientIp !== String(clientIp || 'unknown').trim() || meta.username !== String(username || 'admin').trim().toLowerCase()) {
      return { valid: false, error: 'Security challenge does not match this login session.' };
    }
    const expected = hashCaptchaAnswer(challengeId, answer);
    const valid = crypto.timingSafeEqual(Buffer.from(expected, 'utf8'), Buffer.from(String(meta.answerHash), 'utf8'));
    await rateLimitsRepo.deleteBucket(bucketKey);
    if (!valid) {
      return { valid: false, error: 'Incorrect security answer. Please try again.' };
    }
    return { valid: true };
  }

  return {
    checkAdminLoginRateLimitPersistent,
    recordAdminLoginFailurePersistent,
    resetAdminLoginRateLimitPersistent,
    generateCaptchaChallengePersistent,
    verifyCaptchaChallengePersistent
  };
}

module.exports = {
  ADMIN_IDLE_TIMEOUT_MS,
  ADMIN_IDLE_WARNING_MS,
  ADMIN_ABSOLUTE_TTL_MS,
  MAX_ACTIVE_SESSIONS,
  AUDIT_RETENTION_DAYS,
  TRUSTED_DEVICE_TTL_MS,
  CAPTCHA_TTL_MS,
  COOKIE_SESSION,
  COOKIE_DEVICE,
  COOKIE_CSRF,
  makeOpaqueRef,
  hashToken,
  parseCookies,
  isHttpsRequest,
  buildCookieHeader,
  appendSetCookie,
  parseUserAgent,
  maskIp,
  checkAdminLoginRateLimit,
  beginAdminLoginAttempt,
  endAdminLoginAttempt,
  recordAdminLoginFailure,
  resetAdminLoginRateLimit,
  clearAllAdminRateLimitsForTest,
  generateCaptchaChallenge,
  verifyCaptchaChallenge,
  logSecurityEvent,
  listSecurityEventsForUI,
  recognizeTrustedDevice,
  registerOrTouchTrustedDevice,
  listTrustedDevicesForUI,
  renameTrustedDeviceByRef,
  revokeTrustedDeviceByRef,
  revokeOtherTrustedDevices,
  createPersistentRateLimitStore
};
