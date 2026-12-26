/**
 * Canonical Auth & Session Service (B7-B1)
 *
 * Replaces authBridge / handleSharedAuthAction in server.js for all 9
 * /api/v1/auth/* endpoints. Backed by PostgreSQL repositories (admin_users,
 * staff_auth, auth_sessions, auth_rate_limits, admin_security_events,
 * admin_trusted_devices) with zero appState / local_data.json dependency.
 */
'use strict';

const crypto = require('crypto');
const db = require('../db/index');
const repos = require('../db/repositories/index');
const authService = require('./authService');
const adminSecurityService = require('./adminSecurityService');
const securityPolicyService = require('./securityPolicyService');
const logger = require('../lib/logger');

const ADMIN_SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const STAFF_SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_FAILED_ATTEMPTS = 5;
const COOLDOWN_PERIOD_MS = 5 * 60 * 1000;

const failedStaffLogins = new Map();

function getClientIp(req) {
  if (!req) return 'unknown';
  const rawXff = req.headers && req.headers['x-forwarded-for'];
  const xff = Array.isArray(rawXff) ? rawXff[0] : rawXff;
  if (xff && typeof xff === 'string') {
    return xff.split(',')[0].trim();
  }
  return (req.socket && req.socket.remoteAddress) || 'unknown';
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

function checkStaffRateLimit(clientIp, identifier) {
  const key = `${clientIp}:${String(identifier || '').toLowerCase()}`;
  const now = Date.now();
  const record = failedStaffLogins.get(key);
  if (!record) return { allowed: true };
  if (record.lockedUntil && now < record.lockedUntil) {
    const remainingSec = Math.ceil((record.lockedUntil - now) / 1000);
    return {
      allowed: false,
      remainingSec,
      error: `Too many failed attempts. Please try again after ${Math.ceil(remainingSec / 60)} minutes. (Account temporarily locked for security)`
    };
  }
  if (record.lockedUntil && now >= record.lockedUntil) {
    failedStaffLogins.delete(key);
  }
  return { allowed: true };
}

function recordStaffFailedLogin(clientIp, identifier) {
  const key = `${clientIp}:${String(identifier || '').toLowerCase()}`;
  const now = Date.now();
  const record = failedStaffLogins.get(key) || { count: 0, firstFailAt: now, lockedUntil: 0 };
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
  failedStaffLogins.set(key, record);
}

function clearStaffRateLimit(clientIp, identifier) {
  failedStaffLogins.delete(`${clientIp}:${String(identifier || '').toLowerCase()}`);
}

function sendJson(res, statusCode, body) {
  res.writeHead(statusCode, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
  return true;
}

async function getAdminCaptcha({ req, res, payload = {} }) {
  const isNeon = db.isConfigured();
  const clientIp = getClientIp(req);
  const username = String(payload.username || 'admin').trim();
  const challenge = adminSecurityService.generateCaptchaChallenge({ clientIp, username });
  if (!challenge.success) {
    return sendJson(res, 429, challenge);
  }
  await adminSecurityService.logSecurityEvent({
    eventType: 'captcha_triggered',
    actor: username,
    ipAddress: clientIp,
    userAgent: req?.headers?.['user-agent'],
    summary: 'Security verification challenge issued for admin login.',
    isNeon
  });
  return sendJson(res, 200, challenge);
}

async function loginAdmin({ req, res, payload = {}, deps = {} }) {
  const isNeon = db.isConfigured();
  if (!isNeon && !deps.allowNonPgTest) {
    return sendJson(res, 503, { success: false, error: 'PostgreSQL authentication store is not configured.' });
  }

  const clientIp = getClientIp(req);
  const username = String(payload.username || 'admin').trim();
  const userAgent = req?.headers?.['user-agent'] || '';
  const isAuto = !!payload.isAuto;

  const deviceRecognition = await adminSecurityService.recognizeTrustedDevice({ req, isNeon });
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
      isNeon
    });
    return sendJson(res, 429, {
      success: false,
      rateLimited: true,
      remainingSec: rateCheck.remainingSec,
      captchaRequired: true,
      error: rateCheck.error
    });
  }

  if (rateCheck.progressiveDelayMs > 0) {
    await new Promise((r) => setTimeout(r, rateCheck.progressiveDelayMs));
  }

  adminSecurityService.beginAdminLoginAttempt(clientIp, username);
  try {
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
          isNeon
        });
        return sendJson(res, 403, {
          success: false,
          captchaRequired: true,
          captcha: freshCap.success ? freshCap : null,
          error: 'Security verification challenge is required to continue.'
        });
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
          isNeon
        });
        return sendJson(res, 403, {
          success: false,
          captchaRequired: true,
          captcha: freshCap.success ? freshCap : null,
          error: capCheck.error
        });
      }
    }

    const inputPass = String(payload.password || '').trim();
    if (!inputPass) {
      if (!isAuto) adminSecurityService.recordAdminLoginFailure({ clientIp, username });
      return sendJson(res, 401, { success: false, error: 'Invalid administrator credentials.' });
    }

    const uaMeta = adminSecurityService.parseUserAgent(userAgent);
    const isHttps = adminSecurityService.isHttpsRequest(req);
    const existingCookies = adminSecurityService.parseCookies(req);
    const oldSessToken = existingCookies[adminSecurityService.COOKIE_SESSION] || '';

    const authSvc = deps.authService || authService;
    try {
      const authRes = await authSvc.loginAdmin({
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
        const sessionToken = authRes.token;

        adminSecurityService.resetAdminLoginRateLimit({ clientIp, username });
        if (oldSessToken && oldSessToken !== sessionToken) {
          if (typeof deps.revokeAdminSession === 'function') deps.revokeAdminSession(oldSessToken);
          try { await authSvc.logout(oldSessToken, 'session_rotation'); } catch (_) {}
        }
        if (typeof deps.recordAdminSession === 'function') {
          deps.recordAdminSession(sessionToken, {
            username: adminUsername,
            role: adminRole,
            adminId: authRes.adminId || null,
            createdAt: Date.now(),
            lastActivityAt: Date.now(),
            expiresAt: Date.now() + ADMIN_SESSION_TTL_MS,
            deviceLabel: uaMeta.deviceLabel,
            browser: uaMeta.browser,
            os: uaMeta.os,
            trustedDeviceId: deviceRecognition.device ? deviceRecognition.device.id : null
          });
        }

        const devRes = await adminSecurityService.registerOrTouchTrustedDevice({
          req,
          adminId: authRes.adminId || null,
          ipAddress: clientIp,
          userAgent,
          isNeon
        });
        const csrfToken = crypto.randomBytes(24).toString('hex');
        const sessMaxAge = Math.floor(adminSecurityService.ADMIN_ABSOLUTE_TTL_MS / 1000);
        const devMaxAge = Math.floor(adminSecurityService.TRUSTED_DEVICE_TTL_MS / 1000);
        adminSecurityService.appendSetCookie(res, adminSecurityService.buildCookieHeader(
          adminSecurityService.COOKIE_SESSION, sessionToken, { httpOnly: true, sameSite: 'Lax', maxAge: sessMaxAge, secure: isHttps }
        ));
        adminSecurityService.appendSetCookie(res, adminSecurityService.buildCookieHeader(
          adminSecurityService.COOKIE_CSRF, csrfToken, { httpOnly: false, sameSite: 'Lax', maxAge: sessMaxAge, secure: isHttps }
        ));
        if (devRes && devRes.rawToken) {
          adminSecurityService.appendSetCookie(res, adminSecurityService.buildCookieHeader(
            adminSecurityService.COOKIE_DEVICE, devRes.rawToken, { httpOnly: true, sameSite: 'Lax', maxAge: devMaxAge, secure: isHttps }
          ));
          await adminSecurityService.logSecurityEvent({
            eventType: 'device_registered',
            actor: adminUsername,
            ipAddress: clientIp,
            userAgent,
            summary: `Trusted device registered (${uaMeta.deviceLabel}).`,
            isNeon
          });
        }
        await adminSecurityService.logSecurityEvent({
          eventType: 'login_success',
          actor: adminUsername,
          ipAddress: clientIp,
          userAgent,
          summary: `Admin signed in (${uaMeta.deviceLabel}${deviceRecognition.recognized ? ', recognized device' : ', new device'}).`,
          isNeon
        });
        return sendJson(res, 200, {
          success: true,
          token: sessionToken,
          csrfToken,
          expiresIn: ADMIN_SESSION_TTL_MS / 1000,
          deviceRecognized: !!deviceRecognition.recognized,
          user: { username: adminUsername, role: adminRole, userType: 'admin' }
        });
      }
    } catch (authErr) {
      logger.error('auth_login_admin_failed', { error: authErr });
    }

    if (!isAuto) {
      const failInfo = adminSecurityService.recordAdminLoginFailure({ clientIp, username });
      await adminSecurityService.logSecurityEvent({
        eventType: 'login_failed',
        actor: username,
        ipAddress: clientIp,
        userAgent,
        summary: `Failed admin login attempt (${uaMeta.deviceLabel}).`,
        isNeon
      });
      if (!process.env.ADMIN_PASSWORD || !process.env.ADMIN_PASSWORD.trim()) {
        return sendJson(res, 401, { success: false, error: 'Admin authentication is not configured on the server.' });
      }
      let nextCaptcha = null;
      if (failInfo.captchaRequired && !failInfo.locked) {
        const cap = adminSecurityService.generateCaptchaChallenge({ clientIp, username });
        if (cap.success) nextCaptcha = cap;
      }
      return sendJson(res, failInfo.locked ? 429 : 401, {
        success: false,
        rateLimited: failInfo.locked,
        captchaRequired: failInfo.captchaRequired,
        captcha: nextCaptcha,
        error: failInfo.locked ? 'Too many failed login attempts. Please try again in 5 minute(s).' : 'Invalid administrator credentials.'
      });
    }

    return sendJson(res, 401, { success: false, error: 'Invalid administrator credentials.' });
  } finally {
    adminSecurityService.endAdminLoginAttempt(clientIp, username);
  }
}

async function logoutAdmin({ req, res, authContext = null, deps = {} }) {
  const isNeon = db.isConfigured();
  const clientIp = getClientIp(req);
  const isHttps = adminSecurityService.isHttpsRequest(req);
  const token = (authContext && authContext.token) || '';
  if (typeof deps.revokeAdminSession === 'function' && token) {
    deps.revokeAdminSession(token);
  }
  const authSvc = deps.authService || authService;
  if (isNeon && token) {
    try { await authSvc.logout(token, 'user_logout'); } catch (_) {}
  }
  await adminSecurityService.logSecurityEvent({
    eventType: 'logout',
    actor: (authContext && authContext.actor && authContext.actor.username) || 'admin',
    ipAddress: clientIp,
    userAgent: req?.headers?.['user-agent'],
    summary: 'Admin signed out and session revoked.',
    isNeon
  });
  adminSecurityService.appendSetCookie(res, adminSecurityService.buildCookieHeader(
    adminSecurityService.COOKIE_SESSION, '', { httpOnly: true, sameSite: 'Lax', maxAge: 0, secure: isHttps }
  ));
  adminSecurityService.appendSetCookie(res, adminSecurityService.buildCookieHeader(
    adminSecurityService.COOKIE_CSRF, '', { httpOnly: false, sameSite: 'Lax', maxAge: 0, secure: isHttps }
  ));
  return sendJson(res, 200, { success: true, message: 'Admin session revoked successfully.' });
}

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

  const rateCheck = checkStaffRateLimit(clientIp, rateKey);
  if (!rateCheck.allowed) {
    return sendJson(res, 429, { success: false, code: 'RATE_LIMITED', rateLimited: true, error: rateCheck.error });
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
      deviceId
    });
    if (authRes.sessionConflict) {
      return sendJson(res, 409, authRes);
    }
    if (authRes.success) {
      clearStaffRateLimit(clientIp, rateKey);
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
          expiresAt: Date.now() + STAFF_SESSION_TTL_MS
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
        expiresAt: authRes.expiresAt
      });
    }
    recordStaffFailedLogin(clientIp, rateKey);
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

async function getAdminSecurityOverview({ req, res, authContext }) {
  const isNeon = db.isConfigured();
  const token = authContext.token || '';
  const adminSess = authContext.actor || {};
  const currentTokenHash = adminSecurityService.hashToken(token);
  const devRecog = await adminSecurityService.recognizeTrustedDevice({ req, isNeon });
  const devices = await adminSecurityService.listTrustedDevicesForUI({
    adminId: adminSess.adminId || null,
    currentDeviceHash: devRecog.tokenHash,
    isNeon
  });

  let activeSessions = [];
  if (isNeon) {
    try {
      const dbSessions = await repos.authSessions.listActiveAdminSessions(adminSess.adminId || null);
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
            createdAt: s.created_at,
            lastActivityAt: s.last_activity_at || s.created_at,
            expiresAt: s.expires_at,
            isCurrent: s.token_hash === currentTokenHash
          };
        });
    } catch (_) {}
  }

  const events = await adminSecurityService.listSecurityEventsForUI({ limit: 40, isNeon });
  return sendJson(res, 200, {
    success: true,
    accountSecurity: {
      passwordAuthEnabled: Boolean(process.env.ADMIN_PASSWORD && process.env.ADMIN_PASSWORD.trim()),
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
  });
}

async function revokeAdminDevice({ req, res, payload = {}, authContext }) {
  const isNeon = db.isConfigured();
  const adminSess = authContext.actor || {};
  const devRecog = await adminSecurityService.recognizeTrustedDevice({ req, isNeon });
  const result = await adminSecurityService.revokeTrustedDeviceByRef({
    adminId: adminSess.adminId || null,
    deviceRef: payload.deviceRef,
    revokedBy: adminSess.adminUsername || adminSess.username || 'admin',
    isNeon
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
    actor: adminSess.adminUsername || adminSess.username || 'admin',
    ipAddress: getClientIp(req),
    userAgent: req?.headers?.['user-agent'],
    summary: `Trusted device revoked (${result.deviceLabel}).`,
    isNeon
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
    actor: adminSess.adminUsername || adminSess.username || 'admin',
    ipAddress: getClientIp(req),
    userAgent: req?.headers?.['user-agent'],
    summary: revokedCurrent ? 'Current admin session logged out.' : 'An active admin session was revoked.',
    isNeon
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
  return sendJson(res, 200, { success: true, revokedCurrent });
}

async function logoutOtherAdminSessions({ req, res, authContext }) {
  const isNeon = db.isConfigured();
  const token = authContext.token || '';
  const adminSess = authContext.actor || {};
  const currentTokenHash = adminSecurityService.hashToken(token);
  let count = 0;
  if (isNeon) {
    count = await repos.authSessions.revokeOtherAdminSessions(currentTokenHash, 'admin_logout_others');
  }
  await adminSecurityService.logSecurityEvent({
    eventType: 'session_revoked',
    actor: adminSess.adminUsername || adminSess.username || 'admin',
    ipAddress: getClientIp(req),
    userAgent: req?.headers?.['user-agent'],
    summary: `Logged out ${count} other active admin session(s).`,
    isNeon
  });
  return sendJson(res, 200, { success: true, revokedCount: count });
}

module.exports = {
  getAdminCaptcha,
  loginAdmin,
  logoutAdmin,
  loginStaff,
  logoutStaff,
  getAdminSecurityOverview,
  revokeAdminDevice,
  logoutAdminSession,
  logoutOtherAdminSessions
};
