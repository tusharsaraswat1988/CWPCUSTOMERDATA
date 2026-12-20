/**
 * CWP React Admin V2 API Client
 * Preserves existing /api (action-based) and /api/v1/* (REST) contracts.
 * Injects X-CSRF-Token from memory or cwp_csrf cookie and coordinates 401/403 lockout.
 */

import {
  getCurrentIstDate,
  formatIstDateKey,
  extractIstDate as extractIstDateCore,
  shiftIstDate as shiftIstDateCore,
  formatIstDateTime as formatIstDateTimeCore,
} from './dateTime';

export class ApiError extends Error {
  constructor(message, { status = 0, code = null, data = null, unauthorized = false } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.data = data;
    this.unauthorized = unauthorized;
  }
}

let memoryCsrfToken = '';
let unauthorizedHandler = null;
let unauthorizedTriggered = false;

export function setMemoryCsrfToken(token) {
  memoryCsrfToken = token || '';
}

export function getCsrfToken() {
  if (memoryCsrfToken) return memoryCsrfToken;
  try {
    const match = document.cookie.match(/(?:^|;\s*)cwp_csrf=([^;]+)/);
    return match ? decodeURIComponent(match[1]) : '';
  } catch {
    return '';
  }
}

export function setUnauthorizedHandler(fn) {
  unauthorizedHandler = typeof fn === 'function' ? fn : null;
}

export function resetUnauthorizedLock() {
  unauthorizedTriggered = false;
}

function notifyUnauthorized(reason) {
  if (unauthorizedTriggered) return;
  unauthorizedTriggered = true;
  if (typeof unauthorizedHandler === 'function') {
    try {
      unauthorizedHandler(reason || 'Session expired or unauthorized.');
    } catch (err) {
      console.warn('[React-API] Unauthorized handler error:', err);
    }
  }
}

async function parseResponse(res) {
  const rawText = await res.text();
  if (!rawText) return {};
  try {
    return JSON.parse(rawText);
  } catch {
    return { success: false, error: rawText || `Unexpected HTTP ${res.status}` };
  }
}

/**
 * Legacy/canonical action-based POST /api transport.
 */
export async function postAction(action, payload = {}, opts = {}) {
  const bodyObj = { ...(payload || {}), action };
  const headers = { 'Content-Type': 'application/json' };
  if (!opts.skipAuth) {
    const csrf = getCsrfToken();
    if (csrf) headers['X-CSRF-Token'] = csrf;
  }

  const controller = opts.signal ? null : new AbortController();
  const timeoutId = opts.timeoutMs > 0 && controller
    ? setTimeout(() => controller.abort(), opts.timeoutMs)
    : null;

  try {
    const res = await fetch('/api', {
      method: 'POST',
      credentials: 'same-origin',
      headers,
      body: JSON.stringify(bodyObj),
      signal: opts.signal || (controller ? controller.signal : undefined),
    });

    const data = await parseResponse(res);

    if (res.status === 401 || data?.unauthorized === true) {
      if (!opts.skipUnauthorizedHandler) {
        notifyUnauthorized(data?.error || 'Admin session expired. Please sign in again.');
      }
      throw new ApiError(data?.error || `Unauthorized (${res.status})`, {
        status: res.status,
        code: data?.code || 'UNAUTHORIZED',
        data,
        unauthorized: true,
      });
    }

    if (res.status === 403) {
      throw new ApiError(data?.error || `Forbidden (${res.status})`, {
        status: res.status,
        code: data?.code || 'FORBIDDEN',
        data,
        unauthorized: false,
      });
    }

    if (!res.ok || (data && typeof data === 'object' && !Array.isArray(data) && data.success === false)) {
      throw new ApiError(data?.error || data?.message || `Operation ${action} failed (${res.status})`, {
        status: res.status,
        code: data?.code || null,
        data,
      });
    }

    return data;
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }
}

/**
 * RESTful /api/v1/* transport.
 */
export async function restRequest(path, { method = 'GET', body, signal, skipUnauthorizedHandler = false } = {}) {
  const headers = {};
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (method !== 'GET' && method !== 'HEAD') {
    const csrf = getCsrfToken();
    if (csrf) headers['X-CSRF-Token'] = csrf;
  }

  const res = await fetch(path, {
    method,
    credentials: 'same-origin',
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal,
  });

  const data = await parseResponse(res);

  const errObj = data?.error && typeof data.error === 'object' ? data.error : null;
  const errMsg = (typeof data?.error === 'string' ? data.error : errObj?.message) || data?.message;
  const errCode = errObj?.code || data?.code || null;

  if (res.status === 401 || res.status === 403 || data?.unauthorized === true) {
    if (!skipUnauthorizedHandler && res.status === 401) {
      notifyUnauthorized(errMsg || 'Admin session expired.');
    }
    throw new ApiError(errMsg || `Forbidden (${res.status})`, {
      status: res.status,
      code: errCode || 'FORBIDDEN',
      data,
      unauthorized: res.status === 401,
    });
  }

  if (!res.ok || data?.success === false) {
    throw new ApiError(errMsg || `Request failed (${res.status})`, {
      status: res.status,
      code: errCode,
      data,
    });
  }

  return data?.data !== undefined ? data.data : data;
}

export function formatIstDate(date) {
  if (date === undefined || date === null || date === '') {
    return getCurrentIstDate();
  }
  return formatIstDateKey(date);
}

export function extractIstDate(value) {
  return extractIstDateCore(value);
}

export function shiftIstDate(ymd, deltaDays = 0) {
  return shiftIstDateCore(ymd, deltaDays);
}

export function formatIstDateTime(value, options) {
  return formatIstDateTimeCore(value, options);
}

export function formatCurrency(amount) {
  const num = Number(amount || 0);
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 2,
  }).format(Number.isFinite(num) ? num : 0);
}
