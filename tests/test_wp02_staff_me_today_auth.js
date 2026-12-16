/**
 * WP-02 Regression Suite: Staff /api/v1/workforce/me/today & Self-Scope Auth
 */
'use strict';

const assert = require('assert');
const http = require('http');
const { handleApiV1Request } = require('../routes/v1/router');
const workforceMasterService = require('../services/workforceMasterService');
const attendanceShiftService = require('../services/attendanceShiftService');
const staffOperationsService = require('../services/staffOperationsService');
const orgScopeService = require('../services/orgScopeService');

async function runTests() {
  console.log('\n=== WP-02 Staff /api/v1/workforce/me/today Auth Suite ===');

  // 1. Unit check: buildActorScope maps userType:'staff' without role -> 'cleaner'
  const staffScope = orgScopeService.buildActorScope({
    userType: 'staff',
    staffId: 'STF01',
    staffCode: 'STF01',
    name: 'Demo Cleaner'
  });
  assert.strictEqual(staffScope.role, 'cleaner', 'Staff session without explicit role must normalize to cleaner');
  assert.strictEqual(staffScope.actorType, 'staff');
  assert.strictEqual(staffScope.staffId, 'STF01');
  assert.strictEqual(staffScope.isSuperadmin, false);
  console.log('  PASS: 1. buildActorScope normalizes staff session without role to cleaner');

  // Shared in-memory workforce services for HTTP tests
  const wf = workforceMasterService.createWorkforceMasterService();
  const att = attendanceShiftService.createAttendanceShiftService({ workforceMaster: wf });
  const ops = staffOperationsService.createStaffOperationsService({ workforceMaster: wf, attendanceService: att });

  const s1 = wf.registerStaff({
    businessUnitId: 'bu-vns',
    cityId: 'city-vns',
    staffCode: 'STF01',
    fullName: 'Ramesh Cleaner',
    phone: '9876543210',
    designationCode: 'cleaner'
  }).staff;
  const s2 = wf.registerStaff({
    businessUnitId: 'bu-vns',
    cityId: 'city-vns',
    staffCode: 'STF02',
    fullName: 'Suresh Cleaner',
    phone: '9876543211',
    designationCode: 'cleaner'
  }).staff;
  const s2Assign = ops.assignStaff({
    businessUnitId: 'bu-vns',
    cityId: 'city-vns',
    staffId: s2.id,
    workOccurrenceId: 'occ-s2-1',
    scheduledDate: '2026-12-16',
    serviceCategory: 'car_wash'
  });

  const server = http.createServer(async (req, res) => {
    const parsedUrl = new URL(req.url, 'http://127.0.0.1');
    await handleApiV1Request(req, res, parsedUrl, {
      resolveAuthContext: async (request) => {
        const cookie = request.headers.cookie || '';
        if (cookie.includes('cwp_stf_sess=valid_s1')) {
          return {
            actorType: 'staff',
            actor: { userType: 'staff', staffId: s1.id, staffCode: 'STF01', name: 'Ramesh Cleaner' },
            scope: null,
            usedCookieAuth: true,
            csrfToken: 'valid-csrf'
          };
        }
        if (cookie.includes('cwp_adm_sess=valid_admin')) {
          return {
            actorType: 'admin',
            actor: { userType: 'admin', adminId: 'env-admin', adminRole: 'superadmin', username: 'admin' },
            scope: null,
            usedCookieAuth: true,
            csrfToken: 'valid-csrf'
          };
        }
        const err = new Error('Unauthorized');
        err.statusCode = 401;
        err.code = 'UNAUTHORIZED';
        throw err;
      },
      verifyCsrf: (request, authCtx) => {
        return request.headers['x-csrf-token'] === authCtx.csrfToken;
      },
      deps: { workforceMaster: wf, attendanceService: att, operationsService: ops }
    });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}`;

  try {
    // 2. Unauthenticated request fails closed (401)
    const rUnauth = await fetch(`${base}/api/v1/workforce/me/today?date=2026-12-16`);
    assert.strictEqual(rUnauth.status, 401);
    console.log('  PASS: 2. Unauthenticated GET /api/v1/workforce/me/today rejected with 401');

    // 3. Valid staff cookie session gets 200 and ignores client-supplied ?staffId=STF02
    const rStaff = await fetch(`${base}/api/v1/workforce/me/today?date=2026-12-16&staffId=${s2.id}`, {
      headers: { Cookie: 'cwp_stf_sess=valid_s1' }
    });
    assert.strictEqual(rStaff.status, 200);
    const jStaff = await rStaff.json();
    assert.strictEqual(jStaff.success, true);
    assert.strictEqual(jStaff.data.profile.id, s1.id, 'Must return authenticated staff profile only, ignoring query staffId');
    assert.strictEqual(jStaff.data.assignments.length, 0, 'Must not leak STF02 assignments');
    console.log('  PASS: 3. Valid staff cookie session returns 200 with own profile & ignores query staffId');

    // 4. Staff IDOR attempt on /staff/:otherId rejected (403)
    const rIdor = await fetch(`${base}/api/v1/workforce/staff/${s2.id}/kyc`, {
      headers: { Cookie: 'cwp_stf_sess=valid_s1' }
    });
    assert.strictEqual(rIdor.status, 403);
    console.log('  PASS: 4. Cross-staff KYC/profile IDOR attempt rejected with 403');

    // 5. Cross-staff assignment accept rejected (403)
    const rCrossAssign = await fetch(`${base}/api/v1/workforce/me/assignments/${s2Assign.id}/accept`, {
      method: 'POST',
      headers: { Cookie: 'cwp_stf_sess=valid_s1', 'X-CSRF-Token': 'valid-csrf' }
    });
    assert.strictEqual(rCrossAssign.status, 403);
    console.log('  PASS: 5. Cross-staff assignment accept rejected with 403');

    // 6. Staff cookie mutation without CSRF rejected (403)
    const rNoCsrf = await fetch(`${base}/api/v1/workforce/me/attendance/checkin`, {
      method: 'POST',
      headers: { Cookie: 'cwp_stf_sess=valid_s1', 'Content-Type': 'application/json' },
      body: JSON.stringify({ attendanceDate: '2026-12-16' })
    });
    assert.strictEqual(rNoCsrf.status, 403);
    console.log('  PASS: 6. Cookie-authenticated staff mutation without X-CSRF-Token rejected with 403');

    // 7. Admin session without staffId calling /me/today rejected (403)
    const rAdmin = await fetch(`${base}/api/v1/workforce/me/today?date=2026-12-16`, {
      headers: { Cookie: 'cwp_adm_sess=valid_admin' }
    });
    assert.strictEqual(rAdmin.status, 403);
    console.log('  PASS: 7. Admin without staffId calling /me/today rejected with 403 STAFF_IDENTITY_REQUIRED');
  } finally {
    server.close();
  }

  console.log('\nWP-02 Staff Auth Suite Summary: 7 passed, 0 failed.\n');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
