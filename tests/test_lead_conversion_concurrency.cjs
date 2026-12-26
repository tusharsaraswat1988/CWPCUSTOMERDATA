'use strict';
const assert = require('node:assert/strict');
const { convertLead } = require('../services/crmService');

async function main() {
  const id = '11111111-1111-4111-8111-111111111111';
  let lead = { id, is_lead: true, lead_stage: 'qualified', phone: '9876543210', customer_code: 'LEAD-1' };
  let tail = Promise.resolve(), conversions = 0, vehicleCount = 0, auditCount = 0;
  const vehicles = [];
  const db = { withTransaction: async fn => {
    let release;
    const client = { release: null };
    client.acquire = async () => {
      const prior = tail;
      tail = new Promise(resolve => { release = resolve; });
      await prior;
    };
    try { return await fn(client); } finally { if (release) release(); }
  } };
  const repos = {
    customers: {
      findById: async () => ({ ...lead }),
      findByIdForUpdate: async (_id, client) => { await client.acquire(); return { ...lead }; },
      findByPhone: async () => [{ ...lead }],
      convertLeadToCustomer: async () => { conversions++; lead = { ...lead, is_lead: false, lead_stage: 'converted' }; return { ...lead }; },
      updateCustomer: async () => ({ ...lead }),
    },
    serviceLocations: { findByCustomerId: async () => [{ id: 'location', is_primary: true }] },
    vehicles: {
      findByCustomerId: async () => [...vehicles],
      createVehicle: async () => { vehicleCount++; const v = { id: 'vehicle' }; vehicles.push(v); return v; },
    },
    solarInstallations: { findByCustomerId: async () => [] },
    auditLogs: { logChange: async () => { auditCount++; } },
  };
  const args = { deps: { db, repos } };
  const results = await Promise.all([convertLead(id, { vehicle: 'UP01AB1234' }, args), convertLead(id, { vehicle: 'UP01AB1234' }, args)]);
  assert.equal(conversions, 1);
  assert.equal(vehicleCount, 1);
  assert.equal(auditCount, 1);
  assert.equal(results.filter(r => r.idempotentReplay).length, 1);
  console.log('Concurrent lead conversion fixture passed');
}
main().catch(err => { console.error(err); process.exitCode = 1; });
