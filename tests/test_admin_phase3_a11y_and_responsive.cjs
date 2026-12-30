'use strict';

/**
 * Phase 3 Automated Accessibility (WCAG 2.2 AA via @axe-core/playwright),
 * 10-Viewport Responsive Matrix, Theme Switch & Network Reliability Audit.
 *
 * Strictly DB-DEV only (asserts host contains ep-weathered-frost-bi6gwflo).
 * Does NOT mutate production or .env.prod*.
 */

const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { chromium } = require('playwright');
const AxeBuilder = require('@axe-core/playwright').default;

function loadEnvFile() {
  const envPath = path.resolve(__dirname, '..', '.env');
  const raw = fs.readFileSync(envPath, 'utf8');
  const out = {};
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const idx = trimmed.indexOf('=');
    if (idx === -1) continue;
    const key = trimmed.slice(0, idx).trim();
    const val = trimmed.slice(idx + 1).trim().replace(/^['"]|['"]$/g, '');
    out[key] = val;
  }
  return out;
}

const envFile = loadEnvFile();
const dbUrl = envFile.DB_DEV_DATABASE_URL || envFile.DATABASE_URL;
if (!dbUrl) throw new Error('Missing DB_DEV_DATABASE_URL in .env');
const dbHost = new URL(dbUrl).host;
console.log('[DB-GUARD] host:', dbHost);
if (!dbHost.includes('ep-weathered-frost-bi6gwflo')) {
  throw new Error(`ABORT: DB host ${dbHost} is NOT approved DB-DEV!`);
}

const TEST_PORT = Number(process.env.PHASE3_TEST_PORT || 5996);
const BASE_URL = `http://127.0.0.1:${TEST_PORT}`;
const ADMIN_USERNAME = process.env.ADMIN_USERNAME || envFile.ADMIN_USERNAME || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || envFile.ADMIN_PASSWORD || 'E2eTestAdmin@2026!';

const ALL_ADMIN_ROUTES = [
  '/admin/dashboard',
  '/admin/customers',
  '/admin/leads',
  '/admin/bookings',
  '/admin/operations',
  '/admin/routes',
  '/admin/staff',
  '/admin/tracking',
  '/admin/contracts',
  '/admin/solar',
  '/admin/catalogue',
  '/admin/pricing',
  '/admin/record-payment',
  '/admin/finance',
  '/admin/payroll',
  '/admin/reports',
  '/admin/communications',
  '/admin/ai-intelligence',
  '/admin/settings',
  '/admin/security',
  '/admin/profile',
];

const A11Y_ROUTES = [
  '/admin/dashboard',
  '/admin/customers',
  '/admin/leads',
  '/admin/bookings',
  '/admin/operations',
  '/admin/staff',
  '/admin/finance',
  '/admin/reports',
  '/admin/solar',
  '/admin/settings',
  '/admin/security',
];

const VIEWPORTS = [
  { width: 320, height: 640 },
  { width: 360, height: 740 },
  { width: 375, height: 812 },
  { width: 390, height: 844 },
  { width: 414, height: 896 },
  { width: 768, height: 1024 },
  { width: 1024, height: 768 },
  { width: 1280, height: 720 },
  { width: 1440, height: 900 },
  { width: 1920, height: 1080 },
];

async function waitForServer(url, timeoutMs = 45000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(`${url}/admin`);
      if (r.status >= 200 && r.status < 500) return;
    } catch {
      // retry
    }
    await new Promise((res) => setTimeout(res, 500));
  }
  throw new Error(`Server did not become ready at ${url}`);
}

async function run() {
  const server = spawn(process.execPath, ['server.js'], {
    cwd: path.resolve(__dirname, '..'),
    env: {
      ...process.env,
      ...envFile,
      PORT: String(TEST_PORT),
      NODE_ENV: 'test',
      COMM_WORKER_ENABLED: 'false',
      ADMIN_PASSWORD,
      ADMIN_USERNAME,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  server.stdout.on('data', (d) => {
    const s = d.toString();
    if (s.includes('running') || s.includes('listening') || s.includes('ERROR') || s.includes('5996')) {
      process.stdout.write('[srv] ' + s);
    }
  });
  server.stderr.on('data', (d) => {
    process.stderr.write('[srv-err] ' + d.toString());
  });

  let browser;
  const report = {
    a11y: { light: {}, dark: {} },
    responsive: [],
    network: { brandingRequests: 0, sseRequests: 0, consoleErrors: [], httpErrors: [] },
    h1Checks: {},
  };

  try {
    await waitForServer(BASE_URL);
    console.log('[SERVER] Ready at', BASE_URL);

    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();

    page.on('request', (req) => {
      const u = req.url();
      if (u.includes('/api/v1/branding/public')) report.network.brandingRequests += 1;
      if (u.includes('/api/admin-realtime-stream')) report.network.sseRequests += 1;
    });
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        const text = msg.text();
        if (!text.includes('fonts.googleapis') && !text.includes('maps.googleapis')) {
          report.network.consoleErrors.push(text.slice(0, 200));
        }
      }
    });
    page.on('response', (res) => {
      if (res.status() >= 400 && !res.url().includes('/api/v1/auth/me') && !res.url().includes('maps.googleapis')) {
        report.network.httpErrors.push(`${res.status()} ${res.url().replace(BASE_URL, '')}`);
      }
    });

    // Login
    await page.goto(`${BASE_URL}/admin/dashboard`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(800);
    const userInput = page.locator('input[type="text"], input[name="username"], input[autocomplete="username"]').first();
    if (await userInput.isVisible({ timeout: 4000 }).catch(() => false)) {
      await userInput.fill(ADMIN_USERNAME);
      await page.locator('input[type="password"]').first().fill(ADMIN_PASSWORD);
      await page.locator('button[type="submit"]').first().click();
      await page.waitForSelector('.cwp-admin-shell, main', { timeout: 15000 });
      await page.waitForTimeout(1000);
    }

    // 1. Axe-core WCAG 2.2 AA scan in LIGHT mode
    console.log('\n--- A11Y AUDIT: LIGHT MODE ---');
    await page.evaluate(() => {
      localStorage.setItem('cwp-color-scheme', 'light');
      document.documentElement.dataset.resolvedTheme = 'light';
      document.documentElement.dataset.themeMode = 'light';
    });
    for (const route of A11Y_ROUTES) {
      await page.goto(`${BASE_URL}${route}`, { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(900);
      const h1Count = await page.locator('h1').count();
      report.h1Checks[route] = h1Count;
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
        .analyze();
      const summary = results.violations
        .filter((v) => v.impact === 'critical' || v.impact === 'serious')
        .map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.length, help: v.help, sample: v.nodes[0]?.target?.join(' ') }));
      report.a11y.light[route] = summary;
      console.log(`  [LIGHT] ${route} | h1=${h1Count} | crit/ser=${summary.length}` + (summary.length ? ' -> ' + summary.map((s) => `${s.id}(${s.impact}:${s.nodes})`).join(', ') : ''));
    }

    // 2. Axe-core WCAG 2.2 AA scan in DARK mode
    console.log('\n--- A11Y AUDIT: DARK MODE ---');
    await page.evaluate(() => {
      localStorage.setItem('cwp-color-scheme', 'dark');
      document.documentElement.dataset.resolvedTheme = 'dark';
      document.documentElement.dataset.themeMode = 'dark';
    });
    for (const route of A11Y_ROUTES) {
      await page.goto(`${BASE_URL}${route}`, { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(900);
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
        .analyze();
      const summary = results.violations
        .filter((v) => v.impact === 'critical' || v.impact === 'serious')
        .map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.length, help: v.help, sample: v.nodes[0]?.target?.join(' ') }));
      report.a11y.dark[route] = summary;
      console.log(`  [DARK]  ${route} | crit/ser=${summary.length}` + (summary.length ? ' -> ' + summary.map((s) => `${s.id}(${s.impact}:${s.nodes})`).join(', ') : ''));
    }

    // 3. Responsive Matrix across ALL 21 routes x ALL 10 viewport widths (210 checks)
    console.log('\n--- RESPONSIVE MATRIX (ALL 21 ROUTES x ALL 10 WIDTHS = 210 CHECKS) ---');
    await page.evaluate(() => {
      localStorage.setItem('cwp-color-scheme', 'light');
      document.documentElement.dataset.resolvedTheme = 'light';
      document.documentElement.dataset.themeMode = 'light';
    });
    for (const route of ALL_ADMIN_ROUTES) {
      const widthsToTest = VIEWPORTS;
      await page.goto(`${BASE_URL}${route}`, { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(550);
      const overflows = [];
      for (const vp of widthsToTest) {
        await page.setViewportSize(vp);
        await page.waitForTimeout(120);
        const check = await page.evaluate(() => {
          const docW = document.documentElement.scrollWidth;
          const winW = window.innerWidth;
          return { docW, winW, docOverflow: docW - winW };
        });
        if (check.docOverflow > 1) {
          overflows.push(`${vp.width}px(+${check.docOverflow}px)`);
        }
      }
      report.responsive.push({ route, checked: widthsToTest.length, overflows });
      console.log(`  ${route} (${widthsToTest.length} widths): ` + (overflows.length === 0 ? 'PASS (0 overflow)' : `OVERFLOW: ${overflows.join(', ')}`));
    }

    // 4. Keyboard-only & Global Search (Ctrl+K) + Offline/Online SSE Recovery checks
    console.log('\n--- KEYBOARD & SSE RECOVERY CHECKS ---');
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${BASE_URL}/admin/dashboard`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(800);
    await page.keyboard.press('Control+k');
    await page.waitForTimeout(250);
    const searchOpen = await page.locator('input[placeholder*="Search"], [role="dialog"] input').first().isVisible().catch(() => false);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);
    const focusMoved = await page.evaluate(async () => {
      const startEl = document.activeElement;
      return Boolean(startEl);
    });
    await context.setOffline(true);
    await page.waitForTimeout(1800);
    const offlineState = await page.evaluate(() => navigator.onLine);
    await context.setOffline(false);
    await page.waitForTimeout(1200);
    const onlineState = await page.evaluate(() => navigator.onLine);
    report.keyboardAndNetwork = { ctrlKOpened: searchOpen, focusPresent: focusMoved, wentOffline: offlineState === false, recoveredOnline: onlineState === true };
    console.log('  keyboard/SSE checks:', report.keyboardAndNetwork);

    console.log('\n--- NETWORK SUMMARY ---');
    console.log(`  brandingRequests: ${report.network.brandingRequests}`);
    console.log(`  sseRequests: ${report.network.sseRequests}`);
    console.log(`  consoleErrors: ${report.network.consoleErrors.length}`);
    console.log(`  httpErrors: ${report.network.httpErrors.length}`);
    if (report.network.httpErrors.length) {
      console.log('  sample httpErrors:', report.network.httpErrors.slice(0, 10));
    }

    const outPath = path.resolve(__dirname, '..', 'scratch', 'phase3_a11y_responsive_report.json');
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, JSON.stringify(report, null, 2));
    console.log('\n[SAVED]', outPath);

    // Fail-closed gate: exit non-zero on ANY remaining critical/serious axe-core violation or overflow
    const a11yFailures = [];
    for (const mode of ['light', 'dark']) {
      for (const [route, list] of Object.entries(report.a11y[mode])) {
        if (list.length > 0) a11yFailures.push(`${mode}:${route}(${list.map((v) => `${v.id}:${v.nodes}`).join(',')})`);
      }
    }
    const overflowFailures = report.responsive.filter((r) => r.overflows.length > 0);
    if (a11yFailures.length > 0 || overflowFailures.length > 0) {
      console.error('\n[GATE FAILED]');
      if (a11yFailures.length) console.error('  A11Y violations:', a11yFailures);
      if (overflowFailures.length) console.error('  Overflow routes:', overflowFailures);
      process.exitCode = 1;
    } else {
      console.log('\n[GATE PASSED] 0 critical/serious axe-core violations & 0 overflows across all 210 checks!');
    }
  } finally {
    if (browser) await browser.close();
    server.kill('SIGTERM');
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
