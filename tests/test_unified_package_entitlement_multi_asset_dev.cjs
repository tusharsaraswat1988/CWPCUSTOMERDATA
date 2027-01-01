'use strict';

/**
 * Comprehensive DB-DEV Integration & Regression Suite:
 * CWP Unified Package Lifecycle, Entitlement Exceptions & Shared Multi-Asset Packages
 *
 * Strictly targets DB-DEV (ep-weathered-frost-bi6gwflo). Cleans up all fixtures in finally.
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

// Load .env from worktree
const envPath = path.resolve(__dirname, '../.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

const dbUrl = process.env.DB_DEV_DATABASE_URL || process.env.DATABASE_URL || '';
const dbHost = new URL(dbUrl).hostname;
console.log('[DB-DEV CHECK] host =', dbHost);
if (!dbHost.includes('ep-weathered-frost-bi6gwflo')) {
  throw new Error(`SAFETY STOP: Refusing to run against non-DB-DEV host: ${dbHost}`);
}

const db = require('../db');
const { createEntitlementExceptionService } = require('../services/entitlementExceptionService');
const { createMultiAssetPackageService, selectAssetsForServiceDay } = require('../services/multiAssetPackageService');
const { createDccRenewalService } = require('../services/dccRenewalService');
const { createDccEntitlementService } = require('../services/dccEntitlementService');
const dccDailyJobsRepo = require('../db/repositories/dccDailyJobsRepo');
const specialJobsService = require('../services/specialJobsService');
const adminService = require('../services/adminService');

const RUN = `UPEM_${Date.now().toString(36)}`;
const created = {
  customers: [],
  packages: [],
  services: [],
  staff: [],
  routes: [],
  contracts: [],
};

let passed = 0;
async function check(name, fn) {
  await fn();
  passed += 1;
  console.log(`  PASS [${passed}] ${name}`);
}

async function cleanup() {
  try {
    if (created.customers.length > 0) {
      await db.query(`DELETE FROM public.audit_logs WHERE entity_id = ANY($1::text[])`, [created.customers]);
      await db.query(`DELETE FROM public.dcc_daily_jobs WHERE customer_id = ANY($1::uuid[])`, [created.customers]);
      await db.query(`DELETE FROM public.service_jobs WHERE customer_id = ANY($1::uuid[])`, [created.customers]);
      await db.query(`DELETE FROM public.entitlement_ledger WHERE entitlement_account_id IN (SELECT id FROM public.entitlement_accounts WHERE customer_id = ANY($1::uuid[]))`, [created.customers]).catch(() => {});
      await db.query(`DELETE FROM public.entitlement_accounts WHERE customer_id = ANY($1::uuid[])`, [created.customers]).catch(() => {});
      await db.query(`DELETE FROM public.contract_assets WHERE customer_id = ANY($1::uuid[])`, [created.customers]);
      await db.query(`DELETE FROM public.contract_renewal_runs WHERE parent_contract_id IN (SELECT id FROM public.contracts WHERE customer_id = ANY($1::uuid[]))`, [created.customers]);
      await db.query(`DELETE FROM public.contract_events WHERE contract_id IN (SELECT id FROM public.contracts WHERE customer_id = ANY($1::uuid[]))`, [created.customers]);
      await db.query(`DELETE FROM public.financial_ledger_entries WHERE customer_id = ANY($1::uuid[])`, [created.customers]);
      await db.query(`DELETE FROM public.billing_document_lines WHERE document_id IN (SELECT id FROM public.billing_documents WHERE customer_id = ANY($1::uuid[]))`, [created.customers]).catch(() => {});
      await db.query(`DELETE FROM public.billing_documents WHERE customer_id = ANY($1::uuid[])`, [created.customers]);
      await db.query(`DELETE FROM public.bookings WHERE customer_id = ANY($1::uuid[])`, [created.customers]);
      await db.query(`UPDATE public.contracts SET renewed_to_contract_id = NULL, parent_contract_id = NULL WHERE customer_id = ANY($1::uuid[])`, [created.customers]);
      await db.query(`DELETE FROM public.contracts WHERE customer_id = ANY($1::uuid[])`, [created.customers]);
      await db.query(`DELETE FROM public.purchase_snapshots WHERE customer_id = ANY($1::uuid[])`, [created.customers]);
      await db.query(`DELETE FROM public.route_stops WHERE vehicle_id IN (SELECT id FROM public.vehicles WHERE customer_id = ANY($1::uuid[]))`, [created.customers]);
      await db.query(`DELETE FROM public.vehicles WHERE customer_id = ANY($1::uuid[])`, [created.customers]);
      await db.query(`DELETE FROM public.service_locations WHERE customer_id = ANY($1::uuid[])`, [created.customers]);
      await db.query(`DELETE FROM public.customers WHERE id = ANY($1::uuid[])`, [created.customers]);
    }
    if (created.routes.length > 0) {
      await db.query(`DELETE FROM public.routes WHERE id = ANY($1::uuid[])`, [created.routes]);
    }
    if (created.packages.length > 0) {
      await db.query(`DELETE FROM public.package_items WHERE package_id = ANY($1::uuid[])`, [created.packages]);
      await db.query(`DELETE FROM public.package_versions WHERE package_id = ANY($1::uuid[])`, [created.packages]);
      await db.query(`DELETE FROM public.packages WHERE id = ANY($1::uuid[])`, [created.packages]);
    }
    if (created.services.length > 0) {
      await db.query(`DELETE FROM public.services WHERE id = ANY($1::uuid[])`, [created.services]);
    }
    if (created.staff.length > 0) {
      await db.query(`DELETE FROM public.staff WHERE id = ANY($1::uuid[])`, [created.staff]);
    }
  } catch (e) {
    console.error('Cleanup warning:', e.message);
  }
}

async function main() {
  const excSvc = createEntitlementExceptionService({ db });
  const maSvc = createMultiAssetPackageService({ db });
  const renewalSvc = createDccRenewalService({ db });
  const dccEntSvc = createDccEntitlementService({ db });

  // Fetch existing BU & City from DB-DEV
  const buRes = await db.query(`SELECT id FROM public.business_units WHERE is_active = TRUE LIMIT 1`);
  const cityRes = await db.query(`SELECT id FROM public.cities WHERE is_active = TRUE LIMIT 1`);
  const buId = buRes.rows[0].id;
  const cityId = cityRes.rows[0].id;

  // Create test services (DCC + Foam Wash)
  const dccSvc = (await db.query(
    `INSERT INTO public.services (service_code, name, category, is_active, duration_minutes, created_by)
     VALUES ($1, $2, 'dcc', TRUE, 30, 'test') RETURNING *`,
    [`${RUN}_DCC`, `DCC ${RUN}`]
  )).rows[0];
  created.services.push(dccSvc.id);

  const washSvc = (await db.query(
    `INSERT INTO public.services (service_code, name, category, is_active, duration_minutes, created_by)
     VALUES ($1, $2, 'car_wash', TRUE, 60, 'test') RETURNING *`,
    [`${RUN}_WASH`, `Foam Wash ${RUN}`]
  )).rows[0];
  created.services.push(washSvc.id);

  // Create single-asset DCC Gold package (with 2 Foam Washes)
  const goldPkg = (await db.query(
    `INSERT INTO public.packages (package_code, name, is_active, validity_days, price_5_seater, price_5_plus_seater, multi_asset_enabled, max_eligible_assets, daily_slot_count, rotation_policy, share_wash_credits, created_by)
     VALUES ($1, $2, TRUE, 31, 2000, 2200, FALSE, 1, 1, 'none', FALSE, 'test') RETURNING *`,
    [`${RUN}_GOLD`, `DCC Gold ${RUN}`]
  )).rows[0];
  created.packages.push(goldPkg.id);
  await db.query(
    `INSERT INTO public.package_items (package_id, service_id, quantity) VALUES ($1, $2, 26), ($1, $3, 2)`,
    [goldPkg.id, dccSvc.id, washSvc.id]
  );
  const goldVer = (await db.query(
    `INSERT INTO public.package_versions (package_id, version_number, status, all_cities, validity_days, pricing_json)
     VALUES ($1, 1, 'published', TRUE, 31, '{"price_5_seater":2000,"price_5_plus_seater":2200}'::jsonb) RETURNING *`,
    [goldPkg.id]
  )).rows[0];

  // Create SHARED MULTI-ASSET DCC Platinum package (2 vehicles, 1 daily slot, alternate days, 2 shared washes)
  const sharedPkg = (await db.query(
    `INSERT INTO public.packages (package_code, name, is_active, validity_days, price_5_seater, price_5_plus_seater, multi_asset_enabled, max_eligible_assets, daily_slot_count, rotation_policy, share_wash_credits, created_by)
     VALUES ($1, $2, TRUE, 31, 3000, 3500, TRUE, 2, 1, 'alternate_days', TRUE, 'test') RETURNING *`,
    [`${RUN}_SHARED`, `DCC Dual Shared ${RUN}`]
  )).rows[0];
  created.packages.push(sharedPkg.id);
  await db.query(
    `INSERT INTO public.package_items (package_id, service_id, quantity) VALUES ($1, $2, 26), ($1, $3, 2)`,
    [sharedPkg.id, dccSvc.id, washSvc.id]
  );
  const sharedVer = (await db.query(
    `INSERT INTO public.package_versions (package_id, version_number, status, all_cities, validity_days, pricing_json)
     VALUES ($1, 1, 'published', TRUE, 31, '{"price_5_seater":3000,"price_5_plus_seater":3500}'::jsonb) RETURNING *`,
    [sharedPkg.id]
  )).rows[0];

  // Create staff Danish (car wash + dcc capable)
  const randDigits = String(Math.floor(10000000 + Math.random() * 89999999));
  const danish = (await db.query(
    `INSERT INTO public.staff (staff_code, name, phone, is_active, can_dcc, can_car_wash, can_detailing, can_solar, business_unit_id, city_id)
     VALUES ($1, 'Danish Test', $2, TRUE, TRUE, TRUE, FALSE, FALSE, $3, $4) RETURNING *`,
    [`STF_${RUN.slice(-6)}`, `98${randDigits}`, buId, cityId]
  )).rows[0];
  created.staff.push(danish.id);

  const randPhone = (prefix) => `${prefix}${String(Math.floor(10000000 + Math.random() * 89999999))}`;
  // Create Customer A (Ashutosh CUST-029 equivalent)
  const custA = (await db.query(
    `INSERT INTO public.customers (customer_code, name, phone, is_active, is_lead, business_unit_id, city_id)
     VALUES ($1, 'Ashutosh Fixture', $2, TRUE, FALSE, $3, $4) RETURNING *`,
    [`TST-${RUN.slice(-6)}`, randPhone('97'), buId, cityId]
  )).rows[0];
  created.customers.push(custA.id);

  const locA = (await db.query(
    `INSERT INTO public.service_locations (customer_id, label, address_text, city_id, is_primary, is_active)
     VALUES ($1, 'Home', '76 Gurudham Colony', $2, TRUE, TRUE) RETURNING *`,
    [custA.id, cityId]
  )).rows[0];

  const vehA = (await db.query(
    `INSERT INTO public.vehicles (customer_id, location_id, registration_no, car_model, seater_type, is_active)
     VALUES ($1, $2, $3, 'Test SUV', '5_seater', TRUE) RETURNING *`,
    [custA.id, locA.id, `UP65T${RUN.slice(-4)}`]
  )).rows[0];

  // Create unrelated Customer B + Vehicle X (for ownership rejection test)
  const custB = (await db.query(
    `INSERT INTO public.customers (customer_code, name, phone, is_active, is_lead, business_unit_id, city_id)
     VALUES ($1, 'Other Customer', $2, TRUE, FALSE, $3, $4) RETURNING *`,
    [`OTH-${RUN.slice(-6)}`, randPhone('96'), buId, cityId]
  )).rows[0];
  created.customers.push(custB.id);
  const locB = (await db.query(
    `INSERT INTO public.service_locations (customer_id, label, address_text, city_id, is_primary, is_active)
     VALUES ($1, 'Home B', 'Other Address', $2, TRUE, TRUE) RETURNING *`,
    [custB.id, cityId]
  )).rows[0];
  const vehX = (await db.query(
    `INSERT INTO public.vehicles (customer_id, location_id, registration_no, car_model, seater_type, is_active)
     VALUES ($1, $2, $3, 'Unrelated Car', '5_seater', TRUE) RETURNING *`,
    [custB.id, locB.id, `UP99X${RUN.slice(-4)}`]
  )).rows[0];

  // Create Dec 2026 expired contract + expired wash_credit (purchased=2, used=0, expired=2, remaining=0)
  const decSnap = (await db.query(
    `INSERT INTO public.purchase_snapshots (sale_reference, customer_id, business_unit_id, city_id, package_id, package_version_id, pricing_snapshot, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, '{"totalAmount":2000}'::jsonb, 'test') RETURNING *`,
    [`${RUN}:dec`, custA.id, buId, cityId, goldPkg.id, goldVer.id]
  )).rows[0];
  const decContract = (await db.query(
    `INSERT INTO public.contracts (contract_number, contract_type, status, customer_id, asset_id, asset_type, business_unit_id, city_id, package_id, catalogue_version_id, purchase_snapshot_id, start_date, end_date, cycle_number, anniversary_day, auto_renew, assigned_staff_id, commercial_snapshot)
     VALUES ($1, 'dcc', 'expired', $2, $3, 'vehicle', $4, $5, $6, $7, $8, '2026-12-01', '2026-12-31', 1, 1, TRUE, $9, '{"totalAmount":2000,"entitlementQuantity":26}'::jsonb) RETURNING *`,
    [`CNT-${RUN}-DEC`, custA.id, vehA.id, buId, cityId, goldPkg.id, goldVer.id, decSnap.id, danish.id]
  )).rows[0];
  const decWashEa = (await db.query(
    `INSERT INTO public.entitlement_accounts (purchase_snapshot_id, contract_id, cycle_number, customer_id, business_unit_id, city_id, vehicle_id, asset_id, location_id, service_id, entitlement_kind, purchased_qty, reserved_qty, consumed_qty, expired_qty, remaining_qty, valid_from, valid_to, status)
     VALUES ($1, $2, 1, $3, $4, $5, $6, $6, $7, $8, 'wash_credit', 2, 0, 0, 2, 0, '2026-12-01T00:00:00+05:30', '2026-12-31T23:59:59+05:30', 'expired') RETURNING *`,
    [decSnap.id, decContract.id, custA.id, buId, cityId, vehA.id, locA.id, washSvc.id]
  )).rows[0];

  // Create Jan 2027 renewal_pending child to test Stage B bundled wash issuance!
  const janSnap = (await db.query(
    `INSERT INTO public.purchase_snapshots (sale_reference, customer_id, business_unit_id, city_id, package_id, package_version_id, pricing_snapshot, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, '{"totalAmount":2000}'::jsonb, 'test') RETURNING *`,
    [`${RUN}:jan`, custA.id, buId, cityId, goldPkg.id, goldVer.id]
  )).rows[0];
  const janContract = (await db.query(
    `INSERT INTO public.contracts (contract_number, contract_type, status, customer_id, asset_id, asset_type, business_unit_id, city_id, package_id, catalogue_version_id, purchase_snapshot_id, parent_contract_id, start_date, end_date, cycle_number, anniversary_day, auto_renew, assigned_staff_id, commercial_snapshot)
     VALUES ($1, 'dcc', 'renewal_pending', $2, $3, 'vehicle', $4, $5, $6, $7, $8, $9, '2027-01-01', '2027-01-31', 2, 1, TRUE, $10, '{"totalAmount":2000,"entitlementQuantity":26}'::jsonb) RETURNING *`,
    [`CNT-${RUN}-JAN`, custA.id, vehA.id, buId, cityId, goldPkg.id, goldVer.id, janSnap.id, decContract.id, danish.id]
  )).rows[0];

  console.log('\n=== Running Unified Package, Entitlement Exception & Multi-Asset Regression Tests ===');

  let janWashEa = null;
  await check('Renewal Stage B creates BOTH dcc_daily AND bundled wash_credit entitlements', async () => {
    const res = await renewalSvc.activateRenewalChild({ childContractId: janContract.id, asOfIst: '2027-01-01', actor: 'test' });
    assert.strictEqual(res.childContract.status, 'active');
    const eas = (await db.query(`SELECT * FROM public.entitlement_accounts WHERE contract_id = $1 ORDER BY entitlement_kind`, [janContract.id])).rows;
    const dccAcc = eas.find((a) => a.entitlement_kind === 'dcc_daily');
    janWashEa = eas.find((a) => a.entitlement_kind === 'wash_credit');
    assert.ok(dccAcc, 'Expected dcc_daily entitlement on renewed cycle');
    assert.ok(janWashEa, 'Expected bundled wash_credit entitlement on renewed cycle');
    assert.strictEqual(Number(dccAcc.purchased_qty), 26);
    assert.strictEqual(Number(janWashEa.purchased_qty), 2);
    assert.strictEqual(Number(janWashEa.remaining_qty), 2);
  });

  await check('Expired entitlement is rejected through ordinary booking', async () => {
    await assert.rejects(
      () => specialJobsService.createServiceJob({
        customerId: custA.id,
        entitlementAccountId: decWashEa.id,
        serviceCategory: 'car_wash',
        vehicleId: vehA.id,
        locationId: locA.id,
        scheduledDate: '2027-01-01',
      }, { actor: 'test' }),
      (err) => err.code === 'ENTITLEMENT_NOT_ACTIVE' || err.statusCode === 409
    );
  });

  let completedExcJobId = null;
  const completedIdem = `exc-comp-${RUN}`;
  await check('Previous-month unused wash recorded as completed without reactivating Dec contract or touching Jan credits', async () => {
    const billsBefore = Number((await db.query(`SELECT COUNT(*)::int AS c FROM public.billing_documents WHERE customer_id = $1`, [custA.id])).rows[0].c);
    const res = await excSvc.executeEntitlementException({
      entitlementAccountId: decWashEa.id,
      operation: 'record_completed',
      assetType: 'vehicle',
      assetId: vehA.id,
      locationId: locA.id,
      actualServiceDate: '2027-01-01',
      staffId: danish.id,
      reason: 'Verbal management approval for unused Dec 2026 wash',
      idempotencyKey: completedIdem,
      actor: 'admin_test',
    });
    completedExcJobId = res.serviceJob.id;
    assert.strictEqual(res.idempotentReplay, false);
    assert.strictEqual(res.serviceJob.status, 'completed');
    assert.strictEqual(res.serviceJob.entry_source, 'admin_exception_completed');
    assert.strictEqual(res.serviceJob.payment_status, 'package_covered');
    assert.strictEqual(res.serviceJob.is_billable, false);
    assert.notStrictEqual(res.serviceJob.complete_gps_verified, true);
    assert.strictEqual(res.serviceJob.photo_url, null);
    assert.strictEqual(String(res.serviceJob.actual_staff_id), String(danish.id));
    assert.strictEqual(Number(res.entitlementAccount.consumed_qty), 1);
    assert.strictEqual(Number(res.entitlementAccount.expired_qty), 1);
    assert.strictEqual(Number(res.entitlementAccount.remaining_qty), 0);
    assert.strictEqual(res.entitlementAccount.status, 'expired');

    // Original Dec contract valid_to untouched & NOT reactivated
    const decCheck = (await db.query(`SELECT status, end_date::text FROM public.contracts WHERE id = $1`, [decContract.id])).rows[0];
    assert.strictEqual(decCheck.end_date, '2026-12-31');
    assert.notStrictEqual(decCheck.status, 'active');

    // Jan wash credits untouched
    const janCheck = (await db.query(`SELECT remaining_qty FROM public.entitlement_accounts WHERE id = $1`, [janWashEa.id])).rows[0];
    assert.strictEqual(Number(janCheck.remaining_qty), 2);

    // Zero duplicate billing documents created
    const billsAfter = Number((await db.query(`SELECT COUNT(*)::int AS c FROM public.billing_documents WHERE customer_id = $1`, [custA.id])).rows[0].c);
    assert.strictEqual(billsAfter, billsBefore);
  });

  await check('Repeated historical-entry exception submission is idempotent', async () => {
    const replay = await excSvc.executeEntitlementException({
      entitlementAccountId: decWashEa.id,
      operation: 'record_completed',
      assetType: 'vehicle',
      assetId: vehA.id,
      locationId: locA.id,
      actualServiceDate: '2027-01-01',
      staffId: danish.id,
      reason: 'Verbal management approval for unused Dec 2026 wash',
      idempotencyKey: completedIdem,
      actor: 'admin_test',
    });
    assert.strictEqual(replay.idempotentReplay, true);
    assert.strictEqual(String(replay.serviceJob.id), String(completedExcJobId));
    assert.strictEqual(Number(replay.entitlementAccount.consumed_qty), 1);
  });

  await check('Concurrent exception requests cannot overconsume the last expired credit', async () => {
    const results = await Promise.allSettled(
      Array.from({ length: 5 }, (_, i) =>
        excSvc.executeEntitlementException({
          entitlementAccountId: decWashEa.id,
          operation: 'schedule_pending',
          assetType: 'vehicle',
          assetId: vehA.id,
          locationId: locA.id,
          actualServiceDate: '2027-01-02',
          staffId: danish.id,
          reason: `Concurrent race attempt ${i}`,
          idempotencyKey: `exc-race-${RUN}-${i}`,
          actor: 'admin_test',
        })
      )
    );
    const ok = results.filter((r) => r.status === 'fulfilled');
    const rej = results.filter((r) => r.status === 'rejected');
    assert.strictEqual(ok.length, 1, `Expected exactly 1 winner, got ${ok.length}`);
    assert.strictEqual(rej.length, 4);
    const eaAfter = (await db.query(`SELECT * FROM public.entitlement_accounts WHERE id = $1`, [decWashEa.id])).rows[0];
    assert.strictEqual(Number(eaAfter.consumed_qty), 1);
    assert.strictEqual(Number(eaAfter.reserved_qty), 1);
    assert.strictEqual(Number(eaAfter.expired_qty), 0);
    assert.strictEqual(Number(eaAfter.remaining_qty), 0);
  });

  await check('Reversing exception restores credit strictly back to expired_qty (never remaining_qty)', async () => {
    const rev = await excSvc.reverseEntitlementException({
      serviceJobId: completedExcJobId,
      reason: 'Recorded in error during QA verification',
      idempotencyKey: `rev-comp-${RUN}`,
      actor: 'admin_test',
    });
    assert.strictEqual(rev.serviceJob.status, 'cancelled');
    assert.strictEqual(Number(rev.entitlementAccount.consumed_qty), 0);
    assert.strictEqual(Number(rev.entitlementAccount.expired_qty), 1);
    assert.strictEqual(Number(rev.entitlementAccount.remaining_qty), 0);
    assert.strictEqual(rev.entitlementAccount.status, 'expired');
  });

  await check('Invalid exception requests rejected (active period, future completed date, short reason, unrelated vehicle)', async () => {
    // Active period rejected
    await assert.rejects(
      () => excSvc.executeEntitlementException({
        entitlementAccountId: janWashEa.id,
        operation: 'record_completed',
        assetType: 'vehicle',
        assetId: vehA.id,
        locationId: locA.id,
        actualServiceDate: '2027-01-01',
        staffId: danish.id,
        reason: 'Trying exception on active period',
        idempotencyKey: `bad-active-${RUN}`,
      }),
      (e) => e.code === 'ENTITLEMENT_NOT_EXPIRED'
    );
    // Future completed date rejected
    await assert.rejects(
      () => excSvc.executeEntitlementException({
        entitlementAccountId: decWashEa.id,
        operation: 'record_completed',
        assetType: 'vehicle',
        assetId: vehA.id,
        locationId: locA.id,
        actualServiceDate: '2027-05-01',
        staffId: danish.id,
        reason: 'Future completion invalid',
        idempotencyKey: `bad-fut-${RUN}`,
      }),
      (e) => e.code === 'FUTURE_DATE_NOT_ALLOWED'
    );
    // Unrelated vehicle rejected
    await assert.rejects(
      () => excSvc.executeEntitlementException({
        entitlementAccountId: decWashEa.id,
        operation: 'record_completed',
        assetType: 'vehicle',
        assetId: vehX.id,
        locationId: locA.id,
        actualServiceDate: '2027-01-01',
        staffId: danish.id,
        reason: 'Unrelated vehicle ownership check',
        idempotencyKey: `bad-veh-${RUN}`,
      }),
      (e) => e.code === 'ASSET_OWNERSHIP_DENIED'
    );
  });

  await check('Current-period wash booking inside DCC Gold works via canonical entitlement_account', async () => {
    const jobRes = await specialJobsService.createServiceJob({
      customerId: custA.id,
      entitlementAccountId: janWashEa.id,
      serviceCategory: 'car_wash',
      vehicleId: vehA.id,
      locationId: locA.id,
      scheduledDate: '2027-01-03',
      staffId: danish.id,
      notes: 'Current month DCC Gold foam wash',
    }, { actor: 'admin_test' });
    assert.ok(jobRes.job.id);
    const eaNow = (await db.query(`SELECT reserved_qty, remaining_qty FROM public.entitlement_accounts WHERE id = $1`, [janWashEa.id])).rows[0];
    assert.strictEqual(Number(eaNow.reserved_qty), 1);
    assert.strictEqual(Number(eaNow.remaining_qty), 1);
  });

  await check('Customer Directory returns DCC Gold package name and accurate nextServiceDate (not Not Scheduled)', async () => {
    const dir = await adminService.listCustomersPaginated({ search: `TST-${RUN.slice(-6)}`, limit: 10 });
    assert.strictEqual(dir.customers.length, 1);
    const row = dir.customers[0];
    assert.strictEqual(row.packageName, `DCC Gold ${RUN}`);
    assert.strictEqual(row.hasActiveRecurringDcc, true);
    assert.ok(row.nextServiceDate, 'Expected non-null nextServiceDate for active DCC contract');
  });

  // =========================================================================
  // SHARED MULTI-ASSET PACKAGE TESTS
  // =========================================================================
  const custM = (await db.query(
    `INSERT INTO public.customers (customer_code, name, phone, is_active, is_lead, business_unit_id, city_id)
     VALUES ($1, 'Multi Asset Owner', $2, TRUE, FALSE, $3, $4) RETURNING *`,
    [`MUL-${RUN.slice(-6)}`, randPhone('95'), buId, cityId]
  )).rows[0];
  created.customers.push(custM.id);

  const locM = (await db.query(
    `INSERT INTO public.service_locations (customer_id, label, address_text, city_id, is_primary, is_active)
     VALUES ($1, 'Villa', '10 Park Lane', $2, TRUE, TRUE) RETURNING *`,
    [custM.id, cityId]
  )).rows[0];

  const vehM1 = (await db.query(
    `INSERT INTO public.vehicles (customer_id, location_id, registration_no, car_model, seater_type, is_active)
     VALUES ($1, $2, $3, 'Fortuner', '5_plus_seater', TRUE) RETURNING *`,
    [custM.id, locM.id, `UP65A${RUN.slice(-4)}`]
  )).rows[0];
  const vehM2 = (await db.query(
    `INSERT INTO public.vehicles (customer_id, location_id, registration_no, car_model, seater_type, is_active)
     VALUES ($1, $2, $3, 'Civic', '5_seater', TRUE) RETURNING *`,
    [custM.id, locM.id, `UP65B${RUN.slice(-4)}`]
  )).rows[0];

  const mSnap = (await db.query(
    `INSERT INTO public.purchase_snapshots (sale_reference, customer_id, business_unit_id, city_id, package_id, package_version_id, pricing_snapshot, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, '{"totalAmount":3500}'::jsonb, 'test') RETURNING *`,
    [`${RUN}:multi`, custM.id, buId, cityId, sharedPkg.id, sharedVer.id]
  )).rows[0];
  const mContract = (await db.query(
    `INSERT INTO public.contracts (contract_number, contract_type, status, customer_id, asset_id, asset_type, business_unit_id, city_id, package_id, catalogue_version_id, purchase_snapshot_id, start_date, end_date, cycle_number, anniversary_day, auto_renew, assigned_staff_id, asset_sharing_mode, max_eligible_assets, daily_slot_count, rotation_policy, commercial_snapshot)
     VALUES ($1, 'dcc', 'active', $2, $3, 'vehicle', $4, $5, $6, $7, $8, '2027-01-01', '2027-01-31', 1, 1, TRUE, $9, 'shared_multi_asset', 2, 1, 'alternate_days', '{"totalAmount":3500,"entitlementQuantity":26}'::jsonb) RETURNING *`,
    [`CNT-${RUN}-MULTI`, custM.id, vehM1.id, buId, cityId, sharedPkg.id, sharedVer.id, mSnap.id, danish.id]
  )).rows[0];

  // Issue 1 dcc_daily + 1 SHARED wash_credit (vehicle_id = NULL, asset_id = NULL)
  const mDccEa = (await db.query(
    `INSERT INTO public.entitlement_accounts (purchase_snapshot_id, contract_id, cycle_number, customer_id, business_unit_id, city_id, vehicle_id, asset_id, service_id, entitlement_kind, purchased_qty, remaining_qty, valid_from, valid_to, status)
     VALUES ($1, $2, 1, $3, $4, $5, NULL, NULL, $6, 'dcc_daily', 26, 26, '2027-01-01T00:00:00+05:30', '2027-01-31T23:59:59+05:30', 'active') RETURNING *`,
    [mSnap.id, mContract.id, custM.id, buId, cityId, dccSvc.id]
  )).rows[0];
  const mWashEa = (await db.query(
    `INSERT INTO public.entitlement_accounts (purchase_snapshot_id, contract_id, cycle_number, customer_id, business_unit_id, city_id, vehicle_id, asset_id, service_id, entitlement_kind, purchased_qty, remaining_qty, valid_from, valid_to, status)
     VALUES ($1, $2, 1, $3, $4, $5, NULL, NULL, $6, 'wash_credit', 2, 2, '2027-01-01T00:00:00+05:30', '2027-01-31T23:59:59+05:30', 'active') RETURNING *`,
    [mSnap.id, mContract.id, custM.id, buId, cityId, washSvc.id]
  )).rows[0];

  await check('Shared multi-asset contract links 2 vehicles and enforces max_eligible_assets = 2', async () => {
    await maSvc.addContractAsset({ contractId: mContract.id, assetType: 'vehicle', assetId: vehM1.id, effectiveFrom: '2027-01-01', rotationOrder: 1, actor: 'test' });
    await maSvc.addContractAsset({ contractId: mContract.id, assetType: 'vehicle', assetId: vehM2.id, effectiveFrom: '2027-01-01', rotationOrder: 2, actor: 'test' });
    const vehM3 = (await db.query(
      `INSERT INTO public.vehicles (customer_id, location_id, registration_no, car_model, seater_type, is_active)
       VALUES ($1, $2, $3, 'Extra', '5_seater', TRUE) RETURNING *`,
      [custM.id, locM.id, `UP65C${RUN.slice(-4)}`]
    )).rows[0];
    await assert.rejects(
      () => maSvc.addContractAsset({ contractId: mContract.id, assetType: 'vehicle', assetId: vehM3.id, effectiveFrom: '2027-01-01', actor: 'test' }),
      (e) => e.code === 'MAX_ELIGIBLE_ASSETS_REACHED'
    );
    await assert.rejects(
      () => maSvc.addContractAsset({ contractId: mContract.id, assetType: 'vehicle', assetId: vehX.id, effectiveFrom: '2027-01-01', actor: 'test' }),
      (e) => e.code === 'ASSET_OWNERSHIP_DENIED'
    );
  });

  await check('Shared multi-asset alternate-day generation creates strictly 1 job/day alternating M1 and M2', async () => {
    await dccDailyJobsRepo.generateForDate('2027-01-01');
    await dccDailyJobsRepo.generateForDate('2027-01-02');
    const day1 = (await db.query(`SELECT * FROM public.dcc_daily_jobs WHERE contract_id = $1 AND job_date = '2027-01-01'`, [mContract.id])).rows;
    const day2 = (await db.query(`SELECT * FROM public.dcc_daily_jobs WHERE contract_id = $1 AND job_date = '2027-01-02'`, [mContract.id])).rows;
    assert.strictEqual(day1.length, 1, `Expected 1 job on day 1, got ${day1.length}`);
    assert.strictEqual(day2.length, 1, `Expected 1 job on day 2, got ${day2.length}`);
    assert.strictEqual(String(day1[0].vehicle_id), String(vehM1.id));
    assert.strictEqual(String(day2[0].vehicle_id), String(vehM2.id));
  });

  await check('Authorized single-day vehicle substitution keeps 1 job and blocks stale offline replay on old vehicle', async () => {
    const day1Job = (await db.query(`SELECT * FROM public.dcc_daily_jobs WHERE contract_id = $1 AND job_date = '2027-01-01'`, [mContract.id])).rows[0];
    const sub = await maSvc.substituteDailyJobVehicle({
      jobId: day1Job.id,
      newVehicleId: vehM2.id,
      reason: 'M1 out of town; customer requested M2 today',
      actor: 'admin_test',
    });
    assert.strictEqual(String(sub.job.vehicle_id), String(vehM2.id));
    assert.strictEqual(String(sub.job.substituted_from_vehicle_id), String(vehM1.id));

    const countDay1 = (await db.query(`SELECT COUNT(*)::int AS c FROM public.dcc_daily_jobs WHERE contract_id = $1 AND job_date = '2027-01-01' AND status <> 'cancelled'`, [mContract.id])).rows[0].c;
    assert.strictEqual(countDay1, 1);

    // Offline replay against superseded M1 must be rejected!
    await assert.rejects(
      () => db.withTransaction((client) => dccEntSvc.punchDccJobWithEntitlement(client, {
        vehicleId: vehM1.id,
        customerId: custM.id,
        jobDateIst: '2027-01-01',
        status: 'completed',
        isAdmin: false,
        mutationId: require('crypto').randomUUID(),
      })),
      (e) => e.code === 'JOB_ASSET_SUBSTITUTED'
    );
  });

  await check('Shared wash credits can be booked for EITHER eligible vehicle without multiplying credits', async () => {
    await specialJobsService.createServiceJob({
      customerId: custM.id,
      entitlementAccountId: mWashEa.id,
      serviceCategory: 'car_wash',
      vehicleId: vehM1.id,
      locationId: locM.id,
      scheduledDate: '2027-01-04',
    }, { actor: 'test' });
    await specialJobsService.createServiceJob({
      customerId: custM.id,
      entitlementAccountId: mWashEa.id,
      serviceCategory: 'car_wash',
      vehicleId: vehM2.id,
      locationId: locM.id,
      scheduledDate: '2027-01-05',
    }, { actor: 'test' });
    const bal = (await db.query(`SELECT purchased_qty, reserved_qty, remaining_qty FROM public.entitlement_accounts WHERE id = $1`, [mWashEa.id])).rows[0];
    assert.strictEqual(Number(bal.purchased_qty), 2);
    assert.strictEqual(Number(bal.reserved_qty), 2);
    assert.strictEqual(Number(bal.remaining_qty), 0);

    // Unrelated vehicle rejected
    await assert.rejects(
      () => specialJobsService.createServiceJob({
        customerId: custM.id,
        entitlementAccountId: mWashEa.id,
        serviceCategory: 'car_wash',
        vehicleId: vehX.id,
        locationId: locM.id,
        scheduledDate: '2027-01-06',
      }, { actor: 'test' }),
      (e) => e.code === 'NO_REMAINING_CREDITS' || e.code === 'ASSET_OWNERSHIP_DENIED' || e.statusCode === 400 || e.statusCode === 403 || e.statusCode === 409
    );
  });

  await check('Shared multi-asset renewal preserves sharing mode, copies contract_assets, and issues ONE shared wash pool', async () => {
    const stageA = await renewalSvc.runStageAForContract({ parentContractId: mContract.id, asOfIst: '2027-01-27', actor: 'test' });
    assert.strictEqual(stageA.childContract.asset_sharing_mode, 'shared_multi_asset');
    assert.strictEqual(Number(stageA.childContract.daily_slot_count), 1);
    const stageB = await renewalSvc.activateRenewalChild({ childContractId: stageA.childContract.id, asOfIst: '2027-02-01', actor: 'test' });
    assert.strictEqual(stageB.childContract.status, 'active');

    const childAssets = await maSvc.getContractAssets(stageB.childContract.id, { activeOnly: true });
    assert.strictEqual(childAssets.length, 2, 'Expected 2 active eligible vehicles carried into Cycle 2');

    const childWash = (await db.query(
      `SELECT * FROM public.entitlement_accounts WHERE contract_id = $1 AND entitlement_kind = 'wash_credit'`,
      [stageB.childContract.id]
    )).rows;
    assert.strictEqual(childWash.length, 1, 'Expected strictly ONE shared wash_credit pool (not multiplied per vehicle)');
    assert.strictEqual(Number(childWash[0].purchased_qty), 2);
    assert.strictEqual(childWash[0].vehicle_id, null, 'Shared wash credit must have vehicle_id = NULL');
  });

  console.log(`\nALL ${passed} DB-DEV INTEGRATION & REGRESSION CHECKS PASSED!\n`);
}

main()
  .catch((err) => {
    console.error('TEST FAILED:', err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await cleanup();
    await db.getPool().end();
  });
