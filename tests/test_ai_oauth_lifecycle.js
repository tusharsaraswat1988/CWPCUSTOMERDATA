'use strict';

/**
 * CWP AI OAuth 2.1 + PKCE + MCP Integration Suite
 *
 * Exercises RFC 9728 / RFC 8414 discovery, RFC 7591 dynamic client registration,
 * OAuth 2.1 PKCE S256 owner consent, authorization_code exchange, MCP 401
 * WWW-Authenticate + tools/call, refresh token rotation & reuse detection, and
 * RFC 7009 revocation against real Neon DB-DEV inside a rolled-back transaction.
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { randomUUID, randomBytes, createHash } = require('node:crypto');
const { Client } = require('pg');
const { resolveVerifiedTestDatabaseUrl } = require('../lib/testDbGuard');

function loadDotEnvIntoProcess() {
  const envPath = path.resolve(__dirname, '../.env');
  if (!fs.existsSync(envPath)) return;
  const content = fs.readFileSync(envPath, 'utf8');
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) process.env[key] = val;
  }
}

function resolveDbTarget() {
  loadDotEnvIntoProcess();
  if (!process.env.TEST_DATABASE_URL && process.env.DB_DEV_DATABASE_URL) {
    process.env.TEST_DATABASE_URL = process.env.DB_DEV_DATABASE_URL;
  }
  if (!process.env.TEST_DATABASE_URL_UNPOOLED && process.env.DB_DEV_DATABASE_URL_UNPOOLED) {
    process.env.TEST_DATABASE_URL_UNPOOLED = process.env.DB_DEV_DATABASE_URL_UNPOOLED;
  }
  const target = resolveVerifiedTestDatabaseUrl(process.env);
  console.log('Verified DB Host:', target.host);
  assert.ok(target.host.includes('ep-weathered-frost-bi6gwflo'), 'DB host must be DB-DEV (ep-weathered-frost-bi6gwflo)');
  return target;
}

async function connectWithRetry(connectionString) {
  for (let attempt = 1; attempt <= 2; attempt++) {
    const client = new Client({
      connectionString,
      ssl: { rejectUnauthorized: true },
      connectionTimeoutMillis: 15000
    });
    try {
      await client.connect();
      return client;
    } catch (err) {
      try { await client.end(); } catch {}
      if (attempt === 2) throw err;
    }
  }
  throw new Error('Could not connect to DB-DEV');
}

function createTransactionalDbWrapper(client) {
  let spSeq = 0;
  let queue = Promise.resolve();
  const serializedQuery = (sql, params) => {
    const run = queue.then(() => client.query(sql, params));
    queue = run.catch(() => {});
    return run;
  };
  const txClient = { query: serializedQuery };
  return {
    query: serializedQuery,
    withTransaction: async (fn) => {
      const sp = `sp_oauth_qa_${++spSeq}`;
      await serializedQuery(`SAVEPOINT ${sp}`);
      try {
        const result = await fn(txClient);
        await serializedQuery(`RELEASE SAVEPOINT ${sp}`);
        return result;
      } catch (err) {
        await serializedQuery(`ROLLBACK TO SAVEPOINT ${sp}`);
        throw err;
      }
    }
  };
}

const ENV_KEYS = [
  'AI_READ_GATEWAY_ENABLED',
  'AI_DETAILED_READ_ENABLED',
  'AI_OAUTH_ENABLED',
  'AI_OWNER_ORIGIN',
  'AI_OAUTH_ISSUER',
  'AI_CONNECTION_OWNER_ID',
  'AI_CONNECTION_UNIT_ID',
  'AI_PASSKEY_CONNECTION_ENABLED'
];

(async () => {
  const target = resolveDbTarget();
  const client = await connectWithRetry(target.unpooledUrl || target.url);
  const savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
  let server = null;

  try {
    await client.query('BEGIN');
    const db = createTransactionalDbWrapper(client);

    let owner = (await client.query("SELECT id, username FROM public.admin_users WHERE is_active = TRUE AND role = 'superadmin' LIMIT 1")).rows[0];
    if (!owner) {
      owner = (await client.query(
        "INSERT INTO public.admin_users(username, password_hash, role, is_active) VALUES($1, 'scrypt:test', 'superadmin', TRUE) RETURNING id, username",
        ['qa_oauth_owner_' + randomUUID().slice(0, 8)]
      )).rows[0];
    }
    const unit = (await client.query('SELECT id, name FROM public.business_units WHERE is_active = TRUE ORDER BY created_at ASC LIMIT 1')).rows[0];
    assert.ok(unit, 'Active business unit required in DB-DEV');

    // Clean OAuth & ChatGPT connector state inside rolled-back tx
    await client.query("DELETE FROM public.ai_agent_read_tokens WHERE agent_id IN (SELECT id FROM public.ai_agent_connections WHERE provider_code='openai_chatgpt')");
    await client.query("DELETE FROM public.ai_oauth_refresh_tokens");
    await client.query("DELETE FROM public.ai_oauth_authorization_codes");
    await client.query("DELETE FROM public.ai_oauth_grants");
    await client.query("DELETE FROM public.ai_owner_credentials WHERE owner_id=$1", [owner.id]);
    await client.query(
      'INSERT INTO public.ai_owner_credentials(credential_id, owner_id, public_key, signature_counter) VALUES($1, $2, $3, 0)',
      [randomBytes(32).toString('base64url'), owner.id, randomBytes(64)]
    );
    await client.query("UPDATE public.ai_owner_security_policy SET locked=FALSE WHERE singleton=TRUE");
    await client.query("UPDATE public.ai_agent_connections SET status='disabled', read_enabled=FALSE, verified_owner_auth=FALSE, permission_scopes='[]'::jsonb, last_used_at=NULL WHERE provider_code='openai_chatgpt'");

    const origin = 'https://cwp-oauth.example.test';
    process.env.AI_READ_GATEWAY_ENABLED = 'true';
    process.env.AI_DETAILED_READ_ENABLED = 'false';
    process.env.AI_OAUTH_ENABLED = 'true';
    process.env.AI_OWNER_ORIGIN = origin;
    process.env.AI_OAUTH_ISSUER = origin;
    process.env.AI_CONNECTION_OWNER_ID = owner.id;
    process.env.AI_CONNECTION_UNIT_ID = unit.id;
    process.env.AI_PASSKEY_CONNECTION_ENABLED = 'false';

    const adminSecurityService = require('../services/adminSecurityService');
    const securityPolicyService = require('../services/securityPolicyService');
    const aiOAuthDiscovery = require('../services/aiOAuthDiscovery');
    const { handleOAuthRoute } = require('../routes/v1/aiOAuthRouter');
    const { handleAiGovernanceRoute } = require('../routes/v1/aiGovernanceRouter');
    const { handleMcp } = require('../routes/v1/aiMcpGateway');
    const { readiness } = require('../services/aiOperationalReadiness');

    const superadminCookie = 'qa-super-' + randomUUID();
    const managerCookie = 'qa-mgr-' + randomUUID();
    const csrfToken = 'qa-csrf-' + randomUUID();

    const resolveAdminSession = async (token) => {
      if (token === superadminCookie) {
        return { adminId: owner.id, username: owner.username, role: 'superadmin', userType: 'admin' };
      }
      if (token === managerCookie) {
        return { adminId: randomUUID(), username: 'qa_manager', role: 'manager', userType: 'admin' };
      }
      return null;
    };
    const resolveStaffSession = async () => null;
    const repos = {
      orgAccess: {
        resolveActorScopeFromDb: async (sess) => ({
          isSuperadmin: sess.role === 'superadmin',
          actorType: 'admin',
          actorId: sess.adminId,
          role: sess.role
        })
      }
    };

    server = http.createServer(async (req, res) => {
      const parsedUrl = new URL(req.url, 'http://127.0.0.1');
      const pathname = parsedUrl.pathname;
      if (pathname === '/.well-known/oauth-protected-resource' || pathname === '/.well-known/oauth-protected-resource/api/v1/ai-gateway/mcp') {
        return aiOAuthDiscovery.handleDiscovery(req, res, process.env);
      }
      if (pathname === '/.well-known/oauth-authorization-server') {
        return aiOAuthDiscovery.handleAuthorizationServerMetadata(req, res, process.env);
      }
      if (pathname.startsWith('/api/v1/ai-oauth/')) {
        return handleOAuthRoute(req, res, parsedUrl, { db, resolveAdminSession, resolveStaffSession, repos });
      }
      if (pathname === '/api/v1/ai-gateway/mcp') {
        return handleMcp(req, res, db, process.env);
      }
      if (pathname.startsWith('/api/v1/ai/')) {
        const readOnly = req.method === 'GET';
        const auth = await securityPolicyService.authenticateRequest(req, { actor: 'admin', readOnly }, null, { resolveAdminSession, resolveStaffSession });
        if (!auth.ok) {
          res.writeHead(auth.status || 401, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ error: auth.error }));
        }
        const scope = await repos.orgAccess.resolveActorScopeFromDb(auth.adminSess);
        return handleAiGovernanceRoute({
          method: req.method,
          subPath: pathname.slice('/api/v1/ai'.length),
          query: parsedUrl.searchParams,
          req,
          res,
          authContext: { actorType: 'admin', actor: auth.adminSess, token: auth.token, scope },
          deps: { db }
        });
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const baseUrl = `http://127.0.0.1:${server.address().port}`;
    const superCookieHeader = `${adminSecurityService.COOKIE_SESSION}=${superadminCookie}; ${adminSecurityService.COOKIE_CSRF}=${csrfToken}`;
    const mgrCookieHeader = `${adminSecurityService.COOKIE_SESSION}=${managerCookie}; ${adminSecurityService.COOKIE_CSRF}=${csrfToken}`;

    // -----------------------------------------------------------------------
    // 1. RFC 9728 & RFC 8414 Discovery Metadata
    // -----------------------------------------------------------------------
    {
      const r1 = await fetch(`${baseUrl}/.well-known/oauth-protected-resource`);
      assert.equal(r1.status, 200);
      const j1 = await r1.json();
      assert.equal(j1.resource, `${origin}/api/v1/ai-gateway/mcp`);
      assert.deepEqual(j1.authorization_servers, [origin]);
      assert.ok(Array.isArray(j1.scopes_supported) && j1.scopes_supported.includes('crm.records.count'));

      const r2 = await fetch(`${baseUrl}/.well-known/oauth-protected-resource/api/v1/ai-gateway/mcp`);
      assert.equal(r2.status, 200);
      assert.deepEqual(await r2.json(), j1);

      const r3 = await fetch(`${baseUrl}/.well-known/oauth-authorization-server`);
      assert.equal(r3.status, 200);
      const j3 = await r3.json();
      assert.equal(j3.issuer, origin);
      assert.equal(j3.authorization_endpoint, `${origin}/api/v1/ai-oauth/authorize`);
      assert.equal(j3.token_endpoint, `${origin}/api/v1/ai-oauth/token`);
      assert.equal(j3.registration_endpoint, `${origin}/api/v1/ai-oauth/register`);
      assert.equal(j3.revocation_endpoint, `${origin}/api/v1/ai-oauth/revoke`);
      assert.deepEqual(j3.code_challenge_methods_supported, ['S256']);
      assert.ok(j3.grant_types_supported.includes('refresh_token'));
      console.log('PASS 1: RFC 9728 protected-resource & RFC 8414 authorization-server metadata');
    }

    // -----------------------------------------------------------------------
    // 2. RFC 7591 Dynamic Client Registration + Redirect Validation
    // -----------------------------------------------------------------------
    let clientId;
    const redirectUri = 'https://chatgpt.com/connector_platform_oauth_redirect';
    {
      const badHttp = await fetch(`${baseUrl}/api/v1/ai-oauth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ client_name: 'Bad', redirect_uris: ['http://chatgpt.com/cb'] })
      });
      assert.equal(badHttp.status, 400);

      const badHost = await fetch(`${baseUrl}/api/v1/ai-oauth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ client_name: 'Evil', redirect_uris: ['https://evil.example.net/cb'] })
      });
      assert.equal(badHost.status, 400);

      const regRes = await fetch(`${baseUrl}/api/v1/ai-oauth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client_name: 'ChatGPT QA Connector',
          redirect_uris: [redirectUri],
          token_endpoint_auth_method: 'none'
        })
      });
      assert.equal(regRes.status, 201);
      const regBody = await regRes.json();
      assert.ok(regBody.client_id && regBody.client_id.startsWith('cwp_oauth_'));
      assert.deepEqual(regBody.redirect_uris, [redirectUri]);
      clientId = regBody.client_id;
      console.log('PASS 2: RFC 7591 DCR accepts allowlisted HTTPS ChatGPT redirect & rejects non-HTTPS/unlisted');
    }

    // -----------------------------------------------------------------------
    // 3. Consent Context, Authorize Redirect, Superadmin/CSRF, Lockdown Guard
    // -----------------------------------------------------------------------
    const codeVerifier = randomBytes(48).toString('base64url');
    const codeChallenge = createHash('sha256').update(codeVerifier).digest('base64url');
    const oauthState = 'st_' + randomUUID();
    const authParams = new URLSearchParams({
      response_type: 'code',
      client_id: clientId,
      redirect_uri: redirectUri,
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
      resource: `${origin}/api/v1/ai-gateway/mcp`,
      scope: 'crm.records.count crm.leads.count',
      state: oauthState
    });

    let authCode;
    {
      // Unauthenticated GET /api/v1/ai-oauth/authorize redirects to Admin AI Settings
      const unauthGet = await fetch(`${baseUrl}/api/v1/ai-oauth/authorize?${authParams.toString()}`, { redirect: 'manual' });
      assert.equal(unauthGet.status, 302);
      const loc = unauthGet.headers.get('location') || '';
      assert.ok(loc.startsWith('/admin/ai-intelligence?'), 'Must redirect to /admin/ai-intelligence');
      assert.ok(loc.includes('tab=agents') && loc.includes('oauth_authorize=1'));

      // Authenticated GET /api/v1/ai/oauth/consent-context returns request, units, scopes
      const ctxRes = await fetch(`${baseUrl}/api/v1/ai/oauth/consent-context?${authParams.toString()}`, {
        headers: { Cookie: superCookieHeader }
      });
      assert.equal(ctxRes.status, 200);
      const ctxBody = await ctxRes.json();
      assert.equal(ctxBody.data.oauthConfigured, true);
      assert.equal(ctxBody.data.request.clientId, clientId);
      assert.ok(ctxBody.data.businessUnits.some((u) => u.id === unit.id));

      // Non-superadmin manager rejected
      const mgrPost = await fetch(`${baseUrl}/api/v1/ai-oauth/authorize`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: mgrCookieHeader, 'X-CSRF-Token': csrfToken },
        body: JSON.stringify({ ...Object.fromEntries(authParams), businessUnitId: unit.id, scopes: ['crm.records.count'], confirm: true })
      });
      assert.equal(mgrPost.status, 403);

      // Missing CSRF header rejected
      const noCsrf = await fetch(`${baseUrl}/api/v1/ai-oauth/authorize`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: superCookieHeader },
        body: JSON.stringify({ ...Object.fromEntries(authParams), businessUnitId: unit.id, scopes: ['crm.records.count'], confirm: true })
      });
      assert.equal(noCsrf.status, 403);

      // Locked gateway rejected
      await client.query('UPDATE public.ai_owner_security_policy SET locked=TRUE WHERE singleton=TRUE');
      const lockedPost = await fetch(`${baseUrl}/api/v1/ai-oauth/authorize`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: superCookieHeader, 'X-CSRF-Token': csrfToken },
        body: JSON.stringify({ ...Object.fromEntries(authParams), businessUnitId: unit.id, scopes: ['crm.records.count'], confirm: true })
      });
      assert.equal(lockedPost.status, 403);
      await client.query('UPDATE public.ai_owner_security_policy SET locked=FALSE WHERE singleton=TRUE');

      // Valid superadmin owner consent issues code
      const okPost = await fetch(`${baseUrl}/api/v1/ai-oauth/authorize`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: superCookieHeader, 'X-CSRF-Token': csrfToken },
        body: JSON.stringify({
          ...Object.fromEntries(authParams),
          businessUnitId: unit.id,
          scopes: ['crm.records.count', 'crm.leads.count'],
          confirm: true
        })
      });
      assert.equal(okPost.status, 200);
      const okData = (await okPost.json()).data;
      assert.ok(okData.code && okData.redirectTo.startsWith(redirectUri));
      const redir = new URL(okData.redirectTo);
      assert.equal(redir.searchParams.get('state'), oauthState);
      assert.equal(redir.searchParams.get('iss'), origin);
      authCode = okData.code;
      console.log('PASS 3: OAuth consent context, superadmin/CSRF/lockdown enforcement, PKCE code issuance');
    }

    // -----------------------------------------------------------------------
    // 4. Token Exchange, MCP 401 WWW-Authenticate, MCP tools/call & externalConnectionEstablished
    // -----------------------------------------------------------------------
    let accessToken;
    let refreshToken;
    {
      // Wrong PKCE code_verifier rejected
      const badVerifier = await fetch(`${baseUrl}/api/v1/ai-oauth/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code: authCode,
          client_id: clientId,
          redirect_uri: redirectUri,
          code_verifier: randomBytes(48).toString('base64url')
        })
      });
      assert.equal(badVerifier.status, 400);

      // Re-issue a fresh code because failed attempt consumed the atomic code row
      const reConsent = await fetch(`${baseUrl}/api/v1/ai-oauth/authorize`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: superCookieHeader, 'X-CSRF-Token': csrfToken },
        body: JSON.stringify({
          ...Object.fromEntries(authParams),
          businessUnitId: unit.id,
          scopes: ['crm.records.count', 'crm.leads.count'],
          confirm: true
        })
      });
      authCode = (await reConsent.json()).data.code;

      const tokRes = await fetch(`${baseUrl}/api/v1/ai-oauth/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code: authCode,
          client_id: clientId,
          redirect_uri: redirectUri,
          code_verifier: codeVerifier,
          resource: `${origin}/api/v1/ai-gateway/mcp`
        })
      });
      assert.equal(tokRes.status, 200);
      const tok = await tokRes.json();
      assert.equal(tok.token_type, 'Bearer');
      assert.ok(/^[A-Za-z0-9_-]{43}$/.test(tok.access_token), 'Access token must be 43-char base64url');
      assert.ok(tok.refresh_token && tok.expires_in === 900);
      accessToken = tok.access_token;
      refreshToken = tok.refresh_token;

      // Before first MCP call: OAuth authorized but external traffic not yet received
      const rBeforeMcp = await readiness(db, owner.id, process.env);
      assert.equal(rBeforeMcp.readinessState, 'oauth_authorization_active');
      assert.equal(rBeforeMcp.externalConnectionEstablished, false);

      // Unauthenticated MCP call returns 401 with WWW-Authenticate resource_metadata
      const mcp401 = await fetch(`${baseUrl}/api/v1/ai-gateway/mcp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize' })
      });
      assert.equal(mcp401.status, 401);
      const wwwAuth = mcp401.headers.get('www-authenticate') || '';
      assert.ok(wwwAuth.includes(`resource_metadata="${origin}/.well-known/oauth-protected-resource/api/v1/ai-gateway/mcp"`));

      // Authenticated MCP tools/call updates last_used_at & externalConnectionEstablished
      const mcpOk = await fetch(`${baseUrl}/api/v1/ai-gateway/mcp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
        body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'customer_record_count', arguments: {} } })
      });
      assert.equal(mcpOk.status, 200);
      const mcpJson = await mcpOk.json();
      assert.equal(mcpJson.result?.isError, false);
      const parsedCount = JSON.parse(mcpJson.result.content[0].text);
      assert.ok(Number.isInteger(parsedCount.recordCount));

      const rAfterMcp = await readiness(db, owner.id, process.env);
      assert.equal(rAfterMcp.externalConnectionEstablished, true);
      assert.ok(rAfterMcp.lastUsedAt);
      console.log('PASS 4: Token exchange, MCP 401 WWW-Authenticate, tools/call & externalConnectionEstablished');
    }

    // -----------------------------------------------------------------------
    // 5. Refresh Token Rotation & Reuse Detection + RFC 7009 Revocation
    // -----------------------------------------------------------------------
    {
      // Rotate refresh token
      const rotRes = await fetch(`${baseUrl}/api/v1/ai-oauth/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'refresh_token',
          refresh_token: refreshToken,
          client_id: clientId
        })
      });
      assert.equal(rotRes.status, 200);
      const rotTok = await rotRes.json();
      assert.notEqual(rotTok.access_token, accessToken);
      assert.notEqual(rotTok.refresh_token, refreshToken);

      // Old access token invalidated on rotation
      const staleMcp = await fetch(`${baseUrl}/api/v1/ai-gateway/mcp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
        body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'customer_record_count', arguments: {} } })
      });
      assert.equal(staleMcp.status, 401);
      assert.match(staleMcp.headers.get('www-authenticate'), /invalid_token/);

      // New rotated access token works
      const newMcp = await fetch(`${baseUrl}/api/v1/ai-gateway/mcp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${rotTok.access_token}` },
        body: JSON.stringify({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'customer_record_count', arguments: {} } })
      });
      assert.equal((await newMcp.json()).result?.isError, false);

      // Reusing ALREADY-ROTATED refreshToken revokes entire grant & logs oauth_refresh_reuse_detected
      const reuseRes = await fetch(`${baseUrl}/api/v1/ai-oauth/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'refresh_token',
          refresh_token: refreshToken,
          client_id: clientId
        })
      });
      assert.equal(reuseRes.status, 400);
      const reuseJson = await reuseRes.json();
      assert.equal(reuseJson.error, 'invalid_grant');

      const reuseEv = await client.query(
        "SELECT event_kind FROM public.ai_owner_security_events WHERE owner_id=$1 AND event_kind='oauth_refresh_reuse_detected'",
        [owner.id]
      );
      assert.equal(reuseEv.rows.length, 1, 'oauth_refresh_reuse_detected must be logged');

      // Rotated access token & rotated refresh token are both revoked after reuse detection
      const revokedMcp = await fetch(`${baseUrl}/api/v1/ai-gateway/mcp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${rotTok.access_token}` },
        body: JSON.stringify({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'customer_record_count', arguments: {} } })
      });
      assert.equal(revokedMcp.status, 401);
      assert.match(revokedMcp.headers.get('www-authenticate'), /invalid_token/);

      // Re-authorize and verify RFC 7009 revocation
      const c2 = await fetch(`${baseUrl}/api/v1/ai-oauth/authorize`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: superCookieHeader, 'X-CSRF-Token': csrfToken },
        body: JSON.stringify({ ...Object.fromEntries(authParams), businessUnitId: unit.id, scopes: ['crm.records.count'], confirm: true })
      });
      const code2 = (await c2.json()).data.code;
      const t2 = await (await fetch(`${baseUrl}/api/v1/ai-oauth/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ grant_type: 'authorization_code', code: code2, client_id: clientId, redirect_uri: redirectUri, code_verifier: codeVerifier })
      })).json();

      const revRes = await fetch(`${baseUrl}/api/v1/ai-oauth/revoke`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ token: t2.refresh_token })
      });
      assert.equal(revRes.status, 200);

      const afterRevMcp = await fetch(`${baseUrl}/api/v1/ai-gateway/mcp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t2.access_token}` },
        body: JSON.stringify({ jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'customer_record_count', arguments: {} } })
      });
      assert.equal(afterRevMcp.status, 401);
      assert.match(afterRevMcp.headers.get('www-authenticate'), /invalid_token/);
      console.log('PASS 5: Refresh token rotation, reuse detection & family revocation, RFC 7009 revocation');
    }

    console.log('\nPASS: All AI OAuth 2.1 + PKCE + MCP lifecycle assertions succeeded');
  } finally {
    if (server) {
      await new Promise((resolve) => server.close(resolve)).catch(() => {});
    }
    for (const k of ENV_KEYS) {
      if (savedEnv[k] === undefined) delete process.env[k];
      else process.env[k] = savedEnv[k];
    }
    try { await client.query('ROLLBACK'); } catch {}
    await client.end().catch(() => {});
    console.log('All DB-DEV OAuth lifecycle fixtures rolled back cleanly');
  }
})().catch((err) => {
  console.error('FAIL test_ai_oauth_lifecycle:', err);
  process.exitCode = 1;
});

