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

function createPgIdempotencyStore({ db } = {}) {
  return {
    async find({ scope, key }) {
      if (!db || typeof db.isConfigured !== 'function' || !db.isConfigured()) return null;
      const r = await db.query(
        `SELECT scope, idempotency_key AS key, request_hash AS "requestHash",
                status, response_status AS "responseStatus", response_body AS "responseBody",
                expires_at AS "expiresAt"
         FROM public.idempotency_keys
         WHERE scope = $1 AND idempotency_key = $2 AND expires_at > CURRENT_TIMESTAMP
         LIMIT 1`,
        [String(scope), String(key)]
      );
      return r.rows[0] || null;
    },
    async save({ scope, key, requestHash, status, responseStatus, responseBody, expiresAt }) {
      if (!db || typeof db.isConfigured !== 'function' || !db.isConfigured()) return null;
      const existingRes = await db.query(
        `SELECT request_hash FROM public.idempotency_keys WHERE scope = $1 AND idempotency_key = $2 LIMIT 1`,
        [String(scope), String(key)]
      );
      if (existingRes.rows[0] && existingRes.rows[0].request_hash !== requestHash) {
        const err = new Error('Idempotency key reused with a different request payload');
        err.statusCode = 409;
        err.code = 'IDEMPOTENCY_CONFLICT';
        throw err;
      }
      const r = await db.query(
        `INSERT INTO public.idempotency_keys (
           scope, idempotency_key, request_hash, status, response_status, response_body, expires_at
         ) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::timestamptz)
         ON CONFLICT (scope, idempotency_key) DO UPDATE SET
           status = EXCLUDED.status,
           response_status = EXCLUDED.response_status,
           response_body = EXCLUDED.response_body,
           expires_at = EXCLUDED.expires_at
         RETURNING scope, idempotency_key AS key, request_hash AS "requestHash", status, response_status AS "responseStatus", response_body AS "responseBody", expires_at AS "expiresAt"`,
        [
          String(scope),
          String(key),
          requestHash,
          status || 'completed',
          responseStatus || 200,
          JSON.stringify(responseBody === undefined ? null : responseBody),
          expiresAt || new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()
        ]
      );
      return r.rows[0] || null;
    }
  };
}

module.exports = {
  hashRequestPayload,
  createInMemoryIdempotencyStore,
  createPgIdempotencyStore,
  executeIdempotent
};
