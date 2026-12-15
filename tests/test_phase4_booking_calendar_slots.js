/**
 * CWP Phase 4 — Booking, Calendar, Slot Capacity & Work Execution Tests
 *
 * Exercises operationalCalendarService, slotCapacityService, unifiedBookingService,
 * dccRecurrenceService, and /api/v1/bookings/* HTTP routes with isolated in-memory stores.
 */
const assert = require('assert');
const http = require('http');

const operationalCalendarService = require('../services/operationalCalendarService');
const slotCapacityService = require('../services/slotCapacityService');
const unifiedBookingService = require('../services/unifiedBookingService');
const dccRecurrenceService = require('../services/dccRecurrenceService');
const catalogueService = require('../services/catalogueService');
const entitlementService = require('../services/entitlementService');
const orgScopeService = require('../services/orgScopeService');
const requestContext = require('../lib/requestContext');
const { handleApiV1Request } = require('../routes/v1/router');

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    console.log(`  PASS: ${name}`);
    passed++;
  } catch (err) {
    console.error(`  FAIL: ${name}\n   -> ${err.stack || err.message}`);
    failed++;
  }
}

async function runTests() {
  console.log('\n=== CWP Phase 4 Booking, Calendar, Slots & Work Execution Suite ===');

  const BU_UP = 'bu-up-north';
  const CITY_VNS = 'city-vns';
  const CITY_NOI = 'city-noi';
  const ZONE_NOI = 'zone-noi-62';

  await test('Operational Calendar: configurable weekly-off, special working day, closures & Asia/Kolkata dates', async () => {
    const cal = operationalCalendarService.createCalendarEngine();
    // Noida has Tuesday (2) as weekly off (NOT hardcoded Sunday!) and Sunday open
    cal.setOperatingConfig({
      businessUnitId: BU_UP,
      cityId: CITY_NOI,
      openTime: '09:00',
      closeTime: '19:00',
      slotStepMinutes: 15,
      hourlyCapacity: 6,
      weeklyOffDays: [2]
    });

    // 2026-12-15 is Tuesday in IST; 2026-12-20 is Sunday in IST
    assert.strictEqual(operationalCalendarService.getDayOfWeekIst('2026-12-15'), 2);
    assert.strictEqual(cal.evaluateDate({ dateStr: '2026-12-15', businessUnitId: BU_UP, cityId: CITY_NOI }).isOpen, false);
    assert.strictEqual(cal.evaluateDate({ dateStr: '2026-12-20', businessUnitId: BU_UP, cityId: CITY_NOI }).isOpen, true);

    // Special working day overrides Tuesday off
    cal.addClosure({ cityId: CITY_NOI, startDate: '2026-12-15', isSpecialWorkingDay: true, reason: 'Festival rush' });
    assert.strictEqual(cal.evaluateDate({ dateStr: '2026-12-15', businessUnitId: BU_UP, cityId: CITY_NOI }).reason, 'special_working_day');

    // Operational closure with carry_forward policy
    cal.addClosure({ cityId: CITY_NOI, startDate: '2026-12-25', policy: 'carry_forward', reason: 'Holiday' });
    const holidayEval = cal.evaluateDate({ dateStr: '2026-12-25', businessUnitId: BU_UP, cityId: CITY_NOI });
    assert.strictEqual(holidayEval.isOpen, false);
    assert.strictEqual(holidayEval.closurePolicy, 'carry_forward');

    // IST boundary check (2026-12-15T20:00:00Z is 2026-12-16T01:30:00+05:30)
    assert.strictEqual(operationalCalendarService.formatIstDate('2026-12-15T20:00:00Z'), '2026-12-16');
  });

  await test('Slot Capacity Engine: concurrent capacity limit (8) & reservation expiry cleanup', async () => {
    const cal = operationalCalendarService.createCalendarEngine();
    cal.setOperatingConfig({ cityId: CITY_NOI, hourlyCapacity: 8, slotStepMinutes: 15 });
    const slots = slotCapacityService.createSlotEngine(cal);

    // 12 concurrent attempts for 10:00 on 2026-12-17 -> exactly 8 succeed, 4 fail 409
    const attempts = Array.from({ length: 12 }, (_, i) =>
      Promise.resolve().then(() =>
        slots.reserveSlot({
          cityId: CITY_NOI,
          dateStr: '2026-12-17',
          startTime: '10:00',
          durationMinutes: 30,
          ttlMs: 5000,
          idempotencyKey: `slot-k-${i}`,
          nowMs: 1000000
        })
      ).then(() => ({ ok: true })).catch((e) => ({ ok: false, code: e.code }))
    );
    const results = await Promise.all(attempts);
    assert.strictEqual(results.filter((r) => r.ok).length, 8);
    assert.strictEqual(results.filter((r) => !r.ok && r.code === 'SLOT_CAPACITY_EXHAUSTED').length, 4);

    // Advance time past TTL (5000ms) -> abandoned reservations expire and capacity reopens
    const availAfterExpiry = slots.getAvailableSlots({ cityId: CITY_NOI, dateStr: '2026-12-17', nowMs: 1006000 });
    const slot10 = availAfterExpiry.slots.find((s) => s.time === '10:00');
    assert.strictEqual(slot10.remainingCapacity, 8);
  });

  await test('Unified Booking Lifecycle: server pricing, client override rejection, entitlement reserve/consume/rollback & cancellation', async () => {
    const cal = operationalCalendarService.createCalendarEngine();
    const slots = slotCapacityService.createSlotEngine(cal);
    const cat = catalogueService.createCatalogueEngine();
    const ent = entitlementService.createEntitlementEngine();
    const bkEngine = unifiedBookingService.createUnifiedBookingEngine({ slotEngine: slots, entitlementEngine: ent });

    const washPkg = cat.createPackageDraft({
      code: 'PKG-WASH-2',
      name: '2-Wash Pack',
      category: 'Car Washing',
      cityIds: [CITY_NOI],
      validityDays: 30,
      pricing: { price5Seater: 1000 },
      includedServices: [{ serviceCode: 'SVC-WASH', quantity: 2, frequency: 'one_time' }]
    });
    cat.publishPackageVersion(washPkg.id);
    const quote = { totalAmount: 1000 };

    const customer = { id: 'cust-1', business_unit_id: BU_UP, city_id: CITY_NOI, zone_id: ZONE_NOI };
    const asset = { id: 'veh-1', customer_id: 'cust-1', seater_type: '5_seater' };
    const wrongAsset = { id: 'veh-other', customer_id: 'cust-2', seater_type: '5_seater' };

    const issued = ent.issueEntitlements({
      saleReference: 'SALE-P4-1',
      customerId: customer.id,
      businessUnitId: BU_UP,
      cityId: CITY_NOI,
      assetId: asset.id,
      packageVersion: washPkg,
      pricingQuote: quote
    });
    const accId = issued.accounts[0].id;

    // Client override rejected
    await assert.rejects(
      () => bkEngine.createAndConfirmBooking({
        customer,
        asset,
        packageVersion: washPkg,
        dateStr: '2026-12-18',
        startTime: '10:00',
        clientSuppliedFields: { paymentStatus: 'paid' }
      }),
      (e) => e.code === 'CLIENT_FINANCIAL_OVERRIDE_REJECTED'
    );

    // Asset ownership mismatch rejected
    await assert.rejects(
      () => bkEngine.createAndConfirmBooking({ customer, asset: wrongAsset, packageVersion: washPkg }),
      (e) => e.code === 'ASSET_OWNERSHIP_MISMATCH'
    );

    // Create & confirm with entitlement reservation
    const created = await bkEngine.createAndConfirmBooking({
      customer,
      asset,
      packageVersion: washPkg,
      dateStr: '2026-12-18',
      startTime: '10:00',
      entitlementAccountId: accId,
      idempotencyKey: 'bk-p4-1'
    });
    assert.strictEqual(created.booking.bookingStatus, 'scheduled');
    assert.strictEqual(created.booking.entitlementStatus, 'reserved');
    assert.strictEqual(created.booking.paymentStatus, 'unpaid');

    // Assign Noida staff, start & complete work
    const noiStaff = { id: 'stf-noi-1', city_id: CITY_NOI };
    const vnsStaff = { id: 'stf-vns-1', city_id: CITY_VNS };
    assert.throws(() => bkEngine.assignStaff(created.booking.id, vnsStaff), (e) => e.code === 'CROSS_CITY_STAFF_DENIED');

    bkEngine.assignStaff(created.booking.id, noiStaff);
    const cleanerScope = orgScopeService.buildActorScope({
      actorType: 'staff',
      id: 'stf-noi-1',
      role: 'cleaner',
      businessUnitIds: [BU_UP],
      cityIds: [CITY_NOI]
    });
    bkEngine.startWork(created.booking.id, { actorScope: cleanerScope });
    const comp = bkEngine.completeWork(created.booking.id, { actorScope: cleanerScope, idempotencyKey: 'comp-1' });
    assert.strictEqual(comp.booking.bookingStatus, 'completed');
    assert.strictEqual(comp.booking.entitlementStatus, 'consumed');
    assert.strictEqual(comp.booking.paymentStatus, 'unpaid'); // Not conflated with payment

    // Second booking cancelled -> releases slot & entitlement
    const bk2 = await bkEngine.createAndConfirmBooking({
      customer,
      asset,
      packageVersion: washPkg,
      dateStr: '2026-12-18',
      startTime: '11:00',
      entitlementAccountId: accId,
      idempotencyKey: 'bk-p4-2'
    });
    bkEngine.cancelBooking(bk2.booking.id, { reason: 'Customer rescheduled' });
    assert.strictEqual(bk2.booking.bookingStatus, 'cancelled');
    assert.strictEqual(bk2.booking.entitlementStatus, 'released');
    assert.strictEqual(ent.store.accounts.get(accId).remainingQty, 1);

    // Atomic rollback if entitlement consume throws
    const failingEntEngine = { consumeCredit() { throw new Error('ENTITLEMENT_CONSUME_FAIL'); } };
    const bkFailEngine = unifiedBookingService.createUnifiedBookingEngine({ slotEngine: slots, entitlementEngine: failingEntEngine });
    const bk3 = await bkFailEngine.createAndConfirmBooking({ customer, asset, packageVersion: washPkg, dateStr: '2026-12-18', startTime: '12:00' });
    bk3.booking.entitlementAccountId = accId;
    bk3.booking.entitlementStatus = 'reserved';
    bkFailEngine.assignStaff(bk3.booking.id, noiStaff);
    bkFailEngine.startWork(bk3.booking.id);
    assert.throws(() => bkFailEngine.completeWork(bk3.booking.id), /ENTITLEMENT_CONSUME_FAIL/);
    assert.strictEqual(bk3.booking.bookingStatus, 'in_progress');
    assert.strictEqual(bk3.booking.workStatus, 'in_progress');
  });

  await test('DCC Recurrence: anniversary cycle, non-DCC exclusion, duplicate guard & company_missed vs customer_unavailable', async () => {
    const cal = operationalCalendarService.createCalendarEngine();
    cal.addClosure({ cityId: CITY_NOI, startDate: '2026-12-20', policy: 'carry_forward', reason: 'Rain closure' });
    const dcc = dccRecurrenceService.createDccRecurrenceEngine(cal);

    // Anniversary clamping: Jan 31 anchor -> Feb 28 cycle in non-leap year
    const cycle = dcc.computeAnniversaryCycleRange('2026-01-31', '2026-02-15');
    assert.strictEqual(cycle.cycleStart, '2026-01-31');
    assert.strictEqual(cycle.cycleEnd, '2026-02-27');

    const bookings = [
      { id: 'b-dcc-1', status: 'active', serviceModel: 'recurring', frequency: 'daily', startDate: '2026-12-01', customerId: 'c1', vehicleId: 'v1', businessUnitId: BU_UP, cityId: CITY_NOI },
      { id: 'b-wash-1', status: 'active', serviceModel: 'visit_credit', frequency: 'one_time', startDate: '2026-12-01', customerId: 'c1', vehicleId: 'v1', businessUnitId: BU_UP, cityId: CITY_NOI }
    ];

    const gen1 = dcc.generateForDate(bookings, '2026-12-19');
    assert.strictEqual(gen1.created.length, 1);
    assert.strictEqual(gen1.created[0].bookingId, 'b-dcc-1');
    assert.strictEqual(gen1.skipped.some((s) => s.bookingId === 'b-wash-1' && s.reason === 'non_recurring_service'), true);

    // Duplicate generation prevented
    const genDup = dcc.generateForDate(bookings, '2026-12-19');
    assert.strictEqual(genDup.created.length, 0);

    // Closure carry_forward recorded
    const genClosed = dcc.generateForDate(bookings, '2026-12-20');
    assert.strictEqual(genClosed.created.length, 0);
    assert.strictEqual(dcc.store.carryForwards.length, 1);

    // Outcome separation: customer_unavailable does NOT create carry-forward; company_missed DOES
    dcc.recordOutcome('b-dcc-1', '2026-12-19', 'customer_unavailable');
    assert.strictEqual(dcc.store.carryForwards.length, 1);
    const gen2 = dcc.generateForDate(bookings, '2026-12-21');
    assert.strictEqual(gen2.created.length, 1);
    dcc.recordOutcome('b-dcc-1', '2026-12-21', 'company_missed');
    assert.strictEqual(dcc.store.carryForwards.length, 2);
  });

  await test('HTTP /api/v1/bookings/*: Noida vs Varanasi isolation & D-17 slot/booking enforcement', async () => {
    const cal = operationalCalendarService.createCalendarEngine();
    const slots = slotCapacityService.createSlotEngine(cal);
    const ent = entitlementService.createEntitlementEngine();
    const bkEngine = unifiedBookingService.createUnifiedBookingEngine({ slotEngine: slots, entitlementEngine: ent });

    const server = http.createServer((req, res) => {
      const reqId = requestContext.resolveRequestId(req);
      requestContext.runWithContext({ requestId: reqId }, async () => {
        await handleApiV1Request(req, res, new URL(req.url, 'http://localhost'), {
          resolveAuthContext: async () => ({
            actorType: 'admin',
            actor: { id: 'cm-noi', username: 'noi_cm', role: 'city_manager', businessUnitIds: [BU_UP], cityIds: [CITY_NOI] },
            usedCookieAuth: false
          }),
          deps: { calendarEngine: cal, slotEngine: slots, bookingEngine: bkEngine }
        });
      });
    });

    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const port = server.address().port;

    try {
      // Noida manager querying Varanasi slots -> 403 CROSS_CITY_DENIED
      const vnsRes = await fetch(`http://127.0.0.1:${port}/api/v1/bookings/slots?date=2026-12-22&cityId=${CITY_VNS}`);
      assert.strictEqual(vnsRes.status, 403);

      // Noida manager querying Noida slots -> 200
      const noiRes = await fetch(`http://127.0.0.1:${port}/api/v1/bookings/slots?date=2026-12-22&cityId=${CITY_NOI}`);
      assert.strictEqual(noiRes.status, 200);
      const noiJson = await noiRes.json();
      assert.strictEqual(noiJson.data.isOpen, true);
      assert.ok(noiJson.data.slots.length > 0);
    } finally {
      await new Promise((r) => server.close(r));
    }
  });

  console.log(`\nPhase 4 Booking, Calendar, Slots & Work Execution Summary: ${passed} passed, ${failed} failed.\n`);
  if (failed > 0) process.exit(1);
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
