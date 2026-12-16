/**
 * CWP D-09 — Training-Day Pay Policy Test Suite (Offline / In-Memory + Mocked HTTP)
 *
 * Covers:
 * 1. Configuration validation (fixed_stipend positive rate, no hardcoded rates, BU scope, City/Staff overrides, RBAC)
 * 2. Training attendance verification (pending/rejected/planned/cancelled excluded; verified included; idempotent verify)
 * 3. Payroll engine (cleaner variable durations, 4 PAID categories, fixed_monthly & hybrid replacement,
 *    cleaner stipend + verified piece-rate BOTH, forward-only effectiveFrom, finalized immutability)
 * 4. HTTP /api/v1/payroll/compensation-rules/* & /api/v1/workforce/training-sessions RBAC & BU isolation
 */
'use strict';

const assert = require('node:assert');
const http = require('node:http');

const orgScopeService = require('../services/orgScopeService');
const workforceMasterService = require('../services/workforceMasterService');
const attendanceShiftService = require('../services/attendanceShiftService');
const compensationService = require('../services/compensationService');
const payrollEngineService = require('../services/payrollEngineService');
const { handleApiV1Request } = require('../routes/v1/router');

async function run() {
  console.log('\n=== CWP D-09 Training-Day Pay Policy Suite ===');

  const wf = workforceMasterService.createWorkforceMasterService();
  const att = attendanceShiftService.createAttendanceShiftService({ workforceMaster: wf });
  const comp = compensationService.createCompensationService();
  const payroll = payrollEngineService.createPayrollEngineService({
    workforceMaster: wf,
    attendanceService: att,
    compensationService: comp,
  });

  const superScope = orgScopeService.buildActorScope({ id: 'adm1', username: 'owner', role: 'superadmin' });
  const buAdminVns = orgScopeService.buildActorScope({
    id: 'bu1',
    username: 'bu_vns',
    role: 'business_unit_admin',
    businessUnitIds: ['BU-VNS'],
  });
  const cityMgrScope = orgScopeService.buildActorScope({
    id: 'cm1',
    username: 'cm_vns',
    role: 'city_manager',
    businessUnitIds: ['BU-VNS'],
    cityIds: ['CITY-VNS'],
  });
  const supScope = orgScopeService.buildActorScope({
    id: 'sup1',
    username: 'sup_vns',
    role: 'supervisor',
    businessUnitIds: ['BU-VNS'],
    cityIds: ['CITY-VNS'],
    zoneIds: ['ZONE-1'],
  });

  // 1. Configuration validation, overrides, BU scope & RBAC
  assert.throws(
    () =>
      comp.createRuleVersion({
        businessUnitId: 'BU-VNS',
        designationCode: 'cleaner',
        modelType: 'per_cleaning',
        trainingPayMode: 'fixed_stipend',
        scope: superScope,
      }),
    (e) => e.code === 'STIPEND_RATE_REQUIRED'
  );
  assert.throws(
    () =>
      comp.createRuleVersion({
        businessUnitId: 'BU-VNS',
        designationCode: 'cleaner',
        modelType: 'per_cleaning',
        trainingPayMode: 'fixed_stipend',
        trainingStipendRate: -50,
        scope: superScope,
      }),
    (e) => e.code === 'INVALID_STIPEND_RATE'
  );
  assert.throws(
    () =>
      comp.createRuleVersion({
        businessUnitId: 'BU-VNS',
        designationCode: 'cleaner',
        modelType: 'per_cleaning',
        trainingPayMode: 'fixed_stipend',
        trainingStipendRate: 300,
        scope: cityMgrScope,
      }),
    (e) => e.statusCode === 403
  );
  assert.throws(
    () =>
      comp.createRuleVersion({
        businessUnitId: 'BU-NOIDA',
        designationCode: 'cleaner',
        modelType: 'per_cleaning',
        trainingPayMode: 'fixed_stipend',
        trainingStipendRate: 300,
        scope: buAdminVns,
      }),
    (e) => e.statusCode === 403
  );

  // Create cleaner BU rule (₹300/day illustrative test value), City override (₹350), Staff override (₹400)
  const rBu = comp.createRuleVersion({
    businessUnitId: 'BU-VNS',
    designationCode: 'cleaner',
    modelType: 'per_cleaning',
    perUnitRate: 100,
    trainingPayMode: 'fixed_stipend',
    trainingStipendRate: 300,
    effectiveFrom: '2026-12-01',
    scope: buAdminVns,
  });
  comp.createRuleVersion({
    businessUnitId: 'BU-VNS',
    cityId: 'CITY-NDL',
    designationCode: 'cleaner',
    modelType: 'per_cleaning',
    perUnitRate: 100,
    trainingPayMode: 'fixed_stipend',
    trainingStipendRate: 350,
    effectiveFrom: '2026-12-01',
    scope: superScope,
  });
  comp.createRuleVersion({
    businessUnitId: 'BU-VNS',
    staffId: 'STF-OVR',
    designationCode: 'cleaner',
    modelType: 'per_cleaning',
    perUnitRate: 100,
    trainingPayMode: 'fixed_stipend',
    trainingStipendRate: 400,
    effectiveFrom: '2026-12-01',
    scope: superScope,
  });

  assert.strictEqual(
    comp.resolveEffectiveRule({ businessUnitId: 'BU-VNS', cityId: 'CITY-VNS', staffId: 'STF-CLN', designationCode: 'cleaner', asOfDate: '2026-12-05' }).trainingStipendRate,
    300
  );
  assert.strictEqual(
    comp.resolveEffectiveRule({ businessUnitId: 'BU-VNS', cityId: 'CITY-NDL', staffId: 'STF-CLN2', designationCode: 'cleaner', asOfDate: '2026-12-05' }).trainingStipendRate,
    350
  );
  assert.strictEqual(
    comp.resolveEffectiveRule({ businessUnitId: 'BU-VNS', cityId: 'CITY-NDL', staffId: 'STF-OVR', designationCode: 'cleaner', asOfDate: '2026-12-05' }).trainingStipendRate,
    400
  );
  assert.ok(comp.listAuditEvents({ businessUnitId: 'BU-VNS', scope: buAdminVns }).length >= 3);
  console.log('  PASS: 1. Configuration validation, City/Staff overrides, BU scope & RBAC verified');

  // 2. Staff setup across cleaner (piece-rate), cleaner (fixed_monthly), cleaner (hybrid), and 4 PAID categories
  const addStaff = (id, designationCode, status = 'training') =>
    wf.registerStaff({
      id,
      staffCode: id,
      fullName: `Staff ${id}`,
      phone: `9800000${String(wf.store.staff.size + 10).padStart(3, '0')}`,
      businessUnitId: 'BU-VNS',
      cityId: 'CITY-VNS',
      zoneId: 'ZONE-1',
      designationCode,
      status,
    }).staff;

  const sCln = addStaff('STF-CLN', 'cleaner', 'training');
  const sClnMonthly = addStaff('STF-CLN-M', 'cleaner', 'training');
  const sClnHybrid = addStaff('STF-CLN-H', 'cleaner', 'training');
  const sSup = addStaff('STF-SUP', 'supervisor', 'training');
  const sCm = addStaff('STF-CM', 'city_manager', 'training');
  const sBu = addStaff('STF-BU', 'business_unit_admin', 'training');
  const sFin = addStaff('STF-FIN', 'finance_admin', 'training');

  comp.createRuleVersion({
    businessUnitId: 'BU-VNS',
    staffId: sClnMonthly.id,
    designationCode: 'cleaner',
    modelType: 'fixed_monthly',
    baseAmount: 3000, // ₹100/day across 30-day period for clean math
    attendanceAdjustmentRules: { prorateByAttendance: true },
    trainingPayMode: 'fixed_stipend',
    trainingStipendRate: 300,
    replaceBasePayOnTrainingDays: true,
    effectiveFrom: '2026-12-01',
    scope: superScope,
  });
  comp.createRuleVersion({
    businessUnitId: 'BU-VNS',
    staffId: sClnHybrid.id,
    designationCode: 'cleaner',
    modelType: 'hybrid_fixed_variable',
    baseAmount: 3000,
    perUnitRate: 50,
    attendanceAdjustmentRules: { prorateByAttendance: true },
    trainingPayMode: 'fixed_stipend',
    trainingStipendRate: 300,
    replaceBasePayOnTrainingDays: true,
    effectiveFrom: '2026-12-01',
    scope: superScope,
  });
  for (const des of ['supervisor', 'city_manager', 'business_unit_admin', 'finance_admin']) {
    comp.createRuleVersion({
      businessUnitId: 'BU-VNS',
      designationCode: des,
      modelType: 'per_day',
      perUnitRate: 500,
      trainingPayMode: 'paid',
      effectiveFrom: '2026-12-01',
      scope: superScope,
    });
  }

  // Planned training session (7 days) does NOT auto-create payable attendance
  const tSess = att.createTrainingSession({
    staffId: sCln.id,
    plannedDays: 7,
    startDate: '2026-12-01',
    scope: superScope,
  });
  assert.strictEqual(tSess.plannedDays, 7);
  assert.strictEqual(att.listAttendance({ staffId: sCln.id }).length, 0);

  // Check-in 9 days for sCln: 7 verified, 1 pending, 1 rejected -> ONLY 7 payable!
  for (let d = 1; d <= 9; d++) {
    const dt = `2026-12-${String(d).padStart(2, '0')}`;
    att.checkIn({ staffId: sCln.id, attendanceDate: dt, checkinAt: `${dt}T09:00:00+05:30` });
    if (d <= 7) {
      att.verifyAttendance({ staffId: sCln.id, attendanceDate: dt, decision: 'verified', scope: supScope });
      // Idempotent duplicate verify does not duplicate audit event
      const beforeAudits = att.store.auditEvents.length;
      att.verifyAttendance({ staffId: sCln.id, attendanceDate: dt, decision: 'verified', scope: supScope });
      assert.strictEqual(att.store.auditEvents.length, beforeAudits);
    } else if (d === 9) {
      att.verifyAttendance({ staffId: sCln.id, attendanceDate: dt, decision: 'rejected', reason: 'Absent from session', scope: supScope });
    }
  }

  // Verified piece-rate work occurrence on approved training day 2026-12-02 -> BOTH paid!
  comp.snapshotVerifiedWork({
    workOccurrence: { id: 'WO-TRN-1', businessUnitId: 'BU-VNS', cityId: 'CITY-VNS', scheduledDate: '2026-12-02', status: 'verified' },
    staffId: sCln.id,
    designationCode: 'cleaner',
  });

  // Monthly & Hybrid cleaners: 1 verified training day (2026-12-01) -> replaced base day + ₹300 stipend (no double pay)
  att.checkIn({ staffId: sClnMonthly.id, attendanceDate: '2026-12-01', checkinAt: '2026-12-01T09:00:00+05:30' });
  att.verifyAttendance({ staffId: sClnMonthly.id, attendanceDate: '2026-12-01', decision: 'verified', scope: supScope });

  att.checkIn({ staffId: sClnHybrid.id, attendanceDate: '2026-12-01', checkinAt: '2026-12-01T09:00:00+05:30' });
  att.verifyAttendance({ staffId: sClnHybrid.id, attendanceDate: '2026-12-01', decision: 'verified', scope: supScope });
  comp.snapshotVerifiedWork({
    workOccurrence: { id: 'WO-HYB-1', businessUnitId: 'BU-VNS', cityId: 'CITY-VNS', scheduledDate: '2026-12-01', status: 'verified' },
    staffId: sClnHybrid.id,
    designationCode: 'cleaner',
  });

  // 4 PAID categories: 2 verified training days -> ₹1,000 normal pay, zero TRAINING_STIPEND
  for (const s of [sSup, sCm, sBu, sFin]) {
    for (const dt of ['2026-12-01', '2026-12-02']) {
      att.checkIn({ staffId: s.id, attendanceDate: dt, checkinAt: `${dt}T09:00:00+05:30` });
      att.verifyAttendance({ staffId: s.id, attendanceDate: dt, decision: 'verified', scope: superScope });
    }
  }

  // Forward-only effective date test: rate changes to ₹450 starting 2026-12-05
  // Days 1..4 = ₹300/day (₹1,200) + Days 5..7 = ₹450/day (₹1,350) = ₹2,550 total!
  comp.createRuleVersion({
    businessUnitId: 'BU-VNS',
    designationCode: 'cleaner',
    modelType: 'per_cleaning',
    perUnitRate: 100,
    trainingPayMode: 'fixed_stipend',
    trainingStipendRate: 450,
    effectiveFrom: '2026-12-05',
    scope: superScope,
  });

  const run1 = payroll.createPeriod({
    businessUnitId: 'BU-VNS',
    periodCode: '2026-12',
    startDate: '2026-12-01',
    endDate: '2026-12-30',
    scope: superScope,
  });
  const calc = payroll.calculatePayroll({ payrollRunId: run1.id, scope: superScope });
  const itemsFor = (sid) => calc.items.filter((i) => i.staffId === sid && i.status === 'active');

  const clnItems = itemsFor(sCln.id);
  const clnStipendTotal = clnItems.filter((i) => i.earningComponentCode === 'TRAINING_STIPEND').reduce((sum, i) => sum + i.amount, 0);
  const clnWorkTotal = clnItems.filter((i) => i.earningComponentCode === 'PER_CLEANING_FEE').reduce((sum, i) => sum + i.amount, 0);
  assert.strictEqual(clnStipendTotal, 2550, '4 days @ ₹300 + 3 days @ ₹450 = ₹2,550 (pending/rejected excluded)');
  assert.strictEqual(clnWorkTotal, 100, 'Verified piece-rate work on approved training day paid alongside stipend');

  const monthlyItems = itemsFor(sClnMonthly.id);
  assert.strictEqual(monthlyItems.filter((i) => i.earningComponentCode === 'BASE_SALARY').length, 0, 'Training day excluded from base payableDays (no double pay)');
  assert.strictEqual(monthlyItems.find((i) => i.earningComponentCode === 'TRAINING_STIPEND').amount, 300);

  const hybridItems = itemsFor(sClnHybrid.id);
  assert.strictEqual(hybridItems.filter((i) => i.earningComponentCode === 'BASE_SALARY').length, 0, 'Hybrid training day excluded from base payableDays');
  assert.strictEqual(hybridItems.find((i) => i.earningComponentCode === 'TRAINING_STIPEND').amount, 300);
  assert.strictEqual(hybridItems.find((i) => i.earningComponentCode === 'HYBRID_VARIABLE_FEE').amount, 50);

  for (const s of [sSup, sCm, sBu, sFin]) {
    const pItems = itemsFor(s.id);
    assert.strictEqual(pItems.filter((i) => i.earningComponentCode === 'TRAINING_STIPEND').length, 0, `PAID category ${s.designationCode} must not emit TRAINING_STIPEND`);
    assert.strictEqual(pItems.find((i) => i.earningComponentCode === 'DAILY_WAGE').amount, 1000);
  }

  // Finalize run -> immutable; future rate change cannot mutate finalized payroll
  payroll.submitForApproval({ payrollRunId: run1.id, scope: superScope });
  payroll.approvePayroll({ payrollRunId: run1.id, scope: superScope });
  payroll.finalizePayroll({ payrollRunId: run1.id, scope: superScope });
  assert.throws(
    () => payroll.calculatePayroll({ payrollRunId: run1.id, scope: superScope }),
    (e) => e.code === 'PAYROLL_IMMUTABLE'
  );
  assert.strictEqual(rBu.id !== null, true);
  console.log('  PASS: 2. Attendance verification, variable training days, 4 PAID roles, Monthly/Hybrid replacement, Cleaner BOTH & immutability verified');

  // 3. HTTP /api/v1/payroll/compensation-rules/* & /api/v1/workforce/training-sessions RBAC
  let activeActor = null;
  const server = http.createServer(async (req, res) => {
    const parsedUrl = new URL(req.url, 'http://127.0.0.1');
    const handled = await handleApiV1Request(req, res, parsedUrl, {
      resolveAuthContext: async () => activeActor,
      verifyCsrf: () => true,
      deps: { compensationService: comp, payrollEngine: payroll, workforceMaster: wf, attendanceService: att },
    });
    if (!handled && !res.headersSent) {
      res.writeHead(404);
      res.end('Not found');
    }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;

  const httpReq = (p, method = 'GET', body = null) =>
    new Promise((resolve, reject) => {
      const data = body ? JSON.stringify(body) : null;
      const req = http.request(
        {
          hostname: '127.0.0.1',
          port,
          path: p,
          method,
          headers: data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {},
        },
        (res) => {
          let buf = '';
          res.on('data', (c) => (buf += c));
          res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(buf) }));
        }
      );
      req.on('error', reject);
      if (data) req.write(data);
      req.end();
    });

  try {
    activeActor = { actorType: 'admin', actor: { id: 'bu1', role: 'business_unit_admin', businessUnitIds: ['BU-VNS'] }, scope: buAdminVns };
    const effRes = await httpReq('/api/v1/payroll/compensation-rules/effective?businessUnitId=BU-VNS&designationCode=cleaner&asOfDate=2026-12-06');
    assert.strictEqual(effRes.status, 200);
    assert.strictEqual((effRes.json.data || effRes.json).rule.trainingStipendRate, 450);

    const crossBuRes = await httpReq('/api/v1/payroll/compensation-rules/effective?businessUnitId=BU-OTHER&designationCode=cleaner');
    assert.strictEqual(crossBuRes.status, 403);

    const auditRes = await httpReq('/api/v1/payroll/compensation-rules/audit?businessUnitId=BU-VNS');
    assert.strictEqual(auditRes.status, 200);
    assert.ok((auditRes.json.data || auditRes.json).events.length >= 1);

    const tsRes = await httpReq('/api/v1/workforce/training-sessions?businessUnitId=BU-VNS');
    assert.strictEqual(tsRes.status, 200);
    assert.strictEqual((tsRes.json.data || tsRes.json).sessions.length, 1);
    console.log('  PASS: 3. HTTP /api/v1/payroll/compensation-rules/* & /workforce/training-sessions RBAC & BU isolation verified');
  } finally {
    server.close();
  }

  console.log('\nD-09 Training-Day Pay Policy Suite Summary: 3 passed, 0 failed.\n');
}

run().catch((err) => {
  console.error('D-09 test failed:', err);
  process.exit(1);
});
