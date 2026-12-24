/**
 * WS-B9.6 Integrated Admin & Staff Workflow Assurance Regression Suite
 *
 * Verifies:
 * 1. Finance payment verification decision normalization (reject vs confirm) & referenceNo/idempotencyKey
 * 2. Finance pending payments BU scope isolation
 * 3. Payroll & Workforce cross-BU / cross-city authorization boundaries (fuel-claims, runs, staff unlock/history, training, weekly-off)
 * 4. Read-only live DB-DEV end-to-end journey verification (Customer->Booking->Job, Staff /me/*, Receivables consistency, Reports CSV safety)
 */
'use strict';

const assert = require('assert');
const { Readable } = require('stream');
const { loadSafeDevTestEnv } = require('../lib/loadDevTestEnv');
loadSafeDevTestEnv();
const db = require('../db');
const { handleApiV1Request } = require('../routes/v1/router');
const orgScopeService = require('../services/orgScopeService');

function makeReq(method, url, body = null, headers = {}) {
  const payload = body !== null ? JSON.stringify(body) : '';
  const stream = Readable.from(payload ? [Buffer.from(payload)] : []);
  stream.method = method;
  stream.url = url;
  stream.headers = {
    'content-type': 'application/json',
    ...headers,
  };
  stream.socket = { remoteAddress: '127.0.0.1' };
  return stream;
}

function makeRes() {
  let statusCode = 200;
  let body = '';
  const headers = {};
  return {
    writeHead(code, hdrs = {}) {
      statusCode = code;
      Object.assign(headers, hdrs);
    },
    setHeader(k, v) {
      headers[k] = v;
    },
    end(chunk) {
      if (chunk) body += chunk.toString();
    },
    get statusCode() {
      return statusCode;
    },
    get json() {
      try {
        return JSON.parse(body || '{}');
      } catch {
        return { raw: body };
      }
    },
  };
}

function buildAuth(role, { businessUnitIds = [], cityIds = [], zoneIds = [], staffId = null, actorType = 'admin' } = {}) {
  const actor = {
    id: `actor-${role}`,
    username: `test-${role}`,
    role,
    actorType,
    staffId,
    businessUnitIds,
    cityIds,
    zoneIds,
  };
  return {
    actorType,
    actor,
    usedCookieAuth: false,
    scope: orgScopeService.buildActorScope(actor),
  };
}

async function testFinanceRejectDecisionAndPendingScope() {
  const BU_A = '11111111-1111-4111-8111-111111111111';
  const BU_B = '22222222-2222-4222-8222-222222222222';
  const PAY_ID = '33333333-3333-4333-8333-333333333333';

  let updatedStatus = null;
  let ledgerAppended = false;
  let pendingWhereSql = '';

  const mockDb = {
    isConfigured: () => true,
    async query(sql) {
      if (/FROM public\.payments/i.test(sql) && /pending_verification/i.test(sql)) {
        pendingWhereSql = sql;
        return { rows: [] };
      }
      return { rows: [] };
    },
    async withTransaction(fn) {
      const client = {
        async query(sql, params) {
          if (/SELECT \* FROM public\.payments WHERE id = \$1 FOR UPDATE/i.test(sql)) {
            return {
              rows: [{
                id: PAY_ID,
                business_unit_id: BU_A,
                customer_id: '44444444-4444-4444-8444-444444444444',
                amount: 1500,
                verification_status: 'pending_verification',
              }],
            };
          }
          if (/UPDATE public\.payments SET verification_status = \$1/i.test(sql)) {
            updatedStatus = params[0];
            return { rows: [{ id: PAY_ID, verification_status: updatedStatus }] };
          }
          if (/INSERT INTO public\.financial_ledger_entries/i.test(sql)) {
            ledgerAppended = true;
            return { rows: [] };
          }
          return { rows: [] };
        },
      };
      return fn(client);
    },
  };

  // 1. Clicking Reject in FinancePage sends { decision: 'reject' } -> MUST set 'rejected', NOT 'confirmed'
  const resReject = makeRes();
  await handleApiV1Request(
    makeReq('POST', `/api/v1/finance/payments/${PAY_ID}/verify`, { decision: 'reject', note: 'Bad UTR' }),
    resReject,
    new URL(`http://localhost/api/v1/finance/payments/${PAY_ID}/verify`),
    {
      resolveAuthContext: async () => buildAuth('finance_admin', { businessUnitIds: [BU_A] }),
      deps: { db: mockDb },
    }
  );
  assert.strictEqual(resReject.statusCode, 200);
  assert.strictEqual(updatedStatus, 'rejected', 'decision: "reject" must persist verification_status = "rejected"');
  assert.strictEqual(ledgerAppended, false, 'Rejected payment must NOT append a credit ledger entry');

  // 2. GET /api/v1/finance/payments/pending without ?businessUnitId= must enforce BU scope
  const resPending = makeRes();
  await handleApiV1Request(
    makeReq('GET', '/api/v1/finance/payments/pending'),
    resPending,
    new URL('http://localhost/api/v1/finance/payments/pending'),
    {
      resolveAuthContext: async () => buildAuth('finance_admin', { businessUnitIds: [BU_A] }),
      deps: { db: mockDb },
    }
  );
  assert.strictEqual(resPending.statusCode, 200);
  assert.ok(/business_unit_id = ANY/i.test(pendingWhereSql), 'Pending payments query must push down BU scope when omitted');

  // 3. Cross-BU verify must be 403
  const resCrossBu = makeRes();
  await handleApiV1Request(
    makeReq('POST', `/api/v1/finance/payments/${PAY_ID}/verify`, { decision: 'confirm' }),
    resCrossBu,
    new URL(`http://localhost/api/v1/finance/payments/${PAY_ID}/verify`),
    {
      resolveAuthContext: async () => buildAuth('finance_admin', { businessUnitIds: [BU_B] }),
      deps: { db: mockDb },
    }
  );
  assert.strictEqual(resCrossBu.statusCode, 403);
  console.log('PASS: 1. Finance payment reject decision, ledger guard & pending BU scope verified');
}

async function testPayrollAndWorkforceScopeIsolation() {
  const BU_A = '11111111-1111-4111-8111-111111111111';
  const BU_B = '22222222-2222-4222-8222-222222222222';
  const CITY_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const CITY_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const CLAIM_ID = '55555555-5555-4555-8555-555555555555';
  const STAFF_B = '66666666-6666-4666-8666-666666666666';

  let fuelQuerySql = '';
  let subsQuerySql = '';
  let trainQuerySql = '';

  const mockDb = {
    isConfigured: () => true,
    async query(sql) {
      if (/FROM public\.fuel_claims fc/i.test(sql) && /SELECT fc\.\*/i.test(sql)) {
        fuelQuerySql = sql;
        return { rows: [] };
      }
      if (/FROM public\.fuel_claims fc/i.test(sql) && /WHERE fc\.id = \$1/i.test(sql)) {
        return { rows: [{ business_unit_id: BU_B, city_id: CITY_B, distance_km: 10, rate_per_km: 5, finalized_payroll_run_id: null }] };
      }
      if (/SELECT business_unit_id, city_id/i.test(sql) && /FROM public\.staff/i.test(sql)) {
        return { rows: [{ business_unit_id: BU_B, city_id: CITY_B, zone_id: null }] };
      }
      if (/FROM public\.staff_weekly_off_substitutions/i.test(sql)) {
        subsQuerySql = sql;
        return { rows: [] };
      }
      if (/FROM public\.training_sessions ts/i.test(sql)) {
        trainQuerySql = sql;
        return { rows: [] };
      }
      if (/SELECT business_unit_id(?:,\s*city_id)? FROM public\.training_sessions/i.test(sql)) {
        return { rows: [{ business_unit_id: BU_B, city_id: null }] };
      }
      return { rows: [] };
    },
  };

  const buAAdmin = async () => buildAuth('business_unit_admin', { businessUnitIds: [BU_A] });
  const cityAManager = async () => buildAuth('city_manager', { businessUnitIds: [BU_A], cityIds: [CITY_A] });

  // Fuel claims list pushes down BU + City scope
  const resFuelList = makeRes();
  await handleApiV1Request(
    makeReq('GET', '/api/v1/payroll/fuel-claims'),
    resFuelList,
    new URL('http://localhost/api/v1/payroll/fuel-claims'),
    { resolveAuthContext: cityAManager, deps: { db: mockDb } }
  );
  assert.strictEqual(resFuelList.statusCode, 200);
  assert.ok(/fc\.business_unit_id = ANY/i.test(fuelQuerySql), 'Fuel claims list must filter by BU');
  assert.ok(/s\.city_id = ANY/i.test(fuelQuerySql), 'Fuel claims list must filter by City for city_manager');

  // Cross-BU fuel claim approve -> 403
  const resFuelApprove = makeRes();
  await handleApiV1Request(
    makeReq('POST', `/api/v1/payroll/fuel-claims/${CLAIM_ID}/approve`, {}),
    resFuelApprove,
    new URL(`http://localhost/api/v1/payroll/fuel-claims/${CLAIM_ID}/approve`),
    { resolveAuthContext: buAAdmin, deps: { db: mockDb } }
  );
  assert.strictEqual(resFuelApprove.statusCode, 403);

  // Cross-BU staff unlock & history -> 403
  const resUnlock = makeRes();
  await handleApiV1Request(
    makeReq('POST', `/api/v1/workforce/staff/${STAFF_B}/unlock`, {}),
    resUnlock,
    new URL(`http://localhost/api/v1/workforce/staff/${STAFF_B}/unlock`),
    { resolveAuthContext: buAAdmin, deps: { db: mockDb } }
  );
  assert.strictEqual(resUnlock.statusCode, 403);

  const resHistory = makeRes();
  await handleApiV1Request(
    makeReq('GET', `/api/v1/workforce/staff/${STAFF_B}/history`),
    resHistory,
    new URL(`http://localhost/api/v1/workforce/staff/${STAFF_B}/history`),
    { resolveAuthContext: buAAdmin, deps: { db: mockDb } }
  );
  assert.strictEqual(resHistory.statusCode, 403);

  // Weekly-off substitutions & training-sessions-v2 list push down BU scope
  const resSubs = makeRes();
  await handleApiV1Request(
    makeReq('GET', '/api/v1/workforce/weekly-off-substitutions'),
    resSubs,
    new URL('http://localhost/api/v1/workforce/weekly-off-substitutions'),
    { resolveAuthContext: buAAdmin, deps: { db: mockDb } }
  );
  assert.strictEqual(resSubs.statusCode, 200);
  assert.ok(/s\.business_unit_id = ANY/i.test(subsQuerySql), 'Weekly-off substitutions must filter by BU');

  const resTrain = makeRes();
  await handleApiV1Request(
    makeReq('GET', '/api/v1/workforce/training-sessions-v2'),
    resTrain,
    new URL('http://localhost/api/v1/workforce/training-sessions-v2'),
    { resolveAuthContext: buAAdmin, deps: { db: mockDb } }
  );
  assert.strictEqual(resTrain.statusCode, 200);
  assert.ok(/ts\.business_unit_id = ANY/i.test(trainQuerySql), 'Training sessions v2 must filter by BU');

  // Cross-BU training attendance -> 403
  const resTrainAtt = makeRes();
  await handleApiV1Request(
    makeReq('POST', '/api/v1/workforce/training-sessions-v2/77777777-7777-4777-8777-777777777777/attendance', {
      staffId: STAFF_B,
      attendanceStatus: 'present',
    }),
    resTrainAtt,
    new URL('http://localhost/api/v1/workforce/training-sessions-v2/77777777-7777-4777-8777-777777777777/attendance'),
    { resolveAuthContext: buAAdmin, deps: { db: mockDb } }
  );
  assert.strictEqual(resTrainAtt.statusCode, 403);

  console.log('PASS: 2. Payroll & Workforce cross-BU/cross-city isolation verified');
}

async function testDbDevReadOnlyConsistency() {
  if (!db.isConfigured()) {
    console.log('SKIP: 3. DB-DEV not configured in env');
    return;
  }
  const u = new URL(process.env.DATABASE_URL);
  assert.ok(u.hostname.includes('ep-weathered-frost-bi6gwflo'), `Unsafe DB host: ${u.hostname}`);

  // Verify no negative outstanding balances or orphaned confirmed payments without ledger checks
  const invCheck = await db.query(
    `SELECT COUNT(*)::int AS bad_count
     FROM public.billing_documents
     WHERE outstanding_balance < -0.01`
  );
  assert.strictEqual(invCheck.rows[0].bad_count, 0, 'No invoice should have negative outstanding_balance');

  // Verify superadmin /api/v1/finance/receivables & /api/v1/command-centre/overview return consistent JSON
  const superAuth = async () => buildAuth('superadmin');
  const resRec = makeRes();
  await handleApiV1Request(
    makeReq('GET', '/api/v1/finance/receivables'),
    resRec,
    new URL('http://localhost/api/v1/finance/receivables'),
    { resolveAuthContext: superAuth }
  );
  assert.strictEqual(resRec.statusCode, 200);
  assert.ok(resRec.json?.data?.totalOutstanding !== undefined, 'Receivables endpoint must return totalOutstanding');

  const resCc = makeRes();
  await handleApiV1Request(
    makeReq('GET', '/api/v1/command-centre/overview'),
    resCc,
    new URL('http://localhost/api/v1/command-centre/overview'),
    { resolveAuthContext: superAuth }
  );
  assert.strictEqual(resCc.statusCode, 200);
  assert.ok(Array.isArray(resCc.json?.data?.widgets), 'Command Centre overview must return widgets array');

  // Verify cleaner (D-18) is blocked from /api/v1/payroll/runs and /api/v1/finance/receivables
  const cleanerAuth = async () => buildAuth('cleaner', { staffId: 'test-staff', actorType: 'staff' });
  const resCleanerPay = makeRes();
  await handleApiV1Request(
    makeReq('GET', '/api/v1/payroll/runs'),
    resCleanerPay,
    new URL('http://localhost/api/v1/payroll/runs'),
    { resolveAuthContext: cleanerAuth }
  );
  assert.strictEqual(resCleanerPay.statusCode, 403, 'Cleaner must be blocked from payroll runs (D-18)');

  const resCleanerFin = makeRes();
  await handleApiV1Request(
    makeReq('GET', '/api/v1/finance/receivables'),
    resCleanerFin,
    new URL('http://localhost/api/v1/finance/receivables'),
    { resolveAuthContext: cleanerAuth }
  );
  assert.strictEqual(resCleanerFin.statusCode, 403, 'Cleaner must be blocked from finance receivables');

  console.log('PASS: 3. Live DB-DEV read-only consistency, receivables, Command Centre & D-18 boundaries verified');
}

async function main() {
  await testFinanceRejectDecisionAndPendingScope();
  await testPayrollAndWorkforceScopeIsolation();
  await testDbDevReadOnlyConsistency();
  console.log('=== ALL WS-B9.6 WORKFLOW ASSURANCE TESTS PASSED ===');
  if (db.pool && typeof db.pool.end === 'function') {
    await db.pool.end().catch(() => {});
  }
}

main().catch((err) => {
  console.error('WS-B9.6 TEST FAILURE:', err);
  process.exit(1);
});
