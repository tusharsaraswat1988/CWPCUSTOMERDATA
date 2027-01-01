/**
 * /api/v1/auth Domain Router (B7-B1 + CWP Advanced Admin Security Shield v1.0)
 */
'use strict';

const { sendSuccess, sendError, readJsonBody } = require('./apiResponse');
const orgScopeService = require('../../services/orgScopeService');
const adminSecurityService = require('../../services/adminSecurityService');
const defaultAuthSessionService = require('../../services/authSessionService');
const adminPasskeyService = require('../../services/adminPasskeyService');
const staffDeviceSecurityService = require('../../services/staffDeviceSecurityService');
const staffDevicesRepo = require('../../db/repositories/staffDevicesRepo');
const logger = require('../../lib/logger');

async function handleAuthRoute({ method, subPath, query = {}, req, res, authContext, deps = {} }) {
  const activeLogger = (deps && deps.logger) || logger;

  if (res && typeof res.setHeader === 'function') {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
  }

  if (method === 'GET' && subPath === '/session') {
    if (!authContext || !authContext.actor) {
      const authHeader = String((req && req.headers && req.headers.authorization) || '').trim();
      const hasBearer = /^Bearer\s+/i.test(authHeader);
      if (hasBearer) {
        activeLogger.warn('api_v1_auth_rejected', {
          method,
          pathname: '/api/v1/auth/session',
          code: 'UNAUTHORIZED',
          statusCode: 401,
          hasBearer: true
        });
      } else {
        activeLogger.debug('auth_session_probe_unauthenticated', {
          method,
          pathname: '/api/v1/auth/session',
          code: 'UNAUTHORIZED',
          statusCode: 401
        });
      }
      return sendError(res, 'Authentication required', 401, 'UNAUTHORIZED');
    }
    const scope = authContext.scope || orgScopeService.buildActorScope(authContext.actor);
    if (!scope || !scope.role) {
      return sendError(res, 'Session role missing or invalid', 403, 'ROLE_MISSING');
    }
    const permissions = Object.keys(orgScopeService.D17_ROLE_PERMISSIONS[scope.role] || {});
    const reqCookies = req ? adminSecurityService.parseCookies(req) : {};
    const csrfCookieName = scope.actorType === 'staff' ? 'cwp_stf_csrf' : adminSecurityService.COOKIE_CSRF;
    const csrfToken = (reqCookies[csrfCookieName] || '').trim() || null;
    const lastActivityAt = authContext.actor.lastActivityAt || authContext.actor.createdAt || null;
    return sendSuccess(res, {
      valid: true,
      csrfToken,
      actorType: scope.actorType,
      actorId: scope.actorId,
      username: scope.username,
      role: scope.role,
      isSuperadmin: scope.isSuperadmin,
      authMethod: authContext.actor.authMethod || 'password',
      mfaVerified: Boolean(authContext.actor.mfaVerified),
      idleTimeoutSeconds: Math.round(adminSecurityService.ADMIN_IDLE_TIMEOUT_MS / 1000),
      idleWarningSeconds: Math.round(adminSecurityService.ADMIN_IDLE_WARNING_MS / 1000),
      lastActivityAt,
      expiresAt: authContext.actor.expiresAt || null,
      d17PolicyStatus: orgScopeService.D17_POLICY_STATUS,
      d17ApprovedAt: orgScopeService.D17_APPROVED_AT,
      permissions,
      user: {
        username: scope.username,
        role: scope.role,
        userType: scope.actorType
      },
      scope: {
        businessUnitIds: Array.from(scope.businessUnitIds),
        cityIds: Array.from(scope.cityIds),
        zoneIds: Array.from(scope.zoneIds),
        teamIds: Array.from(scope.teamIds),
        routeIds: Array.from(scope.routeIds)
      }
    });
  }

  const authSessionSvc = deps.authSessionService || defaultAuthSessionService;

  if (method === 'POST' && subPath === '/admin/captcha') {
    const body = req ? await readJsonBody(req) : {};
    return authSessionSvc.getAdminCaptcha({ req, res, payload: body, deps });
  }
  if (method === 'POST' && subPath === '/admin/login') {
    const body = req ? await readJsonBody(req) : {};
    return authSessionSvc.loginAdmin({ req, res, payload: body, deps });
  }
  if (method === 'POST' && subPath === '/admin/mfa/verify') {
    const body = req ? await readJsonBody(req) : {};
    return authSessionSvc.verifyMfaLogin({ req, res, payload: body, deps });
  }
  if (method === 'POST' && subPath === '/admin/passkeys/login/options') {
    const body = req ? await readJsonBody(req) : {};
    return authSessionSvc.beginPasskeyLogin({ req, res, payload: body, deps });
  }
  if (method === 'POST' && subPath === '/admin/passkeys/login/verify') {
    const body = req ? await readJsonBody(req) : {};
    return authSessionSvc.finishPasskeyLogin({ req, res, payload: body, deps });
  }
  if (method === 'POST' && subPath === '/admin/logout') {
    const body = req ? await readJsonBody(req) : {};
    return authSessionSvc.logoutAdmin({ req, res, payload: body, authContext, deps });
  }
  if (method === 'POST' && subPath === '/admin/lockdown/recover') {
    const body = req ? await readJsonBody(req) : {};
    return authSessionSvc.recoverEmergencyLockdown({ req, res, payload: body, deps });
  }

  if (method === 'POST' && subPath === '/staff/login') {
    const body = req ? await readJsonBody(req) : {};
    return authSessionSvc.loginStaff({ req, res, payload: body, deps });
  }
  if (method === 'POST' && subPath === '/staff/logout') {
    const body = req ? await readJsonBody(req) : {};
    return authSessionSvc.logoutStaff({ req, res, payload: body, authContext, deps });
  }

  if (method === 'POST' && subPath === '/staff/devices/register') {
    if (!authContext || !authContext.actor || authContext.actorType !== 'staff') {
      return sendError(res, 'Authenticated staff session required', 401, 'UNAUTHORIZED');
    }
    const staffId = authContext.actor.staffId;
    if (!staffId) return sendError(res, 'Staff identity required', 403, 'STAFF_IDENTITY_REQUIRED');
    const body = req ? await readJsonBody(req) : {};
    try {
      const device = await staffDeviceSecurityService.registerDevice({
        staffId,
        deviceInstallationId: body.deviceInstallationId || body.deviceId,
        platform: body.platform || 'android',
        deviceModel: body.deviceModel,
        osVersion: body.osVersion,
        appVersion: body.appVersion,
        publicKeySpki: body.publicKeySpki,
        keyStorageTier: body.keyStorageTier,
        biometricEnabled: body.biometricEnabled,
        integrityStatus: body.integrityStatus,
        actor: authContext.actor.staffCode || staffId,
      });
      return sendSuccess(res, {
        deviceId: device.id,
        status: device.status,
        platform: device.platform,
        integrityStatus: device.integrity_status,
        hasPublicKey: Boolean(device.public_key_spki),
      }, 201);
    } catch (err) {
      return sendError(res, err.message, err.statusCode || 400, err.code || 'DEVICE_ERROR');
    }
  }

  if (method === 'POST' && subPath === '/staff/devices/challenge') {
    if (!authContext || !authContext.actor || authContext.actorType !== 'staff') {
      return sendError(res, 'Authenticated staff session required', 401, 'UNAUTHORIZED');
    }
    const staffId = authContext.actor.staffId;
    const body = req ? await readJsonBody(req) : {};
    try {
      const ch = await staffDeviceSecurityService.issueChallenge({
        staffId,
        deviceId: body.deviceId,
        purpose: body.purpose || 'auth',
      });
      return sendSuccess(res, ch);
    } catch (err) {
      return sendError(res, err.message, err.statusCode || 400, err.code || 'CHALLENGE_ERROR');
    }
  }

  if (method === 'POST' && subPath === '/staff/devices/verify') {
    if (!authContext || !authContext.actor || authContext.actorType !== 'staff') {
      return sendError(res, 'Authenticated staff session required', 401, 'UNAUTHORIZED');
    }
    const staffId = authContext.actor.staffId;
    const body = req ? await readJsonBody(req) : {};
    const result = await staffDeviceSecurityService.verifyChallengeResponse({
      staffId,
      deviceId: body.deviceId,
      challenge: body.challenge,
      signatureBase64: body.signatureBase64,
    });
    if (!result.verified) {
      return sendError(res, 'Device verification failed', 403, result.code || 'DEVICE_VERIFICATION_FAILED');
    }
    return sendSuccess(res, result);
  }

  if (!authContext || !authContext.actor) {
    return sendError(res, 'Authentication required', 401, 'UNAUTHORIZED');
  }
  if (authContext.actorType !== 'admin') {
    return sendError(res, 'Admin session required', 403, 'FORBIDDEN');
  }

  const adminStaffDevicesMatch = subPath.match(/^\/admin\/staff\/([^/]+)\/devices$/);
  if (method === 'GET' && adminStaffDevicesMatch) {
    const targetStaffId = decodeURIComponent(adminStaffDevicesMatch[1]);
    const devices = await staffDevicesRepo.listByStaffId(targetStaffId);
    return sendSuccess(res, { devices });
  }

  const adminRevokeDeviceMatch = subPath.match(/^\/admin\/staff-devices\/([^/]+)\/revoke$/);
  if (method === 'POST' && adminRevokeDeviceMatch) {
    const deviceId = decodeURIComponent(adminRevokeDeviceMatch[1]);
    const body = req ? await readJsonBody(req) : {};
    const revoked = await staffDeviceSecurityService.revokeDeviceWithSessions({
      deviceId,
      revokedBy: authContext.actor.username || 'admin',
      reason: body.reason || 'admin_revoked',
      replacedByDeviceId: body.replacedByDeviceId || null,
    });
    if (!revoked) return sendError(res, 'Device not found', 404, 'DEVICE_NOT_FOUND');
    return sendSuccess(res, { device: revoked });
  }

  if (method === 'GET' && subPath === '/admin/security-overview') {
    return authSessionSvc.getAdminSecurityOverview({ req, res, authContext, deps });
  }
  if (method === 'GET' && subPath === '/admin/security-events') {
    return authSessionSvc.listSecurityEvents({ req, res, query, authContext, deps });
  }
  if (method === 'POST' && subPath === '/admin/session/activity') {
    return authSessionSvc.touchAdminActivity({ req, res, authContext, deps });
  }

  if (method === 'POST' && subPath === '/admin/passkeys/enroll/options') {
    const body = req ? await readJsonBody(req) : {};
    return authSessionSvc.beginPasskeyEnroll({ req, res, payload: body, authContext, deps });
  }
  if (method === 'POST' && subPath === '/admin/passkeys/enroll/verify') {
    const body = req ? await readJsonBody(req) : {};
    return authSessionSvc.finishPasskeyEnroll({ req, res, payload: body, authContext, deps });
  }
  if (method === 'POST' && subPath === '/admin/passkeys/step-up/options') {
    try {
      const data = await adminPasskeyService.beginAuthentication({
        adminId: authContext.actor.adminId,
        purpose: 'step_up',
        req,
      });
      return sendSuccess(res, data);
    } catch (err) {
      return sendError(res, err.message, err.statusCode || 400, err.code || 'PASSKEY_ERROR');
    }
  }
  const passkeyRenameMatch = subPath.match(/^\/admin\/passkeys\/([^/]+)\/rename$/);
  if (method === 'POST' && passkeyRenameMatch) {
    const body = req ? await readJsonBody(req) : {};
    return authSessionSvc.renameAdminPasskey({ req, res, passkeyId: decodeURIComponent(passkeyRenameMatch[1]), payload: body, authContext, deps });
  }
  const passkeyRevokeMatch = subPath.match(/^\/admin\/passkeys\/([^/]+)\/revoke$/);
  if (method === 'POST' && passkeyRevokeMatch) {
    const body = req ? await readJsonBody(req) : {};
    return authSessionSvc.revokeAdminPasskey({ req, res, passkeyId: decodeURIComponent(passkeyRevokeMatch[1]), payload: body, authContext, deps });
  }

  if (method === 'POST' && subPath === '/admin/totp/enroll/start') {
    const body = req ? await readJsonBody(req) : {};
    return authSessionSvc.beginTotpEnroll({ req, res, payload: body, authContext, deps });
  }
  if (method === 'POST' && subPath === '/admin/totp/enroll/confirm') {
    const body = req ? await readJsonBody(req) : {};
    return authSessionSvc.confirmTotpEnroll({ req, res, payload: body, authContext, deps });
  }
  if (method === 'POST' && subPath === '/admin/totp/disable') {
    const body = req ? await readJsonBody(req) : {};
    return authSessionSvc.disableAdminTotp({ req, res, payload: body, authContext, deps });
  }
  if (method === 'POST' && subPath === '/admin/recovery-codes/regenerate') {
    const body = req ? await readJsonBody(req) : {};
    return authSessionSvc.regenerateAdminRecoveryCodes({ req, res, payload: body, authContext, deps });
  }

  if (method === 'POST' && subPath === '/admin/password/change') {
    const body = req ? await readJsonBody(req) : {};
    return authSessionSvc.changeAdminPassword({ req, res, payload: body, authContext, deps });
  }
  if (method === 'POST' && subPath === '/admin/step-up/verify') {
    const body = req ? await readJsonBody(req) : {};
    return authSessionSvc.verifyStepUpAction({ req, res, payload: body, authContext, deps });
  }

  if (method === 'GET' && subPath === '/admin/lockdown/status') {
    return authSessionSvc.getLockdownStatusRoute({ req, res, authContext, deps });
  }
  if (method === 'POST' && subPath === '/admin/lockdown/activate') {
    const body = req ? await readJsonBody(req) : {};
    return authSessionSvc.activateEmergencyLockdown({ req, res, payload: body, authContext, deps });
  }

  if (method === 'POST' && subPath === '/admin/devices/rename') {
    const body = req ? await readJsonBody(req) : {};
    return authSessionSvc.renameAdminDevice({ req, res, payload: body, authContext, deps });
  }
  if (method === 'POST' && subPath === '/admin/devices/revoke') {
    const body = req ? await readJsonBody(req) : {};
    return authSessionSvc.revokeAdminDevice({ req, res, payload: body, authContext, deps });
  }
  if (method === 'POST' && subPath === '/admin/sessions/logout') {
    const body = req ? await readJsonBody(req) : {};
    return authSessionSvc.logoutAdminSession({ req, res, payload: body, authContext, deps });
  }
  if (method === 'POST' && subPath === '/admin/sessions/logout-others') {
    const body = req ? await readJsonBody(req) : {};
    return authSessionSvc.logoutOtherAdminSessions({ req, res, payload: body, authContext, deps });
  }
  if (method === 'POST' && subPath === '/admin/sessions/logout-all') {
    const body = req ? await readJsonBody(req) : {};
    return authSessionSvc.logoutAllAdminSessions({ req, res, payload: body, authContext, deps });
  }

  return false;
}

module.exports = {
  handleAuthRoute
};
