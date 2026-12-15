/**
 * Shared URL drill-down serialization & parsing utilities for Command Centre ->
 * Operational Modules (Bookings & Calendar, Operations & DCC, Contracts & Entitlements).
 */

export const DRILL_DOWN_KEYS = [
  'tab',
  'date',
  'startDate',
  'endDate',
  'status',
  'paymentStatus',
  'category',
  'assigned',
  'search',
  'routeId',
  'staffId',
  'businessUnitId',
  'cityId',
  'zoneId',
  'filter',
  'bookingId',
  'customerId',
];

export function normalizeBasePath(path = '/') {
  const raw = String(path || '/').trim();
  if (!raw.startsWith('/')) return `/${raw}`;
  return raw;
}

export function buildDrillDownHref(path, params = {}) {
  const cleanPath = normalizeBasePath(path);
  const search = new URLSearchParams();
  for (const key of DRILL_DOWN_KEYS) {
    const val = params[key];
    if (val === undefined || val === null) continue;
    const str = String(val).trim();
    if (!str || str === 'all') continue;
    search.set(key, str);
  }
  const qs = search.toString();
  return qs ? `${cleanPath}?${qs}` : cleanPath;
}

export function parseDrillDownSearch(searchInput) {
  const raw =
    typeof searchInput === 'string'
      ? searchInput
      : typeof window !== 'undefined' && window.location
        ? window.location.search
        : '';
  const search = new URLSearchParams(raw.startsWith('?') ? raw.slice(1) : raw);
  const parsed = {};
  for (const key of DRILL_DOWN_KEYS) {
    const val = search.get(key);
    if (val !== null && val.trim() !== '') {
      parsed[key] = val.trim();
    }
  }
  return parsed;
}

export function matchesOrgScopeParams(record = {}, { businessUnitId = '', cityId = '', zoneId = '' } = {}) {
  if (!record || typeof record !== 'object') return true;
  if (businessUnitId) {
    const recBu = record.business_unit_id || record.businessUnitId || record.bu_id || null;
    if (recBu && String(recBu) !== String(businessUnitId)) return false;
  }
  if (cityId) {
    const recCity = record.city_id || record.cityId || null;
    if (recCity && String(recCity) !== String(cityId)) return false;
  }
  if (zoneId) {
    const recZone = record.zone_id || record.zoneId || null;
    if (recZone && String(recZone) !== String(zoneId)) return false;
  }
  return true;
}

export function updateCurrentQueryParams(nextParams = {}) {
  if (typeof window === 'undefined' || !window.history || !window.location) return;
  const search = new URLSearchParams(window.location.search || '');
  for (const [key, val] of Object.entries(nextParams)) {
    if (val === undefined || val === null || String(val).trim() === '' || String(val).trim() === 'all') {
      search.delete(key);
    } else {
      search.set(key, String(val).trim());
    }
  }
  const qs = search.toString();
  const nextUrl = `${window.location.pathname}${qs ? `?${qs}` : ''}`;
  window.history.replaceState(null, '', nextUrl);
}
