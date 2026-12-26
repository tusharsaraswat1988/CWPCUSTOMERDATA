'use strict';

// Presentation helpers for results supplied by canonical business services.
// These functions do not query or modify business records.
const { LEAD_STAGES } = require('./crmService');
const { addDaysIst } = require('./cycleCalendarService');

function istDate(value = new Date()) {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) throw new RangeError('Invalid timestamp');
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(date);
  const part = type => parts.find(p => p.type === type).value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}

function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

function reportingWindow({ period = 'today', from, to } = {}, now = new Date()) {
  const today = istDate(now);
  if (period === 'range') {
    if (!validDate(from) || !validDate(to) || from > to) throw new RangeError('Invalid date range');
    return { from, to, timeZone: 'Asia/Kolkata' };
  }
  if (from !== undefined || to !== undefined) throw new RangeError('Use range for explicit dates');
  let start = today, end = today;
  if (period === 'tomorrow') start = end = addDaysIst(today, 1);
  else if (period === 'current_month') {
    start = `${today.slice(0, 7)}-01`;
    const next = new Date(`${start}T00:00:00.000Z`);
    next.setUTCMonth(next.getUTCMonth() + 1);
    end = addDaysIst(next.toISOString().slice(0, 10), -1);
  } else if (period !== 'today') throw new RangeError('Unsupported reporting period');
  return { from: start, to: end, timeZone: 'Asia/Kolkata' };
}

function paginate(rows, { limit = 20, offset = 0 } = {}) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100 || !Number.isInteger(offset) || offset < 0) {
    throw new RangeError('Invalid pagination');
  }
  return {
    data: rows.slice(offset, offset + limit),
    pagination: { limit, offset, total: rows.length, hasMore: offset + limit < rows.length }
  };
}

// Input must be the complete, already scoped set for the requested period.
// Unknown stages remain visible as incomplete records instead of being inferred.
function summarizeLeadPipeline(leads, { now = new Date() } = {}) {
  const today = istDate(now);
  const byStage = Object.fromEntries(LEAD_STAGES.map(stage => [stage, 0]));
  let unknownStage = 0, converted = 0;
  const aging = { under7Days: 0, days7To29: 0, days30Plus: 0, unavailable: 0 };
  let count = 0;
  for (const lead of leads) {
    if (lead.deleted_at || lead.lead_stage === 'archived') continue;
    count++;
    if (Object.hasOwn(byStage, lead.lead_stage)) byStage[lead.lead_stage]++;
    else unknownStage++;
    if (lead.lead_stage === 'converted') converted++;
    let created;
    try { created = lead.created_at ? istDate(lead.created_at) : null; } catch (_) { created = null; }
    if (!created || created > today) { aging.unavailable++; continue; }
    const days = Math.round((Date.parse(today) - Date.parse(created)) / 86400000);
    if (days < 7) aging.under7Days++;
    else if (days < 30) aging.days7To29++;
    else aging.days30Plus++;
  }
  return { count, byStage, converted, unknownStage, aging, asOfDate: today };
}

// Accepts the canonical getJobReport result. Media availability is reported
// without copying media locations, audit notes, addresses or contact details.
function summarizeJobReport(report) {
  if (!report || !report.job) throw new TypeError('Job report required');
  const { job, booking, review, ledger } = report;
  const photos = value => Array.isArray(value) ? value.length : null;
  return {
    job: {
      id: job.id, status: job.status, category: job.service_category,
      serviceId: job.service_id || null, bookingId: job.booking_id || null,
      scheduledDate: job.scheduled_date || null, scheduledTime: job.scheduled_time || null,
      assignedStaffId: job.assigned_staff_id || null,
      startedAt: job.started_at || null, completedAt: job.completed_at || null,
      actualDurationSeconds: review?.elapsedSeconds ?? null
    },
    bookedService: booking ? { serviceId: booking.service_id || null, serviceName: booking.service_name || null,
      packageName: booking.package_name || null } : null,
    deliveredService: { serviceId: job.service_id || null, recordedName: job.service_name_snapshot || null },
    additionalWork: Array.isArray(report.addons) ? { status: 'recorded', hasMore: Boolean(report.addonsHasMore),
      items: report.addons.map(a => ({ id: a.id, addonId: a.addon_id, name: a.addon_name_snapshot,
        executionMode: a.execution_mode, status: a.status, completedAt: a.completed_at || null })) } : { status: 'unavailable' },
    evidence: {
      beforePhotoCount: photos(job.before_photos), afterPhotoCount: photos(job.after_photos),
      startGpsAvailable: job.start_gps_lat != null && job.start_gps_lng != null,
      completionGpsAvailable: job.complete_gps_lat != null && job.complete_gps_lng != null,
      startGpsVerified: job.start_gps_verified ?? null, completionGpsVerified: job.complete_gps_verified ?? null
    },
    entitlement: { linkage: report.linkage, restricted: Boolean(report.packageRestricted),
      accountId: report.accountId || null, netConsumed: ledger?.netConsumed ?? null,
      recordedBalanceAfter: ledger?.afterCompletion?.available ?? null,
      accounts: (report.accounts || []).map(a => ({ id: a.id, serviceId: a.service_id || null,
        purchased: a.purchased_qty, consumed: a.consumed_qty, reserved: a.reserved_qty,
        available: a.remaining_qty, validTo: a.valid_to, status: a.status })) },
    reviewFlags: Array.isArray(review?.flags) ? [...review.flags] : []
  };
}

// Delegate the full report to the existing canonical service, including its
// normal scope handling and consistent ledger snapshot.
async function getBusinessJobReport(id, scope, { getJobReport } = require('./jobReportService')) {
  const report = await getJobReport(id, scope);
  return summarizeJobReport(report);
}

// A missing metric is distinct from a measured zero. Callers supply results
// from the corresponding business services; failures must never become zero.
function assembleOperationsSummary(metrics) {
  const definitions = {
    activeCustomers: 'Non-lead customers marked active and not deleted.',
    leadPipeline: 'Non-archived, non-deleted leads grouped by stored stage.',
    todaysBookings: 'Bookings scheduled on the current IST business date.',
    pendingJobs: 'Jobs in the canonical pending statuses for the selected window.',
    completedJobs: 'Jobs completed or verified in the selected window.',
    staffWorkload: 'Assigned jobs grouped by staff for the selected window.',
    activePackages: 'Packages with active entitlements in their validity period.',
    expiringContracts: 'Contracts ending within the selected renewal window.',
    operationalExceptions: 'Exceptions identified by canonical operational reports.'
  };
  return Object.fromEntries(Object.entries(definitions).map(([key, definition]) => {
    const metric = metrics[key];
    if (!metric || metric.status !== 'available' || metric.value == null) {
      return [key, { status: 'unavailable', definition }];
    }
    return [key, { status: 'available', definition, value: metric.value }];
  }));
}

module.exports = { istDate, reportingWindow, paginate, summarizeLeadPipeline, summarizeJobReport,
  getBusinessJobReport, assembleOperationsSummary };
