/**
 * WS-2B QA Suite: Contracts & Booking Slots PostgreSQL Wiring
 * Scope: MOCK PG / PENDING DB-DEV
 *
 * Covers:
 *   - All 15+ contract routes wired to contractsPgRepo.js with FOR UPDATE & append-only contract_events
 *   - purchase_snapshots & entitlement_ledger immutability on contract activation & reconciliation
 *   - POST /api/v1/bookings PG slot integration (15-min step, dynamic operating_hours, operational_closures, FOR UPDATE capacity/duplicate prevention)
 *   - D-17 RBAC & Cross-BU / Cross-City / Customer self-scope isolation
 *   - Explicit transaction BEGIN / COMMIT / ROLLBACK verification
 */
'use strict';

const assert = require('assert');
const { Readable } = require('stream');
const { handleContractsRoute } = require('../routes/v1/contractsRouter');
const { handleBookingsRoute } = require('../routes/v1/bookingsRouter');
const { createContractsPgRepo } = require('../db/repositories/contractsPgRepo');
const { createBookingCalendarPgRepo } = require('../db/repositories/bookingCalendarPgRepo');

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  PASS [MOCK PG / PENDING DB-DEV] ${name}`);
  } catch (err) {
    failed++;
    console.error(`  FAIL [MOCK PG / PENDING DB-DEV] ${name}:`, err.stack || err.message);
  }
}

function makeMockDb(handler) {
  const queries = [];
  const txLog = [];
  const db = {
    queries,
    txLog,
    isConfigured: () => true,
    async query(sql, params = []) {
      const normalized = sql.replace(/\s+/g, ' ').trim();
      queries.push({ sql: normalized, params });
      if (normalized.includes('to_regclass(')) {
        return { rows: [{ ready: true }] };
      }
      return handler(normalized, params, queries);
    },
    async withTransaction(fn) {
      txLog.push('BEGIN');
      const client = {
        query: (sql, params = []) => db.query(sql, params),
      };
      try {
        const res = await fn(client);
        txLog.push('COMMIT');
        return res;
      } catch (err) {
        txLog.push('ROLLBACK');
        throw err;
      }
    },
  };
  return db;
}

function makeMockReq(body = null, headers = {}) {
  const raw = body ? JSON.stringify(body) : '';
  const stream = Readable.from(raw ? [Buffer.from(raw)] : []);
  stream.headers = headers;
  return stream;
}

function makeMockRes() {
  let statusCode = 200;
  let payload = null;
  const headers = {};
  return {
    headersSent: false,
    writableEnded: false,
    destroyed: false,
    setHeader(k, v) { headers[k] = v; },
    getHeader(k) { return headers[k]; },
    writeHead(code) { statusCode = code; },
    end(raw) {
      this.headersSent = true;
      this.writableEnded = true;
      payload = raw ? JSON.parse(raw) : null;
    },
    get result() {
      return { statusCode, body: payload };
    },
  };
}

async function invokeRouter(handler, { method, subPath, query = null, body = null, headers = {}, actor, db }) {
  const req = makeMockReq(body, headers);
  const res = makeMockRes();
  try {
    const handled = await handler({
      method,
      subPath,
      query,
      req,
      res,
      authContext: { actor },
      deps: { db },
    });
    if (handled === false) return { statusCode: 404, body: { success: false, error: { code: 'NOT_FOUND' } } };
    return res.result;
  } catch (err) {
    return {
      statusCode: err.statusCode || 500,
      body: { success: false, error: { code: err.code || 'ERROR', message: err.message } },
    };
  }
}

const BU_1 = '11111111-1111-4111-8111-111111111111';
const BU_2 = '22222222-2222-4222-8222-222222222222';
const CITY_NOIDA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const CITY_VARANASI = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const CUST_1 = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const CUST_2 = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const CTR_1 = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const STAFF_1 = 'ffffffff-ffff-4fff-8fff-ffffffffffff';

const SUPERADMIN = { username: 'owner', role: 'superadmin' };
const NOIDA_CM = { username: 'noi_cm', role: 'city_manager', businessUnitIds: [BU_1], cityIds: [CITY_NOIDA] };
const VARANASI_CM = { username: 'vns_cm', role: 'city_manager', businessUnitIds: [BU_1], cityIds: [CITY_VARANASI] };
const BU2_ADMIN = { username: 'bu2_admin', role: 'business_unit_admin', businessUnitIds: [BU_2], cityIds: [] };
const CLEANER_1 = { username: 'cleaner1', role: 'cleaner', businessUnitIds: [BU_1], cityIds: [CITY_NOIDA] };
const CUSTOMER_1 = { username: 'cust1', role: 'customer', customerId: CUST_1 };

(async () => {
  console.log('\n=== WS-2B QA: Contracts & Booking Slots PG Wiring (MOCK PG / PENDING DB-DEV) ===\n');

  await test('Contracts PG: activate -> suspend -> resume -> terminate uses FOR UPDATE, TX, and append-only contract_events + immutable purchase_snapshots/entitlement_ledger', async () => {
    let currentStatus = 'draft';
    let purchaseSnapshotId = null;
    const db = makeMockDb(async (sql, params) => {
      if (sql.includes('FROM public.entitlement_ledger WHERE idempotency_key')) return { rows: [] };
      if (sql.includes('FROM public.contracts WHERE id = $1 FOR UPDATE')) {
        return {
          rows: [{
            id: CTR_1,
            contract_number: 'CNT-100',
            contract_type: 'dcc',
            status: currentStatus,
            customer_id: CUST_1,
            business_unit_id: BU_1,
            city_id: CITY_NOIDA,
            start_date: '2026-12-17',
            end_date: '2027-01-16',
            version_number: 1,
            commercial_snapshot: { entitlementQuantity: 30 },
            purchase_snapshot_id: purchaseSnapshotId,
          }],
        };
      }
      if (sql.startsWith('SELECT * FROM public.purchase_snapshots WHERE sale_reference')) return { rows: [] };
      if (sql.startsWith('INSERT INTO public.purchase_snapshots')) {
        purchaseSnapshotId = 'snap-1';
        return { rows: [{ id: 'snap-1', sale_reference: params[0] }] };
      }
      if (sql.startsWith('INSERT INTO public.entitlement_accounts')) {
        return { rows: [{ id: 'ea-1', purchased_qty: params[4], remaining_qty: params[4] }] };
      }
      if (sql.startsWith('INSERT INTO public.entitlement_ledger')) {
        return { rows: [{ id: 'led-1', event_type: 'issue', quantity: params[1] }] };
      }
      if (sql.startsWith('UPDATE public.contracts SET status =')) {
        currentStatus = sql.includes("SET status = 'active'") ? 'active' : params[1];
        return { rows: [{ id: CTR_1, status: currentStatus, purchase_snapshot_id: purchaseSnapshotId }] };
      }
      if (sql.startsWith('INSERT INTO public.contract_events')) {
        return { rows: [{ id: `ev-${Date.now()}`, event_type: 'ok' }] };
      }
      return { rows: [] };
    });

    // 1. Activate
    const actRes = await invokeRouter(handleContractsRoute, {
      method: 'POST',
      subPath: `/${CTR_1}/activate`,
      body: { entitlementQuantity: 30 },
      headers: { 'idempotency-key': 'act-1' },
      actor: NOIDA_CM,
      db,
    });
    assert.strictEqual(actRes.statusCode, 200);
    assert.strictEqual(actRes.body.data.contract.status, 'active');
    assert.strictEqual(actRes.body.data.purchaseSnapshot.id, 'snap-1');

    // 2. Suspend
    const suspRes = await invokeRouter(handleContractsRoute, {
      method: 'POST',
      subPath: `/${CTR_1}/suspend`,
      body: { reason: 'Customer vacation' },
      actor: NOIDA_CM,
      db,
    });
    assert.strictEqual(suspRes.statusCode, 200);
    assert.strictEqual(suspRes.body.data.contract.status, 'suspended');

    // 3. Resume
    const resRes = await invokeRouter(handleContractsRoute, {
      method: 'POST',
      subPath: `/${CTR_1}/resume`,
      body: { reason: 'Customer returned' },
      actor: NOIDA_CM,
      db,
    });
    assert.strictEqual(resRes.statusCode, 200);
    assert.strictEqual(resRes.body.data.contract.status, 'active');

    // 4. Terminate
    const termRes = await invokeRouter(handleContractsRoute, {
      method: 'POST',
      subPath: `/${CTR_1}/terminate`,
      body: { reason: 'Breach of terms' },
      actor: NOIDA_CM,
      db,
    });
    assert.strictEqual(termRes.statusCode, 200);
    assert.strictEqual(termRes.body.data.contract.status, 'terminated');

    // Verify immutability: no UPDATE or DELETE on purchase_snapshots or entitlement_ledger
    assert(!db.queries.some((q) => /^(UPDATE|DELETE)\s+public\.(purchase_snapshots|entitlement_ledger)/i.test(q.sql)));
    assert.strictEqual(db.queries.filter((q) => q.sql.startsWith('INSERT INTO public.contract_events')).length, 4);
  });

  await test('Contracts PG: invalid transition rolls back transaction (terminated -> suspended = 409)', async () => {
    const db = makeMockDb(async (sql) => {
      if (sql.includes('FROM public.contracts WHERE id = $1 FOR UPDATE')) {
        return { rows: [{ id: CTR_1, status: 'terminated', business_unit_id: BU_1, city_id: CITY_NOIDA }] };
      }
      return { rows: [] };
    });

    const res = await invokeRouter(handleContractsRoute, {
      method: 'POST',
      subPath: `/${CTR_1}/suspend`,
      body: { reason: 'Invalid' },
      actor: SUPERADMIN,
      db,
    });
    assert.strictEqual(res.statusCode, 409);
    assert.strictEqual(res.body.error.code, 'INVALID_CONTRACT_TRANSITION');
    assert(db.txLog.includes('ROLLBACK'));
    assert(!db.txLog.includes('COMMIT'));
  });

  await test('Contracts PG: renew, renewal-quote, amend, staff-assign, solar inspections, events history & reconcile', async () => {
    let renewedTo = null;
    const db = makeMockDb(async (sql, params) => {
      if (sql.includes('FROM public.contracts WHERE idempotency_key')) return { rows: [] };
      if (sql.includes('FROM public.contract_amendments WHERE idempotency_key')) return { rows: [] };
      if (sql.includes('FROM public.contracts WHERE id = $1 FOR UPDATE') || sql.includes('FROM public.contracts WHERE id = $1 LIMIT 1')) {
        return {
          rows: [{
            id: CTR_1,
            contract_number: 'CNT-200',
            contract_type: 'solar_amc',
            status: renewedTo ? 'renewed' : 'active',
            customer_id: CUST_1,
            asset_id: 'solar-1',
            asset_type: 'solar_installation',
            business_unit_id: BU_1,
            city_id: CITY_NOIDA,
            start_date: '2026-01-01',
            end_date: '2026-12-31',
            version_number: 1,
            commercial_snapshot: { totalAmount: 12000 },
            purchase_snapshot_id: 'snap-1',
            renewed_to_contract_id: renewedTo,
          }],
        };
      }
      if (sql.startsWith('INSERT INTO public.contracts')) {
        renewedTo = 'ctr-2';
        return { rows: [{ id: 'ctr-2', parent_contract_id: CTR_1, version_number: 2, status: 'active' }] };
      }
      if (sql.startsWith('UPDATE public.contracts')) return { rows: [{ id: CTR_1, status: 'renewed', renewed_to_contract_id: 'ctr-2' }] };
      if (sql.startsWith('INSERT INTO public.contract_amendments')) return { rows: [{ id: 'amd-1', amendment_type: params[1] }] };
      if (sql.startsWith('INSERT INTO public.contract_staff_assignments')) return { rows: [{ id: 'csa-1', staff_id: params[1] }] };
      if (sql.startsWith('INSERT INTO public.solar_inspection_records')) return { rows: [{ id: 'ins-1', panel_count_checked: params[5] }] };
      if (sql.startsWith('INSERT INTO public.contract_events')) return { rows: [{ id: 'ev-1' }] };
      if (sql.startsWith('SELECT * FROM public.contract_events')) return { rows: [{ id: 'ev-1', event_type: 'created' }] };
      if (sql.startsWith('SELECT * FROM public.entitlement_accounts')) {
        return { rows: [{ id: 'ea-1', purchased_qty: 12, adjusted_qty: 0, reserved_qty: 1, consumed_qty: 3, expired_qty: 0, refunded_qty: 0, remaining_qty: 8 }] };
      }
      if (sql.startsWith('SELECT * FROM public.entitlement_ledger')) return { rows: [{ id: 'l-1' }, { id: 'l-2' }] };
      return { rows: [] };
    });

    const quoteRes = await invokeRouter(handleContractsRoute, { method: 'POST', subPath: `/${CTR_1}/renewal-quote`, body: {}, actor: NOIDA_CM, db });
    assert.strictEqual(quoteRes.statusCode, 200);
    assert.strictEqual(quoteRes.body.data.renewalQuote.proposedVersionNumber, 2);

    const amendRes = await invokeRouter(handleContractsRoute, { method: 'POST', subPath: `/${CTR_1}/amend`, body: { amendmentType: 'addon_attach', priceDelta: 500 }, actor: NOIDA_CM, db });
    assert.strictEqual(amendRes.statusCode, 200);
    assert.strictEqual(amendRes.body.data.amendment.id, 'amd-1');

    const staffRes = await invokeRouter(handleContractsRoute, { method: 'POST', subPath: `/${CTR_1}/staff-assign`, body: { staffId: STAFF_1, assignmentType: 'primary' }, actor: NOIDA_CM, db });
    assert.strictEqual(staffRes.statusCode, 200);
    assert.strictEqual(staffRes.body.data.assignment.staff_id, STAFF_1);

    const inspRes = await invokeRouter(handleContractsRoute, { method: 'POST', subPath: `/${CTR_1}/inspections`, body: { panelCountChecked: 16, preCleanOutputKw: 4.1, postCleanOutputKw: 5.0 }, actor: NOIDA_CM, db });
    assert.strictEqual(inspRes.statusCode, 201);
    assert.strictEqual(inspRes.body.data.inspection.panel_count_checked, 16);

    const evRes = await invokeRouter(handleContractsRoute, { method: 'GET', subPath: `/${CTR_1}/events`, actor: CUSTOMER_1, db });
    assert.strictEqual(evRes.statusCode, 200);
    assert.strictEqual(evRes.body.data.events.length, 1);

    const recRes = await invokeRouter(handleContractsRoute, { method: 'GET', subPath: `/${CTR_1}/reconcile`, actor: NOIDA_CM, db });
    assert.strictEqual(recRes.statusCode, 200);
    assert.strictEqual(recRes.body.data.healthy, true);
    assert.strictEqual(recRes.body.data.summary.totalRemaining, 8);

    const renRes = await invokeRouter(handleContractsRoute, { method: 'POST', subPath: `/${CTR_1}/renew`, body: { startDate: '2027-01-01', endDate: '2027-12-31' }, actor: NOIDA_CM, db });
    assert.strictEqual(renRes.statusCode, 201);
    assert.strictEqual(renRes.body.data.contract.id, 'ctr-2');

    // Duplicate renewal blocked
    const dupRen = await invokeRouter(handleContractsRoute, { method: 'POST', subPath: `/${CTR_1}/renew`, body: { startDate: '2027-01-01', endDate: '2027-12-31' }, actor: NOIDA_CM, db });
    assert.strictEqual(dupRen.statusCode, 409);
    assert.strictEqual(dupRen.body.error.code, 'ALREADY_RENEWED');
  });

  await test('Contracts PG: D-17 RBAC & Cross-BU / Cross-City / Customer self-scope isolation', async () => {
    const db = makeMockDb(async (sql) => {
      if (sql.includes('FROM public.contracts WHERE id = $1')) {
        return { rows: [{ id: CTR_1, customer_id: CUST_1, business_unit_id: BU_1, city_id: CITY_NOIDA, status: 'active' }] };
      }
      return { rows: [] };
    });

    // Cleaner cannot manage contracts
    const cleanerRes = await invokeRouter(handleContractsRoute, { method: 'POST', subPath: `/${CTR_1}/suspend`, body: {}, actor: CLEANER_1, db });
    assert.strictEqual(cleanerRes.statusCode, 403);
    assert.strictEqual(cleanerRes.body.error.code, 'ROLE_PERMISSION_DENIED');

    // Varanasi CM cannot access Noida contract
    const vnsRes = await invokeRouter(handleContractsRoute, { method: 'POST', subPath: `/${CTR_1}/suspend`, body: {}, actor: VARANASI_CM, db });
    assert.strictEqual(vnsRes.statusCode, 403);
    assert.strictEqual(vnsRes.body.error.code, 'CROSS_CITY_DENIED');

    // BU-2 admin cannot access BU-1 contract
    const bu2Res = await invokeRouter(handleContractsRoute, { method: 'GET', subPath: `/${CTR_1}`, actor: BU2_ADMIN, db });
    assert.strictEqual(bu2Res.statusCode, 403);
    assert.strictEqual(bu2Res.body.error.code, 'CROSS_BU_DENIED');

    // Customer 2 cannot read Customer 1 contract
    const cust2Res = await invokeRouter(handleContractsRoute, {
      method: 'GET',
      subPath: `/${CTR_1}`,
      actor: { username: 'cust2', role: 'customer', customerId: CUST_2 },
      db,
    });
    assert.strictEqual(cust2Res.statusCode, 403);
    assert.strictEqual(cust2Res.body.error.code, 'CUSTOMER_SCOPE_DENIED');
  });

  await test('Bookings PG: POST /api/v1/bookings enforces 15-min slot, dynamic operating_hours, closures, FOR UPDATE capacity & idempotency', async () => {
    let existingSlotCount = 0;
    let closureActive = false;
    const db = makeMockDb(async (sql, params) => {
      if (sql.includes('FROM public.bookings WHERE idempotency_key')) return { rows: [] };
      if (sql.includes('FROM public.operating_hours')) {
        return {
          rows: [{
            id: 'oh-1',
            open_time: '08:00',
            close_time: '18:00',
            slot_step_minutes: 15,
            hourly_capacity: 2,
            weekly_off_days: [],
            working_days: [0, 1, 2, 3, 4, 5, 6],
          }],
        };
      }
      if (sql.includes('FROM public.operational_closures')) {
        return closureActive
          ? { rows: [{ id: 'cl-1', start_date: '2026-12-20', end_date: '2026-12-20', status: 'active', closure_type: 'full_day', is_special_working_day: false, reason: 'Holi' }] }
          : { rows: [] };
      }
      if (sql.includes('FROM public.slot_reservations') && sql.includes('FOR UPDATE')) {
        return {
          rows: Array.from({ length: existingSlotCount }, (_, i) => ({
            id: `sr-${i}`,
            slot_date: '2026-12-20',
            slot_time: '09:15',
            duration_minutes: 30,
          })),
        };
      }
      if (sql.startsWith('INSERT INTO public.bookings')) {
        return { rows: [{ id: 'bkg-1', customer_id: params[0], status: 'active' }] };
      }
      if (sql.startsWith('INSERT INTO public.slot_reservations')) {
        return { rows: [{ id: 'sr-new', booking_id: params[3], slot_time: params[5], status: 'confirmed' }] };
      }
      if (sql.startsWith('INSERT INTO public.work_occurrences')) {
        return { rows: [{ id: 'occ-1', booking_id: params[0], scheduled_date: params[5], work_status: 'unassigned' }] };
      }
      return { rows: [] };
    });

    const baseBody = {
      customerId: CUST_1,
      locationId: 'loc-1',
      packageId: 'pkg-1',
      assetType: 'vehicle',
      vehicleId: 'veh-1',
      businessUnitId: BU_1,
      cityId: CITY_NOIDA,
      slotDate: '2026-12-20',
      slotTime: '09:15',
    };

    // 1. Client-supplied price rejected
    const priceRes = await invokeRouter(handleBookingsRoute, {
      method: 'POST',
      subPath: '',
      body: { ...baseBody, totalAmount: 1 },
      actor: NOIDA_CM,
      db,
    });
    assert.strictEqual(priceRes.statusCode, 400);
    assert.strictEqual(priceRes.body.error.code, 'CLIENT_PRICE_REJECTED');

    // 2. Non-15-min slot rejected
    const badStepRes = await invokeRouter(handleBookingsRoute, {
      method: 'POST',
      subPath: '',
      body: { ...baseBody, slotTime: '09:10' },
      actor: NOIDA_CM,
      db,
    });
    assert.strictEqual(badStepRes.statusCode, 400);
    assert.strictEqual(badStepRes.body.error.code, 'INVALID_SLOT_STEP');

    // 3. Outside operating hours rejected
    const oohRes = await invokeRouter(handleBookingsRoute, {
      method: 'POST',
      subPath: '',
      body: { ...baseBody, slotTime: '19:00' },
      actor: NOIDA_CM,
      db,
    });
    assert.strictEqual(oohRes.statusCode, 400);
    assert.strictEqual(oohRes.body.error.code, 'OUTSIDE_OPERATING_HOURS');

    // 4. Operational closure blocks booking
    closureActive = true;
    const closedRes = await invokeRouter(handleBookingsRoute, {
      method: 'POST',
      subPath: '',
      body: baseBody,
      actor: NOIDA_CM,
      db,
    });
    assert.strictEqual(closedRes.statusCode, 409);
    assert.strictEqual(closedRes.body.error.code, 'CALENDAR_CLOSED');
    closureActive = false;

    // 5. Slot capacity full (hourly_capacity = 2) blocks 3rd booking
    existingSlotCount = 2;
    const fullRes = await invokeRouter(handleBookingsRoute, {
      method: 'POST',
      subPath: '',
      body: baseBody,
      actor: NOIDA_CM,
      db,
    });
    assert.strictEqual(fullRes.statusCode, 409);
    assert.strictEqual(fullRes.body.error.code, 'SLOT_CAPACITY_FULL');

    // 6. Successful atomic booking + slot_reservation + work_occurrence
    existingSlotCount = 1;
    const okRes = await invokeRouter(handleBookingsRoute, {
      method: 'POST',
      subPath: '',
      body: baseBody,
      headers: { 'idempotency-key': 'bkg-idem-1' },
      actor: NOIDA_CM,
      db,
    });
    assert.strictEqual(okRes.statusCode, 201);
    assert.strictEqual(okRes.body.data.booking.id, 'bkg-1');
    assert.strictEqual(okRes.body.data.slotReservation.status, 'confirmed');
    assert.strictEqual(okRes.body.data.workOccurrence.id, 'occ-1');
  });

  await test('Bookings PG: Cross-city isolation & duplicate slot booking prevention', async () => {
    const db = makeMockDb(async (sql) => {
      if (sql.includes('FROM public.operating_hours')) return { rows: [] };
      if (sql.includes('FROM public.operational_closures')) return { rows: [] };
      if (sql.includes('FROM public.slot_reservations') && sql.includes('FOR UPDATE')) {
        return { rows: [{ id: 'sr-1', booking_id: 'bkg-existing', slot_date: '2026-12-20', slot_time: '10:00', duration_minutes: 30 }] };
      }
      return { rows: [] };
    });

    // Varanasi CM denied Noida slot reserve
    const crossCity = await invokeRouter(handleBookingsRoute, {
      method: 'POST',
      subPath: '/slots/reserve',
      body: { businessUnitId: BU_1, cityId: CITY_NOIDA, slotDate: '2026-12-20', slotTime: '10:00' },
      actor: VARANASI_CM,
      db,
    });
    assert.strictEqual(crossCity.statusCode, 403);
    assert.strictEqual(crossCity.body.error.code, 'CROSS_CITY_DENIED');

    // Duplicate bookingId on same slot rejected
    const repo = createBookingCalendarPgRepo({ db });
    await assert.rejects(
      () => repo.reserveSlot({
        businessUnitId: BU_1,
        cityId: CITY_NOIDA,
        bookingId: 'bkg-existing',
        slotDate: '2026-12-20',
        slotTime: '10:00',
      }),
      (err) => err.code === 'DUPLICATE_SLOT_BOOKING' && err.statusCode === 409
    );
  });

  console.log(`\nWS-2B QA Summary (MOCK PG / PENDING DB-DEV): ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
})();
