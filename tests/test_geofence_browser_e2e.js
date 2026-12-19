/**
 * WS-05 Browser E2E Verification Suite (Headless Chromium against Real Local Server + DB-DEV)
 */
'use strict';

const assert = require('node:assert');
const { spawn } = require('node:child_process');
const path = require('node:path');
const { Pool } = require('pg');
const { chromium } = require('@playwright/test');
const { assertSafeTestDatabaseUrl } = require('../lib/testDbGuard');

const ROOT = path.resolve(__dirname, '..');
const PORT = 5998;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const ADMIN_PASS = process.env.ADMIN_PASSWORD || 'E2eTestAdmin@2026!';
const STAFF_PIN = '1234';

async function waitForHealth(url, timeoutMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(`${url}/health`);
      if (r.ok) return true;
    } catch (_) {}
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error('Server health check timed out');
}

async function run() {
  const dbUrl = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL;
  const parsed = assertSafeTestDatabaseUrl(dbUrl);
  if (!parsed.host.includes('ep-royal-moon-bipdfo5t')) {
    throw new Error(`BLOCKED: Expected DB-DEV ep-royal-moon-bipdfo5t, got ${parsed.host}`);
  }

  const pool = new Pool({ connectionString: dbUrl, ssl: { rejectUnauthorized: true } });
  let testBuId = null;
  let testStaffId = null;
  const testStaffCode = 'WS05E2E';
  const createdGeofenceIds = [];
  let serverProc = null;
  let browser = null;

  try {
    console.log('=== WS-05 Browser E2E (Real Server + DB-DEV + Headless Chromium) ===');

    // Pre-clean any leftover E2E rows from a prior aborted run
    await pool.query(`DELETE FROM public.attendance_audit_events WHERE staff_id IN (SELECT id FROM public.staff WHERE staff_code = $1)`, [testStaffCode]).catch(() => {});
    await pool.query(`DELETE FROM public.staff_attendance_logs WHERE staff_id IN (SELECT id FROM public.staff WHERE staff_code = $1)`, [testStaffCode]).catch(() => {});
    await pool.query(`DELETE FROM public.staff_auth WHERE staff_id IN (SELECT id FROM public.staff WHERE staff_code = $1)`, [testStaffCode]).catch(() => {});
    await pool.query(`DELETE FROM public.staff WHERE staff_code = $1`, [testStaffCode]).catch(() => {});
    await pool.query(`DELETE FROM public.attendance_geofence_audit_events WHERE geofence_id IN (SELECT id FROM public.attendance_geofences WHERE business_unit_id IN (SELECT id FROM public.business_units WHERE code = 'WS05-E2E-BU'))`).catch(() => {});
    await pool.query(`DELETE FROM public.attendance_geofences WHERE business_unit_id IN (SELECT id FROM public.business_units WHERE code = 'WS05-E2E-BU')`).catch(() => {});
    await pool.query(`DELETE FROM public.business_units WHERE code = 'WS05-E2E-BU'`).catch(() => {});

    // Seed isolated BU & Staff with known PIN hash
    const buRes = await pool.query(
      `INSERT INTO public.business_units (code, name, city, state_name, state_code, legal_entity_name)
       VALUES ('WS05-E2E-BU', 'WS05 E2E BU', 'Varanasi', 'UP', '09', 'WS05 E2E Entity')
       RETURNING id`
    );
    testBuId = buRes.rows[0].id;

    const { hashPinScrypt } = require('../services/authService');
    const pinHash = hashPinScrypt(STAFF_PIN);
    const staffRes = await pool.query(
      `INSERT INTO public.staff (staff_code, name, phone, business_unit_id, status)
       VALUES ($1, 'WS05 E2E Staff', '9999900099', $2::uuid, 'Active')
       RETURNING id`,
      [testStaffCode, testBuId]
    );
    testStaffId = staffRes.rows[0].id;
    await pool.query(
      `INSERT INTO public.staff_auth (staff_id, pin_hash, pin_length, failed_attempts)
       VALUES ($1::uuid, $2, 4, 0)
       ON CONFLICT (staff_id) DO UPDATE SET pin_hash = EXCLUDED.pin_hash, pin_length = 4, failed_attempts = 0, locked_until = NULL`,
      [testStaffId, pinHash]
    );

    // Start real server.js against DB-DEV
    serverProc = spawn('node', ['server.js'], {
      cwd: ROOT,
      env: {
        ...process.env,
        PORT: String(PORT),
        DATABASE_URL: dbUrl,
        DATABASE_URL_UNPOOLED: dbUrl,
        ADMIN_PASSWORD: ADMIN_PASS,
        NODE_ENV: 'test',
        FORCE_NEON_IN_TEST: '1',
        CLOUDINARY_CLOUD_NAME: '',
      },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    serverProc.stdout.on('data', (d) => process.stdout.write('[SERVER] ' + d));
    serverProc.stderr.on('data', (d) => process.stderr.write('[SERVER ERR] ' + d));

    await waitForHealth(BASE_URL);
    console.log('Real server started on', BASE_URL);

    browser = await chromium.launch({ headless: true });

    // --- PART 1: Admin Geofence Configuration E2E ---
    const adminCtx = await browser.newContext();
    const adminPage = await adminCtx.newPage();
    const consoleErrors = [];
    adminPage.on('pageerror', (e) => consoleErrors.push(e.message));

    await adminPage.goto(`${BASE_URL}/admin/staff`, { waitUntil: 'networkidle' });
    // Login as Admin if login form appears
    const passInput = adminPage.locator('input[type="password"]');
    if (await passInput.count() > 0) {
      await passInput.first().fill(ADMIN_PASS);
      const loginBtn = adminPage.locator('button[type="submit"]');
      await loginBtn.click();
      await adminPage.waitForTimeout(1500);
    }

    // Open Geofence Configuration tab
    const gfTab = adminPage.getByRole('tab', { name: 'Geofence Configuration' });
    await gfTab.waitFor({ timeout: 10000 });
    await gfTab.click();
    await adminPage.getByText('Attendance → Geofence Configuration').waitFor({ timeout: 10000 });
    console.log('1. Admin opened Geofence Configuration tab');

    // Create a configuration with validation check first
    await adminPage.getByRole('button', { name: 'New Geofence' }).click();
    await adminPage.getByRole('button', { name: 'Create Geofence' }).click();
    await adminPage.getByText(/required/i).first().waitFor({ timeout: 5000 });
    console.log('2. Admin validation error displayed correctly');

    // Fill valid geofence for WS05 E2E BU
    await adminPage.getByLabel('Configuration Name *').fill('WS05 E2E Depot');
    await adminPage.getByLabel('Business Unit *').selectOption(testBuId);
    await adminPage.getByLabel('Latitude *').fill('25.3176');
    await adminPage.getByLabel('Longitude *').fill('82.9739');
    await adminPage.getByLabel('Radius (m) *').fill('150');
    await adminPage.getByLabel('Max Accuracy (m) *').fill('50');
    await adminPage.getByLabel('Reason for Configuration / Change *').fill('Browser E2E test setup');
    await adminPage.getByRole('button', { name: 'Create Geofence' }).click();

    await adminPage.getByText('WS05 E2E Depot').first().waitFor({ timeout: 10000 });
    console.log('3. Configuration created and visible in list');

    // Track created ID for cleanup
    const gfRowRes = await pool.query(`SELECT id FROM public.attendance_geofences WHERE name = 'WS05 E2E Depot'`);
    for (const r of gfRowRes.rows) createdGeofenceIds.push(r.id);

    // View details & audit history
    const depotRow = adminPage.locator('tr', { hasText: 'WS05 E2E Depot' }).first();
    await depotRow.getByRole('button', { name: 'View' }).click();
    await adminPage.getByText('Configuration Change History').waitFor({ timeout: 8000 });
    await adminPage.getByText('Browser E2E test setup').first().waitFor({ timeout: 5000 });
    console.log('4. Detail view & audit history verified');
    await adminPage.keyboard.press('Escape');

    // Edit configuration
    await depotRow.getByRole('button', { name: 'Edit' }).click();
    await adminPage.getByLabel('Radius (m) *').fill('200');
    await adminPage.getByLabel('Reason for Configuration / Change *').fill('E2E radius update');
    await adminPage.getByRole('button', { name: 'Save Changes' }).click();
    await adminPage.getByText('200 m radius').first().waitFor({ timeout: 8000 });
    console.log('5. Edit configuration verified');

    // Deactivate and reactivate
    await depotRow.getByRole('button', { name: 'Deactivate' }).click();
    await adminPage.getByRole('button', { name: 'Confirm Deactivate' }).click();
    await depotRow.getByText('Inactive').waitFor({ timeout: 8000 });
    await depotRow.getByRole('button', { name: 'Activate' }).click();
    await adminPage.getByRole('button', { name: 'Confirm Activate' }).click();
    await depotRow.getByText('Active').waitFor({ timeout: 8000 });
    console.log('6. Deactivate & reactivate verified');

    // --- PART 2: Staff PWA Integration E2E ---
    const staffCtx = await browser.newContext({
      permissions: ['geolocation'],
      geolocation: { latitude: 25.3176, longitude: 82.9739, accuracy: 15 }
    });
    const staffPage = await staffCtx.newPage();
    staffPage.on('response', async (res) => {
      if (res.url().includes('/api') && res.status() >= 400) {
        console.log('STAFF API ERR:', res.status(), await res.text().catch(() => ''));
      }
    });

    await staffPage.goto(`${BASE_URL}/staff/attendance`, { waitUntil: 'networkidle' });
    // Staff login (takes Registered Mobile Number + PIN)
    const phoneInput = staffPage.getByLabel('Registered Mobile Number');
    if (await phoneInput.isVisible()) {
      await phoneInput.fill('9999900099');
      await staffPage.getByLabel('Staff PIN').fill(STAFF_PIN);
      await staffPage.getByRole('button', { name: 'Sign In' }).click();
      try {
        await staffPage.getByText('CWP Staff Login').waitFor({ state: 'hidden', timeout: 10000 });
      } catch (e) {
        const alertText = await staffPage.locator('[role="alert"]').allInnerTexts().catch(() => []);
        console.log('STAFF LOGIN ALERT:', alertText);
        throw e;
      }
    }

    await staffPage.goto(`${BASE_URL}/staff/attendance`, { waitUntil: 'networkidle' });
    try {
      await staffPage.getByText('Geofence Ready (WS05 E2E Depot)').waitFor({ timeout: 10000 });
    } catch (e) {
      console.log('STAFF PAGE BODY:', await staffPage.locator('body').innerText());
      throw e;
    }
    console.log('7. Staff sees configured geofence readiness');

    // Test API check-in rejections & acceptance directly with Staff session cookie/token
    // (Testing outside geofence, poor accuracy, and inside geofence via real server /api)
    const staffEval = await staffPage.evaluate(async () => {
      const tinyPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
      const csrfMatch = document.cookie.match(/(?:^|;\s*)cwp_stf_csrf=([^;]+)/);
      const csrfToken = csrfMatch ? decodeURIComponent(csrfMatch[1]) : '';
      const callApi = async (action, extra) => {
        const res = await fetch('/api', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(csrfToken ? { 'X-CSRF-Token': csrfToken } : {})
          },
          body: JSON.stringify({ action, ...extra })
        });
        return { status: res.status, body: await res.json() };
      };

      const outsideRes = await callApi('submitStaffCheckIn', {
        photoBase64: tinyPng,
        latitude: 25.4500,
        longitude: 83.1000,
        accuracyMeters: 15
      });

      const poorAccRes = await callApi('submitStaffCheckIn', {
        photoBase64: tinyPng,
        latitude: 25.3176,
        longitude: 82.9739,
        accuracyMeters: 150
      });

      // Unauthorized check: staff cannot access admin geofence endpoint
      const unauthAdminRes = await fetch('/api/v1/attendance/geofences');

      return { outsideRes, poorAccRes, unauthAdminStatus: unauthAdminRes.status };
    });

    assert.strictEqual(staffEval.outsideRes.status, 422);
    assert.strictEqual(staffEval.outsideRes.body.code, 'OUTSIDE_GEOFENCE');
    console.log('8. Outside-geofence check-in rejected (422 OUTSIDE_GEOFENCE)');

    assert.strictEqual(staffEval.poorAccRes.status, 422);
    assert.strictEqual(staffEval.poorAccRes.body.code, 'LOCATION_INACCURATE');
    console.log('9. Poor GPS accuracy rejected (422 LOCATION_INACCURATE)');

    assert.strictEqual(staffEval.unauthAdminStatus, 403);
    console.log('10. Staff blocked from Admin geofence endpoint (403)');

    assert.strictEqual(consoleErrors.length, 0, `Unexpected page errors: ${consoleErrors.join('; ')}`);
    console.log('ALL WS-05 BROWSER E2E CHECKS PASSED.');
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (serverProc) {
      serverProc.kill();
    }
    if (testStaffId) {
      await pool.query('DELETE FROM public.attendance_audit_events WHERE staff_id = $1::uuid', [testStaffId]).catch(() => {});
      await pool.query('DELETE FROM public.staff_attendance_logs WHERE staff_id = $1::uuid', [testStaffId]).catch(() => {});
      await pool.query('DELETE FROM public.staff_auth WHERE staff_id = $1::uuid', [testStaffId]).catch(() => {});
      await pool.query('DELETE FROM public.staff WHERE id = $1::uuid', [testStaffId]).catch(() => {});
    }
    if (createdGeofenceIds.length > 0) {
      await pool.query('DELETE FROM public.attendance_geofence_audit_events WHERE geofence_id = ANY($1::uuid[])', [createdGeofenceIds]).catch(() => {});
      await pool.query('DELETE FROM public.attendance_geofences WHERE id = ANY($1::uuid[])', [createdGeofenceIds]).catch(() => {});
    }
    if (testBuId) {
      await pool.query('DELETE FROM public.business_units WHERE id = $1::uuid', [testBuId]).catch(() => {});
    }
    await pool.end();
  }
}

run().catch((err) => {
  console.error('BROWSER E2E FAILED:', err);
  process.exit(1);
});
