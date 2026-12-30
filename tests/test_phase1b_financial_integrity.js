'use strict';

/**
 * Isolated Phase 1B Financial Ledger & Transaction Integrity Test Suite
 *
 * Strictly isolated from production/staging databases:
 * - Forces DATABASE_URL='' and NODE_ENV='test'
 * - Asserts startupSafety.classifyDatabaseTarget(...).isProductionDb === false
 * - Uses in-memory mocked db.query / db.withTransaction & temporary DATA_FILE
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const os = require('os');
const http = require('http');

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = '';
process.env.PORT = '0';
process.env.ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'Phase1BTestAdmin!99';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cwp-ph1b-'));
const tmpDataFile = path.join(tmpDir, 'local_data.json');
process.env.DATA_FILE = tmpDataFile;
fs.writeFileSync(tmpDataFile, JSON.stringify({ staffList: [], serviceJobs: [], customers: [] }));

const startupSafety = require('../lib/startupSafety');
const dbTarget = startupSafety.classifyDatabaseTarget(process.env.DATABASE_URL || '');
assert.strictEqual(dbTarget.isProductionDb, false, 'PRECONDITION FAILED: Must never run against production DB');

const db = require('../db/index');
const repos = require('../db/repositories/index');
const bookingService = require('../services/bookingService');
const paymentService = require('../services/paymentService');
const offlineSyncService = require('../services/offlineSyncService');
const orgScopeService = require('../services/orgScopeService');
const appServer = require('../server');

function makeUuid(n) {
  const hex = String(n).padStart(12, '0');
  return `11111111-1111-4111-8111-${hex}`;
}

function makeMockAuthSessionRow(adminCsrf) {
  return {
    id: makeUuid(901),
    user_type: 'admin',
    admin_id: makeUuid(900),
    admin_username: 'phase1b_admin',
    admin_role: 'superadmin',
    admin_active: true,
    username: 'phase1b_admin',
    role: 'superadmin',
    csrf_token: adminCsrf,
    last_activity_at: new Date().toISOString(),
    created_at: new Date().toISOString(),
    expires_at: new Date(Date.now() + 3600000).toISOString()
  };
}

async function run() {
  let passed = 0;
  let failed = 0;

  async function test(name, fn) {
    try {
      await fn();
      passed++;
      console.log(`  PASS: ${name}`);
    } catch (err) {
      failed++;
      console.error(`  FAIL: ${name}\n   -> ${err.stack || err.message}`);
    }
  }

  // Helper to run an isolated HTTP request against appServer.server on canonical /api/v1/* endpoints
  async function httpV1(method, reqPath, body = null, { cookie, csrf, bearer, origin } = {}) {
    return new Promise((resolve, reject) => {
      if (!appServer.server.listening) {
        appServer.server.listen(0, '127.0.0.1', () => send());
      } else {
        send();
      }
      function send() {
        const addr = appServer.server.address();
        const payload = body !== null ? JSON.stringify(body) : '';
        const headers = {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload)
        };
        if (cookie) headers.Cookie = cookie;
        if (csrf) headers['X-CSRF-Token'] = csrf;
        if (bearer) headers.Authorization = `Bearer ${bearer}`;
        if (origin) headers.Origin = origin;
        const req = http.request({
          hostname: '127.0.0.1',
          port: addr.port,
          path: reqPath,
          method,
          headers
        }, (res) => {
          let raw = '';
          res.on('data', (c) => { raw += c; });
          res.on('end', () => {
            try {
              resolve({ status: res.statusCode, headers: res.headers, body: JSON.parse(raw || '{}') });
            } catch (e) {
              resolve({ status: res.statusCode, headers: res.headers, body: raw });
            }
          });
        });
        req.on('error', reject);
        if (payload) req.write(payload);
        req.end();
      }
    });
  }

  // Obtain a real admin session + CSRF cookie via canonical POST /api/v1/auth/admin/login
  let adminCsrf = '';
  let adminCookie = '';
  let adminBearer = '';
  {
    const origIsCfg = db.isConfigured;
    const origQuery = db.query;
    const origCountAdmins = repos.adminUsers.countAdmins;
    const origFindAdmin = repos.adminUsers.findByUsername;
    const origTouchLogin = repos.adminUsers.updateLastLogin;
    const origCreateSess = repos.authSessions.createSession;
    const origFindSess = repos.authSessions.findActiveSession;
    const origTouchSess = repos.authSessions.touchAdminSession;
    const origFindDev = repos.adminSecurity.findDeviceByTokenHash;
    const origUpsertDev = repos.adminSecurity.upsertDevice;
    const origLogSec = repos.adminSecurity.logEvent;
    try {
      db.isConfigured = () => true;
      db.query = async () => ({ rows: [] });
      repos.adminUsers.countAdmins = async () => 1;
      repos.adminUsers.findByUsername = async () => ({ id: makeUuid(900), username: 'admin', role: 'superadmin', is_active: true });
      repos.adminUsers.updateLastLogin = async () => {};
      repos.authSessions.createSession = async () => ({});
      repos.authSessions.findActiveSession = async () => null;
      repos.authSessions.touchAdminSession = async () => {};
      if (repos.adminSecurity) {
        if (origFindDev) repos.adminSecurity.findDeviceByTokenHash = async () => null;
        if (origUpsertDev) repos.adminSecurity.upsertDevice = async () => ({ id: makeUuid(950) });
        if (origLogSec) repos.adminSecurity.logEvent = async () => {};
      }
      const loginRes = await httpV1('POST', '/api/v1/auth/admin/login', { username: 'admin', password: process.env.ADMIN_PASSWORD });
      assert.strictEqual(loginRes.status, 200, `POST /api/v1/auth/admin/login failed: ${JSON.stringify(loginRes.body)}`);
      const setCookies = Array.isArray(loginRes.headers['set-cookie']) ? loginRes.headers['set-cookie'] : [];
      const sessPair = setCookies.map(c => c.split(';')[0]).find(c => c.startsWith('cwp_adm_sess='));
      const csrfPair = setCookies.map(c => c.split(';')[0]).find(c => c.startsWith('cwp_adm_csrf='));
      adminCsrf = csrfPair ? csrfPair.split('=')[1] : (loginRes.body.csrfToken || '');
      adminCookie = (sessPair && csrfPair) ? `${sessPair}; ${csrfPair}` : '';
      adminBearer = loginRes.body.token || '';
      assert(adminCookie || adminBearer, `loginAdmin must return session cookie or bearer token: ${JSON.stringify(loginRes.headers)}`);
    } finally {
      db.isConfigured = origIsCfg;
      db.query = origQuery;
      repos.adminUsers.countAdmins = origCountAdmins;
      repos.adminUsers.findByUsername = origFindAdmin;
      repos.adminUsers.updateLastLogin = origTouchLogin;
      repos.authSessions.createSession = origCreateSess;
      repos.authSessions.findActiveSession = origFindSess;
      repos.authSessions.touchAdminSession = origTouchSess;
      if (repos.adminSecurity) {
        if (origFindDev) repos.adminSecurity.findDeviceByTokenHash = origFindDev;
        if (origUpsertDev) repos.adminSecurity.upsertDevice = origUpsertDev;
        if (origLogSec) repos.adminSecurity.logEvent = origLogSec;
      }
    }
  }

  // -------------------------------------------------------------------------
  // TEST 1: T-FIN-300-CREATE — bookingsRepo.createBooking sets due_amount=total_amount, paid_amount=0, payment_status='unpaid', business_unit_id
  // -------------------------------------------------------------------------
  await test('T-FIN-300-CREATE: bookingsRepo.createBooking enforces due_amount = total_amount, paid_amount = 0, unpaid, BU', async () => {
    const buId = makeUuid(1);
    const custId = makeUuid(2);
    const locId = makeUuid(3);
    const vehId = makeUuid(4);
    const pkgId = makeUuid(5);
    const bookingId = makeUuid(100);
    let capturedInsertParams = null;

    const fakeBooking = {
      id: bookingId,
      customer_id: custId,
      package_id: pkgId,
      asset_type: 'vehicle',
      vehicle_id: vehId,
      location_id: locId,
      business_unit_id: buId,
      total_amount: 1600,
      paid_amount: 0,
      due_amount: 1600,
      payment_status: 'unpaid',
      historical_classification: 'verified',
      status: 'active'
    };

    const fakeClient = {
      query: async (sql, params) => {
        if (/to_regclass/i.test(sql)) return { rows: [{ ready: true }] };
        if (/FROM public\.purchase_snapshots/i.test(sql)) return { rows: [] };
        if (/INSERT INTO public\.purchase_snapshots/i.test(sql)) return { rows: [{ id: makeUuid(800), sale_reference: params[0] }] };
        if (/INSERT INTO public\.entitlement_accounts/i.test(sql)) return { rows: [{ id: makeUuid(801), purchased_qty: 1, remaining_qty: 1 }] };
        if (/INSERT INTO public\.entitlement_ledger/i.test(sql)) return { rows: [{ id: makeUuid(802) }] };
        if (/SELECT b\.\*/i.test(sql)) return { rows: [fakeBooking] };
        if (/FROM public\.package_items/i.test(sql) && /SUM/i.test(sql)) return { rows: [{ wash_qty: 0 }] };
        if (/FROM public\.package_items/i.test(sql)) return { rows: [{ '?column?': 1 }] };
        if (/FROM public\.bookings b/i.test(sql)) return { rows: [] };
        if (/FROM public\.business_units/i.test(sql)) return { rows: [{ id: buId }] };
        if (/INSERT INTO public\.bookings/i.test(sql)) {
          capturedInsertParams = params;
          assert(/paid_amount/i.test(sql), 'INSERT must explicitly include paid_amount');
          assert(/due_amount/i.test(sql), 'INSERT must explicitly include due_amount');
          assert(/business_unit_id/i.test(sql), 'INSERT must explicitly include business_unit_id');
          return { rows: [fakeBooking] };
        }
        if (/INSERT INTO public\.booking_consumables/i.test(sql)) return { rows: [] };
        return { rows: [] };
      }
    };

    const created = await repos.bookings.createBooking({
      customerId: custId,
      packageId: pkgId,
      assetType: 'vehicle',
      vehicleId: vehId,
      locationId: locId,
      totalAmount: 1600,
      paymentStatus: 'paid' // Attempt to spoof 'paid'
    }, [], fakeClient);

    assert.strictEqual(created.due_amount, 1600);
    assert.strictEqual(created.paid_amount, 0);
    assert.strictEqual(created.payment_status, 'unpaid');
    assert.strictEqual(created.business_unit_id, buId);
    assert(capturedInsertParams.includes(buId), 'BU ID must be passed in INSERT');
    assert(capturedInsertParams.includes('unpaid'), 'payment_status must be forced to unpaid');
    assert.strictEqual(Number(created.total_amount), Number(created.paid_amount) + Number(created.due_amount));
  });

  // -------------------------------------------------------------------------
  // TEST 2: bookingsRepo.createBooking resolves addon unitPrice strictly from DB catalog (ignores client unitPrice: 0)
  // -------------------------------------------------------------------------
  await test('bookingsRepo.createBooking ignores client-supplied addon unitPrice=0 and uses DB catalog price', async () => {
    const buId = makeUuid(1);
    const addonId = makeUuid(6);
    let insertedAddonPrice = null;

    const fakeClient = {
      query: async (sql, params) => {
        if (/to_regclass/i.test(sql)) return { rows: [{ ready: true }] };
        if (/FROM public\.purchase_snapshots/i.test(sql)) return { rows: [] };
        if (/INSERT INTO public\.purchase_snapshots/i.test(sql)) return { rows: [{ id: makeUuid(803), sale_reference: params[0] }] };
        if (/INSERT INTO public\.entitlement_accounts/i.test(sql)) return { rows: [{ id: makeUuid(804), purchased_qty: 1, remaining_qty: 1 }] };
        if (/INSERT INTO public\.entitlement_ledger/i.test(sql)) return { rows: [{ id: makeUuid(805) }] };
        if (/FROM public\.package_items/i.test(sql)) return { rows: [] };
        if (/FROM public\.bookings b/i.test(sql)) return { rows: [] };
        if (/FROM public\.business_units/i.test(sql)) return { rows: [{ id: buId }] };
        if (/INSERT INTO public\.bookings/i.test(sql)) return { rows: [{ id: makeUuid(101), customer_id: makeUuid(2), service_id: makeUuid(7), status: 'active' }] };
        if (/SELECT id AS service_id/i.test(sql)) return { rows: [] };
        if (/SELECT price FROM public\.addons/i.test(sql)) return { rows: [{ price: 450 }] };
        if (/INSERT INTO public\.booking_addons/i.test(sql)) {
          insertedAddonPrice = params[3];
          return { rows: [] };
        }
        if (/SELECT b\.\*/i.test(sql)) return { rows: [{ id: makeUuid(101), total_amount: 450, paid_amount: 0, due_amount: 450, payment_status: 'unpaid' }] };
        return { rows: [] };
      }
    };

    await repos.bookings.createBooking({
      customerId: makeUuid(2),
      serviceId: makeUuid(7),
      assetType: 'vehicle',
      vehicleId: makeUuid(4),
      locationId: makeUuid(3),
      totalAmount: 450
    }, [{ addonId, quantity: 1, unitPrice: 0 }], fakeClient);

    assert.strictEqual(insertedAddonPrice, 450, 'Addon unitPrice must come from DB catalog, not client 0');
  });

  // -------------------------------------------------------------------------
  // TEST 3: bookingService.createBooking ignores client servicePrice & paymentStatus for DCC bookings
  // -------------------------------------------------------------------------
  await test('bookingService.createBooking resolves DCC price from catalog and forces paymentStatus=unpaid', async () => {
    const origIsConfigured = db.isConfigured;
    const origWithTx = db.withTransaction;
    const backups = {
      custById: repos.customers.findById,
      pkgById: repos.catalog.findPackageById,
      locById: repos.serviceLocations.findById,
      vehById: repos.vehicles.findById,
      createBk: repos.bookings.createBooking
    };

    let capturedBkPayload = null;
    const origNodeEnv3 = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = 'development';
      db.isConfigured = () => true;
      db.withTransaction = async (fn) => fn({ query: async () => ({ rows: [] }) });
      repos.customers.findById = async () => ({ id: makeUuid(2), name: 'Test Cust' });
      repos.catalog.findPackageById = async () => ({
        id: makeUuid(5),
        name: 'DCC Monthly',
        includes_dcc: true,
        includes_car: true,
        includes_solar: false,
        price_5_seater: 1200,
        price_5_plus_seater: 1500,
        items: []
      });
      repos.serviceLocations.findById = async () => ({ id: makeUuid(3), customer_id: makeUuid(2) });
      repos.vehicles.findById = async () => ({ id: makeUuid(4), customer_id: makeUuid(2), seater_type: '5_plus_seater' });
      repos.bookings.createBooking = async (data) => {
        capturedBkPayload = data;
        return { id: makeUuid(102), ...data, paid_amount: 0, due_amount: data.totalAmount };
      };

      const res = await bookingService.createBooking({
        customerId: makeUuid(2),
        locationId: makeUuid(3),
        vehicleId: makeUuid(4),
        serviceCategoryId: 'daily_car_cleaning',
        serviceType: 'DCC Monthly',
        packageId: makeUuid(5),
        servicePrice: 0, // Spoofed 0 price
        paymentStatus: 'paid' // Spoofed paid status
      }, 'admin');

      assert.strictEqual(res.success, true);
      assert.strictEqual(capturedBkPayload.totalAmount, 1500, 'Must use 5_plus_seater catalog price 1500');
      assert.strictEqual(capturedBkPayload.paymentStatus, 'unpaid', 'Must override spoofed paid to unpaid');
    } finally {
      process.env.NODE_ENV = origNodeEnv3;
      db.isConfigured = origIsConfigured;
      db.withTransaction = origWithTx;
      repos.customers.findById = backups.custById;
      repos.catalog.findPackageById = backups.pkgById;
      repos.serviceLocations.findById = backups.locById;
      repos.vehicles.findById = backups.vehById;
      repos.bookings.createBooking = backups.createBk;
    }
  });

  // -------------------------------------------------------------------------
  // TEST 4: HTTP PATCH /api/v1/bookings/:id rejects client-supplied paymentStatus='paid' & totalAmount < confirmedPaid
  // -------------------------------------------------------------------------
  await test('HTTP PATCH /api/v1/bookings/:id rejects client paymentStatus=paid and totalAmount < paid_amount', async () => {
    const origIsConfigured = db.isConfigured;
    const origQuery = db.query;
    const origFindById = repos.bookings.findById;
    const origResolveScope = repos.orgAccess.resolveActorScopeFromDb;
    const bookingId = makeUuid(103);

    try {
      db.isConfigured = () => true;
      repos.orgAccess.resolveActorScopeFromDb = async () => orgScopeService.buildActorScope({ id: makeUuid(900), username: 'admin', role: 'superadmin' });
      db.query = async (sql) => {
        if (/auth_sessions/i.test(sql)) {
          return { rows: [makeMockAuthSessionRow(adminCsrf)] };
        }
        return { rows: [] };
      };
      repos.bookings.findById = async () => ({
        id: bookingId,
        customer_id: makeUuid(2),
        status: 'active',
        payment_status: 'partial',
        total_amount: 1600,
        paid_amount: 600,
        due_amount: 1000,
        asset_type: 'vehicle'
      });

      const r1 = await httpV1('PATCH', `/api/v1/bookings/${bookingId}`, { paymentStatus: 'paid' }, { bearer: adminBearer });
      assert.strictEqual(r1.status, 400, `Unexpected status ${r1.status}: ${JSON.stringify(r1.body)}`);
      assert(/Cannot mark booking as 'paid' directly/i.test(r1.body?.error?.message || r1.body?.error || ''));

      const r2 = await httpV1('PATCH', `/api/v1/bookings/${bookingId}`, { totalAmount: 400 }, { bearer: adminBearer });
      assert.strictEqual(r2.status, 400);
      assert(/cannot be less than confirmed paid amount/i.test(r2.body?.error?.message || r2.body?.error || ''));
    } finally {
      db.isConfigured = origIsConfigured;
      db.query = origQuery;
      repos.bookings.findById = origFindById;
      repos.orgAccess.resolveActorScopeFromDb = origResolveScope;
    }
  });

  // -------------------------------------------------------------------------
  // TEST 5: bookingsRepo.updateBooking recalculates due_amount when totalAmount changes
  // -------------------------------------------------------------------------
  await test('bookingsRepo.updateBooking recalculates due_amount & payment_status when totalAmount changes', async () => {
    const bookingId = makeUuid(104);
    let state = { id: bookingId, total_amount: 1600, paid_amount: 600, due_amount: 1000, payment_status: 'partial', historical_classification: 'verified' };

    const fakeClient = {
      query: async (sql, params) => {
        if (/UPDATE public\.bookings\s+SET total_amount/i.test(sql)) {
          state.total_amount = params[1];
          return { rows: [{ ...state }] };
        }
        if (/SELECT \* FROM public\.bookings WHERE id = \$1 FOR UPDATE/i.test(sql)) {
          return { rows: [{ ...state }] };
        }
        if (/FROM public\.payment_allocations/i.test(sql)) {
          return { rows: [{ paid: 600 }] };
        }
        if (/UPDATE public\.bookings\s+SET paid_amount/i.test(sql)) {
          state.paid_amount = params[1];
          state.due_amount = params[2];
          state.payment_status = params[3];
          return { rows: [{ ...state }] };
        }
        if (/SELECT b\.\*/i.test(sql)) {
          return { rows: [{ ...state }] };
        }
        return { rows: [] };
      }
    };

    const updated = await repos.bookings.updateBooking(bookingId, { totalAmount: 1200 }, fakeClient);
    assert.strictEqual(updated.total_amount, 1200);
    assert.strictEqual(updated.paid_amount, 600);
    assert.strictEqual(updated.due_amount, 600);
    assert.strictEqual(updated.payment_status, 'partial');
    assert.strictEqual(updated.total_amount, updated.paid_amount + updated.due_amount);
  });

  // -------------------------------------------------------------------------
  // TEST 6: T-FIN-300-WAIVE & Prorata without fabricated payment allocations
  // -------------------------------------------------------------------------
  await test('T-FIN-300-WAIVE: cancelAndSettleCentralBooking waive zeroes due_amount & prorata_paid never fabricates paid', async () => {
    const origIsConfigured = db.isConfigured;
    const origWithTx = db.withTransaction;
    const origFindForUpdate = repos.bookings.findByIdForUpdate;
    const origUpdateBooking = repos.bookings.updateBooking;
    const origRecalc = repos.payments.recalculateBookingPaymentSummary;
    const origLog = repos.auditLogs.logChange;

    const bookingId = makeUuid(105);
    let bookingState = {
      id: bookingId,
      customer_id: makeUuid(2),
      vehicle_id: makeUuid(4),
      status: 'active',
      total_amount: 1900,
      paid_amount: 0,
      due_amount: 1900,
      payment_status: 'unpaid',
      historical_classification: 'verified',
      start_date: '2026-12-01',
      notes: ''
    };

    const origNodeEnv6 = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = 'development';
      db.isConfigured = () => true;
      db.withTransaction = async (fn) => fn({
        query: async (sql) => {
          if (/to_regclass/i.test(sql)) return { rows: [{ ready: true }] };
          if (/FROM public\.payment_allocations/i.test(sql)) return { rows: [{ confirmed_paid: 0 }] };
          return { rows: [] };
        }
      });
      repos.bookings.findByIdForUpdate = async () => ({ ...bookingState });
      repos.bookings.updateBooking = async (_id, upd) => {
        if (upd.totalAmount !== undefined) bookingState.total_amount = upd.totalAmount;
        if (upd.status !== undefined) bookingState.status = upd.status;
        return { ...bookingState };
      };
      repos.payments.recalculateBookingPaymentSummary = async () => {
        bookingState.paid_amount = 0;
        bookingState.due_amount = Math.max(0, bookingState.total_amount - 0);
        bookingState.payment_status = 'unpaid';
        return { ...bookingState };
      };
      let auditCalled = false;
      repos.auditLogs.logChange = async () => { auditCalled = true; };

      // 6A: Waive ₹1,900 unpaid booking
      const waiveRes = await bookingService.cancelAndSettleCentralBooking({
        bookingId,
        settlementMode: 'waive',
        reason: 'Customer cancelled'
      }, 'admin');
      assert.strictEqual(waiveRes.booking.total_amount, 0);
      assert.strictEqual(waiveRes.booking.due_amount, 0);
      assert.strictEqual(waiveRes.booking.payment_status, 'unpaid');
      assert.strictEqual(auditCalled, true);

      // 6B: Prorata_paid with 0 confirmed allocations must NOT become 'paid'
      bookingState.status = 'active';
      bookingState.total_amount = 1900;
      bookingState.due_amount = 1900;
      const proRes = await bookingService.cancelAndSettleCentralBooking({
        bookingId,
        settlementMode: 'prorata_paid',
        settledAmount: 950,
        reason: 'Pro-rata test'
      }, 'admin');
      assert.strictEqual(proRes.booking.total_amount, 950);
      assert.strictEqual(proRes.booking.due_amount, 950);
      assert.strictEqual(proRes.paymentStatus, 'unpaid', 'Must NOT fabricate paymentStatus=paid without confirmed allocation');
    } finally {
      process.env.NODE_ENV = origNodeEnv6;
      db.isConfigured = origIsConfigured;
      db.withTransaction = origWithTx;
      repos.bookings.findByIdForUpdate = origFindForUpdate;
      repos.bookings.updateBooking = origUpdateBooking;
      repos.payments.recalculateBookingPaymentSummary = origRecalc;
      repos.auditLogs.logChange = origLog;
    }
  });

  // -------------------------------------------------------------------------
  // TEST 7: legacy_unverified preservation in recalculateBookingPaymentSummary
  // -------------------------------------------------------------------------
  await test('recalculateBookingPaymentSummary preserves legacy_unverified when confirmedPaid=0 while syncing due_amount', async () => {
    const bId = makeUuid(106);
    let updatedParams = null;
    const fakeClient = {
      query: async (sql, params) => {
        if (/SELECT \* FROM public\.bookings/i.test(sql)) {
          return { rows: [{ id: bId, total_amount: 0, paid_amount: 0, due_amount: 1900, payment_status: 'unpaid', historical_classification: 'legacy_unverified' }] };
        }
        if (/FROM public\.payment_allocations/i.test(sql)) return { rows: [{ paid: 0 }] };
        if (/UPDATE public\.bookings/i.test(sql)) {
          updatedParams = params;
          return { rows: [{ id: bId, total_amount: 0, paid_amount: 0, due_amount: params[1], payment_status: 'unpaid', historical_classification: 'legacy_unverified' }] };
        }
        return { rows: [] };
      }
    };
    const res = await repos.payments.recalculateBookingPaymentSummary(bId, fakeClient);
    assert.strictEqual(res.historical_classification, 'legacy_unverified');
    assert.strictEqual(res.due_amount, 0);
    assert.strictEqual(updatedParams[1], 0);
  });

  // -------------------------------------------------------------------------
  // TEST 8: paymentService allocation & audit-failure rollback
  // -------------------------------------------------------------------------
  await test('paymentService enforces allocation ceiling and does not swallow audit_logs failures', async () => {
    const origWithTx = db.withTransaction;
    const origFindPay = repos.payments.findEffectivePaymentById;
    const origLog = repos.auditLogs.logChange;

    try {
      // 8A: Over-allocation rejected
      db.withTransaction = async (fn) => fn({
        query: async (sql) => {
          if (/FROM public\.payments WHERE id/i.test(sql)) {
            return { rows: [{ id: makeUuid(200), customer_id: makeUuid(2), business_unit_id: makeUuid(1), amount: 500, verification_status: 'confirmed' }] };
          }
          if (/FROM public\.payment_allocations/i.test(sql)) return { rows: [{ id: makeUuid(201), allocated_amount: 300 }] };
          return { rows: [] };
        }
      });
      await assert.rejects(
        () => paymentService.allocatePayment({ paymentId: makeUuid(200), allocations: [{ bookingId: makeUuid(100), amount: 250 }] }, 'admin'),
        /cannot exceed payment unallocated credit/i
      );

      // 8B: Audit failure propagates (not swallowed)
      db.withTransaction = async (fn) => fn({
        query: async (sql) => {
          if (/FROM public\.payments WHERE id/i.test(sql)) {
            return { rows: [{ id: makeUuid(200), customer_id: makeUuid(2), business_unit_id: makeUuid(1), amount: 500, verification_status: 'pending_verification', receiving_account_id: makeUuid(10), payment_date: '2026-12-16' }] };
          }
          return { rows: [] };
        }
      });
      const origUpdVer = repos.payments.updatePaymentVerificationStatus;
      const origInsVer = repos.payments.insertVerificationEvent;
      repos.payments.updatePaymentVerificationStatus = async () => ({});
      repos.payments.insertVerificationEvent = async () => ({});
      repos.auditLogs.logChange = async () => { throw new Error('AUDIT_WRITE_FAILED'); };

      await assert.rejects(
        () => paymentService.verifyStaffPayment({ paymentId: makeUuid(200), action: 'confirm' }, 'admin'),
        /AUDIT_WRITE_FAILED/
      );

      repos.payments.updatePaymentVerificationStatus = origUpdVer;
      repos.payments.insertVerificationEvent = origInsVer;
    } finally {
      db.withTransaction = origWithTx;
      repos.payments.findEffectivePaymentById = origFindPay;
      repos.auditLogs.logChange = origLog;
    }
  });

  // -------------------------------------------------------------------------
  // TEST 9: bookingService.completeJob rolls back when consumeReservedCredit fails (no SAVEPOINT)
  // -------------------------------------------------------------------------
  await test('bookingService.completeJob rolls back transaction when consumeReservedCredit fails', async () => {
    const origIsConfigured = db.isConfigured;
    const origWithTx = db.withTransaction;
    const origFindUpdate = repos.serviceJobs.findByIdForUpdate;
    const origComplete = repos.serviceJobs.completeJob;
    const origConsume = repos.bookingConsumables.consumeReservedCredit;

    let jobStatus = 'in_progress';
    const origNodeEnv9 = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = 'development';
      db.isConfigured = () => true;
      db.withTransaction = async (fn) => {
        const snapshot = jobStatus;
        try {
          return await fn({ query: async () => ({ rows: [] }) });
        } catch (err) {
          jobStatus = snapshot; // simulate TX rollback
          throw err;
        }
      };
      repos.serviceJobs.findByIdForUpdate = async () => ({ id: makeUuid(300), booking_id: makeUuid(100), service_id: makeUuid(7), status: jobStatus });
      repos.serviceJobs.completeJob = async () => { jobStatus = 'completed'; return { id: makeUuid(300), status: 'completed' }; };
      repos.bookingConsumables.consumeReservedCredit = async () => { throw new Error('ENTITLEMENT_DEDUCTION_FAILED'); };

      await assert.rejects(
        () => bookingService.completeJob(makeUuid(300), { actor: 'staff' }),
        /ENTITLEMENT_DEDUCTION_FAILED/
      );
      assert.strictEqual(jobStatus, 'in_progress', 'Job status must roll back to in_progress on entitlement failure');
    } finally {
      process.env.NODE_ENV = origNodeEnv9;
      db.isConfigured = origIsConfigured;
      db.withTransaction = origWithTx;
      repos.serviceJobs.findByIdForUpdate = origFindUpdate;
      repos.serviceJobs.completeJob = origComplete;
      repos.bookingConsumables.consumeReservedCredit = origConsume;
    }
  });

  // -------------------------------------------------------------------------
  // TEST 10: HTTP POST /api/v1/bookings/special-jobs/:id/complete rolls back atomically on consumeReservedCredit failure
  // -------------------------------------------------------------------------
  await test('HTTP completeSpecialJob rolls back transaction when consumeReservedCredit fails', async () => {
    const origIsConfigured = db.isConfigured;
    const origQuery = db.query;
    const origWithTx = db.withTransaction;
    const origFindById = repos.serviceJobs.findById;
    const origFindUpdate = repos.serviceJobs.findByIdForUpdate;
    const origComplete = repos.serviceJobs.completeJob;
    const origConsume = repos.bookingConsumables.consumeReservedCredit;
    const origSettingsGet = repos.settings.get;
    const origResolveScope = repos.orgAccess.resolveActorScopeFromDb;

    let jobStatus = 'in_progress';
    const jobId = makeUuid(301);
    try {
      db.isConfigured = () => true;
      repos.orgAccess.resolveActorScopeFromDb = async () => orgScopeService.buildActorScope({ id: makeUuid(900), username: 'admin', role: 'superadmin' });
      db.query = async (sql) => {
        if (/auth_sessions/i.test(sql)) {
          return { rows: [makeMockAuthSessionRow(adminCsrf)] };
        }
        return { rows: [] };
      };
      repos.settings.get = async () => ({ value: '24' });
      repos.serviceJobs.findById = async () => ({ id: jobId, booking_id: makeUuid(100), service_id: makeUuid(7), status: jobStatus, after_photos: ['https://cdn.example/a.jpg'] });
      db.withTransaction = async (fn) => {
        const snapshot = jobStatus;
        try {
          return await fn({ query: async () => ({ rows: [] }) });
        } catch (err) {
          jobStatus = snapshot;
          throw err;
        }
      };
      repos.serviceJobs.findByIdForUpdate = async () => ({ id: jobId, booking_id: makeUuid(100), service_id: makeUuid(7), status: jobStatus, updated_at: new Date().toISOString() });
      repos.serviceJobs.completeJob = async () => { jobStatus = 'completed'; return { id: jobId, status: 'completed' }; };
      repos.bookingConsumables.consumeReservedCredit = async () => {
        const err = new Error('SPECIAL_JOB_CREDIT_FAIL');
        err.statusCode = 409;
        err.code = 'SPECIAL_JOB_CREDIT_FAIL';
        throw err;
      };

      const res = await httpV1('POST', `/api/v1/bookings/special-jobs/${jobId}/complete`, {
        afterPhotoUrls: ['https://cdn.example/a.jpg']
      }, { bearer: adminBearer });

      assert.strictEqual(res.status, 409, `Unexpected status ${res.status}: ${JSON.stringify(res.body)}`);
      assert(/SPECIAL_JOB_CREDIT_FAIL/.test(res.body?.error?.message || res.body?.error?.code || ''));
      assert.strictEqual(jobStatus, 'in_progress', 'Special job status must roll back to in_progress');
    } finally {
      db.isConfigured = origIsConfigured;
      db.withTransaction = origWithTx;
      repos.serviceJobs.findById = origFindById;
      repos.serviceJobs.findByIdForUpdate = origFindUpdate;
      repos.serviceJobs.completeJob = origComplete;
      repos.bookingConsumables.consumeReservedCredit = origConsume;
      repos.settings.get = origSettingsGet;
      repos.orgAccess.resolveActorScopeFromDb = origResolveScope;
      db.query = origQuery;
    }
  });

  // -------------------------------------------------------------------------
  // TEST 11: offlineSyncService rollback on failure & retry idempotency (at-most-once deduction)
  // -------------------------------------------------------------------------
  await test('offlineSyncService rolls back on consumeReservedCredit failure and is idempotent on retry', async () => {
    const origIsConfigured = db.isConfigured;
    const origWithTx = db.withTransaction;
    const origStaffCode = repos.staff.findByStaffCode;
    const origFindUpdate = repos.serviceJobs.findByIdForUpdate;
    const origComplete = repos.serviceJobs.completeJob;
    const origConsume = repos.bookingConsumables.consumeReservedCredit;
    const origLog = repos.auditLogs.logChange;

    let jobStatus = 'in_progress';
    let consumeCalls = 0;
    const jobId = makeUuid(302);
    const staffId = makeUuid(50);

    try {
      db.isConfigured = () => true;
      db.withTransaction = async (fn) => {
        const snapshot = jobStatus;
        try {
          return await fn({ query: async () => ({ rows: [] }) });
        } catch (err) {
          jobStatus = snapshot;
          throw err;
        }
      };
      repos.staff.findByStaffCode = async () => ({ id: staffId, staff_code: 'STF01', is_active: true, status: 'Active', can_car_wash: true });
      repos.serviceJobs.findByIdForUpdate = async () => ({ id: jobId, booking_id: makeUuid(100), service_id: makeUuid(7), assigned_staff_id: staffId, service_category: 'car_wash', status: jobStatus });
      repos.serviceJobs.completeJob = async () => { jobStatus = 'completed'; return { id: jobId, status: 'completed' }; };
      repos.auditLogs.logChange = async () => ({});

      const evidenceSecurityService = require('../services/evidenceSecurityService');
      const origDetectDuplicates = evidenceSecurityService.detectDuplicates;
      const sharp = require('sharp');
      const jpegBuf = await sharp({
        create: { width: 400, height: 300, channels: 3, background: { r: 42, g: 120, b: 180 } }
      }).jpeg({ quality: 80 }).toBuffer();
      const validPhotoPayload = { base64: `data:image/jpeg;base64,${jpegBuf.toString('base64')}`, mimeType: 'image/jpeg' };
      const mockUploadPhotoFn = async () => 'https://res.cloudinary.com/cwp-test/image/upload/v1/after.jpg';
      evidenceSecurityService.detectDuplicates = async () => ({ isDuplicate: false, exactMatch: null, perceptualMatch: null, flags: [] });

      try {
        // 11A: Fail on first attempt -> rollback
        repos.bookingConsumables.consumeReservedCredit = async () => { throw new Error('OFFLINE_CREDIT_FAIL'); };
        const rFail = await offlineSyncService.processCompletionBatch({
          staffCodeOrId: 'STF01',
          uploadPhotoFn: mockUploadPhotoFn,
          completions: [{ jobId, clientMutationId: 'mut-fail-1', photos: [validPhotoPayload] }]
        });
        assert.strictEqual(rFail.results[0].status, 'error');
        assert(/OFFLINE_CREDIT_FAIL/.test(rFail.results[0].error || ''), `Expected OFFLINE_CREDIT_FAIL, got: ${rFail.results[0].error}`);
        assert.strictEqual(jobStatus, 'in_progress', 'Must roll back to in_progress');

        // 11B: Succeed on attempt 1, then retry -> consumeReservedCredit called exactly ONCE
        repos.bookingConsumables.consumeReservedCredit = async () => { consumeCalls++; return { id: makeUuid(999) }; };
        const rOk1 = await offlineSyncService.processCompletionBatch({
          staffCodeOrId: 'STF01',
          uploadPhotoFn: mockUploadPhotoFn,
          completions: [{ jobId, clientMutationId: 'mut-ok-1', photos: [validPhotoPayload] }]
        });
        assert.strictEqual(rOk1.results[0].status, 'synced');
        assert.strictEqual(rOk1.results[0].idempotent, false);
        assert.strictEqual(consumeCalls, 1);

        const rOk2 = await offlineSyncService.processCompletionBatch({
          staffCodeOrId: 'STF01',
          uploadPhotoFn: mockUploadPhotoFn,
          completions: [{ jobId, clientMutationId: 'mut-ok-1', photos: [validPhotoPayload] }]
        });
        assert.strictEqual(rOk2.results[0].status, 'synced');
        assert.strictEqual(rOk2.results[0].idempotent, true);
        assert.strictEqual(consumeCalls, 1, 'Retry must NOT double-consume entitlement');
      } finally {
        evidenceSecurityService.detectDuplicates = origDetectDuplicates;
      }
    } finally {
      db.isConfigured = origIsConfigured;
      db.withTransaction = origWithTx;
      repos.staff.findByStaffCode = origStaffCode;
      repos.serviceJobs.findByIdForUpdate = origFindUpdate;
      repos.serviceJobs.completeJob = origComplete;
      repos.bookingConsumables.consumeReservedCredit = origConsume;
      repos.auditLogs.logChange = origLog;
    }
  });

  // -------------------------------------------------------------------------
  // TEST 12: Cron reliability — runDccMissedSweep date scoping & runAutoVerifyExpiredJobs
  // -------------------------------------------------------------------------
  await test('Cron handlers: runDccMissedSweep scopes to IST date and runAutoVerifyExpiredJobs calls autoVerifyExpiredJobs', async () => {
    const origSweep = repos.dccDailyJobs.sweepMissedForDate;
    const origAutoVer = repos.serviceJobs.autoVerifyExpiredJobs;
    const origCreateDirectClient = db.createDirectClient;

    let sweptDateArg = null;
    let autoVerifyCalled = false;
    try {
      db.createDirectClient = () => ({
        on: () => {},
        connect: async () => {},
        query: async (sql) => (/pg_try_advisory_lock/i.test(sql) ? { rows: [{ locked: true }] } : { rows: [] }),
        end: async () => {},
        release: () => {},
      });
      repos.dccDailyJobs.sweepMissedForDate = async (d) => {
        sweptDateArg = d;
        return [{ id: makeUuid(400), job_date: d, status: 'missed' }];
      };
      repos.serviceJobs.autoVerifyExpiredJobs = async () => {
        autoVerifyCalled = true;
        return [{ id: makeUuid(401), status: 'verified', verified_by: 'auto_verify' }];
      };

      const swept = await appServer.runDccMissedSweep('2026-12-16');
      assert.strictEqual(sweptDateArg, '2026-12-16');
      assert.strictEqual(swept.length, 1);

      const verified = await appServer.runAutoVerifyExpiredJobs();
      assert.strictEqual(autoVerifyCalled, true);
      assert.strictEqual(verified.length, 1);
    } finally {
      db.createDirectClient = origCreateDirectClient;
      repos.dccDailyJobs.sweepMissedForDate = origSweep;
      repos.serviceJobs.autoVerifyExpiredJobs = origAutoVer;
    }
  });

  // -------------------------------------------------------------------------
  // TEST 13: Canonical React Admin Bookings & Finance UI error surfacing
  // -------------------------------------------------------------------------
  await test('Admin React BookingsPage, FinancePage & RecordPaymentPage surface validation/dependency errors via toast & DependencyErrorBanner', async () => {
    const bookingsPage = fs.readFileSync(path.join(__dirname, '../admin-react/src/modules/BookingsPage.jsx'), 'utf8');
    const financePage = fs.readFileSync(path.join(__dirname, '../admin-react/src/modules/FinancePage.jsx'), 'utf8');
    const recordPaymentPage = fs.readFileSync(path.join(__dirname, '../admin-react/src/modules/RecordPaymentPage.jsx'), 'utf8');

    assert(/toast\.error\(/.test(bookingsPage), 'BookingsPage.jsx must surface API/validation errors via toast');
    assert(/DependencyErrorBanner/.test(financePage) && /toast\.error\(/.test(financePage), 'FinancePage.jsx must surface dependency and payment errors');
    assert(/DependencyErrorBanner/.test(recordPaymentPage) && /toast\.error\(/.test(recordPaymentPage), 'RecordPaymentPage.jsx must surface dependency and payment errors');
  });

  if (appServer.server.listening) {
    await new Promise((r) => appServer.server.close(r));
  }
  fs.rmSync(tmpDir, { recursive: true, force: true });

  console.log(`\nPhase 1B Financial Integrity Suite Summary: ${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
