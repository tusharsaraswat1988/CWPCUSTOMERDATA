'use strict';
const { reportingWindow, istDate, getBusinessJobReport, assembleOperationsSummary } = require('./businessIntelligenceReports');
const { LEAD_STAGES } = require('./crmService');
const { addDaysIst } = require('./cycleCalendarService');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function id(value, label) {
  if (typeof value !== 'string' || !UUID.test(value)) throw new RangeError(`Invalid ${label}`);
  return value;
}
function page(options = {}) {
  if (Object.keys(options).some(k => !['limit', 'offset'].includes(k))) throw new RangeError('Unsupported filter');
  const { limit = 20, offset = 0 } = options;
  if (!Number.isInteger(limit) || limit < 1 || limit > 100 || !Number.isSafeInteger(offset) || offset < 0) throw new RangeError('Invalid pagination');
  return { limit, offset };
}
function result(rows, p, project = x => x) {
  return { data: rows.slice(0, p.limit).map(project), pagination: { ...p, hasMore: rows.length > p.limit } };
}
function text(value, label) {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 120) throw new RangeError(`Invalid ${label}`);
  return value.trim();
}
function allowed(value, values, label) {
  if (value != null && !values.includes(value)) throw new RangeError(`Invalid ${label}`);
  return value;
}
function optionalDateRange(from, to) {
  if (from === undefined && to === undefined) return {};
  return reportingWindow({ period: 'range', from, to });
}
function customerView(c) { return { id: c.id, reference: c.customer_code, name: c.name, active: c.is_active }; }
function vehicleView(v) { return { id: v.id, registration: v.registration_no, make: v.car_make, model: v.car_model, active: v.is_active }; }
function bookingView(b) { return { id: b.id, customerId: b.customer_id, vehicleId: b.vehicle_id, status: b.status,
  startDate: b.start_date, endDate: b.end_date, category: b.resolved_category, serviceId: b.service_id,
  serviceName: b.service_name, packageName: b.package_name, assignedDccStaffId: b.assigned_dcc_staff_id || null }; }
function accountView(a) { return { id: a.id, packageId: a.package_id, packageName: a.package_name,
  assetId: a.asset_id, serviceId: a.service_id, serviceName: a.service_name, purchased: a.purchased_qty,
  reserved: a.reserved_qty, consumed: a.consumed_qty, available: a.remaining_qty, expired: a.expired_qty,
  validFrom: a.valid_from, validTo: a.valid_to, status: a.status }; }
function contractView(c) { return { id: c.id, reference: c.contract_number, customerId: c.customer_id,
  assetId: c.asset_id, type: c.contract_type, status: c.status, startDate: c.start_date, endDate: c.end_date,
  serviceFrequency: c.service_frequency }; }

// Internal reporting functions. The integration caller supplies the selected
// business unit and must apply its existing access context before invocation.
function createBusinessIntelligenceReadService(deps = {}) {
  const db = deps.db || require('../db');
  const customers = deps.customers || require('../db/repositories/customersRepo');
  const vehicles = deps.vehicles || require('../db/repositories/vehiclesRepo');
  const bookings = deps.bookings || require('../db/repositories/bookingsRepo');
  const jobs = deps.jobs || require('../db/repositories/serviceJobsRepo');
  const dcc = deps.dcc || require('../db/repositories/dccDailyJobsRepo');
  const entitlements = deps.entitlements || require('../db/repositories/entitlementsRepo');
  const finance = deps.finance || require('../db/repositories/paymentsRepo');
  const contracts = deps.contracts || require('../db/repositories/contractsPgRepo').createContractsPgRepo({ db });
  const reads = deps.reads || require('../db/repositories/businessIntelligenceReadRepo').createBusinessIntelligenceReadRepo(db);
  const unit = value => id(value, 'business unit ID');
  async function customer(businessUnitId, customerId) {
    unit(businessUnitId); id(customerId, 'customer ID');
    const row = await customers.findById(customerId);
    if (!row || String(row.business_unit_id) !== businessUnitId || row.is_lead) return null;
    return row;
  }
  async function searchCustomers({ businessUnitId, name, reference, registration, active, ...paging }) {
    unit(businessUnitId); const p = page(paging);
    if (active !== undefined && typeof active !== 'boolean') throw new RangeError('Invalid active');
    const rows = await reads.searchCustomers({ businessUnitId, name: text(name, 'name'), reference: text(reference, 'reference'),
      registration: text(registration, 'registration'), active, limit: p.limit + 1, offset: p.offset });
    return result(rows, p, customerView);
  }
  async function listCustomerVehicles({ businessUnitId, customerId, ...paging }) {
    const p = page(paging); if (!await customer(businessUnitId, customerId)) return null;
    const rows = await vehicles.findByCustomerId(customerId);
    return { data: rows.slice(p.offset, p.offset + p.limit).map(vehicleView), pagination: { ...p, hasMore: p.offset + p.limit < rows.length } };
  }
  async function listBookings({ businessUnitId, customerId, period, from, to, status, category, now = new Date(), ...paging }) {
    unit(businessUnitId); if (customerId) id(customerId, 'customer ID'); const p = page(paging);
    allowed(status, ['active', 'pending', 'completed', 'cancelled', 'expired', 'scheduled', 'rescheduled', 'confirmed'], 'booking status');
    allowed(category, ['dcc', 'car_wash', 'detailing', 'solar'], 'service category');
    const window = reportingWindow({ period: period || (from || to ? 'range' : 'today'), from, to }, now);
    const rows = await bookings.findAll({ businessUnitId, customerId, status, category, startFrom: window.from,
      startTo: window.to, limit: p.limit + 1, offset: p.offset });
    return { ...result(rows, p, bookingView), window, definition: 'Bookings whose start date falls in the inclusive IST window.' };
  }
  async function getBooking({ businessUnitId, bookingId }) {
    unit(businessUnitId); id(bookingId, 'booking ID');
    const row = await bookings.findById(bookingId);
    return row && String(row.business_unit_id) === businessUnitId ? bookingView(row) : null;
  }
  async function listCustomerServiceHistory({ businessUnitId, customerId, from, to, ...paging }) {
    const p = page(paging); optionalDateRange(from, to);
    if (!await customer(businessUnitId, customerId)) return null;
    const rows = await jobs.findAll({ customerId, dateFrom: from, dateTo: to, limit: p.limit + 1, offset: p.offset });
    return { ...result(rows, p, j => ({ id: j.id, bookingId: j.booking_id, vehicleId: j.vehicle_id, category: j.service_category,
      serviceName: j.service_name_snapshot, status: j.status, scheduledDate: j.scheduled_date, completedAt: j.completed_at })),
      definition: 'Non-DCC service jobs. Use listCustomerDccHistory for daily cleaning.' };
  }
  async function listCustomerDccHistory({ businessUnitId, customerId, from, to, ...paging }) {
    const p = page(paging), window = reportingWindow({ period: 'range', from, to });
    if (!await customer(businessUnitId, customerId)) return null;
    const res = await dcc.queryDailyJobs({ businessUnitId, customerId, startDate: window.from, endDate: window.to,
      limit: p.limit + 1, offset: p.offset });
    return { ...result(res.records, p, j => ({ id: j.id, bookingId: j.booking_id, vehicleId: j.vehicle_id,
      category: 'dcc', status: j.status, scheduledDate: j.job_date, completedAt: j.completed_at })), window };
  }
  async function listCustomerEntitlements({ businessUnitId, customerId, assetId, status = 'active', snapshotId, now = new Date(), ...paging }) {
    const p = page(paging); if (assetId) id(assetId, 'asset ID');
    if (snapshotId) id(snapshotId, 'purchase snapshot ID');
    allowed(status, ['active', 'exhausted', 'expired', 'cancelled'], 'entitlement status');
    if (!await customer(businessUnitId, customerId)) return null;
    const rows = await entitlements.listCustomerEntitlements(customerId, null, { businessUnitId, assetId, status, snapshotId,
      validAt: status === 'active' ? now : null,
      limit: p.limit + 1, offset: p.offset });
    return result(rows, p, accountView);
  }
  async function listCustomerPackages({ businessUnitId, customerId, assetId, now = new Date(), ...paging }) {
    const p = page(paging); if (assetId) id(assetId, 'asset ID');
    if (!await customer(businessUnitId, customerId)) return null;
    const rows = await entitlements.listCustomerPackageSnapshots(customerId, { businessUnitId, assetId, validAt: now,
      limit: p.limit + 1, offset: p.offset });
    return result(rows, p, s => ({ snapshotId: s.id, packageId: s.package_id, packageName: s.package_name,
      purchasedAt: s.created_at, validFrom: s.valid_from, validTo: s.valid_to }));
  }
  async function getCustomerPackage({ businessUnitId, customerId, snapshotId, now = new Date(), ...paging }) {
    id(snapshotId, 'purchase snapshot ID'); const p = page(paging);
    if (!await customer(businessUnitId, customerId)) return null;
    const rows = await entitlements.listCustomerPackageSnapshots(customerId, { businessUnitId, snapshotId, validAt: now, limit: 1 });
    if (!rows.length) return null;
    const services = await listCustomerEntitlements({ businessUnitId, customerId, snapshotId, now, ...p });
    return { snapshotId, packageId: rows[0].package_id, packageName: rows[0].package_name,
      purchasedAt: rows[0].created_at, validFrom: rows[0].valid_from, validTo: rows[0].valid_to, services };
  }
  async function getEntitlementHistory({ businessUnitId, customerId, accountId, ...paging }) {
    const p = page(paging); id(accountId, 'account ID');
    if (!await customer(businessUnitId, customerId)) return null;
    const accounts = await entitlements.listCustomerEntitlements(customerId, null, { businessUnitId, accountId, limit: 1 });
    if (!accounts.length) return null;
    const rows = await entitlements.listLedgerForAccount(accountId, null, { limit: p.limit + 1, offset: p.offset });
    return result(rows, p, e => ({ id: e.id, type: e.event_type, quantity: e.quantity, balanceAfter: e.balance_after,
      workOccurrenceId: e.work_occurrence_id, createdAt: e.created_at }));
  }
  async function listContracts({ businessUnitId, customerId, status = 'active', from, to, ...paging }) {
    unit(businessUnitId); if (customerId) id(customerId, 'customer ID'); const p = page(paging);
    allowed(status, ['draft', 'quoted', 'pending_confirmation', 'active', 'suspended', 'on_hold', 'renewal_pending', 'expired', 'cancelled', 'terminated', 'renewed'], 'contract status');
    const window = optionalDateRange(from, to);
    const rows = await contracts.listContracts({ businessUnitId, customerId, status, endFrom: window.from, endTo: window.to,
      limit: p.limit + 1, offset: p.offset });
    return { ...result(rows, p, contractView), definition: 'Date filters select contract end dates inclusively.' };
  }
  async function listExpiringContracts({ businessUnitId, days = 30, now = new Date(), ...paging }) {
    if (!Number.isInteger(days) || days < 0 || days > 365) throw new RangeError('Invalid expiration window');
    const from = istDate(now), to = addDaysIst(from, days);
    return { ...await listContracts({ businessUnitId, from, to, ...paging }), window: { from, to, timeZone: 'Asia/Kolkata' } };
  }
  async function leadPipeline({ businessUnitId, from, to, source, assignedStaffId, now = new Date() }) {
    unit(businessUnitId); optionalDateRange(from, to);
    if (assignedStaffId != null) throw new RangeError('Assigned staff filter unavailable for stored leads');
    const groups = await reads.leadGroups({ businessUnitId, from, to, source: text(source, 'source'), today: istDate(now) });
    const byStage = Object.fromEntries(LEAD_STAGES.map(s => [s, 0]));
    const aging = { under7Days: 0, days7To29: 0, days30Plus: 0, unavailable: 0 };
    const bySource = {}; let count = 0, unknownStage = 0;
    for (const g of groups) {
      const n = Number(g.count); count += n;
      if (Object.hasOwn(byStage, g.lead_stage)) byStage[g.lead_stage] += n; else unknownStage += n;
      aging[g.age_bucket] = (aging[g.age_bucket] || 0) + n;
      const key = g.lead_source || '(unspecified)';
      Object.defineProperty(bySource, key, { value: (Object.hasOwn(bySource, key) ? bySource[key] : 0) + n, enumerable: true, configurable: true });
    }
    return { count, byStage, bySource, aging, converted: byStage.converted, unknownStage, asOfDate: istDate(now),
      assignedStaff: { status: 'unavailable' }, followUps: { status: 'unavailable' },
      definition: 'Stored leads created in the selected IST window, excluding archived and deleted leads.' };
  }
  async function customerProfile({ businessUnitId, customerId }) {
    const row = await customer(businessUnitId, customerId); if (!row) return null;
    const [vehiclePage, bookingRows, history, packages, contractPage, balance, remainingEntitlements] = await Promise.all([
      listCustomerVehicles({ businessUnitId, customerId }),
      bookings.findAll({ businessUnitId, customerId, limit: 21, offset: 0 }),
      listCustomerServiceHistory({ businessUnitId, customerId }),
      listCustomerPackages({ businessUnitId, customerId }),
      listContracts({ businessUnitId, customerId }),
      customerOutstandingBalance({ businessUnitId, customerId }), listCustomerEntitlements({ businessUnitId, customerId })
    ]);
    return { customer: customerView(row), vehicles: vehiclePage, recentBookings: result(bookingRows, { limit: 20, offset: 0 }, bookingView),
      serviceHistory: history, activePackages: packages, activeContracts: contractPage,
      outstandingBalance: balance, remainingEntitlements };
  }
  async function customerOutstandingBalance({ businessUnitId, customerId, now = new Date() }) {
    if (!await customer(businessUnitId, customerId)) return null;
    const kpis = await finance.getFinanceKpis({ businessUnitId, customerId, asOfDate: istDate(now) });
    return { status: 'available', amount: kpis.total_receivables_amount, count: kpis.total_receivables_count,
      definition: 'Canonical open booking dues plus issued receivables, excluding already invoiced bookings.' };
  }
  async function operationsSummary({ businessUnitId, period = 'today', from, to, expirationDays = 30, now = new Date() }) {
    unit(businessUnitId);
    if (!Number.isInteger(expirationDays) || expirationDays < 0 || expirationDays > 365) throw new RangeError('Invalid expiration window');
    const window = reportingWindow({ period, from, to }, now), today = istDate(now);
    const [counts, pipeline, daily] = await Promise.all([
      reads.operationsCounts({ businessUnitId, today, expiresTo: addDaysIst(today, expirationDays), from: window.from, to: window.to }),
      leadPipeline({ businessUnitId, from: window.from, to: window.to, now }),
      dcc.queryDailyJobs({ businessUnitId, startDate: window.from, endDate: window.to, limit: 1, offset: 0 })
    ]);
    const available = value => ({ status: 'available', value });
    const metrics = assembleOperationsSummary({ activeCustomers: available(counts.active_customers), leadPipeline: available(pipeline),
      todaysBookings: available(counts.todays_bookings), pendingJobs: available({ serviceJobs: counts.pending_jobs, dcc: daily.summary.pendingCount }),
      completedJobs: available({ serviceJobs: counts.completed_jobs, dcc: daily.summary.completedCount }),
      staffWorkload: available({ serviceJobs: counts.workload, hasMore: counts.workloadHasMore, dccStaffCount: daily.summary.activeStaffCount }),
      activePackages: available(counts.active_packages), expiringContracts: available(counts.expiring_contracts) });
    return { businessUnitId, window, asOfDate: today, expiresTo: addDaysIst(today, expirationDays), metrics,
      limitations: ['DCC and other service jobs are reported separately. DCC workload is a distinct staff count.',
        'Operational exceptions require individual canonical job reports.'] };
  }
  async function jobReport({ jobId, scope }) {
    id(jobId, 'job ID');
    if (!scope) throw new TypeError('Existing business scope required');
    return getBusinessJobReport(jobId, scope);
  }
  return { searchCustomers, customerProfile, listCustomerVehicles, listCustomerServiceHistory, listCustomerDccHistory, listBookings, getBooking,
    listCustomerPackages, getCustomerPackage, listCustomerEntitlements, getEntitlementHistory, listContracts, listExpiringContracts, leadPipeline, customerOutstandingBalance,
    operationsSummary, jobReport };
}
module.exports = { createBusinessIntelligenceReadService };
