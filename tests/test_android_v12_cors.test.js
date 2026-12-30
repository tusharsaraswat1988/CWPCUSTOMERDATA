'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const securityPolicyService = require('../services/securityPolicyService');

function makeRes() {
  const headers = {};
  return {
    headers,
    setHeader(k, v) { headers[k] = v; },
  };
}

test('v1.2 CORS allows exact Capacitor origins with X-CWP-Platform header', () => {
  for (const origin of ['https://staff.local.cwpdetailers.in', 'https://staff-dev.local.cwpdetailers.in']) {
    const res = makeRes();
    const out = securityPolicyService.applyCorsHeaders({ headers: { origin } }, res);
    assert.equal(out.allowed, true, `Expected ${origin} to be allowed`);
    assert.equal(res.headers['Access-Control-Allow-Origin'], origin);
    assert.equal(res.headers['Access-Control-Allow-Credentials'], 'true');
    assert.match(res.headers['Access-Control-Allow-Headers'], /X-CWP-Platform/);
  }
});

test('v1.2 CORS rejects unauthorized origins without wildcard', () => {
  const res = makeRes();
  const out = securityPolicyService.applyCorsHeaders({ headers: { origin: 'https://evil.example.com' } }, res);
  assert.equal(out.allowed, false);
  assert.equal(res.headers['Access-Control-Allow-Origin'], undefined);
});
