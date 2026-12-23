/**
 * Shared Indian Mobile Number Normalization & Validation Utilities.
 * Canonical format: 10-digit Indian mobile number matching /^[6-9][0-9]{9}$/.
 */

'use strict';

/**
 * Normalizes supported Indian mobile formatting variants to a 10-digit string.
 * Returns '' for non-stringable/alphabetic/malformed inputs or unsupported country codes.
 * Note: For strict validity, pair with isValidIndianMobile(value).
 */
function normalizeIndianMobile(value) {
  if (value === null || value === undefined) return '';
  let str = String(value).trim();
  if (!str) return '';

  // Remove leading single apostrophe if present (e.g., spreadsheet text prefix)
  str = str.replace(/^'+/, '').trim();
  if (!str) return '';

  // Reject any alphabetic input immediately
  if (/[a-zA-Z]/.test(str)) {
    return '';
  }

  // If string contains '+', ensure it is an Indian prefix (+91)
  if (str.includes('+') && !/^\s*\+\s*91/.test(str)) {
    return '';
  }

  // Only allow digits, +, -, spaces, and parentheses
  if (/[^\d+\s\-()]/.test(str)) {
    return '';
  }

  // Strip formatting characters except '+'
  let cleaned = str.replace(/[^\d+]/g, '');

  if (cleaned.startsWith('+91')) {
    cleaned = cleaned.substring(3);
  } else if (cleaned.startsWith('+')) {
    return '';
  }

  let digits = cleaned.replace(/\D/g, '');

  // Strip leading zero for 11-digit representation (e.g. 09876543210)
  if (digits.length === 11 && digits.startsWith('0')) {
    digits = digits.substring(1);
  } else if (digits.length === 12 && digits.startsWith('91')) {
    // Strip 91 country code for 12-digit representation (e.g. 919876543210)
    digits = digits.substring(2);
  }

  return digits;
}

/**
 * Validates whether a value is a valid 10-digit Indian mobile number
 * beginning with 6, 7, 8, or 9.
 */
function isValidIndianMobile(value) {
  if (value === null || value === undefined) return false;
  const digits = normalizeIndianMobile(value);
  return /^[6-9][0-9]{9}$/.test(digits);
}

/**
 * Detects PostgreSQL unique_violation (23505) specifically for uq_customers_phone.
 * Unrelated unique constraint violations (e.g. customer_code) return false.
 */
function isUniquePhoneViolation(err) {
  if (!err || err.code !== '23505') return false;
  if (err.constraint === 'uq_customers_phone') return true;
  if (!err.constraint && String(err.detail || '').includes('(phone)=')) return true;
  return false;
}

module.exports = {
  normalizeIndianMobile,
  isValidIndianMobile,
  isUniquePhoneViolation
};
