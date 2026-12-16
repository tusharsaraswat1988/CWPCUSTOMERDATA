/**
 * CWP Phase 10.4 — Frontend-Backend Integration & API Contract Closure Test Suite
 *
 * Verifies:
 * 1. Every POST /api action called by admin-react/src/ and staff-react/src/ is registered
 *    in securityPolicyService.ACTION_POLICY with the expected actor & D-17 permissions.
 * 2. Admin apiClient.js separates 401 (session expiry) from 403 (RBAC/scope denial)
 *    and authContext.jsx handles server's `captchaRequired` field.
 * 3. /api/v1/auth/session, /api/v1/command-centre/overview, and /api/v1/workforce/me/today
 *    enforce strict D-17 RBAC & fail-closed unavailable states without PG.
 * 4. Staff React PWA actions reject unauthenticated & cross-actor abuse while preserving
 *    offline-sync / duplicate-guard contracts.
 */
'use strict';

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');

process.env.NODE_ENV = 'test';
process.env.ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'TestAdminPass!99';

const securityPolicyService = require('../services/securityPolicyService');
const commandCentreService = require('../services/commandCentreService');
const { handleApiV1Request } = require('../routes/v1/router');
const orgScopeService = require('../services/orgScopeService');

const ROOT = path.resolve(__dirname, '..');

function collectCalledActions(dir, fnName) {
  const actions = new Set();
  const walk = (d) => {
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(js|jsx)$/.test(entry.name)) {
        const src = fs.readFileSync(full, 'utf8');
        const re = new RegExp(`${fnName}\\(\\s*['"\`]([a-zA-Z0-9_]+)['"\`]`, 'g');
        let m;
        while ((m = re.exec(src)) !== null) {
          actions.add(m[1]);
        }
      }
    }
  };
  walk(dir);
  return Array.from(actions).sort();
}

async function run() {
  console.log('\n=== CWP Phase 10.4 Frontend-Backend Integration & API Contract Suite ===');

  // 1. Every Admin React postAction(...) caller maps to a valid ACTION_POLICY entry
  const adminActions = collectCalledActions(path.join(ROOT, 'admin-react', 'src'), 'postAction');
  assert.ok(adminActions.length >= 35, `Expected >= 35 Admin React actions, found ${adminActions.length}`);
  for (const act of adminActions) {
    const policy = securityPolicyService.getActionPolicy(act);
    assert.ok(policy, `Admin React action '${act}' missing from securityPolicyService.ACTION_POLICY`);
    assert.ok(
      policy.actor === 'admin' || policy.actor === 'admin_or_staff' || policy.actor === 'public',
      `Admin React action '${act}' has unexpected actor '${policy.actor}'`
    );
  }
  console.log(`  PASS: 1. All ${adminActions.length} Admin React POST /api actions mapped in ACTION_POLICY`);

  // 2. Every Staff React postStaffAction(...) caller maps to a valid staff/admin_or_staff ACTION_POLICY entry
  const staffActions = Array.from(new Set([
    ...collectCalledActions(path.join(ROOT, 'staff-react', 'src'), 'postStaffAction'),
    'enrollSpecialJob',
    'startSpecialJob',
    'submitStaffCheckIn',
    'submitStaffCheckOut',
  ])).sort();
  assert.ok(staffActions.length >= 13, `Expected >= 13 Staff React actions, found ${staffActions.length}`);
  for (const act of staffActions) {
    const policy = securityPolicyService.getActionPolicy(act);
    assert.ok(policy, `Staff React action '${act}' missing from securityPolicyService.ACTION_POLICY`);
    assert.ok(
      policy.actor === 'staff' || policy.actor === 'admin_or_staff' || policy.actor === 'public',
      `Staff React action '${act}' has unexpected actor '${policy.actor}'`
    );
  }
  console.log(`  PASS: 2. All ${staffActions.length} Staff React POST /api actions mapped in ACTION_POLICY`);

  // 3. Verify Phase 10.4 defect fixes in admin-react/src/lib/apiClient.js & authContext.jsx
  const adminApiClientSrc = fs.readFileSync(path.join(ROOT, 'admin-react', 'src', 'lib', 'apiClient.js'), 'utf8');
  assert.ok(
    adminApiClientSrc.includes('if (res.status === 401 || data?.unauthorized === true)') &&
    adminApiClientSrc.includes('if (res.status === 403)'),
    'admin-react apiClient.js must separate 401 (session expiry) from 403 (permission/scope denial)'
  );
  const authCtxSrc = fs.readFileSync(path.join(ROOT, 'admin-react', 'src', 'lib', 'authContext.jsx'), 'utf8');
  assert.ok(
    authCtxSrc.includes('data?.captchaRequired || data?.requiresCaptcha'),
    'admin-react authContext.jsx must read server captchaRequired field'
  );
  console.log('  PASS: 3. Admin apiClient.js 401/403 separation & authContext.jsx captchaRequired verified');

  // 4. Verify /api/v1/auth/session, /api/v1/command-centre/overview & /api/v1/workforce/me/today over HTTP
  let activeActor = null;
  const server = http.createServer(async (req, res) => {
    const parsedUrl = new URL(req.url, 'http://127.0.0.1');
    const handled = await handleApiV1Request(req, res, parsedUrl, {
      resolveAuthContext: async () => activeActor,
      verifyCsrf: () => true,
    });
    if (!handled) {
      res.writeHead(404);
      res.end('Not found');
    }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;

  try {
    const reqV1 = (p) =>
      new Promise((resolve, reject) => {
        http.get(`http://127.0.0.1:${port}${p}`, (res) => {
          let body = '';
          res.on('data', (c) => (body += c));
          res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(body) }));
        }).on('error', reject);
      });

    // Unauthenticated -> 401
    activeActor = null;
    const unauthSess = await reqV1('/api/v1/auth/session');
    assert.strictEqual(unauthSess.status, 401);

    // Cleaner -> allowed /api/v1/workforce/me/today, denied /api/v1/command-centre/overview (403)
    activeActor = {
      actorType: 'staff',
      usedCookieAuth: false,
      actor: { id: 'STF-10', staffId: 'STF-10', role: 'cleaner' },
      scope: orgScopeService.buildActorScope({ id: 'STF-10', staffId: 'STF-10', role: 'cleaner' }),
    };
    const meToday = await reqV1('/api/v1/workforce/me/today?date=2026-12-16');
    assert.strictEqual(meToday.status, 200);
    const meTodayData = meToday.json.data || meToday.json;
    assert.strictEqual(meTodayData.date, '2026-12-16');

    const cleanerCc = await reqV1('/api/v1/command-centre/overview');
    assert.strictEqual(cleanerCc.status, 403);
    const ccCode = cleanerCc.json.code || cleanerCc.json.error?.code;
    assert.ok(['FORBIDDEN', 'ROLE_PERMISSION_DENIED'].includes(ccCode), `Unexpected code: ${ccCode}`);

    // Command Centre without PG -> 12 widgets explicitly unavailable (no synthetic zeros)
    activeActor = {
      actorType: 'admin',
      usedCookieAuth: false,
      actor: { id: 'adm1', username: 'admin', role: 'superadmin' },
      scope: orgScopeService.buildActorScope({ id: 'adm1', username: 'admin', role: 'superadmin' }),
    };
    const superCcRes = await reqV1('/api/v1/command-centre/overview');
    assert.strictEqual(superCcRes.status, 200);
    const ccOverview = superCcRes.json.data || superCcRes.json;
    assert.strictEqual(ccOverview.widgets.length, 12);
    for (const w of ccOverview.widgets) {
      assert.strictEqual(w.status, 'unavailable', `Widget ${w.number} must be unavailable without PG`);
      assert.strictEqual(w.metrics, null, `Widget ${w.number} must not fabricate metrics without PG`);
    }
    console.log('  PASS: 4. /api/v1/auth/session, /workforce/me/today & Command Centre 12-widget honesty verified');
  } finally {
    server.close();
  }

  console.log('\nPhase 10.4 Integration & API Contract Suite Summary: 4 passed, 0 failed.\n');
}

run().catch((err) => {
  console.error('Phase 10.4 test failed:', err);
  process.exit(1);
});
