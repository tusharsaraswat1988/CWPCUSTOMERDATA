'use strict';

/**
 * =========================================================================
 * CWP DATA APP - SHARED CLOUDFLARE TURNSTILE VERIFICATION SERVICE
 * =========================================================================
 * Shared by Public Enquiry & Admin Security Shield login/recovery paths.
 *
 * Security invariants:
 * - SHA-256 single-use replay protection in public.auth_rate_limits (TTL 600s).
 * - 4s AbortController timeout on Cloudflare siteverify calls.
 * - Action & allowed-hostname verification when returned by Turnstile.
 * - Never accepts Cloudflare dummy/test keys in production (NODE_ENV=production).
 * - Client IP normalized via proxyTrustService.
 * =========================================================================
 */

const crypto = require('node:crypto');
const authRateLimitsRepo = require('../db/repositories/authRateLimitsRepo');
const persistentRateLimitService = require('./persistentRateLimitService');
const proxyTrustService = require('./proxyTrustService');
const logger = require('../lib/logger');

const TURNSTILE_VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const TURNSTILE_TIMEOUT_MS = 4000;
const TURNSTILE_NONCE_TTL_MS = 600 * 1000; // 600s

const CLOUDFLARE_DUMMY_TEST_KEYS = new Set([
  '1x00000000000000000000aa',
  '2x00000000000000000000ab',
  '3x00000000000000000000ff',
  '1x0000000000000000000000000000000aa',
  '2x0000000000000000000000000000000aa',
  '3x0000000000000000000000000000000aa',
]);

function sha256(value) {
  return crypto.createHash('sha256').update(String(value || '')).digest('hex');
}

function isCloudflareTestKey(key) {
  const clean = String(key || '').trim().toLowerCase();
  if (!clean) return false;
  if (CLOUDFLARE_DUMMY_TEST_KEYS.has(clean)) return true;
  return /^[123]x0{15,}[a-z0-9]{0,4}$/i.test(clean);
}

function getTurnstileConfig({ modeEnvKey = 'ADMIN_TURNSTILE_MODE' } = {}) {
  const siteKey = String(
    process.env.TURNSTILE_SITE_KEY ||
    process.env.CLOUDFLARE_TURNSTILE_SITE_KEY ||
    ''
  ).trim();
  const secretKey = String(
    process.env.TURNSTILE_SECRET_KEY ||
    process.env.CLOUDFLARE_TURNSTILE_SECRET_KEY ||
    ''
  ).trim();
  const isProd = String(process.env.NODE_ENV || '').trim().toLowerCase() === 'production';
  const rawConfigured = Boolean(siteKey && secretKey);
  const testKeyRejectedInProd = isProd && (isCloudflareTestKey(siteKey) || isCloudflareTestKey(secretKey));
  if (testKeyRejectedInProd) {
    logger.error('turnstile_test_key_blocked_in_prod', {});
  }
  const configured = rawConfigured && !testKeyRejectedInProd;
  const rawMode = String(process.env[modeEnvKey] || 'off').trim().toLowerCase();
  const mode = (rawMode === 'adaptive' || rawMode === 'always') ? rawMode : 'off';

  return {
    provider: configured ? 'turnstile' : (isProd ? 'unconfigured_prod' : 'dev_challenge'),
    configured,
    siteKey: configured ? siteKey : null,
    secretKey: configured ? secretKey : null,
    isProd,
    mode,
    testKeyRejectedInProd,
    blockedByExternalConfig: isProd && mode !== 'off' && !configured,
  };
}

function resolveAllowedHostnames(allowedHostnames = null) {
  if (Array.isArray(allowedHostnames)) {
    const list = allowedHostnames.map((h) => String(h || '').trim().toLowerCase()).filter(Boolean);
    if (list.length > 0) return list;
  } else if (typeof allowedHostnames === 'string' && allowedHostnames.trim()) {
    const list = allowedHostnames.split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);
    if (list.length > 0) return list;
  }

  const allowedHostsEnv = String(process.env.TURNSTILE_ALLOWED_HOSTNAMES || '').trim();
  if (allowedHostsEnv) {
    return allowedHostsEnv.split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);
  }
  return [process.env.CUSTOM_DOMAIN, process.env.RAILWAY_PUBLIC_DOMAIN]
    .filter(Boolean)
    .map((h) => String(h).trim().toLowerCase());
}

async function reserveTurnstileNonce(rawToken, {
  prefix = 'ts_nonce',
  ttlMs = TURNSTILE_NONCE_TTL_MS,
  repo = authRateLimitsRepo,
} = {}) {
  const tokenHash = sha256(rawToken);
  if (typeof persistentRateLimitService.reserveTurnstileNonce === 'function' && (!repo || typeof repo.reserveNonce === 'function')) {
    return persistentRateLimitService.reserveTurnstileNonce(rawToken, { prefix, ttlMs, repo });
  }
  if (!repo || typeof repo.reserveNonce === 'function') {
    return persistentRateLimitService.reserveSingleUseNonce(rawToken, { prefix, ttlMs, repo: repo || authRateLimitsRepo });
  }

  // Compatibility path for custom test mock repos implementing getBucket + upsertBucket
  const bucketKey = `${prefix}:${tokenHash.slice(0, 48)}`;
  try {
    const existing = await repo.getBucket(bucketKey);
    if (existing) {
      return { ok: false, unavailable: false };
    }
    await repo.upsertBucket({
      bucketKey,
      bucketType: prefix,
      attemptCount: 1,
      firstFailAt: new Date(),
      windowStart: new Date(),
      expiresAt: new Date(Date.now() + ttlMs),
      metadata: { purpose: 'turnstile_replay_protection' },
    });
    return { ok: true, unavailable: false };
  } catch (err) {
    logger.error('turnstile_nonce_reserve_failed', { prefix, error: err?.message || 'db_error' });
    return { ok: false, unavailable: true };
  }
}

async function verifyTurnstileToken({
  token,
  remoteIp = 'unknown',
  expectedAction = null,
  allowedHostnames = null,
  fetchImpl = global.fetch,
  repo = authRateLimitsRepo,
  noncePrefix = 'ts_nonce',
  ttlMs = TURNSTILE_NONCE_TTL_MS,
  timeoutMs = TURNSTILE_TIMEOUT_MS,
} = {}) {
  const cfg = getTurnstileConfig();
  if (!cfg.configured) {
    return {
      ok: false,
      statusCode: 503,
      code: 'CAPTCHA_NOT_CONFIGURED',
      error: cfg.isProd
        ? 'Security verification is not configured.'
        : 'Turnstile keys are not configured.',
    };
  }

  const cleanToken = String(token || '').trim();
  if (!cleanToken) {
    return {
      ok: false,
      statusCode: 400,
      code: 'CAPTCHA_REQUIRED',
      error: 'Security verification is required. Please complete the check and try again.',
    };
  }

  const nonceRes = await reserveTurnstileNonce(cleanToken, { prefix: noncePrefix, ttlMs, repo });
  if (nonceRes.unavailable) {
    return {
      ok: false,
      statusCode: 503,
      code: 'CAPTCHA_UNAVAILABLE',
      error: 'Security verification service is temporarily unavailable. Please retry.',
    };
  }
  if (!nonceRes.ok) {
    return {
      ok: false,
      statusCode: 400,
      code: 'CAPTCHA_REPLAY',
      error: 'Security verification has already been used. Please refresh and try again.',
    };
  }

  if (typeof fetchImpl !== 'function') {
    return {
      ok: false,
      statusCode: 503,
      code: 'CAPTCHA_UNAVAILABLE',
      error: 'Security verification transport is unavailable. Please retry.',
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const normalizedIp = proxyTrustService.normalizeIp(remoteIp) || String(remoteIp || '').trim();

  try {
    const form = new URLSearchParams();
    form.set('secret', cfg.secretKey);
    form.set('response', cleanToken);
    if (normalizedIp && normalizedIp !== 'unknown') {
      form.set('remoteip', normalizedIp);
    }

    const verifyRes = await fetchImpl(TURNSTILE_VERIFY_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
      signal: controller.signal,
    });

    if (!verifyRes || (typeof verifyRes.ok === 'boolean' && !verifyRes.ok)) {
      logger.error('turnstile_http_error', { status: verifyRes ? verifyRes.status : 0 });
      return {
        ok: false,
        statusCode: 503,
        code: 'CAPTCHA_UNAVAILABLE',
        error: 'Security verification service is temporarily unavailable. Please retry.',
      };
    }

    const data = await verifyRes.json();
    if (!data || data.success !== true) {
      logger.warn('turnstile_verify_failed', {
        ipHash: sha256(normalizedIp || 'unknown').slice(0, 12),
        codes: data?.['error-codes'] || [],
      });
      return {
        ok: false,
        statusCode: 400,
        code: 'CAPTCHA_INVALID',
        error: 'Security verification failed or expired. Please try again.',
      };
    }

    if (expectedAction && data.action && String(data.action).trim() !== String(expectedAction).trim()) {
      logger.warn('turnstile_action_mismatch', {
        expected: String(expectedAction).slice(0, 40),
        actual: String(data.action).slice(0, 40),
      });
      return {
        ok: false,
        statusCode: 400,
        code: 'CAPTCHA_INVALID',
        error: 'Security verification action mismatch. Please refresh and try again.',
      };
    }

    const allowedHosts = resolveAllowedHostnames(allowedHostnames);
    if (allowedHosts.length > 0 && data.hostname && !allowedHosts.includes(String(data.hostname).trim().toLowerCase())) {
      logger.warn('turnstile_hostname_mismatch', {
        hostname: String(data.hostname).slice(0, 80),
      });
      return {
        ok: false,
        statusCode: 400,
        code: 'CAPTCHA_INVALID',
        error: 'Security verification hostname mismatch. Please try again.',
      };
    }

    return {
      ok: true,
      provider: 'turnstile',
      hostname: data.hostname || null,
      action: data.action || null,
    };
  } catch (err) {
    logger.error('turnstile_verify_error', {
      error: err?.name === 'AbortError' ? 'timeout' : (err?.message || 'verify_error'),
    });
    return {
      ok: false,
      statusCode: 503,
      code: 'CAPTCHA_UNAVAILABLE',
      error: 'Security verification service is temporarily unavailable. Please retry.',
    };
  } finally {
    clearTimeout(timer);
  }
}

module.exports = {
  TURNSTILE_VERIFY_URL,
  TURNSTILE_TIMEOUT_MS,
  TURNSTILE_NONCE_TTL_MS,
  sha256,
  isCloudflareTestKey,
  getTurnstileConfig,
  resolveAllowedHostnames,
  reserveTurnstileNonce,
  verifyTurnstileToken,
};
