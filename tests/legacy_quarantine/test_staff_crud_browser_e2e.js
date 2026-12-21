'use strict';

const assert = require('assert');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright');

const PORT = 5998;
const BASE_URL = `http://localhost:${PORT}`;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'E2eTestAdmin@2026!';
const LOCAL_DATA_PATH = path.join(__dirname, '../local_data.json');

async function waitForServer(url, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${url}/health`);
      if (res.ok || res.status === 200 || res.status === 503) return;
    } catch (_) {}
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error('Server did not start in time');
}

async function run() {
  const backupLocalData = fs.existsSync(LOCAL_DATA_PATH)
    ? fs.readFileSync(LOCAL_DATA_PATH, 'utf8')
    : null;

  const serverProc = spawn('node', ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: {
      ...process.env,
      NODE_ENV: 'test',
      PORT: String(PORT),
      DATABASE_URL: '',
      NEON_DATABASE_URL: '',
      ADMIN_PASSWORD,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let stderrBuf = '';
  serverProc.stderr.on('data', (d) => { stderrBuf += d.toString(); });
  serverProc.on('exit', (code) => {
    if (code && code !== 0) console.error('[TestServer Exit]', code, stderrBuf.slice(-500));
  });
  let browser;
  const consoleErrors = [];
  const serverErrors = [];

  try {
    await waitForServer(BASE_URL);
    console.log(`✅ Isolated test server running on ${BASE_URL}`);

    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();

    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    const staffCrudResponses = [];
    page.on('response', async (res) => {
      if (res.url().endsWith('/api') && res.request().method() === 'POST') {
        const postData = res.request().postData() || '';
        if (postData.includes('saveStaffMember') || postData.includes('resetStaffPin') || postData.includes('getStaffList')) {
          staffCrudResponses.push({ status: res.status(), action: postData.slice(0, 80) });
        }
      }
      if (res.status() >= 500 && !res.url().includes('/api/v1/org/')) {
        // In no-DB local_data.json mode, non-staff PG-only actions (attendance/routes) may 500;
        // assert zero 5xx on any staff CRUD or page asset request.
        const postData = res.request().postData() || '';
        if (!res.url().endsWith('/api') || postData.includes('saveStaffMember') || postData.includes('resetStaffPin') || postData.includes('getStaffList')) {
          serverErrors.push(`${res.status()} ${res.url()}`);
        }
      }
    });

    // 1. Open /admin/staff and authenticate
    await page.goto(`${BASE_URL}/admin/staff`, { waitUntil: 'networkidle' });
    const pwdInput = page.locator('input[type="password"]').first();
    if (await pwdInput.isVisible({ timeout: 3000 }).catch(() => false)) {
      await pwdInput.fill(ADMIN_PASSWORD);
      const submitBtn = page.locator('button[type="submit"]').first();
      await submitBtn.click();
      await page.waitForTimeout(1000);
    }

    // 2. Verify Add Staff button is visible
    const addStaffBtn = page.getByRole('button', { name: /Add Staff/i });
    await addStaffBtn.waitFor({ state: 'visible', timeout: 10000 });
    console.log('✅ PASS: Add Staff button visible on /admin/staff');

    // 3. Click Add Staff -> fill Basic Info
    await addStaffBtn.click();
    await page.getByPlaceholder('e.g., Ramesh Kumar').fill('E2E Test Cleaner');
    await page.getByPlaceholder('10-digit Indian mobile').fill('9876501234');
    await page.getByPlaceholder('Street, locality, city...').fill('123 Test Nagar');

    // Switch to 2. Role & Access
    await page.getByRole('tab', { name: /Role & Access/i }).click();
    await page.getByPlaceholder('Enter 4–6 digit PIN').fill('4567');
    await page.getByPlaceholder('Re-enter PIN').fill('4567');

    // Switch to 3. Capabilities
    await page.getByRole('tab', { name: /Capabilities/i }).click();
    await page.getByText('Daily Car Cleaning (DCC)').click();

    // Create Staff Member
    await page.getByRole('button', { name: /Create Staff Member/i }).click();

    // 4. Verify new entry appears in Directory
    await page.getByText('E2E Test Cleaner').first().waitFor({ state: 'visible', timeout: 10000 });
    console.log('✅ PASS: Created staff member appears in Staff Directory');

    // 5. Open Edit modal from Details Drawer or row
    const editBtn = page.getByRole('button', { name: /^Edit Profile$|^Edit$/i }).first();
    await editBtn.click();

    const nameInput = page.getByPlaceholder('e.g., Ramesh Kumar');
    await nameInput.waitFor({ state: 'visible', timeout: 5000 });
    await nameInput.fill('E2E Updated Cleaner');

    await page.getByRole('tab', { name: /Capabilities/i }).click();
    await page.getByText('Car Washing').click();

    await page.getByRole('button', { name: /Save Changes/i }).click();
    await page.getByText('E2E Updated Cleaner').first().waitFor({ state: 'visible', timeout: 10000 });
    console.log('✅ PASS: Edited staff member updated in UI');

    // 6. Reload browser and verify persistence
    await page.reload({ waitUntil: 'networkidle' });
    await page.getByText('E2E Updated Cleaner').first().waitFor({ state: 'visible', timeout: 10000 });
    console.log('✅ PASS: Updated staff member persisted after browser reload');

    // 7. Open Details -> Reset PIN
    const rowDetailsBtn = page.locator('tr', { hasText: 'E2E Updated Cleaner' }).getByRole('button', { name: 'Details' });
    await rowDetailsBtn.click();
    await page.getByRole('button', { name: 'Reset PIN' }).click();
    await page.getByPlaceholder('Enter new 4–6 digit PIN').fill('6789');
    await page.getByPlaceholder('Re-enter new PIN').fill('6789');
    await page.getByRole('dialog').getByRole('button', { name: 'Reset PIN' }).last().click();
    await page.waitForTimeout(800);
    console.log('✅ PASS: Reset PIN workflow completed');

    assert.ok(staffCrudResponses.length >= 4, 'Expected Staff CRUD API calls');
    assert.ok(staffCrudResponses.every((r) => r.status === 200), `Non-200 Staff CRUD responses: ${JSON.stringify(staffCrudResponses)}`);
    assert.strictEqual(serverErrors.length, 0, `Unexpected 5xx responses: ${serverErrors.join(', ')}`);
    console.log('✅ PASS: All Staff CRUD API calls returned HTTP 200 with zero 5xx');
  } finally {
    if (browser) await browser.close().catch(() => {});
    serverProc.kill('SIGTERM');
    if (backupLocalData !== null) {
      fs.writeFileSync(LOCAL_DATA_PATH, backupLocalData, 'utf8');
    }
  }
}

run().catch((err) => {
  console.error('❌ Browser E2E failed:', err);
  process.exit(1);
});
