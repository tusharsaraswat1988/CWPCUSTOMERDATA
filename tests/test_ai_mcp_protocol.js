'use strict';
const assert = require('node:assert/strict');
const http = require('node:http');
const { createHash } = require('node:crypto');
const { handleMcp } = require('../routes/v1/aiMcpGateway');
const { authenticateMcp } = require('../services/aiMcpAuth');
const { scopesForEnv } = require('../services/aiOAuthDiscovery');

const owner = '80000000-0000-4000-8000-000000000001';
const unit = '80000000-0000-4000-8000-000000000002';
const oldToken = 'A'.repeat(43), currentToken = 'B'.repeat(43), wrongScope = 'C'.repeat(43);
const hash = t => createHash('sha256').update(t).digest('hex');
const env = {
  AI_READ_GATEWAY_ENABLED: 'true', AI_OAUTH_ENABLED: 'true',
  AI_OWNER_ORIGIN: 'https://example.test', AI_OAUTH_ISSUER: 'https://example.test',
  AI_CONNECTION_OWNER_ID: owner, AI_CONNECTION_UNIT_ID: unit
};
let broken = false;
let rotate = false;
let calls = 0;
const db = { query: async (sql, args) => {
  if (broken) throw Error('synthetic database unavailable');
  assert.equal(args[1], owner);
  assert.equal(args[2], unit);
  for (const requirement of [
    /t\.expires_at > clock_timestamp\(\)/, /t\.revoked_at IS NULL/,
    /p\.locked = FALSE/, /g\.security_epoch = t\.security_epoch/,
    /g\.owner_id = t\.owner_id/, /g\.business_unit_id = t\.business_unit_id/,
    /oc\.revoked_at IS NULL/, /t\.owner_id = \$2/, /t\.business_unit_id = \$3/
  ]) assert.match(sql, requirement);
  if (![hash(oldToken), hash(currentToken), hash(wrongScope)].includes(args[0]) ||
      (rotate && args[0] === hash(oldToken))) return { rows: [] };
  return { rows: [{ owner_id: owner, business_unit_id: unit, auth_mode: 'oauth_access',
    agent_scopes: ['crm.records.count', 'crm.customers.search'],
    grant_scopes: args[0] === hash(wrongScope) ? ['ops.staff.count'] : ['crm.records.count'],
    unit_name: 'QA business unit' }] };
} };
const run = async () => { calls++; return { recordCount: 7 }; };

(async () => {
  const server = http.createServer((req, res) => handleMcp(req, res, db, env, run));
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const url = 'http://127.0.0.1:' + server.address().port + '/mcp';
    async function rpc(method, params, options = {}) {
      const headers = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
        Authorization: 'Bearer ' + (options.token || currentToken), ...options.headers };
      if (options.noAuth) delete headers.Authorization;
      const verb = options.verb || 'POST';
      const request = { jsonrpc: '2.0', id: 1, method, params };
      if (options.notification) delete request.id;
      const response = await fetch(url, { method: verb, headers,
        ...(verb === 'POST' ? { body: options.body ?? JSON.stringify(request) } : {}) });
      const raw = await response.text();
      return { status: response.status, headers: response.headers, body: raw ? JSON.parse(raw) : null };
    }
    const missing = await rpc('initialize', { protocolVersion: '2025-11-25' }, { noAuth: true });
    assert.equal(missing.status, 401);
    assert.match(missing.headers.get('www-authenticate'), /resource_metadata=/);
    assert.ok(missing.headers.get('x-cwp-mcp-request-id'));
    for (const method of ['initialize', 'tools/list', 'ping']) {
      const res = await rpc(method, { protocolVersion: '2025-11-25' }, { token: 'Z'.repeat(43) });
      assert.equal(res.status, 401);
      assert.match(res.headers.get('www-authenticate'), /invalid_token/);
    }
    console.log('PASS authenticated discovery: missing, forged and invalid tokens receive OAuth challenges');

    for (const version of ['2025-03-26', '2025-06-18', '2025-11-25']) {
      const res = await rpc('initialize', { protocolVersion: version });
      assert.equal(res.body.result.protocolVersion, version);
    }
    assert.equal((await rpc('initialize', { protocolVersion: 'future' })).body.result.protocolVersion, '2025-11-25');
    assert.equal((await rpc('tools/list', {}, { headers: { 'MCP-Protocol-Version': 'invalid' } })).status, 400);
    assert.equal((await rpc('notifications/initialized', {}, { notification: true })).status, 202);
    assert.equal((await rpc('notifications/initialized', {}, { notification: true })).body, null);
    assert.equal((await rpc('ping', {}, { verb: 'GET' })).status, 405);
    assert.equal((await rpc('ping', {}, { verb: 'DELETE' })).status, 405);
    assert.equal((await rpc('ping', {}, { headers: { Accept: 'text/event-stream' } })).status, 406);
    assert.equal((await rpc('ping', {}, { headers: { 'Content-Type': 'text/plain' } })).status, 415);
    assert.equal((await rpc('ping', {}, { body: '[' })).status, 400);
    assert.equal((await rpc('ping', {}, { body: '[]' })).body.error.code, -32600);
    assert.equal((await rpc('ping', {}, { headers: { Origin: 'https://example.test.evil.test' } })).status, 403);
    assert.equal((await rpc('ping', {}, { headers: { Origin: 'https://example.test' } })).status, 200);
    const preflight = await rpc('ping', {}, { verb: 'OPTIONS', noAuth: true, headers: { Origin: 'https://example.test' } });
    assert.equal(preflight.status, 204);
    assert.match(preflight.headers.get('access-control-allow-headers'), /MCP-Protocol-Version/);
    assert.match(preflight.headers.get('access-control-expose-headers'), /WWW-Authenticate/);
    assert.equal(preflight.headers.get('access-control-allow-credentials'), null);
    assert.equal((await rpc('ping', {}, { verb: 'OPTIONS', noAuth: true, headers: { Origin: 'https://evil.test' } })).status, 403);
    console.log('PASS real HTTP transport: version negotiation, notifications, unsupported media, malformed JSON, exact origin policy');

    const list = (await rpc('tools/list', {})).body.result.tools;
    assert.equal(list.length, 9);
    for (const tool of list) {
      assert.equal(tool.inputSchema.type, 'object');
      assert.deepEqual(tool.securitySchemes, tool._meta.securitySchemes);
      for (const scope of tool.securitySchemes[0].scopes) assert.ok(scopesForEnv(env).includes(scope));
    }
    assert.equal(list.some(t => t.name === 'customer_search'), false);
    assert.ok(list.find(t => t.name === 'cwp_connected_profile')._meta['openai/profile']);
    const profile = (await rpc('tools/call', { name: 'cwp_connected_profile', arguments: {} }, { token: oldToken })).body.result;
    assert.deepEqual(JSON.parse(profile.content[0].text), profile.structuredContent);
    assert.ok(profile.structuredContent.id.startsWith('cwp_'));
    assert.ok(!JSON.stringify(profile).includes(owner));
    assert.ok(!JSON.stringify(profile).includes(unit));
    rotate = true;
    assert.equal((await rpc('tools/list', {}, { token: oldToken })).status, 401);
    const newProfile = (await rpc('tools/call', { name: 'cwp_connected_profile' })).body.result.structuredContent;
    assert.deepEqual(newProfile, profile.structuredContent);
    assert.equal((await rpc('tools/call', { name: 'cwp_connected_profile', arguments: { ownerId: owner } })).body.error.code, -32602);
    console.log('PASS tool schema, declared OAuth scopes, stable authenticated profile across token rotation');

    const denied = await rpc('tools/call', { name: 'customer_record_count', arguments: {} }, { token: wrongScope });
    assert.equal(denied.status, 403);
    assert.match(denied.headers.get('www-authenticate'), /insufficient_scope/);
    assert.match(denied.headers.get('www-authenticate'), /scope="crm.records.count"/);
    assert.equal(calls, 0);
    assert.equal((await rpc('tools/call', { name: 'customer_record_count', arguments: {} })).body.result.isError, false);
    assert.equal(calls, 1);
    assert.deepEqual((await authenticateMcp(db, currentToken, env)).scopes, ['crm.records.count']);
    broken = true;
    const failure = await rpc('tools/list', {});
    assert.equal(failure.status, 503);
    assert.equal(failure.headers.get('www-authenticate'), null);
    console.log('PASS scope intersection, domain dispatch only after authorization, dependency outage not misclassified as authentication');
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
})().catch(err => { console.error(err); process.exitCode = 1; });
