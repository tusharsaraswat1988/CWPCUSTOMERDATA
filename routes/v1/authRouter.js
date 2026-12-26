/**
 * /api/v1/auth Domain Router (B7-B1 Canonical — Zero authBridge dependency)
 */
'use strict';

const { sendSuccess, sendError, readJsonBody } = require('./apiResponse');
const orgScopeService = require('../../services/orgScopeService');
const adminSecurityService = require('../../services/adminSecurityService');
const defaultAuthSessionService = require('../../services/authSessionService');
const logger = require('../../lib/logger');

async function handleAuthRoute({ method, subPath, req, res, authContext, deps = {} }) {
  const activeLogger = (deps && deps.logger) || logger;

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
    const permissions = Object.keys(orgScopeService.D17_ROLE_PERMISSIONS[scope.role] || {});
    const reqCookies = req ? adminSecurityService.parseCookies(req) : {};
    const csrfCookieName = scope.actorType === 'staff' ? 'cwp_stf_csrf' : adminSecurityService.COOKIE_CSRF;
    const csrfToken = (reqCookies[csrfCookieName] || '').trim() || null;
    return sendSuccess(res, {
      valid: true,
      csrfToken,
      actorType: scope.actorType,
      actorId: scope.actorId,
      username: scope.username,
      role: scope.role,
      isSuperadmin: scope.isSuperadmin,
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
  if (method === 'POST' && subPath === '/admin/logout') {
    const body = req ? await readJsonBody(req) : {};
    return authSessionSvc.logoutAdmin({ req, res, payload: body, authContext, deps });
  }
  if (method === 'POST' && subPath === '/staff/login') {
    const body = req ? await readJsonBody(req) : {};
    return authSessionSvc.loginStaff({ req, res, payload: body, deps });
  }
  if (method === 'POST' && subPath === '/staff/logout') {
    const body = req ? await readJsonBody(req) : {};
    return authSessionSvc.logoutStaff({ req, res, payload: body, authContext, deps });
  }

  // Authenticated Admin Security Management routes
  if (!authContext || !authContext.actor) {
    return sendError(res, 'Authentication required', 401, 'UNAUTHORIZED');
  }
  if (authContext.actorType !== 'admin') {
    return sendError(res, 'Admin session required', 403, 'FORBIDDEN');
  }

  if (method === 'GET' && subPath === '/admin/security-overview') {
    return authSessionSvc.getAdminSecurityOverview({ req, res, authContext, deps });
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

  return false;
}

module.exports = {
  handleAuthRoute
};
