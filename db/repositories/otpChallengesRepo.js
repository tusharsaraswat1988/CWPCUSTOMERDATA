/**
 * Repository for public.otp_challenges (Phase 5 OTP Engine)
 */
'use strict';

const defaultDb = require('../index');

function createOtpChallengesRepo({ db = defaultDb } = {}) {
  async function createChallenge(challenge, client = null) {
    const runner = client || db;
    const res = await runner.query(
      `INSERT INTO public.otp_challenges (
         id, purpose, mobile_masked, mobile_hash, otp_hash,
         business_unit_id, city_id, dispatch_group_id, parent_challenge_id,
         status, attempt_count, max_attempts, resend_count,
         cooldown_until, expires_at, client_ip_masked, client_ip_hash, correlation_id
       ) VALUES (
         COALESCE($1::uuid, gen_random_uuid()), $2, $3, $4, $5,
         $6, $7, $8, $9,
         $10, $11, $12, $13,
         $14, $15, $16, $17, $18
       ) RETURNING *`,
      [
        challenge.id || null,
        challenge.purpose,
        challenge.mobileMasked,
        challenge.mobileHash,
        challenge.otpHash,
        challenge.businessUnitId || null,
        challenge.cityId || null,
        challenge.dispatchGroupId,
        challenge.parentChallengeId || null,
        challenge.status || 'active',
        challenge.attemptCount || 0,
        challenge.maxAttempts || 5,
        challenge.resendCount || 0,
        challenge.cooldownUntil,
        challenge.expiresAt,
        challenge.clientIpMasked || null,
        challenge.clientIpHash || null,
        challenge.correlationId || null,
      ]
    );
    return res.rows[0];
  }

  async function findById(id, { forUpdate = false } = {}, client = null) {
    const runner = client || db;
    const lock = forUpdate ? 'FOR UPDATE' : '';
    const res = await runner.query(
      `SELECT * FROM public.otp_challenges WHERE id = $1 LIMIT 1 ${lock}`,
      [id]
    );
    return res.rows[0] || null;
  }

  async function findLatestForMobileAndPurpose({ mobileHash, purpose, forUpdate = false }, client = null) {
    const runner = client || db;
    const lock = forUpdate ? 'FOR UPDATE' : '';
    const res = await runner.query(
      `SELECT * FROM public.otp_challenges
       WHERE mobile_hash = $1 AND purpose = $2
       ORDER BY created_at DESC, id DESC
       LIMIT 1 ${lock}`,
      [mobileHash, purpose]
    );
    return res.rows[0] || null;
  }

  async function supersedeActiveChallenges({ mobileHash, purpose }, client = null) {
    const runner = client || db;
    const res = await runner.query(
      `UPDATE public.otp_challenges
       SET status = 'superseded', updated_at = CURRENT_TIMESTAMP
       WHERE mobile_hash = $1 AND purpose = $2 AND status = 'active'
       RETURNING id`,
      [mobileHash, purpose]
    );
    return res.rows;
  }

  async function countRecentByMobile(mobileHash, windowSeconds = 3600, client = null) {
    const runner = client || db;
    const res = await runner.query(
      `SELECT COUNT(*)::int AS cnt
       FROM public.otp_challenges
       WHERE mobile_hash = $1
         AND created_at > CURRENT_TIMESTAMP - ($2 || ' seconds')::interval`,
      [mobileHash, String(Math.max(1, Number(windowSeconds) || 3600))]
    );
    return Number(res.rows[0]?.cnt || 0);
  }

  async function countRecentByIp(ipHash, windowSeconds = 3600, client = null) {
    const runner = client || db;
    if (!ipHash) return 0;
    const res = await runner.query(
      `SELECT COUNT(*)::int AS cnt
       FROM public.otp_challenges
       WHERE client_ip_hash = $1
         AND created_at > CURRENT_TIMESTAMP - ($2 || ' seconds')::interval`,
      [ipHash, String(Math.max(1, Number(windowSeconds) || 3600))]
    );
    return Number(res.rows[0]?.cnt || 0);
  }

  async function recordFailedAttempt(id, { lockOnMax = true } = {}, client = null) {
    const runner = client || db;
    const res = await runner.query(
      `UPDATE public.otp_challenges
       SET attempt_count = LEAST(attempt_count + 1, max_attempts),
           status = CASE
             WHEN $2 AND attempt_count + 1 >= max_attempts THEN 'locked'
             ELSE status
           END,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $1
       RETURNING *`,
      [id, Boolean(lockOnMax)]
    );
    return res.rows[0] || null;
  }

  async function markVerifiedAndConsumed(id, client = null) {
    const runner = client || db;
    const res = await runner.query(
      `UPDATE public.otp_challenges
       SET status = 'verified',
           verified_at = CURRENT_TIMESTAMP,
           consumed_at = CURRENT_TIMESTAMP,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $1 AND status = 'active' AND consumed_at IS NULL
       RETURNING *`,
      [id]
    );
    return res.rows[0] || null;
  }

  async function markExpired(id, client = null) {
    const runner = client || db;
    const res = await runner.query(
      `UPDATE public.otp_challenges
       SET status = 'expired', updated_at = CURRENT_TIMESTAMP
       WHERE id = $1 AND status = 'active'
       RETURNING *`,
      [id]
    );
    return res.rows[0] || null;
  }

  return {
    createChallenge,
    findById,
    findLatestForMobileAndPurpose,
    supersedeActiveChallenges,
    countRecentByMobile,
    countRecentByIp,
    recordFailedAttempt,
    markVerifiedAndConsumed,
    markExpired,
  };
}

module.exports = {
  createOtpChallengesRepo,
  ...createOtpChallengesRepo(),
};
