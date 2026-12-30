'use strict';

const { normalizeIndianMobile, isValidIndianMobile } = require('./phoneUtils');
const { getCityById } = require('../services/indianCityDirectoryService');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ALLOWED_SERVICE_CHOICES = Object.freeze(['car', 'solar', 'both']);
const ALLOWED_SEATER_TYPES = Object.freeze(['5_seater', '5_plus_seater', 'not_sure']);
const ALLOWED_LEAD_SOURCES = Object.freeze(['website', 'facebook', 'instagram', 'google', 'justdial', 'reference', 'other']);
const ALLOWED_LOCATION_SOURCES = Object.freeze(['manual_pin', 'current_location', 'maps_url', 'search_select']);
const MAX_FIELD_LEN = Object.freeze({
  name: 120,
  email: 254,
  registrationNo: 32,
  locality: 160,
  address: 500,
  notes: 1000,
  otherSourceName: 120,
  googleMapsUrl: 500,
  idempotencyKey: 128,
  campaignValue: 120,
});

function sanitizeText(val, maxLen) {
  if (val === undefined || val === null) return '';
  // Strip control characters except newline/tab for notes
  return String(val)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim()
    .slice(0, maxLen);
}

function normalizeLeadServiceChoice(rawChoice, rawInterestedService = '') {
  const explicit = String(rawChoice || '').trim().toLowerCase();
  const fallback = String(rawInterestedService || '').trim().toLowerCase();
  const probe = explicit || fallback;

  if (!probe) {
    return { valid: false, choice: null, error: 'Please select a service category (Car Care, Solar Care, or Both).' };
  }
  if (probe.includes('boat')) {
    return { valid: false, choice: null, error: 'Boat Care is not a supported service category.' };
  }
  if (explicit) {
    if (explicit === 'car' || explicit === 'car_care') {
      return { valid: true, choice: 'car', interestedService: 'Car Care', isExplicit: true };
    }
    if (explicit === 'solar' || explicit === 'solar_care') {
      return { valid: true, choice: 'solar', interestedService: 'Solar Care', isExplicit: true };
    }
    if (explicit === 'both' || explicit === 'car_and_solar' || explicit === 'car_solar') {
      return { valid: true, choice: 'both', interestedService: 'Car and Solar', isExplicit: true };
    }
    return { valid: false, choice: null, error: 'Service category must be Car Care, Solar Care, or Both.' };
  }

  const hasSolar = /solar/.test(fallback);
  const hasCar = /\bcar\b|dcc|daily|wash|detail/.test(fallback);
  if (hasSolar && hasCar) {
    return { valid: true, choice: 'both', interestedService: 'Car and Solar', isExplicit: false };
  }
  if (hasSolar) {
    return { valid: true, choice: 'solar', interestedService: 'Solar Care', isExplicit: false };
  }
  if (hasCar) {
    return { valid: true, choice: 'car', interestedService: 'Car Care', isExplicit: false };
  }
  return { valid: false, choice: null, error: 'Service category must be Car Care, Solar Care, or Both.' };
}

function normalizeSeaterType(raw) {
  const s = String(raw || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (!s) return '';
  if (s === '5_seater' || s === '5seater' || s === 'five_seater' || s === '5') return '5_seater';
  if (s === '5_plus_seater' || s === '5plus_seater' || s === 'five_plus_seater' || s === '5+' || s === '5plus') return '5_plus_seater';
  if (s === 'not_sure' || s === 'notsure' || s === 'unsure' || s === 'unknown') return 'not_sure';
  return s;
}

function sanitizeCampaignAttribution(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const allowedKeys = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'ref', 'preselectedService', 'sourcePage'];
  const out = {};
  for (const k of allowedKeys) {
    if (raw[k] !== undefined && raw[k] !== null && String(raw[k]).trim() !== '') {
      out[k] = sanitizeText(raw[k], MAX_FIELD_LEN.campaignValue);
    }
  }
  return Object.keys(out).length > 0 ? out : null;
}

/**
 * Validates and normalizes an untrusted public service enquiry payload.
 *
 * Mandatory customer-facing fields (strictly ONLY these 3):
 *   1. Service category (serviceChoice: car | solar | both)
 *   2. Full name (name)
 *   3. Indian mobile number (phone)
 *
 * All other fields are optional. Empty optional numeric fields are converted to null (never 0).
 * Irrelevant conditional fields are excluded from normalized output.
 */
function validatePublicLeadPayload(payload = {}, { strictLegacyService = false } = {}) {
  const errors = {};
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { valid: false, error: 'Invalid request payload.', errors: { payload: 'Invalid JSON object.' }, data: null };
  }

  // Honeypot check (if bots populate hidden website/company_url fields)
  const honeypot = sanitizeText(payload.website || payload.company_url || payload.hp || '', 200);
  if (honeypot) {
    return { valid: false, botDetected: true, error: 'Unable to process enquiry.', errors: { form: 'Rejected.' }, data: null };
  }

  // 1. Service category (Mandatory)
  const rawChoice = payload.serviceChoice ?? payload.serviceCategoryChoice ?? payload.categoryChoice ?? '';
  const rawSvc = payload.interestedService ?? payload.service ?? payload.serviceCategory ?? '';
  let svcNorm = normalizeLeadServiceChoice(rawChoice, rawSvc);
  if (!svcNorm.valid && !strictLegacyService && !rawChoice && !rawSvc) {
    svcNorm = { valid: false, choice: null, error: 'Please select a service category (Car Care, Solar Care, or Both).' };
  }
  if (!svcNorm.valid) {
    errors.serviceChoice = svcNorm.error;
  }
  const serviceChoice = svcNorm.choice || null;
  const wantsCar = serviceChoice === 'car' || serviceChoice === 'both';
  const wantsSolar = serviceChoice === 'solar' || serviceChoice === 'both';

  // 2. Full name (Mandatory)
  const name = sanitizeText(payload.name ?? payload.customerName ?? '', MAX_FIELD_LEN.name);
  if (!name || name.length < 2) {
    errors.name = 'Please enter your full name (at least 2 characters).';
  }

  // 3. Mobile number (Mandatory)
  const rawPhone = String(payload.phone ?? payload.customerNumber ?? payload.mobile ?? '').trim();
  if (!rawPhone || !isValidIndianMobile(rawPhone)) {
    errors.phone = 'Please enter a valid 10-digit Indian mobile number (starting with 6, 7, 8, or 9).';
  }
  const phone = rawPhone && isValidIndianMobile(rawPhone) ? normalizeIndianMobile(rawPhone) : '';

  // Optional Email
  const emailRaw = sanitizeText(payload.email ?? '', MAX_FIELD_LEN.email).toLowerCase();
  if (emailRaw && !EMAIL_RE.test(emailRaw)) {
    errors.email = 'Please enter a valid email address.';
  }

  // Optional City (must match canonical Indian city directory if provided)
  const rawCityId = sanitizeText(payload.cityId ?? payload.city_id ?? '', 80);
  let city = null;
  let cityConfirmedByUser = Boolean(payload.cityConfirmedByUser);
  if (rawCityId) {
    city = getCityById(rawCityId);
    if (!city) {
      errors.cityId = 'Please select a valid city from the suggestions or clear the city field.';
    }
  } else {
    cityConfirmedByUser = false;
  }

  // Optional Locality (kept separate from address & city)
  const locality = sanitizeText(payload.locality ?? payload.localityName ?? '', MAX_FIELD_LEN.locality) || null;
  const localityId = sanitizeText(payload.localityId ?? payload.locality_id ?? '', 120) || null;

  // Optional House / Building / Street Address
  const addressLine = sanitizeText(payload.addressLine ?? payload.address ?? payload.streetAddress ?? '', MAX_FIELD_LEN.address) || null;

  // Optional Coordinates & Location Provenance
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
      latitude = Number(latNum.toFixed(7));
      longitude = Number(lngNum.toFixed(7));
    }
  }

  let locationAccuracyM = null;
  const rawAcc = payload.locationAccuracyM ?? payload.accuracy;
  if (rawAcc !== undefined && rawAcc !== null && String(rawAcc).trim() !== '') {
    const accNum = Number(rawAcc);
    if (Number.isFinite(accNum) && accNum >= 0 && accNum <= 100000) {
      locationAccuracyM = Number(accNum.toFixed(2));
    }
  }

  let locationSource = null;
  const rawSource = sanitizeText(payload.locationSource ?? '', 30).toLowerCase();
  if (rawSource && ALLOWED_LOCATION_SOURCES.has(rawSource)) {
    locationSource = rawSource;
  } else if (latitude !== null && longitude !== null) {
    locationSource = 'manual_pin';
  }

  const googleMapsUrl = sanitizeText(payload.googleMapsUrl ?? payload.mapsUrl ?? '', MAX_FIELD_LEN.googleMapsUrl) || null;
  if (googleMapsUrl && !/^https?:\/\//i.test(googleMapsUrl)) {
    errors.googleMapsUrl = 'Google Maps link must start with http:// or https://.';
  }

  // Conditional Car fields (OPTIONAL — only kept when Car or Both)
  let seaterType = null;
  let registrationNo = null;
  if (wantsCar) {
    const rawSeater = normalizeSeaterType(payload.seaterType ?? payload.seater_type ?? payload.vehicleCategory);
    if (rawSeater) {
      if (!ALLOWED_SEATER_TYPES.includes(rawSeater)) {
        errors.seaterType = 'Vehicle seating category must be 5-seater, 5+ seater, or not sure.';
      } else {
        seaterType = rawSeater;
      }
    }
    const regRaw = sanitizeText(payload.registrationNo ?? payload.registration_no ?? '', MAX_FIELD_LEN.registrationNo);
    registrationNo = regRaw ? regRaw.toUpperCase() : null;
  }

  // Conditional Solar fields (OPTIONAL — only kept when Solar or Both)
  let panelCount = null;
  let kwLoad = null;
  if (wantsSolar) {
    const rawPanels = payload.panelCount ?? payload.panel_count;
    const hasPanels = rawPanels !== undefined && rawPanels !== null && String(rawPanels).trim() !== '';
    if (hasPanels) {
      const pNum = Number(rawPanels);
      if (!Number.isInteger(pNum) || pNum < 1 || pNum > 100000) {
        errors.panelCount = 'Number of solar panels must be a whole number of at least 1.';
      } else {
        panelCount = pNum;
      }
    }

    const rawKw = payload.kwLoad ?? payload.kw_load ?? payload.capacityKw ?? payload.solarCapacityKw;
    const hasKw = rawKw !== undefined && rawKw !== null && String(rawKw).trim() !== '';
    if (hasKw) {
      const kwNum = Number(rawKw);
      if (!Number.isFinite(kwNum) || kwNum <= 0 || kwNum > 100000) {
        errors.kwLoad = 'Total installed solar capacity (kW) must be greater than 0.';
      } else {
        kwLoad = Math.round(kwNum * 100) / 100;
      }
    }
  }

  // Optional customer-reported lead source (distinct from actual submission channel & campaign UTM)
  const rawLeadSource = sanitizeText(payload.leadSource ?? payload.lead_source ?? '', 40).toLowerCase();
  let leadSource = null;
  let otherSourceName = null;
  if (rawLeadSource) {
    if (!ALLOWED_LEAD_SOURCES.includes(rawLeadSource)) {
      errors.leadSource = 'Please select a valid source option.';
    } else {
      leadSource = rawLeadSource;
      if (leadSource === 'other') {
        otherSourceName = sanitizeText(payload.otherSourceName ?? payload.other_source_name ?? '', MAX_FIELD_LEN.otherSourceName) || null;
      }
    }
  }

  // Optional notes / additional requirements
  const notes = sanitizeText(payload.notes ?? payload.remark ?? payload.requirements ?? '', MAX_FIELD_LEN.notes) || null;

  // Optional idempotency key
  const idempotencyKey = sanitizeText(payload.idempotencyKey ?? '', MAX_FIELD_LEN.idempotencyKey) || null;
  if (idempotencyKey && !/^[a-zA-Z0-9._:-]{8,128}$/.test(idempotencyKey)) {
    errors.idempotencyKey = 'Invalid idempotency key format.';
  }

  const campaignAttribution = sanitizeCampaignAttribution(payload.campaignAttribution || payload.utm || null);

  const valid = Object.keys(errors).length === 0;
  const firstError = valid ? null : Object.values(errors)[0];

  return {
    valid,
    botDetected: false,
    error: firstError,
    errors,
    data: {
      name,
      phone,
      email: emailRaw || null,
      serviceChoice,
      interestedService: svcNorm.interestedService || null,
      cityId: city ? city.cityId : null,
      cityName: city ? city.name : null,
      stateName: city ? city.state : null,
      cityConfirmedByUser: Boolean(city && cityConfirmedByUser),
      locality,
      localityId,
      addressLine,
      latitude,
      longitude,
      locationAccuracyM,
      locationSource,
      googleMapsUrl,
      seaterType: wantsCar ? seaterType : null,
      registrationNo: wantsCar ? registrationNo : null,
      panelCount: wantsSolar ? panelCount : null,
      kwLoad: wantsSolar ? kwLoad : null,
      notes,
      leadSource,
      otherSourceName,
      idempotencyKey,
      campaignAttribution,
    },
  };
}

module.exports = {
  ALLOWED_SERVICE_CHOICES,
  ALLOWED_SEATER_TYPES,
  ALLOWED_LEAD_SOURCES,
  normalizeLeadServiceChoice,
  normalizeSeaterType,
  validatePublicLeadPayload,
  sanitizeText,
  sanitizeCampaignAttribution,
};
