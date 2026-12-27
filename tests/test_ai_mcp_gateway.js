'use strict';
const assert = require('node:assert/strict');
const { handleMcp } = require('../routes/v1/aiMcpGateway');
const env = { AI_READ_GATEWAY_ENABLED: 'true' };
const principal = { scopes: ['crm.records.count'], profile: { id: 'cwp_test_profile' } };
async function call(method, params = {}, opts = {}) {
  const req = { method: 'POST', headers: { authorization: 'Bearer ' + 'A'.repeat(43) },
    body: { jsonrpc: '2.0', id: 1, method, params }, ...opts };
  const res = { setHeader() {}, writeHead(s) { this.status = s; }, end(b) { this.body = b && JSON.parse(b); } };
  await handleMcp(req, res, {}, env, async (db, args) => {
    assert.equal(args.capability, 'crm.records.count'); return { recordCount: 12 };
  }, undefined, undefined, async () => principal);
  return res;
}
(async () => {
  assert.equal((await call('initialize', { protocolVersion: '2025-06-18' })).body.result.protocolVersion, '2025-06-18');
  const tools = (await call('tools/list')).body.result.tools;
  assert.ok(tools.find(t => t.name === 'customer_record_count'));
  assert.equal(tools.length, 9);
  assert.equal((await call('tools/call', { name: 'customer_record_count', arguments: {} })).body.result.isError, false);
  assert.equal((await call('tools/call', { name: 'sql' })).body.error.code, -32602);
  assert.equal((await call('tools/list', {}, { headers: {} })).status, 401);
  console.log('PASS MCP initialize, discovery, typed call, unknown tool and missing bearer');
})().catch(e => { console.error(e); process.exitCode = 1; });
