/**
 * CWP Communication Center — OTP Engine (Phase 5 + OTP-RETRY-01 Option A)
 *
 * Enforces:
 * - Zero automatic same-channel OTP retries (`retry_budget = 0`)
 * - No sequential fallback; universal parallel delivery across all currently enabled OTP channels
 * - Customer-requested Resend OTP creates a NEW explicit dispatch group & challenge
 * - 60-second resend cooldown, 5-minute default expiry, max 5 verification attempts, single-use consumption
 * - Per-mobile and per-IP hourly rate limits
 * - Emergency shutdown check (DB communication_security_state + env COMM_OTP_EMERGENCY_SHUTDOWN)
 * - ZERO OTP plaintext in logs, DB payload_redacted, or audit_logs
 */
'use strict';

const crypto = require('crypto');
const defaultDb = require('../../db');
const defaultCommRepo = require('../../db/repositories/communicationRepo');
const defaultOtpRepo = require('../../db/repositories/otpChallengesRepo');
const auditLogsRepo = require('../../db/repositories/auditLogsRepo');
const { createCommunicationEngineService } = require('./communicationEngineService');
const commCrypto = require('./commCrypto');
const commEnvConfig = require('../../lib/commEnvConfig');
const { normalizeIndianMobile, isValidIndianMobile } = require('../../utils/phoneUtils');
const logger = require('../../lib/logger');

function createHttpError(message, statusCode, code, details = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  if (details) err.details = details;
  return err;
}

function createOtpService({
  db = defaultDb,
  commRepo = defaultCommRepo,
  otpRepo = defaultOtpRepo,
  engineService = null,
} = {}) {
  const engine = engineService || createCommunicationEngineService({ db, commRepo });

  async function resolveOtpPolicy(env = process.env, client = null) {
    const envCfg = commEnvConfig.readCommEnvConfig(env);
    const secState = await commRepo.getSecurityState('global_otp', client);
    return {
      otpEnabled: envCfg.otp.enabled || Boolean(secState),
      emergencyShutdown: envCfg.otp.emergencyShutdown || Boolean(secState && secState.otp_emergency_shutdown),
      shutdownReason: secState?.shutdown_reason || (envCfg.otp.emergencyShutdown ? 'Environment emergency shutdown active' : null),
      expirySeconds: Number(secState?.otp_expiry_seconds ?? envCfg.otp.expirySeconds),
      cooldownSeconds: Number(secState?.otp_cooldown_seconds ?? envCfg.otp.resendCooldownSeconds),
      maxAttempts: Math.min(Number(secState?.max_verify_attempts ?? envCfg.otp.maxVerifyAttempts), 5),
      mobileRateLimitPerHour: Number(secState?.max_otp_per_mobile_hour ?? envCfg.otp.mobileRateLimitPerHour),
      ipRateLimitPerHour: Number(secState?.max_otp_per_ip_hour ?? envCfg.otp.ipRateLimitPerHour),
    };
  }

  function validateAndNormalizeMobile(rawMobile) {
    const normalized = normalizeIndianMobile(rawMobile);
    if (!normalized || !isValidIndianMobile(normalized)) {
      throw createHttpError('Valid 10-digit Indian mobile number is required', 400, 'INVALID_MOBILE');
    }
    return normalized;
  }

  async function issueOtpChallenge({
    mobile,
    purpose = 'otp.verification',
    isResend = false,
    parentChallengeId = null,
    businessUnitId = null,
    cityId = null,
    recipientType = 'customer',
    recipientId = null,
    recipientName = null,
    email = null,
    language = 'en',
    clientIp = 'unknown',
    correlationId = null,
    env = process.env,
    forceEngineForTest = false,
  }) {
    const cleanMobile = validateAndNormalizeMobile(mobile);
    const cleanPurpose = String(purpose || 'otp.verification').trim();
    const messageType = ['otp.verification', 'otp.login', 'otp.step_up'].includes(cleanPurpose)
      ? cleanPurpose
      : 'otp.verification';

    const policy = await resolveOtpPolicy(env);
    if (policy.emergencyShutdown) {
      await auditLogsRepo.logChange({
        entityType: 'otp_challenge',
        entityId: commCrypto.hashIdentifier(cleanMobile),
        action: 'otp_blocked_emergency_shutdown',
        changedBy: 'otp_engine',
        afterState: { purpose: cleanPurpose, mobileMasked: commCrypto.maskMobile(cleanMobile) },
        ipAddress: commCrypto.maskIp(clientIp),
      }).catch(() => {});
      throw createHttpError(
        policy.shutdownReason || 'OTP service is temporarily suspended under emergency shutdown',
        503,
        'OTP_EMERGENCY_SHUTDOWN'
      );
    }

    const mobileHash = commCrypto.hashIdentifier(cleanMobile, env);
    const mobileMasked = commCrypto.maskMobile(cleanMobile);
    const ipHash = clientIp && clientIp !== 'unknown' ? commCrypto.hashIdentifier(clientIp, env) : null;
    const ipMasked = commCrypto.maskIp(clientIp);
    const corrId = correlationId || crypto.randomUUID();
    const dispatchGroupId = crypto.randomUUID(); // Always a fresh dispatch group (OTP-RETRY-01)
    const otpPlain = String(crypto.randomInt(100000, 1000000));
    const otpHash = commCrypto.hashOtpCode(otpPlain, null, env);

    const nowMs = Date.now();
    const cooldownUntil = new Date(nowMs + policy.cooldownSeconds * 1000).toISOString();
    const expiresAt = new Date(nowMs + policy.expirySeconds * 1000).toISOString();

    const { challenge, supersededIds } = await db.withTransaction(async (tx) => {
      await tx.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`otp_mobile:${mobileHash}:${cleanPurpose}`]);

      // Rate limit checks
      const [mobileCount, ipCount] = await Promise.all([
        otpRepo.countRecentByMobile(mobileHash, 3600, tx),
        ipHash ? otpRepo.countRecentByIp(ipHash, 3600, tx) : Promise.resolve(0),
      ]);

      if (mobileCount >= policy.mobileRateLimitPerHour) {
        throw createHttpError('Too many OTP requests for this mobile number. Try again later.', 429, 'OTP_MOBILE_RATE_LIMIT');
      }
      if (ipHash && ipCount >= policy.ipRateLimitPerHour) {
        throw createHttpError('Too many OTP requests from this IP address. Try again later.', 429, 'OTP_IP_RATE_LIMIT');
      }

      // Cooldown check on latest challenge for this mobile + purpose
      const latest = await otpRepo.findLatestForMobileAndPurpose({
        mobileHash,
        purpose: cleanPurpose,
        forUpdate: true,
      }, tx);

      if (latest && latest.cooldown_until && new Date(latest.cooldown_until).getTime() > nowMs) {
        const retryAfterSeconds = Math.ceil((new Date(latest.cooldown_until).getTime() - nowMs) / 1000);
        throw createHttpError(
          `Please wait ${retryAfterSeconds}s before requesting another OTP`,
          429,
          'OTP_COOLDOWN_ACTIVE',
          { retryAfterSeconds }
        );
      }

      const superseded = await otpRepo.supersedeActiveChallenges({ mobileHash, purpose: cleanPurpose }, tx);
      const nextResendCount = isResend
        ? Number((latest && latest.resend_count) || 0) + 1
        : 0;

      const created = await otpRepo.createChallenge({
        purpose: cleanPurpose,
        mobileMasked,
        mobileHash,
        otpHash,
        businessUnitId,
        cityId,
        dispatchGroupId,
        parentChallengeId: parentChallengeId || (isResend && latest ? latest.id : null),
        status: 'active',
        attemptCount: 0,
        maxAttempts: policy.maxAttempts,
        resendCount: nextResendCount,
        cooldownUntil,
        expiresAt,
        clientIpMasked: ipMasked,
        clientIpHash: ipHash,
        correlationId: corrId,
      }, tx);

      await auditLogsRepo.logChange({
        entityType: 'otp_challenge',
        entityId: created.id,
        action: isResend ? 'otp_resent' : 'otp_requested',
        changedBy: 'otp_engine',
        afterState: {
          challengeId: created.id,
          purpose: cleanPurpose,
          mobileMasked,
          dispatchGroupId,
          resendCount: nextResendCount,
          supersededChallengeIds: superseded.map((r) => r.id),
        },
        ipAddress: ipMasked,
      }, tx);

      return { challenge: created, supersededIds: superseded.map((r) => r.id) };
    });

    // Dispatch across ALL currently enabled OTP channels concurrently (COMM-D21 + OTP-RETRY-01)
    // Note: OTP plaintext is passed ONLY inside variables for encrypted queued payload and NEVER stored in payload_redacted or logs
    const dispatch = await engine.enqueueDispatch({
      messageType,
      recipient: {
        partyType: recipientType,
        partyId: recipientId,
        name: recipientName ? String(recipientName).trim().slice(0, 30) : 'Customer',
        phone: cleanMobile,
        email: email || null,
      },
      variables: {
        recipientName: recipientName ? String(recipientName).trim().slice(0, 30) : 'Customer',
        otp: otpPlain,
        expiryMinutes: Math.max(1, Math.round(policy.expirySeconds / 60)),
      },
      language,
      businessUnitId,
      cityId,
      linkedEntityType: 'otp_challenge',
      linkedEntityId: challenge.id,
      idempotencyKey: `otp:${challenge.id}`,
      correlationId: corrId,
      dispatchGroupId,
      metadata: {
        isResend,
        purpose: cleanPurpose,
        forceEngineForTest,
      },
      actor: 'otp_engine',
    });

    logger.info(isResend ? 'otp_resent' : 'otp_requested', {
      challengeId: challenge.id,
      dispatchGroupId,
      purpose: cleanPurpose,
      mobileMasked,
      channelCount: dispatch.messages.length,
      suppressed: dispatch.suppressed,
    });

    return {
      challengeId: challenge.id,
      purpose: challenge.purpose,
      mobileMasked: challenge.mobile_masked,
      dispatchGroupId,
      resendCount: challenge.resend_count,
      cooldownSeconds: policy.cooldownSeconds,
      cooldownUntil: challenge.cooldown_until,
      expiresAt: challenge.expires_at,
      maxAttempts: challenge.max_attempts,
      supersededChallengeIds: supersededIds,
      dispatchedChannels: dispatch.messages.map((m) => ({
        messageId: m.id,
        channel: m.channel,
        status: m.status,
        retryBudget: m.retry_budget,
      })),
    };
  }

  async function requestOtp(params) {
    return issueOtpChallenge({ ...params, isResend: false });
  }

  async function resendOtp(params) {
    return issueOtpChallenge({ ...params, isResend: true });
  }

  async function verifyOtp({
    mobile = null,
    purpose = 'otp.verification',
    challengeId = null,
    otpCode,
    clientIp = 'unknown',
    env = process.env,
  }) {
    const cleanCode = String(otpCode || '').trim();
    if (!/^\d{6}$/.test(cleanCode)) {
      throw createHttpError('A 6-digit OTP code is required', 400, 'INVALID_OTP_FORMAT');
    }

    const cleanPurpose = String(purpose || 'otp.verification').trim();
    const ipMasked = commCrypto.maskIp(clientIp);

    const outcome = await db.withTransaction(async (tx) => {
      let challenge = null;
      if (challengeId) {
        challenge = await otpRepo.findById(challengeId, { forUpdate: true }, tx);
      } else if (mobile) {
        const cleanMobile = validateAndNormalizeMobile(mobile);
        const mobileHash = commCrypto.hashIdentifier(cleanMobile, env);
        challenge = await otpRepo.findLatestForMobileAndPurpose({
          mobileHash,
          purpose: cleanPurpose,
          forUpdate: true,
        }, tx);
      }

      if (!challenge) {
        return { error: createHttpError('OTP challenge not found', 404, 'OTP_CHALLENGE_NOT_FOUND') };
      }

      if (challenge.status === 'verified' || challenge.consumed_at) {
        return { error: createHttpError('OTP has already been used', 409, 'OTP_ALREADY_USED') };
      }
      if (challenge.status === 'superseded') {
        return { error: createHttpError('OTP was superseded by a newer resend request', 409, 'OTP_SUPERSEDED') };
      }
      if (challenge.status === 'locked' || Number(challenge.attempt_count) >= Number(challenge.max_attempts)) {
        return { error: createHttpError('Maximum OTP verification attempts exceeded', 429, 'OTP_MAX_ATTEMPTS_EXCEEDED') };
      }
      if (challenge.status === 'expired' || new Date(challenge.expires_at).getTime() <= Date.now()) {
        await otpRepo.markExpired(challenge.id, tx);
        return { error: createHttpError('OTP has expired', 410, 'OTP_EXPIRED') };
      }
      if (challenge.status !== 'active') {
        return { error: createHttpError(`OTP challenge is not active (${challenge.status})`, 409, 'OTP_NOT_ACTIVE') };
      }

      const matched = commCrypto.verifyOtpCodeHash(cleanCode, challenge.otp_hash, env);
      if (!matched) {
        const updated = await otpRepo.recordFailedAttempt(challenge.id, { lockOnMax: true }, tx);
        await auditLogsRepo.logChange({
          entityType: 'otp_challenge',
          entityId: challenge.id,
          action: updated.status === 'locked' ? 'otp_verify_locked' : 'otp_verify_failed',
          changedBy: 'otp_engine',
          afterState: {
            challengeId: challenge.id,
            attemptCount: updated.attempt_count,
            maxAttempts: updated.max_attempts,
            status: updated.status,
          },
          ipAddress: ipMasked,
        }, tx);

        if (updated.status === 'locked') {
          return {
            error: createHttpError('Maximum OTP verification attempts (5) exceeded; challenge locked', 429, 'OTP_MAX_ATTEMPTS_EXCEEDED', {
              attemptsRemaining: 0,
            }),
          };
        }
        return {
          error: createHttpError('Invalid OTP code', 400, 'OTP_INVALID', {
            attemptsRemaining: Math.max(0, Number(updated.max_attempts) - Number(updated.attempt_count)),
          }),
        };
      }

      const verified = await otpRepo.markVerifiedAndConsumed(challenge.id, tx);
      if (!verified) {
        return { error: createHttpError('OTP has already been consumed', 409, 'OTP_ALREADY_USED') };
      }

      await auditLogsRepo.logChange({
        entityType: 'otp_challenge',
        entityId: verified.id,
        action: 'otp_verified',
        changedBy: 'otp_engine',
        afterState: {
          challengeId: verified.id,
          purpose: verified.purpose,
          mobileMasked: verified.mobile_masked,
          status: verified.status,
        },
        ipAddress: ipMasked,
      }, tx);

      return {
        result: {
          verified: true,
          challengeId: verified.id,
          purpose: verified.purpose,
          mobileMasked: verified.mobile_masked,
          verifiedAt: verified.verified_at,
        },
      };
    });

    if (outcome.error) throw outcome.error;
    return outcome.result;
  }

  return {
    resolveOtpPolicy,
    requestOtp,
    resendOtp,
    verifyOtp,
  };
}

module.exports = {
  createOtpService,
  ...createOtpService(),
};
