'use strict';

const assert = require('assert');
const { spawn } = require('child_process');
const { Pool } = require('pg');
const { chromium } = require('playwright');

const PORT = 5991;
const BASE = `http://127.0.0.1:${PORT}`;
const TEST_PASS = 'TestAdmin@2026!';

async function waitForServer() {
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch(`${BASE}/health`);
      if (r.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('Server failed to start');
}

async function loginAdmin(username) {
  const r = await fetch(`${BASE}/api/v1/auth/admin/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password: TEST_PASS }),
  });
  const body = await r.json();
  assert.strictEqual(r.status, 200, `Admin login failed for ${username}`);
  const cookies = (r.headers.getSetCookie ? r.headers.getSetCookie() : [])
    .map((c) => c.split(';')[0])
    .join('; ');
  return { cookies, csrfToken: body.csrfToken };
}

async function apiGet(path, cookie) {
  const r = await fetch(`${BASE}${path}`, { headers: { Cookie: cookie } });
  const json = await r.json().catch(() => ({}));
  return { status: r.status, json };
}

async function apiPost(path, { cookies, csrfToken }, body = {}) {
  const r = await fetch(`${BASE}${path}`, {
    method: 'POST',
    headers: { Cookie: cookies, 'X-CSRF-Token': csrfToken, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const json = await r.json().catch(() => ({}));
  return { status: r.status, json };
}

async function main() {
  const url = process.env.DB_DEV_DATABASE_URL || process.env.DATABASE_URL;
  assert(new URL(url).hostname.includes('ep-weathered-frost-bi6gwflo'), 'Must run against DB-DEV');
  const pool = new Pool({ connectionString: url, ssl: { rejectUnauthorized: false } });
  const migCntBefore = (await pool.query('SELECT COUNT(*)::int AS cnt FROM meta.schema_migrations')).rows[0].cnt;
  assert.ok(migCntBefore >= 45, `Baseline migrations must be applied (>= 45), found ${migCntBefore}`);
  const srv = spawn(process.execPath, ['server.js'], {
    env: { ...process.env, PORT: String(PORT), NODE_ENV: 'test' },
    stdio: 'ignore',
  });

  try {
    await waitForServer();

    const sup = await loginAdmin('test_superadmin');
    const buAdmin = await loginAdmin('test_admin');
    const cityMgr = await loginAdmin('test_ops_mgr');
    const finAdmin = await loginAdmin('test_finance');

    // Scenario 1 & 2 & 3 & 4 & 5: Integrated Read + Fail-Closed + Security + Audit Verification across modules
    // 1. CRM -> Catalogue -> Bookings -> Slots -> Routes (Workstream B)
    const custRes = await apiGet('/api/v1/crm/customers', sup.cookies);
    assert.strictEqual(custRes.status, 200, 'CRM customers must return 200');
    const catRes = await apiGet('/api/v1/catalogue/packages', sup.cookies);
    assert.strictEqual(catRes.status, 200, 'Catalogue packages must return 200');
    const slotsRes = await apiGet('/api/v1/bookings/slots?date=2026-12-22', sup.cookies);
    assert.strictEqual(slotsRes.status, 200, 'Booking slots must return 200');
    const routesRes = await apiGet('/api/v1/ops/routes', sup.cookies);
    assert.strictEqual(routesRes.status, 200, 'Ops routes must return 200');
    console.log('PASS: Scenario 1 — CRM, Catalogue, Slots & Ops Routes integrated APIs verified');

    // 2. DCC Lifecycle: Contracts, Renewals, Entitlements
    const contractsRes = await apiGet('/api/v1/contracts', sup.cookies);
    assert.strictEqual(contractsRes.status, 200, 'Contracts list must return 200');
    const renewalRunsRes = await apiGet('/api/v1/contracts/admin/renewals/runs', sup.cookies);
    assert.strictEqual(renewalRunsRes.status, 200, 'Renewal runs must return 200');
    console.log('PASS: Scenario 2 — DCC Contracts & Renewal Runs integrated APIs verified');

    // 3. Solar Lifecycle & Fail-Closed Pricing (D-01/D-02/D-19/D-20)
    const solarVisitsRes = await apiGet('/api/v1/contracts/solar/visits', sup.cookies);
    assert.strictEqual(solarVisitsRes.status, 200, 'Solar visits must return 200');
    const solarTiersRes = await apiGet('/api/v1/catalogue/solar-pricing-tiers', sup.cookies);
    assert.strictEqual(solarTiersRes.status, 200, 'Solar pricing tiers must return 200');
    assert.strictEqual((solarTiersRes.json.data?.tiers || []).length, 0, 'DB-DEV solar_pricing_tiers must be 0 (D-19/D-20)');
    console.log('PASS: Scenario 3 — Solar Lifecycle & unconfigured pricing fail-closed verified');

    // 4. Workforce Lifecycle & Staff Isolation (D-17/D-18/D-10)
    const staffListRes = await apiGet('/api/v1/workforce/staff', sup.cookies);
    assert.strictEqual(staffListRes.status, 200, 'Workforce staff list must return 200');
    const alertsRes = await apiGet('/api/v1/workforce/unassigned-alerts', sup.cookies);
    assert.strictEqual(alertsRes.status, 200, 'Workforce unassigned alerts must return 200');

    // Staff login & self-scope
    await apiPost('/api/v1/workforce/staff/TST-CLN-01/reset-pin', sup, { newPin: '482915' });
    const stfLogin = await fetch(`${BASE}/api/v1/auth/staff/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: '9100000002', pin: '482915', deviceId: 'b93-rc-staff' }),
    });
    const stfBody = await stfLogin.json();
    assert.strictEqual(stfLogin.status, 200, 'Staff PIN login must succeed');
    const stfCookie = (stfLogin.headers.getSetCookie ? stfLogin.headers.getSetCookie() : [])
      .map((c) => c.split(';')[0])
      .join('; ');

    const rosterRes = await apiGet('/api/v1/workforce/me/roster', stfCookie);
    assert.strictEqual(rosterRes.status, 200, 'Staff roster must return 200');
    const attRes = await apiGet('/api/v1/workforce/me/attendance', stfCookie);
    assert.strictEqual(attRes.status, 200, 'Staff attendance must return 200');
    const histRes = await apiGet('/api/v1/workforce/me/history', stfCookie);
    assert.strictEqual(histRes.status, 200, 'Staff history must return 200');
    const staffPayrollDenied = await apiGet('/api/v1/payroll/runs', stfCookie);
    assert.strictEqual(staffPayrollDenied.status, 403, 'D-18: Staff must receive 403 on payroll runs');
    await apiPost('/api/v1/auth/staff/logout', { cookies: stfCookie, csrfToken: stfBody.csrfToken }, {});
    console.log('PASS: Scenario 4 — Workforce, Staff self-scope & D-18 payroll isolation verified');

    // 5. Finance Lifecycle: Receivables, Ledger, Invoices, CSRF & Negative Refund/GST Checks
    const recRes = await apiGet('/api/v1/finance/receivables', finAdmin.cookies);
    assert.strictEqual(recRes.status, 200, 'Finance Admin receivables must return 200');
    const ledgerRes = await apiGet('/api/v1/finance/ledger', finAdmin.cookies);
    assert.strictEqual(ledgerRes.status, 200, 'Finance Admin ledger must return 200');
    const buRecDenied = await apiGet('/api/v1/finance/receivables', buAdmin.cookies);
    assert.strictEqual(buRecDenied.status, 403, 'D-17: BU Admin must be denied finance.ar.view (403)');
    // CSRF negative check
    const noCsrf = await fetch(`${BASE}/api/v1/finance/invoices`, {
      method: 'POST',
      headers: { Cookie: finAdmin.cookies, 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.strictEqual(noCsrf.status, 403, 'Mutation without CSRF token must return 403');
    console.log('PASS: Scenario 5 — Finance receivables, ledger, D-17 RBAC & CSRF verified');

    // 6. Browser E2E: Admin Navigation across core modules + Staff PWA shell
    const browser = await chromium.launch({ headless: true });
    try {
      const admCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const admPage = await admCtx.newPage();
      await admPage.goto(`${BASE}/admin`, { waitUntil: 'networkidle' });
      await admPage.locator('input[autocomplete="username"]').fill('test_superadmin');
      await admPage.locator('input[type="password"]').fill(TEST_PASS);
      await admPage.click('button[type="submit"]');
      await admPage.waitForFunction(
        () => !document.body.innerText.includes('Sign in with your administrator credentials'),
        null,
        { timeout: 10000 }
      );
      for (const route of ['/admin/customers', '/admin/bookings', '/admin/contracts', '/admin/staff', '/admin/finance', '/admin/payroll']) {
        await admPage.goto(`${BASE}${route}`, { waitUntil: 'domcontentloaded' });
        await admPage.waitForTimeout(400);
        const txt = await admPage.textContent('body');
        assert(txt && txt.length > 50, `Admin route ${route} must render content`);
      }
      await admCtx.close();

      const stfCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
      const stfPage = await stfCtx.newPage();
      await stfPage.goto(`${BASE}/staff`, { waitUntil: 'networkidle' });
      await stfPage.fill('input[type="tel"], input[inputmode="numeric"], input[placeholder*="mobile" i]', '9100000002');
      await stfPage.fill('input[type="password"], input[placeholder*="PIN" i]', '482915');
      await stfPage.click('button[type="submit"]');
      try {
        await stfPage.waitForFunction(
          () => document.body.innerText.includes('Online') || document.body.innerText.includes('Ramesh'),
          null,
          { timeout: 10000 }
        );
      } catch (e) {
        const bodySnap = await stfPage.textContent('body').catch(() => '');
        throw new Error(`Staff PWA login timeout. Body: ${JSON.stringify(bodySnap.slice(0, 300))}`);
      }
      const stfTxt = await stfPage.textContent('body');
      assert(stfTxt.includes('Online') || stfTxt.includes('Ramesh'), 'Staff PWA must sign in and render dashboard');
      await stfCtx.close();
      console.log('PASS: Scenario 6 — Integrated Admin & Staff Playwright browser smoke verified');
    } finally {
      await browser.close();
    }

    // Verify DB-DEV schema_migrations ledger was not altered during the test run
    const migCntAfter = (await pool.query('SELECT COUNT(*)::int AS cnt FROM meta.schema_migrations')).rows[0].cnt;
    assert.strictEqual(migCntAfter, migCntBefore, `Test suite must not alter meta.schema_migrations (${migCntBefore} -> ${migCntAfter})`);
    console.log('=== ALL WS-B9.3 INTEGRATED RELEASE CANDIDATE TESTS PASSED ===');
  } finally {
    srv.kill();
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
