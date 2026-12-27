'use strict';

const BASE_SCOPES = Object.freeze([
  'crm.records.count',
  'crm.leads.count',
  'ops.bookings.count',
  'ops.jobs.count',
  'ops.staff.count',
  'crm.customers.active.count',
  'ops.bookings.active.count',
  'ops.jobs.today.count'
]);

const EXTENDED_READ_SCOPES = Object.freeze([
  'crm.customers.search',
  'crm.customers.detail',
  'crm.leads.pipeline',
  'ops.jobs.today.summary'
]);

const PROPOSAL_SCOPES = Object.freeze(['crm.customers.create', 'crm.leads.create']);
const MUTATION_SCOPES = Object.freeze(['crm.customers.update', 'crm.leads.update', 'crm.leads.convert']);

function scopesForEnv(env = process.env) {
  const scopes = [...BASE_SCOPES];
  if (env.AI_DETAILED_READ_ENABLED === 'true') {
    scopes.push(...EXTENDED_READ_SCOPES);
  }
  if (env.AI_CRM_PROPOSALS_ENABLED === 'true') {
    scopes.push(...PROPOSAL_SCOPES);
    if (env.AI_CRM_MUTATIONS_ENABLED === 'true') {
      scopes.push(...MUTATION_SCOPES);
    }
  }
  if (env.AI_COMMUNICATION_PROPOSALS_ENABLED === 'true') scopes.push('comm.whatsapp.dispatch');
  return scopes;
}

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

module.exports = { configuration, handleDiscovery, handleAuthorizationServerMetadata, scopesForEnv };

