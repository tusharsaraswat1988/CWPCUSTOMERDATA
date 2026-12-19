/**
 * WS-05 PostgreSQL Integration Tests (DB-DEV Only)
 */
'use strict';

const assert = require('assert');
const { Pool } = require('pg');
const { assertSafeTestDatabaseUrl } = require('../lib/testDbGuard');
const { createGeofencePgRepo } = require('../db/repositories/geofencePgRepo');
const { createWorkforcePgRepo } = require('../db/repositories/workforcePgRepo');
const orgScopeService = require('../services/orgScopeService');

async function run() {
  const url = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL;
  const parsed = assertSafeTestDatabaseUrl(url);
  if (!parsed.host.includes('ep-royal-moon-bipdfo5t')) {
    throw new Error(`BLOCKED: Expected DB-DEV ep-royal-moon-bipdfo5t, got ${parsed.host}`);
  }

  const pool = new Pool({ connectionString: url, ssl: { rejectUnauthorized: true } });
  const dbAdapter = {
    query: (text, params) => pool.query(text, params),
    getClient: () => pool.connect(),
    withTransaction: async (fn) => {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const res = await fn(client);
        await client.query('COMMIT');
        return res;
      } catch (e) {
        await client.query('ROLLBACK');
        throw e;
      } finally {
        client.release();
      }
    },
    isConfigured: () => true
  };

  const gfRepo = createGeofencePgRepo({ db: dbAdapter });
  const wfRepo = createWorkforcePgRepo({ db: dbAdapter });

  const createdGeofenceIds = [];
  let testBuId = null;
  let testCityId = null;
  let testZoneId = null;
  let testStaffId = null;
  const testDate = '2026-12-19';

  try {
    console.log('=== WS-05 PostgreSQL Integration Tests (DB-DEV) ===');
    await gfRepo.assertReady();

    // Seed isolated test org + staff
    const buRes = await pool.query(
      `INSERT INTO public.business_units (code, name, city, state_name, state_code, legal_entity_name)
       VALUES ('WS05-TEST-BU', 'WS05 Test BU', 'TestCity', 'UP', '09', 'WS05 Test Entity')
       RETURNING id`
    );
    testBuId = buRes.rows[0].id;

    const cityRes = await pool.query(
      `INSERT INTO public.cities (code, name, business_unit_id)
       VALUES ('WS05-CITY', 'WS05 Test City', $1::uuid)
       RETURNING id`,
      [testBuId]
    );
    testCityId = cityRes.rows[0].id;

    const zoneRes = await pool.query(
      `INSERT INTO public.zones (city_id, code, name)
       VALUES ($1::uuid, 'WS05-ZONE', 'WS05 Test Zone')
       RETURNING id`,
      [testCityId]
    );
    testZoneId = zoneRes.rows[0].id;

    const staffRes = await pool.query(
      `INSERT INTO public.staff (staff_code, name, phone, business_unit_id, city_id, zone_id, status)
       VALUES ('WS05STF', 'WS05 Test Staff', '9999900005', $1::uuid, $2::uuid, $3::uuid, 'Active')
       RETURNING id`,
      [testBuId, testCityId, testZoneId]
    );
    testStaffId = staffRes.rows[0].id;

    const superScope = orgScopeService.buildActorScope({ role: 'superadmin', username: 'ws05-admin' });
    const otherBuScope = orgScopeService.buildActorScope({
      role: 'business_unit_admin',
      username: 'other-bu-admin',
      businessUnitIds: ['00000000-0000-0000-0000-000000000999']
    });

    // 1. Not configured initially
    const initialEval = await gfRepo.evaluateStaffAttendance({
      staffId: testStaffId,
      attendanceDate: testDate,
      latitude: 25.3176,
      longitude: 82.9739,
      accuracyMeters: 10,
      mode: 'checkin'
    });
    assert.strictEqual(initialEval.outcome, 'NOT_CONFIGURED');
    assert.strictEqual(initialEval.isVerified, false);

    // 2. Create BU-level geofence
    const buGf = await gfRepo.createGeofence({
      name: 'WS05 BU Fence',
      businessUnitId: testBuId,
      latitude: 25.3176,
      longitude: 82.9739,
      radiusMeters: 200,
      maxAccuracyMeters: 80,
      reason: 'WS05 PG test BU'
    }, { actor: 'ws05-admin', scope: superScope });
    createdGeofenceIds.push(buGf.id);
    assert.strictEqual(buGf.version, 1);
    assert.strictEqual(buGf.status, 'active');

    // 3. Overlap prevention at same scope
    await assert.rejects(
      () => gfRepo.createGeofence({
        name: 'WS05 BU Overlap',
        businessUnitId: testBuId,
        latitude: 25.3176,
        longitude: 82.9739,
        radiusMeters: 100,
        reason: 'Should fail overlap'
      }, { actor: 'ws05-admin', scope: superScope }),
      (err) => err.code === 'OVERLAPPING_GEOFENCE_CONFIG'
    );

    // 4. Create Zone-level geofence (takes precedence over BU!)
    const zoneGf = await gfRepo.createGeofence({
      name: 'WS05 Zone Fence',
      siteLabel: 'Zone Depot',
      businessUnitId: testBuId,
      cityId: testCityId,
      zoneId: testZoneId,
      latitude: 25.4000,
      longitude: 83.0000,
      radiusMeters: 100,
      maxAccuracyMeters: 50,
      reason: 'WS05 PG test Zone'
    }, { actor: 'ws05-admin', scope: superScope });
    createdGeofenceIds.push(zoneGf.id);

    // 5. BU isolation check (other BU admin cannot read or update)
    const otherList = await gfRepo.listGeofences({ scope: otherBuScope });
    assert.strictEqual(otherList.some((g) => g.id === zoneGf.id), false);
    await assert.rejects(
      () => gfRepo.getGeofenceById(zoneGf.id, { scope: otherBuScope }),
      (err) => err.statusCode === 403
    );

    // 6. Update Zone geofence -> increments version & creates audit event
    const updatedZoneGf = await gfRepo.updateGeofence(zoneGf.id, {
      radiusMeters: 150,
      reason: 'Widened radius'
    }, { actor: 'ws05-admin', scope: superScope });
    assert.strictEqual(updatedZoneGf.version, 2);
    assert.strictEqual(updatedZoneGf.radius_meters, 150);

    const history = await gfRepo.getGeofenceHistory(zoneGf.id, { scope: superScope });
    assert.strictEqual(history.length, 2);
    assert.strictEqual(history[0].action, 'update');
    assert.strictEqual(history[1].action, 'create');

    // 7. Attendance check-in outside Zone geofence -> rejected 422 + audit event
    await assert.rejects(
      () => wfRepo.checkIn({
        staffId: testStaffId,
        attendanceDate: testDate,
        lat: 25.3176,
        lng: 82.9739,
        accuracyMeters: 10,
        actor: 'ws05-staff'
      }),
      (err) => err.code === 'OUTSIDE_GEOFENCE' && err.statusCode === 422
    );

    // 8. Attendance check-in with poor accuracy -> rejected 422
    await assert.rejects(
      () => wfRepo.checkIn({
        staffId: testStaffId,
        attendanceDate: testDate,
        lat: 25.4000,
        lng: 83.0000,
        accuracyMeters: 120,
        actor: 'ws05-staff'
      }),
      (err) => err.code === 'LOCATION_INACCURATE' && err.statusCode === 422
    );

    // 9. Attendance check-in inside Zone geofence -> accepted & GPS_VERIFIED
    const attIn = await wfRepo.checkIn({
      staffId: testStaffId,
      attendanceDate: testDate,
      lat: 25.4001,
      lng: 83.0001,
      accuracyMeters: 15,
      actor: 'ws05-staff'
    });
    assert.strictEqual(attIn.checkinGeofenceStatus || attIn.checkin_geofence_status, 'inside');
    const logRow = await pool.query('SELECT * FROM public.staff_attendance_logs WHERE id = $1', [attIn.id]);
    assert.strictEqual(logRow.rows[0].checkin_geofence_id, zoneGf.id);
    assert.strictEqual(logRow.rows[0].checkin_geofence_outcome, 'GPS_VERIFIED');
    assert.strictEqual(logRow.rows[0].checkin_geofence_version, 2);

    // 10. Deactivate & reactivate
    const deactivated = await gfRepo.deactivateGeofence(zoneGf.id, { reason: 'Temporary pause', actor: 'ws05-admin', scope: superScope });
    assert.strictEqual(deactivated.status, 'inactive');
    assert(deactivated.deactivated_at);

    const reactivated = await gfRepo.activateGeofence(zoneGf.id, { reason: 'Resume', actor: 'ws05-admin', scope: superScope });
    assert.strictEqual(reactivated.status, 'active');
    assert.strictEqual(reactivated.deactivated_at, null);

    // 11. DB CHECK constraint verification (direct invalid SQL rejected)
    await assert.rejects(
      () => pool.query(
        `INSERT INTO public.attendance_geofences
         (name, business_unit_id, latitude, longitude, radius_meters, reason, created_by, updated_by)
         VALUES ('Bad', $1::uuid, 95, 80, 100, 'test', 't', 't')`,
        [testBuId]
      )
    );

    console.log('ALL 11 POSTGRESQL INTEGRATION TESTS PASSED.');
  } finally {
    // Cleanup all isolated test data
    if (testStaffId) {
      await pool.query('DELETE FROM public.attendance_audit_events WHERE staff_id = $1::uuid', [testStaffId]).catch(() => {});
      await pool.query('DELETE FROM public.staff_attendance_logs WHERE staff_id = $1::uuid', [testStaffId]).catch(() => {});
    }
    if (createdGeofenceIds.length > 0) {
      await pool.query('DELETE FROM public.attendance_geofence_audit_events WHERE geofence_id = ANY($1::uuid[])', [createdGeofenceIds]).catch(() => {});
      await pool.query('DELETE FROM public.attendance_geofences WHERE id = ANY($1::uuid[])', [createdGeofenceIds]).catch(() => {});
    }
    if (testStaffId) await pool.query('DELETE FROM public.staff WHERE id = $1::uuid', [testStaffId]).catch(() => {});
    if (testZoneId) await pool.query('DELETE FROM public.zones WHERE id = $1::uuid', [testZoneId]).catch(() => {});
    if (testCityId) await pool.query('DELETE FROM public.cities WHERE id = $1::uuid', [testCityId]).catch(() => {});
    if (testBuId) await pool.query('DELETE FROM public.business_units WHERE id = $1::uuid', [testBuId]).catch(() => {});
    await pool.end();
  }
}

run().catch((err) => {
  console.error('PG TEST FAILED:', err);
  process.exit(1);
});
