/**
 * =========================================================================
 * CWP ADVANCED ADMIN SECURITY SHIELD v1.0 - AUTH & SESSION SERVICE
 * =========================================================================
 * Canonical PostgreSQL-backed auth orchestration for all /api/v1/auth/*
 * endpoints (zero in-memory rate-limit Maps, zero superadmin fallbacks,
 * zero blind forwarding-header trust).
 * =========================================================================
 */
'use strict';

const crypto = require('node:crypto');
const db = require('../db/index');
const repos = require('../db/repositories/index');
const authService = require('./authService');
const adminSecurityService = require('./adminSecurityService');
const securityPolicyService = require('./securityPolicyService');
const proxyTrustService = require('./proxyTrustService');
const persistentRateLimitService = require('./persistentRateLimitService');
const turnstileService = require('./turnstileService');
const adminPasskeyService = require('./adminPasskeyService');
const adminMfaService = require('./adminMfaService');
const adminStepUpService = require('./adminStepUpService');
const adminLockdownService = require('./adminLockdownService');
const securityNotificationService = require('./securityNotificationService');
const sensitiveActionRegistry = require('./sensitiveActionRegistry');
const logger = require('../lib/logger');

const STAFF_SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MFA_CHALLENGE_TTL_MS = 5 * 60 * 1000;

function getClientIp(req) {
  return proxyTrustService.getClientIp(req);
}

function getApproxLocation(req, clientIp) {
  return proxyTrustService.getApproximateLocation(req, clientIp);
}

function normalizeIndianMobile(raw) {
  if (!raw) return '';
  let digits = String(raw).replace(/[^0-9]/g, '');
  if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  return digits.length === 10 ? digits : digits.slice(-10);
}

function isValidIndianMobile(raw) {
  return /^[6-9]\d{9}$/.test(normalizeIndianMobile(raw));
}

function sendJson(res, statusCode, body, extraHeaders = {}) {
  const headers = {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store, no-cache, must-revalidate, private',
    'Pragma': 'no-cache',
    ...extraHeaders,
  };
  res.writeHead(statusCode, headers);
  res.end(JSON.stringify(body));
  return true;
}

function getMfaEnforcementMode() {
  const raw = String(process.env.ADMIN_MFA_ENFORCEMENT_MODE || 'optional').trim().toLowerCase();
  if (raw === 'required_all' || raw === 'enforced' || raw === 'required') return 'required_all';
  if (raw === 'required_superadmin') return 'required_superadmin';
  return 'optional';
}

function isMfaRequiredForUser(user) {
  if (!user) return false;
  if (user.mfa_enforced) return true;
  const mode = getMfaEnforcementMode();
  if (mode === 'required_all') return true;
  if (mode === 'required_superadmin' && String(user.role || '').toLowerCase() === 'superadmin') return true;
  return false;
}

function setAdminAuthCookies(req, res, { sessionToken, csrfToken, deviceRawToken = null }) {
  const isHttps = adminSecurityService.isHttpsRequest(req);
  const sessMaxAge = Math.floor(adminSecurityService.ADMIN_ABSOLUTE_TTL_MS / 1000);
  const devMaxAge = Math.floor(adminSecurityService.TRUSTED_DEVICE_TTL_MS / 1000);
  const useHostPrefix = isHttps && process.env.ADMIN_COOKIE_HOST_PREFIX === 'true';
  const sessCookieName = useHostPrefix ? `__Host-${adminSecurityService.COOKIE_SESSION}` : adminSecurityService.COOKIE_SESSION;

  adminSecurityService.appendSetCookie(res, adminSecurityService.buildCookieHeader(
    sessCookieName, sessionToken, { httpOnly: true, sameSite: 'Lax', maxAge: sessMaxAge, secure: isHttps, path: '/' }
  ));
  adminSecurityService.appendSetCookie(res, adminSecurityService.buildCookieHeader(
    adminSecurityService.COOKIE_CSRF, csrfToken, { httpOnly: false, sameSite: 'Lax', maxAge: sessMaxAge, secure: isHttps, path: '/' }
  ));
  if (deviceRawToken) {
    adminSecurityService.appendSetCookie(res, adminSecurityService.buildCookieHeader(
      adminSecurityService.COOKIE_DEVICE, deviceRawToken, { httpOnly: true, sameSite: 'Lax', maxAge: devMaxAge, secure: isHttps, path: '/' }
    ));
  }
}

function clearAdminAuthCookies(req, res) {
  const isHttps = adminSecurityService.isHttpsRequest(req);
  adminSecurityService.appendSetCookie(res, adminSecurityService.buildCookieHeader(
    adminSecurityService.COOKIE_SESSION, '', { httpOnly: true, sameSite: 'Lax', maxAge: 0, secure: isHttps, path: '/' }
  ));
  adminSecurityService.appendSetCookie(res, adminSecurityService.buildCookieHeader(
    adminSecurityService.COOKIE_CSRF, '', { httpOnly: false, sameSite: 'Lax', maxAge: 0, secure: isHttps, path: '/' }
  ));
}

async function createPendingMfaChallenge({ adminId, username, clientIp, uaMeta, approxLocation, trustedDeviceId = null }) {
  const rawToken = 'mfa_' + crypto.randomBytes(24).toString('base64url');
  const hash = persistentRateLimitService.sha256(rawToken);
  await repos.authRateLimits.upsertBucket({
    bucketKey: `adm_mfa_chal:${hash.slice(0, 48)}`,
    bucketType: 'adm_mfa_chal',
    attemptCount: 0,
    firstFailAt: new Date(),
    windowStart: new Date(),
    expiresAt: new Date(Date.now() + MFA_CHALLENGE_TTL_MS),
    metadata: {
      adminId,
      username,
      clientIpHash: persistentRateLimitService.hashSegment(clientIp),
      deviceLabel: uaMeta.deviceLabel,
      browser: uaMeta.browser,
      os: uaMeta.os,
      approxLocation,
      trustedDeviceId,
    },
  });
  return rawToken;
}

async function consumePendingMfaChallenge(rawToken) {
  const clean = String(rawToken || '').trim();
  if (!clean) return null;
  const hash = persistentRateLimitService.sha256(clean);
  const row = await repos.authRateLimits.consumeBucketOnce(`adm_mfa_chal:${hash.slice(0, 48)}`);
  if (!row || !row.metadata || !row.metadata.adminId) return null;
  return row.metadata;
}

async function finalizeAdminLogin({
  req,
  res,
  user,
  clientIp,
  userAgent,
  uaMeta,
  approxLocation,
  deviceRecognition,
  authMethod,
  mfaVerified,
  deps = {},
  isNeon = true,
}) {
  if (!user || !user.role || !String(user.role).trim()) {
    return sendJson(res, 403, {
      success: false,
      code: 'ROLE_MISSING',
      error: 'Administrator role is missing. Sign-in denied.',
    });
  }

  const existingCookies = adminSecurityService.parseCookies(req);
  const oldSessToken = existingCookies[adminSecurityService.COOKIE_SESSION] || '';
  const authSvc = deps.authService || authService;

  const issued = await authSvc.issueAdminSession(user, clientIp, userAgent, {
    deviceLabel: uaMeta.deviceLabel,
    browser: uaMeta.browser,
    os: uaMeta.os,
    trustedDeviceId: deviceRecognition?.device ? deviceRecognition.device.id : null,
    approximateLocation: approxLocation,
    authMethod,
    mfaVerified,
    rotatedFromHash: oldSessToken ? adminSecurityService.hashToken(oldSessToken) : null,
  });

  if (!issued || !issued.success) {
    if (issued && issued.sessionLimitReached) {
      return sendJson(res, 409, {
        success: false,
        code: 'SESSION_LIMIT_REACHED',
        sessionLimitReached: true,
        maxSessions: issued.maxSessions,
        activeCount: issued.activeCount,
        activeSessions: (issued.activeSessions || []).map((s) => ({
          sessionRef: adminSecurityService.makeOpaqueRef('sess', s.tokenHash),
          deviceLabel: s.deviceLabel,
          browser: s.browser,
          os: s.os,
          createdAt: s.createdAt,
          lastActivityAt: s.lastActivityAt,
          approximateLocation: s.approximateLocation,
        })),
        error: issued.error,
      });
    }
    return sendJson(res, 401, { success: false, error: issued?.error || 'Could not establish admin session.' });
  }

  await repos.adminUsers.updateLastLogin(user.id).catch(() => {});
  await persistentRateLimitService.resetAdminLoginRateLimit({ clientIp, username: user.username });

  if (oldSessToken && oldSessToken !== issued.token) {
    if (typeof deps.revokeAdminSession === 'function') deps.revokeAdminSession(oldSessToken);
    try { await authSvc.logout(oldSessToken, 'session_rotation'); } catch (_) {}
  }

  if (typeof deps.recordAdminSession === 'function') {
    deps.recordAdminSession(issued.token, {
      username: user.username,
      role: user.role,
      adminId: user.id,
      createdAt: Date.now(),
      lastActivityAt: Date.now(),
      expiresAt: Date.now() + adminSecurityService.ADMIN_ABSOLUTE_TTL_MS,
      deviceLabel: uaMeta.deviceLabel,
      browser: uaMeta.browser,
      os: uaMeta.os,
      trustedDeviceId: deviceRecognition?.device ? deviceRecognition.device.id : null,
      authMethod,
      mfaVerified,
    });
  }

  const devRes = await adminSecurityService.registerOrTouchTrustedDevice({
    req,
    adminId: user.id,
    ipAddress: clientIp,
    approximateLocation: approxLocation,
    userAgent,
    enrolledVia: authMethod,
    isNeon,
  });

  const csrfToken = crypto.randomBytes(24).toString('hex');
  setAdminAuthCookies(req, res, {
    sessionToken: issued.token,
    csrfToken,
    deviceRawToken: devRes && devRes.rawToken ? devRes.rawToken : null,
  });

  if (devRes && devRes.isNew) {
    await adminSecurityService.logSecurityEvent({
      eventType: 'device_registered',
      severity: 'warning',
      actor: user.username,
      actorAdminId: user.id,
      ipAddress: clientIp,
      approximateLocation: approxLocation,
      userAgent,
      summary: `New trusted device registered (${uaMeta.deviceLabel}).`,
      metadata: { authMethod },
      isNeon,
    });
    securityNotificationService.emitSecurityNotification({
      eventType: 'new_device_login',
      adminId: user.id,
      summary: `${user.username} signed in from a new device (${uaMeta.deviceLabel}).`,
      dedupeKey: `new_dev:${user.id}:${uaMeta.browser}:${uaMeta.os}`,
    }).catch(() => {});
  }

  await adminSecurityService.logSecurityEvent({
    eventType: 'login_success',
    severity: 'info',
    actor: user.username,
    actorAdminId: user.id,
    ipAddress: clientIp,
    approximateLocation: approxLocation,
    userAgent,
    summary: `Admin signed in via ${authMethod} (${uaMeta.deviceLabel}${deviceRecognition?.recognized ? ', recognized device' : ', new device'}).`,
    metadata: { authMethod, mfaVerified: Boolean(mfaVerified), recognized: Boolean(deviceRecognition?.recognized) },
    isNeon,
  });

  return sendJson(res, 200, {
    success: true,
    csrfToken,
    expiresIn: adminSecurityService.ADMIN_ABSOLUTE_TTL_MS / 1000,
    idleTimeoutSeconds: Math.round(adminSecurityService.ADMIN_IDLE_TIMEOUT_MS / 1000),
    idleWarningSeconds: Math.round(adminSecurityService.ADMIN_IDLE_WARNING_MS / 1000),
    deviceRecognized: Boolean(deviceRecognition?.recognized),
    authMethod,
    mfaVerified: Boolean(mfaVerified),
    user: {
      username: user.username,
      role: user.role,
      userType: 'admin',
      isSuperadmin: String(user.role).toLowerCase() === 'superadmin',
    },
  });
}

// ---------------------------------------------------------------------------
// 1. Pre-auth Bot Challenge (Turnstile or Persistent Dev Challenge)
// ---------------------------------------------------------------------------
async function getAdminCaptcha({ req, res, payload = {} }) {
  const isNeon = db.isConfigured();
  const clientIp = getClientIp(req);
  const username = String(payload.username || 'admin').trim();
  const tsCfg = turnstileService.getTurnstileConfig({ modeEnvKey: 'ADMIN_TURNSTILE_MODE' });

  // Explicit OFF mode: admin-specific Turnstile enforcement is disabled even if
  // shared credentials exist for public enquiry forms.
  if (tsCfg.mode === 'off') {
    return sendJson(res, 200, {
      success: true,
      provider: 'none',
      mode: 'off',
      challengeRequired: false,
      siteKey: null,
    });
  }

  if (tsCfg.isProd && (!tsCfg.configured || tsCfg.hostnamePolicyMissingInProd)) {
    return sendJson(res, 503, {
      success: false,
      code: 'TURNSTILE_NOT_CONFIGURED',
      provider: 'unconfigured_prod',
      mode: tsCfg.mode,
      error: 'Bot protection service is not configured in production.',
    });
  }

  if (tsCfg.configured) {
    return sendJson(res, 200, {
      success: true,
      provider: 'turnstile',
      siteKey: tsCfg.siteKey,
      mode: tsCfg.mode,
      action: 'admin_login',
      challengeRequired: tsCfg.mode === 'always',
    });
  }

  const challenge = await persistentRateLimitService.generateCaptchaChallenge({ clientIp, username });
  if (!challenge.success) {
    return sendJson(res, challenge.statusCode || 429, challenge);
  }
  await adminSecurityService.logSecurityEvent({
    eventType: 'captcha_triggered',
    severity: 'info',
    actor: username,
    ipAddress: clientIp,
    userAgent: req?.headers?.['user-agent'],
    summary: 'Security verification challenge issued for admin login.',
    isNeon,
  });
  return sendJson(res, 200, { ...challenge, provider: 'dev_challenge', mode: tsCfg.mode });
}

// ---------------------------------------------------------------------------
// 2. Admin Password Login (+ Adaptive Bot Check + TOTP/Recovery Challenge)
// ---------------------------------------------------------------------------
async function loginAdmin({ req, res, payload = {}, deps = {} }) {
  const isNeon = db.isConfigured();
  if (!isNeon && !deps.allowNonPgTest) {
    return sendJson(res, 503, { success: false, code: 'DB_UNAVAILABLE', error: 'Authentication store is unavailable.' });
  }

  const clientIp = getClientIp(req);
  const approxLocation = getApproxLocation(req, clientIp);
  const username = String(payload.username || 'admin').trim();
  const userAgent = req?.headers?.['user-agent'] || '';
  const uaMeta = adminSecurityService.parseUserAgent(userAgent);

  try {
    const locked = await adminLockdownService.isLockdownActive();
    if (locked) {
      await adminSecurityService.logSecurityEvent({
        eventType: 'login_blocked_lockdown',
        severity: 'high',
        actor: username,
        ipAddress: clientIp,
        approximateLocation: approxLocation,
        userAgent,
        summary: 'Admin password login blocked due to active emergency lockdown.',
        isNeon,
      });
      return sendJson(res, 423, {
        success: false,
        code: 'PLATFORM_LOCKDOWN_ACTIVE',
        lockdownActive: true,
        error: 'Platform is in emergency security lockdown. Use owner recovery to restore access.',
      });
    }
  } catch (err) {
    logger.error('lockdown_check_failed', { error: err?.message || 'db_error' });
    return sendJson(res, 503, { success: false, code: 'SECURITY_STATE_UNAVAILABLE', error: 'Security verification unavailable. Please retry.' });
  }

  const deviceRecognition = await adminSecurityService.recognizeTrustedDevice({ req, isNeon });
  const rateCheck = await persistentRateLimitService.checkAdminLoginRateLimit({ clientIp, username });

  if (!rateCheck.allowed) {
    await adminSecurityService.logSecurityEvent({
      eventType: 'rate_limit_triggered',
      severity: 'warning',
      actor: username,
      ipAddress: clientIp,
      approximateLocation: approxLocation,
      userAgent,
      summary: `Admin login throttled (${rateCheck.reason || 'rate_limit'}).`,
      isNeon,
    });
    if (rateCheck.statusCode === 429) {
      securityNotificationService.emitSecurityNotification({
        eventType: 'repeated_failed_login',
        summary: `Repeated failed admin login attempts throttled for ${username}.`,
        dedupeKey: `rl:${persistentRateLimitService.hashSegment(username)}`,
      }).catch(() => {});
    }
    const headers = rateCheck.retryAfterSec ? { 'Retry-After': String(rateCheck.retryAfterSec) } : {};
    return sendJson(res, rateCheck.statusCode || 429, {
      success: false,
      code: rateCheck.code || 'RATE_LIMITED',
      rateLimited: rateCheck.statusCode === 429,
      retryAfterSeconds: rateCheck.retryAfterSec || 30,
      remainingSec: rateCheck.remainingSec || 30,
      captchaRequired: true,
      error: rateCheck.error,
    }, headers);
  }

  if (rateCheck.progressiveDelayMs > 0) {
    await new Promise((r) => setTimeout(r, rateCheck.progressiveDelayMs));
  }

  const tsCfg = turnstileService.getTurnstileConfig({ modeEnvKey: 'ADMIN_TURNSTILE_MODE' });
  const adminTurnstileActive = tsCfg.mode !== 'off';
  const needCaptcha = adminTurnstileActive && (rateCheck.captchaRequired || tsCfg.mode === 'always');
  if (needCaptcha) {
    if (tsCfg.configured) {
      const tsToken = payload.turnstileToken || payload.captchaToken || '';
      if (!String(tsToken).trim()) {
        return sendJson(res, 403, {
          success: false,
          code: 'CAPTCHA_REQUIRED',
          captchaRequired: true,
          provider: 'turnstile',
          mode: tsCfg.mode,
          action: 'admin_login',
          siteKey: tsCfg.siteKey,
          error: 'Security verification is required. Please complete the check and try again.',
        });
      }
      const tsRes = await turnstileService.verifyTurnstileToken({
        token: tsToken,
        remoteIp: clientIp,
        expectedAction: 'admin_login',
        noncePrefix: 'adm_ts_nonce',
        fetchImpl: deps.fetchImpl,
        repo: deps.authRateLimitsRepo,
      });
      if (!tsRes.ok) {
        // Only record a failed login attempt for client verification errors (400/403).
        // Do NOT increment password lockout counters for 503 infrastructure outages.
        if (tsRes.statusCode !== 503) {
          await persistentRateLimitService.recordAdminLoginFailure({ clientIp, username });
        }
        return sendJson(res, tsRes.statusCode === 400 ? 403 : (tsRes.statusCode || 403), {
          success: false,
          code: tsRes.code || 'CAPTCHA_INVALID',
          captchaRequired: true,
          provider: 'turnstile',
          mode: tsCfg.mode,
          action: 'admin_login',
          siteKey: tsCfg.siteKey,
          error: tsRes.error,
        });
      }
    } else if (tsCfg.isProd) {
      // Fail closed in production when adaptive/always mode is enabled without valid Turnstile config/hostname policy
      logger.error('admin_turnstile_unconfigured_prod', { mode: tsCfg.mode, testKeyRejected: tsCfg.testKeyRejectedInProd });
      return sendJson(res, 503, {
        success: false,
        code: 'CAPTCHA_NOT_CONFIGURED',
        captchaRequired: true,
        provider: 'unconfigured_prod',
        mode: tsCfg.mode,
        error: 'Security verification service is not configured. Please contact the administrator.',
      });
    } else {
      const hasAnswer = payload.captchaId && payload.captchaAnswer !== undefined && String(payload.captchaAnswer).trim() !== '';
      if (!hasAnswer) {
        const freshCap = await persistentRateLimitService.generateCaptchaChallenge({ clientIp, username });
        return sendJson(res, 403, {
          success: false,
          code: 'CAPTCHA_REQUIRED',
          captchaRequired: true,
          captcha: freshCap.success ? { ...freshCap, provider: 'dev_challenge' } : null,
          error: 'Security verification challenge is required to continue.',
        });
      }
      const capCheck = await persistentRateLimitService.verifyCaptchaChallenge({
        challengeId: payload.captchaId,
        answer: payload.captchaAnswer,
        clientIp,
        username,
      });
      if (!capCheck.valid) {
        await persistentRateLimitService.recordAdminLoginFailure({ clientIp, username });
        const freshCap = await persistentRateLimitService.generateCaptchaChallenge({ clientIp, username });
        await adminSecurityService.logSecurityEvent({
          eventType: 'captcha_failed',
          severity: 'warning',
          actor: username,
          ipAddress: clientIp,
          approximateLocation: approxLocation,
          userAgent,
          summary: `Security challenge failed (${capCheck.reason}).`,
          isNeon,
        });
        return sendJson(res, capCheck.statusCode || 403, {
          success: false,
          code: 'CAPTCHA_INVALID',
          captchaRequired: true,
          captcha: freshCap.success ? { ...freshCap, provider: 'dev_challenge' } : null,
          error: capCheck.error,
        });
      }
    }
  }

  // IMPORTANT: Do NOT trim password (preserve exact characters per NIST SP 800-63B)
  const rawPassword = typeof payload.password === 'string' ? payload.password : '';
  if (!rawPassword) {
    await persistentRateLimitService.recordAdminLoginFailure({ clientIp, username });
    return sendJson(res, 401, { success: false, code: 'INVALID_CREDENTIALS', error: 'Invalid administrator credentials.' });
  }

  const authSvc = deps.authService || authService;
  const credCheck = await authSvc.verifyAdminCredentials({ username, password: rawPassword });
  if (!credCheck.valid || !credCheck.user) {
    const failInfo = await persistentRateLimitService.recordAdminLoginFailure({ clientIp, username });
    await adminSecurityService.logSecurityEvent({
      eventType: 'login_failed',
      severity: 'warning',
      actor: username,
      ipAddress: clientIp,
      approximateLocation: approxLocation,
      userAgent,
      summary: `Failed admin login attempt (${uaMeta.deviceLabel}).`,
      isNeon,
    });
    let nextCaptcha = null;
    if (adminTurnstileActive && failInfo.captchaRequired && !failInfo.locked && !tsCfg.configured && !tsCfg.isProd) {
      const cap = await persistentRateLimitService.generateCaptchaChallenge({ clientIp, username });
      if (cap.success) nextCaptcha = { ...cap, provider: 'dev_challenge' };
    }
    const showTurnstileChallenge = adminTurnstileActive && tsCfg.configured && (failInfo.captchaRequired || tsCfg.mode === 'always');
    const headers = failInfo.locked && failInfo.retryAfterSec ? { 'Retry-After': String(failInfo.retryAfterSec) } : {};
    return sendJson(res, failInfo.locked ? 429 : 401, {
      success: false,
      code: failInfo.locked ? 'RATE_LIMITED' : 'INVALID_CREDENTIALS',
      rateLimited: failInfo.locked,
      retryAfterSeconds: failInfo.retryAfterSec || null,
      captchaRequired: adminTurnstileActive && (failInfo.captchaRequired || tsCfg.mode === 'always'),
      captcha: nextCaptcha,
      ...(showTurnstileChallenge ? { provider: 'turnstile', siteKey: tsCfg.siteKey, mode: tsCfg.mode, action: 'admin_login' } : {}),
      error: failInfo.locked
        ? 'Too many failed login attempts. Please try again in 5 minute(s).'
        : 'Invalid administrator credentials.',
    }, headers);
  }

  const user = credCheck.user;
  const mfaStatus = await adminMfaService.getMfaStatus(user.id);
  const mfaRequired = isMfaRequiredForUser(user);

  if (mfaStatus.totpEnrolled || mfaRequired) {
    if (!mfaStatus.totpEnrolled && !mfaStatus.passkeyCount && !mfaStatus.recoveryCodesRemaining) {
      return sendJson(res, 403, {
        success: false,
        code: 'MFA_ENROLLMENT_REQUIRED',
        mfaEnrollmentRequired: true,
        error: 'Strong authentication (Passkey or Authenticator) is required for this account. Contact the owner to complete enrollment.',
      });
    }

    const challengeToken = await createPendingMfaChallenge({
      adminId: user.id,
      username: user.username,
      clientIp,
      uaMeta,
      approxLocation,
      trustedDeviceId: deviceRecognition?.device ? deviceRecognition.device.id : null,
    });

    await adminSecurityService.logSecurityEvent({
      eventType: 'mfa_challenge_issued',
      severity: 'info',
      actor: user.username,
      actorAdminId: user.id,
      ipAddress: clientIp,
      approximateLocation: approxLocation,
      userAgent,
      summary: 'Second-factor authentication challenge issued after password verification.',
      isNeon,
    });

    const methods = [];
    if (mfaStatus.totpEnrolled) methods.push('totp');
    if (mfaStatus.recoveryCodesRemaining > 0) methods.push('recovery');
    if (mfaStatus.passkeyCount > 0) methods.push('passkey');

    return sendJson(res, 200, {
      success: false,
      mfaRequired: true,
      code: 'MFA_REQUIRED',
      mfaChallengeToken: challengeToken,
      methods,
      message: 'Enter your 6-digit authenticator code or use a recovery code to finish signing in.',
    });
  }

  return finalizeAdminLogin({
    req,
    res,
    user,
    clientIp,
    userAgent,
    uaMeta,
    approxLocation,
    deviceRecognition,
    authMethod: 'password',
    mfaVerified: false,
    deps,
    isNeon,
  });
}

// ---------------------------------------------------------------------------
// 3. Complete MFA Login (TOTP or Single-Use Recovery Code)
// ---------------------------------------------------------------------------
async function verifyMfaLogin({ req, res, payload = {}, deps = {} }) {
  const isNeon = db.isConfigured();
  const clientIp = getClientIp(req);
  const userAgent = req?.headers?.['user-agent'] || '';
  const uaMeta = adminSecurityService.parseUserAgent(userAgent);
  const approxLocation = getApproxLocation(req, clientIp);

  const locked = await adminLockdownService.isLockdownActive().catch(() => true);
  if (locked) {
    return sendJson(res, 423, { success: false, code: 'PLATFORM_LOCKDOWN_ACTIVE', error: 'Platform is in emergency security lockdown.' });
  }

  const meta = await consumePendingMfaChallenge(payload.mfaChallengeToken);
  if (!meta) {
    return sendJson(res, 401, { success: false, code: 'MFA_CHALLENGE_EXPIRED', error: 'Verification challenge expired or already used. Please sign in again.' });
  }

  const user = await repos.adminUsers.findById(meta.adminId);
  if (!user || !user.is_active) {
    return sendJson(res, 401, { success: false, code: 'INVALID_CREDENTIALS', error: 'Administrator account unavailable.' });
  }

  const mode = String(payload.method || (payload.recoveryCode ? 'recovery' : 'totp')).toLowerCase();
  let authMethod = 'password_totp';

  if (mode === 'recovery') {
    const recRes = await adminMfaService.consumeRecoveryCode({
      adminId: user.id,
      code: payload.recoveryCode || payload.code,
      clientIp,
      username: user.username,
    });
    if (!recRes.valid) {
      await adminSecurityService.logSecurityEvent({
        eventType: 'recovery_failed',
        severity: 'high',
        actor: user.username,
        actorAdminId: user.id,
        ipAddress: clientIp,
        approximateLocation: approxLocation,
        userAgent,
        summary: 'Failed emergency recovery code login attempt.',
        isNeon,
      });
      return sendJson(res, 401, { success: false, code: recRes.code || 'RECOVERY_CODE_INVALID', error: recRes.error });
    }
    authMethod = 'recovery_code';
    await adminSecurityService.logSecurityEvent({
      eventType: 'recovery_used',
      severity: 'critical',
      actor: user.username,
      actorAdminId: user.id,
      ipAddress: clientIp,
      approximateLocation: approxLocation,
      userAgent,
      summary: `Emergency recovery code consumed (${recRes.remainingCodes} remaining).`,
      metadata: { remainingCodes: recRes.remainingCodes },
      isNeon,
    });
    securityNotificationService.emitSecurityNotification({
      eventType: 'recovery_used',
      adminId: user.id,
      summary: `Recovery code used for ${user.username}. ${recRes.remainingCodes} code(s) remaining.`,
    }).catch(() => {});
  } else {
    const totpRes = await adminMfaService.verifyTotpCode({
      adminId: user.id,
      code: payload.code || payload.totpCode,
      username: user.username,
    });
    if (!totpRes.valid) {
      await adminSecurityService.logSecurityEvent({
        eventType: 'mfa_failed',
        severity: 'warning',
        actor: user.username,
        actorAdminId: user.id,
        ipAddress: clientIp,
        approximateLocation: approxLocation,
        userAgent,
        summary: `Authenticator verification failed (${totpRes.code}).`,
        isNeon,
      });
      return sendJson(res, 401, { success: false, code: totpRes.code || 'TOTP_CODE_INVALID', error: totpRes.error });
    }
  }

  const deviceRecognition = await adminSecurityService.recognizeTrustedDevice({ req, isNeon });
  return finalizeAdminLogin({
    req,
    res,
    user,
    clientIp,
    userAgent,
    uaMeta,
    approxLocation,
    deviceRecognition,
    authMethod,
    mfaVerified: true,
    deps,
    isNeon,
  });
}

// ---------------------------------------------------------------------------
// 4. WebAuthn / Passkey Login (Single-step Strong Authentication)
// ---------------------------------------------------------------------------
async function beginPasskeyLogin({ req, res, payload = {} }) {
  const clientIp = getClientIp(req);
  const locked = await adminLockdownService.isLockdownActive().catch(() => true);
  if (locked) {
    return sendJson(res, 423, { success: false, code: 'PLATFORM_LOCKDOWN_ACTIVE', error: 'Platform is in emergency security lockdown.' });
  }
  const rateCheck = await persistentRateLimitService.checkAdminLoginRateLimit({
    clientIp,
    username: String(payload.username || 'passkey_login'),
  });
  if (!rateCheck.allowed) {
    return sendJson(res, rateCheck.statusCode || 429, { success: false, code: rateCheck.code || 'RATE_LIMITED', error: rateCheck.error });
  }
  try {
    const data = await adminPasskeyService.beginAuthentication({
      username: payload.username || null,
      purpose: 'login',
      req,
      clientIp,
    });
    return sendJson(res, 200, { success: true, ...data });
  } catch (err) {
    return sendJson(res, err.statusCode || 400, { success: false, code: err.code || 'PASSKEY_ERROR', error: err.message });
  }
}

async function finishPasskeyLogin({ req, res, payload = {}, deps = {} }) {
  const isNeon = db.isConfigured();
  const clientIp = getClientIp(req);
  const userAgent = req?.headers?.['user-agent'] || '';
  const uaMeta = adminSecurityService.parseUserAgent(userAgent);
  const approxLocation = getApproxLocation(req, clientIp);

  const locked = await adminLockdownService.isLockdownActive().catch(() => true);
  if (locked) {
    return sendJson(res, 423, { success: false, code: 'PLATFORM_LOCKDOWN_ACTIVE', error: 'Platform is in emergency security lockdown.' });
  }
  try {
    const verification = await adminPasskeyService.verifyAuthentication({
      response: payload.response,
      challenge: payload.challenge,
      purpose: 'login',
      req,
    });
    const user = await repos.adminUsers.findById(verification.adminId);
    if (!user || !user.is_active) {
      return sendJson(res, 401, { success: false, code: 'INVALID_CREDENTIALS', error: 'Administrator account unavailable.' });
    }
    const deviceRecognition = await adminSecurityService.recognizeTrustedDevice({ req, isNeon });
    return finalizeAdminLogin({
      req,
      res,
      user,
      clientIp,
      userAgent,
      uaMeta,
      approxLocation,
      deviceRecognition,
      authMethod: 'passkey',
      mfaVerified: true,
      deps,
      isNeon,
    });
  } catch (err) {
    await persistentRateLimitService.recordAdminLoginFailure({ clientIp, username: 'passkey_login' });
    await adminSecurityService.logSecurityEvent({
      eventType: 'passkey_login_failed',
      severity: 'warning',
      actor: 'unknown',
      ipAddress: clientIp,
      approximateLocation: approxLocation,
      userAgent,
      summary: `Passkey login verification failed (${err.code || 'error'}).`,
      isNeon,
    });
    return sendJson(res, err.statusCode || 401, { success: false, code: err.code || 'PASSKEY_VERIFICATION_FAILED', error: err.message });
  }
}

// ---------------------------------------------------------------------------
// 5. Honest Idempotent Admin Logout
// ---------------------------------------------------------------------------
async function logoutAdmin({ req, res, authContext = null, deps = {} }) {
  const isNeon = db.isConfigured();
  const clientIp = getClientIp(req);
  const cookies = adminSecurityService.parseCookies(req);
  const token = (authContext && authContext.token) || cookies[adminSecurityService.COOKIE_SESSION] || '';
  if (typeof deps.revokeAdminSession === 'function' && token) {
    deps.revokeAdminSession(token);
  }
  const authSvc = deps.authService || authService;
  let serverRevoked = true;
  if (isNeon && token) {
    try {
      await authSvc.logout(token, 'user_logout');
    } catch (err) {
      serverRevoked = false;
      logger.error('admin_logout_revoke_failed', { error: err?.message || 'db_error' });
    }
  }
  clearAdminAuthCookies(req, res);
  if (!serverRevoked) {
    return sendJson(res, 503, {
      success: false,
      revoked: false,
      code: 'LOGOUT_REVOKE_UNCONFIRMED',
      error: 'Local cookies cleared, but server-side session revocation could not be confirmed. Retry logout when online.',
    });
  }
  await adminSecurityService.logSecurityEvent({
    eventType: 'logout',
    severity: 'info',
    actor: (authContext && authContext.actor && (authContext.actor.adminUsername || authContext.actor.username)) || 'admin',
    actorAdminId: (authContext && authContext.actor && authContext.actor.adminId) || null,
    ipAddress: clientIp,
    userAgent: req?.headers?.['user-agent'],
    summary: 'Admin signed out and session revoked.',
    isNeon,
  });
  return sendJson(res, 200, { success: true, revoked: true, message: 'Admin session revoked successfully.' });
}

// ---------------------------------------------------------------------------
// 6. Staff Login / Logout (Persistent Rate Limits + Proxy Trust)
// ---------------------------------------------------------------------------
async function loginStaff({ req, res, payload = {}, deps = {} }) {
  const isNeon = db.isConfigured();
  if (!isNeon && !deps.allowNonPgTest) {
    return sendJson(res, 503, { success: false, error: 'Authentication service temporarily unavailable.' });
  }

  const clientIp = getClientIp(req);
  const rawInputPhone = String(payload.phone || payload.mobile || payload.staffPhone || '').trim();
  const cleanPhone = isValidIndianMobile(rawInputPhone)
    ? normalizeIndianMobile(rawInputPhone)
    : rawInputPhone.replace(/[^0-9]/g, '').slice(-10);
  const staffId = String(payload.staffId || '').trim();
  const pin = String(payload.pin || '').trim();
  const deviceId = String(payload.deviceId || payload.device_id || '').trim();
  const rateKey = cleanPhone || staffId;

  const rateCheck = await persistentRateLimitService.checkStaffLoginRateLimit({ clientIp, identifier: rateKey });
  if (!rateCheck.allowed) {
    const headers = rateCheck.retryAfterSec ? { 'Retry-After': String(rateCheck.retryAfterSec) } : {};
    return sendJson(res, rateCheck.statusCode || 429, {
      success: false,
      code: rateCheck.code || 'RATE_LIMITED',
      rateLimited: rateCheck.statusCode === 429,
      error: rateCheck.error,
    }, headers);
  }
  if ((!cleanPhone && !staffId) || !pin) {
    return sendJson(res, 400, { success: false, code: 'MISSING_CREDENTIALS', error: 'पंजीकृत मोबाइल नंबर और 4–6 अंकों का पिन दोनों आवश्यक हैं।' });
  }

  const authSvc = deps.authService || authService;
  try {
    const authRes = await authSvc.loginStaff({
      identifier: cleanPhone || staffId,
      pin,
      ipAddress: clientIp,
      userAgent: req?.headers?.['user-agent'],
      deviceId,
    });
    if (authRes.sessionConflict) {
      return sendJson(res, 409, authRes);
    }
    if (authRes.success) {
      await persistentRateLimitService.resetStaffLoginRateLimit({ clientIp, identifier: rateKey });
      const sCode = authRes.staffCode || (authRes.staff && authRes.staff.staff_code) || staffId;
      const sName = authRes.staffName || (authRes.staff && authRes.staff.name) || '';
      const sPhone = authRes.phone || (authRes.staff && authRes.staff.phone) || '';
      const sDbId = (authRes.staff && authRes.staff.id) || authRes.staffId || sCode;
      if (typeof deps.recordStaffSession === 'function') {
        deps.recordStaffSession(authRes.token, {
          staffId: sDbId,
          staffCode: sCode,
          staffName: sName,
          staffPhone: sPhone,
          deviceId: deviceId || null,
          createdAt: Date.now(),
          expiresAt: Date.now() + STAFF_SESSION_TTL_MS,
        });
      }
      const staffCsrf = crypto.randomBytes(24).toString('hex');
      securityPolicyService.setStaffAuthCookies(req, res, authRes.token, staffCsrf);
      return sendJson(res, 200, {
        success: true,
        token: authRes.token,
        csrfToken: staffCsrf,
        staffId: sDbId,
        staffCode: sCode,
        staffName: sName,
        staffPhone: sPhone,
        expiresAt: authRes.expiresAt,
      });
    }
    await persistentRateLimitService.recordStaffLoginFailure({ clientIp, identifier: rateKey });
    const statusCode = authRes.inactive ? 403 : (authRes.rateLimited ? 429 : 401);
    return sendJson(res, statusCode, authRes);
  } catch (authErr) {
    logger.error('auth_login_staff_failed', { error: authErr });
    return sendJson(res, 503, { success: false, error: 'Authentication service temporarily unavailable.' });
  }
}

async function logoutStaff({ req, res, authContext = null, deps = {} }) {
  const token = (authContext && authContext.token) || '';
  if (typeof deps.revokeStaffSession === 'function' && token) {
    deps.revokeStaffSession(token);
  }
  const authSvc = deps.authService || authService;
  if (db.isConfigured() && token) {
    try { await authSvc.logout(token); } catch (_) {}
  }
  securityPolicyService.clearStaffAuthCookies(req, res);
  return sendJson(res, 200, { success: true, message: 'Staff session revoked.' });
}

// ---------------------------------------------------------------------------
// 7. Genuine Activity Heartbeat (Separates User Activity from Polling)
// ---------------------------------------------------------------------------
async function touchAdminActivity({ res, authContext }) {
  if (!authContext || !authContext.token || authContext.actorType !== 'admin') {
    return sendJson(res, 401, { success: false, code: 'UNAUTHORIZED', error: 'Authentication required.' });
  }
  const tokenHash = adminSecurityService.hashToken(authContext.token);
  await repos.authSessions.touchAdminSession(tokenHash);
  return sendJson(res, 200, {
    success: true,
    idleTimeoutSeconds: Math.round(adminSecurityService.ADMIN_IDLE_TIMEOUT_MS / 1000),
    idleWarningSeconds: Math.round(adminSecurityService.ADMIN_IDLE_WARNING_MS / 1000),
    lastActivityAt: new Date().toISOString(),
  });
}

// ---------------------------------------------------------------------------
// 8. Admin Security Command Center Overview & Events
// ---------------------------------------------------------------------------
async function getAdminSecurityOverview({ req, res, authContext }) {
  const isNeon = db.isConfigured();
  const token = authContext.token || '';
  const adminSess = authContext.actor || {};
  const adminId = adminSess.adminId || null;
  const currentTokenHash = adminSecurityService.hashToken(token);
  const devRecog = await adminSecurityService.recognizeTrustedDevice({ req, isNeon });
  const devices = await adminSecurityService.listTrustedDevicesForUI({
    adminId,
    currentDeviceHash: devRecog.tokenHash,
    isNeon,
  });

  const [mfaStatus, passkeys, lockdownStatus, eventsList] = await Promise.all([
    isNeon && adminId ? adminMfaService.getMfaStatus(adminId) : Promise.resolve({}),
    isNeon && adminId ? adminPasskeyService.listPasskeys(adminId) : Promise.resolve([]),
    isNeon ? adminLockdownService.getLockdownStatus() : Promise.resolve({ lockdownActive: false }),
    adminSecurityService.listSecurityEventsForUI({ limit: 40, isNeon }),
  ]);

  let activeSessions = [];
  if (isNeon) {
    try {
      const dbSessions = await repos.authSessions.listActiveAdminSessions(adminId);
      const now = Date.now();
      activeSessions = dbSessions
        .filter((s) => (now - (s.last_activity_at ? new Date(s.last_activity_at).getTime() : new Date(s.created_at).getTime())) <= adminSecurityService.ADMIN_IDLE_TIMEOUT_MS)
        .map((s) => {
          const ua = adminSecurityService.parseUserAgent(s.user_agent);
          return {
            sessionRef: adminSecurityService.makeOpaqueRef('sess', s.token_hash),
            deviceLabel: s.device_label || ua.deviceLabel,
            browser: s.browser || ua.browser,
            os: s.os || ua.os,
            ipMasked: proxyTrustService.maskIp(s.ip_address),
            approximateLocation: s.approximate_location || null,
            authMethod: s.auth_method || 'password',
            mfaVerified: Boolean(s.mfa_verified),
            createdAt: s.created_at,
            lastActivityAt: s.last_activity_at || s.created_at,
            expiresAt: s.expires_at,
            isCurrent: s.token_hash === currentTokenHash,
          };
        });
    } catch (_) {}
  }

  const botProtection = turnstileService.getTurnstileStatus({ modeEnvKey: 'ADMIN_TURNSTILE_MODE' });

  return sendJson(res, 200, {
    success: true,
    accountSecurity: {
      adminId,
      username: adminSess.adminUsername || adminSess.username || '',
      role: adminSess.adminRole || adminSess.role || '',
      passwordAuthEnabled: true,
      passwordAlgo: mfaStatus.passwordAlgo || 'scrypt',
      passwordChangedAt: mfaStatus.passwordChangedAt || null,
      mfaEnforcementMode: getMfaEnforcementMode(),
      mfaEnforced: Boolean(mfaStatus.mfaEnforced),
      passkeyCount: mfaStatus.passkeyCount || 0,
      hasBackupPasskey: Boolean(mfaStatus.hasBackupPasskey),
      totpEnrolled: Boolean(mfaStatus.totpEnrolled),
      totpConfirmedAt: mfaStatus.totpConfirmedAt || null,
      recoveryCodesRemaining: mfaStatus.recoveryCodesRemaining || 0,
      recoveryCodesGeneratedAt: mfaStatus.recoveryCodesGeneratedAt || null,
      strongAuthReady: Boolean(mfaStatus.strongAuthReady),
      ownerRecoveryReady: Boolean(mfaStatus.ownerRecoveryReady),
      idleTimeoutMinutes: Math.round(adminSecurityService.ADMIN_IDLE_TIMEOUT_MS / 60000),
      idleWarningMinutes: Math.round(adminSecurityService.ADMIN_IDLE_WARNING_MS / 60000),
      maxSessionHours: Math.round(adminSecurityService.ADMIN_ABSOLUTE_TTL_MS / 3600000),
      maxActiveSessions: adminSecurityService.MAX_ACTIVE_SESSIONS,
      auditRetentionDays: adminSecurityService.AUDIT_RETENTION_DAYS,
      stepUpEnforcement: adminStepUpService.isStepUpEnforced() ? 'enforced' : 'optional',
      botProtection,
      proxyTrustMode: proxyTrustService.getTrustedProxyMode(),
      currentDeviceRecognized: Boolean(devRecog.recognized),
      currentSessionAuthMethod: adminSess.authMethod || 'password',
      currentSessionMfaVerified: Boolean(adminSess.mfaVerified),
      currentSessionStatus: 'Active',
    },
    lockdownStatus,
    passkeys,
    trustedDevices: devices,
    activeSessions,
    securityEvents: Array.from(eventsList),
    securityEventsTotal: eventsList.total || eventsList.length,
    sensitiveActions: sensitiveActionRegistry.listActionPolicies(),
  });
}

async function listSecurityEvents({ res, query = {} }) {
  const isNeon = db.isConfigured();
  const getParam = (k) => {
    if (!query) return null;
    if (typeof query.get === 'function') return query.get(k);
    return query[k] !== undefined ? query[k] : null;
  };
  const limit = Math.min(Math.max(parseInt(getParam('limit'), 10) || 40, 1), 100);
  const offset = Math.max(parseInt(getParam('offset'), 10) || 0, 0);
  const eventsList = await adminSecurityService.listSecurityEventsForUI({
    limit,
    offset,
    eventType: getParam('eventType') || null,
    severity: getParam('severity') || null,
    actor: getParam('actor') || null,
    search: getParam('search') || null,
    isNeon,
  });
  return sendJson(res, 200, {
    success: true,
    events: Array.from(eventsList),
    total: eventsList.total || eventsList.length,
    limit,
    offset,
  });
}

// ---------------------------------------------------------------------------
// 9. Passkey Enrollment / Rename / Revoke
// ---------------------------------------------------------------------------
async function beginPasskeyEnroll({ req, res, payload = {}, authContext }) {
  const adminId = authContext.actor?.adminId;
  // Require fresh strong step-up when adding a passkey to an already-protected account
  const mfaSt = adminId ? await adminMfaService.getMfaStatus(adminId) : { strongAuthReady: false };
  if (mfaSt.strongAuthReady) {
    const stepCheck = await adminStepUpService.checkStepUpForRequest({
      req, authContext, actionKey: 'security.mfa.modify', targetResourceId: 'passkey_enroll', payload, alwaysRequire: true,
    });
    if (!stepCheck.ok) {
      return sendJson(res, stepCheck.statusCode || 403, {
        success: false, code: stepCheck.code, error: stepCheck.error, policy: stepCheck.policy,
      });
    }
  }
  try {
    const data = await adminPasskeyService.beginEnrollment({
      adminId,
      req,
      credentialName: payload.credentialName || payload.name || 'Passkey',
      isBackup: Boolean(payload.isBackup),
      clientIp: getClientIp(req),
    });
    return sendJson(res, 200, { success: true, ...data });
  } catch (err) {
    return sendJson(res, err.statusCode || 400, { success: false, code: err.code || 'PASSKEY_ERROR', error: err.message });
  }
}

async function finishPasskeyEnroll({ req, res, payload = {}, authContext }) {
  const isNeon = db.isConfigured();
  const adminId = authContext.actor?.adminId;
  const actorName = authContext.actor?.adminUsername || authContext.actor?.username || 'admin';
  try {
    const result = await adminPasskeyService.finishEnrollment({
      adminId,
      response: payload.response,
      challenge: payload.challenge,
      credentialName: payload.credentialName || payload.name || 'Passkey',
      isBackup: Boolean(payload.isBackup),
      req,
    });
    await adminSecurityService.logSecurityEvent({
      eventType: 'passkey_enrolled',
      severity: 'high',
      actor: actorName,
      actorAdminId: adminId,
      ipAddress: getClientIp(req),
      userAgent: req?.headers?.['user-agent'],
      summary: `Passkey enrolled (${result.credential.credential_name}).`,
      metadata: { isBackup: Boolean(result.credential.is_backup) },
      isNeon,
    });
    securityNotificationService.emitSecurityNotification({
      eventType: 'mfa_modified',
      adminId,
      summary: `New passkey "${result.credential.credential_name}" added for ${actorName}.`,
    }).catch(() => {});
    return sendJson(res, 201, { success: true, ...result });
  } catch (err) {
    return sendJson(res, err.statusCode || 400, { success: false, code: err.code || 'PASSKEY_ERROR', error: err.message });
  }
}

async function renameAdminPasskey({ res, passkeyId, payload = {}, authContext }) {
  try {
    const updated = await adminPasskeyService.renamePasskey({
      adminId: authContext.actor?.adminId,
      passkeyId,
      credentialName: payload.credentialName || payload.name,
    });
    return sendJson(res, 200, { success: true, credential: updated });
  } catch (err) {
    return sendJson(res, err.statusCode || 400, { success: false, code: err.code, error: err.message });
  }
}

async function revokeAdminPasskey({ req, res, passkeyId, payload = {}, authContext }) {
  const isNeon = db.isConfigured();
  const adminId = authContext.actor?.adminId;
  const actorName = authContext.actor?.adminUsername || authContext.actor?.username || 'admin';
  const stepCheck = await adminStepUpService.checkStepUpForRequest({
    req, authContext, actionKey: 'security.mfa.modify', targetResourceId: passkeyId || 'passkey_revoke', payload, alwaysRequire: true,
  });
  if (!stepCheck.ok) {
    return sendJson(res, stepCheck.statusCode || 403, {
      success: false, code: stepCheck.code, error: stepCheck.error, policy: stepCheck.policy,
    });
  }
  try {
    const result = await adminPasskeyService.revokePasskey({ adminId, passkeyId, revokedBy: actorName });
    await adminSecurityService.logSecurityEvent({
      eventType: 'passkey_revoked',
      severity: 'high',
      actor: actorName,
      actorAdminId: adminId,
      ipAddress: getClientIp(req),
      userAgent: req?.headers?.['user-agent'],
      summary: `Passkey revoked (${result.credential?.credential_name || 'Passkey'}).`,
      isNeon,
    });
    securityNotificationService.emitSecurityNotification({
      eventType: 'mfa_modified',
      adminId,
      summary: `Passkey "${result.credential?.credential_name || 'Passkey'}" revoked for ${actorName}.`,
    }).catch(() => {});
    return sendJson(res, 200, { success: true, ...result });
  } catch (err) {
    return sendJson(res, err.statusCode || 400, { success: false, code: err.code, error: err.message });
  }
}

// ---------------------------------------------------------------------------
// 10. TOTP Enrollment / Confirm / Disable & Recovery Codes
// ---------------------------------------------------------------------------
async function beginTotpEnroll({ req, res, payload = {}, authContext }) {
  const adminId = authContext.actor?.adminId;
  // Require fresh strong step-up when replacing/adding TOTP on an already-protected account
  const mfaSt = adminId ? await adminMfaService.getMfaStatus(adminId) : { strongAuthReady: false };
  if (mfaSt.strongAuthReady) {
    const stepCheck = await adminStepUpService.checkStepUpForRequest({
      req, authContext, actionKey: 'security.mfa.modify', targetResourceId: 'totp_enroll', payload, alwaysRequire: true,
    });
    if (!stepCheck.ok) {
      return sendJson(res, stepCheck.statusCode || 403, {
        success: false, code: stepCheck.code, error: stepCheck.error, policy: stepCheck.policy,
      });
    }
  }
  try {
    const data = await adminMfaService.beginTotpEnrollment({ adminId });
    return sendJson(res, 200, { success: true, ...data });
  } catch (err) {
    return sendJson(res, err.statusCode || 400, { success: false, code: err.code, error: err.message });
  }
}

async function confirmTotpEnroll({ req, res, payload = {}, authContext }) {
  const isNeon = db.isConfigured();
  const adminId = authContext.actor?.adminId;
  const actorName = authContext.actor?.adminUsername || authContext.actor?.username || 'admin';
  try {
    const result = await adminMfaService.confirmTotpEnrollment({
      adminId,
      factorId: payload.factorId || null,
      code: payload.code,
      username: actorName,
    });
    await adminSecurityService.logSecurityEvent({
      eventType: 'totp_enrolled',
      severity: 'high',
      actor: actorName,
      actorAdminId: adminId,
      ipAddress: getClientIp(req),
      userAgent: req?.headers?.['user-agent'],
      summary: 'TOTP authenticator app enabled and confirmed.',
      isNeon,
    });
    securityNotificationService.emitSecurityNotification({
      eventType: 'mfa_modified',
      adminId,
      summary: `TOTP authenticator app enabled for ${actorName}.`,
    }).catch(() => {});
    return sendJson(res, 200, { success: true, ...result });
  } catch (err) {
    return sendJson(res, err.statusCode || 400, { success: false, code: err.code, error: err.message });
  }
}

async function disableAdminTotp({ req, res, payload = {}, authContext }) {
  const isNeon = db.isConfigured();
  const adminId = authContext.actor?.adminId;
  const actorName = authContext.actor?.adminUsername || authContext.actor?.username || 'admin';
  const stepCheck = await adminStepUpService.checkStepUpForRequest({
    req, authContext, actionKey: 'security.mfa.modify', targetResourceId: 'totp', payload, alwaysRequire: true,
  });
  if (!stepCheck.ok) {
    return sendJson(res, stepCheck.statusCode || 403, { success: false, code: stepCheck.code, error: stepCheck.error, policy: stepCheck.policy });
  }
  try {
    const result = await adminMfaService.disableTotp({ adminId, revokedBy: actorName });
    await adminSecurityService.logSecurityEvent({
      eventType: 'totp_disabled',
      severity: 'critical',
      actor: actorName,
      actorAdminId: adminId,
      ipAddress: getClientIp(req),
      userAgent: req?.headers?.['user-agent'],
      summary: 'TOTP authenticator disabled.',
      isNeon,
    });
    securityNotificationService.emitSecurityNotification({
      eventType: 'mfa_modified',
      adminId,
      summary: `TOTP authenticator disabled for ${actorName}.`,
    }).catch(() => {});
    return sendJson(res, 200, { success: true, ...result });
  } catch (err) {
    return sendJson(res, err.statusCode || 400, { success: false, code: err.code, error: err.message });
  }
}

async function regenerateAdminRecoveryCodes({ req, res, payload = {}, authContext }) {
  const isNeon = db.isConfigured();
  const adminId = authContext.actor?.adminId;
  const actorName = authContext.actor?.adminUsername || authContext.actor?.username || 'admin';
  const mfaSt = adminId ? await adminMfaService.getMfaStatus(adminId) : { strongAuthReady: false };
  const stepCheck = await adminStepUpService.checkStepUpForRequest({
    req, authContext, actionKey: 'security.recovery.regenerate', targetResourceId: adminId || 'self', payload,
    alwaysRequire: Boolean(mfaSt.strongAuthReady),
  });
  if (!stepCheck.ok) {
    return sendJson(res, stepCheck.statusCode || 403, { success: false, code: stepCheck.code, error: stepCheck.error, policy: stepCheck.policy });
  }
  try {
    const result = await adminMfaService.generateRecoveryCodes({ adminId });
    await adminSecurityService.logSecurityEvent({
      eventType: 'recovery_codes_regenerated',
      severity: 'high',
      actor: actorName,
      actorAdminId: adminId,
      ipAddress: getClientIp(req),
      userAgent: req?.headers?.['user-agent'],
      summary: `Generated ${result.count} new single-use recovery codes (previous codes invalidated).`,
      isNeon,
    });
    securityNotificationService.emitSecurityNotification({
      eventType: 'mfa_modified',
      adminId,
      summary: `Recovery codes regenerated for ${actorName}. Previous unused codes invalidated.`,
    }).catch(() => {});
    return sendJson(res, 200, { success: true, ...result });
  } catch (err) {
    return sendJson(res, err.statusCode || 400, { success: false, code: err.code, error: err.message });
  }
}

// ---------------------------------------------------------------------------
// 11. Password Change (NIST 15+ char + Argon2id + Revoke Other Sessions)
// ---------------------------------------------------------------------------
async function changeAdminPassword({ req, res, payload = {}, authContext }) {
  const isNeon = db.isConfigured();
  const adminId = authContext.actor?.adminId;
  const actorName = authContext.actor?.adminUsername || authContext.actor?.username || 'admin';
  const currentTokenHash = authContext.token ? adminSecurityService.hashToken(authContext.token) : null;

  const result = await authService.changeAdminPassword({
    adminId,
    currentPassword: typeof payload.currentPassword === 'string' ? payload.currentPassword : '',
    newPassword: typeof payload.newPassword === 'string' ? payload.newPassword : '',
    currentTokenHash,
    username: actorName,
  });
  if (!result.success) {
    return sendJson(res, result.statusCode || 400, { success: false, code: result.code, error: result.error });
  }
  await adminSecurityService.logSecurityEvent({
    eventType: 'password_changed',
    severity: 'high',
    actor: actorName,
    actorAdminId: adminId,
    ipAddress: getClientIp(req),
    userAgent: req?.headers?.['user-agent'],
    summary: 'Administrator password changed; other sessions revoked.',
    isNeon,
  });
  securityNotificationService.emitSecurityNotification({
    eventType: 'password_changed',
    adminId,
    summary: `Password changed for administrator ${actorName}.`,
  }).catch(() => {});
  return sendJson(res, 200, result);
}

// ---------------------------------------------------------------------------
// 12. Action-Bound Step-Up Authorization
// ---------------------------------------------------------------------------
async function verifyStepUpAction({ req, res, payload = {}, authContext }) {
  const isNeon = db.isConfigured();
  const actor = authContext.actor || {};
  const adminId = actor.adminId;
  const sessionHash = actor.tokenHash || adminSecurityService.hashToken(authContext.token || '');
  const actionKey = String(payload.actionKey || '').trim();
  const targetResourceId = String(payload.targetResourceId || '').trim();
  const actionPayload = payload.payload && typeof payload.payload === 'object' ? payload.payload : {};

  if (!sensitiveActionRegistry.getActionPolicy(actionKey)) {
    return sendJson(res, 400, { success: false, code: 'UNKNOWN_SENSITIVE_ACTION', error: `Unknown sensitive action: ${actionKey}` });
  }

  let verifiedMethod = null;
  if (payload.passkeyResponse && payload.passkeyChallenge) {
    try {
      await adminPasskeyService.verifyAuthentication({
        response: payload.passkeyResponse,
        challenge: payload.passkeyChallenge,
        adminId,
        purpose: 'step_up',
        req,
      });
      verifiedMethod = 'passkey';
    } catch (err) {
      return sendJson(res, err.statusCode || 401, { success: false, code: err.code, error: err.message });
    }
  } else if (payload.totpCode) {
    const resTotp = await adminMfaService.verifyTotpCode({ adminId, code: payload.totpCode, username: actor.adminUsername });
    if (!resTotp.valid) {
      return sendJson(res, 401, { success: false, code: resTotp.code, error: resTotp.error });
    }
    verifiedMethod = 'totp';
  } else if (typeof payload.password === 'string' && payload.password.length > 0) {
    const mfaSt = await adminMfaService.getMfaStatus(adminId);
    if (mfaSt.strongAuthReady && process.env.ADMIN_STEP_UP_ALLOW_PASSWORD !== 'true') {
      return sendJson(res, 403, {
        success: false,
        code: 'STRONG_STEP_UP_REQUIRED',
        error: 'Use your enrolled passkey or authenticator code for sensitive action verification.',
      });
    }
    const cred = await authService.verifyAdminCredentials({ username: actor.adminUsername, password: payload.password });
    if (!cred.valid) {
      return sendJson(res, 401, { success: false, code: 'INVALID_CREDENTIALS', error: 'Password verification failed.' });
    }
    verifiedMethod = 'password_reauth';
  } else {
    return sendJson(res, 400, { success: false, code: 'VERIFICATION_REQUIRED', error: 'Provide passkey assertion, authenticator code, or password.' });
  }

  try {
    const issued = await adminStepUpService.issueStepUpToken({
      adminId,
      sessionHash,
      actionKey,
      targetResourceId,
      payload: actionPayload,
      verificationMethod: verifiedMethod,
    });
    await adminSecurityService.logSecurityEvent({
      eventType: 'step_up_verified',
      severity: 'info',
      actor: actor.adminUsername || 'admin',
      actorAdminId: adminId,
      ipAddress: getClientIp(req),
      userAgent: req?.headers?.['user-agent'],
      summary: `Step-up authorized for ${actionKey} via ${verifiedMethod}.`,
      metadata: { actionKey, method: verifiedMethod, singleUse: issued.singleUse },
      isNeon,
    });
    return sendJson(res, 200, { success: true, ...issued });
  } catch (err) {
    return sendJson(res, err.statusCode || 400, { success: false, code: err.code, error: err.message });
  }
}

// ---------------------------------------------------------------------------
// 13. Emergency Lockdown Status / Activate / Recover
// ---------------------------------------------------------------------------
async function getLockdownStatusRoute({ res }) {
  const status = await adminLockdownService.getLockdownStatus();
  return sendJson(res, 200, { success: true, ...status });
}

async function activateEmergencyLockdown({ req, res, payload = {}, authContext }) {
  const role = String(authContext.actor?.adminRole || authContext.actor?.role || '').toLowerCase();
  if (role !== 'superadmin') {
    return sendJson(res, 403, { success: false, code: 'OWNER_REQUIRED', error: 'Only superadmin owner can activate emergency lockdown.' });
  }
  const stepCheck = await adminStepUpService.checkStepUpForRequest({
    req, authContext, actionKey: 'security.emergency_lockdown', targetResourceId: 'platform', payload,
  });
  if (!stepCheck.ok) {
    return sendJson(res, stepCheck.statusCode || 403, { success: false, code: stepCheck.code, error: stepCheck.error, policy: stepCheck.policy });
  }
  const adminId = authContext.actor?.adminId;
  const actorName = authContext.actor?.adminUsername || 'owner';
  const result = await adminLockdownService.activateLockdown({
    adminId,
    reason: payload.reason || 'Owner-initiated emergency security lockdown',
    revokedBy: `lockdown:${actorName}`,
  });
  clearAdminAuthCookies(req, res);
  await adminSecurityService.logSecurityEvent({
    eventType: 'emergency_lockdown_activated',
    severity: 'critical',
    actor: actorName,
    actorAdminId: adminId,
    ipAddress: getClientIp(req),
    userAgent: req?.headers?.['user-agent'],
    summary: `EMERGENCY LOCKDOWN ACTIVATED. Revoked ${result.revokedSessionsCount} session(s) and ${result.revokedDevicesCount} device(s).`,
    isNeon: true,
  });
  securityNotificationService.emitSecurityNotification({
    eventType: 'emergency_lockdown_activated',
    adminId,
    summary: `Emergency lockdown activated by ${actorName}. All admin sessions revoked.`,
  }).catch(() => {});
  return sendJson(res, 200, { success: true, ...result });
}

async function recoverEmergencyLockdown({ req, res, payload = {} }) {
  const clientIp = getClientIp(req);
  const username = String(payload.username || '').trim();
  const rate = await persistentRateLimitService.checkAdminRecoveryRateLimit({ clientIp, username: username || 'lockdown_recovery' });
  if (!rate.allowed) {
    return sendJson(res, rate.statusCode || 429, { success: false, code: rate.code, error: rate.error });
  }

  const user = username ? await repos.adminUsers.findByUsername(username) : null;
  if (!user || !user.is_active || String(user.role || '').toLowerCase() !== 'superadmin') {
    await persistentRateLimitService.recordAdminRecoveryFailure({ clientIp, username: username || 'lockdown_recovery' });
    return sendJson(res, 403, { success: false, code: 'OWNER_VERIFICATION_FAILED', error: 'Owner verification failed.' });
  }

  let verified = false;
  if (payload.passkeyResponse && payload.passkeyChallenge) {
    try {
      await adminPasskeyService.verifyAuthentication({
        response: payload.passkeyResponse,
        challenge: payload.passkeyChallenge,
        adminId: user.id,
        purpose: 'recovery',
        req,
      });
      verified = true;
    } catch (_) {
      verified = false;
    }
  } else if (payload.totpCode) {
    const t = await adminMfaService.verifyTotpCode({ adminId: user.id, code: payload.totpCode, username: user.username });
    verified = t.valid;
  } else if (typeof payload.password === 'string' && payload.password.length > 0) {
    const c = await authService.verifyAdminCredentials({ username: user.username, password: payload.password });
    verified = c.valid;
  }

  if (!verified) {
    await persistentRateLimitService.recordAdminRecoveryFailure({ clientIp, username: user.username });
    return sendJson(res, 403, { success: false, code: 'OWNER_VERIFICATION_FAILED', error: 'Owner verification failed.' });
  }

  try {
    const rec = await adminLockdownService.recoverFromLockdown({
      recoveryNonce: payload.recoveryNonce,
      recoveredByAdminId: user.id,
      reason: payload.reason || 'Owner verified recovery',
    });
    await adminSecurityService.logSecurityEvent({
      eventType: 'emergency_lockdown_recovered',
      severity: 'critical',
      actor: user.username,
      actorAdminId: user.id,
      ipAddress: clientIp,
      userAgent: req?.headers?.['user-agent'],
      summary: 'Platform recovered from emergency security lockdown by verified owner.',
      isNeon: true,
    });
    securityNotificationService.emitSecurityNotification({
      eventType: 'emergency_lockdown_recovered',
      adminId: user.id,
      summary: `Emergency lockdown lifted by ${user.username}.`,
    }).catch(() => {});
    return sendJson(res, 200, { success: true, ...rec });
  } catch (err) {
    await persistentRateLimitService.recordAdminRecoveryFailure({ clientIp, username: user.username });
    return sendJson(res, err.statusCode || 403, { success: false, code: err.code, error: err.message });
  }
}

// ---------------------------------------------------------------------------
// 14. Trusted Device & Active Session Management
// ---------------------------------------------------------------------------
async function renameAdminDevice({ res, payload = {}, authContext }) {
  const isNeon = db.isConfigured();
  const adminSess = authContext.actor || {};
  const result = await adminSecurityService.renameTrustedDeviceByRef({
    adminId: adminSess.adminId || null,
    deviceRef: payload.deviceRef,
    newLabel: payload.newLabel || payload.deviceLabel,
    isNeon,
  });
  if (!result.success) return sendJson(res, 404, result);
  return sendJson(res, 200, result);
}

async function revokeAdminDevice({ req, res, payload = {}, authContext }) {
  const isNeon = db.isConfigured();
  const adminSess = authContext.actor || {};
  const devRecog = await adminSecurityService.recognizeTrustedDevice({ req, isNeon });
  const result = await adminSecurityService.revokeTrustedDeviceByRef({
    adminId: adminSess.adminId || null,
    deviceRef: payload.deviceRef,
    revokedBy: adminSess.adminUsername || adminSess.username || 'admin',
    isNeon,
  });
  if (!result.success) {
    return sendJson(res, 404, result);
  }
  if (devRecog.tokenHash && result.tokenHash === devRecog.tokenHash) {
    adminSecurityService.appendSetCookie(res, adminSecurityService.buildCookieHeader(
      adminSecurityService.COOKIE_DEVICE, '', { httpOnly: true, sameSite: 'Lax', maxAge: 0, secure: adminSecurityService.isHttpsRequest(req) }
    ));
  }
  await adminSecurityService.logSecurityEvent({
    eventType: 'device_revoked',
    severity: 'warning',
    actor: adminSess.adminUsername || adminSess.username || 'admin',
    actorAdminId: adminSess.adminId || null,
    ipAddress: getClientIp(req),
    userAgent: req?.headers?.['user-agent'],
    summary: `Trusted device revoked (${result.deviceLabel}).`,
    isNeon,
  });
  return sendJson(res, 200, { success: true });
}

async function logoutAdminSession({ req, res, payload = {}, authContext, deps = {} }) {
  const isNeon = db.isConfigured();
  const token = authContext.token || '';
  const adminSess = authContext.actor || {};
  const targetRef = String(payload.sessionRef || '').trim();
  const currentTokenHash = adminSecurityService.hashToken(token);
  let revokedCurrent = false;

  if (isNeon) {
    const dbSessions = await repos.authSessions.listActiveAdminSessions(adminSess.adminId || null);
    for (const s of dbSessions) {
      if (adminSecurityService.makeOpaqueRef('sess', s.token_hash) === targetRef) {
        await repos.authSessions.revokeSession(s.token_hash, 'admin_session_revoked');
        if (s.token_hash === currentTokenHash) revokedCurrent = true;
      }
    }
  }
  if (revokedCurrent && typeof deps.revokeAdminSession === 'function') {
    deps.revokeAdminSession(token);
  }

  await adminSecurityService.logSecurityEvent({
    eventType: 'session_revoked',
    severity: 'info',
    actor: adminSess.adminUsername || adminSess.username || 'admin',
    actorAdminId: adminSess.adminId || null,
    ipAddress: getClientIp(req),
    userAgent: req?.headers?.['user-agent'],
    summary: revokedCurrent ? 'Current admin session logged out.' : 'An active admin session was revoked.',
    isNeon,
  });
  if (revokedCurrent) {
    clearAdminAuthCookies(req, res);
  }
  return sendJson(res, 200, { success: true, revokedCurrent });
}

async function logoutOtherAdminSessions({ req, res, authContext }) {
  const isNeon = db.isConfigured();
  const token = authContext.token || '';
  const adminSess = authContext.actor || {};
  const currentTokenHash = adminSecurityService.hashToken(token);
  let count = 0;
  if (isNeon) {
    count = await repos.authSessions.revokeOtherAdminSessions(currentTokenHash, 'admin_logout_others', adminSess.adminId || null);
  }
  await adminSecurityService.logSecurityEvent({
    eventType: 'session_revoked',
    severity: 'info',
    actor: adminSess.adminUsername || adminSess.username || 'admin',
    actorAdminId: adminSess.adminId || null,
    ipAddress: getClientIp(req),
    userAgent: req?.headers?.['user-agent'],
    summary: `Logged out ${count} other active admin session(s).`,
    isNeon,
  });
  return sendJson(res, 200, { success: true, revokedCount: count });
}

async function logoutAllAdminSessions({ req, res, authContext, deps = {} }) {
  const isNeon = db.isConfigured();
  const adminSess = authContext.actor || {};
  let count = 0;
  if (isNeon) {
    count = await repos.authSessions.revokeAllForAdmin(adminSess.adminId, 'admin_logout_all');
  }
  if (typeof deps.revokeAdminSession === 'function' && authContext.token) {
    deps.revokeAdminSession(authContext.token);
  }
  clearAdminAuthCookies(req, res);
  await adminSecurityService.logSecurityEvent({
    eventType: 'session_revoked',
    severity: 'warning',
    actor: adminSess.adminUsername || adminSess.username || 'admin',
    actorAdminId: adminSess.adminId || null,
    ipAddress: getClientIp(req),
    userAgent: req?.headers?.['user-agent'],
    summary: `Signed out all ${count} active admin session(s).`,
    isNeon,
  });
  return sendJson(res, 200, { success: true, revokedCount: count, revokedCurrent: true });
}

module.exports = {
  getAdminCaptcha,
  loginAdmin,
  verifyMfaLogin,
  beginPasskeyLogin,
  finishPasskeyLogin,
  logoutAdmin,
  loginStaff,
  logoutStaff,
  touchAdminActivity,
  getAdminSecurityOverview,
  listSecurityEvents,
  beginPasskeyEnroll,
  finishPasskeyEnroll,
  renameAdminPasskey,
  revokeAdminPasskey,
  beginTotpEnroll,
  confirmTotpEnroll,
  disableAdminTotp,
  regenerateAdminRecoveryCodes,
  changeAdminPassword,
  verifyStepUpAction,
  getLockdownStatusRoute,
  activateEmergencyLockdown,
  recoverEmergencyLockdown,
  renameAdminDevice,
  revokeAdminDevice,
  logoutAdminSession,
  logoutOtherAdminSessions,
  logoutAllAdminSessions,
};
