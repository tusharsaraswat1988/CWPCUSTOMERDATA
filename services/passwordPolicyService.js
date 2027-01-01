/**
 * =========================================================================
 * CWP DATA APP - ADMIN PASSWORD POLICY, HASHING & COMPROMISE SCREENING
 * =========================================================================
 * NIST SP 800-63B & OWASP ASVS V2.1 compliant password service:
 * - Minimum 15 characters, maximum 128 characters.
 * - ZERO silent trimming, truncation, or character transformation.
 * - Argon2id (crypto.argon2Sync on Node >= 24.7) with high-cost scrypt
 *   (N=32768, r=8, p=1) fallback for Node 22 compatibility, plus auto-upgrade.
 * - Privacy-preserving HIBP k-anonymity screening (2s timeout, fails open
 *   on remote network error while enforcing local breach deny-list).
 * =========================================================================
 */

'use strict';

const crypto = require('node:crypto');
const logger = require('../lib/logger');

const MIN_PASSWORD_LENGTH = 15;
const MAX_PASSWORD_LENGTH = 128;
const ARGON2_MEMORY_KIB = 65536;
const ARGON2_PASSES = 3;
const ARGON2_PARALLELISM = 1;
const ARGON2_TAG_LENGTH = 32;
const SCRYPT_STRONG_PARAMS = Object.freeze({ N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
const SCRYPT_LEGACY_PARAMS = Object.freeze({ N: 16384, r: 8, p: 1, maxmem: 32 * 1024 * 1024 });
const HIBP_TIMEOUT_MS = 2000;

// Local high-frequency breached & predictable deny-list (normalized lowercase, spaces removed for matching only)
const LOCAL_BREACH_DENYLIST = new Set([
  '123456789012345',
  '1234567890123456',
  '012345678901234',
  'password1234567',
  'password12345678',
  'passwordpassword',
  'qwertyuiop12345',
  'qwertyuiopasdfg',
  'admin1234567890',
  'administrator12',
  'superadmin12345',
  'cwpadmin1234567',
  'cwpdetailers123',
  'cwpdetailers2025',
  'cwpdetailers2026',
  'cwpdetailers2027',
  'welcome12345678',
  'letmein12345678',
  'iloveyou1234567',
  'changeme1234567',
  'passw0rd1234567',
  'abc123456789012',
  '111111111111111',
  '000000000000000',
  'aaaaaaaaaaaaaaa',
  'correcthorsebatterystaple',
]);

function isArgon2Supported() {
  return typeof crypto.argon2Sync === 'function';
}

function isSimpleSequentialOrRepeated(password) {
  if (/^(.)\1{10,}$/.test(password)) return true;
  const lower = password.toLowerCase();
  if (/^(?:0123456789|1234567890|abcdefghij|qwertyuiop)+/i.test(lower) && lower.replace(/[^a-z0-9]/g, '').length >= 15) {
    const cleaned = lower.replace(/[^a-z0-9]/g, '');
    if ('01234567890123456789'.includes(cleaned) || '98765432109876543210'.includes(cleaned)) {
      return true;
    }
    if ('abcdefghijklmnopqrstuvwxyz'.includes(cleaned) || 'zyxwvutsrqponmlkjihgfedcba'.includes(cleaned)) {
      return true;
    }
  }
  return false;
}

function isLocallyCompromised(password, { username = '', email = '' } = {}) {
  const lower = password.toLowerCase();
  const compact = lower.replace(/[\s_-]+/g, '');
  if (LOCAL_BREACH_DENYLIST.has(lower) || LOCAL_BREACH_DENYLIST.has(compact)) {
    return { compromised: true, reason: 'local_denylist' };
  }
  if (isSimpleSequentialOrRepeated(password)) {
    return { compromised: true, reason: 'predictable_pattern' };
  }
  const cleanUser = String(username || '').trim().toLowerCase();
  if (cleanUser.length >= 4 && compact === cleanUser) {
    return { compromised: true, reason: 'matches_username' };
  }
  const cleanEmailLocal = String(email || '').trim().toLowerCase().split('@')[0] || '';
  if (cleanEmailLocal.length >= 4 && compact === cleanEmailLocal) {
    return { compromised: true, reason: 'matches_email' };
  }
  return { compromised: false };
}

async function checkHibpKAnonymity(password, { fetchImpl = global.fetch, timeoutMs = HIBP_TIMEOUT_MS } = {}) {
  if (typeof fetchImpl !== 'function') {
    return { checked: false, compromised: false, degraded: true };
  }

  const sha1 = crypto.createHash('sha1').update(password, 'utf8').digest('hex').toUpperCase();
  const prefix = sha1.slice(0, 5);
  const suffix = sha1.slice(5);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(`https://api.pwnedpasswords.com/range/${prefix}`, {
      method: 'GET',
      headers: {
        'Add-Padding': 'true',
        'User-Agent': 'CWP-Admin-Security-Shield/1.0',
      },
      signal: controller.signal,
    });
    if (!res || !res.ok) {
      logger.warn('password_hibp_http_error', { status: res ? res.status : 0 });
      return { checked: false, compromised: false, degraded: true };
    }
    const text = await res.text();
    for (const line of String(text || '').split(/\r?\n/)) {
      const idx = line.indexOf(':');
      if (idx <= 0) continue;
      const hashPart = line.slice(0, idx).trim().toUpperCase();
      const count = parseInt(line.slice(idx + 1).trim(), 10);
      if (hashPart === suffix && Number.isFinite(count) && count > 0) {
        return { checked: true, compromised: true, breachCount: count, degraded: false };
      }
    }
    return { checked: true, compromised: false, degraded: false };
  } catch (err) {
    logger.warn('password_hibp_network_fallback', { error: err?.name || err?.message || 'timeout' });
    return { checked: false, compromised: false, degraded: true };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Validates password against CWP policy WITHOUT trimming or transforming input.
 */
async function validatePasswordPolicy(password, {
  username = '',
  email = '',
  checkHibp = process.env.PASSWORD_HIBP_CHECK !== 'false' && process.env.NODE_ENV !== 'test',
  fetchImpl = global.fetch,
} = {}) {
  if (typeof password !== 'string' || password.length === 0 || /^\s+$/.test(password)) {
    return {
      valid: false,
      code: 'PASSWORD_EMPTY',
      error: 'Password cannot be empty.',
    };
  }

  if (password.length < MIN_PASSWORD_LENGTH) {
    return {
      valid: false,
      code: 'PASSWORD_TOO_SHORT',
      error: `Password must be at least ${MIN_PASSWORD_LENGTH} characters long.`,
    };
  }

  if (password.length > MAX_PASSWORD_LENGTH) {
    return {
      valid: false,
      code: 'PASSWORD_TOO_LONG',
      error: `Password must not exceed ${MAX_PASSWORD_LENGTH} characters.`,
    };
  }

  const localCheck = isLocallyCompromised(password, { username, email });
  if (localCheck.compromised) {
    return {
      valid: false,
      code: 'COMPROMISED_PASSWORD',
      reason: localCheck.reason,
      error: 'This password is too common or predictable. Choose a stronger passphrase.',
    };
  }

  let hibpResult = { checked: false, compromised: false, degraded: false };
  if (checkHibp) {
    hibpResult = await checkHibpKAnonymity(password, { fetchImpl });
    if (hibpResult.compromised) {
      return {
        valid: false,
        code: 'COMPROMISED_PASSWORD',
        reason: 'hibp_breach',
        error: 'This password has appeared in known data breaches. Choose a unique passphrase.',
      };
    }
  }

  return {
    valid: true,
    length: password.length,
    hibpChecked: hibpResult.checked,
    hibpDegraded: hibpResult.degraded,
  };
}

/**
 * Hashes password verbatim (NO trimming or transformation).
 * Defaults to portable high-cost scrypt (N=32768, r=8, p=1) so hashes stay
 * 100% compatible with Railway production Node 22 (`Dockerfile: FROM node:22-slim`).
 * Uses Argon2id only when explicitly opted in (`PASSWORD_HASH_ALGO=argon2id`)
 * AND supported by the active Node runtime.
 */
function hashPassword(password, { forceScrypt = false } = {}) {
  if (typeof password !== 'string' || password.length === 0) {
    throw new Error('Password must be a non-empty string.');
  }

  const preferArgon2 = !forceScrypt &&
    String(process.env.PASSWORD_HASH_ALGO || '').trim().toLowerCase() === 'argon2id' &&
    isArgon2Supported();

  if (preferArgon2) {
    const nonce = crypto.randomBytes(16);
    const derived = crypto.argon2Sync('argon2id', {
      message: password,
      nonce,
      parallelism: ARGON2_PARALLELISM,
      tagLength: ARGON2_TAG_LENGTH,
      memory: ARGON2_MEMORY_KIB,
      passes: ARGON2_PASSES,
    });
    const saltB64 = nonce.toString('base64').replace(/=+$/g, '');
    const hashB64 = derived.toString('base64').replace(/=+$/g, '');
    return {
      algo: 'argon2id',
      hash: `$argon2id$v=19$m=${ARGON2_MEMORY_KIB},t=${ARGON2_PASSES},p=${ARGON2_PARALLELISM}$${saltB64}$${hashB64}`,
    };
  }

  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 32, SCRYPT_STRONG_PARAMS);
  return {
    algo: 'scrypt',
    hash: `scrypt32768:${salt}:${derived.toString('hex')}`,
  };
}

function decodeBase64NoPad(b64) {
  const normalized = String(b64 || '').replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
  return Buffer.from(normalized + pad, 'base64');
}

/**
 * Verifies password verbatim against stored Argon2id, scrypt32768, or legacy scrypt hash.
 * Never trims inputPassword.
 */
function verifyPassword(inputPassword, storedHash) {
  if (typeof inputPassword !== 'string' || inputPassword.length === 0 || !storedHash || typeof storedHash !== 'string') {
    return false;
  }

  const trimmedHash = storedHash.trim();

  // 1. PHC Argon2id: $argon2id$v=19$m=65536,t=3,p=1$salt$hash
  if (trimmedHash.startsWith('$argon2id$')) {
    if (!isArgon2Supported()) return false;
    const parts = trimmedHash.split('$');
    // ['', 'argon2id', 'v=19', 'm=65536,t=3,p=1', 'salt', 'hash']
    if (parts.length !== 6) return false;
    const paramMap = {};
    for (const seg of parts[3].split(',')) {
      const [k, v] = seg.split('=');
      if (k && v) paramMap[k] = Number(v);
    }
    const memory = paramMap.m;
    const passes = paramMap.t;
    const parallelism = paramMap.p;
    if (!Number.isFinite(memory) || !Number.isFinite(passes) || !Number.isFinite(parallelism)) {
      return false;
    }
    try {
      const nonce = decodeBase64NoPad(parts[4]);
      const expected = decodeBase64NoPad(parts[5]);
      if (nonce.length === 0 || expected.length === 0) return false;
      const derived = crypto.argon2Sync('argon2id', {
        message: inputPassword,
        nonce,
        parallelism,
        tagLength: expected.length,
        memory,
        passes,
      });
      if (derived.length !== expected.length) return false;
      return crypto.timingSafeEqual(derived, expected);
    } catch (_) {
      return false;
    }
  }

  // 2. High-cost scrypt32768: scrypt32768:salt:hex
  if (trimmedHash.startsWith('scrypt32768:')) {
    const parts = trimmedHash.split(':');
    if (parts.length !== 3) return false;
    const [, salt, expectedHex] = parts;
    try {
      const expectedBuf = Buffer.from(expectedHex, 'hex');
      if (expectedBuf.length === 0) return false;
      const derived = crypto.scryptSync(inputPassword, salt, expectedBuf.length, SCRYPT_STRONG_PARAMS);
      if (derived.length !== expectedBuf.length) return false;
      return crypto.timingSafeEqual(derived, expectedBuf);
    } catch (_) {
      return false;
    }
  }

  // 3. Legacy scrypt (N=16384): scrypt:salt:hex
  if (trimmedHash.startsWith('scrypt:')) {
    const parts = trimmedHash.split(':');
    if (parts.length !== 3) return false;
    const [, salt, expectedHex] = parts;
    try {
      const expectedBuf = Buffer.from(expectedHex, 'hex');
      if (expectedBuf.length === 0) return false;
      const derived = crypto.scryptSync(inputPassword, salt, expectedBuf.length, SCRYPT_LEGACY_PARAMS);
      if (derived.length !== expectedBuf.length) return false;
      return crypto.timingSafeEqual(derived, expectedBuf);
    } catch (_) {
      return false;
    }
  }

  return false;
}

function needsPasswordRehash(storedHash) {
  if (!storedHash || typeof storedHash !== 'string') return false;
  const trimmed = storedHash.trim();
  const preferArgon2 = String(process.env.PASSWORD_HASH_ALGO || '').trim().toLowerCase() === 'argon2id' && isArgon2Supported();
  if (preferArgon2) {
    return !trimmed.startsWith('$argon2id$');
  }
  return trimmed.startsWith('scrypt:');
}

module.exports = {
  MIN_PASSWORD_LENGTH,
  MAX_PASSWORD_LENGTH,
  isArgon2Supported,
  isLocallyCompromised,
  checkHibpKAnonymity,
  validatePasswordPolicy,
  hashPassword,
  verifyPassword,
  needsPasswordRehash,
};
