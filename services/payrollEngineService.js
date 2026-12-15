/**
 * Payroll Engine & Salary Settlement Service (Phase 7 — Objectives E & F)
 *
 * Implements monthly & custom payroll periods, reproducible calculation from
 * attendance + verified work snapshots + compensation rules + advances,
 * 8-state lifecycle (draft -> calculated -> pending_approval -> approved ->
 * finalized -> partially_settled -> settled | reversed), finalized immutability,
 * concurrency locking, and manual salary settlement integrated with Phase 6 ledger.
 */
'use strict';

const crypto = require('crypto');
const orgScopeService = require('./orgScopeService');
const operationalCalendarService = require('./operationalCalendarService');
const outboxService = require('./outboxService');

const PAYROLL_STATUSES = Object.freeze([
  'draft',
  'calculated',
  'pending_approval',
  'approved',
  'finalized',
  'partially_settled',
  'settled',
  'reversed'
]);

const SETTLEMENT_METHODS = Object.freeze(['bank_transfer', 'upi', 'cash', 'other']);

function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

function createPayrollError(message, statusCode = 400, code = 'PAYROLL_ERROR', details = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  if (details) err.details = details;
  return err;
}

function createInMemoryPayrollStore() {
  return {
    runs: new Map(), // id -> run
    items: new Map(), // id -> item
    advances: new Map(), // id -> advance
    settlements: new Map(), // id -> settlement
    bySettlementIdempotency: new Map(),
    auditEvents: [],
    outboxEvents: [],
    inFlightRuns: new Set()
  };
}

function createPayrollEngineService({
  store = createInMemoryPayrollStore(),
  workforceMaster,
  attendanceService,
  compensationService,
  ledgerEngine = null
} = {}) {
  function recordAudit({ payrollRunId, staffId = null, action, beforeState = null, afterState = null, actor = 'system', reason = null }) {
    const evt = {
      id: crypto.randomUUID(),
      payrollRunId,
      staffId,
      action,
      beforeState: beforeState ? { ...beforeState } : null,
      afterState: afterState ? { ...afterState } : null,
      actor,
      reason,
      createdAt: new Date().toISOString()
    };
    store.auditEvents.push(evt);
    return evt;
  }

  function withRunLock(payrollRunId, fn) {
    if (store.inFlightRuns.has(payrollRunId)) {
      throw createPayrollError('Concurrent payroll operation in progress for this run', 409, 'CONCURRENT_PAYROLL_LOCK');
    }
    store.inFlightRuns.add(payrollRunId);
    try {
      return fn();
    } finally {
      store.inFlightRuns.delete(payrollRunId);
    }
  }

  function createPeriod({
    businessUnitId,
    cityId = null,
    periodCode,
    periodType = 'monthly',
    startDate,
    endDate,
    actor = 'finance',
    scope = null
  }) {
    if (scope) {
      orgScopeService.assertPermission(scope, 'workforce.payroll.view');
      orgScopeService.assertBusinessUnitAccess(scope, businessUnitId);
    }
    if (!businessUnitId) throw createPayrollError('businessUnitId is required', 400, 'BU_REQUIRED');
    if (!periodCode) throw createPayrollError('periodCode is required', 400, 'PERIOD_CODE_REQUIRED');
    if (!['monthly', 'custom'].includes(periodType)) {
      throw createPayrollError(`Invalid periodType: ${periodType}`, 400, 'INVALID_PERIOD_TYPE');
    }
    if (!startDate || !endDate || endDate < startDate) {
      throw createPayrollError('Valid startDate and endDate are required', 400, 'INVALID_PERIOD_DATES');
    }

    for (const existing of store.runs.values()) {
      if (String(existing.businessUnitId) === String(businessUnitId) && existing.periodCode === periodCode) {
        throw createPayrollError(`Duplicate payroll periodCode '${periodCode}'`, 409, 'DUPLICATE_PERIOD_CODE');
      }
    }

    const run = {
      id: crypto.randomUUID(),
      businessUnitId,
      cityId,
      periodCode,
      periodType,
      startDate,
      endDate,
      status: 'draft',
      totalGross: 0,
      totalDeductions: 0,
      totalNetPayable: 0,
      totalSettled: 0,
      sourceHash: null,
      calculatedAt: null,
      approvedBy: null,
      approvedAt: null,
      finalizedBy: null,
      finalizedAt: null,
      reversedBy: null,
      reversedAt: null,
      reversalReason: null,
      createdBy: actor,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
    store.runs.set(run.id, run);
    recordAudit({ payrollRunId: run.id, action: 'period_created', afterState: { status: 'draft', periodCode }, actor });
    return { ...run };
  }

  function addPayrollItem({
    payrollRunId,
    staffId,
    workOccurrenceId = null,
    compensationConfigId = null,
    compensationVersion = null,
    earningComponentCode,
    earningComponentType,
    description,
    quantity = 1,
    rate = 0,
    amount,
    isDeduction = false,
    allowPostFinalization = false,
    actor = 'system'
  }) {
    const run = store.runs.get(payrollRunId);
    if (!run) throw createPayrollError('Payroll run not found', 404, 'PAYROLL_RUN_NOT_FOUND');

    if (['finalized', 'partially_settled', 'settled', 'reversed'].includes(run.status) && !allowPostFinalization) {
      throw createPayrollError(
        `Payroll run is '${run.status}' and immutable; use adjustment or reversal workflow`,
        409,
        'PAYROLL_IMMUTABLE'
      );
    }

    // Enforce two Roadmap/ADR-13 uniqueness invariants for active items
    if (workOccurrenceId) {
      for (const existing of store.items.values()) {
        if (existing.status === 'voided') continue;
        if (String(existing.workOccurrenceId) !== String(workOccurrenceId)) continue;
        if (String(existing.staffId) !== String(staffId)) continue;

        if (existing.earningComponentCode === earningComponentCode) {
          throw createPayrollError(
            `Duplicate payroll item for (${workOccurrenceId}, ${staffId}, ${earningComponentCode})`,
            409,
            'DUPLICATE_PAYROLL_OCC_COMPONENT'
          );
        }
        if (
          ['per_job_fee', 'per_car_fee'].includes(earningComponentType)
          && ['per_job_fee', 'per_car_fee'].includes(existing.earningComponentType)
        ) {
          throw createPayrollError(
            `Duplicate base piece-rate item for (${workOccurrenceId}, ${staffId})`,
            409,
            'DUPLICATE_PAYROLL_BASE_PIECE_RATE'
          );
        }
      }
    }

    const item = {
      id: crypto.randomUUID(),
      payrollRunId,
      staffId,
      workOccurrenceId,
      compensationConfigId,
      compensationVersion,
      earningComponentCode,
      earningComponentType,
      description,
      quantity: Number(quantity),
      rate: round2(rate),
      amount: round2(amount),
      isDeduction: Boolean(isDeduction),
      status: 'active',
      createdBy: actor,
      createdAt: new Date().toISOString()
    };
    store.items.set(item.id, item);
    return { ...item };
  }

  function issueAdvance({ staffId, businessUnitId, amount, recoveryPerPeriod = 0, issuedDate = operationalCalendarService.formatIstDate(), actor = 'finance', scope = null }) {
    if (scope) {
      orgScopeService.assertPermission(scope, 'workforce.payroll.calculate');
      orgScopeService.assertBusinessUnitAccess(scope, businessUnitId);
    }
    const amt = round2(amount);
    if (!Number.isFinite(amt) || amt <= 0) throw createPayrollError('Advance amount must be > 0', 400, 'INVALID_AMOUNT');
    const adv = {
      id: crypto.randomUUID(),
      staffId,
      businessUnitId,
      amount: amt,
      remainingBalance: amt,
      recoveryPerPeriod: round2(recoveryPerPeriod),
      issuedDate,
      status: 'active',
      approvedBy: actor,
      createdAt: new Date().toISOString()
    };
    store.advances.set(adv.id, adv);
    return { ...adv };
  }

  function calculatePayroll({
    payrollRunId,
    incentives = [],
    deductions = [],
    reimbursements = [],
    actor = 'finance',
    scope = null
  }) {
    const run = store.runs.get(payrollRunId);
    if (!run) throw createPayrollError('Payroll run not found', 404, 'PAYROLL_RUN_NOT_FOUND');
    if (scope) {
      orgScopeService.assertPermission(scope, 'workforce.payroll.calculate');
      orgScopeService.assertBusinessUnitAccess(scope, run.businessUnitId);
    }

    return withRunLock(payrollRunId, () => {
      if (['finalized', 'partially_settled', 'settled', 'reversed'].includes(run.status)) {
        throw createPayrollError(`Cannot recalculate ${run.status} payroll run`, 409, 'PAYROLL_IMMUTABLE');
      }

      // Void prior calculated items for idempotent recalculation
      for (const item of store.items.values()) {
        if (item.payrollRunId === payrollRunId && item.status === 'active') {
          item.status = 'voided';
        }
      }

      // Determine staff in this BU (and city if specified)
      const staffList = Array.from(workforceMaster.store.staff.values())
        .filter((s) => String(s.businessUnitId) === String(run.businessUnitId))
        .filter((s) => (!run.cityId || String(s.cityId) === String(run.cityId)))
        .sort((a, b) => a.id.localeCompare(b.id));

      const periodDays = (() => {
        let count = 0;
        let cur = run.startDate;
        while (cur <= run.endDate) {
          count += 1;
          cur = operationalCalendarService.addDaysIst(cur, 1);
        }
        return Math.max(1, count);
      })();

      const sourceInputs = [];

      for (const staff of staffList) {
        // Skip terminated staff who exited before period start
        if (staff.status === 'terminated' && staff.exitDate && staff.exitDate < run.startDate) {
          continue;
        }

        const rule = compensationService.resolveEffectiveRule({
          businessUnitId: run.businessUnitId,
          cityId: staff.cityId,
          staffId: staff.id,
          designationCode: staff.designationCode,
          asOfDate: run.endDate
        });

        const attRecords = attendanceService.listAttendance({
          staffId: staff.id,
          startDate: run.startDate,
          endDate: run.endDate
        });

        let payableDays = 0;
        let overtimeMinutes = 0;
        for (const a of attRecords) {
          if (['present', 'late', 'early_departure', 'weekly_off', 'holiday'].includes(a.status)) {
            payableDays += 1;
          } else if (a.status === 'on_leave' && a.isPaidLeave) {
            payableDays += 1;
          } else if (a.status === 'half_day') {
            payableDays += 0.5;
          } else if (a.status === 'training') {
            // D-09: training days only paid if rule explicitly allows
            if (rule && rule.attendanceAdjustmentRules && rule.attendanceAdjustmentRules.payTrainingDays) {
              payableDays += 1;
            }
          }
          overtimeMinutes += Number(a.overtimeMinutes || 0);
        }

        if (rule) {
          if (rule.modelType === 'fixed_monthly' || rule.modelType === 'hybrid_fixed_variable') {
            const basePay = rule.attendanceAdjustmentRules && rule.attendanceAdjustmentRules.prorateByAttendance
              ? round2((rule.baseAmount / periodDays) * payableDays)
              : round2(rule.baseAmount);
            if (basePay > 0) {
              addPayrollItem({
                payrollRunId,
                staffId: staff.id,
                compensationConfigId: rule.id,
                compensationVersion: rule.versionNumber,
                earningComponentCode: 'BASE_SALARY',
                earningComponentType: 'base_salary',
                description: `${rule.ruleName} (Base)`,
                quantity: payableDays,
                rate: rule.baseAmount,
                amount: basePay,
                actor
              });
            }
          } else if (rule.modelType === 'per_day') {
            const dayPay = round2(payableDays * rule.perUnitRate);
            if (dayPay > 0) {
              addPayrollItem({
                payrollRunId,
                staffId: staff.id,
                compensationConfigId: rule.id,
                compensationVersion: rule.versionNumber,
                earningComponentCode: 'DAILY_WAGE',
                earningComponentType: 'daily_wage',
                description: `${rule.ruleName} (${payableDays} payable days)`,
                quantity: payableDays,
                rate: rule.perUnitRate,
                amount: dayPay,
                actor
              });
            }
          }

          if (rule.overtimeHourlyRate > 0 && overtimeMinutes > 0) {
            const otHours = round2(overtimeMinutes / 60);
            const otAmount = round2(otHours * rule.overtimeHourlyRate);
            if (otAmount > 0) {
              addPayrollItem({
                payrollRunId,
                staffId: staff.id,
                compensationConfigId: rule.id,
                compensationVersion: rule.versionNumber,
                earningComponentCode: 'OVERTIME',
                earningComponentType: 'overtime',
                description: `Overtime (${otHours} hrs)`,
                quantity: otHours,
                rate: rule.overtimeHourlyRate,
                amount: otAmount,
                actor
              });
            }
          }
        }

        // Verified work snapshots within period
        const workSnaps = Array.from(compensationService.store.workSnapshots.values())
          .filter((ws) => String(ws.staffId) === String(staff.id) && ws.status === 'accrued')
          .filter((ws) => ws.workDate >= run.startDate && ws.workDate <= run.endDate)
          .sort((a, b) => a.workOccurrenceId.localeCompare(b.workOccurrenceId));

        for (const ws of workSnaps) {
          addPayrollItem({
            payrollRunId,
            staffId: staff.id,
            workOccurrenceId: ws.workOccurrenceId,
            compensationConfigId: ws.compensationRuleId,
            compensationVersion: ws.ruleVersion,
            earningComponentCode: ws.earningComponentCode,
            earningComponentType: ws.earningComponentType,
            description: `Verified work ${ws.workOccurrenceId} (Rule v${ws.ruleVersion})`,
            quantity: 1,
            rate: ws.amount,
            amount: ws.amount,
            actor
          });
        }

        // Advance recoveries
        for (const adv of store.advances.values()) {
          if (String(adv.staffId) === String(staff.id) && adv.status === 'active' && adv.remainingBalance > 0) {
            const rec = round2(Math.min(adv.remainingBalance, adv.recoveryPerPeriod || adv.remainingBalance));
            if (rec > 0) {
              addPayrollItem({
                payrollRunId,
                staffId: staff.id,
                earningComponentCode: `ADV_REC_${adv.id.slice(0, 8)}`,
                earningComponentType: 'advance_recovery',
                description: `Advance recovery (${adv.issuedDate})`,
                quantity: 1,
                rate: rec,
                amount: rec,
                isDeduction: true,
                actor
              });
            }
          }
        }

        sourceInputs.push({
          staffId: staff.id,
          payableDays,
          overtimeMinutes,
          workIds: workSnaps.map((w) => `${w.workOccurrenceId}:${w.ruleVersion}:${w.amount}`)
        });
      }

      // Explicit incentives, reimbursements, approved deductions
      for (const inc of incentives) {
        addPayrollItem({
          payrollRunId,
          staffId: inc.staffId,
          workOccurrenceId: inc.workOccurrenceId || null,
          earningComponentCode: inc.code || 'INCENTIVE_BONUS',
          earningComponentType: 'incentive_bonus',
          description: inc.description || 'Performance incentive',
          quantity: 1,
          rate: inc.amount,
          amount: inc.amount,
          actor
        });
      }
      for (const reimb of reimbursements) {
        addPayrollItem({
          payrollRunId,
          staffId: reimb.staffId,
          earningComponentCode: reimb.code || 'REIMBURSEMENT',
          earningComponentType: 'reimbursement',
          description: reimb.description || 'Approved reimbursement',
          quantity: 1,
          rate: reimb.amount,
          amount: reimb.amount,
          actor
        });
      }
      for (const ded of deductions) {
        addPayrollItem({
          payrollRunId,
          staffId: ded.staffId,
          earningComponentCode: ded.code || 'APPROVED_DEDUCTION',
          earningComponentType: 'deduction',
          description: ded.description || 'Approved deduction',
          quantity: 1,
          rate: ded.amount,
          amount: ded.amount,
          isDeduction: true,
          actor
        });
      }

      recomputeRunTotals(run);
      run.status = 'calculated';
      run.calculatedAt = new Date().toISOString();
      run.sourceHash = crypto
        .createHash('sha256')
        .update(JSON.stringify({ sourceInputs, incentives, deductions, reimbursements }))
        .digest('hex');
      run.updatedAt = new Date().toISOString();

      recordAudit({
        payrollRunId: run.id,
        action: 'payroll_calculated',
        afterState: {
          status: run.status,
          totalGross: run.totalGross,
          totalDeductions: run.totalDeductions,
          totalNetPayable: run.totalNetPayable,
          sourceHash: run.sourceHash
        },
        actor
      });

      return getRunSummary(run.id);
    });
  }

  function recomputeRunTotals(run) {
    let gross = 0;
    let deductions = 0;
    for (const item of store.items.values()) {
      if (item.payrollRunId !== run.id || item.status !== 'active') continue;
      if (item.isDeduction) deductions += item.amount;
      else gross += item.amount;
    }
    run.totalGross = round2(gross);
    run.totalDeductions = round2(deductions);
    run.totalNetPayable = round2(Math.max(0, gross - deductions));
  }

  function submitForApproval({ payrollRunId, actor = 'finance', scope = null }) {
    const run = store.runs.get(payrollRunId);
    if (!run) throw createPayrollError('Payroll run not found', 404, 'PAYROLL_RUN_NOT_FOUND');
    if (scope) {
      orgScopeService.assertPermission(scope, 'workforce.payroll.calculate');
      orgScopeService.assertBusinessUnitAccess(scope, run.businessUnitId);
    }
    if (run.status !== 'calculated') {
      throw createPayrollError(`Only 'calculated' payroll can be submitted for approval`, 409, 'INVALID_TRANSITION');
    }
    run.status = 'pending_approval';
    run.updatedAt = new Date().toISOString();
    recordAudit({ payrollRunId, action: 'submitted_for_approval', afterState: { status: run.status }, actor });
    return { ...run };
  }

  function approvePayroll({ payrollRunId, actor = 'finance_admin', scope = null }) {
    const run = store.runs.get(payrollRunId);
    if (!run) throw createPayrollError('Payroll run not found', 404, 'PAYROLL_RUN_NOT_FOUND');
    if (scope) {
      orgScopeService.assertPermission(scope, 'workforce.payroll.approve');
      orgScopeService.assertBusinessUnitAccess(scope, run.businessUnitId);
    }
    if (!['calculated', 'pending_approval'].includes(run.status)) {
      throw createPayrollError(`Cannot approve payroll in status '${run.status}'`, 409, 'INVALID_TRANSITION');
    }
    // Note: Payroll approval NEVER marks salary as paid
    run.status = 'approved';
    run.approvedBy = actor;
    run.approvedAt = new Date().toISOString();
    run.updatedAt = new Date().toISOString();
    recordAudit({ payrollRunId, action: 'payroll_approved', afterState: { status: 'approved', totalSettled: run.totalSettled }, actor });
    return { ...run };
  }

  function finalizePayroll({ payrollRunId, actor = 'finance_admin', scope = null }) {
    const run = store.runs.get(payrollRunId);
    if (!run) throw createPayrollError('Payroll run not found', 404, 'PAYROLL_RUN_NOT_FOUND');
    if (scope) {
      orgScopeService.assertPermission(scope, 'workforce.payroll.finalize');
      orgScopeService.assertBusinessUnitAccess(scope, run.businessUnitId);
    }
    return withRunLock(payrollRunId, () => {
      if (run.status !== 'approved') {
        throw createPayrollError(`Only 'approved' payroll can be finalized`, 409, 'INVALID_TRANSITION');
      }
      run.status = 'finalized';
      run.finalizedBy = actor;
      run.finalizedAt = new Date().toISOString();
      run.updatedAt = new Date().toISOString();
      recordAudit({ payrollRunId, action: 'payroll_finalized', afterState: { status: 'finalized' }, actor });
      return { ...run };
    });
  }

  function reversePayrollRun({ payrollRunId, reason, actor = 'superadmin', scope = null }) {
    const run = store.runs.get(payrollRunId);
    if (!run) throw createPayrollError('Payroll run not found', 404, 'PAYROLL_RUN_NOT_FOUND');
    if (scope) {
      orgScopeService.assertPermission(scope, 'workforce.payroll.reverse');
      orgScopeService.assertBusinessUnitAccess(scope, run.businessUnitId);
    }
    if (!reason || !String(reason).trim()) {
      throw createPayrollError('Reversal reason is required', 400, 'REVERSAL_REASON_REQUIRED');
    }
    if (run.totalSettled > 0) {
      throw createPayrollError('Cannot reverse a payroll run that already has settlements recorded', 409, 'SETTLEMENTS_EXIST');
    }
    const before = run.status;
    run.status = 'reversed';
    run.reversedBy = actor;
    run.reversedAt = new Date().toISOString();
    run.reversalReason = reason;
    run.updatedAt = new Date().toISOString();
    recordAudit({ payrollRunId, action: 'payroll_reversed', beforeState: { status: before }, afterState: { status: 'reversed' }, actor, reason });
    return { ...run };
  }

  function getStaffPayableSummary(payrollRunId, staffId) {
    let gross = 0;
    let deductions = 0;
    for (const item of store.items.values()) {
      if (item.payrollRunId === payrollRunId && String(item.staffId) === String(staffId) && item.status === 'active') {
        if (item.isDeduction) deductions += item.amount;
        else gross += item.amount;
      }
    }
    const netPayable = round2(Math.max(0, gross - deductions));
    let settled = 0;
    for (const st of store.settlements.values()) {
      if (st.payrollRunId === payrollRunId && String(st.staffId) === String(staffId) && st.verificationStatus !== 'rejected') {
        settled += st.amount;
      }
    }
    return {
      staffId,
      gross: round2(gross),
      deductions: round2(deductions),
      netPayable,
      settled: round2(settled),
      outstanding: round2(Math.max(0, netPayable - settled))
    };
  }

  function recordSettlement({
    payrollRunId,
    staffId,
    amount,
    paymentMethod,
    paymentDate = operationalCalendarService.formatIstDate(),
    payoutAccountId = null,
    referenceUtr = null,
    evidenceRef = null,
    notes = null,
    idempotencyKey = null,
    actor = 'finance_admin',
    scope = null
  }) {
    const run = store.runs.get(payrollRunId);
    if (!run) throw createPayrollError('Payroll run not found', 404, 'PAYROLL_RUN_NOT_FOUND');
    if (scope) {
      orgScopeService.assertPermission(scope, 'workforce.payroll.settle');
      orgScopeService.assertBusinessUnitAccess(scope, run.businessUnitId);
    }
    if (!['finalized', 'partially_settled'].includes(run.status)) {
      throw createPayrollError(
        `Salary settlement requires 'finalized' or 'partially_settled' payroll (current: ${run.status})`,
        409,
        'PAYROLL_NOT_FINALIZED'
      );
    }
    if (!SETTLEMENT_METHODS.includes(paymentMethod)) {
      throw createPayrollError(`Invalid settlement method: ${paymentMethod}`, 400, 'INVALID_PAYMENT_METHOD');
    }
    if (idempotencyKey && store.bySettlementIdempotency.has(idempotencyKey)) {
      return { ...store.bySettlementIdempotency.get(idempotencyKey) };
    }

    return withRunLock(payrollRunId, () => {
      const amt = round2(amount);
      if (!Number.isFinite(amt) || amt <= 0) {
        throw createPayrollError('Settlement amount must be > 0', 400, 'INVALID_SETTLEMENT_AMOUNT');
      }
      const summary = getStaffPayableSummary(payrollRunId, staffId);
      if (amt > summary.outstanding) {
        throw createPayrollError(
          `Settlement amount ${amt} exceeds staff outstanding salary ${summary.outstanding}`,
          409,
          'OVERSETTLEMENT_DENIED'
        );
      }

      let ledgerEntryId = null;
      if (ledgerEngine) {
        const posted = ledgerEngine.postEntry({
          businessUnitId: run.businessUnitId,
          cityId: run.cityId,
          customerId: staffId, // subledger counterparty ID (staff)
          sourceDocumentType: 'adjustment',
          sourceDocumentId: payrollRunId,
          entryType: 'adjustment',
          direction: 'debit',
          amount: amt,
          effectiveDate: paymentDate,
          actor,
          auditRef: referenceUtr || `PAYROLL-${run.periodCode}`,
          idempotencyKey: idempotencyKey ? `ledger:${idempotencyKey}` : null,
          metadata: {
            ledgerCategory: 'salary_settlement',
            payrollRunId,
            staffId,
            paymentMethod,
            payoutAccountId,
            referenceUtr
          }
        });
        ledgerEntryId = posted && posted.entry ? posted.entry.id : null;
      }

      const settlement = {
        id: crypto.randomUUID(),
        payrollRunId,
        staffId,
        businessUnitId: run.businessUnitId,
        payoutAccountId,
        paymentMethod,
        amount: amt,
        paymentDate,
        referenceUtr,
        recordedBy: actor,
        verificationStatus: 'pending',
        verifiedBy: null,
        verifiedAt: null,
        evidenceRef,
        notes,
        ledgerEntryId,
        idempotencyKey,
        createdAt: new Date().toISOString()
      };
      store.settlements.set(settlement.id, settlement);
      if (idempotencyKey) store.bySettlementIdempotency.set(idempotencyKey, settlement);

      run.totalSettled = round2(run.totalSettled + amt);
      run.status = run.totalSettled >= run.totalNetPayable ? 'settled' : 'partially_settled';
      run.updatedAt = new Date().toISOString();

      recordAudit({
        payrollRunId,
        staffId,
        action: 'salary_settlement_recorded',
        afterState: { settlementId: settlement.id, amount: amt, paymentMethod, runStatus: run.status },
        actor
      });

      store.outboxEvents.push(
        outboxService.buildOutboxEnvelope({
          aggregateType: 'payroll_settlement',
          aggregateId: settlement.id,
          eventType: 'payroll.salary.settled',
          payload: { payrollRunId, staffId, amount: amt, paymentMethod, runStatus: run.status }
        })
      );

      return { ...settlement };
    });
  }

  function getRunSummary(payrollRunId, { scope = null } = {}) {
    const run = store.runs.get(payrollRunId);
    if (!run) throw createPayrollError('Payroll run not found', 404, 'PAYROLL_RUN_NOT_FOUND');
    if (scope) {
      orgScopeService.assertPermission(scope, 'workforce.payroll.view');
      orgScopeService.assertBusinessUnitAccess(scope, run.businessUnitId);
    }
    const items = Array.from(store.items.values())
      .filter((i) => i.payrollRunId === payrollRunId && i.status === 'active')
      .map((i) => ({ ...i }));
    const settlements = Array.from(store.settlements.values())
      .filter((s) => s.payrollRunId === payrollRunId)
      .map((s) => ({ ...s }));
    return {
      ...run,
      outstanding: round2(Math.max(0, run.totalNetPayable - run.totalSettled)),
      items,
      settlements
    };
  }

  function listRuns({ businessUnitId = null, scope = null } = {}) {
    if (scope) {
      orgScopeService.assertPermission(scope, 'workforce.payroll.view');
    }
    return Array.from(store.runs.values())
      .filter((r) => (!businessUnitId || String(r.businessUnitId) === String(businessUnitId)))
      .filter((r) => (!scope || scope.isSuperadmin || scope.businessUnitIds.has(String(r.businessUnitId))))
      .map((r) => ({ ...r, outstanding: round2(Math.max(0, r.totalNetPayable - r.totalSettled)) }));
  }

  return {
    store,
    createPeriod,
    addPayrollItem,
    issueAdvance,
    calculatePayroll,
    submitForApproval,
    approvePayroll,
    finalizePayroll,
    reversePayrollRun,
    getStaffPayableSummary,
    recordSettlement,
    getRunSummary,
    listRuns
  };
}

module.exports = {
  PAYROLL_STATUSES,
  SETTLEMENT_METHODS,
  createPayrollError,
  createInMemoryPayrollStore,
  createPayrollEngineService
};
