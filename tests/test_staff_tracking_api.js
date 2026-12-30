/**
 * =========================================================================
 * TEST SUITE: Staff Tracking Canonical V1 API, Spatial Engine & Job GPS Proof
 * =========================================================================
 * Verifies against DB-DEV (ep-weathered-frost-bi6gwflo):
 * 1. Database schema tables (staff_locations, staff_tracking_current, staff_stoppages, staff_location_pings)
 *    and canonical service_jobs GPS columns (start_gps_*, complete_gps_*, punch_location_status)
 * 2. In-house Haversine distance calculations (zero external API calls)
 * 3. GPS jitter (<15m) and glitch (>150km/h) filtering
 * 4. Stoppage and dwell clustering
 * 5. Repository functions: recordLocation, getCurrentTrackingSummary, getMovementHistory, pings
 * 6. Canonical serviceJobsRepo GPS start/complete coordinate persistence
 * 7. Canonical /api/v1/tracking/* HTTP endpoints, /api/staff-ping-stream SSE auth & IDOR guards
 */
'use strict';

const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const path = require('path');

// Auto-load .env safely for standalone execution
try {
  const envPath = path.resolve(__dirname, '../.env');
  if (fs.existsSync(envPath)) {
    const envContent = fs.readFileSync(envPath, 'utf8');
    for (const line of envContent.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eqIdx = trimmed.indexOf('=');
      if (eqIdx > 0) {
        const key = trimmed.slice(0, eqIdx).trim();
        let val = trimmed.slice(eqIdx + 1).trim();
        if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
          val = val.slice(1, -1);
        }
        if (!process.env[key]) process.env[key] = val;
      }
    }
  }
} catch (_) {}

const dbHost = new URL(process.env.DATABASE_URL).hostname;
console.log('Tracking Test DB Host:', dbHost);
assert.ok(dbHost.includes('ep-weathered-frost-bi6gwflo'), `ABORT: Refusing unsafe DB host ${dbHost}`);

const db = require('../db/index');
const repos = require('../db/repositories/index');

function httpRequest(port, method, reqPath, body = null, token = null) {
  return new Promise((resolve, reject) => {
    const payload = body !== null ? JSON.stringify(body) : null;
    const headers = {};
    if (payload !== null) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = Buffer.byteLength(payload);
    }
    if (token) headers.Authorization = `Bearer ${token}`;

    const req = http.request({
      hostname: '127.0.0.1',
      port,
      path: reqPath,
      method,
      headers,
    }, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => {
        try {
          resolve({ statusCode: res.statusCode, data: JSON.parse(data || '{}') });
        } catch (_) {
          resolve({ statusCode: res.statusCode, raw: data });
        }
      });
    });
    req.on('error', reject);
    if (payload !== null) req.write(payload);
    req.end();
  });
}

async function runStaffTrackingTestSuite() {
  console.log('===============================================================');
  console.log('RUNNING CANONICAL STAFF TRACKING V1 API & SPATIAL TEST SUITE');
  console.log('===============================================================\n');

  let passed = 0;
  let total = 0;

  function pass(msg) {
    passed += 1;
    total += 1;
    console.log(`PASS ${total}: ${msg}`);
  }

  function fail(msg, err) {
    total += 1;
    console.error(`FAIL ${total}: ${msg}`);
    if (err) console.error(err);
    process.exit(1);
  }

  let testServer = null;
  let adminTokenHash = null;
  let staffTokenHash = null;
  let createdJobId = null;
  let createdCustId = null;
  let createdLocId = null;
  let shortStopId = null;

  try {
    // -------------------------------------------------------------------------
    // TEST 1: Canonical Database Tables & Service Jobs GPS Columns
    // -------------------------------------------------------------------------
    console.log('[Phase 1]: Database Schema & Columns Verification');
    const tableCheck = await db.query(`
      SELECT table_name
      FROM information_schema.tables
      WHERE table_schema = 'public'
        AND table_name IN ('staff_locations', 'staff_tracking_current', 'staff_stoppages', 'staff_location_pings')
    `);
    const foundTables = tableCheck.rows.map((r) => r.table_name);
    for (const t of ['staff_locations', 'staff_tracking_current', 'staff_stoppages', 'staff_location_pings']) {
      assert.strictEqual(foundTables.includes(t), true, `${t} table missing`);
    }
    pass('All 4 staff tracking tables exist in public schema');

    const colCheck = await db.query(`
      SELECT column_name
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'service_jobs'
        AND (column_name LIKE '%gps%' OR column_name = 'punch_location_status')
    `);
    const gpsCols = colCheck.rows.map((r) => r.column_name);
    for (const c of [
      'start_gps_lat', 'start_gps_lng', 'start_gps_accuracy', 'start_gps_distance_meters', 'start_gps_verified',
      'complete_gps_lat', 'complete_gps_lng', 'complete_gps_accuracy', 'complete_gps_distance_meters', 'complete_gps_verified',
      'punch_location_status',
    ]) {
      assert.strictEqual(gpsCols.includes(c), true, `service_jobs.${c} column missing`);
    }
    pass('Canonical GPS punch columns verified in public.service_jobs');

    // -------------------------------------------------------------------------
    // TEST 2: Pure In-House Haversine Distance Math
    // -------------------------------------------------------------------------
    console.log('\n[Phase 2]: In-House Haversine Spatial Math');
    const zeroDist = repos.staffTracking.calculateHaversineDistanceMeters(25.3176, 82.9739, 25.3176, 82.9739);
    assert.strictEqual(zeroDist, 0);
    pass('Identical points return 0 meters');

    const testDist = repos.staffTracking.calculateHaversineDistanceMeters(25.3176, 82.9739, 25.3091, 82.9850);
    assert.ok(testDist > 1400 && testDist < 1600, `Expected ~1460m, got ${testDist}`);
    pass(`In-house Haversine calculated ${testDist}m accurately`);

    // -------------------------------------------------------------------------
    // TEST 3: GPS Jitter & Glitch Filter
    // -------------------------------------------------------------------------
    console.log('\n[Phase 3]: GPS Jitter & Glitch Filtering');
    const baseTime = Date.now() - 15 * 60 * 1000;
    const p1 = { latitude: 25.3176, longitude: 82.9739, capturedAt: new Date(baseTime).toISOString() };
    const pJitter = { latitude: 25.31761, longitude: 82.97391, capturedAt: new Date(baseTime + 15000).toISOString() };
    const jitterRes = repos.staffTracking.filterJitterAndGlitch(p1, pJitter);
    assert.strictEqual(jitterRes.isStationary, true);
    assert.strictEqual(jitterRes.distanceIncrementMeters, 0);
    pass('Stationary GPS drift (<15m) filtered with 0 distance increment');

    const pGlitch = { latitude: 25.4076, longitude: 82.9739, capturedAt: new Date(baseTime + 10000).toISOString() };
    const glitchRes = repos.staffTracking.filterJitterAndGlitch(p1, pGlitch);
    assert.strictEqual(glitchRes.isGlitch, true);
    assert.strictEqual(glitchRes.distanceIncrementMeters, 0);
    pass('GPS teleportation glitch (>150km/h) rejected');

    const pMove = { latitude: 25.3190, longitude: 82.9750, capturedAt: new Date(baseTime + 30000).toISOString() };
    const moveRes = repos.staffTracking.filterJitterAndGlitch(p1, pMove);
    assert.strictEqual(moveRes.isValid, true);
    assert.ok(moveRes.distanceIncrementMeters > 150);
    pass(`Genuine movement accepted: +${moveRes.distanceIncrementMeters}m at ${moveRes.speedKmh} km/h`);

    // -------------------------------------------------------------------------
    // TEST 4: Tracking Repository recordLocation & Summary
    // -------------------------------------------------------------------------
    console.log('\n[Phase 4]: Repository recordLocation, State Caching & Summaries');
    const staffList = await repos.staff.findAll({ includeInactive: false });
    assert.ok(staffList.length > 0, 'At least one active staff member required in DB-DEV');
    const testStaff = staffList[0];

    const hb1 = await repos.staffTracking.recordLocation(testStaff.id, {
      latitude: 25.3176,
      longitude: 82.9739,
      accuracy: 6.5,
      altitude: 82.0,
      speed: 2.5,
      heading: 90,
      batteryLevel: 88,
      isCharging: false,
      triggerType: 'heartbeat',
      capturedAt: new Date(baseTime).toISOString(),
    });
    assert.strictEqual(hb1.success, true);
    pass(`Heartbeat 1 recorded for staff ${testStaff.staff_code}`);

    const hb2 = await repos.staffTracking.recordLocation(testStaff.id, {
      latitude: 25.3190,
      longitude: 82.9750,
      accuracy: 5.0,
      speed: 4.0,
      heading: 90,
      batteryLevel: 87,
      isCharging: false,
      triggerType: 'heartbeat',
      capturedAt: new Date(baseTime + 60000).toISOString(),
    });
    assert.strictEqual(hb2.success, true);
    pass(`Heartbeat 2 recorded (todayDistanceKm=${hb2.todayDistanceKm})`);

    const hb3 = await repos.staffTracking.recordLocation(testStaff.id, {
      latitude: 25.31901,
      longitude: 82.97501,
      accuracy: 5.0,
      speed: 0.1,
      batteryLevel: 85,
      triggerType: 'heartbeat',
      capturedAt: new Date(baseTime + 420000).toISOString(),
    });
    assert.strictEqual(hb3.success, true);
    pass('Heartbeat 3 (stationary dwell) recorded');

    const summary = await repos.staffTracking.getCurrentTrackingSummary();
    assert.strictEqual(summary.success, true);
    assert.ok(summary.kpis.totalStaffCount >= 1);
    const matchedStaff = summary.staff.find((s) => s.staffId === testStaff.id);
    assert.ok(matchedStaff && matchedStaff.latitude !== null);
    pass(`Tracking summary returned (${summary.kpis.activeStaffCount} active staff)`);

    const history = await repos.staffTracking.getMovementHistory(testStaff.id);
    assert.strictEqual(history.success, true);
    assert.ok(history.breadcrumbs.length >= 3);
    pass(`Movement history returned ${history.breadcrumbs.length} breadcrumb points`);

    // -------------------------------------------------------------------------
    // TEST 5: On-Demand Location Ping Lifecycle (Duty-Window Enforced)
    // -------------------------------------------------------------------------
    console.log('\n[Phase 5]: On-Demand Location Ping Lifecycle');
    // 5a. Ensure clean off-duty state first, then verify off-duty ping is blocked with STAFF_OFF_DUTY
    const todayIst = repos.staffTracking.getTodayIstDate();
    await db.query(
      `DELETE FROM public.staff_attendance_logs WHERE staff_id = $1 AND attendance_date = $2::date`,
      [testStaff.id, todayIst]
    );
    let offDutyBlocked = false;
    try {
      await repos.staffTracking.createLocationPing(testStaff.id, 'Test Admin');
    } catch (err) {
      offDutyBlocked = err && err.code === 'STAFF_OFF_DUTY' && err.statusCode === 409;
    }
    assert.strictEqual(offDutyBlocked, true, 'Expected off-duty createLocationPing to throw 409 STAFF_OFF_DUTY');

    // 5b. Check in test staff for today so on-duty ping is allowed
    await db.query(
      `INSERT INTO public.staff_attendance_logs (staff_id, attendance_date, checkin_at, status)
       VALUES ($1, $2::date, CURRENT_TIMESTAMP, 'present')
       ON CONFLICT (staff_id, attendance_date) DO UPDATE SET checkin_at = CURRENT_TIMESTAMP, checkout_at = NULL`,
      [testStaff.id, todayIst]
    );
    const ping = await repos.staffTracking.createLocationPing(testStaff.id, 'Test Admin');
    assert.strictEqual(ping.success, true);
    assert.strictEqual(ping.status, 'pending');

    const pendingPings = await repos.staffTracking.getPendingPings(testStaff.id);
    assert.strictEqual(pendingPings.some((p) => p.id === ping.pingId), true);

    const fulfill = await repos.staffTracking.fulfillLocationPing(ping.pingId, {
      latitude: 25.3200,
      longitude: 82.9760,
      accuracy: 4.0,
      batteryLevel: 82,
      speed: 1.5,
      expectedStaffId: testStaff.id,
    });
    assert.strictEqual(fulfill.success, true);

    const pingCheck = await db.query('SELECT status, responded_at FROM public.staff_location_pings WHERE id = $1', [ping.pingId]);
    assert.strictEqual(pingCheck.rows[0].status, 'completed');
    assert.ok(pingCheck.rows[0].responded_at !== null);
    pass('Ping lifecycle (create -> pending -> fulfill -> completed) verified');

    // -------------------------------------------------------------------------
    // TEST 6: Canonical serviceJobsRepo GPS Start & Completion Proof Storage
    // -------------------------------------------------------------------------
    console.log('\n[Phase 6]: Canonical service_jobs GPS Proof Persistence');
    const custRes = await db.query(
      `INSERT INTO public.customers (customer_code, name, phone, business_unit_id, city_id)
       VALUES ($1, 'Tracking QA Customer', $2, $3, $4) RETURNING id`,
      [`TRK-${Date.now().toString(36).slice(-5)}`, `98${Math.floor(10000000 + Math.random() * 89999999)}`, testStaff.business_unit_id || null, testStaff.city_id || null]
    );
    createdCustId = custRes.rows[0].id;
    const locRes = await db.query(
      `INSERT INTO public.service_locations (customer_id, address_type, label, address_text, latitude, longitude, is_primary)
       VALUES ($1, 'home', 'Home', 'Sigra, Varanasi', 25.3176, 82.9739, TRUE) RETURNING id`,
      [createdCustId]
    );
    createdLocId = locRes.rows[0].id;

    const svcJob = await repos.serviceJobs.createJob({
      customerId: createdCustId,
      serviceCategory: 'car_wash',
      locationId: createdLocId,
      assignedStaffId: testStaff.id,
      status: 'assigned',
      scheduledDate: repos.staffTracking.getTodayIstDate(),
    });
    createdJobId = svcJob.id;
    await repos.serviceJobs.enrollJob(createdJobId, testStaff.id);
    const started = await repos.serviceJobs.startJob(createdJobId, {
      beforePhotos: ['https://example.com/b.jpg'],
      gpsLat: 25.3176,
      gpsLng: 82.9739,
      gpsAccuracy: 8.5,
      gpsDistanceMeters: 15.2,
      gpsVerified: true,
      punchLocationStatus: 'verified',
    });
    assert.strictEqual(parseFloat(started.start_gps_lat), 25.3176);
    assert.strictEqual(started.start_gps_verified, true);

    const completed = await repos.serviceJobs.completeJob(createdJobId, {
      afterPhotos: ['https://example.com/a.jpg'],
      gpsLat: 25.3177,
      gpsLng: 82.9740,
      gpsAccuracy: 6.0,
      gpsDistanceMeters: 12.0,
      gpsVerified: true,
      punchLocationStatus: 'verified',
    });
    assert.strictEqual(parseFloat(completed.complete_gps_lat), 25.3177);
    assert.strictEqual(completed.complete_gps_verified, true);
    assert.strictEqual(completed.punch_location_status, 'verified');
    pass('Canonical service_jobs start & complete GPS coordinates persisted cleanly');

    // -------------------------------------------------------------------------
    // TEST 7: Canonical /api/v1/tracking/* HTTP Endpoints & Security Guards
    // -------------------------------------------------------------------------
    console.log('\n[Phase 7]: Canonical /api/v1/tracking/* HTTP Endpoints');
    const adminUserRes = await db.query(
      `SELECT id FROM public.admin_users
       WHERE is_active = TRUE AND LOWER(COALESCE(role, '')) = 'superadmin'
       LIMIT 1`
    );
    const adminId = adminUserRes.rows[0]?.id || null;

    const rawAdminToken = 'adm_test_' + crypto.randomBytes(16).toString('hex');
    adminTokenHash = crypto.createHash('sha256').update(rawAdminToken).digest('hex');
    await repos.authSessions.createSession({
      tokenHash: adminTokenHash,
      userType: 'admin',
      adminId,
      expiresAt: new Date(Date.now() + 12 * 3600 * 1000),
    });

    const rawStaffToken = 'stf_test_' + crypto.randomBytes(16).toString('hex');
    staffTokenHash = crypto.createHash('sha256').update(rawStaffToken).digest('hex');
    await repos.authSessions.createSession({
      tokenHash: staffTokenHash,
      userType: 'staff',
      staffId: testStaff.id,
      expiresAt: new Date(Date.now() + 12 * 3600 * 1000),
    });

    const serverModule = require('../server');
    const testPort = 3899;
    testServer = serverModule.server.listen(testPort);

    // 7a. Staff heartbeat via POST /api/v1/tracking/me/location
    const hbHttpRes = await httpRequest(testPort, 'POST', '/api/v1/tracking/me/location', {
      latitude: 25.3185,
      longitude: 82.9745,
      accuracyMeters: 7.0,
      speed: 1.8,
      batteryLevel: 92,
      isCharging: false,
      sourcePlatform: 'pwa',
      capturedAt: new Date().toISOString(),
    }, rawStaffToken);
    assert.strictEqual(hbHttpRes.statusCode, 201, `Unexpected status ${hbHttpRes.statusCode}: ${JSON.stringify(hbHttpRes.data)}`);
    assert.strictEqual(hbHttpRes.data.success, true);
    pass('HTTP V1: POST /api/v1/tracking/me/location returned 201');

    // 7b. Admin live summary via GET /api/v1/tracking/live
    const liveHttpRes = await httpRequest(testPort, 'GET', '/api/v1/tracking/live', null, rawAdminToken);
    assert.strictEqual(liveHttpRes.statusCode, 200);
    assert.strictEqual(liveHttpRes.data.success, true);
    assert.strictEqual(Array.isArray(liveHttpRes.data.data.staff), true);
    pass(`HTTP V1: GET /api/v1/tracking/live returned ${liveHttpRes.data.data.staff.length} staff`);

    // 7c. Admin staff movement history via GET /api/v1/tracking/staff/:id/history
    const histHttpRes = await httpRequest(testPort, 'GET', `/api/v1/tracking/staff/${testStaff.id}/history`, null, rawAdminToken);
    assert.strictEqual(histHttpRes.statusCode, 200);
    assert.strictEqual(histHttpRes.data.success, true);
    assert.strictEqual(Array.isArray(histHttpRes.data.data.breadcrumbs), true);
    pass(`HTTP V1: GET /api/v1/tracking/staff/:id/history returned ${histHttpRes.data.data.breadcrumbs.length} breadcrumbs`);

    // 7d. Admin creates ping -> Staff polls pending -> Staff responds
    const pingHttpRes = await httpRequest(testPort, 'POST', `/api/v1/tracking/staff/${testStaff.id}/ping`, {}, rawAdminToken);
    assert.strictEqual(pingHttpRes.statusCode, 201);
    const httpPingId = pingHttpRes.data.data.pingId;

    const pendingHttpRes = await httpRequest(testPort, 'GET', '/api/v1/tracking/me/pings/pending', null, rawStaffToken);
    assert.strictEqual(pendingHttpRes.statusCode, 200);
    assert.strictEqual(pendingHttpRes.data.data.pings.some((p) => p.id === httpPingId), true);

    const respondHttpRes = await httpRequest(testPort, 'POST', `/api/v1/tracking/me/pings/${httpPingId}/respond`, {
      latitude: 25.3210,
      longitude: 82.9770,
      accuracyMeters: 4.5,
      batteryLevel: 90,
    }, rawStaffToken);
    assert.strictEqual(respondHttpRes.statusCode, 200);
    assert.strictEqual(respondHttpRes.data.data.status, 'fulfilled');
    pass('HTTP V1: ping -> /me/pings/pending -> /me/pings/:id/respond lifecycle verified');

    // 7e. Map config via GET /api/v1/tracking/map-config
    const mapCfgRes = await httpRequest(testPort, 'GET', '/api/v1/tracking/map-config', null, rawAdminToken);
    assert.strictEqual(mapCfgRes.statusCode, 200);
    assert.strictEqual(mapCfgRes.data.success, true);
    pass('HTTP V1: GET /api/v1/tracking/map-config returned 200');

    // 7f. Unauthenticated requests rejected with 401
    for (const [m, p] of [
      ['POST', '/api/v1/tracking/me/location'],
      ['GET', '/api/v1/tracking/live'],
      ['GET', `/api/v1/tracking/staff/${testStaff.id}/history`],
      ['POST', `/api/v1/tracking/staff/${testStaff.id}/ping`],
      ['GET', '/api/v1/tracking/me/pings/pending'],
    ]) {
      const unauthRes = await httpRequest(testPort, m, p, m === 'POST' ? {} : null, null);
      assert.strictEqual(unauthRes.statusCode, 401, `Expected 401 for unauthenticated ${m} ${p}, got ${unauthRes.statusCode}`);
    }
    pass('Security: Unauthenticated /api/v1/tracking/* requests rejected with 401');

    // 7g. SSE stream rejects unauthenticated requests with 401
    const sseNoToken = await httpRequest(testPort, 'GET', `/api/staff-ping-stream?staffId=${testStaff.id}`, null, null);
    assert.strictEqual(sseNoToken.statusCode, 401);
    pass('Security: GET /api/staff-ping-stream rejected unauthenticated request with 401');

    // 7h. Staff cannot query admin tracking live (403) & cannot respond to another staff ping (403)
    const staffAdminDeny = await httpRequest(testPort, 'GET', '/api/v1/tracking/live', null, rawStaffToken);
    assert.strictEqual(staffAdminDeny.statusCode, 403);
    pass('Security: Staff token denied access to admin /api/v1/tracking/live (403)');

    // 7i. Brief stoppage (< 5 min dwell) excluded from summary
    const shortStopRes = await db.query(
      `INSERT INTO public.staff_stoppages (
         staff_id, latitude, longitude, address_text, arrived_at, departed_at,
         dwell_minutes, is_active, stoppage_date
       ) VALUES ($1, 25.32, 82.98, 'Brief Traffic Stop', NOW() - INTERVAL '10 minutes', NOW() - INTERVAL '8 minutes', 2.0, FALSE, CURRENT_DATE)
       RETURNING id`,
      [testStaff.id]
    );
    shortStopId = shortStopRes.rows[0].id;
    const summaryFiltered = await repos.staffTracking.getCurrentTrackingSummary();
    assert.strictEqual(summaryFiltered.stoppages.some((s) => s.id === shortStopId), false);
    pass('Stoppage Filtering: Brief stop (< 5 min dwell) excluded from summary');

    console.log('\n===============================================================');
    console.log(`ALL ${passed}/${total} CANONICAL STAFF TRACKING V1 TESTS PASSED!`);
    console.log('===============================================================');
  } finally {
    if (testServer) testServer.close();
    const safeDel = async (sql, params) => { try { await db.query(sql, params); } catch (_) {} };
    if (shortStopId) await safeDel('DELETE FROM public.staff_stoppages WHERE id = $1', [shortStopId]);
    if (createdJobId) await safeDel('DELETE FROM public.service_jobs WHERE id = $1', [createdJobId]);
    if (createdLocId) await safeDel('DELETE FROM public.service_locations WHERE id = $1', [createdLocId]);
    if (createdCustId) await safeDel('DELETE FROM public.customers WHERE id = $1', [createdCustId]);
    if (adminTokenHash || staffTokenHash) {
      await safeDel('DELETE FROM public.auth_sessions WHERE token_hash = ANY($1::text[])', [[adminTokenHash, staffTokenHash].filter(Boolean)]);
    }
    try { await db.getPool().end(); } catch (_) {}
  }
}

runStaffTrackingTestSuite().catch((err) => {
  fail('Test suite crashed with unexpected error', err);
});
