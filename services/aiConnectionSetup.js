'use strict';
const { randomBytes, createHash } = require('node:crypto');
const { challengeHash, equalDigest } = require('./aiApprovalPolicy');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function config(env = process.env) {
  const c = { ownerId: env.AI_CONNECTION_OWNER_ID, unitId: env.AI_CONNECTION_UNIT_ID, proofHash: env.AI_CONNECTION_PROOF_HASH, expiresAt: env.AI_CONNECTION_EXPIRES_AT };
  return env.AI_READ_GATEWAY_ENABLED === 'true' && UUID.test(c.ownerId || '') && UUID.test(c.unitId || '') && /^[a-f0-9]{64}$/.test(c.proofHash || '') && Date.parse(c.expiresAt) > Date.now() ? c : null;
}

const BASE_SCOPES = ['crm.records.count', 'crm.leads.count', 'ops.bookings.count', 'ops.jobs.count', 'ops.staff.count', 'crm.customers.active.count', 'ops.bookings.active.count', 'ops.jobs.today.count'];
const DETAIL_SCOPES = ['crm.customers.search', 'crm.customers.detail', 'crm.leads.pipeline', 'ops.jobs.today.summary'];
const PROPOSAL_SCOPES = ['crm.customers.create', 'crm.leads.create'];
const MUTATION_SCOPES = ['crm.customers.update', 'crm.leads.update', 'crm.leads.convert'];

function grantedScopes(env, body) {
  const allowed = [...BASE_SCOPES];
  if (env.AI_DETAILED_READ_ENABLED === 'true' && body.confirmDetailed === true) allowed.push(...DETAIL_SCOPES);
  if (env.AI_CRM_PROPOSALS_ENABLED === 'true' && body.confirmProposals === true) allowed.push(...PROPOSAL_SCOPES);
  if (env.AI_CRM_PROPOSALS_ENABLED === 'true' && env.AI_CRM_MUTATIONS_ENABLED === 'true' && body.confirmProposals === true && body.confirmMutations === true) allowed.push(...MUTATION_SCOPES);
  return allowed;
}

async function readiness(db, ownerId, env = process.env) {
  const c = config(env);
  if (!c || c.ownerId !== ownerId) return { enabled: false, units: [] };
  const r = await db.query(
    "SELECT b.id,b.name FROM public.business_units b WHERE b.id=$1 AND EXISTS(SELECT 1 FROM public.ai_owner_credentials WHERE owner_id=$2 AND revoked_at IS NULL) AND NOT EXISTS(SELECT 1 FROM public.ai_owner_enrollment_proofs WHERE proof_hash=$3)",
    [c.unitId, ownerId, c.proofHash]
  );
  return {
    enabled: r.rows.length === 1,
    units: r.rows,
    detailedAvailable: env.AI_DETAILED_READ_ENABLED === 'true',
    proposalsAvailable: env.AI_CRM_PROPOSALS_ENABLED === 'true',
    mutationsAvailable: env.AI_CRM_PROPOSALS_ENABLED === 'true' && env.AI_CRM_MUTATIONS_ENABLED === 'true'
  };
}

async function activate(db, ownerId, body, env = process.env) {
  const c = config(env);
  if (!c || c.ownerId !== ownerId || body.unitId !== c.unitId || body.confirm !== true || !equalDigest(challengeHash(body.proof), c.proofHash)) {
    throw Error('Independent connection authorization required');
  }
  const token = randomBytes(32).toString('base64url');
  return db.withTransaction(async (q) => {
    const p = await q.query('SELECT locked,security_epoch FROM public.ai_owner_security_policy WHERE singleton=TRUE FOR UPDATE');
    if (p.rows.length !== 1 || !(Date.parse(c.expiresAt) > Date.now())) throw Error('Authorization expired');
    if (p.rows[0].locked !== false) throw Error('Emergency lockdown is active; restore security first');
    const owner = await q.query("SELECT id FROM public.admin_users WHERE id=$1 AND is_active AND role='superadmin' AND EXISTS(SELECT 1 FROM public.ai_owner_credentials WHERE owner_id=$1 AND revoked_at IS NULL) FOR UPDATE", [ownerId]);
    if (owner.rows.length !== 1) throw Error('Owner unavailable');
    const proof = await q.query('INSERT INTO public.ai_owner_enrollment_proofs(proof_hash,owner_id) VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING proof_hash', [c.proofHash, ownerId]);
    if (proof.rows.length !== 1) throw Error('Authorization used');
    const scopes = grantedScopes(env, body);
    const a = await q.query("UPDATE public.ai_agent_connections SET status='active',read_enabled=true,write_enabled=false,verified_owner_auth=true,permission_scopes=$1::jsonb,updated_at=clock_timestamp() WHERE provider_code='openai_chatgpt' RETURNING id", [JSON.stringify(scopes)]);
    if (a.rows.length !== 1) throw Error('Connection unavailable');
    await q.query('UPDATE public.ai_agent_read_tokens SET revoked_at=clock_timestamp() WHERE agent_id=$1 AND revoked_at IS NULL', [a.rows[0].id]);
    await q.query("UPDATE public.ai_oauth_grants SET revoked_at=clock_timestamp(),revoked_reason='superseded',updated_at=clock_timestamp() WHERE agent_id=$1 AND revoked_at IS NULL", [a.rows[0].id]);
    await q.query('UPDATE public.ai_oauth_refresh_tokens rt SET revoked_at=clock_timestamp() FROM public.ai_oauth_grants g WHERE rt.grant_id=g.id AND g.agent_id=$1 AND rt.revoked_at IS NULL', [a.rows[0].id]);
    const r = await q.query(
      "INSERT INTO public.ai_agent_read_tokens(token_hash,agent_id,owner_id,business_unit_id,security_epoch,expires_at,independently_authorized,auth_mode) VALUES($1,$2,$3,$4,$5,clock_timestamp()+interval '15 minutes',TRUE,'temporary_bearer') RETURNING expires_at",
      [createHash('sha256').update(token).digest('hex'), a.rows[0].id, ownerId, c.unitId, p.rows[0].security_epoch]
    );
    await q.query("INSERT INTO public.ai_owner_security_events(owner_id,event_kind,business_description) VALUES($1,'connection_prepared','ChatGPT scoped access authorized for one business unit; global write lock unchanged')", [ownerId]);
    return { token, expiresAt: r.rows[0].expires_at, prepared: true, readOnly: true, scopes, proposalsOnly: scopes.some((x) => PROPOSAL_SCOPES.includes(x)) };
  });
}

module.exports = { config, readiness, activate, grantedScopes };
