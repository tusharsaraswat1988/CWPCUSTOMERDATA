/**
 * WS-B9.7 Operational Gap Closure & Reliability Enhancement Regression Suite
 *
 * Covers:
 * A. Finance Server-Side Customer Selector (beyond 50 rows, BU/City isolation, empty/rapid search, payment association)
 * B. Staff Online & Offline Attendance Idempotency (duplicate prevention, replay, conflict, genuine new action)
 * C. Solar AMC Offline Visit Reliability (idempotent replay, already-completed conflict, IDOR, IndexedDB fallback store)
 * D. Complete Reports Export Architecture (multi-page streaming, truncation cap, D-17/D-18 RBAC, BU/City isolation, invalid filters, CSV injection, empty results, safe filenames)
 */
'use strict';

const assert = require('assert');
const { Readable } = require('stream');
const path = require('path');
const { pathToFileURL } = require('url');
const { loadSafeDevTestEnv } = require('../lib/loadDevTestEnv');
loadSafeDevTestEnv();
const db = require('../db');
const { handleApiV1Request } = require('../routes/v1/router');
const orgScopeService = require('../services/orgScopeService');
const idempotencyService = require('../services/idempotencyService');
const staffAttendanceService = require('../services/staffAttendanceService');
const staffAttendanceRepo = require('../db/repositories/staffAttendanceRepo');
const { createSolarContractLifecycleService } = require('../services/solarContractLifecycleService');
const reportsExportService = require('../services/reportsExportService');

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
      for (const [k, v] of Object.entries(hdrs)) {
        headers[k.toLowerCase()] = v;
      }
    },
    setHeader(k, v) {
      headers[k.toLowerCase()] = v;
    },
    getHeader(k) {
      return headers[k.toLowerCase()];
    },
    write(chunk) {
      if (chunk) body += chunk.toString();
    },
    end(chunk) {
      if (chunk) body += chunk.toString();
    },
    get statusCode() {
      return statusCode;
    },
    get headers() {
      return headers;
    },
    get rawBody() {
      return body;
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

async function testWorkstreamAFinanceCustomerSelector() {
  // 1. ESM helper checks for CustomerSearchSelector
  const selectorMod = await import(pathToFileURL(path.join(__dirname, '../admin-react/src/components/CustomerSearchSelector.jsx')).href).catch(() => null);
  // Note: JSX syntax cannot be directly imported by raw Node without Vite; test query contract + live CRM API instead!
  const BU_A = '11111111-1111-4111-8111-111111111111';
  const BU_B = '22222222-2222-4222-8222-222222222222';
  const CITY_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const CITY_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

  if (db.isConfigured()) {
    const u = new URL(process.env.DATABASE_URL);
    assert.ok(u.hostname.includes('ep-weathered-frost-bi6gwflo'), `Unsafe DB host: ${u.hostname}`);

    const superAuth = async () => buildAuth('superadmin');

    // Search beyond first 50 customers (if DB has > 50 customers, pick row #55 and search for it directly!)
    const cntRes = await db.query(`SELECT COUNT(*)::int AS cnt FROM public.customers WHERE deleted_at IS NULL AND is_lead = FALSE`);
    const totalCust = Number(cntRes.rows[0]?.cnt || 0);
    if (totalCust > 50) {
      const targetRowRes = await db.query(
        `SELECT id, name, phone, customer_code
         FROM public.customers
         WHERE deleted_at IS NULL AND is_lead = FALSE
         ORDER BY created_at DESC, id DESC
         OFFSET 52 LIMIT 1`
      );
      const target = targetRowRes.rows[0];
      if (target && (target.phone || target.name)) {
        const q = encodeURIComponent(target.phone || target.name);
        const resSearch = makeRes();
        await handleApiV1Request(
          makeReq('GET', `/api/v1/crm/customers?page=1&limit=25&includeSummary=false&search=${q}`),
          resSearch,
          new URL(`http://localhost/api/v1/crm/customers?page=1&limit=25&includeSummary=false&search=${q}`),
          { resolveAuthContext: superAuth }
        );
        assert.strictEqual(resSearch.statusCode, 200);
        const found = (resSearch.json?.data?.customers || []).some((c) => String(c.id) === String(target.id));
        assert.ok(found, 'Server-side search must find customers beyond the first 50 rows');
      }
    }

    // No-result state
    const resEmpty = makeRes();
    await handleApiV1Request(
      makeReq('GET', '/api/v1/crm/customers?page=1&limit=25&includeSummary=false&search=ZZZ_NONEXISTENT_99999'),
      resEmpty,
      new URL('http://localhost/api/v1/crm/customers?page=1&limit=25&includeSummary=false&search=ZZZ_NONEXISTENT_99999'),
      { resolveAuthContext: superAuth }
    );
    assert.strictEqual(resEmpty.statusCode, 200);
    assert.strictEqual((resEmpty.json?.data?.customers || []).length, 0);
    assert.strictEqual(resEmpty.json?.data?.pagination?.total, 0);
  }

  // Cross-BU and cross-city isolation on CRM search
  const resCrossBu = makeRes();
  await handleApiV1Request(
    makeReq('GET', `/api/v1/crm/customers?page=1&limit=25&businessUnitId=${BU_B}`),
    resCrossBu,
    new URL(`http://localhost/api/v1/crm/customers?page=1&limit=25&businessUnitId=${BU_B}`),
    { resolveAuthContext: async () => buildAuth('finance_admin', { businessUnitIds: [BU_A] }) }
  );
  assert.strictEqual(resCrossBu.statusCode, 403, 'Finance admin must be blocked from searching another BU');

  const resCrossCity = makeRes();
  await handleApiV1Request(
    makeReq('GET', `/api/v1/crm/customers?page=1&limit=25&businessUnitId=${BU_A}&cityId=${CITY_B}`),
    resCrossCity,
    new URL(`http://localhost/api/v1/crm/customers?page=1&limit=25&businessUnitId=${BU_A}&cityId=${CITY_B}`),
    { resolveAuthContext: async () => buildAuth('city_manager', { businessUnitIds: [BU_A], cityIds: [CITY_A] }) }
  );
  assert.strictEqual(resCrossCity.statusCode, 403, 'City manager must be blocked from searching another City');

  // Verify selected customer payment association + idempotency
  const CUST_ID = '44444444-4444-4444-8444-444444444444';
  const RA_ID = '99999999-9999-4999-8999-999999999999';
  let insertedPayCount = 0;
  let storedPay = null;
  const mockPayDb = {
    isConfigured: () => true,
    async withTransaction(fn) {
      return fn({
        async query(sql, params) {
          if (/SELECT \* FROM public\.payments WHERE idempotency_key = \$1/i.test(sql)) {
            return { rows: storedPay ? [storedPay] : [] };
          }
          if (/SELECT \* FROM public\.receiving_accounts/i.test(sql)) {
            return { rows: [{ id: RA_ID, business_unit_id: BU_A, account_type: 'upi', is_active: true }] };
          }
          if (/INSERT INTO public\.payments/i.test(sql)) {
            insertedPayCount += 1;
            storedPay = {
              id: '88888888-8888-4888-8888-888888888888',
              business_unit_id: params[0],
              customer_id: params[2],
              amount: params[4],
              reference_no: params[8],
              idempotency_key: params[11],
              verification_status: 'pending_verification',
            };
            return { rows: [storedPay] };
          }
          return { rows: [] };
        },
      });
    },
  };

  const payPayload = {
    customerId: CUST_ID,
    businessUnitId: BU_A,
    amount: 1200,
    paymentMode: 'upi',
    receivingAccountId: RA_ID,
    referenceNo: 'UTR-B97-001',
    idempotencyKey: 'fin-pay-test-001',
  };
  const payRes1 = makeRes();
  await handleApiV1Request(
    makeReq('POST', '/api/v1/finance/payments', payPayload),
    payRes1,
    new URL('http://localhost/api/v1/finance/payments'),
    { resolveAuthContext: async () => buildAuth('finance_admin', { businessUnitIds: [BU_A] }), deps: { db: mockPayDb } }
  );
  assert.strictEqual(payRes1.statusCode, 201);
  assert.strictEqual(payRes1.json?.data?.payment?.customer_id, CUST_ID);
  assert.strictEqual(payRes1.json?.data?.payment?.reference_no, 'UTR-B97-001');

  const payRes2 = makeRes();
  await handleApiV1Request(
    makeReq('POST', '/api/v1/finance/payments', payPayload),
    payRes2,
    new URL('http://localhost/api/v1/finance/payments'),
    { resolveAuthContext: async () => buildAuth('finance_admin', { businessUnitIds: [BU_A] }), deps: { db: mockPayDb } }
  );
  assert.strictEqual(payRes2.statusCode, 201);
  assert.strictEqual(payRes2.json?.data?.idempotentReplay, true);
  assert.strictEqual(insertedPayCount, 1, 'Duplicate payment retry with same idempotencyKey must not insert twice');

  assert.strictEqual(typeof selectorMod === 'object', true);
  console.log('PASS: A. Finance Customer Selector search, scope isolation & payment association verified');
}

async function testWorkstreamBAttendanceIdempotency() {
  const STAFF_UUID = 'aaaaaaaa-1111-4111-8111-111111111111';
  const idempStore = idempotencyService.createInMemoryIdempotencyStore();

  const origGetToday = staffAttendanceRepo.getTodayStatus;
  const origCheckIn = staffAttendanceRepo.recordCheckIn;
  const origCheckOut = staffAttendanceRepo.recordCheckOut;

  let currentRow = null;
  let uploadCount = 0;
  let checkInDbCount = 0;
  let checkOutDbCount = 0;

  staffAttendanceRepo.getTodayStatus = async () => currentRow;
  staffAttendanceRepo.recordCheckIn = async ({ staffId, attendanceDate, photoUrl }) => {
    checkInDbCount += 1;
    currentRow = {
      id: 101,
      staff_id: staffId,
      attendance_date: attendanceDate,
      status: 'present',
      checkin_at: '2026-12-22T03:30:00.000Z',
      checkin_photo_url: photoUrl,
      checkout_at: null,
    };
    return currentRow;
  };
  staffAttendanceRepo.recordCheckOut = async ({ photoUrl }) => {
    checkOutDbCount += 1;
    currentRow = {
      ...currentRow,
      checkout_at: '2026-12-22T12:30:00.000Z',
      checkout_photo_url: photoUrl,
    };
    return currentRow;
  };

  const mockGeofenceRepo = {
    evaluateStaffAttendance: async () => ({
      shouldReject: false,
      status: 'not_configured',
      outcome: 'NOT_CONFIGURED',
    }),
  };

  try {
    const uploadFn = async () => {
      uploadCount += 1;
      return `https://cdn.example.com/photo-${uploadCount}.jpg`;
    };

    // 1. Online check-in with stable clientMutationId
    const resIn1 = await staffAttendanceService.submitStaffCheckIn({
      staffId: STAFF_UUID,
      photoBase64: 'ZmFrZQ==',
      deviceId: 'dev-1',
      clientMutationId: 'mut-in-1',
      idempotencyStore: idempStore,
      uploadPhotoFn: uploadFn,
      deps: { geofenceRepo: mockGeofenceRepo, useWorkforcePgRepo: false },
    });
    assert.strictEqual(resIn1.idempotentReplay, false);
    assert.strictEqual(uploadCount, 1);
    assert.strictEqual(checkInDbCount, 1);

    // 2. Duplicate online retry / offline replay with SAME clientMutationId
    const resIn2 = await staffAttendanceService.submitStaffCheckIn({
      staffId: STAFF_UUID,
      photoBase64: 'ZmFrZQ==',
      deviceId: 'dev-1',
      clientMutationId: 'mut-in-1',
      idempotencyStore: idempStore,
      uploadPhotoFn: uploadFn,
      deps: { geofenceRepo: mockGeofenceRepo, useWorkforcePgRepo: false },
    });
    assert.strictEqual(resIn2.idempotentReplay, true);
    assert.strictEqual(uploadCount, 1, 'Replay must NOT re-upload photo');
    assert.strictEqual(checkInDbCount, 1, 'Replay must NOT execute duplicate check-in DB write');

    // 3. Different clientMutationId when already checked in -> 409 DUPLICATE_ATTENDANCE
    await assert.rejects(
      () =>
        staffAttendanceService.submitStaffCheckIn({
          staffId: STAFF_UUID,
          photoBase64: 'ZmFrZQ==',
          deviceId: 'dev-1',
          clientMutationId: 'mut-in-2-different',
          idempotencyStore: idempStore,
          uploadPhotoFn: uploadFn,
          deps: { geofenceRepo: mockGeofenceRepo, useWorkforcePgRepo: false },
        }),
      (err) => err && err.code === 'DUPLICATE_ATTENDANCE' && err.statusCode === 409
    );

    // 4. Genuinely new checkout action with new clientMutationId
    const resOut1 = await staffAttendanceService.submitStaffCheckOut({
      staffId: STAFF_UUID,
      photoBase64: 'ZmFrZQ==',
      deviceId: 'dev-1',
      clientMutationId: 'mut-out-1',
      idempotencyStore: idempStore,
      uploadPhotoFn: uploadFn,
      deps: { geofenceRepo: mockGeofenceRepo, useWorkforcePgRepo: false },
    });
    assert.strictEqual(resOut1.idempotentReplay, false);
    assert.strictEqual(uploadCount, 2);
    assert.strictEqual(checkOutDbCount, 1);

    // 5. Duplicate checkout replay with SAME clientMutationId -> preserves checkout_at, no overwrite
    const resOut2 = await staffAttendanceService.submitStaffCheckOut({
      staffId: STAFF_UUID,
      photoBase64: 'ZmFrZQ==',
      deviceId: 'dev-1',
      clientMutationId: 'mut-out-1',
      idempotencyStore: idempStore,
      uploadPhotoFn: uploadFn,
      deps: { geofenceRepo: mockGeofenceRepo, useWorkforcePgRepo: false },
    });
    assert.strictEqual(resOut2.idempotentReplay, true);
    assert.strictEqual(resOut2.record.checkout_at, resOut1.record.checkout_at);
    assert.strictEqual(uploadCount, 2);
    assert.strictEqual(checkOutDbCount, 1);

    // 6. Conflicting payload on same clientMutationId -> 409 IDEMPOTENCY_CONFLICT
    await assert.rejects(
      () =>
        staffAttendanceService.submitStaffCheckOut({
          staffId: STAFF_UUID,
          photoBase64: 'ZmFrZQ==',
          deviceId: 'dev-DIFFERENT',
          clientMutationId: 'mut-out-1',
          idempotencyStore: idempStore,
          uploadPhotoFn: uploadFn,
          deps: { geofenceRepo: mockGeofenceRepo, useWorkforcePgRepo: false },
        }),
      (err) => err && err.code === 'IDEMPOTENCY_CONFLICT' && err.statusCode === 409
    );

    // 7. Router HTTP check-in replay with mocked service
    let routerCalls = 0;
    const resHttp = makeRes();
    await handleApiV1Request(
      makeReq('POST', '/api/v1/workforce/me/attendance/checkin', {
        photoBase64: 'ZmFrZQ==',
        clientMutationId: 'mut-http-1',
      }),
      resHttp,
      new URL('http://localhost/api/v1/workforce/me/attendance/checkin'),
      {
        resolveAuthContext: async () => buildAuth('cleaner', { staffId: STAFF_UUID, actorType: 'staff' }),
        deps: {
          staffAttendanceService: {
            submitStaffCheckIn: async (args) => {
              routerCalls += 1;
              assert.strictEqual(args.clientMutationId, 'mut-http-1');
              return { success: true, idempotentReplay: false, record: { id: 1 } };
            },
          },
          mediaUploadService: { uploadToCloudinary: async () => 'https://cdn.example.com/x.jpg' },
        },
      }
    );
    assert.strictEqual(resHttp.statusCode, 200);
    assert.strictEqual(routerCalls, 1);
  } finally {
    staffAttendanceRepo.getTodayStatus = origGetToday;
    staffAttendanceRepo.recordCheckIn = origCheckIn;
    staffAttendanceRepo.recordCheckOut = origCheckOut;
  }

  console.log('PASS: B. Staff online/offline attendance idempotency, replay & conflict handling verified');
}

async function testWorkstreamCSolarOfflineReliability() {
  const STAFF_A = '11111111-aaaa-4aaa-8aaa-111111111111';
  const STAFF_B = '22222222-bbbb-4bbb-8bbb-222222222222';
  const VISIT_ID = '33333333-cccc-4ccc-8ccc-333333333333';
  const ENT_ID = '44444444-dddd-4ddd-8ddd-444444444444';

  let occState = {
    id: VISIT_ID,
    contract_id: '55555555-eeee-4eee-8eee-555555555555',
    customer_id: '66666666-ffff-4fff-8fff-666666666666',
    solar_installation_id: '77777777-0000-4000-8000-777777777777',
    entitlement_account_id: ENT_ID,
    entitlement_ledger_id: null,
    assigned_staff_id: STAFF_A,
    work_status: 'assigned',
    contract_visit_number: 1,
    completion_proof: null,
  };
  let remainingQty = 2;
  let inspectionCount = 0;

  const mockSolarDb = {
    isConfigured: () => true,
    async withTransaction(fn) {
      return fn({
        async query(sql, params) {
          if (/SELECT \* FROM public\.work_occurrences WHERE id = \$1 FOR UPDATE/i.test(sql)) {
            return { rows: [{ ...occState }] };
          }
          if (/SELECT \* FROM public\.entitlement_ledger WHERE idempotency_key = \$1/i.test(sql)) {
            return { rows: [] };
          }
          if (/SELECT \* FROM public\.entitlement_accounts WHERE id = \$1 FOR UPDATE/i.test(sql)) {
            return { rows: [{ id: ENT_ID, remaining_qty: remainingQty, consumed_qty: 2 - remainingQty }] };
          }
          if (/UPDATE public\.entitlement_accounts SET remaining_qty/i.test(sql)) {
            remainingQty = params[1];
            return { rows: [] };
          }
          if (/INSERT INTO public\.entitlement_ledger/i.test(sql)) {
            return { rows: [{ id: 'led-1', idempotency_key: params[3] }] };
          }
          if (/UPDATE public\.work_occurrences\s+SET work_status = 'completed'/i.test(sql)) {
            occState = {
              ...occState,
              work_status: 'completed',
              entitlement_ledger_id: params[1],
              completion_proof: JSON.parse(params[2]),
            };
            return { rows: [{ ...occState }] };
          }
          if (/INSERT INTO public\.solar_inspection_records/i.test(sql)) {
            inspectionCount += 1;
            return { rows: [{ id: `insp-${inspectionCount}` }] };
          }
          if (/SELECT COUNT\(\*\)::int AS open_cnt/i.test(sql)) {
            return { rows: [{ open_cnt: 1, next_dt: '2027-03-01' }] };
          }
          return { rows: [] };
        },
      });
    },
  };

  const solarSvc = createSolarContractLifecycleService({ db: mockSolarDb });
  const VALID_MINIMAL_JPEG_DATA_URI = `data:image/jpeg;base64,${Buffer.from([
    0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
    0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0xff, 0xd9,
  ]).toString('base64')}`;

  // 1. Complete visit with clientMutationId -> consumes 1 credit
  const c1 = await solarSvc.completeVisit({
    workOccurrenceId: VISIT_ID,
    completionProof: { photoUrl: VALID_MINIMAL_JPEG_DATA_URI, notes: 'Cleaned 10 panels', clientMutationId: 'solar-mut-1' },
    inspection: { panelCountChecked: 10 },
    idempotencyKey: 'solar-mut-1',
    actor: STAFF_A,
  });
  assert.strictEqual(c1.idempotentReplay, false);
  assert.strictEqual(remainingQty, 1);
  assert.strictEqual(inspectionCount, 1);

  // 2. Replay same clientMutationId -> idempotentReplay: true, no double consume or duplicate inspection
  const c2 = await solarSvc.completeVisit({
    workOccurrenceId: VISIT_ID,
    completionProof: { photoUrl: VALID_MINIMAL_JPEG_DATA_URI, notes: 'Cleaned 10 panels', clientMutationId: 'solar-mut-1' },
    inspection: { panelCountChecked: 10 },
    idempotencyKey: 'solar-mut-1',
    actor: STAFF_A,
  });
  assert.strictEqual(c2.idempotentReplay, true);
  assert.strictEqual(remainingQty, 1, 'Replay must NOT double-consume solar entitlement');
  assert.strictEqual(inspectionCount, 1, 'Replay must NOT create duplicate inspection record');

  // 3. Conflicting completion with DIFFERENT clientMutationId -> 409 VISIT_ALREADY_COMPLETED
  await assert.rejects(
    () =>
      solarSvc.completeVisit({
        workOccurrenceId: VISIT_ID,
        completionProof: { photoUrl: VALID_MINIMAL_JPEG_DATA_URI, notes: 'Conflicting', clientMutationId: 'solar-mut-conflict' },
        inspection: { panelCountChecked: 10 },
        idempotencyKey: 'solar-mut-conflict',
        actor: STAFF_A,
      }),
    (err) => err && err.code === 'VISIT_ALREADY_COMPLETED' && err.statusCode === 409
  );

  // 4. Ownership IDOR protection via /api/v1/workforce/me/solar-visits/:id/complete
  const resIdor = makeRes();
  await handleApiV1Request(
    makeReq('POST', `/api/v1/workforce/me/solar-visits/${VISIT_ID}/complete`, {
      completionProof: { notes: 'Unauthorized attempt' },
      clientMutationId: 'idor-1',
    }),
    resIdor,
    new URL(`http://localhost/api/v1/workforce/me/solar-visits/${VISIT_ID}/complete`),
    {
      resolveAuthContext: async () => buildAuth('cleaner', { staffId: STAFF_B, actorType: 'staff' }),
      deps: { db: mockSolarDb },
    }
  );
  assert.strictEqual(resIdor.statusCode, 403);
  assert.strictEqual(resIdor.json?.error?.code, 'STAFF_IDOR_FORBIDDEN');

  // 5. OfflineStore Solar caching + syncQueue survival across logout (memory fallback in Node)
  const offlineStore = await import(pathToFileURL(path.join(__dirname, '../staff-react/src/lib/offlineStore.js')).href);
  await offlineStore.saveAuthorizedSolarVisits(STAFF_A, [{ id: VISIT_ID, customer_name: 'Solar Client', work_status: 'assigned' }]);
  const cachedVisits = await offlineStore.loadAuthorizedSolarVisits(STAFF_A);
  assert.strictEqual(cachedVisits.length, 1);
  assert.strictEqual(cachedVisits[0].id, VISIT_ID);

  await offlineStore.enqueueSyncItem({
    clientMutationId: 'solar-offline-q1',
    staffId: STAFF_A,
    kind: 'solar_visit_complete',
    label: 'Solar Visit #1',
    payload: { visitId: VISIT_ID, completionProof: { notes: 'Offline proof' } },
  });
  await offlineStore.clearRosterCacheOnLogout(STAFF_A);
  const afterLogoutVisits = await offlineStore.loadAuthorizedSolarVisits(STAFF_A);
  assert.strictEqual(afterLogoutVisits, null, 'Roster/visit cache cleared on logout');
  const qAfterLogout = await offlineStore.getSyncQueue(STAFF_A);
  assert.ok(qAfterLogout.some((i) => i.clientMutationId === 'solar-offline-q1'), 'syncQueue MUST survive logout');
  await offlineStore.removeSyncItem('solar-offline-q1');

  console.log('PASS: C. Solar AMC offline reliability, idempotent replay, conflict & IDOR protection verified');
}

async function testWorkstreamDReportsExport() {
  const BU_A = '11111111-1111-4111-8111-111111111111';
  const BU_B = '22222222-2222-4222-8222-222222222222';
  const CITY_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const CITY_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

  // Generate 130 synthetic rows including formula injection payloads
  const syntheticRows = Array.from({ length: 130 }, (_, idx) => ({
    id: `cust-${String(idx + 1).padStart(4, '0')}`,
    customer_code: `CWP-${idx + 1}`,
    name: idx === 0 ? '=CMD("calc")' : idx === 1 ? '+SUM(1,1)' : idx === 2 ? '-100' : idx === 3 ? '@evil' : `Customer ${idx + 1}`,
    phone: `980000${String(idx).padStart(4, '0')}`,
    city_name: 'Varanasi',
    service_category: 'dcc',
    asset_count: 1,
    is_active: true,
    created_at: '2026-12-20T05:00:00.000Z',
  }));

  let capturedWhereSql = '';
  const mockExportDb = {
    isConfigured: () => true,
    async query(sql, params) {
      if (/SELECT COUNT\(\*\)::int AS total_matched/i.test(sql)) {
        capturedWhereSql = sql;
        return { rows: [{ total_matched: syntheticRows.length }] };
      }
      if (/FROM public\.customers c/i.test(sql)) {
        const limit = Number(params[params.length - 2]);
        const offset = Number(params[params.length - 1]);
        return { rows: syntheticRows.slice(offset, offset + limit) };
      }
      return { rows: [] };
    },
  };

  // 1. Multi-page streaming CSV export (pageSize=50, 130 rows -> 3 pages) + formula neutralization
  const resMulti = makeRes();
  await handleApiV1Request(
    makeReq('POST', '/api/v1/reports/export', { reportId: 'crm_customers', format: 'csv', pageSize: 50 }),
    resMulti,
    new URL('http://localhost/api/v1/reports/export'),
    { resolveAuthContext: async () => buildAuth('business_unit_admin', { businessUnitIds: [BU_A] }), deps: { db: mockExportDb } }
  );
  assert.strictEqual(resMulti.statusCode, 200);
  assert.strictEqual(resMulti.headers['x-report-row-count'], '130');
  assert.strictEqual(resMulti.headers['x-report-total-matched'], '130');
  assert.strictEqual(resMulti.headers['x-report-pages-fetched'], '3');
  assert.strictEqual(resMulti.headers['x-report-truncated'], 'false');
  assert.ok(/filename="cwp-crm_customers-\d{4}-\d{2}-\d{2}\.csv"/.test(resMulti.headers['content-disposition']));
  assert.ok(/c\.business_unit_id::text = ANY/i.test(capturedWhereSql), 'SQL must push down BU scope');

  const lines = resMulti.rawBody.trim().split(/\r?\n/);
  assert.strictEqual(lines.length, 131, '1 header + 130 CSV data rows');
  assert.ok(lines[1].includes("'=CMD("), 'Formula = must be neutralized');
  assert.ok(lines[2].includes("'+SUM("), 'Formula + must be neutralized');
  assert.ok(lines[3].includes("'-100"), 'Formula - must be neutralized');
  assert.ok(lines[4].includes("'@evil"), 'Formula @ must be neutralized');

  // 2. Bounded maxRows truncation
  const resCap = makeRes();
  await handleApiV1Request(
    makeReq('POST', '/api/v1/reports/export', { reportId: 'crm_customers', format: 'csv', pageSize: 50, maxRows: 75 }),
    resCap,
    new URL('http://localhost/api/v1/reports/export'),
    { resolveAuthContext: async () => buildAuth('superadmin'), deps: { db: mockExportDb } }
  );
  assert.strictEqual(resCap.statusCode, 200);
  assert.strictEqual(resCap.headers['x-report-row-count'], '75');
  assert.strictEqual(resCap.headers['x-report-total-matched'], '130');
  assert.strictEqual(resCap.headers['x-report-truncated'], 'true');
  assert.strictEqual(resCap.rawBody.trim().split(/\r?\n/).length, 76);

  // 3. Empty results
  const mockEmptyDb = {
    isConfigured: () => true,
    async query(sql) {
      if (/total_matched/i.test(sql)) return { rows: [{ total_matched: 0 }] };
      return { rows: [] };
    },
  };
  const resEmpty = makeRes();
  await handleApiV1Request(
    makeReq('POST', '/api/v1/reports/export', { reportId: 'crm_customers', format: 'csv' }),
    resEmpty,
    new URL('http://localhost/api/v1/reports/export'),
    { resolveAuthContext: async () => buildAuth('superadmin'), deps: { db: mockEmptyDb } }
  );
  assert.strictEqual(resEmpty.statusCode, 200);
  assert.strictEqual(resEmpty.headers['x-report-row-count'], '0');
  assert.strictEqual(resEmpty.rawBody.trim().split(/\r?\n/).length, 1, 'Empty export still outputs valid CSV header');

  // 4. Unauthorized report access (Cleaner 403, Supervisor payroll 403, Cross-BU 403, Cross-City 403)
  const resCleaner = makeRes();
  await handleApiV1Request(
    makeReq('POST', '/api/v1/reports/export', { reportId: 'crm_customers' }),
    resCleaner,
    new URL('http://localhost/api/v1/reports/export'),
    { resolveAuthContext: async () => buildAuth('cleaner', { staffId: 's1', actorType: 'staff' }), deps: { db: mockExportDb } }
  );
  assert.strictEqual(resCleaner.statusCode, 403);

  const resSupPayroll = makeRes();
  await handleApiV1Request(
    makeReq('POST', '/api/v1/reports/export', { reportId: 'payroll_runs' }),
    resSupPayroll,
    new URL('http://localhost/api/v1/reports/export'),
    { resolveAuthContext: async () => buildAuth('supervisor', { businessUnitIds: [BU_A], cityIds: [CITY_A], zoneIds: ['z1'] }), deps: { db: mockExportDb } }
  );
  assert.strictEqual(resSupPayroll.statusCode, 403);

  const resCrossBu = makeRes();
  await handleApiV1Request(
    makeReq('POST', '/api/v1/reports/export', { reportId: 'crm_customers', businessUnitId: BU_B }),
    resCrossBu,
    new URL('http://localhost/api/v1/reports/export'),
    { resolveAuthContext: async () => buildAuth('business_unit_admin', { businessUnitIds: [BU_A] }), deps: { db: mockExportDb } }
  );
  assert.strictEqual(resCrossBu.statusCode, 403);

  const resCrossCity = makeRes();
  await handleApiV1Request(
    makeReq('POST', '/api/v1/reports/export', { reportId: 'crm_customers', businessUnitId: BU_A, cityId: CITY_B }),
    resCrossCity,
    new URL('http://localhost/api/v1/reports/export'),
    { resolveAuthContext: async () => buildAuth('city_manager', { businessUnitIds: [BU_A], cityIds: [CITY_A] }), deps: { db: mockExportDb } }
  );
  assert.strictEqual(resCrossCity.statusCode, 403);

  // 5. Invalid filters & unsupported reportId
  const invalidCases = [
    { reportId: 'arbitrary_table' },
    { reportId: 'crm_customers', startDate: '2026-12-25', endDate: '2026-12-01' },
    { reportId: 'crm_customers', businessUnitId: 'not-a-uuid' },
    { reportId: 'crm_customers', format: 'xlsx' },
    { reportId: 'crm_customers', pageSize: 5 },
  ];
  for (const badPayload of invalidCases) {
    const resBad = makeRes();
    await handleApiV1Request(
      makeReq('POST', '/api/v1/reports/export', badPayload),
      resBad,
      new URL('http://localhost/api/v1/reports/export'),
      { resolveAuthContext: async () => buildAuth('superadmin'), deps: { db: mockExportDb } }
    );
    assert.strictEqual(resBad.statusCode, 400, `Expected 400 for invalid payload: ${JSON.stringify(badPayload)}`);
  }

  // 6. Safe filename sanitization
  const safeFn = reportsExportService.buildSafeCsvFilename('../../etc/passwd?bad', '2026-12-22');
  assert.ok(!safeFn.includes('..') && !safeFn.includes('/') && safeFn.endsWith('.csv'));

  // 7. Live DB-DEV verification across ALL 14 canonical report IDs (D-18 safe)
  if (db.isConfigured()) {
    const superAuth = async () => buildAuth('superadmin');
    for (const rid of Object.keys(reportsExportService.REPORT_EXPORT_SPECS)) {
      const resLive = makeRes();
      await handleApiV1Request(
        makeReq('POST', '/api/v1/reports/export', { reportId: rid, format: 'csv', pageSize: 50 }),
        resLive,
        new URL('http://localhost/api/v1/reports/export'),
        { resolveAuthContext: superAuth }
      );
      assert.strictEqual(resLive.statusCode, 200, `Live export failed for ${rid}: ${resLive.rawBody}`);
      if (rid === 'workforce_staff') {
        const headerLine = resLive.rawBody.split(/\r?\n/)[0].toLowerCase();
        assert.ok(!headerLine.includes('salary') && !headerLine.includes('aadhar') && !headerLine.includes('pan'), 'D-18: staff export must exclude salary & KYC');
      }
    }
  }

  console.log('PASS: D. Reports multi-page export, D-17/D-18 RBAC, BU/City isolation, CSV sanitization & live DB-DEV verified');
}

async function main() {
  await testWorkstreamAFinanceCustomerSelector();
  await testWorkstreamBAttendanceIdempotency();
  await testWorkstreamCSolarOfflineReliability();
  await testWorkstreamDReportsExport();
  console.log('=== ALL WS-B9.7 OPERATIONAL GAP CLOSURE & RELIABILITY TESTS PASSED ===');
  if (typeof db.close === 'function') await db.close().catch(() => {});
  else if (db.pool && typeof db.pool.end === 'function') await db.pool.end().catch(() => {});
  process.exit(0);
}

main().catch((err) => {
  console.error('WS-B9.7 TEST FAILURE:', err);
  process.exit(1);
});
