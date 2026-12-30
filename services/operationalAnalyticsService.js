/**
 * Phase 10 — Deterministic Operational Intelligence & Analytics Service
 *
 * Guarantees:
 * - Overlapping job execution intervals NEVER inflate productive work duration (interval merge).
 * - Missing GPS/timestamps remain strictly `null` (unknown) — never misclassified as inactivity or absence.
 * - Zero punitive scoring or autonomous penalties.
 */
'use strict';

/**
 * Merges overlapping [startMs, endMs] intervals and returns total non-overlapping minutes.
 * @param {Array<{ startedAt: string|Date|null, completedAt: string|Date|null }>} intervals
 * @returns {number|null} null when zero valid intervals exist
 */
function computeMergedDurationMinutes(intervals = []) {
  const valid = [];
  for (const iv of intervals) {
    if (!iv || !iv.startedAt || !iv.completedAt) continue;
    const s = new Date(iv.startedAt).getTime();
    const e = new Date(iv.completedAt).getTime();
    if (Number.isFinite(s) && Number.isFinite(e) && e > s) {
      valid.push([s, e]);
    }
  }
  if (valid.length === 0) return null;
  valid.sort((a, b) => a[0] - b[0]);
  const merged = [valid[0]];
  for (let i = 1; i < valid.length; i += 1) {
    const prev = merged[merged.length - 1];
    const curr = valid[i];
    if (curr[0] <= prev[1]) {
      prev[1] = Math.max(prev[1], curr[1]);
    } else {
      merged.push(curr);
    }
  }
  const totalMs = merged.reduce((sum, [s, e]) => sum + (e - s), 0);
  return Math.round((totalMs / 60000) * 10) / 10;
}

function buildStaffOperationalSummary({ jobs = [], attendance = null, distanceKm = null } = {}) {
  const assignedCount = jobs.length;
  const completedJobs = jobs.filter((j) => ['completed', 'verified', 'done'].includes(String(j.status || '').toLowerCase()));
  const pendingJobs = jobs.filter((j) => ['pending', 'assigned', 'scheduled', 'in_progress', 'enrolled'].includes(String(j.status || '').toLowerCase()));

  const categoryBreakdown = {};
  for (const j of jobs) {
    const cat = String(j.serviceCategory || j.service_category || 'other').toLowerCase();
    categoryBreakdown[cat] = (categoryBreakdown[cat] || 0) + 1;
  }

  const productiveMinutes = computeMergedDurationMinutes(
    completedJobs.map((j) => ({ startedAt: j.startedAt || j.started_at, completedAt: j.completedAt || j.completed_at }))
  );

  let attendanceMinutes = null;
  if (attendance?.checkin_at && attendance?.checkout_at) {
    const ms = new Date(attendance.checkout_at).getTime() - new Date(attendance.checkin_at).getTime();
    if (Number.isFinite(ms) && ms > 0) {
      attendanceMinutes = Math.round((ms / 60000) * 10) / 10;
    }
  }

  const verifiedDistanceKm =
    distanceKm !== null && distanceKm !== undefined && distanceKm !== '' &&
    Number.isFinite(Number(distanceKm)) && Number(distanceKm) >= 0
      ? Math.round(Number(distanceKm) * 100) / 100
      : null;

  return {
    assignedCount,
    completedCount: completedJobs.length,
    pendingCount: pendingJobs.length,
    categoryBreakdown,
    productiveMinutes, // merged non-overlapping minutes, null if unknown
    attendanceMinutes, // null if not checked out or missing
    distanceKm: verifiedDistanceKm, // null if GPS unavailable
    evidenceSummary: {
      verified: completedJobs.filter((j) => j.evidenceStatus === 'checks_passed').length,
      flagged: completedJobs.filter((j) => j.evidenceStatus === 'suspicious_evidence').length,
      offline: completedJobs.filter((j) => j.evidenceStatus === 'offline_evidence').length,
      unknown: completedJobs.filter((j) => !j.evidenceStatus).length,
    },
  };
}

module.exports = {
  computeMergedDurationMinutes,
  buildStaffOperationalSummary,
};
