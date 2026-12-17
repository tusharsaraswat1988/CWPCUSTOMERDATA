/**
 * CWP React Admin V2 API Client
 * Preserves existing /api (action-based) and /api/v1/* (REST) contracts.
 * Injects X-CSRF-Token from memory or cwp_csrf cookie and coordinates 401/403 lockout.
 */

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

  if (res.status === 401 || res.status === 403 || data?.unauthorized === true) {
    if (!skipUnauthorizedHandler && res.status === 401) {
      notifyUnauthorized(data?.error || 'Admin session expired.');
    }
    throw new ApiError(data?.error || `Forbidden (${res.status})`, {
      status: res.status,
      code: data?.code || 'FORBIDDEN',
      data,
      unauthorized: res.status === 401,
    });
  }

  if (!res.ok || data?.success === false) {
    throw new ApiError(data?.error || data?.message || `Request failed (${res.status})`, {
      status: res.status,
      code: data?.code || null,
      data,
    });
  }

  return data?.data !== undefined ? data.data : data;
}

export function formatIstDate(date = new Date()) {
  if (date === null || date === undefined || date === '') {
    date = new Date();
  } else if (typeof date === 'string') {
    const trimmed = date.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
    const parsed = new Date(trimmed);
    if (Number.isNaN(parsed.getTime())) {
      const match = trimmed.match(/^(\d{4}-\d{2}-\d{2})/);
      return match ? match[1] : '';
    }
    date = parsed;
  } else if (!(date instanceof Date)) {
    const parsed = new Date(date);
    if (Number.isNaN(parsed.getTime())) return '';
    date = parsed;
  }
  if (Number.isNaN(date.getTime())) return '';
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date);
  } catch {
    return new Date(date.getTime() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
  }
}

export function extractIstDate(value) {
  if (!value) return '';
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
    const parsed = new Date(trimmed);
    if (!Number.isNaN(parsed.getTime())) return formatIstDate(parsed);
    const match = trimmed.match(/^(\d{4}-\d{2}-\d{2})/);
    return match ? match[1] : '';
  }
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return formatIstDate(value);
  }
  return '';
}

export function shiftIstDate(ymd, deltaDays = 0) {
  const base = extractIstDate(ymd) || formatIstDate();
  const [y, m, d] = base.split('-').map(Number);
  const utc = Date.UTC(y, (m || 1) - 1, (d || 1) + Number(deltaDays || 0));
  return new Date(utc).toISOString().slice(0, 10);
}

export function formatIstDateTime(value) {
  if (!value) return '—';
  const dt = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(dt.getTime())) return String(value);
  try {
    return new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }).format(dt);
  } catch {
    return extractIstDate(dt);
  }
}

export function formatCurrency(amount) {
  const num = Number(amount || 0);
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 2,
  }).format(Number.isFinite(num) ? num : 0);
}
