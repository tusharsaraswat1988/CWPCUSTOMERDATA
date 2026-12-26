'use strict';
const assert = require('node:assert/strict');
const { buildAction } = require('../services/aiCrmActions');
const { normalizeInput, build, snapshot } = require('../services/aiCrmMutations');
const unit = '80000000-0000-4000-8000-000000000002';
const id = '80000000-0000-4000-8000-000000000001';
const lead = snapshot({ id, customer_code: 'L-1', name: 'Test Lead', is_lead: true, is_active: true, lead_stage: 'new' });
const proposal = buildAction('crm.leads.create', unit, {
  name: 'Test Lead', email: 'lead@example.test', notes: 'Call tomorrow',
  leadSource: 'google', interestedService: 'Car Washing', leadStage: 'qualified'
});
assert.equal(proposal.customer.leadStage, 'qualified');
assert.equal(proposal.customer.email, 'lead@example.test');
assert.ok(proposal.review.changes.some(x => x.label === 'notes'));
assert.throws(() => buildAction('crm.leads.create', unit, { name: 'Test', leadStage: 'converted' }));
assert.throws(() => buildAction('crm.customers.create', unit, { name: 'Test', phone: '9876543210', leadStage: 'new' }));
const update = build('crm.leads.update', unit, { customerId: id, leadStage: 'contacted', notes: 'Called' }, lead);
assert.ok(update.review.changes.some(x => x.value === 'new → contacted'));
assert.throws(() => build('crm.leads.update', unit, { customerId: id, leadStage: 'converted' }, lead));
assert.throws(() => normalizeInput('crm.customers.update', { customerId: id, leadStage: 'new' }));
assert.throws(() => build('crm.leads.update', unit, { customerId: id, leadStage: 'contacted' }, { ...lead, stage: 'archived' }));
console.log('PASS CRM business field validation and review');
