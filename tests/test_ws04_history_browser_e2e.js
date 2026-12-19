/**
 * Workstream 04 — Browser E2E Verification (Actual Admin Portal + Real DB-DEV)
 * Verifies Booking Registry -> Booking Detail -> Package Consumables Ledger ->
 * View History modal (Wash vs DCC separation, summary, timeline, event detail,
 * filters, empty state, no raw UUIDs, zero mutation).
 */
'use strict';

const assert = require('node:assert');
const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const { chromium } = require('playwright');
const { resolveVerifiedTestDatabaseUrl, verifyDbDevBaseline, assertSafeTestServerEnv } = require('../lib/testDbGuard');
const entSched = require('../services/entitlementEligibilityService');

const TEST_PORT = 5998;
const BASE_URL = `http://127.0.0.1:${TEST_PORT}`;
const ROOT_DIR = path.resolve(__dirname, '..');
const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

function waitForHealth(port, expectedDbName, timeoutMs = 25000) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const check = () => {
      const req = http.get(`http://127.0.0.1:${port}/health`, (res) => {
        let raw = '';
        res.on('data', (c) => { raw += c; });
        res.on('end', () => {
          if (res.statusCode === 200) {
            try {
              const body = JSON.parse(raw || '{}');
              if (expectedDbName && body.database && body.database !== expectedDbName) {
                return reject(new Error(`Server connected to unexpected DB '${body.database}', expected '${expectedDbName}'`));
              }
              return resolve(body);
            } catch (_) {
              return resolve({});
            }
          }
          if (Date.now() - start > timeoutMs) return reject(new Error('Health timeout'));
          setTimeout(check, 250);
        });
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
  await page.goto(`${BASE_URL}/admin/bookings`, { waitUntil: 'domcontentloaded' });
  const loginRes = await page.evaluate(async ({ username: u, password: p }) => {
    const res = await fetch('/api', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'verifyAdminPassword', username: u, password: p }),
    });
    return { status: res.status, body: await res.json() };
  }, { username, password });
  assert.strictEqual(loginRes.status, 200, `Browser login failed: ${JSON.stringify(loginRes)}`);
  await page.goto(`${BASE_URL}/admin/bookings`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(800);
}

async function main() {
  let verifiedTarget;
  try {
    verifiedTarget = resolveVerifiedTestDatabaseUrl(process.env);
  } catch (err) {
    console.error(`❌ ${err.message}`);
    process.exit(2);
  }

  process.env.DATABASE_URL = verifiedTarget.url;
  process.env.DATABASE_URL_UNPOOLED = verifiedTarget.unpooledUrl || verifiedTarget.url;
  process.env.NODE_ENV = 'test';
  process.env.FORCE_NEON_IN_TEST = 'true';

  const db = require('../db');
  const baseline = await verifyDbDevBaseline(db, { minMigration: '063' });
  const idCheck = await db.query(`SELECT current_database() AS db_name`);
  assert.strictEqual(idCheck.rows[0].db_name, verifiedTarget.databaseName, 'Live DB name mismatch');
  console.log(`✅ DB-DEV Verified: ${verifiedTarget.sanitizedHost} (schema ${baseline.maxVersion}, ${baseline.migrationCount} migrations)`);

  let serverProc = null;
  let browser = null;

  const custRes = await db.query(
    `SELECT c.id, c.name, sl.id AS location_id, v.id AS vehicle_id
     FROM public.customers c
     JOIN public.service_locations sl ON sl.customer_id = c.id
     JOIN public.vehicles v ON v.customer_id = c.id
     LIMIT 1`
  );
  assert.ok(custRes.rows[0], 'Need customer with location and vehicle in DB-DEV');
  const customer = custRes.rows[0];
  const buRes = await db.query(`SELECT id FROM public.business_units ORDER BY created_at ASC LIMIT 1`);
  const buId = buRes.rows[0].id;
  const dccSvcRes = await db.query(`SELECT id FROM public.services WHERE category = 'dcc' LIMIT 1`);
  const emptySvcRes = await db.query(`SELECT id, name FROM public.services WHERE category = 'detailing' LIMIT 1`);
  const staffRes = await db.query(`SELECT id, name FROM public.staff LIMIT 1`);

  let washSvcId = null;
  let bookingId = null;
  const createdJobIds = [];
  const createdSlotIds = [];
  let createdDccJobId = null;

  try {
    const tmpSvc = await db.query(
      `INSERT INTO public.services (name, category, duration_minutes, is_active)
       VALUES ($1, 'car_wash', 30, true) RETURNING id`,
      [`WS04 E2E Wash ${Date.now()}`]
    );
    washSvcId = tmpSvc.rows[0].id;

    const bIns = await db.query(
      `INSERT INTO public.bookings (customer_id, service_id, asset_type, vehicle_id, location_id, business_unit_id, frequency, start_date, end_date, total_amount, status, total_count, remaining_count, notes)
       VALUES ($1, $2, 'vehicle', $3, $4, $5, 'one_time', '2026-12-01', '2026-12-31', 2000, 'active', 4, 4, 'WS04 E2E Hybrid Test')
       RETURNING id`,
      [customer.id, washSvcId, customer.vehicle_id, customer.location_id, buId]
    );
    bookingId = bIns.rows[0].id;

    const cWash = await db.query(
      `INSERT INTO public.booking_consumables (booking_id, customer_id, service_id, service_category, cadence_mode, frequency, total_qty, reserved_qty, consumed_qty, valid_from, valid_until, status)
       VALUES ($1, $2, $3, 'car_wash', 'credit_pack', 'one_time', 4, 0, 0, '2026-12-01', '2026-12-31', 'active')
       RETURNING id`,
      [bookingId, customer.id, washSvcId]
    );
    const washConsumableId = cWash.rows[0].id;

    await db.query(
      `INSERT INTO public.booking_consumables (booking_id, customer_id, service_id, service_category, cadence_mode, frequency, total_qty, reserved_qty, consumed_qty, valid_from, valid_until, status)
       VALUES ($1, $2, $3, 'dcc', 'dcc_recurring', 'daily', 0, 0, 0, '2026-12-01', '2026-12-31', 'active')`,
      [bookingId, customer.id, dccSvcRes.rows[0].id]
    );

    if (emptySvcRes.rows[0]) {
      await db.query(
        `INSERT INTO public.booking_consumables (booking_id, customer_id, service_id, service_category, cadence_mode, frequency, total_qty, reserved_qty, consumed_qty, valid_from, valid_until, status)
         VALUES ($1, $2, $3, 'detailing', 'credit_pack', 'one_time', 1, 0, 0, '2026-12-01', '2026-12-31', 'active')`,
        [bookingId, customer.id, emptySvcRes.rows[0].id]
      );
    }

    await db.query(
      `INSERT INTO public.operating_hours (business_unit_id, open_time, close_time, slot_step_minutes, hourly_capacity, is_active)
       SELECT $1, '08:00', '18:00', 15, 8, true
       WHERE NOT EXISTS (SELECT 1 FROM public.operating_hours WHERE business_unit_id = $1)`,
      [buId]
    );

    const v1 = await entSched.scheduleServiceVisit(db, {
      bookingId,
      consumableId: washConsumableId,
      scheduledDate: '2026-12-20',
      scheduledTime: '09:00',
      staffId: staffRes.rows[0]?.id || null,
      actor: 'e2e-admin',
    });
    createdJobIds.push(v1.visit.id);
    if (v1.slotReservation?.id) createdSlotIds.push(v1.slotReservation.id);
    await entSched.completeServiceVisit(db, { serviceJobId: v1.visit.id, actor: 'e2e-admin' });

    const dccIns = await db.query(
      `INSERT INTO public.dcc_daily_jobs (job_date, booking_id, customer_id, vehicle_id, location_id, assigned_staff_id, frequency, status, completed_at, gps_verified)
       VALUES ('2026-12-19', $1, $2, $3, $4, $5, 'daily', 'completed', CURRENT_TIMESTAMP, true)
       RETURNING id`,
      [bookingId, customer.id, customer.vehicle_id, customer.location_id, staffRes.rows[0]?.id || null]
    );
    createdDccJobId = dccIns.rows[0].id;

    // Ensure test_superadmin exists or use ADMIN_PASSWORD fallback
    const serverEnv = {
      ...process.env,
      DATABASE_URL: verifiedTarget.url,
      DATABASE_URL_UNPOOLED: verifiedTarget.unpooledUrl || verifiedTarget.url,
      PORT: String(TEST_PORT),
      NODE_ENV: 'test',
      FORCE_NEON_IN_TEST: 'true',
      ADMIN_PASSWORD: 'Ws04TestAdmin@2026!',
    };
    assertSafeTestServerEnv(serverEnv);

    serverProc = spawn('node', ['server.js'], {
      cwd: ROOT_DIR,
      env: serverEnv,
      stdio: 'pipe',
    });

    await waitForHealth(TEST_PORT, verifiedTarget.databaseName);
    console.log('✅ Server booted on port', TEST_PORT);

    const chromePaths = [
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    ];
    const executablePath = chromePaths.find((p) => fs.existsSync(p));
    browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const pageErrors = [];
    page.on('pageerror', (e) => pageErrors.push(e.message));

    await loginInBrowser(page, 'admin', 'Ws04TestAdmin@2026!');
    await page.locator('h1:has-text("Bookings")').first().waitFor({ state: 'visible', timeout: 10000 });
    console.log('✅ 1. Opened Booking Registry');

    // Find our seeded hybrid booking row by customer name or search
    const searchInput = page.locator('input[placeholder*="Customer, phone"]').first();
    await searchInput.fill(customer.name);
    await page.waitForTimeout(400);

    // Click the row that has WS04 E2E Wash or click matching booking row
    const targetRow = page.locator('tbody tr').filter({ hasText: 'WS04 E2E Wash' }).first();
    await targetRow.waitFor({ state: 'visible', timeout: 10000 });
    await targetRow.click();
    await page.locator('text=Package Consumables Ledger').waitFor({ state: 'visible', timeout: 10000 });
    console.log('✅ 2. Opened Hybrid Booking Detail');

    // Click View History on Wash consumable
    const washRow = page.locator('div.rounded-xl').filter({ hasText: 'WS04 E2E Wash' }).filter({ hasText: 'View History' }).first();
    await washRow.locator('button:has-text("View History")').click();

    const dialog = page.locator('dialog[open]').last();
    await dialog.waitFor({ state: 'visible', timeout: 10000 });
    await dialog.locator('text=Total Quantity').waitFor({ state: 'visible', timeout: 10000 });
    const washDialogText = await dialog.innerText();
    assert(!UUID_RE.test(washDialogText), `Raw UUID exposed in Wash History dialog: ${washDialogText.match(UUID_RE)?.[0]}`);
    assert(washDialogText.includes('Completed'), 'Expected Completed event in Wash timeline');
    console.log('✅ 3. Verified Wash History summary, timeline & zero raw UUIDs');

    // Open individual event detail
    await dialog.locator('button:has-text("View")').first().click();
    await dialog.locator('text=Service Visit Details').waitFor({ state: 'visible', timeout: 10000 });
    await dialog.locator('text=Consumption Details').waitFor({ state: 'visible', timeout: 10000 });
    console.log('✅ 4. Verified individual event & consumption detail drill-down');

    // Back to timeline & apply filter
    await dialog.locator('button:has-text("Back to Timeline")').click();
    await dialog.locator('select').first().selectOption('completed');
    await page.waitForTimeout(400);
    await dialog.locator('tbody tr').filter({ hasText: 'Completed' }).first().waitFor({ state: 'visible', timeout: 10000 });
    console.log('✅ 5. Verified timeline filter');

    // Close Wash History modal
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    await page.waitForTimeout(300);

    // Open DCC View History separately
    const dccRow = page.locator('div.rounded-xl').filter({ hasText: 'Daily Car Cleaning' }).filter({ hasText: 'View History' }).first();
    await dccRow.locator('button:has-text("View History")').click();
    const dccDialog = page.locator('dialog[open]').last();
    await dccDialog.waitFor({ state: 'visible', timeout: 10000 });
    await dccDialog.locator('text=Recurring DCC').waitFor({ state: 'visible', timeout: 10000 });
    await dccDialog.locator('text=Daily Clean Completed').waitFor({ state: 'visible', timeout: 10000 });
    console.log('✅ 6. Verified DCC History is separate and follows recurring model');
    await dccDialog.getByRole('button', { name: 'Close', exact: true }).click();
    await page.waitForTimeout(300);

    // Verify Empty State on Detailing consumable
    if (emptySvcRes.rows[0]) {
      const emptyRow = page.locator('div.rounded-xl').filter({ hasText: emptySvcRes.rows[0].name }).filter({ hasText: 'View History' }).first();
      await emptyRow.locator('button:has-text("View History")').click();
      const emptyDialog = page.locator('dialog[open]').last();
      await emptyDialog.waitFor({ state: 'visible', timeout: 10000 });
      await emptyDialog.locator('text=No service consumption or visit history found').waitFor({ state: 'visible', timeout: 10000 });
      console.log('✅ 7. Verified empty history state');
      await emptyDialog.getByRole('button', { name: 'Close', exact: true }).click();
    }

    assert.strictEqual(pageErrors.length, 0, `Page errors detected: ${pageErrors.join('; ')}`);

    // Verify zero mutation
    const postBc = await db.query(`SELECT consumed_qty, reserved_qty FROM public.booking_consumables WHERE id = $1`, [washConsumableId]);
    assert.strictEqual(postBc.rows[0].consumed_qty, 1);
    assert.strictEqual(postBc.rows[0].reserved_qty, 0);
    console.log('✅ 8. Verified zero entitlement mutation & zero page errors');
  } finally {
    if (browser) await browser.close();
    if (serverProc) serverProc.kill('SIGTERM');
    if (createdDccJobId) await db.query(`DELETE FROM public.dcc_daily_jobs WHERE id = $1`, [createdDccJobId]);
    if (bookingId) await db.query(`DELETE FROM public.entitlement_visit_events WHERE booking_id = $1`, [bookingId]);
    if (createdJobIds.length) await db.query(`DELETE FROM public.service_jobs WHERE id = ANY($1::uuid[])`, [createdJobIds]);
    if (createdSlotIds.length) await db.query(`DELETE FROM public.slot_reservations WHERE id = ANY($1::uuid[])`, [createdSlotIds]);
    if (bookingId) await db.query(`DELETE FROM public.booking_consumables WHERE booking_id = $1`, [bookingId]);
    if (bookingId) await db.query(`DELETE FROM public.bookings WHERE id = $1`, [bookingId]);
    if (washSvcId) await db.query(`DELETE FROM public.services WHERE id = $1`, [washSvcId]);
  }
}

main()
  .then(() => {
    console.log('\n🎉 WORKSTREAM 04 BROWSER E2E PASSED (100%)!\n');
    process.exit(0);
  })
  .catch((err) => {
    console.error('❌ BROWSER E2E FAILED:', err);
    process.exit(1);
  });
