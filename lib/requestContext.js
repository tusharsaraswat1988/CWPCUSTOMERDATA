/**
 * Request Correlation Context (Package F — OBS-01..04)
 * Propagates X-Request-Id and actor/org metadata across async boundaries.
 */
const crypto = require('crypto');
const { AsyncLocalStorage } = require('async_hooks');

const storage = new AsyncLocalStorage();
const SAFE_REQUEST_ID_RE = /^[a-zA-Z0-9._-]{8,64}$/;

function resolveRequestId(req) {
  const raw = req && req.headers && (req.headers['x-request-id'] || req.headers['X-Request-Id']);
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (SAFE_REQUEST_ID_RE.test(trimmed)) {
      return trimmed;
    }
  }
  return crypto.randomUUID();
}

function runWithContext(ctx, fn) {
  return storage.run({ ...ctx }, fn);
}

function getContext() {
  return storage.getStore() || {};
}

function setContextFields(fields = {}) {
  const store = storage.getStore();
  if (!store || !fields || typeof fields !== 'object') return;
  Object.assign(store, fields);
}

function getRequestId() {
  const store = storage.getStore();
  return (store && store.requestId) || null;
}

module.exports = {
  resolveRequestId,
  runWithContext,
  getContext,
  setContextFields,
  getRequestId
};
