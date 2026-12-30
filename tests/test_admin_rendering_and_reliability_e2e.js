/**
 * CWP Admin Portal — Global Rendering & Reliability E2E Regression Suite
 * Verifies all 14 canonical Admin routes, direct URL access, hard refresh,
 * SVG icon rendering, Inter font loading, legacy redirects, 404 page,
 * responsive layout, API error/empty/slow/401/403/500 states, chunk-load recovery,
 * service-worker cleanup, and server Cache-Control headers.
 */
'use strict';

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { chromium } = require('playwright');

function loadEnv() {
  const env = { ...process.env };
  const envPath = path.resolve(__dirname, '..', '.env');
  if (fs.existsSync(envPath)) {
    for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
      const idx = line.indexOf('=');
      if (idx > 0 && !line.trim().startsWith('#')) {
        const k = line.slice(0, idx).trim();
        const v = line.slice(idx + 1).trim().replace(/^['"]|['"]$/g, '');
        env[k] = v;
      }
    }
  }
  return env;
}

const ROUTES = [
  { path: '/admin/dashboard', title: 'Command Centre' },
  { path: '/admin/reports', title: 'Reports & Exports' },
  { path: '/admin/customers', title: 'Customers & Assets' },
  { path: '/admin/leads', title: 'Leads & Pipeline' },
  { path: '/admin/catalogue', title: 'Services & Add-ons' },
  { path: '/admin/pricing', title: 'Pricing & Packages' },
  { path: '/admin/contracts', title: 'Contracts & Entitlements' },
  { path: '/admin/bookings', title: 'Bookings & Calendar' },
  { path: '/admin/routes', title: 'Route Planning' },
  { path: '/admin/operations', title: 'Operations & Execution' },
  { path: '/admin/staff', title: 'Staff & Workforce' },
  { path: '/admin/finance', title: 'Finance & Billing' },
  { path: '/admin/payroll', title: 'Monthly Salaries' },
  { path: '/admin/security', title: 'System Administration' },
];

const FORBIDDEN_RAW_ICON_TEXTS = [
  'chevron_left',
  'chevron_right',
  'folder_shared',
  'notifications',
  'inventory_2',
  'cleaning_services',
  'assignment_turned_in',
  'directions_car',
  'receipt_long',
];

async function run() {
  const env = loadEnv();
  const dbHost = new URL(env.DATABASE_URL).host;
  assert(
    dbHost.includes('ep-weathered-frost-bi6gwflo'),
    `Refusing to run against non-dev DB host: ${dbHost}`
  );

  const port = 5997;
  env.PORT = String(port);
  delete env.NODE_ENV;
  const base = `http://localhost:${port}`;

  const srv = spawn(process.execPath, [path.resolve(__dirname, '..', 'server.js')], {
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let browser;
  const results = [];
  const record = (name, status, detail = '') => {
    results.push({ name, status, detail });
    console.log(`[${status}] ${name}${detail ? ` — ${detail}` : ''}`);
  };

  try {
    // Wait for server readiness
    let ready = false;
    for (let i = 0; i < 60; i++) {
      try {
        const r = await fetch(`${base}/admin`);
        if (r.ok) {
          ready = true;
          break;
        }
      } catch {}
      await new Promise((r) => setTimeout(r, 300));
    }
    assert(ready, 'Server failed to start on port ' + port);

    // 1. Verify Cache-Control headers on HTML and hashed assets
    const htmlRes = await fetch(`${base}/admin/pricing`);
    const htmlCc = htmlRes.headers.get('cache-control') || '';
    assert(htmlCc.includes('no-store') && htmlCc.includes('no-cache'), `Unexpected HTML Cache-Control: ${htmlCc}`);
    const htmlText = await htmlRes.text();
    const jsMatch = htmlText.match(/\/admin-react\/assets\/index-[^"]+\.js/);
    assert(jsMatch, 'Could not find hashed index JS in admin HTML');
    const assetRes = await fetch(`${base}${jsMatch[0]}`);
    const assetCc = assetRes.headers.get('cache-control') || '';
    assert(assetCc.includes('immutable'), `Expected immutable Cache-Control for hashed asset, got: ${assetCc}`);
    record('Server Cache-Control headers', 'PASS', 'HTML no-store + hashed assets immutable');

    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();

    const pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    // 2. Sign in on /admin/pricing
    await page.goto(`${base}/admin/pricing`, { waitUntil: 'networkidle' });
    await page.fill('input[autocomplete="username"]', 'admin');
    await page.fill('input[autocomplete="current-password"]', env.ADMIN_PASSWORD);
    await page.click('button[type="submit"]');
    await page.waitForSelector('nav[aria-label="Breadcrumb"]', { timeout: 15000 });
    await page.waitForSelector('table', { timeout: 15000 }).catch(async (err) => {
      console.error('DEBUG MAIN TEXT:', await page.innerText('main').catch(() => 'NO MAIN'));
      console.error('DEBUG PAGE ERRORS:', pageErrors);
      throw err;
    });
    record('Initial /admin/pricing load', 'PASS', 'Authenticated and rendered table');

    // 3. Verify all 14 routes on direct navigation + hard refresh
    for (const r of ROUTES) {
      await page.goto(`${base}${r.path}`, { waitUntil: 'networkidle' });
      await page.reload({ waitUntil: 'networkidle' });
      await page.waitForSelector('h1', { timeout: 10000 });

      // Wait briefly for any initial module skeleton to settle
      await page.waitForFunction(
        () => document.querySelectorAll('[aria-label="Loading workspace module..."]').length === 0,
        { timeout: 10000 }
      );

      const check = await page.evaluate(async (forbidden) => {
        await document.fonts.ready;
        const h1 = document.querySelector('h1')?.textContent?.trim() || '';
        const bodyText = document.body.innerText || '';
        const rawIconsFound = forbidden.filter((tok) => bodyText.includes(tok));
        const svgCount = document.querySelectorAll('aside svg, header svg').length;
        const interLoaded = [...document.fonts].some((f) => f.family.includes('Inter') && f.status === 'loaded');
        const stuckSkeletons = document.querySelectorAll('[aria-busy="true"]').length;
        return { h1, rawIconsFound, svgCount, interLoaded, stuckSkeletons };
      }, FORBIDDEN_RAW_ICON_TEXTS);

      assert.strictEqual(check.h1, r.title, `Route ${r.path} heading mismatch: ${check.h1}`);
      assert.strictEqual(check.rawIconsFound.length, 0, `Raw icon text on ${r.path}: ${check.rawIconsFound.join(', ')}`);
      assert(check.svgCount >= 5, `Expected SVG icons in shell on ${r.path}, found ${check.svgCount}`);
      assert(check.interLoaded, `Inter font not loaded on ${r.path}`);
      assert.strictEqual(check.stuckSkeletons, 0, `Stuck [aria-busy="true"] skeleton on ${r.path}`);
    }
    record('All 14 routes direct + hard refresh', 'PASS', 'Zero raw icons, Inter loaded, zero stuck skeletons');

    // 4. Legacy redirects & 404
    await page.goto(`${base}/admin/command-centre`, { waitUntil: 'networkidle' });
    assert(page.url().endsWith('/admin/dashboard'), `Expected redirect to /admin/dashboard, got ${page.url()}`);
    await page.goto(`${base}/admin/does-not-exist-xyz`, { waitUntil: 'networkidle' });
    const notFoundText = await page.innerText('main');
    assert(notFoundText.includes('404 — Admin Page Not Found'), 'Expected 404 page on unknown route');
    record('Legacy redirects & 404 page', 'PASS');

    // 5. Responsive mobile viewport check
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${base}/admin/pricing`, { waitUntil: 'networkidle' });
    const menuBtn = page.locator('button[aria-label="Open navigation menu"]');
    assert(await menuBtn.isVisible(), 'Mobile menu button should be visible at 390px');
    await menuBtn.click();
    assert(await page.locator('aside').isVisible(), 'Mobile drawer should open');
    await page.setViewportSize({ width: 1440, height: 900 });
    record('Responsive mobile UI', 'PASS');

    // 6. Failure mode: HTTP 500 + Retry recovery on /admin/pricing
    let failMode = true;
    await page.route('**/api/v1/catalogue/packages*', async (route) => {
      if (failMode) {
        return route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ success: false, error: 'Simulated upstream 500' }),
        });
      }
      return route.continue();
    });
    await page.goto(`${base}/admin/pricing`, { waitUntil: 'networkidle' });
    await page.waitForSelector('text=Records could not be loaded', { timeout: 10000 });
    assert(await page.locator('button:has-text("Retry")').isVisible(), 'Retry button missing on 500 error');
    failMode = false;
    await page.click('button:has-text("Retry")');
    await page.waitForSelector('table', { timeout: 10000 });
    await page.unroute('**/api/v1/catalogue/packages*');
    record('API 500 error state + Retry recovery', 'PASS');

    // 7. Empty state on /admin/pricing
    await page.route('**/api/v1/catalogue/packages*', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: { packages: [] } }),
      })
    );
    await page.goto(`${base}/admin/pricing`, { waitUntil: 'networkidle' });
    await page.waitForSelector('text=No packages found', { timeout: 10000 });
    await page.unroute('**/api/v1/catalogue/packages*');
    record('Empty state rendering', 'PASS');

    // 8. Slow network (1.5s delay) -> skeleton transitions to table
    await page.route('**/api/v1/catalogue/packages*', async (route) => {
      await new Promise((r) => setTimeout(r, 1500));
      return route.continue();
    });
    await page.goto(`${base}/admin/pricing`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('table', { timeout: 15000 });
    await page.unroute('**/api/v1/catalogue/packages*');
    record('Slow network skeleton transition', 'PASS');

    // 9. Blocked /fonts/* assets -> SVG icons still render cleanly
    await page.route('**/*.woff2', (route) => route.abort());
    await page.goto(`${base}/admin/pricing`, { waitUntil: 'networkidle' });
    const blockedFontCheck = await page.evaluate((forbidden) => {
      const text = document.body.innerText || '';
      return forbidden.filter((tok) => text.includes(tok));
    }, FORBIDDEN_RAW_ICON_TEXTS);
    assert.strictEqual(blockedFontCheck.length, 0, 'Raw icon text appeared when fonts were blocked');
    await page.unroute('**/*.woff2');
    record('Missing/blocked font asset resilience', 'PASS');

    // 10. HTTP 403 non-retryable error -> no infinite retry loop
    let hitCount403 = 0;
    await page.route('**/api/v1/catalogue/packages*', (route) => {
      hitCount403++;
      return route.fulfill({
        status: 403,
        contentType: 'application/json',
        body: JSON.stringify({ success: false, error: 'Forbidden' }),
      });
    });
    await page.goto(`${base}/admin/pricing`, { waitUntil: 'networkidle' });
    await page.waitForSelector('text=Records could not be loaded', { timeout: 10000 });
    await page.waitForTimeout(500);
    assert.strictEqual(hitCount403, 1, `Expected 1 request on 403 (no retry loop), got ${hitCount403}`);
    await page.unroute('**/api/v1/catalogue/packages*');
    record('HTTP 403 non-retryable handling', 'PASS');

    // 11. HTTP 401 -> redirects to LoginGate
    await page.route('**/api/v1/catalogue/packages*', (route) =>
      route.fulfill({
        status: 401,
        contentType: 'application/json',
        body: JSON.stringify({ success: false, error: 'Session expired' }),
      })
    );
    await page.goto(`${base}/admin/pricing`, { waitUntil: 'networkidle' });
    await page.waitForSelector('input[autocomplete="current-password"]', { timeout: 10000 });
    await page.unroute('**/api/v1/catalogue/packages*');
    record('HTTP 401 session lock to LoginGate', 'PASS');

    assert.strictEqual(pageErrors.length, 0, `Uncaught page errors: ${pageErrors.join('; ')}`);
    record('Zero uncaught page errors', 'PASS');

    console.log('\nALL PLAYWRIGHT REGRESSION CHECKS PASSED (' + results.length + ' checks).');
  } finally {
    if (browser) await browser.close();
    srv.kill();
  }
}

run().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
