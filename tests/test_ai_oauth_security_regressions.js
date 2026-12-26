'use strict';

/**
 * Targeted OAuth 2.1 PKCE & RFC 8707 Regression Test
 *
 * Verifies:
 * 1. An authorization_code presented with an incorrect PKCE code_verifier
 *    is permanently consumed (cannot be retried/replayed on a subsequent attempt).
 * 2. grant_type=refresh_token rejects a mismatched RFC 8707 `resource` parameter
 *    with OAuth error `invalid_target` (HTTP 400).
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID, randomBytes, createHash } = require('node:crypto');
const dns = require('node:dns');
const { Client } = require('pg');
const { resolveVerifiedTestDatabaseUrl } = require('../lib/testDbGuard');

function loadDotEnvIntoProcess() {
  const envPath = path.resolve(__dirname, '../.env');
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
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
      const sp = `sp_oauth_reg_${++spSeq}`;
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
  'AI_OAUTH_ENABLED',
  'AI_OWNER_ORIGIN',
  'AI_OAUTH_ISSUER',
  'AI_CONNECTION_OWNER_ID',
  'AI_CONNECTION_UNIT_ID',
  'AI_PASSKEY_CONNECTION_ENABLED'
];

(async () => {
  loadDotEnvIntoProcess();
  if (!process.env.TEST_DATABASE_URL && process.env.DB_DEV_DATABASE_URL) {
    process.env.TEST_DATABASE_URL = process.env.DB_DEV_DATABASE_URL;
  }
  if (!process.env.TEST_DATABASE_URL_UNPOOLED && process.env.DB_DEV_DATABASE_URL_UNPOOLED) {
    process.env.TEST_DATABASE_URL_UNPOOLED = process.env.DB_DEV_DATABASE_URL_UNPOOLED;
  }
  const target = resolveVerifiedTestDatabaseUrl(process.env);
  console.log('Verified DB Host:', target.host);
  assert.ok(target.host.includes('ep-weathered-frost-bi6gwflo'));

  const connUrl = new URL(target.unpooledUrl || target.url);
  const resolvedIp = await new Promise((resolve, reject) => {
    dns.lookup(connUrl.hostname, (err, addr) => {
      if (!err) return resolve(addr);
      const resolver = new dns.Resolver();
      resolver.setServers(['8.8.8.8', '1.1.1.1']);
      resolver.resolve4(connUrl.hostname, (rErr, addrs) => (rErr || !addrs?.length) ? reject(err) : resolve(addrs[0]));
    });
  });
  const client = new Client({
    host: resolvedIp,
    port: Number(connUrl.port || 5432),
    database: connUrl.pathname.slice(1),
    user: decodeURIComponent(connUrl.username),
    password: decodeURIComponent(connUrl.password),
    ssl: { rejectUnauthorized: true, servername: connUrl.hostname },
    connectionTimeoutMillis: 15000
  });
  await client.connect();
  const savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));

  try {
    await client.query('BEGIN');
    const db = createTransactionalDbWrapper(client);

    const owner = (await client.query("SELECT id, username FROM public.admin_users WHERE is_active = TRUE AND role = 'superadmin' LIMIT 1")).rows[0];
    const unit = (await client.query('SELECT id FROM public.business_units WHERE is_active = TRUE ORDER BY created_at ASC LIMIT 1')).rows[0];
    assert.ok(owner && unit, 'Active superadmin and business unit required');

    await client.query("UPDATE public.ai_owner_security_policy SET locked=FALSE WHERE singleton=TRUE");

    const origin = 'https://oauth-reg.example.test';
    process.env.AI_READ_GATEWAY_ENABLED = 'true';
    process.env.AI_OAUTH_ENABLED = 'true';
    process.env.AI_OWNER_ORIGIN = origin;
    process.env.AI_OAUTH_ISSUER = origin;
    process.env.AI_CONNECTION_OWNER_ID = owner.id;
    process.env.AI_CONNECTION_UNIT_ID = unit.id;
    process.env.AI_PASSKEY_CONNECTION_ENABLED = 'false';

    const aiOAuthService = require('../services/aiOAuthService');
    const credentialId = randomBytes(32).toString('base64url');
    await client.query('INSERT INTO public.ai_owner_credentials(credential_id,owner_id,public_key,signature_counter) VALUES($1,$2,$3,0)',[credentialId,owner.id,randomBytes(64)]);
    const issueVerified = async (db, auth, body, env) => {
      await assert.rejects(aiOAuthService.issueAuthorizationCode(db,auth,body,env), /passkey/i);
      const setup = await aiOAuthService.beginConsentPasskey(db,auth,body,env,{authenticationOptions: async ()=>({})});
      const args={...body,challenge:setup.challenge,response:{id:credentialId}};
      await assert.rejects(aiOAuthService.issueAuthorizationCode(db,auth,{...args,state:'changed'},env,{verifyOwnerAssertion:async()=>({newCounter:1})}), /challenge/i);
      return aiOAuthService.issueAuthorizationCode(db,auth,args,env,{verifyOwnerAssertion:async()=>({newCounter:1})});
    };
    const redirectUri = 'https://chatgpt.com/connector_platform_oauth_redirect';
    const reg = await aiOAuthService.registerClient(db, {
      client_name: 'Regression Client',
      redirect_uris: [redirectUri]
    }, process.env);

    const verifier = randomBytes(48).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const authCtx = {
      actorType: 'admin',
      token: 'reg-sess-' + randomUUID(),
      actor: { adminId: owner.id, username: owner.username, role: 'superadmin' }
    };

    // 1. Authorization code must be consumed even when code_verifier fails
    const c1 = await issueVerified(db, authCtx, {
      response_type: 'code',
      client_id: reg.client_id,
      redirect_uri: redirectUri,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      resource: `${origin}/api/v1/ai-gateway/mcp`,
      businessUnitId: unit.id,
      scopes: ['crm.records.count'],
      confirm: true
    }, process.env);

    await assert.rejects(
      aiOAuthService.exchangeToken(db, {
        grant_type: 'authorization_code',
        code: c1.code,
        client_id: reg.client_id,
        redirect_uri: redirectUri,
        code_verifier: randomBytes(48).toString('base64url')
      }, process.env),
      (err) => err.oauthError === 'invalid_grant'
    );

    await assert.rejects(
      aiOAuthService.exchangeToken(db, {
        grant_type: 'authorization_code',
        code: c1.code,
        client_id: reg.client_id,
        redirect_uri: redirectUri,
        code_verifier: verifier
      }, process.env),
      (err) => err.oauthError === 'invalid_grant',
      'Authorization code must remain consumed after a failed PKCE code_verifier attempt'
    );

    // 2. Refresh token must reject mismatched RFC 8707 resource
    const c2 = await issueVerified(db, authCtx, {
      response_type: 'code',
      client_id: reg.client_id,
      redirect_uri: redirectUri,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      resource: `${origin}/api/v1/ai-gateway/mcp`,
      businessUnitId: unit.id,
      scopes: ['crm.records.count'],
      confirm: true
    }, process.env);

    const tok = await aiOAuthService.exchangeToken(db, {
      grant_type: 'authorization_code',
      code: c2.code,
      client_id: reg.client_id,
      redirect_uri: redirectUri,
      code_verifier: verifier,
      resource: `${origin}/api/v1/ai-gateway/mcp`
    }, process.env);

    await assert.rejects(
      aiOAuthService.exchangeToken(db, {
        grant_type: 'refresh_token',
        refresh_token: tok.refresh_token,
        client_id: reg.client_id,
        resource: 'https://evil.example/mcp'
      }, process.env),
      (err) => err.oauthError === 'invalid_target' && err.statusCode === 400,
      'Refresh token must reject mismatched RFC 8707 resource with invalid_target'
    );

    console.log('PASS: OAuth PKCE consumption-on-failure & RFC 8707 refresh resource checks');
  } finally {
    for (const k of ENV_KEYS) {
      if (savedEnv[k] === undefined) delete process.env[k];
      else process.env[k] = savedEnv[k];
    }
    try { await client.query('ROLLBACK'); } catch {}
    await client.end().catch(() => {});
  }
})().catch((err) => {
  console.error('FAIL test_ai_oauth_security_regressions:', err);
  process.exitCode = 1;
});
