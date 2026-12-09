'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const vm = require('node:vm');

process.env.NODE_ENV = 'test';
process.env.ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'TestEditBooking@2026';

const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'public/admin-v2/index.html'), 'utf8');
const bookingsJs = fs.readFileSync(path.join(root, 'public/admin-v2/js/v2-bookings.js'), 'utf8');
const customersJs = fs.readFileSync(path.join(root, 'public/admin-v2/js/v2-customers.js'), 'utf8');
const bookingsCss = fs.readFileSync(path.join(root, 'public/admin-v2/css/v2-bookings.css'), 'utf8');

const db = require('../db');
const repos = require('../db/repositories');
const bookingConsumablesRepo = require('../db/repositories/bookingConsumablesRepo');
const appModule = require('../server');

async function testOwnershipAndDomContracts() {
  assert.match(html, /id="v2NavBtnServiceAssign"[\s\S]*?Create \/ Manage Booking/, 'Sidebar nav must say Create / Manage Booking');
  assert.match(html, /id="v2View_serviceAssign"[^>]*aria-label="Create \/ Manage Booking"/, 'Booking view aria-label must say Create / Manage Booking');
  assert.match(html, /id="v2BkBtnNewBooking"[\s\S]*?<span>Create Booking<\/span>/, 'Top-right primary CTA must say Create Booking');
  assert.match(html, /id="v2BkViewModeTabs"/, 'Booking view mode switcher must exist');
  assert.match(html, /id="v2BkCustomerWiseWrap"/, 'Customer-wise bookings container must exist');
  assert.match(html, /id="v2ModalEditBooking"/, 'v2ModalEditBooking must exist in public/admin-v2/index.html');
  assert.match(html, /id="v2BkEditModeToggle"/, 'Plan mode toggle must exist');
  assert.match(html, /data-bk-edit-mode="one_time"/, 'One-time conversion toggle must exist');
  assert.match(html, /v2-bookings\.css\?v=2\.2\.15/, 'v2-bookings.css cache buster must be bumped');
  assert.match(html, /v2-bookings\.js\?v=2\.3\.21/, 'v2-bookings.js cache buster must be bumped');
  assert.match(html, /v2-shell\.js\?v=2\.1\.7/, 'v2-shell.js cache buster must be bumped');
  assert.match(html, /v2-customers\.js\?v=2\.5\.35/, 'v2-customers.js cache buster must be bumped');
  assert.match(html, /v2-special-jobs\.js\?v=2\.2\.5/, 'v2-special-jobs.js cache buster must be bumped');
  assert.match(bookingsCss, /\.cwp-v2-bk-edit-mode-toggle/, 'Edit booking styles must exist in v2-bookings.css');
  assert.match(bookingsCss, /\.cwp-v2-bk-cw-card/, 'Customer-wise card styles must exist in v2-bookings.css');
  assert.match(customersJs, /data-edit-booking-id=/, 'Customer detail cards must render Edit Booking action');
  assert.match(customersJs, /openEditBookingModal/, 'v2-customers.js must delegate Edit Booking to v2-bookings');
  assert.match(bookingsJs, /openEditBookingModal/, 'v2-bookings.js must export openEditBookingModal');
  assert.match(bookingsJs, /function renderCustomerWiseBookings/, 'v2-bookings.js must render customer-wise bookings');
  console.log('PASS 1: Admin V2 ownership, DOM & cache-buster contracts verified');
}

async function testServerUpdateBookingAmcToOneTime() {
  const server = appModule.server || appModule;
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;

  const postApi = (payload, headers = {}) => new Promise((resolve, reject) => {
    const body = JSON.stringify(payload);
    const req = http.request({
      hostname: '127.0.0.1',
      port,
      path: '/api',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body),
        ...headers
      }
    }, (res) => {
      let data = '';
      res.on('data', c => { data += c; });
      res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(data) }));
    });
    req.on('error', reject);
    req.write(body);
    req.end();
  });

  const originals = {
    isConfigured: db.isConfigured,
    findById: repos.bookings.findById,
    updateBooking: repos.bookings.updateBooking,
    findPackageById: repos.catalog.findPackageById,
    findServiceById: repos.catalog.findServiceById,
    logChange: repos.auditLogs.logChange
  };

  try {
    const adminTok = appModule.createAdminSession('test_admin');
    const bookingId = '11111111-1111-4111-8111-111111111111';
    const customerId = '22222222-2222-4222-8222-222222222222';
    const solarPkgId = '33333333-3333-4333-8333-333333333333';
    const solarSvcId = '44444444-4444-4444-8444-444444444444';
    const washSvcId = '55555555-5555-4555-8555-555555555555';

    let capturedUpdate = null;
    let capturedAudit = null;

    db.isConfigured = () => true;
    repos.bookings.findById = async (id) => {
      if (id !== bookingId) return null;
      return {
        id: bookingId,
        customer_id: customerId,
        package_id: solarPkgId,
        service_id: null,
        asset_type: 'solar',
        solar_id: '66666666-6666-4666-8666-666666666666',
        location_id: '77777777-7777-4777-8777-777777777777',
        frequency: 'monthly',
        start_date: '2026-12-01',
        end_date: '2027-12-01',
        total_amount: 10800,
        payment_status: 'paid',
        total_count: 12,
        remaining_count: 11, // 1 cleaning already completed!
        status: 'active'
      };
    };
    repos.catalog.findPackageById = async (id) => (
      id === solarPkgId ? { id: solarPkgId, name: 'Solar Monthly AMC', includes_solar: true } : null
    );
    repos.catalog.findServiceById = async (id) => {
      if (id === solarSvcId) return { id: solarSvcId, category: 'solar', name: 'Solar Panel Cleaning' };
      if (id === washSvcId) return { id: washSvcId, category: 'car_wash', name: 'Car Wash' };
      return null;
    };
    repos.bookings.updateBooking = async (_id, updates) => {
      capturedUpdate = updates;
      return {
        id: bookingId,
        customer_id: customerId,
        package_id: updates.packageId ?? null,
        service_id: updates.serviceId ?? null,
        frequency: updates.frequency,
        total_count: updates.totalCount,
        remaining_count: updates.remainingCount,
        total_amount: updates.totalAmount,
        payment_status: updates.paymentStatus,
        start_date: updates.startDate || '2026-12-01',
        end_date: updates.endDate,
        status: updates.status || 'active',
        notes: updates.notes || null
      };
    };
    repos.auditLogs.logChange = async (entry) => {
      capturedAudit = entry;
    };

    // 1. Reject incompatible service category (Car Wash on Solar booking)
    const rBadSvc = await postApi({
      action: 'updateBooking',
      id: bookingId,
      packageId: null,
      serviceId: washSvcId
    }, { Authorization: `Bearer ${adminTok}` });
    assert.equal(rBadSvc.status, 400);
    assert.match(rBadSvc.body.error, /Solar bookings can only be switched to a Solar service/i);

    // 2. Reject setting totalCount < already used (0 < 1)
    const rLowTotal = await postApi({
      action: 'updateBooking',
      id: bookingId,
      totalCount: 0
    }, { Authorization: `Bearer ${adminTok}` });
    assert.equal(rLowTotal.status, 400);
    assert.match(rLowTotal.body.error, /cannot be less than already used/i);

    // 3. Reject setting both packageId and serviceId to null
    const rBothNull = await postApi({
      action: 'updateBooking',
      id: bookingId,
      packageId: null,
      serviceId: null
    }, { Authorization: `Bearer ${adminTok}` });
    assert.equal(rBothNull.status, 400);

    // 4. Valid conversion: Solar AMC (12 visits, 1 used) -> One-Time Solar Cleaning (1 visit, 0 left)
    const rConvert = await postApi({
      action: 'updateBooking',
      id: bookingId,
      packageId: null,
      serviceId: solarSvcId,
      frequency: 'one_time',
      totalCount: 1,
      totalAmount: 900,
      paymentStatus: 'paid',
      endDate: '2026-12-09',
      reason: 'Customer switched from AMC to One-Time Cleaning after 1st visit',
      notes: 'Switched to One-Time ₹900'
    }, { Authorization: `Bearer ${adminTok}` });

    assert.equal(rConvert.status, 200);
    assert.equal(rConvert.body.success, true);
    assert.equal(capturedUpdate.packageId, null);
    assert.equal(capturedUpdate.serviceId, solarSvcId);
    assert.equal(capturedUpdate.frequency, 'one_time');
    assert.equal(capturedUpdate.totalCount, 1);
    assert.equal(capturedUpdate.remainingCount, 0, 'Remaining count must auto-compute as totalCount - usedCount (1 - 1 = 0)');
    assert.equal(capturedUpdate.totalAmount, 900);
    assert.equal(capturedUpdate.endDate, '2026-12-09');
    assert.ok(capturedAudit && capturedAudit.entityType === 'booking' && capturedAudit.action === 'UPDATE');
    assert.equal(capturedAudit.afterState.reason, 'Customer switched from AMC to One-Time Cleaning after 1st visit');
    console.log('PASS 2: Server updateBooking converts Solar AMC -> One-Time Cleaning cleanly with guards & audit log');
  } finally {
    db.isConfigured = originals.isConfigured;
    repos.bookings.findById = originals.findById;
    repos.bookings.updateBooking = originals.updateBooking;
    repos.catalog.findPackageById = originals.findPackageById;
    repos.catalog.findServiceById = originals.findServiceById;
    repos.auditLogs.logChange = originals.logChange;
    await new Promise((resolve) => server.close(resolve));
  }
}

async function testConsumablesSyncAfterBookingUpdate() {
  const queries = [];
  const fakeClient = {
    query: async (sql, params = []) => {
      queries.push({ sql, params });
      if (sql.includes('FROM public.services WHERE id = $1')) {
        return { rows: [{ service_id: 'svc-solar-1', category: 'solar' }] };
      }
      if (sql.includes('FROM public.booking_consumables WHERE booking_id = $1')) {
        return {
          rows: [{
            id: 'bc-1',
            booking_id: 'bkg-1',
            customer_id: 'cust-1',
            service_id: 'svc-solar-1',
            service_category: 'solar',
            cadence_mode: 'cadence_scheduled',
            frequency: 'monthly',
            interval_days: 30,
            total_qty: 12,
            reserved_qty: 0,
            consumed_qty: 1,
            next_due_date: '2027-01-01',
            status: 'active'
          }]
        };
      }
      if (sql.includes('UPDATE public.booking_consumables')) {
        return { rows: [{ id: params[0], total_qty: params[6], consumed_qty: params[7], status: params[12], frequency: params[4] }] };
      }
      return { rows: [] };
    }
  };

  const synced = await bookingConsumablesRepo.syncAfterBookingUpdate({
    id: 'bkg-1',
    customer_id: 'cust-1',
    package_id: null,
    service_id: 'svc-solar-1',
    frequency: 'one_time',
    start_date: '2026-12-01',
    end_date: '2026-12-09',
    total_count: 1,
    remaining_count: 0,
    status: 'active',
    assigned_dcc_staff_id: null
  }, fakeClient);

  assert.equal(synced.length, 1);
  assert.equal(synced[0].total_qty, 1);
  assert.equal(synced[0].consumed_qty, 1);
  assert.equal(synced[0].frequency, 'one_time');
  assert.equal(synced[0].status, 'exhausted', 'Consumable row must transition to exhausted when 1/1 completed');
  const updCall = queries.find(q => q.sql.includes('UPDATE public.booking_consumables'));
  assert.equal(updCall.params[3], 'credit_pack', 'cadence_mode must switch to credit_pack');
  assert.equal(updCall.params[5], null, 'interval_days must clear to null for one_time');
  assert.equal(updCall.params[10], null, 'next_due_date must clear to null when 0 remaining');
  console.log('PASS 3: bookingConsumablesRepo.syncAfterBookingUpdate syncs AMC -> One-Time ledger cleanly');
}

async function testFrontendCustomerAndEditBookingVm() {
  const mkEl = (id, tag = 'div') => {
    const listeners = {};
    const classes = new Set();
    return {
      id,
      tagName: tag.toUpperCase(),
      value: '',
      innerHTML: '',
      textContent: '',
      hidden: false,
      disabled: false,
      required: false,
      min: '',
      style: {},
      options: [],
      selectedIndex: 0,
      dataset: {},
      classList: {
        add: (c) => classes.add(c),
        remove: (c) => classes.delete(c),
        toggle: (c, force) => (force === undefined ? (classes.has(c) ? classes.delete(c) : classes.add(c)) : (force ? classes.add(c) : classes.delete(c))),
        contains: (c) => classes.has(c)
      },
      setAttribute: () => {},
      getAttribute: () => null,
      addEventListener: (ev, fn) => { listeners[ev] = listeners[ev] || []; listeners[ev].push(fn); },
      reset: () => {},
      querySelector: () => null,
      querySelectorAll: () => [],
      closest: () => null,
      _listeners: listeners
    };
  };

  const elements = new Map();
  [
    ['v2BkEditForm', 'form'],
    ['v2BkEditId', 'input'],
    ['v2BkEditSubtitle', 'div'],
    ['v2BkEditError', 'div'],
    ['v2BkEditContextBanner', 'div'],
    ['v2BkEditModeToggle', 'div'],
    ['v2BkEditPackageField', 'div'],
    ['v2BkEditServiceField', 'div'],
    ['v2BkEditPackageId', 'select'],
    ['v2BkEditServiceId', 'select'],
    ['v2BkEditFrequency', 'select'],
    ['v2BkEditTotalCount', 'input'],
    ['v2BkEditRemainingPreview', 'div'],
    ['v2BkEditTotalAmount', 'input'],
    ['v2BkEditPriceHint', 'div'],
    ['v2BkEditPaymentStatus', 'select'],
    ['v2BkEditStartDate', 'input'],
    ['v2BkEditEndDate', 'input'],
    ['v2BkEditStatus', 'select'],
    ['v2BkEditLocationId', 'select'],
    ['v2BkEditStaffField', 'div'],
    ['v2BkEditStaffId', 'select'],
    ['v2BkEditReason', 'input'],
    ['v2BkEditNotes', 'input'],
    ['v2BkEditCancelBookingBtn', 'button'],
    ['v2BkEditRecalcPriceBtn', 'button'],
    ['v2BkEditSubmitBtn', 'button']
  ].forEach(([id, tag]) => elements.set(id, mkEl(id, tag)));

  const apiRequests = [];
  const overlayOpened = [];
  const overlayClosed = [];
  let onSavedCount = 0;

  const sandbox = {
    console,
    setTimeout,
    clearTimeout,
    sessionStorage: { getItem: () => 'tok' },
    localStorage: { getItem: () => 'tok' },
    document: {
      readyState: 'complete',
      getElementById: (id) => elements.get(id) || null,
      querySelectorAll: () => [],
      addEventListener: () => {}
    },
    window: null
  };
  sandbox.window = sandbox;
  sandbox.window.addEventListener = () => {};
  sandbox.window.CWP_ADMIN_V2 = {
    api: {
      request: async (action, payload) => {
        apiRequests.push({ action, payload });
        if (action === 'getServices') {
          return { services: [{ id: 'svc-solar-1', category: 'solar', name: 'Solar Panel Cleaning', is_active: true }] };
        }
        if (action === 'getPackages') {
          return {
            packages: [{
              id: 'pkg-amc-1',
              name: 'Solar Monthly AMC',
              validity_days: 365,
              includes_solar: true,
              includes_car: false,
              is_active: true,
              items: [{ service_id: 'svc-solar-1', service_category: 'solar', quantity: 12, frequency: 'monthly' }]
            }]
          };
        }
        if (action === 'getStaffList') return { staff: [] };
        if (action === 'getSolarPricingTiers') {
          return {
            tiers: [{
              id: 'tier-1',
              tier_name: 'Small (1-30 Panels)',
              min_panels: 1,
              max_panels: 30,
              per_panel_rate: 60,
              min_billing_onetime: 800,
              min_billing_amc: 650,
              is_active: true
            }]
          };
        }
        if (action === 'getCustomerProfile') {
          return { profile: { addresses: [{ id: 'loc-1', label: 'Home', address_text: 'Lanka, Varanasi', is_primary: true, is_active: true }] } };
        }
        if (action === 'updateBooking') {
          return { success: true, booking: { id: payload.id, ...payload } };
        }
        return {};
      },
      withLoadingButton: async (_btn, fn) => fn()
    },
    toast: { show: () => {}, success: () => {}, error: () => {}, warning: () => {}, info: () => {} },
    overlay: {
      open: (id) => overlayOpened.push(id),
      close: (id) => overlayClosed.push(id)
    }
  };

  vm.runInNewContext(bookingsJs, sandbox);
  sandbox.window.CWP_ADMIN_V2.bookings.init();

  const solarAmcBooking = {
    id: 'bkg-solar-1',
    customer_id: 'cust-1',
    customer_name: 'Ramesh Solar',
    package_id: 'pkg-amc-1',
    package_name: 'Solar Monthly AMC',
    service_id: null,
    asset_type: 'solar',
    solar_id: 'sol-1',
    panel_count: 15,
    location_id: 'loc-1',
    frequency: 'monthly',
    start_date: '2026-12-01',
    end_date: '2027-12-01',
    total_amount: 10800,
    payment_status: 'paid',
    total_count: 12,
    remaining_count: 11,
    status: 'active',
    notes: ''
  };

  await sandbox.window.CWP_ADMIN_V2.bookings.openEditBookingModal(solarAmcBooking, {
    onSaved: () => { onSavedCount++; }
  });

  assert.equal(overlayOpened[0], 'v2ModalEditBooking');
  assert.equal(elements.get('v2BkEditTotalCount').value, '12');

  // Simulate user clicking "One-Time / Single Service" mode toggle
  const toggleHandler = elements.get('v2BkEditModeToggle')._listeners.click[0];
  elements.get('v2BkEditServiceId').value = 'svc-solar-1';
  toggleHandler({ target: { closest: () => ({ getAttribute: () => 'one_time' }) } });

  assert.equal(elements.get('v2BkEditFrequency').value, 'one_time');
  assert.equal(elements.get('v2BkEditTotalCount').value, '1');
  assert.equal(elements.get('v2BkEditTotalAmount').value, '900', '15 panels * ₹60 = ₹900 One-Time rate');
  assert.match(elements.get('v2BkEditRemainingPreview').textContent, /Used: 1 · Remaining: 0/);

  // Submit form
  const submitHandler = elements.get('v2BkEditForm')._listeners.submit[0];
  await submitHandler({ preventDefault: () => {} });

  const updCall = apiRequests.find(r => r.action === 'updateBooking');
  assert.ok(updCall, 'updateBooking API must be called on submit');
  assert.equal(updCall.payload.id, 'bkg-solar-1');
  assert.equal(updCall.payload.packageId, null);
  assert.equal(updCall.payload.serviceId, 'svc-solar-1');
  assert.equal(updCall.payload.frequency, 'one_time');
  assert.equal(updCall.payload.totalCount, 1);
  assert.equal(updCall.payload.totalAmount, 900);
  assert.equal(overlayClosed[0], 'v2ModalEditBooking');
  assert.equal(onSavedCount, 1);
  console.log('PASS 4: Admin V2 Edit Booking modal converts Solar AMC -> One-Time in VM simulation');
}

async function testSolarManualEntryAndAssetInference() {
  const bookingService = require('../services/bookingService');
  bookingService.__resetLocalStore();

  // 1. Local fallback mode: createBooking with Solar manual entry and no vehicleId must keep solar metadata & succeed
  const localRes = await bookingService.createBooking({
    customerId: 'cust-solar-local',
    locationId: 'loc-1',
    serviceCategoryId: 'solar',
    serviceType: 'Solar Panel Cleaning',
    panelCount: 12,
    solarId: 'sol-local-1',
    scheduledDate: '2026-12-08',
    markCompleted: true,
    completionNotes: 'Cleaned all 12 panels cleanly'
  }, 'admin');
  assert.equal(localRes.success, true);
  assert.equal(localRes.job.status, 'completed');
  assert.equal(localRes.job.asset_type, 'solar');
  assert.equal(localRes.job.vehicle_id, null);
  assert.equal(localRes.job.solar_id, 'sol-local-1');
  assert.equal(localRes.job.panel_count, 12);

  // 2. Backend HTTP /api checks with Neon mocks:
  //    a) createBooking infers solar asset_type from solar package without requiring vehicleId
  //    b) createServiceJob infers solar category from booking even if caller omitted or sent non-solar category
  const server = appModule.server || appModule;
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;

  const postApi = (payload, headers = {}) => new Promise((resolve, reject) => {
    const body = JSON.stringify(payload);
    const req = http.request({
      hostname: '127.0.0.1',
      port,
      path: '/api',
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body), ...headers }
    }, (res) => {
      let raw = '';
      res.on('data', (c) => { raw += c; });
      res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(raw || '{}') }));
    });
    req.on('error', reject);
    req.write(body);
    req.end();
  });

  const originals = {
    isConfigured: db.isConfigured,
    withTransaction: db.withTransaction,
    custFindById: repos.customers.findById,
    locFindById: repos.serviceLocations.findById,
    pkgFindById: repos.catalog.findPackageById,
    svcFindById: repos.catalog.findServiceById,
    solarFindById: repos.solarInstallations.findById,
    solarFindByCust: repos.solarInstallations.findByCustomerId,
    calcSolarQuote: repos.catalog.calculateSolarQuote,
    bkgCreate: repos.bookings.createBooking,
    bkgFindById: repos.bookings.findById,
    bkgFindByIdForUpdate: repos.bookings.findByIdForUpdate,
    bkgDec: repos.bookings.decrementRemainingCount,
    sjCreate: repos.serviceJobs.createJob
  };

  try {
    const adminTok = appModule.createAdminSession('test_admin');

    const custId = '11111111-1111-4111-8111-111111111111';
    const locId = '22222222-2222-4222-8222-222222222222';
    const solId = '33333333-3333-4333-8333-333333333333';
    const solarPkgId = '44444444-4444-4444-8444-444444444444';
    const solarSvcId = '55555555-5555-4555-8555-555555555555';
    const solarBookingId = '66666666-6666-4666-8666-666666666666';

    let createdCentral = null;
    let createdJob = null;

    db.isConfigured = () => true;
    db.withTransaction = async (fn) => fn({ query: async () => ({ rows: [] }) });
    repos.customers.findById = async () => ({ id: custId, name: 'Rinku Solar', phone: '8004227300' });
    repos.serviceLocations.findById = async () => ({ id: locId, customer_id: custId, label: 'Home', address_text: 'Lanka' });
    repos.catalog.findPackageById = async (id) => (id === solarPkgId ? {
      id: solarPkgId,
      name: 'Solar Monthly AMC',
      includes_solar: true,
      includes_car: false,
      validity_days: 365,
      items: [{ service_id: solarSvcId, service_category: 'solar', quantity: 12, frequency: 'monthly' }]
    } : null);
    repos.catalog.findServiceById = async (id) => (id === solarSvcId ? {
      id: solarSvcId,
      name: 'Solar Panel Cleaning',
      category: 'solar'
    } : null);
    repos.solarInstallations.findById = async () => ({ id: solId, customer_id: custId, location_id: locId, panel_count: 15, is_active: true });
    repos.solarInstallations.findByCustomerId = async () => ([{ id: solId, customer_id: custId, location_id: locId, panel_count: 15, is_active: true }]);
    repos.catalog.calculateSolarQuote = async () => ({ totalAmount: 10800 });
    repos.bookings.createBooking = async (data) => { createdCentral = { id: solarBookingId, ...data }; return createdCentral; };
    repos.bookings.findById = async () => ({
      id: solarBookingId,
      customer_id: custId,
      location_id: locId,
      asset_type: 'solar',
      resolved_category: 'solar',
      vehicle_id: null,
      solar_id: solId,
      remaining_count: 1,
      status: 'active'
    });
    repos.bookings.findByIdForUpdate = repos.bookings.findById;
    repos.bookings.decrementRemainingCount = async () => ({ id: solarBookingId, remaining_count: 0 });
    repos.serviceJobs.createJob = async (data) => { createdJob = { id: 'job-solar-1', ...data }; return createdJob; };

    // Case A: createBooking for solar package WITHOUT passing assetType or solarId -> must infer solar & NOT require vehicleId!
    const rCreateCentral = await postApi({
      action: 'createBooking',
      customerId: custId,
      locationId: locId,
      packageId: solarPkgId
    }, { Authorization: `Bearer ${adminTok}` });
    assert.equal(rCreateCentral.status, 200, `Expected 200, got ${JSON.stringify(rCreateCentral.body)}`);
    assert.equal(createdCentral.assetType, 'solar');
    assert.equal(createdCentral.vehicleId, null);
    assert.equal(createdCentral.solarId, solId);

    // Case B: createServiceJob linked to solar booking WITHOUT vehicleId (even if caller sent car_wash) -> must create solar job!
    const rCreateJob = await postApi({
      action: 'createServiceJob',
      customerId: custId,
      bookingId: solarBookingId,
      serviceCategory: 'car_wash'
    }, { Authorization: `Bearer ${adminTok}` });
    assert.equal(rCreateJob.status, 200, `Expected 200, got ${JSON.stringify(rCreateJob.body)}`);
    assert.equal(createdJob.serviceCategory, 'solar');
    assert.equal(createdJob.assetType, 'solar');
    assert.equal(createdJob.vehicleId, null);
    assert.equal(createdJob.solarId, solId);

    const svcJobFindById = repos.serviceJobs.findById;
    const svcJobComplete = repos.serviceJobs.completeJob;
    const origConsReserve = repos.bookingConsumables.reserveCredit;
    const origConsConsume = repos.bookingConsumables.consumeReservedCredit;
    const origAuditLog = repos.auditLogs.logChange;
    const prevNodeEnv = process.env.NODE_ENV;
    const prevLocalFlag = process.env.USE_LOCAL_JOBS_TEST;
    try {
      createdJob = null;
      process.env.NODE_ENV = 'development';
      delete process.env.USE_LOCAL_JOBS_TEST;
      repos.serviceJobs.findById = async () => createdJob;
      repos.serviceJobs.completeJob = async (id, opts = {}) => {
        if (createdJob) {
          createdJob.status = 'completed';
          createdJob.completed_at = opts.completedAt;
        }
        return createdJob;
      };
      repos.auditLogs.logChange = async () => ({});
      repos.bookingConsumables.reserveCredit = async () => ({});
      repos.bookingConsumables.consumeReservedCredit = async () => ({});

      // Case C: createServiceBooking manual entry linked to solar booking even if caller passed stale 'car_wash' category -> must resolve solar & succeed without vehicleId!
      const rManualSolar = await postApi({
        action: 'createServiceBooking',
        bookingData: {
          customerId: custId,
          bookingId: solarBookingId,
          entitlementAccountId: solarBookingId,
          serviceCategoryId: 'car_wash',
          serviceType: 'Solar Panel Cleaning',
          panelCount: 15,
          markCompleted: true,
          scheduledDate: '2026-12-08'
        }
      }, { Authorization: `Bearer ${adminTok}` });
      assert.equal(rManualSolar.status, 200, `Expected 200, got ${JSON.stringify(rManualSolar.body)}`);
      assert.ok(createdJob, 'serviceJobs.createJob must be invoked in Neon path');
      assert.equal(createdJob.serviceCategory, 'solar');
      assert.equal(createdJob.assetType, 'solar');
      assert.equal(createdJob.vehicleId, null);
      assert.equal(createdJob.solarId, solId);
    } finally {
      process.env.NODE_ENV = prevNodeEnv;
      if (prevLocalFlag !== undefined) process.env.USE_LOCAL_JOBS_TEST = prevLocalFlag;
      repos.serviceJobs.findById = svcJobFindById;
      repos.serviceJobs.completeJob = svcJobComplete;
      repos.auditLogs.logChange = origAuditLog;
      repos.bookingConsumables.reserveCredit = origConsReserve;
      repos.bookingConsumables.consumeReservedCredit = origConsConsume;
    }

    console.log('PASS 5: Backend infers solar asset & category across createBooking / createServiceJob / createServiceBooking without false car/vehicle errors');
  } finally {
    db.isConfigured = originals.isConfigured;
    db.withTransaction = originals.withTransaction;
    repos.customers.findById = originals.custFindById;
    repos.serviceLocations.findById = originals.locFindById;
    repos.catalog.findPackageById = originals.pkgFindById;
    repos.catalog.findServiceById = originals.svcFindById;
    repos.solarInstallations.findById = originals.solarFindById;
    repos.solarInstallations.findByCustomerId = originals.solarFindByCust;
    repos.catalog.calculateSolarQuote = originals.calcSolarQuote;
    repos.bookings.createBooking = originals.bkgCreate;
    repos.bookings.findById = originals.bkgFindById;
    repos.bookings.findByIdForUpdate = originals.bkgFindByIdForUpdate;
    repos.bookings.decrementRemainingCount = originals.bkgDec;
    repos.serviceJobs.createJob = originals.sjCreate;
    await new Promise((resolve) => server.close(resolve));
  }
}

async function testFrontendSolarRedeemManualEntryVm() {
  const mkOption = (value, text, attrs = {}) => ({
    value,
    textContent: text,
    getAttribute: (k) => (attrs[k] !== undefined ? attrs[k] : null)
  });

  const makeEl = (id, tag = 'div') => {
    const listeners = {};
    const classes = new Set();
    let _innerHtml = '';
    const el = {
      id,
      tagName: tag.toUpperCase(),
      value: '',
      checked: false,
      files: [],
      textContent: '',
      hidden: false,
      disabled: false,
      required: false,
      min: '',
      style: {},
      options: [],
      selectedOptions: [],
      selectedIndex: 0,
      dataset: {},
      classList: {
        add: (c) => classes.add(c),
        remove: (c) => classes.delete(c),
        toggle: (c, force) => (force === undefined ? (classes.has(c) ? classes.delete(c) : classes.add(c)) : (force ? classes.add(c) : classes.delete(c))),
        contains: (c) => classes.has(c)
      },
      setAttribute: () => {},
      getAttribute: (k) => (k === 'data-bk-step' ? el._stepAttr : (k === 'data-bk-step-target' ? el._targetAttr : null)),
      addEventListener: (ev, fn) => { listeners[ev] = listeners[ev] || []; listeners[ev].push(fn); },
      reset: () => {},
      querySelector: () => null,
      querySelectorAll: () => [],
      closest: () => null,
      insertAdjacentHTML: (_pos, snippet) => {
        const valMatch = snippet.match(/value="([^"]*)"/);
        const txtMatch = snippet.match(/>([^<]*)</);
        if (valMatch) {
          const opt = mkOption(valMatch[1], txtMatch ? txtMatch[1] : valMatch[1]);
          el.options.push(opt);
          el.selectedOptions = [opt];
        }
      },
      _listeners: listeners
    };
    Object.defineProperty(el, 'innerHTML', {
      get: () => _innerHtml,
      set: (htmlStr) => {
        _innerHtml = String(htmlStr || '');
        if (el.tagName === 'SELECT') {
          el.options = [];
          const regex = /<option\s+value="([^"]*)"([^>]*)>([\s\S]*?)<\/option>/gi;
          let m;
          while ((m = regex.exec(_innerHtml)) !== null) {
            const rawAttrs = m[2] || '';
            const isPkgMatch = rawAttrs.match(/data-is-pkg="([^"]*)"/);
            const opt = mkOption(m[1], m[3], isPkgMatch ? { 'data-is-pkg': isPkgMatch[1] } : {});
            el.options.push(opt);
            if (/selected/i.test(rawAttrs)) el.value = opt.value;
          }
          if (el.options.length && !el.value) el.value = el.options[0].value;
          const sel = el.options.find(o => o.value === el.value) || el.options[0] || null;
          el.selectedOptions = sel ? [sel] : [];
        }
      }
    });
    return el;
  };

  const elements = new Map();
  [
    ['v2BkCreateForm', 'form'],
    ['v2BkCreateCustomerSearch', 'input'],
    ['v2BkCreateCustomer', 'select'],
    ['v2BkCreateLocation', 'select'],
    ['v2BkCreateCategory', 'select'],
    ['v2BkCreateVehicleField', 'div'],
    ['v2BkCreateVehicle', 'select'],
    ['v2BkCreateSolarField', 'div'],
    ['v2BkCreatePanelCount', 'input'],
    ['v2BkCreateService', 'select'],
    ['v2BkCreateServiceSummary', 'div'],
    ['v2BkCreatePackage', 'select'],
    ['v2BkCreateAddons', 'div'],
    ['v2BkCreatePriceCard', 'div'],
    ['v2BkCardServiceName', 'strong'],
    ['v2BkCardAssetDetails', 'div'],
    ['v2BkCardTotalAmount', 'strong'],
    ['v2BkCreatePrice', 'input'],
    ['v2BkCreatePaymentStatus', 'select'],
    ['v2BkNewBookingCategoryCol', 'div'],
    ['v2BkNewBookingSection', 'div'],
    ['v2BkStep2RedeemedNotice', 'div'],
    ['v2BkActivePackagesAlert', 'div'],
    ['v2BkStep3SummaryCard', 'div'],
    ['v2BkCreateDate', 'input'],
    ['v2BkCreateTime', 'select'],
    ['v2BkCreateStaff', 'select'],
    ['v2BkCreateStaffLabel', 'label'],
    ['v2BkCreateManualCompleteWrap', 'div'],
    ['v2BkCreateMarkCompleted', 'input'],
    ['v2BkCreateManualCompleteFields', 'div'],
    ['v2BkCreateAfterPhoto', 'input'],
    ['v2BkCreateNotesLabel', 'label'],
    ['v2BkCreateNotes', 'input'],
    ['v2BkCreateBackBtn', 'button'],
    ['v2BkCreateNextBtn', 'button'],
    ['v2BkCreateSubmitBtn', 'button']
  ].forEach(([id, tag]) => elements.set(id, makeEl(id, tag)));

  elements.get('v2BkCreateCategory').innerHTML = '<option value="car_wash" selected>Car Washing</option><option value="detailing">Detailing</option><option value="solar">Solar Panel Cleaning</option><option value="dcc">Daily Car Cleaning</option>';
  elements.get('v2BkCreateTime').innerHTML = '<option value="09:00 AM - 11:00 AM" selected>09:00 AM - 11:00 AM</option>';
  elements.get('v2BkCreatePaymentStatus').innerHTML = '<option value="unpaid" selected>Unpaid</option><option value="paid">Paid</option>';

  const syncSelected = (sel) => {
    const match = (sel.options || []).find(o => String(o.value) === String(sel.value));
    sel.selectedOptions = match ? [match] : [];
  };
  ['v2BkCreateCustomer', 'v2BkCreateLocation', 'v2BkCreateCategory', 'v2BkCreateVehicle', 'v2BkCreateService', 'v2BkCreatePackage'].forEach(id => {
    const el = elements.get(id);
    let _v = el.value;
    Object.defineProperty(el, 'value', {
      get: () => _v,
      set: (nv) => { _v = String(nv ?? ''); syncSelected(el); }
    });
  });

  const apiRequests = [];
  const toasts = [];
  const solarBookingId = 'bkg-solar-rinku-1';
  const customerId = 'cust-rinku-1';
  const locId = 'loc-lanka-1';
  const solarId = 'sol-rinku-1';
  const solarSvcId = 'svc-solar-1';

  const sandbox = {
    console,
    setTimeout,
    clearTimeout,
    sessionStorage: { getItem: () => 'tok' },
    localStorage: { getItem: () => 'tok' },
    document: {
      readyState: 'complete',
      getElementById: (id) => elements.get(id) || null,
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener: () => {}
    },
    window: null
  };
  sandbox.window = sandbox;
  sandbox.window.addEventListener = () => {};
  sandbox.window.CWP_ADMIN_V2 = {
    shell: { navigateTo: () => {} },
    api: {
      request: async (action, payload) => {
        apiRequests.push({ action, payload });
        if (action === 'getAllCustomers') {
          return [{ id: customerId, customerName: 'Rinku Tripathi', phone: '8004227300', customerNumber: '8004227300' }];
        }
        if (action === 'getServices') {
          return { services: [{ id: solarSvcId, category: 'solar', name: 'Solar Panel Cleaning', is_active: true }] };
        }
        if (action === 'getPackages') return { packages: [] };
        if (action === 'getStaffList') {
          return { staff: [{ id: 'stf-1', staffCode: 'STF01', name: 'Gaurav Kr Gupta', is_active: true, can_solar: true, can_car_wash: true }] };
        }
        if (action === 'getAddons') return { addons: [] };
        if (action === 'getCustomerProfile') {
          return {
            profile: {
              customer: { id: customerId, name: 'Rinku Tripathi', phone: '8004227300', service_category: 'Solar Panel Cleaning' },
              addresses: [{ id: locId, label: 'Home', address_text: 'Lanka', is_primary: true, is_active: true }],
              vehicles: [], // Zero vehicles registered!
              solarInstallations: [{ id: solarId, customer_id: customerId, location_id: locId, panel_count: 15, is_active: true }],
              bookings: [{
                id: solarBookingId,
                customer_id: customerId,
                location_id: locId,
                asset_type: 'solar',
                resolved_category: 'solar',
                service_id: solarSvcId,
                service_name: 'Solar Panel Cleaning',
                solar_id: solarId,
                panel_count: 15,
                total_count: 1,
                remaining_count: 1,
                status: 'active'
              }]
            }
          };
        }
        if (action === 'createServiceBooking') {
          return { success: true, booking: { id: 'job-created-1' } };
        }
        return {};
      },
      withLoadingButton: async (_btn, fn) => fn()
    },
    toast: {
      show: (msg, type) => toasts.push({ msg, type }),
      success: (msg) => toasts.push({ msg, type: 'success' }),
      error: (msg) => toasts.push({ msg, type: 'error' }),
      warning: (msg) => toasts.push({ msg, type: 'warning' }),
      info: (msg) => toasts.push({ msg, type: 'info' })
    },
    overlay: { open: () => {}, close: () => {} }
  };

  vm.runInNewContext(bookingsJs, sandbox);
  sandbox.window.CWP_ADMIN_V2.bookings.init();

  await sandbox.window.CWP_ADMIN_V2.bookings.openCreateAndRedeem(customerId, solarBookingId);

  assert.equal(elements.get('v2BkCreateCategory').value, 'solar', 'Solar package redemption MUST set category to solar (never car_wash)');
  assert.equal(elements.get('v2BkCreatePanelCount').value, '15', 'Solar redemption must auto-fill 15 panels');
  assert.doesNotMatch(elements.get('v2BkStep3SummaryCard').innerHTML, /No vehicles registered/i, 'Step 3 summary must NEVER show No vehicles registered for solar');
  assert.match(elements.get('v2BkStep3SummaryCard').innerHTML, /15 Solar Panels/, 'Step 3 summary must display Solar Panels');

  // Check Log as Already Completed (Manual Entry), select Solar staff, and submit
  elements.get('v2BkCreateMarkCompleted').checked = true;
  elements.get('v2BkCreateStaff').value = 'STF01';
  elements.get('v2BkCreateDate').value = '2026-12-08';

  const submitHandler = elements.get('v2BkCreateForm')._listeners.submit[0];
  await submitHandler({ preventDefault: () => {} });

  assert.equal(toasts.some(t => /vehicle is required/i.test(t.msg)), false, 'Must NEVER trigger vehicle required toast for Solar manual entry');
  const createCall = apiRequests.find(r => r.action === 'createServiceBooking');
  assert.ok(createCall, 'createServiceBooking API must be called');
  assert.equal(createCall.payload.bookingData.assetType, 'solar');
  assert.equal(createCall.payload.bookingData.vehicleId, null);
  assert.equal(createCall.payload.bookingData.solarId, solarId);
  assert.equal(createCall.payload.bookingData.panelCount, 15);
  assert.equal(createCall.payload.bookingData.serviceCategoryId, 'solar');
  assert.equal(createCall.payload.bookingData.markCompleted, true);
  assert.equal(createCall.payload.bookingData.bookingId, solarBookingId);
  console.log('PASS 6: Solar package redemption & manual completed entry succeeds cleanly without car/vehicle prompt');
}

async function testCompleteSpecialJobStaffAndPlanQueueTruthfulness() {
  // 1. Verify completeSpecialJob resolves staffCode cleanly via findByStaffCode (not nonexistent findByCode)
  //    and rejects unknown/incapable staff while returning hydrated staffName on success
  const server = appModule.server || appModule;
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;

  const postApi = (payload, headers = {}) => new Promise((resolve, reject) => {
    const body = JSON.stringify(payload);
    const req = http.request({
      hostname: '127.0.0.1',
      port,
      path: '/api',
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body), ...headers }
    }, (res) => {
      let raw = '';
      res.on('data', (c) => { raw += c; });
      res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(raw || '{}') }));
    });
    req.on('error', reject);
    req.write(body);
    req.end();
  });

  const orig = {
    isConfigured: db.isConfigured,
    sjFindById: repos.serviceJobs.findById,
    sjComplete: repos.serviceJobs.completeJob,
    stfFindById: repos.staff.findById,
    stfFindByCode: repos.staff.findByStaffCode,
    settingsGet: repos.settings.get,
    consConsume: repos.bookingConsumables.consumeReservedCredit,
    auditLog: repos.auditLogs.logChange
  };

  try {
    const adminTok = appModule.createAdminSession('test_admin');
    const jId = '77777777-7777-4777-8777-777777777777';
    const bId = '66666666-6666-4666-8666-666666666666';
    const stfUuid = '88888888-8888-4888-8888-888888888888';

    let jobCompleted = false;
    db.isConfigured = () => true;
    repos.settings.get = async () => 24;
    repos.bookingConsumables.consumeReservedCredit = async () => ({ id: 'bc-1', consumed_qty: 1, status: 'exhausted' });
    repos.auditLogs.logChange = async () => ({});
    repos.staff.findById = async () => null;
    repos.staff.findByStaffCode = async (code) => {
      if (String(code).toUpperCase() === 'STF01') {
        return { id: stfUuid, staff_code: 'STF01', name: 'Gaurav Kr Gupta', status: 'Active', is_active: true, can_solar: true };
      }
      return null;
    };
    repos.serviceJobs.findById = async () => ({
      id: jId,
      booking_id: bId,
      customer_id: 'cust-1',
      service_category: 'solar',
      status: jobCompleted ? 'completed' : 'scheduled',
      assigned_staff_id: jobCompleted ? stfUuid : null,
      assigned_staff_name: jobCompleted ? 'Gaurav Kr Gupta' : null,
      assigned_staff_code: jobCompleted ? 'STF01' : null
    });
    repos.serviceJobs.completeJob = async (id, opts) => {
      assert.equal(opts.assignedStaffId, stfUuid);
      jobCompleted = true;
      return { id, status: 'completed', assigned_staff_id: stfUuid };
    };

    const badStaff = await postApi({
      action: 'completeSpecialJob',
      jobId: jId,
      adminManualOverride: true,
      staffId: 'NONEXISTENT_CODE'
    }, { Authorization: `Bearer ${adminTok}` });
    assert.equal(badStaff.status, 400, 'Unknown staffId must fail with 400 instead of silently leaving job Unassigned');

    const okRes = await postApi({
      action: 'completeSpecialJob',
      jobId: jId,
      adminManualOverride: true,
      staffId: 'STF01',
      completedAt: '2026-12-09T12:00:00+05:30'
    }, { Authorization: `Bearer ${adminTok}` });
    assert.equal(okRes.status, 200);
    assert.equal(okRes.body.success, true);
    assert.equal(okRes.body.job.status, 'completed');
    assert.equal(okRes.body.job.staffName, 'Gaurav Kr Gupta');

    // 2. Verify consumeReservedCredit fallback works when serviceId doesn't match bc.service_id directly
    let callCount = 0;
    const fakeClient = {
      query: async (_sql, params) => {
        callCount += 1;
        if (callCount === 1 && params.length === 3) return { rows: [] };
        return { rows: [{ id: 'bc-1', consumed_qty: 1, status: 'exhausted' }] };
      }
    };
    const consumedRow = await bookingConsumablesRepo.consumeReservedCredit(bId, 'wrong-or-alt-svc-id', '2026-12-09T12:00:00Z', fakeClient);
    assert.ok(consumedRow && consumedRow.consumed_qty === 1, 'consumeReservedCredit must fall back cleanly when serviceId mismatches');

    // 3. Verify v2-bookings UI never shows Unassigned on active or completed central Plan / AMC rows
    assert.match(bookingsJs, /case 'plan_active':/, 'v2-bookings must distinguish plan_active from Unassigned dispatch');
    assert.doesNotMatch(fs.readFileSync(path.join(root, 'server.js'), 'utf8'), /staff\.findByCode\(/, 'server.js must never call nonexistent staff.findByCode');

    console.log('PASS 7: completeSpecialJob staff validation, consumables fallback, and Plan/AMC queue status truth verified');
  } finally {
    db.isConfigured = orig.isConfigured;
    repos.serviceJobs.findById = orig.sjFindById;
    repos.serviceJobs.completeJob = orig.sjComplete;
    repos.staff.findById = orig.stfFindById;
    repos.staff.findByStaffCode = orig.stfFindByCode;
    repos.settings.get = orig.settingsGet;
    repos.bookingConsumables.consumeReservedCredit = orig.consConsume;
    repos.auditLogs.logChange = orig.auditLog;
    await new Promise((resolve) => server.close(resolve));
  }
}

(async () => {
  await testOwnershipAndDomContracts();
  await testServerUpdateBookingAmcToOneTime();
  await testConsumablesSyncAfterBookingUpdate();
  await testFrontendCustomerAndEditBookingVm();
  await testSolarManualEntryAndAssetInference();
  await testFrontendSolarRedeemManualEntryVm();
  await testCompleteSpecialJobStaffAndPlanQueueTruthfulness();
  console.log('ALL BOOKING EDIT & AMC-TO-ONETIME QA TESTS PASSED!');
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
