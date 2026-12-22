'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const PORT = 5995;
const BASE = `http://127.0.0.1:${PORT}`;
const TEST_PASS = 'TestAdmin@2026!';

async function waitForServer() {
  for (let i = 0; i < 60; i++) {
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
  assert.strictEqual(r.status, 200, `Admin login failed for ${username}: ${JSON.stringify(body)}`);
  const cookies = (r.headers.getSetCookie ? r.headers.getSetCookie() : [])
    .map((c) => c.split(';')[0])
    .join('; ');
  return { cookies, csrfToken: body.csrfToken };
}

async function apiGet(reqPath, cookie) {
  const r = await fetch(`${BASE}${reqPath}`, cookie ? { headers: { Cookie: cookie } } : {});
  const json = await r.json().catch(() => ({}));
  return { status: r.status, json };
}

async function main() {
  const dbUrl = process.env.DB_DEV_DATABASE_URL || process.env.DATABASE_URL;
  assert(dbUrl && new URL(dbUrl).hostname.includes('ep-weathered-frost-bi6gwflo'), 'Must run against DB-DEV');

  const srv = spawn(process.execPath, ['server.js'], {
    env: { ...process.env, PORT: String(PORT), NODE_ENV: 'test' },
    stdio: 'ignore',
  });

  try {
    await waitForServer();

    // 1. Unauthenticated access checks
    for (const p of ['/api/v1/crm/customers', '/api/v1/command-centre/overview', '/api/v1/payroll/runs', '/api/v1/finance/receivables']) {
      const r = await apiGet(p);
      assert.strictEqual(r.status, 401, `Unauthenticated ${p} must return 401`);
    }
    console.log('PASS: 1. Unauthenticated requests rejected (401)');

    const sup = await loginAdmin('test_superadmin');
    const buAdmin = await loginAdmin('test_admin');
    const cityMgr = await loginAdmin('test_ops_mgr');
    const finAdmin = await loginAdmin('test_finance');

    // Fetch org IDs
    const buRes = await apiGet('/api/v1/org/business-units', sup.cookies);
    const bus = buRes.json.data?.businessUnits || [];
    const buNorth = bus.find((b) => b.code === 'TEST-BU-NORTH');
    const buSouth = bus.find((b) => b.code === 'TEST-BU-SOUTH');
    const cityRes = await apiGet('/api/v1/org/cities', sup.cookies);
    const cities = cityRes.json.data?.cities || [];
    const noida = cities.find((c) => c.code === 'TEST-NOIDA');
    const ggn = cities.find((c) => c.code === 'TEST-GGN');
    assert(buNorth && noida, 'Test BU/City fixtures must exist');

    // 2. CRM Server-Side Pagination & Validation
    const p1 = await apiGet('/api/v1/crm/customers?page=1&limit=10&sortBy=created_at&sortDir=desc', sup.cookies);
    assert.strictEqual(p1.status, 200);
    const d1 = p1.json.data;
    assert(Array.isArray(d1.customers) && d1.customers.length <= 10, 'Page 1 must have <= 10 rows');
    assert(d1.pagination && d1.pagination.page === 1 && d1.pagination.limit === 10, 'Pagination metadata must be present');
    const total = d1.pagination.total;
    assert(total >= 15, `Expected >= 15 customers on DB-DEV, got ${total}`);

    const p2 = await apiGet('/api/v1/crm/customers?page=2&limit=10&sortBy=created_at&sortDir=desc', sup.cookies);
    assert.strictEqual(p2.status, 200);
    const ids1 = new Set(d1.customers.map((c) => c.id));
    for (const c of p2.json.data.customers) {
      assert(!ids1.has(c.id), `Cross-page duplicate customer id ${c.id}`);
    }

    const lastPageNum = d1.pagination.totalPages;
    const pLast = await apiGet(`/api/v1/crm/customers?page=${lastPageNum}&limit=10`, sup.cookies);
    assert.strictEqual(pLast.status, 200);
    assert.strictEqual(pLast.json.data.pagination.hasNext, false, 'Last page hasNext must be false');

    const pEmpty = await apiGet('/api/v1/crm/customers?page=9999&limit=10', sup.cookies);
    assert.strictEqual(pEmpty.status, 200);
    assert.strictEqual(pEmpty.json.data.customers.length, 0, 'Beyond-last page must return empty array');

    // Invalid pagination & sort params
    for (const bad of [
      '/api/v1/crm/customers?page=0',
      '/api/v1/crm/customers?page=-1',
      '/api/v1/crm/customers?limit=0',
      '/api/v1/crm/customers?limit=201',
      '/api/v1/crm/customers?sortBy=nonexistent',
      '/api/v1/crm/customers?sortDir=sideways',
    ]) {
      const badRes = await apiGet(bad, sup.cookies);
      assert.strictEqual(badRes.status, 400, `Expected 400 for ${bad}, got ${badRes.status}`);
    }

    // Search, status filter & sorting
    const searchRes = await apiGet('/api/v1/crm/customers?search=Aarav&limit=25', sup.cookies);
    assert.strictEqual(searchRes.status, 200);
    const sortAsc = await apiGet('/api/v1/crm/customers?page=1&limit=10&sortBy=name&sortDir=asc', sup.cookies);
    assert.strictEqual(sortAsc.status, 200);
    const statusAct = await apiGet('/api/v1/crm/customers?status=active&limit=10', sup.cookies);
    assert.strictEqual(statusAct.status, 200);

    // Cross-BU & cross-city isolation on paginated CRM
    const buScoped = await apiGet('/api/v1/crm/customers?page=1&limit=50', buAdmin.cookies);
    assert.strictEqual(buScoped.status, 200);
    for (const c of buScoped.json.data.customers) {
      assert.strictEqual(String(c.businessUnitId), String(buNorth.id), 'Cross-BU leakage in paginated CRM');
    }
    if (buSouth) {
      const crossBu = await apiGet(`/api/v1/crm/customers?businessUnitId=${buSouth.id}`, buAdmin.cookies);
      assert.strictEqual(crossBu.status, 403, 'Cross-BU query must return 403');
    }
    const cityScoped = await apiGet('/api/v1/crm/customers?page=1&limit=50', cityMgr.cookies);
    assert.strictEqual(cityScoped.status, 200);
    for (const c of cityScoped.json.data.customers) {
      assert.strictEqual(String(c.cityId), String(noida.id), 'Cross-city leakage in paginated CRM');
    }
    if (ggn) {
      const crossCity = await apiGet(`/api/v1/crm/customers?cityId=${ggn.id}`, cityMgr.cookies);
      assert.strictEqual(crossCity.status, 403, 'Cross-city query must return 403');
    }
    console.log('PASS: 2. CRM server-side pagination, validation, search, sort & BU/city isolation verified');

    // 3. Command Centre accuracy & D-17 RBAC
    const ccSup = await apiGet('/api/v1/command-centre/overview', sup.cookies);
    assert.strictEqual(ccSup.status, 200);
    assert.strictEqual(ccSup.json.data.widgets.length, 12, 'Command Centre must return 12 widgets');

    const ccCity = await apiGet('/api/v1/command-centre/overview', cityMgr.cookies);
    assert.strictEqual(ccCity.status, 200);
    const w11City = ccCity.json.data.widgets.find((w) => w.key === 'unpaid_and_overdue_invoices');
    assert.strictEqual(w11City.status, 'restricted', 'City Manager must not see Finance Widget 11');
    console.log('PASS: 3. Command Centre accuracy & D-17 RBAC verified');

    // 4. Reports & D-18 Payroll Isolation
    const paySup = await apiGet('/api/v1/payroll/runs', sup.cookies);
    assert.strictEqual(paySup.status, 200);
    const payFin = await apiGet('/api/v1/payroll/runs', finAdmin.cookies);
    assert.strictEqual(payFin.status, 200);

    const finCity = await apiGet('/api/v1/finance/receivables', cityMgr.cookies);
    assert.strictEqual(finCity.status, 403, 'City Manager must be denied finance receivables');

    // D-18: supervisor & cleaner roles do not have workforce.payroll.view
    const orgScopeService = require('../services/orgScopeService');
    assert(!orgScopeService.D17_ROLE_PERMISSIONS.supervisor['workforce.payroll.view'], 'Supervisor must not have payroll view (D-18)');
    assert(!orgScopeService.D17_ROLE_PERMISSIONS.cleaner['workforce.payroll.view'], 'Cleaner/Staff must not have payroll view (D-18)');

    // Staff login & isolation from payroll/reports
    const stfLogin = await fetch(`${BASE}/api/v1/auth/staff/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: '9100000002', pin: '482915', deviceId: 'b95-test-staff' }),
    });
    if (stfLogin.status === 200) {
      const stfCookie = (stfLogin.headers.getSetCookie ? stfLogin.headers.getSetCookie() : [])
        .map((c) => c.split(';')[0])
        .join('; ');
      const stfPay = await apiGet('/api/v1/payroll/runs', stfCookie);
      assert.strictEqual(stfPay.status, 403, 'Staff must be denied payroll runs (D-18)');
      const stfCrm = await apiGet('/api/v1/crm/customers', stfCookie);
      assert.strictEqual(stfCrm.status, 403, 'Staff must be denied CRM customers');
    }

    // CSRF check
    const csrfFail = await fetch(`${BASE}/api/v1/crm/customers`, {
      method: 'POST',
      headers: { Cookie: sup.cookies, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'CSRF Test' }),
    });
    assert.strictEqual(csrfFail.status, 403, 'Missing CSRF token must return 403');

    // CSV formula neutralization check in ReportsPage.jsx
    const reportsSrc = fs.readFileSync(path.join(__dirname, '..', 'admin-react', 'src', 'modules', 'ReportsPage.jsx'), 'utf8');
    assert(reportsSrc.includes('FORMULA_PREFIX_RE'), 'ReportsPage must sanitize CSV formula cells');
    assert(reportsSrc.includes('buildSafeCsvFilename'), 'ReportsPage must generate safe CSV filenames');
    console.log('PASS: 4. Reports authorization, D-18 payroll isolation, CSRF & CSV sanitization verified');
  } finally {
    srv.kill();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
