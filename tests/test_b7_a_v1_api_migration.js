'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { Readable } = require('stream');
const { handleApiV1Request } = require('../routes/v1/router');

function walk(dir) {
  let res = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) res = res.concat(walk(p));
    else if (/\.(js|jsx|ts|tsx)$/.test(e.name)) res.push(p);
  }
  return res;
}

function createMockRes() {
  const res = {
    statusCode: 200,
    headers: {},
    body: '',
    headersSent: false,
    writableEnded: false,
    writeHead(status, hdrs = {}) {
      this.statusCode = status;
      Object.assign(this.headers, hdrs);
      this.headersSent = true;
    },
    setHeader(k, v) {
      this.headers[k] = v;
    },
    end(chunk) {
      if (chunk) this.body += chunk.toString();
      this.writableEnded = true;
    }
  };
  return res;
}

function createMockReq(method, urlPath, bodyObj = null) {
  const raw = bodyObj !== null ? JSON.stringify(bodyObj) : '';
  const stream = Readable.from(raw ? [Buffer.from(raw, 'utf8')] : []);
  stream.method = method;
  stream.url = urlPath;
  stream.headers = { 'content-type': 'application/json' };
  return stream;
}

async function callV1(method, urlPath, { body = null, authContext = null, deps = {} } = {}) {
  const req = createMockReq(method, urlPath, body);
  const res = createMockRes();
  const parsedUrl = new URL(urlPath, 'http://localhost');
  const handled = await handleApiV1Request(req, res, parsedUrl, {
    resolveAuthContext: async () => authContext,
    deps
  });
  let json = {};
  try { json = JSON.parse(res.body || '{}'); } catch (_) {}
  return { handled, status: res.statusCode, json };
}

const superadminCtx = {
  actorType: 'admin',
  actor: { username: 'admin', role: 'superadmin' },
  scope: {
    actorType: 'admin',
    actorId: 'admin',
    username: 'admin',
    role: 'superadmin',
    isSuperadmin: true,
    businessUnitIds: new Set(),
    cityIds: new Set(),
    zoneIds: new Set(),
    teamIds: new Set(),
    routeIds: new Set()
  },
  usedCookieAuth: false
};

const cleanerCtx = {
  actorType: 'staff',
  actor: { staffId: 'STF01', staffCode: 'STF01', role: 'cleaner' },
  scope: {
    actorType: 'staff',
    actorId: 'STF01',
    staffId: 'STF01',
    username: 'STF01',
    role: 'cleaner',
    isSuperadmin: false,
    businessUnitIds: new Set(),
    cityIds: new Set(),
    zoneIds: new Set(),
    teamIds: new Set(),
    routeIds: new Set()
  },
  usedCookieAuth: false
};

const bu1AdminCtx = {
  actorType: 'admin',
  actor: { username: 'bu1_admin', role: 'business_unit_admin', businessUnitIds: ['bu-1'] },
  scope: {
    actorType: 'admin',
    actorId: 'bu1_admin',
    username: 'bu1_admin',
    role: 'business_unit_admin',
    isSuperadmin: false,
    businessUnitIds: new Set(['bu-1']),
    cityIds: new Set(),
    zoneIds: new Set(),
    teamIds: new Set(),
    routeIds: new Set()
  },
  usedCookieAuth: false
};

async function run() {
  let passed = 0;

  // 1. Static check: zero active POST /api calls in admin-react/src and staff-react/src
  {
    const hits = [];
    for (const dir of ['admin-react/src', 'staff-react/src']) {
      for (const f of walk(dir)) {
        if (f.replace(/\\/g, '/').endsWith('/lib/apiClient.js')) continue;
        const txt = fs.readFileSync(f, 'utf8');
        if (/\b(?:postAction|postApi|postStaffAction)\s*\(/.test(txt)) {
          hits.push(f);
        }
      }
    }
    assert.deepStrictEqual(hits, [], `Expected 0 legacy postAction/postStaffAction calls, found in: ${hits.join(', ')}`);
    console.log('  PASS: 1. Zero active POST /api calls remain in admin-react/src and staff-react/src');
    passed++;
  }

  // 2. Auth & Security routes enforce auth and admin-only isolation
  {
    const unauth = await callV1('GET', '/api/v1/auth/session', { authContext: null });
    assert.strictEqual(unauth.status, 401);
    const staffSec = await callV1('GET', '/api/v1/auth/admin/security-overview', {
      authContext: cleanerCtx,
      deps: { authBridge: { handleAction: async () => true } }
    });
    assert.strictEqual(staffSec.status, 403);
    console.log('  PASS: 2. /api/v1/auth/* enforces 401 unauthenticated and 403 staff-forbidden');
    passed++;
  }

  // 3. Org settings & audit logs enforce permissions and input bounds
  {
    let savedVal = null;
    const deps = {
      settingsRepo: {
        getAllAppSettings: async () => ({ auto_verify_hours: 24 }),
        setAppSetting: async (_k, v) => { savedVal = v; }
      },
      auditLogsRepo: { queryLogs: async () => [{ id: 1, action: 'TEST' }] }
    };
    const bad = await callV1('PUT', '/api/v1/org/settings', { authContext: superadminCtx, body: { auto_verify_hours: 0 }, deps });
    assert.strictEqual(bad.status, 400);
    const ok = await callV1('PUT', '/api/v1/org/settings', { authContext: superadminCtx, body: { auto_verify_hours: 48 }, deps });
    assert.strictEqual(ok.status, 200);
    assert.strictEqual(savedVal, 48);
    const logs = await callV1('GET', '/api/v1/org/audit-logs?limit=10', { authContext: superadminCtx, deps });
    assert.strictEqual(logs.status, 200);
    assert.strictEqual(logs.json.data.logs.length, 1);
    console.log('  PASS: 3. /api/v1/org/settings and /audit-logs enforce validation and permissions');
    passed++;
  }

  // 4. CRM /customers & /leads enforce BU scope filtering
  {
    const deps = {
      adminService: {
        getAllCustomers: async () => [
          { id: 'c1', name: 'BU1 Cust', business_unit_id: 'bu-1' },
          { id: 'c2', name: 'BU2 Cust', business_unit_id: 'bu-2' }
        ],
        getLeads: async () => [
          { id: 'l1', name: 'BU1 Lead', business_unit_id: 'bu-1' },
          { id: 'l2', name: 'BU2 Lead', business_unit_id: 'bu-2' }
        ]
      }
    };
    const custRes = await callV1('GET', '/api/v1/crm/customers', { authContext: bu1AdminCtx, deps });
    assert.strictEqual(custRes.status, 200);
    assert.strictEqual(custRes.json.data.customers.length, 1);
    assert.strictEqual(custRes.json.data.customers[0].id, 'c1');
    const leadRes = await callV1('GET', '/api/v1/crm/leads', { authContext: bu1AdminCtx, deps });
    assert.strictEqual(leadRes.status, 200);
    assert.strictEqual(leadRes.json.data.leads.length, 1);
    assert.strictEqual(leadRes.json.data.leads[0].id, 'l1');
    console.log('  PASS: 4. /api/v1/crm/customers & /leads enforce BU isolation');
    passed++;
  }

  // 5. Finance /bootstrap & /payments/:id enforce BU scope
  {
    const deps = {
      paymentsRepo: {
        listBusinessUnits: async () => [{ id: 'bu-1', name: 'BU 1' }, { id: 'bu-2', name: 'BU 2' }],
        listReceivingAccounts: async () => [],
        getFinanceKpis: async () => ({ totalCollected: 100 }),
        findEffectivePaymentById: async (id) => ({ id, business_unit_id: 'bu-2', customer_id: 'c2' })
      }
    };
    const crossBuBoot = await callV1('GET', '/api/v1/finance/bootstrap?businessUnitId=bu-2', { authContext: bu1AdminCtx, deps });
    assert.strictEqual(crossBuBoot.status, 403);
    const crossBuPay = await callV1('GET', '/api/v1/finance/payments/pay-2', { authContext: bu1AdminCtx, deps });
    assert.strictEqual(crossBuPay.status, 403);
    console.log('  PASS: 5. /api/v1/finance/bootstrap & /payments/:id enforce cross-BU denial');
    passed++;
  }

  // 6. Workforce /me/* self-scope vs admin routes
  {
    const deps = {
      staffAttendanceService: { getStaffAttendanceStatus: async (id) => ({ staffId: id, record: null }) },
      staffPortalService: {
        getStaffData: async (id) => ({ staffId: id, dailyCarCleaning: [], otherJobs: [] }),
        getStaffServiceHistory: async ({ staffId }) => ({ history: [{ staffId }] })
      },
      adminService: {
        getDesignationsList: async () => [{ id: 'd1', name: 'Cleaner' }],
        getStaffHierarchy: async () => ({ tree: [] })
      }
    };
    const att = await callV1('GET', '/api/v1/workforce/me/attendance', { authContext: cleanerCtx, deps });
    assert.strictEqual(att.status, 200);
    assert.strictEqual(att.json.data.staffId, 'STF01');
    const roster = await callV1('GET', '/api/v1/workforce/me/roster', { authContext: cleanerCtx, deps });
    assert.strictEqual(roster.status, 200);
    assert.strictEqual(roster.json.data.staffId, 'STF01');
    const staffBlockedDesig = await callV1('GET', '/api/v1/workforce/designations', { authContext: cleanerCtx, deps });
    assert.strictEqual(staffBlockedDesig.status, 403);
    const adminDesig = await callV1('GET', '/api/v1/workforce/designations', { authContext: superadminCtx, deps });
    assert.strictEqual(adminDesig.status, 200);
    console.log('  PASS: 6. /api/v1/workforce/me/* & admin routes enforce staff self-scope and RBAC');
    passed++;
  }

  // 7. Ops, Contracts consumables & Bookings special-jobs RBAC
  {
    const deps = {
      routeService: { getAllRoutes: async () => ({ routes: [] }) },
      bookingService: { getDueConsumables: async () => ({ items: [] }) },
      specialJobsService: { completeSpecialJob: async () => ({ success: true }) }
    };
    const staffOps = await callV1('GET', '/api/v1/ops/routes', { authContext: cleanerCtx, deps });
    assert.strictEqual(staffOps.status, 403);
    const adminOps = await callV1('GET', '/api/v1/ops/routes', { authContext: superadminCtx, deps });
    assert.strictEqual(adminOps.status, 200);
    const dueCons = await callV1('GET', '/api/v1/contracts/consumables/due', { authContext: superadminCtx, deps });
    assert.strictEqual(dueCons.status, 200);
    const staffAssign = await callV1('POST', '/api/v1/bookings/special-jobs/j1/assign', { authContext: cleanerCtx, body: {}, deps });
    assert.strictEqual(staffAssign.status, 403);
    const staffComplete = await callV1('POST', '/api/v1/bookings/special-jobs/j1/complete', { authContext: cleanerCtx, body: {}, deps });
    assert.strictEqual(staffComplete.status, 200);
    console.log('  PASS: 7. /api/v1/ops/*, /contracts/consumables/* & /bookings/special-jobs/* enforce RBAC');
    passed++;
  }

  console.log(`\nB7-A v1 API Migration Suite Summary: ${passed} passed, 0 failed.`);
}

run().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
