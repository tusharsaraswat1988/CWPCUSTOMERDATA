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

const TRAINING_PAY_MODES = Object.freeze(['paid', 'fixed_stipend', 'unpaid']);
const FUEL_MODES = Object.freeze(['none', 'per_km', 'fixed', 'hybrid']);
const FUEL_FIXED_BASES = Object.freeze(['per_period', 'per_day']);

const DEFAULT_TRAINING_PAY_MODE_BY_CATEGORY = Object.freeze({
  cleaner: 'fixed_stipend',
  supervisor: 'paid',
  city_manager: 'paid',
  business_unit_admin: 'paid',
  finance_admin: 'paid'
});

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
    workSnapshots: new Map(), // `${workOccurrenceId}:${staffId}` -> snapshot
    auditEvents: []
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
    fuelPolicy = null,
    trainingPayMode = null,
    trainingStipendRate = null,
    replaceBasePayOnTrainingDays = true,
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

    const adjRules = { ...(attendanceAdjustmentRules || {}) };
    let resolvedTrainingMode = trainingPayMode ?? adjRules.trainingPayMode ?? null;
    if (!resolvedTrainingMode && adjRules.payTrainingDays === true) {
      resolvedTrainingMode = 'paid';
    }
    if (resolvedTrainingMode !== null && !TRAINING_PAY_MODES.includes(resolvedTrainingMode)) {
      throw createCompensationError(`Invalid trainingPayMode: ${resolvedTrainingMode}`, 400, 'INVALID_TRAINING_PAY_MODE');
    }

    let resolvedStipendRate = 0;
    const rawRate = trainingStipendRate ?? adjRules.trainingStipendRate ?? null;
    if (rawRate !== null && rawRate !== undefined && rawRate !== '') {
      const parsedRate = Number(rawRate);
      if (!Number.isFinite(parsedRate) || parsedRate < 0) {
        throw createCompensationError('trainingStipendRate must be a non-negative number', 400, 'INVALID_STIPEND_RATE');
      }
      resolvedStipendRate = round2(parsedRate);
    }
    if (resolvedTrainingMode === 'fixed_stipend' && resolvedStipendRate <= 0) {
      throw createCompensationError(
        'A positive trainingStipendRate (INR/day) is required when trainingPayMode is fixed_stipend',
        400,
        'STIPEND_RATE_REQUIRED'
      );
    }
    if (resolvedTrainingMode === 'paid') {
      adjRules.payTrainingDays = true;
    } else if (resolvedTrainingMode === 'fixed_stipend' || resolvedTrainingMode === 'unpaid') {
      adjRules.payTrainingDays = false;
    }
    if (resolvedTrainingMode) {
      adjRules.trainingPayMode = resolvedTrainingMode;
      adjRules.trainingStipendRate = resolvedStipendRate;
      adjRules.replaceBasePayOnTrainingDays = Boolean(replaceBasePayOnTrainingDays);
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

    const normalizedIncentives = (Array.isArray(incentiveRules) ? incentiveRules : []).map((tier, idx) => {
      if (!tier || typeof tier !== 'object') {
        throw createCompensationError(`Invalid incentive tier at index ${idx}`, 400, 'INVALID_INCENTIVE_TIER');
      }
      const minUnits = Number(tier.minUnits ?? 0);
      const maxUnits = tier.maxUnits === null || tier.maxUnits === undefined || tier.maxUnits === '' ? null : Number(tier.maxUnits);
      const amount = Number(tier.amount ?? 0);
      const bonusType = tier.bonusType === 'per_unit' ? 'per_unit' : 'flat';
      if (!Number.isFinite(minUnits) || minUnits < 0 || !Number.isFinite(amount) || amount < 0) {
        throw createCompensationError('Incentive tier minUnits and amount must be non-negative numbers', 400, 'INVALID_INCENTIVE_TIER');
      }
      if (maxUnits !== null && (!Number.isFinite(maxUnits) || maxUnits < minUnits)) {
        throw createCompensationError('Incentive tier maxUnits must be >= minUnits', 400, 'INVALID_INCENTIVE_TIER');
      }
      return {
        code: tier.code || 'INCENTIVE_TIER_BONUS',
        description: tier.description || null,
        minUnits,
        maxUnits,
        bonusType,
        amount: round2(amount)
      };
    });

    // D-10: Configurable fuel policy (no fictional default rates)
    const rawFuel = fuelPolicy && typeof fuelPolicy === 'object' ? fuelPolicy : {};
    const fuelMode = rawFuel.mode || 'none';
    if (!FUEL_MODES.includes(fuelMode)) {
      throw createCompensationError(`Invalid fuelPolicy mode: ${fuelMode}`, 400, 'INVALID_FUEL_MODE');
    }
    const fuelFixedBasis = rawFuel.fixedBasis || 'per_period';
    if (!FUEL_FIXED_BASES.includes(fuelFixedBasis)) {
      throw createCompensationError(`Invalid fuelPolicy fixedBasis: ${fuelFixedBasis}`, 400, 'INVALID_FUEL_BASIS');
    }
    const parsedRatePerKm = rawFuel.ratePerKm === null || rawFuel.ratePerKm === undefined || rawFuel.ratePerKm === ''
      ? null
      : Number(rawFuel.ratePerKm);
    const parsedFixedAmount = rawFuel.fixedAmount === null || rawFuel.fixedAmount === undefined || rawFuel.fixedAmount === ''
      ? null
      : Number(rawFuel.fixedAmount);
    if (parsedRatePerKm !== null && (!Number.isFinite(parsedRatePerKm) || parsedRatePerKm < 0)) {
      throw createCompensationError('fuelPolicy.ratePerKm must be non-negative', 400, 'NEGATIVE_FUEL_RATE');
    }
    if (parsedFixedAmount !== null && (!Number.isFinite(parsedFixedAmount) || parsedFixedAmount < 0)) {
      throw createCompensationError('fuelPolicy.fixedAmount must be non-negative', 400, 'NEGATIVE_FUEL_RATE');
    }
    const normalizedFuelPolicy = {
      mode: fuelMode,
      ratePerKm: parsedRatePerKm !== null ? round2(parsedRatePerKm) : null,
      fixedAmount: parsedFixedAmount !== null ? round2(parsedFixedAmount) : null,
      fixedBasis: fuelFixedBasis
    };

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
      incentiveRules: normalizedIncentives,
      deductionRules: Array.isArray(deductionRules) ? deductionRules : [],
      attendanceAdjustmentRules: adjRules,
      fuelPolicy: normalizedFuelPolicy,
      trainingPayMode: resolvedTrainingMode,
      trainingStipendRate: resolvedStipendRate,
      replaceBasePayOnTrainingDays: Boolean(replaceBasePayOnTrainingDays),
      effectiveFrom,
      effectiveTo,
      versionNumber,
      isActive: true,
      createdBy: actor,
      createdAt: new Date().toISOString()
    };
    store.rules.push(rule);
    store.auditEvents.push({
      id: crypto.randomUUID(),
      eventType: 'compensation_rule_created',
      ruleId: rule.id,
      businessUnitId,
      cityId,
      staffId,
      designationCode,
      trainingPayMode: rule.trainingPayMode,
      trainingStipendRate: rule.trainingStipendRate,
      replaceBasePayOnTrainingDays: rule.replaceBasePayOnTrainingDays,
      effectiveFrom,
      effectiveTo,
      versionNumber,
      actor,
      createdAt: rule.createdAt
    });
    return { ...rule };
  }

  function resolveEffectiveRule({ businessUnitId, cityId = null, staffId = null, designationCode = null, asOfDate }) {
    const date = asOfDate || operationalCalendarService.formatIstDate();
    const candidates = store.rules.filter((r) => {
      if (!r.isActive) return false;
      if (String(r.businessUnitId) !== String(businessUnitId)) return false;
      if (r.cityId && String(r.cityId) !== String(cityId || '')) return false;
      if (r.effectiveFrom > date) return false;
      if (r.effectiveTo && r.effectiveTo < date) return false;
      if (r.staffId && String(r.staffId) === String(staffId)) return true;
      if (!r.staffId && r.designationCode && designationCode && r.designationCode === designationCode) return true;
      if (!r.staffId && !r.designationCode) return true;
      return false;
    });

    if (candidates.length === 0) return null;

    // Priority: staff-specific > designation+city > designation > BU+city > BU default; then effectiveFrom & versionNumber
    candidates.sort((a, b) => {
      const score = (x) => {
        if (x.staffId) return 5;
        if (x.designationCode && x.cityId) return 4;
        if (x.designationCode) return 3;
        if (x.cityId) return 2;
        return 1;
      };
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

  function listRules({ businessUnitId = null, staffId = null, designationCode = null, scope = null } = {}) {
    return store.rules
      .filter((r) => (!businessUnitId || String(r.businessUnitId) === String(businessUnitId)))
      .filter((r) => (!staffId || String(r.staffId) === String(staffId)))
      .filter((r) => (!designationCode || r.designationCode === designationCode))
      .filter((r) => {
        if (!scope || scope.isSuperadmin) return true;
        return !r.businessUnitId || scope.businessUnitIds.has(String(r.businessUnitId));
      })
      .map((r) => ({ ...r }));
  }

  function listAuditEvents({ businessUnitId = null, scope = null } = {}) {
    return store.auditEvents
      .filter((e) => (!businessUnitId || String(e.businessUnitId) === String(businessUnitId)))
      .filter((e) => {
        if (!scope || scope.isSuperadmin) return true;
        return !e.businessUnitId || scope.businessUnitIds.has(String(e.businessUnitId));
      })
      .map((e) => ({ ...e }));
  }

  return {
    store,
    createRuleVersion,
    resolveEffectiveRule,
    snapshotVerifiedWork,
    listRules,
    listAuditEvents
  };
}

module.exports = {
  COMPENSATION_MODELS,
  TRAINING_PAY_MODES,
  FUEL_MODES,
  FUEL_FIXED_BASES,
  DEFAULT_TRAINING_PAY_MODE_BY_CATEGORY,
  createCompensationError,
  createInMemoryCompensationStore,
  createCompensationService
};
