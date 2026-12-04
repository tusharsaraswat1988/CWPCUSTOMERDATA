'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const repos = require('../db/repositories');
const adminService = require('../services/adminService');

console.log('Running Special Jobs & Bookings Hydration QA Suite...');

const ROOT = path.resolve(__dirname, '..');
const indexHtml = fs.readFileSync(path.join(ROOT, 'public', 'admin-v2', 'index.html'), 'utf8');
const sjJs = fs.readFileSync(path.join(ROOT, 'public', 'admin-v2', 'js', 'v2-special-jobs.js'), 'utf8');
const bkJs = fs.readFileSync(path.join(ROOT, 'public', 'admin-v2', 'js', 'v2-bookings.js'), 'utf8');

// 1. Cache-buster assertions
assert(indexHtml.includes('v2-bookings.js?v=2.3.6'), 'index.html must bump v2-bookings.js?v=2.3.6');
assert(indexHtml.includes('v2-special-jobs.js?v=2.2.1'), 'index.html must bump v2-special-jobs.js?v=2.2.1');

const RAW_PG_UNASSIGNED_JOB = {
  id: '99999999-9999-4999-8999-999999999991',
  booking_id: '88888888-8888-4888-8888-888888888881',
  customer_id: '77777777-7777-4777-8777-777777777771',
  customer_name: 'Tushar Saraswat',
  customer_phone: '8707488250',
  customer_code: 'CUST01',
  service_category: 'car_wash',
  service_name: 'Premium Foam Car Wash',
  registration_no: 'UP65FQ0948',
  car_model: 'Creta',
  seater_type: '5_seater',
  address_text: 'Sigra, Varanasi',
  assigned_staff_id: null,
  assigned_staff_code: null,
  assigned_staff_name: null,
  status: 'scheduled',
  scheduled_date: new Date().toISOString().slice(0, 10),
  created_at: new Date().toISOString()
};

const RAW_PG_ASSIGNED_JOB = {
  ...RAW_PG_UNASSIGNED_JOB,
  id: '99999999-9999-4999-8999-999999999992',
  service_category: 'solar',
  service_name: 'Solar Panel Cleaning',
  registration_no: null,
  car_model: null,
  panel_count: 24,
  assigned_staff_id: '11111111-1111-4111-8111-111111111111',
  assigned_staff_code: 'STF01',
  assigned_staff_name: 'Gaurav Kr Gupta',
  status: 'assigned'
};

async function runBackendTest() {
  const origFindAll = repos.serviceJobs.findAll;
  repos.serviceJobs.findAll = async () => [RAW_PG_UNASSIGNED_JOB, RAW_PG_ASSIGNED_JOB];
  try {
    const res = await adminService.getSpecialJobsAdmin({});
    assert.strictEqual(res.success, true);
    assert.strictEqual(res.jobs.length, 2);

    const j1 = res.jobs[0];
    assert.strictEqual(j1.customerName, 'Tushar Saraswat');
    assert.strictEqual(j1.customerPhone, '8707488250');
    assert.strictEqual(j1.serviceCategoryId, 'car_washing');
    assert.strictEqual(j1.serviceCategory, 'Car Wash');
    assert.strictEqual(j1.serviceType, 'Premium Foam Car Wash');
    assert.strictEqual(j1.vehicle, 'UP65FQ0948 · Creta');
    assert.strictEqual(j1.address, 'Sigra, Varanasi');
    assert.strictEqual(j1.staffName, 'Unassigned');

    const j2 = res.jobs[1];
    assert.strictEqual(j2.serviceCategoryId, 'solar_cleaning');
    assert.strictEqual(j2.staffId, 'STF01');
    assert.strictEqual(j2.staffName, 'Gaurav Kr Gupta');
    assert.strictEqual(j2.panelCount, 24);
  } finally {
    repos.serviceJobs.findAll = origFindAll;
  }
}

function makeMockDom(ids) {
  const elements = new Map();
  const makeEl = (id) => {
    const classes = new Set();
    return {
      id,
      innerHTML: '',
      textContent: '',
      value: '',
      checked: false,
      disabled: false,
      hidden: false,
      style: {},
      classList: {
        add: (c) => classes.add(c),
        remove: (c) => classes.delete(c),
        toggle: (c, f) => (f === undefined ? (classes.has(c) ? classes.delete(c) : classes.add(c)) : (f ? classes.add(c) : classes.delete(c))),
        contains: (c) => classes.has(c)
      },
      addEventListener: () => {},
      setAttribute: () => {},
      getAttribute: () => null,
      closest: () => null,
      querySelector: () => null,
      querySelectorAll: () => []
    };
  };
  ids.forEach(id => elements.set(id, makeEl(id)));
  return elements;
}

async function runFrontendVmTests() {
  // 2a. Other Cleaning Status (v2-special-jobs.js)
  const sjElements = makeMockDom([
    'v2View_specialJobs', 'v2SjTableBody', 'v2SjFilterStaff', 'v2SjFilterRoute',
    'v2SjKpiTotal', 'v2SjKpiUnassigned', 'v2SjKpiAssigned', 'v2SjCatAll',
    'v2SjCatCarWash', 'v2SjCatSolar', 'v2SjCatDetailing', 'v2SjPageInfo'
  ]);
  sjElements.get('v2View_specialJobs').classList.add('is-active');

  const sjWin = {
    CWP_ADMIN_V2: {
      auth: { getToken: () => 'adm_test' },
      ui: { escapeHtml: (v) => String(v == null ? '' : v) },
      toast: { show: () => {} },
      api: {
        request: async (action) => {
          if (action === 'getSpecialJobs') return { success: true, jobs: [RAW_PG_UNASSIGNED_JOB, RAW_PG_ASSIGNED_JOB] };
          if (action === 'getAllCustomers') return [];
          if (action === 'getStaffList') return { success: true, staff: [{ id: 'stf-1', staffCode: 'STF01', name: 'Gaurav Kr Gupta', active: true, can_car_wash: true, can_solar: true }] };
          if (action === 'getAllRoutes') return { routes: [] };
          return {};
        }
      }
    },
    addEventListener: () => {}
  };
  sjWin.window = sjWin;

  vm.runInContext(sjJs, vm.createContext({
    window: sjWin,
    document: {
      getElementById: (id) => sjElements.get(id) || null,
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener: () => {}
    },
    Intl, Date, Set, Map, Array, String, Number, Boolean, Object, Promise, Math, console, setTimeout, clearTimeout
  }));

  await sjWin.CWP_ADMIN_V2.specialJobs.init();
  await new Promise(r => setTimeout(r, 20));

  const sjTbody = sjElements.get('v2SjTableBody').innerHTML;
  assert(sjTbody.includes('Tushar Saraswat'), 'Other Cleaning Status must render customer name');
  assert(sjTbody.includes('8707488250'), 'Other Cleaning Status must render customer phone');
  assert(sjTbody.includes('UP65FQ0948 · Creta'), 'Other Cleaning Status must render vehicle');
  assert(sjTbody.includes('Sigra, Varanasi'), 'Other Cleaning Status must render address');
  assert(sjTbody.includes('Gaurav Kr Gupta'), 'Other Cleaning Status must render assigned staff name');
  assert.strictEqual(sjElements.get('v2SjCatCarWash').textContent, '1', 'Car Wash category chip count must be 1');
  assert.strictEqual(sjElements.get('v2SjCatSolar').textContent, '1', 'Solar category chip count must be 1');
  assert(sjElements.get('v2SjFilterStaff').innerHTML.includes('Gaurav Kr Gupta'), 'Staff filter dropdown must unwrap { staff: [...] }');

  // 2b. Assign Booking (v2-bookings.js)
  const bkElements = makeMockDom([
    'v2View_serviceAssign', 'v2BkTableBody', 'v2BkFilterStaff', 'v2BkFilterRoute',
    'v2BkPageInfo', 'v2BkKpiTotal', 'v2BkKpiUnassigned', 'v2BkKpiAssigned'
  ]);
  bkElements.get('v2View_serviceAssign').classList.add('is-active');

  const bkWin = {
    CWP_ADMIN_V2: {
      auth: { getToken: () => 'adm_test' },
      ui: { escapeHtml: (v) => String(v == null ? '' : v) },
      toast: { show: () => {} },
      api: {
        request: async (action) => {
          if (action === 'getSpecialJobs') return { success: true, jobs: [RAW_PG_UNASSIGNED_JOB] };
          if (action === 'getAllBookings') return { success: true, bookings: [] };
          if (action === 'getAllCustomers') return [];
          if (action === 'getStaffList') return { success: true, staff: [{ id: 'stf-1', staffCode: 'STF01', name: 'Gaurav Kr Gupta', active: true, can_car_wash: true }] };
          if (action === 'getAllRoutes') return { routes: [] };
          if (action === 'getServices') return { services: [] };
          return {};
        }
      }
    },
    addEventListener: () => {}
  };
  bkWin.window = bkWin;

  vm.runInContext(bkJs, vm.createContext({
    window: bkWin,
    document: {
      getElementById: (id) => bkElements.get(id) || null,
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener: () => {}
    },
    Intl, Date, Set, Map, Array, String, Number, Boolean, Object, Promise, Math, console, setTimeout, clearTimeout
  }));

  await bkWin.CWP_ADMIN_V2.bookings.init();
  await new Promise(r => setTimeout(r, 20));

  const bkState = bkWin.CWP_ADMIN_V2.bookings.getState();
  assert.strictEqual(bkState.staffList.length, 1, 'Assign Booking must unwrap { staff: [...] } into state.staffList');
  assert.strictEqual(bkState.allBookings[0].customerName, 'Tushar Saraswat', 'Assign Booking must adapt raw snake_case service_jobs');
  assert.strictEqual(bkState.allBookings[0].serviceCategoryId, 'car_washing', 'Assign Booking must normalize service_category');
  const bkTbody = bkElements.get('v2BkTableBody').innerHTML;
  assert(bkTbody.includes('Tushar Saraswat') && bkTbody.includes('UP65FQ0948 · Creta'), 'Assign Booking table must render real customer & vehicle');
}

Promise.resolve()
  .then(runBackendTest)
  .then(runFrontendVmTests)
  .then(() => {
    console.log('All Special Jobs & Bookings Hydration QA checks passed!');
  })
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
