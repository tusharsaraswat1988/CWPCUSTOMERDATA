/**
 * Idempotency Foundation (Package G)
 * Provides deterministic request hashing, conflict detection, and replay semantics
 * for idempotency_keys (works with an injected store or DB repo).
 */
const crypto = require('crypto');

function hashRequestPayload(payload) {
  const canonical = stableStringify(payload === undefined ? null : payload);
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

function stableStringify(value) {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(',')}]`;
  }
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(',')}}`;
}

function createInMemoryIdempotencyStore() {
  const records = new Map();
  return {
    async find({ scope, key }) {
      const rec = records.get(`${scope}:${key}`) || null;
      if (!rec) return null;
      if (rec.expiresAt && new Date(rec.expiresAt).getTime() <= Date.now()) {
        records.delete(`${scope}:${key}`);
        return null;
      }
      return rec;
    },
    async save({ scope, key, requestHash, status, responseStatus, responseBody, expiresAt }) {
      const composite = `${scope}:${key}`;
      const existing = records.get(composite);
      if (existing && existing.requestHash !== requestHash) {
        const err = new Error('Idempotency key reused with a different request payload');
        err.statusCode = 409;
        err.code = 'IDEMPOTENCY_CONFLICT';
        throw err;
      }
      const record = { scope, key, requestHash, status, responseStatus, responseBody, expiresAt };
      records.set(composite, record);
      return record;
    }
  };
}

const inFlightExecutions = new Map();

async function executeIdempotent({ scope, key, payload, store, ttlMs = 24 * 60 * 60 * 1000, handler }) {
  if (!key || typeof key !== 'string' || !key.trim()) {
    const data = await handler();
    return { replayed: false, data };
  }
  const normalizedKey = key.trim();
  const compositeKey = `${scope}:${normalizedKey}`;
  const requestHash = hashRequestPayload(payload);

  const existing = await store.find({ scope, key: normalizedKey });
  if (existing) {
    if (existing.requestHash !== requestHash) {
      const err = new Error('Idempotency key conflict: payload differs from original request');
      err.statusCode = 409;
      err.code = 'IDEMPOTENCY_CONFLICT';
      throw err;
    }
    if (existing.status === 'completed') {
      return {
        replayed: true,
        status: existing.responseStatus || 200,
        data: existing.responseBody
      };
    }
  }

  // Coalesce concurrent in-flight calls with the same (scope, key)
  if (inFlightExecutions.has(compositeKey)) {
    const inFlight = inFlightExecutions.get(compositeKey);
    if (inFlight.requestHash !== requestHash) {
      const err = new Error('Idempotency key conflict: concurrent payload differs from original request');
      err.statusCode = 409;
      err.code = 'IDEMPOTENCY_CONFLICT';
      throw err;
    }
    const data = await inFlight.promise;
    return { replayed: true, status: 200, data };
  }

  const execPromise = (async () => {
    const result = await handler();
    await store.save({
      scope,
      key: normalizedKey,
      requestHash,
      status: 'completed',
      responseStatus: 200,
      responseBody: result,
      expiresAt: new Date(Date.now() + ttlMs).toISOString()
    });
    return result;
  })();

  inFlightExecutions.set(compositeKey, { requestHash, promise: execPromise });
  try {
    const data = await execPromise;
    return { replayed: false, data };
  } finally {
    inFlightExecutions.delete(compositeKey);
  }
}

module.exports = {
  hashRequestPayload,
  createInMemoryIdempotencyStore,
  executeIdempotent
};
