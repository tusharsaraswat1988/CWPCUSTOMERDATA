/**
 * WP-01 Regression Suite: Fuel Allowance (km & fixed), Joining-Date Proration & Incentive Tiers
 */
'use strict';

const assert = require('assert');
const workforceMasterService = require('../services/workforceMasterService');
const attendanceShiftService = require('../services/attendanceShiftService');
const compensationService = require('../services/compensationService');
const payrollEngineService = require('../services/payrollEngineService');
const orgScopeService = require('../services/orgScopeService');

function runTests() {
  console.log('\n=== WP-01 Payroll Fuel, Proration & Incentive Tiers Suite ===');

  const wf = workforceMasterService.createWorkforceMasterService();
  const att = attendanceShiftService.createAttendanceShiftService({ workforceMaster: wf });
  const comp = compensationService.createCompensationService();
  const payroll = payrollEngineService.createPayrollEngineService({
    workforceMaster: wf,
    attendanceService: att,
    compensationService: comp
  });

  const adminScope = orgScopeService.buildActorScope({ role: 'superadmin', username: 'owner' });

  // 1. Negative rates & missing rate fail-closed
  assert.throws(() => {
    comp.createRuleVersion({
      businessUnitId: 'bu-1',
      ruleName: 'Bad Fuel',
      modelType: 'fixed_monthly',
      baseAmount: 10000,
      fuelPolicy: { mode: 'per_km', ratePerKm: -5 },
      scope: adminScope
    });
  }, /non-negative/i);

  const sNoRate = wf.registerStaff({
    businessUnitId: 'bu-1',
    cityId: 'c-1',
    staffCode: 'STF-NR',
    fullName: 'No Rate Staff',
    phone: '9000000001',
    designationCode: 'cleaner'
  }).staff;

  assert.throws(() => {
    payroll.submitFuelClaim({
      businessUnitId: 'bu-1',
      staffId: sNoRate.id,
      claimDate: '2026-12-05',
      claimType: 'km',
      kilometers: 12,
      scope: adminScope
    });
  }, /FUEL_RATE_NOT_CONFIGURED|not configured/i);
  console.log('  PASS: 1. Negative fuel rate & missing policy rate fail closed (no fictional defaults)');

  // 2. Km-based fuel claim: submit, idempotency, duplicate rejection, approve, and finalize lock
  const sCleaner = wf.registerStaff({
    businessUnitId: 'bu-1',
    cityId: 'c-1',
    staffCode: 'STF-CLN',
    fullName: 'Km Cleaner',
    phone: '9000000002',
    designationCode: 'cleaner',
    joiningDate: '2026-01-01'
  }).staff;

  comp.createRuleVersion({
    businessUnitId: 'bu-1',
    staffId: sCleaner.id,
    ruleName: 'Cleaner Hybrid + Km Fuel + Tier Incentive',
    modelType: 'hybrid_fixed_variable',
    baseAmount: 6000,
    perUnitRate: 100,
    fuelPolicy: { mode: 'hybrid', ratePerKm: 4.5, fixedAmount: 500, fixedBasis: 'per_period' },
    incentiveRules: [
      { minUnits: 1, maxUnits: 2, bonusType: 'flat', amount: 250, code: 'INC_TIER_1' },
      { minUnits: 3, maxUnits: null, bonusType: 'per_unit', amount: 150, code: 'INC_TIER_2' }
    ],
    effectiveFrom: '2026-12-01',
    scope: adminScope
  });

  // Submit & idempotency hit
  const c1 = payroll.submitFuelClaim({
    businessUnitId: 'bu-1',
    staffId: sCleaner.id,
    claimDate: '2026-12-10',
    claimType: 'km',
    kilometers: 20,
    idempotencyKey: 'fc-key-1',
    scope: adminScope
  });
  const c1DupKey = payroll.submitFuelClaim({
    businessUnitId: 'bu-1',
    staffId: sCleaner.id,
    claimDate: '2026-12-10',
    claimType: 'km',
    kilometers: 20,
    idempotencyKey: 'fc-key-1',
    scope: adminScope
  });
  assert.strictEqual(c1DupKey.id, c1.id);
  assert.strictEqual(c1DupKey.idempotentHit, true);

  // Duplicate claim on same date with different key rejected
  assert.throws(() => {
    payroll.submitFuelClaim({
      businessUnitId: 'bu-1',
      staffId: sCleaner.id,
      claimDate: '2026-12-10',
      claimType: 'km',
      kilometers: 15,
      idempotencyKey: 'fc-key-2',
      scope: adminScope
    });
  }, /Duplicate fuel claim/i);

  // Zero km rejected
  assert.throws(() => {
    payroll.submitFuelClaim({
      businessUnitId: 'bu-1',
      staffId: sCleaner.id,
      claimDate: '2026-12-11',
      claimType: 'km',
      kilometers: 0,
      scope: adminScope
    });
  }, /positive number/i);

  const approvedC1 = payroll.approveFuelClaim({ claimId: c1.id, approvedKilometers: 18, scope: adminScope });
  assert.strictEqual(approvedC1.approvedAmount, 81); // 18 * 4.5 = 81
  console.log('  PASS: 2. Km fuel claim validation, idempotency, duplicate guard & approval verified');

  // 3. Verified work units trigger Tier 2 per_unit incentive (3 units * 150 = 450)
  for (let i = 1; i <= 3; i++) {
    comp.snapshotVerifiedWork({
      workOccurrence: {
        id: `occ-wp1-${i}`,
        businessUnitId: 'bu-1',
        cityId: 'c-1',
        status: 'verified',
        scheduledDate: '2026-12-12'
      },
      staffId: sCleaner.id,
      designationCode: 'cleaner'
    });
  }

  // 4. Mid-period joining-date proration & post-period joiner exclusion
  const sMidJoiner = wf.registerStaff({
    businessUnitId: 'bu-1',
    cityId: 'c-1',
    staffCode: 'STF-MID',
    fullName: 'Mid Month Joiner',
    phone: '9000000003',
    designationCode: 'supervisor',
    joiningDate: '2026-12-16'
  }).staff;

  const sFutureJoiner = wf.registerStaff({
    businessUnitId: 'bu-1',
    cityId: 'c-1',
    staffCode: 'STF-FUT',
    fullName: 'Future Joiner',
    phone: '9000000004',
    designationCode: 'supervisor',
    joiningDate: '2027-01-05'
  }).staff;

  comp.createRuleVersion({
    businessUnitId: 'bu-1',
    designationCode: 'supervisor',
    ruleName: 'Supervisor Fixed Monthly + Per-Day Fuel',
    modelType: 'fixed_monthly',
    baseAmount: 31000,
    fuelPolicy: { mode: 'fixed', fixedAmount: 100, fixedBasis: 'per_day' },
    effectiveFrom: '2026-12-01',
    scope: adminScope
  });

  // Mark 2 present days for Mid Joiner
  att.checkIn({ staffId: sMidJoiner.id, attendanceDate: '2026-12-16', checkinAt: '2026-12-16T08:00:00Z' });
  att.checkIn({ staffId: sMidJoiner.id, attendanceDate: '2026-12-17', checkinAt: '2026-12-17T08:00:00Z' });

  const run1 = payroll.createPeriod({
    businessUnitId: 'bu-1',
    periodCode: '2026-12-WP01',
    startDate: '2026-12-01',
    endDate: '2026-12-31',
    scope: adminScope
  });
  const calc1 = payroll.calculatePayroll({ payrollRunId: run1.id, scope: adminScope });

  const cleanerItems = calc1.items.filter((i) => i.staffId === sCleaner.id);
  const kmItem = cleanerItems.find((i) => i.earningComponentCode === 'FUEL_KM_ALLOWANCE');
  const fixedItem = cleanerItems.find((i) => i.earningComponentCode === 'FUEL_FIXED_ALLOWANCE');
  const incItem = cleanerItems.find((i) => i.earningComponentCode === 'INC_TIER_2');
  assert.strictEqual(kmItem.amount, 81);
  assert.strictEqual(fixedItem.amount, 500);
  assert.strictEqual(incItem.amount, 450); // 3 * 150

  const midItems = calc1.items.filter((i) => i.staffId === sMidJoiner.id);
  const midBase = midItems.find((i) => i.earningComponentCode === 'BASE_SALARY');
  const midFuel = midItems.find((i) => i.earningComponentCode === 'FUEL_FIXED_ALLOWANCE');
  // 2026-12-16..2026-12-31 = 16 active days out of 31 -> 31000 / 31 * 16 = 16000
  assert.strictEqual(midBase.amount, 16000);
  // per_day fixed fuel for 2 present days -> 2 * 100 = 200
  assert.strictEqual(midFuel.amount, 200);

  const futItems = calc1.items.filter((i) => i.staffId === sFutureJoiner.id);
  assert.strictEqual(futItems.length, 0, 'Staff joining after period end must have 0 payroll items');
  console.log('  PASS: 3. Mid-period joining proration, post-period exclusion, fixed fuel & incentive tiers verified');

  // 5. Finalized payroll locks fuel claims against double payment in subsequent runs
  payroll.approvePayroll({ payrollRunId: run1.id, scope: adminScope });
  payroll.finalizePayroll({ payrollRunId: run1.id, scope: adminScope });

  assert.throws(() => {
    payroll.calculatePayroll({ payrollRunId: run1.id, scope: adminScope });
  }, /finalized/i);

  const lockedClaim = payroll.listFuelClaims({ staffId: sCleaner.id, scope: adminScope })[0];
  assert.strictEqual(lockedClaim.finalizedPayrollRunId, run1.id, 'Finalized run must lock fuel claim');

  // Mark work snapshots settled as of run1 finalization and run a supplemental December run
  for (const ws of comp.store.workSnapshots.values()) {
    ws.status = 'settled';
  }
  const run2 = payroll.createPeriod({
    businessUnitId: 'bu-1',
    periodCode: '2026-12-WP01-RETRY',
    startDate: '2026-12-01',
    endDate: '2026-12-31',
    scope: adminScope
  });
  const calc2 = payroll.calculatePayroll({ payrollRunId: run2.id, scope: adminScope });
  const run2Km = calc2.items.find((i) => i.staffId === sCleaner.id && i.earningComponentCode === 'FUEL_KM_ALLOWANCE');
  assert.strictEqual(run2Km, undefined, 'Finalized fuel claim must NOT be paid again in another payroll run');
  console.log('  PASS: 4. Finalized payroll immutability & fuel-claim double-payment lock verified');

  console.log('\nWP-01 Payroll Suite Summary: 4 passed, 0 failed.\n');
}

runTests();
