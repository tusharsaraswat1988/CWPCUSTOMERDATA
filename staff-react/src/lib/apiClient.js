/**
 * CWP React Staff PWA API Client
 * Security invariants:
 * - Uses HttpOnly cwp_stf_sess cookie + X-CSRF-Token (cwp_stf_csrf).
 * - Never stores access tokens or PINs in localStorage or sessionStorage.
 * - Supports optional in-memory Bearer token (never persisted).
 */

/**
 * @typedef {Object} StaffApiErrorOptions
 * @property {number} [status]
 * @property {string | null} [code]
 * @property {any} [data]
 * @property {boolean} [unauthorized]
 * @property {boolean} [inactive]
 * @property {boolean} [forbidden]
 * @property {boolean} [isNetworkError]
 */

export class StaffApiError extends Error {
  /**
   * @param {string} message
   * @param {StaffApiErrorOptions} [opts]
   */
  constructor(message, { status = 0, code = null, data = null, unauthorized = false, inactive = false, forbidden = false, isNetworkError = false } = {}) {
    super(message);
    this.name = 'StaffApiError';
    this.status = status;
    this.code = code;
    this.data = data;
    this.unauthorized = unauthorized;
    this.inactive = inactive;
    this.forbidden = forbidden;
    this.isNetworkError = isNetworkError;
  }
}

let memoryCsrfToken = '';
let memoryBearerToken = '';
/** @type {((info: { inactive: boolean, reason: string }) => void) | null} */
let authRevokedHandler = null;

export function setStaffCsrfToken(token) {
  memoryCsrfToken = token || '';
}

export function setMemoryBearerToken(token) {
  memoryBearerToken = token || '';
}

export function getStaffCsrfToken() {
  if (memoryCsrfToken) return memoryCsrfToken;
  try {
    const match = document.cookie.match(/(?:^|;\s*)cwp_stf_csrf=([^;]+)/);
    return match ? decodeURIComponent(match[1]) : '';
  } catch {
    return '';
  }
}

export function setStaffAuthRevokedHandler(fn) {
  authRevokedHandler = typeof fn === 'function' ? fn : null;
}

export function isNetworkOfflineError(err) {
  if (!err) return false;
  if (err.isNetworkError) return true;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  return err instanceof TypeError && /fetch|network|failed/i.test(err.message || '');
}

async function parseJson(res) {
  const txt = await res.text();
  if (!txt) return {};
  try {
    return JSON.parse(txt);
  } catch {
    return { success: false, error: txt || `HTTP ${res.status}` };
  }
}

/**
 * @param {string} action
 * @param {Record<string, any>} [payload]
 * @param {{ skipCsrf?: boolean, skipAuthRevokedHandler?: boolean, signal?: AbortSignal }} [opts]
 */
export async function postStaffAction(action, payload = {}, opts = {}) {
  const headers = {
    'Content-Type': 'application/json',
    'X-CWP-Portal': 'staff',
  };
  if (memoryBearerToken) {
    headers['Authorization'] = `Bearer ${memoryBearerToken}`;
  } else if (!opts.skipCsrf) {
    const csrf = getStaffCsrfToken();
    if (csrf) headers['X-CSRF-Token'] = csrf;
  }

  let res;
  try {
    res = await fetch('/api', {
      method: 'POST',
      credentials: 'same-origin',
      headers,
      body: JSON.stringify({ ...(payload || {}), action }),
      signal: opts.signal,
    });
  } catch (networkErr) {
    throw new StaffApiError('Network unavailable. Action saved or ready for offline mode.', {
      isNetworkError: true,
      data: { originalError: networkErr?.message },
    });
  }

  const data = await parseJson(res);

  if (res.status === 401 || data?.unauthorized === true || data?.inactive === true) {
    if (!opts.skipAuthRevokedHandler && typeof authRevokedHandler === 'function') {
      authRevokedHandler({
        inactive: Boolean(data?.inactive),
        reason: data?.error || 'Your staff session has expired. Please sign in with your PIN.',
      });
    }
    throw new StaffApiError(data?.error || `Unauthorized (${res.status})`, {
      status: res.status,
      code: data?.inactive ? 'STAFF_INACTIVE' : 'UNAUTHORIZED',
      data,
      unauthorized: true,
      inactive: Boolean(data?.inactive),
    });
  }

  if (res.status === 403 || data?.forbidden === true) {
    throw new StaffApiError(data?.error || 'Access denied for this work item.', {
      status: res.status,
      code: data?.code || 'FORBIDDEN',
      data,
      forbidden: true,
      inactive: Boolean(data?.inactive),
    });
  }

  if (!res.ok || (data && typeof data === 'object' && !Array.isArray(data) && data.success === false)) {
    throw new StaffApiError(data?.error || data?.message || `Action ${action} failed (${res.status})`, {
      status: res.status,
      code: data?.code || null,
      data,
    });
  }

  return data;
}

/**
 * @param {string} path
 * @param {{ method?: string, body?: any, signal?: AbortSignal, skipAuthRevokedHandler?: boolean }} [opts]
 */
export async function restStaffRequest(path, { method = 'GET', body = undefined, signal = undefined, skipAuthRevokedHandler = false } = {}) {
  const headers = {
    'X-CWP-Portal': 'staff',
  };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (memoryBearerToken) {
    headers['Authorization'] = `Bearer ${memoryBearerToken}`;
  } else if (method !== 'GET' && method !== 'HEAD') {
    const csrf = getStaffCsrfToken();
    if (csrf) headers['X-CSRF-Token'] = csrf;
  }

  let res;
  try {
    res = await fetch(path, {
      method,
      credentials: 'same-origin',
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal,
    });
  } catch (networkErr) {
    throw new StaffApiError('Network unavailable.', { isNetworkError: true, data: { originalError: networkErr?.message } });
  }

  const data = await parseJson(res);
  if (res.status === 401 || data?.unauthorized === true) {
    if (!skipAuthRevokedHandler && typeof authRevokedHandler === 'function') {
      authRevokedHandler({ inactive: Boolean(data?.inactive), reason: data?.error || 'Session expired.' });
    }
    throw new StaffApiError(data?.error || 'Unauthorized', { status: res.status, unauthorized: true, data });
  }

  if (!res.ok || data?.success === false) {
    throw new StaffApiError(data?.error?.message || data?.error || `HTTP ${res.status}`, {
      status: res.status,
      code: data?.error?.code || data?.code || null,
      data,
    });
  }

  return data?.data !== undefined ? data.data : data;
}

export function getTodayIst() {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  } catch {
    return new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
  }
}

export function formatIstTime(iso) {
  if (!iso) return '—';
  try {
    return new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }).format(new Date(iso));
  } catch {
    return '—';
  }
}

export function getOrCreateDeviceId() {
  try {
    let id = window.localStorage.getItem('cwp_device_id');
    if (!id) {
      id = `dev-${Math.random().toString(36).slice(2, 10)}`;
      window.localStorage.setItem('cwp_device_id', id);
    }
    return id;
  } catch {
    return 'dev-web';
  }
}
