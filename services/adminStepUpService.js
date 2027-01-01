/**
 * =========================================================================
 * CWP DATA APP - ACTION-BOUND STEP-UP AUTHORIZATION SERVICE (Phase 5)
 * =========================================================================
 * Enforces backend-authoritative, transaction-bound step-up tokens:
 * - Bound to admin_id + session_hash + action_key + target_resource_id + payload_digest
 * - Maximum TTL: 300 seconds (5 minutes)
 * - Atomic single-use consumption for destructive/financial/high-impact ops
 * - Zero generic client-side `isVerified=true` bypasses
 * =========================================================================
 */

'use strict';

const crypto = require('node:crypto');
const db = require('../db');
const sensitiveActionRegistry = require('./sensitiveActionRegistry');

function sha256Hex(value) {
  return crypto.createHash('sha256').update(String(value || ''), 'utf8').digest('hex');
}

function createStepUpError(message, statusCode = 403, code = 'STEP_UP_REQUIRED', details = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  if (details) err.details = details;
  return err;
}

async function issueStepUpToken({
  adminId,
  sessionHash,
  actionKey,
  targetResourceId = '',
  payload = {},
  verificationMethod,
}, client = null) {
  const policy = sensitiveActionRegistry.getActionPolicy(actionKey);
  if (!policy) {
    throw createStepUpError(`Unknown sensitive action: ${actionKey}`, 400, 'UNKNOWN_SENSITIVE_ACTION');
  }
  if (!['passkey', 'totp', 'password_reauth'].includes(verificationMethod)) {
    throw createStepUpError('Invalid step-up verification method.', 400, 'INVALID_STEP_UP_METHOD');
  }
  if (Array.isArray(policy.allowedMethods) && !policy.allowedMethods.includes(verificationMethod)) {
    throw createStepUpError(
      `Verification method '${verificationMethod}' is not permitted for ${policy.riskTier} action '${policy.actionKey}'. Use a passkey or authenticator code.`,
      403,
      'STEP_UP_METHOD_NOT_ALLOWED'
    );
  }
  if (!adminId || !sessionHash) {
    throw createStepUpError('Authenticated admin session required for step-up authorization.', 401, 'UNAUTHORIZED');
  }

  const payloadDigest = sensitiveActionRegistry.computePayloadDigest(actionKey, targetResourceId, payload);
  const rawToken = 'su_' + crypto.randomBytes(32).toString('hex');
  const tokenHash = sha256Hex(rawToken);
  const runner = client || db;

  const res = await runner.query(
    `INSERT INTO public.admin_step_up_authorizations (
       token_hash, admin_id, session_hash, action_key, target_resource_id,
       payload_digest, single_use, verification_method, expires_at
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW() + ($9::int * INTERVAL '1 second'))
     RETURNING id, action_key, target_resource_id, single_use, verification_method, expires_at`,
    [
      tokenHash,
      adminId,
      sessionHash,
      policy.actionKey,
      String(targetResourceId || '').trim() || null,
      payloadDigest,
      policy.singleUse,
      verificationMethod,
      policy.ttlSeconds,
    ]
  );

  return {
    stepUpToken: rawToken,
    id: res.rows[0].id,
    actionKey: policy.actionKey,
    targetResourceId: res.rows[0].target_resource_id,
    singleUse: res.rows[0].single_use,
    verificationMethod: res.rows[0].verification_method,
    expiresAt: res.rows[0].expires_at,
    ttlSeconds: policy.ttlSeconds,
    title: policy.title,
    consequences: policy.consequences,
  };
}

/**
 * Verifies (and atomically consumes if single-use) a step-up token for an exact
 * actor, session, action, resource ID, and payload digest.
 */
async function verifyAndConsumeStepUp({
  rawToken,
  adminId,
  sessionHash,
  actionKey,
  targetResourceId = '',
  payload = {},
}, client = null) {
  const policy = sensitiveActionRegistry.getActionPolicy(actionKey);
  if (!policy) {
    throw createStepUpError(`Unknown sensitive action: ${actionKey}`, 400, 'UNKNOWN_SENSITIVE_ACTION');
  }
  const cleanToken = String(rawToken || '').trim();
  if (!cleanToken) {
    return {
      ok: false,
      statusCode: 403,
      code: 'STEP_UP_REQUIRED',
      error: `Additional verification required for: ${policy.title}.`,
      policy: {
        actionKey: policy.actionKey,
        title: policy.title,
        severity: policy.severity,
        riskTier: policy.riskTier,
        allowedMethods: [...(policy.allowedMethods || [])],
        consequences: policy.consequences,
        ttlSeconds: policy.ttlSeconds,
      },
    };
  }

  const tokenHash = sha256Hex(cleanToken);
  const expectedDigest = sensitiveActionRegistry.computePayloadDigest(actionKey, targetResourceId, payload);
  const expectedTarget = String(targetResourceId || '').trim() || null;
  const runner = client || db;

  if (policy.singleUse) {
    const res = await runner.query(
      `UPDATE public.admin_step_up_authorizations
       SET consumed_at = NOW()
       WHERE token_hash = $1
         AND admin_id = $2
         AND session_hash = $3
         AND action_key = $4
         AND payload_digest = $5
         AND COALESCE(target_resource_id, '') = COALESCE($6, '')
         AND consumed_at IS NULL
         AND expires_at > NOW()
       RETURNING id, verification_method, expires_at, consumed_at`,
      [tokenHash, adminId, sessionHash, policy.actionKey, expectedDigest, expectedTarget]
    );
    if (res.rows.length !== 1) {
      return {
        ok: false,
        statusCode: 403,
        code: 'STEP_UP_INVALID_OR_EXPIRED',
        error: 'Step-up authorization is missing, expired, already used, or does not match this transaction.',
      };
    }
    return {
      ok: true,
      id: res.rows[0].id,
      verificationMethod: res.rows[0].verification_method,
      singleUse: true,
    };
  }

  const res = await runner.query(
    `SELECT id, verification_method, expires_at
     FROM public.admin_step_up_authorizations
     WHERE token_hash = $1
       AND admin_id = $2
       AND session_hash = $3
       AND action_key = $4
       AND payload_digest = $5
       AND COALESCE(target_resource_id, '') = COALESCE($6, '')
       AND consumed_at IS NULL
       AND expires_at > NOW()
     LIMIT 1`,
    [tokenHash, adminId, sessionHash, policy.actionKey, expectedDigest, expectedTarget]
  );
  if (res.rows.length !== 1) {
    return {
      ok: false,
      statusCode: 403,
      code: 'STEP_UP_INVALID_OR_EXPIRED',
      error: 'Step-up authorization is missing, expired, or does not match this request.',
    };
  }
  return {
    ok: true,
    id: res.rows[0].id,
    verificationMethod: res.rows[0].verification_method,
    singleUse: false,
  };
}

function isStepUpEnforced() {
  const mode = String(process.env.ADMIN_STEP_UP_ENFORCEMENT || 'optional').trim().toLowerCase();
  return mode === 'enforced' || mode === 'true' || mode === 'required';
}

function extractStepUpTokenFromRequest(req, body = {}) {
  const hdr = req?.headers?.['x-step-up-token'];
  const headerVal = Array.isArray(hdr) ? hdr[0] : hdr;
  if (headerVal && String(headerVal).trim()) return String(headerVal).trim();
  if (body && typeof body.stepUpToken === 'string' && body.stepUpToken.trim()) {
    return body.stepUpToken.trim();
  }
  return '';
}

/**
 * Helper for sensitive route handlers.
 * Always enforces when `alwaysRequire` is true OR ADMIN_STEP_UP_ENFORCEMENT=enforced.
 * Also enforces whenever a client explicitly supplies a step-up token (rejects tampered/expired tokens).
 */
async function checkStepUpForRequest({
  req,
  authContext,
  actionKey,
  targetResourceId = '',
  payload = {},
  alwaysRequire = false,
}, client = null) {
  const rawToken = extractStepUpTokenFromRequest(req, payload);
  const enforced = alwaysRequire || isStepUpEnforced();

  if (!enforced && !rawToken) {
    return { ok: true, skippedByPolicy: true };
  }

  const actor = authContext?.actor || {};
  const adminId = actor.adminId || null;
  const sessionHash = actor.tokenHash || (authContext?.token ? sha256Hex(authContext.token) : null);

  if (!adminId || !sessionHash) {
    return {
      ok: false,
      statusCode: 401,
      code: 'UNAUTHORIZED',
      error: 'Valid administrator session required for step-up verification.',
    };
  }

  return verifyAndConsumeStepUp({
    rawToken,
    adminId,
    sessionHash,
    actionKey,
    targetResourceId,
    payload,
  }, client);
}

async function purgeExpired(client = null) {
  const runner = client || db;
  const res = await runner.query(
    `DELETE FROM public.admin_step_up_authorizations WHERE expires_at < NOW() - INTERVAL '1 day'`
  );
  return res.rowCount || 0;
}

module.exports = {
  isStepUpEnforced,
  extractStepUpTokenFromRequest,
  issueStepUpToken,
  verifyAndConsumeStepUp,
  checkStepUpForRequest,
  purgeExpired,
};
