/**
 * Transactional PostgreSQL Idempotency Helper (Billing v2.3 §9.3)
 *
 * Enforces mandatory Idempotency-Key across all §9.3 mutations, scoped by
 * (operationName, scopeId, idempotencyKey), with payload hash verification
 * (409 IDEMPOTENCY_KEY_PAYLOAD_MISMATCH) and rollback-safe persistence inside
 * the caller's PostgreSQL transaction.
 */
'use strict';

const { hashRequestPayload } = require('./idempotencyService');

function makeIdempError(message, statusCode, code) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  return err;
}

function extractIdempotencyKey(req, body = {}) {
  const hdr = req && req.headers
    ? (req.headers['idempotency-key'] || req.headers['x-idempotency-key'] || null)
    : null;
  const raw = hdr || (body && body.idempotencyKey) || null;
  return raw ? String(raw).trim() : null;
}

function requireIdempotencyKey(req, body = {}) {
  const key = extractIdempotencyKey(req, body);
  if (!key) {
    throw makeIdempError(
      'Idempotency-Key header or idempotencyKey body field is required for this mutation',
      400,
      'IDEMPOTENCY_KEY_REQUIRED'
    );
  }
  if (key.length > 160) {
    throw makeIdempError('Idempotency-Key must be at most 160 characters', 400, 'VALIDATION_ERROR');
  }
  return key;
}

/**
 * Executes a transactional handler inside client with DB-backed idempotency.
 * Uses pg_advisory_xact_lock on (scope, key) so concurrent identical requests
 * serialize cleanly before acquiring sequence or balance locks.
 */
async function runWithDbIdempotency(client, {
  operation,
  scopeId = 'global',
  idempotencyKey,
  payload,
  statusCode = 200,
  ttlHours = 24,
  handler,
}) {
  if (!idempotencyKey || !String(idempotencyKey).trim()) {
    throw makeIdempError(
      'Idempotency-Key header or idempotencyKey body field is required for this mutation',
      400,
      'IDEMPOTENCY_KEY_REQUIRED'
    );
  }

  const normalizedKey = String(idempotencyKey).trim();
  const fullScope = `${String(operation)}:${String(scopeId || 'global')}`;
  const requestHash = hashRequestPayload(payload === undefined ? null : payload);

  // Serialize concurrent requests for the exact (scope, key) within transaction
  await client.query(
    `SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))`,
    [fullScope, normalizedKey]
  );

  const existingRes = await client.query(
    `SELECT request_hash, status, response_status, response_body
     FROM public.idempotency_keys
     WHERE scope = $1 AND idempotency_key = $2 AND expires_at > CURRENT_TIMESTAMP
     LIMIT 1`,
    [fullScope, normalizedKey]
  );

  if (existingRes.rows[0]) {
    const existing = existingRes.rows[0];
    if (String(existing.request_hash).trim() !== requestHash) {
      throw makeIdempError(
        'Idempotency-Key reused with a different request payload',
        409,
        'IDEMPOTENCY_KEY_PAYLOAD_MISMATCH'
      );
    }
    if (existing.status === 'completed') {
      const body = existing.response_body && typeof existing.response_body === 'object'
        ? { ...existing.response_body, idempotentReplay: true }
        : existing.response_body;
      return {
        replayed: true,
        statusCode: existing.response_status || statusCode,
        body,
      };
    }
  }

  const result = await handler();

  await client.query(
    `INSERT INTO public.idempotency_keys (
       scope, idempotency_key, request_hash, status, response_status, response_body, expires_at
     ) VALUES ($1, $2, $3, 'completed', $4, $5::jsonb, CURRENT_TIMESTAMP + ($6 || ' hours')::interval)
     ON CONFLICT (scope, idempotency_key) DO UPDATE SET
       request_hash = EXCLUDED.request_hash,
       status = 'completed',
       response_status = EXCLUDED.response_status,
       response_body = EXCLUDED.response_body,
       expires_at = EXCLUDED.expires_at`,
    [
      fullScope,
      normalizedKey,
      requestHash,
      statusCode,
      JSON.stringify(result === undefined ? null : result),
      String(ttlHours),
    ]
  );

  return {
    replayed: false,
    statusCode,
    body: result,
  };
}

module.exports = {
  extractIdempotencyKey,
  requireIdempotencyKey,
  runWithDbIdempotency,
};
