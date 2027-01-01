/**
 * =========================================================================
 * CWP DATA APP - EMERGENCY PLATFORM LOCKDOWN SERVICE (Phase 10)
 * =========================================================================
 * Restart-persistent, DB-backed singleton lockdown control in
 * `public.platform_security_state`.
 *
 * When active:
 * - Immediately revokes ALL active admin sessions & trusted-device tokens
 * - Increments platform security_epoch
 * - Blocks ordinary admin logins & AI/MCP privileged write operations
 * - Does NOT affect public website, bookings, webhooks, or staff service execution
 *
 * Recovery requires independent owner authentication + single-use recovery nonce
 * (generated & returned ONCE upon lockdown activation, stored SHA-256 hashed).
 * Zero hidden master credentials or unauthenticated emergency bypasses.
 * =========================================================================
 */

'use strict';

const crypto = require('node:crypto');
const db = require('../db');

function sha256Hex(value) {
  return crypto.createHash('sha256').update(String(value || ''), 'utf8').digest('hex');
}

function createLockdownError(message, statusCode = 403, code = 'LOCKDOWN_ERROR') {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  return err;
}

async function getLockdownStatus(client = null) {
  const runner = client || db;
  const res = await runner.query(
    `SELECT singleton, lockdown_active, lockdown_reason, locked_by_admin_id, locked_at,
            security_epoch, (recovery_nonce_hash IS NOT NULL) AS has_recovery_nonce,
            recovered_at, recovered_by_admin_id, updated_at
     FROM public.platform_security_state
     WHERE singleton = TRUE
     LIMIT 1`
  );
  const row = res.rows[0];
  if (!row) {
    return {
      lockdownActive: false,
      lockdownReason: null,
      lockedAt: null,
      securityEpoch: 1,
      hasRecoveryNonce: false,
      recoveredAt: null,
    };
  }
  return {
    lockdownActive: Boolean(row.lockdown_active),
    lockdownReason: row.lockdown_reason || null,
    lockedByAdminId: row.locked_by_admin_id || null,
    lockedAt: row.locked_at || null,
    securityEpoch: Number(row.security_epoch || 1),
    hasRecoveryNonce: Boolean(row.has_recovery_nonce),
    recoveredAt: row.recovered_at || null,
    recoveredByAdminId: row.recovered_by_admin_id || null,
    updatedAt: row.updated_at || null,
  };
}

async function isLockdownActive(client = null) {
  const status = await getLockdownStatus(client);
  return status.lockdownActive;
}

async function activateLockdown({ adminId, reason = 'Owner-initiated emergency lockdown', revokedBy = 'owner_lockdown' }, client = null) {
  const cleanReason = String(reason || 'Owner-initiated emergency lockdown').trim().slice(0, 500);
  const recoveryNonce = 'rec_' + crypto.randomBytes(24).toString('base64url');
  const recoveryNonceHash = sha256Hex(recoveryNonce);

  const execute = async (runner) => {
    await runner.query(
      `INSERT INTO public.platform_security_state (singleton) VALUES (TRUE) ON CONFLICT (singleton) DO NOTHING`
    );

    const stateRes = await runner.query(
      `UPDATE public.platform_security_state
       SET lockdown_active = TRUE,
           lockdown_reason = $1,
           locked_by_admin_id = $2,
           locked_at = NOW(),
           security_epoch = security_epoch + 1,
           recovery_nonce_hash = $3,
           updated_at = NOW()
       WHERE singleton = TRUE
       RETURNING security_epoch, locked_at`,
      [cleanReason, adminId || null, recoveryNonceHash]
    );

    // Revoke ALL active admin sessions (never staff sessions)
    const sessRes = await runner.query(
      `UPDATE public.auth_sessions
       SET revoked_at = NOW(), revoked_by = $1
       WHERE user_type = 'admin' AND revoked_at IS NULL`,
      [String(revokedBy).slice(0, 80)]
    );

    // Revoke ALL trusted admin devices
    const devRes = await runner.query(
      `UPDATE public.admin_trusted_devices
       SET revoked_at = NOW(), revoked_by = $1
       WHERE revoked_at IS NULL`,
      [String(revokedBy).slice(0, 80)]
    );

    // Invalidate any pending step-up tokens
    await runner.query(
      `UPDATE public.admin_step_up_authorizations
       SET consumed_at = NOW()
       WHERE consumed_at IS NULL`
    );

    // Revoke any active AI trusted sessions (delegated low-risk write windows)
    await runner.query(
      `DO $$
       BEGIN
         IF to_regclass('public.ai_trusted_sessions') IS NOT NULL THEN
           UPDATE public.ai_trusted_sessions
           SET revoked_at = clock_timestamp(), revoked_reason = 'platform_emergency_lockdown'
           WHERE revoked_at IS NULL;
         END IF;
         IF to_regclass('public.ai_action_batches') IS NOT NULL THEN
           UPDATE public.ai_action_batches
           SET status = 'cancelled', finished_at = clock_timestamp()
           WHERE status IN ('pending_approval', 'approved');
         END IF;
       END $$;`
    );

    return {
      lockdownActive: true,
      securityEpoch: Number(stateRes.rows[0].security_epoch),
      lockedAt: stateRes.rows[0].locked_at,
      revokedSessionsCount: sessRes.rowCount || 0,
      revokedDevicesCount: devRes.rowCount || 0,
      recoveryNonce, // Displayed ONCE to owner; never logged or stored plaintext
    };
  };

  if (client) return execute(client);
  return db.withTransaction(execute);
}

/**
 * Recovers platform from emergency lockdown.
 * Requires valid active lockdown + exact single-use recoveryNonce match
 * (timing-safe comparison). Caller MUST separately verify owner identity
 * (passkey assertion, TOTP, or owner recovery code).
 */
async function recoverFromLockdown({ recoveryNonce, recoveredByAdminId = null, reason = 'Owner verified recovery' }, client = null) {
  const cleanNonce = String(recoveryNonce || '').trim();
  if (!cleanNonce) {
    throw createLockdownError('Recovery nonce is required to lift emergency lockdown.', 400, 'RECOVERY_NONCE_REQUIRED');
  }
  const candidateHash = sha256Hex(cleanNonce);

  const execute = async (runner) => {
    const stateRes = await runner.query(
      `SELECT lockdown_active, recovery_nonce_hash, security_epoch
       FROM public.platform_security_state
       WHERE singleton = TRUE
       FOR UPDATE`
    );
    const row = stateRes.rows[0];
    if (!row || !row.lockdown_active) {
      throw createLockdownError('Platform is not currently in emergency lockdown.', 409, 'LOCKDOWN_NOT_ACTIVE');
    }
    if (!row.recovery_nonce_hash) {
      throw createLockdownError('Recovery nonce is unavailable or already consumed.', 403, 'RECOVERY_NONCE_INVALID');
    }

    const expectedBuf = Buffer.from(String(row.recovery_nonce_hash).trim(), 'hex');
    const actualBuf = Buffer.from(candidateHash, 'hex');
    if (expectedBuf.length !== actualBuf.length || !crypto.timingSafeEqual(expectedBuf, actualBuf)) {
      throw createLockdownError('Invalid lockdown recovery nonce.', 403, 'RECOVERY_NONCE_INVALID');
    }

    const updRes = await runner.query(
      `UPDATE public.platform_security_state
       SET lockdown_active = FALSE,
           lockdown_reason = $1,
           recovery_nonce_hash = NULL,
           recovered_at = NOW(),
           recovered_by_admin_id = $2,
           security_epoch = security_epoch + 1,
           updated_at = NOW()
       WHERE singleton = TRUE
       RETURNING security_epoch, recovered_at`,
      [String(reason || 'Owner verified recovery').trim().slice(0, 500), recoveredByAdminId || null]
    );

    return {
      lockdownActive: false,
      securityEpoch: Number(updRes.rows[0].security_epoch),
      recoveredAt: updRes.rows[0].recovered_at,
    };
  };

  if (client) return execute(client);
  return db.withTransaction(execute);
}

module.exports = {
  getLockdownStatus,
  isLockdownActive,
  activateLockdown,
  recoverFromLockdown,
};
