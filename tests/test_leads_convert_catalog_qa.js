'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');

function testSourceHygiene() {
  const leadsJs = fs.readFileSync(path.join(root, 'public/admin-v2/js/v2-leads.js'), 'utf8');
  assert.doesNotMatch(leadsJs, /PACKAGE_OPTIONS/, 'v2-leads.js must not hardcode legacy PACKAGE_OPTIONS');
  assert.doesNotMatch(leadsJs, /6 Month Subscription|12 Month Subscription|One Time Solar Cleaning|Exterior Chemical Cleaning|Wash Subscription \(4 Washes/,
    'v2-leads.js must not contain hardcoded legacy package strings');

  const html = fs.readFileSync(path.join(root, 'public/admin-v2/index.html'), 'utf8');
  assert.match(html, /v2-leads\.js\?v=2\.2\.7/, 'index.html must load intended v2-leads.js cache-buster (2.2.7)');
  assert.match(html, /<select id="v2ConvertPackageInput" class="cwp-v2-select cwp-v2-input-md"><\/select>/,
    'v2ConvertPackageInput must allow optional Customer Only selection');
  assert.match(html, /id="v2ConvertStaffGroup"/, 'Convert Lead modal must wrap staff input in #v2ConvertStaffGroup');
  assert.match(html, /id="v2ConvertNonDccStaffNote"/, 'Convert Lead modal must include #v2ConvertNonDccStaffNote');
  console.log('PASS 1: v2-leads.js & index.html legacy package elimination verified');
}

async function testLeadsConvertDynamicCatalogUi() {
  const leadsJs = fs.readFileSync(path.join(root, 'public/admin-v2/js/v2-leads.js'), 'utf8');
  const elements = new Map();
  const makeEl = (id, tag = 'div') => {
    const el = {
      id,
      tagName: tag.toUpperCase(),
      value: '',
      textContent: '',
      _innerHTML: '',
      options: [],
      selectedIndex: 0,
      hidden: false,
      disabled: false,
      style: {},
      classList: { contains: () => false, toggle() {}, add() {}, remove() {} },
      listeners: {},
      addEventListener(evt, fn) { this.listeners[evt] = fn; },
      querySelector() { return null; },
      querySelectorAll() { return []; },
      closest() { return null; },
      setAttribute() {},
      getAttribute() { return ''; },
      focus() {}
    };
    Object.defineProperty(el, 'innerHTML', {
      get() { return el._innerHTML; },
      set(html) {
        el._innerHTML = String(html || '');
        const opts = [];
        const re = /<option\s+value="([^"]*)">([^<]*)<\/option>/g;
        let m;
        while ((m = re.exec(el._innerHTML)) !== null) {
          opts.push({ value: m[1], textContent: m[2] });
        }
        if (opts.length) {
          el.options = opts;
          if (!opts.some(o => o.value === el.value)) {
            el.value = opts[0].value;
            el.selectedIndex = 0;
          } else {
            el.selectedIndex = opts.findIndex(o => o.value === el.value);
          }
        }
      }
    });
    elements.set(id, el);
    return el;
  };

  for (const id of [
    'v2LeadsTableBody', 'v2LeadsPagination', 'v2LeadsHeaderCount', 'v2BadgeLeads',
    'v2LeadsKpiTotal', 'v2LeadsKpiNew', 'v2LeadsKpiFollowUp', 'v2LeadsKpiQuoted',
    'v2LeadsKpiReady', 'v2LeadsKpiLost', 'v2LeadsPageInfo', 'v2LeadsPageNumbers',
    'v2LeadsPagePrev', 'v2LeadsPageNext', 'v2ConvertLeadId', 'v2ConvertSummaryName',
    'v2ConvertSummaryPhone', 'v2ConvertSummaryVehicle', 'v2ConvertSummaryAddress',
    'v2ConvertHidVehicle', 'v2ConvertHidCarMake', 'v2ConvertHidCarModel',
    'v2ConvertHidCarColor', 'v2ConvertHidAddress', 'v2ConvertHidMapsUrl',
    'v2ConvertServiceInput', 'v2ConvertPackageInput', 'v2ConvertSeaterGroup',
    'v2ConvertSolarGroup', 'v2ConvertSeaterInput', 'v2ConvertPanelsInput',
    'v2ConvertNotesInput', 'v2ConvertStaffInput', 'v2ConvertStaffGroup',
    'v2ConvertNonDccStaffNote', 'v2ConvertLeadAlert',
    'v2ConvertLeadSubmitBtn', 'v2ConvertLeadForm', 'v2ModalConvertLead', 'v2LoginGate'
  ]) makeEl(id);
  elements.get('v2LoginGate').hidden = true;

  // Seed v2ConvertServiceInput options
  const svcCatEl = elements.get('v2ConvertServiceInput');
  svcCatEl.innerHTML = [
    '<option value="Daily Car Cleaning">Daily Car Cleaning</option>',
    '<option value="Car Washing">Car Washing</option>',
    '<option value="Solar Panel Cleaning">Solar Panel Cleaning</option>',
    '<option value="Detailing">Detailing</option>'
  ].join('');

  // Ensure v2ConvertPackageInput tracks selectedIndex when value changes
  const pkgSelEl = elements.get('v2ConvertPackageInput');
  let _pkgVal = '';
  Object.defineProperty(pkgSelEl, 'value', {
    get() { return _pkgVal; },
    set(v) {
      _pkgVal = String(v || '');
      const idx = pkgSelEl.options.findIndex(o => o.value === _pkgVal);
      pkgSelEl.selectedIndex = idx >= 0 ? idx : 0;
    }
  });

  const solarSvcId = 'svc-solar-1';
  const washSvcId = 'svc-wash-1';
  const dccSvcId = 'svc-dcc-1';
  const solarPkgId = 'pkg-solar-amc-1';
  const washPkgId = 'pkg-wash-1';
  const dccPkgId = 'pkg-dcc-1';
  const apiCalls = [];

  const mockWindow = {
    addEventListener() {},
    CWP_ADMIN_V2: {
      auth: { getToken: () => 'tok_test' },
      overlay: { open() {}, close() {} },
      toast: { show() {} },
      ui: {
        escapeHtml: (v) => String(v == null ? '' : v),
        renderSkeletonRows() {}
      },
      api: {
        async withLoadingButton(_btn, fn) { return fn(); },
        async request(action, payload) {
          apiCalls.push({ action, payload });
          if (action === 'getLeads') {
            return {
              leads: [{
                id: 'lead-1',
                customerName: 'Rinku Tripathi',
                customerNumber: '8004227300',
                address: 'Lanka',
                interestedService: 'Solar Panel Cleaning',
                leadStatus: 'open'
              }]
            };
          }
          if (action === 'getStaffList') {
            return {
              staff: [
                { id: 'stf-dcc', name: 'Raju DCC', staffCode: 'STF01', active: true, can_dcc: true },
                { id: 'stf-solar', name: 'Sohan Solar', staffCode: 'STF02', active: true, can_dcc: false, can_solar: true }
              ]
            };
          }
          if (action === 'getServices') {
            return {
              services: [
                { id: solarSvcId, category: 'solar', name: 'Solar Panel Cleaning', is_active: true },
                { id: washSvcId, category: 'car_wash', name: 'Car Foam Wash', is_active: true, price_5_seater: 400, price_5_plus_seater: 500 },
                { id: dccSvcId, category: 'dcc', name: 'Daily Car Cleaning', is_active: true }
              ]
            };
          }
          if (action === 'getPackages') {
            return {
              packages: [
                {
                  id: solarPkgId,
                  name: 'Solar Cleaning AMC',
                  validity_days: 365,
                  price_5_seater: null,
                  price_5_plus_seater: null,
                  includes_solar: true,
                  includes_car: false,
                  includes_dcc: false,
                  is_active: true,
                  items: [{ service_id: solarSvcId, service_category: 'solar', service_name: 'Solar Panel Cleaning', quantity: 12, frequency: 'monthly' }]
                },
                {
                  id: washPkgId,
                  name: 'Wash Pack 4',
                  validity_days: 180,
                  price_5_seater: 1500,
                  price_5_plus_seater: 2000,
                  includes_solar: false,
                  includes_car: true,
                  includes_dcc: false,
                  is_active: true,
                  items: [{ service_id: washSvcId, service_category: 'car_wash', service_name: 'Car Foam Wash', quantity: 4, frequency: 'monthly' }]
                },
                {
                  id: dccPkgId,
                  name: 'DCC Monthly',
                  validity_days: 30,
                  price_5_seater: 1200,
                  price_5_plus_seater: 1500,
                  includes_solar: false,
                  includes_car: true,
                  includes_dcc: true,
                  is_active: true,
                  items: [{ service_id: dccSvcId, service_category: 'dcc', service_name: 'Daily Car Cleaning', quantity: 1, frequency: 'daily' }]
                }
              ]
            };
          }
          if (action === 'convertLead') {
            return { success: true, customerId: 'cust-1' };
          }
          return { success: true };
        }
      }
    }
  };
  mockWindow.window = mockWindow;

  const mockDocument = {
    getElementById: (id) => elements.get(id) || null,
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {}
  };

  vm.runInNewContext(leadsJs, {
    window: mockWindow,
    document: mockDocument,
    Promise,
    Number,
    String,
    Array,
    Set,
    Math,
    Date,
    setTimeout,
    clearTimeout
  });

  mockWindow.CWP_ADMIN_V2.leads.init();
  await mockWindow.CWP_ADMIN_V2.leads.loadData();

  mockWindow.CWP_ADMIN_V2.leads.openConvertLeadModal('lead-1');
  assert.equal(elements.get('v2ConvertStaffGroup').hidden, true, 'DCC staff field must be hidden for Customer Only');
  assert.equal(elements.get('v2ConvertNonDccStaffNote').hidden, true, 'Non-DCC note must be hidden for Customer Only');
  const staffHtml = elements.get('v2ConvertStaffInput').innerHTML;
  assert.match(staffHtml, /Raju DCC/, 'DCC-capable staff must be listed');
  assert.doesNotMatch(staffHtml, /Sohan Solar/, 'Non-DCC staff must not be listed in DCC staff dropdown');
  const solarHtml = pkgSelEl.innerHTML;
  assert.match(solarHtml, /Customer Only/, 'Default Customer Only option must exist');
  assert.match(solarHtml, /Solar Cleaning AMC \(365d · Panel-Tier\)/, 'Live Solar Cleaning AMC package must populate');
  assert.match(solarHtml, /Service: Solar Panel Cleaning \(Panel-Tier\)/, 'Live Solar service must populate');
  assert.doesNotMatch(solarHtml, /6 Month Subscription|12 Month Subscription|One Time Solar Cleaning/,
    'Fake legacy options must not appear');

  // Switch category to Daily Car Cleaning and pick DCC package -> staff field becomes visible
  svcCatEl.value = 'Daily Car Cleaning';
  svcCatEl.listeners.change();
  pkgSelEl.value = `pkg:${dccPkgId}`;
  pkgSelEl.listeners.change();
  assert.equal(elements.get('v2ConvertStaffGroup').hidden, false, 'DCC staff field must show for DCC package');
  assert.equal(elements.get('v2ConvertNonDccStaffNote').hidden, true, 'Non-DCC note must stay hidden for DCC package');

  // Switch category to Car Washing and verify dynamic swap
  svcCatEl.value = 'Car Washing';
  svcCatEl.listeners.change();
  const washHtml = pkgSelEl.innerHTML;
  assert.match(washHtml, /Wash Pack 4 \(180d · ₹1500 \/ ₹2000\)/, 'Live Car Wash package must populate on category change');
  assert.doesNotMatch(washHtml, /Solar Cleaning AMC/, 'Solar package must not leak into Car Washing');

  // Switch back to Solar, select Solar Cleaning AMC -> staff hidden, Non-DCC note visible
  svcCatEl.value = 'Solar Panel Cleaning';
  svcCatEl.listeners.change();
  pkgSelEl.value = `pkg:${solarPkgId}`;
  pkgSelEl.listeners.change();
  assert.equal(elements.get('v2ConvertStaffGroup').hidden, true, 'DCC staff field must hide for Solar AMC');
  assert.equal(elements.get('v2ConvertNonDccStaffNote').hidden, false, 'Non-DCC note must show for Solar AMC');
  elements.get('v2ConvertPanelsInput').value = '';
  await elements.get('v2ConvertLeadForm').listeners.submit({ preventDefault() {} });
  assert.match(elements.get('v2ConvertLeadAlert').textContent, /Solar Panel Count/,
    'Submitting solar package without panel count must show validation alert');
  assert.equal(apiCalls.some(c => c.action === 'convertLead'), false);

  // Now provide panelCount = 20 and submit
  elements.get('v2ConvertPanelsInput').value = '20';
  await elements.get('v2ConvertLeadForm').listeners.submit({ preventDefault() {} });
  const convCall = apiCalls.find(c => c.action === 'convertLead');
  assert.ok(convCall, 'convertLead must be called when valid solar package + panelCount provided');
  assert.equal(convCall.payload.convertData.packageId, solarPkgId);
  assert.equal(convCall.payload.convertData.panelCount, 20);
  console.log('PASS 2: v2-leads.js Convert modal populates strictly from live getServices/getPackages and passes packageId');
}

async function testBackendConvertLeadWithBooking() {
  const db = require('../db');
  const repos = require('../db/repositories');
  const adminService = require('../services/adminService');

  const origWithTx = db.withTransaction;
  const origCustomers = { ...repos.customers };
  const origLocs = { ...repos.serviceLocations };
  const origSolar = { ...repos.solarInstallations };
  const origCatalog = { ...repos.catalog };
  const origBookings = { ...repos.bookings };
  const origAudit = { ...repos.auditLogs };

  let convertClientArg = null;
  let createdBookingPayload = null;

  try {
    const fakeClient = { query: async () => ({ rows: [] }) };
    const leadUuid = '11111111-2222-4333-8444-555555555555';
    db.withTransaction = async (fn) => fn(fakeClient);
    repos.customers.findById = async () => ({
      id: leadUuid,
      customer_code: 'LEAD-1',
      name: 'Rinku Tripathi',
      phone: '8004227300',
      interested_service: 'Solar Panel Cleaning',
      notes: ''
    });
    repos.customers.findByCode = async () => null;
    repos.customers.convertLeadToCustomer = async (_id, _opts, client) => {
      convertClientArg = client;
      return { id: leadUuid, is_lead: false };
    };
    repos.customers.updateCustomer = async () => ({ id: leadUuid });
    repos.serviceLocations.findByCustomerId = async () => [];
    repos.serviceLocations.createLocation = async (d) => ({ id: 'loc-1', ...d });
    repos.solarInstallations.createSolarInstallation = async (d) => ({ id: 'sol-1', panel_count: d.panelCount, ...d });
    repos.catalog.findPackageById = async () => ({
      id: 'pkg-solar-amc-1',
      name: 'Solar Cleaning AMC',
      validity_days: 365,
      price_5_seater: null,
      price_5_plus_seater: null,
      includes_solar: true,
      includes_car: false,
      includes_dcc: false,
      items: [{ service_id: 'svc-solar-1', service_category: 'solar', quantity: 12, frequency: 'monthly' }]
    });
    repos.catalog.calculateSolarQuote = async ({ panelCount, isAmc, visitCount }) => ({
      totalAmount: panelCount * 40 * visitCount,
      isAmc
    });
    repos.bookings.createBooking = async (payload) => {
      createdBookingPayload = payload;
      return { id: 'bkg-1', ...payload };
    };
    repos.auditLogs.logChange = async () => {};

    const res = await adminService.convertLeadToCustomer(leadUuid, {
      serviceCategory: 'Solar Panel Cleaning',
      packageId: 'pkg-solar-amc-1',
      panelCount: 20,
      addressText: 'Lanka, Varanasi'
    }, 'admin');

    assert.equal(res.success, true);
    assert.equal(convertClientArg, fakeClient, 'convertLeadToCustomer must pass transaction client as 3rd argument');
    assert.ok(createdBookingPayload, 'Booking must be created when packageId is provided');
    assert.equal(createdBookingPayload.packageId, 'pkg-solar-amc-1');
    assert.equal(createdBookingPayload.assetType, 'solar');
    assert.equal(createdBookingPayload.solarId, 'sol-1');
    assert.equal(createdBookingPayload.totalCount, 12);
    assert.equal(createdBookingPayload.totalAmount, 9600);
    const diffDays = Math.round((Date.parse(createdBookingPayload.endDate) - Date.parse(createdBookingPayload.startDate)) / 86400000);
    assert.equal(diffDays, 365, 'Booking endDate must honor Solar AMC package validity_days (365)');

    // Also verify Customer-Only conversion does NOT create a booking
    createdBookingPayload = null;
    const custOnlyRes = await adminService.convertLeadToCustomer(leadUuid, {
      serviceCategory: 'Solar Panel Cleaning',
      addressText: 'Lanka, Varanasi'
    }, 'admin');
    assert.equal(custOnlyRes.success, true);
    assert.equal(createdBookingPayload, null, 'Customer Only conversion must not create a booking');
    console.log('PASS 3: adminService.convertLeadToCustomer passes tx client, creates Solar AMC booking when selected, and skips booking for Customer Only');
  } finally {
    db.withTransaction = origWithTx;
    Object.assign(repos.customers, origCustomers);
    Object.assign(repos.serviceLocations, origLocs);
    Object.assign(repos.solarInstallations, origSolar);
    Object.assign(repos.catalog, origCatalog);
    Object.assign(repos.bookings, origBookings);
    Object.assign(repos.auditLogs, origAudit);
  }
}

(async () => {
  testSourceHygiene();
  await testLeadsConvertDynamicCatalogUi();
  await testBackendConvertLeadWithBooking();
  console.log('ALL LEADS CONVERT CATALOG QA TESTS PASSED');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
