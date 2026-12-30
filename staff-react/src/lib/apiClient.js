/**
 * CWP React Staff PWA API Client
 * Security invariants:
 * - Uses HttpOnly cwp_stf_sess cookie + X-CSRF-Token (cwp_stf_csrf).
 * - Never stores access tokens or PINs in localStorage or sessionStorage.
 * - Supports optional in-memory Bearer token (never persisted).
 */

import { getCurrentIstDate, formatIstTime as formatIstTimeCore } from './dateTime';
import { getPlatformName, isNativeContainer } from './platform';

const CONFIGURED_API_BASE = (() => {
  try {
    // @ts-ignore injected by vite.staff.android.config.js
    const injected = typeof __CWP_API_BASE_URL__ !== 'undefined' ? String(__CWP_API_BASE_URL__).trim() : '';
    if (injected) return injected.replace(/\/+$/, '');
    if (isNativeContainer()) return 'https://cwpdetailers.in';
    return '';
  } catch {
    return isNativeContainer() ? 'https://cwpdetailers.in' : '';
  }
})();

export function resolveApiUrl(path) {
  const p = String(path || '');
  if (/^https?:\/\//i.test(p)) return p;
  if (CONFIGURED_API_BASE && p.startsWith('/')) {
    return `${CONFIGURED_API_BASE}${p}`;
  }
  return p;
}

/**
 * @typedef {Object} StaffApiErrorOptions
 * @property {number} [status]
 * @property {string | null} [code]
 * @property {any} [data]
 * @property {boolean} [unauthorized]
 * @property {boolean} [inactive]
 * @property {boolean} [forbidden]
 * @property {boolean} [serviceUnavailable]
 * @property {boolean} [isNetworkError]
 */

export class StaffApiError extends Error {
  /**
   * @param {string} message
   * @param {StaffApiErrorOptions} [opts]
   */
  constructor(
    message,
    {
      status = 0,
      code = null,
      data = null,
      unauthorized = false,
      inactive = false,
      forbidden = false,
      serviceUnavailable = false,
      isNetworkError = false,
    } = {}
  ) {
    super(message);
    this.name = 'StaffApiError';
    this.status = status;
    this.code = code;
    this.data = data;
    this.unauthorized = unauthorized;
    this.inactive = inactive;
    this.forbidden = Boolean(forbidden || status === 403);
    this.serviceUnavailable = Boolean(serviceUnavailable || Number(status) >= 500);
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
  if (err.name === 'AbortError') return true;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  return err instanceof TypeError && /fetch|network|failed/i.test(err.message || '');
}

export function isTransientServerError(err) {
  return Boolean(err && (err.serviceUnavailable || Number(err.status) >= 500));
}

function extractApiErrorInfo(data, status) {
  const errObj = data?.error && typeof data.error === 'object' ? data.error : null;
  const rawMessage =
    (typeof data?.error === 'string' && data.error.trim()) ||
    (typeof errObj?.message === 'string' && errObj.message.trim()) ||
    (typeof data?.message === 'string' && data.message.trim()) ||
    `HTTP ${status}`;
  return {
    message: rawMessage,
    code: errObj?.code || data?.code || null,
    inactive: Boolean(data?.inactive || errObj?.inactive || errObj?.details?.inactive),
  };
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
 * @param {string} path
 * @param {{ method?: string, body?: any, signal?: AbortSignal, skipAuthRevokedHandler?: boolean }} [opts]
 */
export async function restStaffRequest(path, { method = 'GET', body = undefined, signal = undefined, skipAuthRevokedHandler = false } = {}) {
  const headers = {
    'X-CWP-Portal': 'staff',
    'X-CWP-Platform': getPlatformName(),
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
    res = await fetch(resolveApiUrl(path), {
      method,
      credentials: CONFIGURED_API_BASE ? 'include' : 'same-origin',
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal,
    });
  } catch (networkErr) {
    throw new StaffApiError('Network unavailable.', { isNetworkError: true, data: { originalError: networkErr?.message } });
  }

  const data = await parseJson(res);
  if (res.status === 401 || data?.unauthorized === true) {
    const errInfo = extractApiErrorInfo(data, res.status);
    const reasonMsg =
      (typeof data?.error === 'string' && data.error.trim()) ||
      (typeof data?.error?.message === 'string' && data.error.message.trim()) ||
      (typeof data?.message === 'string' && data.message.trim()) ||
      '';
    if (!skipAuthRevokedHandler && typeof authRevokedHandler === 'function') {
      authRevokedHandler({ inactive: errInfo.inactive, reason: reasonMsg || 'Session expired.' });
    }
    throw new StaffApiError(reasonMsg || 'Unauthorized', {
      status: res.status,
      code: errInfo.code,
      data,
      unauthorized: true,
      inactive: errInfo.inactive,
      forbidden: res.status === 403,
      serviceUnavailable: res.status >= 500,
    });
  }

  if (!res.ok || data?.success === false) {
    const errInfo = extractApiErrorInfo(data, res.status);
    throw new StaffApiError(errInfo.message, {
      status: res.status,
      code: errInfo.code,
      data,
      inactive: errInfo.inactive,
      forbidden: res.status === 403,
      serviceUnavailable: res.status >= 500,
    });
  }

  return data?.data !== undefined ? data.data : data;
}

export function getTodayIst() {
  return getCurrentIstDate();
}

export function formatIstTime(iso, options) {
  return formatIstTimeCore(iso, options);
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
