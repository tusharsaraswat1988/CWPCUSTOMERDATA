/**
 * Modular /api/v1/* Central Router (Package A)
 * Dispatches domain routes (/auth, /org, /crm) with centralized auth, CSRF,
 * X-Request-Id correlation, structured logging, and error handling.
 */
const { sendError } = require('./apiResponse');
const { handleAuthRoute } = require('./authRouter');
const { handleOrgRoute } = require('./orgRouter');
const { handleCrmRoute } = require('./crmRouter');
const { handleCatalogueRoute } = require('./catalogueRouter');
const { handleBookingsRoute } = require('./bookingsRouter');
const { handleContractsRoute } = require('./contractsRouter');
const { handleFinanceRoute } = require('./financeRouter');
const { handleWorkforceRoute } = require('./workforceRouter');
const { handlePayrollRoute } = require('./payrollRouter');
const { handleCommandCentreRoute } = require('./commandCentreRouter');
const { handleNotificationsRoute } = require('./notificationsRouter');
const { handleGeofenceRoute } = require('./geofenceRouter');
const { handleOpsRoute } = require('./opsRouter');
const { handleReportsRoute } = require('./reportsRouter');
const { handleCommunicationsRoute } = require('./communicationsRouter');
const { handleTrackingRoute } = require('./trackingRouter');
const { handleAiGovernanceRoute } = require('./aiGovernanceRouter');
const logger = require('../../lib/logger');
const requestContext = require('../../lib/requestContext');
const defaultDb = require('../../db');

function resolveV1PgGuardMode() {
  const raw = String(process.env.CWP_V1_PG_GUARD || '').trim().toLowerCase();
  if (raw === 'off' || raw === 'warn' || raw === 'strict') return raw;
  return process.env.NODE_ENV === 'production' ? 'strict' : 'off';
}

const SESSION_PROBE_PATHS = new Set([
  '/auth/session',
  '/workforce/me/attendance',
  '/workforce/me/roster',
  '/workforce/me/today'
]);

function isBootstrapSessionProbe(method, relPath) {
  return method === 'GET' && SESSION_PROBE_PATHS.has(relPath);
}

function hasBearerAuthorization(req) {
  const authHeader = String((req && req.headers && req.headers.authorization) || '').trim();
  return /^Bearer\s+/i.test(authHeader);
}

function sanitizeServerError(err, statusCode) {
  const isServiceUnavailable = statusCode === 503;
  const rawCode = err && typeof err.code === 'string' ? err.code.trim() : '';
  const safeCode = /^[A-Z][A-Z0-9_]{2,48}$/.test(rawCode) && !/^E[A-Z]+$/.test(rawCode)
    ? rawCode
    : (isServiceUnavailable ? 'SERVICE_UNAVAILABLE' : 'INTERNAL_ERROR');
  const safeMessage = err && typeof err.publicMessage === 'string' && err.publicMessage.trim()
    ? err.publicMessage.trim()
    : (isServiceUnavailable
      ? 'Service temporarily unavailable. Please retry shortly.'
      : 'An unexpected internal error occurred. Please retry.');
  return {
    statusCode,
    code: safeCode,
    message: safeMessage
  };
}

async function handleApiV1Request(req, res, parsedUrl, { resolveAuthContext, verifyCsrf, deps = {} } = {}) {
  const pathname = parsedUrl.pathname;
  if (!pathname.startsWith('/api/v1/')) {
    return false;
  }

  const runDispatch = async () => {
    const method = String(req.method || 'GET').toUpperCase();
    const relPath = pathname.slice('/api/v1'.length); // e.g., /auth/session
    const activeLogger = (deps && deps.logger) || logger;

    // Env-flagged production guard for /api/v1 routers (warn/log-only by default in production; never process.exit)
    const guardMode = resolveV1PgGuardMode();
    if (guardMode !== 'off') {
      const activeDb = deps.db || defaultDb;
      const dbReady = activeDb && typeof activeDb.isConfigured === 'function' && activeDb.isConfigured();
      const inMemOverride = Object.keys(deps || {}).filter((k) => k.endsWith('Engine') || k.endsWith('Service'));
      if (!dbReady || inMemOverride.length > 0) {
        activeLogger.warn('v1_in_memory_guard', {
          guardMode,
          method,
          pathname,
          dbConfigured: Boolean(dbReady),
          inMemoryDeps: inMemOverride
        });
        if (guardMode === 'strict' && !dbReady) {
          return sendError(res, 'PostgreSQL is required for /api/v1 routes in strict guard mode', 503, 'PG_REQUIRED');
        }
      }
    }

    try {
      const authContext = typeof resolveAuthContext === 'function' ? await resolveAuthContext(req) : null;

      if (authContext && authContext.actor) {
        const scopeBuIds = authContext.scope && authContext.scope.businessUnitIds instanceof Set
          ? Array.from(authContext.scope.businessUnitIds)
          : [];
        const scopeCityIds = authContext.scope && authContext.scope.cityIds instanceof Set
          ? Array.from(authContext.scope.cityIds)
          : [];
        requestContext.setContextFields({
          actor: authContext.actor.username || authContext.actor.staffCode || authContext.actor.id || authContext.actor.staffId || authContext.actorType || null,
          businessUnitId: authContext.actor.businessUnitId || authContext.actor.business_unit_id || (scopeBuIds.length === 1 ? scopeBuIds[0] : null),
          cityId: authContext.actor.cityId || authContext.actor.city_id || (scopeCityIds.length === 1 ? scopeCityIds[0] : null)
        });
      }

      // Enforce CSRF on cookie-authenticated mutations
      if (method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS') {
        if (authContext && authContext.usedCookieAuth && typeof verifyCsrf === 'function') {
          const csrfOk = verifyCsrf(req, authContext);
          if (!csrfOk) {
            activeLogger.audit('authorization_denied', {
              method,
              pathname,
              code: 'CSRF_INVALID',
              statusCode: 403,
              error: 'Invalid or missing CSRF token'
            });
            return sendError(res, 'Invalid or missing CSRF token', 403, 'CSRF_INVALID');
          }
        }
      }

      let handled = false;
      if (relPath === '/auth' || relPath.startsWith('/auth/')) {
        handled = await handleAuthRoute({
          method,
          subPath: relPath.slice('/auth'.length) || '/',
          query: parsedUrl.searchParams,
          req,
          res,
          authContext,
          deps
        });
      } else if (relPath === '/branding' || relPath.startsWith('/branding/')) {
        handled = await require('./brandingRouter').handleBrandingRoute({
          method,
          subPath: relPath.slice('/branding'.length) || '/',
          req,
          res,
          authContext,
          deps
        });
      } else if (relPath === '/public-enquiry' || relPath.startsWith('/public-enquiry/')) {
        handled = await require('./publicEnquiryRouter').handlePublicEnquiryRoute({
          method,
          subPath: relPath.slice('/public-enquiry'.length) || '/',
          query: parsedUrl.searchParams,
          req,
          res,
          authContext,
          deps
        });
      } else if (relPath === '/org' || relPath.startsWith('/org/')) {
        handled = await handleOrgRoute({
          method,
          subPath: relPath.slice('/org'.length) || '/',
          query: parsedUrl.searchParams,
          req,
          res,
          authContext,
          deps
        });
      } else if (relPath === '/crm' || relPath.startsWith('/crm/')) {
        handled = await handleCrmRoute({
          method,
          subPath: relPath.slice('/crm'.length) || '/',
          query: parsedUrl.searchParams,
          req,
          res,
          authContext,
          deps
        });
      } else if (relPath === '/catalogue' || relPath.startsWith('/catalogue/')) {
        handled = await handleCatalogueRoute({
          method,
          subPath: relPath.slice('/catalogue'.length) || '/',
          query: parsedUrl.searchParams,
          req,
          res,
          authContext,
          deps
        });
      } else if (relPath === '/bookings' || relPath.startsWith('/bookings/')) {
        handled = await handleBookingsRoute({
          method,
          subPath: relPath.slice('/bookings'.length) || '/',
          query: parsedUrl.searchParams,
          req,
          res,
          authContext,
          deps
        });
      } else if (relPath === '/contracts' || relPath.startsWith('/contracts/')) {
        handled = await handleContractsRoute({
          method,
          subPath: relPath.slice('/contracts'.length) || '/',
          query: parsedUrl.searchParams,
          req,
          res,
          authContext,
          deps
        });
      } else if (relPath === '/finance' || relPath.startsWith('/finance/')) {
        handled = await handleFinanceRoute({
          method,
          subPath: relPath.slice('/finance'.length) || '/',
          query: parsedUrl.searchParams,
          req,
          res,
          authContext,
          deps
        });
      } else if (relPath === '/workforce' || relPath.startsWith('/workforce/')) {
        handled = await handleWorkforceRoute({
          method,
          subPath: relPath.slice('/workforce'.length) || '/',
          query: parsedUrl.searchParams,
          req,
          res,
          authContext,
          deps
        });
      } else if (relPath === '/payroll' || relPath.startsWith('/payroll/')) {
        handled = await handlePayrollRoute({
          method,
          subPath: relPath.slice('/payroll'.length) || '/',
          query: parsedUrl.searchParams,
          req,
          res,
          authContext,
          deps
        });
      } else if (relPath === '/command-centre' || relPath.startsWith('/command-centre/')) {
        handled = await handleCommandCentreRoute({
          method,
          subPath: relPath.slice('/command-centre'.length) || '/',
          query: parsedUrl.searchParams,
          req,
          res,
          authContext,
          deps
        });
      } else if (relPath === '/notifications' || relPath.startsWith('/notifications/')) {
        handled = await handleNotificationsRoute({
          method,
          subPath: relPath.slice('/notifications'.length) || '/',
          query: parsedUrl.searchParams,
          req,
          res,
          authContext,
          deps
        });
      } else if (relPath === '/attendance/geofences' || relPath.startsWith('/attendance/geofences/')) {
        handled = await handleGeofenceRoute({
          method,
          subPath: relPath.slice('/attendance/geofences'.length) || '',
          query: parsedUrl.searchParams,
          req,
          res,
          authContext,
          deps
        });
      } else if (relPath === '/ops' || relPath.startsWith('/ops/')) {
        handled = await handleOpsRoute({
          method,
          subPath: relPath.slice('/ops'.length) || '/',
          query: parsedUrl.searchParams,
          req,
          res,
          authContext,
          deps
        });
      } else if (relPath === '/reports' || relPath.startsWith('/reports/')) {
        handled = await handleReportsRoute({
          method,
          subPath: relPath.slice('/reports'.length) || '/',
          query: parsedUrl.searchParams,
          req,
          res,
          authContext,
          deps
        });
      } else if (relPath === '/communications' || relPath.startsWith('/communications/')) {
        handled = await handleCommunicationsRoute({
          method,
          subPath: relPath.slice('/communications'.length) || '/',
          query: parsedUrl.searchParams,
          req,
          res,
          authContext,
          deps
        });
      } else if (relPath === '/asset-verifications' || relPath.startsWith('/asset-verifications/')) {
        handled = await require('./assetVerificationRouter').handleAssetVerificationRoute({
          method,
          subPath: relPath.slice('/asset-verifications'.length) || '/',
          query: parsedUrl.searchParams,
          req,
          res,
          authContext,
          deps
        });
      } else if (relPath === '/ai' || relPath.startsWith('/ai/')) {
        handled = await handleAiGovernanceRoute({
          method,
          subPath: relPath.slice('/ai'.length) || '/',
          query: parsedUrl.searchParams,
          req,
          res,
          authContext,
          deps
        });
      } else if (relPath === '/tracking' || relPath.startsWith('/tracking/')) {
        handled = await handleTrackingRoute({
          method,
          subPath: relPath.slice('/tracking'.length) || '/',
          query: parsedUrl.searchParams,
          req,
          res,
          authContext,
          deps
        });
      }

      if (handled === false) {
        activeLogger.info('api_v1_client_error', {
          method,
          pathname,
          code: 'ROUTE_NOT_FOUND',
          statusCode: 404
        });
        return sendError(res, `API v1 route not found: ${method} ${pathname}`, 404, 'ROUTE_NOT_FOUND');
      }
      return true;
    } catch (err) {
      const statusCode = Number(err && err.statusCode) || 500;
      const errCode = (err && err.code) || (statusCode === 401 ? 'UNAUTHORIZED' : statusCode === 403 ? 'FORBIDDEN' : 'INTERNAL_ERROR');

      if (statusCode === 401) {
        const hasBearer = hasBearerAuthorization(req);
        if (isBootstrapSessionProbe(method, relPath) && !hasBearer) {
          activeLogger.debug('auth_session_probe_unauthenticated', {
            method,
            pathname,
            code: errCode,
            statusCode
          });
        } else {
          activeLogger.warn('api_v1_auth_rejected', {
            method,
            pathname,
            code: errCode,
            statusCode,
            hasBearer,
            error: err && err.message
          });
        }
        return sendError(res, err);
      }

      if (statusCode === 403) {
        activeLogger.audit('authorization_denied', {
          method,
          pathname,
          code: errCode,
          statusCode,
          error: err && err.message
        });
        return sendError(res, err);
      }

      if (statusCode === 429) {
        activeLogger.warn('api_v1_rate_limited', {
          method,
          pathname,
          code: errCode,
          statusCode,
          error: err && err.message
        });
        return sendError(res, err);
      }

      if (statusCode >= 400 && statusCode < 500) {
        activeLogger.info('api_v1_client_error', {
          method,
          pathname,
          code: errCode,
          statusCode,
          error: err && err.message
        });
        return sendError(res, err);
      }

      activeLogger.error('api_v1_request_error', {
        method,
        pathname,
        code: errCode,
        statusCode,
        error: err
      });
      return sendError(res, sanitizeServerError(err, statusCode));
    }
  };

  if (!requestContext.getRequestId() && res && typeof res.getHeader === 'function') {
    const requestId = requestContext.resolveRequestId(req);
    return requestContext.runWithContext({ requestId }, runDispatch);
  }
  return runDispatch();
}

module.exports = {
  handleApiV1Request
};
