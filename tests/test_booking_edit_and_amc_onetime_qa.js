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
  assert.match(html, /v2-bookings\.js\?v=2\.3\.19/, 'v2-bookings.js cache buster must be bumped');
  assert.match(html, /v2-shell\.js\?v=2\.1\.7/, 'v2-shell.js cache buster must be bumped');
  assert.match(html, /v2-customers\.js\?v=2\.5\.34/, 'v2-customers.js cache buster must be bumped');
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

(async () => {
  await testOwnershipAndDomContracts();
  await testServerUpdateBookingAmcToOneTime();
  await testConsumablesSyncAfterBookingUpdate();
  await testFrontendCustomerAndEditBookingVm();
  console.log('ALL BOOKING EDIT & AMC-TO-ONETIME QA TESTS PASSED!');
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
