/**
 * CWP Detailers & Motors - Staff Capability Service (BRD v1.0)
 * Uses 4 independent boolean columns: can_dcc, can_car_wash, can_solar, can_detailing.
 * Zero capabilities is a valid profile state (ineligible for all services until assigned).
 * Fail-closed: missing/null/malformed records never grant any capability.
 */
'use strict';

const WORK_TYPES = {
  DCC_ONLY: 'dcc_only',
  DCC_AND_SERVICES: 'dcc_and_services',
  SERVICES_ONLY: 'services_only',
  NONE: 'none'
};

function toStrictBool(val) {
  return val === true || val === 1 || val === 'true';
}

function isStaffActiveRecord(staff) {
  if (!staff || typeof staff !== 'object') return false;
  if (staff.deleted_at || staff.deletedAt) return false;

  // Conjunctive fail-closed evaluation: ANY inactive indicator rejects active status.
  if (staff.is_active !== undefined && staff.is_active !== null && !toStrictBool(staff.is_active)) {
    return false;
  }
  if (staff.isActive !== undefined && staff.isActive !== null && !toStrictBool(staff.isActive)) {
    return false;
  }
  if (staff.active !== undefined && staff.active !== null) {
    const actStr = String(staff.active).trim().toLowerCase();
    const activeTruthy = staff.active === true || actStr === 'yes' || actStr === 'true' || actStr === 'active' || actStr === '1';
    if (!activeTruthy) return false;
  }
  if (staff.status !== undefined && staff.status !== null) {
    if (String(staff.status).trim().toLowerCase() !== 'active') {
      return false;
    }
  }

  const hasExplicitIndicator =
    (staff.is_active !== undefined && staff.is_active !== null) ||
    (staff.isActive !== undefined && staff.isActive !== null) ||
    (staff.active !== undefined && staff.active !== null) ||
    (staff.status !== undefined && staff.status !== null);

  return hasExplicitIndicator;
}

function normalizeCapabilityCategory(serviceCategoryId) {
  if (!serviceCategoryId || typeof serviceCategoryId !== 'string') return null;
  const cat = serviceCategoryId.toLowerCase().trim().replace(/[\s-]+/g, '_');
  if (cat === 'daily_car_cleaning' || cat === 'dcc') return 'daily_car_cleaning';
  if (cat === 'car_washing' || cat === 'car_wash') return 'car_washing';
  if (cat === 'solar_cleaning' || cat === 'solar' || cat === 'solar_panel_cleaning') return 'solar_cleaning';
  if (cat === 'detailing' || cat === 'car_detailing' || cat === 'interior_detailing' || cat === 'exterior_detailing') return 'detailing';
  return null;
}

/**
 * Derive effective capabilities from the 4 BRD boolean columns.
 * Returns { workType, serviceCapabilities, can_dcc, can_car_wash, can_solar, can_detailing }.
 * Missing or zero-capability staff never default to DCC.
 */
function getStaffEffectiveCapabilities(staff) {
  if (!staff || typeof staff !== 'object') {
    return {
      workType: WORK_TYPES.NONE,
      serviceCapabilities: [],
      can_dcc: false,
      can_car_wash: false,
      can_solar: false,
      can_detailing: false
    };
  }

  const hasDcc = toStrictBool(staff.can_dcc);
  const hasCw = toStrictBool(staff.can_car_wash);
  const hasSolar = toStrictBool(staff.can_solar);
  const hasDetail = toStrictBool(staff.can_detailing);

  const caps = [];
  if (hasDcc) caps.push('daily_car_cleaning');
  if (hasCw) caps.push('car_washing');
  if (hasSolar) caps.push('solar_cleaning');
  if (hasDetail) caps.push('detailing');

  let workType;
  if (caps.length === 0) {
    workType = WORK_TYPES.NONE;
  } else if (hasDcc && (hasCw || hasSolar || hasDetail)) {
    workType = WORK_TYPES.DCC_AND_SERVICES;
  } else if (!hasDcc && (hasCw || hasSolar || hasDetail)) {
    workType = WORK_TYPES.SERVICES_ONLY;
  } else {
    workType = WORK_TYPES.DCC_ONLY;
  }

  return {
    workType,
    serviceCapabilities: caps,
    can_dcc: hasDcc,
    can_car_wash: hasCw,
    can_solar: hasSolar,
    can_detailing: hasDetail
  };
}

function isDccEligible(staff) {
  if (!isStaffActiveRecord(staff)) return false;
  return toStrictBool(staff.can_dcc);
}

function hasServiceCapability(staff, serviceCategoryId) {
  if (!isStaffActiveRecord(staff)) return false;
  const cat = normalizeCapabilityCategory(serviceCategoryId);
  if (!cat) return false;
  if (cat === 'daily_car_cleaning') return toStrictBool(staff.can_dcc);
  if (cat === 'car_washing') return toStrictBool(staff.can_car_wash);
  if (cat === 'solar_cleaning') return toStrictBool(staff.can_solar);
  if (cat === 'detailing') return toStrictBool(staff.can_detailing);
  return false;
}

/**
 * Authoritative, fail-closed staff eligibility evaluator.
 * Returns { eligible: boolean, reason: string|null, message: string|null, reasons: string[] }.
 */
function evaluateStaffEligibility({ staff, serviceCategoryId, job = null } = {}) {
  if (!staff || typeof staff !== 'object') {
    const msg = 'Staff record not found.';
    return { eligible: false, reason: 'STAFF_NOT_FOUND', message: msg, reasons: [msg] };
  }
  if (!isStaffActiveRecord(staff)) {
    const msg = `Staff member '${staff.name || staff.id || 'unknown'}' is inactive.`;
    return { eligible: false, reason: 'STAFF_INACTIVE', message: msg, reasons: [msg] };
  }
  const normCat = normalizeCapabilityCategory(serviceCategoryId);
  if (!normCat) {
    const msg = `Invalid service category '${serviceCategoryId}'.`;
    return { eligible: false, reason: 'INVALID_CATEGORY', message: msg, reasons: [msg] };
  }
  if (job) {
    const jobCatRaw = job.service_category || job.service_category_id || job.serviceCategoryId;
    if (jobCatRaw) {
      const jobCat = normalizeCapabilityCategory(jobCatRaw);
      if (jobCat !== normCat) {
        const msg = `Job service category '${jobCatRaw}' does not match requested category '${serviceCategoryId}'.`;
        return { eligible: false, reason: 'CATEGORY_MISMATCH', message: msg, reasons: [msg] };
      }
    }
    const assignableStates = ['scheduled', 'assigned', 'booked', 'requested'];
    if (job.status && !assignableStates.includes(String(job.status).toLowerCase())) {
      const msg = `Job is in non-assignable status '${job.status}'.`;
      return { eligible: false, reason: 'JOB_NOT_ASSIGNABLE', message: msg, reasons: [msg] };
    }
  }
  if (!hasServiceCapability(staff, normCat)) {
    const msg = `Staff member '${staff.name || staff.staff_code || staff.id}' is not eligible for '${normCat}'.`;
    return { eligible: false, reason: 'CAPABILITY_MISSING', message: msg, reasons: [msg] };
  }
  return { eligible: true, reason: null, message: null, reasons: [] };
}

async function checkCapabilityChangeConflicts(staffId, newData = {}) {
  return { hasConflict: false };
}

/**
 * Validate a capability combination and return normalised { workType, serviceCapabilities }.
 * Accepts the 4 BRD boolean columns directly (can_dcc, can_car_wash, can_solar, can_detailing),
 * or explicit capability array. Never defaults to DCC when omitted or empty.
 */
function validateCapabilityCombination(rawWorkType, rawCaps, booleans = {}) {
  const hasAnyBoolean = booleans && typeof booleans === 'object' && (
    booleans.can_dcc !== undefined ||
    booleans.can_car_wash !== undefined ||
    booleans.can_solar !== undefined ||
    booleans.can_detailing !== undefined
  );

  if (hasAnyBoolean) {
    return getStaffEffectiveCapabilities(booleans);
  }

  if (rawWorkType !== undefined && rawWorkType !== null && String(rawWorkType).trim() !== '') {
    const wt = String(rawWorkType).trim().toLowerCase();
    const validWorkTypes = [WORK_TYPES.DCC_ONLY, WORK_TYPES.DCC_AND_SERVICES, WORK_TYPES.SERVICES_ONLY, WORK_TYPES.NONE];
    if (!validWorkTypes.includes(wt)) {
      throw new Error(`Invalid work_type '${rawWorkType}'. Must be dcc_only, dcc_and_services, services_only, or none.`);
    }
    const caps = Array.isArray(rawCaps)
      ? rawCaps.map(c => normalizeCapabilityCategory(String(c))).filter(Boolean)
      : [];
    return { workType: wt, serviceCapabilities: [...new Set(caps)] };
  }

  const caps = Array.isArray(rawCaps)
    ? rawCaps.map(c => normalizeCapabilityCategory(String(c))).filter(Boolean)
    : [];
  const uniqueCaps = [...new Set(caps)];
  return getStaffEffectiveCapabilities({
    can_dcc: uniqueCaps.includes('daily_car_cleaning'),
    can_car_wash: uniqueCaps.includes('car_washing'),
    can_solar: uniqueCaps.includes('solar_cleaning'),
    can_detailing: uniqueCaps.includes('detailing')
  });
}

module.exports = {
  WORK_TYPES,
  toStrictBool,
  isStaffActiveRecord,
  normalizeCapabilityCategory,
  getStaffEffectiveCapabilities,
  isDccEligible,
  hasServiceCapability,
  evaluateStaffEligibility,
  checkCapabilityChangeConflicts,
  validateCapabilityCombination
};
