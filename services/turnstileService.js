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
 * - Strict fail-closed action & exact allowed-hostname verification.
 * - Production verification requires an authoritative allowed-hostname policy.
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
const VALID_TURNSTILE_MODES = new Set(['off', 'adaptive', 'always']);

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

/**
 * Safely normalizes an exact hostname value.
 * Rejects wildcards, protocols, paths, ports, whitespace, leading/trailing dots,
 * and malformed labels. Never permits substring or suffix matching.
 */
function normalizeHostname(raw) {
  if (typeof raw !== 'string') return '';
  const clean = raw.trim().toLowerCase();
  if (!clean) return '';
  if (clean.includes('*') || clean.includes('/') || clean.includes(':') || clean.includes('?') || clean.includes('#') || /\s/.test(clean)) {
    return '';
  }
  if (clean.startsWith('.') || clean.endsWith('.') || clean.includes('..')) {
    return '';
  }
  if (clean === 'localhost') return 'localhost';
  // Valid RFC 1123 hostname (at least one dot for non-localhost FQDNs)
  if (!clean.includes('.')) return '';
  const labels = clean.split('.');
  if (labels.some((l) => !l || l.length > 63 || !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(l))) {
    return '';
  }
  if (clean.length > 253) return '';
  return clean;
}

function resolveAllowedHostnames(allowedHostnames = null) {
  const parseList = (items) => {
    const out = [];
    for (const item of items) {
      const normalized = normalizeHostname(String(item || ''));
      if (normalized && !out.includes(normalized)) {
        out.push(normalized);
      }
    }
    return out;
  };

  if (Array.isArray(allowedHostnames)) {
    return parseList(allowedHostnames);
  }
  if (typeof allowedHostnames === 'string' && allowedHostnames.trim()) {
    return parseList(allowedHostnames.split(','));
  }

  const allowedHostsEnv = String(process.env.TURNSTILE_ALLOWED_HOSTNAMES || '').trim();
  if (allowedHostsEnv) {
    return parseList(allowedHostsEnv.split(','));
  }
  return parseList([process.env.CUSTOM_DOMAIN, process.env.RAILWAY_PUBLIC_DOMAIN].filter(Boolean));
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
  const partialConfig = Boolean(siteKey) !== Boolean(secretKey);
  const testKeyRejectedInProd = isProd && (isCloudflareTestKey(siteKey) || isCloudflareTestKey(secretKey));
  if (testKeyRejectedInProd) {
    logger.error('turnstile_test_key_blocked_in_prod', {});
  }
  const allowedHostnames = resolveAllowedHostnames();
  const hostnamePolicyConfigured = allowedHostnames.length > 0;
  const rawAllowedHostsEnv = String(process.env.TURNSTILE_ALLOWED_HOSTNAMES || '').trim();
  const invalidHostnamePolicy = Boolean(rawAllowedHostsEnv && !hostnamePolicyConfigured);
  const configured = rawConfigured && !testKeyRejectedInProd;

  const rawMode = String(process.env[modeEnvKey] ?? '').trim().toLowerCase();
  const invalidMode = Boolean(rawMode && !VALID_TURNSTILE_MODES.has(rawMode));
  const mode = VALID_TURNSTILE_MODES.has(rawMode) ? rawMode : 'off';
  const hostnamePolicyMissingInProd = isProd && !hostnamePolicyConfigured;

  return {
    provider: configured ? 'turnstile' : (isProd ? 'unconfigured_prod' : 'dev_challenge'),
    configured,
    partialConfig,
    siteKey: configured ? siteKey : null,
    secretKey: configured ? secretKey : null,
    isProd,
    mode,
    invalidMode,
    allowedHostnames,
    hostnamePolicyConfigured,
    invalidHostnamePolicy,
    hostnamePolicyMissingInProd,
    testKeyRejectedInProd,
    blockedByExternalConfig: isProd && mode !== 'off' && (!configured || hostnamePolicyMissingInProd),
  };
}

/**
 * Returns a sanitized, secret-free status snapshot for the Security Center UI.
 * Clearly separates provider configuration from active enforcement mode.
 */
function getTurnstileStatus({ modeEnvKey = 'ADMIN_TURNSTILE_MODE' } = {}) {
  const cfg = getTurnstileConfig({ modeEnvKey });

  let provider = 'none';
  let providerLabel = 'Not Configured';
  if (cfg.configured) {
    provider = 'turnstile';
    providerLabel = 'Cloudflare Turnstile';
  } else if (!cfg.isProd) {
    provider = 'dev_challenge';
    providerLabel = 'Dev Challenge (Non-Prod)';
  }

  let configurationState = 'not_configured';
  let configurationLabel = 'Not Configured';
  const configIssues = [];
  if (cfg.testKeyRejectedInProd) configIssues.push('dummy_test_key_in_prod');
  if (cfg.partialConfig) configIssues.push('partial_credentials');
  if (cfg.invalidMode) configIssues.push('invalid_mode');
  if (cfg.invalidHostnamePolicy) configIssues.push('invalid_hostname_policy');
  if (cfg.isProd && cfg.configured && cfg.hostnamePolicyMissingInProd) configIssues.push('missing_hostname_policy');

  if (configIssues.length > 0) {
    configurationState = 'invalid';
    configurationLabel = 'Configuration Invalid';
  } else if (cfg.configured) {
    configurationState = 'configured';
    configurationLabel = 'Configured';
  }

  const modeLabel = cfg.mode === 'adaptive' ? 'Adaptive' : (cfg.mode === 'always' ? 'Always On' : 'Off');

  let status = 'not_configured';
  let statusLabel = 'Not Configured';
  if (configurationState === 'invalid') {
    status = 'config_invalid';
    statusLabel = 'Configuration Invalid';
  } else if (cfg.mode === 'off') {
    status = cfg.configured ? 'disabled' : 'not_configured';
    statusLabel = cfg.configured ? 'Disabled' : 'Not Configured';
  } else if (!cfg.configured) {
    status = cfg.isProd ? 'not_configured' : 'adaptive_enabled';
    statusLabel = cfg.isProd ? 'Not Configured' : 'Dev Challenge Active';
  } else if (cfg.mode === 'adaptive') {
    status = 'adaptive_enabled';
    statusLabel = 'Enabled (Adaptive)';
  } else if (cfg.mode === 'always') {
    status = 'always_enabled';
    statusLabel = 'Enabled (Always On)';
  }

  return {
    provider,
    providerLabel,
    mode: cfg.mode,
    modeLabel,
    configured: cfg.configured,
    configurationState,
    configurationLabel,
    status,
    statusLabel,
    hostnamePolicyConfigured: cfg.hostnamePolicyConfigured,
    testKeyRejectedInProd: cfg.testKeyRejectedInProd,
    blockedByExternalConfig: cfg.blockedByExternalConfig,
    configIssues,
  };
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

  const allowedHosts = resolveAllowedHostnames(allowedHostnames);
  if (cfg.isProd && allowedHosts.length === 0) {
    logger.error('turnstile_hostname_policy_missing_in_prod', {});
    return {
      ok: false,
      statusCode: 503,
      code: 'CAPTCHA_NOT_CONFIGURED',
      error: 'Security verification hostname policy is not configured.',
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

    const cleanExpectedAction = expectedAction === null || expectedAction === undefined
      ? ''
      : String(expectedAction).trim();
    const actualAction = typeof data.action === 'string' ? data.action.trim() : '';
    if (cleanExpectedAction && actualAction !== cleanExpectedAction) {
      logger.warn('turnstile_action_mismatch', {
        expected: cleanExpectedAction.slice(0, 40),
        actual: actualAction ? actualAction.slice(0, 40) : '(missing)',
      });
      return {
        ok: false,
        statusCode: 400,
        code: 'CAPTCHA_INVALID',
        error: 'Security verification action mismatch. Please refresh and try again.',
      };
    }

    const actualHostname = typeof data.hostname === 'string' ? normalizeHostname(data.hostname) : '';
    if (allowedHosts.length > 0 && (!actualHostname || !allowedHosts.includes(actualHostname))) {
      logger.warn('turnstile_hostname_mismatch', {
        hostname: typeof data.hostname === 'string' && data.hostname.trim()
          ? data.hostname.trim().slice(0, 80)
          : '(missing)',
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
      hostname: actualHostname || null,
      action: actualAction || null,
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
  VALID_TURNSTILE_MODES,
  sha256,
  isCloudflareTestKey,
  normalizeHostname,
  getTurnstileConfig,
  getTurnstileStatus,
  resolveAllowedHostnames,
  reserveTurnstileNonce,
  verifyTurnstileToken,
};
