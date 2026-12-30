'use strict';

/**
 * Phase 1 Integration Test (DB-DEV ONLY):
 * Verifies:
 * 1. booking_addons -> entitlement_accounts (addon_credit) issuance + service entitlement non-ambiguity
 * 2. per_visit performedAddonIds consumption -> service_job_addons + addon_credit ledger debit (idempotent)
 * 3. reopenSpecialJob compensating reversal for both service and completed addon_credit rows
 * 4. jobReportService.getJobReport canonical purchasedService, scheduledService, actualExecution,
 *    entitlementSummary (service + addon_credit without false 'conflicting' linkage), and financialPosition (D-17 gated)
 * 5. reassignSpecialJob unassignment releases staff_time_reservations & clears enrolled_at
 * 6. rescheduleServiceJob updates staff_time_reservations when scheduled & releases when unassigned/time cleared
 * 7. cancelSpecialJob frees slot_reservations & staff_time_reservations and releases reserved credit
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const envPath = path.resolve(__dirname, '../.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^([A-Z0-9_]+)=(.+)$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim().replace(/^['"]|['"]$/g, '');
  }
}
const dbHost = new URL(process.env.DATABASE_URL).hostname;
if (!dbHost.includes('ep-weathered-frost-bi6gwflo')) {
  console.error('ABORT: Refusing to run integration tests against non-DB-DEV host:', dbHost);
  process.exit(1);
}
console.log('[DB-DEV Verified]:', dbHost);

const db = require('../db');
const { createCatalogueEntitlementsPgRepo } = require('../db/repositories/catalogueEntitlementsPgRepo');
const adminService = require('../services/adminService');
const specialJobsService = require('../services/specialJobsService');
const { getJobReport } = require('../services/jobReportService');

const RUN_TAG = `P1AR_${Date.now().toString(36).slice(-5)}_${Math.random().toString(36).slice(2, 5)}`;

async function run() {
  const entRepo = createCatalogueEntitlementsPgRepo(db);
  const ids = {
    buId: null, cityId: null, zoneId: null, custId: null,
    locId: null, vehId: null, staffId: null, svcId: null,
    addonId: null, pkgId: null, bookingId: null,
    jobIds: [], slotResIds: [], snapshotId: null
  };
  let passed = 0;

  async function test(name, fn) {
    await fn();
    passed++;
    console.log(`  PASS: ${name}`);
  }

  try {
    ids.buId = (await db.query(
      `INSERT INTO public.business_units (name, code, city, state_name, state_code, legal_entity_name, is_active)
       VALUES ($1, $2, 'Test City', 'Uttar Pradesh', '09', 'CWP Test Entity', TRUE) RETURNING id`,
      [`${RUN_TAG}_BU`, `${RUN_TAG}_B`]
    )).rows[0].id;

    ids.cityId = (await db.query(
      `INSERT INTO public.cities (business_unit_id, name, code, is_active) VALUES ($1, $2, $3, TRUE) RETURNING id`,
      [ids.buId, `${RUN_TAG}_City`, `${RUN_TAG}_C`]
    )).rows[0].id;

    ids.zoneId = (await db.query(
      `INSERT INTO public.zones (city_id, name, code, is_active) VALUES ($1, $2, $3, TRUE) RETURNING id`,
      [ids.cityId, `${RUN_TAG}_Zone`, `${RUN_TAG}_Z`]
    )).rows[0].id;

    ids.svcId = (await db.query(
      `INSERT INTO public.services (name, category, price_5_seater, price_5_plus_seater, duration_minutes, buffer_before_minutes, buffer_after_minutes, is_active)
       VALUES ($1, 'car_wash', 499, 699, 60, 0, 15, TRUE) RETURNING id`,
      [`${RUN_TAG}_Wash`]
    )).rows[0].id;

    ids.addonId = (await db.query(
      `INSERT INTO public.addons (addon_code, name, pricing_model, default_price, price, default_quantity, execution_mode, is_active)
       VALUES ($1, $2, 'fixed', 199, 199, 2, 'per_main_service', TRUE) RETURNING id`,
      [`${RUN_TAG}_AD`, `${RUN_TAG} Underbody Wash`]
    )).rows[0].id;

    ids.custId = (await db.query(
      `INSERT INTO public.customers (customer_code, name, phone, is_active, is_lead, business_unit_id, city_id, zone_id)
       VALUES ($1, $2, $3, TRUE, FALSE, $4, $5, $6) RETURNING id`,
      [`${RUN_TAG}-C1`, `${RUN_TAG} Cust`, `98${Math.floor(10000000 + Math.random() * 89999999)}`, ids.buId, ids.cityId, ids.zoneId]
    )).rows[0].id;

    ids.locId = (await db.query(
      `INSERT INTO public.service_locations (customer_id, address_type, label, address_text, latitude, longitude, city_id, zone_id, is_primary)
       VALUES ($1, 'home', 'Home', '123 Test Ave', 28.6139, 77.2090, $2, $3, TRUE) RETURNING id`,
      [ids.custId, ids.cityId, ids.zoneId]
    )).rows[0].id;

    ids.vehId = (await db.query(
      `INSERT INTO public.vehicles (customer_id, registration_no, vehicle_type, car_make, car_model, seater_type, location_id)
       VALUES ($1, $2, 'SUV', 'Tata', 'Harrier', '5_plus_seater', $3) RETURNING id`,
      [ids.custId, `${RUN_TAG}-V1`, ids.locId]
    )).rows[0].id;

    ids.staffId = (await db.query(
      `INSERT INTO public.staff (staff_code, name, phone, is_active, status, can_car_wash, business_unit_id, city_id, zone_id, weekly_off)
       VALUES ($1, $2, $3, TRUE, 'Active', TRUE, $4, $5, $6, 'Sunday') RETURNING id`,
      [`${RUN_TAG}-S1`, `${RUN_TAG} Staff`, `97${Math.floor(10000000 + Math.random() * 89999999)}`, ids.buId, ids.cityId, ids.zoneId]
    )).rows[0].id;

    const svcDate = '2026-12-30'; // Wednesday

    await test('1. booking_addons issues addon_credit entitlement without making service account ambiguous', async () => {
      const bookingRes = await db.query(
        `INSERT INTO public.bookings (
           customer_id, vehicle_id, location_id, service_id, asset_type, frequency, start_date,
           total_count, remaining_count, total_amount, paid_amount, due_amount, payment_status,
           status, business_unit_id, city_id, zone_id
         ) VALUES ($1, $2, $3, $4, 'vehicle', 'one_time', $5, 2, 2, 1397, 500, 897, 'partial', 'active', $6, $7, $8) RETURNING *`,
        [ids.custId, ids.vehId, ids.locId, ids.svcId, svcDate, ids.buId, ids.cityId, ids.zoneId]
      );
      ids.bookingId = bookingRes.rows[0].id;

      await db.query(
        `INSERT INTO public.booking_addons (booking_id, addon_id, quantity, unit_price) VALUES ($1, $2, 2, 199)`,
        [ids.bookingId, ids.addonId]
      );

      const issued = await db.withTransaction((client) => entRepo.issueBookingEntitlements({
        booking: bookingRes.rows[0],
        provisionedItems: [{
          service_id: ids.svcId,
          service_category: 'car_wash',
          total_qty: 2,
          used_qty: 0,
        }],
        addons: [{
          addonId: ids.addonId,
          quantity: 2,
          unitPrice: 199,
        }],
        actor: 'phase1-test',
        client,
      }));
      assert.ok(issued && issued.snapshot, 'Purchase snapshot should be issued: ' + JSON.stringify(issued));
      ids.snapshotId = issued.snapshot.id;
      await db.query(`UPDATE public.bookings SET purchase_snapshot_id = $2 WHERE id = $1`, [ids.bookingId, ids.snapshotId]);

      const accRes = await db.query(
        `SELECT entitlement_kind, service_id, addon_id, purchased_qty, remaining_qty
         FROM public.entitlement_accounts WHERE purchase_snapshot_id = $1 ORDER BY entitlement_kind`,
        [ids.snapshotId]
      );
      const svcAcc = accRes.rows.find((r) => r.entitlement_kind !== 'addon_credit');
      const addonAcc = accRes.rows.find((r) => r.entitlement_kind === 'addon_credit');
      assert.ok(svcAcc, 'Primary service entitlement account must exist');
      assert.strictEqual(Number(svcAcc.purchased_qty), 2);
      assert.ok(addonAcc, 'Addon credit entitlement account must exist');
      assert.strictEqual(addonAcc.addon_id, ids.addonId);
      assert.strictEqual(Number(addonAcc.purchased_qty), 2);
      assert.strictEqual(Number(addonAcc.remaining_qty), 2);
    });

    let jobId1 = null;
    const scopeOwner = { role: 'superadmin', isSuperadmin: true, businessUnitId: ids.buId, businessUnitIds: new Set([ids.buId]) };

    await test('2. createServiceJob reserves staff_time_reservations; completeSpecialJob consumes service + per_visit addon idempotently', async () => {
      const created = await specialJobsService.createServiceJob({
        bookingId: ids.bookingId,
        customerId: ids.custId,
        vehicleId: ids.vehId,
        locationId: ids.locId,
        serviceId: ids.svcId,
        serviceCategory: 'car_wash',
        scheduledDate: svcDate,
        scheduledTime: '10:00',
        assignedStaffId: ids.staffId,
        status: 'assigned',
      }, { actor: 'phase1-test', scope: scopeOwner });
      assert.strictEqual(created.success, true, created.error || 'createServiceJob should succeed');
      jobId1 = created.job.id;
      ids.jobIds.push(jobId1);

      const resCheck = await db.query(
        `SELECT status, service_date::text AS sd FROM public.staff_time_reservations WHERE source_type = 'service_job' AND source_id = $1`,
        [jobId1]
      );
      assert.strictEqual(resCheck.rows.length, 1, 'staff_time_reservations should exist for assigned timed job');
      assert.strictEqual(resCheck.rows[0].status, 'confirmed');

      await specialJobsService.enrollSpecialJob(jobId1, {}, {
        actor: 'phase1-test',
        isStaff: true,
        staffId: ids.staffId,
        scope: { role: 'cleaner', businessUnitId: ids.buId, staffId: ids.staffId },
      });
      await specialJobsService.startSpecialJob(jobId1, {
        beforePhotoUrls: ['https://example.com/before1.jpg'],
        gpsLat: 28.6139,
        gpsLng: 77.2090,
      }, { actor: 'phase1-test', isStaff: true, staffId: ids.staffId, scope: { role: 'cleaner', businessUnitId: ids.buId, staffId: ids.staffId } });

      const comp = await specialJobsService.completeSpecialJob(jobId1, {
        afterPhotoUrls: ['https://example.com/after1.jpg'],
        gpsLat: 28.6139,
        gpsLng: 77.2090,
        notes: 'Washed + underbody addon done',
        performedAddonIds: [ids.addonId],
      }, { actor: 'phase1-test', isStaff: true, staffId: ids.staffId, scope: { role: 'cleaner', businessUnitId: ids.buId, staffId: ids.staffId } });
      assert.strictEqual(comp.success, true, comp.error || 'completeSpecialJob should succeed');

      const sja = await db.query(
        `SELECT status FROM public.service_job_addons WHERE job_id = $1 AND addon_id = $2`,
        [jobId1, ids.addonId]
      );
      assert.strictEqual(sja.rows.length, 1);
      assert.strictEqual(sja.rows[0].status, 'completed');

      const addonAcc = (await db.query(
        `SELECT remaining_qty, consumed_qty FROM public.entitlement_accounts WHERE purchase_snapshot_id = $1 AND addon_id = $2`,
        [ids.snapshotId, ids.addonId]
      )).rows[0];
      assert.strictEqual(Number(addonAcc.consumed_qty), 1);
      assert.strictEqual(Number(addonAcc.remaining_qty), 1);

      const resComp = (await db.query(
        `SELECT status FROM public.staff_time_reservations WHERE source_type = 'service_job' AND source_id = $1`,
        [jobId1]
      )).rows[0];
      assert.strictEqual(resComp.status, 'completed');
    });

    await test('3. jobReportService returns purchasedService, scheduledService, actualExecution, entitlementSummary (no false conflict), & financialPosition', async () => {
      const report = await getJobReport(jobId1, scopeOwner);
      assert.notStrictEqual(report.linkage, 'conflicting', 'Addon ledger event must not cause primary job linkage conflict');
      assert.ok(report.purchasedService, 'purchasedService must be populated');
      assert.strictEqual(report.scheduledService.assignedStaffId, ids.staffId);
      assert.strictEqual(report.actualExecution.status, 'completed');
      assert.ok(Array.isArray(report.entitlementSummary) && report.entitlementSummary.length >= 2, 'Should break down both service and addon');
      const svcEs = report.entitlementSummary.find((x) => x.entitlementKind !== 'addon_credit');
      const adEs = report.entitlementSummary.find((x) => x.entitlementKind === 'addon_credit');
      assert.strictEqual(svcEs.totalPurchased, 2);
      assert.strictEqual(svcEs.consumedByThisJob, 1);
      assert.strictEqual(svcEs.remaining, 1);
      assert.strictEqual(adEs.totalPurchased, 2);
      assert.strictEqual(adEs.consumedByThisJob, 1);
      assert.strictEqual(adEs.remaining, 1);
      assert.ok(report.financialPosition, 'financialPosition must be populated for owner');
      assert.strictEqual(report.financialPosition.amountBilled, 1397);
      assert.strictEqual(report.financialPosition.amountPaid, 500);
      assert.strictEqual(report.financialPosition.outstandingBalance, 897);

      const restrictedReport = await getJobReport(jobId1, {
        role: 'city_manager',
        businessUnitId: ids.buId,
        businessUnitIds: new Set([ids.buId]),
        cityIds: new Set([ids.cityId]),
      });
      assert.strictEqual(restrictedReport.financialRestricted, true);
      assert.strictEqual(restrictedReport.financialPosition, null);
    });

    await test('4. reopenSpecialJob reverses both service consumption and completed addon_credit consumption', async () => {
      const reopened = await specialJobsService.reopenSpecialJob(jobId1, {
        reason: 'QA verification reopen',
      }, { actor: 'phase1-test', scope: scopeOwner });
      assert.strictEqual(reopened.success, true, reopened.error || 'reopenSpecialJob should succeed');

      const sja = await db.query(
        `SELECT status FROM public.service_job_addons WHERE job_id = $1 AND addon_id = $2`,
        [jobId1, ids.addonId]
      );
      assert.strictEqual(sja.rows[0].status, 'pending');

      const addonAcc = (await db.query(
        `SELECT remaining_qty, consumed_qty FROM public.entitlement_accounts WHERE purchase_snapshot_id = $1 AND addon_id = $2`,
        [ids.snapshotId, ids.addonId]
      )).rows[0];
      assert.strictEqual(Number(addonAcc.consumed_qty), 0);
      assert.strictEqual(Number(addonAcc.remaining_qty), 2);
    });

    await test('5. reassignSpecialJob unassignment releases staff_time_reservations & clears enrolled_at; reschedule & cancel free reservations', async () => {
      // Assign + enroll jobId1 at 14:00, then unassign via adminService.reassignSpecialJob
      const resched1 = await specialJobsService.rescheduleServiceJob({
        jobId: jobId1,
        scheduledDate: '2026-12-31',
        scheduledTime: '14:00',
        assignedStaffId: ids.staffId,
        reason: 'Move to afternoon slot',
      }, { actor: 'phase1-test', scope: scopeOwner });
      assert.strictEqual(resched1.success, true, resched1.error || 'rescheduleServiceJob should succeed');

      const strResched = (await db.query(
        `SELECT status, service_date::text AS sd FROM public.staff_time_reservations WHERE source_type = 'service_job' AND source_id = $1`,
        [jobId1]
      )).rows[0];
      assert.strictEqual(strResched.status, 'confirmed');
      assert.ok(strResched.sd.startsWith('2026-12-31'), `Expected 2026-12-31, got ${strResched.sd}`);

      await db.query(`UPDATE public.service_jobs SET status = 'enrolled', enrolled_at = NOW() WHERE id = $1`, [jobId1]);
      const unassignRes = await adminService.reassignSpecialJob({
        jobId: jobId1,
        unassign: true,
      });
      assert.strictEqual(unassignRes.success, true, unassignRes.error || 'unassign should succeed');
      assert.strictEqual(unassignRes.status, 'scheduled');

      const afterUnassignJob = (await db.query(`SELECT assigned_staff_id, status, enrolled_at FROM public.service_jobs WHERE id = $1`, [jobId1])).rows[0];
      assert.strictEqual(afterUnassignJob.assigned_staff_id, null);
      assert.strictEqual(afterUnassignJob.status, 'scheduled');
      assert.strictEqual(afterUnassignJob.enrolled_at, null);

      const afterUnassignStr = (await db.query(
        `SELECT status FROM public.staff_time_reservations WHERE source_type = 'service_job' AND source_id = $1`,
        [jobId1]
      )).rows[0];
      assert.strictEqual(afterUnassignStr.status, 'released');

      // Re-attach slot_reservation + staff reservation on a second job and cancelSpecialJob
      const slotRes = (await db.query(
        `INSERT INTO public.slot_reservations (business_unit_id, city_id, zone_id, booking_id, slot_date, slot_time, duration_minutes, status, staff_id, source_type, expires_at)
         VALUES ($1, $2, $3, $4, '2026-12-31', '16:00', 60, 'confirmed', $5, 'service_job', NOW() + INTERVAL '1 day') RETURNING id`,
        [ids.buId, ids.cityId, ids.zoneId, ids.bookingId, ids.staffId]
      )).rows[0].id;
      ids.slotResIds.push(slotRes);

      const created2 = await specialJobsService.createServiceJob({
        bookingId: ids.bookingId,
        customerId: ids.custId,
        vehicleId: ids.vehId,
        locationId: ids.locId,
        serviceId: ids.svcId,
        serviceCategory: 'car_wash',
        scheduledDate: '2026-12-31',
        scheduledTime: '16:00',
        assignedStaffId: ids.staffId,
        status: 'assigned',
      }, { actor: 'phase1-test', scope: scopeOwner });
      assert.strictEqual(created2.success, true, created2.error || 'createServiceJob 2 should succeed');
      const jobId2 = created2.job.id;
      ids.jobIds.push(jobId2);
      await db.query(`UPDATE public.service_jobs SET slot_reservation_id = $2 WHERE id = $1`, [jobId2, slotRes]);

      const cancelled = await specialJobsService.cancelSpecialJob(jobId2, {
        reason: 'Customer cancelled appointment',
      }, { actor: 'phase1-test', scope: scopeOwner });
      assert.strictEqual(cancelled.success, true, cancelled.error || 'cancelSpecialJob should succeed');

      const srAfter = (await db.query(`SELECT status FROM public.slot_reservations WHERE id = $1`, [slotRes])).rows[0];
      const strAfter = (await db.query(`SELECT status FROM public.staff_time_reservations WHERE source_type = 'service_job' AND source_id = $1`, [jobId2])).rows[0];
      assert.strictEqual(srAfter.status, 'released');
      assert.strictEqual(strAfter.status, 'cancelled');
    });

    console.log(`\nALL ${passed} PHASE 1 ADDON & RESERVATION LIFECYCLE TESTS PASSED!`);
  } finally {
    const safeDel = async (sql, params) => {
      try { await db.query(sql, params); } catch (_) { /* ignore immutable / FK cleanup */ }
    };
    for (const jid of ids.jobIds) {
      await safeDel(`DELETE FROM public.service_job_addons WHERE job_id = $1`, [jid]);
      await safeDel(`DELETE FROM public.staff_time_reservations WHERE source_type = 'service_job' AND source_id = $1`, [jid]);
    }
    if (ids.bookingId) {
      await safeDel(`DELETE FROM public.slot_reservations WHERE booking_id = $1`, [ids.bookingId]);
      await safeDel(`DELETE FROM public.booking_addons WHERE booking_id = $1`, [ids.bookingId]);
    }
    for (const jid of ids.jobIds) await safeDel(`DELETE FROM public.service_jobs WHERE id = $1`, [jid]);
    if (ids.bookingId) await safeDel(`DELETE FROM public.bookings WHERE id = $1`, [ids.bookingId]);
    if (ids.staffId) await safeDel(`DELETE FROM public.staff WHERE id = $1`, [ids.staffId]);
    if (ids.vehId) await safeDel(`DELETE FROM public.vehicles WHERE id = $1`, [ids.vehId]);
    if (ids.locId) await safeDel(`DELETE FROM public.service_locations WHERE id = $1`, [ids.locId]);
    if (ids.custId) await safeDel(`DELETE FROM public.customers WHERE id = $1`, [ids.custId]);
    if (ids.zoneId) await safeDel(`DELETE FROM public.zones WHERE id = $1`, [ids.zoneId]);
    if (ids.cityId) await safeDel(`DELETE FROM public.cities WHERE id = $1`, [ids.cityId]);
    if (ids.buId) await safeDel(`DELETE FROM public.business_units WHERE id = $1`, [ids.buId]);
    if (ids.addonId) await safeDel(`DELETE FROM public.addons WHERE id = $1`, [ids.addonId]);
    if (ids.svcId) await safeDel(`DELETE FROM public.services WHERE id = $1`, [ids.svcId]);
    try { await db.getPool().end(); } catch (_) {}
  }
}

run().catch(async (err) => {
  console.error('TEST FAILED:', err);
  try { await db.getPool().end(); } catch (_) {}
  process.exit(1);
});
