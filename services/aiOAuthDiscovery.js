'use strict';

const {
  BASE_SCOPES,
  EXTENDED_READ_SCOPES,
  BI_SCOPES,
  PROPOSAL_SCOPES,
  MUTATION_SCOPES,
  scopesForEnv
} = require('./aiScopeRegistry');

function configuration(env = process.env) {
  if (env.AI_OAUTH_ENABLED !== 'true') return null;
  try {
    const origin = new URL(env.AI_OWNER_ORIGIN);
    const issuer = new URL(env.AI_OAUTH_ISSUER);
    if (
      origin.protocol !== 'https:' ||
      origin.origin !== env.AI_OWNER_ORIGIN ||
      issuer.protocol !== 'https:' ||
      issuer.username ||
      issuer.password ||
      issuer.search ||
      issuer.hash
    ) {
      return null;
    }
    const base = origin.origin;
    return {
      resource: `${base}/api/v1/ai-gateway/mcp`,
      issuer: env.AI_OAUTH_ISSUER,
      metadata: `${base}/.well-known/oauth-protected-resource/api/v1/ai-gateway/mcp`,
      authorizationEndpoint: `${base}/api/v1/ai-oauth/authorize`,
      tokenEndpoint: `${base}/api/v1/ai-oauth/token`,
      registrationEndpoint: `${base}/api/v1/ai-oauth/register`,
      revocationEndpoint: `${base}/api/v1/ai-oauth/revoke`,
      scopesSupported: scopesForEnv(env)
    };
  } catch {
    return null;
  }
}

function handleDiscovery(req, res, env = process.env) {
  const c = configuration(env);
  res.setHeader('Cache-Control', 'no-store');
  if (!c) {
    res.writeHead(503, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'OAuth discovery unavailable' }));
  }
  if (req.method !== 'GET') {
    res.writeHead(405, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Method not allowed' }));
  }
  res.writeHead(200, { 'Content-Type': 'application/json' });
  return res.end(JSON.stringify({
    resource: c.resource,
    authorization_servers: [c.issuer],
    scopes_supported: c.scopesSupported,
    bearer_methods_supported: ['header']
  }));
}

function handleAuthorizationServerMetadata(req, res, env = process.env) {
  const c = configuration(env);
  res.setHeader('Cache-Control', 'no-store');
  if (!c) {
    res.writeHead(503, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'OAuth authorization server metadata unavailable' }));
  }
  if (req.method !== 'GET') {
    res.writeHead(405, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Method not allowed' }));
  }
  res.writeHead(200, { 'Content-Type': 'application/json' });
  return res.end(JSON.stringify({
    issuer: c.issuer,
    authorization_endpoint: c.authorizationEndpoint,
    token_endpoint: c.tokenEndpoint,
    registration_endpoint: c.registrationEndpoint,
    revocation_endpoint: c.revocationEndpoint,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none', 'client_secret_post'],
    scopes_supported: c.scopesSupported,
    client_id_metadata_document_supported: false
  }));
}

module.exports = { configuration, handleDiscovery, handleAuthorizationServerMetadata, scopesForEnv, PROPOSAL_SCOPES };

