'use strict';

/**
 * Customer Address Foundation V1 — Canonical Domain & Validation Service
 *
 * Enforces the 4 mandatory V1 fields on all structured address writes:
 *  1. Address Identity / Label (Home, Office, Shop, Factory, Other / custom)
 *  2. Address Type (house, flat_apartment, commercial, other)
 *  3. House / Flat / Unit Details
 *  4. Locality / Area (user-entered; never auto-creates City/Zone masters)
 *
 * PIN code is explicitly NOT required and never blocks saving.
 */

const ADDRESS_IDENTITIES = Object.freeze([
  { value: 'Home', label: 'Home' },
  { value: 'Office', label: 'Office' },
  { value: 'Shop', label: 'Shop' },
  { value: 'Factory', label: 'Factory' },
  { value: 'Other', label: 'Other' },
]);

const ADDRESS_TYPES = Object.freeze([
  {
    value: 'house',
    label: 'House',
    unitLabel: 'House / Plot Number',
    unitPlaceholder: 'e.g. House No. 24, Plot 18',
    helperText: 'Enter house number, plot number, or independent bungalow details.',
  },
  {
    value: 'flat_apartment',
    label: 'Flat / Apartment',
    unitLabel: 'Flat / Unit Number & Tower / Block',
    unitPlaceholder: 'e.g. Flat 302, Tower B',
    helperText: 'Include flat/unit number and tower or block if applicable.',
  },
  {
    value: 'commercial',
    label: 'Commercial',
    unitLabel: 'Shop / Unit / Office Number',
    unitPlaceholder: 'e.g. Shop No. 8, Ground Floor',
    helperText: 'Include shop, office, bay, or floor number inside the building or complex.',
  },
  {
    value: 'other',
    label: 'Other',
    unitLabel: 'Address / Unit Details',
    unitPlaceholder: 'e.g. Gate 2, Farmhouse No. 4, Shed B',
    helperText: 'Enter the specific unit, plot, or site identifier.',
  },
]);

const VALID_ADDRESS_TYPE_SET = new Set(ADDRESS_TYPES.map((t) => t.value));
const VALID_LOCATION_SOURCES = new Set(['manual_pin', 'maps_url', 'current_location', 'imported']);

const SHORTENED_MAPS_HOSTS = new Set([
  'maps.app.goo.gl',
  'goo.gl',
  'g.co',
  'share.google',
]);

function isValidCoordinatePair(lat, lng) {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

function parseGoogleMapsUrl(rawUrl) {
  const s = String(rawUrl || '').trim();
  if (!s) {
    return { empty: true, validUrl: true, isShortened: false, latitude: null, longitude: null };
  }
  let parsed;
  try {
    parsed = new URL(s);
  } catch {
    return { empty: false, validUrl: false, isShortened: false, latitude: null, longitude: null, error: 'Invalid Google Maps URL format.' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { empty: false, validUrl: false, isShortened: false, latitude: null, longitude: null, error: 'Google Maps URL must use http:// or https://.' };
  }

  const host = parsed.hostname.toLowerCase();
  if (SHORTENED_MAPS_HOSTS.has(host)) {
    return { empty: false, validUrl: true, isShortened: true, latitude: null, longitude: null };
  }

  const patterns = [
    /@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/,
    /[?&](?:q|ll|query|destination|center)=(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/,
    /!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/,
    /\/search\/(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/,
  ];
  for (const re of patterns) {
    const m = s.match(re);
    if (m) {
      const lat = Number(m[1]);
      const lng = Number(m[2]);
      if (isValidCoordinatePair(lat, lng)) {
        return { empty: false, validUrl: true, isShortened: false, latitude: Number(lat.toFixed(7)), longitude: Number(lng.toFixed(7)) };
      }
    }
  }
  return { empty: false, validUrl: true, isShortened: false, latitude: null, longitude: null };
}

function buildCanonicalMapsUrl(lat, lng) {
  const nLat = Number(lat);
  const nLng = Number(lng);
  if (!isValidCoordinatePair(nLat, nLng)) return null;
  return `https://www.google.com/maps/search/?api=1&query=${nLat.toFixed(7)},${nLng.toFixed(7)}`;
}

const ADDRESS_TYPE_ALIASES = Object.freeze({
  house: 'house',
  'flat / apartment': 'flat_apartment',
  flat_apartment: 'flat_apartment',
  flat: 'flat_apartment',
  apartment: 'flat_apartment',
  commercial: 'commercial',
  shop: 'commercial',
  office: 'commercial',
  factory: 'commercial',
  other: 'other',
});

function normalizeAddressType(rawType) {
  if (rawType === undefined || rawType === null) return '';
  const key = String(rawType).trim().toLowerCase();
  if (!key) return '';
  if (VALID_ADDRESS_TYPE_SET.has(key)) return key;
  return ADDRESS_TYPE_ALIASES[key] || '';
}

function getAddressTypeLabel(typeValue) {
  const norm = normalizeAddressType(typeValue);
  const found = ADDRESS_TYPES.find((t) => t.value === norm);
  if (found) return found.label;
  if (!typeValue) return 'Other';
  const raw = String(typeValue).trim().toLowerCase();
  if (raw === 'primary' || raw === 'secondary') return 'Legacy';
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

function cleanOptionalText(val, maxLen = 255) {
  if (val === undefined || val === null) return null;
  const s = String(val).trim();
  if (!s) return null;
  return maxLen ? s.slice(0, maxLen) : s;
}

/**
 * Composes a clean, human-readable one-line address_text from structured V1 fields.
 */
function composeAddressText({
  houseUnitDetails,
  buildingSociety,
  streetRoad,
  locality,
  landmark,
  fallbackAddressText,
} = {}) {
  const parts = [
    cleanOptionalText(houseUnitDetails, 255),
    cleanOptionalText(buildingSociety, 160),
    cleanOptionalText(streetRoad, 160),
    cleanOptionalText(locality, 160),
  ].filter(Boolean);

  const lm = cleanOptionalText(landmark, 160);
  if (lm) {
    parts.push(`Near ${lm.replace(/^near\s+/i, '')}`);
  }

  if (parts.length > 0) {
    return parts.join(', ');
  }
  return cleanOptionalText(fallbackAddressText, 1000) || '';
}

/**
 * Validates and normalizes an incoming V1 address payload.
 * Returns { valid: true, data } or { valid: false, errors, message }.
 */
function validateStructuredAddress(input = {}, { allowLegacyFallback = false } = {}) {
  const errors = {};

  const rawLabel = input.label ?? input.addressIdentity ?? input.locationName ?? '';
  const label = String(rawLabel || '').trim();
  if (!label) {
    errors.label = 'Address identity / label is required (e.g. Home, Office, Shop, Factory).';
  }

  const rawType = input.addressType ?? input.address_type ?? '';
  const normalizedType = normalizeAddressType(rawType);
  if (!normalizedType) {
    if (allowLegacyFallback && String(input.addressText || input.address_text || input.address || '').trim()) {
      // Controlled legacy compatibility fallback when legacy one-line text is passed by old callers
    } else {
      errors.addressType = 'Address type is required (House, Flat / Apartment, Commercial, or Other).';
    }
  }

  const rawUnit = input.houseUnitDetails ?? input.house_unit_details ?? '';
  const houseUnitDetails = String(rawUnit || '').trim();
  if (!houseUnitDetails && !(allowLegacyFallback && String(input.addressText || input.address_text || input.address || '').trim())) {
    errors.houseUnitDetails = 'House / Flat / Unit details are required.';
  }

  const rawLocality = input.locality ?? '';
  const locality = String(rawLocality || '').trim();
  if (!locality && !(allowLegacyFallback && String(input.addressText || input.address_text || input.address || '').trim())) {
    errors.locality = 'Locality / Area is required.';
  }

  const onsiteContactMobile = cleanOptionalText(input.onsiteContactMobile ?? input.onsite_contact_mobile, 20);
  if (onsiteContactMobile) {
    const digits = onsiteContactMobile.replace(/\D/g, '');
    if (digits.length < 10 || digits.length > 13) {
      errors.onsiteContactMobile = 'On-site contact mobile must be a valid phone number.';
    }
  }

  if (Object.keys(errors).length > 0) {
    const firstMsg = Object.values(errors)[0];
    return { valid: false, errors, message: firstMsg };
  }

  const buildingSociety = cleanOptionalText(input.buildingSociety ?? input.building_society, 160);
  const streetRoad = cleanOptionalText(input.streetRoad ?? input.street_road, 160);
  const landmark = cleanOptionalText(input.landmark, 160);
  const gateEntryInstructions = cleanOptionalText(input.gateEntryInstructions ?? input.gate_entry_instructions, 1000);
  const parkingDetails = cleanOptionalText(input.parkingDetails ?? input.parking_details, 255);
  const addressNotes = cleanOptionalText(input.addressNotes ?? input.address_notes, 1000);
  const onsiteContactName = cleanOptionalText(input.onsiteContactName ?? input.onsite_contact_name, 120);
  const googleMapsUrl = cleanOptionalText(input.googleMapsUrl ?? input.google_maps_url, 1000);
  const parsedUrl = parseGoogleMapsUrl(googleMapsUrl);
  if (!parsedUrl.validUrl) {
    errors.googleMapsUrl = parsedUrl.error || 'Invalid Google Maps URL.';
  }

  const hasRawLat = input.latitude !== undefined && input.latitude !== null && String(input.latitude).trim() !== '';
  const hasRawLng = input.longitude !== undefined && input.longitude !== null && String(input.longitude).trim() !== '';
  let latitude = null;
  let longitude = null;

  if (hasRawLat !== hasRawLng) {
    errors.coordinates = 'Both latitude and longitude must be supplied together.';
  } else if (hasRawLat && hasRawLng) {
    const nLat = Number(input.latitude);
    const nLng = Number(input.longitude);
    if (!Number.isFinite(nLat) || nLat < -90 || nLat > 90) {
      errors.latitude = 'Latitude must be between -90 and +90.';
    } else if (!Number.isFinite(nLng) || nLng < -180 || nLng > 180) {
      errors.longitude = 'Longitude must be between -180 and +180.';
    } else {
      latitude = Number(nLat.toFixed(7));
      longitude = Number(nLng.toFixed(7));
    }
  } else if (parsedUrl.latitude !== null && parsedUrl.longitude !== null) {
    latitude = parsedUrl.latitude;
    longitude = parsedUrl.longitude;
  }

  const rawSource = cleanOptionalText(input.locationSource ?? input.location_source, 30);
  let locationSource = null;
  if (rawSource) {
    if (!VALID_LOCATION_SOURCES.has(rawSource)) {
      errors.locationSource = 'Invalid location source.';
    } else {
      locationSource = rawSource;
    }
  } else if (latitude !== null && longitude !== null) {
    locationSource = (parsedUrl.latitude !== null && !hasRawLat) ? 'maps_url' : 'manual_pin';
  }

  if (Object.keys(errors).length > 0) {
    const firstMsg = Object.values(errors)[0];
    return { valid: false, errors, message: firstMsg };
  }

  const resolvedMapsUrl = googleMapsUrl || (latitude !== null && longitude !== null ? buildCanonicalMapsUrl(latitude, longitude) : null);
  const rawVerifiedAt = input.locationVerifiedAt ?? input.location_verified_at;
  const locationVerifiedAt = latitude !== null && longitude !== null
    ? (rawVerifiedAt || new Date().toISOString())
    : null;

  const isLegacyOnly = Boolean(
    allowLegacyFallback && (!houseUnitDetails || !locality || !normalizedType)
  );

  const fallbackText = cleanOptionalText(input.addressText ?? input.address_text ?? input.address, 1000);
  const addressText = isLegacyOnly
    ? fallbackText
    : composeAddressText({
        houseUnitDetails,
        buildingSociety,
        streetRoad,
        locality,
        landmark,
        fallbackAddressText: fallbackText,
      });

  if (!addressText) {
    return {
      valid: false,
      errors: { houseUnitDetails: 'Address details cannot be empty.' },
      message: 'Address details cannot be empty.',
    };
  }

  return {
    valid: true,
    data: {
      label: label.slice(0, 60),
      locationName: label.slice(0, 120),
      addressType: isLegacyOnly ? (String(rawType || 'primary').trim().toLowerCase() || 'primary') : normalizedType,
      houseUnitDetails: houseUnitDetails ? houseUnitDetails.slice(0, 255) : null,
      locality: locality ? locality.slice(0, 160) : null,
      buildingSociety,
      streetRoad,
      landmark,
      gateEntryInstructions,
      parkingDetails,
      addressNotes,
      onsiteContactName,
      onsiteContactMobile,
      googleMapsUrl: resolvedMapsUrl,
      latitude,
      longitude,
      locationSource,
      locationVerifiedAt,
      addressText,
      legacyAddressText: isLegacyOnly ? fallbackText : null,
      needsAddressReview: isLegacyOnly,
      cityId: input.cityId ?? input.city_id ?? null,
      zoneId: input.zoneId ?? input.zone_id ?? null,
      isPrimary: input.isPrimary !== undefined ? Boolean(input.isPrimary) : Boolean(input.is_primary),
      isActive: input.isActive !== undefined ? Boolean(input.isActive) : (input.is_active !== undefined ? Boolean(input.is_active) : true),
    },
  };
}

/**
 * Builds an immutable JSONB snapshot from a service_locations row for bookings/jobs.
 */
function buildAddressSnapshot(loc) {
  if (!loc) return null;
  return {
    locationId: loc.id || loc.locationId || null,
    label: loc.label || loc.location_name || 'Home',
    addressType: loc.address_type || loc.addressType || 'other',
    addressTypeLabel: getAddressTypeLabel(loc.address_type || loc.addressType),
    houseUnitDetails: loc.house_unit_details || loc.houseUnitDetails || null,
    buildingSociety: loc.building_society || loc.buildingSociety || null,
    streetRoad: loc.street_road || loc.streetRoad || null,
    locality: loc.locality || null,
    landmark: loc.landmark || null,
    gateEntryInstructions: loc.gate_entry_instructions || loc.gateEntryInstructions || null,
    parkingDetails: loc.parking_details || loc.parkingDetails || null,
    addressNotes: loc.address_notes || loc.addressNotes || null,
    onsiteContactName: loc.onsite_contact_name || loc.onsiteContactName || null,
    onsiteContactMobile: loc.onsite_contact_mobile || loc.onsiteContactMobile || null,
    addressText: loc.address_text || loc.addressText || '',
    addressTextHi: loc.address_text_hi || loc.addressTextHi || null,
    googleMapsUrl: loc.google_maps_url || loc.googleMapsUrl || null,
    latitude: loc.latitude != null ? Number(loc.latitude) : null,
    longitude: loc.longitude != null ? Number(loc.longitude) : null,
    locationSource: loc.location_source || loc.locationSource || null,
    locationVerifiedAt: loc.location_verified_at || loc.locationVerifiedAt || null,
    legacyAddressText: loc.legacy_address_text || loc.legacyAddressText || null,
    needsAddressReview: Boolean(loc.needs_address_review || loc.needsAddressReview),
    capturedAt: new Date().toISOString(),
  };
}

/**
 * Normalizes a service_locations DB row for API responses (preserving snake_case DB fields
 * and adding structured camelCase convenience fields).
 */
function formatLocationRecord(loc) {
  if (!loc) return null;
  const needsReview = Boolean(
    loc.needs_address_review || (!loc.house_unit_details && !loc.locality && loc.address_text)
  );
  return {
    ...loc,
    addressTypeLabel: getAddressTypeLabel(loc.address_type),
    houseUnitDetails: loc.house_unit_details || null,
    buildingSociety: loc.building_society || null,
    streetRoad: loc.street_road || null,
    locality: loc.locality || null,
    landmark: loc.landmark || null,
    gateEntryInstructions: loc.gate_entry_instructions || null,
    parkingDetails: loc.parking_details || null,
    addressNotes: loc.address_notes || null,
    onsiteContactName: loc.onsite_contact_name || null,
    onsiteContactMobile: loc.onsite_contact_mobile || null,
    legacyAddressText: loc.legacy_address_text || null,
    locationSource: loc.location_source || null,
    locationVerifiedAt: loc.location_verified_at || null,
    needsAddressReview: needsReview,
    isLegacyAddress: needsReview,
  };
}

module.exports = {
  ADDRESS_IDENTITIES,
  ADDRESS_TYPES,
  VALID_ADDRESS_TYPE_SET,
  VALID_LOCATION_SOURCES,
  isValidCoordinatePair,
  parseGoogleMapsUrl,
  buildCanonicalMapsUrl,
  normalizeAddressType,
  getAddressTypeLabel,
  composeAddressText,
  validateStructuredAddress,
  buildAddressSnapshot,
  formatLocationRecord,
};
