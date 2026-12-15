/**
 * Productivity & Compensation Models Service (Phase 7 — Objective D)
 *
 * Supports configurable, effective-dated, versioned compensation rules:
 * fixed_monthly, per_day, per_cleaning, per_job, per_service, hybrid_fixed_variable,
 * incentives, approved deductions, overtime, and attendance-linked adjustments.
 *
 * Historical completed jobs retain the compensation rule applicable at time of work.
 * Fails closed on incomplete or unverified job records.
 */
'use strict';

const crypto = require('crypto');
const orgScopeService = require('./orgScopeService');
const operationalCalendarService = require('./operationalCalendarService');

const COMPENSATION_MODELS = Object.freeze([
  'fixed_monthly',
  'per_day',
  'per_cleaning',
  'per_job',
  'per_service',
  'hybrid_fixed_variable'
]);

function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

function createCompensationError(message, statusCode = 400, code = 'COMPENSATION_ERROR', details = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  if (details) err.details = details;
  return err;
}

function createInMemoryCompensationStore() {
  return {
    rules: [], // versioned rules
    workSnapshots: new Map() // `${workOccurrenceId}:${staffId}` -> snapshot
  };
}

function createCompensationService({ store = createInMemoryCompensationStore() } = {}) {
  function createRuleVersion({
    businessUnitId,
    cityId = null,
    staffId = null,
    designationCode = null,
    ruleName,
    modelType,
    baseAmount = 0,
    perUnitRate = 0,
    unitType = 'job',
    overtimeHourlyRate = 0,
    incentiveRules = [],
    deductionRules = [],
    attendanceAdjustmentRules = {},
    effectiveFrom = operationalCalendarService.formatIstDate(),
    effectiveTo = null,
    actor = 'admin',
    scope = null
  }) {
    if (scope) {
      orgScopeService.assertPermission(scope, 'workforce.compensation.manage');
      orgScopeService.assertBusinessUnitAccess(scope, businessUnitId);
    }
    if (!businessUnitId) throw createCompensationError('businessUnitId is required', 400, 'BU_REQUIRED');
    if (!COMPENSATION_MODELS.includes(modelType)) {
      throw createCompensationError(`Invalid compensation modelType: ${modelType}`, 400, 'INVALID_MODEL_TYPE');
    }
    if (Number(baseAmount) < 0 || Number(perUnitRate) < 0 || Number(overtimeHourlyRate) < 0) {
      throw createCompensationError('Compensation rates must be non-negative', 400, 'NEGATIVE_RATE');
    }
    if (effectiveTo && effectiveTo < effectiveFrom) {
      throw createCompensationError('effectiveTo must be >= effectiveFrom', 400, 'INVALID_EFFECTIVE_DATES');
    }

    // Determine next version number for this target scope
    const priorVersions = store.rules.filter(
      (r) => String(r.businessUnitId) === String(businessUnitId)
        && String(r.staffId || '') === String(staffId || '')
        && String(r.designationCode || '') === String(designationCode || '')
    );
    const versionNumber = priorVersions.length + 1;

    // Close previous open-ended active rule if new rule starts after it
    for (const prev of priorVersions) {
      if (prev.isActive && !prev.effectiveTo && prev.effectiveFrom < effectiveFrom) {
        prev.effectiveTo = operationalCalendarService.addDaysIst(effectiveFrom, -1);
      }
    }

    const rule = {
      id: crypto.randomUUID(),
      businessUnitId,
      cityId,
      staffId,
      designationCode,
      ruleName: String(ruleName || `${modelType} v${versionNumber}`).trim(),
      modelType,
      baseAmount: round2(baseAmount),
      perUnitRate: round2(perUnitRate),
      unitType,
      overtimeHourlyRate: round2(overtimeHourlyRate),
      incentiveRules: Array.isArray(incentiveRules) ? incentiveRules : [],
      deductionRules: Array.isArray(deductionRules) ? deductionRules : [],
      attendanceAdjustmentRules: attendanceAdjustmentRules || {},
      effectiveFrom,
      effectiveTo,
      versionNumber,
      isActive: true,
      createdBy: actor,
      createdAt: new Date().toISOString()
    };
    store.rules.push(rule);
    return { ...rule };
  }

  function resolveEffectiveRule({ businessUnitId, cityId = null, staffId = null, designationCode = null, asOfDate }) {
    const date = asOfDate || operationalCalendarService.formatIstDate();
    const candidates = store.rules.filter((r) => {
      if (!r.isActive) return false;
      if (String(r.businessUnitId) !== String(businessUnitId)) return false;
      if (r.cityId && cityId && String(r.cityId) !== String(cityId)) return false;
      if (r.effectiveFrom > date) return false;
      if (r.effectiveTo && r.effectiveTo < date) return false;
      if (r.staffId && String(r.staffId) === String(staffId)) return true;
      if (!r.staffId && r.designationCode && designationCode && r.designationCode === designationCode) return true;
      if (!r.staffId && !r.designationCode) return true;
      return false;
    });

    if (candidates.length === 0) return null;

    // Priority: staff-specific > designation-specific > BU default; then highest versionNumber
    candidates.sort((a, b) => {
      const score = (x) => (x.staffId ? 3 : x.designationCode ? 2 : 1);
      const diff = score(b) - score(a);
      if (diff !== 0) return diff;
      if (a.effectiveFrom !== b.effectiveFrom) return a.effectiveFrom < b.effectiveFrom ? 1 : -1;
      return b.versionNumber - a.versionNumber;
    });

    return { ...candidates[0] };
  }

  function snapshotVerifiedWork({ workOccurrence, staffId, designationCode = null, asOfDate = null }) {
    if (!workOccurrence || !workOccurrence.id) {
      throw createCompensationError('Valid workOccurrence is required', 400, 'WORK_OCCURRENCE_REQUIRED');
    }
    if (workOccurrence.status !== 'verified') {
      throw createCompensationError(
        `Cannot infer compensation for unverified or incomplete work occurrence (status: ${workOccurrence.status})`,
        409,
        'WORK_NOT_VERIFIED'
      );
    }

    const snapKey = `${workOccurrence.id}:${staffId}`;
    if (store.workSnapshots.has(snapKey)) {
      return { ...store.workSnapshots.get(snapKey) };
    }

    const workDate = asOfDate || workOccurrence.scheduledDate || operationalCalendarService.formatIstDate();
    const rule = resolveEffectiveRule({
      businessUnitId: workOccurrence.businessUnitId,
      cityId: workOccurrence.cityId,
      staffId,
      designationCode,
      asOfDate: workDate
    });

    if (!rule) {
      throw createCompensationError(
        `No effective compensation rule found for staff ${staffId} on ${workDate}`,
        404,
        'COMPENSATION_RULE_NOT_FOUND'
      );
    }

    let amount = 0;
    let componentType = 'per_job_fee';
    let componentCode = 'WORK_BASE_FEE';

    if (rule.modelType === 'per_cleaning') {
      amount = rule.perUnitRate;
      componentType = 'per_car_fee';
      componentCode = 'PER_CLEANING_FEE';
    } else if (rule.modelType === 'per_job' || rule.modelType === 'per_service') {
      amount = rule.perUnitRate;
      componentType = rule.modelType === 'per_service' ? 'per_service_fee' : 'per_job_fee';
      componentCode = rule.modelType === 'per_service' ? 'PER_SERVICE_FEE' : 'PER_JOB_FEE';
    } else if (rule.modelType === 'hybrid_fixed_variable') {
      amount = rule.perUnitRate;
      componentType = 'per_job_fee';
      componentCode = 'HYBRID_VARIABLE_FEE';
    }

    const snapshot = {
      id: crypto.randomUUID(),
      workOccurrenceId: workOccurrence.id,
      staffId,
      businessUnitId: workOccurrence.businessUnitId,
      workDate,
      compensationRuleId: rule.id,
      ruleVersion: rule.versionNumber,
      modelType: rule.modelType,
      earningComponentCode: componentCode,
      earningComponentType: componentType,
      amount: round2(amount),
      status: 'accrued',
      verifiedAt: new Date().toISOString()
    };
    store.workSnapshots.set(snapKey, snapshot);
    return { ...snapshot };
  }

  function listRules({ businessUnitId = null, staffId = null } = {}) {
    return store.rules
      .filter((r) => (!businessUnitId || String(r.businessUnitId) === String(businessUnitId)))
      .filter((r) => (!staffId || String(r.staffId) === String(staffId)))
      .map((r) => ({ ...r }));
  }

  return {
    store,
    createRuleVersion,
    resolveEffectiveRule,
    snapshotVerifiedWork,
    listRules
  };
}

module.exports = {
  COMPENSATION_MODELS,
  createCompensationError,
  createInMemoryCompensationStore,
  createCompensationService
};
