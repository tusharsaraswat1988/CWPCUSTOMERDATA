/**
 * Repository for Persistent Auth Rate Limits & CAPTCHA Nonces (Package E — S-13)
 * Backed by proposed public.auth_rate_limits table (050a).
 * Fails closed when DB is unavailable in persistent mode.
 */
const db = require('../index');

async function isRateLimitsTableReady(client = null) {
  const runner = client || db;
  const res = await runner.query(`SELECT to_regclass('public.auth_rate_limits') IS NOT NULL AS exists`);
  return !!(res.rows[0] && res.rows[0].exists);
}

async function getBucket(bucketKey, client = null) {
  const runner = client || db;
  const res = await runner.query(
    `SELECT * FROM public.auth_rate_limits
     WHERE bucket_key = $1 AND expires_at > CURRENT_TIMESTAMP
     LIMIT 1`,
    [bucketKey]
  );
  return res.rows[0] || null;
}

async function upsertBucket({
  bucketKey,
  bucketType,
  attemptCount,
  firstFailAt,
  windowStart,
  lockedUntil = null,
  recentlyLocked = false,
  expiresAt,
  metadata = null
}, client = null) {
  const runner = client || db;
  const res = await runner.query(
    `INSERT INTO public.auth_rate_limits (
       bucket_key, bucket_type, attempt_count, first_fail_at, window_start,
       locked_until, recently_locked, expires_at, metadata, updated_at
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, CURRENT_TIMESTAMP)
     ON CONFLICT (bucket_key) DO UPDATE SET
       attempt_count = EXCLUDED.attempt_count,
       first_fail_at = EXCLUDED.first_fail_at,
       window_start = EXCLUDED.window_start,
       locked_until = EXCLUDED.locked_until,
       recently_locked = EXCLUDED.recently_locked,
       expires_at = EXCLUDED.expires_at,
       metadata = COALESCE(EXCLUDED.metadata, public.auth_rate_limits.metadata),
       updated_at = CURRENT_TIMESTAMP
     RETURNING *`,
    [
      bucketKey,
      bucketType,
      attemptCount,
      firstFailAt,
      windowStart,
      lockedUntil,
      recentlyLocked,
      expiresAt,
      metadata ? JSON.stringify(metadata) : null
    ]
  );
  return res.rows[0] || null;
}

async function incrementBucketAttempt({
  bucketKey,
  bucketType,
  maxFails,
  cooldownMs,
  windowResetMs = cooldownMs * 2,
  ttlMs = cooldownMs * 3
}, client = null) {
  const runner = client || db;
  const res = await runner.query(
    `INSERT INTO public.auth_rate_limits (
       bucket_key, bucket_type, attempt_count, first_fail_at, window_start,
       locked_until, recently_locked, expires_at, updated_at
     ) VALUES (
       $1, $2, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP,
       CASE WHEN 1 >= $3 THEN CURRENT_TIMESTAMP + ($4 * INTERVAL '1 millisecond') ELSE NULL END,
       (1 >= $3),
       CURRENT_TIMESTAMP + ($6 * INTERVAL '1 millisecond'),
       CURRENT_TIMESTAMP
     )
     ON CONFLICT (bucket_key) DO UPDATE SET
       attempt_count = CASE
         WHEN public.auth_rate_limits.expires_at <= CURRENT_TIMESTAMP
           OR public.auth_rate_limits.first_fail_at < CURRENT_TIMESTAMP - ($5 * INTERVAL '1 millisecond')
         THEN 1
         ELSE public.auth_rate_limits.attempt_count + 1
       END,
       first_fail_at = CASE
         WHEN public.auth_rate_limits.expires_at <= CURRENT_TIMESTAMP
           OR public.auth_rate_limits.first_fail_at < CURRENT_TIMESTAMP - ($5 * INTERVAL '1 millisecond')
         THEN CURRENT_TIMESTAMP
         ELSE public.auth_rate_limits.first_fail_at
       END,
       window_start = CURRENT_TIMESTAMP,
       locked_until = CASE
         WHEN (
           CASE
             WHEN public.auth_rate_limits.expires_at <= CURRENT_TIMESTAMP
               OR public.auth_rate_limits.first_fail_at < CURRENT_TIMESTAMP - ($5 * INTERVAL '1 millisecond')
             THEN 1
             ELSE public.auth_rate_limits.attempt_count + 1
           END
         ) >= $3 THEN CURRENT_TIMESTAMP + ($4 * INTERVAL '1 millisecond')
         ELSE NULL
       END,
       recently_locked = CASE
         WHEN (
           CASE
             WHEN public.auth_rate_limits.expires_at <= CURRENT_TIMESTAMP
               OR public.auth_rate_limits.first_fail_at < CURRENT_TIMESTAMP - ($5 * INTERVAL '1 millisecond')
             THEN 1
             ELSE public.auth_rate_limits.attempt_count + 1
           END
         ) >= $3 THEN TRUE
         ELSE public.auth_rate_limits.recently_locked
       END,
       expires_at = CURRENT_TIMESTAMP + ($6 * INTERVAL '1 millisecond'),
       updated_at = CURRENT_TIMESTAMP
     RETURNING *`,
    [bucketKey, bucketType, maxFails, cooldownMs, windowResetMs, ttlMs]
  );
  return res.rows[0] || null;
}

async function incrementAuthRateLimitAttempt({
  bucketKey,
  bucketType,
  maxFails,
  cooldownMs,
  windowResetMs = cooldownMs * 2,
  ttlMs = cooldownMs * 3
}, client = null) {
  const runner = client || db;
  const res = await runner.query(
    `INSERT INTO public.auth_rate_limits (
       bucket_key, bucket_type, attempt_count, first_fail_at, window_start,
       locked_until, recently_locked, expires_at, updated_at
     ) VALUES (
       $1, $2, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP,
       CASE WHEN 1 >= $3 THEN CURRENT_TIMESTAMP + ($4 * INTERVAL '1 millisecond') ELSE NULL END,
       (1 >= $3),
       CURRENT_TIMESTAMP + ($6 * INTERVAL '1 millisecond'),
       CURRENT_TIMESTAMP
     )
     ON CONFLICT (bucket_key) DO UPDATE SET
       attempt_count = CASE
         WHEN public.auth_rate_limits.expires_at <= CURRENT_TIMESTAMP
           OR public.auth_rate_limits.first_fail_at < CURRENT_TIMESTAMP - ($5 * INTERVAL '1 millisecond')
         THEN 1
         WHEN public.auth_rate_limits.locked_until IS NOT NULL
           AND public.auth_rate_limits.locked_until <= CURRENT_TIMESTAMP
         THEN GREATEST(1, FLOOR($3::numeric / 2)::int)
         WHEN public.auth_rate_limits.locked_until IS NOT NULL
           AND public.auth_rate_limits.locked_until > CURRENT_TIMESTAMP
         THEN public.auth_rate_limits.attempt_count
         ELSE public.auth_rate_limits.attempt_count + 1
       END,
       first_fail_at = CASE
         WHEN public.auth_rate_limits.expires_at <= CURRENT_TIMESTAMP
           OR public.auth_rate_limits.first_fail_at < CURRENT_TIMESTAMP - ($5 * INTERVAL '1 millisecond')
         THEN CURRENT_TIMESTAMP
         ELSE public.auth_rate_limits.first_fail_at
       END,
       window_start = CURRENT_TIMESTAMP,
       locked_until = CASE
         WHEN public.auth_rate_limits.locked_until IS NOT NULL
           AND public.auth_rate_limits.locked_until > CURRENT_TIMESTAMP
           AND public.auth_rate_limits.expires_at > CURRENT_TIMESTAMP
         THEN public.auth_rate_limits.locked_until
         WHEN (
           CASE
             WHEN public.auth_rate_limits.expires_at <= CURRENT_TIMESTAMP
               OR public.auth_rate_limits.first_fail_at < CURRENT_TIMESTAMP - ($5 * INTERVAL '1 millisecond')
             THEN 1
             WHEN public.auth_rate_limits.locked_until IS NOT NULL
               AND public.auth_rate_limits.locked_until <= CURRENT_TIMESTAMP
             THEN GREATEST(1, FLOOR($3::numeric / 2)::int)
             ELSE public.auth_rate_limits.attempt_count + 1
           END
         ) >= $3 THEN CURRENT_TIMESTAMP + ($4 * INTERVAL '1 millisecond')
         ELSE NULL
       END,
       recently_locked = CASE
         WHEN public.auth_rate_limits.expires_at <= CURRENT_TIMESTAMP
           OR public.auth_rate_limits.first_fail_at < CURRENT_TIMESTAMP - ($5 * INTERVAL '1 millisecond')
         THEN (1 >= $3)
         WHEN public.auth_rate_limits.locked_until IS NOT NULL
           AND public.auth_rate_limits.locked_until <= CURRENT_TIMESTAMP
         THEN TRUE
         WHEN (public.auth_rate_limits.attempt_count + 1) >= $3
         THEN TRUE
         ELSE public.auth_rate_limits.recently_locked
       END,
       expires_at = CURRENT_TIMESTAMP + ($6 * INTERVAL '1 millisecond'),
       updated_at = CURRENT_TIMESTAMP
     RETURNING *`,
    [bucketKey, bucketType, maxFails, cooldownMs, windowResetMs, ttlMs]
  );
  return res.rows[0] || null;
}

async function checkAndIncrementFixedWindow({
  bucketKey,
  bucketType,
  windowMs,
  ttlMs = windowMs * 2
}, client = null) {
  const runner = client || db;
  const res = await runner.query(
    `INSERT INTO public.auth_rate_limits (
       bucket_key, bucket_type, attempt_count, first_fail_at, window_start,
       locked_until, recently_locked, expires_at, updated_at
     ) VALUES (
       $1, $2, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP,
       NULL, FALSE, CURRENT_TIMESTAMP + ($4 * INTERVAL '1 millisecond'), CURRENT_TIMESTAMP
     )
     ON CONFLICT (bucket_key) DO UPDATE SET
       attempt_count = CASE
         WHEN public.auth_rate_limits.expires_at <= CURRENT_TIMESTAMP
           OR public.auth_rate_limits.window_start < CURRENT_TIMESTAMP - ($3 * INTERVAL '1 millisecond')
         THEN 1
         ELSE public.auth_rate_limits.attempt_count + 1
       END,
       first_fail_at = CASE
         WHEN public.auth_rate_limits.expires_at <= CURRENT_TIMESTAMP
           OR public.auth_rate_limits.window_start < CURRENT_TIMESTAMP - ($3 * INTERVAL '1 millisecond')
         THEN CURRENT_TIMESTAMP
         ELSE public.auth_rate_limits.first_fail_at
       END,
       window_start = CASE
         WHEN public.auth_rate_limits.expires_at <= CURRENT_TIMESTAMP
           OR public.auth_rate_limits.window_start < CURRENT_TIMESTAMP - ($3 * INTERVAL '1 millisecond')
         THEN CURRENT_TIMESTAMP
         ELSE public.auth_rate_limits.window_start
       END,
       expires_at = CURRENT_TIMESTAMP + ($4 * INTERVAL '1 millisecond'),
       updated_at = CURRENT_TIMESTAMP
     RETURNING *`,
    [bucketKey, bucketType, windowMs, ttlMs]
  );
  return res.rows[0] || null;
}

async function reserveNonce({
  bucketKey,
  bucketType = 'nonce',
  ttlMs = 10 * 60 * 1000,
  metadata = null
}, client = null) {
  const runner = client || db;
  const res = await runner.query(
    `INSERT INTO public.auth_rate_limits (
       bucket_key, bucket_type, attempt_count, first_fail_at, window_start,
       locked_until, recently_locked, expires_at, metadata, updated_at
     ) VALUES (
       $1, $2, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP,
       NULL, FALSE, CURRENT_TIMESTAMP + ($3 * INTERVAL '1 millisecond'), $4::jsonb, CURRENT_TIMESTAMP
     )
     ON CONFLICT (bucket_key) DO UPDATE SET
       attempt_count = 1,
       first_fail_at = CURRENT_TIMESTAMP,
       window_start = CURRENT_TIMESTAMP,
       expires_at = CURRENT_TIMESTAMP + ($3 * INTERVAL '1 millisecond'),
       metadata = COALESCE(EXCLUDED.metadata, public.auth_rate_limits.metadata),
       updated_at = CURRENT_TIMESTAMP
     WHERE public.auth_rate_limits.expires_at <= CURRENT_TIMESTAMP
     RETURNING *`,
    [bucketKey, bucketType, ttlMs, metadata ? JSON.stringify(metadata) : null]
  );
  return res.rows.length > 0;
}

async function consumeBucketOnce(bucketKey, client = null) {
  const runner = client || db;
  const res = await runner.query(
    `DELETE FROM public.auth_rate_limits
     WHERE bucket_key = $1 AND expires_at > CURRENT_TIMESTAMP
     RETURNING *`,
    [bucketKey]
  );
  return res.rows[0] || null;
}

async function deleteBucket(bucketKey, client = null) {
  const runner = client || db;
  await runner.query(`DELETE FROM public.auth_rate_limits WHERE bucket_key = $1`, [bucketKey]);
}

async function purgeExpired(client = null) {
  const runner = client || db;
  const res = await runner.query(`DELETE FROM public.auth_rate_limits WHERE expires_at <= CURRENT_TIMESTAMP`);
  return res.rowCount || 0;
}

module.exports = {
  isRateLimitsTableReady,
  getBucket,
  upsertBucket,
  incrementBucketAttempt,
  incrementAuthRateLimitAttempt,
  checkAndIncrementFixedWindow,
  reserveNonce,
  consumeBucketOnce,
  deleteBucket,
  purgeExpired
};
