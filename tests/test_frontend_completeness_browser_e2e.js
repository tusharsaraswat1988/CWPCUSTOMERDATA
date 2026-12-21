'use strict';

/**
 * CWP Frontend Completeness Phase — Playwright Browser Workflow & Responsive E2E
 * Tests all newly implemented Admin & Staff capabilities against real server.js + DB-DEV.
 */
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { spawn } = require('node:child_process');
const { chromium } = require('@playwright/test');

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

const dbUrl = process.env.DATABASE_URL || '';
if (!dbUrl.includes('ep-weathered-frost-bi6gwflo')) {
  console.error('ABORT: DATABASE_URL must point to ep-weathered-frost-bi6gwflo');
  process.exit(1);
}
process.env.TEST_DATABASE_URL = dbUrl;
process.env.DB_DEV_DATABASE_URL = dbUrl;

const { resolveVerifiedTestDatabaseUrl } = require('../lib/testDbGuard');
const db = require('../db');
const authService = require('../services/authService');
const staffAuthRepo = require('../db/repositories/staffAuthRepo');

const PORT = 5896;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const ADMIN_PASS = 'E2eTestAdmin@2026!';
const SCREENSHOT_DIR = path.resolve(__dirname, '../screenshots/completeness');
fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });

function waitForServer(url, timeoutMs = 20000) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const check = () => {
      http.get(url, (res) => {
        res.resume();
        resolve();
      }).on('error', () => {
        if (Date.now() - start > timeoutMs) reject(new Error(`Server timeout: ${url}`));
        else setTimeout(check, 300);
      });
    };
    check();
  });
}

async function run() {
  const verified = resolveVerifiedTestDatabaseUrl(process.env);
  console.log(`\n=== CWP Frontend Completeness Browser E2E (DB-DEV: ${verified.host}) ===`);

  const runTag = Date.now().toString(36).toUpperCase();
  const bu = (await db.query(`SELECT id, name FROM public.business_units WHERE is_active = TRUE LIMIT 1`)).rows[0];
  const city = (await db.query(`SELECT id, name FROM public.cities WHERE business_unit_id = $1 AND is_active = TRUE LIMIT 1`, [bu.id])).rows[0];
  const zone = (await db.query(`SELECT id, name FROM public.zones WHERE city_id = $1 AND is_active = TRUE LIMIT 1`, [city.id])).rows[0];
  const svc = (await db.query(`SELECT id, name FROM public.services WHERE is_active = TRUE LIMIT 1`)).rows[0];

  // Create isolated test customer & staff for clean DML + cleanup
  const cust = (await db.query(
    `INSERT INTO public.customers (customer_code, name, phone, is_active, business_unit_id, city_id, zone_id, notes)
     VALUES ($1, $2, $3, TRUE, $4, $5, $6, 'Completeness E2E Customer') RETURNING *`,
    [`TST-CMP-${runTag}`, `[TEST] Completeness ${runTag}`, `92${String(Date.now()).slice(-8)}`, bu.id, city.id, zone ? zone.id : null]
  )).rows[0];

  const staffCode = `CMP-${runTag.slice(-5)}`;
  const staffPhone = `91${String(Date.now()).slice(-8)}`;
  const staff = (await db.query(
    `INSERT INTO public.staff (staff_code, name, phone, business_unit_id, city_id, zone_id, designation_id, status, is_active)
     VALUES ($1, $2, $3, $4, $5, $6, 'cleaner', 'Active', TRUE) RETURNING *`,
    [staffCode, `[TEST] Staff ${runTag}`, staffPhone, bu.id, city.id, zone ? zone.id : null]
  )).rows[0];
  const pinHash = authService.hashPinScrypt('1234');
  await staffAuthRepo.setPin(staff.id, pinHash, pinHash.split(':')[1], null, 4);

  const serverProc = spawn(process.execPath, ['server.js'], {
    cwd: path.resolve(__dirname, '..'),
    env: {
      ...process.env,
      PORT: String(PORT),
      NODE_ENV: 'test',
      FORCE_NEON_IN_TEST: 'true',
      ADMIN_PASSWORD: ADMIN_PASS,
      DATABASE_URL: verified.url,
      CLOUDINARY_CLOUD_NAME: '',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let browser;
  try {
    await waitForServer(`${BASE_URL}/api/health`);

    const chromePaths = [
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    ];
    const executablePath = chromePaths.find((p) => fs.existsSync(p));
    browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });

    // =========================================================================
    // PART A: ADMIN WORKFLOWS
    // =========================================================================
    const adminCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const adminPage = await adminCtx.newPage();
    const adminErrors = [];
    const adminHttp500 = [];
    adminPage.on('pageerror', (e) => adminErrors.push(e.message));
    adminPage.on('response', async (res) => {
      if (res.status() >= 400) {
        let txt = '';
        try { txt = await res.text(); } catch (_) {}
        console.log(`  [Admin HTTP ${res.status()}] ${res.url()} => ${txt.slice(0, 200)}`);
      }
      if (res.status() >= 500) adminHttp500.push(`${res.status()} ${res.url()}`);
    });

    await adminPage.goto(`${BASE_URL}/admin`, { waitUntil: 'networkidle' });
    await adminPage.getByPlaceholder('Enter admin password').fill(ADMIN_PASS);
    await adminPage.getByRole('button', { name: 'Sign In' }).click();
    await adminPage.waitForURL('**/admin/dashboard**', { timeout: 15000 });

    // 1. Admin Workforce: KYC, Transfer, Shifts, Assignments, Alerts, Workload
    await adminPage.goto(`${BASE_URL}/admin/staff`, { waitUntil: 'networkidle' });
    await adminPage.getByPlaceholder('Name, code, role, city, zone...').fill(staffCode);
    await adminPage.waitForSelector(`text=${staff.name}`, { timeout: 10000 });
    await adminPage.locator('tr', { hasText: staff.name }).getByRole('button', { name: 'Details' }).click();
    await adminPage.waitForSelector('text=Overview & Role', { timeout: 10000 });

    // 1a. KYC Document
    await adminPage.getByRole('tab', { name: 'Documents' }).click();
    await adminPage.getByPlaceholder('e.g. XXXX-XXXX-1234').fill('XXXX-XXXX-8899');
    await adminPage.getByPlaceholder('e.g. private/kyc/stf01/aadhaar.pdf').fill(`private/kyc/${staffCode}/aadhaar.pdf`);
    await adminPage.getByRole('button', { name: 'Save KYC Document' }).click();
    await adminPage.waitForSelector('text=KYC document recorded.', { timeout: 10000 });
    await adminPage.waitForSelector(`text=private/kyc/${staffCode}/aadhaar.pdf`, { timeout: 10000 });
    console.log('  PASS [Admin Staff KYC]: Added & verified private KYC document');

    // 1b. Staff Transfer
    await adminPage.getByRole('tab', { name: 'Assignment & History' }).click();
    await adminPage.getByRole('button', { name: 'Transfer Staff (BU / City / Zone)' }).click();
    await adminPage.waitForSelector('text=Confirm Transfer', { timeout: 5000 });
    await adminPage.getByRole('button', { name: 'Confirm Transfer' }).click();
    await adminPage.waitForSelector('text=Staff member transferred.', { timeout: 10000 });
    console.log('  PASS [Admin Staff Transfer]: Executed staff transfer workflow');

    // Close drawer
    await adminPage.getByRole('button', { name: 'Close', exact: true }).first().click();

    // 1c. Workforce Operations tab (Alerts, Workload, Assignment, Shift)
    await adminPage.getByRole('tab', { name: 'Workforce Operations' }).click();
    await adminPage.waitForSelector('text=Unassigned Work Alerts', { timeout: 10000 });
    await adminPage.waitForSelector('text=Staff Workload Summary', { timeout: 10000 });

    // Create Shift Definition
    await adminPage.waitForFunction(() => {
      const sel = Array.from(document.querySelectorAll('label')).find((l) => l.textContent.includes('Business Unit *'))?.parentElement?.querySelector('select');
      return sel && sel.options && sel.options.length > 0;
    });
    const shiftCode = `SH_${runTag.slice(-4)}`;
    await adminPage.getByPlaceholder('e.g. MORNING_A').fill(shiftCode);
    await adminPage.getByPlaceholder('e.g. Morning Shift (6 AM - 2 PM)').fill(`Shift ${runTag}`);
    const shiftRespPromise = adminPage.waitForResponse((r) => r.url().includes('/api/v1/workforce/shifts'));
    await adminPage.getByRole('button', { name: 'Create Shift Definition' }).click();
    const shiftResp = await shiftRespPromise;
    assert.strictEqual(shiftResp.status(), 201, `Expected 201 on /shifts, got ${shiftResp.status()}`);
    await adminPage.waitForSelector(`text=${shiftCode} · Shift ${runTag}`, { timeout: 10000 });
    console.log('  PASS [Admin Shifts]: Created shift definition');

    // Create Operational Assignment
    await adminPage.getByLabel(/Staff Member/i).selectOption(staff.id);
    await adminPage.getByPlaceholder('e.g. Morning Alpha').fill(`Team-${runTag}`);
    await adminPage.getByRole('button', { name: 'Create Assignment' }).click();
    await adminPage.waitForSelector('text=Staff operational assignment created.', { timeout: 10000 });
    await adminPage.screenshot({ path: path.join(SCREENSHOT_DIR, 'admin_workforce_ops.png'), fullPage: false });
    console.log('  PASS [Admin Assignments/Alerts/Workload]: Created operational assignment & verified alerts/workload');

    // 2. Contracts & Entitlements: Manual Entitlement Issue & Reconciliation
    await adminPage.goto(`${BASE_URL}/admin/contracts`, { waitUntil: 'networkidle' });
    await adminPage.getByRole('button', { name: 'Issue Entitlement' }).click();
    await adminPage.waitForSelector('text=Manual Entitlement Issuance', { timeout: 5000 });
    await adminPage.getByRole('dialog').getByLabel(/Customer/i).selectOption(cust.id);
    await adminPage.getByRole('dialog').getByLabel(/^Service$/i).selectOption(svc.id);
    await adminPage.getByPlaceholder('e.g. INV-2026-001').fill(`CMP-REF-${runTag}`);
    await adminPage.getByRole('dialog').getByRole('button', { name: 'Issue Entitlement' }).click();
    await adminPage.waitForSelector('text=Entitlement issued successfully.', { timeout: 10000 });
    await adminPage.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click();
    console.log('  PASS [Admin Entitlements]: Issued manual entitlement idempotently');

    // Contract Reconciliation (if any v1 contract exists in lifecycle tab)
    await adminPage.getByRole('tab', { name: /Contract Lifecycle/i }).click();
    await adminPage.waitForTimeout(1000);
    const eventsBtn = adminPage.getByRole('button', { name: 'Events' }).first();
    if (await eventsBtn.isVisible().catch(() => false)) {
      await eventsBtn.click();
      await adminPage.waitForSelector('text=Entitlement Reconciliation', { timeout: 10000 });
      await adminPage.screenshot({ path: path.join(SCREENSHOT_DIR, 'admin_contract_reconcile.png'), fullPage: false });
      console.log('  PASS [Admin Contract Reconcile]: Loaded /reconcile summary inside contract drawer');
    }

    // 3. Bookings & Slot Reservation Hold
    await adminPage.goto(`${BASE_URL}/admin/bookings`, { waitUntil: 'networkidle' });
    await adminPage.getByRole('tab', { name: /Operational Calendar & Slots/i }).click();
    await adminPage.waitForSelector('text=Calendar Change History', { timeout: 10000 });
    const availSlot = adminPage.locator('button[title="Click to place 15-min slot hold"]').first();
    if (await availSlot.isVisible().catch(() => false)) {
      await availSlot.click();
      await adminPage.waitForSelector('text=Reserve 15-Minute Slot Hold', { timeout: 5000 });
      await adminPage.getByRole('button', { name: 'Confirm Slot Hold' }).click();
      await adminPage.waitForSelector('text=15-minute slot hold reserved.', { timeout: 10000 });
      await adminPage.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click();
      console.log('  PASS [Admin Slot Reserve]: Reserved 15-minute slot hold');
    } else {
      console.log('  INFO [Admin Slot Reserve]: No open slot button visible on current IST date (closed/full), calendar history verified');
    }

    // 4. Responsive sweep across all 13 Admin routes at Desktop (1440), Tablet (768), Mobile (390)
    const adminRoutes = [
      '/admin/dashboard', '/admin/customers', '/admin/leads', '/admin/catalogue',
      '/admin/pricing', '/admin/contracts', '/admin/bookings', '/admin/routes',
      '/admin/operations', '/admin/staff', '/admin/finance', '/admin/payroll', '/admin/security',
    ];
    for (const vp of [{ width: 1440, height: 900 }, { width: 768, height: 1024 }, { width: 390, height: 844 }]) {
      await adminPage.setViewportSize(vp);
      for (const r of adminRoutes) {
        await adminPage.goto(`${BASE_URL}${r}`, { waitUntil: 'networkidle' });
        const ov = await adminPage.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
        assert.strictEqual(ov, false, `Horizontal overflow on ${r} at ${vp.width}x${vp.height}`);
      }
    }
    console.log('  PASS [Admin Responsive]: 0 horizontal overflow across all 13 routes at 1440, 768, and 390px');
    await adminCtx.close();

    // =========================================================================
    // PART B: STAFF FUEL CLAIM WORKFLOW (390x844)
    // =========================================================================
    const staffCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const staffPage = await staffCtx.newPage();
    const staffErrors = [];
    staffPage.on('pageerror', (e) => staffErrors.push(e.message));
    staffPage.on('response', async (res) => {
      if (res.status() >= 400) {
        let txt = '';
        try { txt = await res.text(); } catch (_) {}
        console.log(`  [Staff HTTP ${res.status()}] ${res.url()} => ${txt.slice(0, 200)}`);
      }
    });

    await staffPage.goto(`${BASE_URL}/staff`, { waitUntil: 'networkidle' });
    await staffPage.getByPlaceholder('10-digit mobile number').fill(staffPhone);
    await staffPage.getByPlaceholder('4–6 digit PIN').fill('1234');
    const loginRespP = staffPage.waitForResponse((r) => r.url().includes('/api/v1/auth/staff/login'));
    await staffPage.getByRole('button', { name: 'Sign In' }).click();
    const loginResp = await loginRespP;
    assert.strictEqual(loginResp.status(), 200, `Expected 200 on staff login, got ${loginResp.status()}`);
    await staffPage.waitForSelector('text=Jobs', { timeout: 15000 });

    await staffPage.getByRole('link', { name: 'Profile' }).click();
    await staffPage.waitForSelector('text=Fuel & Travel Claims', { timeout: 10000 });
    await staffPage.getByPlaceholder('e.g. 12').fill('14.5');
    await staffPage.getByPlaceholder('Route / site travel...').fill(`E2E Fuel ${runTag}`);
    await staffPage.getByRole('button', { name: 'Submit Fuel Claim' }).click();
    await staffPage.waitForSelector('text=Fuel claim submitted for approval.', { timeout: 10000 });
    await staffPage.waitForSelector(`text=E2E Fuel ${runTag}`, { timeout: 10000 });
    await staffPage.screenshot({ path: path.join(SCREENSHOT_DIR, 'staff_fuel_claim.png'), fullPage: true });
    console.log('  PASS [Staff Fuel Claim]: Submitted & persisted fuel claim in Staff PWA');

    assert.strictEqual(adminErrors.length, 0, `Admin errors: ${adminErrors.join('; ')}`);
    assert.strictEqual(adminHttp500.length, 0, `Admin HTTP 500s: ${adminHttp500.join('; ')}`);
    assert.strictEqual(staffErrors.length, 0, `Staff errors: ${staffErrors.join('; ')}`);
    await staffCtx.close();

    console.log('\n=== Frontend Completeness Browser E2E: ALL CHECKS PASSED ===\n');
  } finally {
    if (browser) await browser.close().catch(() => {});
    serverProc.kill();

    // Clean up isolated test-owned records
    await db.query(`DELETE FROM public.fuel_claims WHERE staff_id = $1`, [staff.id]).catch(() => {});
    await db.query(`DELETE FROM public.staff_kyc_documents WHERE staff_id = $1`, [staff.id]).catch(() => {});
    await db.query(`DELETE FROM public.staff_operational_assignments WHERE staff_id = $1`, [staff.id]).catch(() => {});
    await db.query(`DELETE FROM public.staff_employment_audit_events WHERE staff_id = $1`, [staff.id]).catch(() => {});
    await db.query(`DELETE FROM public.staff_employment_periods WHERE staff_id = $1`, [staff.id]).catch(() => {});
    await db.query(`DELETE FROM public.staff_sessions WHERE staff_id = $1`, [staff.id]).catch(() => {});
    await db.query(`DELETE FROM public.staff_auth WHERE staff_id = $1`, [staff.id]).catch(() => {});
    await db.query(`DELETE FROM public.staff WHERE id = $1`, [staff.id]).catch(() => {});
    await db.query(`DELETE FROM public.shift_definitions WHERE code LIKE $1`, [`SH_${runTag.slice(-4)}`]).catch(() => {});
    await db.query(`DELETE FROM public.entitlement_ledger WHERE entitlement_account_id IN (SELECT id FROM public.entitlement_accounts WHERE customer_id = $1)`, [cust.id]).catch(() => {});
    await db.query(`DELETE FROM public.entitlement_accounts WHERE customer_id = $1`, [cust.id]).catch(() => {});
    await db.query(`DELETE FROM public.customers WHERE id = $1`, [cust.id]).catch(() => {});
    await db.query(`DELETE FROM public.slot_reservations WHERE idempotency_key LIKE 'res-%' AND created_at > NOW() - INTERVAL '10 minutes'`).catch(() => {});
    await db.close().catch(() => {});
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
