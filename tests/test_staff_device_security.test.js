'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const staffDeviceSecurityService = require('../services/staffDeviceSecurityService');
const staffDevicesRepo = require('../db/repositories/staffDevicesRepo');

function makeKeyPair() {
  return crypto.generateKeyPairSync('ec', {
    namedCurve: 'P-256',
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
}

function sign(privateKey, payload) {
  const signer = crypto.createSign('SHA256');
  signer.update(Buffer.from(payload, 'utf8'));
  signer.end();
  return signer.sign(privateKey, 'base64');
}

test('Phase 4: verifyDeviceSignature accepts valid ECDSA P-256 signature and rejects tampered/wrong key', () => {
  const kp1 = makeKeyPair();
  const kp2 = makeKeyPair();
  const challenge = crypto.randomBytes(32).toString('base64url');
  const sig = sign(kp1.privateKey, challenge);

  assert.equal(staffDeviceSecurityService.verifyDeviceSignature({ publicKeySpki: kp1.publicKey, challenge, signatureBase64: sig }), true);
  assert.equal(staffDeviceSecurityService.verifyDeviceSignature({ publicKeySpki: kp1.publicKey, challenge: challenge + 'x', signatureBase64: sig }), false);
  assert.equal(staffDeviceSecurityService.verifyDeviceSignature({ publicKeySpki: kp2.publicKey, challenge, signatureBase64: sig }), false);
  assert.equal(staffDeviceSecurityService.verifyDeviceSignature({ publicKeySpki: 'not-a-pem', challenge, signatureBase64: sig }), false);
});

test('Phase 4: hashChallenge returns deterministic SHA-256 hex', () => {
  const h1 = staffDeviceSecurityService.hashChallenge('abc-123');
  const h2 = staffDeviceSecurityService.hashChallenge('abc-123');
  const h3 = staffDeviceSecurityService.hashChallenge('abc-124');
  assert.equal(h1, h2);
  assert.notEqual(h1, h3);
  assert.equal(h1.length, 64);
});

test('Phase 4: verifyChallengeResponse rejects revoked device, cross-staff device, and replayed challenge', async () => {
  const kp = makeKeyPair();
  const origFind = staffDevicesRepo.findById;
  const origConsume = staffDevicesRepo.consumeChallenge;
  try {
    // Revoked device
    staffDevicesRepo.findById = async () => ({ id: 'dev-1', staff_id: 'staff-a', status: 'revoked', public_key_spki: kp.publicKey });
    staffDevicesRepo.consumeChallenge = async () => ({ id: 'ch-1' });
    let res = await staffDeviceSecurityService.verifyChallengeResponse({
      staffId: 'staff-a', deviceId: 'dev-1', challenge: 'c1', signatureBase64: sign(kp.privateKey, 'c1'),
    });
    assert.equal(res.verified, false);
    assert.equal(res.code, 'DEVICE_REVOKED');

    // Cross-staff IDOR
    staffDevicesRepo.findById = async () => ({ id: 'dev-1', staff_id: 'staff-b', status: 'active', public_key_spki: kp.publicKey });
    res = await staffDeviceSecurityService.verifyChallengeResponse({
      staffId: 'staff-a', deviceId: 'dev-1', challenge: 'c1', signatureBase64: sign(kp.privateKey, 'c1'),
    });
    assert.equal(res.verified, false);
    assert.equal(res.code, 'DEVICE_NOT_FOUND');

    // Replayed / expired challenge
    staffDevicesRepo.findById = async () => ({ id: 'dev-1', staff_id: 'staff-a', status: 'active', public_key_spki: kp.publicKey });
    staffDevicesRepo.consumeChallenge = async () => null;
    res = await staffDeviceSecurityService.verifyChallengeResponse({
      staffId: 'staff-a', deviceId: 'dev-1', challenge: 'c1', signatureBase64: sign(kp.privateKey, 'c1'),
    });
    assert.equal(res.verified, false);
    assert.equal(res.code, 'CHALLENGE_INVALID_OR_EXPIRED');

    // Valid active device + single-use challenge + valid signature
    staffDevicesRepo.consumeChallenge = async () => ({ id: 'ch-2' });
    res = await staffDeviceSecurityService.verifyChallengeResponse({
      staffId: 'staff-a', deviceId: 'dev-1', challenge: 'c2', signatureBase64: sign(kp.privateKey, 'c2'),
    });
    assert.equal(res.verified, true);
    assert.equal(res.deviceId, 'dev-1');
  } finally {
    staffDevicesRepo.findById = origFind;
    staffDevicesRepo.consumeChallenge = origConsume;
  }
});

test('Phase 4: registerDevice rejects short install ID and non-PEM public keys', async () => {
  await assert.rejects(
    () => staffDeviceSecurityService.registerDevice({ staffId: 's1', deviceInstallationId: 'abc' }),
    (err) => err.code === 'INVALID_DEVICE_REGISTRATION' && err.statusCode === 400
  );
  await assert.rejects(
    () => staffDeviceSecurityService.registerDevice({ staffId: 's1', deviceInstallationId: 'cwp_and_12345678', publicKeySpki: 'raw-garbage' }),
    (err) => err.code === 'INVALID_PUBLIC_KEY' && err.statusCode === 400
  );
});
