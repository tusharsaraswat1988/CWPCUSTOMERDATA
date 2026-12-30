'use strict';

const { normalizeIndianMobile, isValidIndianMobile } = require('./phoneUtils');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ALLOWED_SERVICE_CHOICES = Object.freeze(['car', 'solar', 'both']);
const ALLOWED_SEATER_TYPES = Object.freeze(['5_seater', '5_plus_seater']);

function normalizeLeadServiceChoice(rawChoice, rawInterestedService = '') {
  const explicit = String(rawChoice || '').trim().toLowerCase();
  const fallback = String(rawInterestedService || '').trim().toLowerCase();
  const probe = explicit || fallback;

  if (!probe) {
    return { valid: true, choice: 'car', interestedService: 'Daily Car Cleaning', isExplicit: false };
  }
  if (probe.includes('boat')) {
    return { valid: false, choice: null, error: 'Boat Care is not a supported service category.' };
  }
  if (explicit) {
    if (explicit === 'car' || explicit === 'car_care') {
      return {
        valid: true,
        choice: 'car',
        interestedService: fallback && !fallback.includes('solar') ? String(rawInterestedService).trim() : 'Daily Car Cleaning',
        isExplicit: true
      };
    }
    if (explicit === 'solar' || explicit === 'solar_care') {
      return {
        valid: true,
        choice: 'solar',
        interestedService: fallback && fallback.includes('solar') ? String(rawInterestedService).trim() : 'Solar Panel Cleaning',
        isExplicit: true
      };
    }
    if (explicit === 'both' || explicit === 'car_and_solar') {
      return {
        valid: true,
        choice: 'both',
        interestedService: 'Car and Solar',
        isExplicit: true
      };
    }
    return { valid: false, choice: null, error: 'Service category must be Car, Solar, or Both (Car and Solar).' };
  }

  const hasSolar = /solar/.test(fallback);
  const hasCar = /\bcar\b|dcc|daily|wash|detail/.test(fallback);
  if (hasSolar && hasCar) {
    return { valid: true, choice: 'both', interestedService: 'Car and Solar', isExplicit: false };
  }
  if (hasSolar) {
    return { valid: true, choice: 'solar', interestedService: String(rawInterestedService).trim(), isExplicit: false };
  }
  return { valid: true, choice: 'car', interestedService: String(rawInterestedService).trim() || 'Daily Car Cleaning', isExplicit: false };
}

function normalizeSeaterType(raw) {
  const s = String(raw || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (!s) return '';
  if (s === '5_seater' || s === '5seater' || s === 'five_seater' || s === '5') return '5_seater';
  if (s === '5_plus_seater' || s === '5plus_seater' || s === 'five_plus_seater' || s === '5+' || s === '5plus') return '5_plus_seater';
  return s;
}

function validatePublicLeadPayload(payload = {}) {
  const errors = {};
  const name = String(payload.name || payload.customerName || '').trim();
  if (!name) {
    errors.name = 'Name is required.';
  }

  const rawPhone = String(payload.phone || payload.customerNumber || payload.mobile || '').trim();
  if (!rawPhone || !isValidIndianMobile(rawPhone)) {
    errors.phone = 'Please enter a valid 10-digit Indian mobile number (starting with 6, 7, 8, or 9).';
  }
  const phone = rawPhone && isValidIndianMobile(rawPhone) ? normalizeIndianMobile(rawPhone) : '';

  const emailRaw = String(payload.email || '').trim();
  if (emailRaw && !EMAIL_RE.test(emailRaw)) {
    errors.email = 'Please enter a valid email address.';
  }

  const svcNorm = normalizeLeadServiceChoice(
    payload.serviceChoice || payload.serviceCategoryChoice || payload.categoryChoice,
    payload.interestedService || payload.service || payload.serviceCategory
  );
  if (!svcNorm.valid) {
    errors.serviceChoice = svcNorm.error;
  }
  const serviceChoice = svcNorm.choice || 'car';
  const wantsCar = serviceChoice === 'car' || serviceChoice === 'both';
  const wantsSolar = serviceChoice === 'solar' || serviceChoice === 'both';

  // Address & coordinates validation
  const address = String(payload.address || payload.locality || '').trim();
  const rawLat = payload.latitude;
  const rawLng = payload.longitude;
  const hasLat = rawLat !== undefined && rawLat !== null && String(rawLat).trim() !== '';
  const hasLng = rawLng !== undefined && rawLng !== null && String(rawLng).trim() !== '';
  let latitude = null;
  let longitude = null;
  if (hasLat !== hasLng) {
    errors.coordinates = 'Both latitude and longitude are required when coordinates are provided.';
  } else if (hasLat && hasLng) {
    const latNum = Number(rawLat);
    const lngNum = Number(rawLng);
    if (!Number.isFinite(latNum) || latNum < -90 || latNum > 90 || !Number.isFinite(lngNum) || lngNum < -180 || lngNum > 180) {
      errors.coordinates = 'Location coordinates must be valid latitude (-90 to 90) and longitude (-180 to 180).';
    } else {
      latitude = latNum;
      longitude = lngNum;
    }
  }
  const googleMapsUrl = String(payload.googleMapsUrl || payload.mapsUrl || '').trim() || null;
  if (googleMapsUrl && !/^https?:\/\//i.test(googleMapsUrl)) {
    errors.googleMapsUrl = 'Google Maps link must start with http:// or https://.';
  }

  // Conditional Car fields (for Car and Both)
  let seaterType = null;
  let registrationNo = null;
  let vehicleModel = null;
  if (wantsCar) {
    const rawSeater = normalizeSeaterType(payload.seaterType || payload.seater_type || payload.vehicleCategory);
    if (svcNorm.isExplicit) {
      if (!ALLOWED_SEATER_TYPES.includes(rawSeater)) {
        errors.seaterType = 'Please select 5-seater or 5+ seater vehicle.';
      } else {
        seaterType = rawSeater;
      }
    } else if (rawSeater) {
      if (!ALLOWED_SEATER_TYPES.includes(rawSeater)) {
        errors.seaterType = 'Vehicle seater type must be 5_seater or 5_plus_seater.';
      } else {
        seaterType = rawSeater;
      }
    } else {
      seaterType = '5_seater';
    }
    registrationNo = String(payload.registrationNo || payload.registration_no || '').trim().toUpperCase() || null;
    vehicleModel = String(payload.vehicleModel || payload.vehicle || '').trim() || null;
  }

  // Conditional Solar fields (for Solar and Both)
  let panelCount = null;
  let kwLoad = null;
  if (wantsSolar) {
    const rawPanels = payload.panelCount ?? payload.panel_count;
    const rawKw = payload.kwLoad ?? payload.kw_load ?? payload.capacityKw ?? payload.solarCapacityKw;
    const hasPanels = rawPanels !== undefined && rawPanels !== null && String(rawPanels).trim() !== '';
    const hasKw = rawKw !== undefined && rawKw !== null && String(rawKw).trim() !== '';

    if (svcNorm.isExplicit || hasPanels) {
      const pNum = Number(rawPanels);
      if (!Number.isInteger(pNum) || pNum < 1) {
        errors.panelCount = 'Number of solar panels must be a whole number of at least 1.';
      } else {
        panelCount = pNum;
      }
    }
    if (svcNorm.isExplicit || hasKw) {
      const kwNum = Number(rawKw);
      if (!Number.isFinite(kwNum) || kwNum <= 0) {
        errors.kwLoad = 'Total installed solar capacity (kW) must be greater than 0.';
      } else {
        kwLoad = Math.round(kwNum * 100) / 100;
      }
    }
  }

  const valid = Object.keys(errors).length === 0;
  const firstError = valid ? null : Object.values(errors)[0];

  return {
    valid,
    error: firstError,
    errors,
    data: {
      name,
      phone,
      email: emailRaw || null,
      serviceChoice,
      interestedService: svcNorm.interestedService || 'Daily Car Cleaning',
      address: address || 'Varanasi',
      latitude,
      longitude,
      googleMapsUrl,
      seaterType,
      registrationNo,
      vehicleModel,
      panelCount,
      kwLoad,
      notes: String(payload.notes || payload.remark || 'Website Lead').trim() || 'Website Lead',
    }
  };
}

module.exports = {
  ALLOWED_SERVICE_CHOICES,
  ALLOWED_SEATER_TYPES,
  normalizeLeadServiceChoice,
  normalizeSeaterType,
  validatePublicLeadPayload
};
