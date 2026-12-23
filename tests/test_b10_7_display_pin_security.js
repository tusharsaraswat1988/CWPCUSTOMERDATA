'use strict';

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');

process.env.NODE_ENV = 'test';
process.env.ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'TestAdminPass!99';

const { handleApiV1Request } = require('../routes/v1/router');
const ROOT = path.resolve(__dirname, '..');

function walkFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(full));
    else if (/\.(js|jsx)$/.test(entry.name)) out.push(full);
  }
  return out;
}

async function callJson(server, method, urlPath, body = null) {
  const addr = server.address();
  const res = await fetch(`http://127.0.0.1:${addr.port}${urlPath}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, text, json: JSON.parse(text) };
}

async function run() {
  console.log('\n=== CWP WS-B10.7 display_pin & PIN Serialization Security Suite ===');

  // 1. Frontend bundles must never reference display_pin, displayPin, pin_hash, or pinHash
  for (const dir of ['admin-react/src', 'staff-react/src']) {
    for (const file of walkFiles(path.join(ROOT, dir))) {
      const src = fs.readFileSync(file, 'utf8');
      assert.ok(
        !/\b(display_pin|displayPin|pin_hash|pinHash)\b/.test(src),
        `Frontend file ${path.relative(ROOT, file)} must not reference display_pin/pin_hash`
      );
    }
  }
  console.log('  PASS: 1. Zero display_pin/displayPin/pin_hash/pinHash references in admin-react/src and staff-react/src');

  // 2. staffAuthRepo.setPin must always clear display_pin = NULL
  const staffAuthRepoSrc = fs.readFileSync(path.join(ROOT, 'db', 'repositories', 'staffAuthRepo.js'), 'utf8');
  assert.ok(/display_pin\s*=\s*NULL/i.test(staffAuthRepoSrc), 'staffAuthRepo.setPin must clear display_pin = NULL');
  console.log('  PASS: 2. staffAuthRepo.setPin clears display_pin = NULL on insert/update');

  // 3. HTTP RBAC, Cross-BU isolation & Response Serialization checks
  let activeActor = null;
  const fakeDb = {
    isConfigured: () => true,
    query: async (sql) => {
      if (/FROM public\.staff WHERE id::text/i.test(sql)) {
        return { rows: [{ business_unit_id: 'bu-1', city_id: 'city-1' }] };
      }
      return { rows: [] };
    },
  };
  const fakeAuthService = {
    resetStaffPin: async () => ({ success: true, message: 'PIN reset successfully.' }),
  };

  const server = http.createServer(async (req, res) => {
    const parsedUrl = new URL(req.url, 'http://127.0.0.1');
    const handled = await handleApiV1Request(req, res, parsedUrl, {
      resolveAuthContext: async () => activeActor,
      verifyCsrf: () => true,
      deps: { db: fakeDb, authService: fakeAuthService },
    });
    if (!handled && !res.headersSent) {
      res.writeHead(404);
      res.end('{}');
    }
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    // 3a. Unauthenticated reset-pin rejected (401)
    activeActor = null;
    const unauth = await callJson(server, 'POST', '/api/v1/workforce/staff/TST-CLN-01/reset-pin', { newPin: '482915' });
    assert.strictEqual(unauth.status, 401, 'Unauthenticated reset-pin must return 401');

    // 3b. Cleaner role rejected (403)
    activeActor = {
      actorType: 'staff',
      usedCookieAuth: false,
      actor: { id: 'stf-1', staffId: 'TST-CLN-01', role: 'cleaner' },
    };
    const cleanerDeny = await callJson(server, 'POST', '/api/v1/workforce/staff/TST-CLN-01/reset-pin', { newPin: '482915' });
    assert.strictEqual(cleanerDeny.status, 403, 'Cleaner must receive 403 on reset-pin');

    // 3c. Cross-BU admin rejected (403)
    activeActor = {
      actorType: 'admin',
      usedCookieAuth: false,
      actor: { id: 'adm-2', username: 'bu2_admin', role: 'bu_admin', businessUnitId: 'bu-2', cityId: 'city-1' },
    };
    const crossBuDeny = await callJson(server, 'POST', '/api/v1/workforce/staff/TST-CLN-01/reset-pin', { newPin: '482915' });
    assert.strictEqual(crossBuDeny.status, 403, 'Cross-BU admin must receive 403 on reset-pin');

    // 3d. Authorized superadmin succeeds and response never serializes any PIN or display_pin
    activeActor = {
      actorType: 'admin',
      usedCookieAuth: false,
      actor: { id: 'sup-1', username: 'superadmin', role: 'superadmin' },
    };
    const okRes = await callJson(server, 'POST', '/api/v1/workforce/staff/TST-CLN-01/reset-pin', { newPin: '482915' });
    assert.strictEqual(okRes.status, 200, 'Authorized superadmin reset-pin must succeed');
    assert.ok(!/482915|display_pin|displayPin|pin_hash|pinHash/.test(okRes.text), 'reset-pin response must never leak PIN or hash');

    console.log('  PASS: 3. Unauthenticated (401), cleaner (403), cross-BU (403), and zero-PIN serialization verified');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }

  console.log('\nWS-B10.7 display_pin Security Suite Summary: 3 passed, 0 failed.\n');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
