/**
 * CWP React Admin V2 API Client
 * Uses canonical /api/v1/* REST endpoints exclusively (B7-C).
 * Injects X-CSRF-Token from memory or cwp_csrf cookie and coordinates 401/403 lockout.
 */

import {
  getCurrentIstDate,
  formatIstDateKey,
  extractIstDate as extractIstDateCore,
  shiftIstDate as shiftIstDateCore,
  formatIstDateTime as formatIstDateTimeCore,
} from './dateTime.js';

export class ApiError extends Error {
  constructor(
    message,
    {
      status = 0,
      code = null,
      data = null,
      details = null,
      unauthorized = false,
      forbidden = false,
      serviceUnavailable = false,
      isNetworkError = false,
    } = {}
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.data = data;
    this.details = details;
    this.unauthorized = unauthorized;
    this.forbidden = Boolean(forbidden || status === 403);
    this.isNetworkError = Boolean(isNetworkError);
    this.serviceUnavailable = Boolean(serviceUnavailable || status >= 500 || isNetworkError);
  }
}

export function isServiceUnavailableError(err) {
  if (!err) return false;
  if (err.isNetworkError || err.serviceUnavailable) return true;
  return Number(err.status || 0) >= 500;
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

const DEFAULT_TIMEOUT_MS = 20_000;

/**
 * RESTful /api/v1/* transport with deterministic timeout and error normalization.
 */
export async function restRequest(path, {
  method = 'GET',
  body,
  signal,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  skipUnauthorizedHandler = false,
  stepUpToken = '',
  isBackgroundPoll = false,
} = {}) {
  const headers = {};
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (method !== 'GET' && method !== 'HEAD') {
    const csrf = getCsrfToken();
    if (csrf) headers['X-CSRF-Token'] = csrf;
  }
  if (stepUpToken) {
    headers['X-Step-Up-Token'] = stepUpToken;
  }
  if (isBackgroundPoll) {
    headers['X-CWP-Background-Poll'] = '1';
  }

  const controller = new AbortController();
  let timedOut = false;
  const timer = timeoutMs > 0
    ? setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, timeoutMs)
    : null;

  const onExternalAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) {
      if (timer) clearTimeout(timer);
      controller.abort();
    } else {
      signal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  let res;
  try {
    res = await fetch(path, {
      method,
      credentials: 'same-origin',
      cache: 'no-store',
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
  } catch (err) {
    if (timedOut) {
      throw new ApiError('Request timed out. Please check your connection and retry.', {
        status: 408,
        code: 'REQUEST_TIMEOUT',
        isNetworkError: true,
        serviceUnavailable: true,
      });
    }
    if (signal?.aborted) {
      throw err;
    }
    throw new ApiError('Unable to reach the server. Please check your connection and retry.', {
      status: 0,
      code: 'NETWORK_ERROR',
      isNetworkError: true,
      serviceUnavailable: true,
    });
  } finally {
    if (timer) clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onExternalAbort);
  }

  const data = await parseResponse(res);

  const errObj = data?.error && typeof data.error === 'object' ? data.error : null;
  const errMsg = (typeof data?.error === 'string' ? data.error : errObj?.message) || data?.message;
  const errCode = errObj?.code || data?.code || null;
  const errDetails = errObj?.details ?? data?.details ?? null;

  if (res.status === 401 || res.status === 403 || data?.unauthorized === true) {
    if (!skipUnauthorizedHandler && res.status === 401) {
      notifyUnauthorized(errMsg || 'Admin session expired.');
    }
    throw new ApiError(errMsg || `Forbidden (${res.status})`, {
      status: res.status,
      code: errCode || 'FORBIDDEN',
      data,
      details: errDetails,
      unauthorized: res.status === 401,
      forbidden: res.status === 403,
    });
  }

  if (!res.ok || data?.success === false) {
    throw new ApiError(errMsg || `Request failed (${res.status})`, {
      status: res.status,
      code: errCode,
      data,
      details: errDetails,
      serviceUnavailable: res.status >= 500,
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
