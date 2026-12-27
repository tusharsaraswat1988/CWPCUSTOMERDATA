'use strict';
const { randomUUID } = require('node:crypto');
const { configuration } = require('../../services/aiOAuthDiscovery');

const SUPPORTED_VERSIONS = Object.freeze(['2025-11-25', '2025-06-18', '2025-03-26']);

function challenge(env, error, scopes = []) {
  const c = configuration(env);
  const fields = [];
  if (c) fields.push('resource_metadata="' + c.metadata + '"');
  if (error) fields.push('error="' + error + '"');
  if (scopes.length) fields.push('scope="' + scopes.join(' ') + '"');
  return 'Bearer' + (fields.length ? ' ' + fields.join(', ') : '');
}

function allowedOrigin(origin, env) {
  if (origin === undefined) return true; // Non-browser MCP clients.
  if (typeof origin !== 'string' || !origin || origin === 'null') return false;
  const configured = [env.AI_OWNER_ORIGIN, ...(env.AI_MCP_ALLOWED_ORIGINS || '').split(',')];
  return configured.some(value => {
    try {
      const s = (value || '').trim();
      const u = new URL(s);
      return u.protocol === 'https:' && u.origin === s && origin === s;
    } catch { return false; }
  });
}

function applyMcpCors(req, res, env) {
  const origin = req.headers.origin;
  res.setHeader('Vary', 'Origin');
  if (!allowedOrigin(origin, env)) return false;
  if (origin !== undefined) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, MCP-Protocol-Version, MCP-Session-Id, Last-Event-ID');
    res.setHeader('Access-Control-Expose-Headers', 'WWW-Authenticate, Retry-After, X-CWP-MCP-Request-Id');
    // No cookies or credentials: transport uses independently verified bearer tokens.
    res.setHeader('Access-Control-Max-Age', '300');
  }
  return true;
}

function securitySchemes(scopes = []) {
  return [{ type: 'oauth2', scopes }];
}

function decorateTool(tool, scopes) {
  const schemes = securitySchemes(scopes);
  return { ...tool, securitySchemes: schemes, _meta: { ...tool._meta, securitySchemes: schemes } };
}

function profileTool() {
  return decorateTool({
    name: 'cwp_connected_profile',
    description: 'Identify the authenticated CWP business profile. No customer or operational data.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    outputSchema: { type: 'object', properties: {
      id: { type: 'string', minLength: 1, pattern: '\\S' },
      name: { type: 'string' }, nickname: { type: 'string' }
    }, required: ['id'], additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    _meta: { 'openai/profile': true }
  }, []);
}

function requestLog(res, env) {
  const id = randomUUID();
  res.setHeader('X-CWP-MCP-Request-Id', id);
  return (stage, status) => {
    if (env.AI_MCP_DIAGNOSTICS_ENABLED === 'true') {
      // Explicit allowlisted fields: never log requests, response bodies, tokens,
      // customer data, OAuth codes, raw origins or tool arguments.
      console.info(JSON.stringify({ event: 'cwp_mcp_request', requestId: id, stage, status }));
    }
  };
}

function validRequest(q) {
  return q && typeof q === 'object' && !Array.isArray(q) &&
    q.jsonrpc === '2.0' && typeof q.method === 'string' &&
    (q.id === undefined || typeof q.id === 'string' || (typeof q.id === 'number' && Number.isFinite(q.id))) &&
    (q.params === undefined || (q.params !== null && typeof q.params === 'object' && !Array.isArray(q.params)));
}

module.exports = { SUPPORTED_VERSIONS, challenge, allowedOrigin, applyMcpCors, decorateTool, profileTool, requestLog, validRequest };
