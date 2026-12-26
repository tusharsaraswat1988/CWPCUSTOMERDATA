'use strict';
const { createHash, randomBytes } = require('node:crypto');
const { newChallenge, challengeHash, actionDigest } = require('./aiApprovalPolicy');
const { authenticationOptions, verifyOwnerAssertion } = require('./aiPasskeyVerifier');
const { grantedScopes } = require('./aiConnectionSetup');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function identity(auth) {
  if (!auth?.token || !UUID.test(auth.actor?.adminId || '')) throw Error('Owner session required');
  return { ownerId: auth.actor.adminId, sessionHash: createHash('sha256').update(auth.token).digest('hex') };
}

function actionFor(kind, body, env) {
  if (kind === 'restore') {
    if (env.AI_OWNER_RESTORE_ENABLED !== 'true' || body.confirm !== true) throw Error('Restoration unavailable');
    return { kind };
  }
  if (kind !== 'connect' || env.AI_PASSKEY_CONNECTION_ENABLED !== 'true' || env.AI_READ_GATEWAY_ENABLED !== 'true' || body.confirm !== true || !UUID.test(body.unitId || '') || body.unitId !== env.AI_CONNECTION_UNIT_ID) {
    throw Error('Connection unavailable');
  }
  return { kind, unitId: body.unitId, scopes: grantedScopes(env, body) };
}

async function ownerContext(c, ownerId, env) {
  const p = await c.query('SELECT locked,security_epoch FROM public.ai_owner_security_policy WHERE singleton=TRUE FOR UPDATE');
  const owner = await c.query("SELECT id FROM public.admin_users WHERE id=$1 AND is_active AND role='superadmin' FOR UPDATE", [ownerId]);
  if (p.rows.length !== 1 || owner.rows.length !== 1 || ownerId !== env.AI_CONNECTION_OWNER_ID) throw Error('Owner unavailable');
  return p.rows[0];
}

async function begin(db, auth, kind, body, env = process.env, deps = {}) {
  const who = identity(auth);
  const action = actionFor(kind, body, env);
  return db.withTransaction(async (c) => {
    const p = await ownerContext(c, who.ownerId, env);
    if (kind === 'restore' && p.locked !== true) throw Error('Already restored');
    if (kind === 'connect' && p.locked === true) throw Error('Emergency lockdown is active; restore security before authorizing a connection');
    const keys = await c.query('SELECT credential_id FROM public.ai_owner_credentials WHERE owner_id=$1 AND revoked_at IS NULL', [who.ownerId]);
    const challenge = newChallenge();
    const options = await (deps.authenticationOptions || authenticationOptions)({ origin: env.AI_OWNER_ORIGIN, credentialIds: keys.rows.map((k) => k.credential_id), challenge: challenge.challenge });
    await c.query(
      "INSERT INTO public.ai_owner_setup_challenges(challenge_hash,owner_id,session_hash,action_payload,action_digest,security_epoch,expires_at) VALUES($1,$2,$3,$4::jsonb,$5,$6,clock_timestamp()+interval '2 minutes')",
      [challenge.hash, who.ownerId, who.sessionHash, JSON.stringify(action), actionDigest(action), p.security_epoch]
    );
    return { challenge: challenge.challenge, options };
  });
}

async function finish(db, auth, kind, body, env = process.env, deps = {}) {
  const who = identity(auth);
  const action = actionFor(kind, body, env);
  return db.withTransaction(async (c) => {
    const p = await ownerContext(c, who.ownerId, env);
    if (kind === 'restore' && p.locked !== true) throw Error('Already restored');
    if (kind === 'connect' && p.locked === true) throw Error('Emergency lockdown is active; restore security before authorizing a connection');
    const ch = await c.query(
      "UPDATE public.ai_owner_setup_challenges SET consumed_at=clock_timestamp() WHERE challenge_hash=$1 AND owner_id=$2 AND session_hash=$3 AND action_digest=$4 AND security_epoch=$5 AND consumed_at IS NULL AND expires_at>clock_timestamp() RETURNING challenge_hash",
      [challengeHash(body.challenge), who.ownerId, who.sessionHash, actionDigest(action), p.security_epoch]
    );
    if (ch.rows.length !== 1) throw Error('Challenge unavailable');
    const k = await c.query('SELECT credential_id,public_key,signature_counter,revoked_at FROM public.ai_owner_credentials WHERE credential_id=$1 AND owner_id=$2 AND revoked_at IS NULL FOR UPDATE', [body.response?.id, who.ownerId]);
    const v = await (deps.verifyOwnerAssertion || verifyOwnerAssertion)({ origin: env.AI_OWNER_ORIGIN, response: body.response, challenge: body.challenge, storedChallengeHash: ch.rows[0].challenge_hash, credential: k.rows[0] });
    await c.query('UPDATE public.ai_owner_credentials SET signature_counter=$1 WHERE credential_id=$2', [v.newCounter, body.response.id]);
    if (kind === 'restore') {
      await c.query('UPDATE public.ai_owner_security_policy SET locked=FALSE,security_epoch=security_epoch+1,updated_at=clock_timestamp() WHERE singleton=TRUE');
      await c.query("INSERT INTO public.ai_owner_security_events(owner_id,event_kind,business_description) VALUES($1,'execution_restored','Owner restored protected execution using a verified passkey; previous approvals and access tokens invalidated')", [who.ownerId]);
      return { restored: true, reauthorizeConnection: true };
    }
    const token = randomBytes(32).toString('base64url');
    const a = await c.query("UPDATE public.ai_agent_connections SET status='active',read_enabled=TRUE,write_enabled=FALSE,verified_owner_auth=TRUE,permission_scopes=$1::jsonb,updated_at=clock_timestamp() WHERE provider_code='openai_chatgpt' RETURNING id", [JSON.stringify(action.scopes)]);
    if (a.rows.length !== 1) throw Error('Connection unavailable');
    await c.query('UPDATE public.ai_agent_read_tokens SET revoked_at=clock_timestamp() WHERE agent_id=$1 AND revoked_at IS NULL', [a.rows[0].id]);
    await c.query("UPDATE public.ai_oauth_grants SET revoked_at=clock_timestamp(),revoked_reason='superseded',updated_at=clock_timestamp() WHERE agent_id=$1 AND revoked_at IS NULL", [a.rows[0].id]);
    await c.query('UPDATE public.ai_oauth_refresh_tokens rt SET revoked_at=clock_timestamp() FROM public.ai_oauth_grants g WHERE rt.grant_id=g.id AND g.agent_id=$1 AND rt.revoked_at IS NULL', [a.rows[0].id]);
    const t = await c.query(
      "INSERT INTO public.ai_agent_read_tokens(token_hash,agent_id,owner_id,business_unit_id,security_epoch,expires_at,independently_authorized,auth_mode) VALUES($1,$2,$3,$4,$5,clock_timestamp()+interval '15 minutes',TRUE,'temporary_bearer') RETURNING expires_at",
      [createHash('sha256').update(token).digest('hex'), a.rows[0].id, who.ownerId, action.unitId, p.security_epoch]
    );
    await c.query("INSERT INTO public.ai_owner_security_events(owner_id,event_kind,business_description) VALUES($1,'connection_prepared','Owner authorized a scoped temporary ChatGPT connection using a verified passkey')", [who.ownerId]);
    return { token, expiresAt: t.rows[0].expires_at, scopes: action.scopes, prepared: true, readOnly: true };
  });
}

module.exports = { begin, finish, actionFor };
