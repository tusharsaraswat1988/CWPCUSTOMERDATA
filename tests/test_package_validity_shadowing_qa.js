'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');

async function testCatalogRepoProjection() {
  const db = require('../db');
  const catalogRepo = require('../db/repositories/catalogRepo');
  const origQuery = db.query;

  const pkgUuid = 'a1c2dfe4-1111-4222-8333-444455556666';
  const svcUuid = 'b2c3d4e5-1111-4222-8333-444455556666';

  try {
    db.query = async (sql) => {
      if (/FROM public\.packages/i.test(sql)) {
        return {
          rows: [{
            id: pkgUuid,
            package_code: null,
            name: 'Solar Cleaning AMC',
            description: 'Annual solar cleaning',
            validity_days: 365,
            validity_value: 30,
            validity_unit: 'days',
            price_5_seater: null,
            price_5_plus_seater: null,
            base_price: '0.00',
            is_active: true,
            created_at: '2026-12-07T00:00:00Z',
            updated_at: '2026-12-07T00:00:00Z'
          }]
        };
      }
      if (/FROM public\.package_items/i.test(sql)) {
        return {
          rows: [{
            id: 'item-1',
            package_id: pkgUuid,
            service_id: svcUuid,
            quantity: 12,
            frequency: 'monthly',
            duration_months: 12,
            service_name: 'Solar Panel Cleaning',
            service_category: 'solar'
          }]
        };
      }
      throw new Error(`Unexpected query in test: ${sql}`);
    };

    const all = await catalogRepo.findAllPackages();
    assert.equal(all.length, 1);
    const pkg = all[0];
    assert.equal(pkg.validity_days, 365, 'findAllPackages must return canonical validity_days (365)');
    assert.equal(pkg.price_5_seater, null, 'findAllPackages must keep solar price_5_seater as null');
    assert.equal(pkg.price_5_plus_seater, null, 'findAllPackages must keep solar price_5_plus_seater as null');
    assert.equal('validity_value' in pkg, false, 'legacy validity_value must not leak from hydratePackages');
    assert.equal('validity_unit' in pkg, false, 'legacy validity_unit must not leak from hydratePackages');
    assert.equal('base_price' in pkg, false, 'legacy base_price must not leak from hydratePackages');

    const single = await catalogRepo.findPackageById(pkgUuid);
    assert.equal(single.validity_days, 365);
    assert.equal(single.price_5_seater, null);
    assert.equal('validity_value' in single, false);
    console.log('PASS 1: catalogRepo projects canonical validity_days and null solar pricing without legacy shadowing');
  } finally {
    db.query = origQuery;
  }
}

async function testSeePackagesUiModule() {
  const code = fs.readFileSync(path.join(root, 'public/admin-v2/js/v2-see-packages.js'), 'utf8');
  const elements = new Map();
  const makeEl = (id) => {
    const el = {
      id,
      value: '',
      textContent: '',
      innerHTML: '',
      style: {},
      hidden: false,
      disabled: false,
      required: false,
      classList: { contains: () => false },
      addEventListener() {},
      querySelectorAll() { return []; },
      querySelector() { return null; }
    };
    elements.set(id, el);
    return el;
  };

  for (const id of [
    'v2SeePackagesBody', 'v2SeePackagesState', 'v2SeePackagesTableWrap',
    'v2SeePackagesSearch', 'v2SeePackagesStatus', 'v2BadgeSeePackages',
    'v2SeePackageModalTitle', 'v2SeePackageId', 'v2SeePackageCode',
    'v2SeePackageName', 'v2SeePackageStatus', 'v2SeePackageValidity',
    'v2SeePackageValidityUnit', 'v2SeePackageBasePrice', 'v2SeePackagePrice5Plus',
    'v2SeePackageDetails', 'v2SeePackageMainService', 'v2SeePackageBenefitsList',
    'v2SeePackageBasePriceField', 'v2SeePackagePrice5PlusField', 'v2SeePackageSolarPricingNote',
    'v2SeePackageForm', 'v2SeePackageSave', 'v2SeePackageFormError'
  ]) makeEl(id);

  const pkgUuid = 'a1c2dfe4-1111-4222-8333-444455556666';
  const svcUuid = 'b2c3d4e5-1111-4222-8333-444455556666';

  const mockWindow = {
    addEventListener() {},
    CWP_ADMIN_V2: {
      overlay: { open() {}, close() {} },
      toast: { show() {} },
      api: {
        async request(action) {
          if (action === 'getPackages') {
            return {
              success: true,
              packages: [{
                id: pkgUuid,
                name: 'Solar Cleaning AMC',
                validity_days: 365,
                validity_value: 30, // even if stale payload has legacy validity_value
                price_5_seater: null,
                price_5_plus_seater: null,
                base_price: '0.00', // even if stale payload has legacy base_price
                is_active: true,
                items: [{ service_id: svcUuid, service_name: 'Solar Panel Cleaning', service_category: 'solar', quantity: 12, frequency: 'monthly' }]
              }]
            };
          }
          if (action === 'getServices') {
            return {
              success: true,
              services: [{ id: svcUuid, name: 'Solar Panel Cleaning', category: 'solar', is_active: true }]
            };
          }
          if (action === 'getAddons') return { success: true, addons: [] };
          throw new Error(`Unexpected api action: ${action}`);
        }
      }
    }
  };
  mockWindow.window = mockWindow;

  const mockDocument = {
    getElementById: (id) => elements.get(id) || null,
    querySelectorAll: () => []
  };

  vm.runInNewContext(code, { window: mockWindow, document: mockDocument, Number, String, Array, Set, Math });

  await mockWindow.CWP_ADMIN_V2.seePackages.load();
  const tbodyHtml = elements.get('v2SeePackagesBody').innerHTML;
  assert.match(tbodyHtml, /365 days/, 'Table row must render 365 days instead of 30 days');
  assert.doesNotMatch(tbodyHtml, /30 days/, 'Table row must not render shadowed 30 days');
  assert.match(tbodyHtml, /Panel-Tier/, 'Solar package table row must render Panel-Tier instead of ₹0.00');
  assert.doesNotMatch(tbodyHtml, /₹0\.00/, 'Solar package table row must not render ₹0.00 from legacy base_price');

  await mockWindow.CWP_ADMIN_V2.seePackages.openEditor(pkgUuid, false);
  assert.equal(String(elements.get('v2SeePackageValidity').value), '365', 'Edit modal must populate validity input with 365');
  assert.equal(String(elements.get('v2SeePackageBasePrice').value), '', 'Edit modal must not populate base price from legacy 0.00');
  console.log('PASS 2: v2-see-packages.js displays 365 days & Panel-Tier and populates Edit modal with 365');
}

function testHtmlAndMigrationContracts() {
  const html = fs.readFileSync(path.join(root, 'public/admin-v2/index.html'), 'utf8');
  assert.match(html, /v2-see-packages\.js\?v=2\.3\.(?:[4-9]|\d{2,})/, 'index.html must bump v2-see-packages.js cache-buster');

  const migration = fs.readFileSync(path.join(root, 'migrations/038_neutralize_legacy_package_columns.sql'), 'utf8');
  assert.match(migration, /information_schema\.columns/);
  assert.match(migration, /DROP DEFAULT/);
  console.log('PASS 3: index.html cache-buster and migration 038 contracts verified');
}

(async () => {
  await testCatalogRepoProjection();
  await testSeePackagesUiModule();
  testHtmlAndMigrationContracts();
  console.log('ALL PACKAGE VALIDITY SHADOWING QA TESTS PASSED');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
