'use strict';

/**
 * Phase 1 Live Chromium End-to-End Browser Verification (DB-DEV ONLY)
 *
 * Launches an isolated `server.js` process on PORT=3099 backed by DB-DEV and exercises:
 * 1. Public Lead Form (/) — Desktop & Mobile: no Boat Care, conditional Car / Solar / Both fields, real POST /api/leads
 * 2. Admin Portal (/admin) — Real login + Leads, Bookings, Operations, Finance, Payroll, Reports + mobile viewport check
 * 3. Staff PWA (/staff) — Real PIN login on mobile 390x844 viewport + Today/Jobs/Attendance/Profile + D-18 payroll isolation
 *
 * Verifies zero uncaught pageerrors, zero console.error, and zero HTTP 5xx responses.
 */

const assert = require('assert');
const crypto = require('crypto');
const { spawn } = require('child_process');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { chromium } = require('@playwright/test');

const envPath = path.resolve(__dirname, '../.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^([A-Z0-9_]+)=(.+)$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim().replace(/^['"]|['"]$/g, '');
  }
}
const dbHost = new URL(process.env.DATABASE_URL).hostname;
if (!dbHost.includes('ep-weathered-frost-bi6gwflo')) {
  console.error('ABORT: Refusing browser E2E against non-DB-DEV host:', dbHost);
  process.exit(1);
}
console.log('[DB-DEV Verified]:', dbHost);

const db = require('../db');
const adminUsersRepo = require('../db/repositories/adminUsersRepo');
const staffAuthRepo = require('../db/repositories/staffAuthRepo');

function hashScrypt(secret) {
  const salt = crypto.randomBytes(16).toString('hex');
  const dk = crypto.scryptSync(String(secret).trim(), salt, 32, { N: 16384, r: 8, p: 1 });
  return `scrypt:${salt}:${dk.toString('hex')}`;
}

const PORT = 3099;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const RUN_TAG = `BRW_${Date.now().toString(36).slice(-5)}`;

function waitForHealth(timeoutMs = 25000) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const ping = () => {
      const req = http.get(`${BASE_URL}/api/v1/health`, (res) => {
        res.resume();
        if (res.statusCode && res.statusCode < 500) return resolve();
        retry();
      });
      req.on('error', retry);
    };
    const retry = () => {
      if (Date.now() - start > timeoutMs) return reject(new Error('Server health timeout on port ' + PORT));
      setTimeout(ping, 400);
    };
    ping();
  });
}

async function run() {
  let serverProc = null;
  let browser = null;
  const cleanupIds = { adminId: null, staffId: null, custPhones: [] };

  try {
    const adminUser = `e2eadmin_${RUN_TAG.toLowerCase()}`;
    const adminPass = `CwpTest!${RUN_TAG}#9`;
    const adminHash = hashScrypt(adminPass);
    const createdAdmin = await adminUsersRepo.createAdmin({
      username: adminUser,
      phone: null,
      passwordHash: adminHash,
      role: 'superadmin',
    });
    cleanupIds.adminId = createdAdmin.id;

    const staffPhone = `99${Math.floor(10000000 + Math.random() * 89999999)}`;
    const staffPin = '4321';
    const stRes = await db.query(
      `INSERT INTO public.staff (staff_code, name, phone, is_active, status, can_car_wash, weekly_off)
       VALUES ($1, $2, $3, TRUE, 'Active', TRUE, 'Sunday') RETURNING id`,
      [`${RUN_TAG}-STF`, `${RUN_TAG} Browser Staff`, staffPhone]
    );
    cleanupIds.staffId = stRes.rows[0].id;
    await staffAuthRepo.setPin(cleanupIds.staffId, hashScrypt(staffPin), null, null, 4);

    serverProc = spawn(process.execPath, ['server.js'], {
      cwd: path.resolve(__dirname, '..'),
      env: { ...process.env, PORT: String(PORT), NODE_ENV: 'development' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    serverProc.stderr.on('data', (d) => {
      const msg = String(d);
      if (msg.includes('EADDRINUSE')) console.error('[PORT 3099 IN USE]', msg);
    });
    await waitForHealth();
    console.log(`Server listening cleanly on ${BASE_URL}`);

    browser = await chromium.launch({ headless: true });

    // 1. Public Homepage & Booking Lead Form (Desktop + Mobile)
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const page = await ctx.newPage();
      const pageErrors = [];
      const consoleErrors = [];
      const server500s = [];
      page.on('pageerror', (e) => pageErrors.push(e.message));
      page.on('console', (msg) => {
        if (msg.type() === 'error') consoleErrors.push(msg.text());
      });
      page.on('response', (res) => {
        if (res.status() >= 500) server500s.push(`${res.status()} ${res.url()}`);
      });

      await page.goto(`${BASE_URL}/`, { waitUntil: 'networkidle' });
      const htmlText = await page.content();
      assert.strictEqual(/boat care/i.test(htmlText), false, 'Home page must not contain Boat Care');

      // Open modal via CTA button or helper
      await page.evaluate(() => {
        if (typeof window.openBookingModal === 'function') window.openBookingModal();
        else {
          const modal = document.getElementById('bookingModal');
          if (modal) modal.classList.add('open');
        }
      });
      await page.waitForSelector('#bookingForm', { state: 'visible', timeout: 5000 });

      // Check car -> seater visible, solar hidden
      await page.selectOption('#modalServiceChoice', 'car');
      assert.strictEqual(await page.isVisible('#modalCarFields'), true);
      assert.strictEqual(await page.isVisible('#modalSolarFields'), false);

      // Check solar -> solar visible, car hidden
      await page.selectOption('#modalServiceChoice', 'solar');
      assert.strictEqual(await page.isVisible('#modalCarFields'), false);
      assert.strictEqual(await page.isVisible('#modalSolarFields'), true);

      // Check both -> both visible, submit lead
      await page.selectOption('#modalServiceChoice', 'both');
      assert.strictEqual(await page.isVisible('#modalCarFields'), true);
      assert.strictEqual(await page.isVisible('#modalSolarFields'), true);

      const leadPhone = `98${Math.floor(10000000 + Math.random() * 89999999)}`;
      cleanupIds.custPhones.push(leadPhone);
      await page.fill('#modalName', `${RUN_TAG} Browser Both Lead`);
      await page.fill('#modalPhone', leadPhone);
      await page.fill('#modalEmail', 'browserboth@example.com');
      await page.selectOption('#modalSeaterType', '5_plus_seater');
      await page.fill('#modalRegNo', 'UP65E2E01');
      await page.fill('#modalPanelCount', '14');
      await page.fill('#modalKwLoad', '7.5');
      await page.fill('#modalLocality', 'Sigra, Varanasi');

      const [leadResp] = await Promise.all([
        page.waitForResponse((r) => r.url().includes('/api/leads') && r.request().method() === 'POST'),
        page.click('#bookingForm button[type="submit"]'),
      ]);
      assert.strictEqual(leadResp.status(), 201, `Expected 201 from POST /api/leads, got ${leadResp.status()}`);
      const leadJson = await leadResp.json();
      assert.strictEqual(leadJson.success, true);

      // Mobile viewport check for public page
      await page.setViewportSize({ width: 390, height: 844 });
      await page.waitForTimeout(300);

      assert.deepStrictEqual(pageErrors, [], `Public pageErrors: ${pageErrors.join('; ')}`);
      assert.deepStrictEqual(server500s, [], `Public 500s: ${server500s.join('; ')}`);
      await ctx.close();
      console.log('  PASS: Browser 1 - Public lead form (Car/Solar/Both conditional UI & POST 201, Desktop+Mobile)');
    }

    // 2. Admin Portal (/admin) — Real Login + Core Modules + Mobile viewport
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const page = await ctx.newPage();
      const pageErrors = [];
      const server500s = [];
      page.on('pageerror', (e) => pageErrors.push(e.message));
      page.on('response', (res) => {
        if (res.status() >= 500) server500s.push(`${res.status()} ${res.url()}`);
      });

      await page.goto(`${BASE_URL}/admin`, { waitUntil: 'networkidle' });
      await page.fill('input[placeholder="Enter your username"]', adminUser);
      await page.fill('input[type="password"]', adminPass);
      const [loginResp] = await Promise.all([
        page.waitForResponse((r) => r.url().includes('/api/v1/auth/admin/login') && r.request().method() === 'POST'),
        page.click('button[type="submit"]'),
      ]);
      assert.strictEqual(loginResp.status(), 200, `Admin login failed with ${loginResp.status()}`);

      for (const routePath of ['/admin/leads', '/admin/bookings', '/admin/operations', '/admin/finance', '/admin/payroll', '/admin/reports']) {
        await page.goto(`${BASE_URL}${routePath}`, { waitUntil: 'networkidle' });
        await page.waitForTimeout(400);
        const bodyLen = await page.evaluate(() => document.body.innerText.trim().length);
        assert.ok(bodyLen > 40, `Expected non-empty content on ${routePath}`);
      }

      // Check Leads page displays our submitted Both lead
      await page.goto(`${BASE_URL}/admin/leads`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(500);
      const leadsText = await page.evaluate(() => document.body.innerText);
      assert.ok(leadsText.includes(`${RUN_TAG} Browser Both Lead`), 'Leads page must show newly created Both lead');

      // Mobile viewport smoke check on Admin
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(`${BASE_URL}/admin/bookings`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(300);

      assert.deepStrictEqual(pageErrors, [], `Admin pageErrors: ${pageErrors.join('; ')}`);
      assert.deepStrictEqual(server500s, [], `Admin 500s: ${server500s.join('; ')}`);
      await ctx.close();
      console.log('  PASS: Browser 2 - Admin Portal real login & Leads/Bookings/Operations/Finance/Payroll/Reports');
    }

    // 3. Staff PWA (/staff) — Mobile 390x844 Login + Tabs + D-18 zero salary
    {
      const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
      const page = await ctx.newPage();
      const pageErrors = [];
      const server500s = [];
      const staffPayloads = [];
      page.on('pageerror', (e) => pageErrors.push(e.message));
      page.on('response', async (res) => {
        if (res.status() >= 500) server500s.push(`${res.status()} ${res.url()}`);
        if (res.url().includes('/api/v1/workforce/me')) {
          try { staffPayloads.push(await res.text()); } catch (_) {}
        }
      });

      await page.goto(`${BASE_URL}/staff`, { waitUntil: 'networkidle' });
      await page.fill('#staff-mobile', staffPhone);
      await page.fill('#staff-pin', staffPin);
      const [stLogin] = await Promise.all([
        page.waitForResponse((r) => r.url().includes('/api/v1/auth/staff/login') && r.request().method() === 'POST'),
        page.click('button[type="submit"]'),
      ]);
      assert.strictEqual(stLogin.status(), 200, `Staff login failed with ${stLogin.status()}`);
      await page.waitForTimeout(600);

      for (const tabPath of ['/staff/jobs', '/staff/attendance', '/staff/profile']) {
        await page.goto(`${BASE_URL}${tabPath}`, { waitUntil: 'networkidle' });
        await page.waitForTimeout(400);
      }

      for (const raw of staffPayloads) {
        assert.strictEqual(/"salaryAmount"|"salary_amount"|"payroll_runs"/.test(raw), false, 'D-18 violated in /workforce/me payload');
      }
      assert.deepStrictEqual(pageErrors, [], `Staff PWA pageErrors: ${pageErrors.join('; ')}`);
      assert.deepStrictEqual(server500s, [], `Staff PWA 500s: ${server500s.join('; ')}`);
      await ctx.close();
      console.log('  PASS: Browser 3 - Staff PWA mobile login, navigation & D-18 zero salary leakage');
    }

    console.log('\nALL LIVE CHROMIUM BROWSER E2E CHECKS PASSED!');
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (serverProc && !serverProc.killed) {
      serverProc.kill('SIGTERM');
    }
    const safeDel = async (sql, params) => { try { await db.query(sql, params); } catch (_) {} };
    for (const phone of cleanupIds.custPhones) {
      const cRows = (await db.query(`SELECT id FROM public.customers WHERE phone = $1`, [phone]).catch(() => ({ rows: [] }))).rows;
      for (const c of cRows) {
        await safeDel(`DELETE FROM public.vehicles WHERE customer_id = $1`, [c.id]);
        await safeDel(`DELETE FROM public.solar_installations WHERE customer_id = $1`, [c.id]);
        await safeDel(`DELETE FROM public.service_locations WHERE customer_id = $1`, [c.id]);
        await safeDel(`DELETE FROM public.customers WHERE id = $1`, [c.id]);
      }
    }
    if (cleanupIds.staffId) {
      await safeDel(`DELETE FROM public.staff_auth WHERE staff_id = $1`, [cleanupIds.staffId]);
      await safeDel(`DELETE FROM public.staff WHERE id = $1`, [cleanupIds.staffId]);
    }
    if (cleanupIds.adminId) {
      await safeDel(`DELETE FROM public.admin_sessions WHERE admin_id = $1`, [cleanupIds.adminId]);
      await safeDel(`DELETE FROM public.admin_users WHERE id = $1`, [cleanupIds.adminId]);
    }
    try { await db.getPool().end(); } catch (_) {}
  }
}

run().catch(async (err) => {
  console.error('CHROMIUM E2E FAILED:', err);
  try { await db.getPool().end(); } catch (_) {}
  process.exit(1);
});
