'use strict';
const { verifyAuthenticationResponse, generateAuthenticationOptions } = require('@simplewebauthn/server');
const { challengeHash, equalDigest } = require('./aiApprovalPolicy');
// Internal verifier only. No public enrollment or approval endpoint.
function relyingParty(origin) {
  const u = new URL(origin);
  if (u.protocol !== 'https:' || u.origin !== origin || u.username || u.password) throw new Error('Invalid configured AI passkey origin');
  return { origin: u.origin, rpID: u.hostname };
}
async function authenticationOptions({ origin, credentialIds, challenge }) {
  const rp = relyingParty(origin);
  challengeHash(challenge);
  if (!Array.isArray(credentialIds) || !credentialIds.length) throw new Error('No enrolled owner credential');
  return generateAuthenticationOptions({ rpID: rp.rpID, challenge: Buffer.from(challenge,'base64url'), userVerification:'required', allowCredentials:credentialIds.map(id=>({id})) });
}
async function verifyOwnerAssertion({origin, response, challenge, storedChallengeHash, credential}) {
  const rp = relyingParty(origin);
  if (!equalDigest(challengeHash(challenge), storedChallengeHash)) throw new Error('Challenge mismatch');
  if (!credential || credential.revoked_at || response?.id !== credential.credential_id) throw new Error('Credential unavailable');
  const counter = Number(credential.signature_counter);
  if (!Number.isSafeInteger(counter) || counter < 0) throw new Error('Invalid credential counter');
  const result = await verifyAuthenticationResponse({response, expectedChallenge:challenge, expectedOrigin:rp.origin, expectedRPID:rp.rpID, requireUserVerification:true, credential:{id:credential.credential_id,publicKey:new Uint8Array(credential.public_key),counter}});
  if (!result.verified || !result.authenticationInfo.userVerified) throw new Error('Owner verification failed');
  return {newCounter:result.authenticationInfo.newCounter};
}
module.exports={relyingParty,authenticationOptions,verifyOwnerAssertion};
