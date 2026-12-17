/**
 * WS-2A QA Suite: Workforce & Attendance PostgreSQL Persistence
 * All PostgreSQL tests in this file run against a mocked PG client/pool:
 *   [MOCK PG / PENDING DB-DEV]
 */
'use strict';

const assert = require('assert');
const http = require('http');
const { handleApiV1Request } = require('../routes/v1/router');
const { createWorkforcePgRepo } = require('../db/repositories/workforcePgRepo');

const BU1 = '11111111-1111-4111-8111-111111111111';
const BU2 = '22222222-2222-4222-8222-222222222222';
const CITY1 = '33333333-3333-4333-8333-333333333331';
const CITY2 = '33333333-3333-4333-8333-333333333332';
const ZONE1 = '44444444-4444-4444-8444-444444444441';
const ZONE2 = '44444444-4444-4444-8444-444444444442';
const STAFF1 = '55555555-5555-4555-8555-555555555551';
const STAFF2 = '55555555-5555-4555-8555-555555555552';
const STAFF_BU2 = '55555555-5555-4555-8555-555555555553';
const ASSIGN1 = '66666666-6666-4666-8666-666666666661';
const LEAVE1 = '77777777-7777-4777-8777-777777777771';
const OCC1 = '88888888-8888-4888-8888-888888888881';
const SESS1 = '99999999-9999-4999-8999-999999999991';
const SHIFT1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

function createMockPgDb({ ready = true, customHandler = null } = {}) {
  const queries = [];
  const txLog = [];

  const staffRows = new Map([
    [STAFF1, {
      id: STAFF1,
      staff_code: 'STF-001',
      name: 'Ramesh Cleaner',
      phone: '9876543210',
      status: 'Active',
      designation_id: 'cleaner',
      reports_to_id: null,
      team_name: 'Team A',
      primary_device_id: 'DEV-01',
      business_unit_id: BU1,
      city_id: CITY1,
      zone_id: ZONE1,
      employment_type: 'full_time',
      employment_status: 'active',
      joining_date: '2026-01-01',
      exit_date: null,
      emergency_contact_name: null,
      emergency_contact_phone: null,
      emergency_contact_relation: null,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z'
    }],
    [STAFF2, {
      id: STAFF2,
      staff_code: 'STF-002',
      name: 'Suresh Cleaner',
      phone: '9876543211',
      status: 'Active',
      designation_id: 'cleaner',
      reports_to_id: null,
      team_name: 'Team B',
      primary_device_id: 'DEV-02',
      business_unit_id: BU1,
      city_id: CITY2,
      zone_id: ZONE2,
      employment_type: 'full_time',
      employment_status: 'active',
      joining_date: '2026-01-01',
      exit_date: null,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z'
    }],
    [STAFF_BU2, {
      id: STAFF_BU2,
      staff_code: 'STF-BU2',
      name: 'BU2 Cleaner',
      phone: '9876543212',
      status: 'Active',
      designation_id: 'cleaner',
      reports_to_id: null,
      team_name: null,
      primary_device_id: null,
      business_unit_id: BU2,
      city_id: CITY2,
      zone_id: ZONE2,
      employment_type: 'full_time',
      employment_status: 'active',
      joining_date: '2026-01-01',
      exit_date: null,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z'
    }]
  ]);

  const attendanceLogs = new Map(); // `${staffId}:${date}` -> row
  const assignments = new Map([
    [ASSIGN1, {
      id: ASSIGN1,
      staff_id: STAFF1,
      business_unit_id: BU1,
      city_id: CITY1,
      zone_id: ZONE1,
      team_name: 'Team A',
      route_id: null,
      assignment_date: '2026-12-17',
      shift_id: null,
      supervisor_id: null,
      assignment_type: 'daily',
      substituting_for_staff_id: null,
      acceptance_status: 'assigned',
      accepted_at: null,
      is_active: true,
      created_by: 'admin',
      created_at: '2026-12-17T01:00:00Z'
    }]
  ]);
  const leaveRequests = new Map([
    [LEAVE1, {
      id: LEAVE1,
      staff_id: STAFF1,
      business_unit_id: BU1,
      city_id: CITY1,
      leave_type_code: 'casual',
      start_date: '2026-12-20',
      end_date: '2026-12-20',
      days_count: 1,
      reason: 'Personal',
      status: 'pending',
      reviewed_by: null,
      reviewed_at: null,
      review_note: null,
      created_at: '2026-12-17T01:00:00Z'
    }]
  ]);
  const workOccurrences = new Map([
    [OCC1, {
      id: OCC1,
      booking_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      customer_id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      business_unit_id: BU1,
      city_id: CITY1,
      zone_id: ZONE1,
      scheduled_date: '2026-12-17',
      scheduled_time: '08:00:00',
      assigned_staff_id: STAFF1,
      work_status: 'assigned'
    }]
  ]);
  const trainingEvents = [];

  async function query(sql, params = []) {
    queries.push({ sql, params });
    if (customHandler) {
      const handled = await customHandler(sql, params);
      if (handled !== undefined) return handled;
    }

    if (sql.includes("to_regclass('public.staff')")) {
      return { rows: [{ ready }] };
    }

    if (sql.includes('FROM public.staff') && sql.includes('id::text = $1')) {
      const ref = String(params[0] || '');
      const found = Array.from(staffRows.values()).find((s) => s.id === ref || s.staff_code.toUpperCase() === ref.toUpperCase());
      return { rows: found ? [found] : [] };
    }

    if (sql.includes('FROM public.staff WHERE id = $1::uuid')) {
      const found = staffRows.get(params[0]);
      return { rows: found ? [found] : [] };
    }

    if (sql.includes('FROM public.staff') && sql.includes('ORDER BY name ASC')) {
      return { rows: Array.from(staffRows.values()) };
    }

    if (sql.includes('FROM public.staff') && sql.includes('UPPER(staff_code)')) {
      const dup = Array.from(staffRows.values()).find(
        (s) => s.business_unit_id === params[0] && s.staff_code.toUpperCase() === String(params[1]).toUpperCase()
      );
      return { rows: dup ? [{ id: dup.id }] : [] };
    }

    if (sql.includes('FROM public.staff') && sql.includes('phone = $1')) {
      const dup = Array.from(staffRows.values()).find((s) => s.phone === params[0] && s.employment_status !== 'terminated');
      return { rows: dup ? [{ id: dup.id }] : [] };
    }

    if (sql.startsWith('INSERT INTO public.staff ')) {
      const newId = params[0] || '55555555-5555-4555-8555-555555555599';
      const row = {
        id: newId,
        staff_code: params[1],
        name: params[2],
        phone: params[3],
        status: params[4],
        designation_id: params[5],
        reports_to_id: params[6],
        business_unit_id: params[7],
        city_id: params[8],
        zone_id: params[9],
        employment_type: params[10],
        employment_status: params[11],
        joining_date: params[12],
        exit_date: null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString()
      };
      staffRows.set(newId, row);
      return { rows: [row] };
    }

    if (/^UPDATE public\.staff\b(?!_)/.test(sql) && sql.includes('SET business_unit_id')) {
      const row = staffRows.get(params[0]);
      row.business_unit_id = params[1];
      row.city_id = params[2];
      row.zone_id = params[3];
      row.reports_to_id = params[4];
      row.designation_id = params[5];
      return { rows: [row] };
    }

    if (/^UPDATE public\.staff\b(?!_)/.test(sql) && sql.includes('SET status = $2')) {
      const row = staffRows.get(params[0]);
      row.status = params[1];
      row.employment_status = params[2];
      row.exit_date = params[3];
      return { rows: [row] };
    }

    if (sql.startsWith('INSERT INTO public.staff_employment_periods')) {
      return { rows: [{ id: 'ep-1', staff_id: params[0], business_unit_id: params[1], is_current: true }] };
    }

    if (sql.startsWith('UPDATE public.staff_employment_periods')) {
      return { rows: [] };
    }

    if (sql.includes('FROM public.staff_employment_periods')) {
      return { rows: [{ id: 'ep-1', staff_id: params[0], is_current: true }] };
    }

    if (sql.startsWith('INSERT INTO public.staff_kyc_documents')) {
      return { rows: [{ id: 'kyc-1', staff_id: params[0], doc_type: params[1], doc_number_masked: params[2], storage_key: params[3], verification_status: 'pending' }] };
    }

    if (sql.includes('FROM public.staff_kyc_documents')) {
      return { rows: [{ id: 'kyc-1', staff_id: params[0], doc_type: 'aadhaar', storage_key: 'private-kyc/doc.enc' }] };
    }

    if (sql.startsWith('INSERT INTO public.staff_employment_audit_events')) {
      const id = SESS1;
      const isTrainPlan = sql.includes('training_session_planned');
      const isTrainCancel = sql.includes('training_session_cancelled');
      const evt = {
        id,
        staff_id: params[0],
        event_type: isTrainPlan ? 'training_session_planned' : (isTrainCancel ? 'training_session_cancelled' : 'audit'),
        after_state: isTrainPlan && params[1] ? JSON.parse(params[1]) : null,
        created_at: new Date().toISOString()
      };
      trainingEvents.push(evt);
      return { rows: [{ id, created_at: evt.created_at }] };
    }

    if (sql.includes('FROM public.staff_employment_audit_events')) {
      if (sql.includes("event_type = 'training_session_planned'")) {
        const found = trainingEvents.find((e) => e.id === params[0] && e.event_type === 'training_session_planned');
        return { rows: found ? [{ ...found, business_unit_id: BU1 }] : [] };
      }
      return { rows: trainingEvents };
    }

    if (sql.includes('FROM public.staff_weekly_off_schedules')) {
      return { rows: [] };
    }

    if (sql.includes('FROM public.staff_attendance_locations')) {
      return { rows: [] };
    }

    if (sql.includes('FROM public.staff_attendance_logs') && sql.includes('staff_id = $1::uuid AND attendance_date = $2::date')) {
      const rec = attendanceLogs.get(`${params[0]}:${params[1]}`);
      return { rows: rec ? [rec] : [] };
    }

    if (sql.includes('FROM public.staff_attendance_logs l')) {
      return { rows: Array.from(attendanceLogs.values()) };
    }

    if (sql.startsWith('INSERT INTO public.staff_attendance_logs')) {
      const staffId = params[0];
      const date = params[1];
      const key = `${staffId}:${date}`;
      const isOverride = sql.includes("'overridden'");
      const isLeave = sql.includes("'on_leave'");
      const row = isOverride ? {
        id: 101, staff_id: staffId, attendance_date: date, status: params[2],
        business_unit_id: params[3], city_id: params[4], worked_hours: params[5],
        verification_status: 'overridden', verified_by: params[6], admin_note: params[7]
      } : isLeave ? {
        id: 102, staff_id: staffId, attendance_date: date, status: 'on_leave',
        business_unit_id: params[2], city_id: params[3], verification_status: 'verified', verified_by: params[4]
      } : {
        id: 100, staff_id: staffId, attendance_date: date, status: 'present',
        business_unit_id: params[2], city_id: params[3], shift_id: params[4],
        checkin_at: params[5], checkout_at: null, worked_hours: 0,
        late_minutes: params[16] || 0, is_late: Boolean(params[17]),
        checkin_geofence_status: params[15] || 'not_configured',
        verification_status: 'pending'
      };
      attendanceLogs.set(key, row);
      return { rows: [row] };
    }

    if (sql.startsWith('UPDATE public.staff_attendance_logs') && sql.includes('checkout_at')) {
      const rec = Array.from(attendanceLogs.values()).find((r) => r.id === params[0]);
      rec.status = params[1];
      rec.checkout_at = params[2];
      rec.worked_hours = params[14];
      rec.overtime_minutes = params[15];
      return { rows: [rec] };
    }

    if (sql.startsWith('UPDATE public.staff_attendance_logs') && sql.includes('verification_status')) {
      const rec = Array.from(attendanceLogs.values()).find((r) => r.id === params[0]);
      rec.verification_status = params[1];
      rec.verified_by = params[2];
      rec.verified_at = new Date().toISOString();
      return { rows: [rec] };
    }

    if (sql.startsWith('INSERT INTO public.attendance_audit_events')) {
      return { rows: [{ id: 'att-audit-1' }] };
    }

    if (sql.startsWith('INSERT INTO public.shift_definitions')) {
      return {
        rows: [{
          id: SHIFT1, business_unit_id: params[0], city_id: params[1], code: params[2], name: params[3],
          start_time: params[4], end_time: params[5], grace_late_minutes: params[6],
          early_departure_minutes: params[7], half_day_hours: params[8], full_day_hours: params[9],
          timezone: params[10], is_active: true
        }]
      };
    }

    if (sql.includes('FROM public.leave_types')) {
      return { rows: params[0] === 'casual' ? [{ code: 'casual' }] : [] };
    }

    if (sql.startsWith('INSERT INTO public.leave_requests')) {
      const row = {
        id: LEAVE1, staff_id: params[0], business_unit_id: params[1], city_id: params[2],
        leave_type_code: params[3], start_date: params[4], end_date: params[5],
        days_count: params[6], reason: params[7], status: 'pending', created_at: new Date().toISOString()
      };
      leaveRequests.set(LEAVE1, row);
      return { rows: [row] };
    }

    if (sql.includes('FROM public.leave_requests WHERE id = $1::uuid')) {
      const row = leaveRequests.get(params[0]);
      return { rows: row ? [row] : [] };
    }

    if (sql.startsWith('UPDATE public.leave_requests')) {
      const row = leaveRequests.get(params[0]);
      row.status = params[1];
      row.reviewed_by = params[2];
      row.reviewed_at = new Date().toISOString();
      row.review_note = params[3];
      return { rows: [row] };
    }

    if (sql.includes('FROM public.staff_operational_assignments WHERE id = $1::uuid')) {
      const row = assignments.get(params[0]);
      return { rows: row ? [row] : [] };
    }

    if (sql.includes('FROM public.staff_operational_assignments')) {
      return { rows: Array.from(assignments.values()).filter((a) => a.staff_id === params[0]) };
    }

    if (sql.startsWith('INSERT INTO public.staff_operational_assignments')) {
      const row = {
        id: ASSIGN1, staff_id: params[0], business_unit_id: params[1], city_id: params[2], zone_id: params[3],
        team_name: params[4], route_id: params[5], assignment_date: params[6], shift_id: params[7],
        supervisor_id: params[8], assignment_type: params[9], substituting_for_staff_id: params[10],
        acceptance_status: 'assigned', is_active: true, created_by: params[11], created_at: new Date().toISOString()
      };
      assignments.set(ASSIGN1, row);
      return { rows: [row] };
    }

    if (sql.startsWith('UPDATE public.staff_operational_assignments')) {
      const row = assignments.get(params[0]);
      row.acceptance_status = 'accepted';
      row.accepted_at = new Date().toISOString();
      return { rows: [row] };
    }

    if (sql.includes('FROM public.work_occurrences WHERE id = $1::uuid')) {
      const occ = workOccurrences.get(params[0]);
      return { rows: occ ? [occ] : [] };
    }

    if (sql.startsWith('UPDATE public.work_occurrences')) {
      const occ = workOccurrences.get(params[0]);
      occ.assigned_staff_id = params[1];
      return { rows: [occ] };
    }

    if (sql.startsWith('INSERT INTO public.work_substitution_history')) {
      return {
        rows: [{
          id: 'sub-1', work_occurrence_id: params[0], original_staff_id: params[1],
          substitute_staff_id: params[2], reason: params[3], authorized_by: params[4],
          preserves_original_ownership: true
        }]
      };
    }

    if (sql.includes('FROM public.work_occurrences') && sql.includes('assigned_staff_id IS NULL')) {
      return { rows: [] };
    }

    if (sql.includes('FROM public.work_occurrences') && sql.includes('GROUP BY assigned_staff_id')) {
      return { rows: [{ staffId: STAFF1, total: 2, completed: 1, pending: 1 }] };
    }

    return { rows: [] };
  }

  return {
    isConfigured: () => true,
    queries,
    txLog,
    query,
    async withTransaction(fn) {
      txLog.push('BEGIN');
      try {
        const res = await fn({ query });
        txLog.push('COMMIT');
        return res;
      } catch (err) {
        txLog.push('ROLLBACK');
        throw err;
      }
    }
  };
}

async function startTestServer(mockDb, actorFactory) {
  const server = http.createServer(async (req, res) => {
    const parsedUrl = new URL(req.url, 'http://127.0.0.1');
    await handleApiV1Request(req, res, parsedUrl, {
      resolveAuthContext: actorFactory,
      verifyCsrf: () => true,
      deps: { db: mockDb }
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  return { server, base: `http://127.0.0.1:${port}` };
}

function actorFromHeader(req) {
  const roleHeader = req.headers['x-test-role'] || 'superadmin';
  if (roleHeader === 'cleaner1') {
    return { actorType: 'staff', actor: { userType: 'staff', staffId: STAFF1, staffCode: 'STF-001', role: 'cleaner', businessUnitIds: [BU1] }, scope: null };
  }
  if (roleHeader === 'cleaner2') {
    return { actorType: 'staff', actor: { userType: 'staff', staffId: STAFF2, staffCode: 'STF-002', role: 'cleaner', businessUnitIds: [BU1] }, scope: null };
  }
  if (roleHeader === 'customer') {
    return { actorType: 'customer', actor: { userType: 'customer', customerId: 'cust-1', role: 'customer' }, scope: null };
  }
  if (roleHeader === 'bu1_admin') {
    return { actorType: 'admin', actor: { userType: 'admin', adminId: 'adm-1', adminRole: 'business_unit_admin', username: 'bu1_admin', businessUnitIds: [BU1] }, scope: null };
  }
  if (roleHeader === 'city1_mgr') {
    return { actorType: 'admin', actor: { userType: 'admin', adminId: 'cm-1', adminRole: 'city_manager', username: 'cm1', businessUnitIds: [BU1], cityIds: [CITY1] }, scope: null };
  }
  if (roleHeader === 'sup1') {
    return { actorType: 'admin', actor: { userType: 'admin', adminId: 'sup-1', adminRole: 'supervisor', username: 'sup1', businessUnitIds: [BU1], cityIds: [CITY1], zoneIds: [ZONE1] }, scope: null };
  }
  return { actorType: 'admin', actor: { userType: 'admin', adminId: 'super-1', adminRole: 'superadmin', username: 'superadmin' }, scope: null };
}

async function runTests() {
  console.log('\n=== WS-2A Workforce & Attendance PG QA Suite [MOCK PG / PENDING DB-DEV] ===');

  // 1. Fail-closed 503 when 045/056 tables are missing
  {
    const unreadyDb = createMockPgDb({ ready: false });
    const { server, base } = await startTestServer(unreadyDb, actorFromHeader);
    try {
      const r1 = await fetch(`${base}/api/v1/workforce/staff`, { headers: { 'x-test-role': 'superadmin' } });
      assert.strictEqual(r1.status, 503);
      const j1 = await r1.json();
      assert.strictEqual(j1.error.code, 'PERSISTENCE_UNAVAILABLE');

      const r2 = await fetch(`${base}/api/v1/workforce/me/today`, { headers: { 'x-test-role': 'cleaner1' } });
      assert.strictEqual(r2.status, 503);
      const j2 = await r2.json();
      assert.strictEqual(j2.error.code, 'PERSISTENCE_UNAVAILABLE');
      console.log('  PASS: 1. [MOCK PG / PENDING DB-DEV] Fails closed with 503 PERSISTENCE_UNAVAILABLE when 045/056 tables are missing');
    } finally {
      await new Promise((r) => server.close(r));
    }
  }

  // 2. All 25 route blocks wired to PG + D-18 zero-salary in /me/* + Attendance Unification
  {
    const mockDb = createMockPgDb({ ready: true });
    const { server, base } = await startTestServer(mockDb, actorFromHeader);
    try {
      // /me/today
      const rMeToday = await fetch(`${base}/api/v1/workforce/me/today?date=2026-12-17`, { headers: { 'x-test-role': 'cleaner1' } });
      assert.strictEqual(rMeToday.status, 200);
      const jMeToday = await rMeToday.json();
      assert.strictEqual(jMeToday.data.persistenceMode, 'postgresql');
      assert.strictEqual(jMeToday.data.profile.id, STAFF1);
      // D-18 zero-salary check on SQL and payload
      const meQueries = mockDb.queries.map((q) => q.sql).join('\n');
      assert.ok(!/salary_amount|staff_compensation_configs|payroll_items|salary_settlements/i.test(meQueries), 'D-18: /me/* SQL must never touch salary/payroll tables');
      assert.strictEqual('salaryAmount' in jMeToday.data.profile, false);
      assert.strictEqual('salary_amount' in jMeToday.data.profile, false);

      // /me/assignments & accept
      const rMeAssign = await fetch(`${base}/api/v1/workforce/me/assignments?date=2026-12-17`, { headers: { 'x-test-role': 'cleaner1' } });
      assert.strictEqual(rMeAssign.status, 200);
      const rAccept = await fetch(`${base}/api/v1/workforce/me/assignments/${ASSIGN1}/accept`, {
        method: 'POST', headers: { 'x-test-role': 'cleaner1' }
      });
      assert.strictEqual(rAccept.status, 200);
      assert.strictEqual((await rAccept.json()).data.assignment.acceptanceStatus, 'accepted');

      // /me/attendance/checkout before checkin -> 400 CHECKIN_REQUIRED
      const rOutEarly = await fetch(`${base}/api/v1/workforce/me/attendance/checkout`, {
        method: 'POST', headers: { 'x-test-role': 'cleaner1', 'Content-Type': 'application/json' },
        body: JSON.stringify({ attendanceDate: '2026-12-17' })
      });
      assert.strictEqual(rOutEarly.status, 400);
      assert.strictEqual((await rOutEarly.json()).error.code, 'CHECKIN_REQUIRED');

      // /me/attendance/checkin -> 201
      const rIn = await fetch(`${base}/api/v1/workforce/me/attendance/checkin`, {
        method: 'POST', headers: { 'x-test-role': 'cleaner1', 'Content-Type': 'application/json' },
        body: JSON.stringify({ attendanceDate: '2026-12-17', checkinAt: '2026-12-17T01:00:00Z', deviceId: 'DEV-01' })
      });
      assert.strictEqual(rIn.status, 201);

      // Duplicate checkin -> 409 DUPLICATE_ATTENDANCE
      const rDupIn = await fetch(`${base}/api/v1/workforce/me/attendance/checkin`, {
        method: 'POST', headers: { 'x-test-role': 'cleaner1', 'Content-Type': 'application/json' },
        body: JSON.stringify({ attendanceDate: '2026-12-17', checkinAt: '2026-12-17T01:05:00Z' })
      });
      assert.strictEqual(rDupIn.status, 409);

      // /me/attendance/checkout -> 200
      const rOut = await fetch(`${base}/api/v1/workforce/me/attendance/checkout`, {
        method: 'POST', headers: { 'x-test-role': 'cleaner1', 'Content-Type': 'application/json' },
        body: JSON.stringify({ attendanceDate: '2026-12-17', checkoutAt: '2026-12-17T09:00:00Z' })
      });
      assert.strictEqual(rOut.status, 200);
      assert.strictEqual((await rOut.json()).data.attendance.workedHours, 8);

      // Admin /attendance, /attendance/verify, /attendance/override on unified staff_attendance_logs
      const rAttList = await fetch(`${base}/api/v1/workforce/attendance?staffId=${STAFF1}`, { headers: { 'x-test-role': 'sup1' } });
      assert.strictEqual(rAttList.status, 200);
      assert.strictEqual((await rAttList.json()).data.records.length, 1);

      const rVerify = await fetch(`${base}/api/v1/workforce/attendance/verify`, {
        method: 'POST', headers: { 'x-test-role': 'sup1', 'Content-Type': 'application/json' },
        body: JSON.stringify({ staffId: STAFF1, attendanceDate: '2026-12-17', decision: 'verified' })
      });
      assert.strictEqual(rVerify.status, 200);
      assert.strictEqual((await rVerify.json()).data.attendance.verificationStatus, 'verified');

      const rOverride = await fetch(`${base}/api/v1/workforce/attendance/override`, {
        method: 'POST', headers: { 'x-test-role': 'bu1_admin', 'Content-Type': 'application/json' },
        body: JSON.stringify({ staffId: STAFF1, attendanceDate: '2026-12-17', newStatus: 'half_day', workedHours: 4, reason: 'Half day shift' })
      });
      assert.strictEqual(rOverride.status, 200);
      assert.strictEqual((await rOverride.json()).data.attendance.verificationStatus, 'overridden');

      // Staff master routes
      const rStaffList = await fetch(`${base}/api/v1/workforce/staff`, { headers: { 'x-test-role': 'bu1_admin' } });
      assert.strictEqual(rStaffList.status, 200);

      const rStaffCreate = await fetch(`${base}/api/v1/workforce/staff`, {
        method: 'POST', headers: { 'x-test-role': 'bu1_admin', 'Content-Type': 'application/json' },
        body: JSON.stringify({ staffCode: 'STF-NEW', fullName: 'New Cleaner', phone: '9999988888', businessUnitId: BU1, cityId: CITY1, zoneId: ZONE1 })
      });
      assert.strictEqual(rStaffCreate.status, 201);

      const rKycBad = await fetch(`${base}/api/v1/workforce/staff/${STAFF1}/kyc`, {
        method: 'POST', headers: { 'x-test-role': 'bu1_admin', 'Content-Type': 'application/json' },
        body: JSON.stringify({ docType: 'aadhaar', docNumberMasked: 'XXXX-1111', storageKey: 'https://public.example.com/a.jpg' })
      });
      assert.strictEqual(rKycBad.status, 400);

      const rKycOk = await fetch(`${base}/api/v1/workforce/staff/${STAFF1}/kyc`, {
        method: 'POST', headers: { 'x-test-role': 'bu1_admin', 'Content-Type': 'application/json' },
        body: JSON.stringify({ docType: 'aadhaar', docNumberMasked: 'XXXX-1111', storageKey: 'private-kyc/bu1/stf1.enc' })
      });
      assert.strictEqual(rKycOk.status, 201);

      const rKycList = await fetch(`${base}/api/v1/workforce/staff/${STAFF1}/kyc`, { headers: { 'x-test-role': 'bu1_admin' } });
      assert.strictEqual(rKycList.status, 200);

      const rStaffGet = await fetch(`${base}/api/v1/workforce/staff/${STAFF1}`, { headers: { 'x-test-role': 'bu1_admin' } });
      assert.strictEqual(rStaffGet.status, 200);

      const rTransfer = await fetch(`${base}/api/v1/workforce/staff/${STAFF1}/transfer`, {
        method: 'POST', headers: { 'x-test-role': 'superadmin', 'Content-Type': 'application/json' },
        body: JSON.stringify({ toCityId: CITY1, toZoneId: ZONE1, reason: 'Rebalance' })
      });
      assert.strictEqual(rTransfer.status, 200);

      const rStatus = await fetch(`${base}/api/v1/workforce/staff/${STAFF1}/status`, {
        method: 'POST', headers: { 'x-test-role': 'bu1_admin', 'Content-Type': 'application/json' },
        body: JSON.stringify({ newStatus: 'active', reason: 'Confirmed' })
      });
      assert.strictEqual(rStatus.status, 200);

      // Shifts, Training, Leave, Assignments, Substitutions, Unassigned Alerts, Workload
      const rShift = await fetch(`${base}/api/v1/workforce/shifts`, {
        method: 'POST', headers: { 'x-test-role': 'bu1_admin', 'Content-Type': 'application/json' },
        body: JSON.stringify({ businessUnitId: BU1, code: 'MORN', name: 'Morning Shift' })
      });
      assert.strictEqual(rShift.status, 201);

      const rTrainPost = await fetch(`${base}/api/v1/workforce/training-sessions`, {
        method: 'POST', headers: { 'x-test-role': 'bu1_admin', 'Content-Type': 'application/json' },
        body: JSON.stringify({ staffId: STAFF1, plannedDays: 3, startDate: '2026-12-21', title: 'Safety' })
      });
      assert.strictEqual(rTrainPost.status, 201);

      const rTrainList = await fetch(`${base}/api/v1/workforce/training-sessions?businessUnitId=${BU1}`, { headers: { 'x-test-role': 'bu1_admin' } });
      assert.strictEqual(rTrainList.status, 200);
      assert.strictEqual((await rTrainList.json()).data.sessions.length, 1);

      const rTrainCancel = await fetch(`${base}/api/v1/workforce/training-sessions/${SESS1}/cancel`, {
        method: 'POST', headers: { 'x-test-role': 'bu1_admin', 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: 'Rescheduled' })
      });
      assert.strictEqual(rTrainCancel.status, 200);

      const rLeaveReq = await fetch(`${base}/api/v1/workforce/leave-requests`, {
        method: 'POST', headers: { 'x-test-role': 'cleaner1', 'Content-Type': 'application/json' },
        body: JSON.stringify({ staffId: STAFF1, leaveTypeCode: 'casual', startDate: '2026-12-20', endDate: '2026-12-20', reason: 'Family' })
      });
      assert.strictEqual(rLeaveReq.status, 201);

      const rLeaveRev = await fetch(`${base}/api/v1/workforce/leave-requests/${LEAVE1}/review`, {
        method: 'POST', headers: { 'x-test-role': 'sup1', 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision: 'approved', reviewNote: 'Approved' })
      });
      assert.strictEqual(rLeaveRev.status, 200);

      const rAssign = await fetch(`${base}/api/v1/workforce/assignments`, {
        method: 'POST', headers: { 'x-test-role': 'sup1', 'Content-Type': 'application/json' },
        body: JSON.stringify({ staffId: STAFF1, businessUnitId: BU1, cityId: CITY1, zoneId: ZONE1 })
      });
      assert.strictEqual(rAssign.status, 201);

      const rSub = await fetch(`${base}/api/v1/workforce/substitutions`, {
        method: 'POST', headers: { 'x-test-role': 'sup1', 'Content-Type': 'application/json' },
        body: JSON.stringify({ workOccurrenceId: OCC1, substituteStaffId: STAFF2, reason: 'On leave' })
      });
      assert.strictEqual(rSub.status, 201);

      const rAlerts = await fetch(`${base}/api/v1/workforce/unassigned-alerts?businessUnitId=${BU1}`, { headers: { 'x-test-role': 'sup1' } });
      assert.strictEqual(rAlerts.status, 200);

      const rWorkload = await fetch(`${base}/api/v1/workforce/workload?businessUnitId=${BU1}`, { headers: { 'x-test-role': 'sup1' } });
      assert.strictEqual(rWorkload.status, 200);

      console.log('  PASS: 2. [MOCK PG / PENDING DB-DEV] All 25 workforce/me/attendance/operations routes wired to PG, D-18 zero-salary & attendance unification verified');
    } finally {
      await new Promise((r) => server.close(r));
    }
  }

  // 3. D-17 RBAC & Cross-BU / City / Zone Isolation
  {
    const mockDb = createMockPgDb({ ready: true });
    const { server, base } = await startTestServer(mockDb, actorFromHeader);
    try {
      // Customer denied /me/today
      const rCust = await fetch(`${base}/api/v1/workforce/me/today`, { headers: { 'x-test-role': 'customer' } });
      assert.strictEqual(rCust.status, 403);

      // Cleaner2 cannot accept cleaner1's assignment
      const rIdorAssign = await fetch(`${base}/api/v1/workforce/me/assignments/${ASSIGN1}/accept`, {
        method: 'POST', headers: { 'x-test-role': 'cleaner2' }
      });
      assert.strictEqual(rIdorAssign.status, 403);

      // Supervisor cannot override attendance (only verify)
      const rSupOverride = await fetch(`${base}/api/v1/workforce/attendance/override`, {
        method: 'POST', headers: { 'x-test-role': 'sup1', 'Content-Type': 'application/json' },
        body: JSON.stringify({ staffId: STAFF1, attendanceDate: '2026-12-17', newStatus: 'present', reason: 'Test' })
      });
      assert.strictEqual(rSupOverride.status, 403);

      // BU1 admin cannot access BU2 staff profile
      const rCrossBu = await fetch(`${base}/api/v1/workforce/staff/${STAFF_BU2}`, { headers: { 'x-test-role': 'bu1_admin' } });
      assert.strictEqual(rCrossBu.status, 403);

      // City1 manager cannot access City2 staff profile
      const rCrossCity = await fetch(`${base}/api/v1/workforce/staff/${STAFF2}`, { headers: { 'x-test-role': 'city1_mgr' } });
      assert.strictEqual(rCrossCity.status, 403);

      // Supervisor in Zone1 cannot verify Zone2 staff
      const rCrossZone = await fetch(`${base}/api/v1/workforce/attendance/verify`, {
        method: 'POST', headers: { 'x-test-role': 'sup1', 'Content-Type': 'application/json' },
        body: JSON.stringify({ staffId: STAFF2, attendanceDate: '2026-12-17', decision: 'verified' })
      });
      assert.strictEqual(rCrossZone.status, 403);

      console.log('  PASS: 3. [MOCK PG / PENDING DB-DEV] D-17 RBAC & Cross-BU / City / Zone isolation enforced');
    } finally {
      await new Promise((r) => server.close(r));
    }
  }

  // 4. Transaction & Rollback verification
  {
    const mockDb = createMockPgDb({
      ready: true,
      customHandler: async (sql) => {
        if (sql.startsWith('INSERT INTO public.staff_employment_periods')) {
          throw new Error('Simulated DB constraint error');
        }
        return undefined;
      }
    });
    const repo = createWorkforcePgRepo({ db: mockDb });
    await assert.rejects(
      () => repo.registerStaff({
        staffCode: 'STF-ERR',
        fullName: 'Rollback Test',
        phone: '9000011111',
        businessUnitId: BU1
      }),
      /Simulated DB constraint error/
    );
    assert.deepStrictEqual(mockDb.txLog, ['BEGIN', 'ROLLBACK']);
    console.log('  PASS: 4. [MOCK PG / PENDING DB-DEV] Transaction rolls back cleanly on mid-TX error');
  }

  console.log('\nWS-2A Workforce PG QA Suite Summary: 4 passed, 0 failed.\n');
}

runTests().catch((err) => {
  console.error('QA Suite Failed:', err);
  process.exit(1);
});
