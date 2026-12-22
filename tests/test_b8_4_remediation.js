'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { chromium } = require('playwright');

const PORT = 5989;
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

async function loginAdmin(username, password = TEST_PASS) {
  const r = await fetch(`${BASE}/api/v1/auth/admin/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  const body = await r.json();
  assert.strictEqual(r.status, 200, `Admin login failed for ${username}: ${JSON.stringify(body)}`);
  const cookies = (r.headers.getSetCookie ? r.headers.getSetCookie() : [])
    .map((c) => c.split(';')[0])
    .join('; ');
  return { cookies, csrfToken: body.csrfToken };
}

async function main() {
  const srv = spawn(process.execPath, ['server.js'], {
    env: { ...process.env, PORT: String(PORT), NODE_ENV: 'test' },
    stdio: 'ignore',
  });

  try {
    await waitForServer();

    // 1. Workstream A: Legacy GET /api/customers & GET /api/leads D-17 enforcement
    const unauthCust = await fetch(`${BASE}/api/customers`);
    assert.strictEqual(unauthCust.status, 401, 'Unauthenticated GET /api/customers must return 401');
    const unauthLeads = await fetch(`${BASE}/api/leads`);
    assert.strictEqual(unauthLeads.status, 401, 'Unauthenticated GET /api/leads must return 401');

    const sup = await loginAdmin('test_superadmin');
    const buAdmin = await loginAdmin('test_admin'); // TEST-BU-NORTH
    const cityMgr = await loginAdmin('test_ops_mgr'); // TEST-NOIDA
    const finAdmin = await loginAdmin('test_finance'); // finance_admin

    // Fetch org IDs for assertions
    const orgBusRes = await fetch(`${BASE}/api/v1/org/business-units`, { headers: { Cookie: sup.cookies } });
    const orgBusJson = await orgBusRes.json();
    const orgBus = orgBusJson.data?.businessUnits || orgBusJson.businessUnits || [];
    const buNorth = orgBus.find((b) => b.code === 'TEST-BU-NORTH');
    const buSouth = orgBus.find((b) => b.code === 'TEST-BU-SOUTH');
    const orgCitiesRes = await fetch(`${BASE}/api/v1/org/cities`, { headers: { Cookie: sup.cookies } });
    const orgCitiesJson = await orgCitiesRes.json();
    const orgCities = orgCitiesJson.data?.cities || orgCitiesJson.cities || [];
    const noida = orgCities.find((c) => c.code === 'TEST-NOIDA');
    const ggn = orgCities.find((c) => c.code === 'TEST-GGN');
    assert(buNorth && noida, 'Test BU and City fixtures must exist on DB-DEV');

    for (const ep of ['/api/customers', '/api/leads']) {
      // Finance admin is BU-scoped (reads only TEST-BU-NORTH, denied cross-BU)
      const finRes = await fetch(`${BASE}${ep}`, { headers: { Cookie: finAdmin.cookies } });
      assert.strictEqual(finRes.status, 200, `finance_admin ${ep} must return 200 (BU-scoped)`);
      const finBody = await finRes.json();
      for (const row of (finBody.records || finBody.leads || [])) {
        const rowBu = row.businessUnitId || row.business_unit_id;
        assert.strictEqual(String(rowBu), String(buNorth.id), `${ep} leaked cross-BU row to test_finance`);
      }
      if (buSouth) {
        const finCross = await fetch(`${BASE}${ep}?businessUnitId=${buSouth.id}`, { headers: { Cookie: finAdmin.cookies } });
        assert.strictEqual(finCross.status, 403, `finance_admin cross-BU query on ${ep} must return 403`);
      }

      // BU Admin scoped to TEST-BU-NORTH only
      const buRes = await fetch(`${BASE}${ep}`, { headers: { Cookie: buAdmin.cookies } });
      assert.strictEqual(buRes.status, 200, `business_unit_admin ${ep} must return 200`);
      const buBody = await buRes.json();
      const buRows = buBody.records || buBody.leads || [];
      for (const row of buRows) {
        const rowBu = row.businessUnitId || row.business_unit_id;
        assert.strictEqual(String(rowBu), String(buNorth.id), `${ep} leaked cross-BU row to test_admin`);
      }
      if (buSouth) {
        const crossBuRes = await fetch(`${BASE}${ep}?businessUnitId=${buSouth.id}`, { headers: { Cookie: buAdmin.cookies } });
        assert.strictEqual(crossBuRes.status, 403, `Cross-BU query on ${ep} must return 403`);
      }

      // City Manager scoped to TEST-NOIDA only
      const cityRes = await fetch(`${BASE}${ep}`, { headers: { Cookie: cityMgr.cookies } });
      assert.strictEqual(cityRes.status, 200, `city_manager ${ep} must return 200`);
      const cityBody = await cityRes.json();
      const cityRows = cityBody.records || cityBody.leads || [];
      for (const row of cityRows) {
        const rowCity = row.cityId || row.city_id;
        assert.strictEqual(String(rowCity), String(noida.id), `${ep} leaked cross-city row to test_ops_mgr`);
      }
      if (ggn) {
        const crossCityRes = await fetch(`${BASE}${ep}?cityId=${ggn.id}`, { headers: { Cookie: cityMgr.cookies } });
        assert.strictEqual(crossCityRes.status, 403, `Cross-city query on ${ep} must return 403`);
      }

      // Superadmin retains global access
      const supRes = await fetch(`${BASE}${ep}`, { headers: { Cookie: sup.cookies } });
      assert.strictEqual(supRes.status, 200, `superadmin ${ep} must return 200`);
    }
    console.log('PASS: 1. Legacy GET /api/customers & GET /api/leads enforce D-17 RBAC & BU/city scope');

    // 2. Workstream B: Fuel claim rate manipulation & D-10 fail-closed verification
    const profileSrc = fs.readFileSync(path.join(__dirname, '..', 'staff-react', 'src', 'modules', 'ProfilePage.jsx'), 'utf8');
    assert(!profileSrc.includes("useState('5')"), 'ProfilePage.jsx must not hardcode ratePerKm default 5');
    assert(!profileSrc.includes('Rate / km (INR)'), 'ProfilePage.jsx must not expose client-editable ratePerKm input');

    // Ensure TST-CLN-01 PIN and login
    await fetch(`${BASE}/api/v1/workforce/staff/TST-CLN-01/reset-pin`, {
      method: 'POST',
      headers: { Cookie: sup.cookies, 'X-CSRF-Token': sup.csrfToken, 'Content-Type': 'application/json' },
      body: JSON.stringify({ newPin: '482915' }),
    });
    const stfLogin = await fetch(`${BASE}/api/v1/auth/staff/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: '9100000002', pin: '482915', deviceId: 'b84-fuel-test' }),
    });
    const stfBody = await stfLogin.json();
    const stfCookie = (stfLogin.headers.getSetCookie ? stfLogin.headers.getSetCookie() : [])
      .map((c) => c.split(';')[0])
      .join('; ');

    // Attempt manipulated fuel claim (ratePerKm: 999, amount: 99999) -> must fail closed (409 FUEL_POLICY_NOT_CONFIGURED)
    const fuelRes = await fetch(`${BASE}/api/v1/payroll/fuel-claims`, {
      method: 'POST',
      headers: { Cookie: stfCookie, 'X-CSRF-Token': stfBody.csrfToken, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        businessUnitId: buNorth.id,
        claimDate: '2026-12-22',
        distanceKm: 10,
        ratePerKm: 999,
        amount: 99999,
        notes: 'Manipulation test',
      }),
    });
    const fuelJson = await fuelRes.json();
    assert.strictEqual(fuelRes.status, 409, `Manipulated fuel claim must fail closed with 409, got ${fuelRes.status}: ${JSON.stringify(fuelJson)}`);
    assert.strictEqual(fuelJson.code || fuelJson.error?.code, 'FUEL_POLICY_NOT_CONFIGURED', 'Must return FUEL_POLICY_NOT_CONFIGURED when D-10 is unconfigured');

    const badKmRes = await fetch(`${BASE}/api/v1/payroll/fuel-claims`, {
      method: 'POST',
      headers: { Cookie: stfCookie, 'X-CSRF-Token': stfBody.csrfToken, 'Content-Type': 'application/json' },
      body: JSON.stringify({ businessUnitId: buNorth.id, claimDate: '2026-12-22', distanceKm: -5 }),
    });
    assert.strictEqual(badKmRes.status, 400, 'Negative distanceKm must return 400');
    console.log('PASS: 2. Fuel claims reject manipulated client rates and fail closed when D-10 policy is unconfigured');

    // 3. Workstream D: LoginGate.jsx Playwright login verification for all 4 named D-17 accounts
    const browser = await chromium.launch({ headless: true });
    try {
      for (const uname of ['test_superadmin', 'test_admin', 'test_ops_mgr', 'test_finance']) {
        const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
        const page = await ctx.newPage();
        await page.goto(`${BASE}/admin`, { waitUntil: 'networkidle' });
        const userInput = page.locator('input[autocomplete="username"]');
        await userInput.waitFor({ state: 'visible', timeout: 5000 });
        await userInput.fill(uname);
        await page.locator('input[type="password"]').fill(TEST_PASS);
        await page.click('button[type="submit"]');
        try {
          await page.waitForFunction(
            () => !document.body.innerText.includes('Sign in with your administrator credentials'),
            null,
            { timeout: 10000 }
          );
        } catch (err) {
          const alertTxt = await page.locator('[role="alert"]').textContent().catch(() => '');
          throw new Error(`${uname} stayed on LoginGate (alert: ${alertTxt || 'none'}): ${err.message}`);
        }
        await ctx.close();
      }
      console.log('PASS: 3. LoginGate.jsx supports browser sign-in for all 4 named D-17 accounts');
    } finally {
      await browser.close();
    }

    console.log('=== ALL WS-B8.4 REMEDIATION & SECURITY TESTS PASSED ===');
  } finally {
    srv.kill();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
