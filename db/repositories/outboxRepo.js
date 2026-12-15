/**
 * Repository for domain_outbox_events (Package G)
 * Supports transactional outbox enqueueing within originating domain transactions.
 */
const db = require('../index');

async function isOutboxTableReady(client = null) {
  const runner = client || db;
  const res = await runner.query(`SELECT to_regclass('public.domain_outbox_events') IS NOT NULL AS exists`);
  return !!(res.rows[0] && res.rows[0].exists);
}

async function enqueueEvent(envelope, client = null) {
  const runner = client || db;
  const res = await runner.query(
    `INSERT INTO public.domain_outbox_events (
       id, aggregate_type, aggregate_id, event_type, business_unit_id, city_id,
       correlation_id, idempotency_key, payload, status, retry_count, next_retry_at
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,$11,$12)
     RETURNING *`,
    [
      envelope.id,
      envelope.aggregateType,
      envelope.aggregateId,
      envelope.eventType,
      envelope.businessUnitId || null,
      envelope.cityId || null,
      envelope.correlationId || null,
      envelope.idempotencyKey || null,
      JSON.stringify(envelope.payload || {}),
      envelope.status || 'pending',
      envelope.retryCount || 0,
      envelope.nextRetryAt || new Date().toISOString()
    ]
  );
  return res.rows[0] || null;
}

async function listPendingEvents(limit = 50, client = null) {
  const runner = client || db;
  const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 200);
  const res = await runner.query(
    `SELECT * FROM public.domain_outbox_events
     WHERE status IN ('pending', 'failed')
       AND next_retry_at <= CURRENT_TIMESTAMP
     ORDER BY created_at ASC
     LIMIT $1`,
    [safeLimit]
  );
  return res.rows;
}

async function markDispatched(id, client = null) {
  const runner = client || db;
  const res = await runner.query(
    `UPDATE public.domain_outbox_events
     SET status = 'dispatched', dispatched_at = CURRENT_TIMESTAMP
     WHERE id = $1
     RETURNING *`,
    [id]
  );
  return res.rows[0] || null;
}

async function markFailed(id, nextState, client = null) {
  const runner = client || db;
  const res = await runner.query(
    `UPDATE public.domain_outbox_events
     SET status = $2, retry_count = $3, last_error = $4, next_retry_at = $5
     WHERE id = $1
     RETURNING *`,
    [id, nextState.status, nextState.retryCount, nextState.lastError || null, nextState.nextRetryAt || null]
  );
  return res.rows[0] || null;
}

module.exports = {
  isOutboxTableReady,
  enqueueEvent,
  listPendingEvents,
  markDispatched,
  markFailed
};
