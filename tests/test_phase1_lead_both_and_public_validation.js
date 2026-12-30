'use strict';

const assert = require('node:assert/strict');
const { validatePublicLeadPayload } = require('../utils/leadValidation');
const adminService = require('../services/adminService');
const crmService = require('../services/crmService');
const db = require('../db');
const repos = require('../db/repositories');

async function testPublicLeadValidation() {
  // 1. Reject Boat Care
  const boat = validatePublicLeadPayload({
    name: 'Boat Lead',
    phone: '9876543210',
    serviceChoice: 'boat',
  });
  assert.equal(boat.valid, false);
  assert.ok(boat.errors.serviceChoice);

  // 2. Solar-only must NOT require vehicle fields, MUST require panelCount + kwLoad
  const solarMissing = validatePublicLeadPayload({
    name: 'Solar Lead',
    phone: '9876543210',
    serviceChoice: 'solar',
  });
  assert.equal(solarMissing.valid, false);
  assert.ok(solarMissing.errors.panelCount);
  assert.ok(solarMissing.errors.kwLoad);
  assert.equal(solarMissing.errors.seaterType, undefined);

  const solarOk = validatePublicLeadPayload({
    name: 'Solar Lead',
    phone: '9876543210',
    email: 'solar@example.com',
    serviceChoice: 'solar',
    panelCount: 16,
    kwLoad: 8.5,
    address: 'Sigra, Varanasi',
    latitude: 25.3176,
    longitude: 82.9739,
  });
  assert.equal(solarOk.valid, true);
  assert.equal(solarOk.data.serviceChoice, 'solar');
  assert.equal(solarOk.data.panelCount, 16);
  assert.equal(solarOk.data.kwLoad, 8.5);
  assert.equal(solarOk.data.seaterType, null);

  // 3. Car-only must NOT require solar fields, MUST require seaterType when explicit
  const carOk = validatePublicLeadPayload({
    name: 'Car Lead',
    phone: '+91 98765 43210',
    serviceChoice: 'car',
    seaterType: '5_plus_seater',
    address: 'Cantt, Varanasi',
  });
  assert.equal(carOk.valid, true);
  assert.equal(carOk.data.phone, '9876543210');
  assert.equal(carOk.data.seaterType, '5_plus_seater');
  assert.equal(carOk.data.registrationNo, null);

  // 4. Both requires BOTH Car seaterType AND Solar panelCount + kwLoad
  const bothMissingSolar = validatePublicLeadPayload({
    name: 'Both Lead',
    phone: '9876543210',
    serviceChoice: 'both',
    seaterType: '5_seater',
  });
  assert.equal(bothMissingSolar.valid, false);
  assert.ok(bothMissingSolar.errors.panelCount);
  assert.ok(bothMissingSolar.errors.kwLoad);

  const bothOk = validatePublicLeadPayload({
    name: 'Both Lead',
    phone: '9876543210',
    serviceChoice: 'both',
    seaterType: '5_plus_seater',
    registrationNo: 'UP 65 AB 1234',
    panelCount: 12,
    kwLoad: 5.5,
    address: 'Mahmoorganj, Varanasi',
  });
  assert.equal(bothOk.valid, true);
  assert.equal(bothOk.data.serviceChoice, 'both');
  assert.equal(bothOk.data.seaterType, '5_plus_seater');
  assert.equal(bothOk.data.panelCount, 12);
  assert.equal(bothOk.data.kwLoad, 5.5);

  // 5. Invalid email rejected
  const badEmail = validatePublicLeadPayload({
    name: 'Bad Email',
    phone: '9876543210',
    email: 'not-an-email',
    serviceChoice: 'car',
    seaterType: '5_seater',
  });
  assert.equal(badEmail.valid, false);
  assert.ok(badEmail.errors.email);
}

async function testBothCategorySaveAndConvert() {
  const origWithTx = db.withTransaction;
  const origFindByPhone = repos.customers.findByPhone;
  const origAllocCode = repos.customers.allocateNextCustomerCode;
  const origCreateCustomer = repos.customers.createCustomer;
  const origCreateLocation = repos.serviceLocations.createLocation;
  const origCreateVehicle = repos.vehicles.createVehicle;
  const origCreateSolar = repos.solarInstallations.createSolarInstallation;
  const origAuditLog = repos.auditLogs.logChange;

  try {
    const vehicles = [];
    const solars = [];
    let createdLead = null;

    db.withTransaction = async (fn) => fn({ query: async () => ({ rows: [] }) });
    repos.customers.findByPhone = async () => [];
    repos.customers.allocateNextCustomerCode = async (isLead) => (isLead ? 'LEAD-999' : 'CWP-999');
    repos.customers.createCustomer = async (p) => {
      createdLead = {
        id: '11111111-1111-4111-8111-111111111111',
        ...p,
        is_lead: Boolean(p.isLead),
        lead_stage: p.leadStage || 'new',
        interested_service: p.interestedService,
      };
      return createdLead;
    };
    repos.serviceLocations.createLocation = async (l) => ({
      id: '22222222-2222-4222-8222-222222222222',
      ...l,
      is_primary: true,
    });
    repos.vehicles.createVehicle = async (v) => {
      const rec = { id: '33333333-3333-4333-8333-333333333333', ...v };
      vehicles.push(rec);
      return rec;
    };
    repos.solarInstallations.createSolarInstallation = async (s) => {
      const rec = { id: '44444444-4444-4444-8444-444444444444', ...s };
      solars.push(rec);
      return rec;
    };
    repos.auditLogs.logChange = async () => null;

    const saveRes = await adminService.saveCustomer({
      customerName: 'Combined Lead',
      customerNumber: '9876543210',
      email: 'combo@example.com',
      serviceChoice: 'both',
      interestedService: 'Car and Solar',
      seaterType: '5_plus_seater',
      registrationNo: 'UP 65 AB 1234',
      panelCount: 14,
      kwLoad: 7.5,
      address: 'Sigra, Varanasi',
      latitude: 25.31,
      longitude: 82.97,
      isLead: true,
    }, 'public_web');

    assert.equal(saveRes.success, true);
    assert.equal(vehicles.length, 1, 'Both lead must create vehicle when reg and location provided');
    assert.equal(vehicles[0].seaterType, '5_plus_seater');
    assert.equal(solars.length, 1, 'Both lead must create solar installation when panelCount and location provided');
    assert.equal(solars[0].panelCount, 14);
    assert.equal(solars[0].kwLoad, 7.5);

    // Also verify convertLead creates BOTH vehicle and solar installation when converting a Both lead
    const convVehicles = [];
    const convSolars = [];
    const fakeLead = {
      id: '55555555-5555-4555-8555-555555555555',
      is_lead: true,
      lead_stage: 'qualified',
      phone: '9876543211',
      interested_service: 'Car and Solar',
      customer_code: 'LEAD-555',
    };
    const fakeRepos = {
      customers: {
        findById: async () => ({ ...fakeLead }),
        findByIdForUpdate: async () => ({ ...fakeLead }),
        findByPhone: async () => [{ ...fakeLead }],
        convertLeadToCustomer: async () => ({ ...fakeLead, is_lead: false, lead_stage: 'converted' }),
        updateCustomer: async (_id, patch) => ({ ...fakeLead, ...patch, is_lead: false }),
      },
      serviceLocations: { findByCustomerId: async () => [{ id: 'loc-1', is_primary: true }] },
      vehicles: {
        findByCustomerId: async () => [...convVehicles],
        createVehicle: async (v) => { const r = { id: 'veh-1', ...v }; convVehicles.push(r); return r; },
      },
      solarInstallations: {
        findByCustomerId: async () => [...convSolars],
        createSolarInstallation: async (s) => { const r = { id: 'sol-1', ...s }; convSolars.push(r); return r; },
      },
      auditLogs: { logChange: async () => null },
    };
    const convRes = await crmService.convertLead(
      fakeLead.id,
      {
        serviceChoice: 'both',
        interestedService: 'Car and Solar',
        seaterType: '5_plus_seater',
        registrationNo: 'UP 65 CD 4321',
        panelCount: 10,
        kwLoad: 5.0,
      },
      { deps: { db: { withTransaction: async (fn) => fn({}) }, repos: fakeRepos } }
    );
    assert.equal(convRes.success, true);
    assert.equal(convVehicles.length, 1, 'convertLead for Both must create vehicle');
    assert.equal(convVehicles[0].seaterType, '5_plus_seater');
    assert.equal(convSolars.length, 1, 'convertLead for Both must create solar installation');
    assert.equal(convSolars[0].panelCount, 10);
    assert.equal(convSolars[0].kwLoad, 5.0);
  } finally {
    db.withTransaction = origWithTx;
    repos.customers.findByPhone = origFindByPhone;
    repos.customers.allocateNextCustomerCode = origAllocCode;
    repos.customers.createCustomer = origCreateCustomer;
    repos.serviceLocations.createLocation = origCreateLocation;
    repos.vehicles.createVehicle = origCreateVehicle;
    repos.solarInstallations.createSolarInstallation = origCreateSolar;
    repos.auditLogs.logChange = origAuditLog;
  }
}

(async () => {
  await testPublicLeadValidation();
  await testBothCategorySaveAndConvert();
  console.log('PASS: Public lead validation & Both (Car and Solar) persistence/conversion checks passed');
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
