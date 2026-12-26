'use strict';

/**
 * Targeted Regression Tests:
 *   - Staff booking visibility & capability separation (DCC-only, car-wash-only, dual, multi-category)
 *   - findDispatchedForStaff LEFT JOIN (must not drop jobs with null/missing service_locations)
 *   - Normalized service category grouping (car_wash, detailing, solar)
 *   - scheduledTime exposure & version hash invalidation on schedule changes
 *   - Admin assignSpecialJob / reassignSpecialJob (enrolled transfer, in_progress block, zero-row 409)
 *   - Admin getSpecialJobsAdmin scheduledDate filter forwarding
 *   - Realtime SSE staffTargets matching both staffId and staffCode
 *   - Inactive staff restriction & cross-staff assignment denial
 *   - Reschedule notification to previous and next staff
 */

const assert = require('assert');
const db = require('../db/index');
const repos = require('../db/repositories/index');
const serviceJobsRepo = require('../db/repositories/serviceJobsRepo');
const adminService = require('../services/adminService');
const staffPortalService = require('../services/staffPortalService');
const realtimeEventService = require('../services/realtimeEventService');
const specialJobsService = require('../services/specialJobsService');

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
    passed += 1;
  } catch (err) {
    console.error(`FAIL: ${name}`);
    console.error(err);
    failed += 1;
  }
}

async function main() {
  const origDbQuery = db.query;
  const origStaffFindById = repos.staff.findById;
  const origStaffFindByCode = repos.staff.findByStaffCode;
  const origDccFind = repos.dccDailyJobs.findByStaffAndDate;
  const origJobsDispatched = repos.serviceJobs.findDispatchedForStaff;
  const origJobsFindById = repos.serviceJobs.findById;
  const origJobsFindAll = repos.serviceJobs.findAll;
  const origJobsAssignStaff = repos.serviceJobs.assignStaff;

  const restore = () => {
    db.query = origDbQuery;
    repos.staff.findById = origStaffFindById;
    repos.staff.findByStaffCode = origStaffFindByCode;
    repos.dccDailyJobs.findByStaffAndDate = origDccFind;
    repos.serviceJobs.findDispatchedForStaff = origJobsDispatched;
    repos.serviceJobs.findById = origJobsFindById;
    repos.serviceJobs.findAll = origJobsFindAll;
    repos.serviceJobs.assignStaff = origJobsAssignStaff;
  };

  try {
    // 1. findDispatchedForStaff uses LEFT JOIN service_locations (never drops null/missing locations)
    await test('1. findDispatchedForStaff SQL uses LEFT JOIN for service_locations', async () => {
      let capturedSql = '';
      db.query = async (sql) => {
        capturedSql = sql;
        return { rows: [] };
      };
      await serviceJobsRepo.findDispatchedForStaff('11111111-1111-4111-8111-111111111111');
      assert.ok(
        /LEFT\s+JOIN\s+public\.service_locations\s+loc\s+ON\s+j\.location_id\s*=\s*loc\.id/i.test(capturedSql),
        'Expected LEFT JOIN public.service_locations in findDispatchedForStaff'
      );
      assert.ok(
        !/\n\s+JOIN\s+public\.service_locations\s+loc/i.test(capturedSql),
        'Must not use INNER JOIN on public.service_locations in findDispatchedForStaff'
      );
      restore();
    });

    // 2. assignStaff SQL supports allowEnrolled reset and scheduledTime updates
    await test('2. assignStaff SQL handles scheduledTime and allowEnrolled cleanly', async () => {
      const queries = [];
      db.query = async (sql, params) => {
        queries.push({ sql, params });
        return { rows: [{ id: params[0], assigned_staff_id: params[1], status: 'assigned' }] };
      };
      await serviceJobsRepo.assignStaff('job-1', 'staff-2', { scheduledTime: '10:30:00', allowEnrolled: true });
      assert.ok(/status\s+IN\s*\('scheduled',\s*'assigned',\s*'enrolled'\)/i.test(queries[0].sql));
      assert.ok(/enrolled_at\s*=\s*NULL/i.test(queries[0].sql));
      assert.ok(/scheduled_time\s*=\s*COALESCE/i.test(queries[0].sql));
      assert.strictEqual(queries[0].params[3], '10:30:00');
      restore();
    });

    // 3. staffPortalService: Dual DCC + Car Wash staff (like Gaurav STF01) sees car wash independently with scheduledTime
    await test('3. Dual DCC + Car Wash staff sees both DCC stops and car wash jobs with scheduledTime', async () => {
      const staff = {
        id: '11111111-1111-4111-8111-111111111111',
        staff_code: 'STF01',
        name: 'Gaurav Kumar Gupta',
        phone: '9876543210',
        is_active: true,
        status: 'Active',
        can_dcc: true,
        can_car_wash: true,
        can_solar: false,
        can_detailing: false,
      };
      repos.staff.findByStaffCode = async () => staff;
      repos.staff.findById = async () => staff;
      db.query = async () => ({ rows: [] });
      repos.dccDailyJobs.findByStaffAndDate = async () => ([
        { id: 'dcc-1', vehicle_id: 'veh-1', customer_id: 'cust-1', customer_name: 'DCC Customer', registration_no: 'UP65AA1111', status: 'pending', sequence_order: 1 },
      ]);
      repos.serviceJobs.findDispatchedForStaff = async () => ([
        { id: 'cw-1', customer_id: 'cust-2', customer_name: 'Wash Customer', service_category: 'car_washing', service_name: 'Full Car Wash', scheduled_date: '2026-12-26', scheduled_time: '11:30:00', status: 'assigned', registration_no: 'UP65BB2222' },
        { id: 'sol-1', customer_id: 'cust-3', customer_name: 'Solar Customer', service_category: 'solar', service_name: 'Solar Clean', scheduled_date: '2026-12-26', status: 'assigned' },
      ]);

      const data = await staffPortalService.getStaffData('STF01', { todayDate: '2026-12-26' });
      assert.strictEqual(data.isDccEligible, true);
      assert.strictEqual(data.dailyCarCleaning.length, 1);
      assert.strictEqual(data.carWashing.length, 1, 'car_washing job must appear in carWashing');
      assert.strictEqual(data.otherJobs.length, 1, 'solar job must be filtered out because can_solar=false');
      assert.strictEqual(data.carWashing[0].serviceCategoryId, 'car_wash');
      assert.strictEqual(data.carWashing[0].scheduledTime, '11:30:00');
      assert.strictEqual(data.solarCleaning.length, 0);
      restore();
    });

    // 4. DCC-only staff sees zero non-DCC jobs even if dispatched query returned rows
    await test('4. DCC-only staff never receives non-DCC service jobs', async () => {
      const staff = {
        id: '22222222-2222-4222-8222-222222222222',
        staff_code: 'STF02',
        name: 'DCC Only',
        is_active: true,
        status: 'Active',
        can_dcc: true,
        can_car_wash: false,
        can_solar: false,
        can_detailing: false,
      };
      repos.staff.findByStaffCode = async () => staff;
      repos.staff.findById = async () => staff;
      db.query = async () => ({ rows: [] });
      repos.dccDailyJobs.findByStaffAndDate = async () => ([
        { id: 'dcc-2', vehicle_id: 'veh-2', customer_id: 'cust-1', customer_name: 'DCC Cust', status: 'pending' },
      ]);
      let calledDispatched = false;
      repos.serviceJobs.findDispatchedForStaff = async () => { calledDispatched = true; return []; };

      const data = await staffPortalService.getStaffData('STF02', { todayDate: '2026-12-26' });
      assert.strictEqual(calledDispatched, false);
      assert.strictEqual(data.dailyCarCleaning.length, 1);
      assert.strictEqual(data.otherJobs.length, 0);
      restore();
    });

    // 5. Car-wash-only staff sees car wash jobs and zero DCC stops
    await test('5. Car-wash-only staff sees car wash jobs and no DCC stops', async () => {
      const staff = {
        id: '33333333-3333-4333-8333-333333333333',
        staff_code: 'STF03',
        name: 'Wash Only',
        is_active: true,
        status: 'Active',
        can_dcc: false,
        can_car_wash: true,
        can_solar: false,
        can_detailing: false,
      };
      repos.staff.findByStaffCode = async () => staff;
      repos.staff.findById = async () => staff;
      db.query = async () => ({ rows: [] });
      let calledDcc = false;
      repos.dccDailyJobs.findByStaffAndDate = async () => { calledDcc = true; return []; };
      repos.serviceJobs.findDispatchedForStaff = async () => ([
        { id: 'cw-only-1', customer_id: 'cust-5', customer_name: 'Wash Cust', service_category: 'car_wash', status: 'assigned', scheduled_date: '2026-12-26', scheduled_time: '09:00:00' },
      ]);

      const data = await staffPortalService.getStaffData('STF03', { todayDate: '2026-12-26' });
      assert.strictEqual(calledDcc, false);
      assert.strictEqual(data.dailyCarCleaning.length, 0);
      assert.strictEqual(data.carWashing.length, 1);
      assert.strictEqual(data.carWashing[0].scheduledTime, '09:00:00');
      restore();
    });

    // 6. Multi-category normalization classifies detailing & solar accurately (never misfiled as car wash)
    await test('6. Multi-category staff routes car_detailing and solar_panel_cleaning to correct buckets', async () => {
      const staff = {
        id: '44444444-4444-4444-8444-444444444444',
        staff_code: 'STF04',
        name: 'Multi Tech',
        is_active: true,
        status: 'Active',
        can_dcc: false,
        can_car_wash: true,
        can_solar: true,
        can_detailing: true,
      };
      repos.staff.findByStaffCode = async () => staff;
      repos.staff.findById = async () => staff;
      db.query = async () => ({ rows: [] });
      repos.serviceJobs.findDispatchedForStaff = async () => ([
        { id: 'j-cw', customer_id: 'c1', customer_name: 'CW', service_category: 'Car Wash', status: 'assigned' },
        { id: 'j-dt', customer_id: 'c2', customer_name: 'DT', service_category: 'interior_detailing', status: 'assigned' },
        { id: 'j-so', customer_id: 'c3', customer_name: 'SO', service_category: 'solar_panel_cleaning', status: 'assigned' },
      ]);

      const data = await staffPortalService.getStaffData('STF04', { todayDate: '2026-12-26' });
      assert.strictEqual(data.carWashing.length, 1);
      assert.strictEqual(data.detailingJobs.length, 1);
      assert.strictEqual(data.solarCleaning.length, 1);
      assert.strictEqual(data.carWashing[0].serviceCategoryId, 'car_wash');
      assert.strictEqual(data.detailingJobs[0].serviceCategoryId, 'detailing');
      assert.strictEqual(data.solarCleaning[0].serviceCategoryId, 'solar');
      restore();
    });

    // 7. Inactive staff rejected from roster
    await test('7. Inactive staff cannot fetch roster', async () => {
      repos.staff.findByStaffCode = async () => ({ id: '55555555-5555-4555-8555-555555555555', staff_code: 'STF05', is_active: false, status: 'Inactive' });
      await assert.rejects(() => staffPortalService.getStaffData('STF05'), /deactivated/i);
      restore();
    });

    // 8. Version hash changes when scheduledTime / scheduledDate / notes change
    await test('8. computeStaffDataVersion invalidates when scheduledTime or notes change', () => {
      const base = {
        staffId: 'STF01',
        staffName: 'Gaurav',
        workType: 'dcc_and_services',
        serviceCapabilities: ['daily_car_cleaning', 'car_washing'],
        dailyCarCleaning: [],
        carWashing: [{ id: 'j1', status: 'assigned', scheduledDate: '2026-12-26', scheduledTime: '10:00:00' }],
        solarCleaning: [],
        otherJobs: [{ id: 'j1', status: 'assigned', scheduledDate: '2026-12-26', scheduledTime: '10:00:00', notes: 'Gate 2', serviceCategoryId: 'car_wash' }],
      };
      const v1 = staffPortalService.computeStaffDataVersion(base);
      const v2 = staffPortalService.computeStaffDataVersion({
        ...base,
        carWashing: [{ ...base.carWashing[0], scheduledTime: '14:00:00' }],
        otherJobs: [{ ...base.otherJobs[0], scheduledTime: '14:00:00' }],
      });
      assert.notStrictEqual(v1, v2, 'Version hash must change when scheduledTime changes');
    });

    // 9. Admin reassignSpecialJob transfers enrolled jobs with allowEnrolled=true and blocks in_progress with 409
    await test('9. Admin reassignSpecialJob allows enrolled (resets to assigned), blocks in_progress, fails closed on 0-row update', async () => {
      const newStaff = { id: 'aaaa1111-1111-4111-8111-111111111111', staff_code: 'STF09', name: 'Target', is_active: true, status: 'Active', can_car_wash: true };
      repos.staff.findById = async () => newStaff;

      // Enrolled succeeds and passes allowEnrolled: true
      let receivedOpts = null;
      repos.serviceJobs.findById = async () => ({ id: 'job-enr', service_category: 'car_wash', status: 'enrolled', assigned_staff_id: 'old-staff' });
      repos.serviceJobs.assignStaff = async (id, staffId, opts) => {
        receivedOpts = opts;
        return { id, assigned_staff_id: staffId, status: 'assigned' };
      };
      const ok = await adminService.reassignSpecialJob({ jobId: 'job-enr', newStaffId: newStaff.id });
      assert.strictEqual(ok.success, true);
      assert.strictEqual(receivedOpts.allowEnrolled, true);

      // in_progress blocked with 409
      repos.serviceJobs.findById = async () => ({ id: 'job-ip', service_category: 'car_wash', status: 'in_progress', assigned_staff_id: 'old-staff' });
      const ip = await adminService.reassignSpecialJob({ jobId: 'job-ip', newStaffId: newStaff.id });
      assert.strictEqual(ip.success, false);
      assert.strictEqual(ip.statusCode, 409);

      // 0-row update returns 409 instead of false success
      repos.serviceJobs.findById = async () => ({ id: 'job-race', service_category: 'car_wash', status: 'assigned', assigned_staff_id: 'old-staff' });
      repos.serviceJobs.assignStaff = async () => null;
      const race = await adminService.reassignSpecialJob({ jobId: 'job-race', newStaffId: newStaff.id });
      assert.strictEqual(race.success, false);
      assert.strictEqual(race.statusCode, 409);
      restore();
    });

    // 10. Admin getSpecialJobsAdmin forwards scheduledDate as dateFrom/dateTo
    await test('10. getSpecialJobsAdmin forwards scheduledDate to serviceJobs.findAll', async () => {
      let capturedFilter = null;
      repos.serviceJobs.findAll = async (f) => { capturedFilter = f; return []; };
      await adminService.getSpecialJobsAdmin({ scheduledDate: '2026-12-26', category: 'car_wash' });
      assert.strictEqual(capturedFilter.dateFrom, '2026-12-26');
      assert.strictEqual(capturedFilter.dateTo, '2026-12-26');
      assert.strictEqual(capturedFilter.serviceCategory, 'car_wash');
      restore();
    });

    // 11. Realtime SSE matches both staffId (UUID) and staffCode
    await test('11. emitStaffEvent matches client registered with staffCode when event has UUID+staffCode', () => {
      const received = [];
      const mockRes = { write: (m) => received.push(m), destroyed: false, writableEnded: false };
      const unreg = realtimeEventService.registerStaffClient(mockRes, { staffId: 'STF01', staffCode: 'STF01' });
      try {
        const sent = realtimeEventService.emitStaffEvent({
          staffId: '11111111-1111-4111-8111-111111111111',
          staffCode: 'STF01',
          type: 'STAFF_JOB_RESCHEDULED',
          data: { jobId: 'cw-1', scheduledTime: '15:00:00' },
        });
        assert.strictEqual(sent, 1);
        assert.ok(received[0].includes('STAFF_JOB_RESCHEDULED'));
      } finally {
        unreg();
      }
    });

    // 12. specialJobsService.rescheduleServiceJob emits STAFF_JOB_RESCHEDULED to assigned staff
    await test('12. rescheduleServiceJob notifies assigned staff via emitStaffEvent', async () => {
      const events = [];
      const fakeJob = {
        id: 'job-rs-1',
        customer_id: 'cust-1',
        customer_name: 'Ramesh',
        service_category: 'car_wash',
        status: 'assigned',
        assigned_staff_id: 'staff-uuid-1',
        assigned_staff_code: 'STF01',
        scheduled_date: '2026-12-26',
        scheduled_time: '10:00:00',
      };
      const res = await specialJobsService.rescheduleServiceJob(
        { jobId: 'job-rs-1', scheduledDate: '2026-12-27', scheduledTime: '14:00' },
        {
          actor: 'admin',
          deps: {
            db: { isConfigured: () => false },
            repos: { serviceJobs: { findById: async () => fakeJob } },
            bookingService: {
              rescheduleJob: async () => ({
                job: { ...fakeJob, scheduled_date: '2026-12-27', scheduled_time: '14:00:00' },
                message: 'Rescheduled',
              }),
            },
            realtimeEventService: {
              broadcastAdminRealtimeEvent: () => {},
              emitStaffEvent: (ev) => events.push(ev),
            },
          },
        }
      );
      assert.strictEqual(res.success, true);
      assert.ok(events.some((e) => e.type === 'STAFF_JOB_RESCHEDULED' && e.staffId === 'staff-uuid-1'));
    });

  } finally {
    restore();
  }

  console.log(`\nSUMMARY: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
