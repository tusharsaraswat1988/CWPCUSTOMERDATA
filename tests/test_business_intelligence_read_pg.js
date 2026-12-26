'use strict';
// Explicit DB-DEV only. All synthetic records are rolled back, including on failure.
const fs = require('node:fs');
const { parseEnv } = require('node:util');
const { randomUUID } = require('node:crypto');
const assert = require('node:assert/strict');
const { assertSafeTestDatabaseUrl } = require('../lib/testDbGuard');

async function main() {
  const env = parseEnv(fs.readFileSync('.env', 'utf8'));
  const url = env.DB_DEV_DATABASE_URL_UNPOOLED;
  console.log(new URL(url).hostname);
  assertSafeTestDatabaseUrl(url, { unpooledUrl: url });
  const { Client } = require('pg');
  const client = new Client({ connectionString: url });
  await client.connect();
  const unit = randomUUID(), customer = randomUUID(), vehicle = randomUUID(), location = randomUUID();
  const booking = randomUUID(), snapshot = randomUUID(), account = randomUUID(), contract = randomUUID(), serviceId = randomUUID(), job = randomUUID(), packageId = randomUUID();
  const staff = randomUUID(), dailyJob = randomUUID();
  const addon = randomUUID();
  const token = unit.slice(0, 8), today = '2026-12-26';
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
    await client.query(`INSERT INTO public.business_units(id,code,name,city,state_name,state_code,legal_entity_name)
      VALUES($1,$2,'Synthetic BI','Test','Test','UP','Synthetic BI')`, [unit, 'BI' + token]);
    await client.query(`INSERT INTO public.customers(id,customer_code,name,business_unit_id)
      VALUES($1,$2,'Synthetic BI customer',$3)`, [customer, 'BI-' + token, unit]);
    await client.query(`INSERT INTO public.service_locations(id,customer_id,address_text)
      VALUES($1,$2,'Synthetic location')`, [location, customer]);
    await client.query(`INSERT INTO public.vehicles(id,customer_id,location_id,registration_no,car_make,car_model)
      VALUES($1,$2,$3,$4,'Test','Model')`, [vehicle, customer, location, 'BI' + token]);
    await client.query(`INSERT INTO public.services(id,service_code,name,category)
      VALUES($1,$2,'Synthetic wash','car_washing')`, [serviceId, 'BI-' + token]);
    await client.query(`INSERT INTO public.bookings(id,customer_id,business_unit_id,location_id,vehicle_id,asset_type,start_date,status,service_id,total_amount,due_amount)
      VALUES($1,$2,$3,$4,$5,'vehicle',$6,'active',$7,125,125)`, [booking, customer, unit, location, vehicle, today, serviceId]);
    await client.query(`INSERT INTO public.service_jobs(id,customer_id,location_id,vehicle_id,booking_id,service_id,service_category,scheduled_date,status,service_name_snapshot)
      VALUES($1,$2,$3,$4,$5,$6,'car_wash',$7,'completed','Synthetic wash')`, [job, customer, location, vehicle, booking, serviceId, today]);
    await client.query(`INSERT INTO public.staff(id,staff_code,name,phone,business_unit_id)
      VALUES($1,$2,'Synthetic BI staff',$3,$4)`, [staff, 'BI-' + token, '6' + String(parseInt(token, 16)).padStart(9, '0').slice(-9), unit]);
    await client.query('UPDATE public.service_jobs SET assigned_staff_id=$1 WHERE id=$2', [staff, job]);
    await client.query(`INSERT INTO public.dcc_daily_jobs(id,job_date,booking_id,vehicle_id,customer_id,location_id,assigned_staff_id,status)
      VALUES($1,$2,$3,$4,$5,$6,$7,'completed')`, [dailyJob, today, booking, vehicle, customer, location, staff]);
    await client.query(`INSERT INTO public.customers(customer_code,business_unit_id,name,is_lead,lead_stage,lead_source,created_at)
      VALUES($1,$2,'Synthetic lead',true,'qualified','test','2026-12-25T20:00:00Z')`, ['BI-L-' + token, unit]);
    await client.query(`INSERT INTO public.customers(customer_code,business_unit_id,name,is_lead,lead_stage)
      VALUES($1,$2,'Synthetic archived lead',true,'archived')`, ['BI-A-' + token, unit]);
    await client.query(`INSERT INTO public.customers(customer_code,business_unit_id,name,is_active)
      VALUES($1,$2,'Synthetic inactive customer',false)`, ['BI-I-' + token, unit]);
    await client.query(`INSERT INTO public.packages(id,name) VALUES($1,'Synthetic package')`, [packageId]);
    await client.query(`INSERT INTO public.purchase_snapshots(id,sale_reference,customer_id,business_unit_id,package_id)
      VALUES($1,$2,$3,$4,$5)`, [snapshot, 'BI-S-' + token, customer, unit, packageId]);
    await client.query(`INSERT INTO public.entitlement_accounts(id,purchase_snapshot_id,customer_id,asset_id,purchased_qty,
      consumed_qty,reserved_qty,remaining_qty,valid_from,valid_to,service_id,entitlement_kind) VALUES($1,$2,$3,$4,5,1,1,3,'2020-01-01','2030-01-01',$5,'wash_credit')`, [account, snapshot, customer, vehicle, serviceId]);
    await client.query(`INSERT INTO public.entitlement_ledger(entitlement_account_id,event_type,quantity,balance_after,actor,reference_type,reference_id)
      VALUES($1,'consume',1,3,'synthetic-test','service_job',$2)`, [account, job]);
    await client.query(`UPDATE public.service_jobs SET entitlement_account_id=$1,purchase_snapshot_id=$2,
      started_at='2026-12-26T04:00:00Z',completed_at='2026-12-26T04:12:00Z',
      scheduled_time='10:00',start_gps_lat=1,start_gps_lng=1,complete_gps_lat=1,complete_gps_lng=1 WHERE id=$3`, [account, snapshot, job]);
    await client.query(`INSERT INTO public.addons(id,name) VALUES($1,'Synthetic extra')`, [addon]);
    await client.query(`INSERT INTO public.service_job_addons(job_id,addon_id,addon_name_snapshot,status,completed_at)
      VALUES($1,$2,'Synthetic extra','completed','2026-12-26T04:12:00Z')`, [job, addon]);
    await client.query(`INSERT INTO public.contracts(id,contract_number,contract_type,customer_id,business_unit_id,start_date,end_date,status)
      VALUES($1,$2,'dcc',$3,$4,'2026-12-01','2026-12-30','active')`, [contract, 'BI-C-' + token, customer, unit]);
    const customers = require('../db/repositories/customersRepo');
    const vehicles = require('../db/repositories/vehiclesRepo');
    const bookings = require('../db/repositories/bookingsRepo');
    const jobs = require('../db/repositories/serviceJobsRepo');
    const dcc = require('../db/repositories/dccDailyJobsRepo');
    const entitlements = require('../db/repositories/entitlementsRepo');
    const finance = require('../db/repositories/paymentsRepo');
    const { createBusinessIntelligenceReadService } = require('../services/businessIntelligenceReadService');
    let pending = Promise.resolve();
    const runner = { query(...args) {
      const next = pending.then(() => client.query(...args));
      pending = next.catch(() => {});
      return next;
    } };
    const service = createBusinessIntelligenceReadService({ db: runner,
      finance: { getFinanceKpis: opts => finance.getFinanceKpis({ ...opts, client: runner }) },
      customers: { findById: id => customers.findById(id, runner) },
      vehicles: { findByCustomerId: (id, opts) => vehicles.findByCustomerId(id, { ...opts, client: runner }) },
      bookings: { findAll: opts => bookings.findAll({ ...opts, client: runner }), findById: id => bookings.findById(id, runner) },
      jobs: { findAll: opts => jobs.findAll({ ...opts, client: runner }),
        findByBookingId: (id, _, opts) => jobs.findByBookingId(id, runner, opts) },
      dcc: { queryDailyJobs: opts => dcc.queryDailyJobs(opts, runner) },
      entitlements: { listCustomerEntitlements: (id, _, opts) => entitlements.listCustomerEntitlements(id, runner, opts),
        listCustomerPackageSnapshots: (id, opts) => entitlements.listCustomerPackageSnapshots(id, opts, runner),
        listLedgerForAccount: (id, _, opts) => entitlements.listLedgerForAccount(id, runner, opts) } });
    // The fixture transaction owns the synthetic rows. The canonical report's
    // transaction setup is already supplied by this rollback-only test context.
    const { buildActorScope } = require('../services/orgScopeService');
    const scope = buildActorScope({ username: 'synthetic-bi', role: 'business_unit_admin', businessUnitIds: [unit] });
    const { getJobReport } = require('../services/jobReportService');
    const { getBusinessJobReport } = require('../services/businessIntelligenceReports');
    const reportRunner = { query(sql, params) {
      if (sql === 'SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY') return Promise.resolve({ rows: [] });
      return runner.query(sql, params);
    } };
    const database = { withTransaction: fn => fn(reportRunner) };
    const canonical = await getJobReport(job, scope, { database });
    const projected = await getBusinessJobReport(job, scope, { getJobReport: (id, context) => getJobReport(id, context, { database }) });
    assert.equal(projected.bookedService.serviceId, canonical.booking.service_id);
    assert.equal(projected.deliveredService.recordedName, canonical.job.service_name_snapshot);
    assert.equal(projected.job.actualDurationSeconds, 720);
    assert.equal(projected.job.scheduledTime, canonical.job.scheduled_time);
    assert.equal(projected.job.assignedStaffId, staff);
    assert.equal(projected.job.status, 'completed');
    assert.equal(projected.evidence.startGpsAvailable, true);
    assert.equal(projected.evidence.beforePhotoCount, 0);
    assert.equal(projected.entitlement.netConsumed, canonical.ledger.netConsumed);
    assert.equal(projected.entitlement.recordedBalanceAfter, 3);
    assert.equal(projected.entitlement.accounts[0].available, canonical.accounts[0].remaining_qty);
    assert.equal(projected.additionalWork.items[0].status, 'completed');
    assert.equal(projected.additionalWork.items[0].addonId, addon);
    const search = await service.searchCustomers({ businessUnitId: unit, registration: 'BI' + token, limit: 1 });
    assert.equal(search.data.length, 1);
    assert.equal((await service.searchCustomers({ businessUnitId: unit, limit: 1 })).pagination.hasMore, true);
    const profile = await service.customerProfile({ businessUnitId: unit, customerId: customer,
      sections: ['identity', 'vehicles', 'bookings', 'serviceHistory', 'packages', 'contracts', 'entitlements', 'finance'] });
    assert.equal(profile.vehicles.data[0].id, vehicle);
    assert.equal(profile.recentBookings.data[0].id, booking);
    assert.equal(profile.activePackages.data[0].packageId, packageId);
    assert.equal(profile.remainingEntitlements.data[0].available, 3);
    const packageDetail = await service.getCustomerPackage({ businessUnitId: unit, customerId: customer, snapshotId: snapshot });
    assert.equal(packageDetail.services.data[0].consumed, 1);
    assert.equal(profile.activeContracts.data[0].id, contract);
    assert.equal(profile.outstandingBalance.status, 'available');
    assert.equal(profile.outstandingBalance.amount, '125.00');
    assert.equal(profile.serviceHistory.data[0].id, job);
    const dailyHistory = await service.listCustomerDccHistory({ businessUnitId: unit, customerId: customer, from: today, to: today });
    assert.equal(dailyHistory.data[0].id, dailyJob);
    const pipeline = await service.leadPipeline({ businessUnitId: unit, from: today, to: today, now: new Date('2026-12-26T12:00:00Z') });
    assert.equal(pipeline.byStage.qualified, 1);
    assert.equal(pipeline.count, 1);
    const aging = await service.leadPipeline({ businessUnitId: unit, olderThanDays: 1, now: new Date('2026-12-28T12:00:00Z') });
    assert.deepEqual(aging.olderThan, { days: 1, count: 1 });
    const list = await service.listBookings({ businessUnitId: unit, period: 'tomorrow', now: new Date('2026-12-25T12:00:00Z') });
    assert.equal(list.data[0].id, booking);
    assert.equal((await service.listBookings({ businessUnitId: unit, period: 'tomorrow', category: 'car_wash',
      now: new Date('2026-12-25T12:00:00Z') })).data[0].id, booking);
    assert.equal((await service.getBooking({ businessUnitId: unit, bookingId: booking })).work[0].id, job);
    assert.equal((await service.listBookings({ businessUnitId: unit, period: 'tomorrow', category: 'car_wash',
      now: new Date('2026-12-25T12:00:00Z'), limit: 1, offset: 1 })).data.length, 0);
    assert.equal(await service.customerProfile({ businessUnitId: randomUUID(), customerId: customer }), null);
    const expiring = await service.listExpiringContracts({ businessUnitId: unit, days: 4, now: new Date('2026-12-26T12:00:00Z') });
    assert.equal(expiring.data[0].id, contract);
    const history = await service.getEntitlementHistory({ businessUnitId: unit, customerId: customer, accountId: account });
    assert.equal(history.data[0].type, 'consume');
    const summary = await service.operationsSummary({ businessUnitId: unit, now: new Date('2026-12-26T12:00:00Z') });
    assert.equal(summary.metrics.completedJobs.value.serviceJobs, 1);
    assert.equal(summary.metrics.completedJobs.value.dcc, 1);
    assert.equal(summary.metrics.staffWorkload.value.serviceJobs[0].staff_id, staff);
    assert.equal(summary.metrics.activePackages.value, 1);
    assert.equal(summary.metrics.operationalExceptions.value.dccMissed, 0);
    assert.equal(summary.metrics.operationalExceptions.value.examined, 1);
    assert.equal((await service.searchCustomers({ businessUnitId: unit, name: 'absent' })).data.length, 0);
    console.log('PASS DB-DEV synthetic business reads');
  } finally {
    try { await client.query('ROLLBACK'); } finally { await client.end(); }
  }
}
main().catch(err => { console.error('DB-DEV verification failed', err.code || err.name, err.constraint || '', err.column || '',
  err.code === '42P01' ? err.message : ''); process.exitCode = 1; });
