'use strict';

/**
 * Security & Anti-Bot Protection Service for Public Service Enquiry Endpoints.
 *
 * Controls:
 *  - Trusted-proxy-aware client IP extraction via proxyTrustService
 *  - Multi-instance PostgreSQL-backed rate limiting (reuses public.auth_rate_limits)
 *  - Cloudflare Turnstile server-side verification + SHA-256 replay protection (turnstileService)
 *  - Explicit non-production dev challenge token (HMAC-signed, expiring, single-use)
 *  - Fails closed in production if Turnstile secret is missing or test keys are used
 */

const crypto = require('node:crypto');
const authRateLimitsRepo = require('../db/repositories/authRateLimitsRepo');
const proxyTrustService = require('./proxyTrustService');
const turnstileService = require('./turnstileService');
const logger = require('../lib/logger');

const DEFAULT_LIMITS = Object.freeze({
  submitIpPerMin: Number(process.env.PUBLIC_ENQ_LIMIT_IP_MIN) || 5,
  submitIpPerHour: Number(process.env.PUBLIC_ENQ_LIMIT_IP_HOUR) || 20,
  submitPhonePerHour: Number(process.env.PUBLIC_ENQ_LIMIT_PHONE_HOUR) || 3,
  autocompleteIpPerMin: Number(process.env.PUBLIC_ENQ_LIMIT_AUTOCOMPLETE_MIN) || 60,
  geocodeIpPerMin: Number(process.env.PUBLIC_ENQ_LIMIT_GEOCODE_MIN) || 30,
  waClickIpPerMin: Number(process.env.PUBLIC_ENQ_LIMIT_WACLICK_MIN) || 20,
});

function sha256(value) {
  return turnstileService.sha256(value);
}

function getTurnstileConfig() {
  const base = turnstileService.getTurnstileConfig();
  const devBypassAllowed = !base.isProd && String(process.env.PUBLIC_ENQUIRY_DEV_CAPTCHA_BYPASS || '').toLowerCase() === 'true';
  return {
    provider: base.provider,
    configured: base.configured,
    siteKey: base.siteKey,
    secretKey: base.secretKey,
    isProd: base.isProd,
    devBypassAllowed,
  };
}

function getDevChallengeSecret() {
  return String(
    process.env.PUBLIC_ENQUIRY_DEV_SECRET ||
    process.env.SESSION_SECRET ||
    'cwp-dev-enquiry-challenge-key-local-only'
  );
}

/**
 * Issues a short-lived HMAC-signed single-use dev challenge token for non-production testing.
 * Never used in production (production strictly requires Cloudflare Turnstile).
 */
function issueDevChallengeToken() {
  const ts = Date.now();
  const nonce = crypto.randomBytes(12).toString('hex');
  const payload = `${ts}.${nonce}`;
  const sig = crypto.createHmac('sha256', getDevChallengeSecret()).update(payload).digest('hex');
  return `dev.${payload}.${sig}`;
}

function verifyDevChallengeToken(token) {
  if (!token || typeof token !== 'string') {
    return { ok: false, reason: 'missing_token' };
  }
  const parts = token.trim().split('.');
  if (parts.length !== 4 || parts[0] !== 'dev') {
    return { ok: false, reason: 'invalid_format' };
  }
  const [, tsStr, nonce, sig] = parts;
  const ts = Number(tsStr);
  if (!Number.isFinite(ts) || !/^[a-f0-9]{24}$/.test(nonce) || !/^[a-f0-9]{64}$/.test(sig)) {
    return { ok: false, reason: 'malformed_token' };
  }
  const ageMs = Date.now() - ts;
  if (ageMs < -60_000 || ageMs > 15 * 60_000) {
    return { ok: false, reason: 'token_expired' };
  }
  const expected = crypto.createHmac('sha256', getDevChallengeSecret()).update(`${tsStr}.${nonce}`).digest('hex');
  const a = Buffer.from(sig, 'hex');
  const b = Buffer.from(expected, 'hex');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { ok: false, reason: 'invalid_signature' };
  }
  return { ok: true, tokenHash: sha256(token) };
}

function getClientIp(req) {
  return String(proxyTrustService.getClientIp(req) || 'unknown').slice(0, 64);
}

/**
 * Checks and increments a persistent PostgreSQL rate limit bucket.
 * Returns { allowed: boolean, retryAfterSec: number, count: number }.
 */
async function checkAndConsumeBucket(bucketKey, { maxAttempts, windowMs, repo = authRateLimitsRepo }) {
  try {
    const row = await repo.incrementBucketAttempt({
      bucketKey,
      bucketType: 'public_enquiry',
      maxFails: maxAttempts + 1,
      cooldownMs: windowMs,
      windowResetMs: windowMs,
      ttlMs: windowMs * 2,
    });
    const count = Number(row?.attempt_count || 1);
    if (count > maxAttempts) {
      return {
        allowed: false,
        count,
        retryAfterSec: Math.max(1, Math.ceil(windowMs / 1000)),
      };
    }
    return { allowed: true, count, retryAfterSec: 0 };
  } catch (err) {
    logger.warn('public_enquiry_rate_limit_error', { error: err?.message || 'db_error' });
    return { allowed: true, count: 0, retryAfterSec: 0, degraded: true };
  }
}

/**
 * Reserves a challenge token hash in public.auth_rate_limits for replay protection.
 * Returns true if token is fresh, false if already used (replay detected).
 */
async function reserveTokenNonce(tokenHash, ttlMs = 10 * 60_000, repo = authRateLimitsRepo) {
  const key = `enq_nonce:${tokenHash.slice(0, 48)}`;
  try {
    if (repo && typeof repo.reserveNonce === 'function') {
      return await repo.reserveNonce({
        bucketKey: key,
        bucketType: 'public_enq_nonce',
        ttlMs,
        metadata: { purpose: 'anti_bot_replay' },
      });
    }
    const existing = await repo.getBucket(key);
    if (existing) {
      return false;
    }
    await repo.upsertBucket({
      bucketKey: key,
      bucketType: 'public_enq_nonce',
      attemptCount: 1,
      firstFailAt: new Date(),
      windowStart: new Date(),
      expiresAt: new Date(Date.now() + ttlMs),
      metadata: { purpose: 'anti_bot_replay' },
    });
    return true;
  } catch (err) {
    logger.warn('public_enquiry_nonce_error', { error: err?.message || 'db_error' });
    return true;
  }
}

/**
 * Verifies the anti-bot challenge token server-side.
 */
async function verifyChallengeToken(token, remoteIp, { repo = authRateLimitsRepo, fetchImpl = global.fetch } = {}) {
  const cfg = getTurnstileConfig();

  if (cfg.configured) {
    return turnstileService.verifyTurnstileToken({
      token,
      remoteIp,
      expectedAction: 'public_service_enquiry',
      fetchImpl,
      repo,
      noncePrefix: 'enq_nonce',
      ttlMs: 10 * 60_000,
    });
  }

  // Production MUST NEVER silently disable anti-bot verification
  if (cfg.isProd) {
    logger.error('public_enquiry_turnstile_unconfigured_prod', {});
    return {
      ok: false,
      statusCode: 503,
      error: 'Enquiry verification is temporarily unavailable. Please contact us directly.',
      code: 'CAPTCHA_NOT_CONFIGURED',
    };
  }

  // Explicit dev-only bypass (only when PUBLIC_ENQUIRY_DEV_CAPTCHA_BYPASS=true in non-production)
  if (cfg.devBypassAllowed) {
    return { ok: true, provider: 'dev_bypass' };
  }

  // Default non-production mode: require signed expiring single-use dev challenge token
  const devCheck = verifyDevChallengeToken(token);
  if (!devCheck.ok) {
    return {
      ok: false,
      statusCode: 400,
      error: 'Security verification token is missing, invalid, or expired. Please refresh the page and try again.',
      code: 'CAPTCHA_INVALID',
    };
  }
  const fresh = await reserveTokenNonce(devCheck.tokenHash, 15 * 60_000, repo);
  if (!fresh) {
    return {
      ok: false,
      statusCode: 400,
      error: 'Security verification token has already been used. Please try again.',
      code: 'CAPTCHA_REPLAY',
    };
  }
  return { ok: true, provider: 'dev_challenge' };
}

async function enforceSubmitRateLimits(clientIp, normalizedPhone, { repo = authRateLimitsRepo } = {}) {
  const ipHash = sha256(clientIp).slice(0, 24);
  const minCheck = await checkAndConsumeBucket(`enq_sub_ip_m:${ipHash}`, {
    maxAttempts: DEFAULT_LIMITS.submitIpPerMin,
    windowMs: 60_000,
    repo,
  });
  if (!minCheck.allowed) {
    return {
      allowed: false,
      retryAfterSec: minCheck.retryAfterSec,
      scope: 'ip_minute',
      error: 'Too many enquiry attempts. Please wait a minute and try again.',
    };
  }

  const hrCheck = await checkAndConsumeBucket(`enq_sub_ip_h:${ipHash}`, {
    maxAttempts: DEFAULT_LIMITS.submitIpPerHour,
    windowMs: 60 * 60_000,
    repo,
  });
  if (!hrCheck.allowed) {
    return {
      allowed: false,
      retryAfterSec: hrCheck.retryAfterSec,
      scope: 'ip_hour',
      error: 'Hourly enquiry limit reached from this network. Please try again later.',
    };
  }

  if (normalizedPhone) {
    const phoneHash = sha256(normalizedPhone).slice(0, 24);
    const phoneCheck = await checkAndConsumeBucket(`enq_sub_ph_h:${phoneHash}`, {
      maxAttempts: DEFAULT_LIMITS.submitPhonePerHour,
      windowMs: 60 * 60_000,
      repo,
    });
    if (!phoneCheck.allowed) {
      return {
        allowed: false,
        retryAfterSec: phoneCheck.retryAfterSec,
        scope: 'phone_hour',
        error: 'We have already received multiple enquiries for this mobile number recently. Our team will reach out shortly.',
      };
    }
  }

  return { allowed: true };
}

async function enforceReadRateLimit(clientIp, kind = 'autocomplete', { repo = authRateLimitsRepo } = {}) {
  const ipHash = sha256(clientIp).slice(0, 24);
  const maxAttempts = kind === 'geocode'
    ? DEFAULT_LIMITS.geocodeIpPerMin
    : (kind === 'waclick' ? DEFAULT_LIMITS.waClickIpPerMin : DEFAULT_LIMITS.autocompleteIpPerMin);
  return checkAndConsumeBucket(`enq_${kind}_ip_m:${ipHash}`, {
    maxAttempts,
    windowMs: 60_000,
    repo,
  });
}

module.exports = {
  DEFAULT_LIMITS,
  sha256,
  getTurnstileConfig,
  issueDevChallengeToken,
  verifyDevChallengeToken,
  getClientIp,
  verifyChallengeToken,
  enforceSubmitRateLimits,
  enforceReadRateLimit,
};
