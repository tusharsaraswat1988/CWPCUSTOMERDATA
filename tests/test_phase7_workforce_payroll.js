/**
 * CWP Phase 7 — Workforce, Attendance, Staff Operations & Payroll Test Suite
 *
 * NOTE: All tests in this suite run against isolated in-memory stores and
 * mocked HTTP request/response objects (no production/staging DB access).
 */
'use strict';

const assert = require('assert');
const { Readable } = require('stream');
const orgScopeService = require('../services/orgScopeService');
const workforceMasterService = require('../services/workforceMasterService');
const attendanceShiftService = require('../services/attendanceShiftService');
const staffOperationsService = require('../services/staffOperationsService');
const compensationService = require('../services/compensationService');
const payrollEngineService = require('../services/payrollEngineService');
const financialLedgerService = require('../services/financialLedgerService');
const { handleApiV1Request } = require('../routes/v1/router');

const BU1 = '11111111-1111-1111-1111-111111111111';
const BU2 = '22222222-2222-2222-2222-222222222222';
const CITY_VNS = 'aaaa1111-1111-1111-1111-111111111111';
const CITY_LKO = 'bbbb2222-2222-2222-2222-222222222222';
const ZONE_1 = 'cccc3333-3333-3333-3333-333333333333';
const ZONE_2 = 'dddd4444-4444-4444-4444-444444444444';

function makeScope(role, opts = {}) {
  return orgScopeService.buildActorScope({
    id: opts.id || opts.staffId || `${role}-id`,
    username: opts.username || role,
    role,
    staffId: opts.staffId || null,
    customerId: opts.customerId || null,
    businessUnitIds: opts.businessUnitIds || [BU1],
    cityIds: opts.cityIds || [CITY_VNS],
    zoneIds: opts.zoneIds || [ZONE_1]
  });
}

function createMockReqRes(method, urlPath, body = null) {
  const payload = body ? JSON.stringify(body) : '';
  const req = Readable.from(payload ? [Buffer.from(payload)] : []);
  req.method = method;
  req.url = urlPath;
  req.headers = { 'content-type': 'application/json' };
  const res = {
    statusCode: 200,
    headers: {},
    body: '',
    writeHead(code, headers) {
      this.statusCode = code;
      this.headers = headers || {};
    },
    end(chunk) {
      if (chunk) this.body += chunk.toString();
    },
    json() {
      return JSON.parse(this.body || '{}');
    }
  };
  return { req, res };
}

function createFixture() {
  const wf = workforceMasterService.createWorkforceMasterService();
  const att = attendanceShiftService.createAttendanceShiftService({ workforceMaster: wf });
  const ops = staffOperationsService.createStaffOperationsService({ workforceMaster: wf, attendanceService: att });
  const comp = compensationService.createCompensationService();
  const ledger = financialLedgerService.createFinancialLedgerEngine();
  const payroll = payrollEngineService.createPayrollEngineService({
    workforceMaster: wf,
    attendanceService: att,
    compensationService: comp,
    ledgerEngine: ledger
  });
  return { wf, att, ops, comp, ledger, payroll };
}

async function runTests() {
  let passed = 0;
  async function test(name, fn) {
    await fn();
    passed += 1;
    console.log(`  PASS: ${name}`);
  }

  console.log('\n=== CWP Phase 7 Workforce, Attendance, Operations & Payroll Suite (In-Memory / Mocked HTTP) ===');

  await test('1-3. Staff lifecycle, duplicate guard, BU/city transfer preserving history, and termination revoking access', () => {
    const { wf } = createFixture();
    const admin = makeScope('business_unit_admin', { businessUnitIds: [BU1, BU2] });
    const { staff: s1 } = wf.registerStaff({
      staffCode: 'CWP-001',
      fullName: 'Ramesh Kumar',
      phone: '9876543210',
      businessUnitId: BU1,
      cityId: CITY_VNS,
      zoneId: ZONE_1,
      joiningDate: '2026-12-01',
      emergencyContact: { name: 'Sita Devi', phone: '9876543211', relation: 'Spouse' },
      scope: admin
    });

    assert.throws(() => wf.registerStaff({
      staffCode: 'CWP-001',
      fullName: 'Duplicate',
      phone: '9999999999',
      businessUnitId: BU1,
      scope: admin
    }), /Duplicate staffCode/);

    wf.transferStaff({
      staffId: s1.id,
      toBusinessUnitId: BU1,
      toCityId: CITY_LKO,
      toZoneId: ZONE_2,
      effectiveDate: '2026-12-10',
      reason: 'Lucknow expansion',
      scope: admin
    });

    const profile = wf.getStaffProfile({ staffId: s1.id, scope: admin });
    assert.strictEqual(profile.cityId, CITY_LKO);
    assert.strictEqual(profile.employmentHistory.length, 2);
    assert.strictEqual(profile.employmentHistory[0].isCurrent, false);
    assert.strictEqual(profile.employmentHistory[1].isCurrent, true);

    const terminated = wf.updateEmploymentState({
      staffId: s1.id,
      newStatus: 'terminated',
      exitDate: '2026-12-15',
      reason: 'Resigned',
      scope: admin
    });
    assert.strictEqual(terminated.accessRevoked, true);
    assert.ok(wf.store.revokedStaffSessions.has(s1.id));
  });

  await test('4-7. Attendance check-in/out independent of jobs, duplicate prevention, shifts, weekly-off, leave, correction & override audit', () => {
    const { wf, att } = createFixture();
    const admin = makeScope('business_unit_admin');
    const sup = makeScope('supervisor');
    const { staff: s1 } = wf.registerStaff({
      staffCode: 'CWP-002',
      fullName: 'Suresh Yadav',
      phone: '9876543220',
      businessUnitId: BU1,
      cityId: CITY_VNS,
      zoneId: ZONE_1,
      scope: admin
    });

    const shift = att.createShift({
      businessUnitId: BU1,
      code: 'MORNING',
      name: 'Morning Shift',
      startTime: '06:00',
      endTime: '14:00',
      graceLateMinutes: 15,
      scope: admin
    });
    att.assignShiftAndWeeklyOff({ staffId: s1.id, shiftId: shift.id, weeklyOffDays: [0], effectiveFrom: '2026-12-01', scope: admin });
    att.registerHoliday({ businessUnitId: BU1, cityId: CITY_VNS, date: '2026-12-25', name: 'Christmas', scope: admin });

    const cleanerScope = makeScope('cleaner', { staffId: s1.id });
    // 06:05 IST = 00:35 UTC
    const ci = att.checkIn({ staffId: s1.id, attendanceDate: '2026-12-14', checkinAt: '2026-12-14T00:35:00.000Z', scope: cleanerScope });
    assert.strictEqual(ci.status, 'present');

    // Duplicate check-in prevented
    assert.throws(() => att.checkIn({
      staffId: s1.id,
      attendanceDate: '2026-12-14',
      checkinAt: '2026-12-14T00:40:00.000Z',
      scope: cleanerScope
    }), /Duplicate check-in/);

    // 15:05 IST = 09:35 UTC -> 9 hours worked -> 60 mins overtime
    const co = att.checkOut({ staffId: s1.id, attendanceDate: '2026-12-14', checkoutAt: '2026-12-14T09:35:00.000Z', scope: cleanerScope });
    assert.strictEqual(co.workedHours, 9);
    assert.strictEqual(co.overtimeMinutes, 60);

    // Leave request & supervisor approval
    const lv = att.requestLeave({ staffId: s1.id, leaveTypeCode: 'casual', startDate: '2026-12-15', endDate: '2026-12-15', reason: 'Family', scope: cleanerScope });
    att.reviewLeave({ leaveRequestId: lv.id, decision: 'approved', scope: sup });
    const lvAtt = att.listAttendance({ staffId: s1.id, startDate: '2026-12-15', endDate: '2026-12-15' });
    assert.strictEqual(lvAtt[0].status, 'on_leave');

    // Correction request & supervisor verification
    const corr = att.requestCorrection({ staffId: s1.id, attendanceDate: '2026-12-16', requestedStatus: 'present', reason: 'GPS glitch', scope: cleanerScope });
    att.reviewCorrection({ correctionId: corr.id, decision: 'approved', scope: sup });
    att.verifyAttendance({ staffId: s1.id, attendanceDate: '2026-12-14', scope: sup });

    // Supervisor CANNOT override attendance; City Manager / Admin CAN with reason
    assert.throws(() => att.overrideAttendance({
      staffId: s1.id, attendanceDate: '2026-12-14', newStatus: 'half_day', reason: 'Test', scope: sup
    }), /not granted 'workforce.attendance.override'/);

    const overridden = att.overrideAttendance({
      staffId: s1.id, attendanceDate: '2026-12-16', newStatus: 'half_day', workedHours: 4, reason: 'Verified half day', scope: admin
    });
    assert.strictEqual(overridden.verificationStatus, 'overridden');
    assert.ok(att.store.auditEvents.some((e) => e.action === 'admin_override'));
  });

  await test('8. Staff substitution preserves original job ownership & unassigned alerts', () => {
    const { wf, ops } = createFixture();
    const sup = makeScope('supervisor');
    const admin = makeScope('business_unit_admin');
    const { staff: s1 } = wf.registerStaff({ staffCode: 'CWP-010', fullName: 'Staff A', phone: '9000000010', businessUnitId: BU1, cityId: CITY_VNS, zoneId: ZONE_1, scope: admin });
    const { staff: s2 } = wf.registerStaff({ staffCode: 'CWP-011', fullName: 'Staff B', phone: '9000000011', businessUnitId: BU1, cityId: CITY_VNS, zoneId: ZONE_1, scope: admin });

    const occ = ops.registerWorkOccurrence({ businessUnitId: BU1, cityId: CITY_VNS, zoneId: ZONE_1, scheduledDate: '2026-12-16', assignedStaffId: s1.id });
    ops.registerWorkOccurrence({ businessUnitId: BU1, cityId: CITY_VNS, zoneId: ZONE_1, scheduledDate: '2026-12-16', assignedStaffId: null });

    assert.strictEqual(ops.listUnassignedWorkAlerts({ businessUnitId: BU1, scheduledDate: '2026-12-16', scope: sup }).length, 1);

    const sub = ops.substituteWorkOccurrence({ workOccurrenceId: occ.id, substituteStaffId: s2.id, reason: 'Sick leave', scope: sup });
    assert.strictEqual(sub.workOccurrence.assignedStaffId, s2.id);
    assert.strictEqual(sub.workOccurrence.originalStaffId, s1.id);
    assert.strictEqual(sub.substitution.preservesOriginalOwnership, true);
  });

  await test('9, 18. D-17 RBAC boundaries & KYC private storage isolation', () => {
    const { wf } = createFixture();
    const admin = makeScope('business_unit_admin');
    const fin = makeScope('finance_admin');
    const sup = makeScope('supervisor');
    const { staff: s1 } = wf.registerStaff({ staffCode: 'CWP-020', fullName: 'KYC Staff', phone: '9000000020', businessUnitId: BU1, cityId: CITY_VNS, zoneId: ZONE_1, scope: admin });

    // Reject public URLs for KYC
    assert.throws(() => wf.addKycDocument({
      staffId: s1.id, docType: 'aadhaar', docNumberMasked: 'XXXX-1234', storageKey: '/uploads/aadhaar.jpg', scope: admin
    }), /never public URLs/);

    wf.addKycDocument({
      staffId: s1.id, docType: 'aadhaar', docNumberMasked: 'XXXX-1234', storageKey: 'private-kyc/bu1/cwp-020/aadhaar.enc', scope: admin
    });

    assert.strictEqual(wf.listKycDocuments({ staffId: s1.id, scope: admin }).length, 1);
    assert.throws(() => wf.listKycDocuments({ staffId: s1.id, scope: sup }), /not granted 'workforce.staff.kyc.read'/);
    assert.throws(() => wf.listKycDocuments({ staffId: s1.id, scope: fin }), /not granted 'workforce.staff.kyc.read'/);
  });

  await test('10-17. Compensation versioning, verified-work gating, reproducible payroll, immutability, partial settlement, ledger & concurrency', () => {
    const { wf, att, ops, comp, ledger, payroll } = createFixture();
    const admin = makeScope('business_unit_admin');
    const fin = makeScope('finance_admin');
    const sup = makeScope('supervisor');
    const superadmin = makeScope('superadmin');

    const { staff: s1 } = wf.registerStaff({ staffCode: 'CWP-030', fullName: 'Payroll Cleaner', phone: '9000000030', businessUnitId: BU1, cityId: CITY_VNS, zoneId: ZONE_1, scope: admin });

    // v1 rule: Rs 50/cleaning effective Dec 1
    comp.createRuleVersion({
      businessUnitId: BU1,
      staffId: s1.id,
      ruleName: 'Cleaner Per-Cleaning',
      modelType: 'per_cleaning',
      perUnitRate: 50,
      effectiveFrom: '2026-12-01',
      scope: admin
    });
    // v2 rule: Rs 75/cleaning effective Dec 15
    comp.createRuleVersion({
      businessUnitId: BU1,
      staffId: s1.id,
      ruleName: 'Cleaner Per-Cleaning Revised',
      modelType: 'per_cleaning',
      perUnitRate: 75,
      effectiveFrom: '2026-12-15',
      scope: admin
    });

    // Unverified job must fail closed
    const occUnverified = ops.registerWorkOccurrence({ businessUnitId: BU1, cityId: CITY_VNS, scheduledDate: '2026-12-10', assignedStaffId: s1.id, status: 'completed' });
    assert.throws(() => comp.snapshotVerifiedWork({ workOccurrence: occUnverified, staffId: s1.id }), /unverified or incomplete/);

    // Historical job on Dec 10 retains v1 (Rs 50); job on Dec 16 gets v2 (Rs 75)
    const occ1 = ops.registerWorkOccurrence({ businessUnitId: BU1, cityId: CITY_VNS, scheduledDate: '2026-12-10', assignedStaffId: s1.id, status: 'verified' });
    const occ2 = ops.registerWorkOccurrence({ businessUnitId: BU1, cityId: CITY_VNS, scheduledDate: '2026-12-16', assignedStaffId: s1.id, status: 'verified' });
    const snap1 = comp.snapshotVerifiedWork({ workOccurrence: occ1, staffId: s1.id });
    const snap2 = comp.snapshotVerifiedWork({ workOccurrence: occ2, staffId: s1.id });
    assert.strictEqual(snap1.amount, 50);
    assert.strictEqual(snap1.ruleVersion, 1);
    assert.strictEqual(snap2.amount, 75);
    assert.strictEqual(snap2.ruleVersion, 2);

    const run = payroll.createPeriod({ businessUnitId: BU1, periodCode: '2026-12', startDate: '2026-12-01', endDate: '2026-12-31', scope: fin });
    const calc1 = payroll.calculatePayroll({
      payrollRunId: run.id,
      incentives: [{ staffId: s1.id, workOccurrenceId: occ1.id, code: 'SPOT_BONUS', amount: 25, description: 'Zero-complaint bonus' }],
      scope: fin
    });
    const calc2 = payroll.calculatePayroll({
      payrollRunId: run.id,
      incentives: [{ staffId: s1.id, workOccurrenceId: occ1.id, code: 'SPOT_BONUS', amount: 25, description: 'Zero-complaint bonus' }],
      scope: fin
    });
    assert.strictEqual(calc1.totalNetPayable, 150); // 50 + 75 + 25
    assert.strictEqual(calc1.sourceHash, calc2.sourceHash); // Reproducible

    // Duplicate base piece-rate on same workOccurrence rejected
    assert.throws(() => payroll.addPayrollItem({
      payrollRunId: run.id,
      staffId: s1.id,
      workOccurrenceId: occ1.id,
      earningComponentCode: 'SECOND_BASE',
      earningComponentType: 'per_job_fee',
      description: 'Dup base',
      amount: 50
    }), /Duplicate base piece-rate/);

    // Supervisor cannot approve payroll
    assert.throws(() => payroll.approvePayroll({ payrollRunId: run.id, scope: sup }), /not granted 'workforce.payroll.approve'/);

    const approved = payroll.approvePayroll({ payrollRunId: run.id, scope: fin });
    assert.strictEqual(approved.status, 'approved');
    assert.strictEqual(approved.totalSettled, 0); // Approval does NOT mark paid

    // Finalize -> immutable
    payroll.finalizePayroll({ payrollRunId: run.id, scope: fin });
    assert.throws(() => payroll.calculatePayroll({ payrollRunId: run.id, scope: fin }), /Cannot recalculate finalized/);

    // Partial settlement + ledger integration
    const st1 = payroll.recordSettlement({
      payrollRunId: run.id, staffId: s1.id, amount: 100, paymentMethod: 'upi', referenceUtr: 'UTR-SAL-001', idempotencyKey: 'settle-1', scope: fin
    });
    assert.strictEqual(st1.amount, 100);
    assert.ok(st1.ledgerEntryId);
    assert.strictEqual(ledger.listEntries({ businessUnitId: BU1 }).length, 1);

    let summary = payroll.getRunSummary(run.id, { scope: fin });
    assert.strictEqual(summary.status, 'partially_settled');
    assert.strictEqual(summary.outstanding, 50);

    // Over-settlement denied
    assert.throws(() => payroll.recordSettlement({
      payrollRunId: run.id, staffId: s1.id, amount: 60, paymentMethod: 'cash', scope: fin
    }), /exceeds staff outstanding/);

    // Final settlement completes run
    payroll.recordSettlement({
      payrollRunId: run.id, staffId: s1.id, amount: 50, paymentMethod: 'bank_transfer', referenceUtr: 'UTR-SAL-002', scope: fin
    });
    summary = payroll.getRunSummary(run.id, { scope: fin });
    assert.strictEqual(summary.status, 'settled');
    assert.strictEqual(summary.outstanding, 0);

    // Concurrency guard check
    payroll.store.inFlightRuns.add(run.id);
    assert.throws(() => payroll.finalizePayroll({ payrollRunId: run.id, scope: superadmin }), /Concurrent payroll operation/);
    payroll.store.inFlightRuns.delete(run.id);
  });

  await test('HTTP /api/v1/workforce/* & /api/v1/payroll/* D-17 isolation & Staff PWA self-scope', async () => {
    const fixture = createFixture();
    const admin = makeScope('business_unit_admin');
    const { staff: s1 } = fixture.wf.registerStaff({
      staffCode: 'CWP-040', fullName: 'HTTP Staff', phone: '9000000040', businessUnitId: BU1, cityId: CITY_VNS, zoneId: ZONE_1, scope: admin
    });
    const cleanerAuth = { actor: { id: 'u1', role: 'cleaner', staffId: s1.id, businessUnitIds: [BU1] }, scope: makeScope('cleaner', { staffId: s1.id }) };
    const customerAuth = { actor: { id: 'c1', role: 'customer', customerId: 'cust-1' }, scope: makeScope('customer', { customerId: 'cust-1' }) };

    const deps = {
      workforceMaster: fixture.wf,
      attendanceService: fixture.att,
      operationsService: fixture.ops,
      compensationService: fixture.comp,
      payrollEngine: fixture.payroll
    };

    // Cleaner can access /api/v1/workforce/me/today
    const r1 = createMockReqRes('GET', '/api/v1/workforce/me/today');
    await handleApiV1Request(r1.req, r1.res, new URL('http://localhost/api/v1/workforce/me/today'), {
      resolveAuthContext: async () => cleanerAuth,
      deps
    });
    assert.strictEqual(r1.res.statusCode, 200);
    assert.strictEqual(r1.res.json().data.profile.staffCode, 'CWP-040');

    // Cleaner CANNOT access /api/v1/payroll/runs
    const r2 = createMockReqRes('GET', '/api/v1/payroll/runs');
    await handleApiV1Request(r2.req, r2.res, new URL('http://localhost/api/v1/payroll/runs'), {
      resolveAuthContext: async () => cleanerAuth,
      deps
    });
    assert.strictEqual(r2.res.statusCode, 403);

    // Customer CANNOT access /api/v1/workforce/me/today
    const r3 = createMockReqRes('GET', '/api/v1/workforce/me/today');
    await handleApiV1Request(r3.req, r3.res, new URL('http://localhost/api/v1/workforce/me/today'), {
      resolveAuthContext: async () => customerAuth,
      deps
    });
    assert.strictEqual(r3.res.statusCode, 403);
  });

  console.log(`\nPhase 7 Workforce & Payroll Suite Summary: ${passed} passed, 0 failed.\n`);
}

runTests().catch((err) => {
  console.error('Phase 7 test suite failed:', err);
  process.exit(1);
});
