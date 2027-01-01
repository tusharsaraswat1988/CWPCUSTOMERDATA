/**
 * =========================================================================
 * CWP DATA APP - PERSISTENT DISTRIBUTED RATE LIMIT & CHALLENGE SERVICE
 * =========================================================================
 * Backed exclusively by PostgreSQL `public.auth_rate_limits` via
 * `db/repositories/authRateLimitsRepo.js`.
 *
 * Security invariants:
 * - Survives process restarts and multi-instance Railway scaling.
 * - Uses atomic SQL upserts/deletes (no read-modify-write TOCTOU races).
 * - Fails closed (statusCode: 503, allowed: false) on DB unavailability.
 * - Trusted device cookies NEVER bypass rate limits, CAPTCHA, or MFA.
 * - Account-only bucket triggers adaptive CAPTCHA/Turnstile without
 *   indefinitely locking out the account from legitimate IPs.
 * =========================================================================
 */

'use strict';

const crypto = require('node:crypto');
const authRateLimitsRepo = require('../db/repositories/authRateLimitsRepo');
const proxyTrustService = require('./proxyTrustService');
const logger = require('../lib/logger');

const ADMIN_IP_ACCT_MAX_FAILS = 5;
const ADMIN_IP_ACCT_COOLDOWN_MS = 5 * 60 * 1000; // 5 minutes
const ADMIN_IP_MAX_FAILS = 10;
const ADMIN_IP_COOLDOWN_MS = 5 * 60 * 1000;
const ADMIN_MFA_MAX_FAILS = 5;
const ADMIN_MFA_COOLDOWN_MS = 5 * 60 * 1000;
const ADMIN_REC_MAX_FAILS = 5;
const ADMIN_REC_COOLDOWN_MS = 15 * 60 * 1000;
const ADMIN_ACCT_SOFT_CAPTCHA_THRESHOLD = 4;
const ADMIN_CAPTCHA_TRIGGER_THRESHOLD = 2;
const ADMIN_VOL_WINDOW_MS = 60 * 1000;
const ADMIN_VOL_MAX = 30;
const ADMIN_CAPTCHA_GEN_WINDOW_MS = 5 * 60 * 1000;
const ADMIN_CAPTCHA_GEN_MAX = 15;
const CAPTCHA_TTL_MS = 3 * 60 * 1000;
const STAFF_MAX_FAILS = 5;
const STAFF_COOLDOWN_MS = 5 * 60 * 1000;
const SMS_TEST_COOLDOWN_MS = 30 * 1000;

function sha256(value) {
  return crypto.createHash('sha256').update(String(value || '')).digest('hex');
}

function hashSegment(value) {
  return sha256(String(value || '').trim().toLowerCase()).slice(0, 32);
}

function normalizeIpKey(clientIp) {
  const normalized = proxyTrustService.normalizeIp(clientIp);
  return normalized || String(clientIp || 'unknown').trim().toLowerCase() || 'unknown';
}

function buildBucketKeys({ clientIp = 'unknown', username = 'admin', identifier = '', adminId = '' } = {}) {
  const ipHash = hashSegment(normalizeIpKey(clientIp));
  const userHash = hashSegment(username || 'admin');
  const identHash = hashSegment(identifier || '');
  const adminHash = hashSegment(adminId || 'unknown');
  return {
    admVol: `adm_vol:${ipHash}`,
    admIpAcct: `adm_ip_acct:${ipHash}:${userHash}`,
    admIp: `adm_ip:${ipHash}`,
    admAcct: `adm_acct:${userHash}`,
    admMfa: `adm_mfa:${userHash}`,
    admRec: `adm_rec:${ipHash}:${userHash}`,
    admCap: `adm_cap:${ipHash}`,
    stfIpAcct: `stf_ip_acct:${ipHash}:${identHash}`,
    smsTest: `sms_test:${adminHash}`,
  };
}

function evaluateLockBucket(rec, maxFails, nowMs) {
  if (!rec) return { locked: false, count: 0, recentlyLocked: false, remainingSec: 0 };
  const lockedUntilMs = rec.locked_until ? new Date(rec.locked_until).getTime() : 0;
  if (lockedUntilMs && nowMs < lockedUntilMs) {
    return {
      locked: true,
      remainingSec: Math.max(1, Math.ceil((lockedUntilMs - nowMs) / 1000)),
      count: Number(rec.attempt_count || 0),
      recentlyLocked: true,
    };
  }
  if (lockedUntilMs && nowMs >= lockedUntilMs) {
    return {
      locked: false,
      remainingSec: 0,
      count: Math.max(ADMIN_CAPTCHA_TRIGGER_THRESHOLD, Math.floor(maxFails / 2)),
      recentlyLocked: true,
    };
  }
  return {
    locked: false,
    remainingSec: 0,
    count: Number(rec.attempt_count || 0),
    recentlyLocked: Boolean(rec.recently_locked),
  };
}

function progressiveDelayForCount(failCount) {
  if (failCount === 2) return 250;
  if (failCount === 3) return 500;
  if (failCount >= 4) return 900;
  return 0;
}

function failClosedUnavailable(reason = 'rate_limit_store_unavailable') {
  return {
    allowed: false,
    unavailable: true,
    statusCode: 503,
    retryAfterSec: 30,
    remainingSec: 30,
    captchaRequired: true,
    reason,
    code: 'RATE_LIMIT_STORE_UNAVAILABLE',
    error: 'Authentication rate-limit verification is temporarily unavailable. Please retry shortly.',
  };
}

async function checkAdminLoginRateLimit({ clientIp = 'unknown', username = 'admin', repo = authRateLimitsRepo } = {}) {
  const keys = buildBucketKeys({ clientIp, username });
  const nowMs = Date.now();

  try {
    // 1. Atomic fixed-window request volume per IP
    const volRow = await repo.checkAndIncrementFixedWindow({
      bucketKey: keys.admVol,
      bucketType: 'adm_vol',
      windowMs: ADMIN_VOL_WINDOW_MS,
      ttlMs: ADMIN_VOL_WINDOW_MS * 2,
    });
    const volCount = Number(volRow?.attempt_count || 1);
    if (volCount > ADMIN_VOL_MAX) {
      const winStartMs = volRow?.window_start ? new Date(volRow.window_start).getTime() : nowMs;
      const retryAfterSec = Math.max(10, Math.ceil((winStartMs + ADMIN_VOL_WINDOW_MS - nowMs) / 1000));
      return {
        allowed: false,
        statusCode: 429,
        retryAfterSec,
        remainingSec: retryAfterSec,
        captchaRequired: true,
        reason: 'volume_limit',
        error: `Too many requests. Please wait ${retryAfterSec} seconds before trying again.`,
      };
    }

    // 2. IP + Account bucket
    const ipAcctRec = await repo.getBucket(keys.admIpAcct);
    const ipAcctStatus = evaluateLockBucket(ipAcctRec, ADMIN_IP_ACCT_MAX_FAILS, nowMs);
    if (ipAcctStatus.locked) {
      return {
        allowed: false,
        statusCode: 429,
        retryAfterSec: ipAcctStatus.remainingSec,
        remainingSec: ipAcctStatus.remainingSec,
        captchaRequired: true,
        reason: 'ip_account_lockout',
        error: `Too many failed login attempts. Please try again in ${Math.ceil(ipAcctStatus.remainingSec / 60)} minute(s).`,
      };
    }

    // 3. IP-level bucket
    const ipRec = await repo.getBucket(keys.admIp);
    const ipStatus = evaluateLockBucket(ipRec, ADMIN_IP_MAX_FAILS, nowMs);
    if (ipStatus.locked) {
      return {
        allowed: false,
        statusCode: 429,
        retryAfterSec: ipStatus.remainingSec,
        remainingSec: ipStatus.remainingSec,
        captchaRequired: true,
        reason: 'ip_lockout',
        error: `Too many failed login attempts from this network. Please try again in ${Math.ceil(ipStatus.remainingSec / 60)} minute(s).`,
      };
    }

    // 4. Account-level soft risk (escalates to adaptive CAPTCHA/Turnstile; never locks out other IPs)
    const acctRec = await repo.getBucket(keys.admAcct);
    const acctCount = acctRec ? Number(acctRec.attempt_count || 0) : 0;

    const captchaRequired =
      ipAcctStatus.count >= ADMIN_CAPTCHA_TRIGGER_THRESHOLD ||
      ipAcctStatus.recentlyLocked ||
      ipStatus.count >= 4 ||
      volCount >= 12 ||
      acctCount >= ADMIN_ACCT_SOFT_CAPTCHA_THRESHOLD;

    return {
      allowed: true,
      captchaRequired,
      progressiveDelayMs: progressiveDelayForCount(ipAcctStatus.count),
      failCount: ipAcctStatus.count,
      persistent: true,
    };
  } catch (err) {
    logger.error('persistent_rate_limit_check_failed', { error: err?.message || 'db_error' });
    return failClosedUnavailable();
  }
}

async function recordAdminLoginFailure({ clientIp = 'unknown', username = 'admin', repo = authRateLimitsRepo } = {}) {
  const keys = buildBucketKeys({ clientIp, username });
  try {
    const ipAcct = await repo.incrementAuthRateLimitAttempt({
      bucketKey: keys.admIpAcct,
      bucketType: 'adm_ip_acct',
      maxFails: ADMIN_IP_ACCT_MAX_FAILS,
      cooldownMs: ADMIN_IP_ACCT_COOLDOWN_MS,
      windowResetMs: ADMIN_IP_ACCT_COOLDOWN_MS * 2,
      ttlMs: ADMIN_IP_ACCT_COOLDOWN_MS * 3,
    });
    await repo.incrementAuthRateLimitAttempt({
      bucketKey: keys.admIp,
      bucketType: 'adm_ip',
      maxFails: ADMIN_IP_MAX_FAILS,
      cooldownMs: ADMIN_IP_COOLDOWN_MS,
      windowResetMs: ADMIN_IP_COOLDOWN_MS * 2,
      ttlMs: ADMIN_IP_COOLDOWN_MS * 3,
    });
    await repo.incrementAuthRateLimitAttempt({
      bucketKey: keys.admAcct,
      bucketType: 'adm_acct',
      maxFails: 999999,
      cooldownMs: ADMIN_IP_ACCT_COOLDOWN_MS * 2,
      windowResetMs: ADMIN_IP_ACCT_COOLDOWN_MS * 2,
      ttlMs: ADMIN_IP_ACCT_COOLDOWN_MS * 4,
    });

    const count = Number(ipAcct?.attempt_count || 1);
    const lockedUntilMs = ipAcct?.locked_until ? new Date(ipAcct.locked_until).getTime() : 0;
    const locked = Boolean(lockedUntilMs && lockedUntilMs > Date.now());
    const remainingSec = locked ? Math.max(1, Math.ceil((lockedUntilMs - Date.now()) / 1000)) : 0;

    return {
      ipAcctCount: count,
      locked,
      remainingSec,
      retryAfterSec: remainingSec,
      captchaRequired: count >= ADMIN_CAPTCHA_TRIGGER_THRESHOLD || locked,
    };
  } catch (err) {
    logger.error('persistent_rate_limit_record_failed', { error: err?.message || 'db_error' });
    return {
      ipAcctCount: ADMIN_IP_ACCT_MAX_FAILS,
      locked: false,
      unavailable: true,
      statusCode: 503,
      captchaRequired: true,
    };
  }
}

async function resetAdminLoginRateLimit({ clientIp = 'unknown', username = 'admin', repo = authRateLimitsRepo } = {}) {
  const keys = buildBucketKeys({ clientIp, username });
  try {
    await repo.deleteBucket(keys.admIpAcct);
    await repo.deleteBucket(keys.admAcct);
  } catch (err) {
    logger.warn('persistent_rate_limit_reset_failed', { error: err?.message || 'db_error' });
  }
}

async function checkAdminMfaRateLimit({ username = 'admin', repo = authRateLimitsRepo } = {}) {
  const keys = buildBucketKeys({ username });
  const nowMs = Date.now();
  try {
    const rec = await repo.getBucket(keys.admMfa);
    const st = evaluateLockBucket(rec, ADMIN_MFA_MAX_FAILS, nowMs);
    if (st.locked) {
      return {
        allowed: false,
        statusCode: 429,
        retryAfterSec: st.remainingSec,
        remainingSec: st.remainingSec,
        error: `Too many verification attempts. Please wait ${Math.ceil(st.remainingSec / 60)} minute(s).`,
      };
    }
    return { allowed: true, failCount: st.count, progressiveDelayMs: progressiveDelayForCount(st.count) };
  } catch (err) {
    logger.error('persistent_mfa_rate_limit_failed', { error: err?.message || 'db_error' });
    return failClosedUnavailable();
  }
}

async function recordAdminMfaFailure({ username = 'admin', repo = authRateLimitsRepo } = {}) {
  const keys = buildBucketKeys({ username });
  try {
    const row = await repo.incrementAuthRateLimitAttempt({
      bucketKey: keys.admMfa,
      bucketType: 'adm_mfa',
      maxFails: ADMIN_MFA_MAX_FAILS,
      cooldownMs: ADMIN_MFA_COOLDOWN_MS,
      windowResetMs: ADMIN_MFA_COOLDOWN_MS * 2,
      ttlMs: ADMIN_MFA_COOLDOWN_MS * 3,
    });
    const lockedUntilMs = row?.locked_until ? new Date(row.locked_until).getTime() : 0;
    const locked = Boolean(lockedUntilMs && lockedUntilMs > Date.now());
    return {
      count: Number(row?.attempt_count || 1),
      locked,
      remainingSec: locked ? Math.max(1, Math.ceil((lockedUntilMs - Date.now()) / 1000)) : 0,
    };
  } catch (err) {
    logger.error('persistent_mfa_record_failed', { error: err?.message || 'db_error' });
    return { count: ADMIN_MFA_MAX_FAILS, locked: true, unavailable: true, remainingSec: 30 };
  }
}

async function resetAdminMfaRateLimit({ username = 'admin', repo = authRateLimitsRepo } = {}) {
  const keys = buildBucketKeys({ username });
  try {
    await repo.deleteBucket(keys.admMfa);
  } catch (_) {}
}

async function checkAdminRecoveryRateLimit({ clientIp = 'unknown', username = 'admin', repo = authRateLimitsRepo } = {}) {
  const keys = buildBucketKeys({ clientIp, username });
  const nowMs = Date.now();
  try {
    const rec = await repo.getBucket(keys.admRec);
    const st = evaluateLockBucket(rec, ADMIN_REC_MAX_FAILS, nowMs);
    if (st.locked) {
      return {
        allowed: false,
        statusCode: 429,
        retryAfterSec: st.remainingSec,
        remainingSec: st.remainingSec,
        error: `Too many recovery attempts. Please wait ${Math.ceil(st.remainingSec / 60)} minute(s).`,
      };
    }
    return { allowed: true, failCount: st.count };
  } catch (err) {
    logger.error('persistent_recovery_rate_limit_failed', { error: err?.message || 'db_error' });
    return failClosedUnavailable();
  }
}

async function recordAdminRecoveryFailure({ clientIp = 'unknown', username = 'admin', repo = authRateLimitsRepo } = {}) {
  const keys = buildBucketKeys({ clientIp, username });
  try {
    const row = await repo.incrementAuthRateLimitAttempt({
      bucketKey: keys.admRec,
      bucketType: 'adm_rec',
      maxFails: ADMIN_REC_MAX_FAILS,
      cooldownMs: ADMIN_REC_COOLDOWN_MS,
      windowResetMs: ADMIN_REC_COOLDOWN_MS * 2,
      ttlMs: ADMIN_REC_COOLDOWN_MS * 3,
    });
    const lockedUntilMs = row?.locked_until ? new Date(row.locked_until).getTime() : 0;
    const locked = Boolean(lockedUntilMs && lockedUntilMs > Date.now());
    return {
      count: Number(row?.attempt_count || 1),
      locked,
      remainingSec: locked ? Math.max(1, Math.ceil((lockedUntilMs - Date.now()) / 1000)) : 0,
    };
  } catch (err) {
    logger.error('persistent_recovery_record_failed', { error: err?.message || 'db_error' });
    return { count: ADMIN_REC_MAX_FAILS, locked: true, unavailable: true, remainingSec: 60 };
  }
}

async function checkStaffLoginRateLimit({ clientIp = 'unknown', identifier = '', repo = authRateLimitsRepo } = {}) {
  const keys = buildBucketKeys({ clientIp, identifier });
  const nowMs = Date.now();
  try {
    const rec = await repo.getBucket(keys.stfIpAcct);
    const st = evaluateLockBucket(rec, STAFF_MAX_FAILS, nowMs);
    if (st.locked) {
      return {
        allowed: false,
        statusCode: 429,
        retryAfterSec: st.remainingSec,
        remainingSec: st.remainingSec,
        error: `Too many failed attempts. Please try again after ${Math.ceil(st.remainingSec / 60)} minutes. (Account temporarily locked for security)`,
      };
    }
    return { allowed: true, failCount: st.count };
  } catch (err) {
    logger.error('persistent_staff_rate_limit_failed', { error: err?.message || 'db_error' });
    return failClosedUnavailable();
  }
}

async function recordStaffLoginFailure({ clientIp = 'unknown', identifier = '', repo = authRateLimitsRepo } = {}) {
  const keys = buildBucketKeys({ clientIp, identifier });
  try {
    const row = await repo.incrementAuthRateLimitAttempt({
      bucketKey: keys.stfIpAcct,
      bucketType: 'stf_ip_acct',
      maxFails: STAFF_MAX_FAILS,
      cooldownMs: STAFF_COOLDOWN_MS,
      windowResetMs: STAFF_COOLDOWN_MS,
      ttlMs: STAFF_COOLDOWN_MS * 2,
    });
    const lockedUntilMs = row?.locked_until ? new Date(row.locked_until).getTime() : 0;
    const locked = Boolean(lockedUntilMs && lockedUntilMs > Date.now());
    return {
      count: Number(row?.attempt_count || 1),
      locked,
      remainingSec: locked ? Math.max(1, Math.ceil((lockedUntilMs - Date.now()) / 1000)) : 0,
    };
  } catch (err) {
    logger.error('persistent_staff_record_failed', { error: err?.message || 'db_error' });
    return { count: STAFF_MAX_FAILS, locked: true, unavailable: true, remainingSec: 30 };
  }
}

async function resetStaffLoginRateLimit({ clientIp = 'unknown', identifier = '', repo = authRateLimitsRepo } = {}) {
  const keys = buildBucketKeys({ clientIp, identifier });
  try {
    await repo.deleteBucket(keys.stfIpAcct);
  } catch (_) {}
}

async function checkSmsTestCooldown({ adminId = 'admin', cooldownMs = SMS_TEST_COOLDOWN_MS, repo = authRateLimitsRepo } = {}) {
  const keys = buildBucketKeys({ adminId });
  const nowMs = Date.now();
  try {
    const existing = await repo.getBucket(keys.smsTest);
    if (existing) {
      const expMs = new Date(existing.expires_at).getTime();
      if (expMs > nowMs) {
        const retryAfterSec = Math.max(1, Math.ceil((expMs - nowMs) / 1000));
        return {
          allowed: false,
          statusCode: 429,
          retryAfterSec,
          error: `Please wait ${retryAfterSec}s before sending another test SMS.`,
        };
      }
    }
    await repo.upsertBucket({
      bucketKey: keys.smsTest,
      bucketType: 'sms_test',
      attemptCount: 1,
      firstFailAt: new Date(nowMs),
      windowStart: new Date(nowMs),
      expiresAt: new Date(nowMs + cooldownMs),
      metadata: { purpose: 'sms_test_cooldown' },
    });
    return { allowed: true, retryAfterSec: 0 };
  } catch (err) {
    logger.error('persistent_sms_cooldown_failed', { error: err?.message || 'db_error' });
    return failClosedUnavailable();
  }
}

function hashCaptchaAnswer(challengeId, answer) {
  return crypto.createHash('sha256').update(`${challengeId}:${String(answer).trim()}`).digest('hex');
}

async function generateCaptchaChallenge({ clientIp = 'unknown', username = 'admin', repo = authRateLimitsRepo } = {}) {
  const ip = normalizeIpKey(clientIp);
  const user = String(username || 'admin').trim().toLowerCase() || 'admin';
  const keys = buildBucketKeys({ clientIp: ip, username: user });

  try {
    const genRow = await repo.checkAndIncrementFixedWindow({
      bucketKey: keys.admCap,
      bucketType: 'adm_cap',
      windowMs: ADMIN_CAPTCHA_GEN_WINDOW_MS,
      ttlMs: ADMIN_CAPTCHA_GEN_WINDOW_MS * 2,
    });
    if (Number(genRow?.attempt_count || 1) > ADMIN_CAPTCHA_GEN_MAX) {
      return {
        success: false,
        rateLimited: true,
        statusCode: 429,
        error: 'Too many security challenges requested. Please wait a few minutes.',
      };
    }

    const opIdx = crypto.randomInt(0, 3);
    let a;
    let b;
    let answer;
    let prompt;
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
    const nowMs = Date.now();
    await repo.upsertBucket({
      bucketKey: `adm_cap_chal:${challengeId}`,
      bucketType: 'adm_cap_chal',
      attemptCount: 0,
      firstFailAt: new Date(nowMs),
      windowStart: new Date(nowMs),
      expiresAt: new Date(nowMs + CAPTCHA_TTL_MS),
      metadata: {
        answerHash: hashCaptchaAnswer(challengeId, answer),
        ipHash: hashSegment(ip),
        userHash: hashSegment(user),
      },
    });

    return {
      success: true,
      challengeId,
      prompt,
      expiresInSec: Math.floor(CAPTCHA_TTL_MS / 1000),
    };
  } catch (err) {
    logger.error('persistent_captcha_gen_failed', { error: err?.message || 'db_error' });
    return {
      success: false,
      unavailable: true,
      statusCode: 503,
      error: 'Security challenge service is temporarily unavailable.',
    };
  }
}

async function verifyCaptchaChallenge({ challengeId, answer, clientIp = 'unknown', username = 'admin', repo = authRateLimitsRepo } = {}) {
  const id = String(challengeId || '').trim();
  const ans = String(answer === undefined || answer === null ? '' : answer).trim();
  const ipHash = hashSegment(normalizeIpKey(clientIp));
  const userHash = hashSegment(String(username || 'admin').trim().toLowerCase() || 'admin');

  if (!id || !ans) {
    return { valid: false, reason: 'missing', error: 'Please solve the security verification challenge.' };
  }

  try {
    // Atomic single-use fetch-and-delete (zero TOCTOU replay race)
    const rec = await repo.consumeBucketOnce(`adm_cap_chal:${id}`);
    if (!rec || !rec.metadata) {
      return { valid: false, reason: 'invalid_or_replayed', error: 'Security challenge expired or already used. Please solve the new challenge.' };
    }

    const meta = rec.metadata;
    if (meta.ipHash !== ipHash || meta.userHash !== userHash) {
      return { valid: false, reason: 'context_mismatch', error: 'Security challenge context mismatch. Please try again.' };
    }

    const actualHash = hashCaptchaAnswer(id, ans);
    const actualBuf = Buffer.from(actualHash, 'hex');
    const expectedBuf = Buffer.from(String(meta.answerHash || ''), 'hex');
    if (actualBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(actualBuf, expectedBuf)) {
      return { valid: false, reason: 'wrong_answer', error: 'Incorrect security challenge answer. Please try again.' };
    }

    return { valid: true };
  } catch (err) {
    logger.error('persistent_captcha_verify_failed', { error: err?.message || 'db_error' });
    return { valid: false, reason: 'store_unavailable', unavailable: true, statusCode: 503, error: 'Security verification service is temporarily unavailable.' };
  }
}

async function reserveSingleUseNonce(rawNonce, { prefix = 'adm_nonce', ttlMs = 10 * 60 * 1000, repo = authRateLimitsRepo } = {}) {
  const hash = sha256(rawNonce);
  const bucketKey = `${prefix}:${hash.slice(0, 48)}`;
  try {
    const fresh = await repo.reserveNonce({
      bucketKey,
      bucketType: prefix,
      ttlMs,
      metadata: { purpose: 'single_use_nonce' },
    });
    return { ok: fresh, unavailable: false };
  } catch (err) {
    logger.error('persistent_nonce_reserve_failed', { prefix, error: err?.message || 'db_error' });
    return { ok: false, unavailable: true };
  }
}

async function purgeExpired({ repo = authRateLimitsRepo } = {}) {
  try {
    return await repo.purgeExpired();
  } catch (err) {
    logger.warn('persistent_rate_limit_purge_failed', { error: err?.message || 'db_error' });
    return 0;
  }
}

module.exports = {
  ADMIN_IP_ACCT_MAX_FAILS,
  ADMIN_IP_ACCT_COOLDOWN_MS,
  ADMIN_IP_MAX_FAILS,
  ADMIN_IP_COOLDOWN_MS,
  ADMIN_MFA_MAX_FAILS,
  ADMIN_MFA_COOLDOWN_MS,
  ADMIN_REC_MAX_FAILS,
  ADMIN_REC_COOLDOWN_MS,
  ADMIN_VOL_WINDOW_MS,
  ADMIN_VOL_MAX,
  CAPTCHA_TTL_MS,
  STAFF_MAX_FAILS,
  STAFF_COOLDOWN_MS,
  SMS_TEST_COOLDOWN_MS,
  sha256,
  hashSegment,
  buildBucketKeys,
  checkAdminLoginRateLimit,
  recordAdminLoginFailure,
  resetAdminLoginRateLimit,
  checkAdminMfaRateLimit,
  recordAdminMfaFailure,
  resetAdminMfaRateLimit,
  checkAdminRecoveryRateLimit,
  recordAdminRecoveryFailure,
  checkStaffLoginRateLimit,
  recordStaffLoginFailure,
  resetStaffLoginRateLimit,
  checkSmsTestCooldown,
  generateCaptchaChallenge,
  verifyCaptchaChallenge,
  reserveSingleUseNonce,
  purgeExpired,
};
