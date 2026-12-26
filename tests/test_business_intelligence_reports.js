'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { istDate, reportingWindow, paginate, summarizeLeadPipeline, summarizeJobReport } =
  require('../services/businessIntelligenceReports');

test('business windows use IST at midnight and month boundaries', () => {
  const now = new Date('2028-02-29T20:00:00Z');
  assert.equal(istDate(now), '2028-03-01');
  assert.deepEqual(reportingWindow({ period: 'current_month' }, now),
    { from: '2028-03-01', to: '2028-03-31', timeZone: 'Asia/Kolkata' });
  assert.equal(reportingWindow({ period: 'current_month' }, new Date('2028-02-12T00:00:00Z')).to, '2028-02-29');
  assert.equal(reportingWindow({ period: 'tomorrow' }, new Date('2026-12-31T12:00:00Z')).from, '2027-01-01');
  assert.throws(() => reportingWindow({ period: 'range', from: '2026-02-30', to: '2026-03-01' }, now));
  assert.throws(() => reportingWindow({ period: 'range', from: '2026-03-02', to: '2026-03-01' }, now));
  assert.throws(() => reportingWindow({ period: 'today', from: '2026-01-01' }, now));
});

test('pagination reports totals and rejects unbounded or invalid requests', () => {
  assert.deepEqual(paginate([1, 2, 3], { limit: 2, offset: 1 }),
    { data: [2, 3], pagination: { limit: 2, offset: 1, total: 3, hasMore: false } });
  assert.equal(paginate([1, 2], { limit: 1 }).pagination.hasMore, true);
  assert.deepEqual(paginate([]).data, []);
  for (const options of [{ limit: 101 }, { limit: 0 }, { offset: -1 }, { limit: 1.5 }]) {
    assert.throws(() => paginate([], options));
  }
});

test('pipeline uses stored stages and excludes archived and deleted leads', () => {
  const summary = summarizeLeadPipeline([
    { lead_stage: 'new', created_at: '2026-12-25T10:00:00Z' },
    { lead_stage: 'converted', created_at: '2026-12-01T10:00:00Z' },
    { lead_stage: 'lost', created_at: '2026-11-01T10:00:00Z' },
    { lead_stage: 'unknown', created_at: null },
    { lead_stage: 'archived' }, { lead_stage: 'new', deleted_at: '2026-12-01' }
  ], { now: new Date('2026-12-26T10:00:00Z') });
  assert.equal(summary.count, 4);
  assert.equal(summary.converted, 1);
  assert.equal(summary.unknownStage, 1);
  assert.deepEqual(summary.aging, { under7Days: 1, days7To29: 1, days30Plus: 1, unavailable: 1 });
});

test('job projection preserves canonical ledger and review results without media locations', () => {
  const report = summarizeJobReport({
    job: { id: 'job', status: 'completed', service_category: 'car_wash', before_photos: ['private'],
      after_photos: [], latitude: 1, customer_phone: 'private' },
    booking: { service_name: 'Wash', package_name: 'Plan' },
    review: { elapsedSeconds: 240, flags: ['Review'] }, linkage: 'explicit', accountId: 'account',
    ledger: { netConsumed: 1, afterCompletion: { available: 3 } }
  });
  assert.equal(report.job.actualDurationSeconds, 240);
  assert.equal(report.evidence.beforePhotoCount, 1);
  assert.equal(report.entitlement.recordedBalanceAfter, 3);
  assert.doesNotMatch(JSON.stringify(report), /private|latitude|customer_phone/);
  assert.throws(() => summarizeJobReport(null));
});

test('job report delegates to the canonical service and propagates failures', async () => {
  const { getBusinessJobReport } = require('../services/businessIntelligenceReports');
  const scope = { id: 'scope' };
  const result = await getBusinessJobReport('job', scope, { getJobReport: async (id, actualScope) => {
    assert.equal(id, 'job');
    assert.equal(actualScope, scope);
    return { job: { id }, linkage: 'unlinked' };
  } });
  assert.equal(result.job.id, 'job');
  await assert.rejects(getBusinessJobReport('job', scope, { getJobReport: async () => { throw new Error('unavailable'); } }), /unavailable/);
});

test('operations summary distinguishes zero from unavailable', () => {
  const { assembleOperationsSummary } = require('../services/businessIntelligenceReports');
  const result = assembleOperationsSummary({ activeCustomers: { status: 'available', value: 0 },
    pendingJobs: { status: 'unavailable' } });
  assert.equal(result.activeCustomers.value, 0);
  assert.equal(result.pendingJobs.status, 'unavailable');
  assert.equal(Object.hasOwn(result.pendingJobs, 'value'), false);
  assert.equal(result.leadPipeline.status, 'unavailable');
});
