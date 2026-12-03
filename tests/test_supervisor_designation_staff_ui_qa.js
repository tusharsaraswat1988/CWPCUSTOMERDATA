'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const db = require('../db');
const repos = require('../db/repositories');
const adminService = require('../services/adminService');

console.log('Running Supervisor Creation & Staff UI QA Suite...');

const root = path.resolve(__dirname, '..');
const indexHtml = fs.readFileSync(path.join(root, 'public', 'admin-v2', 'index.html'), 'utf8');
const staffJs = fs.readFileSync(path.join(root, 'public', 'admin-v2', 'js', 'v2-staff.js'), 'utf8');
const serverJs = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
const migrationSql = fs.readFileSync(path.join(root, 'migrations', '036_add_staff_designation_and_hierarchy.sql'), 'utf8');

// 1. Static HTML, server forwarding & migration checks
assert(indexHtml.includes('v2-staff.js?v=2.3.8'), 'index.html must bump v2-staff.js?v=2.3.8');
assert(!indexHtml.includes('id="v2AddStaffScope"'), 'Dead v2AddStaffScope input must be removed');
assert(!indexHtml.includes('id="v2EditStaffScope"'), 'Dead v2EditStaffScope input must be removed');
assert(serverJs.includes('explicitHierarchy.designationId = rawDesigId'), 'server.js saveStaffMember must forward designationId to adminService.saveStaffMember');
assert(serverJs.includes('explicitHierarchy.reportsToId = rawReportsTo'), 'server.js saveStaffMember must forward reportsToId to adminService.saveStaffMember');
assert(serverJs.includes('explicitHierarchy.teamName = rawTeamName'), 'server.js saveStaffMember must forward teamName to adminService.saveStaffMember');
assert(migrationSql.includes('designation_id') && migrationSql.includes('reports_to_id') && migrationSql.includes('team_name'), 'Migration 036 must add designation_id, reports_to_id, and team_name');

async function runBackendTests() {
  const SUP_UUID = '11111111-1111-4111-8111-111111111111';
  const CLN_UUID = '22222222-2222-4222-8222-222222222222';
  const staffStore = new Map();

  const orig = {
    withTransaction: db.withTransaction,
    query: db.query,
    findAll: repos.staff.findAll,
    findById: repos.staff.findById,
    findByStaffCode: repos.staff.findByStaffCode,
    findByPhone: repos.staff.findByPhone,
    createStaff: repos.staff.createStaff,
    updateStaff: repos.staff.updateStaff,
    setPin: repos.staffAuth.setPin,
    logChange: repos.auditLogs.logChange
  };

  db.withTransaction = async (fn) => fn({
    query: async (sql) => {
      if (String(sql).includes('SELECT staff_code FROM public.staff')) {
        return { rows: Array.from(staffStore.values()).map(s => ({ staff_code: s.staff_code })) };
      }
      return { rows: [] };
    }
  });
  db.query = async () => ({ rows: [] });
  repos.staff.findAll = async () => Array.from(staffStore.values());
  repos.staff.findById = async (id) => staffStore.get(String(id)) || null;
  repos.staff.findByStaffCode = async (code) => Array.from(staffStore.values()).find(s => String(s.staff_code).toUpperCase() === String(code).toUpperCase()) || null;
  repos.staff.findByPhone = async (phone) => Array.from(staffStore.values()).find(s => s.phone === phone) || null;
  repos.staff.createStaff = async (data) => {
    const id = data.designationId === 'supervisor' ? SUP_UUID : CLN_UUID;
    const row = {
      id,
      staff_code: data.staffCode,
      name: data.name,
      phone: data.phone,
      is_active: data.isActive !== false,
      status: data.status || 'Active',
      can_dcc: Boolean(data.can_dcc),
      can_car_wash: Boolean(data.can_car_wash),
      can_solar: Boolean(data.can_solar),
      can_detailing: Boolean(data.can_detailing),
      designation_id: data.designationId || 'cleaner',
      reports_to_id: data.reportsToId || null,
      team_name: data.teamName || null
    };
    staffStore.set(id, row);
    return row;
  };
  repos.staff.updateStaff = async (id, data) => {
    const existing = staffStore.get(String(id));
    if (!existing) return null;
    const updated = {
      ...existing,
      ...data,
      designation_id: data.designationId || existing.designation_id,
      reports_to_id: data.reportsToId !== undefined ? data.reportsToId : existing.reports_to_id,
      team_name: data.teamName !== undefined ? data.teamName : existing.team_name
    };
    staffStore.set(String(id), updated);
    return updated;
  };
  repos.staffAuth.setPin = async () => {};
  repos.auditLogs.logChange = async () => {};

  try {
    // 2a. Designations list returns Cleaner and Supervisor
    const desigs = await adminService.getDesignationsList();
    assert.strictEqual(desigs.length, 2);
    assert(desigs.some(d => d.id === 'cleaner' && d.isSupervisory === false), 'Cleaner designation must exist');
    assert(desigs.some(d => d.id === 'supervisor' && d.isSupervisory === true), 'Supervisor designation must exist');

    // 2b. Create Supervisor
    const supRes = await adminService.saveStaffMember({
      name: 'Amit Verma',
      phone: '9876543210',
      pin: '112233',
      designationId: 'supervisor',
      teamName: 'Zone A Team',
      can_dcc: false
    }, 'admin');
    assert.strictEqual(supRes.success, true);
    assert.strictEqual(supRes.staff.designation_id, 'supervisor');
    assert.strictEqual(supRes.staff.team_name, 'Zone A Team');

    // 2c. Create Cleaner reporting to Supervisor
    const clnRes = await adminService.saveStaffMember({
      name: 'Danish Arshi',
      phone: '9198004282',
      pin: '445566',
      designationId: 'cleaner',
      reportsToId: SUP_UUID,
      teamName: 'Zone A Team',
      can_dcc: true
    }, 'admin');
    assert.strictEqual(clnRes.success, true);
    assert.strictEqual(clnRes.staff.reports_to_id, SUP_UUID);

    // 2d. Reject assigning a Cleaner as Supervisor
    const badSupRes = await adminService.saveStaffMember({
      id: CLN_UUID,
      name: 'Danish Arshi',
      phone: '9198004282',
      designationId: 'cleaner',
      reportsToId: CLN_UUID
    }, 'admin');
    assert.strictEqual(badSupRes.success, false);

    // 2e. getStaffList exposes resolved designation and supervisor metadata
    const list = await adminService.getStaffList({ isAdmin: true });
    const supRow = list.find(s => s.id === SUP_UUID);
    const clnRow = list.find(s => s.id === CLN_UUID);
    assert.strictEqual(supRow.designationName, 'Supervisor');
    assert.strictEqual(supRow.isSupervisory, true);
    assert.strictEqual(clnRow.designationName, 'Cleaner');
    assert.strictEqual(clnRow.isSupervisory, false);
    assert.strictEqual(clnRow.reportsToId, SUP_UUID);
    assert.strictEqual(clnRow.reportsToName, 'Amit Verma');
    assert.strictEqual(clnRow.teamName, 'Zone A Team');
  } finally {
    db.withTransaction = orig.withTransaction;
    db.query = orig.query;
    repos.staff.findAll = orig.findAll;
    repos.staff.findById = orig.findById;
    repos.staff.findByStaffCode = orig.findByStaffCode;
    repos.staff.findByPhone = orig.findByPhone;
    repos.staff.createStaff = orig.createStaff;
    repos.staff.updateStaff = orig.updateStaff;
    repos.staffAuth.setPin = orig.setPin;
    repos.auditLogs.logChange = orig.logChange;
  }
}

async function runFrontendUiTests() {
  const elements = new Map();
  const makeEl = (id) => {
    const classes = new Set();
    return {
      id,
      innerHTML: '',
      textContent: '',
      value: '',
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
      removeAttribute: () => {},
      querySelector: () => null,
      querySelectorAll: () => []
    };
  };

  for (const id of [
    'v2View_staff', 'v2StaffTableBody', 'v2StaffKpiTotal', 'v2StaffKpiActive',
    'v2StaffKpiInactive', 'v2StaffKpiLocked', 'v2StaffPageInfo', 'v2StaffPagePrev',
    'v2StaffPageNext', 'v2StaffPageNumbers', 'v2StaffSplitView', 'v2StaffFilterDesignation',
    'v2StaffFilterRoute', 'v2AddStaffDesig', 'v2EditStaffDesig', 'v2AddStaffReportsTo',
    'v2EditStaffReportsTo'
  ]) {
    elements.set(id, makeEl(id));
  }
  elements.get('v2View_staff').classList.add('is-active');

  const SUP_UUID = '11111111-1111-4111-8111-111111111111';
  const CLN_UUID = '22222222-2222-4222-8222-222222222222';

  const win = {
    CWP_ADMIN_V2: {
      auth: { getToken: () => 'adm_test' },
      ui: { escapeHtml: (v) => String(v == null ? '' : v), renderSkeletonRows: () => {} },
      toast: { show: () => {}, error: () => {}, warning: () => {}, success: () => {} },
      overlay: { open: () => {}, close: () => {} },
      api: {
        request: async (action) => {
          if (action === 'getStaffList') {
            return {
              success: true,
              staff: [
                {
                  id: SUP_UUID, dbId: SUP_UUID, staffCode: 'STF05', name: 'Amit Verma', phone: '9876543210',
                  active: 'Yes', isActive: true, designationId: 'supervisor', designationName: 'Supervisor',
                  isSupervisory: true, teamName: 'Alpha Squad'
                },
                {
                  id: CLN_UUID, dbId: CLN_UUID, staffCode: 'STF04', name: 'Danish Arshi', phone: '9198004282',
                  active: 'Yes', isActive: true, designationId: 'cleaner', designationName: 'Cleaner',
                  isSupervisory: false, reportsToId: SUP_UUID, reportsToName: 'Amit Verma', reportsToCode: 'STF05',
                  teamName: 'Alpha Squad', can_dcc: true
                }
              ]
            };
          }
          if (action === 'getDesignationsList') {
            return {
              success: true,
              designations: [
                { id: 'cleaner', name: 'Cleaner', hierarchyLevel: 1, isSupervisory: false },
                { id: 'supervisor', name: 'Supervisor', hierarchyLevel: 4, isSupervisory: true }
              ]
            };
          }
          if (action === 'getAllRoutes') return { success: true, routes: [] };
          if (action === 'getAllCustomers') return [];
          if (action === 'getDailyCleanReports') return { records: [] };
          if (action === 'getSpecialJobs') return { jobs: [] };
          if (action === 'getDailyCleanAssignments') return { success: true, assignments: [] };
          return {};
        }
      }
    },
    addEventListener: () => {}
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
    Intl, Date, Set, Map, Array, String, Number, Boolean, Object, Promise, Math, console, setTimeout, clearTimeout
  });

  vm.runInContext(staffJs, ctx);
  await win.CWP_ADMIN_V2.staff.init();
  await new Promise(r => setTimeout(r, 20));

  const addDesigHtml = elements.get('v2AddStaffDesig').innerHTML;
  assert(addDesigHtml.includes('value="cleaner"') && addDesigHtml.includes('value="supervisor"'), 'Designation dropdown must include Cleaner and Supervisor');

  const reportsToHtml = elements.get('v2AddStaffReportsTo').innerHTML;
  assert(reportsToHtml.includes('Amit Verma (STF05)'), 'Supervisor dropdown must list active Supervisor');
  assert(!reportsToHtml.includes('Danish Arshi'), 'Supervisor dropdown must NOT list Cleaners');

  const tableHtml = elements.get('v2StaffTableBody').innerHTML;
  assert(tableHtml.includes('Supervisor (1 cleaner)'), 'Supervisor row must show count of assigned cleaners');
}

Promise.resolve()
  .then(runBackendTests)
  .then(runFrontendUiTests)
  .then(() => {
    console.log('All Supervisor Creation & Staff UI QA checks passed!');
  })
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
