/**
 * Structured Logger with PII & Credential Redaction (Package F — OBS-01..04)
 * Never logs customer PII, PINs, tokens, passwords, KYC URLs, DB credentials, or payment credentials.
 */
const requestContext = require('./requestContext');

const LEVEL_WEIGHTS = Object.freeze({
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
  audit: 50
});

const SENSITIVE_KEY_RE = /^(pin|pin_hash|display_pin|password|password_hash|token|access_token|refresh_token|authorization|cookie|set-cookie|x-csrf-token|csrf|secret|api_secret|api_key|apikey|signature|cloudinary_signature|webhook_signature|phone|mobile|email|aadhaar|pan|dl_number|kyc_url|kyc_doc|cloudinary_url|database_url|database_url_unpooled|upi_id|account_identifier|address|address_text)$/i;
const SENSITIVE_SUBSTR_RE = /(password|secret|token|pin_hash|display_pin|kyc|aadhaar|pan_no|csrf|cookie|authorization|credit_card|cvv|api_secret|cloudinary_url)/i;

function resolveLogLevel(env = process.env) {
  const raw = String((env && env.LOG_LEVEL) || '').trim().toLowerCase();
  if (raw === 'debug' || raw === 'info' || raw === 'warn' || raw === 'error') {
    return raw;
  }
  return 'info';
}

function resolveLogFormat(env = process.env) {
  const explicit = String((env && env.LOG_FORMAT) || '').trim().toLowerCase();
  if (explicit === 'json') return 'json';
  if (explicit === 'pretty' || explicit === 'human' || explicit === 'text') return 'pretty';
  if ((env && (env.RAILWAY_ENVIRONMENT || env.RAILWAY_PROJECT_ID)) || String((env && env.NODE_ENV) || '').toLowerCase() === 'production') {
    return 'json';
  }
  if (String((env && env.NODE_ENV) || '').toLowerCase() === 'development') {
    return 'pretty';
  }
  return 'json';
}

function maskPhone(val) {
  const s = String(val || '');
  if (s.length <= 4) return '****';
  return `******${s.slice(-4)}`;
}

function sanitizeString(value) {
  let out = String(value);
  if (/^Bearer\s+/i.test(out)) return '[REDACTED_BEARER]';
  if (/^https?:\/\/res\.cloudinary\.com\/.*(kyc|aadhaar|pan|private)/i.test(out)) {
    return '[REDACTED_KYC_URL]';
  }
  // Scrub embedded PostgreSQL / Cloudinary credentials
  out = out.replace(/postgres(?:ql)?:\/\/[^@\s"'`]+@/gi, 'postgresql://[REDACTED]@');
  out = out.replace(/cloudinary:\/\/[^@\s"'`]+@/gi, 'cloudinary://[REDACTED]@');
  // Scrub Bearer tokens embedded inside longer strings
  out = out.replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]');
  // Scrub CWP session/CSRF cookies embedded in strings
  out = out.replace(/(cwp_(?:adm_sess|stf_sess|adm_dev|csrf|stf_csrf))=([^;\s"'`]+)/gi, '$1=[REDACTED]');
  // Scrub query-string / key=value secrets
  out = out.replace(
    /(^|[?&;\s,])((?:access_token|refresh_token|token|api_secret|api_key|apikey|password|secret|signature|cloudinary_url|csrf|pin)=)([^&\s;"'`]+)/gi,
    '$1$2[REDACTED]'
  );
  return out;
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
    return sanitizeString(value);
  }

  if (value instanceof Error) {
    return {
      name: value.name,
      message: sanitizeString(value.message || ''),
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

function formatPrettyEntry(entry) {
  const lvl = String(entry.level || 'info').toUpperCase().padEnd(5, ' ');
  const metaParts = [];
  if (entry.requestId) metaParts.push(`req=${entry.requestId}`);
  if (entry.actor) metaParts.push(`actor=${entry.actor}`);
  const reserved = new Set(['timestamp', 'level', 'event', 'requestId', 'actor', 'action', 'businessUnitId', 'cityId']);
  for (const [k, v] of Object.entries(entry)) {
    if (reserved.has(k) || v === undefined || v === null) continue;
    metaParts.push(`${k}=${typeof v === 'object' ? JSON.stringify(v) : String(v)}`);
  }
  const suffix = metaParts.length > 0 ? ` ${metaParts.join(' ')}` : '';
  return `[${entry.timestamp}] ${lvl} ${entry.event}${suffix}`;
}

function createLogger(sink = null, options = {}) {
  const write = sink || ((entry) => {
    const format = options.format || resolveLogFormat();
    const line = format === 'pretty' ? formatPrettyEntry(entry) : JSON.stringify(entry);
    if (entry.level === 'error') {
      console.error(line);
    } else if (entry.level === 'warn') {
      console.warn(line);
    } else {
      console.log(line);
    }
  });

  function emit(level, event, details) {
    const minLevel = options.level || resolveLogLevel();
    const minWeight = LEVEL_WEIGHTS[minLevel] ?? LEVEL_WEIGHTS.info;
    const msgWeight = LEVEL_WEIGHTS[level] ?? LEVEL_WEIGHTS.info;
    if (msgWeight < minWeight) return;
    write(formatLogEntry(level, event, details));
  }

  return {
    debug: (event, details) => emit('debug', event, details),
    info: (event, details) => emit('info', event, details),
    warn: (event, details) => emit('warn', event, details),
    error: (event, details) => emit('error', event, details),
    audit: (event, details) => emit('audit', event, details)
  };
}

const defaultLogger = createLogger();

module.exports = {
  ...defaultLogger,
  createLogger,
  formatLogEntry,
  formatPrettyEntry,
  sanitizeValue,
  sanitizeString,
  resolveLogLevel,
  resolveLogFormat,
  LEVEL_WEIGHTS
};
