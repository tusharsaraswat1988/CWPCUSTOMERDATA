/**
 * CWP Communication Center — Cryptography, Masking & Redaction Helpers
 *
 * Security Invariants:
 * - OTP plaintext is NEVER stored in logs, status events, or audit records.
 * - Queued payloads (and destination addresses) are AES-256-GCM encrypted at rest.
 * - API responses only return masked recipient addresses.
 */
'use strict';

const crypto = require('crypto');
const commEnvConfig = require('../../lib/commEnvConfig');

const REDACTED_KEYS_RE = /^(otp|otp_code|otpCode|code|pin|password|token|secret|api_key|apiKey|access_token|accessToken|authorization|signature|signing_secret|signingSecret|destinationAddress|phone|mobile|email|address)$/i;
const REDACTED_SUBSTR_RE = /(password|secret|token|otp|api_key|apikey|authorization|private_key|webhook_secret)/i;

function encryptPayload(obj, env = process.env) {
  const key = commEnvConfig.getEncryptionKey(env);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plaintext = Buffer.from(JSON.stringify(obj || {}), 'utf8');
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

function decryptPayload(encStr, env = process.env) {
  if (!encStr || typeof encStr !== 'string') return null;
  const parts = encStr.split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') {
    throw new Error('Unsupported encrypted payload format');
  }
  const key = commEnvConfig.getEncryptionKey(env);
  const iv = Buffer.from(parts[1], 'hex');
  const tag = Buffer.from(parts[2], 'hex');
  const ciphertext = Buffer.from(parts[3], 'hex');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return JSON.parse(decrypted.toString('utf8'));
}

function hashIdentifier(value, env = process.env) {
  const clean = String(value || '').trim().toLowerCase();
  if (!clean) return null;
  const secret = commEnvConfig.getOtpHashSecret(env);
  return crypto.createHmac('sha256', secret).update(clean).digest('hex');
}

function hashOtpCode(otpCode, salt = null, env = process.env) {
  const useSalt = salt || crypto.randomBytes(16).toString('hex');
  const secret = commEnvConfig.getOtpHashSecret(env);
  const mac = crypto.createHmac('sha256', `${secret}:${useSalt}`).update(String(otpCode).trim()).digest('hex');
  return `hmac:${useSalt}:${mac}`;
}

function verifyOtpCodeHash(inputCode, storedHash, env = process.env) {
  if (!inputCode || !storedHash || typeof storedHash !== 'string') return false;
  const parts = storedHash.split(':');
  if (parts.length !== 3 || parts[0] !== 'hmac') return false;
  const [, salt, expectedHex] = parts;
  const candidate = hashOtpCode(inputCode, salt, env);
  const actualHex = candidate.split(':')[2];
  try {
    const bufA = Buffer.from(actualHex, 'hex');
    const bufB = Buffer.from(expectedHex, 'hex');
    if (bufA.length !== bufB.length) return false;
    return crypto.timingSafeEqual(bufA, bufB);
  } catch {
    return false;
  }
}

function maskMobile(mobile) {
  const digits = String(mobile || '').replace(/\D/g, '');
  if (!digits) return '******';
  if (digits.length <= 4) return '****';
  return `${'*'.repeat(Math.max(4, digits.length - 4))}${digits.slice(-4)}`;
}

function maskEmail(email) {
  const raw = String(email || '').trim();
  const atIdx = raw.indexOf('@');
  if (atIdx <= 0) return '***@***';
  const local = raw.slice(0, atIdx);
  const domain = raw.slice(atIdx + 1);
  const visible = local.slice(0, Math.min(2, local.length));
  return `${visible}***@${domain}`;
}

function maskIp(ip) {
  const raw = String(ip || '').trim();
  if (!raw || raw === 'unknown') return 'unknown';
  if (raw === '127.0.0.1' || raw === '::1') return '127.0.*.*';
  if (raw.includes('.')) {
    const segs = raw.split('.');
    if (segs.length === 4) return `${segs[0]}.${segs[1]}.*.*`;
  }
  if (raw.includes(':')) {
    const segs = raw.split(':');
    return `${segs.slice(0, 2).join(':')}:*`;
  }
  return 'masked';
}

function maskAddress(channel, rawAddress) {
  if (!rawAddress) return '******';
  if (channel === 'email') return maskEmail(rawAddress);
  return maskMobile(rawAddress);
}

function redactPayload(value, key = '', depth = 0) {
  if (value === null || value === undefined) return value;
  if (depth > 6) return '[TRUNCATED]';

  if (key) {
    if (/^(phone|mobile)$/i.test(key)) return maskMobile(value);
    if (/^email$/i.test(key)) return maskEmail(value);
    if (REDACTED_KEYS_RE.test(key) || REDACTED_SUBSTR_RE.test(key)) {
      return '[REDACTED]';
    }
  }

  if (typeof value === 'string') {
    // Redact 4-8 digit standalone OTP mentions if embedded in debug text
    if (/^Bearer\s+/i.test(value)) return '[REDACTED_BEARER]';
    return value.replace(/\b(otp|code|passcode)\s*[:=]?\s*\d{4,8}\b/gi, '$1: [REDACTED]');
  }

  if (Array.isArray(value)) {
    return value.slice(0, 50).map((item) => redactPayload(item, '', depth + 1));
  }

  if (typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = redactPayload(v, k, depth + 1);
    }
    return out;
  }

  return value;
}

module.exports = {
  encryptPayload,
  decryptPayload,
  hashIdentifier,
  hashOtpCode,
  verifyOtpCodeHash,
  maskMobile,
  maskEmail,
  maskIp,
  maskAddress,
  redactPayload,
};
