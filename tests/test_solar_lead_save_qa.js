/**
 * Regression QA Suite: Saving & Editing Solar Leads (and Asset Info without Location)
 * Prevents regression of:
 *   "Invalid seater_type 'null'. Allowed values: '5_seater' or '5_plus_seater'."
 * when saving a Solar Cleaning lead with asset info (e.g. "8 panel") on /admin/leads.
 */
'use strict';

const assert = require('node:assert');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const db = require('../db');
const repos = require('../db/repositories');
const adminService = require('../services/adminService');

async function testAdminServiceSolarAndNoAddressLeads() {
  console.log('\n--- 1. adminService saveCustomer / updateLead Solar & No-Address Lead Tests ---');

  const origWithTx = db.withTransaction;
  const origFindByPhone = repos.customers.findByPhone;
  const origCreateCustomer = repos.customers.createCustomer;
  const origFindCustomerById = repos.customers.findById;
  const origUpdateCustomer = repos.customers.updateCustomer;
  const origCreateLocation = repos.serviceLocations.createLocation;
  const origFindPrimaryLocation = repos.serviceLocations.findPrimaryByCustomerId;
  const origUpdateLocation = repos.serviceLocations.updateLocation;
  const origCreateVehicle = repos.vehicles.createVehicle;
  const origFindVehicles = repos.vehicles.findByCustomerId;
  const origCreateSolar = repos.solarInstallations.createSolarInstallation;
  const origUpdateSolar = repos.solarInstallations.updateSolarInstallation;
  const origFindSolars = repos.solarInstallations.findByCustomerId;
  const origAuditLog = repos.auditLogs.logChange;

  try {
    let createdVehicles = [];
    let createdSolars = [];
    let updatedSolars = [];
    let createdCustomers = [];

    db.withTransaction = async (fn) => fn({ query: async () => ({ rows: [] }) });
    repos.customers.findByPhone = async () => [];
    repos.customers.createCustomer = async (payload) => {
      const rec = {
        id: '11111111-1111-4111-8111-111111111111',
        customer_code: payload.customerCode,
        name: payload.name,
        phone: payload.phone,
        is_lead: true,
        lead_stage: payload.leadStatus || 'new',
        interested_service: payload.interestedService,
        notes: payload.notes,
        lead_notes: payload.leadNotes,
      };
      createdCustomers.push(rec);
      return rec;
    };
    repos.customers.findById = async () => createdCustomers[0];
    repos.customers.updateCustomer = async (id, updates) => ({ id, ...updates });
    repos.serviceLocations.createLocation = async (loc) => ({
      id: '22222222-2222-4222-8222-222222222222',
      customer_id: loc.customerId,
      address_text: loc.addressText,
      is_primary: true,
    });
    repos.serviceLocations.findPrimaryByCustomerId = async () => ({
      id: '22222222-2222-4222-8222-222222222222',
      address_text: 'Lalpur, Pandeypur',
      is_primary: true,
    });
    repos.serviceLocations.updateLocation = async (id, updates) => ({ id, ...updates });
    repos.vehicles.createVehicle = async (v) => {
      // Simulate real vehiclesRepo validation
      const validSeater = repos.vehicles.validateSeaterType(v.seaterType ?? v.seater_type);
      const rec = { id: '33333333-3333-4333-8333-333333333333', ...v, seater_type: validSeater };
      createdVehicles.push(rec);
      return rec;
    };
    repos.vehicles.findByCustomerId = async () => [];
    repos.solarInstallations.createSolarInstallation = async (s) => {
      const rec = { id: '44444444-4444-4444-8444-444444444444', ...s, panel_count: s.panelCount };
      createdSolars.push(rec);
      return rec;
    };
    repos.solarInstallations.updateSolarInstallation = async (id, updates) => {
      const rec = { id, ...updates };
      updatedSolars.push(rec);
      return rec;
    };
    repos.solarInstallations.findByCustomerId = async () => createdSolars;
    repos.auditLogs.logChange = async () => null;

    // 1a. Exact screenshot case: Solar lead with "8 panel" and address
    const solarSaveRes = await adminService.saveCustomer({
      customerName: 'Rakesh Kr. Singh',
      name: 'Rakesh Kr. Singh',
      customerNumber: '7905807400',
      phone: '7905807400',
      address: 'Lalpur, Pandeypur',
      vehicle: '8 panel',
      serviceCategory: 'Solar Panel Cleaning',
      isLead: true,
      tag: 'lead',
      leadStatus: 'new',
      notes: '900 one time / 8400 AMC',
    }, 'admin');

    assert.strictEqual(solarSaveRes.success, true, 'Solar lead save must succeed');
    assert.strictEqual(createdVehicles.length, 0, 'Solar lead must NOT create a vehicle record');
    assert.strictEqual(createdSolars.length, 1, 'Solar lead with address and "8 panel" must create 1 solar installation');
    assert.strictEqual(createdSolars[0].panelCount, 8, 'Parsed panelCount must be 8');
    console.log('  PASS: 1a. Solar lead with "8 panel" saves cleanly via solar_installations (no seater_type error)');

    // 1b. Solar lead without address preserves asset note and does not throw
    createdCustomers = [];
    createdSolars = [];
    const solarNoAddrRes = await adminService.saveCustomer({
      customerName: 'Solar No Address',
      customerNumber: '9876543210',
      address: '',
      vehicle: '8 panel',
      serviceCategory: 'Solar Panel Cleaning',
      isLead: true,
      leadStatus: 'new',
      notes: 'Call tomorrow',
    }, 'admin');
    assert.strictEqual(solarNoAddrRes.success, true, 'Solar lead without address must succeed');
    assert.strictEqual(createdVehicles.length, 0, 'Solar lead without address must not create vehicle');
    assert.ok(createdCustomers[0].notes.includes('8 panel'), 'Notes must preserve asset info when no location exists');
    console.log('  PASS: 1b. Solar lead without address succeeds and preserves asset info');

    // 1c. Car Washing lead without address does not throw locationId mandatory error
    createdCustomers = [];
    const carNoAddrRes = await adminService.saveCustomer({
      customerName: 'Car Lead No Addr',
      customerNumber: '9876543211',
      address: '',
      vehicle: 'UP 65 AB 1234',
      serviceCategory: 'Car Washing',
      isLead: true,
      leadStatus: 'new',
      notes: '',
    }, 'admin');
    assert.strictEqual(carNoAddrRes.success, true, 'Car lead without address must succeed');
    assert.strictEqual(createdVehicles.length, 0, 'Car lead without location must skip vehicle insert');
    assert.ok(createdCustomers[0].notes.includes('UP 65 AB 1234'), 'Notes must preserve vehicle text when no location exists');
    console.log('  PASS: 1c. Car lead without address succeeds without locationId error');

    // 1d. updateLead on Solar lead updates solar_installations instead of creating a vehicle
    createdSolars = [{ id: '44444444-4444-4444-8444-444444444444', panel_count: 8 }];
    const solarEditRes = await adminService.updateLead({
      id: '11111111-1111-4111-8111-111111111111',
      customerName: 'Rakesh Kr. Singh',
      customerNumber: '7905807400',
      address: 'Lalpur, Pandeypur',
      vehicle: '12 panels',
      serviceCategory: 'solar_cleaning',
      stage: 'quoted',
      notes: '900 one time / 8400 AMC',
    }, 'admin');
    assert.strictEqual(solarEditRes.success, true, 'updateLead on solar lead must succeed');
    assert.strictEqual(createdVehicles.length, 0, 'updateLead on solar lead must NOT create a vehicle');
    assert.strictEqual(updatedSolars.length, 1, 'updateLead on solar lead must update solar installation');
    assert.strictEqual(updatedSolars[0].panelCount, 12, 'Updated panelCount must be 12');
    console.log('  PASS: 1d. updateLead on Solar lead updates solar_installations cleanly');
  } finally {
    db.withTransaction = origWithTx;
    repos.customers.findByPhone = origFindByPhone;
    repos.customers.createCustomer = origCreateCustomer;
    repos.customers.findById = origFindCustomerById;
    repos.customers.updateCustomer = origUpdateCustomer;
    repos.serviceLocations.createLocation = origCreateLocation;
    repos.serviceLocations.findPrimaryByCustomerId = origFindPrimaryLocation;
    repos.serviceLocations.updateLocation = origUpdateLocation;
    repos.vehicles.createVehicle = origCreateVehicle;
    repos.vehicles.findByCustomerId = origFindVehicles;
    repos.solarInstallations.createSolarInstallation = origCreateSolar;
    repos.solarInstallations.updateSolarInstallation = origUpdateSolar;
    repos.solarInstallations.findByCustomerId = origFindSolars;
    repos.auditLogs.logChange = origAuditLog;
  }
}

async function testReactLeadsPageBrowserFlow() {
  console.log('\n--- 2. Chromium Browser Verification: React /admin/leads New Lead (Solar 8 panel) ---');
  const distDir = path.resolve(__dirname, '..', 'public', 'admin-react');
  const mime = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.png': 'image/png',
    '.woff2': 'font/woff2',
  };

  let savedPayloads = [];
  let updatedPayloads = [];
  const leadsStore = [];

  const server = http.createServer((req, res) => {
    const pathname = (req.url || '/').split('?')[0];
    if (req.method === 'GET' && pathname === '/api/v1/auth/session') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({
        success: true,
        data: {
          actorType: 'admin',
          username: 'admin',
          role: 'superadmin',
          isSuperadmin: true,
          permissions: [],
          scope: { businessUnitIds: [], cityIds: [], zoneIds: [], teamIds: [], routeIds: [] },
        },
      }));
    }
    if (req.method === 'POST' && pathname === '/api') {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', () => {
        const postData = JSON.parse(body || '{}');
        if (postData.action === 'verifyAdminSession') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: true, valid: true, csrfToken: 'test-csrf', user: { username: 'admin', role: 'superadmin' } }));
        }
        if (postData.action === 'getLeads') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify(leadsStore));
        }
        if (postData.action === 'saveLead') {
          savedPayloads.push(postData);
          const cd = postData.customerData || {};
          leadsStore.push({
            id: `lead-${leadsStore.length + 1}`,
            name: cd.name,
            customerName: cd.customerName,
            phone: cd.phone,
            customerNumber: cd.customerNumber,
            address: cd.address,
            serviceCategory: 'Solar Panel Cleaning',
            panelCount: cd.panelCount || null,
            stage: cd.stage || 'new',
            leadStatus: cd.leadStatus || 'new',
            notes: cd.notes || '',
          });
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: true, isLead: true }));
        }
        if (postData.action === 'updateLead') {
          updatedPayloads.push(postData);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: true }));
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: true }));
      });
      return;
    }
    if (pathname.startsWith('/admin-react/')) {
      const rel = pathname.slice('/admin-react/'.length);
      const file = path.join(distDir, rel);
      if (fs.existsSync(file) && fs.statSync(file).isFile()) {
        res.writeHead(200, { 'Content-Type': mime[path.extname(file)] || 'application/octet-stream' });
        return fs.createReadStream(file).pipe(res);
      }
    }
    if (pathname === '/admin' || pathname.startsWith('/admin/')) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return fs.createReadStream(path.join(distDir, 'index.html')).pipe(res);
    }
    res.writeHead(404);
    res.end('Not found');
  });

  const PORT = 4179;
  await new Promise((resolve) => server.listen(PORT, '127.0.0.1', resolve));

  let browser;
  try {
    const chromePaths = [
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    ];
    const executablePath = chromePaths.find((p) => fs.existsSync(p));
    browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });

    await page.goto(`http://127.0.0.1:${PORT}/admin/leads`, { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: /New Lead/i }).click();

    await page.getByLabel(/Lead Name/i).fill('Rakesh Kr. Singh');
    await page.getByLabel(/Phone/i).fill('7905807400');
    await page.getByLabel(/Address/i).fill('Lalpur, Pandeypur');
    await page.getByLabel(/Service Category/i).selectOption('solar_cleaning');
    await page.getByLabel(/^Stage/i).selectOption('new');
    await page.getByLabel(/Vehicle \/ Asset Info/i).fill('8 panel');
    await page.getByLabel(/Notes/i).fill('900 one time / 8400 AMC');

    await page.getByRole('button', { name: /Save Lead/i }).click();

    await page.waitForSelector('text=Rakesh Kr. Singh');
    await page.waitForSelector('text=8 panels');

    assert.strictEqual(savedPayloads.length, 1, 'saveLead must be called once');
    assert.strictEqual(savedPayloads[0].customerData.serviceCategory, 'solar_cleaning');
    assert.strictEqual(savedPayloads[0].customerData.panelCount, 8, 'LeadsPage must extract panelCount=8');

    // Open Edit Lead and verify category and panel count pre-fill properly
    await page.getByTitle('Edit lead').first().click();
    const selectedCategory = await page.getByLabel(/Service Category/i).inputValue();
    const assetVal = await page.getByLabel(/Vehicle \/ Asset Info/i).inputValue();
    assert.strictEqual(selectedCategory, 'solar_cleaning', 'Edit Lead must pre-select solar_cleaning');
    assert.strictEqual(assetVal, '8 panels', 'Edit Lead must pre-fill 8 panels');

    console.log('  PASS: 2. Chromium /admin/leads Save & Edit Solar Lead verified cleanly');
  } finally {
    if (browser) await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
}

async function run() {
  console.log('=== Solar Lead Save & Edit Regression QA ===');
  await testAdminServiceSolarAndNoAddressLeads();
  await testReactLeadsPageBrowserFlow();
  console.log('\nALL SOLAR LEAD QA CHECKS PASSED.\n');
}

run().catch((err) => {
  console.error('FAILED:', err);
  process.exit(1);
});
