/**
 * CWP Communication Center — Dynamic DLT Variable Mapping Engine
 *
 * Supports BOTH:
 * - Legacy generic placeholders: {#VAR#} / {#var#} (case-insensitive)
 * - Jio TrueConnect / TRAI typed placeholders:
 *   {#alphanumeric#}, {#number#}, {#numeric#}, {#url#}, {#urlott#}, {#cbn#}, {#email#}
 *
 * Security & Compliance:
 * - Explicit allowlist of canonical business-context variable sources (NO arbitrary DB columns, JS, or SQL).
 * - Preserves exact approved static template content without modification.
 * - Never silently truncates, strips, or rewrites approved variable values.
 * - Rejects pipe ('|') delimiter injection, type mismatches, length overflows, and unresolved placeholders.
 * - Redacts sensitive fields (e.g., OTP codes) in previews, logs, and persisted payloads.
 * - Provides advisory warning (not hard block) for templates with 3+ variables (Jio portal guidance).
 */
'use strict';

const DLT_PLACEHOLDER_RE = /\{#(var|alphanumeric|number|numeric|url|urlott|cbn|email)#\}/gi;

const DLT_TAG_SPECS = Object.freeze({
  var: Object.freeze({ tag: '{#VAR#}', label: 'Legacy Generic', maxLength: 30, requiresCtaWhitelist: false }),
  alphanumeric: Object.freeze({ tag: '{#alphanumeric#}', label: 'Alphanumeric', maxLength: 40, requiresCtaWhitelist: false }),
  number: Object.freeze({ tag: '{#number#}', label: 'Number (Digits)', maxLength: 40, requiresCtaWhitelist: false }),
  numeric: Object.freeze({ tag: '{#numeric#}', label: 'Numeric (Digits)', maxLength: 40, requiresCtaWhitelist: false }),
  url: Object.freeze({ tag: '{#url#}', label: 'URL', maxLength: 120, requiresCtaWhitelist: true }),
  urlott: Object.freeze({ tag: '{#urlott#}', label: 'App / OTT URL', maxLength: 120, requiresCtaWhitelist: true }),
  cbn: Object.freeze({ tag: '{#cbn#}', label: 'Callback Number', maxLength: 14, requiresCtaWhitelist: false }),
  email: Object.freeze({ tag: '{#email#}', label: 'Email Address', maxLength: 40, requiresCtaWhitelist: false }),
});

const CANONICAL_VARIABLE_SOURCES = Object.freeze([
  // Identity & Auth
  Object.freeze({ source: 'recipient.name', label: 'Recipient Name', dataType: 'string', sensitive: false, aliases: ['recipientName', 'name', 'customerName'] }),
  Object.freeze({ source: 'otp.code', label: 'OTP Code', dataType: 'numeric_otp', sensitive: true, aliases: ['otp', 'otpCode', 'code'] }),
  Object.freeze({ source: 'otp.expiry_minutes', label: 'OTP Expiry (Minutes)', dataType: 'number', sensitive: false, aliases: ['expiryMinutes'] }),
  // Customer & Vehicle
  Object.freeze({ source: 'customer.name', label: 'Customer Name', dataType: 'string', sensitive: false, aliases: ['customerName', 'recipientName'] }),
  Object.freeze({ source: 'vehicle.number', label: 'Vehicle Number', dataType: 'string', sensitive: false, aliases: ['vehicleNumber', 'regNo'] }),
  // Bookings & Services (Wash, Solar, Reschedule, Cancel)
  Object.freeze({ source: 'booking.ref', label: 'Booking Reference', dataType: 'string', sensitive: false, aliases: ['bookingRef', 'bookingId'] }),
  Object.freeze({ source: 'booking.service_name', label: 'Service Name', dataType: 'string', sensitive: false, aliases: ['serviceName'] }),
  Object.freeze({ source: 'booking.date', label: 'Booking Date', dataType: 'string', sensitive: false, aliases: ['serviceDate', 'bookingDate'] }),
  Object.freeze({ source: 'booking.time', label: 'Booking Time', dataType: 'string', sensitive: false, aliases: ['serviceTime', 'bookingTime'] }),
  Object.freeze({ source: 'booking.cancellation_reason', label: 'Cancellation Reason', dataType: 'string', sensitive: false, aliases: ['cancellationReason', 'reason'] }),
  Object.freeze({ source: 'solar.system_kw', label: 'Solar Capacity (kW)', dataType: 'string', sensitive: false, aliases: ['systemKw', 'plantKw'] }),
  // Invoices & Payments
  Object.freeze({ source: 'invoice.ref', label: 'Invoice Reference', dataType: 'string', sensitive: false, aliases: ['invoiceNo', 'invoiceRef'] }),
  Object.freeze({ source: 'invoice.amount', label: 'Invoice Amount', dataType: 'string', sensitive: false, aliases: ['amount', 'invoiceAmount'] }),
  Object.freeze({ source: 'payment.amount', label: 'Payment Amount', dataType: 'string', sensitive: false, aliases: ['amount', 'paymentAmount'] }),
  Object.freeze({ source: 'payment.receipt_no', label: 'Receipt Number', dataType: 'string', sensitive: false, aliases: ['receiptNo'] }),
  Object.freeze({ source: 'payment.outstanding_balance', label: 'Outstanding Balance', dataType: 'string', sensitive: false, aliases: ['outstandingBalance', 'balance'] }),
  // Packages & Subscriptions
  Object.freeze({ source: 'package.name', label: 'Package Name', dataType: 'string', sensitive: false, aliases: ['packageName'] }),
  Object.freeze({ source: 'package.remaining_count', label: 'Remaining Service Count', dataType: 'number', sensitive: false, aliases: ['remainingCount'] }),
  Object.freeze({ source: 'package.expiry_date', label: 'Package Expiry Date', dataType: 'string', sensitive: false, aliases: ['expiryDate', 'packageExpiryDate'] }),
  // Lead / Enquiry & Business Support
  Object.freeze({ source: 'enquiry.ref', label: 'Enquiry Reference', dataType: 'string', sensitive: false, aliases: ['enquiryRef', 'leadRef'] }),
  Object.freeze({ source: 'business.support_contact', label: 'Business Support Contact', dataType: 'cbn', sensitive: false, aliases: ['supportContact', 'supportPhone'] }),
  Object.freeze({ source: 'business.support_email', label: 'Business Support Email', dataType: 'email', sensitive: false, aliases: ['supportEmail'] }),
  Object.freeze({ source: 'business.website_url', label: 'Business Website URL', dataType: 'url', sensitive: false, aliases: ['websiteUrl', 'ctaUrl'] }),
  Object.freeze({ source: 'offer.title', label: 'Offer Title', dataType: 'string', sensitive: false, aliases: ['offerTitle'] }),
]);

const SOURCE_MAP = new Map(CANONICAL_VARIABLE_SOURCES.map((item) => [item.source, item]));
const GSM7_BASIC_RE = /^[\x20-\x7E\r\n£¥èéùìòÇØøÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ¤¡ÄÖÑÜ§¿äöñüà^{}\\[~\]|€]*$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const URL_RE = /^https?:\/\/[^\s/$.?#].[^\s]*$/i;
const CBN_RE = /^\+?[\d\s-]{3,14}$/;

function getAllowedVariableSources() {
  return CANONICAL_VARIABLE_SOURCES.map(({ source, label, dataType, sensitive }) => ({
    source,
    label,
    dataType,
    sensitive,
  }));
}

function getSupportedDltTags() {
  return Object.entries(DLT_TAG_SPECS).map(([key, spec]) => ({
    key,
    ...spec,
  }));
}

function extractDltPlaceholders(bodyTemplate) {
  if (!bodyTemplate) return [];
  const results = [];
  const re = new RegExp(DLT_PLACEHOLDER_RE.source, 'gi');
  let m;
  let pos = 1;
  while ((m = re.exec(String(bodyTemplate))) !== null) {
    const tagType = String(m[1]).toLowerCase();
    const spec = DLT_TAG_SPECS[tagType] || DLT_TAG_SPECS.var;
    results.push({
      position: pos++,
      rawTag: m[0],
      tagType,
      defaultMaxLength: spec.maxLength,
      requiresCtaWhitelist: spec.requiresCtaWhitelist,
    });
  }
  return results;
}

function countDltPlaceholders(bodyTemplate) {
  return extractDltPlaceholders(bodyTemplate).length;
}

function validateValueForTagType(strVal, tagType, label, position) {
  const type = String(tagType || 'var').toLowerCase();

  if (type === 'number' || type === 'numeric') {
    if (!/^\d+$/.test(strVal)) {
      return `Variable '${label}' (position ${position}, {#${type}#}) must contain digits only (0-9).`;
    }
    return null;
  }

  if (type === 'alphanumeric') {
    if (/^(https?:|www\.)/i.test(strVal)) {
      return `Variable '${label}' (position ${position}, {#alphanumeric#}) must not start with http/www; use {#url#} for links.`;
    }
    return null;
  }

  if (type === 'url' || type === 'urlott') {
    if (!URL_RE.test(strVal)) {
      return `Variable '${label}' (position ${position}, {#${type}#}) must be a valid http:// or https:// URL registered as a DLT CTA.`;
    }
    return null;
  }

  if (type === 'cbn') {
    const digitsOnly = strVal.replace(/[^\d]/g, '');
    if (!CBN_RE.test(strVal) || digitsOnly.length < 3 || digitsOnly.length > 14) {
      return `Variable '${label}' (position ${position}, {#cbn#}) must be a valid callback number (3-14 characters).`;
    }
    return null;
  }

  if (type === 'email') {
    if (!EMAIL_RE.test(strVal)) {
      return `Variable '${label}' (position ${position}, {#email#}) must be a valid email address.`;
    }
    return null;
  }

  return null;
}

function validateVariableMappings(mappings = [], { bodyTemplate = null, maxVariableLength = null } = {}) {
  const errors = [];
  const warnings = [];
  if (!Array.isArray(mappings)) {
    return { ok: false, errors: ['variableMappings must be an array'], warnings, normalized: [] };
  }

  const placeholders = bodyTemplate !== null && bodyTemplate !== undefined
    ? extractDltPlaceholders(bodyTemplate)
    : [];

  if (placeholders.length >= 3) {
    warnings.push(
      `Advisory: This template uses ${placeholders.length} variables. Jio TrueConnect DLT may reject templates containing 3 or more variables.`
    );
  }
  if (placeholders.some((p) => p.requiresCtaWhitelist)) {
    warnings.push(
      'Advisory: URL / OTT link variables must be pre-registered and whitelisted as a CTA in the Jio DLT portal.'
    );
  }

  const seenPositions = new Set();
  const normalized = [];

  for (let idx = 0; idx < mappings.length; idx++) {
    const raw = mappings[idx] || {};
    const position = Number(raw.position);
    if (!Number.isInteger(position) || position < 1 || position > 20) {
      errors.push(`Mapping #${idx + 1} has invalid position '${raw.position}'. Must be an integer between 1 and 20.`);
      continue;
    }
    if (seenPositions.has(position)) {
      errors.push(`Duplicate variable position ${position}.`);
      continue;
    }
    seenPositions.add(position);

    const source = String(raw.source || '').trim();
    const spec = SOURCE_MAP.get(source);
    if (!spec) {
      errors.push(`Variable position ${position} references unsupported source '${source}'.`);
      continue;
    }

    const matchedPlaceholder = placeholders.find((p) => p.position === position);
    const variableType = String(raw.variableType || matchedPlaceholder?.tagType || 'var').toLowerCase();
    const tagSpec = DLT_TAG_SPECS[variableType] || DLT_TAG_SPECS.var;
    const effectiveLimit = maxVariableLength !== null && maxVariableLength !== undefined
      ? Number(maxVariableLength)
      : tagSpec.maxLength;

    const rawMaxLen = Number(raw.maxLength ?? effectiveLimit);
    const maxLen = Number.isFinite(rawMaxLen) && rawMaxLen >= 1 && rawMaxLen <= tagSpec.maxLength
      ? Math.floor(rawMaxLen)
      : tagSpec.maxLength;

    const sensitive = Boolean(spec.sensitive || raw.sensitive);
    const fallback = raw.fallback !== undefined && raw.fallback !== null && String(raw.fallback).trim() !== ''
      ? String(raw.fallback).trim()
      : null;

    if (sensitive && fallback !== null) {
      errors.push(`Sensitive variable position ${position} (${source}) cannot define a static fallback value.`);
      continue;
    }

    normalized.push({
      position,
      label: String(raw.label || spec.label).trim().slice(0, 80),
      source,
      variableType,
      dataType: spec.dataType,
      required: raw.required !== undefined ? Boolean(raw.required) : true,
      maxLength: maxLen,
      fallback,
      sensitive,
    });
  }

  normalized.sort((a, b) => a.position - b.position);

  for (let i = 0; i < normalized.length; i++) {
    if (normalized[i].position !== i + 1) {
      errors.push(`Variable positions must be contiguous starting at 1 (expected ${i + 1}, got ${normalized[i].position}).`);
      break;
    }
  }

  if (placeholders.length > 0 && placeholders.length !== normalized.length) {
    errors.push(
      `Template body contains ${placeholders.length} DLT placeholder(s), but ${normalized.length} variable mapping(s) are defined.`
    );
  }

  return { ok: errors.length === 0, errors, warnings, normalized };
}

function lookupContextValue(source, variables = {}) {
  const vars = variables && typeof variables === 'object' ? variables : {};
  if (Object.prototype.hasOwnProperty.call(vars, source) && vars[source] !== undefined && vars[source] !== null) {
    return vars[source];
  }
  const spec = SOURCE_MAP.get(source);
  if (spec && Array.isArray(spec.aliases)) {
    for (const alias of spec.aliases) {
      if (Object.prototype.hasOwnProperty.call(vars, alias) && vars[alias] !== undefined && vars[alias] !== null) {
        return vars[alias];
      }
    }
  }
  return undefined;
}

/**
 * Resolves ordered DLT variable values and constructs the pipe-separated
 * `variables_values` string required by Fast2SMS DLT v2 API.
 * Never silently truncates, strips, or rewrites approved variable values.
 */
function resolveDltVariables({
  variableMappings = [],
  variables = {},
  bodyTemplate = '',
  separator = '|',
  maxVariableLength = null,
  strictSecurityFail = true,
} = {}) {
  const validation = validateVariableMappings(variableMappings, { bodyTemplate, maxVariableLength });
  if (!validation.ok) {
    return {
      ok: false,
      errors: validation.errors,
      warnings: validation.warnings,
      values: [],
      redactedValues: [],
      variablesValues: '',
      redactedVariablesValues: '',
      renderedBody: '',
      redactedBody: '',
    };
  }

  const errors = [];
  const values = [];
  const redactedValues = [];

  for (const mapping of validation.normalized) {
    const rawVal = lookupContextValue(mapping.source, variables);
    // Preserve exact value without rewriting/stripping (only stringify & reject control newlines inside single variable)
    let strVal = rawVal !== undefined && rawVal !== null ? String(rawVal) : '';

    if (/[\r\n]/.test(strVal)) {
      errors.push(`Variable '${mapping.label}' (position ${mapping.position}) must not contain line breaks.`);
      continue;
    }

    if (!strVal.trim()) {
      if (mapping.fallback !== null && !mapping.sensitive) {
        strVal = mapping.fallback;
      } else if (mapping.required || (mapping.sensitive && strictSecurityFail)) {
        errors.push(`Missing required variable '${mapping.label}' (position ${mapping.position}, source ${mapping.source}).`);
        continue;
      }
    }

    if (strVal.includes(separator)) {
      errors.push(`Variable '${mapping.label}' (position ${mapping.position}) contains forbidden separator '${separator}'.`);
      continue;
    }

    if (mapping.dataType === 'numeric_otp' && !/^\d{4,8}$/.test(strVal)) {
      errors.push(`OTP variable '${mapping.label}' (position ${mapping.position}) must be 4-8 numeric digits.`);
      continue;
    }

    const typeErr = validateValueForTagType(strVal, mapping.variableType, mapping.label, mapping.position);
    if (typeErr) {
      errors.push(typeErr);
      continue;
    }

    if (strVal.length > mapping.maxLength) {
      errors.push(
        `Variable '${mapping.label}' (position ${mapping.position}) exceeds max length of ${mapping.maxLength} characters (got ${strVal.length}).`
      );
      continue;
    }

    values.push(strVal);
    redactedValues.push(mapping.sensitive ? '******' : strVal);
  }

  if (errors.length > 0) {
    return {
      ok: false,
      errors,
      warnings: validation.warnings,
      values: [],
      redactedValues: [],
      variablesValues: '',
      redactedVariablesValues: '',
      renderedBody: '',
      redactedBody: '',
    };
  }

  const renderWith = (arr) => {
    let idx = 0;
    return String(bodyTemplate || '').replace(
      new RegExp(DLT_PLACEHOLDER_RE.source, 'gi'),
      (match) => (idx < arr.length ? arr[idx++] : match)
    );
  };

  const renderedBody = renderWith(values);
  const redactedBody = renderWith(redactedValues);

  if (new RegExp(DLT_PLACEHOLDER_RE.source, 'i').test(renderedBody)) {
    return {
      ok: false,
      errors: ['Unresolved DLT placeholder remains in SMS body after variable substitution.'],
      warnings: validation.warnings,
      values: [],
      redactedValues: [],
      variablesValues: '',
      redactedVariablesValues: '',
      renderedBody: '',
      redactedBody: '',
    };
  }

  return {
    ok: true,
    errors: [],
    warnings: validation.warnings,
    values,
    redactedValues,
    variablesValues: values.join(separator),
    redactedVariablesValues: redactedValues.join(separator),
    renderedBody,
    redactedBody,
  };
}

function estimateSmsSegments(text = '') {
  const str = String(text || '');
  const charCount = str.length;
  const isGsm7 = GSM7_BASIC_RE.test(str);
  const singleLimit = isGsm7 ? 160 : 70;
  const multiLimit = isGsm7 ? 153 : 67;
  const segments = charCount === 0 ? 0 : charCount <= singleLimit ? 1 : Math.ceil(charCount / multiLimit);
  return {
    charCount,
    encoding: isGsm7 ? 'GSM-7' : 'Unicode (UCS-2)',
    segments,
    singleLimit,
    multiLimit,
  };
}

module.exports = {
  DLT_TAG_SPECS,
  DLT_PLACEHOLDER_RE,
  CANONICAL_VARIABLE_SOURCES,
  getAllowedVariableSources,
  getSupportedDltTags,
  extractDltPlaceholders,
  countDltPlaceholders,
  validateVariableMappings,
  resolveDltVariables,
  estimateSmsSegments,
};
