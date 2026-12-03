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
assert(indexHtml.includes('v2-staff.js?v=2.4.0'), 'index.html must bump v2-staff.js?v=2.4.0');
assert(indexHtml.includes('v2-staff.css?v=2.2.2'), 'index.html must bump v2-staff.css?v=2.2.2');
assert(indexHtml.includes('id="v2StaffDetailBackdrop"'), 'Staff detail must render slide-over backdrop');
assert(!indexHtml.includes('id="v2StaffQaMore"'), 'Duplicate More Actions footer button must be removed');
assert(!indexHtml.includes('data-staff-detail-tab="leave"'), 'Empty Leave tab must be removed');
assert(!indexHtml.includes('data-staff-detail-tab="performance"'), 'Redundant Performance tab must be consolidated into Work & Routes');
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
  const workloadMock = {
    routes: 0,
    routeNames: '',
    covers: 0,
    pendingDcc: 0,
    serviceJobs: []
  };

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
      const s = String(sql);
      if (s.includes('SELECT staff_code FROM public.staff')) {
        return { rows: Array.from(staffStore.values()).map(st => ({ staff_code: st.staff_code })) };
      }
      if (s.includes('FROM public.routes')) {
        return { rows: [{ cnt: workloadMock.routes, route_names: workloadMock.routeNames }] };
      }
      if (s.includes('FROM public.route_temp_assignments')) {
        return { rows: [{ cnt: workloadMock.covers }] };
      }
      if (s.includes('FROM public.dcc_daily_jobs')) {
        return { rows: [{ cnt: workloadMock.pendingDcc }] };
      }
      if (s.includes('FROM public.service_jobs')) {
        return { rows: workloadMock.serviceJobs };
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

    // 2f. Block promoting Cleaner to Supervisor when active DCC route exists
    workloadMock.routes = 1;
    workloadMock.routeNames = 'Manduwadih to Maldhiya';
    const blockRouteSup = await adminService.saveStaffMember({
      id: CLN_UUID,
      name: 'Danish Arshi',
      phone: '9198004282',
      designationId: 'supervisor',
      can_dcc: true
    }, 'admin');
    assert.strictEqual(blockRouteSup.success, false);
    assert.strictEqual(blockRouteSup.statusCode, 409);
    assert(blockRouteSup.error.includes('Manduwadih to Maldhiya'), 'Error must mention active route');

    // 2g. Block promoting Cleaner to Supervisor when open service job exists (even if routes cleared)
    workloadMock.routes = 0;
    workloadMock.routeNames = '';
    workloadMock.serviceJobs = [{ service_category: 'car_wash', cnt: 2 }];
    const blockJobSup = await adminService.saveStaffMember({
      id: CLN_UUID,
      name: 'Danish Arshi',
      phone: '9198004282',
      designationId: 'supervisor',
      can_dcc: true
    }, 'admin');
    assert.strictEqual(blockJobSup.success, false);
    assert.strictEqual(blockJobSup.statusCode, 409);
    assert(blockJobSup.error.includes('2 open Car Wash job(s)'), 'Error must mention open Car Wash jobs');

    // 2h. Block removing specific capabilities with active work; allow removing idle capability
    // First enable can_dcc, can_car_wash, can_solar on Cleaner while active
    const addCapsRes = await adminService.saveStaffMember({
      id: CLN_UUID,
      name: 'Danish Arshi',
      phone: '9198004282',
      designationId: 'cleaner',
      reportsToId: SUP_UUID,
      can_dcc: true,
      can_car_wash: true,
      can_solar: true
    }, 'admin');
    assert.strictEqual(addCapsRes.success, true);

    workloadMock.routes = 1;
    workloadMock.routeNames = 'Manduwadih to Maldhiya';
    workloadMock.serviceJobs = [{ service_category: 'car_wash', cnt: 1 }];

    const blockRemDcc = await adminService.saveStaffMember({
      id: CLN_UUID,
      name: 'Danish Arshi',
      phone: '9198004282',
      designationId: 'cleaner',
      can_dcc: false,
      can_car_wash: true,
      can_solar: true
    }, 'admin');
    assert.strictEqual(blockRemDcc.success, false);
    assert.strictEqual(blockRemDcc.statusCode, 409);

    const blockRemWash = await adminService.saveStaffMember({
      id: CLN_UUID,
      name: 'Danish Arshi',
      phone: '9198004282',
      designationId: 'cleaner',
      can_dcc: true,
      can_car_wash: false,
      can_solar: true
    }, 'admin');
    assert.strictEqual(blockRemWash.success, false);
    assert.strictEqual(blockRemWash.statusCode, 409);

    // Removing idle solar capability while keeping dcc & car_wash must succeed
    const allowRemSolar = await adminService.saveStaffMember({
      id: CLN_UUID,
      name: 'Danish Arshi',
      phone: '9198004282',
      designationId: 'cleaner',
      can_dcc: true,
      can_car_wash: true,
      can_solar: false
    }, 'admin');
    assert.strictEqual(allowRemSolar.success, true);
    assert.strictEqual(allowRemSolar.staff.can_solar, false);

    // 2i. Promoting Cleaner to Supervisor succeeds once ALL workload is cleared, and strips capabilities & supervisor
    workloadMock.routes = 0;
    workloadMock.routeNames = '';
    workloadMock.covers = 0;
    workloadMock.pendingDcc = 0;
    workloadMock.serviceJobs = [];
    const promoteRes = await adminService.saveStaffMember({
      id: CLN_UUID,
      name: 'Danish Arshi',
      phone: '9198004282',
      designationId: 'supervisor',
      reportsToId: SUP_UUID,
      can_dcc: true,
      can_car_wash: true
    }, 'admin');
    assert.strictEqual(promoteRes.success, true);
    assert.strictEqual(promoteRes.staff.designation_id, 'supervisor');
    assert.strictEqual(promoteRes.staff.can_dcc, false);
    assert.strictEqual(promoteRes.staff.can_car_wash, false);
    assert.strictEqual(promoteRes.staff.can_solar, false);
    assert.strictEqual(promoteRes.staff.can_detailing, false);
    assert.strictEqual(promoteRes.staff.reports_to_id, null);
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
  const makeEl = (id, tagName = 'DIV') => {
    const classes = new Set();
    const listeners = new Map();
    const attrs = new Map();
    const children = [];
    let _innerHtml = '';
    const el = {
      id,
      tagName: String(tagName).toUpperCase(),
      textContent: '',
      value: '',
      checked: false,
      disabled: false,
      hidden: false,
      style: {},
      children,
      classList: {
        add: (c) => classes.add(c),
        remove: (c) => classes.delete(c),
        toggle: (c, f) => (f === undefined ? (classes.has(c) ? classes.delete(c) : classes.add(c)) : (f ? classes.add(c) : classes.delete(c))),
        contains: (c) => classes.has(c)
      },
      addEventListener: (evt, fn) => {
        if (!listeners.has(evt)) listeners.set(evt, []);
        listeners.get(evt).push(fn);
      },
      dispatchEvent: (evt) => {
        const list = listeners.get(evt.type) || [];
        list.forEach(fn => fn(evt));
      },
      appendChild: (child) => {
        children.push(child);
        if (child) child._parent = el;
        return child;
      },
      closest: (sel) => {
        const target = String(sel || '').toUpperCase();
        let cur = el;
        while (cur) {
          if (cur.tagName === target) return cur;
          cur = cur._parent || null;
        }
        return null;
      },
      setAttribute: (k, v) => attrs.set(k, String(v)),
      getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
      removeAttribute: (k) => attrs.delete(k),
      querySelector: (sel) => {
        if (sel === 'input') return el._inputChild || null;
        return null;
      },
      querySelectorAll: () => []
    };
    Object.defineProperty(el, 'innerHTML', {
      get: () => _innerHtml,
      set: (val) => {
        _innerHtml = String(val || '');
        if (_innerHtml === '') children.length = 0;
        const m = _innerHtml.match(/<input\b([^>]*)>/i);
        if (m) {
          const attrs = m[1];
          const idM = attrs.match(/id="([^"]+)"/i);
          const inp = makeEl(idM ? idM[1] : '', 'INPUT');
          inp.checked = /\bchecked\b/i.test(attrs);
          inp.disabled = /\bdisabled\b/i.test(attrs);
          inp._parent = el;
          el._inputChild = inp;
          if (inp.id) elements.set(inp.id, inp);
        }
      }
    });
    return el;
  };

  for (const id of [
    'v2View_staff', 'v2StaffTableBody', 'v2StaffKpiTotal', 'v2StaffKpiActive',
    'v2StaffKpiInactive', 'v2StaffKpiLocked', 'v2StaffPageInfo', 'v2StaffPagePrev',
    'v2StaffPageNext', 'v2StaffPageNumbers', 'v2StaffSplitView', 'v2StaffFilterDesignation',
    'v2StaffFilterRoute', 'v2AddStaffDesig', 'v2EditStaffDesig', 'v2AddStaffReportsTo',
    'v2EditStaffReportsTo', 'v2EditStaffCode', 'v2EditStaffName', 'v2EditStaffPhone',
    'v2EditStaffEmail', 'v2EditStaffJoining', 'v2EditStaffWeeklyOff', 'v2EditStaffStatus',
    'v2EditStaffTeam', 'v2EditStaffWorkType', 'v2EditStaffWorkTypeDesc', 'v2EditStaffCapGrid',
    'v2EditStaffCapHint', 'v2EditStaffCapError', 'v2EditStaffCapField', 'v2EditStaffDesigNotice',
    'v2StaffDetailHeader', 'v2StaffDetailScroll', 'v2StaffQaViewBookings', 'v2StaffQaChangeRoute',
    'v2StaffQaEditProfile', 'v2StaffQaMarkLeave'
  ]) {
    elements.set(id, makeEl(id));
  }
  elements.get('v2View_staff').classList.add('is-active');

  const SUP_UUID = '11111111-1111-4111-8111-111111111111';
  const CLN_UUID = '22222222-2222-4222-8222-222222222222';
  const warnings = [];

  const win = {
    CWP_ADMIN_V2: {
      auth: { getToken: () => 'adm_test' },
      ui: { escapeHtml: (v) => String(v == null ? '' : v), renderSkeletonRows: () => {} },
      toast: { show: () => {}, error: () => {}, warning: (m) => warnings.push(m), success: () => {} },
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

  const tabBtns = ['overview', 'assignments', 'activity'].map(t => {
    const b = makeEl(`tab_${t}`, 'BUTTON');
    b.setAttribute('data-staff-detail-tab', t);
    return b;
  });

  const ctx = vm.createContext({
    window: win,
    document: {
      createElement: (tag) => makeEl('', tag),
      getElementById: (id) => elements.get(id) || null,
      querySelector: () => null,
      querySelectorAll: (sel) => (sel === '.cwp-v2-staff-detail-tab-btn' ? tabBtns : []),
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

  // 3a. Edit Cleaner WITH active DCC route & Car Wash job: locked capabilities & blocked promotion/worktype switch
  win.CWP_ADMIN_V2.staff.openEditStaffModal({
    id: 'STF04',
    dbId: CLN_UUID,
    name: 'Danish Arshi',
    phone: '9198004282',
    designationId: 'cleaner',
    reportsToId: SUP_UUID,
    can_dcc: true,
    can_car_wash: true,
    can_solar: true,
    can_detailing: false,
    _assignedRoutes: [{ name: 'Manduwadih to Maldhiya' }],
    _assignedCustomers: [],
    _todayReports: [],
    _specialJobs: [{ serviceCategory: 'car_wash', status: 'assigned' }]
  });

  assert.strictEqual(elements.get('v2EditStaffCap_can_dcc').disabled, true, 'DCC checkbox must be disabled when active route exists');
  assert.strictEqual(elements.get('v2EditStaffCap_can_dcc').checked, true, 'DCC checkbox must remain checked when active route exists');
  assert.strictEqual(elements.get('v2EditStaffCap_can_car_wash').disabled, true, 'Car Wash checkbox must be disabled when open job exists');
  assert.strictEqual(elements.get('v2EditStaffCap_can_solar').disabled, false, 'Idle Solar checkbox must stay enabled');

  // Attempt promoting to Supervisor while busy -> blocked & reverted to cleaner
  const editDesigEl = elements.get('v2EditStaffDesig');
  editDesigEl.value = 'supervisor';
  editDesigEl.dispatchEvent({ type: 'change', target: editDesigEl });
  assert.strictEqual(editDesigEl.value, 'cleaner', 'Blocked Supervisor promotion must revert designation to cleaner');
  assert(elements.get('v2EditStaffDesigNotice').textContent.includes('Cannot promote to Supervisor'), 'Edit modal must show Supervisor promotion block notice');

  // Attempt switching Work Type from dcc_and_services to dcc_only while Car Wash job is open -> blocked & reverted
  const editWtEl = elements.get('v2EditStaffWorkType');
  editWtEl.value = 'dcc_only';
  editWtEl.dispatchEvent({ type: 'change', target: editWtEl });
  assert.strictEqual(editWtEl.value, 'dcc_and_services', 'Blocked Work Type change must revert to dcc_and_services');
  assert(elements.get('v2EditStaffCapError').textContent.includes('Cannot change Work Type'), 'Edit modal must show Work Type lock error');

  // 3b. Edit idle Cleaner WITH zero workload -> Supervisor promotion succeeds and clears capabilities/reportsTo
  win.CWP_ADMIN_V2.staff.openEditStaffModal({
    id: 'STF04',
    dbId: CLN_UUID,
    name: 'Danish Arshi',
    phone: '9198004282',
    designationId: 'cleaner',
    reportsToId: SUP_UUID,
    can_dcc: true,
    can_car_wash: false,
    can_solar: false,
    can_detailing: false,
    _assignedRoutes: [],
    _assignedCustomers: [],
    _todayReports: [],
    _specialJobs: []
  });
  editDesigEl.value = 'supervisor';
  editDesigEl.dispatchEvent({ type: 'change', target: editDesigEl });
  assert.strictEqual(editDesigEl.value, 'supervisor', 'Idle Cleaner can be promoted to Supervisor');
  assert.strictEqual(editWtEl.value, 'none', 'Supervisor Work Type must become none');
  assert.strictEqual(editWtEl.disabled, true, 'Supervisor Work Type select must be disabled');
  assert.strictEqual(elements.get('v2EditStaffReportsTo').disabled, true, 'Supervisor Reports To select must be disabled');
  assert.strictEqual(elements.get('v2EditStaffCap_can_dcc').checked, false, 'Supervisor promotion must clear DCC checkbox');
  assert(warnings.length >= 2, 'Toast warnings must fire on blocked UI actions');

  // 3c. Decluttered Slide-Over Detail Drawer, Table Badges & Fixed Activity Tab
  assert(!tableHtml.includes('>Supervisor</span>\n              <span class="cwp-v2-staff-name-sub">• Supervisor'), 'Supervisor row must not repeat Supervisor label');
  assert(!tableHtml.includes('Supervisor</span> • Supervisor'), 'Supervisor row must not duplicate Supervisor text');

  // Cleaner detail drawer
  const st = win.CWP_ADMIN_V2.staff.getState();
  const clnObj = st.allStaff.find(x => getCode(x) === 'STF04' || x.dbId === CLN_UUID);
  clnObj._todayReports = [
    { status: 'auto_generated', customerName: 'Test Customer', vehicle: 'UP65AB1234' },
    { status: 'auto_generated', customerName: 'Test Customer 2', vehicle: 'UP65AB5678' }
  ];
  win.CWP_ADMIN_V2.staff.selectStaff(clnObj.id);
  const clnOverviewHtml = elements.get('v2StaffDetailScroll').innerHTML;
  assert(!clnOverviewHtml.includes('(Level '), 'Overview must not show raw designation level');
  assert(!clnOverviewHtml.includes('dcc_and_services'), 'Overview must not show raw workType enum');
  assert(clnOverviewHtml.includes("Today's Work Progress"), 'Cleaner Overview must show Today Work Progress');
  assert.strictEqual(elements.get('v2StaffQaViewBookings').style.display, 'none', 'DCC-only cleaner hides On-Demand Jobs button');
  assert.strictEqual(elements.get('v2StaffQaChangeRoute').style.display, 'inline-flex', 'DCC cleaner shows Change Route button');
  assert.strictEqual(elements.get('v2StaffQaEditProfile').style.display, 'none', 'Cleaner hides Edit Profile footer button');

  // Verify Work & Routes (assignments) and Activity tabs for Cleaner
  tabBtns[1].dispatchEvent({ type: 'click', target: tabBtns[1] });
  const clnWorkHtml = elements.get('v2StaffDetailScroll').innerHTML;
  assert(!clnWorkHtml.includes('Canonical SEE'), 'Work & Routes tab must not show internal Canonical SEE wording');
  assert(clnWorkHtml.includes('On-Demand Service Jobs'), 'Work & Routes tab must label service jobs cleanly');

  tabBtns[2].dispatchEvent({ type: 'click', target: tabBtns[2] });
  const clnActivityHtml = elements.get('v2StaffDetailScroll').innerHTML;
  assert(!clnActivityHtml.includes('auto_generated'), 'Activity tab must not expose raw auto_generated status');
  assert(!clnActivityHtml.includes('>check_circle<'), 'Pending auto_generated reports must NOT render green checkmarks');
  assert(clnActivityHtml.includes('2 scheduled DCC stops pending for today'), 'Activity tab must show neutral pending summary');

  // Switch back to overview and inspect Supervisor detail drawer
  tabBtns[0].dispatchEvent({ type: 'click', target: tabBtns[0] });
  const supObj = st.allStaff.find(x => x.dbId === SUP_UUID);
  win.CWP_ADMIN_V2.staff.selectStaff(supObj.id);
  const supOverviewHtml = elements.get('v2StaffDetailScroll').innerHTML;
  assert(!supOverviewHtml.includes("Today's Work Progress"), 'Supervisor Overview must NOT show cleaner progress card');
  assert(supOverviewHtml.includes('Assigned Cleaners (1)'), 'Supervisor Overview must show Assigned Cleaners list');
  assert.strictEqual(elements.get('v2StaffQaChangeRoute').style.display, 'none', 'Supervisor hides Change Route footer button');
  assert.strictEqual(elements.get('v2StaffQaEditProfile').style.display, 'inline-flex', 'Supervisor shows Edit Profile footer button');
}

function getCode(s) { return s && (s.staffCode || s.staff_code || s.id); }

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
