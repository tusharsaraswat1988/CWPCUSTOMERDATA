'use strict';

/**
 * Playwright Chromium Multi-Viewport Interaction Verification for Owner Approval Devices UI.
 * Tests 320px, 360px, 390px, 768px, and 1280px with zero horizontal overflow,
 * plus state semantics (Expired/Repair, Registered-Untested, Test-Pending, Ready, Blocked).
 */

const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const ADMIN_DIST = path.resolve(__dirname, '../public/admin-react');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.json': 'application/json',
};

function startStaticServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const urlPath = (req.url || '/').split('?')[0];
      if (urlPath === '/admin/manifest.json') {
        res.writeHead(200, { 'Content-Type': 'application/manifest+json' });
        return res.end(fs.readFileSync(path.resolve(__dirname, '../admin-manifest.json')));
      }
      if (urlPath === '/admin-sw.js' || urlPath === '/admin/sw.js') {
        res.writeHead(200, { 'Content-Type': 'application/javascript', 'Service-Worker-Allowed': '/admin' });
        return res.end(fs.readFileSync(path.resolve(__dirname, '../admin-sw.js')));
      }
      if (urlPath.startsWith('/admin-react/')) {
        const rel = urlPath.slice('/admin-react/'.length);
        const filePath = path.join(ADMIN_DIST, rel);
        if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
          const ext = path.extname(filePath);
          res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
          return res.end(fs.readFileSync(filePath));
        }
      }
      if (urlPath.startsWith('/admin')) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end(fs.readFileSync(path.join(ADMIN_DIST, 'index.html')));
      }
      res.writeHead(204);
      return res.end();
    });
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

(async () => {
  const { server, baseUrl } = await startStaticServer();
  const browser = await chromium.launch();
  const now = new Date().toISOString();

  const mockDevices = [
    {
      id: '11111111-1111-4111-8111-111111111111',
      device_label: 'Owner Android (Expired)',
      endpoint_host: 'fcm.googleapis.com',
      browser_platform: 'Chrome on Android',
      verification_method: 'passkey',
      registration_verified: true,
      vapid_key_fingerprint: 'abcdef0123456789',
      registered_at: now,
      last_success_at: null,
      last_error: 'HTTP 410 Gone: Push subscription expired or unregistered by browser/provider.',
      last_error_code: 'subscription_expired',
      last_http_status: 410,
      last_test_id: null,
      last_test_at: null,
      last_test_status: null,
      revoked_at: now,
      revoked_reason: 'push_subscription_gone',
      derived_status: 'subscription_expired',
      status_label: 'Subscription Expired',
      status_tone: 'danger',
      recovery_action: 'repair',
      failure_summary: 'Your identity was verified, but the push provider rejected this notification subscription (HTTP 404/410).',
    },
    {
      id: '22222222-2222-4222-8222-222222222222',
      device_label: 'Owner Pixel (Untested)',
      endpoint_host: 'fcm.googleapis.com',
      browser_platform: 'Chrome on Android',
      verification_method: 'passkey',
      registration_verified: true,
      vapid_key_fingerprint: 'abcdef0123456789',
      registered_at: now,
      last_success_at: null,
      last_error: null,
      last_test_id: null,
      last_test_at: null,
      last_test_status: null,
      revoked_at: null,
      revoked_reason: null,
      derived_status: 'registered_untested',
      status_label: 'Registered — Delivery Not Tested',
      status_tone: 'info',
      recovery_action: 'test',
    },
    {
      id: '33333333-3333-4333-8333-333333333333',
      device_label: 'Owner Fold (Pending Test)',
      endpoint_host: 'fcm.googleapis.com',
      browser_platform: 'Chrome on Android',
      verification_method: 'passkey',
      registration_verified: true,
      vapid_key_fingerprint: 'abcdef0123456789',
      registered_at: now,
      last_success_at: null,
      last_error: null,
      last_test_id: '44444444-4444-4444-8444-444444444444',
      last_test_at: now,
      last_test_status: 'provider_accepted',
      revoked_at: null,
      revoked_reason: null,
      derived_status: 'test_pending',
      status_label: 'Notification Test Pending',
      status_tone: 'warning',
      recovery_action: 'await_test',
    },
  ];

  let testClicked = false;
  let ackClicked = false;

  try {
    const viewports = [
      { name: '320px', width: 320, height: 640 },
      { name: '360px', width: 360, height: 740 },
      { name: '390px', width: 390, height: 844 },
      { name: '768px', width: 768, height: 1024 },
      { name: 'desktop', width: 1280, height: 800 },
    ];

    for (const vp of viewports) {
      const context = await browser.newContext({ viewport: { width: vp.width, height: vp.height } });
      await context.addInitScript(() => {
        Object.defineProperty(window, 'Notification', {
          configurable: true,
          value: {
            permission: 'granted',
            requestPermission: async () => 'granted',
          },
        });
      });
      const page = await context.newPage();
      const consoleErrors = [];
      page.on('pageerror', (e) => consoleErrors.push(e.message));

      await page.route('**/api/**', async (route) => {
        const url = new URL(route.request().url());
        const p = url.pathname;
        const respond = (data) =>
          route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ success: true, data }),
          });

        if (p === '/api/v1/auth/session') {
          return respond({
            valid: true,
            actorType: 'admin',
            username: 'owner',
            role: 'superadmin',
            isSuperadmin: true,
            permissions: ['admin.users.manage', 'org.read', 'ai.manage'],
            csrfToken: 'csrf-test',
          });
        }
        if (p === '/api/v1/ai/devices') {
          return respond({
            enabled: true,
            vapid: { configured: true, publicKeyFingerprint: 'abcdef0123456789', source: 'db', subjectConfigured: true, subjectValid: true },
            devices: mockDevices,
          });
        }
        if (p === '/api/v1/ai/devices/vapid-config') {
          return respond({ configured: true, publicKey: 'BTestKey', publicKeyFingerprint: 'abcdef0123456789', source: 'db' });
        }
        if (p === '/api/v1/ai/devices/22222222-2222-4222-8222-222222222222/test') {
          testClicked = true;
          return respond({
            test: { id: '55555555-5555-4555-8555-555555555555', status: 'provider_accepted', device_label: 'Owner Pixel (Untested)' },
          });
        }
        if (p === '/api/v1/ai/devices/tests/44444444-4444-4444-8444-444444444444/ack') {
          ackClicked = true;
          mockDevices[2].last_test_status = 'acknowledged';
          mockDevices[2].derived_status = 'ready';
          mockDevices[2].status_label = 'Ready';
          mockDevices[2].status_tone = 'success';
          return respond({ acknowledged: true });
        }
        if (p === '/api/v1/ai/security') return respond({ locked: false, executionEnabled: true });
        if (p === '/api/v1/ai/readiness') return respond({ locked: false, activePasskeys: 1 });
        if (p === '/api/v1/ai/security/credentials') return respond({ credentials: [{ reference: 'c1', status: 'active', registeredAt: now }] });
        if (p === '/api/v1/ai/security/history') return respond({ events: [] });
        if (p === '/api/v1/ai/security/command-centre') return respond({ activeApprovalDevices: 2, pendingApprovals: 0, pendingBatches: 0, agents: [] });
        if (p === '/api/v1/ai/trusted-session') return respond({ enabled: false, activeSession: null, recentUsage: [] });
        if (p === '/api/v1/ai/overview') return respond({ operationCounts: [], requirementCounts: [] });
        if (p === '/api/v1/notifications') return respond({ notifications: [], unreadCount: 0 });
        return respond({});
      });

      await page.goto(`${baseUrl}/admin/ai-intelligence?tab=security`, { waitUntil: 'networkidle' });
      await page.getByText('Owner Approval Devices (Private Push)').waitFor({ timeout: 10000 });
      await page.getByText('Subscription Expired', { exact: true }).waitFor({ timeout: 5000 });
      await page.getByText('Registered — Delivery Not Tested', { exact: true }).waitFor({ timeout: 5000 });
      await page.getByRole('button', { name: 'Repair Device' }).waitFor({ timeout: 5000 });
      await page.getByText('Notification subscription expired', { exact: true }).waitFor({ timeout: 5000 });

      const overflow = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      assert.ok(
        overflow.scrollWidth <= overflow.clientWidth + 1,
        `${vp.name} horizontal overflow: scrollWidth=${overflow.scrollWidth} > clientWidth=${overflow.clientWidth}`
      );
      assert.equal(consoleErrors.length, 0, `${vp.name} page errors: ${consoleErrors.join('; ')}`);

      if (vp.name === '390px') {
        // Interact with Send Test Notification and Confirm Received on mobile
        await page.getByRole('button', { name: 'Send Test Notification' }).first().click();
        await page.waitForTimeout(300);
        await page.getByRole('button', { name: 'Confirm Received' }).first().click();
        await page.waitForTimeout(400);
        await page.getByText('Ready', { exact: true }).first().waitFor({ timeout: 5000 });
      }

      console.log(`PASS viewport ${vp.name} (scrollWidth=${overflow.scrollWidth}/${overflow.clientWidth}, errors=0)`);
      await context.close();
    }

    assert.equal(testClicked, true, 'Send Test Notification action must call /test');
    assert.equal(ackClicked, true, 'Confirm Received action must call /ack');

    // Verify blocked permission guidance at 360px
    const blockedCtx = await browser.newContext({ viewport: { width: 360, height: 740 } });
    await blockedCtx.addInitScript(() => {
      Object.defineProperty(window, 'Notification', {
        configurable: true,
        value: { permission: 'denied', requestPermission: async () => 'denied' },
      });
    });
    const bPage = await blockedCtx.newPage();
    await bPage.route('**/api/**', async (route) => {
      const p = new URL(route.request().url()).pathname;
      const respond = (data) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data }) });
      if (p === '/api/v1/auth/session') return respond({ valid: true, actorType: 'admin', username: 'owner', role: 'superadmin', isSuperadmin: true, permissions: ['admin.users.manage', 'org.read', 'ai.manage'], csrfToken: 'c' });
      if (p === '/api/v1/ai/devices') return respond({ enabled: true, vapid: { configured: true, publicKeyFingerprint: 'abcdef0123456789', source: 'db' }, devices: mockDevices });
      if (p === '/api/v1/ai/security') return respond({ locked: false });
      if (p === '/api/v1/ai/readiness') return respond({ locked: false, activePasskeys: 1 });
      if (p === '/api/v1/ai/security/credentials') return respond({ credentials: [] });
      if (p === '/api/v1/ai/security/history') return respond({ events: [] });
      if (p === '/api/v1/ai/security/command-centre') return respond({ activeApprovalDevices: 2, pendingApprovals: 0, pendingBatches: 0, agents: [] });
      if (p === '/api/v1/ai/trusted-session') return respond({ enabled: false, activeSession: null, recentUsage: [] });
      if (p === '/api/v1/ai/overview') return respond({ operationCounts: [], requirementCounts: [] });
      return respond({});
    });
    await bPage.goto(`${baseUrl}/admin/ai-intelligence?tab=security`, { waitUntil: 'networkidle' });
    await bPage.getByText('Notifications Blocked in This Browser').waitFor({ timeout: 10000 });
    await bPage.getByText('Notifications Blocked').first().waitFor({ timeout: 5000 });
    console.log('PASS blocked notification permission guidance & status verified at 360px');
    await blockedCtx.close();

    console.log('\nALL PLAYWRIGHT MULTI-VIEWPORT OWNER DEVICES UI TESTS PASSED');
  } finally {
    await browser.close();
    server.close();
  }
})().catch((err) => {
  console.error('UI TEST FAILED:', err);
  process.exitCode = 1;
});
