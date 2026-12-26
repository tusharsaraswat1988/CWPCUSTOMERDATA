'use strict';
// Rollback-only canonical CRM business verification on the approved development database.
const fs = require('node:fs');
const { parseEnv } = require('node:util');
const { randomUUID } = require('node:crypto');
const assert = require('node:assert/strict');

async function main() {
  const url = parseEnv(fs.readFileSync('.env', 'utf8')).DB_DEV_DATABASE_URL_UNPOOLED;
  const host = new URL(url).hostname;
  console.log(host);
  if (!host.startsWith('ep-weathered-frost-bi6gwflo.')) throw Error('Unexpected database host');
  process.env.DATABASE_URL = url;
  process.env.DATABASE_URL_UNPOOLED = url;
  const { Client } = require('pg');
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    const { saveCustomer } = require('../services/adminService');
    const mutations = require('../services/aiCrmMutations');
    const crm = require('../services/crmService');
    const unit = randomUUID();
    await client.query('BEGIN');
    await client.query('INSERT INTO public.business_units(id,code,name,city,state_name,state_code,legal_entity_name) VALUES($1,$2,$3,$4,$5,$6,$7)',
      [unit, 'QA' + unit.slice(0, 8), 'Synthetic CRM', 'Test', 'Test', 'UP', 'Synthetic CRM']);
    const customerData = { name: 'Synthetic Customer', phone: '9876501234', altPhone: '9876501235',
      email: 'customer@example.test', notes: 'Customer notes', businessUnitId: unit };
    const customer = await saveCustomer(customerData, 'Synthetic test', { client });
    assert.equal(customer.success, true, 'customer creation');
    const lead = await saveCustomer({ name: 'Synthetic Lead', phone: '9876501236', altPhone: '9876501237',
      email: 'lead@example.test', notes: 'Lead notes', isLead: true, leadStage: 'new',
      leadSource: 'google', interestedService: 'Car Washing', businessUnitId: unit }, 'Synthetic test', { client });
    assert.equal(lead.success, true, 'lead creation');
    async function read(id) {
      return (await client.query('SELECT * FROM public.customers WHERE id=$1', [id])).rows[0];
    }
    let row = await read(customer.customerId);
    assert.equal(row.alt_phone, customerData.altPhone);
    assert.equal(row.email, customerData.email);
    assert.equal(row.notes, customerData.notes);
    assert.equal(row.business_unit_id, unit);
    row = await read(lead.customerId);
    assert.equal(row.alt_phone, '9876501237');
    assert.equal(row.email, 'lead@example.test');
    assert.equal(row.notes, 'Lead notes');
    assert.equal(row.lead_stage, 'new');
    assert.equal(row.lead_source, 'google');
    assert.equal(row.interested_service, 'Car Washing');
    async function update(kind, id, fields) {
      const action = await mutations.prepare(client, kind, unit, { customerId: id, ...fields });
      return mutations.apply(client, action, randomUUID());
    }
    await update('crm.customers.update', customer.customerId, {
      name: 'Updated Customer', altPhone: '9876501238', email: 'updated@example.test', notes: 'Updated notes'
    });
    row = await read(customer.customerId);
    assert.equal(row.name, 'Updated Customer');
    assert.equal(row.alt_phone, '9876501238');
    assert.equal(row.email, 'updated@example.test');
    assert.equal(row.notes, 'Updated notes');
    await update('crm.leads.update', lead.customerId, {
      leadStage: 'contacted', leadSource: 'instagram', interestedService: 'Interior Detailing', notes: 'Called'
    });
    row = await read(lead.customerId);
    assert.equal(row.lead_stage, 'contacted');
    assert.equal(row.lead_source, 'instagram');
    assert.equal(row.interested_service, 'Interior Detailing');
    assert.equal(row.notes, 'Called');
    await assert.rejects(update('crm.leads.update', lead.customerId, { leadStage: 'new' }));
    const duplicate = await saveCustomer({ ...customerData, name: 'Duplicate' }, 'Synthetic test', { client });
    assert.equal(duplicate.success, false, 'duplicate rejection');
    const converted = await crm.convertLead(lead.customerId, {}, {
      actor: 'Synthetic test', deps: { db: { withTransaction: fn => fn(client) } }
    });
    assert.equal(converted.success, true);
    row = await read(lead.customerId);
    assert.equal(row.is_lead, false);
    assert.equal(row.lead_stage, 'converted');
    assert.equal(row.id, lead.customerId);
    await client.query('SAVEPOINT failure_case');
    const transient = await saveCustomer({ ...customerData, phone: '9876501240' }, 'Synthetic test', { client });
    assert.equal(transient.success, true);
    await client.query('ROLLBACK TO SAVEPOINT failure_case');
    assert.equal(await read(transient.customerId), undefined);
    console.log('PASS DB-DEV canonical CRM persistence, conversion, duplicates and rollback');
  } finally {
    try { await client.query('ROLLBACK'); } finally { await client.end(); }
  }
}
main().catch(err => { console.error('CRM verification failed:', err.code || err.name, (err.stack || '').split('\n').find(line => line.includes('test_crm_business_pg_rollback.js')) || ''); process.exitCode = 1; });
