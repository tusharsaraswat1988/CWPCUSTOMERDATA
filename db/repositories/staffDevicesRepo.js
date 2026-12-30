/**
 * Repository for Phase 4 native staff device security:
 * - public.staff_devices
 * - public.staff_device_challenges
 */
'use strict';

const db = require('../index');

async function upsertDevice({
  staffId,
  deviceInstallationId,
  platform = 'android',
  deviceModel = null,
  osVersion = null,
  appVersion = null,
  publicKeySpki = null,
  keyAlgorithm = 'ES256',
  keyStorageTier = 'unknown',
  biometricEnabled = false,
  integrityStatus = 'unverified',
  status = 'active',
  metadata = {},
}, client = null) {
  const runner = client || db;
  const res = await runner.query(
    `INSERT INTO public.staff_devices (
       staff_id, device_installation_id, platform, device_model, os_version, app_version,
       public_key_spki, key_algorithm, key_storage_tier, biometric_enabled, integrity_status,
       status, last_auth_at, last_seen_at, metadata, updated_at
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,$13::jsonb,CURRENT_TIMESTAMP)
     ON CONFLICT (staff_id, device_installation_id) DO UPDATE SET
       platform = EXCLUDED.platform,
       device_model = COALESCE(EXCLUDED.device_model, public.staff_devices.device_model),
       os_version = COALESCE(EXCLUDED.os_version, public.staff_devices.os_version),
       app_version = COALESCE(EXCLUDED.app_version, public.staff_devices.app_version),
       public_key_spki = COALESCE(EXCLUDED.public_key_spki, public.staff_devices.public_key_spki),
       key_algorithm = COALESCE(EXCLUDED.key_algorithm, public.staff_devices.key_algorithm),
       key_storage_tier = COALESCE(EXCLUDED.key_storage_tier, public.staff_devices.key_storage_tier),
       biometric_enabled = EXCLUDED.biometric_enabled,
       integrity_status = EXCLUDED.integrity_status,
       last_auth_at = CURRENT_TIMESTAMP,
       last_seen_at = CURRENT_TIMESTAMP,
       metadata = EXCLUDED.metadata,
       updated_at = CURRENT_TIMESTAMP
     RETURNING *`,
    [
      staffId, deviceInstallationId, platform, deviceModel, osVersion, appVersion,
      publicKeySpki, keyAlgorithm, keyStorageTier, Boolean(biometricEnabled), integrityStatus,
      status, JSON.stringify(metadata || {}),
    ]
  );
  return res.rows[0];
}

async function findById(deviceId, client = null) {
  const runner = client || db;
  const res = await runner.query(`SELECT * FROM public.staff_devices WHERE id = $1 LIMIT 1`, [deviceId]);
  return res.rows[0] || null;
}

async function findByStaffAndInstallId(staffId, deviceInstallationId, client = null) {
  const runner = client || db;
  const res = await runner.query(
    `SELECT * FROM public.staff_devices WHERE staff_id = $1 AND device_installation_id = $2 LIMIT 1`,
    [staffId, deviceInstallationId]
  );
  return res.rows[0] || null;
}

async function listByStaffId(staffId, client = null) {
  const runner = client || db;
  const res = await runner.query(
    `SELECT id, staff_id, device_installation_id, platform, device_model, os_version, app_version,
            key_algorithm, key_storage_tier, biometric_enabled, integrity_status, status,
            last_auth_at, last_seen_at, revoked_at, revoked_by, revoke_reason,
            replaced_by_device_id, created_at, updated_at
     FROM public.staff_devices
     WHERE staff_id = $1
     ORDER BY updated_at DESC`,
    [staffId]
  );
  return res.rows;
}

async function revokeDevice(deviceId, revokedBy, reason = 'admin_revoked', replacedByDeviceId = null, client = null) {
  const runner = client || db;
  const status = replacedByDeviceId ? 'replaced' : 'revoked';
  const res = await runner.query(
    `UPDATE public.staff_devices
     SET status = $2,
         revoked_at = CURRENT_TIMESTAMP,
         revoked_by = $3,
         revoke_reason = $4,
         replaced_by_device_id = COALESCE($5, replaced_by_device_id),
         updated_at = CURRENT_TIMESTAMP
     WHERE id = $1
     RETURNING *`,
    [deviceId, status, revokedBy, reason, replacedByDeviceId]
  );
  return res.rows[0] || null;
}

async function createChallenge({ staffId, deviceId, challengeHash, purpose = 'auth', ttlSeconds = 120 }, client = null) {
  const runner = client || db;
  const res = await runner.query(
    `INSERT INTO public.staff_device_challenges (staff_id, device_id, challenge_hash, purpose, expires_at)
     VALUES ($1, $2, $3, $4, CURRENT_TIMESTAMP + ($5 || ' seconds')::interval)
     RETURNING *`,
    [staffId, deviceId, challengeHash, purpose, String(Math.max(30, Math.min(300, Number(ttlSeconds) || 120)))]
  );
  return res.rows[0];
}

async function consumeChallenge(challengeHash, deviceId, client = null) {
  const runner = client || db;
  const res = await runner.query(
    `UPDATE public.staff_device_challenges
     SET consumed_at = CURRENT_TIMESTAMP
     WHERE challenge_hash = $1
       AND device_id = $2
       AND consumed_at IS NULL
       AND expires_at > CURRENT_TIMESTAMP
     RETURNING *`,
    [challengeHash, deviceId]
  );
  return res.rows[0] || null;
}

module.exports = {
  upsertDevice,
  findById,
  findByStaffAndInstallId,
  listByStaffId,
  revokeDevice,
  createChallenge,
  consumeChallenge,
};
