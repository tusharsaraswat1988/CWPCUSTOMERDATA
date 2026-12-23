'use strict';

/**
 * Staff App Phase 2 Remediation Suite (REM-01..REM-10)
 * Verifies real-sized (>256 KB) photo uploads, special-job enroll lifecycle,
 * checkout-without-checkin rejection, zero runtime DDL on push, solar proof
 * upload/validation, and cleaner RBAC/IDOR containment.
 */

const assert = require('assert');
const http = require('http');
const { handleApiV1Request } = require('../routes/v1/router');
const staffAttendanceService = require('../services/staffAttendanceService');
const specialJobsService = require('../services/specialJobsService');
const staffPushService = require('../services/staffPushService');
const { createSolarContractLifecycleService } = require('../services/solarContractLifecycleService');
const mediaUploadService = require('../services/mediaUploadService');
const orgScopeService = require('../services/orgScopeService');
const repos = require('../db/repositories');
const db = require('../db');

// Valid JPEG magic bytes (FF D8 FF) padded to ~300 KB raw (~400 KB base64) so JSON body > 256 KB
function buildRealisticJpegBase64(targetRawBytes = 300 * 1024) {
  const buf = Buffer.alloc(targetRawBytes, 0xaa);
  buf[0] = 0xff;
  buf[1] = 0xd8;
  buf[2] = 0xff;
  buf[3] = 0xe0;
  return buf.toString('base64');
}

const REALISTIC_JPEG_B64 = buildRealisticJpegBase64(300 * 1024);

async function httpRequest(port, method, path, bodyObj = null) {
  const bodyStr = bodyObj ? JSON.stringify(bodyObj) : undefined;
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path,
        method,
        headers: bodyStr
          ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(bodyStr) }
          : {},
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const txt = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try { json = JSON.parse(txt); } catch {}
          resolve({ status: res.statusCode, json, text: txt });
        });
      }
    );
    req.on('error', reject);
    if (bodyStr) req.write(bodyStr);
    req.end();
  });
}

async function runTests() {
  console.log('\n=== STAFF APP PHASE 2 REMEDIATION VERIFICATION ===\n');
  let passed = 0;
  let failed = 0;

  async function test(name, fn) {
    try {
      await fn();
      console.log(`✅ PASS: ${name}`);
      passed += 1;
    } catch (err) {
      console.error(`❌ FAIL: ${name}`);
      console.error(err);
      failed += 1;
    }
  }

  const origGetTodayStatus = repos.staffAttendance.getTodayStatus;
  const origServiceJobsFindById = repos.serviceJobs.findById;
  const origServiceJobsEnroll = repos.serviceJobs.enrollJob;
  const origDbQuery = db.query;
  const origDbIsConfigured = db.isConfigured;
  const origUploadToCloudinary = mediaUploadService.uploadToCloudinary;

  const cleanerActor = {
    userType: 'staff',
    actorType: 'staff',
    staffId: '11111111-1111-4111-8111-111111111111',
    staffCode: 'STF001',
    role: 'cleaner',
  };
  const cleanerScope = orgScopeService.buildActorScope(cleanerActor);

  const server = http.createServer(async (req, res) => {
    const parsed = new URL(req.url, 'http://127.0.0.1');
    const handled = await handleApiV1Request(req, res, parsed, {
      resolveAuthContext: async () => ({
        actorType: 'staff',
        actor: cleanerActor,
        scope: cleanerScope,
        usedCookieAuth: false,
      }),
      deps: {
        db: { isConfigured: () => false },
        staffAttendanceService: {
          submitStaffCheckIn: async ({ photoBase64 }) => ({ success: true, bytes: photoBase64.length }),
          submitStaffCheckOut: async ({ photoBase64 }) => ({ success: true, bytes: photoBase64.length }),
        },
        dccExecutionService: {
          recordDailyCleanWithPhoto: async ({ payload }) => ({ success: true, bytes: payload.photoBase64.length }),
        },
        offlineSyncService: {
          processCompletionBatch: async ({ completions }) => ({
            success: true,
            results: completions.map((c) => ({ mutationId: c.clientMutationId || 'm1', status: 'synced' })),
          }),
        },
        specialJobsService: {
          enrollSpecialJob: async (jobId, body, ctx) => ({ success: true, job: { id: jobId, status: 'enrolled', staffId: ctx.staffId } }),
          startSpecialJob: async (jobId, body) => ({ success: true, job: { id: jobId, status: 'in_progress' }, photos: body.photos?.length || 0 }),
          uploadSpecialJobProofPhotos: async (jobId, body) => ({ success: true, afterPhotos: ['https://example.com/after.jpg'], count: body.photos?.length || 0 }),
          completeSpecialJob: async (jobId) => ({ success: true, job: { id: jobId, status: 'completed' } }),
        },
        attendanceService: {
          listLeaveRequests: ({ staffId }) => [{ id: 'lr-1', staffId }],
          requestLeave: ({ staffId, leaveTypeCode, startDate, endDate, reason }) => ({
            id: 'lr-new',
            staffId,
            leaveTypeCode,
            startDate,
            endDate,
            reason,
            status: 'pending',
          }),
        },
      },
    });
    if (!handled && !res.headersSent) {
      res.writeHead(404);
      res.end('Not found');
    }
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;

  try {
    // REM-01: Realistic >256 KB JPEG payload succeeds on all photo endpoints
    await test('REM-01.1 Realistic ~400 KB JSON photo payload succeeds on checkin, checkout, dcc, sync-completions, and special-jobs', async () => {
      assert(Buffer.byteLength(JSON.stringify({ photoBase64: REALISTIC_JPEG_B64 })) > 350 * 1024);

      const rIn = await httpRequest(port, 'POST', '/api/v1/workforce/me/attendance/checkin', { photoBase64: REALISTIC_JPEG_B64 });
      assert.strictEqual(rIn.status, 200);

      const rOut = await httpRequest(port, 'POST', '/api/v1/workforce/me/attendance/checkout', { photoBase64: REALISTIC_JPEG_B64 });
      assert.strictEqual(rOut.status, 200);

      const rDcc = await httpRequest(port, 'POST', '/api/v1/workforce/me/dcc-completions', { vehicleId: 'veh-1', photoBase64: REALISTIC_JPEG_B64 });
      assert.strictEqual(rDcc.status, 200);

      const rSync = await httpRequest(port, 'POST', '/api/v1/workforce/me/sync-completions', {
        completions: [{ vehicleId: 'veh-1', clientMutationId: 'mut-1', photoBase64: REALISTIC_JPEG_B64 }],
      });
      assert.strictEqual(rSync.status, 200);

      const rStart = await httpRequest(port, 'POST', '/api/v1/bookings/special-jobs/job-1/start', {
        photos: [{ base64: REALISTIC_JPEG_B64, mimeType: 'image/jpeg' }],
      });
      assert.strictEqual(rStart.status, 200);

      const rProof = await httpRequest(port, 'POST', '/api/v1/bookings/special-jobs/job-1/proof-photos', {
        photos: [{ base64: REALISTIC_JPEG_B64, mimeType: 'image/jpeg' }],
      });
      assert.strictEqual(rProof.status, 200);
    });

    await test('REM-01.2 Oversized >10 MB photo payload is still rejected with 413 PAYLOAD_TOO_LARGE', async () => {
      const huge = 'A'.repeat(10.5 * 1024 * 1024);
      const resHuge = await fetch(`http://127.0.0.1:${port}/api/v1/workforce/me/attendance/checkin`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ photoBase64: huge }),
      });
      assert.strictEqual(resHuge.status, 413);
      const jsonHuge = await resHuge.json();
      assert.strictEqual(jsonHuge.error?.code || jsonHuge.code, 'PAYLOAD_TOO_LARGE');
    });

    // REM-02: Enroll endpoint + IDOR + cleaner cancel denial
    await test('REM-02.1 POST /special-jobs/:id/enroll succeeds for owning staff & cleaner cannot cancel', async () => {
      const rEnroll = await httpRequest(port, 'POST', '/api/v1/bookings/special-jobs/job-1/enroll', {});
      assert.strictEqual(rEnroll.status, 200);
      assert.strictEqual(rEnroll.json.data.job.status, 'enrolled');

      const rCancel = await httpRequest(port, 'POST', '/api/v1/bookings/special-jobs/job-1/cancel', { reason: 'test' });
      assert.strictEqual(rCancel.status, 403);
    });

    await test('REM-02.2 specialJobsService.enrollSpecialJob enforces ownership, state, and idempotency', async () => {
      repos.serviceJobs.findById = async () => ({
        id: 'job-2',
        customer_id: 'cust-1',
        assigned_staff_id: '11111111-1111-4111-8111-111111111111',
        status: 'assigned',
      });
      repos.serviceJobs.enrollJob = async (id, staffId) => ({ id, assigned_staff_id: staffId, status: 'enrolled' });

      // Wrong staff -> 403
      await assert.rejects(
        () => specialJobsService.enrollSpecialJob('job-2', {}, { isStaff: true, staffId: '22222222-2222-4222-8222-222222222222' }),
        (err) => err.statusCode === 403 && err.code === 'STAFF_IDOR_FORBIDDEN'
      );

      // Correct staff -> enrolled
      const res = await specialJobsService.enrollSpecialJob('job-2', {}, { isStaff: true, staffId: '11111111-1111-4111-8111-111111111111' });
      assert.strictEqual(res.job.status, 'enrolled');
      assert.strictEqual(res.idempotent, false);

      // Idempotent replay when already enrolled
      repos.serviceJobs.findById = async () => ({
        id: 'job-2',
        assigned_staff_id: '11111111-1111-4111-8111-111111111111',
        status: 'enrolled',
      });
      const replay = await specialJobsService.enrollSpecialJob('job-2', {}, { isStaff: true, staffId: '11111111-1111-4111-8111-111111111111' });
      assert.strictEqual(replay.idempotent, true);
    });

    // REM-03: Checkout without Check-In rejected
    await test('REM-03 submitStaffCheckOut rejects checkout when checkin_at is missing (409 CHECKIN_REQUIRED)', async () => {
      repos.staffAttendance.getTodayStatus = async () => null;
      await assert.rejects(
        () =>
          staffAttendanceService.submitStaffCheckOut({
            staffId: 'STF001',
            photoBase64: REALISTIC_JPEG_B64,
            uploadPhotoFn: async () => 'https://example.com/out.jpg',
            deps: { db: { isConfigured: () => false } },
          }),
        (err) => err.statusCode === 409 && err.code === 'CHECKIN_REQUIRED'
      );
    });

    // REM-04: staffPushService executes zero runtime DDL
    await test('REM-04 staffPushService executes zero CREATE TABLE DDL when staff_push_subscriptions is absent', async () => {
      const queries = [];
      db.isConfigured = () => true;
      db.query = async (sql) => {
        queries.push(sql);
        if (sql.includes('to_regclass')) return { rows: [{ exists: false }] };
        return { rows: [] };
      };
      const subRes = await staffPushService.subscribe({
        staffCode: 'STF001',
        subscription: { endpoint: 'https://push.example/1', keys: { p256dh: 'k1', auth: 'a1' } },
      });
      assert.strictEqual(subRes.subscribed, false);
      assert.strictEqual(subRes.schemaPending, true);
      assert(queries.every((q) => !/CREATE\s+TABLE/i.test(q)), 'Must never execute runtime CREATE TABLE');
    });

    // REM-05: Solar visit proof uploads via mediaUploadService & rejects invalid base64
    await test('REM-05 solarContractLifecycleService.completeVisit rejects invalid photo & uploads valid base64 to URL', async () => {
      const mockClient = {
        query: async (sql) => {
          if (sql.includes('FROM public.work_occurrences WHERE id = $1')) {
            return { rows: [{ id: 'occ-1', contract_id: null, work_status: 'in_progress', entitlement_account_id: null }] };
          }
          if (sql.includes('UPDATE public.work_occurrences')) {
            return { rows: [{ id: 'occ-1', work_status: 'completed' }] };
          }
          return { rows: [{ id: 'insp-1' }] };
        },
      };
      const mockDb = {
        withTransaction: async (fn) => fn(mockClient),
      };
      const svc = createSolarContractLifecycleService({ db: mockDb });

      // Invalid base64 -> 400 INVALID_PROOF_PHOTO
      await assert.rejects(
        () =>
          svc.completeVisit({
            workOccurrenceId: 'occ-1',
            completionProof: { photoBase64: 'not-valid-image-bytes!!!', mimeType: 'image/jpeg' },
          }),
        (err) => err.statusCode === 400 && err.code === 'INVALID_PROOF_PHOTO'
      );

      // Valid JPEG base64 -> uploaded via mediaUploadService, raw base64 stripped
      let uploadedCalled = false;
      mediaUploadService.uploadToCloudinary = async () => {
        uploadedCalled = true;
        return 'https://cdn.example.com/solar_proof.jpg';
      };
      const res = await svc.completeVisit({
        workOccurrenceId: 'occ-1',
        completionProof: { photoBase64: REALISTIC_JPEG_B64, mimeType: 'image/jpeg', notes: 'Clean' },
      });
      assert.strictEqual(uploadedCalled, true);
      assert.strictEqual(res.visit.work_status, 'completed');
    });

    // REM-10: Leave requests self-scope & payroll denial
    await test('REM-10 Cleaner leave-requests enforces self-scope & payroll/advances returns 403', async () => {
      const rLeaveGet = await httpRequest(port, 'GET', '/api/v1/workforce/leave-requests?staffId=22222222-2222-4222-8222-222222222222');
      assert.strictEqual(rLeaveGet.status, 200);
      assert.strictEqual(rLeaveGet.json.data.leaveRequests[0].staffId, cleanerActor.staffId);

      const rLeavePost = await httpRequest(port, 'POST', '/api/v1/workforce/leave-requests', {
        staffId: '22222222-2222-4222-8222-222222222222',
        leaveTypeCode: 'CL',
        startDate: '2026-12-25',
        endDate: '2026-12-25',
        reason: 'Test',
      });
      assert.strictEqual(rLeavePost.status, 201);
      assert.strictEqual(rLeavePost.json.data.leaveRequest.staffId, cleanerActor.staffId);

      const rAdv = await httpRequest(port, 'GET', '/api/v1/payroll/advances');
      assert.strictEqual(rAdv.status, 403);
    });
  } finally {
    repos.staffAttendance.getTodayStatus = origGetTodayStatus;
    repos.serviceJobs.findById = origServiceJobsFindById;
    repos.serviceJobs.enrollJob = origServiceJobsEnroll;
    db.query = origDbQuery;
    db.isConfigured = origDbIsConfigured;
    mediaUploadService.uploadToCloudinary = origUploadToCloudinary;
    if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }

  console.log(`\nSUMMARY: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
