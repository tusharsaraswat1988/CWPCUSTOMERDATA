/**
 * =========================================================================
 * CWP DATA APP - ADMIN TOTP MFA & RECOVERY CODE SERVICE
 * =========================================================================
 * RFC 6238 TOTP authenticator support (Google / Microsoft Authenticator)
 * and CSPRNG single-use recovery codes.
 *
 * Security invariants:
 * - TOTP secrets encrypted at rest with AES-256-GCM (random 12-byte IV + auth tag).
 * - Strict ±1 step window with atomic `last_verified_step` replay rejection.
 * - Secret plaintext returned ONLY once during initial pending provisioning.
 * - Recovery codes are CSPRNG, SHA-256 hashed, single-use atomic consumption.
 * - Regenerating recovery codes atomically revokes all prior unused codes.
 * - Zero secrets, codes, or otpauth URIs logged anywhere.
 * =========================================================================
 */

'use strict';

const crypto = require('node:crypto');
const db = require('../db');
const adminUsersRepo = require('../db/repositories/adminUsersRepo');
const persistentRateLimitService = require('./persistentRateLimitService');

const TOTP_PERIOD_SECONDS = 30;
const TOTP_DIGITS = 6;
const TOTP_WINDOW_STEPS = 1;
const TOTP_ISSUER = 'CWP Admin';
const RECOVERY_CODE_COUNT = 10;
const RECOVERY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // unambiguous base32-like
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function createServiceError(message, statusCode = 400, code = 'MFA_ERROR') {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  return err;
}

function sha256Hex(value) {
  return crypto.createHash('sha256').update(String(value || ''), 'utf8').digest('hex');
}

function getEncryptionKey(env = process.env) {
  const isProd = String(env.NODE_ENV || '').trim().toLowerCase() === 'production';
  const explicitKey = String(env.ADMIN_MFA_ENCRYPTION_KEY || '').trim();
  if (explicitKey) {
    if (/^(changeme|example|test|dev|placeholder|default|secret)/i.test(explicitKey)) {
      if (isProd) {
        throw createServiceError('Insecure placeholder ADMIN_MFA_ENCRYPTION_KEY rejected in production.', 503, 'MFA_KEY_WEAK');
      }
    }
    if (/^[0-9a-f]{64}$/i.test(explicitKey)) {
      return { key: Buffer.from(explicitKey, 'hex'), version: 1 };
    }
    try {
      const b64 = Buffer.from(explicitKey, 'base64');
      if (b64.length === 32) {
        return { key: b64, version: 1 };
      }
    } catch (_) {}
    if (isProd && explicitKey.length < 32) {
      throw createServiceError('ADMIN_MFA_ENCRYPTION_KEY must be at least 32 bytes in production.', 503, 'MFA_KEY_WEAK');
    }
    return { key: crypto.createHash('sha256').update(explicitKey).digest(), version: 1 };
  }

  // Production MUST fail closed — never derive TOTP encryption keys from ADMIN_PASSWORD or DB URLs
  if (isProd) {
    throw createServiceError('ADMIN_MFA_ENCRYPTION_KEY is required in production for MFA operations.', 503, 'MFA_KEY_MISSING');
  }

  const fallbackSecret = String(
    env.ADMIN_SECURITY_HMAC_SECRET ||
    env.AUTH_SECRET ||
    env.SESSION_SECRET ||
    env.DATABASE_URL_UNPOOLED ||
    env.ADMIN_PASSWORD ||
    ''
  ).trim();

  if (!fallbackSecret) {
    throw createServiceError('No MFA encryption key material is configured.', 503, 'MFA_KEY_MISSING');
  }

  const derived = crypto.hkdfSync(
    'sha256',
    Buffer.from(fallbackSecret, 'utf8'),
    Buffer.from('cwp-admin-security-shield-v1', 'utf8'),
    Buffer.from('admin-totp-aes256gcm-v1', 'utf8'),
    32
  );
  return { key: Buffer.from(derived), version: 1 };
}

function encryptSecret(plaintextBase32, env = process.env) {
  const { key, version } = getEncryptionKey(env);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(String(plaintextBase32), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    ciphertext: encrypted.toString('base64'),
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    keyVersion: version,
  };
}

function decryptSecret({ secret_ciphertext, secret_iv, secret_tag }, env = process.env) {
  const { key } = getEncryptionKey(env);
  const iv = Buffer.from(secret_iv, 'base64');
  const tag = Buffer.from(secret_tag, 'base64');
  const ciphertext = Buffer.from(secret_ciphertext, 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return decrypted.toString('utf8');
}

function base32Encode(buf) {
  let bits = 0;
  let value = 0;
  let output = '';
  for (let i = 0; i < buf.length; i++) {
    value = (value << 8) | buf[i];
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

function base32Decode(str) {
  const clean = String(str || '').toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const out = [];
  for (let i = 0; i < clean.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(clean[i]);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

function generateTotpCodeForStep(secretBase32, stepCounter) {
  const key = base32Decode(secretBase32);
  const counterBuf = Buffer.alloc(8);
  const hi = Math.floor(stepCounter / 0x100000000);
  const lo = stepCounter >>> 0;
  counterBuf.writeUInt32BE(hi, 0);
  counterBuf.writeUInt32BE(lo, 4);

  const hmac = crypto.createHmac('sha1', key).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binCode =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  const otp = binCode % (10 ** TOTP_DIGITS);
  return String(otp).padStart(TOTP_DIGITS, '0');
}

function matchTotpCodeStep(secretBase32, candidateCode, nowMs = Date.now()) {
  const cleanCode = String(candidateCode || '').replace(/\s+/g, '');
  if (!/^\d{6}$/.test(cleanCode)) return null;
  const currentStep = Math.floor(nowMs / 1000 / TOTP_PERIOD_SECONDS);
  const candidateBuf = Buffer.from(cleanCode, 'utf8');

  for (let delta = -TOTP_WINDOW_STEPS; delta <= TOTP_WINDOW_STEPS; delta++) {
    const step = currentStep + delta;
    if (step < 0) continue;
    const expected = generateTotpCodeForStep(secretBase32, step);
    const expectedBuf = Buffer.from(expected, 'utf8');
    if (expectedBuf.length === candidateBuf.length && crypto.timingSafeEqual(expectedBuf, candidateBuf)) {
      return step;
    }
  }
  return null;
}

function buildOtpauthUri({ secretBase32, accountLabel, issuer = TOTP_ISSUER }) {
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(accountLabel)}`;
  const params = new URLSearchParams({
    secret: secretBase32,
    issuer,
    algorithm: 'SHA1',
    digits: String(TOTP_DIGITS),
    period: String(TOTP_PERIOD_SECONDS),
  });
  return `otpauth://totp/${label}?${params.toString()}`;
}

async function beginTotpEnrollment({ adminId }, client = null) {
  if (!adminId || !UUID_RE.test(String(adminId).trim())) {
    throw createServiceError('Valid adminId is required.', 400, 'INVALID_ADMIN_ID');
  }

  const execute = async (runner) => {
    const admin = await adminUsersRepo.findById(adminId, runner);
    if (!admin || !admin.is_active) {
      throw createServiceError('Administrator account not found or inactive.', 404, 'ADMIN_NOT_FOUND');
    }

    // Revoke any stale pending setups for this admin
    await runner.query(
      `UPDATE public.admin_totp_factors
       SET status = 'revoked', revoked_at = NOW(), revoked_by = 'superseded_pending'
       WHERE admin_id = $1 AND status = 'pending' AND revoked_at IS NULL`,
      [admin.id]
    );

    const secretBase32 = base32Encode(crypto.randomBytes(20)); // 160-bit secret
    const enc = encryptSecret(secretBase32);
    const accountLabel = admin.email || admin.username;

    const ins = await runner.query(
      `INSERT INTO public.admin_totp_factors (
         admin_id, secret_ciphertext, secret_iv, secret_tag, key_version,
         issuer, account_label, status
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'pending')
       RETURNING id, issuer, account_label, status, created_at`,
      [admin.id, enc.ciphertext, enc.iv, enc.tag, enc.keyVersion, TOTP_ISSUER, accountLabel]
    );

    return {
      factorId: ins.rows[0].id,
      issuer: ins.rows[0].issuer,
      accountLabel: ins.rows[0].account_label,
      secretManualEntry: secretBase32,
      otpauthUri: buildOtpauthUri({ secretBase32, accountLabel, issuer: TOTP_ISSUER }),
      periodSeconds: TOTP_PERIOD_SECONDS,
      digits: TOTP_DIGITS,
    };
  };

  if (client) return execute(client);
  return db.withTransaction(execute);
}

async function confirmTotpEnrollment({ adminId, factorId = null, code, username = null }, client = null) {
  if (!adminId || !UUID_RE.test(String(adminId).trim())) {
    throw createServiceError('Valid adminId is required.', 400, 'INVALID_ADMIN_ID');
  }

  const execute = async (runner) => {
    const admin = await adminUsersRepo.findById(adminId, runner);
    if (!admin || !admin.is_active) {
      throw createServiceError('Administrator account not found or inactive.', 404, 'ADMIN_NOT_FOUND');
    }

    const rateKey = username || admin.username;
    const rate = await persistentRateLimitService.checkAdminMfaRateLimit({ username: rateKey });
    if (!rate.allowed) {
      throw createServiceError(rate.error, rate.statusCode || 429, rate.code || 'RATE_LIMITED');
    }

    const res = factorId
      ? await runner.query(
        `SELECT * FROM public.admin_totp_factors
         WHERE id = $1 AND admin_id = $2 AND status = 'pending' AND revoked_at IS NULL
         FOR UPDATE`,
        [String(factorId).trim(), admin.id]
      )
      : await runner.query(
        `SELECT * FROM public.admin_totp_factors
         WHERE admin_id = $1 AND status = 'pending' AND revoked_at IS NULL
         ORDER BY created_at DESC LIMIT 1
         FOR UPDATE`,
        [admin.id]
      );

    const pending = res.rows[0];
    if (!pending) {
      throw createServiceError('No pending authenticator setup found. Start setup again.', 404, 'TOTP_PENDING_NOT_FOUND');
    }

    const secretBase32 = decryptSecret(pending);
    const matchedStep = matchTotpCodeStep(secretBase32, code);
    if (matchedStep === null) {
      await persistentRateLimitService.recordAdminMfaFailure({ username: rateKey });
      throw createServiceError('Invalid 6-digit authenticator code. Verify device clock and try again.', 400, 'TOTP_CODE_INVALID');
    }

    // Revoke any previous active factor before promoting pending -> active
    await runner.query(
      `UPDATE public.admin_totp_factors
       SET status = 'revoked', revoked_at = NOW(), revoked_by = 'replaced'
       WHERE admin_id = $1 AND status = 'active' AND revoked_at IS NULL`,
      [admin.id]
    );

    await runner.query(
      `UPDATE public.admin_totp_factors
       SET status = 'active', confirmed_at = NOW(), last_verified_step = $2
       WHERE id = $1`,
      [pending.id, matchedStep]
    );

    await runner.query(
      `UPDATE public.admin_users SET totp_enrolled = TRUE, updated_at = NOW() WHERE id = $1`,
      [admin.id]
    );

    await persistentRateLimitService.resetAdminMfaRateLimit({ username: rateKey });

    return {
      enrolled: true,
      factorId: pending.id,
      confirmedAt: new Date().toISOString(),
    };
  };

  if (client) return execute(client);
  return db.withTransaction(execute);
}

async function verifyTotpCode({ adminId, code, username = null }, client = null) {
  if (!adminId || !UUID_RE.test(String(adminId).trim())) {
    throw createServiceError('Valid adminId is required.', 400, 'INVALID_ADMIN_ID');
  }

  const execute = async (runner) => {
    const admin = await adminUsersRepo.findById(adminId, runner);
    if (!admin || !admin.is_active) {
      throw createServiceError('Administrator account not found or inactive.', 404, 'ADMIN_NOT_FOUND');
    }

    const rateKey = username || admin.username;
    const rate = await persistentRateLimitService.checkAdminMfaRateLimit({ username: rateKey });
    if (!rate.allowed) {
      throw createServiceError(rate.error, rate.statusCode || 429, rate.code || 'RATE_LIMITED');
    }

    const factorRes = await runner.query(
      `SELECT * FROM public.admin_totp_factors
       WHERE admin_id = $1 AND status = 'active' AND revoked_at IS NULL
       FOR UPDATE`,
      [admin.id]
    );
    const factor = factorRes.rows[0];
    if (!factor) {
      throw createServiceError('No active authenticator (TOTP) is enrolled.', 404, 'TOTP_NOT_ENROLLED');
    }

    const secretBase32 = decryptSecret(factor);
    const matchedStep = matchTotpCodeStep(secretBase32, code);
    if (matchedStep === null) {
      await persistentRateLimitService.recordAdminMfaFailure({ username: rateKey });
      return { valid: false, code: 'TOTP_CODE_INVALID', error: 'Invalid verification code.' };
    }

    // Strict single-use replay rejection per time-step
    const prevStep = factor.last_verified_step !== null && factor.last_verified_step !== undefined
      ? Number(factor.last_verified_step)
      : null;
    if (prevStep !== null && matchedStep <= prevStep) {
      await persistentRateLimitService.recordAdminMfaFailure({ username: rateKey });
      return {
        valid: false,
        code: 'TOTP_CODE_REPLAYED',
        error: 'This authenticator code was already used. Wait for the next code and try again.',
      };
    }

    await runner.query(
      `UPDATE public.admin_totp_factors SET last_verified_step = $2 WHERE id = $1`,
      [factor.id, matchedStep]
    );
    await persistentRateLimitService.resetAdminMfaRateLimit({ username: rateKey });

    return { valid: true, factorId: factor.id, step: matchedStep };
  };

  if (client) return execute(client);
  return db.withTransaction(execute);
}

async function disableTotp({ adminId, revokedBy = 'admin' }, client = null) {
  if (!adminId || !UUID_RE.test(String(adminId).trim())) {
    throw createServiceError('Valid adminId is required.', 400, 'INVALID_ADMIN_ID');
  }

  const execute = async (runner) => {
    const admin = await adminUsersRepo.findById(adminId, runner);
    if (!admin) {
      throw createServiceError('Administrator account not found.', 404, 'ADMIN_NOT_FOUND');
    }

    const passkeyRes = await runner.query(
      `SELECT COUNT(*)::int AS cnt FROM public.admin_webauthn_credentials
       WHERE admin_id = $1 AND revoked_at IS NULL`,
      [admin.id]
    );
    const hasPasskey = (passkeyRes.rows[0]?.cnt || 0) > 0;
    const globalMfaMode = String(process.env.ADMIN_MFA_ENFORCEMENT_MODE || 'optional').trim().toLowerCase();
    const mfaRequired = Boolean(admin.mfa_enforced) || globalMfaMode === 'required_all';

    if (mfaRequired && !hasPasskey) {
      throw createServiceError(
        'Cannot disable authenticator while MFA is enforced and no active passkey is enrolled.',
        409,
        'LAST_AUTH_METHOD_PROTECTED'
      );
    }

    await runner.query(
      `UPDATE public.admin_totp_factors
       SET status = 'revoked', revoked_at = NOW(), revoked_by = $2
       WHERE admin_id = $1 AND status IN ('active', 'pending') AND revoked_at IS NULL`,
      [admin.id, String(revokedBy || 'admin').slice(0, 100)]
    );
    await runner.query(
      `UPDATE public.admin_users SET totp_enrolled = FALSE, updated_at = NOW() WHERE id = $1`,
      [admin.id]
    );
    return { disabled: true };
  };

  if (client) return execute(client);
  return db.withTransaction(execute);
}

function generateSingleRecoveryCode() {
  const bytes = crypto.randomBytes(12);
  let raw = '';
  for (let i = 0; i < 12; i++) {
    raw += RECOVERY_ALPHABET[bytes[i] % RECOVERY_ALPHABET.length];
  }
  return `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}`;
}

function normalizeRecoveryCode(code) {
  return String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function hashRecoveryCode(adminId, code) {
  return sha256Hex(`cwp-rec-v1:${String(adminId).trim()}:${normalizeRecoveryCode(code)}`);
}

async function generateRecoveryCodes({ adminId, count = RECOVERY_CODE_COUNT }, client = null) {
  if (!adminId || !UUID_RE.test(String(adminId).trim())) {
    throw createServiceError('Valid adminId is required.', 400, 'INVALID_ADMIN_ID');
  }
  const safeCount = Math.min(Math.max(Number(count) || RECOVERY_CODE_COUNT, 6), 16);

  const execute = async (runner) => {
    const admin = await adminUsersRepo.findById(adminId, runner);
    if (!admin || !admin.is_active) {
      throw createServiceError('Administrator account not found or inactive.', 404, 'ADMIN_NOT_FOUND');
    }

    // Revoke all previous unused codes atomically
    await runner.query(
      `UPDATE public.admin_recovery_codes
       SET revoked_at = NOW()
       WHERE admin_id = $1 AND used_at IS NULL AND revoked_at IS NULL`,
      [admin.id]
    );

    const batchId = crypto.randomUUID();
    const plaintextCodes = [];
    for (let i = 0; i < safeCount; i++) {
      const code = generateSingleRecoveryCode();
      plaintextCodes.push(code);
      await runner.query(
        `INSERT INTO public.admin_recovery_codes (admin_id, batch_id, code_hash)
         VALUES ($1, $2, $3)`,
        [admin.id, batchId, hashRecoveryCode(admin.id, code)]
      );
    }

    await runner.query(
      `UPDATE public.admin_users SET recovery_codes_generated_at = NOW(), updated_at = NOW() WHERE id = $1`,
      [admin.id]
    );

    return {
      batchId,
      codes: plaintextCodes,
      count: plaintextCodes.length,
      generatedAt: new Date().toISOString(),
    };
  };

  if (client) return execute(client);
  return db.withTransaction(execute);
}

async function consumeRecoveryCode({ adminId, code, clientIp = null, username = null }, client = null) {
  if (!adminId || !UUID_RE.test(String(adminId).trim())) {
    throw createServiceError('Valid adminId is required.', 400, 'INVALID_ADMIN_ID');
  }
  const normalized = normalizeRecoveryCode(code);
  if (normalized.length < 8) {
    return { valid: false, code: 'RECOVERY_CODE_INVALID', error: 'Invalid recovery code.' };
  }

  const execute = async (runner) => {
    const admin = await adminUsersRepo.findById(adminId, runner);
    if (!admin || !admin.is_active) {
      throw createServiceError('Administrator account not found or inactive.', 404, 'ADMIN_NOT_FOUND');
    }

    const rateKey = username || admin.username;
    const rate = await persistentRateLimitService.checkAdminRecoveryRateLimit({
      clientIp: clientIp || 'unknown',
      username: rateKey,
    });
    if (!rate.allowed) {
      throw createServiceError(rate.error, rate.statusCode || 429, rate.code || 'RATE_LIMITED');
    }

    const codeHash = hashRecoveryCode(admin.id, code);
    // Atomic single-use update prevents concurrent double-consumption
    const upd = await runner.query(
      `UPDATE public.admin_recovery_codes
       SET used_at = NOW(), used_ip = $3
       WHERE admin_id = $1
         AND code_hash = $2
         AND used_at IS NULL
         AND revoked_at IS NULL
       RETURNING id, batch_id`,
      [admin.id, codeHash, clientIp ? String(clientIp).slice(0, 64) : null]
    );

    if (upd.rows.length !== 1) {
      await persistentRateLimitService.recordAdminRecoveryFailure({
        clientIp: clientIp || 'unknown',
        username: rateKey,
      });
      return { valid: false, code: 'RECOVERY_CODE_INVALID', error: 'Invalid or already used recovery code.' };
    }

    const remRes = await runner.query(
      `SELECT COUNT(*)::int AS cnt FROM public.admin_recovery_codes
       WHERE admin_id = $1 AND used_at IS NULL AND revoked_at IS NULL`,
      [admin.id]
    );

    return {
      valid: true,
      remainingCodes: remRes.rows[0]?.cnt || 0,
    };
  };

  if (client) return execute(client);
  return db.withTransaction(execute);
}

async function getMfaStatus(adminId, client = null) {
  if (!adminId || !UUID_RE.test(String(adminId).trim())) {
    return {
      passkeyCount: 0,
      hasBackupPasskey: false,
      totpEnrolled: false,
      totpConfirmedAt: null,
      recoveryCodesRemaining: 0,
      recoveryCodesGeneratedAt: null,
      strongAuthReady: false,
      ownerRecoveryReady: false,
    };
  }
  const runner = client || db;
  const [pkRes, totpRes, recRes, userRes] = await Promise.all([
    runner.query(
      `SELECT COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE is_backup = TRUE)::int AS backups
       FROM public.admin_webauthn_credentials
       WHERE admin_id = $1 AND revoked_at IS NULL`,
      [adminId]
    ),
    runner.query(
      `SELECT id, confirmed_at, account_label, issuer
       FROM public.admin_totp_factors
       WHERE admin_id = $1 AND status = 'active' AND revoked_at IS NULL
       LIMIT 1`,
      [adminId]
    ),
    runner.query(
      `SELECT COUNT(*)::int AS remaining
       FROM public.admin_recovery_codes
       WHERE admin_id = $1 AND used_at IS NULL AND revoked_at IS NULL`,
      [adminId]
    ),
    runner.query(
      `SELECT mfa_enforced, totp_enrolled, recovery_codes_generated_at, password_changed_at, password_algo
       FROM public.admin_users WHERE id = $1 LIMIT 1`,
      [adminId]
    ),
  ]);

  const passkeyCount = pkRes.rows[0]?.total || 0;
  const backupPasskeyCount = pkRes.rows[0]?.backups || 0;
  const activeTotp = totpRes.rows[0] || null;
  const recoveryCodesRemaining = recRes.rows[0]?.remaining || 0;
  const u = userRes.rows[0] || {};
  const strongAuthReady = passkeyCount > 0 || Boolean(activeTotp);
  const ownerRecoveryReady = (passkeyCount > 0 && Boolean(activeTotp) && recoveryCodesRemaining > 0) ||
    (passkeyCount >= 2 && recoveryCodesRemaining > 0);

  return {
    passkeyCount,
    backupPasskeyCount,
    hasBackupPasskey: backupPasskeyCount > 0 || passkeyCount >= 2,
    totpEnrolled: Boolean(activeTotp),
    totpConfirmedAt: activeTotp?.confirmed_at || null,
    totpLabel: activeTotp?.account_label || null,
    recoveryCodesRemaining,
    recoveryCodesGeneratedAt: u.recovery_codes_generated_at || null,
    mfaEnforced: Boolean(u.mfa_enforced),
    passwordChangedAt: u.password_changed_at || null,
    passwordAlgo: u.password_algo || 'scrypt',
    strongAuthReady,
    ownerRecoveryReady,
  };
}

module.exports = {
  TOTP_PERIOD_SECONDS,
  TOTP_DIGITS,
  RECOVERY_CODE_COUNT,
  generateTotpCodeForStep,
  matchTotpCodeStep,
  beginTotpEnrollment,
  confirmTotpEnrollment,
  verifyTotpCode,
  disableTotp,
  generateRecoveryCodes,
  consumeRecoveryCode,
  getMfaStatus,
};
