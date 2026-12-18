'use strict';

const assert = require('assert');
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

function loadEnv() {
  const envPath = path.join(__dirname, '..', '.env');
  const env = { ...process.env };
  if (fs.existsSync(envPath)) {
    for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (m && !env[m[1]]) {
        env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
      }
    }
  }
  return env;
}

async function waitForHealth(baseUrl, timeoutMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${baseUrl}/health`);
      if (res.ok) return;
    } catch (_) {}
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error('Server did not become healthy in time');
}

async function main() {
  const env = loadEnv();
  const port = 5988;
  const baseUrl = `http://127.0.0.1:${port}`;
  const adminPassword = env.ADMIN_PASSWORD;
  if (!adminPassword) {
    throw new Error('ADMIN_PASSWORD is required in .env for browser verification');
  }

  const serverProc = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...env, PORT: String(port), NODE_ENV: 'development' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let browser;
  try {
    await waitForHealth(baseUrl, 25000);
    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();

    await page.goto(`${baseUrl}/admin/bookings`, { waitUntil: 'networkidle' });

    // Login if LoginGate is shown
    const pwInput = page.locator('input[type="password"]');
    if (await pwInput.isVisible({ timeout: 4000 }).catch(() => false)) {
      await pwInput.fill(adminPassword);
      const signInBtn = page.getByRole('button', { name: /sign in|login/i });
      await signInBtn.click();
      await page.waitForSelector('text=Bookings Overview', { timeout: 15000 });
    } else {
      await page.waitForSelector('text=Bookings Overview', { timeout: 15000 });
    }

    // Wait for initial bookings table to load
    await page.waitForTimeout(1500);

    // --- ISSUE 1: Customer Search Dropdown ---
    await page.getByRole('button', { name: /New Booking/i }).click();
    await page.waitForSelector('text=Create Central Booking', { timeout: 5000 });

    const customerSelect = page.locator('form select').first();
    await page.waitForFunction(
      (sel) => {
        const el = document.querySelector(sel);
        return el && el.options && el.options.length > 1;
      },
      'form select',
      { timeout: 10000 }
    );

    const optionTexts = await customerSelect.locator('option').allTextContents();
    assert(optionTexts.length > 1, 'Expected at least 1 customer option');
    for (const txt of optionTexts.slice(1)) {
      assert(!txt.startsWith('undefined '), `Customer option must not start with undefined: ${txt}`);
      assert(!txt.startsWith('null '), `Customer option must not start with null: ${txt}`);
      assert(!txt.includes('[object Object]'), `Customer option must not contain [object Object]: ${txt}`);
    }

    // Test customer search input filtering
    const firstValidOpt = optionTexts[1];
    const searchToken = firstValidOpt.split('(')[0].trim().slice(0, 5);
    const custSearchInput = page.getByPlaceholder('Search by customer name, phone number, or vehicle reg…');
    await custSearchInput.fill(searchToken);
    const filteredTexts = await customerSelect.locator('option').allTextContents();
    assert(filteredTexts.length >= 2, 'Filtered customer options should include matching customer');
    console.log(`PASS Browser Issue 1: Verified ${optionTexts.length - 1} customer options without undefined/null and search filter works`);

    await page.getByRole('button', { name: 'Cancel' }).click();

    // --- ISSUE 2: Booking Registry Category Filter ---
    const categorySelect = page.locator('select').filter({ hasText: 'All Categories' }).first();

    // Select Car Wash and verify backend request + zero DCC rows
    const [carWashResp] = await Promise.all([
      page.waitForResponse((res) => res.url().includes('/api') && res.request().postData()?.includes('"getBookings"') && res.request().postData()?.includes('"car_wash"')),
      categorySelect.selectOption('car_wash'),
    ]);
    const carWashJson = await carWashResp.json();
    assert(carWashJson.success, 'getBookings car_wash must succeed');
    for (const b of carWashJson.bookings || []) {
      assert.strictEqual(b.resolved_category, 'car_wash', `Expected only car_wash, got ${b.resolved_category} for ${b.package_name}`);
    }
    await page.waitForTimeout(400);
    const carWashTableText = await page.locator('table').innerText().catch(() => '');
    assert(!carWashTableText.includes('Daily Car Cleaning'), 'Car Wash filter must not display Daily Car Cleaning rows');

    // Select Daily Car Cleaning
    const [dccResp] = await Promise.all([
      page.waitForResponse((res) => res.url().includes('/api') && res.request().postData()?.includes('"getBookings"') && res.request().postData()?.includes('"dcc"')),
      categorySelect.selectOption('dcc'),
    ]);
    const dccJson = await dccResp.json();
    assert(dccJson.success, 'getBookings dcc must succeed');
    for (const b of dccJson.bookings || []) {
      assert.strictEqual(b.resolved_category, 'dcc', `Expected only dcc, got ${b.resolved_category}`);
    }

    // Select Solar Cleaning
    const [solarResp] = await Promise.all([
      page.waitForResponse((res) => res.url().includes('/api') && res.request().postData()?.includes('"getBookings"') && res.request().postData()?.includes('"solar"')),
      categorySelect.selectOption('solar'),
    ]);
    const solarJson = await solarResp.json();
    assert(solarJson.success, 'getBookings solar must succeed');
    for (const b of solarJson.bookings || []) {
      assert.strictEqual(b.resolved_category, 'solar', `Expected only solar, got ${b.resolved_category}`);
    }

    // Reset to All Categories
    await categorySelect.selectOption('all');
    await page.waitForTimeout(500);
    console.log('PASS Browser Issue 2: Verified Car Wash, DCC, Solar, and All Categories filtering in live browser + backend');

    // --- ISSUE 3: Booking Detail Drawer & Schedule/Assignment Clarity ---
    const firstRow = page.locator('table tbody tr').first();
    if (await firstRow.isVisible().catch(() => false)) {
      await firstRow.click();
      await page.waitForSelector('text=Booking → Visit → Staff Assignment Workflow', { timeout: 5000 });
      await page.waitForSelector('text=Linked Service Visits', { timeout: 5000 });
      console.log('PASS Browser Issue 3: Verified Booking Detail Drawer workflow clarity & Linked Service Visits');
    }

    console.log('ALL QUICK FIX WAVE BROWSER E2E TESTS PASSED');
  } finally {
    if (browser) await browser.close();
    serverProc.kill();
  }
}

main().catch((err) => {
  console.error('FAIL:', err);
  process.exit(1);
});
