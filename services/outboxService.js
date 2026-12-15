/**
 * Domain Outbox Events Foundation (Package G)
 * Defines the canonical outbox event envelope, lifecycle transitions, and retry backoff.
 * External integrations (WhatsApp BSP, Email/SMS, Gateway) remain strictly future phases.
 */
const crypto = require('crypto');
const requestContext = require('../lib/requestContext');

const OUTBOX_STATUSES = Object.freeze([
  'pending',
  'processing',
  'dispatched',
  'failed',
  'dead_letter'
]);

const MAX_OUTBOX_RETRIES = 5;

function buildOutboxEnvelope({
  aggregateType,
  aggregateId,
  eventType,
  businessUnitId = null,
  cityId = null,
  idempotencyKey = null,
  correlationId = null,
  payload = {}
}) {
  if (!aggregateType || !aggregateId || !eventType) {
    throw new Error('aggregateType, aggregateId, and eventType are required for outbox envelope');
  }

  return {
    id: crypto.randomUUID(),
    aggregateType: String(aggregateType).trim(),
    aggregateId: String(aggregateId).trim(),
    eventType: String(eventType).trim(),
    businessUnitId: businessUnitId || null,
    cityId: cityId || null,
    correlationId: correlationId || requestContext.getRequestId() || crypto.randomUUID(),
    idempotencyKey: idempotencyKey || null,
    payload: payload && typeof payload === 'object' ? payload : {},
    status: 'pending',
    retryCount: 0,
    nextRetryAt: new Date().toISOString(),
    createdAt: new Date().toISOString()
  };
}

function computeNextRetryAt(retryCount, baseDelayMs = 30000) {
  const safeCount = Math.max(0, Number(retryCount) || 0);
  const backoffMs = Math.min(baseDelayMs * Math.pow(2, safeCount), 3600 * 1000);
  return new Date(Date.now() + backoffMs).toISOString();
}

function evaluateFailureTransition(envelope, errorMessage = 'Unknown dispatch error') {
  const nextRetryCount = (Number(envelope.retryCount) || 0) + 1;
  const deadLetter = nextRetryCount >= MAX_OUTBOX_RETRIES;
  return {
    ...envelope,
    status: deadLetter ? 'dead_letter' : 'failed',
    retryCount: nextRetryCount,
    lastError: String(errorMessage || '').slice(0, 500),
    nextRetryAt: deadLetter ? null : computeNextRetryAt(nextRetryCount)
  };
}

module.exports = {
  OUTBOX_STATUSES,
  MAX_OUTBOX_RETRIES,
  buildOutboxEnvelope,
  computeNextRetryAt,
  evaluateFailureTransition
};
