'use strict';

/**
 * CWP B6 — Live Server + Real Chromium Playwright E2E Verification
 * Tests full Admin & Staff Solar + Workforce workflows against running server.js & DB-DEV.
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const { chromium } = require('playwright');

// Load .env
const envPath = path.resolve(__dirname, '../.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx > 0) {
      const k = trimmed.slice(0, eqIdx).trim();
      let v = trimmed.slice(eqIdx + 1).trim();
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
      if (!process.env[k]) process.env[k] = v;
    }
  }
}
if (!process.env.TEST_DATABASE_URL && process.env.DB_DEV_DATABASE_URL) {
  process.env.TEST_DATABASE_URL = process.env.DB_DEV_DATABASE_URL;
}

const { resolveVerifiedTestDatabaseUrl } = require('../lib/testDbGuard');
const db = require('../db');
const authService = require('../services/authService');

const PORT = 5899;
const BASE_URL = `http://localhost:${PORT}`;
const ADMIN_PASS = 'E2eTestAdmin@2026!';
const SCREENSHOT_DIR = path.resolve(__dirname, '../screenshots/b6');
fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });

// Minimal valid 1x1 PNG buffer for completion photo upload
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);
const TINY_PNG_PATH = path.join(SCREENSHOT_DIR, 'dummy_proof.png');
fs.writeFileSync(TINY_PNG_PATH, TINY_PNG);

function waitForServer(url, timeoutMs = 20000) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const check = () => {
      http.get(url, (res) => {
        res.resume();
        resolve();
      }).on('error', () => {
        if (Date.now() - start > timeoutMs) {
          reject(new Error(`Server did not respond on ${url} within ${timeoutMs}ms`));
        } else {
          setTimeout(check, 300);
        }
      });
    };
    check();
  });
}

async function run() {
  console.log('\n=== CWP B6 Live Playwright Browser E2E Verification ===');
  const verified = resolveVerifiedTestDatabaseUrl();
  console.log(`  [DB-DEV Verified]: ${verified.host}`);

  // Pre-seed deterministic test fixtures in DB-DEV
  const bu = (await db.query(`SELECT id FROM public.business_units WHERE is_active = TRUE LIMIT 1`)).rows[0];
  const city = (await db.query(`SELECT id FROM public.cities WHERE business_unit_id = $1 AND is_active = TRUE LIMIT 1`, [bu.id])).rows[0];
  const zone = (await db.query(`SELECT id FROM public.zones WHERE city_id = $1 AND is_active = TRUE LIMIT 1`, [city.id])).rows[0];
  const runTag = Date.now().toString(36).toUpperCase();
  const cust = (await db.query(
    `INSERT INTO public.customers (customer_code, name, phone, is_active, business_unit_id, city_id, zone_id, notes)
     VALUES ($1, $2, $3, true, $4, $5, $6, 'B6 E2E Temp Customer') RETURNING *`,
    [`TST-B6E2E-${runTag}`, `[TEST] B6 Solar E2E ${runTag}`, `93${String(Date.now()).slice(-8)}`, bu.id, city.id, zone ? zone.id : null]
  )).rows[0];
  const loc = (await db.query(
    `INSERT INTO public.service_locations (customer_id, address_type, address_text, is_primary, is_active, location_name, city_id, zone_id)
     VALUES ($1, 'home', 'B6 E2E Solar Roof, Sector 62', true, true, 'E2E Rooftop', $2, $3) RETURNING *`,
    [cust.id, city.id, zone ? zone.id : null]
  )).rows[0];
  let site = (await db.query(
    `INSERT INTO public.solar_installations (customer_id, location_id, panel_count, kw_load, site_label, business_unit_id, city_id, zone_id, is_active)
     VALUES ($1, $2, 12, 5.0, 'E2E Rooftop 12P', $3, $4, $5, true) RETURNING *`,
    [cust.id, loc.id, bu.id, city.id, zone ? zone.id : null]
  )).rows[0];
  const createdSite = true;
  const suresh = (await db.query(`SELECT id, name, phone FROM public.staff WHERE staff_code = 'TST-CLN-02' LIMIT 1`)).rows[0]
    || (await db.query(`SELECT id, name, phone FROM public.staff WHERE is_active = TRUE LIMIT 1`)).rows[0];
  const ramesh = (await db.query(`SELECT id, name, phone FROM public.staff WHERE staff_code = 'TST-CLN-01' LIMIT 1`)).rows[0]
    || (await db.query(`SELECT id, name, phone FROM public.staff WHERE is_active = TRUE AND id <> $1 LIMIT 1`, [suresh.id])).rows[0];

  assert(bu && cust && suresh && ramesh, 'Expected seeded BU, customer, and 2 staff in DB-DEV');

  // Pre-clean any leftover E2E solar packages/quotes/contracts from prior aborted runs
  const oldPkgs = (await db.query(`SELECT id FROM public.packages WHERE package_code LIKE 'PKG-SOL-E2E-%'`)).rows;
  for (const op of oldPkgs) {
    const oqs = (await db.query(`SELECT id, contract_id FROM public.solar_quotes WHERE package_version_id IN (SELECT id FROM public.package_versions WHERE package_id = $1)`, [op.id])).rows;
    for (const oq of oqs) {
      if (oq.contract_id) {
        await db.query(`DELETE FROM public.solar_inspection_records WHERE contract_id = $1`, [oq.contract_id]).catch(() => {});
        await db.query(`DELETE FROM public.solar_visit_addons WHERE contract_id = $1`, [oq.contract_id]).catch(() => {});
        await db.query(`DELETE FROM public.work_occurrences WHERE contract_id = $1`, [oq.contract_id]).catch(() => {});
        await db.query(`DELETE FROM public.contract_events WHERE contract_id = $1`, [oq.contract_id]).catch(() => {});
      }
      await db.query(`UPDATE public.solar_quotes SET contract_id = NULL WHERE id = $1`, [oq.id]).catch(() => {});
      await db.query(`DELETE FROM public.solar_quotes WHERE id = $1`, [oq.id]).catch(() => {});
    }
    await db.query(`DELETE FROM public.solar_plan_slabs WHERE package_version_id IN (SELECT id FROM public.package_versions WHERE package_id = $1)`, [op.id]).catch(() => {});
    await db.query(`DELETE FROM public.package_items WHERE package_id = $1`, [op.id]).catch(() => {});
  }

  // Ensure staff PINs are set in staff_auth for Suresh ('1234') and Ramesh ('5678')
  const staffAuthRepo = require('../db/repositories/staffAuthRepo');
  await authService.revokeAllStaffSessions(suresh.id, 'e2e_reset').catch(() => {});
  await authService.revokeAllStaffSessions(ramesh.id, 'e2e_reset').catch(() => {});
  const pinHash1 = authService.hashPinScrypt('1234');
  const pinHash2 = authService.hashPinScrypt('5678');
  await staffAuthRepo.setPin(suresh.id, pinHash1, pinHash1.split(':')[1], null, 4);
  await staffAuthRepo.setPin(ramesh.id, pinHash2, pinHash2.split(':')[1], null, 4);

  // Ensure a solar package with a draft version exists for UI editing/publishing
  const solarPkg = (await db.query(
    `INSERT INTO public.packages (package_code, name, validity_days, price_5_seater, price_5_plus_seater, is_active)
     VALUES ($1, '[TEST] Solar AMC B6 E2E', 365, 0, 0, true) RETURNING *`,
    [`PKG-SOL-E2E-${Date.now()}`]
  )).rows[0];
  const solarSvc = (await db.query(`SELECT id FROM public.services WHERE category = 'solar' LIMIT 1`)).rows[0];
  if (solarSvc) {
    await db.query(
      `INSERT INTO public.package_items (package_id, service_id, quantity, frequency) VALUES ($1, $2, 4, 'quarterly')`,
      [solarPkg.id, solarSvc.id]
    ).catch(() => {});
  }

  // Ensure a pending fuel claim exists for Suresh
  const fuelClaim = (await db.query(
    `INSERT INTO public.fuel_claims (business_unit_id, staff_id, claim_date, distance_km, rate_per_km, amount, notes, status, created_by)
     VALUES ($1, $2, CURRENT_DATE, 18, 10, 180, 'E2E Solar Site Visit Travel', 'pending', 'e2e_seed') RETURNING *`,
    [bu.id, suresh.id]
  )).rows[0];

  // Start real server.js
  const serverProc = spawn(process.execPath, ['server.js'], {
    cwd: path.resolve(__dirname, '..'),
    env: {
      ...process.env,
      PORT: String(PORT),
      NODE_ENV: 'test',
      FORCE_NEON_IN_TEST: 'true',
      ADMIN_PASSWORD: ADMIN_PASS,
      DATABASE_URL: verified.url,
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  let serverLogs = '';
  serverProc.stdout.on('data', (d) => { serverLogs += d.toString(); });
  serverProc.stderr.on('data', (d) => { serverLogs += d.toString(); });

  let browser;
  const createdQuoteIds = [];
  const createdContractIds = [];

  try {
    await waitForServer(`${BASE_URL}/api/health`);
    console.log(`  [Server Ready]: ${BASE_URL}`);

    const chromePaths = [
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    ];
    const executablePath = chromePaths.find((p) => fs.existsSync(p));
    browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });

    // =========================================================================
    // PART A: ADMIN BROWSER VERIFICATION
    // =========================================================================
    const adminCtx = await browser.newContext({ viewport: { width: 1366, height: 900 } });
    const adminPage = await adminCtx.newPage();
    const adminErrors = [];
    adminPage.on('pageerror', (err) => adminErrors.push(err.message));
    adminPage.on('response', async (res) => {
      if (res.status() >= 400) {
        console.log(`  [Admin HTTP ${res.status()}] ${res.url()}`);
      }
    });

    await adminPage.goto(`${BASE_URL}/admin`, { waitUntil: 'networkidle' });
    await adminPage.getByPlaceholder('Enter admin password').fill(ADMIN_PASS);
    await adminPage.getByRole('button', { name: 'Sign In' }).click();
    await adminPage.waitForURL('**/admin/dashboard**', { timeout: 15000 }).catch(() => {});
    await adminPage.waitForSelector('text=Command Centre', { timeout: 15000 });
    console.log('  PASS [Admin]: Logged into /admin as superadmin');

    // 1. Navigate to Pricing & Packages -> Solar Price Book
    await adminPage.goto(`${BASE_URL}/admin/pricing`, { waitUntil: 'networkidle' });
    await adminPage.getByRole('tab', { name: /Solar Price Book/i }).click();
    await adminPage.waitForSelector('text=Solar Price Book', { timeout: 10000 });

    // Select our newly created [TEST] Solar AMC B6 E2E package
    const planSelect = adminPage.getByLabel('Solar Plan or Service');
    await planSelect.selectOption(solarPkg.id);
    await adminPage.getByRole('button', { name: 'New Draft Version' }).click();
    await adminPage.waitForSelector('button:has-text("Save Draft Slabs")', { timeout: 10000 });

    await adminPage.getByLabel('Plan Type').selectOption('12_month');
    await adminPage.getByLabel('Pricing Model').selectOption('per_visit_panel');
    await adminPage.getByLabel('Slab Calculation Method').selectOption('single_slab');
    await adminPage.getByLabel('Visits Count').fill('4');
    await adminPage.getByLabel('Validity Days').fill('365');
    await adminPage.getByLabel('Schedule Interval').selectOption('quarterly');
    await adminPage.getByLabel('Slab 1 Min Panels').fill('1');
    await adminPage.getByLabel('Slab 1 Max Panels').fill('50');
    await adminPage.getByLabel('Slab 1 Rate').fill('50');
    await adminPage.getByRole('button', { name: 'Save Draft Slabs' }).click();
    await adminPage.waitForSelector('text=Solar plan & slabs saved', { timeout: 10000 });

    await adminPage.getByRole('button', { name: 'Publish Version' }).click();
    await adminPage.waitForSelector('text=Solar price book version published', { timeout: 10000 });

    // Quote preview + Save Quote for customer & site
    await adminPage.getByLabel('Quote Customer').selectOption(cust.id);
    await adminPage.waitForTimeout(500);
    await adminPage.getByLabel('Quote Solar Site').selectOption(site.id);
    await adminPage.getByRole('button', { name: 'Get Quote' }).click();
    await adminPage.waitForSelector('text=Total:', { timeout: 10000 });
    await adminPage.getByRole('button', { name: 'Save Quote' }).click();
    await adminPage.waitForSelector('text=saved.', { timeout: 10000 });
    await adminPage.screenshot({ path: path.join(SCREENSHOT_DIR, 'b6_admin_solar_price_book.png'), fullPage: true });
    console.log('  PASS [Admin]: Configured solar pricing/slabs, published version, previewed & saved quote');

    // 2. Navigate to Contracts -> Solar Quotes & Visits
    await adminPage.goto(`${BASE_URL}/admin/contracts`, { waitUntil: 'networkidle' });
    await adminPage.getByRole('tab', { name: /Solar Quotes & Visits/i }).click();
    await adminPage.waitForSelector('text=Saved Solar Quotes', { timeout: 10000 });

    await adminPage.locator('tr', { hasText: cust.name }).filter({ hasText: 'Accept & Create Contract' }).first().getByRole('button', { name: 'Accept & Create Contract' }).click();
    await adminPage.waitForSelector('text=Quote accepted and solar contract created', { timeout: 10000 });

    await adminPage.locator('tr', { hasText: cust.name }).filter({ hasText: 'Activate & Schedule Visits' }).first().getByRole('button', { name: 'Activate & Schedule Visits' }).click();
    await adminPage.waitForSelector('text=Solar contract activated and visits scheduled', { timeout: 10000 });

    // Assign Suresh to Visit #1, mark Visit #2 Cust Unavailable, Reschedule Visit #3, Cancel Visit #4
    const custVisitRows = adminPage.locator('tr', { hasText: cust.name }).filter({ hasText: 'Visit #' });
    await custVisitRows.nth(0).locator('select').selectOption(suresh.id);
    await custVisitRows.nth(0).getByRole('button', { name: 'Assign', exact: true }).click();
    await adminPage.waitForSelector('text=Solar visit updated', { timeout: 10000 });

    await custVisitRows.nth(1).getByRole('button', { name: 'Cust Unavailable' }).click();
    await adminPage.waitForTimeout(600);

    await custVisitRows.nth(2).locator('input[type="date"]').fill('2027-01-15');
    await custVisitRows.nth(2).getByRole('button', { name: 'Reschedule', exact: true }).click();
    await adminPage.waitForTimeout(600);

    await custVisitRows.nth(3).getByRole('button', { name: 'Cancel', exact: true }).click();
    await adminPage.waitForTimeout(600);

    await adminPage.screenshot({ path: path.join(SCREENSHOT_DIR, 'b6_admin_solar_contracts_visits.png'), fullPage: true });
    console.log('  PASS [Admin]: Accepted quote, activated contract, assigned staff, marked outcome, rescheduled & cancelled visits');

    // 3. Navigate to Staff -> Roster & Training
    await adminPage.goto(`${BASE_URL}/admin/staff`, { waitUntil: 'networkidle' });
    await adminPage.getByRole('tab', { name: /Roster & Training/i }).click();
    await adminPage.waitForSelector('text=Monthly Weekly-Off Roster', { timeout: 10000 });

    await adminPage.getByLabel('Roster Staff').selectOption(suresh.id);
    await adminPage.getByLabel('Weekly Off Day').selectOption('0');
    await adminPage.getByLabel('Roster Effective From').fill('2026-12-01');
    await adminPage.getByRole('button', { name: 'Save Weekly Off' }).click();
    await adminPage.waitForSelector('text=Weekly-off roster saved', { timeout: 10000 });

    await adminPage.getByLabel('Training BU').selectOption(bu.id);
    await adminPage.getByPlaceholder('Session title').fill('E2E Solar Safety');
    await adminPage.getByLabel('Training Date').fill('2026-12-20');
    await adminPage.getByLabel('Training Pay Treatment').selectOption('stipend');
    await adminPage.getByRole('button', { name: 'Create Session' }).click();
    await adminPage.waitForSelector('text=Training session created', { timeout: 10000 });

    await adminPage.getByRole('button', { name: 'Approve', exact: true }).first().click();
    await adminPage.waitForSelector('text=Fuel claim updated', { timeout: 10000 });
    await adminPage.screenshot({ path: path.join(SCREENSHOT_DIR, 'b6_admin_workforce_roster_training.png'), fullPage: true });
    console.log('  PASS [Admin]: Saved weekly-off roster, created training session, and approved fuel claim');

    assert.strictEqual(adminErrors.length, 0, `Admin page errors: ${adminErrors.join('; ')}`);

    // =========================================================================
    // PART B: STAFF BROWSER VERIFICATION (Mobile Viewport 390x844)
    // =========================================================================
    const staffCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const staffPage = await staffCtx.newPage();
    const staffErrors = [];
    staffPage.on('pageerror', (err) => staffErrors.push(err.message));
    staffPage.on('response', async (res) => {
      if (res.status() >= 400) {
        let txt = '';
        try { txt = await res.text(); } catch (_) {}
        console.log(`  [Staff HTTP ${res.status()}] ${res.url()} => ${txt.slice(0, 200)}`);
      }
    });

    await staffPage.goto(`${BASE_URL}/staff`, { waitUntil: 'networkidle' });
    await staffPage.getByPlaceholder('10-digit mobile number').fill(suresh.phone);
    await staffPage.getByPlaceholder('4–6 digit PIN').fill('1234');
    await staffPage.getByRole('button', { name: 'Sign In' }).click();
    await staffPage.waitForSelector('text=Jobs', { timeout: 15000 });
    console.log(`  PASS [Staff]: Logged into /staff as ${suresh.name}`);

    await staffPage.goto(`${BASE_URL}/staff/jobs`, { waitUntil: 'networkidle' });
    await staffPage.getByRole('button', { name: 'Solar Visits' }).click();
    await staffPage.waitForSelector(`text=${cust.name}`, { timeout: 10000 });

    // Verify ZERO financial data is visible in Staff Solar Visits DOM
    const bodyText = await staffPage.locator('main').innerText();
    assert(!/invoice|outstanding|gst|salary|₹/i.test(bodyText), `Financial info leaked in staff solar UI: ${bodyText}`);
    assert(bodyText.includes('Installed Panels:'), 'Expected Installed Panels shown to staff');
    assert(bodyText.includes('Instructions:'), 'Expected work instructions shown to staff');
    await staffPage.screenshot({ path: path.join(SCREENSHOT_DIR, 'b6_staff_solar_visits.png'), fullPage: true });
    console.log('  PASS [Staff]: Assigned solar visit visible with panel count & instructions, zero financial info exposed');

    // Complete visit with photo upload + notes
    await staffPage.getByRole('button', { name: 'Complete Visit' }).first().click();
    await staffPage.waitForSelector('text=Complete Solar Visit', { timeout: 5000 });
    await staffPage.locator('input[type="file"]').setInputFiles(TINY_PNG_PATH);
    await staffPage.getByPlaceholder('e.g. All panels cleaned, inverter normal').fill('Cleaned 12 panels via E2E');
    await staffPage.getByRole('button', { name: 'Confirm Complete' }).click();
    await staffPage.waitForSelector('text=Solar visit completed', { timeout: 10000 });

    await staffPage.reload({ waitUntil: 'networkidle' });
    await staffPage.getByRole('button', { name: 'Solar Visits' }).click();
    await staffPage.waitForSelector('text=completed', { timeout: 10000 });
    await staffPage.screenshot({ path: path.join(SCREENSHOT_DIR, 'b6_staff_solar_completed.png'), fullPage: true });
    console.log('  PASS [Staff]: Uploaded completion proof photo, completed visit, status persisted across reload');

    // Cross-staff isolation test: Ramesh logs in and must NOT see Suresh's solar visit
    const rameshCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const rameshPage = await rameshCtx.newPage();
    await rameshPage.goto(`${BASE_URL}/staff`, { waitUntil: 'networkidle' });
    await rameshPage.getByPlaceholder('10-digit mobile number').fill(ramesh.phone);
    await rameshPage.getByPlaceholder('4–6 digit PIN').fill('5678');
    await rameshPage.getByRole('button', { name: 'Sign In' }).click();
    await rameshPage.waitForSelector('text=Jobs', { timeout: 15000 });
    await rameshPage.goto(`${BASE_URL}/staff/jobs`, { waitUntil: 'networkidle' });
    await rameshPage.getByRole('button', { name: 'Solar Visits' }).click();
    await rameshPage.waitForTimeout(1500);
    const rameshText = await rameshPage.locator('main').innerText();
    assert(!rameshText.includes(cust.name), `Cross-staff IDOR leak: Ramesh saw ${cust.name} solar visit!`);
    console.log('  PASS [Staff IDOR]: Cross-staff isolation verified — Ramesh cannot see Suresh solar visits');

    assert.strictEqual(staffErrors.length, 0, `Staff page errors: ${staffErrors.join('; ')}`);
    console.log('\n=== B6 Playwright Browser E2E Verification: ALL CHECKS PASSED ===\n');
  } finally {
    if (browser) await browser.close().catch(() => {});
    serverProc.kill();

    // Cleanup E2E created records on DB-DEV
    await db.query(`DELETE FROM public.fuel_claims WHERE id = $1`, [fuelClaim.id]).catch(() => {});
    await db.query(`DELETE FROM public.training_sessions WHERE title = 'E2E Solar Safety'`).catch(() => {});
    await db.query(`DELETE FROM public.staff_weekly_off_schedules WHERE staff_id = $1 AND created_by = 'admin'`, [suresh.id]).catch(() => {});
    const e2eQuotes = (await db.query(`SELECT id, contract_id FROM public.solar_quotes WHERE package_version_id IN (SELECT id FROM public.package_versions WHERE package_id = $1)`, [solarPkg.id])).rows;
    for (const q of e2eQuotes) {
      if (q.contract_id) {
        await db.query(`DELETE FROM public.solar_inspection_records WHERE contract_id = $1`, [q.contract_id]).catch(() => {});
        await db.query(`DELETE FROM public.solar_visit_addons WHERE contract_id = $1`, [q.contract_id]).catch(() => {});
        await db.query(`DELETE FROM public.work_occurrences WHERE contract_id = $1`, [q.contract_id]).catch(() => {});
        await db.query(`DELETE FROM public.contract_events WHERE contract_id = $1`, [q.contract_id]).catch(() => {});
      }
      await db.query(`UPDATE public.solar_quotes SET contract_id = NULL WHERE id = $1`, [q.id]).catch(() => {});
      await db.query(`DELETE FROM public.solar_quotes WHERE id = $1`, [q.id]).catch(() => {});
    }
    await db.query(`DELETE FROM public.solar_plan_slabs WHERE package_version_id IN (SELECT id FROM public.package_versions WHERE package_id = $1)`, [solarPkg.id]).catch(() => {});
    await db.query(`DELETE FROM public.package_items WHERE package_id = $1`, [solarPkg.id]).catch(() => {});
    if (createdSite) await db.query(`DELETE FROM public.solar_installations WHERE id = $1`, [site.id]).catch(() => {});
    await db.close().catch(() => {});
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
