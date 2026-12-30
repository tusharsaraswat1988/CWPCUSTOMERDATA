'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { computeMergedDurationMinutes, buildStaffOperationalSummary } = require('../services/operationalAnalyticsService');

test('Phase 10: computeMergedDurationMinutes merges overlapping job intervals without double counting', () => {
  const mins = computeMergedDurationMinutes([
    { startedAt: '2026-12-30T08:00:00Z', completedAt: '2026-12-30T09:00:00Z' }, // 60m
    { startedAt: '2026-12-30T08:30:00Z', completedAt: '2026-12-30T09:30:00Z' }, // overlaps 30m -> merged 90m
    { startedAt: '2026-12-30T10:00:00Z', completedAt: '2026-12-30T10:30:00Z' }, // +30m -> 120m total
  ]);
  assert.equal(mins, 120);
});

test('Phase 10: missing timestamps and GPS remain null (unknown), never zero/absent', () => {
  assert.equal(computeMergedDurationMinutes([{ startedAt: null, completedAt: '2026-12-30T09:00:00Z' }]), null);
  const summary = buildStaffOperationalSummary({
    jobs: [
      { status: 'completed', serviceCategory: 'dcc' },
      { status: 'assigned', serviceCategory: 'car_wash' },
    ],
    attendance: null,
    distanceKm: null,
  });
  assert.equal(summary.assignedCount, 2);
  assert.equal(summary.completedCount, 1);
  assert.equal(summary.pendingCount, 1);
  assert.equal(summary.productiveMinutes, null);
  assert.equal(summary.attendanceMinutes, null);
  assert.equal(summary.distanceKm, null);
  assert.equal(summary.evidenceSummary.unknown, 1);
});
