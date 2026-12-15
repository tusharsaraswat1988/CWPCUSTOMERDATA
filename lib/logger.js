/**
 * Structured JSON Logger with PII & Credential Redaction (Package F — OBS-01..04)
 * Never logs customer PII, PINs, tokens, passwords, KYC URLs, or payment credentials.
 */
const requestContext = require('./requestContext');

const SENSITIVE_KEY_RE = /^(pin|pin_hash|display_pin|password|password_hash|token|access_token|refresh_token|authorization|cookie|set-cookie|x-csrf-token|csrf|secret|api_key|apikey|phone|mobile|email|aadhaar|pan|dl_number|kyc_url|kyc_doc|cloudinary_url|upi_id|account_identifier|address|address_text)$/i;
const SENSITIVE_SUBSTR_RE = /(password|secret|token|pin_hash|display_pin|kyc|aadhaar|pan_no|csrf|cookie|authorization|credit_card|cvv)/i;

function maskPhone(val) {
  const s = String(val || '');
  if (s.length <= 4) return '****';
  return `******${s.slice(-4)}`;
}

function sanitizeValue(key, value, depth = 0) {
  if (value === null || value === undefined) return value;
  if (depth > 6) return '[TRUNCATED]';

  const keyStr = String(key || '');
  if (keyStr) {
    if (/^(phone|mobile)$/i.test(keyStr)) {
      return maskPhone(value);
    }
    if (SENSITIVE_KEY_RE.test(keyStr) || SENSITIVE_SUBSTR_RE.test(keyStr)) {
      return '[REDACTED]';
    }
  }

  if (typeof value === 'string') {
    if (/^Bearer\s+/i.test(value)) return '[REDACTED_BEARER]';
    if (/^https?:\/\/res\.cloudinary\.com\/.*(kyc|aadhaar|pan|private)/i.test(value)) {
      return '[REDACTED_KYC_URL]';
    }
    return value;
  }

  if (value instanceof Error) {
    return {
      name: value.name,
      message: value.message,
      code: value.code || undefined
    };
  }

  if (Array.isArray(value)) {
    return value.slice(0, 50).map((item) => sanitizeValue('', item, depth + 1));
  }

  if (typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = sanitizeValue(k, v, depth + 1);
    }
    return out;
  }

  return value;
}

function formatLogEntry(level, event, details = {}) {
  const ctx = requestContext.getContext();
  const sanitized = sanitizeValue('', details);
  return {
    timestamp: new Date().toISOString(),
    level,
    event,
    requestId: (details && details.requestId) || ctx.requestId || null,
    actor: (details && details.actor) || ctx.actor || null,
    action: (details && details.action) || ctx.action || null,
    businessUnitId: (details && details.businessUnitId) || ctx.businessUnitId || null,
    cityId: (details && details.cityId) || ctx.cityId || null,
    ...(sanitized && typeof sanitized === 'object' ? sanitized : { detail: sanitized })
  };
}

function createLogger(sink = null) {
  const write = sink || ((entry) => {
    const line = JSON.stringify(entry);
    if (entry.level === 'error') {
      console.error(line);
    } else if (entry.level === 'warn') {
      console.warn(line);
    } else {
      console.log(line);
    }
  });

  return {
    info: (event, details) => write(formatLogEntry('info', event, details)),
    warn: (event, details) => write(formatLogEntry('warn', event, details)),
    error: (event, details) => write(formatLogEntry('error', event, details)),
    audit: (event, details) => write(formatLogEntry('audit', event, details))
  };
}

const defaultLogger = createLogger();

module.exports = {
  ...defaultLogger,
  createLogger,
  formatLogEntry,
  sanitizeValue
};
