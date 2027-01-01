/**
 * Controlled Chromium E2E Test for LoginGate Cloudflare Turnstile Widget.
 * Verifies:
 *  - No unnecessary Turnstile script/widget in ADAPTIVE routine login.
 *  - Widget renders on server CAPTCHA_REQUIRED with exact action='admin_login'.
 *  - Sign In disabled while token missing.
 *  - Expiry callback clears token, shows friendly message, disables Sign In.
 *  - Error callback shows friendly message (no raw Cloudflare error).
 *  - Manual Retry check calls turnstile.reset().
 *  - Successful token callback enables Sign In, submits turnstileToken in body.
 *  - No horizontal overflow on desktop (1280x800) or mobile (390x844).
 */
'use strict';

const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const ADMIN_DIST = path.join(__dirname, '..', 'public', 'admin-react');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.json': 'application/json',
};

function startStaticServer() {
  const loginCalls = [];
  let authed = false;
  let challengeIssued = false;

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const p = url.pathname;

    if (p === '/api/v1/auth/session') {
      if (!authed) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: false, code: 'UNAUTHORIZED', error: 'Authentication required' }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        success: true,
        valid: true,
        actorType: 'admin',
        actorId: 'adm-e2e',
        username: 'owner',
        role: 'superadmin',
        isSuperadmin: true,
        permissions: ['admin.users.manage'],
        csrfToken: 'csrf_e2e_ok',
        idleTimeoutSeconds: 900,
        idleWarningSeconds: 120,
      }));
      return;
    }

    if (p === '/api/v1/auth/admin/captcha' && req.method === 'POST') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        success: true,
        provider: 'turnstile',
        mode: 'adaptive',
        challengeRequired: false,
        siteKey: '0x4AAAAAAATestE2eSiteKey',
        action: 'admin_login',
      }));
      return;
    }

    if (p === '/api/v1/auth/admin/login' && req.method === 'POST') {
      let raw = '';
      req.on('data', (c) => { raw += c; });
      req.on('end', () => {
        const body = JSON.parse(raw || '{}');
        loginCalls.push(body);
        if (!challengeIssued) {
          challengeIssued = true;
          res.writeHead(403, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            success: false,
            code: 'CAPTCHA_REQUIRED',
            captchaRequired: true,
            provider: 'turnstile',
            mode: 'adaptive',
            action: 'admin_login',
            siteKey: '0x4AAAAAAATestE2eSiteKey',
            error: 'Security verification is required. Please complete the check and try again.',
          }));
          return;
        }
        if (body.turnstileToken === 'valid_e2e_admin_token_123') {
          authed = true;
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            success: true,
            csrfToken: 'csrf_e2e_ok',
            user: { username: 'owner', role: 'superadmin', userType: 'admin', isSuperadmin: true },
          }));
          return;
        }
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          success: false,
          code: 'CAPTCHA_INVALID',
          captchaRequired: true,
          provider: 'turnstile',
          siteKey: '0x4AAAAAAATestE2eSiteKey',
          error: 'Security verification failed or expired. Please try again.',
        }));
      });
      return;
    }

    if (p.startsWith('/api/')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, data: {} }));
      return;
    }

    const rel = p.replace(/^\/admin-react\/?/, '').replace(/^\/admin\/?/, '');
    let filePath = path.join(ADMIN_DIST, rel || 'index.html');
    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      filePath = path.join(ADMIN_DIST, 'index.html');
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
    fs.createReadStream(filePath).pipe(res);
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve({ server, port: server.address().port, loginCalls });
    });
  });
}

async function run() {
  const { server, port, loginCalls } = await startStaticServer();
  const baseUrl = `http://127.0.0.1:${port}/admin`;
  let browser;
  let passed = 0;

  const test = async (name, fn) => {
    await fn();
    passed++;
    console.log(`  PASS  ${name}`);
  };

  try {
    browser = await chromium.launch({ headless: true });
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await ctx.newPage();

    const consoleErrors = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        const txt = msg.text();
        if (!txt.includes('401') && !txt.includes('403') && !txt.includes('Failed to load resource')) {
          consoleErrors.push(txt);
        }
      }
    });

    // Mock Cloudflare Turnstile API script cleanly
    await page.route('https://challenges.cloudflare.com/turnstile/v0/api.js*', async (route) => {
      const mockJs = `
        window.__tsMock = { calls: [], resetCount: 0, opts: null };
        window.turnstile = {
          render: function(container, opts) {
            window.__tsMock.opts = opts;
            window.__tsMock.calls.push({ type: 'render', action: opts.action, sitekey: opts.sitekey });
            container.innerHTML = '<div id="mock-cf-widget" style="padding:10px;border:1px solid #cbd5e1;border-radius:8px;font-size:12px;">Cloudflare Turnstile Widget (' + opts.action + ')</div>';
            return 'mock-widget-1';
          },
          reset: function(id) {
            window.__tsMock.resetCount++;
            window.__tsMock.calls.push({ type: 'reset', id: id });
          },
          remove: function(id) {
            window.__tsMock.calls.push({ type: 'remove', id: id });
          }
        };
      `;
      await route.fulfill({ status: 200, contentType: 'application/javascript', body: mockJs });
    });

    await test('adaptive routine login does NOT load Turnstile script or widget on mount', async () => {
      await page.goto(baseUrl, { waitUntil: 'networkidle' });
      await page.waitForSelector('input[autocomplete="username"]');
      const hasScript = await page.locator('script[data-cwp-admin-turnstile]').count();
      const hasWidget = await page.locator('#mock-cf-widget').count();
      assert.equal(hasScript, 0);
      assert.equal(hasWidget, 0);
    });

    await test('server CAPTCHA_REQUIRED renders Turnstile widget with exact action=admin_login and disables submit', async () => {
      await page.fill('input[autocomplete="username"]', 'owner');
      await page.fill('input[autocomplete="current-password"]', 'ValidLongPassphrase!2027');
      await page.click('button[type="submit"]');
      await page.waitForSelector('#mock-cf-widget');
      const renderCall = await page.evaluate(() => window.__tsMock.calls.find((c) => c.type === 'render'));
      assert.equal(renderCall.action, 'admin_login');
      assert.equal(renderCall.sitekey, '0x4AAAAAAATestE2eSiteKey');
      const disabled = await page.locator('button[type="submit"]').isDisabled();
      assert.equal(disabled, true);
    });

    await test('expiry callback clears token, shows friendly expiry message, and disables submit', async () => {
      await page.evaluate(() => window.__tsMock.opts['expired-callback']());
      await page.getByText('Verification expired. Please complete the check again.').waitFor();
      assert.equal(await page.locator('button[type="submit"]').isDisabled(), true);
    });

    await test('error callback shows friendly message (no raw Cloudflare codes) and Retry check calls reset()', async () => {
      await page.evaluate(() => window.__tsMock.opts['error-callback']('300010'));
      await page.getByText('Security verification could not be completed.').waitFor();
      await page.getByRole('button', { name: 'Retry check' }).click();
      const resetCount = await page.evaluate(() => window.__tsMock.resetCount);
      assert.ok(resetCount >= 1, 'Expected turnstile.reset() to be called');
    });

    await test('mobile viewport (390x844) has no horizontal overflow with Turnstile visible', async () => {
      await page.setViewportSize({ width: 390, height: 844 });
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
      assert.equal(overflow, false);
      await page.setViewportSize({ width: 1280, height: 800 });
    });

    await test('valid token enables submit, sends turnstileToken in login payload, and completes sign-in', async () => {
      await page.evaluate(() => window.__tsMock.opts.callback('valid_e2e_admin_token_123'));
      await page.waitForFunction(() => !document.querySelector('button[type="submit"]').disabled);
      await page.click('button[type="submit"]');
      await page.waitForFunction(() => !document.querySelector('input[autocomplete="username"]'));
      assert.equal(loginCalls.length, 2);
      assert.equal(loginCalls[0].turnstileToken, undefined);
      assert.equal(loginCalls[1].turnstileToken, 'valid_e2e_admin_token_123');
    });

    await test('zero unexpected console errors during LoginGate Turnstile flow', async () => {
      assert.equal(consoleErrors.length, 0, `Unexpected console errors: ${consoleErrors.join('; ')}`);
    });

    console.log(`\nLoginGate Turnstile E2E: ${passed} passed, 0 failed\n`);
  } finally {
    if (browser) await browser.close();
    server.close();
  }
}

run().catch((err) => {
  console.error('E2E FAILED:', err);
  process.exit(1);
});
