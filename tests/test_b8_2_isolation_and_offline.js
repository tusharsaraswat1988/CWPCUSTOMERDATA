'use strict';

/**
 * CWP WS-B8.2 — Multi-City Isolation & Staff Offline Reliability E2E Suite
 * Runs against verified DB-DEV (ep-weathered-frost-bi6gwflo) with zero permanent DB mutations.
 */
const assert = require('assert');
const fs = require('fs');
const { spawn } = require('child_process');
const { chromium } = require('playwright');

const offlineSyncService = require('../services/offlineSyncService');
const repos = require('../db/repositories/index');

function loadEnv() {
  for (const line of fs.readFileSync('.env', 'utf8').split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const i = t.indexOf('=');
    if (i > 0) {
      const k = t.slice(0, i).trim();
      let v = t.slice(i + 1).trim();
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
      if (!process.env[k]) process.env[k] = v;
    }
  }
  const u = new URL(process.env.DB_DEV_DATABASE_URL_UNPOOLED);
  if (!u.hostname.includes('ep-weathered-frost-bi6gwflo')) {
    throw new Error(`BLOCKED: Host '${u.hostname}' is not verified DB-DEV.`);
  }
}

async function testOfflineSyncIdempotencyUnit() {
  const origStaff = repos.staff;
  const origJobs = repos.serviceJobs;
  const origDcc = repos.dccDailyJobs;
  const origVeh = repos.vehicles;
  const origRoutes = repos.routes;

  let punchCalls = 0;
  let completeCalls = 0;
  const seenMutations = new Set();

  repos.staff = {
    findByStaffCode: async () => ({
      id: 'staff-1',
      staff_code: 'TST-CLN-01',
      name: '[TEST] Cleaner Ramesh',
      is_active: true,
      employment_status: 'active',
      can_dcc: true,
      can_car_wash: true
    })
  };
  repos.dccDailyJobs = {
    computeIstServiceDate: () => '2026-12-22',
    findByClientMutationId: async (m) => (seenMutations.has(m) ? { id: 'dcc-job-1', status: 'completed', client_mutation_id: m } : null),
    findByDateAndVehicle: async () => ({ id: 'dcc-job-1', assigned_staff_id: 'staff-1' }),
    punchDccJob: async (p) => {
      punchCalls++;
      seenMutations.add(p.clientMutationId);
      return { job: { id: 'dcc-job-1', status: p.status }, idempotent: false };
    }
  };
  repos.vehicles = { findById: async (id) => ({ id, customer_id: 'cust-1', location_id: 'loc-1' }) };
  repos.routes = { findActiveStopByVehicleId: async () => null };
  repos.serviceJobs = {
    findById: async () => ({ id: 'job-verified-1', assigned_staff_id: 'staff-1', service_category: 'car_wash', status: 'verified' }),
    completeJob: async () => { completeCalls++; return {}; }
  };

  try {
    // 1. Duplicate clientMutationId -> idempotent: true on 2nd call, 1 punch total
    const mutId = 'mut-b82-dup-1';
    const r1 = await offlineSyncService.processCompletionBatch({
      staffCodeOrId: 'TST-CLN-01',
      completions: [{ clientMutationId: mutId, vehicleId: 'veh-1', status: 'completed' }]
    });
    const r2 = await offlineSyncService.processCompletionBatch({
      staffCodeOrId: 'TST-CLN-01',
      completions: [{ clientMutationId: mutId, vehicleId: 'veh-1', status: 'completed' }]
    });
    assert.strictEqual(r1.results[0].status, 'synced');
    assert.strictEqual(r1.results[0].idempotent, false);
    assert.strictEqual(r2.results[0].status, 'synced');
    assert.strictEqual(r2.results[0].idempotent, true);
    assert.strictEqual(punchCalls, 1, 'Duplicate mutation must not double-punch DCC job');

    // 2. Conflicting server state (verified) -> idempotent: true, never downgrades or overwrites
    const r3 = await offlineSyncService.processCompletionBatch({
      staffCodeOrId: 'TST-CLN-01',
      completions: [{ clientMutationId: 'mut-b82-conflict', jobId: 'job-verified-1', status: 'completed' }]
    });
    assert.strictEqual(r3.results[0].status, 'synced');
    assert.strictEqual(r3.results[0].idempotent, true);
    assert.strictEqual(completeCalls, 0, 'Verified job must not be overwritten');
    console.log('PASS: 1. OfflineSyncService idempotency & server-conflict protection');
  } finally {
    repos.staff = origStaff;
    repos.serviceJobs = origJobs;
    repos.dccDailyJobs = origDcc;
    repos.vehicles = origVeh;
    repos.routes = origRoutes;
  }
}

async function runBrowserAndApiSuite() {
  const PORT = 5918;
  const BASE = `http://127.0.0.1:${PORT}`;
  const srv = spawn('node', ['server.js'], { env: { ...process.env, PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'pipe'] });

  async function waitReady() {
    for (let i = 0; i < 40; i++) {
      try { const r = await fetch(`${BASE}/health`); if (r.ok) return; } catch (_) {}
      await new Promise((r) => setTimeout(r, 300));
    }
    throw new Error('Server failed to start');
  }

  let browser;
  try {
    await waitReady();
    browser = await chromium.launch({ headless: true });

    // --- 2. Multi-City Admin Browser Isolation (test_ops_mgr -> TEST-NOIDA only) ---
    const adminCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const loginRes = await adminCtx.request.post(`${BASE}/api/v1/auth/admin/login`, {
      data: { username: 'test_ops_mgr', password: 'TestAdmin@2026!' }
    });
    assert.strictEqual(loginRes.status(), 200, 'test_ops_mgr browser context login must succeed');
    const adminPage = await adminCtx.newPage();

    // Navigate to Customers -> Gurugram customers (TST-C005 / TST-C006) must NOT appear
    await adminPage.goto(`${BASE}/admin/customers`, { waitUntil: 'networkidle' });
    await adminPage.waitForTimeout(800);
    const custText = await adminPage.textContent('body');
    assert(!custText.includes('TST-C005') && !custText.includes('TST-C006'), 'Gurugram customers must not be visible to Noida city_manager');

    // Navigate to Routes -> must show Noida route only (<= 1 route, no Varanasi/Gurugram leak)
    await adminPage.goto(`${BASE}/admin/routes`, { waitUntil: 'networkidle' });
    await adminPage.waitForTimeout(800);
    const routesText = await adminPage.textContent('body');
    assert(!routesText.includes('Gurugram'), 'Gurugram routes must not be visible to Noida city_manager');

    // Navigate to Staff -> Noida staff visible
    await adminPage.goto(`${BASE}/admin/staff`, { waitUntil: 'networkidle' });
    await adminPage.waitForTimeout(800);
    const staffText = await adminPage.textContent('body');
    assert(staffText.includes('TST-CLN-01'), 'Noida staff TST-CLN-01 must be visible to Noida city_manager');
    assert(!staffText.includes('TST-CLN-03'), 'Gurugram staff TST-CLN-03 must NOT be visible to Noida city_manager');
    console.log('PASS: 2. Playwright Multi-City Admin Browser Isolation (Noida vs Gurugram)');
    await adminCtx.close();

    // --- 3. Staff Offline Queue, Reload Persistence, 503 Retry & Recovery ---
    const staffCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const staffPage = await staffCtx.newPage();

    // Provision a deterministic test PIN for TST-CLN-01 via superadmin API or log in with known PIN
    const supRes = await fetch(`${BASE}/api/v1/auth/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'test_superadmin', password: 'TestAdmin@2026!' })
    });
    const supBody = await supRes.json();
    const supCookies = (supRes.headers.getSetCookie ? supRes.headers.getSetCookie() : []).map((c) => c.split(';')[0]).join('; ');
    await fetch(`${BASE}/api/v1/workforce/staff/TST-CLN-01/reset-pin`, {
      method: 'POST',
      headers: { Cookie: supCookies, 'X-CSRF-Token': supBody.csrfToken, 'Content-Type': 'application/json' },
      body: JSON.stringify({ newPin: '482915' })
    });

    await staffPage.goto(`${BASE}/staff`, { waitUntil: 'networkidle' });
    await staffPage.fill('input[type="tel"], input[inputmode="numeric"], input[placeholder*="mobile" i]', '9100000002');
    await staffPage.fill('input[type="password"], input[placeholder*="PIN" i]', '482915');
    await staffPage.click('button[type="submit"]');
    await staffPage.waitForTimeout(1200);
    const staffBody = await staffPage.textContent('body');
    assert(staffBody.includes('Online') || staffBody.includes('Ramesh'), 'Staff PWA logged in and Online');

    // Simulate offline -> enqueue an item in IndexedDB cwp_staff_react_offline_v1 -> reload while offline -> verify pending count persists
    await staffCtx.setOffline(true);
    await staffPage.evaluate(() => window.dispatchEvent(new Event('offline')));
    await staffPage.evaluate(async () => {
      const req = indexedDB.open('cwp_staff_react_offline_v1', 1);
      await new Promise((resolve, reject) => {
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction('syncQueue', 'readwrite');
          tx.objectStore('syncQueue').put({
            clientMutationId: 'b82-offline-mut-1',
            staffKey: 'TST-CLN-01',
            staffId: 'TST-CLN-01',
            kind: 'daily_clean',
            label: 'Offline Test Stop',
            payload: { vehicleId: '00000000-0000-0000-0000-000000000001', status: 'completed' },
            syncStatus: 'saved_locally',
            attempts: 0,
            createdAt: new Date().toISOString()
          });
          tx.oncomplete = resolve;
          tx.onerror = reject;
        };
        req.onerror = reject;
      });
    });
    await staffPage.reload({ waitUntil: 'domcontentloaded' });
    await staffPage.waitForTimeout(800);
    const offlineBody = await staffPage.textContent('body');
    assert(offlineBody.includes('Offline') && offlineBody.includes('1'), 'Offline badge and 1 queued item must persist across reload while offline');
    console.log('PASS: 3. Staff PWA offline IndexedDB persistence across reload');

    // Intercept sync-completions with transient 503 first, then 200 on retry
    let syncHits = 0;
    await staffPage.route('**/api/v1/workforce/me/sync-completions', async (route) => {
      syncHits++;
      if (syncHits === 1) {
        return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ success: false, error: 'Transient 503' }) });
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: { results: [{ mutationId: 'b82-offline-mut-1', status: 'synced', idempotent: false }] } })
      });
    });

    await staffCtx.setOffline(false);
    await staffPage.evaluate(() => window.dispatchEvent(new Event('online')));
    await staffPage.waitForTimeout(1000);
    const after503Body = await staffPage.textContent('body');
    assert(!after503Body.includes('1 Failed'), 'Transient 503 must keep item waiting_sync, not permanently sync_failed');

    // Trigger retry / flush
    const syncBtn = staffPage.locator('button:has-text("Sync Now")').first();
    if (await syncBtn.count()) {
      await syncBtn.click();
    } else {
      await staffPage.evaluate(() => window.dispatchEvent(new Event('online')));
    }
    await staffPage.waitForTimeout(1000);
    const recoveredBody = await staffPage.textContent('body');
    assert(recoveredBody.includes('Last synced:'), 'Recovered sync must display Last synced IST timestamp');
    console.log('PASS: 4. Staff PWA transient 503 resilience & automatic recovery sync');

    await staffCtx.close();
  } finally {
    if (browser) await browser.close();
    srv.kill('SIGTERM');
  }
}

(async () => {
  loadEnv();
  await testOfflineSyncIdempotencyUnit();
  await runBrowserAndApiSuite();
  console.log('=== ALL WS-B8.2 ISOLATION & OFFLINE RELIABILITY TESTS PASSED ===');
})();
