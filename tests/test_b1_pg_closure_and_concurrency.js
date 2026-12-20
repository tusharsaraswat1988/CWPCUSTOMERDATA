/**
 * Phase B1 Verification Suite:
 * 1. /api/v1/bookings/:id/assign, start, complete PG persistence, FOR UPDATE lock,
 *    state-machine validation, idempotency, audit_logs, and concurrency serialization.
 * 2. GET /api/v1/bookings SQL-level BU/City scoping + totalCount/pagination.
 * 3. /api/v1/payroll/fuel-claims* fail-closed (501 D10_FUEL_CLAIMS_DISABLED) in PG mode.
 * 4. CWP_V1_PG_GUARD warn vs strict mode without process.exit.
 */
'use strict';

const assert = require('node:assert');
const { Readable } = require('node:stream');
const { handleBookingsRoute } = require('../routes/v1/bookingsRouter');
const { handlePayrollRoute } = require('../routes/v1/payrollRouter');
const { handleApiV1Request } = require('../routes/v1/router');
const orgScopeService = require('../services/orgScopeService');

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    console.log(`  PASS: ${name}`);
    passed += 1;
  } catch (err) {
    console.error(`  FAIL: ${name}\n    ${err.stack || err.message}`);
    failed += 1;
  }
}

function makeMockReq(method, url, body = null, headers = {}) {
  const raw = body !== null && body !== undefined ? JSON.stringify(body) : '';
  const req = new Readable({
    read() {
      if (raw) this.push(raw);
      this.push(null);
    }
  });
  req.method = method;
  req.url = url;
  req.headers = { 'content-type': 'application/json', ...headers };
  return req;
}

function makeMockRes() {
  const res = {
    statusCode: 200,
    headers: {},
    body: '',
    writeHead(code, hdrs = {}) {
      this.statusCode = code;
      Object.assign(this.headers, hdrs);
    },
    end(chunk = '') {
      this.body += String(chunk);
    }
  };
  return res;
}

async function invokeRouter(handler, { method, subPath, query = new URLSearchParams(), body = null, headers = {}, actor, db }) {
  const req = makeMockReq(method, `/api/v1${subPath}`, body, headers);
  const res = makeMockRes();
  const scope = orgScopeService.buildActorScope(actor);
  try {
    await handler({ method, subPath, query, req, res, authContext: { actor, scope }, deps: { db } });
    return { statusCode: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
  } catch (err) {
    return { statusCode: err.statusCode || 500, body: { success: false, error: { code: err.code || 'ERROR', message: err.message } } };
  }
}

function makeStatefulBookingDb() {
  const state = {
    booking: {
      id: 'bkg-100',
      customer_id: 'cust-1',
      business_unit_id: 'bu-1',
      city_id: 'city-noida',
      zone_id: 'zone-1',
      booking_status: 'scheduled',
      work_status: 'unassigned',
      status: 'active',
      assigned_dcc_staff_id: null,
      start_date: '2026-12-20',
      contract_id: null,
    },
    occurrences: [
      { id: 'occ-100', booking_id: 'bkg-100', scheduled_date: '2026-12-20', work_status: 'unassigned', assigned_staff_id: null }
    ],
    assignments: [],
    auditLogs: [],
    staff: {
      'staff-1': { id: 'staff-1', name: 'Ravi', city_id: 'city-noida', is_active: true },
      'staff-vns': { id: 'staff-vns', name: 'Amit', city_id: 'city-vns', is_active: true }
    },
    lockChain: Promise.resolve(),
  };

  async function runQuery(sql, params = []) {
    if (sql.includes('to_regclass')) {
      return { rows: [{ ready: true }] };
    }
    if (sql.includes('FROM public.customers WHERE id = $1')) {
      return { rows: [{ id: 'cust-1', business_unit_id: 'bu-1', city_id: 'city-noida', zone_id: 'zone-1' }] };
    }
    if (sql.includes('FROM public.bookings WHERE id = $1 FOR UPDATE')) {
      return { rows: [{ ...state.booking }] };
    }
    if (sql.includes('FROM public.audit_logs') && sql.includes('idempotencyKey')) {
      const [bId, act, key] = params;
      const hit = state.auditLogs.find(
        (a) => a.entity_id === bId && a.action === act && a.after_state && a.after_state.idempotencyKey === key
      );
      return { rows: hit ? [{ id: hit.id }] : [] };
    }
    if (sql.includes('FROM public.staff WHERE id = $1')) {
      const st = state.staff[params[0]];
      return { rows: st ? [st] : [] };
    }
    if (sql.startsWith('UPDATE public.bookings')) {
      if (sql.includes("booking_status = 'assigned'")) {
        state.booking.booking_status = 'assigned';
        state.booking.work_status = 'assigned';
        state.booking.assigned_dcc_staff_id = state.booking.assigned_dcc_staff_id || params[1];
      } else if (sql.includes("booking_status = 'in_progress'")) {
        state.booking.booking_status = 'in_progress';
        state.booking.work_status = 'in_progress';
      } else if (sql.includes("booking_status = 'completed'")) {
        state.booking.status = 'completed';
        state.booking.booking_status = 'completed';
        state.booking.work_status = 'completed';
      }
      return { rows: [{ ...state.booking }] };
    }
    if (sql.includes('FROM public.work_occurrences') && sql.includes('FOR UPDATE')) {
      const active = state.occurrences.find((o) => ['unassigned', 'assigned', 'rescheduled'].includes(o.work_status));
      return { rows: active ? [{ ...active }] : [] };
    }
    if (sql.startsWith('UPDATE public.work_occurrences')) {
      const status = sql.includes("'assigned'") ? 'assigned' : sql.includes("'in_progress'") ? 'in_progress' : 'completed';
      state.occurrences.forEach((o) => {
        o.work_status = status;
        if (status === 'assigned' && params[1]) o.assigned_staff_id = params[1];
      });
      return { rows: [{ ...state.occurrences[0] }] };
    }
    if (sql.startsWith('INSERT INTO public.work_assignments')) {
      state.assignments.push({ work_occurrence_id: params[0], staff_id: params[1], assigned_by: params[2] });
      return { rows: [{ id: `wa-${state.assignments.length}` }] };
    }
    if (sql.startsWith('INSERT INTO public.audit_logs')) {
      state.auditLogs.push({
        id: `aud-${state.auditLogs.length + 1}`,
        entity_id: params[0],
        action: params[1],
        changed_by: params[2],
        before_state: JSON.parse(params[3]),
        after_state: JSON.parse(params[4])
      });
      return { rows: [{ id: `aud-${state.auditLogs.length}` }] };
    }
    if (sql.includes('COUNT(*)::int AS total_count')) {
      return { rows: [{ total_count: 1 }] };
    }
    if (sql.includes('FROM public.bookings b')) {
      return { rows: [{ ...state.booking, customer_name: 'Test', customer_phone: '9999999999' }] };
    }
    return { rows: [] };
  }

  const db = {
    isConfigured: () => true,
    query: runQuery,
    withTransaction: async (fn) => {
      let release;
      const prev = state.lockChain;
      state.lockChain = new Promise((r) => { release = r; });
      await prev;
      try {
        // Yield briefly to exercise async concurrency
        await new Promise((r) => setTimeout(r, 10));
        return await fn({ query: runQuery });
      } finally {
        release();
      }
    }
  };
  return { db, state };
}

const SUPERADMIN = { id: 'adm-1', username: 'superadmin', role: 'superadmin' };
const NOIDA_CM = { id: 'cm-1', username: 'noida_cm', role: 'city_manager', businessUnitIds: ['bu-1'], cityIds: ['city-noida'] };
const STAFF_NOIDA = { id: 'staff-1', username: 'ravi', role: 'cleaner', staffId: 'staff-1', businessUnitIds: ['bu-1'], cityIds: ['city-noida'] };
const SUPERVISOR_NOIDA = { id: 'sup-1', username: 'sup_noida', role: 'supervisor', businessUnitIds: ['bu-1'], cityIds: ['city-noida'] };

(async () => {
  console.log('\n=== Phase B1 PG Closure & Concurrency Suite ===\n');

  await test('1. assign/start/complete persist to PG with state machine, idempotency, and audit_logs', async () => {
    const { db, state } = makeStatefulBookingDb();

    // Cannot complete before start
    const badComplete = await invokeRouter(handleBookingsRoute, {
      method: 'POST', subPath: '/bkg-100/complete', actor: SUPERADMIN, db
    });
    assert.strictEqual(badComplete.statusCode, 409);
    assert.strictEqual(badComplete.body.error.code, 'INVALID_STATE_TRANSITION');

    // Cross-city staff rejected
    const badStaff = await invokeRouter(handleBookingsRoute, {
      method: 'POST', subPath: '/bkg-100/assign', body: { staffId: 'staff-vns' }, actor: NOIDA_CM, db
    });
    assert.strictEqual(badStaff.statusCode, 403);
    assert.strictEqual(badStaff.body.error.code, 'CROSS_CITY_STAFF_DENIED');

    // Assign with idempotency
    const assign1 = await invokeRouter(handleBookingsRoute, {
      method: 'POST', subPath: '/bkg-100/assign',
      body: { staffId: 'staff-1' }, headers: { 'idempotency-key': 'assign-k1' },
      actor: NOIDA_CM, db
    });
    assert.strictEqual(assign1.statusCode, 200);
    assert.strictEqual(assign1.body.data.persistenceMode, 'postgresql');
    assert.strictEqual(assign1.body.data.booking.booking_status, 'assigned');
    assert.strictEqual(state.assignments.length, 1);

    const assignReplay = await invokeRouter(handleBookingsRoute, {
      method: 'POST', subPath: '/bkg-100/assign',
      body: { staffId: 'staff-1' }, headers: { 'idempotency-key': 'assign-k1' },
      actor: NOIDA_CM, db
    });
    assert.strictEqual(assignReplay.statusCode, 200);
    assert.strictEqual(assignReplay.body.data.idempotentReplay, true);
    assert.strictEqual(state.assignments.length, 1);

    // Start + Complete
    const startRes = await invokeRouter(handleBookingsRoute, {
      method: 'POST', subPath: '/bkg-100/start', headers: { 'idempotency-key': 'start-k1' }, actor: STAFF_NOIDA, db
    });
    assert.strictEqual(startRes.statusCode, 200);
    assert.strictEqual(startRes.body.data.booking.work_status, 'in_progress');

    const compRes = await invokeRouter(handleBookingsRoute, {
      method: 'POST', subPath: '/bkg-100/complete', headers: { 'idempotency-key': 'comp-k1' }, actor: STAFF_NOIDA, db
    });
    assert.strictEqual(compRes.statusCode, 200);
    assert.strictEqual(compRes.body.data.booking.booking_status, 'completed');
    assert.strictEqual(state.auditLogs.length, 3);
  });

  await test('2. Concurrency: parallel start calls serialize on FOR UPDATE and second gets 409', async () => {
    const { db } = makeStatefulBookingDb();
    await invokeRouter(handleBookingsRoute, {
      method: 'POST', subPath: '/bkg-100/assign', body: { staffId: 'staff-1' }, actor: NOIDA_CM, db
    });

    const [r1, r2] = await Promise.all([
      invokeRouter(handleBookingsRoute, { method: 'POST', subPath: '/bkg-100/start', actor: STAFF_NOIDA, db }),
      invokeRouter(handleBookingsRoute, { method: 'POST', subPath: '/bkg-100/start', actor: STAFF_NOIDA, db }),
    ]);
    const codes = [r1.statusCode, r2.statusCode].sort();
    assert.deepStrictEqual(codes, [200, 409]);
  });

  await test('3. GET /api/v1/bookings enforces SQL-level BU/City scope & returns totalCount/pagination', async () => {
    let seenSql = '';
    let seenParams = null;
    const { db } = makeStatefulBookingDb();
    const origQuery = db.query;
    db.query = async (sql, params) => {
      if (sql.includes('FROM public.bookings b')) {
        seenSql = sql;
        seenParams = params;
      }
      return origQuery(sql, params);
    };
    const res = await invokeRouter(handleBookingsRoute, {
      method: 'GET', subPath: '', query: new URLSearchParams('limit=50&offset=10'), actor: NOIDA_CM, db
    });
    assert.strictEqual(res.statusCode, 200);
    assert(seenSql.includes('c.business_unit_id'), 'SQL must filter business_unit_id before LIMIT');
    assert(seenSql.includes('c.city_id'), 'SQL must filter city_id before LIMIT');
    assert(seenParams.includes(50) && seenParams.includes(10));
    assert.strictEqual(res.body.data.totalCount, 1);
    assert.deepStrictEqual(res.body.data.pagination, { limit: 50, offset: 10, totalCount: 1 });
  });

  await test('4. /api/v1/payroll/fuel-claims* fails closed (501 D10_FUEL_CLAIMS_DISABLED) in PG mode', async () => {
    const { db } = makeStatefulBookingDb();
    const getRes = await invokeRouter(handlePayrollRoute, { method: 'GET', subPath: '/fuel-claims', actor: SUPERADMIN, db });
    assert.strictEqual(getRes.statusCode, 501);
    assert.strictEqual(getRes.body.error.code, 'D10_FUEL_CLAIMS_DISABLED');

    const postRes = await invokeRouter(handlePayrollRoute, { method: 'POST', subPath: '/fuel-claims', body: {}, actor: SUPERADMIN, db });
    assert.strictEqual(postRes.statusCode, 501);
    assert.strictEqual(postRes.body.error.code, 'D10_FUEL_CLAIMS_DISABLED');
  });

  await test('5. CWP_V1_PG_GUARD warn mode allows & strict mode blocks unconfigured DB without process.exit', async () => {
    const prevGuard = process.env.CWP_V1_PG_GUARD;
    const unconfiguredDb = { isConfigured: () => false };

    process.env.CWP_V1_PG_GUARD = 'warn';
    const req1 = makeMockReq('GET', '/api/v1/auth/session');
    const res1 = makeMockRes();
    await handleApiV1Request(req1, res1, new URL('http://localhost/api/v1/auth/session'), {
      resolveAuthContext: async () => ({ actor: SUPERADMIN }),
      deps: { db: unconfiguredDb }
    });
    assert.strictEqual(res1.statusCode, 200);

    process.env.CWP_V1_PG_GUARD = 'strict';
    const req2 = makeMockReq('GET', '/api/v1/auth/session');
    const res2 = makeMockRes();
    await handleApiV1Request(req2, res2, new URL('http://localhost/api/v1/auth/session'), {
      resolveAuthContext: async () => ({ actor: SUPERADMIN }),
      deps: { db: unconfiguredDb }
    });
    assert.strictEqual(res2.statusCode, 503);
    assert.strictEqual(JSON.parse(res2.body).error.code, 'PG_REQUIRED');

    if (prevGuard === undefined) delete process.env.CWP_V1_PG_GUARD;
    else process.env.CWP_V1_PG_GUARD = prevGuard;
  });

  console.log(`\nB1 Suite Summary: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
})();
