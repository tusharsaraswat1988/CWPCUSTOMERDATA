'use strict';
const {newChallenge,challengeHash,equalDigest}=require('./aiApprovalPolicy');
const {registrationOptions}=require('./aiPasskeyEnrollment');
const {relyingParty}=require('./aiPasskeyVerifier');
// Internal provisioning boundary only. No HTTP route or ordinary admin access.
async function issueEnrollmentGrant(db,{ownerId,proof,sessionHash},config){
 const origin=relyingParty(config.origin).origin;
 if(!/^[a-f0-9]{64}$/.test(sessionHash||'')) throw new Error('Session required');
 if(!Number.isFinite(Date.parse(config.expiresAt)) || Date.parse(config.expiresAt)<=Date.now()) throw new Error('Enrollment authorization expired');
 if(ownerId!==config.ownerId || !equalDigest(challengeHash(proof),config.proofHash)) throw new Error('Independent enrollment authorization required');
 const grant=newChallenge(), challenge=newChallenge();
 return db.withTransaction(async client=>{
  const policy=await client.query('SELECT security_epoch FROM public.ai_owner_security_policy WHERE singleton=TRUE FOR UPDATE');
  if(policy.rows.length!==1) throw new Error('Security policy unavailable');
  const owner=await client.query("SELECT id FROM public.admin_users WHERE id=$1 AND is_active=TRUE AND role='superadmin' FOR UPDATE",[ownerId]);
  if(owner.rows.length!==1) throw new Error('Owner unavailable');
  if (!(Date.parse(config.expiresAt)>Date.now())) throw new Error('Enrollment authorization expired');
  // A proof can issue only one grant, even across concurrent requests or restarts.
  const used=await client.query('INSERT INTO public.ai_owner_enrollment_proofs(proof_hash,owner_id) VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING proof_hash',[config.proofHash,ownerId]);
  if(used.rows.length!==1) throw new Error('Enrollment authorization already used');
  const existing=await client.query('SELECT credential_id FROM public.ai_owner_credentials WHERE owner_id=$1 AND revoked_at IS NULL',[ownerId]);
  const options=await registrationOptions({origin,ownerId,challenge:challenge.challenge,existingIds:existing.rows.map(r=>r.credential_id)});
  await client.query("INSERT INTO public.ai_owner_enrollment_grants(grant_hash,owner_id,challenge_hash,security_epoch,origin,expires_at,session_hash) VALUES($1,$2,$3,$4,$5,clock_timestamp()+interval '5 minutes',$6)",[grant.hash,ownerId,challenge.hash,policy.rows[0].security_epoch,origin,sessionHash]);
  await client.query("INSERT INTO public.ai_owner_security_events(owner_id,event_kind,business_description) VALUES($1,'enrollment_authorized','Independent owner enrollment authorization consumed')",[ownerId]);
  return {grant:grant.challenge,challenge:challenge.challenge,options};
 });
}
module.exports={issueEnrollmentGrant};
