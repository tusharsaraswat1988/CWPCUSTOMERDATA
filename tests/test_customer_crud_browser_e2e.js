'use strict';

/**
 * Browser E2E Acceptance Suite (Playwright Chromium) for CWP Customer Management
 * Runs against an isolated local PostgreSQL database (`cwp_customer_test_db`)
 * with migrations 001-058 and never mutates production or `local_data.json`.
 */

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { chromium } = require('playwright');
const {
  recreateIsolatedTestDatabase,
  seedCustomerTestFixtures
} = require('./helpers/pgCustomerTestEnv');

const TEST_PORT = 4592;
const BASE_URL = `http://127.0.0.1:${TEST_PORT}`;
const ROOT_DIR = path.resolve(__dirname, '..');

function waitForHealth(port, timeoutMs = 20000) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const check = () => {
      const req = http.get(`http://127.0.0.1:${port}/health`, (res) => {
        if (res.statusCode === 200) return resolve();
        if (Date.now() - start > timeoutMs) return reject(new Error('Health timeout'));
        setTimeout(check, 250);
      });
      req.on('error', () => {
        if (Date.now() - start > timeoutMs) return reject(new Error('Health timeout'));
        setTimeout(check, 250);
      });
    };
    check();
  });
}

async function loginInBrowser(page, username, password) {
  await page.goto(`${BASE_URL}/admin/customers`, { waitUntil: 'domcontentloaded' });
  const loginRes = await page.evaluate(async ({ username: u, password: p }) => {
    const res = await fetch('/api', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'verifyAdminPassword', username: u, password: p })
    });
    return { status: res.status, body: await res.json() };
  }, { username, password });
  assert.strictEqual(loginRes.status, 200, `Browser login failed for ${username}: ${JSON.stringify(loginRes)}`);
  await page.goto(`${BASE_URL}/admin/customers`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(600);
}

async function main() {
  let serverProc = null;
  let browser = null;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cwp-cust-e2e-'));
  const tmpDataFile = path.join(tmpDir, 'local_data.json');
  const steps = [];
  const passStep = (label) => {
    steps.push(label);
    console.log(`PASS: ${label}`);
  };

  try {
    const dbUrl = await recreateIsolatedTestDatabase();
    await seedCustomerTestFixtures(dbUrl);

    serverProc = spawn(process.execPath, [path.join(ROOT_DIR, 'server.js')], {
      cwd: ROOT_DIR,
      env: {
        ...process.env,
        PORT: String(TEST_PORT),
        NODE_ENV: 'test',
        FORCE_NEON_IN_TEST: 'true',
        DATABASE_URL: dbUrl,
        DATABASE_URL_UNPOOLED: dbUrl,
        DIRECT_URL: dbUrl,
        EXPECTED_DB_NAME: 'cwp_customer_test_db',
        DATA_FILE: tmpDataFile,
        ADMIN_PASSWORD: 'SuperTest@123'
      },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    await waitForHealth(TEST_PORT);

    browser = await chromium.launch({ headless: true });

    // =========================================================================
    // CONTEXT 1: Superadmin Complete 10-Step E2E Flow
    // =========================================================================
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await loginInBrowser(page, 'test_superadmin', 'TestPass@123');
    await page.locator('h1:has-text("Customer Management")').waitFor({ state: 'visible', timeout: 10000 });
    passStep('1. Open /admin/customers as superadmin');

    // Open Add Customer and verify legacy fields are absent
    await page.locator('button:has-text("Add Customer")').click();
    await page.locator('#customer-form').waitFor({ state: 'visible' });
    const formLabels = await page.locator('#customer-form label').allInnerTexts();
    const labelStr = formLabels.join(' | ');
    assert(!/Agreed Price/i.test(labelStr), 'Legacy Agreed Price control must NOT appear');
    assert(!/Service Category/i.test(labelStr), 'Legacy Service Category control must NOT appear');
    assert(!/Assign.*Staff|Route/i.test(labelStr), 'Legacy Staff/Route Assignment control must NOT appear');

    // Fill basic profile (no vehicles)
    await page.locator('#customer-form input').nth(0).fill('Priya Nair');
    await page.locator('#customer-form input[type="tel"]').fill('9844440001');
    await page.locator('#customer-form input[placeholder*="House"]').fill('21 Mahmoorganj, Varanasi');
    await page.locator('button:has-text("Create Customer")').click();
    await page.locator('#customer-form').waitFor({ state: 'hidden', timeout: 10000 });
    passStep('2. Create basic customer profile without vehicles');

    // Verify Customer Profile drawer opens
    await page.locator('h2:has-text("Priya Nair")').first().waitFor({ state: 'visible', timeout: 10000 });
    passStep('3. Verify Customer Profile drawer displays Overview');

    // Add 2 vehicles via Assets tab
    await page.locator('[role="tab"]:has-text("Assets")').click();
    for (const [reg, model] of [['UP 65 ZZ 1001', 'Honda City'], ['UP 65 ZZ 1002', 'Mahindra XUV700']]) {
      await page.locator('button:has-text("Add Vehicle")').click();
      await page.locator('#vehicle-subform').waitFor({ state: 'visible' });
      await page.locator('#vehicle-subform input[placeholder*="UP 32"]').fill(reg);
      await page.locator('#vehicle-subform input[placeholder*="Maruti"]').fill(model);
      await page.locator('button:has-text("Save Vehicle")').click();
      await page.locator('#vehicle-subform').waitFor({ state: 'hidden', timeout: 10000 });
    }
    await page.locator('text=UP 65 ZZ 1001').waitFor({ state: 'visible' });
    await page.locator('text=UP 65 ZZ 1002').waitFor({ state: 'visible' });
    passStep('4. Add two vehicles via Customer Profile Assets tab');

    // Add second service location via Locations tab
    await page.locator('[role="tab"]:has-text("Locations")').click();
    await page.locator('button:has-text("Add Location")').click();
    await page.locator('#location-subform').waitFor({ state: 'visible' });
    await page.locator('#location-subform input').nth(0).fill('45 Sigra Crossing, Varanasi');
    await page.locator('button:has-text("Save Location")').click();
    await page.locator('#location-subform').waitFor({ state: 'hidden', timeout: 10000 });
    await page.locator('text=45 Sigra Crossing, Varanasi').waitFor({ state: 'visible' });
    passStep('5. Add second service location via Locations tab');

    // Edit customer contact details
    await page.locator('button:has-text("Edit Profile")').click();
    await page.locator('#customer-form').waitFor({ state: 'visible' });
    await page.locator('#customer-form input').nth(0).fill('Priya Nair-Sharma');
    await page.locator('#customer-form input[type="email"]').fill('priya.sharma@example.com');
    await page.locator('#customer-form textarea').fill('VIP morning window');
    await page.locator('button:has-text("Save Changes")').click();
    await page.locator('#customer-form').waitFor({ state: 'hidden', timeout: 10000 });
    passStep('6. Edit customer contact details');

    // Reload browser and verify persistence
    await page.reload({ waitUntil: 'networkidle' });
    await page.locator('h1:has-text("Customer Management")').waitFor({ state: 'visible', timeout: 10000 });
    passStep('7. Reload browser');

    await page.locator('input[placeholder*="Name, phone"]').fill('Priya Nair-Sharma');
    await page.locator('td:has-text("Priya Nair-Sharma")').first().click();
    await page.locator('text=priya.sharma@example.com').waitFor({ state: 'visible', timeout: 10000 });
    await page.locator('[role="tab"]:has-text("Assets")').click();
    await page.locator('text=UP 65 ZZ 1001').waitFor({ state: 'visible' });
    await page.locator('text=UP 65 ZZ 1002').waitFor({ state: 'visible' });
    await page.locator('[role="tab"]:has-text("Locations")').click();
    await page.locator('text=45 Sigra Crossing, Varanasi').waitFor({ state: 'visible' });
    await page.locator('button:has-text("Close")').last().click();
    passStep('8. Verify all saved records persist after reload');

    // Inspect seeded rich customer Packages & Entitlements + Read-Only Service History + Financial Overview
    await page.locator('input[placeholder*="Name, phone"]').fill('Vikramaditya');
    await page.locator('td:has-text("Vikramaditya Rao")').first().click();
    await page.locator('[role="tab"]:has-text("Packages & Entitlements")').click();
    await page.locator('text=Foam Wash 4-Pack').waitFor({ state: 'visible', timeout: 10000 });
    await page.locator('button:has-text("View Ledger")').click();
    await page.locator('text=ISSUE (4 units)').waitFor({ state: 'visible', timeout: 10000 });
    await page.locator('button:has-text("Close")').last().click();

    await page.locator('[role="tab"]:has-text("Contracts & AMC")').click();
    await page.locator('text=CNT-SOLAR-001').waitFor({ state: 'visible', timeout: 10000 });

    await page.locator('[role="tab"]:has-text("Financial Overview")').click();
    await page.locator('text=₹3,000').first().waitFor({ state: 'visible', timeout: 10000 });
    passStep('9. Verify canonical Packages & Entitlements, Ledger, Contracts & Financial Overview');

    await page.locator('[role="tab"]:has-text("Service History")').click();
    await page.locator('text=Read-Only History').waitFor({ state: 'visible', timeout: 10000 });
    const histBtns = await page.locator('[role="dialog"] button:has-text("Create Booking")').count();
    assert.strictEqual(histBtns, 0, 'Service History must not expose Create Booking button');
    passStep('10. Verify read-only Service History');

    assert.strictEqual(pageErrors.length, 0, `Unexpected page errors: ${pageErrors.join('; ')}`);
    await context.close();

    // =========================================================================
    // CONTEXT 2 & 3: Authorized BU-Admin & Unauthorized Supervisor Role Checks
    // =========================================================================
    const buCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const buPage = await buCtx.newPage();
    await loginInBrowser(buPage, 'test_bu_admin_a', 'TestPass@123');
    await buPage.locator('h1:has-text("Customer Management")').waitFor({ state: 'visible', timeout: 10000 });
    const bodyTextBu = await buPage.locator('table').innerText();
    assert(bodyTextBu.includes('Vikramaditya Rao'), 'BU-A admin must see BU-A customer');
    assert(!bodyTextBu.includes('Siddharth Mishra'), 'BU-A admin must NOT see BU-B customer');
    await buPage.locator('td:has-text("Vikramaditya Rao")').first().click();
    await buPage.locator('[role="tab"]:has-text("Overview")').waitFor({ state: 'visible' });
    assert.strictEqual(await buPage.locator('[role="tab"]:has-text("Financial Overview")').count(), 0, 'BU admin lacks finance.ar.view');
    await buCtx.close();

    const supCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const supPage = await supCtx.newPage();
    await loginInBrowser(supPage, 'test_supervisor_a1', 'TestPass@123');
    await supPage.locator('text=Access Restricted').first().waitFor({ state: 'visible', timeout: 10000 });
    await supCtx.close();
    passStep('11. Verify authorized BU-scoped and unauthorized supervisor role behavior');

    console.log(`\nALL ${steps.length}/11 BROWSER E2E ACCEPTANCE STEPS PASSED!`);
  } finally {
    if (browser) await browser.close();
    if (serverProc && serverProc.exitCode === null) {
      serverProc.kill('SIGTERM');
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('\nBROWSER E2E FAILED:', err);
  process.exit(1);
});
