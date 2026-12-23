/**
 * CWP Communication Center — Provider Adapter Base Contract & Error Classification
 */
'use strict';

const crypto = require('crypto');

const ADAPTER_OUTCOMES = Object.freeze({
  PROVIDER_ACCEPTED: 'provider_accepted',
  SUBMITTED: 'submitted',
  DELIVERED: 'delivered',
  TRANSIENT_FAILURE: 'transient_failure',
  PERMANENT_FAILURE: 'permanent_failure',
  UNCERTAIN_ACCEPTANCE: 'uncertain_acceptance',
});

function classifyHttpError(statusCode, code = '') {
  const status = Number(statusCode || 0);
  const c = String(code || '').toUpperCase();
  if (c === 'ETIMEDOUT' || c === 'ESOCKETTIMEDOUT' || c === 'ECONNRESET' || c === 'ABORT_ERR' || status === 504) {
    return { classification: 'uncertain_acceptance', retryable: false, uncertainAcceptance: true };
  }
  if (status === 429 || status === 500 || status === 502 || status === 503 || c === 'ECONNREFUSED' || c === 'ENOTFOUND') {
    return { classification: 'transient_failure', retryable: true, uncertainAcceptance: false };
  }
  if (status >= 400 && status < 500) {
    return { classification: 'permanent_failure', retryable: false, uncertainAcceptance: false };
  }
  return { classification: 'transient_failure', retryable: true, uncertainAcceptance: false };
}

function verifyHmacSha256Signature(rawBody, signatureHeader, secret, prefix = '') {
  if (!secret || !signatureHeader) return false;
  const raw = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(String(rawBody || ''), 'utf8');
  const expected = prefix + crypto.createHmac('sha256', String(secret)).update(raw).digest('hex');
  const supplied = String(signatureHeader).trim();
  const bufA = Buffer.from(expected, 'utf8');
  const bufB = Buffer.from(supplied, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

module.exports = {
  ADAPTER_OUTCOMES,
  classifyHttpError,
  verifyHmacSha256Signature,
};
