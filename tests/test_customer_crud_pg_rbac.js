'use strict';

/**
 * Isolated PostgreSQL Integration, Business Ownership, Finance/SEE & D-17 RBAC Test Suite
 * for CWP Customer Management (CRUD, Multi-Asset/Location, Lifecycle, Scope Isolation).
 *
 * Uses local PostgreSQL disposable DB `cwp_customer_test_db` ONLY.
 * Never mutates Neon/production or `local_data.json`.
 */

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { Client } = require('pg');
const {
  buildTestDbUrl,
  recreateIsolatedTestDatabase,
  seedCustomerTestFixtures
} = require('./helpers/pgCustomerTestEnv');

const TEST_PORT = 4591;
const ROOT_DIR = path.resolve(__dirname, '..');

function httpRequest(port, reqPath, { method = 'GET', headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body !== null ? (typeof body === 'string' ? body : JSON.stringify(body)) : null;
    const reqHeaders = { ...headers };
    if (payload !== null && !reqHeaders['Content-Type']) {
      reqHeaders['Content-Type'] = 'application/json';
    }
    if (payload !== null) {
      reqHeaders['Content-Length'] = Buffer.byteLength(payload);
    }
    const req = http.request({
      hostname: '127.0.0.1',
      port,
      path: reqPath,
      method,
      headers: reqHeaders
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch { json = text; }
        const setCookies = Array.isArray(res.headers['set-cookie']) ? res.headers['set-cookie'] : [];
        const cookieMap = {};
        for (const sc of setCookies) {
          const kv = sc.split(';')[0];
          const eq = kv.indexOf('=');
          if (eq > 0) cookieMap[kv.slice(0, eq).trim()] = kv.slice(eq + 1).trim();
        }
        resolve({ status: res.statusCode, headers: res.headers, cookies: cookieMap, body: json });
      });
    });
    req.on('error', reject);
    if (payload !== null) req.write(payload);
    req.end();
  });
}

async function waitForHealth(port, timeoutMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await httpRequest(port, '/health');
      if (r.status === 200) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('Server did not become healthy in time');
}

function startIsolatedServer(port, dbUrl, dataFile) {
  const proc = spawn(process.execPath, [path.join(ROOT_DIR, 'server.js')], {
    cwd: ROOT_DIR,
    env: {
      ...process.env,
      PORT: String(port),
      NODE_ENV: 'test',
      FORCE_NEON_IN_TEST: 'true',
      DATABASE_URL: dbUrl,
      DATABASE_URL_UNPOOLED: dbUrl,
      DIRECT_URL: dbUrl,
      EXPECTED_DB_NAME: 'cwp_customer_test_db',
      DATA_FILE: dataFile,
      ADMIN_PASSWORD: 'SuperTest@123'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let logs = '';
  proc.stdout.on('data', (d) => { logs += d.toString(); });
  proc.stderr.on('data', (d) => { logs += d.toString(); });
  return { proc, getLogs: () => logs };
}

async function stopServer(handle) {
  if (!handle || !handle.proc) return;
  if (handle.proc.exitCode === null) {
    handle.proc.kill('SIGTERM');
    await new Promise((r) => {
      const t = setTimeout(r, 3000);
      handle.proc.once('exit', () => { clearTimeout(t); r(); });
    });
  }
}

async function loginAs(port, username, password) {
  const res = await httpRequest(port, '/api', {
    method: 'POST',
    body: { action: 'verifyAdminPassword', username, password }
  });
  assert.strictEqual(res.status, 200, `Login failed for ${username}: ${JSON.stringify(res.body)}`);
  assert.strictEqual(res.body.success, true, `Login success false for ${username}`);
  const sessCookie = res.cookies.cwp_adm_sess;
  const csrfCookie = res.cookies.cwp_csrf || res.body.csrfToken;
  const cookieHeader = `cwp_adm_sess=${sessCookie}; cwp_csrf=${csrfCookie}`;
  const callApi = (action, extra = {}) =>
    httpRequest(port, '/api', {
      method: 'POST',
      headers: { Cookie: cookieHeader, 'X-CSRF-Token': csrfCookie },
      body: { action, ...extra }
    });
  const callGetV1 = (p) =>
    httpRequest(port, p, {
      method: 'GET',
      headers: { Cookie: cookieHeader }
    });
  const callPostV1 = (p, bodyObj = {}) =>
    httpRequest(port, p, {
      method: 'POST',
      headers: { Cookie: cookieHeader, 'X-CSRF-Token': csrfCookie },
      body: bodyObj
    });
  return { callApi, callGetV1, callPostV1, user: res.body.user };
}

async function main() {
  let serverHandle = null;
  let serverHandle2 = null;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cwp-cust-pg-'));
  const tmpDataFile = path.join(tmpDir, 'local_data.json');
  const results = [];
  const check = (name, fnResult) => {
    results.push({ name, passed: true });
    console.log(`PASS: ${name}`);
    return fnResult;
  };

  try {
    console.log('1) Recreating & migrating isolated DB cwp_customer_test_db (001-058)...');
    const dbUrl = await recreateIsolatedTestDatabase();
    const fx = await seedCustomerTestFixtures(dbUrl);

    console.log('2) Starting isolated server.js against cwp_customer_test_db...');
    serverHandle = startIsolatedServer(TEST_PORT, dbUrl, tmpDataFile);
    await waitForHealth(TEST_PORT);

    const sa = await loginAs(TEST_PORT, 'test_superadmin', 'TestPass@123');
    const buAdminA = await loginAs(TEST_PORT, 'test_bu_admin_a', 'TestPass@123');
    const cityMgrA1 = await loginAs(TEST_PORT, 'test_city_mgr_a1', 'TestPass@123');
    const finAdminA = await loginAs(TEST_PORT, 'test_fin_admin_a', 'TestPass@123');
    const supervisorA1 = await loginAs(TEST_PORT, 'test_supervisor_a1', 'TestPass@123');
    const teamLeaderA1 = await loginAs(TEST_PORT, 'test_team_leader_a1', 'TestPass@123');
    const cleanerA1 = await loginAs(TEST_PORT, 'test_cleaner_a1', 'TestPass@123');

    // =========================================================================
    // SUITE A: Customer Create + Business Ownership Purity
    // =========================================================================
    const pg = new Client({ connectionString: buildTestDbUrl(), ssl: false });
    await pg.connect();

    const preBookings = (await pg.query('SELECT COUNT(*)::int AS cnt FROM public.bookings')).rows[0].cnt;
    const preJobs = (await pg.query('SELECT COUNT(*)::int AS cnt FROM public.service_jobs')).rows[0].cnt;
    const preDcc = (await pg.query('SELECT COUNT(*)::int AS cnt FROM public.dcc_daily_jobs')).rows[0].cnt;
    const preStops = (await pg.query('SELECT COUNT(*)::int AS cnt FROM public.route_stops')).rows[0].cnt;
    const preSnaps = (await pg.query('SELECT COUNT(*)::int AS cnt FROM public.purchase_snapshots')).rows[0].cnt;
    const preEnts = (await pg.query('SELECT COUNT(*)::int AS cnt FROM public.entitlement_accounts')).rows[0].cnt;
    const prePays = (await pg.query('SELECT COUNT(*)::int AS cnt FROM public.payments')).rows[0].cnt;
    const preInvs = (await pg.query('SELECT COUNT(*)::int AS cnt FROM public.billing_documents')).rows[0].cnt;

    // A1: Basic profile only (no vehicles)
    const cBasicRes = await sa.callApi('saveCustomer', {
      customerData: {
        profileOnly: true,
        customerName: 'Meera Kulkarni',
        customerNumber: '9822220001',
        email: 'meera@example.com',
        notes: 'Prefers WhatsApp callback',
        businessUnitId: fx.buA.id,
        cityId: fx.cityA1.id,
        zoneId: fx.zoneA1.id,
        locations: [{ label: 'Home', addressText: '22 Kabir Nagar, Varanasi', isPrimary: true }],
        vehicles: []
      }
    });
    assert.strictEqual(cBasicRes.status, 200, JSON.stringify(cBasicRes.body));
    const basicId = cBasicRes.body.customerId;
    assert(basicId, 'Basic customer ID returned');
    check('Create basic customer profile without vehicles', basicId);

    // A2: Multi-address + Multi-vehicle onboarding
    const cMultiRes = await sa.callApi('saveCustomer', {
      customerData: {
        profileOnly: true,
        customerName: 'Rohan Malhotra',
        customerNumber: '9822220002',
        businessUnitId: fx.buA.id,
        cityId: fx.cityA1.id,
        locations: [
          { label: 'Home', addressText: '14 Cantonment Lane', isPrimary: true },
          { label: 'Office', addressText: 'Tech Tower 2, Varanasi', isPrimary: false }
        ],
        vehicles: [
          { registrationNo: 'UP 65 BC 2001', carMake: 'Maruti', carModel: 'Swift', seaterType: '5_seater', carColor: 'White' },
          { registrationNo: 'UP 65 BC 2002', carMake: 'Toyota', carModel: 'Fortuner', seaterType: '5_plus_seater', carColor: 'Black' }
        ]
      }
    });
    assert.strictEqual(cMultiRes.status, 200, JSON.stringify(cMultiRes.body));
    const multiId = cMultiRes.body.customerId;
    const multiProf = await sa.callApi('getCustomerProfile', { customerId: multiId });
    assert.strictEqual(multiProf.status, 200);
    assert.strictEqual(multiProf.body.profile.addresses.length, 2, 'Expected 2 addresses');
    assert.strictEqual(multiProf.body.profile.vehicles.length, 2, 'Expected 2 vehicles');
    check('Create customer with multiple addresses and multiple vehicles');

    // A3: Reject invalid phone, missing name, duplicate phone, and free-form agreedPrice
    const badNameRes = await sa.callApi('saveCustomer', { customerData: { profileOnly: true, customerNumber: '9822220099' } });
    assert.strictEqual(badNameRes.status, 400);
    const badPhoneRes = await sa.callApi('saveCustomer', { customerData: { profileOnly: true, customerName: 'Bad Phone', customerNumber: '12345' } });
    assert.strictEqual(badPhoneRes.status, 400);
    const dupPhoneRes = await sa.callApi('saveCustomer', { customerData: { profileOnly: true, customerName: 'Dup Phone', customerNumber: '9822220001' } });
    assert.strictEqual(dupPhoneRes.status, 409);
    const priceBypassRes = await sa.callApi('saveCustomer', {
      customerData: { profileOnly: true, customerName: 'Price Bypass', customerNumber: '9822220088', agreedPrice: 1500, address: 'X' }
    });
    assert.strictEqual(priceBypassRes.status, 400);
    assert.strictEqual(priceBypassRes.body.code, 'CLIENT_PRICE_REJECTED');
    check('Reject invalid phone (400), missing name (400), duplicate phone (409), and agreedPrice bypass (400 CLIENT_PRICE_REJECTED)');

    // A4: Business Ownership invariant check via SQL
    assert.strictEqual((await pg.query('SELECT COUNT(*)::int AS cnt FROM public.bookings')).rows[0].cnt, preBookings);
    assert.strictEqual((await pg.query('SELECT COUNT(*)::int AS cnt FROM public.service_jobs')).rows[0].cnt, preJobs);
    assert.strictEqual((await pg.query('SELECT COUNT(*)::int AS cnt FROM public.dcc_daily_jobs')).rows[0].cnt, preDcc);
    assert.strictEqual((await pg.query('SELECT COUNT(*)::int AS cnt FROM public.route_stops')).rows[0].cnt, preStops);
    assert.strictEqual((await pg.query('SELECT COUNT(*)::int AS cnt FROM public.purchase_snapshots')).rows[0].cnt, preSnaps);
    assert.strictEqual((await pg.query('SELECT COUNT(*)::int AS cnt FROM public.entitlement_accounts')).rows[0].cnt, preEnts);
    assert.strictEqual((await pg.query('SELECT COUNT(*)::int AS cnt FROM public.payments')).rows[0].cnt, prePays);
    assert.strictEqual((await pg.query('SELECT COUNT(*)::int AS cnt FROM public.billing_documents')).rows[0].cnt, preInvs);
    check('Customer creation produced ZERO bookings, service jobs, DCC jobs, routes, purchases, entitlements, or payments');

    // =========================================================================
    // SUITE B: Customer Edit CRUD + Partial Update + Multi-Asset Integrity
    // =========================================================================
    const beforeRich = (await pg.query('SELECT id, customer_code, created_at, email, notes FROM public.customers WHERE id = $1', [fx.custRichA1.id])).rows[0];
    // Partial edit updating ONLY name (omits email, notes, vehicles, addresses)
    const partialEditRes = await sa.callApi('updateCustomer', {
      customerData: {
        id: fx.custRichA1.id,
        profileOnly: true,
        customerName: 'Vikramaditya Rao Updated'
      }
    });
    assert.strictEqual(partialEditRes.status, 200, JSON.stringify(partialEditRes.body));
    const afterRich = (await pg.query('SELECT id, customer_code, created_at, name, email, notes FROM public.customers WHERE id = $1', [fx.custRichA1.id])).rows[0];
    assert.strictEqual(afterRich.name, 'Vikramaditya Rao Updated');
    assert.strictEqual(afterRich.customer_code, beforeRich.customer_code, 'customer_code preserved');
    assert.strictEqual(String(afterRich.created_at), String(beforeRich.created_at), 'created_at preserved');
    assert.strictEqual(afterRich.email, beforeRich.email, 'omitted email preserved');
    assert.strictEqual(afterRich.notes, beforeRich.notes, 'omitted notes preserved');

    // Edit price bypass rejected
    const editPriceReject = await sa.callApi('updateCustomer', {
      customerData: { id: fx.custRichA1.id, profileOnly: true, agreedPrice: 999 }
    });
    assert.strictEqual(editPriceReject.status, 400);
    assert.strictEqual(editPriceReject.body.code, 'CLIENT_PRICE_REJECTED');

    // Duplicate phone on edit rejected
    const editDupPhone = await sa.callApi('updateCustomer', {
      customerData: { id: fx.custRichA1.id, profileOnly: true, customerNumber: '9822220001' }
    });
    assert.strictEqual(editDupPhone.status, 409);

    // Add 3rd location + 3rd vehicle + edit solar installation
    const addLocRes = await sa.callApi('saveCustomerLocation', {
      location: { customerId: multiId, label: 'Depot', addressText: 'Plot 77, Industrial Estate', parkingDetails: 'Gate 3' }
    });
    assert.strictEqual(addLocRes.status, 200);
    const addedLocId = addLocRes.body.location.id;

    const addVehRes = await sa.callApi('saveVehicle', {
      vehicle: { customerId: multiId, locationId: addedLocId, registrationNo: 'UP 65 BC 2003', carModel: 'Kia Seltos', seaterType: '5_seater', carColor: 'Grey' }
    });
    assert.strictEqual(addVehRes.status, 200);

    // Guarded delete location linked to vehicle MUST fail with 409
    const delLinkedLoc = await sa.callApi('deleteCustomerLocation', { locationId: addedLocId });
    assert.strictEqual(delLinkedLoc.status, 409);

    // Delete 3rd vehicle -> now delete location succeeds
    const delVehRes = await sa.callApi('deleteVehicle', { vehicleId: addVehRes.body.vehicle.id });
    assert.strictEqual(delVehRes.status, 200);
    const delUnlinkedLoc = await sa.callApi('deleteCustomerLocation', { locationId: addedLocId });
    assert.strictEqual(delUnlinkedLoc.status, 200);

    // Save Solar Installation (verify kw_load persisted!)
    const addSolarRes = await sa.callApi('saveSolarInstallation', {
      solarInstallation: { customerId: multiId, locationId: multiProf.body.profile.addresses[0].id, panelCount: 16, kwLoad: 7.2, notes: 'East roof' }
    });
    assert.strictEqual(addSolarRes.status, 200);
    assert.strictEqual(Number(addSolarRes.body.solarInstallation.kw_load), 7.2);
    check('Partial update preserves omitted fields/IDs/created_at + location/vehicle/solar CRUD & guarded delete');

    // =========================================================================
    // SUITE C: SEE Entitlements, Contracts, Finance Integrity & GST Fail-Closed
    // =========================================================================
    const entRes = await sa.callGetV1(`/api/v1/catalogue/entitlements/customer/${fx.custRichA1.id}`);
    assert.strictEqual(entRes.status, 200, JSON.stringify(entRes.body));
    assert.strictEqual(entRes.body.data.entitlements.length, 1);
    assert.strictEqual(Number(entRes.body.data.entitlements[0].remaining_qty), 3);

    const ledgerRes = await sa.callGetV1(`/api/v1/catalogue/entitlements/${fx.entAcc.id}/ledger`);
    assert.strictEqual(ledgerRes.status, 200);
    assert.strictEqual(ledgerRes.body.data.ledger.length, 2);

    const contractRes = await sa.callGetV1(`/api/v1/contracts?customerId=${fx.custRichA1.id}`);
    assert.strictEqual(contractRes.status, 200);
    assert.strictEqual(contractRes.body.data.contracts.length, 1);
    assert.strictEqual(contractRes.body.data.contracts[0].contract_number, 'CNT-SOLAR-001');

    const finRes = await sa.callGetV1(`/api/v1/finance/customer/${fx.custRichA1.id}/summary`);
    assert.strictEqual(finRes.status, 200, JSON.stringify(finRes.body));
    assert.strictEqual(finRes.body.data.confirmedPaymentsTotal, 3000);
    assert.strictEqual(finRes.body.data.pendingPaymentsTotal, 1000);
    assert.strictEqual(finRes.body.data.totalInvoiced, 5000);
    assert.strictEqual(finRes.body.data.totalOutstanding, 2000);

    // GST fail-closed verification (without gst_tax_policies configured for BU-A)
    const gstBlockRes = await sa.callPostV1('/api/v1/finance/invoices', {
      businessUnitId: fx.buA.id,
      customerId: fx.custRichA1.id,
      docType: 'tax_invoice',
      totalAmount: 1000
    });
    assert.strictEqual(gstBlockRes.status, 409, `Expected GST fail-closed 409, got ${gstBlockRes.status}`);
    assert.strictEqual(gstBlockRes.body.error.code, 'TAX_POLICY_INCOMPLETE');

    // Verify Rich customer financial tables & SEE counts remained untouched by edits
    assert.strictEqual((await pg.query('SELECT COUNT(*)::int AS cnt FROM public.payments')).rows[0].cnt, prePays);
    assert.strictEqual((await pg.query('SELECT COUNT(*)::int AS cnt FROM public.billing_documents')).rows[0].cnt, preInvs);
    assert.strictEqual((await pg.query('SELECT COUNT(*)::int AS cnt FROM public.entitlement_accounts')).rows[0].cnt, preEnts);
    check('Canonical SEE entitlements/ledger, Contracts, Finance summary & GST fail-closed verified');

    // =========================================================================
    // SUITE D: Lifecycle Toggle & Guarded Archive
    // =========================================================================
    const blockArchiveRes = await sa.callApi('archiveCustomer', { id: fx.custRichA1.id, reason: 'Try archive active customer' });
    assert.strictEqual(blockArchiveRes.status, 409, JSON.stringify(blockArchiveRes.body));
    assert.strictEqual(blockArchiveRes.body.code, 'CUSTOMER_HAS_ACTIVE_OBLIGATIONS');

    const toggleOffRes = await sa.callApi('setCustomerActiveStatus', { id: basicId, isActive: false, reason: 'Paused temporarily' });
    assert.strictEqual(toggleOffRes.status, 200);
    const toggleOnRes = await sa.callApi('setCustomerActiveStatus', { id: basicId, isActive: true, reason: 'Resumed profile' });
    assert.strictEqual(toggleOnRes.status, 200);
    const cleanArchiveRes = await sa.callApi('archiveCustomer', { id: basicId, reason: 'Clean profile archived' });
    assert.strictEqual(cleanArchiveRes.status, 200);
    check('Lifecycle deactivate/reactivate & guarded archive (409 on obligations, soft archive when clean) verified');

    // =========================================================================
    // SUITE E: D-17 7-Role RBAC + Cross-BU & Cross-City Isolation
    // =========================================================================
    // 1. business_unit_admin (BU-A)
    const buListRes = await buAdminA.callApi('getAllCustomers');
    assert.strictEqual(buListRes.status, 200);
    assert(buListRes.body.some((c) => c.id === fx.custRichA1.id), 'BU-A admin sees BU-A customer');
    assert(!buListRes.body.some((c) => c.id === fx.custB1.id), 'BU-A admin does NOT see BU-B customer');
    assert.strictEqual((await buAdminA.callApi('getCustomerProfile', { customerId: fx.custB1.id })).status, 403);
    assert.strictEqual((await buAdminA.callApi('updateCustomer', { customerData: { id: fx.custB1.id, profileOnly: true, customerName: 'X' } })).status, 403);
    assert.strictEqual((await buAdminA.callGetV1(`/api/v1/finance/customer/${fx.custRichA1.id}/summary`)).status, 403);
    assert.strictEqual((await buAdminA.callGetV1(`/api/v1/catalogue/entitlements/customer/${fx.custB1.id}`)).status, 403);

    // 2. city_manager (City-A1 inside BU-A)
    const cmListRes = await cityMgrA1.callApi('getAllCustomers');
    assert.strictEqual(cmListRes.status, 200);
    assert(cmListRes.body.some((c) => c.id === fx.custRichA1.id), 'City-A1 manager sees City-A1 customer');
    assert(!cmListRes.body.some((c) => c.id === fx.custA2.id), 'City-A1 manager does NOT see City-A2 customer');
    assert.strictEqual((await cityMgrA1.callApi('getCustomerProfile', { customerId: fx.custA2.id })).status, 403);
    assert.strictEqual((await cityMgrA1.callApi('updateCustomer', { customerData: { id: fx.custA2.id, profileOnly: true, customerName: 'CrossCity' } })).status, 403);

    // 3. finance_admin (BU-A): CAN read customer + finance BU-A; CANNOT mutate customer/assets; CANNOT read BU-B!
    assert.strictEqual((await finAdminA.callApi('getCustomerProfile', { customerId: fx.custRichA1.id })).status, 200);
    assert.strictEqual((await finAdminA.callGetV1(`/api/v1/finance/customer/${fx.custRichA1.id}/summary`)).status, 200);
    assert.strictEqual((await finAdminA.callGetV1(`/api/v1/finance/customer/${fx.custB1.id}/summary`)).status, 403);
    assert.strictEqual((await finAdminA.callApi('getCustomerProfile', { customerId: fx.custB1.id })).status, 403);
    assert.strictEqual((await finAdminA.callApi('saveCustomer', { customerData: { profileOnly: true, customerName: 'FinTry', customerNumber: '9833330001', address: 'X' } })).status, 403);
    assert.strictEqual((await finAdminA.callApi('updateCustomer', { customerData: { id: fx.custRichA1.id, profileOnly: true, customerName: 'FinEdit' } })).status, 403);
    assert.strictEqual((await finAdminA.callApi('deleteVehicle', { vehicleId: fx.vehRich1.id })).status, 403);

    // 4. supervisor & team_leader alias & field_staff/cleaner: ALL customer endpoints 403!
    for (const [label, client] of [['supervisor', supervisorA1], ['team_leader', teamLeaderA1], ['field_staff', cleanerA1]]) {
      assert.strictEqual((await client.callApi('getAllCustomers')).status, 403, `${label} getAllCustomers must be 403`);
      assert.strictEqual((await client.callApi('getCustomerProfile', { customerId: fx.custRichA1.id })).status, 403, `${label} getCustomerProfile must be 403`);
      assert.strictEqual((await client.callApi('saveCustomer', { customerData: { profileOnly: true, customerName: 'No', customerNumber: '9833330099', address: 'X' } })).status, 403, `${label} saveCustomer must be 403`);
      assert.strictEqual((await client.callGetV1(`/api/v1/finance/customer/${fx.custRichA1.id}/summary`)).status, 403, `${label} finance summary must be 403`);
    }
    check('D-17 7-role RBAC & Cross-BU / Cross-City isolation verified');

    // =========================================================================
    // SUITE F: Restart Persistence Verification
    // =========================================================================
    await stopServer(serverHandle);
    serverHandle = null;
    serverHandle2 = startIsolatedServer(TEST_PORT, dbUrl, tmpDataFile);
    await waitForHealth(TEST_PORT);
    const sa2 = await loginAs(TEST_PORT, 'test_superadmin', 'TestPass@123');
    const persistProf = await sa2.callApi('getCustomerProfile', { customerId: multiId });
    assert.strictEqual(persistProf.status, 200);
    assert.strictEqual(persistProf.body.profile.addresses.length, 2);
    assert.strictEqual(persistProf.body.profile.vehicles.length, 2);
    assert.strictEqual(persistProf.body.profile.solarInstallations.length, 1);
    const persistAudit = await sa2.callApi('getAuditLogs', { entityType: 'customer', entityId: fx.custRichA1.id });
    assert.strictEqual(persistAudit.status, 200);
    assert(Array.isArray(persistAudit.body.logs) && persistAudit.body.logs.length >= 1, 'Audit log entries persisted');
    check('Server restart persistence verified against isolated PostgreSQL');

    await pg.end();
    console.log(`\nALL ${results.length}/${results.length} CUSTOMER PG/RBAC TESTS PASSED!`);
  } finally {
    await stopServer(serverHandle);
    await stopServer(serverHandle2);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('\nTEST FAILED:', err);
  process.exit(1);
});
