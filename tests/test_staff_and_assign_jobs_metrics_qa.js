'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

console.log('Running Staff Metrics & DCC Schedule Assignments QA Suite...');

const root = path.resolve(__dirname, '..');
const indexHtml = fs.readFileSync(path.join(root, 'public', 'admin-v2', 'index.html'), 'utf8');
const staffJs = fs.readFileSync(path.join(root, 'public', 'admin-v2', 'js', 'v2-staff.js'), 'utf8');
const assignJobsJs = fs.readFileSync(path.join(root, 'public', 'admin-v2', 'js', 'v2-assign-jobs.js'), 'utf8');

// 1. Cache-buster assertions
assert(indexHtml.includes('v2-staff.js?v=2.4.0'), 'index.html must load v2-staff.js?v=2.4.0');
assert(indexHtml.includes('v2-assign-jobs.js?v=1.0.1'), 'index.html must load v2-assign-jobs.js?v=1.0.1');

// 2. Execute v2-staff.js & v2-assign-jobs.js in a minimal DOM/VM harness
function makeEl(id) {
  const classes = new Set();
  const attrs = {};
  return {
    id,
    innerHTML: '',
    textContent: '',
    value: '',
    disabled: false,
    hidden: false,
    style: {},
    dataset: {},
    classList: {
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
      toggle: (c, force) => {
        if (force === undefined) {
          if (classes.has(c)) classes.delete(c); else classes.add(c);
        } else if (force) classes.add(c);
        else classes.delete(c);
      },
      contains: (c) => classes.has(c)
    },
    addEventListener: () => {},
    setAttribute: (k, v) => { attrs[k] = String(v); },
    getAttribute: (k) => attrs[k] || null,
    removeAttribute: (k) => { delete attrs[k]; },
    querySelector: () => null,
    querySelectorAll: () => []
  };
}

async function runHarness() {
  const elements = new Map();
  for (const id of [
    'v2View_staff', 'v2StaffTableBody', 'v2StaffKpiTotal', 'v2StaffKpiActive',
    'v2StaffKpiInactive', 'v2StaffKpiLocked', 'v2StaffPageInfo', 'v2StaffPagePrev',
    'v2StaffPageNext', 'v2StaffPageNumbers', 'v2StaffSplitView', 'v2StaffFilterDesignation',
    'v2StaffFilterRoute', 'v2AddStaffDesig', 'v2EditStaffDesig', 'v2AddStaffReportsTo',
    'v2EditStaffReportsTo', 'v2View_jobAssignment', 'v2AjTableBody', 'v2AjTotalPill',
    'v2AjKpiTotal', 'v2AjKpiAssigned', 'v2AjKpiUnassigned', 'v2AjKpiStaff',
    'v2AjKpiCoverage', 'v2AjKpiCoverageMeta', 'v2AjUnassignedQuickCount',
    'v2AjBtnUnassignedQuick', 'v2AjKpiCardUnassigned', 'v2AjExceptionsBar',
    'v2AjFilterStaff', 'v2AjFilterLocation', 'v2AjPageInfo', 'v2AjPagePrev',
    'v2AjPageNext', 'v2AjPageNumbers', 'v2AjTableFooter', 'v2AjSummaryLine'
  ]) {
    elements.set(id, makeEl(id));
  }
  elements.get('v2View_staff').classList.add('is-active');
  elements.get('v2View_jobAssignment').classList.add('is-active');

  const listeners = new Map();
  const DANISH_UUID = 'e1763cd5-5e02-49a2-bd26-01c6c77b90d7';
  const RAHUL_UUID = 'e1e84bdc-71b3-4926-bfaf-8fbd1e3c7fa2';

  const staffPayload = {
    success: true,
    staff: [
      {
        id: DANISH_UUID, dbId: DANISH_UUID, staffCode: 'STF04', staff_code: 'STF04',
        name: 'Danish Arshi', phone: '9198004282', active: 'Yes', isActive: true,
        can_dcc: true, serviceCapabilities: ['daily_car_cleaning']
      },
      {
        id: RAHUL_UUID, dbId: RAHUL_UUID, staffCode: 'STF02', staff_code: 'STF02',
        name: 'Rahul', phone: '7080503144', active: 'No', isActive: false,
        can_dcc: true, serviceCapabilities: ['daily_car_cleaning']
      }
    ]
  };

  let routeOwner = DANISH_UUID;
  let routeOwnerCode = 'STF04';
  let loadCount = 0;

  const makeAssignments = () => Array.from({ length: 26 }, (_, idx) => ({
    customerId: `cust-${idx + 1}`,
    customerName: `Customer ${idx + 1}`,
    vehicleId: `veh-${idx + 1}`,
    vehicleNumber: `UP65AA${1000 + idx}`,
    locationName: 'Home',
    address: 'Manduwadih',
    packageName: 'Daily Car Cleaning',
    staffId: routeOwner,
    staffCode: routeOwnerCode,
    isAssigned: true,
    sequenceOrder: idx + 1
  }));

  const win = {
    CWP_ADMIN_V2: {
      auth: { getToken: () => 'adm_test_token' },
      ui: {
        escapeHtml: (v) => String(v == null ? '' : v),
        renderSkeletonRows: () => {}
      },
      toast: { show: () => {}, error: () => {}, warning: () => {}, success: () => {} },
      overlay: { open: () => {}, close: () => {} },
      api: {
        request: async (action) => {
          if (action === 'getStaffList') { loadCount += 1; return staffPayload; }
          if (action === 'getDesignationsList') return { designations: [{ id: 'cleaner', name: 'Cleaner' }] };
          if (action === 'getAllRoutes') {
            return {
              success: true,
              routes: [{
                id: 'route-2', route_code: 'ROUTE 2', route_name: 'Manduwadih to Maldahiya',
                name: 'Manduwadih to Maldahiya',
                staff_id: routeOwner,
                assigned_staff_id: RAHUL_UUID, // simulate stale legacy column from migration 033
                staff_code: routeOwnerCode, stop_count: 26
              }]
            };
          }
          if (action === 'getAllCustomers') {
            return Array.from({ length: 26 }, (_, idx) => ({
              id: `cust-${idx + 1}`,
              name: `Customer ${idx + 1}`,
              staffId: 'STF03', // simulate stale bookings.assigned_dcc_staff_id on Rahul
              active: 'Yes',
              isStopped: false
            }));
          }
          if (action === 'getDailyCleanReports') {
            return {
              records: [
                { id: 'j1', staff_id: DANISH_UUID, staff_code: 'STF04', status: 'completed' },
                { id: 'j2', staff_id: DANISH_UUID, staff_code: 'STF04', status: 'auto_generated' },
                { id: 'j3', staff_id: DANISH_UUID, staff_code: 'STF04', status: 'car_not_available' }
              ]
            };
          }
          if (action === 'getSpecialJobs') return { jobs: [] };
          if (action === 'getDailyCleanAssignments') {
            const rows = makeAssignments();
            return { success: true, assignments: rows, summary: { total: 26, assigned: 26, unassigned: 0 } };
          }
          return {};
        }
      }
    },
    addEventListener: (evt, fn) => {
      if (!listeners.has(evt)) listeners.set(evt, []);
      listeners.get(evt).push(fn);
    },
    dispatchEvent: (evt) => {
      (listeners.get(evt.type) || []).forEach(fn => fn(evt));
    }
  };
  win.window = win;

  const ctx = vm.createContext({
    window: win,
    document: {
      getElementById: (id) => elements.get(id) || null,
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener: () => {}
    },
    CustomEvent: function (type, opts) { this.type = type; this.detail = opts?.detail; },
    Intl,
    Date,
    Set,
    Map,
    Array,
    String,
    Number,
    Boolean,
    Object,
    Promise,
    Math,
    console,
    setTimeout,
    clearTimeout
  });

  vm.runInContext(staffJs, ctx);
  vm.runInContext(assignJobsJs, ctx);

  await win.CWP_ADMIN_V2.staff.init();
  await win.CWP_ADMIN_V2.assignJobs.init();
  await new Promise(r => setTimeout(r, 20));

  const staffHtml = elements.get('v2StaffTableBody').innerHTML;
  assert(staffHtml.includes('>STF04<'), 'Staff ID column must display STF04 instead of UUID');
  assert(!staffHtml.includes(`>${DANISH_UUID}<`), 'Staff ID column must not display raw UUID');
  assert(staffHtml.includes('Manduwadih to Maldahiya'), 'Danish row must display transferred route');
  assert(staffHtml.includes('26 stops'), 'Danish Daily Target must display 26 stops');
  assert(staffHtml.includes('<span>1/26</span>'), 'Danish Today Progress must count only completed job (1/26)');

  // Verify inactive Rahul (STF03) does NOT retain stale route or 26 stops
  const rahulRowMatch = staffHtml.match(new RegExp(`<tr[^>]*data-staff-id="${RAHUL_UUID}"[\\s\\S]*?<\\/tr>`));
  assert(rahulRowMatch, 'Rahul row must be rendered');
  assert(rahulRowMatch[0].includes('Unassigned'), 'Rahul row must show Unassigned after route transfer');
  assert(rahulRowMatch[0].includes('0 stops'), 'Rahul row must show 0 stops after route transfer');
  assert(rahulRowMatch[0].includes('<span>0/0</span>'), 'Rahul row must show 0/0 progress after route transfer');

  // Tab switch back to staff must trigger refresh
  const callsBeforeTabSwitch = loadCount;
  win.dispatchEvent({ type: 'cwp-v2:tab-changed', detail: { tab: 'staff' } });
  await new Promise(r => setTimeout(r, 20));
  assert(loadCount > callsBeforeTabSwitch, 'Switching back to staff tab must refresh live route/target data');

  // DCC Schedule Assignments KPI must reflect unwrapped getStaffList object
  assert.strictEqual(elements.get('v2AjKpiStaff').textContent, '1', 'DCC Eligible Staff KPI must count active DCC staff (1)');
  assert(elements.get('v2AjFilterStaff').innerHTML.includes('Danish Arshi (26)'), 'Staff filter dropdown must list Danish Arshi (26)');
}

runHarness()
  .then(() => {
    console.log('All Staff Metrics & DCC Schedule Assignments QA checks passed!');
  })
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
