'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { createBusinessIntelligenceReadService } = require('../services/businessIntelligenceReadService');

function service(overrides = {}) {
  return createBusinessIntelligenceReadService({ db: { query: async () => { throw Error('Unexpected query'); } },
    reads: { searchCustomers: async () => [], leadGroups: async () => [] },
    customers: { findById: async () => null }, bookings: { findAll: async () => [] }, ...overrides });
}

test('validates pagination, dates and supported business filters', async () => {
  const s = service(), businessUnitId = randomUUID();
  await assert.rejects(s.searchCustomers({ businessUnitId, limit: 101 }), RangeError);
  await assert.rejects(s.searchCustomers({ businessUnitId, unsupported: true }), RangeError);
  await assert.rejects(s.listBookings({ businessUnitId, category: 'unknown' }), RangeError);
  await assert.rejects(s.listBookings({ businessUnitId, from: '2026-02-30', to: '2026-03-01' }), RangeError);
  await assert.rejects(s.leadPipeline({ businessUnitId, assignedStaffId: randomUUID() }), RangeError);
  await assert.rejects(s.listExpiringContracts({ businessUnitId, days: -1 }), RangeError);
});

test('empty pipeline and missing customer remain explicit', async () => {
  const s = service(), businessUnitId = randomUUID();
  const pipeline = await s.leadPipeline({ businessUnitId, now: new Date('2026-12-26T20:00:00Z') });
  assert.equal(pipeline.count, 0);
  assert.equal(pipeline.asOfDate, '2026-12-27');
  assert.equal(pipeline.followUps.status, 'unavailable');
  assert.equal(await s.customerProfile({ businessUnitId, customerId: randomUUID() }), null);
});

test('pipeline aggregates stored source and stage without inventing unknown values', async () => {
  const s = service({ reads: { leadGroups: async () => [
    { lead_stage: 'converted', lead_source: 'referral', age_bucket: 'under7Days', count: 2 },
    { lead_stage: null, lead_source: null, age_bucket: 'unavailable', count: 1 }
  ] } });
  const p = await s.leadPipeline({ businessUnitId: randomUUID() });
  assert.equal(p.count, 3);
  assert.equal(p.converted, 2);
  assert.equal(p.unknownStage, 1);
  assert.equal(p.bySource.referral, 2);
});

test('lead aging threshold is validated and uses the recorded aggregate', async () => {
  const s = service({ reads: { leadGroups: async opts => {
    assert.equal(opts.olderThanDays, 14);
    return [{ lead_stage: 'new', age_bucket: 'days7To29', count: 3, older_count: 2 }];
  } } });
  const businessUnitId = randomUUID();
  assert.deepEqual((await s.leadPipeline({ businessUnitId, olderThanDays: 14 })).olderThan, { days: 14, count: 2 });
  await assert.rejects(s.leadPipeline({ businessUnitId, olderThanDays: -1 }), RangeError);
});

test('booking errors propagate instead of becoming empty results', async () => {
  const s = service({ bookings: { findAll: async () => { throw Error('source unavailable'); } } });
  await assert.rejects(s.listBookings({ businessUnitId: randomUUID() }), /source unavailable/);
});

test('operations marks failed sources unavailable', async () => {
  const fail = async () => { throw Error('source unavailable'); };
  const s = service({ reads: { operationsCounts: fail, leadGroups: async () => [], reviewCandidates: fail },
    dcc: { queryDailyJobs: fail } });
  const summary = await s.operationsSummary({ businessUnitId: randomUUID() });
  assert.equal(summary.metrics.activeCustomers.status, 'unavailable');
  assert.equal(summary.metrics.operationalExceptions.status, 'unavailable');
  assert.equal(summary.metrics.leadPipeline.value.count, 0);
});

test('profile loads only selected sections and finance is opt-in', async () => {
  const customerId = randomUUID(), businessUnitId = randomUUID();
  const s = service({ customers: { findById: async () => ({ id: customerId, business_unit_id: businessUnitId, name: 'Test' }) },
    finance: { getFinanceKpis: async () => { throw Error('Finance must not be loaded'); } } });
  assert.deepEqual(await s.customerProfile({ businessUnitId, customerId, sections: ['identity'] }),
    { customer: { id: customerId, reference: undefined, name: 'Test', active: undefined } });
  await assert.rejects(s.customerProfile({ businessUnitId, customerId, sections: ['unknown'] }), RangeError);
});

test('manifest matches exported services and generated inventory', () => {
  const manifest = require('../services/businessIntelligenceCapabilityManifest');
  assert.deepEqual(require('../services/businessIntelligenceCapabilities.json'), manifest);
  assert.deepEqual(manifest.capabilities.map(c => c.functionName).sort(), Object.keys(service()).sort());
});
