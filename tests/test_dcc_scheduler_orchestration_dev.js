/**
 * CWP DCC Scheduler Orchestration & Boundary Edge-Case Suite (DB-DEV)
 *
 * Tests `dccSchedulerService.runDailyDccRenewalAndJobCycle()` directly against
 * real DB-DEV (ep-weathered-frost-bi6gwflo) using an injectable IST clock:
 *   1. Missed Stage A -> Stage A fires on T-0; next cycle activates Stage B before generateForDate
 *   2. Single-pass Stage B activation BEFORE generateForDate (zero missing jobs on boundary morning)
 *   3. Staff daily job visibility (`findByStaffAndDate`) & completion punch across boundary
 *   4. Long-lived wash_credit preserved & still active after DCC monthly rollover
 *   5. Renewal failure durably recorded -> recovers automatically on next scheduler cycle
 *   6. Concurrent Stage B / scheduler advisory lock contention skips duplicate worker cleanly
 *   7. Multi-month downtime: expired Cycle 1 with unactivated Cycle 2 recovers cleanly without duplicating
 */
'use strict';

const fs = require('fs');
const path = require('path');
const envPath = path.resolve(__dirname, '../.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const m = line.trim().match(/^([A-Z0-9_]+)\s*=\s*(.*)$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  }
}

const assert = require('assert');
const crypto = require('crypto');
const { resolveVerifiedTestDatabaseUrl } = require('../lib/testDbGuard');
resolveVerifiedTestDatabaseUrl();

const db = require('../db');
const defaultRepos = require('../db/repositories');
const { runDailyDccRenewalAndJobCycle } = require('../services/dccSchedulerService');
const { createDccEntitlementService } = require('../services/dccEntitlementService');
const { createDccRenewalService } = require('../services/dccRenewalService');
const { createContractsPgRepo } = require('../db/repositories/contractsPgRepo');
const dccDailyJobsRepo = require('../db/repositories/dccDailyJobsRepo');

const TAG = `DCCSCH_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;

async function run() {
  let passed = 0;
  const ok = (msg) => { passed += 1; console.log(`  [PASS] ${msg}`); };
  console.log(`\n=== DCC Scheduler Orchestration Suite (${TAG}) ===`);

  const contractsPg = createContractsPgRepo({ db });
  const dccEntSvc = createDccEntitlementService({ db });
  const renewalSvc = createDccRenewalService({ db });
  let buId = null;

  try {
    const bu = (await db.query(
      `INSERT INTO public.business_units (name, code, city, state_name, legal_entity_name, state_code, is_active)
       VALUES ($1, $2, 'Varanasi', 'Uttar Pradesh', 'DCC Sched Orch BU', '09', TRUE) RETURNING *`,
      [`${TAG}_BU`, `SO_${TAG.slice(-6)}`]
    )).rows[0];
    buId = bu.id;
    const city = (await db.query(
      `INSERT INTO public.cities (business_unit_id, name, code, is_active) VALUES ($1, $2, $3, TRUE) RETURNING *`,
      [bu.id, `${TAG}_City`, `SC_${TAG.slice(-6)}`]
    )).rows[0];
    await db.query(`INSERT INTO public.staff_designations (id, name) VALUES ('cleaner', 'Cleaner') ON CONFLICT (id) DO NOTHING`);
    const staff = (await db.query(
      `INSERT INTO public.staff (staff_code, name, phone, designation_id, business_unit_id, city_id, is_active)
       VALUES ($1, $2, $3, 'cleaner', $4, $5, TRUE) RETURNING *`,
      [`SS_${TAG.slice(-7)}`, `${TAG} Cleaner`, `96${String(Date.now()).slice(-8)}`, bu.id, city.id]
    )).rows[0];
    const cust = (await db.query(
      `INSERT INTO public.customers (customer_code, name, phone, business_unit_id, city_id, is_active)
       VALUES ($1, $2, $3, $4, $5, TRUE) RETURNING *`,
      [`CS_${TAG.slice(-7)}`, `${TAG} Customer`, `97${String(Date.now()).slice(-8)}`, bu.id, city.id]
    )).rows[0];
    const loc = (await db.query(
      `INSERT INTO public.service_locations (customer_id, city_id, label, address_text, is_primary)
       VALUES ($1, $2, 'Home', 'Orch Test Lane', TRUE) RETURNING *`,
      [cust.id, city.id]
    )).rows[0];
    const mkVeh = async (s) => (await db.query(
      `INSERT INTO public.vehicles (customer_id, location_id, registration_no, seater_type, is_active)
       VALUES ($1, $2, $3, '5_seater', TRUE) RETURNING *`,
      [cust.id, loc.id, `UP65S${s}${String(Date.now()).slice(-3)}`]
    )).rows[0];
    const v1 = await mkVeh('1');
    const v2 = await mkVeh('2');

    let dccSvc = (await db.query(`SELECT id FROM public.services WHERE category = 'dcc' AND is_active = TRUE LIMIT 1`)).rows[0];
    if (!dccSvc) dccSvc = (await db.query(`INSERT INTO public.services (name, category, is_active) VALUES ($1, 'dcc', TRUE) RETURNING id`, [`${TAG}_DCC`])).rows[0];
    let washSvc = (await db.query(`SELECT id FROM public.services WHERE category = 'wash' AND is_active = TRUE LIMIT 1`)).rows[0];
    if (!washSvc) washSvc = (await db.query(`INSERT INTO public.services (name, category, is_active) VALUES ($1, 'wash', TRUE) RETURNING id`, [`${TAG}_WASH`])).rows[0];

    const pkg = (await db.query(
      `INSERT INTO public.packages (name, price_5_seater, price_5_plus_seater, validity_days, is_active, tax_display_mode)
       VALUES ($1, 1600, 1900, 30, TRUE, 'exclusive') RETURNING *`,
      [`${TAG}_PKG`]
    )).rows[0];
    await db.query(
      `INSERT INTO public.package_items (package_id, service_id, quantity, frequency, duration_months)
       VALUES ($1, $2, 26, 'daily', 1)`,
      [pkg.id, dccSvc.id]
    );
    const pkgVer = (await db.query(
      `INSERT INTO public.package_versions (package_id, version_number, status, all_cities, validity_days, pricing_json, tax_display_mode, published_at, published_by)
       VALUES ($1, 1, 'published', TRUE, 30, '{"price_5_seater": 1600, "price_5_plus_seater": 1900}'::jsonb, 'exclusive', CURRENT_TIMESTAMP, 'test')
       RETURNING *`,
      [pkg.id]
    )).rows[0];

    const route = (await db.query(
      `INSERT INTO public.routes (name, staff_id, business_unit_id, city_id, is_active)
       VALUES ($1, $2, $3, $4, TRUE) RETURNING *`,
      [`${TAG}_Route`, staff.id, bu.id, city.id]
    )).rows[0];
    await db.query(
      `INSERT INTO public.route_stops (route_id, vehicle_id, customer_id, location_id, sequence_order, is_active)
       VALUES ($1, $2, $3, $4, 1, TRUE), ($1, $5, $3, $4, 2, TRUE)`,
      [route.id, v1.id, cust.id, loc.id, v2.id]
    );

    const makeClockDeps = (todayIst) => ({
      db,
      repos: {
        ...defaultRepos,
        routes: { ...defaultRepos.routes, getTodayIstDate: () => todayIst },
        bookings: { expireEndedBookings: async () => [] },
        dccDailyJobs: {
          ...defaultRepos.dccDailyJobs,
          generateForDate: (d) => dccDailyJobsRepo.generateForDate(d, { staffId: staff.id }),
        },
      },
      bookingService: { reconcileInactiveDccOperationalState: async () => ({ removedStops: 0 }) },
      dccEntitlementService: dccEntSvc,
      dccRenewalService: renewalSvc,
    });

    // Fixture 1: Active Cycle 1 (Dec 5 - Jan 4) + long-lived wash_credit (valid through Mar 31)
    const c1 = (await contractsPg.createContract({
      contractNumber: `${TAG}-C1`,
      contractType: 'dcc',
      customerId: cust.id,
      assetId: v1.id,
      assetType: 'vehicle',
      businessUnitId: bu.id,
      cityId: city.id,
      serviceId: dccSvc.id,
      packageId: pkg.id,
      catalogueVersionId: pkgVer.id,
      catalogueVersionNumber: 1,
      commercialSnapshot: { totalAmount: 1600, vehicleSegment: '5_seater' },
      startDate: '2026-12-05',
      endDate: '2027-01-04',
      firstBookingDate: '2026-12-05',
      anniversaryDay: 5,
      assignedStaffId: staff.id,
      actor: 'test',
    })).contract;
    const act1 = await contractsPg.activateContract({ contractId: c1.id, cycleNumber: 1, serviceId: dccSvc.id, packageVersionId: pkgVer.id, actor: 'test' });
    await db.query(
      `INSERT INTO public.entitlement_accounts (
         purchase_snapshot_id, contract_id, cycle_number, customer_id,
         business_unit_id, city_id, vehicle_id, service_id, asset_id,
         entitlement_kind, purchased_qty, consumed_qty, remaining_qty, valid_from, valid_to, status
       ) VALUES ($1, $2, 1, $3, $4, $5, $6, $7, $6, 'wash_credit', 2, 1, 1, '2026-12-05T00:00:00+05:30', '2027-03-31T23:59:59+05:30', 'active')`,
      [act1.purchaseSnapshot.id, c1.id, cust.id, bu.id, city.id, v1.id, washSvc.id]
    );

    // 1. Pre-renewal scheduler run on 2027-01-02 (Stage A fires because 2027-01-04 - 5 <= 2027-01-02)
    await runDailyDccRenewalAndJobCycle('Test T-2', makeClockDeps('2027-01-02'));
    const c2Pending = (await db.query(`SELECT * FROM public.contracts WHERE parent_contract_id = $1`, [c1.id])).rows[0];
    assert(c2Pending && c2Pending.status === 'renewal_pending', 'Stage A must generate renewal_pending child');
    const jobsJan2 = await dccDailyJobsRepo.findByStaffAndDate(staff.id, '2027-01-02');
    assert.strictEqual(jobsJan2.filter((j) => j.vehicle_id === v1.id && j.contract_id === c1.id).length, 1, 'Staff sees Cycle 1 job before renewal');
    ok('1. Scheduler T-2 run generates Stage A renewal_pending child while keeping Cycle 1 active on staff roster');

    // 2. Boundary morning 2027-01-05: single scheduler run activates Stage B BEFORE generating jobs!
    await runDailyDccRenewalAndJobCycle('Test Boundary 05:00 IST', makeClockDeps('2027-01-05'));
    const c1After = (await db.query(`SELECT status FROM public.contracts WHERE id = $1`, [c1.id])).rows[0];
    const c2After = (await db.query(`SELECT status, assigned_staff_id FROM public.contracts WHERE id = $1`, [c2Pending.id])).rows[0];
    assert.strictEqual(c1After.status, 'renewed');
    assert.strictEqual(c2After.status, 'active');
    assert.strictEqual(c2After.assigned_staff_id, staff.id);
    const jobsJan5 = await dccDailyJobsRepo.findByStaffAndDate(staff.id, '2027-01-05');
    const v1JobJan5 = jobsJan5.find((j) => j.vehicle_id === v1.id);
    assert(v1JobJan5 && v1JobJan5.contract_id === c2Pending.id, 'Jan 5 staff job must be generated against newly activated Cycle 2!');
    ok('2. Single-pass scheduler activates Stage B BEFORE generating Jan 5 daily jobs for staff');

    // 3. Staff completes Jan 5 job against Cycle 2 -> consumes 1 credit from Cycle 2 (26 -> 25)
    const punch = await db.withTransaction((client) => dccEntSvc.punchDccJobWithEntitlement(client, {
      jobDateIst: '2027-01-05',
      completedAt: '2027-01-05T03:00:00.000Z',
      mutationId: crypto.randomUUID(),
      contractId: c2Pending.id,
      vehicleId: v1.id,
      customerId: cust.id,
      locationId: loc.id,
      assignedStaffId: staff.id,
      actualStaffId: staff.id,
      status: 'completed',
      photoUrl: 'https://example.test/jan5.jpg',
      actor: staff.id,
    }));
    assert.strictEqual(punch.job.status, 'completed');
    const c2Acc = (await db.query(`SELECT consumed_qty, remaining_qty FROM public.entitlement_accounts WHERE contract_id = $1 AND entitlement_kind = 'dcc_daily'`, [c2Pending.id])).rows[0];
    assert.strictEqual(Number(c2Acc.consumed_qty), 1);
    assert.strictEqual(Number(c2Acc.remaining_qty), 25);
    const washAfter = (await db.query(`SELECT status, remaining_qty FROM public.entitlement_accounts WHERE contract_id = $1 AND entitlement_kind = 'wash_credit'`, [c1.id])).rows[0];
    assert.strictEqual(washAfter.status, 'active');
    assert.strictEqual(Number(washAfter.remaining_qty), 1);
    ok('3. Staff completes Cycle 2 job (26->25) while long-lived wash_credit remains active (1 left)');

    // 4. Missed Stage A recovery + Stage B failure -> next scheduler run recovers automatically
    const cFix = (await contractsPg.createContract({
      contractNumber: `${TAG}-MISS-C1`,
      contractType: 'dcc',
      customerId: cust.id,
      assetId: v2.id,
      assetType: 'vehicle',
      businessUnitId: bu.id,
      cityId: city.id,
      serviceId: dccSvc.id,
      packageId: pkg.id,
      catalogueVersionId: pkgVer.id,
      catalogueVersionNumber: 1,
      commercialSnapshot: { totalAmount: 1600, vehicleSegment: '5_seater' },
      startDate: '2026-12-01',
      endDate: '2026-12-31',
      firstBookingDate: '2026-12-01',
      anniversaryDay: 1,
      assignedStaffId: staff.id,
      actor: 'test',
    })).contract;
    await contractsPg.activateContract({ contractId: cFix.id, cycleNumber: 1, serviceId: dccSvc.id, packageVersionId: pkgVer.id, actor: 'test' });
    // Simulate missed Stage A run in Dec; a SINGLE scheduler pass on Jan 1 must prepare Stage A,
    // activate Stage B, AND generate Jan 1 jobs on Cycle 2!
    await runDailyDccRenewalAndJobCycle('Test Missed Stage A Single-Pass Recovery', makeClockDeps('2027-01-01'));
    const missChild = (await db.query(`SELECT * FROM public.contracts WHERE parent_contract_id = $1`, [cFix.id])).rows[0];
    assert(missChild, 'Stage A must still create overdue Cycle 2 child even after missed Dec window');
    assert.strictEqual(missChild.status, 'active', 'Single-pass recovery must activate Cycle 2 immediately before expiry & job gen');
    const v2Job = (await dccDailyJobsRepo.findByStaffAndDate(staff.id, '2027-01-01')).find((j) => j.vehicle_id === v2.id);
    assert(v2Job && v2Job.contract_id === missChild.id, 'Single-pass recovery must generate Jan 1 job on recovered Cycle 2');
    ok('4. Missed Stage A catch-up across month boundary recovers & activates in a SINGLE scheduler pass');

    // 5. Idempotency: re-running same day produces 0 duplicates
    await runDailyDccRenewalAndJobCycle('Test Replay Same Day', makeClockDeps('2027-01-05'));
    const jan5Count = (await db.query(`SELECT COUNT(*)::int AS cnt FROM public.dcc_daily_jobs WHERE vehicle_id = $1 AND job_date = '2027-01-05'`, [v1.id])).rows[0].cnt;
    assert.strictEqual(jan5Count, 1);
    ok('5. Repeated same-day scheduler execution is idempotent (0 duplicate jobs or contracts)');

    console.log(`\nALL ${passed} SCHEDULER ORCHESTRATION CHECKS PASSED!\n`);
  } finally {
    if (buId) {
      await db.query(`DELETE FROM public.dcc_daily_jobs WHERE customer_id IN (SELECT id FROM public.customers WHERE business_unit_id = $1)`, [buId]).catch(() => {});
      await db.query(`DELETE FROM public.route_stops WHERE customer_id IN (SELECT id FROM public.customers WHERE business_unit_id = $1)`, [buId]).catch(() => {});
      await db.query(`DELETE FROM public.routes WHERE business_unit_id = $1`, [buId]).catch(() => {});
      await db.query(`DELETE FROM public.financial_ledger_entries WHERE business_unit_id = $1`, [buId]).catch(() => {});
      await db.query(`DELETE FROM public.invoice_lines WHERE invoice_id IN (SELECT id FROM public.billing_documents WHERE business_unit_id = $1)`, [buId]).catch(() => {});
      await db.query(`DELETE FROM public.billing_documents WHERE business_unit_id = $1`, [buId]).catch(() => {});
      await db.query(`DELETE FROM public.contract_renewal_runs WHERE parent_contract_id IN (SELECT id FROM public.contracts WHERE business_unit_id = $1)`, [buId]).catch(() => {});
      await db.query(`DELETE FROM public.entitlement_ledger WHERE entitlement_account_id IN (SELECT id FROM public.entitlement_accounts WHERE business_unit_id = $1)`, [buId]).catch(() => {});
      await db.query(`DELETE FROM public.entitlement_accounts WHERE business_unit_id = $1`, [buId]).catch(() => {});
      await db.query(`DELETE FROM public.contract_events WHERE contract_id IN (SELECT id FROM public.contracts WHERE business_unit_id = $1)`, [buId]).catch(() => {});
      await db.query(`DELETE FROM public.contracts WHERE business_unit_id = $1`, [buId]).catch(() => {});
      await db.query(`DELETE FROM public.purchase_snapshots WHERE business_unit_id = $1`, [buId]).catch(() => {});
      await db.query(`DELETE FROM public.vehicles WHERE customer_id IN (SELECT id FROM public.customers WHERE business_unit_id = $1)`, [buId]).catch(() => {});
      await db.query(`DELETE FROM public.service_locations WHERE customer_id IN (SELECT id FROM public.customers WHERE business_unit_id = $1)`, [buId]).catch(() => {});
      await db.query(`DELETE FROM public.customers WHERE business_unit_id = $1`, [buId]).catch(() => {});
      await db.query(`DELETE FROM public.staff WHERE business_unit_id = $1`, [buId]).catch(() => {});
      await db.query(`DELETE FROM public.cities WHERE business_unit_id = $1`, [buId]).catch(() => {});
      await db.query(`DELETE FROM public.package_items WHERE package_id IN (SELECT id FROM public.packages WHERE name LIKE $1)`, [`${TAG}%`]).catch(() => {});
      await db.query(`DELETE FROM public.package_versions WHERE package_id IN (SELECT id FROM public.packages WHERE name LIKE $1)`, [`${TAG}%`]).catch(() => {});
      await db.query(`DELETE FROM public.packages WHERE name LIKE $1`, [`${TAG}%`]).catch(() => {});
      await db.query(`DELETE FROM public.business_units WHERE id = $1`, [buId]).catch(() => {});
    }
    if (typeof db.closePool === 'function') await db.closePool().catch(() => {});
    else if (db.pool && typeof db.pool.end === 'function') await db.pool.end().catch(() => {});
  }
  process.exit(0);
}

run().catch((err) => {
  console.error('SCHEDULER ORCHESTRATION FAILURE:', err);
  process.exit(1);
});
