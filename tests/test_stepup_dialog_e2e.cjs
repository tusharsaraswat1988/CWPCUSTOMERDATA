/**
 * Controlled Chromium E2E Test for Security Center Policy Registry & StepUpDialog.
 * Viewports verified: 320px, 390px, 768px, 1024px, 1280px, 1440px.
 * Uses mocked API responses so zero production/DB mutations occur.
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

const SENSITIVE_ACTIONS = [
  { actionKey: 'reports.bulk_export', title: 'Bulk Report CSV Export', severity: 'high', riskTier: 'R3', singleUse: false, ttlSeconds: 300 },
  { actionKey: 'finance.payment.reverse', title: 'Reverse Recorded Payment', severity: 'critical', riskTier: 'R3', singleUse: true, ttlSeconds: 300 },
  { actionKey: 'security.mfa.modify', title: 'Modify Admin MFA or Password', severity: 'critical', riskTier: 'R4', singleUse: true, ttlSeconds: 300 },
  { actionKey: 'security.emergency_lockdown', title: 'Activate Platform Emergency Lockdown', severity: 'critical', riskTier: 'R4', singleUse: true, ttlSeconds: 300 },
];

function startServer() {
  let regenAttempts = 0;
  let stepUpCalls = 0;

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const p = url.pathname;

    if (p === '/api/v1/auth/session') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        success: true, valid: true, actorType: 'admin', actorId: 'adm-e2e',
        username: 'owner', role: 'superadmin', isSuperadmin: true,
        permissions: ['admin.users.manage', 'security.policy.manage', 'org.read'],
        csrfToken: 'csrf_e2e_123', idleTimeoutSeconds: 900, idleWarningSeconds: 120,
      }));
      return;
    }

    if (p === '/api/v1/auth/admin/security-overview') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        success: true,
        accountSecurity: {
          adminId: 'adm-e2e', username: 'owner', role: 'superadmin',
          mfaEnforcementMode: 'required_superadmin', passkeyCount: 2, hasBackupPasskey: true,
          totpEnrolled: true, recoveryCodesRemaining: 10, strongAuthReady: true,
          idleTimeoutMinutes: 15, maxSessionHours: 12, maxActiveSessions: 3,
          stepUpEnforcement: 'optional', proxyTrustMode: 'railway',
          botProtection: {
            provider: 'turnstile', providerLabel: 'Cloudflare Turnstile',
            mode: 'adaptive', modeLabel: 'Adaptive',
            configurationState: 'configured', configurationLabel: 'Configured',
            status: 'adaptive_enabled', statusLabel: 'Enabled (Adaptive)',
          },
        },
        lockdownStatus: { lockdownActive: false },
        passkeys: [{ id: 'pk-1', credential_name: 'Owner Laptop', is_backup: false, device_type: 'platform', backed_up: true }],
        trustedDevices: [], activeSessions: [], securityEvents: [],
        sensitiveActions: SENSITIVE_ACTIONS,
      }));
      return;
    }

    if (p === '/api/v1/auth/admin/security-events') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, events: [], total: 0, limit: 20, offset: 0 }));
      return;
    }

    if (p === '/api/v1/auth/admin/recovery-codes/regenerate' && req.method === 'POST') {
      regenAttempts++;
      const stepHdr = req.headers['x-step-up-token'];
      if (!stepHdr) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          success: false,
          code: 'STEP_UP_REQUIRED',
          error: 'Additional verification required for: Regenerate Single-Use Recovery Codes.',
          policy: { actionKey: 'security.recovery.regenerate', riskTier: 'R4', ttlSeconds: 300 },
        }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, count: 2, codes: ['AAAA-BBBB-CCCC', 'DDDD-EEEE-FFFF'] }));
      return;
    }

    if (p === '/api/v1/auth/admin/step-up/verify' && req.method === 'POST') {
      stepUpCalls++;
      let raw = '';
      req.on('data', (c) => { raw += c; });
      req.on('end', () => {
        const body = JSON.parse(raw || '{}');
        if (body.totpCode === '654321') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: true, stepUpToken: 'su_e2e_verified_token', verificationMethod: 'totp' }));
          return;
        }
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: false, code: 'TOTP_CODE_INVALID', error: 'Invalid authenticator code.' }));
      });
      return;
    }

    if (p.includes('/stream') || String(req.headers.accept || '').includes('text/event-stream')) {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
      res.write(': ok\n\n');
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

  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port, stats: () => ({ regenAttempts, stepUpCalls }) })));
}

async function run() {
  const { server, port, stats } = await startServer();
  let browser;
  let passed = 0;
  const test = async (name, fn) => { await fn(); passed++; console.log(`  PASS  ${name}`); };

  try {
    browser = await chromium.launch({ headless: true });
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await ctx.newPage();
    const consoleErrors = [];
    page.on('console', (m) => {
      if (m.type() === 'error') {
        const t = m.text();
        if (!t.includes('403') && !t.includes('401') && !t.includes('Failed to load resource')) consoleErrors.push(t);
      }
    });

    await test('Security Center renders Bot Protection (Adaptive) & Sensitive-Action Policy Registry', async () => {
      await page.goto(`http://127.0.0.1:${port}/admin/security`, { waitUntil: 'networkidle' });
      await page.getByText('Enabled (Adaptive)').waitFor();
      await page.getByText('Sensitive-Action Policy Registry').waitFor();
      await page.getByText('finance.payment.reverse').waitFor();
    });

    await test('StepUpDialog opens on STEP_UP_REQUIRED, supports Cancel without mutating, and completes via TOTP fallback', async () => {
      await page.getByRole('button', { name: 'Regenerate Codes' }).click();
      await page.getByText('Regenerate Recovery Codes').waitFor();
      await page.getByText('security.recovery.regenerate').waitFor();
      await page.getByRole('button', { name: 'Cancel' }).click();
      assert.equal(stats().stepUpCalls, 0);

      // Trigger again and complete with TOTP
      await page.getByRole('button', { name: 'Regenerate Codes' }).click();
      const dlg = page.locator('dialog[open]');
      await dlg.waitFor();
      await dlg.getByRole('button', { name: 'Authenticator', exact: true }).click();
      await dlg.locator('input[inputmode="numeric"]').fill('111111');
      await dlg.getByRole('button', { name: 'Verify & Continue' }).click();
      await dlg.getByText('Invalid authenticator code.').waitFor();

      await dlg.locator('input[inputmode="numeric"]').fill('654321');
      await dlg.getByRole('button', { name: 'Verify & Continue' }).click();
      await page.getByText('AAAA-BBBB-CCCC').waitFor();
      assert.equal(stats().stepUpCalls, 2);
      assert.equal(stats().regenAttempts, 3);
    });

    for (const width of [320, 390, 768, 1024, 1280, 1440]) {
      await test(`viewport ${width}px renders Security Center without unintended horizontal overflow`, async () => {
        await page.setViewportSize({ width, height: 800 });
        await page.waitForTimeout(100);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
        assert.equal(overflow, false, `Horizontal overflow detected at ${width}px`);
      });
    }

    await test('zero unexpected console errors across StepUpDialog & 6-viewport sweep', async () => {
      assert.equal(consoleErrors.length, 0, consoleErrors.join('; '));
    });

    console.log(`\nStepUpDialog & Security Center E2E: ${passed} passed, 0 failed\n`);
  } finally {
    if (browser) await browser.close();
    server.close();
  }
}

run().catch((err) => { console.error('E2E FAILED:', err); process.exit(1); });
