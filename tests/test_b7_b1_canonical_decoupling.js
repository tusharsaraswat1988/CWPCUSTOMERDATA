'use strict';

/**
 * CWP B7-B1 Canonical Backend Decoupling Verification Suite
 *
 * Verifies:
 *   1. Zero code references to authBridge / opsBridge in routes/v1/* and server.js
 *   2. All 9 /api/v1/auth/* endpoints route to authSessionService (no authBridge)
 *   3. All 4 /api/v1/workforce/me/* endpoints route to canonical services (no opsBridge)
 *   4. /api/v1/ops/dcc/reports/:id/status routes to dccExecutionService (no opsBridge)
 *   5. All 16 /api/v1/bookings/* & /special-jobs/* endpoints route to bookingLifecycleService,
 *      bookingService, and specialJobsService (no opsBridge), preserving RBAC & Staff IDOR
 *   6. /api/v1/contracts/consumables/* enforces BU/City scope filtering
 *   7. mediaUploadService rejects invalid magic bytes; server.js gates loadLocalData on !isNeonConfigured()
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { Readable } = require('stream');
const { handleApiV1Request } = require('../routes/v1/router');
const mediaUploadService = require('../services/mediaUploadService');

function createMockRes() {
  return {
    statusCode: 200,
    headers: {},
    body: '',
    headersSent: false,
    writableEnded: false,
    writeHead(status, hdrs = {}) {
      this.statusCode = status;
      Object.assign(this.headers, hdrs);
      this.headersSent = true;
    },
    setHeader(k, v) {
      this.headers[k] = v;
    },
    end(chunk) {
      if (chunk) this.body += chunk.toString();
      this.writableEnded = true;
    }
  };
}

function createMockReq(method, urlPath, bodyObj = null) {
  const raw = bodyObj !== null ? JSON.stringify(bodyObj) : '';
  const stream = Readable.from(raw ? [Buffer.from(raw, 'utf8')] : []);
  stream.method = method;
  stream.url = urlPath;
  stream.headers = { 'content-type': 'application/json' };
  stream.socket = { remoteAddress: '127.0.0.1' };
  return stream;
}

async function callV1(method, urlPath, { body = null, authContext = null, deps = {} } = {}) {
  const req = createMockReq(method, urlPath, body);
  const res = createMockRes();
  const parsedUrl = new URL(urlPath, 'http://localhost');
  const handled = await handleApiV1Request(req, res, parsedUrl, {
    resolveAuthContext: async () => authContext,
    deps
  });
  let json = {};
  try { json = JSON.parse(res.body || '{}'); } catch (_) {}
  return { handled, status: res.statusCode, json };
}

const superadminCtx = {
  actorType: 'admin',
  actor: { username: 'admin', role: 'superadmin' },
  scope: {
    actorType: 'admin',
    actorId: 'admin',
    username: 'admin',
    role: 'superadmin',
    isSuperadmin: true,
    businessUnitIds: new Set(),
    cityIds: new Set(),
    zoneIds: new Set(),
    teamIds: new Set(),
    routeIds: new Set()
  },
  usedCookieAuth: false
};

const bu1AdminCtx = {
  actorType: 'admin',
  actor: { username: 'bu1_admin', role: 'business_unit_admin', businessUnitIds: ['bu-1'] },
  scope: {
    actorType: 'admin',
    actorId: 'bu1_admin',
    username: 'bu1_admin',
    role: 'business_unit_admin',
    isSuperadmin: false,
    businessUnitIds: new Set(['bu-1']),
    cityIds: new Set(),
    zoneIds: new Set(),
    teamIds: new Set(),
    routeIds: new Set()
  },
  usedCookieAuth: false
};

const cleanerCtx = {
  actorType: 'staff',
  actor: { staffId: 'STF01', staffCode: 'STF01', role: 'cleaner' },
  scope: {
    actorType: 'staff',
    actorId: 'STF01',
    staffId: 'STF01',
    username: 'STF01',
    role: 'cleaner',
    isSuperadmin: false,
    businessUnitIds: new Set(),
    cityIds: new Set(),
    zoneIds: new Set(),
    teamIds: new Set(),
    routeIds: new Set()
  },
  usedCookieAuth: false
};

async function run() {
  let passed = 0;

  // 1. Static check: zero code references to authBridge or opsBridge
  {
    const files = [
      path.resolve(__dirname, '../server.js'),
      ...fs.readdirSync(path.resolve(__dirname, '../routes/v1'))
        .filter((f) => f.endsWith('.js'))
        .map((f) => path.resolve(__dirname, '../routes/v1', f))
    ];
    const hits = [];
    for (const file of files) {
      const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
      lines.forEach((line, idx) => {
        const trimmed = line.trim();
        if (trimmed.startsWith('//') || trimmed.startsWith('*')) return;
        if (/\b(authBridge|opsBridge)\b/.test(line)) {
          hits.push(`${path.basename(file)}:${idx + 1}`);
        }
      });
    }
    assert.deepStrictEqual(hits, [], `Unexpected bridge references: ${hits.join(', ')}`);
    console.log('  PASS: 1. Zero authBridge/opsBridge code references in routes/v1/* and server.js');
    passed++;
  }

  // 2. Auth routes delegate to authSessionService without authBridge
  {
    const called = [];
    const mockAuthSessionService = {
      getAdminCaptcha: async ({ res }) => { called.push('captcha'); res.writeHead(200); res.end('{"success":true}'); return true; },
      loginAdmin: async ({ res }) => { called.push('adminLogin'); res.writeHead(200); res.end('{"success":true}'); return true; },
      logoutAdmin: async ({ res }) => { called.push('adminLogout'); res.writeHead(200); res.end('{"success":true}'); return true; },
      loginStaff: async ({ res }) => { called.push('staffLogin'); res.writeHead(200); res.end('{"success":true}'); return true; },
      logoutStaff: async ({ res }) => { called.push('staffLogout'); res.writeHead(200); res.end('{"success":true}'); return true; },
      getAdminSecurityOverview: async ({ res }) => { called.push('secOverview'); res.writeHead(200); res.end('{"success":true}'); return true; },
      revokeAdminDevice: async ({ res }) => { called.push('revokeDevice'); res.writeHead(200); res.end('{"success":true}'); return true; },
      logoutAdminSession: async ({ res }) => { called.push('logoutSess'); res.writeHead(200); res.end('{"success":true}'); return true; },
      logoutOtherAdminSessions: async ({ res }) => { called.push('logoutOthers'); res.writeHead(200); res.end('{"success":true}'); return true; }
    };
    await callV1('POST', '/api/v1/auth/admin/captcha', { body: {}, deps: { authSessionService: mockAuthSessionService } });
    await callV1('POST', '/api/v1/auth/admin/login', { body: {}, deps: { authSessionService: mockAuthSessionService } });
    await callV1('POST', '/api/v1/auth/admin/logout', { body: {}, authContext: superadminCtx, deps: { authSessionService: mockAuthSessionService } });
    await callV1('POST', '/api/v1/auth/staff/login', { body: {}, deps: { authSessionService: mockAuthSessionService } });
    await callV1('POST', '/api/v1/auth/staff/logout', { body: {}, authContext: cleanerCtx, deps: { authSessionService: mockAuthSessionService } });
    await callV1('GET', '/api/v1/auth/admin/security-overview', { authContext: superadminCtx, deps: { authSessionService: mockAuthSessionService } });
    await callV1('POST', '/api/v1/auth/admin/devices/revoke', { body: {}, authContext: superadminCtx, deps: { authSessionService: mockAuthSessionService } });
    await callV1('POST', '/api/v1/auth/admin/sessions/logout', { body: {}, authContext: superadminCtx, deps: { authSessionService: mockAuthSessionService } });
    await callV1('POST', '/api/v1/auth/admin/sessions/logout-others', { body: {}, authContext: superadminCtx, deps: { authSessionService: mockAuthSessionService } });
    assert.deepStrictEqual(called, ['captcha', 'adminLogin', 'adminLogout', 'staffLogin', 'staffLogout', 'secOverview', 'revokeDevice', 'logoutSess', 'logoutOthers']);
    console.log('  PASS: 2. All 9 /api/v1/auth/* endpoints execute via canonical authSessionService');
    passed++;
  }

  // 3. Workforce decoupled endpoints (DCC photo, sync-completions, photo check-in/out)
  {
    const wfCalls = [];
    const deps = {
      dccExecutionService: {
        recordDailyCleanWithPhoto: async ({ staffCode }) => { wfCalls.push(`dcc:${staffCode}`); return { success: true }; }
      },
      offlineSyncService: {
        processCompletionBatch: async ({ staffCodeOrId }) => { wfCalls.push(`sync:${staffCodeOrId}`); return { success: true, results: [] }; }
      },
      staffAttendanceService: {
        submitStaffCheckIn: async ({ staffId }) => { wfCalls.push(`checkin:${staffId}`); return { success: true }; },
        submitStaffCheckOut: async ({ staffId }) => { wfCalls.push(`checkout:${staffId}`); return { success: true }; }
      },
      mediaUploadService: { uploadToCloudinary: async () => 'https://cdn.example/p.jpg' },
      realtimeEventService: { broadcastAuthoritativeSpecialJobEvent: async () => {}, broadcastAuthoritativeDailyCleanEvent: async () => {} }
    };
    const r1 = await callV1('POST', '/api/v1/workforce/me/dcc-completions', { authContext: cleanerCtx, body: { vehicleId: 'v1' }, deps });
    assert.strictEqual(r1.status, 200);
    const r2 = await callV1('POST', '/api/v1/workforce/me/sync-completions', { authContext: cleanerCtx, body: { completions: [] }, deps });
    assert.strictEqual(r2.status, 200);
    const r3 = await callV1('POST', '/api/v1/workforce/me/attendance/checkin', { authContext: cleanerCtx, body: { photoBase64: 'abc' }, deps });
    assert.strictEqual(r3.status, 200);
    const r4 = await callV1('POST', '/api/v1/workforce/me/attendance/checkout', { authContext: cleanerCtx, body: { photoBase64: 'abc' }, deps });
    assert.strictEqual(r4.status, 200);
    assert.deepStrictEqual(wfCalls, ['dcc:STF01', 'sync:STF01', 'checkin:STF01', 'checkout:STF01']);
    console.log('  PASS: 3. All 4 /api/v1/workforce/me/* endpoints decoupled from opsBridge');
    passed++;
  }

  // 4. Ops DCC override decoupled
  {
    const deps = {
      dccExecutionService: {
        overrideDailyCleanReportStatus: async ({ reportId, status }) => ({ success: true, job: { id: reportId, status } })
      }
    };
    const r = await callV1('POST', '/api/v1/ops/dcc/reports/rep-1/status', {
      authContext: superadminCtx,
      body: { status: 'completed', reason: 'Verified' },
      deps
    });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.json.data.job.id, 'rep-1');
    console.log('  PASS: 4. /api/v1/ops/dcc/reports/:id/status decoupled from opsBridge');
    passed++;
  }

  // 5. Bookings & Special Jobs all 16 endpoints decoupled + RBAC preserved
  {
    const bCalls = [];
    const deps = {
      bookingLifecycleService: {
        createBooking: async () => { bCalls.push('create'); return { success: true }; },
        updateBooking: async (id) => { bCalls.push(`update:${id}`); return { success: true }; }
      },
      bookingService: {
        getBookingCancellationPreview: async ({ bookingId }) => { bCalls.push(`preview:${bookingId}`); return { success: true }; },
        cancelAndSettleCentralBooking: async ({ bookingId }) => { bCalls.push(`cancelSettle:${bookingId}`); return { success: true }; }
      },
      specialJobsService: {
        createServiceJob: async () => { bCalls.push('createJob'); return { success: true }; },
        listSpecialJobs: async () => { bCalls.push('listJobs'); return { success: true, jobs: [] }; },
        assignSpecialJob: async () => { bCalls.push('assign'); return { success: true }; },
        reassignSpecialJob: async () => { bCalls.push('reassign'); return { success: true }; },
        rescheduleServiceJob: async () => { bCalls.push('reschedule'); return { success: true }; },
        startSpecialJob: async () => { bCalls.push('start'); return { success: true }; },
        uploadSpecialJobProofPhotos: async () => { bCalls.push('proof'); return { success: true }; },
        completeSpecialJob: async () => { bCalls.push('complete'); return { success: true }; },
        verifySpecialJob: async () => { bCalls.push('verify'); return { success: true }; },
        reopenSpecialJob: async () => { bCalls.push('reopen'); return { success: true }; },
        cancelSpecialJob: async () => { bCalls.push('cancel'); return { success: true }; },
        failServiceJob: async () => { bCalls.push('fail'); return { success: true }; }
      },
      realtimeEventService: { broadcastAdminRealtimeEvent: () => {} },
      repos: { bookings: { findById: async () => ({ id: 'b1', business_unit_id: 'bu-2' }) } }
    };

    assert.strictEqual((await callV1('POST', '/api/v1/bookings/legacy-create', { authContext: superadminCtx, body: {}, deps })).status, 200);
    assert.strictEqual((await callV1('PATCH', '/api/v1/bookings/b1', { authContext: superadminCtx, body: {}, deps })).status, 200);
    assert.strictEqual((await callV1('GET', '/api/v1/bookings/b1/cancellation-preview', { authContext: superadminCtx, deps })).status, 200);
    // Cross-BU denial on cancellation-preview
    assert.strictEqual((await callV1('GET', '/api/v1/bookings/b1/cancellation-preview', { authContext: bu1AdminCtx, deps })).status, 403);
    assert.strictEqual((await callV1('POST', '/api/v1/bookings/b1/cancel-and-settle', { authContext: superadminCtx, body: {}, deps })).status, 200);
    assert.strictEqual((await callV1('POST', '/api/v1/bookings/service-jobs', { authContext: superadminCtx, body: {}, deps })).status, 200);
    assert.strictEqual((await callV1('GET', '/api/v1/bookings/special-jobs', { authContext: superadminCtx, deps })).status, 200);
    for (const op of ['assign', 'reassign', 'reschedule', 'start', 'proof-photos', 'complete', 'verify', 'reopen', 'cancel', 'fail']) {
      assert.strictEqual((await callV1('POST', `/api/v1/bookings/special-jobs/j1/${op}`, { authContext: superadminCtx, body: {}, deps })).status, 200);
    }
    // Staff forbidden from admin-only transitions
    assert.strictEqual((await callV1('POST', '/api/v1/bookings/special-jobs/j1/verify', { authContext: cleanerCtx, body: {}, deps })).status, 403);
    assert.strictEqual(bCalls.length, 16);
    console.log('  PASS: 5. All 16 /api/v1/bookings/* & /special-jobs/* endpoints decoupled + RBAC/BU scope enforced');
    passed++;
  }

  // 6. Contracts consumables BU scope filtering
  {
    const deps = {
      bookingService: {
        getDueConsumables: async () => ({
          success: true,
          items: [
            { id: '1', business_unit_id: 'bu-1' },
            { id: '2', business_unit_id: 'bu-2' }
          ]
        })
      }
    };
    const r = await callV1('GET', '/api/v1/contracts/consumables/due', { authContext: bu1AdminCtx, deps });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.json.data.items.length, 1);
    assert.strictEqual(r.json.data.items[0].id, '1');
    console.log('  PASS: 6. /api/v1/contracts/consumables/due enforces BU scope filtering');
    passed++;
  }

  // 7. mediaUploadService rejects invalid magic bytes & server.js has retired loadLocalData/appState (B7-C)
  {
    await assert.rejects(
      () => mediaUploadService.uploadToCloudinary({ base64: Buffer.from('not-an-image').toString('base64'), mimeType: 'image/jpeg' }),
      (err) => err.statusCode === 400
    );
    const serverSrc = fs.readFileSync(path.resolve(__dirname, '../server.js'), 'utf8');
    assert.ok(!/\bloadLocalData\b/.test(serverSrc), 'Expected loadLocalData() to be retired from server.js');
    assert.ok(!/\bappState\b/.test(serverSrc), 'Expected appState to be retired from server.js');
    assert.ok(!/\bdispatchPostApiAction\b/.test(serverSrc), 'Expected dispatchPostApiAction to be retired from server.js');
    console.log('  PASS: 7. mediaUploadService magic-byte validation & B7-C server.js legacy runtime retirement verified');
    passed++;
  }

  console.log(`\nB7-B1 Canonical Decoupling Suite Summary: ${passed} passed, 0 failed.`);
}

run().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
