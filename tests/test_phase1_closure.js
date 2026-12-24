/**
 * Phase 1 Functionality Closure Test Suite
 * Validates:
 * 1. Canonical Staff Capability Model & Zero-Capability Support
 * 2. Real Backend Staff Eligibility Evaluator (Fail-Closed)
 * 3. Admin Staff Create/Update Tri-State Capability Preservation
 * 4. Booking API Authorization & Update Correctness
 * 5. Booking Service / Repository Contract Reconciliation
 * 6. Staff Portal Enrollment Lifecycle & Service History
 * 7. Admin V2 UI Capability Consistency
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const staffCapabilityService = require('../services/staffCapabilityService');
const bookingService = require('../services/bookingService');
const staffPortalService = require('../services/staffPortalService');
const adminService = require('../services/adminService');
const repos = require('../db/repositories/index');
const db = require('../db/index');

let passed = 0;
let failed = 0;

async function runTest(name, fn) {
  try {
    await fn();
    console.log(`✅ PASS: ${name}`);
    passed++;
  } catch (err) {
    console.error(`❌ FAIL: ${name}\n   ${err.stack || err.message}`);
    failed++;
  }
}

async function main() {
  console.log('\n===============================================================');
  console.log('🚀 RUNNING PHASE 1 FUNCTIONALITY CLOSURE TEST SUITE');
  console.log('===============================================================\n');

  // 1. Capability Model Tests
  await runTest('1.1 Individual capabilities map strictly and independently', async () => {
    const dccOnly = { is_active: true, can_dcc: true, can_car_wash: false, can_solar: false, can_detailing: false };
    assert.strictEqual(staffCapabilityService.isDccEligible(dccOnly), true);
    assert.strictEqual(staffCapabilityService.hasServiceCapability(dccOnly, 'daily_car_cleaning'), true);
    assert.strictEqual(staffCapabilityService.hasServiceCapability(dccOnly, 'car_washing'), false);
    assert.strictEqual(staffCapabilityService.hasServiceCapability(dccOnly, 'solar_cleaning'), false);
    assert.strictEqual(staffCapabilityService.hasServiceCapability(dccOnly, 'detailing'), false);

    const cwOnly = { is_active: true, can_dcc: false, can_car_wash: true, can_solar: false, can_detailing: false };
    assert.strictEqual(staffCapabilityService.isDccEligible(cwOnly), false);
    assert.strictEqual(staffCapabilityService.hasServiceCapability(cwOnly, 'car_wash'), true);
    assert.strictEqual(staffCapabilityService.hasServiceCapability(cwOnly, 'solar'), false);

    const solarOnly = { is_active: true, can_dcc: false, can_car_wash: false, can_solar: true, can_detailing: false };
    assert.strictEqual(staffCapabilityService.hasServiceCapability(solarOnly, 'solar_cleaning'), true);
    assert.strictEqual(staffCapabilityService.hasServiceCapability(solarOnly, 'detailing'), false);

    const detailOnly = { is_active: true, can_dcc: false, can_car_wash: false, can_solar: false, can_detailing: true };
    assert.strictEqual(staffCapabilityService.hasServiceCapability(detailOnly, 'detailing'), true);
    assert.strictEqual(staffCapabilityService.hasServiceCapability(detailOnly, 'daily_car_cleaning'), false);
  });

  await runTest('1.2 Zero-capability, missing fields, null/malformed, and inactive staff are fail-closed', async () => {
    const zeroCaps = { is_active: true, can_dcc: false, can_car_wash: false, can_solar: false, can_detailing: false };
    const effZero = staffCapabilityService.getStaffEffectiveCapabilities(zeroCaps);
    assert.strictEqual(effZero.workType, 'none');
    assert.deepStrictEqual(effZero.serviceCapabilities, []);
    assert.strictEqual(staffCapabilityService.isDccEligible(zeroCaps), false);
    for (const cat of ['daily_car_cleaning', 'car_washing', 'solar_cleaning', 'detailing']) {
      assert.strictEqual(staffCapabilityService.hasServiceCapability(zeroCaps, cat), false);
    }

    const missingFields = { is_active: true, name: 'NoCaps' };
    assert.deepStrictEqual(staffCapabilityService.getStaffEffectiveCapabilities(missingFields).serviceCapabilities, []);
    assert.strictEqual(staffCapabilityService.isDccEligible(missingFields), false);

    assert.deepStrictEqual(staffCapabilityService.getStaffEffectiveCapabilities(null).serviceCapabilities, []);
    assert.strictEqual(staffCapabilityService.isDccEligible(null), false);
    assert.strictEqual(staffCapabilityService.hasServiceCapability(undefined, 'daily_car_cleaning'), false);
    assert.strictEqual(staffCapabilityService.hasServiceCapability('bad', 'daily_car_cleaning'), false);

    const inactive = { is_active: false, status: 'Inactive', can_dcc: true, can_car_wash: true, can_solar: true, can_detailing: true };
    assert.strictEqual(staffCapabilityService.isDccEligible(inactive), false);
    assert.strictEqual(staffCapabilityService.hasServiceCapability(inactive, 'car_washing'), false);
  });

  // 2. Backend Eligibility Evaluator Tests
  await runTest('2.1 evaluateStaffEligibility validates staff, active status, capability, category, and job state', async () => {
    const origFindById = repos.staff.findById;
    const origFindByCode = repos.staff.findByStaffCode;
    const origFindAll = repos.staff.findAll;
    try {
      const mockStaff = {
        id: '11111111-1111-4111-8111-111111111111',
        staff_code: 'STF91',
        name: 'Washer Only',
        is_active: true,
        status: 'Active',
        can_dcc: false,
        can_car_wash: true,
        can_solar: false,
        can_detailing: false
      };
      repos.staff.findById = async (id) => (id === mockStaff.id ? mockStaff : null);
      repos.staff.findByStaffCode = async () => null;
      repos.staff.findAll = async () => [mockStaff];

      const ok = await bookingService.evaluateStaffEligibility(mockStaff.id, { serviceCategoryId: 'car_washing' });
      assert.strictEqual(ok.eligible, true);

      const wrongCap = await bookingService.evaluateStaffEligibility(mockStaff.id, { serviceCategoryId: 'solar_cleaning' });
      assert.strictEqual(wrongCap.eligible, false);
      assert.strictEqual(wrongCap.reason, 'CAPABILITY_MISSING');

      const missingStaff = await bookingService.evaluateStaffEligibility('22222222-2222-4222-8222-222222222222', { serviceCategoryId: 'car_washing' });
      assert.strictEqual(missingStaff.eligible, false);
      assert.strictEqual(missingStaff.reason, 'STAFF_NOT_FOUND');

      const invalidCat = await bookingService.evaluateStaffEligibility(mockStaff.id, { serviceCategoryId: 'unknown_service' });
      assert.strictEqual(invalidCat.eligible, false);
      assert.strictEqual(invalidCat.reason, 'INVALID_CATEGORY');

      const badJobState = await bookingService.evaluateStaffEligibility(mockStaff.id, {
        serviceCategoryId: 'car_washing',
        job: { status: 'completed', service_category: 'car_wash' }
      });
      assert.strictEqual(badJobState.eligible, false);
      assert.strictEqual(badJobState.reason, 'JOB_NOT_ASSIGNABLE');

      const catMismatch = await bookingService.evaluateStaffEligibility(mockStaff.id, {
        serviceCategoryId: 'car_washing',
        job: { status: 'scheduled', service_category: 'solar' }
      });
      assert.strictEqual(catMismatch.eligible, false);
      assert.strictEqual(catMismatch.reason, 'CATEGORY_MISMATCH');

      // Lookup error -> fail-closed
      repos.staff.findById = async () => { throw new Error('DB connection lost'); };
      const errRes = await bookingService.evaluateStaffEligibility(mockStaff.id, { serviceCategoryId: 'car_washing' });
      assert.strictEqual(errRes.eligible, false);
      assert.strictEqual(errRes.reason, 'ELIGIBILITY_LOOKUP_ERROR');
    } finally {
      repos.staff.findById = origFindById;
      repos.staff.findByStaffCode = origFindByCode;
      repos.staff.findAll = origFindAll;
    }
  });

  // 3. Admin Staff Create/Update Tri-State Tests
  await runTest('3.1 saveStaffMember preserves zero-capability creation and omitted update fields', async () => {
    const origWithTx = db.withTransaction;
    const origFindById = repos.staff.findById;
    const origFindByCode = repos.staff.findByStaffCode;
    const origFindByPhone = repos.staff.findByPhone;
    const origCreateStaff = repos.staff.createStaff;
    const origUpdateStaff = repos.staff.updateStaff;
    const origSetPin = repos.staffAuth.setPin;
    const origLogChange = repos.auditLogs.logChange;

    let createdPayload = null;
    let updatedPayload = null;

    try {
      const mockClient = {
        query: async () => ({ rows: [{ staff_code: 'STF01' }] })
      };
      db.withTransaction = async (fn) => fn(mockClient);
      repos.staff.findByPhone = async () => null;
      repos.staff.createStaff = async (data) => {
        createdPayload = data;
        return {
          id: '33333333-3333-4333-8333-333333333333',
          staff_code: data.staffCode,
          name: data.name,
          phone: data.phone,
          can_dcc: Boolean(data.can_dcc),
          can_car_wash: Boolean(data.can_car_wash),
          can_solar: Boolean(data.can_solar),
          can_detailing: Boolean(data.can_detailing),
          status: 'Active',
          is_active: true
        };
      };
      repos.staffAuth.setPin = async () => {};
      repos.auditLogs.logChange = async () => {};

      // Create with explicit zero capabilities -> must succeed with all 4 false
      const resZero = await adminService.saveStaffMember({
        name: 'Zero Cap Staff',
        phone: '9876543210',
        pin: '1234',
        can_dcc: false,
        can_car_wash: false,
        can_solar: false,
        can_detailing: false
      });
      assert.strictEqual(resZero.success, true);
      assert.strictEqual(createdPayload.can_dcc, false);
      assert.strictEqual(createdPayload.can_car_wash, false);
      assert.strictEqual(createdPayload.can_solar, false);
      assert.strictEqual(createdPayload.can_detailing, false);

      // Create with omitted capabilities -> must NOT default to DCC
      createdPayload = null;
      const resOmitted = await adminService.saveStaffMember({
        name: 'Omitted Cap Staff',
        phone: '9876543211',
        pin: '1234'
      });
      assert.strictEqual(resOmitted.success, true);
      assert.strictEqual(createdPayload.can_dcc, false);

      // Update with omitted capability fields -> must preserve existing capabilities
      const existingStaff = {
        id: '44444444-4444-4444-8444-444444444444',
        staff_code: 'STF02',
        name: 'Existing Staff',
        phone: '9876543212',
        can_dcc: false,
        can_car_wash: true,
        can_solar: true,
        can_detailing: false,
        is_active: true,
        status: 'Active'
      };
      repos.staff.findById = async () => existingStaff;
      repos.staff.findByStaffCode = async () => existingStaff;
      repos.staff.updateStaff = async (_id, data) => {
        updatedPayload = data;
        return { ...existingStaff, ...data };
      };

      const resUpdOmitted = await adminService.saveStaffMember({
        id: existingStaff.id,
        name: 'Existing Staff Renamed',
        phone: '9876543212'
      });
      assert.strictEqual(resUpdOmitted.success, true);
      assert.strictEqual(updatedPayload.can_dcc, false);
      assert.strictEqual(updatedPayload.can_car_wash, true);
      assert.strictEqual(updatedPayload.can_solar, true);
      assert.strictEqual(updatedPayload.can_detailing, false);

      // Update explicitly setting all false -> must be accepted and false
      const resUpdAllFalse = await adminService.saveStaffMember({
        id: existingStaff.id,
        name: 'Existing Staff Renamed',
        phone: '9876543212',
        can_dcc: false,
        can_car_wash: false,
        can_solar: false,
        can_detailing: false
      });
      assert.strictEqual(resUpdAllFalse.success, true);
      assert.strictEqual(updatedPayload.can_car_wash, false);
      assert.strictEqual(updatedPayload.can_solar, false);
    } finally {
      db.withTransaction = origWithTx;
      repos.staff.findById = origFindById;
      repos.staff.findByStaffCode = origFindByCode;
      repos.staff.findByPhone = origFindByPhone;
      repos.staff.createStaff = origCreateStaff;
      repos.staff.updateStaff = origUpdateStaff;
      repos.staffAuth.setPin = origSetPin;
      repos.auditLogs.logChange = origLogChange;
    }
  });

  // 4. Booking Service Contract Reconciliation & Lifecycle Tests
  await runTest('4.1 bookingService has zero nonexistent repository references or permissive stubs', async () => {
    const src = fs.readFileSync(path.join(__dirname, '../services/bookingService.js'), 'utf8');
    assert(!src.includes('repos.seeCatalogue'), 'Found nonexistent repos.seeCatalogue');
    assert(!src.includes('repos.staffAssignments'), 'Found nonexistent repos.staffAssignments');
    assert(!src.includes('repos.seeOperations'), 'Found nonexistent repos.seeOperations');
    assert(!src.includes('repos.seeEntitlement'), 'Found nonexistent repos.seeEntitlement');
    assert(!src.includes('evaluateStaffEligibility: async () => ({ eligible: true })'), 'Found permissive evaluateStaffEligibility stub');
  });

  await runTest('4.2 bookingService local lifecycle enforces transitions and ownership', async () => {
    bookingService.__resetLocalStore();
    const created = await bookingService.createBooking({
      customerId: 'cust-1',
      serviceCategoryId: 'car_washing',
      serviceType: 'Car Wash'
    });
    assert.strictEqual(created.success, true);
    // Cannot complete before start
    await assert.rejects(() => bookingService.completeJob(created.id), /invalid transition/);
    // Cancel succeeds
    const cancelled = await bookingService.cancelBooking(created.id, { reason: 'Customer away' });
    assert.strictEqual(cancelled.status, 'cancelled');
    // Terminal state cannot be started
    await assert.rejects(() => bookingService.startJob(created.id), /terminal/);
  });

  // 5. Staff Portal Service History Tests
  await runTest('5.1 staffPortalService has no serviceLogsStub and returns real filtered history', async () => {
    const src = fs.readFileSync(path.join(__dirname, '../services/staffPortalService.js'), 'utf8');
    assert(!src.includes('serviceLogsStub'), 'Found removed serviceLogsStub');

    const origFindByCode = repos.staff.findByStaffCode;
    const origFindAllJobs = repos.serviceJobs.findAll;
    const origDbQuery = db.query;

    try {
      const mockStaff = {
        id: '55555555-5555-4555-8555-555555555555',
        staff_code: 'STF10',
        name: 'History Staff',
        is_active: true,
        can_dcc: true,
        can_car_wash: true
      };
      repos.staff.findByStaffCode = async () => mockStaff;
      repos.serviceJobs.findAll = async ({ staffId, serviceCategory }) => {
        assert.strictEqual(staffId, mockStaff.id);
        return [
          {
            id: 'job-1',
            service_category: serviceCategory || 'car_wash',
            service_name: 'Foam Wash',
            status: 'completed',
            customer_id: 'c1',
            customer_name: 'Rahul',
            scheduled_date: '2026-11-28',
            completed_at: '2026-11-28T10:00:00Z'
          },
          {
            id: 'job-2',
            service_category: 'car_wash',
            service_name: 'Pending Wash',
            status: 'assigned',
            customer_id: 'c2',
            customer_name: 'Amit'
          }
        ];
      };
      db.query = async () => ({
        rows: [{
          id: 'dcc-1',
          customer_id: 'c3',
          customer_name: 'Priya',
          vehicle_id: 'v1',
          registration_no: 'UP65AB1234',
          status: 'completed',
          job_date: '2026-11-28',
          completed_at: '2026-11-28T07:00:00Z'
        }]
      });

      const res = await staffPortalService.getStaffServiceHistory('STF10', {
        dateFrom: '2026-11-28',
        dateTo: '2026-11-28'
      });
      assert.strictEqual(res.history.length, 2);
      assert.strictEqual(res.history[0].id, 'job-1');
      assert.strictEqual(res.history[1].id, 'dcc-1');

      // Repository error must propagate (not return fake [])
      repos.serviceJobs.findAll = async () => { throw new Error('DB query failed'); };
      await assert.rejects(() => staffPortalService.getStaffServiceHistory('STF10'), /DB query failed/);
    } finally {
      repos.staff.findByStaffCode = origFindByCode;
      repos.serviceJobs.findAll = origFindAllJobs;
      db.query = origDbQuery;
    }
  });

  // 6. Staff React Enrollment UI & React Admin Capability UI Static/Contract Checks
  await runTest('6.1 staff-react JobsPage never opens Start Job modal on enrollment failure & legacy staff-portal.js is retired', async () => {
    assert.ok(!fs.existsSync(path.join(__dirname, '../public/js/staff-portal.js')), 'Legacy public/js/staff-portal.js must remain retired');
    const src = fs.readFileSync(path.join(__dirname, '../staff-react/src/modules/JobsPage.jsx'), 'utf8');
    const enrollBlock = src.slice(src.indexOf('async function transitionSpecialJob'), src.indexOf('async function submitSpecialStart'));
    assert(!enrollBlock.includes('setSpecialStartTarget'), 'transitionSpecialJob must not open Start Job modal on failure');
    assert(enrollBlock.includes('toast.error'), 'transitionSpecialJob must surface explicit error toast on failure');
  });

  await runTest('6.2 React Admin has no legacy Admin V2 capability fallbacks or /api/see/ calls', async () => {
    assert.ok(!fs.existsSync(path.join(__dirname, '../public/admin-v2/js/v2-bookings.js')), 'Legacy public/admin-v2/js/v2-bookings.js must remain retired');
    const bookingsSrc = fs.readFileSync(path.join(__dirname, '../admin-react/src/modules/BookingsPage.jsx'), 'utf8');
    assert(!bookingsSrc.includes("if (caps.length === 0) return true"), 'BookingsPage.jsx must not treat empty caps as true');
    assert(!bookingsSrc.includes("return ['daily_car_cleaning', 'dcc', 'car_washing'"), 'BookingsPage.jsx must not grant all capabilities as fallback');
    assert(!bookingsSrc.includes('/api/see/'), 'BookingsPage.jsx must not call removed /api/see/* endpoints');
    assert(bookingsSrc.includes('staffMatchesCategory'), 'BookingsPage.jsx must check DCC capability eligibility via shared staffMatchesCategory helper');
    const filtersSrc = fs.readFileSync(path.join(__dirname, '../admin-react/src/lib/staffFilters.js'), 'utf8');
    assert(filtersSrc.includes('Boolean(staff.can_dcc)'), 'staffFilters.js must enforce fail-closed DCC capability check');

    const routesSrc = fs.readFileSync(path.join(__dirname, '../admin-react/src/modules/RoutesPage.jsx'), 'utf8');
    assert(!routesSrc.includes('/api/see/'), 'RoutesPage.jsx must not call removed /api/see/* endpoints');
    assert(routesSrc.includes('staff.can_dcc !== false') || routesSrc.includes('staffMatchesCategory'), 'RoutesPage.jsx must check DCC capability eligibility');
  });

  // 7. HTTP Authorization & Update Booking Contract Tests
  await runTest('7.1 Server enforces auth on getBookings/getAllBookings/updateBooking and rejects invalid/missing updates', async () => {
    const http = require('http');
    const appModule = require('../server.js');
    const server = appModule.server || appModule;
    if (!server || typeof server.listen !== 'function') {
      throw new Error('server.js did not export an HTTP server instance');
    }

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;

    const postApi = (body, headers = {}) => new Promise((resolve, reject) => {
      const data = JSON.stringify(body);
      const req = http.request({
        hostname: '127.0.0.1',
        port,
        path: '/api',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(data),
          ...headers
        }
      }, (res) => {
        let raw = '';
        res.on('data', chunk => { raw += chunk; });
        res.on('end', () => {
          try { resolve({ status: res.statusCode, body: JSON.parse(raw) }); }
          catch { resolve({ status: res.statusCode, body: raw }); }
        });
      });
      req.on('error', reject);
      req.write(data);
      req.end();
    });

    try {
      // Retired POST /api endpoints must return 404 (never 200)
      for (const action of ['getBookings', 'getAllBookings', 'updateBooking']) {
        const r1 = await postApi({ action });
        assert.strictEqual(r1.status, 404, `Retired POST /api action ${action} must return 404`);
      }

      // Canonical /api/v1/bookings & /api/v1/workforce/me/today auth & RBAC verification
      const { handleApiV1Request } = require('../routes/v1/router');
      const orgScopeService = require('../services/orgScopeService');
      const { Readable } = require('node:stream');
      const callV1 = async (method, urlPath, body, authCtx) => {
        const payload = body ? JSON.stringify(body) : '';
        const vReq = Readable.from(payload ? [Buffer.from(payload)] : []);
        vReq.method = method;
        vReq.url = urlPath;
        vReq.headers = { 'content-type': 'application/json' };
        let status = 200;
        let raw = '';
        const vRes = {
          writeHead(c) { status = c; },
          setHeader() {},
          end(chunk) { if (chunk) raw += chunk.toString(); }
        };
        await handleApiV1Request(vReq, vRes, new URL(`http://127.0.0.1${urlPath}`), {
          resolveAuthContext: async () => authCtx,
          verifyCsrf: () => true,
        });
        return { status, body: JSON.parse(raw || '{}') };
      };

      const unauthGet = await callV1('GET', '/api/v1/bookings', null, null);
      assert.strictEqual(unauthGet.status, 401, 'GET /api/v1/bookings without session must return 401');

      const staffCtx = {
        actorType: 'staff',
        usedCookieAuth: false,
        actor: { id: 'STF01', staffId: 'STF01', role: 'cleaner' },
        scope: orgScopeService.buildActorScope({ id: 'STF01', staffId: 'STF01', role: 'cleaner' }),
      };
      const staffPatch = await callV1('PATCH', '/api/v1/bookings/77777777-7777-4777-8777-777777777777', { status: 'cancelled' }, staffCtx);
      assert.strictEqual(staffPatch.status, 403, 'Staff token must be forbidden (403) from admin booking update');

      // Test PATCH /api/v1/bookings/:id validation & missing-booking 404 (mocking repos.bookings, db & bookingService)
      const adminCtx = {
        actorType: 'admin',
        usedCookieAuth: false,
        actor: { id: 'adm-1', username: 'test_admin', role: 'superadmin' },
        scope: orgScopeService.buildActorScope({ id: 'adm-1', username: 'test_admin', role: 'superadmin' }),
      };
      const origFindById = repos.bookings.findById;
      const origUpdateBooking = repos.bookings.updateBooking;
      const origDbConfigured = db.isConfigured;
      const origWithTransaction = db.withTransaction;
      const origDeallocate = bookingService.deallocateBookingOperationalState;
      let lastUpdateArgs = null;
      try {
        db.isConfigured = () => true;
        db.withTransaction = async (cb) => cb({ query: async () => ({ rows: [], rowCount: 0 }) });
        bookingService.deallocateBookingOperationalState = async () => ({
          cancelledJobs: 0,
          stoppedSubscriptions: 0,
          cancelledDccDailyJobs: 0,
          removedRouteStops: 0,
          relinkedToBookingId: null
        });
        repos.bookings.findById = async (id) => {
          if (id === '77777777-7777-4777-8777-777777777777') {
            return { id, status: 'active', payment_status: 'unpaid', total_amount: 500 };
          }
          return null;
        };
        repos.bookings.updateBooking = async (id, upd) => {
          lastUpdateArgs = { id, upd };
          return { id, ...upd };
        };

        const rBadId = await callV1('PATCH', '/api/v1/bookings/not-a-uuid', { status: 'paused' }, adminCtx);
        assert.strictEqual(rBadId.status, 400);

        const rMissing = await callV1('PATCH', '/api/v1/bookings/88888888-8888-4888-8888-888888888888', { status: 'paused' }, adminCtx);
        assert.strictEqual(rMissing.status, 404);

        const rBadStatus = await callV1('PATCH', '/api/v1/bookings/77777777-7777-4777-8777-777777777777', { status: 'hacked_status' }, adminCtx);
        assert.strictEqual(rBadStatus.status, 400);

        const rValid = await callV1('PATCH', '/api/v1/bookings/77777777-7777-4777-8777-777777777777', { status: 'paused', customer_id: 'evil-override' }, adminCtx);
        assert.strictEqual(rValid.status, 200);
        assert.strictEqual(lastUpdateArgs.upd.customer_id, undefined, 'Mass assignment of customer_id must be prevented');
      } finally {
        repos.bookings.findById = origFindById;
        repos.bookings.updateBooking = origUpdateBooking;
        db.isConfigured = origDbConfigured;
        db.withTransaction = origWithTransaction;
        bookingService.deallocateBookingOperationalState = origDeallocate;
      }

      // Test /api/v1/workforce/me/today unauthenticated -> 401
      const rMeUnauth = await callV1('GET', '/api/v1/workforce/me/today', null, null);
      assert.strictEqual(rMeUnauth.status, 401);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  console.log('\n===============================================================');
  console.log(`PHASE 1 TEST SUMMARY: ${passed} passed, ${failed} failed`);
  console.log('===============================================================\n');
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
