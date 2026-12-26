'use strict';

const { sendSuccess, sendError, readJsonBody } = require('./apiResponse');
const org = require('../../services/orgScopeService');
const branding = require('../../services/appBrandingService');
const logger = require('../../lib/logger');
const requestContext = require('../../lib/requestContext');

function pickPublicBrandingAllowlist(cfg) {
  const hasPrecomputedSlots = cfg && typeof cfg === 'object' && Array.isArray(cfg.customSlots);
  const safeCfg = branding.publicConfig(cfg);
  const allowedSlots = ['appIcon', 'headerLogo', 'loginLogo', 'darkLogo', 'compactMark'];
  const customSlots = hasPrecomputedSlots
    ? cfg.customSlots.filter(
        (k) => allowedSlots.includes(k) && branding.safe(cfg[k]) && branding.safe(cfg[k]) !== '/cwp-logo.png'
      )
    : safeCfg.customSlots;
  return {
    version: Number(safeCfg.version) || 0,
    appIcon: safeCfg.appIcon,
    headerLogo: safeCfg.headerLogo,
    loginLogo: safeCfg.loginLogo,
    darkLogo: safeCfg.darkLogo,
    compactMark: safeCfg.compactMark,
    customSlots: Array.isArray(customSlots) ? customSlots : []
  };
}

function isEtagMatch(ifNoneMatchHeader, etag) {
  const raw = String(ifNoneMatchHeader || '').trim();
  if (!raw) return false;
  if (raw === '*') return true;
  return raw
    .split(',')
    .map((part) => part.trim().replace(/^W\//i, ''))
    .some((tag) => tag === etag);
}

async function handleBrandingRoute({ method, subPath, req, res, authContext, deps = {} }) {
  if (!['/', '/public', '/history'].includes(subPath)) {
    return false;
  }

  const service = deps.appBrandingService || branding;
  const activeLogger = deps.logger || logger;

  if (method === 'GET' && subPath === '/public') {
    let rawConfig;
    try {
      rawConfig = typeof service.getPublic === 'function'
        ? await service.getPublic(deps.settingsRepo)
        : await service.get(deps.settingsRepo);
    } catch (err) {
      activeLogger.warn('branding_public_fallback', { error: err && err.message ? err.message : 'unavailable' });
      rawConfig = branding.publicConfig(null);
    }

    const publicPayload = pickPublicBrandingAllowlist(rawConfig);
    const etag = `"branding-v${publicPayload.version}"`;
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('ETag', etag);

    const ifNoneMatch = req && req.headers ? req.headers['if-none-match'] : '';
    if (isEtagMatch(ifNoneMatch, etag)) {
      const requestId = requestContext.getRequestId();
      if (requestId && typeof res.getHeader === 'function' && !res.getHeader('X-Request-Id')) {
        res.setHeader('X-Request-Id', requestId);
      }
      res.writeHead(304, {
        'Cache-Control': 'no-cache',
        'ETag': etag
      });
      res.end();
      return true;
    }

    return sendSuccess(res, publicPayload);
  }

  if (method === 'GET' && subPath === '/') {
    if (!authContext?.actor) {
      return sendError(res, 'Authentication required', 401, 'UNAUTHORIZED');
    }
    if (authContext.actorType !== 'admin') {
      activeLogger.audit('authorization_denied', {
        method,
        pathname: '/api/v1/branding',
        code: 'FORBIDDEN',
        error: 'Admin session required'
      });
      return sendError(res, 'Admin session required', 403, 'FORBIDDEN');
    }
    res.setHeader('Cache-Control', 'no-store');
    return sendSuccess(res, await service.get(deps.settingsRepo));
  }

  if (method !== 'PUT' && !(method === 'GET' && subPath === '/history')) {
    return false;
  }

  if (!authContext?.actor) {
    return sendError(res, 'Authentication required', 401, 'UNAUTHORIZED');
  }

  const scope = authContext.scope || org.buildActorScope(authContext.actor);
  if (authContext.actorType !== 'admin' || !scope.isSuperadmin) {
    activeLogger.audit('authorization_denied', {
      method,
      pathname: subPath === '/history' ? '/api/v1/branding/history' : '/api/v1/branding',
      code: 'FORBIDDEN',
      error: 'Super Admin required'
    });
    return sendError(res, 'Super Admin required', 403, 'FORBIDDEN');
  }

  if (method === 'GET' && subPath === '/history') {
    return sendSuccess(res, await service.history(deps.settingsRepo));
  }

  const body = await readJsonBody(req, 3 * 1024 * 1024);
  try {
    return sendSuccess(
      res,
      await service.update(
        {
          slot: body.slot,
          image: body.image,
          reset: body.reset,
          expectedVersion: body.expectedVersion,
          restoreVersion: body.restoreVersion,
          actor: scope.username || authContext.actor.username || 'admin'
        },
        deps.settingsRepo
      )
    );
  } catch (error) {
    const status = error.statusCode || 500;
    if (status >= 500) {
      activeLogger.error('branding_update_failed', {
        statusCode: status,
        code: error.code || 'BRANDING_SAVE_FAILED',
        error
      });
      return sendError(res, 'Unable to save branding. Please retry.', status, 'BRANDING_SAVE_FAILED');
    }
    return sendError(res, error.message, status, status === 409 ? 'BRANDING_CONFLICT' : 'BRANDING_INVALID');
  }
}

module.exports = { handleBrandingRoute, pickPublicBrandingAllowlist };
