/**
 * Entitlement-Aware Service Visit Scheduling QA Suite (Workstream 03)
 * Tests eligibility rules, hybrid packages, reservation -> start -> complete -> consume,
 * duplicate completion prevention, cancellation release, rescheduling, and DB-DEV cleanup.
 */
'use strict';

const assert = require('assert');
const { resolveVerifiedTestDatabaseUrl, verifyDbDevBaseline } = require('../lib/testDbGuard');
const entSvc = require('../services/entitlementEligibilityService');

let passed = 0;
let failed = 0;

function testSync(name, fn) {
  try {
    fn();
    console.log(`✅ PASS: ${name}`);
    passed++;
  } catch (err) {
    console.error(`❌ FAIL: ${name} -> ${err.message}`);
    failed++;
  }
}

async function testAsync(name, fn) {
  try {
    await fn();
    console.log(`✅ PASS: ${name}`);
    passed++;
  } catch (err) {
    console.error(`❌ FAIL: ${name} -> ${err.message}`);
    failed++;
  }
}

async function run() {
  console.log('\n=== ENTITLEMENT-AWARE SCHEDULING QA SUITE ===\n');

  testSync('1.1 Eligibility: eligible, expired, not_yet_valid, exhausted, fully_reserved, duration_not_configured', () => {
    const svcOk = { duration_minutes: 30 };
    const base = { id: 'c1', total_qty: 4, reserved_qty: 1, consumed_qty: 1, valid_from: '2026-12-01', valid_until: '2026-12-31', cadence_mode: 'monthly' };

    const ok = entSvc.evaluateEntitlementEligibility({ consumable: base, service: svcOk, targetDateStr: '2026-12-18' });
    assert.strictEqual(ok.status, 'eligible');
    assert.strictEqual(ok.availableQty, 2);

    const notYet = entSvc.evaluateEntitlementEligibility({ consumable: base, service: svcOk, targetDateStr: '2026-11-30' });
    assert.strictEqual(notYet.status, 'not_yet_valid');

    const exp = entSvc.evaluateEntitlementEligibility({ consumable: base, service: svcOk, targetDateStr: '2027-01-01' });
    assert.strictEqual(exp.status, 'expired');

    const exh = entSvc.evaluateEntitlementEligibility({ consumable: { ...base, reserved_qty: 0, consumed_qty: 4 }, service: svcOk, targetDateStr: '2026-12-18' });
    assert.strictEqual(exh.status, 'exhausted');

    const resv = entSvc.evaluateEntitlementEligibility({ consumable: { ...base, reserved_qty: 3, consumed_qty: 1 }, service: svcOk, targetDateStr: '2026-12-18' });
    assert.strictEqual(resv.status, 'fully_reserved');

    const noDur = entSvc.evaluateEntitlementEligibility({ consumable: base, service: { duration_minutes: null }, targetDateStr: '2026-12-18' });
    assert.strictEqual(noDur.status, 'duration_not_configured');
  });

  testSync('1.2 Eligibility: daily frequency limit prevents same-day duplicate', () => {
    const daily = { id: 'c-dcc', total_qty: 30, reserved_qty: 0, consumed_qty: 0, valid_from: '2026-12-01', valid_until: '2026-12-31', cadence_mode: 'daily' };
    const r = entSvc.evaluateEntitlementEligibility({
      consumable: daily,
      service: { duration_minutes: 15 },
      targetDateStr: '2026-12-18',
      existingVisits: [{ consumable_id: 'c-dcc', scheduled_date: '2026-12-18', status: 'scheduled' }]
    });
    assert.strictEqual(r.status, 'frequency_limit_reached');
    assert.strictEqual(r.eligible, false);
  });

  if (process.argv.includes('--unit-only')) {
    console.log(`\nSummary (unit-only): ${passed} passed, ${failed} failed.`);
    process.exit(failed > 0 ? 1 : 0);
  }
  let verifiedTarget;
  try {
    verifiedTarget = resolveVerifiedTestDatabaseUrl(process.env);
  } catch (err) {
    console.error(`\n❌ ${err.message}`);
    process.exit(2);
  }
  process.env.DATABASE_URL = verifiedTarget.url;
  process.env.DATABASE_URL_UNPOOLED = verifiedTarget.unpooledUrl || verifiedTarget.url;
  process.env.NODE_ENV = 'test';
  process.env.FORCE_NEON_IN_TEST = 'true';
  const db = require('../db');
  await verifyDbDevBaseline(db, { minMigration: '063' });

  await testAsync('2.1 PostgreSQL DB-DEV: Schedule -> Start -> Complete (Consume) -> Cancel -> Reschedule & Cleanup', async () => {
    let custId, locId, vehId, svcId, bookingId, consId;
    try {
      const c = await db.query(`INSERT INTO public.customers (customer_code, name, phone) VALUES ('__TST_ENT__', '__TEST_ENT_CUST__', '9999900001') RETURNING id`);
      custId = c.rows[0].id;
      const l = await db.query(`INSERT INTO public.service_locations (customer_id, label, address_text) VALUES ($1, 'Home', 'Test Lane') RETURNING id`, [custId]);
      locId = l.rows[0].id;
      const v = await db.query(`INSERT INTO public.vehicles (customer_id, location_id, registration_no, seater_type, car_model) VALUES ($1, $2, 'TST0001', '5_seater', 'Test Car') RETURNING id`, [custId, locId]);
      vehId = v.rows[0].id;
      const s = await db.query(`INSERT INTO public.services (category, name, duration_minutes) VALUES ('car_wash', '__TEST_WASH_30__', 30) RETURNING id`);
      svcId = s.rows[0].id;
      const b = await db.query(
        `INSERT INTO public.bookings (customer_id, service_id, asset_type, vehicle_id, location_id, start_date, total_amount, payment_status, total_count, remaining_count, status)
         VALUES ($1, $2, 'vehicle', $3, $4, '2026-12-01', 1000, 'paid', 3, 3, 'active') RETURNING id`,
        [custId, svcId, vehId, locId]
      );
      bookingId = b.rows[0].id;
      const bc = await db.query(
        `INSERT INTO public.booking_consumables (booking_id, customer_id, service_id, service_category, cadence_mode, total_qty, valid_from, valid_until)
         VALUES ($1, $2, $3, 'car_wash', 'credit_pack', 3, '2026-12-01', '2026-12-31') RETURNING id`,
        [bookingId, custId, svcId]
      );
      consId = bc.rows[0].id;

      // 1. Schedule Visit 1 -> reserves 1, consumed 0 (use Monday 2026-12-21; 2026-12-20 is Sunday weekly off)
      const sched1 = await entSvc.scheduleServiceVisit(db, {
        bookingId,
        consumableId: consId,
        scheduledDate: '2026-12-21',
        scheduledTime: '09:00',
        idempotencyKey: `test-idem-${consId}-1`,
        actor: 'qa'
      });
      assert.strictEqual(sched1.visit.status, 'scheduled');
      let sum = await entSvc.getBookingEntitlementSummary(db, bookingId, '2026-12-21');
      assert.strictEqual(sum.entitlements[0].reserved_qty, 1);
      assert.strictEqual(sum.entitlements[0].consumed_qty, 0);
      assert.strictEqual(sum.entitlements[0].available_qty, 2);

      // 2. Start Visit 1 -> still reserved, not consumed
      await entSvc.startServiceVisit(db, { serviceJobId: sched1.visit.id, actor: 'qa' });
      sum = await entSvc.getBookingEntitlementSummary(db, bookingId, '2026-12-21');
      assert.strictEqual(sum.entitlements[0].reserved_qty, 1);
      assert.strictEqual(sum.entitlements[0].consumed_qty, 0);

      // 3. Complete Visit 1 -> consumes 1, reserved 0
      await entSvc.completeServiceVisit(db, { serviceJobId: sched1.visit.id, actor: 'qa' });
      sum = await entSvc.getBookingEntitlementSummary(db, bookingId, '2026-12-21');
      assert.strictEqual(sum.entitlements[0].reserved_qty, 0);
      assert.strictEqual(sum.entitlements[0].consumed_qty, 1);
      assert.strictEqual(sum.entitlements[0].available_qty, 2);

      // 4. Duplicate completion rejected
      await assert.rejects(() => entSvc.completeServiceVisit(db, { serviceJobId: sched1.visit.id, actor: 'qa' }), /duplicate consumption/);

      // 5. Schedule Visit 2, Reschedule it, then Cancel it -> releases reservation
      const sched2 = await entSvc.scheduleServiceVisit(db, {
        bookingId,
        consumableId: consId,
        scheduledDate: '2026-12-21',
        scheduledTime: '10:00',
        actor: 'qa'
      });
      await entSvc.rescheduleServiceVisit(db, { serviceJobId: sched2.visit.id, newDate: '2026-12-22', newTime: '11:00', actor: 'qa' });
      await entSvc.cancelServiceVisit(db, { serviceJobId: sched2.visit.id, reason: 'Customer request', actor: 'qa' });
      sum = await entSvc.getBookingEntitlementSummary(db, bookingId, '2026-12-22');
      assert.strictEqual(sum.entitlements[0].reserved_qty, 0);
      assert.strictEqual(sum.entitlements[0].consumed_qty, 1);
      assert.strictEqual(sum.entitlements[0].available_qty, 2);
    } finally {
      if (bookingId) {
        await db.query(`DELETE FROM public.entitlement_visit_events WHERE booking_id = $1`, [bookingId]);
        await db.query(`DELETE FROM public.service_jobs WHERE booking_id = $1`, [bookingId]);
        await db.query(`DELETE FROM public.slot_reservations WHERE booking_id = $1`, [bookingId]);
        await db.query(`DELETE FROM public.booking_consumables WHERE booking_id = $1`, [bookingId]);
        await db.query(`DELETE FROM public.bookings WHERE id = $1`, [bookingId]);
      }
      if (svcId) await db.query(`DELETE FROM public.services WHERE id = $1`, [svcId]);
      if (vehId) await db.query(`DELETE FROM public.vehicles WHERE id = $1`, [vehId]);
      if (locId) await db.query(`DELETE FROM public.service_locations WHERE id = $1`, [locId]);
      if (custId) await db.query(`DELETE FROM public.customers WHERE id = $1`, [custId]);
    }
  });

  console.log(`\nSUMMARY: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
  process.exit(0);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
