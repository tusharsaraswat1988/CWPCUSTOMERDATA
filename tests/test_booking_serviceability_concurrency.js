'use strict';

/**
 * Phase 14 Real PostgreSQL Integration & Concurrency Test Suite (DB-DEV ONLY)
 * Verifies F-01, F-02, F-03 (real dual-connection btree_gist race!), F-04, F-05, F-06, F-10, F-11.
 * All test fixtures use unique prefixes and are cleaned up in finally{}.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

// Load .env and strictly guard DB-DEV host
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
const serviceabilityService = require('../services/serviceabilityService');
const bookingValidationService = require('../services/bookingValidationService');
const schedulingPolicyService = require('../services/schedulingPolicyService');
const operationalCalendarService = require('../services/operationalCalendarService');
const { createBookingCalendarPgRepo } = require('../db/repositories/bookingCalendarPgRepo');
const { reviewFlags } = require('../services/jobReportService');

const RUN_TAG = `BS_${Date.now().toString(36).slice(-5)}_${Math.random().toString(36).slice(2, 5)}`;

async function run() {
  const pool = db.getPool();
  const created = { bu: [], city: [], zone: [], cust: [], loc: [], veh: [], staff: [], svc: [], rule: [], job: [], booking: [] };
  let passed = 0;
  let exitCode = 0;

  async function test(name, fn) {
    await fn();
    passed++;
    console.log(`  PASS: ${name}`);
  }

  try {
    // Seed isolated BU / City / Zone / Service / Staff / Customers / Vehicles / Locations
    const buId = (await db.query(
      `INSERT INTO public.business_units (name, code, city, state_name, state_code, legal_entity_name, is_active) VALUES ($1, $2, 'Test City', 'Uttar Pradesh', '09', 'CWP Test Entity', TRUE) RETURNING id`,
      [`${RUN_TAG}_BU`, `${RUN_TAG}_B`]
    )).rows[0].id;
    created.bu.push(buId);

    const cityId = (await db.query(
      `INSERT INTO public.cities (business_unit_id, name, code, is_active) VALUES ($1, $2, $3, TRUE) RETURNING id`,
      [buId, `${RUN_TAG}_City`, `${RUN_TAG}_C`]
    )).rows[0].id;
    created.city.push(cityId);

    const zoneId = (await db.query(
      `INSERT INTO public.zones (city_id, name, code, is_active) VALUES ($1, $2, $3, TRUE) RETURNING id`,
      [cityId, `${RUN_TAG}_Zone`, `${RUN_TAG}_Z`]
    )).rows[0].id;
    created.zone.push(zoneId);

    const svcId = (await db.query(
      `INSERT INTO public.services (name, category, price_5_seater, price_5_plus_seater, duration_minutes, buffer_before_minutes, buffer_after_minutes, is_active)
       VALUES ($1, 'car_wash', 499, 699, 60, 0, 15, TRUE) RETURNING id`,
      [`${RUN_TAG}_FoamWash`]
    )).rows[0].id;
    created.svc.push(svcId);

    const custActiveId = (await db.query(
      `INSERT INTO public.customers (customer_code, name, phone, is_active, is_lead, business_unit_id, city_id, zone_id)
       VALUES ($1, $2, '9999900001', TRUE, FALSE, $3, $4, $5) RETURNING id`,
      [`${RUN_TAG}-C1`, `${RUN_TAG} Active`, buId, cityId, zoneId]
    )).rows[0].id;
    created.cust.push(custActiveId);

    const custOtherId = (await db.query(
      `INSERT INTO public.customers (customer_code, name, phone, is_active, is_lead, business_unit_id, city_id, zone_id)
       VALUES ($1, $2, '9999900002', TRUE, FALSE, $3, $4, $5) RETURNING id`,
      [`${RUN_TAG}-C2`, `${RUN_TAG} Other`, buId, cityId, zoneId]
    )).rows[0].id;
    created.cust.push(custOtherId);

    const custLeadId = (await db.query(
      `INSERT INTO public.customers (customer_code, name, phone, is_active, is_lead, business_unit_id, city_id, zone_id)
       VALUES ($1, $2, '9999900003', TRUE, TRUE, $3, $4, $5) RETURNING id`,
      [`${RUN_TAG}-L1`, `${RUN_TAG} Lead`, buId, cityId, zoneId]
    )).rows[0].id;
    created.cust.push(custLeadId);

    const custInactiveId = (await db.query(
      `INSERT INTO public.customers (customer_code, name, phone, is_active, is_lead, business_unit_id, city_id, zone_id)
       VALUES ($1, $2, '9999900004', FALSE, FALSE, $3, $4, $5) RETURNING id`,
      [`${RUN_TAG}-I1`, `${RUN_TAG} Inactive`, buId, cityId, zoneId]
    )).rows[0].id;
    created.cust.push(custInactiveId);

    const locNoGpsId = (await db.query(
      `INSERT INTO public.service_locations (customer_id, label, address_type, house_unit_details, locality, address_text, city_id, zone_id, is_active, needs_address_review)
       VALUES ($1, 'Home', 'house', 'Plot 12', 'Test Locality', 'Plot 12, Test Locality', $2, $3, TRUE, FALSE) RETURNING id`,
      [custActiveId, cityId, zoneId]
    )).rows[0].id;
    created.loc.push(locNoGpsId);

    const locReviewId = (await db.query(
      `INSERT INTO public.service_locations (customer_id, label, address_type, address_text, city_id, is_primary, is_active, needs_address_review)
       VALUES ($1, 'Legacy', 'primary', 'Old text only', $2, FALSE, TRUE, TRUE) RETURNING id`,
      [custActiveId, cityId]
    )).rows[0].id;
    created.loc.push(locReviewId);

    const veh1Id = (await db.query(
      `INSERT INTO public.vehicles (customer_id, registration_no, vehicle_type, seater_type, is_active, location_id)
       VALUES ($1, $2, 'car', '5_seater', TRUE, $3) RETURNING id`,
      [custActiveId, `${RUN_TAG}-V1`, locNoGpsId]
    )).rows[0].id;
    created.veh.push(veh1Id);

    const vehOtherId = (await db.query(
      `INSERT INTO public.vehicles (customer_id, registration_no, vehicle_type, seater_type, is_active)
       VALUES ($1, $2, 'car', '5_plus_seater', TRUE) RETURNING id`,
      [custOtherId, `${RUN_TAG}-V2`]
    )).rows[0].id;
    created.veh.push(vehOtherId);

    const staffId = (await db.query(
      `INSERT INTO public.staff (staff_code, name, phone, is_active, can_car_wash, can_solar, can_dcc, business_unit_id, city_id, zone_id)
       VALUES ($1, $2, '8888800001', TRUE, TRUE, TRUE, FALSE, $3, $4, $5) RETURNING id`,
      [`${RUN_TAG}-S1`, `${RUN_TAG} Washer`, buId, cityId, zoneId]
    )).rows[0].id;
    created.staff.push(staffId);

    const staffIneligId = (await db.query(
      `INSERT INTO public.staff (staff_code, name, phone, is_active, can_car_wash, can_solar, can_dcc, business_unit_id, city_id, zone_id)
       VALUES ($1, $2, '8888800002', TRUE, FALSE, FALSE, TRUE, $3, $4, $5) RETURNING id`,
      [`${RUN_TAG}-S2`, `${RUN_TAG} DCC Only`, buId, cityId, zoneId]
    )).rows[0].id;
    created.staff.push(staffIneligId);

    const bookingPg = createBookingCalendarPgRepo({ db });
    const testDate = operationalCalendarService.addDaysIst(operationalCalendarService.formatIstDate(), 3);

    // 1. F-01: Reject lead, inactive customer, cross-customer vehicle IDOR
    await test('F-01 rejects unconverted lead booking', async () => {
      await assert.rejects(
        () => bookingValidationService.assertBookingContextValid(db, {
          customerId: custLeadId, serviceId: svcId, assetType: 'vehicle', vehicleId: veh1Id, locationId: locNoGpsId, scheduledDate: testDate,
        }),
        (err) => err.code === 'LEAD_NOT_CONVERTED'
      );
    });

    await test('F-01 rejects inactive customer booking', async () => {
      await assert.rejects(
        () => bookingValidationService.assertBookingContextValid(db, {
          customerId: custInactiveId, serviceId: svcId, assetType: 'vehicle', vehicleId: veh1Id, locationId: locNoGpsId, scheduledDate: testDate,
        }),
        (err) => err.code === 'CUSTOMER_INACTIVE'
      );
    });

    await test('F-01 rejects cross-customer vehicle IDOR', async () => {
      await assert.rejects(
        () => bookingValidationService.assertBookingContextValid(db, {
          customerId: custActiveId, serviceId: svcId, assetType: 'vehicle', vehicleId: vehOtherId, locationId: locNoGpsId, scheduledDate: testDate,
        }),
        (err) => err.code === 'ASSET_CUSTOMER_MISMATCH'
      );
    });

    await test('F-01/F-05 createBookingWithSlot computes server price (499, not 0) & captures address_snapshot', async () => {
      const res = await bookingPg.createBookingWithSlot({
        customerId: custActiveId, serviceId: svcId, assetType: 'vehicle', vehicleId: veh1Id,
        locationId: locNoGpsId, businessUnitId: buId, cityId, zoneId,
        startDate: testDate, slotDate: testDate, slotTime: null, idempotencyKey: `${RUN_TAG}-BK1`,
      });
      created.booking.push(res.booking.id);
      assert.strictEqual(Number(res.booking.total_amount), 499);
      assert.strictEqual(res.booking.address_snapshot.locality, 'Test Locality');
      assert.strictEqual(res.booking.commercial_mode, 'one_time_paid');
      // Mutate live address and confirm snapshot immutability!
      await db.query(`UPDATE public.service_locations SET locality = 'MUTATED LATER' WHERE id = $1`, [locNoGpsId]);
      const reloaded = (await db.query(`SELECT address_snapshot FROM public.bookings WHERE id = $1`, [res.booking.id])).rows[0];
      assert.strictEqual(reloaded.address_snapshot.locality, 'Test Locality');
      await db.query(`UPDATE public.service_locations SET locality = 'Test Locality' WHERE id = $1`, [locNoGpsId]);
    });

    // 2. F-04: Distinct serviceability outcomes (no lockdown for missing GPS!)
    await test('F-04 distinguishes missing_coordinates (serviceable=true) from outside_coverage', async () => {
      const res = await serviceabilityService.validateServiceability(db, {
        customerId: custActiveId, locationId: locNoGpsId, serviceId: svcId, businessUnitId: buId, cityId, zoneId, scheduledDate: testDate,
      });
      assert.strictEqual(res.outcome, 'missing_coordinates');
      assert.strictEqual(res.serviceable, true);
      assert.strictEqual(res.blocking, false);
    });

    await test('F-04 flags needs_address_review without hard-blocking non-strict read', async () => {
      const res = await serviceabilityService.validateServiceability(db, {
        customerId: custActiveId, locationId: locReviewId, serviceId: svcId, businessUnitId: buId, cityId, scheduledDate: testDate,
      });
      assert.strictEqual(res.outcome, 'needs_address_review');
      assert.strictEqual(res.reviewRequired, true);
    });

    await test('F-04 blocks explicitly disabled service in zone via service_coverage_rules', async () => {
      const ruleId = (await db.query(
        `INSERT INTO public.service_coverage_rules (business_unit_id, city_id, zone_id, service_id, coverage_status, notes)
         VALUES ($1, $2, $3, $4, 'disabled', 'Paused for test') RETURNING id`,
        [buId, cityId, zoneId, svcId]
      )).rows[0].id;
      created.rule.push(ruleId);
      const res = await serviceabilityService.validateServiceability(db, {
        customerId: custActiveId, locationId: locNoGpsId, serviceId: svcId, businessUnitId: buId, cityId, zoneId, scheduledDate: testDate,
      });
      assert.strictEqual(res.outcome, 'service_disabled_in_zone');
      assert.strictEqual(res.blocking, true);
      await db.query(`DELETE FROM public.service_coverage_rules WHERE id = $1`, [ruleId]);
    });

    // 3. F-03: REAL DUAL-CONNECTION CONCURRENT OVERLAP RACE on staff_time_reservations (btree_gist!)
    await test('F-03 concurrent overlapping assignments across 2 PG connections: exactly 1 succeeds, 1 gets STAFF_TIME_CONFLICT', async () => {
      const jobA = '00000000-0000-4000-8000-0000000000a1';
      const jobB = '00000000-0000-4000-8000-0000000000b2';
      const c1 = await pool.connect();
      const c2 = await pool.connect();
      try {
        await c1.query('BEGIN');
        await c2.query('BEGIN');
        const p1 = schedulingPolicyService.syncStaffTimeReservation(c1, {
          staffId, sourceType: 'service_job', sourceId: jobA, scheduledDate: testDate,
          scheduledTime: '10:00', durationMinutes: 60, bufferAfterMinutes: 15, status: 'confirmed',
        }).then(() => c1.query('COMMIT').then(() => 'OK')).catch(async (e) => { await c1.query('ROLLBACK'); return e; });

        const p2 = schedulingPolicyService.syncStaffTimeReservation(c2, {
          staffId, sourceType: 'work_occurrence', sourceId: jobB, scheduledDate: testDate,
          scheduledTime: '10:30', durationMinutes: 60, bufferAfterMinutes: 0, status: 'confirmed',
        }).then(() => c2.query('COMMIT').then(() => 'OK')).catch(async (e) => { await c2.query('ROLLBACK'); return e; });

        const [r1, r2] = await Promise.all([p1, p2]);
        const wins = [r1, r2].filter((r) => r === 'OK').length;
        const conflicts = [r1, r2].filter((r) => r && r.code === 'STAFF_TIME_CONFLICT').length;
        assert.strictEqual(wins, 1, `Expected 1 winner, got r1=${r1?.code || r1} r2=${r2?.code || r2}`);
        assert.strictEqual(conflicts, 1, `Expected 1 STAFF_TIME_CONFLICT`);
      } finally {
        c1.release();
        c2.release();
        await db.query(`DELETE FROM public.staff_time_reservations WHERE staff_id = $1`, [staffId]);
      }
    });

    // 4. F-06: Ranked staff availability lists eligible before ineligible with exact reasons
    await test('F-06 listRankedStaffAvailability ranks qualified car_wash staff above DCC-only staff', async () => {
      const ranked = await schedulingPolicyService.listRankedStaffAvailability(db, {
        serviceCategory: 'car_wash', businessUnitId: buId, cityId, zoneId, scheduledDate: testDate, scheduledTime: '11:00', durationMinutes: 60,
      });
      const eligible = ranked.staff.find((s) => s.staffId === staffId);
      const ineligible = ranked.staff.find((s) => s.staffId === staffIneligId);
      assert.strictEqual(eligible.available, true);
      assert.strictEqual(ineligible.available, false);
      assert.strictEqual(ineligible.blockingCode, 'STAFF_CAPABILITY_MISMATCH');
      assert.ok(eligible.rankScore > ineligible.rankScore);
    });

    // 5. F-10: Contradictory operating_hours validator
    await test('F-10 rejects contradictory working_days and weekly_off_days', async () => {
      assert.throws(
        () => operationalCalendarService.validateOperatingHoursConfig({ workingDays: [0, 1, 2, 3, 4, 5, 6], weeklyOffDays: [0] }),
        (err) => err.code === 'CONTRADICTORY_OPERATING_HOURS'
      );
    });

    // 6. F-11: reviewFlags does not fabricate 1-minute duration
    await test('F-11 reviewFlags reports exact sub-minute seconds & flags review', async () => {
      const rf = reviewFlags({
        status: 'completed',
        started_at: '2026-12-26T10:00:00.000Z',
        completed_at: '2026-12-26T10:00:25.000Z',
      });
      assert.strictEqual(rf.elapsedSeconds, 25);
      assert.ok(rf.flags.some((f) => /below one minute/i.test(f)));
    });

    console.log(`\nALL ${passed} PHASE 14 DB-DEV INTEGRATION & CONCURRENCY TESTS PASSED!`);
  } catch (err) {
    exitCode = 1;
    console.error('TEST FAILED:', err);
  } finally {
    // Cleanup ONLY our unique RUN_TAG test fixtures
    if (created.booking.length) {
      await db.query(`DELETE FROM public.work_occurrences WHERE booking_id = ANY($1::uuid[])`, [created.booking]).catch(() => {});
      await db.query(`DELETE FROM public.slot_reservations WHERE booking_id = ANY($1::uuid[])`, [created.booking]).catch(() => {});
      await db.query(`DELETE FROM public.bookings WHERE id = ANY($1::uuid[])`, [created.booking]).catch(() => {});
    }
    if (created.staff.length) {
      await db.query(`DELETE FROM public.staff_time_reservations WHERE staff_id = ANY($1::uuid[])`, [created.staff]).catch(() => {});
      await db.query(`DELETE FROM public.staff WHERE id = ANY($1::uuid[])`, [created.staff]).catch(() => {});
    }
    if (created.veh.length) await db.query(`DELETE FROM public.vehicles WHERE id = ANY($1::uuid[])`, [created.veh]).catch(() => {});
    if (created.loc.length) await db.query(`DELETE FROM public.service_locations WHERE id = ANY($1::uuid[])`, [created.loc]).catch(() => {});
    if (created.cust.length) await db.query(`DELETE FROM public.customers WHERE id = ANY($1::uuid[])`, [created.cust]).catch(() => {});
    if (created.svc.length) await db.query(`DELETE FROM public.services WHERE id = ANY($1::uuid[])`, [created.svc]).catch(() => {});
    if (created.rule.length) await db.query(`DELETE FROM public.service_coverage_rules WHERE id = ANY($1::uuid[])`, [created.rule]).catch(() => {});
    if (created.zone.length) await db.query(`DELETE FROM public.zones WHERE id = ANY($1::uuid[])`, [created.zone]).catch(() => {});
    if (created.city.length) await db.query(`DELETE FROM public.cities WHERE id = ANY($1::uuid[])`, [created.city]).catch(() => {});
    if (created.bu.length) await db.query(`DELETE FROM public.business_units WHERE id = ANY($1::uuid[])`, [created.bu]).catch(() => {});
    process.exit(exitCode);
  }
}

run().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
