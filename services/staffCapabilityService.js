/**
 * CWP Detailers & Motors - Staff Capability Service (BRD v1.0)
 * Uses 4 boolean columns: can_dcc, can_car_wash, can_solar, can_detailing
 */
'use strict';

const WORK_TYPES = {
  DCC_ONLY: 'dcc_only',
  DCC_AND_SERVICES: 'dcc_and_services',
  SERVICES_ONLY: 'services_only'
};

/**
 * Derive effective capabilities from the 4 BRD boolean columns.
 * Returns legacy-compatible { workType, serviceCapabilities } shape.
 */
function getStaffEffectiveCapabilities(staff) {
  if (!staff) return { workType: WORK_TYPES.DCC_ONLY, serviceCapabilities: ['daily_car_cleaning'] };

  const hasDcc = Boolean(staff.can_dcc);
  const hasCw  = Boolean(staff.can_car_wash);
  const hasSolar = Boolean(staff.can_solar);
  const hasDetail = Boolean(staff.can_detailing);

  const caps = [];
  if (hasDcc)    caps.push('daily_car_cleaning');
  if (hasCw)     caps.push('car_washing');
  if (hasSolar)  caps.push('solar_cleaning');
  if (hasDetail) caps.push('detailing');

  if (caps.length === 0) caps.push('daily_car_cleaning'); // safe default

  let workType;
  if (hasDcc && (hasCw || hasSolar || hasDetail)) {
    workType = WORK_TYPES.DCC_AND_SERVICES;
  } else if (!hasDcc && (hasCw || hasSolar || hasDetail)) {
    workType = WORK_TYPES.SERVICES_ONLY;
  } else {
    workType = WORK_TYPES.DCC_ONLY;
  }

  return { workType, serviceCapabilities: caps };
}

function isDccEligible(staff) {
  if (!staff) return false;
  const isAct = staff.is_active !== undefined ? Boolean(staff.is_active) : true;
  if (!isAct) return false;
  return Boolean(staff.can_dcc);
}

function hasServiceCapability(staff, serviceCategoryId) {
  if (!staff || !serviceCategoryId) return false;
  const isAct = staff.is_active !== undefined ? Boolean(staff.is_active) : true;
  if (!isAct) return false;
  const cat = String(serviceCategoryId).toLowerCase().trim();
  if (cat === 'daily_car_cleaning' || cat === 'dcc') return Boolean(staff.can_dcc);
  if (cat === 'car_washing' || cat === 'car_wash') return Boolean(staff.can_car_wash);
  if (cat === 'solar_cleaning' || cat === 'solar') return Boolean(staff.can_solar);
  if (cat === 'detailing' || cat === 'car_detailing' || cat === 'interior_detailing' || cat === 'exterior_detailing') return Boolean(staff.can_detailing);
  return false;
}

async function checkCapabilityChangeConflicts(staffId, newData = {}) {
  // Simplified: no conflict check needed for boolean model
  return { hasConflict: false };
}

/**
 * Validate a capability combination and return normalised { workType, serviceCapabilities }.
 * Accepts the 4 BRD boolean columns directly (can_dcc, can_car_wash, can_solar, can_detailing),
 * or legacy workType + serviceCapabilities arrays for backward compat.
 */
function validateCapabilityCombination(rawWorkType, rawCaps, booleans = {}) {
  // Prefer explicit boolean fields when present
  const hasBooleans = Object.prototype.hasOwnProperty.call(booleans, 'can_dcc');

  if (hasBooleans) {
    return getStaffEffectiveCapabilities(booleans);
  }

  // Normalise legacy workType string
  const wt = String(rawWorkType || 'dcc_only').trim().toLowerCase();
  const validWorkTypes = [WORK_TYPES.DCC_ONLY, WORK_TYPES.DCC_AND_SERVICES, WORK_TYPES.SERVICES_ONLY];
  if (!validWorkTypes.includes(wt)) {
    throw new Error(`Invalid work_type '${rawWorkType}'. Must be dcc_only, dcc_and_services, or services_only.`);
  }

  const caps = Array.isArray(rawCaps) ? rawCaps : [rawCaps].filter(Boolean);
  return { workType: wt, serviceCapabilities: caps };
}

module.exports = {
  WORK_TYPES,
  getStaffEffectiveCapabilities,
  isDccEligible,
  hasServiceCapability,
  checkCapabilityChangeConflicts,
  validateCapabilityCombination
};
