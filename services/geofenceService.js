/**
 * =========================================================================
 * CWP Attendance Geofence Service (WS-05)
 *
 * Pure deterministic geofence validation, Haversine distance calculation,
 * scope precedence resolution (Zone -> City -> Business Unit), and
 * fail-closed conflict detection.
 * =========================================================================
 */
'use strict';

const staffTrackingRepo = require('../db/repositories/staffTrackingRepo');

const DEFAULT_MAX_RADIUS_METERS = Number(process.env.GEOFENCE_MAX_RADIUS_METERS) || 50000;
const DEFAULT_MAX_ACCURACY_LIMIT_METERS = Number(process.env.GEOFENCE_MAX_ACCURACY_LIMIT_METERS) || 5000;
const DEFAULT_MAX_ACCEPTABLE_ACCURACY_METERS = Number(process.env.GEOFENCE_DEFAULT_MAX_ACCURACY_METERS) || 100;

const GEOFENCE_OUTCOMES = Object.freeze({
  GPS_VERIFIED: 'GPS_VERIFIED',
  OUTSIDE_GEOFENCE: 'OUTSIDE_GEOFENCE',
  LOCATION_UNAVAILABLE: 'LOCATION_UNAVAILABLE',
  LOCATION_INACCURATE: 'LOCATION_INACCURATE',
  INVALID_LOCATION: 'INVALID_LOCATION',
  NOT_CONFIGURED: 'NOT_CONFIGURED',
  CONFIG_CONFLICT: 'CONFIG_CONFLICT'
});

const OUTCOME_TO_STATUS = Object.freeze({
  [GEOFENCE_OUTCOMES.GPS_VERIFIED]: 'inside',
  [GEOFENCE_OUTCOMES.OUTSIDE_GEOFENCE]: 'outside',
  [GEOFENCE_OUTCOMES.LOCATION_UNAVAILABLE]: 'location_unavailable',
  [GEOFENCE_OUTCOMES.LOCATION_INACCURATE]: 'location_inaccurate',
  [GEOFENCE_OUTCOMES.INVALID_LOCATION]: 'invalid_location',
  [GEOFENCE_OUTCOMES.NOT_CONFIGURED]: 'not_configured',
  [GEOFENCE_OUTCOMES.CONFIG_CONFLICT]: 'config_conflict'
});

function createGeofenceError(message, statusCode = 400, code = 'GEOFENCE_ERROR', details = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  if (details) err.details = details;
  return err;
}

function isBlank(val) {
  return val === null || val === undefined || (typeof val === 'string' && val.trim() === '');
}

function parseCoordinatePair(lat, lng) {
  if (isBlank(lat) || isBlank(lng)) {
    return { state: 'missing', latitude: null, longitude: null };
  }
  const nLat = Number(lat);
  const nLng = Number(lng);
  if (!Number.isFinite(nLat) || !Number.isFinite(nLng)) {
    return { state: 'invalid', latitude: null, longitude: null, reason: 'Coordinates must be finite numbers.' };
  }
  if (nLat < -90 || nLat > 90) {
    return { state: 'invalid', latitude: null, longitude: null, reason: 'Latitude must be between -90 and +90.' };
  }
  if (nLng < -180 || nLng > 180) {
    return { state: 'invalid', latitude: null, longitude: null, reason: 'Longitude must be between -180 and +180.' };
  }
  if (nLat === 0 && nLng === 0) {
    return { state: 'invalid', latitude: null, longitude: null, reason: 'Null-island (0, 0) coordinates are not valid.' };
  }
  return { state: 'valid', latitude: nLat, longitude: nLng };
}

function validateGeofenceConfigInput(input = {}, { isUpdate = false } = {}) {
  const errors = [];
  const name = input.name !== undefined ? String(input.name || '').trim() : undefined;
  if (!isUpdate && !name) {
    errors.push('Configuration name is required.');
  } else if (name !== undefined && !name) {
    errors.push('Configuration name cannot be empty.');
  }

  const businessUnitId = input.businessUnitId ?? input.business_unit_id;
  if (!isUpdate && !businessUnitId) {
    errors.push('Business Unit is required.');
  }

  const cityId = input.cityId !== undefined ? (input.cityId || null) : (input.city_id !== undefined ? (input.city_id || null) : undefined);
  const zoneId = input.zoneId !== undefined ? (input.zoneId || null) : (input.zone_id !== undefined ? (input.zone_id || null) : undefined);
  if (zoneId && !cityId) {
    errors.push('City is required when Zone scope is specified.');
  }

  const hasLat = input.latitude !== undefined;
  const hasLng = input.longitude !== undefined;
  let parsedCoords = null;
  if (!isUpdate || hasLat || hasLng) {
    parsedCoords = parseCoordinatePair(input.latitude, input.longitude);
    if (parsedCoords.state !== 'valid') {
      errors.push(parsedCoords.reason || 'Valid latitude (-90..90) and longitude (-180..180) are required.');
    }
  }

  let radiusMeters;
  if (!isUpdate || input.radiusMeters !== undefined || input.radius_meters !== undefined) {
    const rawRadius = input.radiusMeters ?? input.radius_meters;
    const numRadius = Number(rawRadius);
    if (!Number.isInteger(numRadius) || numRadius <= 0 || numRadius > DEFAULT_MAX_RADIUS_METERS) {
      errors.push(`Radius must be a positive integer between 1 and ${DEFAULT_MAX_RADIUS_METERS} metres.`);
    } else {
      radiusMeters = numRadius;
    }
  }

  let maxAccuracyMeters;
  if (input.maxAccuracyMeters !== undefined || input.max_accuracy_meters !== undefined) {
    const rawAcc = input.maxAccuracyMeters ?? input.max_accuracy_meters;
    const numAcc = Number(rawAcc);
    if (!Number.isInteger(numAcc) || numAcc <= 0 || numAcc > DEFAULT_MAX_ACCURACY_LIMIT_METERS) {
      errors.push(`Maximum GPS accuracy must be a positive integer between 1 and ${DEFAULT_MAX_ACCURACY_LIMIT_METERS} metres.`);
    } else {
      maxAccuracyMeters = numAcc;
    }
  } else if (!isUpdate) {
    maxAccuracyMeters = DEFAULT_MAX_ACCEPTABLE_ACCURACY_METERS;
  }

  const rawFrom = input.effectiveFrom ?? input.effective_from;
  const rawUntil = input.effectiveUntil !== undefined ? input.effectiveUntil : input.effective_until;
  let effectiveFrom;
  let effectiveUntil;
  if (rawFrom !== undefined && !isBlank(rawFrom)) {
    const d = new Date(rawFrom);
    if (Number.isNaN(d.getTime())) {
      errors.push('Effective From must be a valid date/time.');
    } else {
      effectiveFrom = d.toISOString();
    }
  } else if (!isUpdate) {
    effectiveFrom = new Date().toISOString();
  }

  if (rawUntil !== undefined) {
    if (isBlank(rawUntil)) {
      effectiveUntil = null;
    } else {
      const d = new Date(rawUntil);
      if (Number.isNaN(d.getTime())) {
        errors.push('Effective Until must be a valid date/time.');
      } else {
        effectiveUntil = d.toISOString();
      }
    }
  }

  if (effectiveFrom && effectiveUntil && new Date(effectiveUntil).getTime() <= new Date(effectiveFrom).getTime()) {
    errors.push('Effective Until must be strictly after Effective From.');
  }

  const reason = input.reason !== undefined ? String(input.reason || '').trim() : undefined;
  if (!isUpdate && !reason) {
    errors.push('Reason is required.');
  } else if (reason !== undefined && !reason) {
    errors.push('Reason cannot be empty.');
  }

  if (errors.length > 0) {
    throw createGeofenceError(errors[0], 400, 'GEOFENCE_VALIDATION_ERROR', { errors });
  }

  return {
    name,
    siteLabel: input.siteLabel !== undefined ? (String(input.siteLabel || '').trim() || null) : (input.site_label !== undefined ? (String(input.site_label || '').trim() || null) : undefined),
    businessUnitId: businessUnitId || undefined,
    cityId,
    zoneId,
    latitude: parsedCoords ? parsedCoords.latitude : undefined,
    longitude: parsedCoords ? parsedCoords.longitude : undefined,
    radiusMeters,
    maxAccuracyMeters,
    appliesToCheckin: input.appliesToCheckin !== undefined ? Boolean(input.appliesToCheckin) : (input.applies_to_checkin !== undefined ? Boolean(input.applies_to_checkin) : (!isUpdate ? true : undefined)),
    appliesToCheckout: input.appliesToCheckout !== undefined ? Boolean(input.appliesToCheckout) : (input.applies_to_checkout !== undefined ? Boolean(input.applies_to_checkout) : (!isUpdate ? true : undefined)),
    effectiveFrom,
    effectiveUntil,
    reason
  };
}

function isConfigEffectiveAt(config, atTimeMs) {
  if (!config || config.status !== 'active') return false;
  const fromMs = config.effective_from ? new Date(config.effective_from).getTime() : 0;
  if (Number.isFinite(fromMs) && fromMs > atTimeMs) return false;
  if (config.effective_until) {
    const untilMs = new Date(config.effective_until).getTime();
    if (Number.isFinite(untilMs) && untilMs < atTimeMs) return false;
  }
  return true;
}

/**
 * Deterministic scope resolution: Zone -> City -> Business Unit.
 * Fails closed with CONFIG_CONFLICT if 2+ active effective configs match at the same precedence level.
 */
function resolveApplicableGeofence(configs = [], staffScope = {}, { mode = 'checkin', atTime = new Date() } = {}) {
  const atMs = atTime instanceof Date ? atTime.getTime() : new Date(atTime).getTime();
  const effectiveMs = Number.isFinite(atMs) ? atMs : Date.now();

  const candidates = (configs || []).filter((c) => {
    if (!isConfigEffectiveAt(c, effectiveMs)) return false;
    return mode === 'checkin' ? Boolean(c.applies_to_checkin) : Boolean(c.applies_to_checkout);
  });

  const zoneId = staffScope.zoneId ? String(staffScope.zoneId) : null;
  const cityId = staffScope.cityId ? String(staffScope.cityId) : null;
  const buId = staffScope.businessUnitId ? String(staffScope.businessUnitId) : null;

  const levels = [];
  if (zoneId) {
    levels.push({
      level: 'zone',
      matches: candidates.filter((c) => c.zone_id && String(c.zone_id) === zoneId)
    });
  }
  if (cityId) {
    levels.push({
      level: 'city',
      matches: candidates.filter((c) => !c.zone_id && c.city_id && String(c.city_id) === cityId)
    });
  }
  if (buId) {
    levels.push({
      level: 'business_unit',
      matches: candidates.filter((c) => !c.zone_id && !c.city_id && c.business_unit_id && String(c.business_unit_id) === buId)
    });
  }

  for (const tier of levels) {
    if (tier.matches.length === 1) {
      return {
        resolution: 'matched',
        scopeLevel: tier.level,
        config: tier.matches[0],
        conflicts: []
      };
    }
    if (tier.matches.length > 1) {
      return {
        resolution: 'conflict',
        scopeLevel: tier.level,
        config: null,
        conflicts: tier.matches
      };
    }
  }

  return {
    resolution: 'not_configured',
    scopeLevel: null,
    config: null,
    conflicts: []
  };
}

function buildStaffStatusMessage(outcome, details = {}) {
  switch (outcome) {
    case GEOFENCE_OUTCOMES.GPS_VERIFIED:
      return 'Location verified within permitted attendance area.';
    case GEOFENCE_OUTCOMES.OUTSIDE_GEOFENCE:
      return 'You appear to be outside the permitted attendance area.';
    case GEOFENCE_OUTCOMES.LOCATION_INACCURATE:
      return 'Your location accuracy is too low. Move to an open area and try again.';
    case GEOFENCE_OUTCOMES.LOCATION_UNAVAILABLE:
      return 'We could not retrieve your current location. Check GPS permissions and try again.';
    case GEOFENCE_OUTCOMES.INVALID_LOCATION:
      return 'Submitted GPS coordinates are invalid. Please retry with valid device location.';
    case GEOFENCE_OUTCOMES.CONFIG_CONFLICT:
      return 'Attendance geofence configuration conflict detected. Please contact your supervisor.';
    case GEOFENCE_OUTCOMES.NOT_CONFIGURED:
    default:
      return details.configured
        ? 'Your attendance location is configured. Enable GPS and stand within the permitted work area.'
        : 'Your attendance location has not been configured. Please contact your supervisor.';
  }
}

/**
 * Evaluates submitted GPS evidence against resolved geofence configuration.
 */
function evaluateGeofenceEvidence({
  configs = [],
  staffScope = {},
  latitude = null,
  longitude = null,
  accuracyMeters = null,
  mode = 'checkin',
  atTime = new Date()
} = {}) {
  const resolution = resolveApplicableGeofence(configs, staffScope, { mode, atTime });

  if (resolution.resolution === 'conflict') {
    return {
      outcome: GEOFENCE_OUTCOMES.CONFIG_CONFLICT,
      status: OUTCOME_TO_STATUS[GEOFENCE_OUTCOMES.CONFIG_CONFLICT],
      isVerified: false,
      shouldReject: true,
      httpStatus: 409,
      geofenceId: null,
      geofenceVersion: null,
      locationName: null,
      scopeLevel: resolution.scopeLevel,
      distanceMeters: null,
      radiusMeters: null,
      maxAccuracyMeters: null,
      accuracyMeters: null,
      message: buildStaffStatusMessage(GEOFENCE_OUTCOMES.CONFIG_CONFLICT)
    };
  }

  if (resolution.resolution === 'not_configured' || !resolution.config) {
    return {
      outcome: GEOFENCE_OUTCOMES.NOT_CONFIGURED,
      status: OUTCOME_TO_STATUS[GEOFENCE_OUTCOMES.NOT_CONFIGURED],
      isVerified: false,
      shouldReject: false,
      httpStatus: 200,
      geofenceId: null,
      geofenceVersion: null,
      locationName: null,
      scopeLevel: null,
      distanceMeters: null,
      radiusMeters: null,
      maxAccuracyMeters: null,
      accuracyMeters: isBlank(accuracyMeters) ? null : Number(accuracyMeters),
      message: buildStaffStatusMessage(GEOFENCE_OUTCOMES.NOT_CONFIGURED)
    };
  }

  const cfg = resolution.config;
  const maxAcc = Number(cfg.max_accuracy_meters || DEFAULT_MAX_ACCEPTABLE_ACCURACY_METERS);
  const radius = Number(cfg.radius_meters);
  const baseResult = {
    geofenceId: cfg.id,
    geofenceVersion: Number(cfg.version || 1),
    locationName: cfg.name,
    scopeLevel: resolution.scopeLevel,
    radiusMeters: radius,
    maxAccuracyMeters: maxAcc
  };

  const coords = parseCoordinatePair(latitude, longitude);
  if (coords.state === 'missing') {
    return {
      ...baseResult,
      outcome: GEOFENCE_OUTCOMES.LOCATION_UNAVAILABLE,
      status: OUTCOME_TO_STATUS[GEOFENCE_OUTCOMES.LOCATION_UNAVAILABLE],
      isVerified: false,
      shouldReject: true,
      httpStatus: 422,
      distanceMeters: null,
      accuracyMeters: null,
      message: buildStaffStatusMessage(GEOFENCE_OUTCOMES.LOCATION_UNAVAILABLE)
    };
  }
  if (coords.state === 'invalid') {
    return {
      ...baseResult,
      outcome: GEOFENCE_OUTCOMES.INVALID_LOCATION,
      status: OUTCOME_TO_STATUS[GEOFENCE_OUTCOMES.INVALID_LOCATION],
      isVerified: false,
      shouldReject: true,
      httpStatus: 422,
      distanceMeters: null,
      accuracyMeters: null,
      message: buildStaffStatusMessage(GEOFENCE_OUTCOMES.INVALID_LOCATION)
    };
  }

  let parsedAcc = null;
  if (!isBlank(accuracyMeters)) {
    parsedAcc = Number(accuracyMeters);
    if (!Number.isFinite(parsedAcc) || parsedAcc < 0) {
      return {
        ...baseResult,
        outcome: GEOFENCE_OUTCOMES.INVALID_LOCATION,
        status: OUTCOME_TO_STATUS[GEOFENCE_OUTCOMES.INVALID_LOCATION],
        isVerified: false,
        shouldReject: true,
        httpStatus: 422,
        distanceMeters: null,
        accuracyMeters: null,
        message: 'Submitted GPS accuracy is invalid.'
      };
    }
    if (parsedAcc > maxAcc) {
      return {
        ...baseResult,
        outcome: GEOFENCE_OUTCOMES.LOCATION_INACCURATE,
        status: OUTCOME_TO_STATUS[GEOFENCE_OUTCOMES.LOCATION_INACCURATE],
        isVerified: false,
        shouldReject: true,
        httpStatus: 422,
        distanceMeters: null,
        accuracyMeters: parsedAcc,
        message: buildStaffStatusMessage(GEOFENCE_OUTCOMES.LOCATION_INACCURATE)
      };
    }
  }

  const distanceMeters = staffTrackingRepo.calculateHaversineDistanceMeters(
    coords.latitude,
    coords.longitude,
    Number(cfg.latitude),
    Number(cfg.longitude)
  );

  if (distanceMeters <= radius) {
    return {
      ...baseResult,
      outcome: GEOFENCE_OUTCOMES.GPS_VERIFIED,
      status: OUTCOME_TO_STATUS[GEOFENCE_OUTCOMES.GPS_VERIFIED],
      isVerified: true,
      shouldReject: false,
      httpStatus: 200,
      distanceMeters,
      accuracyMeters: parsedAcc,
      message: buildStaffStatusMessage(GEOFENCE_OUTCOMES.GPS_VERIFIED)
    };
  }

  return {
    ...baseResult,
    outcome: GEOFENCE_OUTCOMES.OUTSIDE_GEOFENCE,
    status: OUTCOME_TO_STATUS[GEOFENCE_OUTCOMES.OUTSIDE_GEOFENCE],
    isVerified: false,
    shouldReject: true,
    httpStatus: 422,
    distanceMeters,
    accuracyMeters: parsedAcc,
    message: buildStaffStatusMessage(GEOFENCE_OUTCOMES.OUTSIDE_GEOFENCE)
  };
}

module.exports = {
  GEOFENCE_OUTCOMES,
  OUTCOME_TO_STATUS,
  DEFAULT_MAX_RADIUS_METERS,
  DEFAULT_MAX_ACCURACY_LIMIT_METERS,
  DEFAULT_MAX_ACCEPTABLE_ACCURACY_METERS,
  createGeofenceError,
  parseCoordinatePair,
  validateGeofenceConfigInput,
  isConfigEffectiveAt,
  resolveApplicableGeofence,
  buildStaffStatusMessage,
  evaluateGeofenceEvidence
};
