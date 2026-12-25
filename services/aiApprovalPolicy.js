'use strict';
const { createHash, randomBytes, timingSafeEqual } = require('node:crypto');
// Pure policy primitives only. Never authorize an operation without a verified
// WebAuthn assertion and atomic database consumption in the execution transaction.
function canonical(value, depth = 0) {
  if (depth > 20) throw new TypeError('Action nesting too deep');
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'number' && Number.isFinite(value)) return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(v => canonical(v, depth+1)).join(',') + ']';
  if (value && Object.getPrototypeOf(value) === Object.prototype) return '{' + Object.keys(value).sort().map(k => JSON.stringify(k)+':'+canonical(value[k],depth+1)).join(',') + '}';
  throw new TypeError('Invalid action data');
}
function actionDigest(action) {
  const encoded = canonical(action);
  if (Buffer.byteLength(encoded) > 65536) throw new TypeError('Action too large');
  return createHash('sha256').update('cwp-ai-action-v1\0').update(encoded).digest('hex');
}
function newChallenge() {
  const challenge = randomBytes(32).toString('base64url');
  return { challenge, hash: challengeHash(challenge) };
}
function challengeHash(challenge) {
  if (typeof challenge !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(challenge)) throw new TypeError('Invalid challenge');
  return createHash('sha256').update(challenge).digest('hex');
}
function equalDigest(a,b) {
  return typeof a==='string' && typeof b==='string' && /^[a-f0-9]{64}$/.test(a) && /^[a-f0-9]{64}$/.test(b) && timingSafeEqual(Buffer.from(a,'hex'),Buffer.from(b,'hex'));
}
module.exports = { actionDigest, newChallenge, challengeHash, equalDigest };
