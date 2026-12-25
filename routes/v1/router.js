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

async function handleApiV1Request(req, res, parsedUrl, { resolveAuthContext, verifyCsrf, deps = {} } = {}) {
  const pathname = parsedUrl.pathname;
  if (!pathname.startsWith('/api/v1/')) {
    return false;
  }

  const method = String(req.method || 'GET').toUpperCase();
  const relPath = pathname.slice('/api/v1'.length); // e.g., /auth/session

  // Env-flagged production guard for /api/v1 routers (warn/log-only by default in production; never process.exit)
  const guardMode = resolveV1PgGuardMode();
  if (guardMode !== 'off') {
    const activeDb = deps.db || defaultDb;
    const dbReady = activeDb && typeof activeDb.isConfigured === 'function' && activeDb.isConfigured();
    const inMemOverride = Object.keys(deps || {}).filter((k) => k.endsWith('Engine') || k.endsWith('Service'));
    if (!dbReady || inMemOverride.length > 0) {
      logger.warn('v1_in_memory_guard', {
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
      requestContext.setContextFields({
        actor: authContext.actor.username || authContext.actor.id || authContext.actorType,
        businessUnitId: authContext.actor.businessUnitId || null,
        cityId: authContext.actor.cityId || null
      });
    }

    // Enforce CSRF on cookie-authenticated mutations
    if (method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS') {
      if (authContext && authContext.usedCookieAuth && typeof verifyCsrf === 'function') {
        const csrfOk = verifyCsrf(req, authContext);
        if (!csrfOk) {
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
    } else if ((relPath === '/branding' || relPath === '/branding/history')) {
      handled = await require('./brandingRouter').handleBrandingRoute({method,subPath:relPath.slice('/branding'.length)||'/',req,res,authContext,deps});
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
      return sendError(res, `API v1 route not found: ${method} ${pathname}`, 404, 'ROUTE_NOT_FOUND');
    }
    return true;
  } catch (err) {
    const statusCode = err.statusCode || 500;
    if (statusCode === 403) {
      logger.audit('authorization_denied', {
        method,
        pathname,
        code: err.code || 'FORBIDDEN',
        error: err.message
      });
    } else {
      logger.error('api_v1_request_error', {
        method,
        pathname,
        code: err.code || 'INTERNAL_ERROR',
        statusCode,
        error: err.message
      });
    }
    return sendError(res, err);
  }
}

module.exports = {
  handleApiV1Request
};
