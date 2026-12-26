'use strict';

const { randomBytes, createHash, timingSafeEqual } = require('node:crypto');
const aiOAuthDiscovery = require('./aiOAuthDiscovery');
const { newChallenge, challengeHash, actionDigest } = require('./aiApprovalPolicy');
const { authenticationOptions, verifyOwnerAssertion } = require('./aiPasskeyVerifier');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ALLOWED_REDIRECT_HOSTS = new Set(['chatgpt.com', 'chat.openai.com', 'platform.openai.com']);
const BASE_READ_SCOPES = ['crm.records.count', 'crm.leads.count', 'ops.bookings.count', 'ops.jobs.count', 'ops.staff.count', 'crm.customers.active.count', 'ops.bookings.active.count', 'ops.jobs.today.count'];
const DETAIL_SCOPES = ['crm.customers.search', 'crm.customers.detail', 'crm.leads.pipeline', 'ops.jobs.today.summary'];
const PROPOSAL_SCOPES = ['crm.customers.create', 'crm.leads.create'];
const MUTATION_SCOPES = ['crm.customers.update', 'crm.leads.update', 'crm.leads.convert'];

function oauthError(code, description, statusCode = 400) {
  const err = new Error(description || code);
  err.oauthError = code;
  err.statusCode = statusCode;
  return err;
}

function sha256Hex(value) {
  return createHash('sha256').update(String(value || ''), 'utf8').digest('hex');
}

function sha256Base64Url(value) {
  return createHash('sha256').update(String(value || ''), 'utf8').digest('base64url');
}

function safeEqualString(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

function allowedExtraOrigins(env = process.env) {
  const out = new Set();
  const raw = String(env.AI_OAUTH_ALLOWED_REDIRECT_ORIGINS || '').trim();
  if (!raw) return out;
  for (const part of raw.split(',')) {
    const item = part.trim();
    if (!item) continue;
    try {
      const u = new URL(item);
      if (u.protocol === 'https:' && !u.username && !u.password && !u.search && !u.hash) {
        out.add(u.origin);
      }
    } catch {
      // ignore invalid
    }
  }
  return out;
}

function validateRedirectUri(rawUri, env = process.env) {
  if (typeof rawUri !== 'string' || !rawUri.trim() || rawUri.length > 500) {
    throw oauthError('invalid_redirect_uri', 'Redirect URI must be a valid URL');
  }
  let u;
  try {
    u = new URL(rawUri.trim());
  } catch {
    throw oauthError('invalid_redirect_uri', 'Malformed redirect URI');
  }
  if (u.username || u.password || u.hash) {
    throw oauthError('invalid_redirect_uri', 'Redirect URI must not contain credentials or fragments');
  }
  const allowLocalTest = env.AI_OAUTH_ALLOW_LOCALHOST_TEST === 'true' && (u.hostname === '127.0.0.1' || u.hostname === 'localhost') && (u.protocol === 'http:' || u.protocol === 'https:');
  const extra = allowedExtraOrigins(env);
  if (!allowLocalTest) {
    if (u.protocol !== 'https:') {
      throw oauthError('invalid_redirect_uri', 'Redirect URI must use HTTPS');
    }
    if (!ALLOWED_REDIRECT_HOSTS.has(u.hostname) && !extra.has(u.origin)) {
      throw oauthError('invalid_redirect_uri', 'Redirect URI host is not allowlisted for ChatGPT/OpenAI OAuth');
    }
  }
  return u.toString();
}

function enabledScopes(env = process.env) {
  const scopes = [...BASE_READ_SCOPES];
  if (env.AI_DETAILED_READ_ENABLED === 'true') scopes.push(...DETAIL_SCOPES);
  if (env.AI_CRM_PROPOSALS_ENABLED === 'true') {
    scopes.push(...PROPOSAL_SCOPES);
    if (env.AI_CRM_MUTATIONS_ENABLED === 'true') scopes.push(...MUTATION_SCOPES);
  }
  return scopes;
}

function parseScopeList(rawScope) {
  if (Array.isArray(rawScope)) {
    return [...new Set(rawScope.map((s) => String(s || '').trim()).filter(Boolean))];
  }
  if (typeof rawScope === 'string') {
    return [...new Set(rawScope.split(/\s+/).map((s) => s.trim()).filter(Boolean))];
  }
  return [];
}

function resolveGrantTtlDays(env = process.env) {
  const parsed = Number(env.AI_OAUTH_GRANT_TTL_DAYS);
  return Number.isInteger(parsed) && parsed >= 1 && parsed <= 90 ? parsed : 30;
}

function requireOAuthConfig(env = process.env) {
  const cfg = aiOAuthDiscovery.configuration(env);
  if (!cfg) {
    throw oauthError('server_error', 'OAuth 2.1 is not enabled or origin/issuer configuration is invalid', 503);
  }
  return cfg;
}

async function registerClient(db, body = {}, env = process.env) {
  requireOAuthConfig(env);
  const clientName = typeof body.client_name === 'string' && body.client_name.trim()
    ? body.client_name.trim().slice(0, 160)
    : 'ChatGPT MCP Client';
  if (!Array.isArray(body.redirect_uris) || body.redirect_uris.length === 0 || body.redirect_uris.length > 10) {
    throw oauthError('invalid_client_metadata', 'redirect_uris must be a non-empty array');
  }
  const validatedUris = body.redirect_uris.map((uri) => validateRedirectUri(uri, env));
  const requestedGrants = Array.isArray(body.grant_types) && body.grant_types.length
    ? body.grant_types
    : ['authorization_code', 'refresh_token'];
  const allowedGrants = new Set(['authorization_code', 'refresh_token']);
  if (requestedGrants.some((g) => !allowedGrants.has(g)) || !requestedGrants.includes('authorization_code')) {
    throw oauthError('invalid_client_metadata', 'Unsupported grant_types');
  }
  const authMethod = body.token_endpoint_auth_method === 'client_secret_post' ? 'client_secret_post' : 'none';
  if (body.token_endpoint_auth_method && !['none', 'client_secret_post'].includes(body.token_endpoint_auth_method)) {
    throw oauthError('invalid_client_metadata', 'Unsupported token_endpoint_auth_method');
  }

  const clientId = 'cwp_oauth_' + randomBytes(16).toString('base64url');
  const clientSecret = authMethod === 'client_secret_post' ? randomBytes(32).toString('base64url') : null;
  const secretHash = clientSecret ? sha256Hex(clientSecret) : null;

  await db.query(
    `INSERT INTO public.ai_oauth_clients(client_id, client_name, redirect_uris, grant_types, token_endpoint_auth_method, client_secret_hash, is_dynamic)
     VALUES($1, $2, $3::jsonb, $4::jsonb, $5, $6, TRUE)`,
    [clientId, clientName, JSON.stringify(validatedUris), JSON.stringify(requestedGrants), authMethod, secretHash]
  );

  return {
    client_id: clientId,
    ...(clientSecret ? { client_secret: clientSecret } : {}),
    client_name: clientName,
    redirect_uris: validatedUris,
    grant_types: requestedGrants,
    token_endpoint_auth_method: authMethod,
    client_id_issued_at: Math.floor(Date.now() / 1000)
  };
}

async function validateAuthorizeParams(db, params = {}, env = process.env) {
  const cfg = requireOAuthConfig(env);
  if (params.response_type !== 'code') {
    throw oauthError('unsupported_response_type', 'Only response_type=code is supported');
  }
  if (typeof params.client_id !== 'string' || !params.client_id.trim()) {
    throw oauthError('invalid_request', 'client_id is required');
  }
  const clientRes = await db.query(
    'SELECT client_id, client_name, redirect_uris, grant_types, token_endpoint_auth_method FROM public.ai_oauth_clients WHERE client_id=$1 AND revoked_at IS NULL',
    [params.client_id.trim()]
  );
  const client = clientRes.rows[0];
  if (!client) {
    throw oauthError('invalid_client', 'Unknown or revoked OAuth client');
  }
  const allowedUris = Array.isArray(client.redirect_uris) ? client.redirect_uris : [];
  if (typeof params.redirect_uri !== 'string' || !allowedUris.includes(params.redirect_uri)) {
    throw oauthError('invalid_request', 'redirect_uri does not match registered client');
  }
  if (params.code_challenge_method !== 'S256') {
    throw oauthError('invalid_request', 'PKCE code_challenge_method=S256 is required');
  }
  if (typeof params.code_challenge !== 'string' || !/^[A-Za-z0-9_-]{43,128}$/.test(params.code_challenge)) {
    throw oauthError('invalid_request', 'Valid PKCE code_challenge is required');
  }
  const resource = params.resource ? String(params.resource).trim() : cfg.resource;
  if (resource !== cfg.resource) {
    throw oauthError('invalid_target', 'Requested resource does not match CWP MCP gateway resource');
  }
  const requested = parseScopeList(params.scope);
  const state = typeof params.state === 'string' && params.state.length <= 512 ? params.state : '';

  return {
    config: cfg,
    client,
    redirectUri: params.redirect_uri,
    resource,
    state,
    requestedScopes: requested,
    codeChallenge: params.code_challenge,
    codeChallengeMethod: 'S256'
  };
}

async function getConsentContext(db, ownerId, queryParams = {}, env = process.env) {
  const cfg = aiOAuthDiscovery.configuration(env);
  const [policyRes, keysRes, unitsRes, capsRes] = await Promise.all([
    db.query('SELECT locked, security_epoch FROM public.ai_owner_security_policy WHERE singleton=TRUE'),
    db.query('SELECT COUNT(*)::integer AS count FROM public.ai_owner_credentials WHERE owner_id=$1 AND revoked_at IS NULL', [ownerId]),
    db.query('SELECT id, name FROM public.business_units WHERE is_active = TRUE ORDER BY name ASC'),
    db.query("SELECT capability_key, business_title, department, risk_level FROM public.ai_capabilities WHERE lifecycle='available' AND execution_enabled=TRUE ORDER BY department, business_title")
  ]);
  const locked = policyRes.rows[0]?.locked !== false;
  const activePasskeys = keysRes.rows[0]?.count || 0;
  const enabled = new Set(enabledScopes(env));
  const availableScopes = capsRes.rows
    .filter((r) => enabled.has(r.capability_key))
    .map((r) => ({
      capability_key: r.capability_key,
      business_title: r.business_title,
      department: r.department,
      risk_level: r.risk_level
    }));

  let request = null;
  let requestError = null;
  if (queryParams.client_id) {
    try {
      const validated = await validateAuthorizeParams(db, queryParams, env);
      request = {
        clientId: validated.client.client_id,
        clientName: validated.client.client_name,
        redirectUri: validated.redirectUri,
        resource: validated.resource,
        state: validated.state,
        requestedScopes: validated.requestedScopes,
        codeChallenge: validated.codeChallenge,
        codeChallengeMethod: validated.codeChallengeMethod
      };
    } catch (err) {
      requestError = err.message;
    }
  }

  return {
    oauthConfigured: Boolean(cfg),
    gatewayConfigured: env.AI_READ_GATEWAY_ENABLED === 'true',
    locked,
    activePasskeys,
    passkeyRequiredForConsent: true,
    configuredUnitId: env.AI_CONNECTION_UNIT_ID || null,
    businessUnits: unitsRes.rows,
    availableScopes,
    request,
    requestError
  };
}

function resolveAuthorizedScopes(requestedInput, env = process.env) {
  const allowed = new Set(enabledScopes(env));
  const selected = parseScopeList(requestedInput).filter((s) => allowed.has(s));
  if (!selected.length) {
    return ['crm.records.count'];
  }
  return selected;
}

async function beginConsentPasskey(db, authContext, body = {}, env = process.env, deps = {}) {
  if (!authContext?.token || !UUID.test(authContext.actor?.adminId || '')) {
    throw oauthError('access_denied', 'Owner session required', 403);
  }
  const ownerId = authContext.actor.adminId;
  if (ownerId !== env.AI_CONNECTION_OWNER_ID || body.businessUnitId !== env.AI_CONNECTION_UNIT_ID) throw oauthError('access_denied', 'Owner or business unit is not configured for AI access', 403);
  const sessionHash = sha256Hex(authContext.token);
  const validated = await validateAuthorizeParams(db, body, env);
  if (!UUID.test(body.businessUnitId || '')) {
    throw oauthError('invalid_request', 'Valid businessUnitId is required');
  }
  const scopes = resolveAuthorizedScopes(body.scopes || validated.requestedScopes, env);
  if (validated.requestedScopes.length && scopes.some(scope=>!validated.requestedScopes.includes(scope))) throw oauthError('invalid_scope', 'Selected permissions exceed the OAuth request');
  const action = {
    kind: 'oauth_authorize',
    clientId: validated.client.client_id,
    unitId: body.businessUnitId,
    redirectUri: validated.redirectUri,
    resource: validated.resource,
    state: validated.state || null,
    codeChallenge: validated.codeChallenge,
    codeChallengeMethod: validated.codeChallengeMethod,
    issuer: validated.config.issuer,
    scopes
  };

  return db.withTransaction(async (c) => {
    const p = await c.query('SELECT locked, security_epoch FROM public.ai_owner_security_policy WHERE singleton=TRUE FOR UPDATE');
    if (p.rows.length !== 1 || p.rows[0].locked !== false) {
      throw oauthError('access_denied', 'Emergency lockdown is active; restore security before authorizing OAuth', 403);
    }
    const keys = await c.query('SELECT credential_id FROM public.ai_owner_credentials WHERE owner_id=$1 AND revoked_at IS NULL', [ownerId]);
    if (keys.rows.length === 0) {
      throw oauthError('access_denied', 'No active owner passkeys found', 403);
    }
    const challenge = newChallenge();
    const options = await (deps.authenticationOptions || authenticationOptions)({
      origin: env.AI_OWNER_ORIGIN,
      credentialIds: keys.rows.map((k) => k.credential_id),
      challenge: challenge.challenge
    });
    await c.query(
      "INSERT INTO public.ai_owner_setup_challenges(challenge_hash, owner_id, session_hash, action_payload, action_digest, security_epoch, expires_at) VALUES($1,$2,$3,$4::jsonb,$5,$6,clock_timestamp()+interval '2 minutes')",
      [challenge.hash, ownerId, sessionHash, JSON.stringify(action), actionDigest(action), p.rows[0].security_epoch]
    );
    return { challenge: challenge.challenge, options };
  });
}

async function issueAuthorizationCode(db, authContext, body = {}, env = process.env, deps = {}) {
  if (!authContext?.token || !UUID.test(authContext.actor?.adminId || '')) {
    throw oauthError('access_denied', 'Owner session required', 403);
  }
  if (env.AI_READ_GATEWAY_ENABLED !== 'true') {
    throw oauthError('server_error', 'AI read gateway must be enabled before authorizing ChatGPT', 503);
  }
  const ownerId = authContext.actor.adminId;
  if (ownerId !== env.AI_CONNECTION_OWNER_ID || body.businessUnitId !== env.AI_CONNECTION_UNIT_ID) throw oauthError('access_denied', 'Owner or business unit is not configured for AI access', 403);
  const sessionHash = sha256Hex(authContext.token);
  const validated = await validateAuthorizeParams(db, body, env);
  if (!UUID.test(body.businessUnitId || '')) {
    throw oauthError('invalid_request', 'Valid businessUnitId is required');
  }
  const scopes = resolveAuthorizedScopes(body.scopes || validated.requestedScopes, env);
  if (validated.requestedScopes.length && scopes.some(scope=>!validated.requestedScopes.includes(scope))) throw oauthError('invalid_scope', 'Selected permissions exceed the OAuth request');
  const action = {
    kind: 'oauth_authorize',
    clientId: validated.client.client_id,
    unitId: body.businessUnitId,
    redirectUri: validated.redirectUri,
    resource: validated.resource,
    state: validated.state || null,
    codeChallenge: validated.codeChallenge,
    codeChallengeMethod: validated.codeChallengeMethod,
    issuer: validated.config.issuer,
    scopes
  };

  return db.withTransaction(async (c) => {
    const p = await c.query('SELECT locked, security_epoch FROM public.ai_owner_security_policy WHERE singleton=TRUE FOR UPDATE');
    if (p.rows.length !== 1 || p.rows[0].locked !== false) {
      throw oauthError('access_denied', 'Emergency lockdown is active; restore security before authorizing OAuth', 403);
    }
    const ownerRes = await c.query("SELECT id FROM public.admin_users WHERE id=$1 AND is_active AND role='superadmin' FOR UPDATE", [ownerId]);
    if (ownerRes.rows.length !== 1) {
      throw oauthError('access_denied', 'Active superadmin owner required', 403);
    }
    const unitRes = await c.query('SELECT id FROM public.business_units WHERE id=$1 AND is_active = TRUE', [body.businessUnitId]);
    if (unitRes.rows.length !== 1) {
      throw oauthError('invalid_request', 'Selected business unit is unavailable');
    }
    const keysRes = await c.query('SELECT COUNT(*)::integer AS count FROM public.ai_owner_credentials WHERE owner_id=$1 AND revoked_at IS NULL', [ownerId]);
    const activePasskeys = keysRes.rows[0]?.count || 0;
    if (activePasskeys < 1) throw oauthError('access_denied', 'An active owner passkey is required', 403);
    const requirePasskey = true;

    if (body.confirm !== true) throw oauthError('access_denied', 'Explicit owner confirmation is required', 403);
    if (requirePasskey) {
      if (!body.challenge || !body.response?.id) {
        throw oauthError('access_denied', 'Owner passkey verification is required to authorize OAuth access', 403);
      }
      const ch = await c.query(
        "UPDATE public.ai_owner_setup_challenges SET consumed_at=clock_timestamp() WHERE challenge_hash=$1 AND owner_id=$2 AND session_hash=$3 AND action_digest=$4 AND security_epoch=$5 AND consumed_at IS NULL AND expires_at>clock_timestamp() RETURNING challenge_hash",
        [challengeHash(body.challenge), ownerId, sessionHash, actionDigest(action), p.rows[0].security_epoch]
      );
      if (ch.rows.length !== 1) {
        throw oauthError('access_denied', 'Passkey verification challenge expired or invalid', 403);
      }
      const k = await c.query('SELECT credential_id, public_key, signature_counter, revoked_at FROM public.ai_owner_credentials WHERE credential_id=$1 AND owner_id=$2 AND revoked_at IS NULL FOR UPDATE', [body.response.id, ownerId]);
      const verified = await (deps.verifyOwnerAssertion || verifyOwnerAssertion)({
        origin: env.AI_OWNER_ORIGIN,
        response: body.response,
        challenge: body.challenge,
        storedChallengeHash: ch.rows[0].challenge_hash,
        credential: k.rows[0]
      });
      await c.query('UPDATE public.ai_owner_credentials SET signature_counter=$1 WHERE credential_id=$2', [verified.newCounter, body.response.id]);
    } else if (body.confirm !== true) {
      throw oauthError('access_denied', 'Explicit owner confirmation is required', 403);
    }

    const agentRes = await c.query("SELECT id FROM public.ai_agent_connections WHERE provider_code='openai_chatgpt' FOR UPDATE");
    if (agentRes.rows.length !== 1) {
      throw oauthError('server_error', 'ChatGPT connector catalog entry missing', 503);
    }

    const rawCode = randomBytes(32).toString('base64url');
    await c.query(
      `INSERT INTO public.ai_oauth_authorization_codes(code_hash, client_id, agent_id, owner_id, business_unit_id, redirect_uri, resource, scopes, code_challenge, code_challenge_method, security_epoch, expires_at)
       VALUES($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, 'S256', $10, clock_timestamp() + interval '2 minutes')`,
      [
        sha256Hex(rawCode),
        validated.client.client_id,
        agentRes.rows[0].id,
        ownerId,
        body.businessUnitId,
        validated.redirectUri,
        validated.resource,
        JSON.stringify(scopes),
        validated.codeChallenge,
        p.rows[0].security_epoch
      ]
    );
    await c.query(
      "INSERT INTO public.ai_owner_security_events(owner_id, event_kind, business_description) VALUES($1, 'oauth_authorization_granted', 'Owner approved OAuth 2.1 authorization code for ChatGPT')",
      [ownerId]
    );

    const dest = new URL(validated.redirectUri);
    dest.searchParams.set('code', rawCode);
    if (validated.state) dest.searchParams.set('state', validated.state);
    dest.searchParams.set('iss', validated.config.issuer);

    return {
      redirectTo: dest.toString(),
      code: rawCode,
      state: validated.state || null,
      iss: validated.config.issuer,
      scopes
    };
  });
}

async function verifyClientAuth(c, clientId, clientSecret) {
  const res = await c.query(
    'SELECT client_id, token_endpoint_auth_method, client_secret_hash, revoked_at FROM public.ai_oauth_clients WHERE client_id=$1',
    [clientId]
  );
  const client = res.rows[0];
  if (!client || client.revoked_at) {
    throw oauthError('invalid_client', 'Unknown or revoked client', 401);
  }
  if (client.token_endpoint_auth_method === 'client_secret_post') {
    if (typeof clientSecret !== 'string' || !safeEqualString(sha256Hex(clientSecret), client.client_secret_hash || '')) {
      throw oauthError('invalid_client', 'Client authentication failed', 401);
    }
  }
  return client;
}

async function exchangeToken(db, params = {}, env = process.env) {
  const cfg = requireOAuthConfig(env);
  if (env.AI_READ_GATEWAY_ENABLED !== 'true') {
    throw oauthError('server_error', 'AI gateway disabled', 503);
  }
  const grantType = params.grant_type;
  if (grantType === 'authorization_code') {
    if (typeof params.code !== 'string' || typeof params.client_id !== 'string' || typeof params.redirect_uri !== 'string' || typeof params.code_verifier !== 'string') {
      throw oauthError('invalid_request', 'code, client_id, redirect_uri, and code_verifier are required');
    }
    if (!/^[A-Za-z0-9._~-]{43,128}$/.test(params.code_verifier)) {
      throw oauthError('invalid_grant', 'Invalid PKCE code_verifier format');
    }
    if (params.resource && params.resource !== cfg.resource) {
      throw oauthError('invalid_target', 'Resource mismatch');
    }
    const codeHash = sha256Hex(params.code);
    const verifierChallenge = sha256Base64Url(params.code_verifier);
    const ttlDays = resolveGrantTtlDays(env);

    const outcome = await db.withTransaction(async (c) => {
      const policyRes = await c.query('SELECT locked, security_epoch FROM public.ai_owner_security_policy WHERE singleton=TRUE FOR UPDATE');
      if (policyRes.rows.length !== 1 || policyRes.rows[0].locked !== false) {
        return { error: oauthError('invalid_grant', 'Gateway is locked') };
      }
      const epoch = policyRes.rows[0].security_epoch;
      try {
        await verifyClientAuth(c, params.client_id, params.client_secret);
      } catch (err) {
        return { error: err };
      }

      const codeRes = await c.query(
        `UPDATE public.ai_oauth_authorization_codes
         SET consumed_at = clock_timestamp()
         WHERE code_hash = $1 AND client_id = $2 AND redirect_uri = $3
           AND consumed_at IS NULL AND expires_at > clock_timestamp() AND security_epoch = $4
         RETURNING agent_id, owner_id, business_unit_id, resource, scopes, code_challenge`,
        [codeHash, params.client_id, params.redirect_uri, epoch]
      );
      const authCode = codeRes.rows[0];
      if (!authCode || !safeEqualString(verifierChallenge, authCode.code_challenge)) {
        return { error: oauthError('invalid_grant', 'Authorization code is invalid, expired, or PKCE verification failed') };
      }
      if (params.resource && params.resource !== authCode.resource) {
        return { error: oauthError('invalid_target', 'Resource mismatch') };
      }
      const ownerRes = await c.query("SELECT id FROM public.admin_users WHERE id=$1 AND is_active AND role='superadmin' FOR UPDATE", [authCode.owner_id]);
      if (ownerRes.rows.length !== 1) {
        return { error: oauthError('invalid_grant', 'Owner account inactive') };
      }

      const scopes = Array.isArray(authCode.scopes) ? authCode.scopes : [];
      await c.query(
        "UPDATE public.ai_agent_connections SET status='active', read_enabled=TRUE, write_enabled=FALSE, verified_owner_auth=TRUE, permission_scopes=$1::jsonb, updated_at=clock_timestamp() WHERE id=$2",
        [JSON.stringify(scopes), authCode.agent_id]
      );
      await c.query(
        "UPDATE public.ai_oauth_grants SET revoked_at=clock_timestamp(), revoked_reason='superseded', updated_at=clock_timestamp() WHERE agent_id=$1 AND revoked_at IS NULL",
        [authCode.agent_id]
      );
      await c.query(
        "UPDATE public.ai_oauth_refresh_tokens rt SET revoked_at=clock_timestamp() FROM public.ai_oauth_grants g WHERE rt.grant_id=g.id AND g.agent_id=$1 AND rt.revoked_at IS NULL",
        [authCode.agent_id]
      );
      await c.query('UPDATE public.ai_agent_read_tokens SET revoked_at=clock_timestamp() WHERE agent_id=$1 AND revoked_at IS NULL', [authCode.agent_id]);

      const grantRes = await c.query(
        `INSERT INTO public.ai_oauth_grants(agent_id, client_id, owner_id, business_unit_id, scopes, security_epoch, expires_at)
         VALUES($1, $2, $3, $4, $5::jsonb, $6, clock_timestamp() + make_interval(days => $7))
         RETURNING id, expires_at`,
        [authCode.agent_id, params.client_id, authCode.owner_id, authCode.business_unit_id, JSON.stringify(scopes), epoch, ttlDays]
      );
      const grantId = grantRes.rows[0].id;

      const accessToken = randomBytes(32).toString('base64url');
      const refreshToken = randomBytes(32).toString('base64url');
      await c.query(
        `INSERT INTO public.ai_agent_read_tokens(token_hash, agent_id, owner_id, business_unit_id, security_epoch, expires_at, independently_authorized, oauth_grant_id, auth_mode)
         VALUES($1, $2, $3, $4, $5, clock_timestamp() + interval '15 minutes', TRUE, $6, 'oauth_access')`,
        [sha256Hex(accessToken), authCode.agent_id, authCode.owner_id, authCode.business_unit_id, epoch, grantId]
      );
      await c.query(
        `INSERT INTO public.ai_oauth_refresh_tokens(token_hash, grant_id, expires_at)
         VALUES($1, $2, clock_timestamp() + make_interval(days => $3))`,
        [sha256Hex(refreshToken), grantId, ttlDays]
      );
      await c.query(
        "INSERT INTO public.ai_owner_security_events(owner_id, event_kind, business_description) VALUES($1, 'oauth_token_issued', 'ChatGPT OAuth access and refresh tokens issued')",
        [authCode.owner_id]
      );

      return {
        tokenResponse: {
          access_token: accessToken,
          token_type: 'Bearer',
          expires_in: 900,
          refresh_token: refreshToken,
          scope: scopes.join(' ')
        }
      };
    });
    if (outcome.error) {
      throw outcome.error;
    }
    return outcome.tokenResponse;
  }

  if (grantType === 'refresh_token') {
    if (typeof params.refresh_token !== 'string' || !params.refresh_token.trim()) {
      throw oauthError('invalid_request', 'refresh_token is required');
    }
    if (params.resource && params.resource !== cfg.resource) {
      throw oauthError('invalid_target', 'Resource mismatch');
    }
    const tokenHash = sha256Hex(params.refresh_token.trim());
    const ttlDays = resolveGrantTtlDays(env);

    // Check outside or inside tx: if reuse detected, commit revocation first then throw invalid_grant
    let reuseOwnerId = null;
    let reuseGrantId = null;
    const outcome = await db.withTransaction(async (c) => {
      const policyRes = await c.query('SELECT locked, security_epoch FROM public.ai_owner_security_policy WHERE singleton=TRUE FOR UPDATE');
      if (policyRes.rows.length !== 1) throw oauthError('invalid_grant', 'Security policy unavailable');
      const policy = policyRes.rows[0];

      const res = await c.query(
        `SELECT rt.token_hash, rt.grant_id, rt.rotated_at, rt.revoked_at AS rt_revoked_at, rt.expires_at AS rt_expires_at,
                g.agent_id, g.client_id, g.owner_id, g.business_unit_id, g.scopes, g.security_epoch, g.revoked_at AS grant_revoked_at, g.expires_at AS grant_expires_at,
                a.status AS agent_status, a.read_enabled, a.verified_owner_auth, u.is_active AS owner_active, u.role AS owner_role
         FROM public.ai_oauth_refresh_tokens rt
         JOIN public.ai_oauth_grants g ON g.id = rt.grant_id
         JOIN public.ai_agent_connections a ON a.id = g.agent_id
         JOIN public.admin_users u ON u.id = g.owner_id
         WHERE rt.token_hash = $1
         FOR UPDATE OF rt, g`,
        [tokenHash]
      );
      const row = res.rows[0];
      if (!row) {
        return { error: oauthError('invalid_grant', 'Refresh token invalid') };
      }

      if (params.client_id && params.client_id !== row.client_id) {
        return { error: oauthError('invalid_grant', 'Client mismatch') };
      }
      if (row.rotated_at !== null) {
        // Refresh token reuse detected — revoke entire grant family persistently
        reuseGrantId = row.grant_id;
        reuseOwnerId = row.owner_id;
        await c.query("UPDATE public.ai_oauth_grants SET revoked_at=clock_timestamp(), revoked_reason='refresh_reuse_detected', updated_at=clock_timestamp() WHERE id=$1 AND revoked_at IS NULL", [reuseGrantId]);
        await c.query('UPDATE public.ai_oauth_refresh_tokens SET revoked_at=clock_timestamp() WHERE grant_id=$1 AND revoked_at IS NULL', [reuseGrantId]);
        await c.query('UPDATE public.ai_agent_read_tokens SET revoked_at=clock_timestamp() WHERE oauth_grant_id=$1 AND revoked_at IS NULL', [reuseGrantId]);
        await c.query(
          "INSERT INTO public.ai_owner_security_events(owner_id, event_kind, business_description) VALUES($1, 'oauth_refresh_reuse_detected', 'Revoked ChatGPT OAuth grant after detecting refresh token reuse')",
          [reuseOwnerId]
        );
        return { reuseRevoked: true };
      }

      if (
        policy.locked !== false ||
        row.rt_revoked_at !== null ||
        row.grant_revoked_at !== null ||
        new Date(row.rt_expires_at).getTime() <= Date.now() ||
        new Date(row.grant_expires_at).getTime() <= Date.now() ||
        String(row.security_epoch) !== String(policy.security_epoch) ||
        row.agent_status !== 'active' ||
        !row.read_enabled ||
        !row.verified_owner_auth ||
        !row.owner_active ||
        row.owner_role !== 'superadmin'
      ) {
        return { error: oauthError('invalid_grant', 'OAuth grant is locked, revoked, expired, or epoch-invalidated') };
      }

      await verifyClientAuth(c, row.client_id, params.client_secret);

      await c.query('UPDATE public.ai_oauth_refresh_tokens SET rotated_at=clock_timestamp() WHERE token_hash=$1', [tokenHash]);
      await c.query('UPDATE public.ai_agent_read_tokens SET revoked_at=clock_timestamp() WHERE oauth_grant_id=$1 AND revoked_at IS NULL', [row.grant_id]);

      const scopes = Array.isArray(row.scopes) ? row.scopes : [];
      const newAccessToken = randomBytes(32).toString('base64url');
      const newRefreshToken = randomBytes(32).toString('base64url');

      await c.query(
        `INSERT INTO public.ai_agent_read_tokens(token_hash, agent_id, owner_id, business_unit_id, security_epoch, expires_at, independently_authorized, oauth_grant_id, auth_mode)
         VALUES($1, $2, $3, $4, $5, clock_timestamp() + interval '15 minutes', TRUE, $6, 'oauth_access')`,
        [sha256Hex(newAccessToken), row.agent_id, row.owner_id, row.business_unit_id, policy.security_epoch, row.grant_id]
      );
      await c.query(
        `INSERT INTO public.ai_oauth_refresh_tokens(token_hash, grant_id, parent_token_hash, expires_at)
         VALUES($1, $2, $3, clock_timestamp() + make_interval(days => $4))`,
        [sha256Hex(newRefreshToken), row.grant_id, tokenHash, ttlDays]
      );

      return {
        tokenResponse: {
          access_token: newAccessToken,
          token_type: 'Bearer',
          expires_in: 900,
          refresh_token: newRefreshToken,
          scope: scopes.join(' ')
        }
      };
    });

    if (outcome.reuseRevoked) {
      throw oauthError('invalid_grant', 'Refresh token reuse detected; grant revoked');
    }
    if (outcome.error) {
      throw outcome.error;
    }
    return outcome.tokenResponse;
  }

  throw oauthError('unsupported_grant_type', 'Only authorization_code and refresh_token are supported');
}

async function revokeToken(db, params = {}) {
  const raw = typeof params.token === 'string' ? params.token.trim() : '';
  if (!raw) return { revoked: true };
  const hash = sha256Hex(raw);
  return db.withTransaction(async (c) => {
    let ownerId = null;
    const rt = await c.query(
      `SELECT rt.grant_id, g.owner_id FROM public.ai_oauth_refresh_tokens rt
       JOIN public.ai_oauth_grants g ON g.id = rt.grant_id
       WHERE rt.token_hash = $1`,
      [hash]
    );
    if (rt.rows[0]) {
      const { grant_id: grantId } = rt.rows[0];
      ownerId = rt.rows[0].owner_id;
      await c.query("UPDATE public.ai_oauth_grants SET revoked_at=clock_timestamp(), revoked_reason='client_revoked', updated_at=clock_timestamp() WHERE id=$1 AND revoked_at IS NULL", [grantId]);
      await c.query('UPDATE public.ai_oauth_refresh_tokens SET revoked_at=clock_timestamp() WHERE grant_id=$1 AND revoked_at IS NULL', [grantId]);
      await c.query('UPDATE public.ai_agent_read_tokens SET revoked_at=clock_timestamp() WHERE oauth_grant_id=$1 AND revoked_at IS NULL', [grantId]);
    } else {
      const at = await c.query('UPDATE public.ai_agent_read_tokens SET revoked_at=clock_timestamp() WHERE token_hash=$1 AND revoked_at IS NULL RETURNING owner_id, oauth_grant_id', [hash]);
      if (at.rows[0]) {
        ownerId = at.rows[0].owner_id;
        if (at.rows[0].oauth_grant_id) {
          await c.query("UPDATE public.ai_oauth_grants SET revoked_at=clock_timestamp(), revoked_reason='client_revoked', updated_at=clock_timestamp() WHERE id=$1 AND revoked_at IS NULL", [at.rows[0].oauth_grant_id]);
          await c.query('UPDATE public.ai_oauth_refresh_tokens SET revoked_at=clock_timestamp() WHERE grant_id=$1 AND revoked_at IS NULL', [at.rows[0].oauth_grant_id]);
          await c.query('UPDATE public.ai_agent_read_tokens SET revoked_at=clock_timestamp() WHERE oauth_grant_id=$1 AND revoked_at IS NULL', [at.rows[0].oauth_grant_id]);
        }
      }
    }
    if (ownerId) {
      await c.query(
        "INSERT INTO public.ai_owner_security_events(owner_id, event_kind, business_description) VALUES($1, 'oauth_token_revoked', 'OAuth token revoked via RFC 7009 revocation endpoint')",
        [ownerId]
      );
    }
    return { revoked: true };
  });
}

module.exports = {
  validateRedirectUri,
  enabledScopes,
  registerClient,
  validateAuthorizeParams,
  getConsentContext,
  beginConsentPasskey,
  issueAuthorizationCode,
  exchangeToken,
  revokeToken
};
