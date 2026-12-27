'use strict';

const { readJsonBody, sendSuccess, sendError } = require('./apiResponse');
const securityPolicyService = require('../../services/securityPolicyService');
const orgScopeService = require('../../services/orgScopeService');
const aiOAuthService = require('../../services/aiOAuthService');
const defaultDb = require('../../db');
const { randomUUID } = require('node:crypto');

function sendOAuthJson(res, statusCode, body) {
  if (process.env.AI_MCP_DIAGNOSTICS_ENABLED === 'true') {
    const path = String(res.req?.url || '').split('?')[0];
    const stages = {
      '/api/v1/ai-oauth/register': 'client_registration',
      '/api/v1/ai-oauth/token': 'token_exchange',
      '/api/v1/ai-oauth/revoke': 'revocation',
      '/api/v1/ai-oauth/authorize': 'authorization'
    };
    if (Object.hasOwn(stages, path)) {
      console.info(JSON.stringify({ event: 'cwp_oauth_request', requestId: res.getHeader('X-CWP-MCP-Request-Id'), stage: stages[path], status: statusCode }));
    }
  }
  if (res.headersSent || res.writableEnded) return;
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Pragma', 'no-cache');
  res.writeHead(statusCode, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

function sendOAuthFailure(res, err) {
  if (err?.oauthError) return sendOAuthJson(res, err.statusCode || 400, {
    error: err.oauthError, error_description: err.message
  });
  if ([400, 413].includes(err?.statusCode)) return sendOAuthJson(res, err.statusCode, {
    error: 'invalid_request', error_description: 'Invalid request body'
  });
  // A DB/service failure is not an invalid grant. Never expose SQL errors,
  // underlying exception details or secrets to the OAuth client.
  return sendOAuthJson(res, 503, { error: 'server_error', error_description: 'Authorization service temporarily unavailable' });
}

function readRawBody(req, maxBytes = 32768) {
  return new Promise((resolve, reject) => {
    if (req.body && typeof req.body === 'object') return resolve(req.body);
    const chunks = [];
    let total = 0;
    let settled = false;
    req.on('data', (chunk) => {
      if (settled) return;
      total += chunk.length;
      if (total > maxBytes) {
        settled = true;
        req.pause();
        reject(Object.assign(new Error('Payload too large'), { statusCode: 413 }));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      const ct = String(req.headers?.['content-type'] || '').toLowerCase();
      if (!raw) return resolve({});
      if (ct.includes('application/x-www-form-urlencoded')) {
        const sp = new URLSearchParams(raw);
        return resolve(Object.fromEntries(sp.entries()));
      }
      try {
        return resolve(JSON.parse(raw));
      } catch {
        return reject(Object.assign(new Error('Invalid request body'), { statusCode: 400 }));
      }
    });
    req.on('error', (err) => {
      if (!settled) {
        settled = true;
        reject(err);
      }
    });
  });
}

async function authenticateSuperadmin(req, { resolveAdminSession, resolveStaffSession, repos, readOnly }) {
  const auth = await securityPolicyService.authenticateRequest(
    req,
    { actor: 'admin', readOnly },
    null,
    { resolveAdminSession, resolveStaffSession }
  );
  if (!auth || !auth.ok || !auth.adminSess) {
    return { ok: false, status: auth?.status || 401, error: auth?.error || 'Unauthorized' };
  }
  const scope = repos?.orgAccess
    ? await repos.orgAccess.resolveActorScopeFromDb(auth.adminSess)
    : orgScopeService.buildActorScope(auth.adminSess);
  if (!scope?.isSuperadmin) {
    return { ok: false, status: 403, error: 'Only the authorized business owner can authorize ChatGPT OAuth access' };
  }
  return {
    ok: true,
    authContext: {
      actorType: 'admin',
      actor: auth.adminSess,
      token: auth.token || '',
      scope,
      usedCookieAuth: auth.transport === 'cookie'
    }
  };
}

async function handleOAuthRoute(req, res, parsedUrl, { db = defaultDb, resolveAdminSession, resolveStaffSession, repos } = {}) {
  const pathname = parsedUrl.pathname;
  const method = String(req.method || 'GET').toUpperCase();
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-CWP-MCP-Request-Id', randomUUID());

  // 1. RFC 7591 Dynamic Client Registration
  if (pathname === '/api/v1/ai-oauth/register') {
    if (method !== 'POST') return sendOAuthJson(res, 405, { error: 'invalid_request', error_description: 'POST required' });
    try {
      const body = await readJsonBody(req, 16384);
      const client = await aiOAuthService.registerClient(db, body);
      return sendOAuthJson(res, 201, client);
    } catch (err) {
      return sendOAuthFailure(res, err);
    }
  }

  // 2. OAuth 2.1 Token Endpoint (authorization_code + refresh_token)
  if (pathname === '/api/v1/ai-oauth/token') {
    if (method !== 'POST') return sendOAuthJson(res, 405, { error: 'invalid_request', error_description: 'POST required' });
    try {
      const body = await readRawBody(req, 16384);
      const tokenPayload = await aiOAuthService.exchangeToken(db, body);
      return sendOAuthJson(res, 200, tokenPayload);
    } catch (err) {
      return sendOAuthFailure(res, err);
    }
  }

  // 3. RFC 7009 Token Revocation
  if (pathname === '/api/v1/ai-oauth/revoke') {
    if (method !== 'POST') return sendOAuthJson(res, 405, { error: 'invalid_request', error_description: 'POST required' });
    try {
      const body = await readRawBody(req, 8192);
      await aiOAuthService.revokeToken(db, body);
      return sendOAuthJson(res, 200, { revoked: true });
    } catch (err) {
      return sendOAuthFailure(res, err);
    }
  }

  // 4. OAuth 2.1 Authorization & Owner Consent Endpoint
  if (pathname === '/api/v1/ai-oauth/authorize') {
    if (method === 'GET') {
      const queryObj = Object.fromEntries(parsedUrl.searchParams.entries());
      const auth = await authenticateSuperadmin(req, { resolveAdminSession, resolveStaffSession, repos, readOnly: true });
      if (auth.ok) {
        try {
          await aiOAuthService.validateAuthorizeParams(db, queryObj);
        } catch (err) {
          return sendOAuthJson(res, err.statusCode || 400, {
            error: err.oauthError || 'invalid_request',
            error_description: err.message
          });
        }
      } else if (auth.status === 403) {
        return sendOAuthJson(res, 403, { error: 'access_denied', error_description: auth.error });
      }
      const nextParams = new URLSearchParams(parsedUrl.searchParams.toString());
      nextParams.set('tab', 'agents');
      nextParams.set('oauth_authorize', '1');
      res.writeHead(302, { Location: `/admin/ai-intelligence?${nextParams.toString()}` });
      return res.end();
    }

    if (method === 'POST') {
      const auth = await authenticateSuperadmin(req, { resolveAdminSession, resolveStaffSession, repos, readOnly: false });
      if (!auth.ok) {
        return sendError(res, auth.error, auth.status, auth.status === 403 ? 'FORBIDDEN' : 'UNAUTHORIZED');
      }
      try {
        const body = await readRawBody(req, 32768);
        const result = await aiOAuthService.issueAuthorizationCode(db, auth.authContext, body);
        return sendSuccess(res, result);
      } catch (err) {
        return sendError(res, err.message || 'Authorization denied', err.statusCode || 400, err.oauthError || 'OAUTH_AUTHORIZE_DENIED');
      }
    }

    return sendOAuthJson(res, 405, { error: 'invalid_request', error_description: 'Method not allowed' });
  }

  return sendOAuthJson(res, 404, { error: 'not_found', error_description: 'OAuth endpoint not found' });
}

module.exports = { handleOAuthRoute };

