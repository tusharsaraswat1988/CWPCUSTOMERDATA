/**
 * Phase 4 — Native Staff Device Authentication & Cryptographic Verification Service
 *
 * Security invariants:
 * - Public keys are stored in SPKI PEM format; private keys never leave Android Keystore.
 * - Challenges are cryptographically random (32 bytes), SHA-256 hashed at rest, single-use, 120s TTL.
 * - BiometricPrompt unlock NEVER independently establishes a server identity.
 * - X-CWP-Platform header is informational metadata only, never trusted as proof of native identity.
 */
'use strict';

const crypto = require('crypto');
const repos = require('../db/repositories/index');
const staffDevicesRepo = require('../db/repositories/staffDevicesRepo');

const CHALLENGE_TTL_SECONDS = 120;

function hashChallenge(rawChallenge) {
  return crypto.createHash('sha256').update(String(rawChallenge || '')).digest('hex');
}

function normalizeSpkiPem(rawKey) {
  const k = String(rawKey || '').trim();
  if (!k) return null;
  if (k.includes('BEGIN PUBLIC KEY')) return k;
  return null;
}

function verifyDeviceSignature({ publicKeySpki, challenge, signatureBase64 }) {
  const pem = normalizeSpkiPem(publicKeySpki);
  if (!pem || !challenge || !signatureBase64) return false;
  try {
    const verifier = crypto.createVerify('SHA256');
    verifier.update(Buffer.from(String(challenge), 'utf8'));
    verifier.end();
    const sig = Buffer.from(String(signatureBase64), 'base64');
    return verifier.verify(pem, sig);
  } catch {
    return false;
  }
}

async function registerDevice({
  staffId,
  deviceInstallationId,
  platform = 'android',
  deviceModel = null,
  osVersion = null,
  appVersion = null,
  publicKeySpki = null,
  keyStorageTier = 'unknown',
  biometricEnabled = false,
  integrityStatus = 'unverified',
  actor = 'staff',
}) {
  const cleanInstallId = String(deviceInstallationId || '').trim();
  if (!staffId || !cleanInstallId || cleanInstallId.length < 8) {
    const err = new Error('Valid staffId and deviceInstallationId (>= 8 chars) are required.');
    err.statusCode = 400;
    err.code = 'INVALID_DEVICE_REGISTRATION';
    throw err;
  }
  const normalizedPlatform = ['android', 'ios', 'web'].includes(String(platform).toLowerCase())
    ? String(platform).toLowerCase()
    : 'android';
  const normalizedIntegrity = ['unverified', 'verified', 'mock_detected', 'emulator_warning', 'compromised']
    .includes(String(integrityStatus).toLowerCase())
    ? String(integrityStatus).toLowerCase()
    : 'unverified';
  const pem = publicKeySpki ? normalizeSpkiPem(publicKeySpki) : null;
  if (publicKeySpki && !pem) {
    const err = new Error('publicKeySpki must be a valid SPKI PEM public key.');
    err.statusCode = 400;
    err.code = 'INVALID_PUBLIC_KEY';
    throw err;
  }

  const existing = await staffDevicesRepo.findByStaffAndInstallId(staffId, cleanInstallId);
  if (existing && (existing.status === 'revoked' || existing.status === 'suspended')) {
    const err = new Error('This device has been revoked or suspended by an administrator.');
    err.statusCode = 403;
    err.code = 'DEVICE_REVOKED';
    throw err;
  }

  const device = await staffDevicesRepo.upsertDevice({
    staffId,
    deviceInstallationId: cleanInstallId,
    platform: normalizedPlatform,
    deviceModel: deviceModel ? String(deviceModel).slice(0, 120) : null,
    osVersion: osVersion ? String(osVersion).slice(0, 40) : null,
    appVersion: appVersion ? String(appVersion).slice(0, 40) : null,
    publicKeySpki: pem,
    keyStorageTier: String(keyStorageTier || 'unknown').slice(0, 32),
    biometricEnabled: Boolean(biometricEnabled),
    integrityStatus: normalizedIntegrity,
    status: existing ? existing.status : 'active',
  });

  await repos.auditLogs.logChange({
    entityType: 'staff_device',
    entityId: device.id,
    action: existing ? 'device_updated' : 'device_registered',
    changedBy: actor,
    afterState: {
      staffId,
      platform: device.platform,
      appVersion: device.app_version,
      integrityStatus: device.integrity_status,
      hasPublicKey: Boolean(device.public_key_spki),
    },
  }).catch(() => {});

  return device;
}

async function issueChallenge({ staffId, deviceId, purpose = 'auth' }) {
  const device = await staffDevicesRepo.findById(deviceId);
  if (!device || String(device.staff_id) !== String(staffId)) {
    const err = new Error('Device not found for staff account.');
    err.statusCode = 404;
    err.code = 'DEVICE_NOT_FOUND';
    throw err;
  }
  if (device.status !== 'active') {
    const err = new Error(`Device is not active (${device.status}).`);
    err.statusCode = 403;
    err.code = 'DEVICE_NOT_ACTIVE';
    throw err;
  }
  const rawChallenge = crypto.randomBytes(32).toString('base64url');
  const challengeHash = hashChallenge(rawChallenge);
  const rec = await staffDevicesRepo.createChallenge({
    staffId,
    deviceId,
    challengeHash,
    purpose,
    ttlSeconds: CHALLENGE_TTL_SECONDS,
  });
  return {
    challengeId: rec.id,
    challenge: rawChallenge,
    expiresAt: rec.expires_at,
    purpose: rec.purpose,
  };
}

async function verifyChallengeResponse({ staffId, deviceId, challenge, signatureBase64 }) {
  const device = await staffDevicesRepo.findById(deviceId);
  if (!device || String(device.staff_id) !== String(staffId)) {
    return { verified: false, code: 'DEVICE_NOT_FOUND' };
  }
  if (device.status !== 'active') {
    return { verified: false, code: 'DEVICE_REVOKED' };
  }
  if (!device.public_key_spki) {
    return { verified: false, code: 'DEVICE_KEY_MISSING' };
  }
  const challengeHash = hashChallenge(challenge);
  const consumed = await staffDevicesRepo.consumeChallenge(challengeHash, deviceId);
  if (!consumed) {
    return { verified: false, code: 'CHALLENGE_INVALID_OR_EXPIRED' };
  }
  const ok = verifyDeviceSignature({
    publicKeySpki: device.public_key_spki,
    challenge,
    signatureBase64,
  });
  if (!ok) {
    return { verified: false, code: 'SIGNATURE_INVALID' };
  }
  return { verified: true, deviceId: device.id, staffId: device.staff_id, integrityStatus: device.integrity_status };
}

async function revokeDeviceWithSessions({ deviceId, revokedBy, reason = 'admin_revoked', replacedByDeviceId = null }) {
  const updated = await staffDevicesRepo.revokeDevice(deviceId, revokedBy, reason, replacedByDeviceId);
  if (!updated) return null;
  await repos.authSessions.revokeAllForStaff(updated.staff_id, `device_revoked_by_${revokedBy}`).catch(() => {});
  await repos.auditLogs.logChange({
    entityType: 'staff_device',
    entityId: updated.id,
    action: replacedByDeviceId ? 'device_replaced' : 'device_revoked',
    changedBy: revokedBy,
    afterState: { status: updated.status, reason, replacedByDeviceId },
  }).catch(() => {});
  return updated;
}

module.exports = {
  CHALLENGE_TTL_SECONDS,
  hashChallenge,
  verifyDeviceSignature,
  registerDevice,
  issueChallenge,
  verifyChallengeResponse,
  revokeDeviceWithSessions,
};
