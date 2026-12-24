/**
 * Truthful display helpers for the CWP Admin Customer Management workstation.
 * Enforces English-only labels, hides legacy phone-embedded/internal codes,
 * prevents fabricated "Default" locations, and normalizes service statuses.
 */

export function normalizeIndianPhoneDigits(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) return digits.slice(1);
  return digits;
}

export function isValidIndianPhone(raw) {
  return /^[6-9]\d{9}$/.test(normalizeIndianPhoneDigits(raw));
}

export function formatIndianPhone(raw) {
  const digits = normalizeIndianPhoneDigits(raw);
  if (digits.length === 10) {
    return `+91 ${digits.slice(0, 5)} ${digits.slice(5)}`;
  }
  const clean = String(raw || '').trim();
  return clean || '—';
}

export function getTelHref(raw) {
  const digits = normalizeIndianPhoneDigits(raw);
  if (digits.length === 10) return `tel:+91${digits}`;
  const clean = String(raw || '').replace(/[^\d+]/g, '');
  return clean ? `tel:${clean}` : '';
}

export function getWhatsAppHref(raw, message = '') {
  const digits = normalizeIndianPhoneDigits(raw);
  if (digits.length !== 10) return '';
  const base = `https://wa.me/91${digits}`;
  return message ? `${base}?text=${encodeURIComponent(message)}` : base;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const APPROVED_CODE_RE = /^CUST-\d{1,8}$/i;

/**
 * Defect A remediation:
 * Only show approved business customer codes (e.g. CUST-001).
 * Never expose legacy phone-embedded codes (CUST_AOM_9131138637_4857),
 * lead prefixes (LEAD_...), import tags, or raw UUIDs in customer-facing UI.
 */
export function formatDisplayCustomerCode(rawCode, fallbackPhone = '') {
  const code = String(rawCode || '').trim();
  if (!code) return '';
  if (UUID_RE.test(code)) return '';
  if (/^LEAD[_-]/i.test(code)) return '';
  if (/^CUST_[A-Z0-9]+_/i.test(code)) return '';
  if (/^IMP[_-]/i.test(code)) return '';
  const digits = normalizeIndianPhoneDigits(fallbackPhone);
  if (digits.length === 10 && code.includes(digits)) return '';
  if (/\d{10}/.test(code)) return '';
  if (APPROVED_CODE_RE.test(code)) return code.toUpperCase();
  return '';
}

/**
 * Defect B remediation:
 * Truthful fallback hierarchy for location heading:
 * Actual City name -> Approved BU name -> Actual locality -> Address -> "Location not specified".
 * Never prints generic "Default".
 */
export function formatTruthfulLocationHeading(customer = {}) {
  const city = String(customer.cityName || customer.city_name || '').trim();
  if (city && !/^default$/i.test(city)) return city;
  const bu = String(customer.businessUnitName || customer.business_unit_name || '').trim();
  if (bu && !/^default$/i.test(bu)) return bu;
  const primaryLoc = Array.isArray(customer.locations)
    ? customer.locations.find((l) => l.isPrimary || l.is_primary) || customer.locations[0]
    : null;
  const locality = String(customer.locality || primaryLoc?.locality || '').trim();
  if (locality && !/^default$/i.test(locality)) return locality;
  const address = String(customer.address || primaryLoc?.addressText || primaryLoc?.address_text || '').trim();
  if (address) {
    const firstPart = address.split(',')[0].trim();
    if (firstPart && firstPart.length <= 40) return firstPart;
    return address.slice(0, 40);
  }
  return 'Location not specified';
}

export function formatAreaSubtitle(customer = {}) {
  const primaryLoc = Array.isArray(customer.locations)
    ? customer.locations.find((l) => l.isPrimary || l.is_primary) || customer.locations[0]
    : null;
  const locality = String(customer.locality || primaryLoc?.locality || '').trim();
  const city = String(customer.cityName || customer.city_name || '').trim();
  const address = String(customer.address || primaryLoc?.addressText || primaryLoc?.address_text || '').trim();
  const parts = [];
  if (locality && locality.toLowerCase() !== city.toLowerCase()) parts.push(locality);
  if (city && !/^default$/i.test(city)) parts.push(city);
  if (parts.length > 0) return parts.join(', ');
  if (address) return address;
  const bu = String(customer.businessUnitName || customer.business_unit_name || '').trim();
  if (bu && !/^default$/i.test(bu)) return bu;
  return 'Location not specified';
}

/**
 * Strictly distinguishes operational service statuses without merging them.
 */
export function normalizeServiceOutcome(rawStatus) {
  const s = String(rawStatus || '').trim().toLowerCase();
  if (s === 'completed' || s === 'verified' || s === 'done') {
    return { key: 'completed', label: s === 'verified' ? 'Verified' : 'Completed', tone: 'success' };
  }
  if (s === 'car_not_available' || s === 'car_not_present' || s === 'customer_unavailable') {
    return { key: 'customer_unavailable', label: 'Customer Unavailable', tone: 'warning' };
  }
  if (s === 'missed' || s === 'company_missed' || s === 'failed') {
    return { key: 'company_missed', label: 'Company Missed', tone: 'danger' };
  }
  if (s === 'scheduled' || s === 'booked' || s === 'assigned' || s === 'enrolled' || s === 'in_progress') {
    return {
      key: 'scheduled',
      label: s === 'in_progress' ? 'In Progress' : s === 'assigned' ? 'Assigned' : 'Scheduled',
      tone: 'info',
    };
  }
  if (s === 'pending' || s === 'requested' || s === 'auto_generated') {
    return { key: 'pending', label: 'Pending', tone: 'warning' };
  }
  if (s === 'customer_skipped' || s === 'skipped') {
    return { key: 'skipped', label: 'Customer Skipped', tone: 'neutral' };
  }
  if (s === 'cancelled' || s === 'declined') {
    return { key: 'cancelled', label: s === 'declined' ? 'Declined' : 'Cancelled', tone: 'neutral' };
  }
  return {
    key: s || 'unknown',
    label: s ? s.replace(/_/g, ' ').replace(/\b\w/g, (m) => m.toUpperCase()) : 'Pending',
    tone: 'neutral',
  };
}

const ACTIVITY_LABELS = {
  CUSTOMER_CREATED: 'Customer Created',
  CUSTOMER_UPDATED: 'Customer Profile Updated',
  CUSTOMER_ACTIVATED: 'Customer Activated',
  CUSTOMER_DEACTIVATED: 'Customer Deactivated',
  CUSTOMER_ARCHIVED: 'Customer Archived',
  LOCATION_ADDED: 'Service Location Added',
  LOCATION_UPDATED: 'Service Location Updated',
  LOCATION_DELETED: 'Service Location Removed',
  VEHICLE_ADDED: 'Vehicle Registered',
  VEHICLE_UPDATED: 'Vehicle Updated',
  VEHICLE_DELETED: 'Vehicle Removed',
  SOLAR_ADDED: 'Solar Installation Added',
  SOLAR_UPDATED: 'Solar Installation Updated',
  SOLAR_DELETED: 'Solar Installation Removed',
  BOOKING_CREATED: 'Booking Created',
  BOOKING_CANCELLED: 'Booking Cancelled',
  BOOKING_UPDATED: 'Booking Updated',
  SUBSCRIPTION_ACTIVATED: 'Subscription Activated',
  PAYMENT_RECORDED: 'Payment Recorded',
  SERVICE_COMPLETED: 'Service Completed',
  SERVICE_RESCHEDULED: 'Service Rescheduled',
  LEAD_CONVERTED: 'Converted from Lead',
  CUSTOMER_GSTIN_SAVED: 'GST Registration Saved',
  CUSTOMER_GSTIN_LIST_ACCESSED: 'GST Records Viewed',
};

export function formatActivityLabel(rawAction) {
  const key = String(rawAction || '').trim().toUpperCase();
  if (ACTIVITY_LABELS[key]) return ACTIVITY_LABELS[key];
  const cleaned = String(rawAction || '').trim();
  if (!cleaned) return 'Account Activity';
  return cleaned
    .toLowerCase()
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (m) => m.toUpperCase());
}

export function getCustomerStatusMeta(customer = {}) {
  const raw = String(customer.status || '').trim().toLowerCase();
  const isActive = customer.isActive !== false && customer.is_active !== false && raw !== 'inactive' && raw !== 'suspended';
  if (raw === 'suspended') {
    return { key: 'suspended', label: 'Suspended', tone: 'warning' };
  }
  if (!isActive) {
    return { key: 'inactive', label: 'Inactive', tone: 'danger' };
  }
  return { key: 'active', label: 'Active', tone: 'success' };
}
