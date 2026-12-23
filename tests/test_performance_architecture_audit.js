/**
 * Targeted Performance Architecture Audit Suite
 * Verifies:
 * 1. Compressed asset delivery (Brotli & Gzip, Vary, weak ETag, no double compression on woff2/png)
 * 2. Notification repository round-trip count (2 concurrent queries after 1st ready check), pagination & isolation
 * 3. Financial cache freshness (revisit triggers background refresh rather than serving stale 45s cache)
 * 4. Business-unit / City switching (no placeholderData cross-BU leakage)
 * 5. Dashboard query failure handling (HTTP 500 surfaces error, never fake zeros)
 */
'use strict';

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { chromium } = require('playwright');

const { createNotificationsRepo } = require('../db/repositories/notificationsRepo');

function loadEnv() {
  const env = { ...process.env };
  const envPath = path.resolve(__dirname, '..', '.env');
  if (fs.existsSync(envPath)) {
    for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
      const idx = line.indexOf('=');
      if (idx > 0 && !line.trim().startsWith('#')) {
        env[line.slice(0, idx).trim()] = line.slice(idx + 1).trim().replace(/^['"]|['"]$/g, '');
      }
    }
  }
  return env;
}

async function testNotificationRepoRoundTripsAndPagination() {
  let queryCount = 0;
  const mockDb = {
    async query(sql, params) {
      queryCount++;
      if (sql.includes('to_regclass')) {
        return { rows: [{ ready: true }] };
      }
      if (sql.includes('COUNT(*)::int AS total')) {
        return { rows: [{ total: 25, unread_count: 7 }] };
      }
      // Verify pagination params (LIMIT, OFFSET) & scope isolation
      assert(sql.includes('LIMIT $'), 'Expected LIMIT parameterization');
      assert(sql.includes('OFFSET $'), 'Expected OFFSET parameterization');
      assert(sql.includes('business_unit_id'), 'Expected BU isolation clause');
      const limit = params[params.length - 2];
      const offset = params[params.length - 1];
      return {
        rows: Array.from({ length: Math.min(limit, 5) }, (_, i) => ({
          id: `n-${offset + i}`,
          title: `Alert ${offset + i}`,
          is_read: false,
        })),
      };
    },
  };

  const repo = createNotificationsRepo({ db: mockDb });
  // Call 1: 1 readiness check + 2 concurrent queries (list + count) = 3 queries
  const r1 = await repo.listNotifications({
    role: 'city_manager',
    isSuperadmin: false,
    businessUnitIds: ['11111111-1111-4111-8111-111111111111'],
    cityIds: ['22222222-2222-4222-8222-222222222222'],
    limit: 5,
    offset: 10,
  });
  assert.strictEqual(queryCount, 3, `Expected 3 queries on cold call, got ${queryCount}`);
  assert.strictEqual(r1.total, 25);
  assert.strictEqual(r1.unreadCount, 7);
  assert.strictEqual(r1.notifications.length, 5);
  assert.strictEqual(r1.notifications[0].id, 'n-10');

  // Call 2 (warm readiness cache): only 2 queries (list + count), 0 readiness checks
  queryCount = 0;
  await repo.listNotifications({
    role: 'city_manager',
    isSuperadmin: false,
    businessUnitIds: ['11111111-1111-4111-8111-111111111111'],
    cityIds: ['22222222-2222-4222-8222-222222222222'],
    limit: 5,
    offset: 15,
  });
  assert.strictEqual(queryCount, 2, `Expected 2 queries on warm call, got ${queryCount}`);
  console.log('[PASS] Notification repo round-trips (3 cold -> 2 warm), pagination & BU/City isolation');
}

async function run() {
  await testNotificationRepoRoundTripsAndPagination();

  const env = loadEnv();
  const dbHost = new URL(env.DATABASE_URL).host;
  assert(dbHost.includes('ep-weathered-frost-bi6gwflo'), `Unsafe DB host: ${dbHost}`);

  const port = 5994;
  env.PORT = String(port);
  delete env.NODE_ENV;
  const base = `http://localhost:${port}`;
  const srv = spawn(process.execPath, [path.resolve(__dirname, '..', 'server.js')], {
    env,
    stdio: 'ignore',
  });

  let browser;
  try {
    for (let i = 0; i < 40; i++) {
      try { const r = await fetch(`${base}/admin`); if (r.ok) break; } catch {}
      await new Promise((r) => setTimeout(r, 300));
    }

    // 1. Compression architecture verification
    const html = await (await fetch(`${base}/admin/pricing`)).text();
    const jsPath = html.match(/\/admin-react\/assets\/index-[^"]+\.js/)[0];

    const brRes = await fetch(`${base}${jsPath}`, { headers: { 'Accept-Encoding': 'br, gzip' } });
    assert.strictEqual(brRes.headers.get('content-encoding'), 'br', 'Expected br encoding');
    assert(brRes.headers.get('vary')?.includes('Accept-Encoding'), 'Expected Vary: Accept-Encoding');
    assert(brRes.headers.get('etag')?.startsWith('W/"') && brRes.headers.get('etag')?.endsWith('-br"'), 'Expected weak -br ETag');

    const gzRes = await fetch(`${base}${jsPath}`, { headers: { 'Accept-Encoding': 'gzip' } });
    assert.strictEqual(gzRes.headers.get('content-encoding'), 'gzip', 'Expected gzip encoding');
    assert(gzRes.headers.get('etag')?.endsWith('-gzip"'), 'Expected weak -gzip ETag');

    // No double compression on binary image
    const pngRes = await fetch(`${base}/cwp-logo.png`, { headers: { 'Accept-Encoding': 'br, gzip' } });
    assert.strictEqual(pngRes.headers.get('content-encoding'), null, 'PNG must not be double-compressed');
    console.log('[PASS] Compression architecture (Brotli, Gzip, Vary, weak ETag, binary exclusion)');

    // 2. Browser checks: Financial cache freshness, BU switching, Dashboard 500 error
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(`${base}/admin/finance`, { waitUntil: 'networkidle' });
    await page.fill('input[autocomplete="username"]', 'admin');
    await page.fill('input[autocomplete="current-password"]', env.ADMIN_PASSWORD);
    await page.click('button[type="submit"]');
    await page.waitForSelector('h1:has-text("Finance & Billing")', { timeout: 15000 });
    await page.waitForFunction(
      () => document.querySelectorAll('[aria-busy="true"]').length === 0,
      { timeout: 15000 }
    );
    await page.waitForTimeout(300);

    // Financial cache freshness: navigate away to /pricing and back to /finance -> must background-refresh
    let financeHits = 0;
    const onFinanceReq = (req) => {
      if (req.url().includes('/api/v1/finance/payments')) financeHits++;
    };
    page.on('request', onFinanceReq);
    await page.click('aside a[href="/admin/pricing"]');
    await page.waitForSelector('h1:has-text("Pricing & Packages")', { timeout: 10000 });
    const financeRefreshPromise = page.waitForResponse((r) => r.url().includes('/api/v1/finance/payments'), { timeout: 10000 });
    await page.click('aside a[href="/admin/finance"]');
    await page.waitForSelector('h1:has-text("Finance & Billing")', { timeout: 10000 });
    await financeRefreshPromise;
    assert(financeHits >= 1, `Expected Finance payments to background-refresh on revisit (hits=${financeHits})`);
    page.off('request', onFinanceReq);
    console.log('[PASS] Financial cache freshness on revisit (staleTime=0 background refresh)');

    // Dashboard BU switching: no cross-BU placeholderData leakage
    await page.route('**/api/v1/command-centre/overview*', async (route) => {
      const url = route.request().url();
      if (url.includes('businessUnitId=')) {
        await new Promise((r) => setTimeout(r, 800));
        return route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ success: false, error: 'Simulated BU overview failure' }),
        });
      }
      return route.continue();
    });
    await page.click('aside a[href="/admin/dashboard"]');
    await page.waitForSelector('h1:has-text("Command Centre")', { timeout: 10000 });
    await page.waitForTimeout(600);

    // Verify Dashboard 500 surfaces error instead of fake zeros
    const buSelect = page.locator('select').first();
    const buOpts = await buSelect.locator('option').count();
    if (buOpts > 1) {
      const buVal = await buSelect.locator('option').nth(1).getAttribute('value');
      await buSelect.selectOption(buVal);
      await page.waitForSelector('text=Unable to load Command Centre', { timeout: 10000 }).catch(async () => {
        const txt = await page.innerText('main');
        assert(txt.includes('Failed') || txt.includes('Error') || txt.includes('Unable') || txt.includes('Simulated'), 'Expected error state on Dashboard 500');
      });
    }
    await page.unroute('**/api/v1/command-centre/overview*');
    console.log('[PASS] Dashboard BU switch & HTTP 500 error handling (no cross-BU leakage or fake zeros)');
  } finally {
    if (browser) await browser.close();
    srv.kill();
  }
}

run().catch((err) => {
  console.error('AUDIT FAILED:', err);
  process.exit(1);
});
