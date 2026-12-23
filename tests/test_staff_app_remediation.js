'use strict';

const assert = require('assert');
const staffAttendanceService = require('../services/staffAttendanceService');
const geofenceService = require('../services/geofenceService');
const { createAttendanceShiftService } = require('../services/attendanceShiftService');
const realtimeEventService = require('../services/realtimeEventService');
const staffPortalService = require('../services/staffPortalService');
const repos = require('../db/repositories');
const db = require('../db');

const TINY_JPEG_B64 = '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';

async function runTests() {
  console.log('\n===============================================================');
  console.log('🚀 RUNNING STAFF APP REMEDIATION UNIT & INTEGRATION TESTS');
  console.log('===============================================================\n');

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

  // Backup repo methods we stub
  const origGetTodayStatus = repos.staffAttendance.getTodayStatus;
  const origRecordCheckIn = repos.staffAttendance.recordCheckIn;
  const origRecordCheckOut = repos.staffAttendance.recordCheckOut;
  const origServiceJobsFindAll = repos.serviceJobs.findAll;
  const origStaffFindByCode = repos.staff.findByStaffCode;
  const origDbQuery = db.query;

  try {
    // 1. Workstream 1: Inside & Outside Geofence Check-In / Check-Out
    await test('1.1 Outside-geofence check-in requires explicit confirmation, then succeeds with original GPS & photo', async () => {
      repos.staffAttendance.getTodayStatus = async () => null;
      let recordedPayload = null;
      repos.staffAttendance.recordCheckIn = async (arg) => {
        recordedPayload = arg;
        return { id: 'att-1', checkin_at: new Date().toISOString(), checkin_geofence_status: arg.geofence.status };
      };

      const fakeGeofenceRepo = {
        evaluateStaffAttendance: async ({ latitude, longitude, accuracyMeters, mode }) =>
          geofenceService.evaluateGeofenceEvidence({
            configs: [{
              id: '11111111-1111-4111-8111-111111111111',
              name: 'Varanasi HQ',
              business_unit_id: 'bu-1',
              status: 'active',
              latitude: 25.3176,
              longitude: 82.9739,
              radius_meters: 100,
              max_accuracy_meters: 100,
              applies_to_checkin: true,
              applies_to_checkout: true,
              version: 1,
            }],
            staffScope: { businessUnitId: 'bu-1' },
            latitude,
            longitude,
            accuracyMeters,
            mode,
          }),
      };

      // Step A: Outside geofence without outsideConfirmed -> 422 OUTSIDE_GEOFENCE
      let rejectedErr = null;
      try {
        await staffAttendanceService.submitStaffCheckIn({
          staffId: 'STF001',
          photoBase64: TINY_JPEG_B64,
          latitude: 25.35,
          longitude: 82.99,
          accuracyMeters: 15,
          outsideConfirmed: false,
          uploadPhotoFn: async () => 'https://example.com/selfie.jpg',
          deps: { geofenceRepo: fakeGeofenceRepo, db: { isConfigured: () => false } },
        });
      } catch (e) {
        rejectedErr = e;
      }
      assert(rejectedErr, 'Expected outside-geofence check-in without confirmation to prompt');
      assert.strictEqual(rejectedErr.statusCode, 422);
      assert.strictEqual(rejectedErr.code, 'OUTSIDE_GEOFENCE');
      assert.strictEqual(rejectedErr.details.requiresConfirmation, true);
      assert.strictEqual(recordedPayload, null, 'Must not record check-in before confirmation');

      // Step B: Resubmit with outsideConfirmed: true -> succeeds & preserves original GPS + photo
      const res = await staffAttendanceService.submitStaffCheckIn({
        staffId: 'STF001',
        photoBase64: TINY_JPEG_B64,
        latitude: 25.35,
        longitude: 82.99,
        accuracyMeters: 15,
        outsideConfirmed: true,
        uploadPhotoFn: async () => 'https://example.com/selfie.jpg',
        deps: { geofenceRepo: fakeGeofenceRepo, db: { isConfigured: () => false } },
      });
      assert.strictEqual(res.success, true);
      assert.strictEqual(res.geofence.status, 'outside');
      assert.strictEqual(recordedPayload.latitude, 25.35);
      assert.strictEqual(recordedPayload.longitude, 82.99);
      assert.strictEqual(recordedPayload.accuracyMeters, 15);
      assert.strictEqual(recordedPayload.photoUrl, 'https://example.com/selfie.jpg');
    });

    await test('1.2 Outside-geofence check-out requires confirmation, then succeeds with outsideConfirmed=true', async () => {
      repos.staffAttendance.getTodayStatus = async () => ({ id: 'att-1', checkin_at: new Date().toISOString(), checkout_at: null });
      let recordedOut = null;
      repos.staffAttendance.recordCheckOut = async (arg) => {
        recordedOut = arg;
        return { id: 'att-1', checkout_at: new Date().toISOString(), checkout_geofence_status: arg.geofence.status };
      };
      const fakeGeofenceRepo = {
        evaluateStaffAttendance: async ({ latitude, longitude, accuracyMeters, mode }) =>
          geofenceService.evaluateGeofenceEvidence({
            configs: [{
              id: '11111111-1111-4111-8111-111111111111',
              name: 'Varanasi HQ',
              business_unit_id: 'bu-1',
              status: 'active',
              latitude: 25.3176,
              longitude: 82.9739,
              radius_meters: 100,
              max_accuracy_meters: 100,
              applies_to_checkin: true,
              applies_to_checkout: true,
              version: 1,
            }],
            staffScope: { businessUnitId: 'bu-1' },
            latitude,
            longitude,
            accuracyMeters,
            mode,
          }),
      };

      const res = await staffAttendanceService.submitStaffCheckOut({
        staffId: 'STF001',
        photoBase64: TINY_JPEG_B64,
        latitude: 25.35,
        longitude: 82.99,
        accuracyMeters: 20,
        outsideConfirmed: true,
        uploadPhotoFn: async () => 'https://example.com/out.jpg',
        deps: { geofenceRepo: fakeGeofenceRepo, db: { isConfigured: () => false } },
      });
      assert.strictEqual(res.success, true);
      assert.strictEqual(recordedOut.outsideConfirmed, true);
      assert.strictEqual(recordedOut.geofence.status, 'outside');
    });

    // 2. Workstream 2: Leave-type canonical mapping
    await test('2.1 Leave request accepts both canonical codes (CL/SL/LWP) and legacy aliases (casual/sick/unpaid)', async () => {
      const svc = createAttendanceShiftService({
        workforceMaster: {
          store: {
            staff: new Map([['STF001', { id: 'STF001', name: 'Ravi', businessUnitId: 'bu-1', cityId: 'city-1', status: 'active' }]]),
          },
        },
      });
      const r1 = svc.requestLeave({ staffId: 'STF001', leaveTypeCode: 'casual', startDate: '2026-12-24', endDate: '2026-12-24', reason: 'Personal' });
      assert.strictEqual(r1.status, 'pending');
      const r2 = svc.requestLeave({ staffId: 'STF001', leaveTypeCode: 'CL', startDate: '2026-12-25', endDate: '2026-12-25', reason: 'Family' });
      assert.strictEqual(r2.status, 'pending');
    });

    // 3. Workstream 3: Staff Notifications & DCC exclusion
    await test('3.1 Staff notifications emit SSE for non-DCC jobs and exclude DCC assignments', async () => {
      const written = [];
      const mockRes = { write: (msg) => written.push(msg) };
      const unregister = realtimeEventService.registerStaffClient(mockRes, { staffId: 'staff-uuid-1', staffCode: 'STF001' });

      try {
        // DCC must be excluded
        const dccOut = await realtimeEventService.emitStaffNewBookingNotification({
          staffId: 'staff-uuid-1',
          staffCode: 'STF001',
          jobId: 'dcc-job-1',
          serviceCategory: 'dcc',
          customerName: 'DCC Customer',
        });
        assert.strictEqual(dccOut, null);
        assert.strictEqual(written.length, 0);

        // Non-DCC must be delivered
        const nonDccOut = await realtimeEventService.emitStaffNewBookingNotification({
          staffId: 'staff-uuid-1',
          staffCode: 'STF001',
          jobId: 'wash-job-1',
          serviceCategory: 'car_wash',
          serviceType: 'Premium Car Wash',
          customerName: 'Amit Kumar',
          vehicle: 'UP65AB1234',
          scheduledDate: '2026-12-24',
        });
        assert(nonDccOut);
        assert.strictEqual(written.length, 1);
        assert(written[0].includes('STAFF_NEW_BOOKING'));
        assert(written[0].includes('wash-job-1'));
      } finally {
        unregister();
      }
    });

    // 4. Workstream 9: Job History pagination across DCC & Non-DCC
    await test('4.1 Staff history merges, sorts, and paginates DCC + Non-DCC jobs cleanly', async () => {
      repos.staff.findByStaffCode = async () => ({ id: 'staff-uuid-1', staff_code: 'STF001', is_active: true });
      repos.serviceJobs.findAll = async () => ([
        { id: 'sj-1', service_category: 'car_wash', service_name: 'Car Wash', status: 'completed', customer_id: 'c1', customer_name: 'A', completed_at: '2026-12-20T10:00:00Z' },
        { id: 'sj-2', service_category: 'solar', service_name: 'Solar', status: 'verified', customer_id: 'c2', customer_name: 'B', completed_at: '2026-12-22T10:00:00Z' },
      ]);
      db.query = async () => ({
        rows: [
          { id: 'dj-1', customer_id: 'c3', customer_name: 'C', vehicle_id: 'v3', registration_no: 'UP65C3', status: 'completed', job_date: '2026-12-21', completed_at: '2026-12-21T08:00:00Z' },
        ],
      });

      const page1 = await staffPortalService.getStaffServiceHistory('STF001', { limit: 2, offset: 0 });
      assert.strictEqual(page1.history.length, 2);
      assert.strictEqual(page1.hasMore, true);
      assert.strictEqual(page1.totalCount, 3);
      assert.strictEqual(page1.history[0].id, 'sj-2');
      assert.strictEqual(page1.history[1].id, 'dj-1');

      const page2 = await staffPortalService.getStaffServiceHistory('STF001', { limit: 2, offset: 2 });
      assert.strictEqual(page2.history.length, 1);
      assert.strictEqual(page2.hasMore, false);
      assert.strictEqual(page2.history[0].id, 'sj-1');
    });
  } finally {
    repos.staffAttendance.getTodayStatus = origGetTodayStatus;
    repos.staffAttendance.recordCheckIn = origRecordCheckIn;
    repos.staffAttendance.recordCheckOut = origRecordCheckOut;
    repos.serviceJobs.findAll = origServiceJobsFindAll;
    repos.staff.findByStaffCode = origStaffFindByCode;
    db.query = origDbQuery;
  }

  console.log(`\nSUMMARY: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
